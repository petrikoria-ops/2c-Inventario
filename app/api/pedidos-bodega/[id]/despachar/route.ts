import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

// Despacha un pedido YA PREPARADO (picking terminado): crea el vale de despacho (VD-AAAA-NNN), descuenta
// cada línea de su ubicación y mueve la reserva, todo en UNA transacción (despachar_pedido_picking).
//   { cerrar?: boolean }  con faltantes: false = deja el saldo pendiente; true = cierra el pedido con faltante.
// Despachar dos veces el mismo pedido es imposible (la base bloquea el pedido y responde «estado»).
// Quién puede lo decide la base (quien lo preparó, el Encargado de bodega o Gerencia).
export async function POST(req: NextRequest, { params }: Ctx) {
  const ent = await entrada('picking')
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Pedido no válido.' }, { status: 400 })
  const body = await req.json().catch(() => ({}))

  const sb = getSupabaseServer()
  const { data, error } = await sb.rpc('despachar_pedido_picking', { p_id: id, p_cerrar: body?.cerrar === true })
  if (error) return await respuestaError(error, 'api/pedidos-bodega/[id]/despachar POST')
  const r = (Array.isArray(data) ? data[0] : data) as { o_vale_id: number; o_numero: string; o_estado: string; o_completo: boolean }

  const { data: pedido, error: errSel } = await sb
    .from('pedidos_bodega').select('*, pedidos_bodega_items(*), proyectos(id,ot,nombre)').eq('id', id).single()
  if (errSel) return await respuestaError(errSel, 'api/pedidos-bodega/[id]/despachar POST (lectura)')

  return NextResponse.json({ ...pedido, vale_numero: r.o_numero, vale_id: r.o_vale_id, completo: r.o_completo })
}
