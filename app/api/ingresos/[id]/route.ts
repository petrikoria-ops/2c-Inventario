import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/ingresos/[id]/route.ts'

// Anula un borrador (una recepción confirmada no se anula: se corrige con un ajuste).
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('ingresos')
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Recepción no válida.' }, { status: 400 })
  const { error } = await getSupabaseServer().rpc('anular_recepcion', { p_id: id })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
