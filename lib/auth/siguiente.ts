// Destino de «volver después de iniciar sesión»: solo rutas internas de la app.
// Evita que /login?next=https://sitio-malo.com (o //sitio-malo.com, /\sitio…)
// mande al usuario a otro sitio después de ingresar su clave.

export function rutaInterna(next: string | null | undefined, porDefecto = '/'): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > 500) return porDefecto
  if (!next.startsWith('/')) return porDefecto
  if (next.startsWith('//') || next.includes('\\')) return porDefecto
  if (/[\u0000-\u001f\u007f]/.test(next)) return porDefecto
  let url: URL
  try {
    url = new URL(next, 'http://interno.invalid')
  } catch {
    return porDefecto
  }
  if (url.origin !== 'http://interno.invalid') return porDefecto
  // Volver a las pantallas de acceso no tiene sentido (y puede hacer un bucle).
  if (['/login', '/solicitar-acceso', '/crear-password', '/pendiente-aprobacion'].includes(url.pathname)) return porDefecto
  return url.pathname + url.search + url.hash
}
