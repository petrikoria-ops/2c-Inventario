// Lógica pura del picking (sin React ni red): textos de estado y lectura de lo escaneado.
// La base vuelve a validar todo (picking_confirmar_linea); esto solo da el aviso claro al instante.

export type EstadoPedido = 'pendiente' | 'aprobado' | 'en_picking' | 'preparado' | 'despachado' | 'rechazado' | 'cancelado'

/** [clase de badge, texto] por estado del pedido. */
export const ESTADO_PEDIDO: Record<EstadoPedido, [string, string]> = {
  pendiente:  ['badge-yellow', 'Pendiente'],
  aprobado:   ['badge-blue',   'Aprobado'],
  en_picking: ['badge-yellow', 'Preparando'],
  preparado:  ['badge-green',  'Preparado'],
  despachado: ['badge-green',  'Despachado'],
  rechazado:  ['badge-red',    'Rechazado'],
  cancelado:  ['badge-gray',   'Cancelado'],
}

export interface LineaPicking {
  id: number
  orden: number
  ub_codigo: string
  ub_nombre: string | null
  codigo: string               // código del material
  descripcion: string
  unidad: string
  sugerida: number
  preparada: number | null
  estado: 'pendiente' | 'preparada' | 'faltante'
  validacion: 'escaneo' | 'manual' | null
  motivo_faltante: string | null
}

export interface ResultadoLectura {
  /** Qué se reconoció: la ubicación de la línea, su material, o nada. */
  tipo: 'ubicacion' | 'material' | null
  error?: string
}

const norm = (v: string) => v.trim().toUpperCase()

// Igual que leerCodigoEscaneado de lib/ubicaciones (copiada aquí para que las pruebas en Node importen este archivo).
function leerCodigoEscaneado(texto: string): { tipo: 'ubicacion' | 'material' | null; codigo: string } {
  const t = texto.trim()
  const m = /^([UM]):(.+)$/i.exec(t)
  if (m) return { tipo: m[1].toUpperCase() === 'U' ? 'ubicacion' : 'material', codigo: m[2].trim() }
  return { tipo: null, codigo: t }
}

/** Compara un código escaneado (QR «U:…» / «M:…», o pelado de la pistola) con la línea actual. */
export function leerEscaneo(linea: Pick<LineaPicking, 'ub_codigo' | 'codigo'>, texto: string): ResultadoLectura {
  const { tipo, codigo } = leerCodigoEscaneado(texto)
  const c = norm(codigo)
  if (!c) return { tipo: null, error: 'No se leyó nada.' }
  const ub = norm(linea.ub_codigo)
  const mat = norm(linea.codigo)
  if (tipo === 'ubicacion') {
    return c === ub ? { tipo: 'ubicacion' } : { tipo: null, error: `Esa es la ubicación ${c}; esta línea es de ${ub}.` }
  }
  if (tipo === 'material') {
    return c === mat ? { tipo: 'material' } : { tipo: null, error: `Ese es el material ${c}; esta línea pide ${mat}.` }
  }
  if (c === ub) return { tipo: 'ubicacion' }
  if (c === mat) return { tipo: 'material' }
  return { tipo: null, error: `«${c}» no es la ubicación (${ub}) ni el material (${mat}) de esta línea.` }
}

export function resumenLineas(lineas: Pick<LineaPicking, 'estado'>[]): { total: number; hechas: number; pendientes: number; faltantes: number } {
  const hechas = lineas.filter((l) => l.estado !== 'pendiente').length
  return { total: lineas.length, hechas, pendientes: lineas.length - hechas, faltantes: lineas.filter((l) => l.estado === 'faltante').length }
}

/** Siguiente línea por preparar, desde la posición dada y dando la vuelta; null si no queda ninguna. */
export function siguientePendiente(lineas: Pick<LineaPicking, 'id' | 'estado'>[], desdeId?: number | null): number | null {
  if (!lineas.length) return null
  const i0 = desdeId == null ? -1 : lineas.findIndex((l) => l.id === desdeId)
  for (let k = 1; k <= lineas.length; k++) {
    const l = lineas[(i0 + k) % lineas.length]
    if (l.estado === 'pendiente') return l.id
  }
  return null
}

/** Cantidad faltante por reservar de un ítem de pedido (para ofrecer «Reservar lo que falta»). */
export function sinReservar(i: { cantidad_pedida: number; cantidad_reservada?: number | null; cantidad_despachada?: number | null }): number {
  return Math.max(0, Number(i.cantidad_pedida) - Number(i.cantidad_despachada ?? 0) - Number(i.cantidad_reservada ?? 0))
}
