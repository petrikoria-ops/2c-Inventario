// Reglas de contraseña y generador de claves temporales. Sin dependencias de
// Next ni de Supabase: lo usan las rutas /api/cuenta/*, /api/admin/* y
// scripts/crear-master.mjs (y se prueba en npm run probar).

export const CLAVE_MIN = 10

/** Devuelve el motivo por el que la clave no sirve, o null si cumple. */
export function validarClave(clave: unknown): string | null {
  if (typeof clave !== 'string') return 'La contraseña no es válida.'
  if (clave.length < CLAVE_MIN) return `La contraseña debe tener al menos ${CLAVE_MIN} caracteres.`
  if (clave.length > 128) return 'La contraseña es demasiado larga (máximo 128 caracteres).'
  if (!/[a-z]/.test(clave)) return 'La contraseña debe incluir al menos una minúscula.'
  if (!/[A-Z]/.test(clave)) return 'La contraseña debe incluir al menos una mayúscula.'
  if (!/[0-9]/.test(clave)) return 'La contraseña debe incluir al menos un número.'
  return null
}

// Sin caracteres que se confunden al dictarlos (0/O, 1/l/I).
const MIN = 'abcdefghijkmnpqrstuvwxyz'
const MAY = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const NUM = '23456789'

function aleatorio(max: number): number {
  // Rechazo para no sesgar el módulo.
  const limite = Math.floor(0x100000000 / max) * max
  const buf = new Uint32Array(1)
  do crypto.getRandomValues(buf)
  while (buf[0] >= limite)
  return buf[0] % max
}

function de(alfabeto: string): string {
  return alfabeto[aleatorio(alfabeto.length)]
}

/** Clave temporal de 14 caracteres que siempre cumple validarClave. Se muestra una sola vez. */
export function generarClaveTemporal(): string {
  const todo = MIN + MAY + NUM
  const chars = [de(MIN), de(MIN), de(MAY), de(MAY), de(NUM), de(NUM)]
  while (chars.length < 14) chars.push(de(todo))
  // Fisher-Yates con el mismo generador.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = aleatorio(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}
