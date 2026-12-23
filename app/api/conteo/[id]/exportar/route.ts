import { NextRequest, NextResponse } from 'next/server'
import * as XLSX from 'xlsx'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'
import { getPerfil } from '@/lib/auth/permisos.server'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/[id]/exportar/route.ts'

// Excel del conteo: hoja «Conteo» (todo lo contado; la ve quien tenga acceso al conteo) y, solo para el jefe de
// bodega o Gerencia, hoja «Diferencias» (contado vs sistema) y «Ajustes» (lo que dejó el cierre).
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada()
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Conteo no válido.' }, { status: 400 })
  const sb = getSupabaseServer()

  const { data: ses } = await sb.from('conteo_sesiones').select('id, folio, nombre, estado, ronda').eq('id', id).maybeSingle()
  if (!ses) return NextResponse.json({ error: 'Conteo no encontrado.' }, { status: 404 })

  const [lin, ubi] = await Promise.all([
    sb.from('conteo_lineas')
      .select('id, ubicacion_id, ronda, material_id, codigo_texto, descripcion_texto, cantidad, contado_por_nombre, contado_en, anulada, resuelta, resuelta_nota')
      .eq('sesion_id', id).order('ubicacion_id').order('id'),
    sb.from('ubicaciones').select('id, codigo, nombre'),
  ])
  if (lin.error) return await respuestaError(lin.error, ARCHIVO)
  const ub = new Map((ubi.data ?? []).map(u => [u.id, u]))
  const ids = Array.from(new Set((lin.data ?? []).map(l => l.material_id).filter((x): x is number => x != null)))
  const { data: mats } = ids.length
    ? await sb.from('materiales').select('id, codigo, descripcion, unidad').in('id', ids)
    : { data: [] as { id: number; codigo: string; descripcion: string; unidad: string }[] }
  const mat = new Map((mats ?? []).map(m => [m.id, m]))

  const fecha = (v: string) => new Date(v).toLocaleString('es-CL', { timeZone: 'America/Santiago' })
  const hojaConteo = (lin.data ?? []).map(l => {
    const m = l.material_id ? mat.get(l.material_id) : null
    return {
      'Ubicación': ub.get(l.ubicacion_id)?.codigo ?? l.ubicacion_id,
      'Nombre ubicación': ub.get(l.ubicacion_id)?.nombre ?? '',
      'Código': m?.codigo ?? l.codigo_texto ?? '',
      'Descripción': m?.descripcion ?? l.descripcion_texto ?? '',
      'Unidad': m?.unidad ?? '',
      'Cantidad contada': Number(l.cantidad),
      'Ronda': l.ronda,
      'Contado por': l.contado_por_nombre ?? '',
      'Fecha': fecha(l.contado_en),
      'Estado': l.anulada ? (l.resuelta ? 'Descartada' : 'Reemplazada') : (l.material_id ? 'Vigente' : 'Por revisar'),
      'Nota': l.resuelta_nota ?? '',
    }
  })

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaConteo), 'Conteo')

  const perfil = await getPerfil()
  if (perfil) {
    const dif = await sb.rpc('conteo_diferencias', { p_sesion: id })
    if (!dif.error && dif.data) {
      const filas = (dif.data as any[]).map(d => ({
        'Ubicación': d.o_ubicacion_codigo, 'Código': d.o_material_codigo, 'Descripción': d.o_descripcion, 'Unidad': d.o_unidad,
        'Contado': d.o_contado == null ? 'No contado' : Number(d.o_contado),
        'Stock sistema (esa ubicación)': Number(d.o_stock_sistema),
        'Diferencia': d.o_diferencia == null ? '' : Number(d.o_diferencia),
        'Aplicado': d.o_aplicada ? 'Sí' : '',
        'Stock se movió después de contar': d.o_movido ? 'Sí' : '',
      }))
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), 'Diferencias')
      const aj = await sb.from('conteo_ajustes').select('ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, reubicado, resultado, creado_en').eq('sesion_id', id).order('id')
      if (!aj.error && aj.data?.length) {
        const mids = Array.from(new Set(aj.data.map(a => a.material_id)))
        const { data: ms } = await sb.from('materiales').select('id, codigo').in('id', mids)
        const cod = new Map((ms ?? []).map(m => [m.id, m.codigo]))
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aj.data.map(a => ({
          'Ronda': a.ronda, 'Ubicación': ub.get(a.ubicacion_id)?.codigo ?? a.ubicacion_id, 'Código': cod.get(a.material_id) ?? a.material_id,
          'Contado': a.contado == null ? '' : Number(a.contado), 'Stock sistema': Number(a.stock_sistema),
          'Diferencia': a.diferencia == null ? '' : Number(a.diferencia), 'Reubicado': Number(a.reubicado),
          'Resultado': a.resultado, 'Fecha': fecha(a.creado_en),
        }))), 'Ajustes')
      }
    }
  }

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="conteo_${ses.folio}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
