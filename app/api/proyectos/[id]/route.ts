import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function GET(_: NextRequest, { params }: Ctx) {
  const sb = getSupabaseServer()
  const { data: proy } = await sb.from('proyectos').select('*').eq('id', params.id).single()
  if (!proy) return NextResponse.json({ error: 'Proyecto no encontrado' }, { status: 404 })
  const { data: movs } = await sb.from('movimientos')
    .select('*,materiales(codigo,descripcion,unidad)')
    .eq('proyecto_id', params.id)
    .order('fecha', { ascending: false })
  return NextResponse.json({ ...proy, movimientos: movs ?? [] })
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const denegado = await requireModificar('proyectos')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb.from('proyectos').update(await req.json()).eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/proyectos/[id]/route.ts')
  return NextResponse.json({ ok: true })
}

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('proyectos')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb.from('proyectos').delete().eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/proyectos/[id]/route.ts')
  return NextResponse.json({ ok: true })
}
