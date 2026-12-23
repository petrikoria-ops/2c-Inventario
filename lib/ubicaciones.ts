// Códigos de lugares y ubicaciones, y lo que lleva cada QR. Puro (sin Supabase), usable en cliente y servidor.
//
// El QR lleva SOLO un código corto con prefijo — nunca precios, stock ni datos personales:
//   U:A-02-03   → ubicación de código A-02-03
//   M:CAB-0012  → material de código CAB-0012
// El escáner (conteo, picking) también acepta el código «pelado» (pistola o digitado a mano).

export const FORMATO_CODIGO = /^[A-Z0-9][A-Z0-9-]{0,29}$/

/** Normaliza lo que escribe la persona: mayúsculas, sin espacios laterales, espacios internos → guion. */
export function normalizarCodigo(v: string): string {
  return v.trim().toUpperCase().replace(/\s+/g, '-')
}

export function codigoValido(v: string): boolean {
  return FORMATO_CODIGO.test(v)
}

export const TIPOS_LUGAR = ['bodega', 'oficina', 'taller', 'vehiculo', 'otro'] as const
export type TipoLugar = (typeof TIPOS_LUGAR)[number]
export const NOMBRE_TIPO_LUGAR: Record<TipoLugar, string> = {
  bodega: 'Bodega', oficina: 'Oficina', taller: 'Taller', vehiculo: 'Vehículo', otro: 'Otro',
}

export type TipoCodigo = 'ubicacion' | 'material'

export function contenidoQr(tipo: TipoCodigo, codigo: string): string {
  return (tipo === 'ubicacion' ? 'U:' : 'M:') + codigo
}

/** Lee lo escaneado/digitado. `tipo` null = código sin prefijo (puede ser material o ubicación). */
export function leerCodigoEscaneado(texto: string): { tipo: TipoCodigo | null; codigo: string } {
  const t = texto.trim()
  const m = /^([UM]):(.+)$/i.exec(t)
  if (m) return { tipo: m[1].toUpperCase() === 'U' ? 'ubicacion' : 'material', codigo: m[2].trim() }
  return { tipo: null, codigo: t }
}

export interface LineaUbicacion { codigo: string; nombre: string | null }

/** Pegado en bloque: una por línea, «CÓDIGO» o «CÓDIGO ; nombre» (también con tab o coma). Devuelve válidas y errores. */
export function parsearListaUbicaciones(texto: string): { validas: LineaUbicacion[]; errores: string[] } {
  const validas: LineaUbicacion[] = []
  const errores: string[] = []
  const vistos = new Set<string>()
  texto.split(/\r?\n/).forEach((linea, i) => {
    if (!linea.trim()) return
    const [rawCodigo, ...resto] = linea.split(/[;\t,]/)
    const codigo = normalizarCodigo(rawCodigo)
    const nombre = resto.join(' ').trim() || null
    if (!codigoValido(codigo)) { errores.push(`Línea ${i + 1}: «${rawCodigo.trim()}» no es un código válido (letras, números y guiones, hasta 30).`); return }
    if (nombre && nombre.length > 80) { errores.push(`Línea ${i + 1}: el nombre pasa de 80 caracteres.`); return }
    if (vistos.has(codigo)) { errores.push(`Línea ${i + 1}: «${codigo}» está repetido en la lista.`); return }
    vistos.add(codigo)
    validas.push({ codigo, nombre })
  })
  return { validas, errores }
}
