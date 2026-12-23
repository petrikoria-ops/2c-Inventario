import type { SupabaseClient } from '@supabase/supabase-js'

// Lecturas del servidor para las pantallas de conteo. Todo pasa por RLS: cada persona ve solo lo suyo.
// Nunca se lee stock del sistema aquí (eso solo lo entrega conteo_diferencias al jefe de bodega).

export interface Sesion {
  id: number; folio: string; nombre: string; lugar_id: number; es_general: boolean; estado: string; ronda: number
  notas: string | null; creado_por_nombre: string | null; creado_en: string; cerrado_por_nombre: string | null; cerrado_en: string | null
}

export interface ZonaDato { ubicacion_id: number; codigo: string; nombre: string | null; terminada: boolean; terminada_por: string | null; contados: number; lineas_revisar: number }
export interface ReconteoDato { ubicacion_id: number; material_id: number; codigo: string; descripcion: string; unidad: string; motivo: string; hecho: boolean }

const COLS_SESION = 'id, folio, nombre, lugar_id, es_general, estado, ronda, notas, creado_por_nombre, creado_en, cerrado_por_nombre, cerrado_en'

export async function cargarSesion(sb: SupabaseClient, id: number) {
  const { data: sesion, error } = await sb.from('conteo_sesiones').select(COLS_SESION).eq('id', id).maybeSingle()
  if (error || !sesion) return { error: error ?? null, sesion: null as Sesion | null }

  const [cu, asig, lin, rec] = await Promise.all([
    sb.from('conteo_ubicaciones').select('ubicacion_id, terminada, terminada_por').eq('sesion_id', id),
    sb.from('conteo_asignados').select('usuario_id, nombre').eq('sesion_id', id),
    sb.from('conteo_lineas').select('id, ubicacion_id, ronda, material_id, anulada, resuelta').eq('sesion_id', id).eq('anulada', false),
    sb.from('conteo_reconteo').select('ubicacion_id, material_id, ronda, motivo').eq('sesion_id', id).eq('ronda', (sesion as Sesion).ronda),
  ])
  const ubIds = (cu.data ?? []).map(x => x.ubicacion_id)
  const { data: ubs } = ubIds.length ? await sb.from('ubicaciones').select('id, codigo, nombre').in('id', ubIds) : { data: [] as { id: number; codigo: string; nombre: string | null }[] }
  const ub = new Map((ubs ?? []).map(u => [u.id, u]))

  const lineas = lin.data ?? []
  const zonas: ZonaDato[] = (cu.data ?? []).map(z => {
    const propias = lineas.filter(l => l.ubicacion_id === z.ubicacion_id)
    return {
      ubicacion_id: z.ubicacion_id, codigo: ub.get(z.ubicacion_id)?.codigo ?? String(z.ubicacion_id), nombre: ub.get(z.ubicacion_id)?.nombre ?? null,
      terminada: z.terminada, terminada_por: z.terminada_por,
      contados: new Set(propias.filter(l => l.material_id != null).map(l => l.material_id)).size,
      lineas_revisar: propias.filter(l => l.material_id == null && !l.resuelta).length,
    }
  }).sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }))

  const mIds = Array.from(new Set((rec.data ?? []).map(r => r.material_id)))
  const { data: mats } = mIds.length ? await sb.from('materiales').select('id, codigo, descripcion, unidad').in('id', mIds) : { data: [] as { id: number; codigo: string; descripcion: string; unidad: string }[] }
  const mat = new Map((mats ?? []).map(m => [m.id, m]))
  const reconteo: ReconteoDato[] = (rec.data ?? []).map(r => ({
    ubicacion_id: r.ubicacion_id, material_id: r.material_id, motivo: r.motivo,
    codigo: mat.get(r.material_id)?.codigo ?? String(r.material_id), descripcion: mat.get(r.material_id)?.descripcion ?? '', unidad: mat.get(r.material_id)?.unidad ?? '',
    hecho: lineas.some(l => l.ubicacion_id === r.ubicacion_id && l.material_id === r.material_id && l.ronda === r.ronda),
  }))

  return { error: null, sesion: sesion as unknown as Sesion, zonas, asignados: asig.data ?? [], reconteo, totalLineas: lineas.length }
}
