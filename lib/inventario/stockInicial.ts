import type { SupabaseClient } from '@supabase/supabase-js'
import { mensajeSeguro } from '@/lib/errors/respuestaError'

// El stock SOLO cambia vía registrar_movimiento (con historial, en una transacción). Un material nuevo nace
// con stock 0 y su existencia inicial entra como un movimiento de «entrada». Lo usan: POST /api/materiales,
// /api/materiales/upsert y /api/importar/execute.
export const MOTIVO_STOCK_INICIAL = 'Stock inicial (alta de material)'

export interface ErrorStockInicial { codigo: string; error: string }

/** Registra la entrada de stock inicial de materiales ya creados (por código). Devuelve los que fallaron. */
export async function registrarStockInicial(
  sb: SupabaseClient,
  pendientes: Map<string, number>,
  motivo: string = MOTIVO_STOCK_INICIAL,
): Promise<ErrorStockInicial[]> {
  const errores: ErrorStockInicial[] = []
  const falla = (codigo: string, e: unknown) =>
    errores.push({ codigo, error: 'Material creado, pero no se pudo registrar su stock inicial: ' + mensajeSeguro(e as never) })

  const codigos = Array.from(pendientes.keys())
  const ids = new Map<string, number>()
  for (let i = 0; i < codigos.length; i += 200) {
    const trozo = codigos.slice(i, i + 200)
    const { data, error } = await sb.from('materiales').select('id,codigo').in('codigo', trozo)
    if (error) { trozo.forEach(c => falla(c, error)); continue }
    ;(data ?? []).forEach((m: { id: number; codigo: string }) => ids.set(m.codigo, m.id))
  }

  const cola = Array.from(ids.entries())
  const LOTE = 8
  for (let i = 0; i < cola.length; i += LOTE) {
    await Promise.all(cola.slice(i, i + LOTE).map(async ([codigo, id]) => {
      const { error } = await sb.rpc('registrar_movimiento', {
        p_material_id: id, p_tipo: 'entrada', p_cantidad: pendientes.get(codigo), p_motivo: motivo,
      })
      if (error) falla(codigo, error)
    }))
  }
  return errores
}
