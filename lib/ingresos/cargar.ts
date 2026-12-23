import type { SupabaseClient } from '@supabase/supabase-js'
import type { CabeceraIngreso } from './form'

// Datos de apoyo del formulario de ingresos: proveedores, ubicaciones y compras con saldo por recibir.
export async function cargarApoyo(sb: SupabaseClient) {
  const [prov, ubi, lug, sol] = await Promise.all([
    sb.from('proveedores').select('id, nombre').eq('activo', true).order('nombre'),
    sb.from('ubicaciones').select('id, codigo, nombre, lugar_id').eq('activo', true).eq('es_sistema', false).order('codigo'),
    sb.from('lugares').select('id, nombre'),
    sb.from('solicitudes_compra').select('id, numero, estado, obra').order('id', { ascending: false }).limit(80),
  ])
  const lugar = new Map((lug.data ?? []).map(l => [l.id, l.nombre]))
  // Solo las compras con algún ítem (ligado a un material) que aún no se recibió completo.
  const ids = (sol.data ?? []).map(s => s.id)
  const items = ids.length
    ? await sb.from('solicitudes_compra_items').select('id, solicitud_id, material_id, cantidad_pedida').in('solicitud_id', ids)
    : { data: [] as any[] }
  const itemIds = (items.data ?? []).map((i: any) => i.id)
  const rec = itemIds.length
    ? await sb.from('v_solicitud_item_recibido').select('solicitud_item_id, recibido').in('solicitud_item_id', itemIds)
    : { data: [] as any[] }
  const recibido = new Map((rec.data ?? []).map((r: any) => [Number(r.solicitud_item_id), Number(r.recibido)]))
  const conSaldo = new Set(
    (items.data ?? []).filter((i: any) => i.material_id != null && Number(i.cantidad_pedida) > (recibido.get(i.id) ?? 0)).map((i: any) => i.solicitud_id),
  )
  return {
    error: prov.error || ubi.error || sol.error,
    proveedores: (prov.data ?? []) as { id: number; nombre: string }[],
    ubicaciones: (ubi.data ?? []).map(u => ({ id: u.id, codigo: u.codigo, nombre: u.nombre, lugar: lugar.get(u.lugar_id) ?? '' })),
    solicitudes: (sol.data ?? []).filter(s => conSaldo.has(s.id)) as { id: number; numero: string; estado: string; obra: string | null }[],
  }
}

export const cabeceraVacia: CabeceraIngreso = {
  proveedor_id: null, proveedor_nombre: '', documento_tipo: '', documento_numero: '', solicitud_id: null, ubicacion_id: null, notas: '',
}
