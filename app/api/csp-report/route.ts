import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Recibe los informes de violación de la CSP (el navegador los manda solo, sin
// sesión). Solo se escribe en los logs del servidor (Vercel → Logs, buscar
// «[csp]»): no toca la base ni devuelve nada útil, y se topa el tamaño para que
// no sirva para llenar los logs.
const MAX = 4_000

export async function POST(req: NextRequest) {
  try {
    const texto = (await req.text()).slice(0, MAX)
    const json = JSON.parse(texto)
    const r = json?.['csp-report'] ?? json
    console.warn('[csp]', JSON.stringify({
      directiva: r?.['effective-directive'] ?? r?.['violated-directive'],
      bloqueado: r?.['blocked-uri'],
      pagina: r?.['document-uri'],
      archivo: r?.['source-file'],
      linea: r?.['line-number'],
    }))
  } catch {
    // informe mal formado: se ignora
  }
  return new NextResponse(null, { status: 204 })
}
