import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'
import { itemsDeSolicitud } from '@/lib/ingresos/solicitud'

export const dynamic = 'force-dynamic'

// Ítems de una solicitud de compra con lo pedido, lo ya recibido (recepciones confirmadas) y el saldo.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('ingresos')
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 })
  const r = await itemsDeSolicitud(getSupabaseServer(), id)
  if (r.error) return await respuestaError(r.error, 'app/api/ingresos/solicitud/[id]/route.ts')
  return NextResponse.json({ items: r.items })
}
