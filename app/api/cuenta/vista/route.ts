import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { esModo, MODO_COOKIE, MODO_COOKIE_OPCIONES } from '@/lib/temas/modo'
import { logError } from '@/lib/errors/logError'

export const dynamic = 'force-dynamic'

const ARCHIVO = 'app/api/cuenta/vista/route.ts'

// «Mi cuenta → Vista»: guarda el modo de color de la persona que inició sesión.
// Solo toca SU fila (la RLS lo impone). Si la tabla aún no existe en la base, el modo igual
// queda en la cookie del navegador y el fallo se registra, sin molestar al usuario.
export async function PUT(req: NextRequest) {
  const sb = getSupabaseServer()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Tu sesión no es válida. Vuelve a iniciar sesión.' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const modo = body?.modo
  if (!esModo(modo)) return NextResponse.json({ error: 'Modo no válido.' }, { status: 400 })

  let guardado = true
  try {
    const { data, error } = await sb.from('preferencias_usuario').update({ modo }).eq('usuario_id', user.id).select('usuario_id')
    if (error) throw error
    if (!data || data.length === 0) {
      const { error: errIns } = await sb.from('preferencias_usuario').insert({ usuario_id: user.id, modo })
      if (errIns) throw errIns
    }
  } catch (err) {
    guardado = false
    await logError({ mensaje: `No se pudo guardar la preferencia de vista: ${err instanceof Error ? err.message : String(err)}`, archivo: ARCHIVO })
  }

  const res = NextResponse.json({ ok: true, modo, guardado })
  res.cookies.set(MODO_COOKIE, modo, MODO_COOKIE_OPCIONES)
  return res
}
