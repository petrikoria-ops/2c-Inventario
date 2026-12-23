import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function GET(_: NextRequest, { params }: Ctx) {
  const apagado = await requireActivo('tableros')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const { data, error } = await sb
    .from('tableros')
    .select('*, proyectos(id,ot,nombre), tableros_checklist(*)')
    .eq('id', params.id)
    .single()

  if (error) return await respuestaError(error, 'app/api/tableros/[id]/route.ts')
  return NextResponse.json(data)
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denegado = await requireModificar('tableros')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const body = await req.json()
  const patch: Record<string, unknown> = {}

  for (const campo of ['nombre', 'amperaje', 'requiere_fat_sat', 'estado']) {
    if (body[campo] !== undefined) patch[campo] = body[campo]
  }

  const { data, error } = await sb
    .from('tableros')
    .update(patch)
    .eq('id', params.id)
    .select('*, proyectos(id,ot,nombre)')
    .single()

  if (error) return await respuestaError(error, 'app/api/tableros/[id]/route.ts')
  return NextResponse.json(data)
}

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('tableros')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb.from('tableros').delete().eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/tableros/[id]/route.ts')
  return NextResponse.json({ ok: true })
}
