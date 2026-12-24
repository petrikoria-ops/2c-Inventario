import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, texto, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/ciclico/route.ts'

// Crea el conteo cíclico del día (mismo motor de /conteo). { lugar_id, ubicaciones?: number[], asignados?: uuid[], nombre? }
// Sin ubicaciones toma la lista del día. Un doble clic recibe «ya existe» (solo hay un conteo cíclico abierto por lugar).
export async function POST(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireCrear('inventario_general')
  if (denegado) return denegado
  const b = await req.json().catch(() => null)
  const lugar = idDe(String(b?.lugar_id))
  if (!lugar) return NextResponse.json({ error: 'Elige el lugar.' }, { status: 400 })
  let ubicaciones: number[] | null = null
  if (b?.ubicaciones != null) {
    if (!Array.isArray(b.ubicaciones) || b.ubicaciones.length > 300 || !b.ubicaciones.every((x: unknown) => idDe(String(x)))) return NextResponse.json({ error: 'Las ubicaciones no son válidas.' }, { status: 400 })
    ubicaciones = b.ubicaciones.map(Number)
  }
  const asignados: string[] = Array.isArray(b?.asignados) ? b.asignados.filter((x: unknown): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 50) : []
  const { data, error } = await getSupabaseServer().rpc('conteo_ciclico_crear', {
    p_lugar: lugar, p_ubicaciones: ubicaciones, p_asignados: asignados, p_nombre: texto(b?.nombre, 80),
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data, { status: 201 })
}
