import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/picking/[id]/route.ts'

// Acciones sobre la preparación de un pedido. Quién puede lo decide la base (puede_mover_stock()).
//   { accion: 'iniciar' }   toma el pedido (una sola persona) y arma la lista por ubicación; si ya es tuyo, lo retoma
//   { accion: 'terminar' }  todas las líneas confirmadas → «preparado»
//   { accion: 'liberar' }   suelta el pedido (quien lo prepara o el Encargado): vuelve a «aprobado»
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('picking')
  if (ent.error) return ent.error
  const id = idDe(params.id)
  const body = await req.json().catch(() => null)
  if (!id || !body) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const fn = body.accion === 'iniciar' ? 'iniciar_picking' : body.accion === 'terminar' ? 'terminar_picking' : body.accion === 'liberar' ? 'liberar_picking' : null
  if (!fn) return NextResponse.json({ error: 'Acción no válida.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc(fn, { p_id: id })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json(data)
}
