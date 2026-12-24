import type { SupabaseClient } from '@supabase/supabase-js'

// Cargadores de la clasificación ABC y el conteo cíclico (parte F). Si falta la migración devuelven null/[]:
// la pantalla avisa en vez de romperse.
export interface ConfigAbc {
  dias_a: number; dias_b: number; dias_c: number; corte_a: number; corte_b: number
  ventana_meses: number; ubicaciones_por_dia: number; actualizado_por: string | null; actualizado_en: string
}
export interface ResumenCiclico {
  materiales: number; vencidos: number; nunca: number
  a_vencidos: number; b_vencidos: number; c_vencidos: number
  a_total: number; b_total: number; c_total: number
  sin_clase: number; ubicaciones_pendientes: number
  abierto: { id: number; folio: string; estado: string } | null
}
export interface UbicacionCiclica {
  id: number; codigo: string; nombre: string | null; vencidos: number; materiales: number; nunca: number; peor_clase: string | null; atraso_max: number | null
}
export interface FilaAbc {
  material_id: number; codigo: string; descripcion: string; clase: 'A' | 'B' | 'C' | null; origen: 'auto' | 'manual' | null
  valor: number | null; nota: string | null; ultimo: string | null
}
export interface SesionCiclica { id: number; folio: string; nombre: string; estado: string; creado_en: string }

export async function cargarConfigAbc(sb: SupabaseClient): Promise<ConfigAbc | null> {
  const { data, error } = await sb.from('abc_config').select('*').eq('id', 1).maybeSingle()
  if (error || !data) return null
  const d = data as Record<string, unknown>
  return { ...(d as unknown as ConfigAbc), corte_a: Number(d.corte_a), corte_b: Number(d.corte_b) }
}

export async function cargarResumenCiclico(sb: SupabaseClient, lugar: number): Promise<ResumenCiclico | null> {
  const { data, error } = await sb.rpc('conteo_ciclico_resumen', { p_lugar: lugar })
  return error || !data ? null : (data as ResumenCiclico)
}

export async function cargarPendienteCiclico(sb: SupabaseClient, lugar: number): Promise<UbicacionCiclica[]> {
  const { data, error } = await sb.rpc('conteo_ciclico_pendiente', { p_lugar: lugar })
  if (error || !data) return []
  return (data as Record<string, any>[]).map(r => ({
    id: r.o_ubicacion_id, codigo: r.o_codigo, nombre: r.o_nombre, vencidos: r.o_vencidos, materiales: r.o_materiales,
    nunca: r.o_nunca, peor_clase: r.o_peor_clase, atraso_max: r.o_atraso_max,
  }))
}

export function filaAbc(r: Record<string, any>): FilaAbc {
  return {
    material_id: r.o_material_id, codigo: r.o_codigo, descripcion: r.o_descripcion, clase: r.o_clase, origen: r.o_origen,
    valor: r.o_valor == null ? null : Number(r.o_valor), nota: r.o_nota, ultimo: r.o_ultimo,
  }
}

export async function cargarListaAbc(sb: SupabaseClient, limite = 50): Promise<{ filas: FilaAbc[]; total: number }> {
  const { data, error } = await sb.rpc('abc_lista', { p_q: null, p_clase: null, p_limite: limite, p_desde: 0 })
  if (error || !data) return { filas: [], total: 0 }
  const rows = data as Record<string, any>[]
  return { filas: rows.map(filaAbc), total: rows.length ? Number(rows[0].o_total) : 0 }
}

export async function cargarSesionesCiclicas(sb: SupabaseClient, lugar: number): Promise<SesionCiclica[]> {
  const { data } = await sb.from('conteo_sesiones').select('id, folio, nombre, estado, creado_en').eq('origen', 'ciclico').eq('lugar_id', lugar).order('id', { ascending: false }).limit(8)
  return (data ?? []) as SesionCiclica[]
}
