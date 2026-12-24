import type { SupabaseClient } from '@supabase/supabase-js'
import { paginarRpc, paginarTabla } from './paginar'

// Lecturas del servidor del Proyecto de inventario. Todo pasa por RLS / funciones SECURITY DEFINER:
// cada persona ve solo lo suyo. NUNCA se lee stock del sistema aquí (el conteo es a ciegas).

export interface Proyecto {
  id: number; folio: string; nombre: string; lugar_id: number; responsable_id: string | null; responsable_nombre: string | null
  estado: string; es_general: boolean; alcance: string | null; notas: string | null
  fecha_plan_inicio: string | null; fecha_plan_fin: string | null; fecha_real_inicio: string | null; fecha_real_fin: string | null
  tolerancia_pct: number; tolerancia_abs: number; sesion_id: number | null; motivo_anulacion: string | null; creado_en: string
}
export interface Etapa {
  id: number; orden: number; nombre: string; modo: string; responsable_id: string | null; responsable: string | null
  fecha_plan: string | null; notas: string | null; pct: number
}
export interface ZonaInv {
  id: number; nombre: string; estado: string; total: number; revisadas: number; vacias: number
  ubicaciones: { id: number; codigo: string }[]; asignados: { id: string; nombre: string }[]
  aprobada_por: string | null; aprobada_en: string | null
}
export interface UbicacionContar {
  ubicacion_id: number; codigo: string; nombre: string | null; zona: string
  terminada: boolean; vacia: boolean; contados: number
}

const COLS = 'id, folio, nombre, lugar_id, responsable_id, responsable_nombre, estado, es_general, alcance, notas, fecha_plan_inicio, fecha_plan_fin, fecha_real_inicio, fecha_real_fin, tolerancia_pct, tolerancia_abs, sesion_id, motivo_anulacion, creado_en'

export async function cargarProyecto(sb: SupabaseClient, id: number) {
  const { data, error } = await sb.from('inventario_proyectos').select(COLS).eq('id', id).maybeSingle()
  if (error || !data) return { error: error ?? null, proyecto: null as Proyecto | null }
  return { error: null, proyecto: data as unknown as Proyecto }
}

export async function cargarEtapas(sb: SupabaseClient, id: number): Promise<Etapa[]> {
  const { data } = await sb.rpc('inventario_etapas', { p_proyecto: id })
  return ((data ?? []) as any[]).map(e => ({
    id: e.o_id, orden: e.o_orden, nombre: e.o_nombre, modo: e.o_modo, responsable_id: e.o_responsable_id, responsable: e.o_responsable,
    fecha_plan: e.o_fecha_plan, notas: e.o_notas, pct: Number(e.o_pct ?? 0),
  }))
}

export async function cargarZonas(sb: SupabaseClient, id: number): Promise<ZonaInv[]> {
  const { data } = await sb.rpc('inventario_zonas', { p_proyecto: id })
  return ((data ?? []) as any[]).map(z => ({
    id: z.o_zona_id, nombre: z.o_nombre, estado: z.o_estado, total: z.o_total, revisadas: z.o_revisadas, vacias: z.o_vacias,
    ubicaciones: z.o_ubicaciones ?? [], asignados: z.o_asignados ?? [], aprobada_por: z.o_aprobada_por, aprobada_en: z.o_aprobada_en,
  }))
}

