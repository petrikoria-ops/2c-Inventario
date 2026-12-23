import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

export async function GET(
  _: NextRequest,
  { params }: { params: { id: string } }
) {
  const apagado = await requireActivo('compras')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const { data, error } = await sb
    .from('solicitudes_compra')
    .select('*, solicitudes_compra_items(*)')
    .eq('id', params.id)
    .single()

  if (error) return await respuestaError(error, 'app/api/solicitudes/[id]/route.ts')
  return NextResponse.json(data)
}

export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const denegado = await requireModificar('compras')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const body = await req.json()

  // Sólo permite actualizar campos seguros
  const allowed: Record<string, unknown> = {}
  if ('estado'        in body) allowed.estado        = body.estado
  if ('observaciones' in body) allowed.observaciones  = body.observaciones

  const { data, error } = await sb
    .from('solicitudes_compra')
    .update(allowed)
    .eq('id', params.id)
    .select()
    .single()

  if (error) return await respuestaError(error, 'app/api/solicitudes/[id]/route.ts')
  return NextResponse.json(data)
}

export async function DELETE(
  _: NextRequest,
  { params }: { params: { id: string } }
) {
  const denegado = await requireEliminar('compras')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { error } = await sb
    .from('solicitudes_compra')
    .delete()
    .eq('id', params.id)

  if (error) return await respuestaError(error, 'app/api/solicitudes/[id]/route.ts')
  return NextResponse.json({ ok: true })
}
