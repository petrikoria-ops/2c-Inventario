import type { SupabaseClient } from '@supabase/supabase-js'
import type { ItemSolicitud } from './form'

export async function itemsDeSolicitud(sb: SupabaseClient, solicitudId: number): Promise<{ items: ItemSolicitud[]; error: any }> {
  const { data, error } = await sb.from('solicitudes_compra_items')
    .select('id, material_id, codigo, descripcion, unidad, cantidad_pedida').eq('solicitud_id', solicitudId).order('id')
  if (error) return { items: [], error }
  const ids = (data ?? []).map(i => i.id)
  const rec = ids.length ? await sb.from('v_solicitud_item_recibido').select('solicitud_item_id, recibido').in('solicitud_item_id', ids) : { data: [], error: null }
  if (rec.error) return { items: [], error: rec.error }
  const recibido = new Map((rec.data ?? []).map((r: any) => [Number(r.solicitud_item_id), Number(r.recibido)]))
  return {
    error: null,
    items: (data ?? []).map(i => ({
      id: i.id, material_id: i.material_id, codigo: i.codigo, descripcion: i.descripcion, unidad: i.unidad,
      pedida: Number(i.cantidad_pedida), recibido: recibido.get(i.id) ?? 0,
    })),
  }
}
