import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireEliminar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function GET(_: NextRequest, { params }: Ctx) {
  const sb = getSupabaseServer()
  const { data, error } = await sb
    .from('vales_despacho')
    .select('*, proyectos(ot,nombre,cliente), vales_despacho_items(*)')
    .eq('id', params.id)
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 404 })
  return NextResponse.json(data)
}

export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('movimientos')
  if (denegado) return denegado
  const sb = getSupabaseServer()

  // Revertir el stock de cada ítem (movimiento de devolución) y borrar el vale en UNA
  // transacción (eliminar_vale_despacho): ya no puede quedar el stock repuesto con el
  // vale vivo, ni el vale borrado con el stock sin reponer.
  const { data, error } = await sb.rpc('eliminar_vale_despacho', { p_vale_id: Number(params.id) })
  if (error) return respuestaError(error, 'api/salidas/[id] DELETE')
  return NextResponse.json({ ok: true, stockRevertido: data })
}
