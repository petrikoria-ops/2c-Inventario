import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil } from '@/lib/auth/permisos.server'
import { generarClaveTemporal } from '@/lib/auth/clave'
import { logError } from '@/lib/errors/logError'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

const ARCHIVO = 'app/api/admin/usuarios/[id]/acceso/route.ts'

// «Reenviar acceso» / restablecer clave desde el panel de usuarios.
//   modo 'correo'         → si la invitación nunca se aceptó, se re-invita; si la
//                           cuenta ya estaba confirmada, se manda el correo de
//                           restablecer contraseña. Ambos llevan a /crear-password.
//   modo 'clave_temporal' → clave nueva que se muestra UNA vez en la respuesta
//                           (para quien no tiene correo o no le llega).
// En ambos la cuenta queda con debe_cambiar_clave = true.
export async function POST(req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || (perfil.nivel_acceso !== 'admin_software' && perfil.nivel_acceso !== 'master')) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const modo = body?.modo
  if (modo !== 'correo' && modo !== 'clave_temporal') {
    return NextResponse.json({ error: 'Indica el modo: correo o clave_temporal.' }, { status: 400 })
  }
  if (params.id === perfil.id) {
    return NextResponse.json({ error: 'Para cambiar tu propia contraseña usa «Mi cuenta».' }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  const { data: objetivo, error: errObj } = await admin
    .from('perfiles').select('id,email,nivel_acceso,activo').eq('id', params.id).maybeSingle()
  if (errObj) return respuestaError(errObj, ARCHIVO)
  if (!objetivo) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404 })
  // La cuenta de un master solo la toca otro master.
  if (objetivo.nivel_acceso === 'master' && perfil.nivel_acceso !== 'master') {
    return NextResponse.json({ error: 'Solo un usuario master puede modificar la cuenta de otro master.' }, { status: 403 })
  }
  if (!objetivo.activo) {
    return NextResponse.json({ error: 'La cuenta está desactivada: reactívala antes de reenviar el acceso.' }, { status: 409 })
  }

  // Primero la marca (si el envío falla, la persona igual tendrá que definir clave nueva al entrar).
  const { error: errMarca } = await admin.from('perfiles').update({ debe_cambiar_clave: true }).eq('id', objetivo.id)
  if (errMarca) return respuestaError(errMarca, ARCHIVO)

  const redirectTo = `${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/crear-password`

  if (modo === 'clave_temporal') {
    const clave = generarClaveTemporal()
    const { error } = await admin.auth.admin.updateUserById(objetivo.id, { password: clave })
    if (error) {
      await logError({ mensaje: `No se pudo asignar clave temporal a ${objetivo.id}: ${error.message}`, archivo: ARCHIVO, usuario: perfil.email })
      return NextResponse.json({ error: 'No se pudo asignar la clave temporal. Intenta de nuevo.' }, { status: 502 })
    }
    return NextResponse.json({ ok: true, modo, clave_temporal: clave })
  }

  const { data: cuenta, error: errCuenta } = await admin.auth.admin.getUserById(objetivo.id)
  if (errCuenta || !cuenta?.user) {
    await logError({ mensaje: `No se encontró la cuenta de Auth de ${objetivo.id}: ${errCuenta?.message ?? 'sin usuario'}`, archivo: ARCHIVO, usuario: perfil.email })
    return NextResponse.json({ error: 'No se encontró la cuenta de acceso de este usuario.' }, { status: 404 })
  }

  let errEnvio: { message: string } | null = null
  if (!cuenta.user.email_confirmed_at) {
    const { error } = await admin.auth.admin.inviteUserByEmail(objetivo.email, { redirectTo })
    errEnvio = error
  } else {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { error } = await anon.auth.resetPasswordForEmail(objetivo.email, { redirectTo })
    errEnvio = error
  }
  if (errEnvio) {
    await logError({ mensaje: `Fallo al reenviar acceso a ${objetivo.email}: ${errEnvio.message}`, archivo: ARCHIVO, usuario: perfil.email })
    return NextResponse.json({ error: 'No se pudo enviar el correo. Prueba con «clave temporal».' }, { status: 502 })
  }
  return NextResponse.json({ ok: true, modo })
}
