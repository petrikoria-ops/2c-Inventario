import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { escapeOrFilterValue } from '@/lib/utils'
import { requireCrear } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sb = getSupabaseServer()
  const { searchParams: p } = new URL(req.url)
  const q     = p.get('q') ?? ''
  const limit = parseInt(p.get('limit') ?? '50')
  const page  = Math.max(1, parseInt(p.get('page') ?? '1'))
  const offset = (page - 1) * limit

  let query = sb
    .from('vales_despacho')
    .select(
      '*, proyectos(ot,nombre), vales_despacho_items(id)',
      { count: 'exact' }
    )

  if (q) {
    const safeQ = escapeOrFilterValue(q)
    query = query.or(`numero.ilike."%${safeQ}%",usuario.ilike."%${safeQ}%"`)
  }

  const { data, count, error } = await query
    .order('fecha', { ascending: false })
    .range(offset, offset + limit - 1)

  if (error) return await respuestaError(error, 'app/api/salidas/route.ts')
  return NextResponse.json({ data: data ?? [], total: count ?? 0, page, limit })
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('movimientos')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { items, proyecto_id, usuario, motivo, observaciones } = await req.json()

  if (!items?.length) return NextResponse.json({ error: 'Sin ítems' }, { status: 400 })

  // Folio, vale, ítems, movimientos y descuento de stock en UNA transacción
  // (crear_vale_despacho, migración 20261222130000): o queda todo, o no queda nada.
  // `usuario` del formulario es «Solicitado por» (texto libre del vale); quién registra
  // de verdad sale de la sesión dentro de la función.
  const payload = items.map((i: any) => ({
    material_id:        i.material_id,
    cantidad_entregada: Number(i.cantidad_entregada),
    codigo:             i.codigo ?? null,
    descripcion:        i.descripcion ?? null,
    unidad:             i.unidad ?? null,
    ubicacion_id:       i.ubicacion_id ?? null,
  }))

  const { data, error } = await sb.rpc('crear_vale_despacho', {
    p_items:          payload,
    p_proyecto_id:    proyecto_id || null,
    p_solicitado_por: usuario || null,
    p_motivo:         motivo || null,
    p_observaciones:  observaciones || null,
    p_exigir_ubicacion: true,   // desde la fase 4 cada ítem debe decir de qué ubicación sale
  })
  if (error) return respuestaError(error, 'api/salidas POST')

  const vale = (Array.isArray(data) ? data[0] : data) as { o_vale_id: number; o_numero: string }
  return NextResponse.json({ id: vale.o_vale_id, numero: vale.o_numero }, { status: 201 })
}
