import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil, puedeVer } from '@/lib/auth/permisos.server'
import { OBRAS_TERRENO } from '@/lib/terreno/obras'
import { leerInformeObra } from '@/lib/terreno/informe'
import { logError } from '@/lib/errors/logError'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { slug: string } }

// Mismo informe en vivo que ya usan fotos.html/ruta.html (ver
// app/api/terreno/informe/route.ts), pero para alguien YA autenticado en la
// app: sin código de obra, con el permiso del módulo 'checklists_terreno'
// en vez del hash. `?solo=estados` evita firmar las fotos (más liviano —
// lo usa el polling de la vista).
export async function GET(req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || !puedeVer(perfil, 'checklists_terreno')) {
    return NextResponse.json({ error: 'Tu perfil no tiene permiso para ver checklists de terreno.' }, { status: 403 })
  }

  const slug = params.slug
  if (!OBRAS_TERRENO[slug]) return NextResponse.json({ error: 'Obra no encontrada.' }, { status: 404 })

  const soloEstados = req.nextUrl.searchParams.get('solo') === 'estados'

  try {
    const sb = getSupabaseAdmin()
    const informe = await leerInformeObra(sb, slug, { soloEstados })
    return NextResponse.json(informe)
  } catch (e) {
    await logError({
      mensaje: 'checklists-terreno: ' + (e instanceof Error ? e.message : String(e)),
      stack: e instanceof Error ? e.stack : null,
      archivo: 'app/api/checklists-terreno/[slug]/route.ts',
    })
    return await respuestaError({ message: e instanceof Error ? e.message : String(e) }, 'app/api/checklists-terreno/[slug]/route.ts')
  }
}
