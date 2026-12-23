import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { requireActivo } from '@/lib/auth/permisos.server'

export const dynamic = 'force-dynamic'

// Búsqueda simple sobre el catálogo de hallazgos estándar — reemplaza el
// scoring manual de palabras de generador/catalogo.js de la skill por
// una query ILIKE. Sin IA: el prevencionista elige de la lista.
export async function GET(req: NextRequest) {
  const apagado = await requireActivo('prevencion_riesgos')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const { searchParams } = new URL(req.url)
  const q = searchParams.get('q')?.trim()
  const checklistN = searchParams.get('checklist_n')

  let query = sb.from('catalogo_hallazgos').select('*').order('id').limit(8)

  if (checklistN) {
    query = query.eq('checklist_n', checklistN)
  } else if (q) {
    query = query.or(`diagnostico.ilike.%${q}%,categoria.ilike.%${q}%`)
  } else {
    return NextResponse.json([])
  }

  const { data, error } = await query
  if (error) return await respuestaError(error, 'app/api/prevencion-riesgos/catalogo/route.ts')
  return NextResponse.json(data ?? [])
}
