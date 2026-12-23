import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeEnviarMensajes, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// GET /api/mensajes?con=<perfilId> — historial completo de la conversación
// entre el perfil logueado y `con`, en ambos sentidos.
export async function GET(req: NextRequest) {
  const apagado = await requireActivo('mensajes')
  if (apagado) return apagado
  const perfil = await getPerfil()
  if (!perfil) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const con = searchParams.get('con')
  if (!con) return NextResponse.json({ error: 'Falta el parámetro con.' }, { status: 400 })

  const sb = getSupabaseServer()
  const { data, error } = await sb
    .from('mensajes')
    .select('*')
    .or(`and(remitente_id.eq.${perfil.id},destinatario_id.eq.${con}),and(remitente_id.eq.${con},destinatario_id.eq.${perfil.id})`)
    .order('creado_en', { ascending: true })

  if (error) return await respuestaError(error, 'app/api/mensajes/route.ts')
  return NextResponse.json(data ?? [])
}

// POST /api/mensajes — envía un mensaje. No es un chat entre pares: solo
// Gerencia y Administración de software pueden enviar (puedeEnviarMensajes) —
// el resto de la empresa recibe, no escribe. El candado real es la política
// RLS de INSERT en `mensajes` (ver migration_mensajes_notificacion.sql); este
// chequeo es para devolver un error entendible en vez de que PostgREST tire
// una violación de RLS cruda.
export async function POST(req: NextRequest) {
  const apagado = await requireActivo('mensajes')
  if (apagado) return apagado
  const perfil = await getPerfil()
  if (!perfil) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  if (!puedeEnviarMensajes(perfil)) {
    return NextResponse.json({ error: 'Solo Gerencia y Administración de software pueden enviar mensajes.' }, { status: 403 })
  }

  const body = await req.json()
  const destinatario_id = body.destinatario_id as string | undefined
  const contenido = String(body.contenido ?? '').trim()
  if (!destinatario_id || !contenido) {
    return NextResponse.json({ error: 'Falta destinatario o contenido.' }, { status: 400 })
  }

  const sb = getSupabaseServer()

  // La RLS de `perfiles` no deja hacer SELECT de la fila de otra persona
  // salvo que seas admin — se usa el directorio (SECURITY DEFINER) para
  // confirmar que el destinatario existe y está activo.
  const { data: directorio, error: dirErr } = await sb.rpc('perfiles_directorio')
  if (dirErr) return await respuestaError(dirErr, 'app/api/mensajes/route.ts')
  if (!directorio?.some((p: { id: string }) => p.id === destinatario_id)) {
    return NextResponse.json({ error: 'El destinatario no existe o no está activo.' }, { status: 400 })
  }

  const { data, error } = await sb
    .from('mensajes')
    .insert({ remitente_id: perfil.id, destinatario_id, contenido })
    .select()
    .single()

  if (error) return await respuestaError(error, 'app/api/mensajes/route.ts')
  return NextResponse.json(data, { status: 201 })
}
