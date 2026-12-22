// Cookie corta que evita consultar `perfiles` en CADA navegación del middleware.
//
// Va FIRMADA (HMAC-SHA256 con la llave de servicio como secreto): antes llevaba
// solo el id del usuario, que cualquiera conoce, y una cuenta ya desactivada
// podía fabricarla y saltarse la comprobación. Dura TTL_SEG (60 s, no 30 min):
// es el tiempo máximo que tarda en notarse una cuenta desactivada o un cambio
// de clave obligatorio. Sin secreto configurado no se cachea nada (se consulta
// siempre): falla hacia más seguridad, no hacia menos.
//
// Corre en el runtime Edge del middleware: solo WebCrypto, sin Node.

export const PERFIL_COOKIE = 'perfil_verificado'
export const PERFIL_TTL_SEG = 60

const enc = new TextEncoder()

async function firma(secreto: string, texto: string): Promise<string> {
  const llave = await crypto.subtle.importKey('raw', enc.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', llave, enc.encode(texto)))
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function igual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

function secreto(): string | null {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || null
}

/** Valor de la cookie para este usuario, o null si no hay secreto (no cachear). */
export async function firmarPerfilOk(uid: string, debeCambiarClave: boolean, ahoraMs = Date.now()): Promise<string | null> {
  const s = secreto()
  if (!s) return null
  const exp = Math.floor(ahoraMs / 1000) + PERFIL_TTL_SEG
  const carga = `${uid}.${exp}.${debeCambiarClave ? 1 : 0}`
  return `${carga}.${await firma(s, carga)}`
}

/** Si la cookie es auténtica, vigente y de ESTE usuario: { debeCambiarClave }. Si no, null. */
export async function leerPerfilOk(
  valor: string | undefined,
  uid: string,
  ahoraMs = Date.now(),
): Promise<{ debeCambiarClave: boolean } | null> {
  const s = secreto()
  if (!s || !valor) return null
  const partes = valor.split('.')
  if (partes.length !== 4) return null
  const [id, exp, flag, sig] = partes
  if (id !== uid || (flag !== '0' && flag !== '1')) return null
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < ahoraMs) return null
  if (!igual(sig, await firma(s, `${id}.${exp}.${flag}`))) return null
  return { debeCambiarClave: flag === '1' }
}
