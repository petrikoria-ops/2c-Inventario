import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones, requireActivo } from '@/lib/auth/permisos.server'
import { TIPOS_LUGAR } from '@/lib/ubicaciones'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// Agrega un lugar (p. ej. un vehículo): { nombre, tipo }.
export async function POST(req: NextRequest) {
  const apagado = await requireActivo('ubicaciones')
  if (apagado) return apagado
  if (!puedeGestionarUbicaciones(await getPerfil())) {
    return NextResponse.json({ error: 'Solo el Encargado de bodega (o quien lo apoya) agrega lugares.' }, { status: 403 })
  }
  const body = await req.json().catch(() => null)
  const nombre = typeof body?.nombre === 'string' ? body.nombre.trim() : ''
  const tipo = body?.tipo
  if (nombre.length < 2 || nombre.length > 60) return NextResponse.json({ error: 'El nombre debe tener entre 2 y 60 caracteres.' }, { status: 400 })
  if (!TIPOS_LUGAR.includes(tipo)) return NextResponse.json({ error: 'Tipo de lugar no válido.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().from('lugares').insert({ nombre, tipo }).select().single()
  if (error) return await respuestaError(error, 'app/api/lugares/route.ts')
  return NextResponse.json(data, { status: 201 })
}
