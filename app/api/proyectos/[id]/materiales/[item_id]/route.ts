import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; item_id: string } }

export async function PUT(req: NextRequest, { params }: Ctx) {
  const denegado = await requireModificar('proyectos')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { cantidad_requerida, notas } = await req.json()
  const { error } = await sb
    .from('proyectos_materiales')
    .update({ cantidad_requerida, notas })
    .eq('id', params.item_id)
    .eq('proyecto_id', params.id)

  if (error) return await respuestaError(error, 'app/api/proyectos/[id]/materiales/[item_id]/route.ts')
  return NextResponse.json({ ok: true })
}

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('proyectos')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb
    .from('proyectos_materiales')
    .delete()
    .eq('id', params.item_id)
    .eq('proyecto_id', params.id)

  if (error) return await respuestaError(error, 'app/api/proyectos/[id]/materiales/[item_id]/route.ts')
  return NextResponse.json({ ok: true })
}
