export function num(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(n)
}

/** Texto que escribe la persona («1,5» o «1.5») → número. NaN si no es un número. */
export function leerCantidad(t: string): number {
  const limpio = t.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(limpio)) return NaN
  return Number(limpio)
}

export const NOMBRE_ESTADO: Record<string, string> = {
  abierta: 'Abierto', en_revision: 'En revisión', cerrada: 'Cerrado', anulada: 'Anulado',
}
