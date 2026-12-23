// Copia del catálogo de materiales en el celular (solo id, código, descripción y unidad — NUNCA stock ni precios).
// Sirve para reconocer un código al instante y también sin señal. Si el código no está en la copia
// (material nuevo), se consulta al servidor.
import type { Almacen } from './cola'

export interface MaterialLigero { id: number; codigo: string; descripcion: string; unidad: string }

const CLAVE = 'conteo:catalogo:v1'
export const VIGENCIA_MS = 6 * 60 * 60 * 1000

export function leerCatalogo(a: Almacen): { en: number; materiales: MaterialLigero[] } | null {
  try {
    const v = JSON.parse(a.getItem(CLAVE) ?? 'null')
    return v && Array.isArray(v.materiales) && typeof v.en === 'number' ? v : null
  } catch { return null }
}

export function guardarCatalogo(a: Almacen, materiales: MaterialLigero[], en = Date.now()): void {
  try { a.setItem(CLAVE, JSON.stringify({ en, materiales })) } catch { /* sin espacio: se seguirá consultando al servidor */ }
}

export function estaVencido(c: { en: number } | null, ahora = Date.now()): boolean {
  return !c || ahora - c.en > VIGENCIA_MS
}

const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

export function buscarExacto(materiales: MaterialLigero[], codigo: string): MaterialLigero | null {
  const c = norm(codigo)
  return c ? materiales.find(m => norm(m.codigo) === c) ?? null : null
}

/** Todas las palabras escritas deben aparecer en el código o la descripción. Máx. 20 (los de código más corto primero). */
export function buscarTexto(materiales: MaterialLigero[], q: string, max = 20): MaterialLigero[] {
  const palabras = norm(q).split(/\s+/).filter(Boolean)
  if (palabras.length === 0 || norm(q).length < 2) return []
  const r: MaterialLigero[] = []
  for (const m of materiales) {
    const h = norm(m.codigo + ' ' + m.descripcion)
    if (palabras.every(p => h.includes(p))) r.push(m)
  }
  return r.sort((x, y) => x.codigo.length - y.codigo.length || x.codigo.localeCompare(y.codigo)).slice(0, max)
}
