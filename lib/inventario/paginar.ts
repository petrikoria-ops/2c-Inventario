import type { SupabaseClient } from '@supabase/supabase-js'

// PostgREST devuelve como máximo 1.000 filas por consulta (también en las funciones). Un inventario general las
// pasa fácil: sin paginar, las pantallas de revisión y los Excel se cortarían en silencio. Estas ayudas piden
// página por página hasta agotar. Las consultas DEBEN tener un orden estable (id) para que las páginas no se solapen.
export const PAGINA = 1000
const TOPE = 200   // 200.000 filas: freno de seguridad ante un bucle infinito

export async function paginarRpc<T = any>(sb: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T[]> {
  const todas: T[] = []
  for (let i = 0; i < TOPE; i++) {
    const { data, error } = await sb.rpc(fn, args).range(i * PAGINA, (i + 1) * PAGINA - 1)
    if (error || !data) break
    todas.push(...(data as T[]))
    if ((data as T[]).length < PAGINA) break
  }
  return todas
}

/** `consulta(desde, hasta)` debe devolver la consulta ya filtrada y ordenada por una columna única, con .range(desde, hasta). */
export async function paginarTabla<T = any>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const todas: T[] = []
  for (let i = 0; i < TOPE; i++) {
    const { data, error } = await consulta(i * PAGINA, (i + 1) * PAGINA - 1)
    if (error || !data) break
    todas.push(...(data as T[]))
    if (data.length < PAGINA) break
  }
  return todas
}
