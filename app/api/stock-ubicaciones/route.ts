import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeVer } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// Dónde hay stock de un material y cuánto (para elegir de qué ubicación sale una salida).
//   GET /api/stock-ubicaciones?material_id=123  →  { stock, reservado, disponible, ubicaciones: [{ ubicacion_id, codigo, nombre, lugar, cantidad }] }
export async function GET(req: NextRequest) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo || !puedeVer(perfil, 'materiales')) return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  const id = Number(new URL(req.url).searchParams.get('material_id'))
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Material no válido.' }, { status: 400 })
  const sb = getSupabaseServer()
  const [{ data: filas, error }, { data: d }] = await Promise.all([
    sb.from('stock_ubicacion').select('ubicacion_id, cantidad, ubicaciones(codigo, nombre, es_sistema, lugares(nombre))').eq('material_id', id).gt('cantidad', 0),
    sb.from('v_stock_disponible').select('stock_actual, reservado, disponible').eq('material_id', id).maybeSingle(),
  ])
  if (error) return await respuestaError(error, 'app/api/stock-ubicaciones/route.ts')
  const ubicaciones = (filas ?? []).map((f: any) => ({
    ubicacion_id: f.ubicacion_id, codigo: f.ubicaciones?.codigo ?? '', es_sistema: !!f.ubicaciones?.es_sistema,
    nombre: f.ubicaciones?.nombre ?? null, lugar: f.ubicaciones?.lugares?.nombre ?? '', cantidad: Number(f.cantidad),
  })).sort((a, b) => Number(a.es_sistema) - Number(b.es_sistema) || a.lugar.localeCompare(b.lugar) || a.codigo.localeCompare(b.codigo))
  return NextResponse.json({
    stock: Number(d?.stock_actual ?? 0), reservado: Number(d?.reservado ?? 0), disponible: Number(d?.disponible ?? 0), ubicaciones,
  })
}
