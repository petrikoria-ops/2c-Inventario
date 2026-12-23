import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireEliminar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; trabajadorId: string } }

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('proyectos')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb
    .from('proyectos_trabajadores')
    .update({ activo: false })
    .eq('proyecto_id', params.id)
    .eq('trabajador_id', params.trabajadorId)

  if (error) return await respuestaError(error, 'app/api/proyectos/[id]/trabajadores/[trabajadorId]/route.ts')
  return NextResponse.json({ ok: true })
}
