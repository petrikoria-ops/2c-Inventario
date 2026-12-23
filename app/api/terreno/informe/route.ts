import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { obraDesdeCodigo } from '@/lib/terreno/obras'
import { leerInformeObra } from '@/lib/terreno/informe'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// Informe en vivo: fotos de la nube + estado de cada teléfono (checklist y
// ruta). Lo consultan el propio checklist/ruta (para ver el avance del
// equipo) y, ya autenticado y sin código, la vista /checklists-terreno de
// la app (ver app/api/checklists-terreno/[slug]/route.ts, que llama al
// mismo leerInformeObra() directo por slug).
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 })
  }
  const slug = obraDesdeCodigo(body.codigo)
  if (!slug) return NextResponse.json({ error: 'Código de obra no válido.' }, { status: 403 })

  try {
    const sb = getSupabaseAdmin()
    // solo:'estados' → sin fotos (más liviano; lo usa la ruta para ver el avance del equipo)
    const informe = await leerInformeObra(sb, slug, { soloEstados: body.solo === 'estados' })
    return NextResponse.json(informe)
  } catch (e) {
    return await respuestaError({ message: e instanceof Error ? e.message : String(e) }, 'app/api/terreno/informe/route.ts')
  }
}
