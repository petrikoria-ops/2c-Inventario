import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/[id]/consultar/route.ts'

// ¿Ya se contó este material en esta ubicación? Devuelve lo CONTADO (nunca el stock del sistema: el conteo es a ciegas).
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada()
  if (ent.error) return ent.error
  const sesion = idDe(params.id)
  const ubicacion = idDe(req.nextUrl.searchParams.get('ubicacion_id') ?? '')
  const material = idDe(req.nextUrl.searchParams.get('material_id') ?? '')
  if (!sesion || !ubicacion || !material) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })

  const sb = getSupabaseServer()
  const { data: ses } = await sb.from('conteo_sesiones').select('ronda').eq('id', sesion).maybeSingle()
  if (!ses) return NextResponse.json({ error: 'Conteo no encontrado.' }, { status: 404 })
  const { data, error } = await sb.from('conteo_lineas')
    .select('cantidad, contado_por_nombre, contado_en')
    .eq('sesion_id', sesion).eq('ubicacion_id', ubicacion).eq('material_id', material)
    .eq('ronda', ses.ronda).eq('anulada', false).order('id')
  if (error) return await respuestaError(error, ARCHIVO)
  const lineas = data ?? []
  if (lineas.length === 0) return NextResponse.json({ contado: null })
  const ultima = lineas[lineas.length - 1]
  return NextResponse.json({
    contado: { cantidad: lineas.reduce((s, l) => s + Number(l.cantidad), 0), por: ultima.contado_por_nombre, en: ultima.contado_en },
  })
}