/** Ubicaciones que ESTA persona puede contar (las de sus zonas; quien aprueba, todas) con su estado de conteo. */
export async function cargarUbicacionesParaContar(
  sb: SupabaseClient, proyecto: Proyecto, zonas: ZonaInv[], usuarioId: string, veTodas: boolean,
): Promise<UbicacionContar[]> {
  if (!proyecto.sesion_id) return []
  const mias = zonas.filter(z => veTodas || z.asignados.some(a => a.id === usuarioId))
  const ids = Array.from(new Set(mias.flatMap(z => z.ubicaciones.map(u => u.id))))
  if (ids.length === 0) return []
  const sesion = proyecto.sesion_id
  const [cu, lin, ubs] = await Promise.all([
    sb.from('conteo_ubicaciones').select('ubicacion_id, terminada, vacia').eq('sesion_id', sesion).in('ubicacion_id', ids),
    paginarTabla<{ ubicacion_id: number; material_id: number | null; propuesto_id: number | null }>((a, b) =>
      sb.from('conteo_lineas').select('id, ubicacion_id, material_id, propuesto_id').eq('sesion_id', sesion).eq('anulada', false).in('ubicacion_id', ids).order('id').range(a, b)),
    sb.from('ubicaciones').select('id, codigo, nombre').in('id', ids),
  ])
  const estado = new Map((cu.data ?? []).map((x: any) => [x.ubicacion_id, x]))
  const info = new Map((ubs.data ?? []).map((u: any) => [u.id, u]))
  const contados = new Map<number, Set<string>>()
  for (const l of lin) {
    const s = contados.get(l.ubicacion_id) ?? new Set<string>()
    s.add(l.material_id != null ? `m${l.material_id}` : `p${l.propuesto_id ?? l.ubicacion_id}`)
    contados.set(l.ubicacion_id, s)
  }
  const salida: UbicacionContar[] = []
  for (const z of mias) {
    for (const u of z.ubicaciones) {
      const e: any = estado.get(u.id)
      if (!e) continue                                   // aún sin sesión de conteo (no debería pasar en «en_conteo»)
      salida.push({
        ubicacion_id: u.id, codigo: u.codigo, nombre: (info.get(u.id) as any)?.nombre ?? null, zona: z.nombre,
        terminada: !!e.terminada, vacia: !!e.vacia, contados: contados.get(u.id)?.size ?? 0,
      })
    }
  }
  return salida.sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }))
}

// ── Parte D: productos nuevos, revisión y cierre ───────────────────────────────────────────────────
export interface Propuesto {
  id: number; descripcion: string; unidad: string; categoria_id: number | null; categoria: string | null
  marca_ref: string | null; codigo_barras: string | null; foto_path: string | null
  estado: 'propuesto' | 'creado' | 'asociado' | 'descartado'; material_id: number | null; motivo: string | null
  propuesto_nombre: string | null; creado_en: string; lineas: number; cantidad: number
}
export interface FilaRevision {
  ubicacion_id: number; ubicacion: string; material_id: number; codigo: string; descripcion: string; unidad: string
  contado: number | null; sistema: number; diferencia: number | null; fuera: boolean; movido: boolean; base_tardia: boolean
  ronda: number; contado_por: string | null; primera_ronda_por: string | null; mismo_contador: boolean
  estados: Record<string, number>; decision: string | null; aplicada: boolean
}
export interface FilaNoContado {
  ubicacion_id: number; ubicacion: string; material_id: number; codigo: string; descripcion: string; unidad: string
  stock: number; decision: string | null
}
export interface ItemReconteo { ubicacion_id: number; material_id: number; codigo: string; descripcion: string; unidad: string; motivo: string; hecho: boolean }

export async function cargarPropuestos(sb: SupabaseClient, id: number): Promise<Propuesto[]> {
  const { data } = await sb.from('inventario_propuestos')
    .select('id, descripcion, unidad, categoria_id, marca_ref, codigo_barras, foto_path, estado, material_id, motivo, propuesto_nombre, creado_en')
    .eq('proyecto_id', id).order('id')
  const filas = (data ?? []) as any[]
  if (filas.length === 0) return []
  const catIds = Array.from(new Set(filas.map(f => f.categoria_id).filter(Boolean)))
  const { data: cats } = catIds.length ? await sb.from('categorias').select('id, nombre').in('id', catIds) : { data: [] as { id: number; nombre: string }[] }
  const nombreCat = new Map((cats ?? []).map((c: any) => [c.id, c.nombre as string]))
  const propIds = filas.map(f => f.id)
  const lin = await paginarTabla<{ propuesto_id: number; cantidad: number }>((a, b) =>
    sb.from('conteo_lineas').select('id, propuesto_id, cantidad').in('propuesto_id', propIds).eq('anulada', false).order('id').range(a, b))
  const suma = new Map<number, { n: number; c: number }>()
  for (const l of lin) {
    const s = suma.get(l.propuesto_id) ?? { n: 0, c: 0 }
    s.n++; s.c += Number(l.cantidad)
    suma.set(l.propuesto_id, s)
  }
  return filas.map(f => ({
    ...f, categoria: f.categoria_id ? nombreCat.get(f.categoria_id) ?? null : null,
    lineas: suma.get(f.id)?.n ?? 0, cantidad: suma.get(f.id)?.c ?? 0,
  }))
}

