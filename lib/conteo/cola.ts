// Cola de líneas de conteo en el celular: el conteo NUNCA se pierde.
//
//  · Cada línea se guarda PRIMERO en el aparato (localStorage) con un client_id único y recién después
//    se envía. Si no hay señal, el servidor responde con error o la pestaña se cierra, la línea sigue en la
//    cola y se reenvía sola (al volver la señal y cada pocos segundos).
//  · Reenviar es seguro: el servidor reconoce el mismo client_id y no duplica.
//  · Estados: pendiente (por enviar / sin señal) → guardada (el servidor la tiene) o rechazada (el servidor
//    dijo que no, ej. la ubicación ya se cerró: se muestra el motivo y la persona decide).
//  Puro respecto de la red y el almacenamiento (se inyectan), para poder probarlo.

export type EstadoLinea = 'pendiente' | 'guardada' | 'rechazada'

export interface LineaCola {
  client_id: string
  sesion_id: number
  ubicacion_id: number
  ubicacion_codigo: string
  material_id: number | null
  etiqueta: string                 // lo que se ve en la lista: «CAB-12 · Cable 2,5 mm»
  cantidad: number
  modo: 'nuevo' | 'reemplazar' | 'sumar'   // «nuevo» solo lo usa el Proyecto de inventario: falla si ya hay conteo (no pisa en silencio)
  codigo_texto?: string | null
  descripcion_texto?: string | null
  creado_en: number
  estado: EstadoLinea
  intentos: number
  error?: string
  aviso?: string                   // ej. «reemplazó 7 contados por Ana»
  hint?: string                    // código de la regla que lo rechazó (ej. 'ya_contado'), para ofrecer qué hacer
  // Solo Proyecto de inventario (el conteo suelto no los manda):
  estado_item?: 'bueno' | 'danado' | 'obsoleto'
  nota?: string | null
  foto_path?: string | null
  propuesto_id?: number | null
  ronda?: number                   // ronda del conteo en que se tomó (para no confundir un reconteo con el conteo anterior)
}

export interface Almacen {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
}

export type Enviar = (l: LineaCola) => Promise<{ status: number; json: any } | null>   // null = sin red

const MAX_GUARDADAS = 60

export const claveCola = (sesion: number) => `conteo:cola:v1:${sesion}`

export function leerCola(a: Almacen, sesion: number): LineaCola[] {
  try {
    const v = JSON.parse(a.getItem(claveCola(sesion)) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch { return [] }
}

export function escribirCola(a: Almacen, sesion: number, cola: LineaCola[]): LineaCola[] {
  // Se conservan todas las pendientes/rechazadas y solo las últimas guardadas.
  const guardadas = cola.filter(l => l.estado === 'guardada').slice(-MAX_GUARDADAS)
  const resto = cola.filter(l => l.estado !== 'guardada')
  const final = [...guardadas, ...resto].sort((x, y) => x.creado_en - y.creado_en)
  a.setItem(claveCola(sesion), JSON.stringify(final))
  return final
}

export function agregarLinea(a: Almacen, sesion: number, nueva: Omit<LineaCola, 'estado' | 'intentos' | 'creado_en'> & { creado_en?: number }): LineaCola[] {
  const cola = leerCola(a, sesion)
  if (cola.some(l => l.client_id === nueva.client_id)) return cola   // doble clic: misma línea, una sola vez
  return escribirCola(a, sesion, [...cola, { ...nueva, creado_en: nueva.creado_en ?? Date.now(), estado: 'pendiente', intentos: 0 }])
}

/** Qué hacer con la respuesta del servidor. */
export function clasificar(status: number | null): 'guardada' | 'reintentar' | 'rechazada' {
  if (status === null) return 'reintentar'                         // sin red
  if (status >= 200 && status < 300) return 'guardada'
  if (status === 401 || status === 408 || status === 425 || status === 429 || status >= 500) return 'reintentar'   // sesión vencida, saturado, caído
  return 'rechazada'                                              // 400/403/404/409: el servidor entendió y dijo que no
}

function avisoDe(json: any): string | undefined {
  const a = json?.anterior
  if (a && typeof a.cantidad !== 'undefined') return `Había ${Number(a.cantidad)} contados${a.por ? ` por ${a.por}` : ''}`
  return undefined
}

/** Envía en orden las pendientes. Se detiene en la primera falla de red/servidor (conserva el orden). */
export async function enviarPendientes(
  a: Almacen, sesion: number, enviar: Enviar, alCambiar?: (cola: LineaCola[]) => void,
): Promise<{ enviadas: number; pendientes: number; rechazadas: number }> {
  let enviadas = 0
  for (;;) {
    const cola = leerCola(a, sesion)
    const sig = cola.find(l => l.estado === 'pendiente')
    if (!sig) break
    let r: { status: number; json: any } | null = null
    try { r = await enviar(sig) } catch { r = null }
    const res = clasificar(r ? r.status : null)
    const actual = leerCola(a, sesion).map(l => l.client_id !== sig.client_id ? l : (
      res === 'guardada'
        ? { ...l, estado: 'guardada' as const, intentos: l.intentos + 1, error: undefined, aviso: avisoDe(r?.json) }
        : res === 'rechazada'
          ? { ...l, estado: 'rechazada' as const, intentos: l.intentos + 1, error: String(r?.json?.error ?? 'El servidor no aceptó la línea.'), hint: typeof r?.json?.hint === 'string' ? r.json.hint : undefined }
          : { ...l, intentos: l.intentos + 1 }
    ))
    const nueva = escribirCola(a, sesion, actual)   // (no dentro de alCambiar?.(): ahí no se evaluaría sin callback)
    alCambiar?.(nueva)
    if (res === 'reintentar') break
    if (res === 'guardada') enviadas++
  }
  const final = leerCola(a, sesion)
  return { enviadas, pendientes: final.filter(l => l.estado === 'pendiente').length, rechazadas: final.filter(l => l.estado === 'rechazada').length }
}

export function descartarRechazada(a: Almacen, sesion: number, clientId: string): LineaCola[] {
  return escribirCola(a, sesion, leerCola(a, sesion).filter(l => !(l.client_id === clientId && l.estado === 'rechazada')))
}

/** Una rechazada se puede reintentar (ej. reabrieron la ubicación): vuelve a pendiente. */
export function reintentarRechazada(a: Almacen, sesion: number, clientId: string): LineaCola[] {
  return escribirCola(a, sesion, leerCola(a, sesion).map(l => l.client_id === clientId && l.estado === 'rechazada' ? { ...l, estado: 'pendiente' as const, error: undefined } : l))
}

/** Una rechazada por «ya contado» se reenvía con otro modo (sumar o reemplazar): vuelve a pendiente. */
export function reenviarConModo(a: Almacen, sesion: number, clientId: string, modo: 'reemplazar' | 'sumar'): LineaCola[] {
  return escribirCola(a, sesion, leerCola(a, sesion).map(l => l.client_id === clientId && l.estado === 'rechazada' ? { ...l, modo, estado: 'pendiente' as const, error: undefined, hint: undefined } : l))
}

/** Lo que ESTE aparato ya contó de un material en una ubicación (pendientes + guardadas vigentes), para avisar aun sin señal. */
export function contadoLocal(cola: LineaCola[], ubicacionId: number, materialId: number): number | null {
  const mias = cola.filter(l => l.ubicacion_id === ubicacionId && l.material_id === materialId && l.estado !== 'rechazada')
  if (mias.length === 0) return null
  let total = 0
  for (const l of mias) total = l.modo === 'sumar' ? total + l.cantidad : l.cantidad
  return total
}
