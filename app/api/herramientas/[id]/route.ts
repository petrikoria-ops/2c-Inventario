import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function PUT(req: NextRequest, { params }: Ctx) {
  const denegado = await requireModificar('herramientas')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { error } = await sb.from('herramientas').update(await req.json()).eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/herramientas/[id]/route.ts')
  return NextResponse.json({ ok: true })
}

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('herramientas')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { error } = await sb.from('herramientas').update({ activo: false }).eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/herramientas/[id]/route.ts')
  return NextResponse.json({ ok: true })
}