export async function cargarRevision(sb: SupabaseClient, id: number): Promise<FilaRevision[]> {
  const data = await paginarRpc(sb, 'inventario_revision', { p_proyecto: id })
  return (data as any[]).map(r => ({
    ubicacion_id: r.o_ubicacion_id, ubicacion: r.o_ubicacion, material_id: r.o_material_id, codigo: r.o_codigo, descripcion: r.o_descripcion, unidad: r.o_unidad,
    contado: r.o_contado == null ? null : Number(r.o_contado), sistema: Number(r.o_sistema), diferencia: r.o_diferencia == null ? null : Number(r.o_diferencia),
    fuera: !!r.o_fuera, movido: !!r.o_movido, base_tardia: !!r.o_base_tardia, ronda: r.o_ronda, contado_por: r.o_contado_por,
    primera_ronda_por: r.o_primera_ronda_por, mismo_contador: !!r.o_mismo_contador, estados: r.o_estados ?? {}, decision: r.o_decision, aplicada: !!r.o_aplicada,
  }))
}

export async function cargarNoContados(sb: SupabaseClient, id: number): Promise<FilaNoContado[]> {
  const data = await paginarRpc(sb, 'inventario_no_contados', { p_proyecto: id })
  return (data as any[]).map(r => ({
    ubicacion_id: r.o_ubicacion_id, ubicacion: r.o_ubicacion, material_id: r.o_material_id, codigo: r.o_codigo, descripcion: r.o_descripcion,
    unidad: r.o_unidad, stock: Number(r.o_stock), decision: r.o_decision,
  }))
}

/** Lo que hay que recontar en la ronda vigente (ronda > 1). Solo ids y descripciones: nunca stock. */
export async function cargarReconteo(sb: SupabaseClient, sesionId: number): Promise<{ ronda: number; items: ItemReconteo[] }> {
  const { data: ses } = await sb.from('conteo_sesiones').select('ronda').eq('id', sesionId).maybeSingle()
  const ronda = (ses as { ronda?: number } | null)?.ronda ?? 1
  if (ronda <= 1) return { ronda, items: [] }
  const [filas, lin] = await Promise.all([
    paginarTabla<any>((a, b) => sb.from('conteo_reconteo').select('ubicacion_id, material_id, motivo').eq('sesion_id', sesionId).eq('ronda', ronda).order('ubicacion_id').order('material_id').range(a, b)),
    paginarTabla<any>((a, b) => sb.from('conteo_lineas').select('id, ubicacion_id, material_id').eq('sesion_id', sesionId).eq('ronda', ronda).eq('anulada', false).order('id').range(a, b)),
  ])
  const mIds = Array.from(new Set(filas.map(r => r.material_id)))
  const mats: any[] = []
  for (let i = 0; i < mIds.length; i += 200) {
    const { data } = await sb.from('materiales').select('id, codigo, descripcion, unidad').in('id', mIds.slice(i, i + 200))
    mats.push(...(data ?? []))
  }
  const mat = new Map(mats.map((m: any) => [m.id, m]))
  const hechas = new Set(lin.map((l: any) => `${l.ubicacion_id}:${l.material_id}`))
  return {
    ronda,
    items: filas.map(r => ({
      ubicacion_id: r.ubicacion_id, material_id: r.material_id, motivo: r.motivo,
      codigo: (mat.get(r.material_id) as any)?.codigo ?? String(r.material_id), descripcion: (mat.get(r.material_id) as any)?.descripcion ?? '',
      unidad: (mat.get(r.material_id) as any)?.unidad ?? '', hecho: hechas.has(`${r.ubicacion_id}:${r.material_id}`),
    })),
  }
}

