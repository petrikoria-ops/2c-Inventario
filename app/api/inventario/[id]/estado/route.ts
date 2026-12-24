import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/estado/route.ts'

// Avanza el proyecto: { nuevo: 'en_preparacion' | 'en_conteo' | 'en_revision', nota? }.
// Al pasar a «en_conteo» la base crea el conteo y asigna a las personas de cada zona. El cierre y la
// anulación tienen su propia función (parte D).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const id = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!id || !['en_preparacion', 'en_conteo', 'en_revision'].includes(b?.nuevo)) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('inventario_cambiar_estado', { p_proyecto: id, p_nuevo: b.nuevo, p_nota: texto(b.nota, 300) })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
