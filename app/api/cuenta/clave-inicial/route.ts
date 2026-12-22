import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { validarClave } from '@/lib/auth/clave'
import { PERFIL_COOKIE } from '@/lib/auth/cookiePerfil'
import { logError } from '@/lib/errors/logError'

export const dynamic = 'force-dynamic'

const ARCHIVO = 'app/api/cuenta/clave-inicial/route.ts'

// /crear-password → primera clave propia. Sirve para quien llega por el link de
// invitación (no tiene clave actual) o entró con una clave temporal. Solo
// funciona mientras el perfil tenga debe_cambiar_clave = true: una sesión
// robada NO puede usar esta ruta para cambiar la clave de una cuenta normal
// (para eso está /api/cuenta/clave, que pide la clave actual).
export async function POST(req: NextRequest) {
  const sb = getSupabaseServer()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Tu sesión no es válida. Abre de nuevo el enlace del correo.' }, { status: 401 })

  const admin = getSupabaseAdmin()
  const { data: perfil } = await admin
    .from('perfiles').select('id,email,activo,debe_cambiar_clave').eq('id', user.id).maybeSingle()
  if (!perfil || !perfil.activo) {
    return NextResponse.json({ error: 'Tu cuenta no está activa.' }, { status: 403 })
  }
  if (!perfil.debe_cambiar_clave) {
    return NextResponse.json({ error: 'Tu cuenta ya tiene contraseña. Para cambiarla usa «Mi cuenta».' }, { status: 409 })
  }

  const body = await req.json().catch(() => null)
  const motivo = validarClave(body?.nueva)
  if (motivo) return NextResponse.json({ error: motivo }, { status: 400 })

  const { error } = await admin.auth.admin.updateUserById(user.id, { password: body.nueva })
  if (error) {
    await logError({ mensaje: `Fallo al fijar la clave inicial de ${user.id}: ${error.message}`, archivo: ARCHIVO, usuario: perfil.email })
    return NextResponse.json({ error: 'No se pudo guardar la contraseña. Intenta de nuevo.' }, { status: 502 })
  }
  const { error: errMarca } = await admin.from('perfiles').update({ debe_cambiar_clave: false }).eq('id', user.id)
  if (errMarca) {
    await logError({ mensaje: `Clave fijada pero no se pudo limpiar debe_cambiar_clave de ${user.id}: ${errMarca.message}`, archivo: ARCHIVO, usuario: perfil.email })
    return NextResponse.json({ error: 'La contraseña se guardó, pero hubo un problema al terminar. Cierra sesión y vuelve a entrar.' }, { status: 500 })
  }

  const res = NextResponse.json({ ok: true })
  res.cookies.delete(PERFIL_COOKIE)
  return res
}
