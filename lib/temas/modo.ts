// Modo de color elegido por cada persona (claro | oscuro | auto = sigue al sistema).
// Sin elección, 'claro' = «Clásico 2C», idéntico a siempre.
export const MODOS = ['claro', 'oscuro', 'auto'] as const
export type Modo = (typeof MODOS)[number]

export const MODO_COOKIE = 'tema_modo'
export const MODO_POR_DEFECTO: Modo = 'claro'
const UN_ANIO = 60 * 60 * 24 * 365

export function esModo(v: unknown): v is Modo {
  return typeof v === 'string' && (MODOS as readonly string[]).includes(v)
}

export function normalizarModo(v: unknown): Modo {
  return esModo(v) ? v : MODO_POR_DEFECTO
}

/** Opciones de la cookie. No es httpOnly: solo guarda una preferencia visual y el cliente la actualiza al instante. */
export const MODO_COOKIE_OPCIONES = { path: '/', maxAge: UN_ANIO, sameSite: 'lax' as const }

/** Script que corre ANTES de pintar: si el modo es «auto», decide claro/oscuro según el sistema (sin parpadeo). */
export const SCRIPT_TEMA_AUTO =
  "(function(){try{var d=document.documentElement;if(d.getAttribute('data-modo')==='auto'&&window.matchMedia('(prefers-color-scheme: dark)').matches){d.setAttribute('data-tema','oscuro')}}catch(e){}})()"
