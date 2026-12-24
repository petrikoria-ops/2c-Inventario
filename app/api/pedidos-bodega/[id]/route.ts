import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, requireModificar, esJefeDeBodegaOGerencia } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/pedidos-bodega/[id]/route.ts'
const SELECT = '*, pedidos_bodega_items(*), proyectos(id,ot,nombre)'

type Ctx = { params: { id: string } }

export async function GET(_: NextRequest, { params }: Ctx) {
  const sb = getSupabaseServer()
  const { data, error } = await sb.from('pedidos_bodega').select(SELECT).eq('id', params.id).single()
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json(data)
}

// Cambios de estado (desde la fase 4 los hace la base, con funciones que revisan el permiso y mueven la reserva):
//   { estado: 'aprobado', aceptar_parcial? }  → aprobar_pedido_bodega: reserva el stock (solo Encargado de bodega o Gerencia)
//   { estado: 'rechazado', motivo? }          → rechazar_pedido_bodega: libera la reserva (ídem)
//   { estado: 'cancelado' }                   → cancelar_pedido_bodega: quien pidió (antes de prepararlo) o el Encargado
//   { reservar: true, aceptar_parcial? }      → reservar_pedido_bodega: completa la reserva de un pedido ya aprobado
//   { observaciones }                         → solo texto (permiso de modificar pedidos)
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  const body = await req.json().catch(() => null)
  const id = Number(params.id)
  if (!body || !Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })

  const sb = getSupabaseServer()
  const parcial = body.aceptar_parcial === true

  if (body.estado === 'aprobado' || body.estado === 'rechazado' || body.reservar === true) {
    if (!esJefeDeBodegaOGerencia(perfil)) {
      return NextResponse.json({ error: 'Solo el Encargado de bodega o Gerencia puede aprobar, rechazar o reservar un pedido.' }, { status: 403 })
    }
    const { error } = body.reservar === true
      ? await sb.rpc('reservar_pedido_bodega', { p_id: id, p_aceptar_parcial: parcial })
      : body.estado === 'aprobado'
        ? await sb.rpc('aprobar_pedido_bodega', { p_id: id, p_aceptar_parcial: parcial })
        : await sb.rpc('rechazar_pedido_bodega', { p_id: id, p_motivo: typeof body.motivo === 'string' ? body.motivo.slice(0, 300) : null })
    if (error) return await respuestaError(error, ARCHIVO)
  } else if (body.estado === 'cancelado') {
    const { error } = await sb.rpc('cancelar_pedido_bodega', { p_id: id })
    if (error) return await respuestaError(error, ARCHIVO)
  } else if (body.estado !== undefined) {
    return NextResponse.json({ error: 'Ese cambio de estado no existe: el despacho se hace desde Preparar pedidos.' }, { status: 400 })
  } else {
    const denegado = await requireModificar('pedidos_bodega')
    if (denegado) return denegado
    if (typeof body.observaciones !== 'string') return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
    const { error } = await sb.from('pedidos_bodega').update({ observaciones: body.observaciones.slice(0, 1000) }).eq('id', id)
    if (error) return await respuestaError(error, ARCHIVO)
  }

  const { data, error } = await sb.from('pedidos_bodega').select(SELECT).eq('id', id).single()
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json(data)
}
