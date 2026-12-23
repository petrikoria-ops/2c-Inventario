import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/[id]/resolver/route.ts'

// Línea «por revisar» (material no registrado): { linea_id, material_id?, nota? }.
// Con material_id se vincula a ese material; sin él se descarta. Solo jefe de bodega / Gerencia (lo valida la base).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada()
  if (ent.error) return ent.error
  if (!idDe(params.id)) return NextResponse.json({ error: 'Conteo no válido.' }, { status: 400 })
  const b = await req.json().catch(() => null)
  const linea = idDe(String(b?.linea_id))
  const material = b?.material_id == null ? null : idDe(String(b.material_id))
  if (!linea || (b?.material_id != null && !material)) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { error } = await getSupabaseServer().rpc('conteo_resolver_linea', {
    p_linea: linea, p_material_id: material, p_nota: typeof b?.nota === 'string' ? b.nota.slice(0, 200) : null,
  })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
