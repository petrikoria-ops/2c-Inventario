import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// DELETE /api/herramientas/bulk  — soft-delete múltiples ids
// PATCH  /api/herramientas/bulk  — actualizar campos en múltiples ids

export async function DELETE(req: NextRequest) {
  const denegado = await requireEliminar('herramientas')
  if (denegado) return denegado
  const { ids }: { ids: number[] } = await req.json()
  if (!ids?.length) return NextResponse.json({ error: 'ids requeridos' }, { status: 400 })

  const sb = getSupabaseServer()
  const { error } = await sb
    .from('herramientas')
    .update({ activo: false })
    .in('id', ids)

  if (error) return await respuestaError(error, 'app/api/herramientas/bulk/route.ts')
  return NextResponse.json({ ok: true, deleted: ids.length })
}

export async function PATCH(req: NextRequest) {
  const denegado = await requireModificar('herramientas')
  if (denegado) return denegado
  const { ids, fields }: { ids: number[]; fields: Record<string, unknown> } = await req.json()
  if (!ids?.length)    return NextResponse.json({ error: 'ids requeridos' }, { status: 400 })
  if (!fields || !Object.keys(fields).length)
    return NextResponse.json({ error: 'fields requeridos' }, { status: 400 })

  const sb = getSupabaseServer()
  const { error } = await sb
    .from('herramientas')
    .update(fields)
    .in('id', ids)

  if (error) return await respuestaError(error, 'app/api/herramientas/bulk/route.ts')
  return NextResponse.json({ ok: true, updated: ids.length })
}
