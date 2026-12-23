import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil } from '@/lib/auth/permisos.server'
import { esClaveFuncionalidad, esEstadoModulo } from '@/lib/modulos/catalogo'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// Interruptor por módulo: SOLO el Administrador de software lo cambia (ni siquiera un master).
// Escribe con la llave de servicio porque la tabla no admite escritura con la sesión del usuario.
export async function PUT(req: NextRequest) {
  const perfil = await getPerfil()
  if (!perfil || perfil.nivel_acceso !== 'admin_software') {
    return NextResponse.json({ error: 'Solo el Administrador de software puede cambiar esto.' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const clave = body?.clave
  const estado = body?.estado
  if (!esClaveFuncionalidad(clave) || !esEstadoModulo(estado)) {
    return NextResponse.json({ error: 'Parámetros inválidos' }, { status: 400 })
  }

  const sb = getSupabaseAdmin()
  const { data, error } = await sb
    .from('modulos_estado')
    .upsert({ clave, estado, actualizado_por: perfil.id }, { onConflict: 'clave' })
    .select('clave, estado, actualizado_en')
    .single()

  if (error) return await respuestaError(error, 'app/api/admin/modulos/route.ts')
  return NextResponse.json(data)
}
