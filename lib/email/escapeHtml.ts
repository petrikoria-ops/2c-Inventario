// Escapa texto de usuario antes de meterlo en el HTML de un correo.
export function escapeHtml(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Para asuntos y cabeceras: sin saltos de línea ni caracteres de control. */
export function lineaSegura(valor: unknown, max = 120): string {
  return String(valor ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
}
