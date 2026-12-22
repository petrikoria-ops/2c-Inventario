import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil } from '@/lib/auth/permisos.server'
import { validarClave } from '@/lib/auth/clave'
import { PERFIL_COOKIE } from '@/lib/auth/cookiePerfil'
import { logError } from '@/lib/errors/logError'

export const dynamic = 'force-dynamic'

const ARCHIVO = 'app/api/cuenta/clave/route.ts'

// «Mi cuenta» → cambiar contraseña. Verifica la clave ACTUAL con un cliente
// aparte (no toca la sesión del navegador) y recién entonces cambia la clave.
export async function POST(req: NextRequest) {
  const sb = getSupabaseServer()
  const { data: { user } } = await sb.auth.getUser()
  const perfil = await getPerfil()
  if (!user || !user.email || !perfil) {
    return NextResponse.json({ error: 'Tu sesión no es válida. Vuelve a iniciar sesión.' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const actual = body?.actual
  const nueva = body?.nueva
  if (typeof actual !== 'string' || actual.length === 0 || actual.length > 128) {
    return NextResponse.json({ error: 'Escribe tu contraseña actual.' }, { status: 400 })
  }
  const motivo = validarClave(nueva)
  if (motivo) return NextResponse.json({ error: motivo }, { status: 400 })
  if (nueva === actual) {
    return NextResponse.json({ error: 'La contraseña nueva debe ser distinta de la actual.' }, { status: 400 })
  }

  const verificador = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error: errActual } = await verificador.auth.signInWithPassword({ email: user.email, password: actual })
  if (errActual) {
    return NextResponse.json({ error: 'La contraseña actual no es correcta.' }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  const { error } = await admin.auth.admin.updateUserById(user.id, { password: nueva as string })
  if (error) {
    await logError({ mensaje: `Fallo al cambiar la clave de ${user.id}: ${error.message}`, archivo: ARCHIVO, usuario: perfil.email })
    return NextResponse.json({ error: 'No se pudo cambiar la contraseña. Intenta de nuevo.' }, { status: 502 })
  }
  if (perfil.debe_cambiar_clave) {
    await admin.from('perfiles').update({ debe_cambiar_clave: false }).eq('id', user.id)
  }

  const res = NextResponse.json({ ok: true })
  res.cookies.delete(PERFIL_COOKIE) // que el middleware vuelva a leer el perfil
  return res
}
