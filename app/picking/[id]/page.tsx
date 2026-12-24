import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeMoverStock, esJefeDeBodegaOGerencia } from '@/lib/auth/permisos.server'
import type { LineaPicking } from '@/lib/picking/pedido'
import PantallaPicking from '@/components/picking/PantallaPicking'

export const metadata: Metadata = { title: 'Preparar pedido — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function PickingPedidoPage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  if (!puedeMoverStock(perfil)) redirect('/')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const sb = getSupabaseServer()
  const { data: p } = await sb
    .from('pedidos_bodega')
    .select('id, numero, estado, solicitante_nombre, observaciones, picking_por, picking_por_nombre, cerrado_con_faltante, proyectos(ot, nombre), pedidos_bodega_items(id, codigo, descripcion, unidad, cantidad_pedida, cantidad_reservada, cantidad_despachada)')
    .eq('id', id).maybeSingle()
  if (!p) notFound()

  const [{ data: ls }, { data: vs }] = await Promise.all([
    sb.from('picking_lineas')
      .select('id, orden, cantidad_sugerida, cantidad_preparada, estado, validacion, motivo_faltante, ubicaciones(codigo, nombre), materiales(codigo, descripcion, unidad)')
      .eq('pedido_id', id).eq('despachada', false).order('orden'),
    sb.from('pedidos_bodega_vales').select('vale_id, vales_despacho(numero)').eq('pedido_id', id).order('vale_id'),
  ])

  const lineas: LineaPicking[] = (ls ?? []).map((l: any) => ({
    id: l.id, orden: l.orden, ub_codigo: l.ubicaciones?.codigo ?? '?', ub_nombre: l.ubicaciones?.nombre ?? null,
    codigo: l.materiales?.codigo ?? '?', descripcion: l.materiales?.descripcion ?? '', unidad: l.materiales?.unidad ?? '',
    sugerida: Number(l.cantidad_sugerida), preparada: l.cantidad_preparada === null ? null : Number(l.cantidad_preparada),
    estado: l.estado, validacion: l.validacion, motivo_faltante: l.motivo_faltante,
  }))
  const vales = (vs ?? []).map((v: any) => ({ id: v.vale_id as number, numero: (v.vales_despacho?.numero ?? '') as string }))
  const proy: any = p.proyectos
  const items = ((p as any).pedidos_bodega_items ?? []).map((i: any) => ({
    id: i.id, codigo: i.codigo, descripcion: i.descripcion, unidad: i.unidad ?? '',
    pedida: Number(i.cantidad_pedida), reservada: Number(i.cantidad_reservada), despachada: Number(i.cantidad_despachada),
  }))

  return (
    <PantallaPicking
      pedido={{
        id: p.id, numero: p.numero, estado: p.estado, solicitante: p.solicitante_nombre, observaciones: p.observaciones,
        pickingPor: p.picking_por, pickingPorNombre: p.picking_por_nombre, cerradoConFaltante: !!p.cerrado_con_faltante,
        obra: proy ? `${proy.ot} — ${proy.nombre}` : null,
      }}
      items={items} lineas={lineas} vales={vales} yo={perfil.id} esEncargado={esJefeDeBodegaOGerencia(perfil)}
    />
  )
}
