import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

export async function GET() {
  const apagado = await requireActivo('compras')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  // Intenta traer la obra vinculada (proyecto_id, migration_solicitudes_proyecto_fk.sql).
  // Si esa migración todavía no corrió en esta base, el embed de `proyectos`
  // falla porque PostgREST no encuentra la relación — se reintenta sin él
  // para que la lista de solicitudes nunca se rompa por una migración
  // pendiente, igual que el resto de columnas opcionales de esta tabla.
  let { data, error } = await sb
    .from('solicitudes_compra')
    .select('*, solicitudes_compra_items(id), proyectos(id,ot,nombre)')
    .order('creado_en', { ascending: false })

  if (error) {
    ({ data, error } = await sb
      .from('solicitudes_compra')
      .select('*, solicitudes_compra_items(id)')
      .order('creado_en', { ascending: false }))
  }

  if (error) return await respuestaError(error, 'app/api/solicitudes/route.ts')

  const result = (data ?? []).map(s => ({
    ...s,
    items_count: (s.solicitudes_compra_items as any[])?.length ?? 0,
    solicitudes_compra_items: undefined,
  }))

  return NextResponse.json(result)
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('compras')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { items, observaciones, obra, supervisor, visitador, fecha_entrega, proyecto_id } = await req.json()

  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: 'Se requiere al menos un ítem' }, { status: 400 })
  }

  // Folio SC-YYYY-NNN desde la base (siguiente_folio): sin «último + 1» en la ruta.
  const { data: folio, error: errFolio } = await sb.rpc('siguiente_folio', { p_prefijo: 'SC' })
  if (errFolio || !folio) return respuestaError(errFolio, 'api/solicitudes POST (folio)')
  const numero = folio as string

  // Crear solicitud
  // obra/supervisor/visitador/fecha_entrega solo se incluyen si vienen con
  // valor — así esta ruta sigue funcionando aunque esas columnas todavía no
  // existan en una base de datos donde no se haya corrido la migración.
  const insertPayload: Record<string, unknown> = { numero, observaciones: observaciones || null }
  if (obra)          insertPayload.obra = obra
  if (supervisor)    insertPayload.supervisor = supervisor
  if (visitador)     insertPayload.visitador = visitador
  if (fecha_entrega) insertPayload.fecha_entrega = fecha_entrega
  if (proyecto_id)   insertPayload.proyecto_id = proyecto_id

  const { data: sol, error: errSol } = await sb
    .from('solicitudes_compra')
    .insert(insertPayload)
    .select()
    .single()

  if (errSol) return await respuestaError(errSol, 'app/api/solicitudes/route.ts')

  // Insertar ítems
  const rows = items.map((item: any) => ({
    solicitud_id:       (sol as any).id,
    material_id:        item.material_id ?? null,
    codigo:             item.codigo,
    descripcion:        item.descripcion,
    unidad:             item.unidad || null,
    cantidad_pedida:    Number(item.cantidad_pedida) || 1,
    proveedor_sugerido: item.proveedor_sugerido || null,
    precio_unitario:    item.precio_unitario ? Number(item.precio_unitario) : null,
  }))

  const { error: errItems } = await sb.from('solicitudes_compra_items').insert(rows)
  if (errItems) return await respuestaError(errItems, 'app/api/solicitudes/route.ts')

  return NextResponse.json({ id: (sol as any).id, numero }, { status: 201 })
}