export async function cargarCategorias(sb: SupabaseClient): Promise<{ id: number; nombre: string }[]> {
  const { data } = await sb.from('categorias').select('id, nombre').order('nombre')
  return (data ?? []) as { id: number; nombre: string }[]
}

// ── Parte E: actividad en vivo, bitácora, ajustes y decisiones (panel, Excel y acta) ─────────────────
export interface Actividad {
  lineas: number; materiales: number; ultima_hora: number; ultima: string | null; danado: number; obsoleto: number
  personas: { nombre: string; lineas: number; materiales: number; ultima: string | null; ultima_hora: number }[]
}
/** null = la función aún no está en la base (falta aplicar la migración 20261230100000) o no hay permiso. */
export async function cargarActividad(sb: SupabaseClient, id: number): Promise<Actividad | null> {
  const { data, error } = await sb.rpc('inventario_actividad', { p_proyecto: id })
  if (error || !data) return null
  return data as Actividad
}

export interface EntradaBitacora {
  id: number; creado_en: string; usuario_nombre: string | null; accion: string; entidad: string; entidad_id: string | null
  antes: any; despues: any; nota: string | null
}
export async function cargarBitacora(sb: SupabaseClient, id: number): Promise<EntradaBitacora[]> {
  return paginarTabla<EntradaBitacora>((a, b) =>
    sb.from('inventario_bitacora').select('id, creado_en, usuario_nombre, accion, entidad, entidad_id, antes, despues, nota').eq('proyecto_id', id).order('id').range(a, b))
}

export interface AjusteCierre {
  ronda: number; ubicacion: string; codigo: string; descripcion: string; unidad: string
  contado: number | null; stock_sistema: number; diferencia: number | null; reubicado: number; resultado: string; creado_en: string
}
/** Lo que dejó el cierre (conteo_ajustes). Solo lo lee quien aprueba conteos. */
export async function cargarAjustes(sb: SupabaseClient, sesionId: number): Promise<AjusteCierre[]> {
  const filas = await paginarTabla<any>((a, b) =>
    sb.from('conteo_ajustes').select('id, ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, reubicado, resultado, creado_en').eq('sesion_id', sesionId).order('id').range(a, b))
  if (filas.length === 0) return []
  const mIds = Array.from(new Set(filas.map(f => f.material_id)))
  const uIds = Array.from(new Set(filas.map(f => f.ubicacion_id)))
  const mats: any[] = []
  for (let i = 0; i < mIds.length; i += 200) mats.push(...((await sb.from('materiales').select('id, codigo, descripcion, unidad').in('id', mIds.slice(i, i + 200))).data ?? []))
  const ubs: any[] = []
  for (let i = 0; i < uIds.length; i += 200) ubs.push(...((await sb.from('ubicaciones').select('id, codigo').in('id', uIds.slice(i, i + 200))).data ?? []))
  const m = new Map(mats.map(x => [x.id, x])); const u = new Map(ubs.map(x => [x.id, x.codigo]))
  return filas.map(f => ({
    ronda: f.ronda, ubicacion: u.get(f.ubicacion_id) ?? String(f.ubicacion_id), codigo: m.get(f.material_id)?.codigo ?? String(f.material_id),
    descripcion: m.get(f.material_id)?.descripcion ?? '', unidad: m.get(f.material_id)?.unidad ?? '',
    contado: f.contado == null ? null : Number(f.contado), stock_sistema: Number(f.stock_sistema), diferencia: f.diferencia == null ? null : Number(f.diferencia),
    reubicado: Number(f.reubicado ?? 0), resultado: f.resultado, creado_en: f.creado_en,
  }))
}

