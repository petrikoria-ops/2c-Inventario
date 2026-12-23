import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denegado = await requireAdmin()
  if (denegado) return denegado

  const body = await req.json()
  const patch: Record<string, unknown> = {}
  for (const campo of ['ver', 'crear', 'modificar', 'eliminar', 'notas']) {
    if (campo in body) patch[campo] = body[campo]
  }

  const sb = getSupabaseAdmin()
  const { data, error } = await sb
    .from('permisos_usuario_overrides')
    .update(patch)
    .eq('id', params.id)
    .select('*,perfiles(nombre_completo,email)')
    .single()

  if (error) return await respuestaError(error, 'app/api/admin/permisos/overrides/[id]/route.ts')
  return NextResponse.json(data)
}

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireAdmin()
  if (denegado) return denegado

  const sb = getSupabaseAdmin()
  const { error } = await sb.from('permisos_usuario_overrides').delete().eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/admin/permisos/overrides/[id]/route.ts')
  return NextResponse.json({ ok: true })
}
