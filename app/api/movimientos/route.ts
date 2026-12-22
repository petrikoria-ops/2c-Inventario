import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sb = getSupabaseServer()
  const { searchParams: p } = new URL(req.url)
  const materialId = p.get('material_id')
  const proyectoId = p.get('proyecto_id')
  const tipo       = p.get('tipo')
  const desde      = p.get('desde')
  const hasta      = p.get('hasta')
  const page       = Math.max(1, parseInt(p.get('page') ?? '1'))
  const limit      = parseInt(p.get('limit') ?? '50')
  const offset     = (page - 1) * limit

  let query = sb
    .from('movimientos')
    .select('*,materiales(codigo,descripcion,unidad),proyectos(ot,nombre)', { count: 'exact' })

  if (materialId) query = query.eq('material_id', materialId)
  if (proyectoId) query = query.eq('proyecto_id', proyectoId)
  if (tipo)       query = query.eq('tipo', tipo)
  if (desde)      query = query.gte('fecha', desde)
  if (hasta)      query = query.lte('fecha', hasta + 'T23:59:59')

  const { data, count, error } = await query
    .order('fecha', { ascending: false })
    .range(offset, offset + limit - 1)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data: data ?? [], total: count ?? 0, page, limit })
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('movimientos')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  // El usuario NO se acepta del cuerpo: la función SQL lo toma de la sesión.
  const { material_id, tipo, cantidad, proyecto_id, motivo, notas } = await req.json()

  if (!material_id || !tipo || cantidad === undefined) {
    return NextResponse.json({ error: 'Faltan campos requeridos' }, { status: 400 })
  }
  const cant = Number(cantidad)
  if (!Number.isFinite(cant)) {
    return NextResponse.json({ error: 'La cantidad debe ser un número' }, { status: 400 })
  }

  // Todo el movimiento (leer con bloqueo, validar, insertar, descontar) ocurre en
  // UNA transacción en la base: registrar_movimiento (migración 20261222130000).
  const { data, error } = await sb.rpc('registrar_movimiento', {
    p_material_id: material_id,
    p_tipo:        tipo,
    p_cantidad:    cant,
    p_proyecto_id: proyecto_id || null,
    p_motivo:      motivo || null,
    p_notas:       notas || null,
  })
  if (error) return respuestaError(error, 'api/movimientos POST')

  const fila = (Array.isArray(data) ? data[0] : data) as { o_movimiento_id: number; o_stock_despues: number | string }
  return NextResponse.json({ id: fila.o_movimiento_id, stock_nuevo: Number(fila.o_stock_despues) }, { status: 201 })
}
