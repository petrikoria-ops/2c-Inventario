import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/[id]/zona/route.ts'

// Marca una ubicación como terminada (quien cuenta) o la reabre (solo jefe de bodega / Gerencia).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada()
  if (ent.error) return ent.error
  const sesion = idDe(params.id)
  const b = await req.json().catch(() => null)
  const ubicacion = idDe(String(b?.ubicacion_id))
  if (!sesion || !ubicacion) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { error } = await getSupabaseServer().rpc('conteo_terminar_ubicacion', {
    p_sesion: sesion, p_ubicacion_id: ubicacion, p_terminada: b?.terminada !== false,
  })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
