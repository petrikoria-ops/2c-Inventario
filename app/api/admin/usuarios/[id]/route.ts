import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { logError } from '@/lib/errors/logError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

const CAMPOS_PERMITIDOS = [
  'departamento', 'puesto', 'nivel_acceso', 'activo',
  'sec_licencia_numero', 'sec_licencia_clase', 'sec_licencia_vencimiento',
  'puede_enviar_mensajes',
] as const

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || (perfil.nivel_acceso !== 'admin_software' && perfil.nivel_acceso !== 'master')) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  }

  const body = await req.json()
  const fields: Record<string, unknown> = {}
  for (const campo of CAMPOS_PERMITIDOS) {
    if (campo in body) fields[campo] = body[campo]
  }
  if (Object.keys(fields).length === 0) {
    return NextResponse.json({ error: 'Nada que actualizar.' }, { status: 400 })
  }

  // Nadie puede cambiar su propio nivel de acceso ni su propio estado
  // activo/inactivo — evita que un admin se bloquee o se auto-escale sin
  // que otro lo apruebe. Comparar contra el valor actual (no solo la
  // presencia del campo) para no romper la edición normal de
  // departamento/puesto, que el formulario envía junto al resto.
  if (params.id === perfil.id) {
    if ('activo' in fields && fields.activo !== perfil.activo) {
      return NextResponse.json({ error: 'No puedes cambiar tu propio estado de cuenta.' }, { status: 400 })
    }
    if ('nivel_acceso' in fields && fields.nivel_acceso !== perfil.nivel_acceso) {
      return NextResponse.json({ error: 'No puedes cambiar tu propio nivel de acceso.' }, { status: 400 })
    }
  }

  // "master" es el nivel de mayor privilegio del sistema — solo alguien que
  // ya es master puede otorgarlo, para que no quede a un clic de cualquier
  // admin_software.
  if (fields.nivel_acceso === 'master' && perfil.nivel_acceso !== 'master') {
    return NextResponse.json({ error: 'Solo un usuario master puede asignar el nivel master.' }, { status: 403 })
  }

  // `perfiles` ya no se puede escribir con la sesión del usuario (la base solo
  // deja leer): se escribe con la llave de servicio, después de las
  // comprobaciones de arriba. El trigger perfiles_guardia de la base es la
  // segunda barrera si alguien reabre la escritura por otro camino.
  const admin = getSupabaseAdmin()

  // La cuenta de un master solo la modifica otro master (un admin_software no
  // puede desactivar ni degradar al dueño).
  if (perfil.nivel_acceso !== 'master') {
    const { data: objetivo } = await admin.from('perfiles').select('nivel_acceso').eq('id', params.id).maybeSingle()
    if (objetivo?.nivel_acceso === 'master') {
      return NextResponse.json({ error: 'Solo un usuario master puede modificar la cuenta de otro master.' }, { status: 403 })
    }
  }

  const { error } = await admin.from('perfiles').update(fields).eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/admin/usuarios/[id]/route.ts')

  // Desactivar debe revocar el acceso real, no solo la fila en `perfiles`
  // (getPerfil() ya filtra por activo=true, pero una sesión ya emitida
  // sigue siendo válida ante Supabase Auth hasta que se banee la cuenta).
  if (fields.activo === false || fields.activo === true) {
    const { error: errBan } = await admin.auth.admin.updateUserById(params.id, {
      ban_duration: fields.activo === false ? '876000h' : 'none',
    })
    if (errBan) {
      await logError({ mensaje: `Perfil ${params.id} actualizado, pero falló el ban de Auth: ${errBan.message}`, archivo: 'app/api/admin/usuarios/[id]/route.ts', usuario: perfil.email })
      return NextResponse.json({ error: 'Perfil actualizado, pero falló revocar el acceso de la cuenta. Intenta de nuevo.' }, { status: 500 })
    }
  }

  return NextResponse.json({ ok: true })
}
