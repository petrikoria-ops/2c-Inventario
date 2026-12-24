import { NextRequest, NextResponse } from 'next/server'
import * as XLSX from 'xlsx'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import { entrada, idDe } from '@/lib/inventario/api'
import { cargarAjustes, cargarBitacora, cargarDecisiones, cargarEtapas, cargarLineas, cargarNoContados, cargarProyecto, cargarPropuestos, cargarRevision, cargarZonas } from '@/lib/inventario/datos'
import { nombreAccion, detalleBitacora } from '@/lib/inventario/bitacora'
import { NOMBRE_ESTADO_PROYECTO, NOMBRE_ESTADO_ITEM, NOMBRE_ESTADO_ZONA } from '@/lib/inventario/formato'

export const dynamic = 'force-dynamic'

const fecha = (v?: string | null) => v ? new Date(v).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) : ''
const RESULTADO: Record<string, string> = {
  sin_diferencia: 'Sin diferencia', ajustado: 'Ajustado', reubicado: 'Reubicado', a_reconteo: 'A reconteo',
  sin_ubicar_a_cero: 'Sin ubicar → 0', dejado_igual: 'Dejado igual',
}

// Excel del inventario, para quien gestiona (jefe de bodega, Gerencia, quien arma zonas). Hojas: Resumen, Etapas, Zonas, Conteo,
// Productos nuevos y Bitácora; y solo para quien aprueba: Diferencias, No contados, Decisiones y Ajustes del cierre
// (contienen el stock del sistema). Lo que la base no deje leer a esa persona sale vacío: la barrera real es la base.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Inventario no válido.' }, { status: 400 })
  const perfil = await getPerfil()
  const aprueba = !!perfil && (perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador'))
  if (!perfil || !(aprueba || puedeGestionarUbicaciones(perfil))) return NextResponse.json({ error: 'No tienes permiso para exportar este inventario.' }, { status: 403 })

  const sb = getSupabaseServer()
  const { proyecto: p } = await cargarProyecto(sb, id)
  if (!p) return NextResponse.json({ error: 'Inventario no encontrado.' }, { status: 404 })

  const [etapas, zonas, propuestos, bitacora, lugar] = await Promise.all([
    cargarEtapas(sb, id), cargarZonas(sb, id), cargarPropuestos(sb, id), cargarBitacora(sb, id),
    sb.from('lugares').select('nombre').eq('id', p.lugar_id).maybeSingle(),
  ])
  const lineas = p.sesion_id ? await cargarLineas(sb, p.sesion_id, zonas) : []

  const wb = XLSX.utils.book_new()
  const hoja = (nombre: string, filas: Record<string, unknown>[]) =>
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas.length ? filas : [{ 'Sin datos': '' }]), nombre)

  const vigentes = lineas.filter(l => l.vigente)
  hoja('Resumen', [
    { 'Dato': 'Folio', 'Valor': p.folio }, { 'Dato': 'Nombre', 'Valor': p.nombre }, { 'Dato': 'Lugar', 'Valor': (lugar.data as { nombre?: string } | null)?.nombre ?? '' },
    { 'Dato': 'Estado', 'Valor': NOMBRE_ESTADO_PROYECTO[p.estado] ?? p.estado }, { 'Dato': 'Responsable', 'Valor': p.responsable_nombre ?? '' },
    { 'Dato': 'Inicio previsto', 'Valor': p.fecha_plan_inicio ?? '' }, { 'Dato': 'Término previsto', 'Valor': p.fecha_plan_fin ?? '' },
    { 'Dato': 'Inicio real', 'Valor': p.fecha_real_inicio ?? '' }, { 'Dato': 'Término real', 'Valor': p.fecha_real_fin ?? '' },
    { 'Dato': 'Tolerancia (%)', 'Valor': p.tolerancia_pct }, { 'Dato': 'Tolerancia (unidades)', 'Valor': p.tolerancia_abs },
    { 'Dato': 'Alcance', 'Valor': p.alcance ?? '' }, { 'Dato': 'Notas', 'Valor': p.notas ?? '' },
    { 'Dato': 'Zonas', 'Valor': zonas.length }, { 'Dato': 'Líneas vigentes', 'Valor': vigentes.length },
    { 'Dato': 'Productos nuevos propuestos', 'Valor': propuestos.length }, { 'Dato': 'Motivo de anulación', 'Valor': p.motivo_anulacion ?? '' },
    { 'Dato': 'Generado', 'Valor': fecha(new Date().toISOString()) }, { 'Dato': 'Generado por', 'Valor': perfil.nombre_completo },
  ])
  hoja('Etapas', etapas.map(e => ({ 'N°': e.orden, 'Etapa': e.nombre, 'Cálculo': e.modo === 'calculada' ? 'Automática' : 'Manual', 'Responsable': e.responsable ?? '', 'Fecha prevista': e.fecha_plan ?? '', 'Avance %': Math.round(e.pct), 'Notas': e.notas ?? '' })))
  hoja('Zonas', zonas.map(z => ({
    'Zona': z.nombre, 'Estado': NOMBRE_ESTADO_ZONA[z.estado] ?? z.estado, 'Ubicaciones': z.total, 'Revisadas': z.revisadas, 'Vacías': z.vacias,
    'Personas': z.asignados.map(a => a.nombre).join(', '), 'Ubicaciones (códigos)': z.ubicaciones.map(u => u.codigo).join(', '), 'Aprobada por': z.aprobada_por ?? '', 'Aprobada el': fecha(z.aprobada_en),
  })))
  hoja('Conteo', lineas.map(l => ({
    'Zona': l.zona, 'Ubicación': l.ubicacion, 'Código': l.codigo, 'Descripción': l.descripcion, 'Unidad': l.unidad, 'Cantidad contada': l.cantidad, 'Ronda': l.ronda,
    'Estado del producto': NOMBRE_ESTADO_ITEM[l.estado_item] ?? l.estado_item, 'Nota': l.nota ?? '', 'Con foto': l.con_foto ? 'Sí' : '', 'Producto nuevo': l.producto_nuevo ? 'Sí' : '',
    'Contado por': l.contado_por ?? '', 'Fecha': fecha(l.contado_en), 'Vigencia': l.vigente ? 'Vigente' : 'Reemplazada o descartada',
  })))
  hoja('Productos nuevos', propuestos.map(q => ({
    'Descripción': q.descripcion, 'Unidad': q.unidad, 'Categoría': q.categoria ?? '', 'Marca / referencia': q.marca_ref ?? '', 'Código de barras': q.codigo_barras ?? '',
    'Estado': q.estado, 'Motivo': q.motivo ?? '', 'Propuesto por': q.propuesto_nombre ?? '', 'Fecha': fecha(q.creado_en), 'Líneas': q.lineas, 'Cantidad contada': q.cantidad,
  })))

  if (aprueba) {
    const [rev, nc, dec, aj] = await Promise.all([
      p.sesion_id ? cargarRevision(sb, id) : Promise.resolve([]), p.sesion_id ? cargarNoContados(sb, id) : Promise.resolve([]),
      cargarDecisiones(sb, id), p.sesion_id ? cargarAjustes(sb, p.sesion_id) : Promise.resolve([]),
    ])
    hoja('Diferencias', rev.map(r => ({
      'Ubicación': r.ubicacion, 'Código': r.codigo, 'Descripción': r.descripcion, 'Unidad': r.unidad, 'Contado': r.contado ?? 'No contado', 'Stock sistema': r.sistema,
      'Diferencia': r.diferencia ?? '', 'Fuera de tolerancia': r.fuera ? 'Sí' : '', 'Stock movido después de contar': r.movido ? 'Sí' : '', 'Base tardía': r.base_tardia ? 'Sí' : '',
      'Ronda': r.ronda, 'Contado por': r.contado_por ?? '', 'Mismo contador en el reconteo': r.mismo_contador ? 'Sí' : '', 'Decisión': r.decision ?? '', 'Aplicado': r.aplicada ? 'Sí' : '',
    })))
    hoja('No contados', nc.map(n => ({ 'Ubicación': n.ubicacion, 'Código': n.codigo, 'Descripción': n.descripcion, 'Unidad': n.unidad, 'Stock sistema': n.stock, 'Decisión': n.decision ?? 'Sin decisión' })))
    hoja('Decisiones', dec.map(d => ({ 'Ubicación': d.ubicacion, 'Código': d.codigo, 'Descripción': d.descripcion, 'Decisión': d.decision, 'Nota': d.nota ?? '', 'Decidido por': d.decidido_nombre ?? '', 'Fecha': fecha(d.decidido_en) })))
    hoja('Ajustes del cierre', aj.map(a => ({
      'Ronda': a.ronda, 'Ubicación': a.ubicacion, 'Código': a.codigo, 'Descripción': a.descripcion, 'Unidad': a.unidad, 'Contado': a.contado ?? '', 'Stock sistema': a.stock_sistema,
      'Diferencia': a.diferencia ?? '', 'Reubicado': a.reubicado, 'Resultado': RESULTADO[a.resultado] ?? a.resultado, 'Fecha': fecha(a.creado_en),
    })))
  }
  hoja('Bitácora', bitacora.map(b => ({ 'N°': b.id, 'Fecha': fecha(b.creado_en), 'Quién': b.usuario_nombre ?? '', 'Acción': nombreAccion(b.accion), 'Detalle': detalleBitacora(b), 'Código': b.accion, 'Entidad': b.entidad, 'Id': b.entidad_id ?? '' })))

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="inventario_${p.folio}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