export interface DecisionJefe { ubicacion: string; codigo: string; descripcion: string; decision: string; nota: string | null; decidido_nombre: string | null; decidido_en: string }
export async function cargarDecisiones(sb: SupabaseClient, id: number): Promise<DecisionJefe[]> {
  const filas = await paginarTabla<any>((a, b) =>
    sb.from('inventario_decisiones').select('ubicacion_id, material_id, decision, nota, decidido_nombre, decidido_en').eq('proyecto_id', id).order('ubicacion_id').order('material_id').range(a, b))
  if (filas.length === 0) return []
  const mIds = Array.from(new Set(filas.map(f => f.material_id)))
  const uIds = Array.from(new Set(filas.map(f => f.ubicacion_id)))
  const mats: any[] = []
  for (let i = 0; i < mIds.length; i += 200) mats.push(...((await sb.from('materiales').select('id, codigo, descripcion').in('id', mIds.slice(i, i + 200))).data ?? []))
  const ubs: any[] = []
  for (let i = 0; i < uIds.length; i += 200) ubs.push(...((await sb.from('ubicaciones').select('id, codigo').in('id', uIds.slice(i, i + 200))).data ?? []))
  const m = new Map(mats.map(x => [x.id, x])); const u = new Map(ubs.map(x => [x.id, x.codigo]))
  return filas.map(f => ({
    ubicacion: u.get(f.ubicacion_id) ?? String(f.ubicacion_id), codigo: m.get(f.material_id)?.codigo ?? String(f.material_id),
    descripcion: m.get(f.material_id)?.descripcion ?? '', decision: f.decision, nota: f.nota, decidido_nombre: f.decidido_nombre, decidido_en: f.decidido_en,
  }))
}

export interface LineaConteo {
  ubicacion: string; zona: string; codigo: string; descripcion: string; unidad: string; cantidad: number; ronda: number
  estado_item: string; nota: string | null; con_foto: boolean; contado_por: string | null; contado_en: string; vigente: boolean; producto_nuevo: boolean
}
/** Todas las líneas contadas (Excel). Usa solo columnas legibles por quien cuenta: nunca el stock de referencia. */
export async function cargarLineas(sb: SupabaseClient, sesionId: number, zonas: ZonaInv[]): Promise<LineaConteo[]> {
  const filas = await paginarTabla<any>((a, b) =>
    sb.from('conteo_lineas').select('id, ubicacion_id, ronda, material_id, codigo_texto, descripcion_texto, cantidad, estado_item, nota, foto_path, propuesto_id, contado_por_nombre, contado_en, anulada')
      .eq('sesion_id', sesionId).order('id').range(a, b))
  if (filas.length === 0) return []
  const mIds = Array.from(new Set(filas.map(f => f.material_id).filter(Boolean)))
  const uIds = Array.from(new Set(filas.map(f => f.ubicacion_id)))
  const mats: any[] = []
  for (let i = 0; i < mIds.length; i += 200) mats.push(...((await sb.from('materiales').select('id, codigo, descripcion, unidad').in('id', mIds.slice(i, i + 200))).data ?? []))
  const ubs: any[] = []
  for (let i = 0; i < uIds.length; i += 200) ubs.push(...((await sb.from('ubicaciones').select('id, codigo').in('id', uIds.slice(i, i + 200))).data ?? []))
  const m = new Map(mats.map(x => [x.id, x])); const u = new Map(ubs.map(x => [x.id, x.codigo]))
  const zonaDe = new Map<number, string>()
  for (const z of zonas) for (const x of z.ubicaciones) zonaDe.set(x.id, z.nombre)
  return filas.map(f => ({
    ubicacion: u.get(f.ubicacion_id) ?? String(f.ubicacion_id), zona: zonaDe.get(f.ubicacion_id) ?? '',
    codigo: f.material_id ? m.get(f.material_id)?.codigo ?? '' : (f.codigo_texto ?? ''),
    descripcion: f.material_id ? m.get(f.material_id)?.descripcion ?? '' : (f.descripcion_texto ?? ''), unidad: f.material_id ? m.get(f.material_id)?.unidad ?? '' : '',
    cantidad: Number(f.cantidad), ronda: f.ronda, estado_item: f.estado_item, nota: f.nota, con_foto: !!f.foto_path,
    contado_por: f.contado_por_nombre, contado_en: f.contado_en, vigente: !f.anulada, producto_nuevo: f.propuesto_id != null,
  }))
}
