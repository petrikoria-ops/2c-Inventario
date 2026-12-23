import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/ingresos/[id]/confirmar/route.ts'

// Confirma un borrador y suma el stock UNA vez. Llamarla de nuevo responde «ya_confirmada» sin sumar.
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('ingresos')
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Recepción no válida.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('confirmar_recepcion', { p_id: id })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json(data)
}
