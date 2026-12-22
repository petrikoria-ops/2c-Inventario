import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

// Arma el despacho de un pedido ya aprobado: genera un vale de despacho
// real (correlativo VD-YYYY-NNN), crea los movimientos tipo 'salida' y descuenta
// stock — no un simple cambio de estado. Todo en UNA transacción dentro de
// despachar_pedido_bodega (migración 20261222130000), que reutiliza
// crear_vale_despacho: un solo lugar decide cómo se descuenta inventario, y
// despachar dos veces el mismo pedido es imposible (bloquea la fila del pedido).
export async function POST(_: NextRequest, { params }: Ctx) {
  const denegado = await requireModificar('pedidos_bodega')
  if (denegado) return denegado

  const sb = getSupabaseServer()

  const { data, error } = await sb.rpc('despachar_pedido_bodega', { p_pedido_id: Number(params.id) })
  if (error) return respuestaError(error, 'api/pedidos-bodega/[id]/despachar POST')
  const vale = (Array.isArray(data) ? data[0] : data) as { o_vale_id: number; o_numero: string }

  const { data: pedidoActualizado, error: errSel } = await sb
    .from('pedidos_bodega')
    .select('*, pedidos_bodega_items(*), proyectos(id,ot,nombre)')
    .eq('id', params.id)
    .single()
  if (errSel) return respuestaError(errSel, 'api/pedidos-bodega/[id]/despachar POST (lectura)')

  return NextResponse.json({ ...pedidoActualizado, vale_numero: vale.o_numero })
}
