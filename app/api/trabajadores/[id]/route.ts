import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar } from '@/lib/auth/permisos.server'

export const dynamic = 'force-dynamic'

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const denegado = await requireModificar('trabajadores')
  if (denegado) return denegado

  const sb   = getSupabaseServer()
  const body = await req.json()
  // perfil_id no se acepta aquí: el vínculo con una cuenta solo lo hace un admin (PUT …/cuenta).
  const { perfil_id: _perfilId, ...datos } = body ?? {}
  const { error } = await sb.from('trabajadores').update(datos).eq('id', params.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const denegado = await requireEliminar('trabajadores')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb.from('trabajadores').update({ activo: false }).eq('id', params.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
