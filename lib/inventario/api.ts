import { NextResponse } from 'next/server'
import { respuestaError, type ErrorDb } from '@/lib/errors/respuestaError'

export { entrada, idDe, UUID } from '@/lib/conteo/api'

// Igual que respuestaError, pero conserva el «hint» de las reglas de negocio que la pantalla del celular
// necesita distinguir (ej. 'ya_contado' → ofrecer Sumar/Reemplazar; 'stock_movido'; 'estado').
const HINTS_VISIBLES = new Set(['ya_contado', 'estado', 'existe', 'stock_movido', 'no_encontrado', 'datos', 'ya_existe', 'ocupada', 'nada_pendiente'])

export async function respuestaInventario(error: ErrorDb | null | undefined, archivo: string): Promise<NextResponse> {
  const r = await respuestaError(error, archivo)
  const hint = error?.code === 'P0001' && error.hint && HINTS_VISIBLES.has(error.hint) ? error.hint : null
  if (!hint) return r
  const cuerpo = await r.json().catch(() => ({}))
  return NextResponse.json({ ...cuerpo, hint }, { status: r.status })
}

export const numero = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export const texto = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null

export const fechaISO = (v: unknown): string | null =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
