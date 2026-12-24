import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/consultar/route.ts'

// ¿Ya se contó este material en esta ubicación? Devuelve lo CONTADO (nunca el stock del sistema: es a ciegas).
//   ?ubicacion_id=&material_id=   (o &propuesto_id= para un producto nuevo)
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const q = req.nextUrl.searchParams
  const ubicacion = idDe(q.get('ubicacion_id') ?? '')
  const material = idDe(q.get('material_id') ?? '')
  const propuesto = idDe(q.get('propuesto_id') ?? '')
  if (!proyecto || !ubicacion || (!material && !propuesto)) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })

  const sb = getSupabaseServer()
  const { data: p } = await sb.from('inventario_proyectos').select('sesion_id').eq('id', proyecto).maybeSingle()
  if (!p?.sesion_id) return NextResponse.json({ error: 'Inventario no encontrado.' }, { status: 404 })
  const { data: ses } = await sb.from('conteo_sesiones').select('ronda').eq('id', p.sesion_id).maybeSingle()
  if (!ses) return NextResponse.json({ error: 'Inventario no encontrado.' }, { status: 404 })

  let consulta = sb.from('conteo_lineas').select('cantidad, contado_por_nombre, contado_en, estado_item')
    .eq('sesion_id', p.sesion_id).eq('ubicacion_id', ubicacion).eq('ronda', ses.ronda).eq('anulada', false)
  consulta = material ? consulta.eq('material_id', material) : consulta.eq('propuesto_id', propuesto!)
  const { data, error } = await consulta.order('id')
  if (error) return await respuestaInventario(error, ARCHIVO)
  const lineas = data ?? []
  if (lineas.length === 0) return NextResponse.json({ contado: null })
  const ultima = lineas[lineas.length - 1]
  return NextResponse.json({
    contado: { cantidad: lineas.reduce((s, l) => s + Number(l.cantidad), 0), por: ultima.contado_por_nombre, en: ultima.contado_en, estado: ultima.estado_item },
  })
}
