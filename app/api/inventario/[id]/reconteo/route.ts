import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/reconteo/route.ts'

// Pide un reconteo. Sin cuerpo (o sin items): de todo lo pendiente (no contado sin decisión, stock movido y diferencias
// fuera de tolerancia que no se aceptaron). Con { items: [{ ubicacion_id, material_id }] }: solo de esos.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!proyecto) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  let items: { ubicacion_id: number; material_id: number }[] | null = null
  if (Array.isArray(b?.items) && b.items.length > 0) {
    items = []
    for (const x of b.items) {
      const u = idDe(String(x?.ubicacion_id)); const m = idDe(String(x?.material_id))
      if (!u || !m) return NextResponse.json({ error: 'Un ítem no es válido.' }, { status: 400 })
      items.push({ ubicacion_id: u, material_id: m })
    }
  }
  const { data, error } = await getSupabaseServer().rpc('inventario_pedir_reconteo', { p_proyecto: proyecto, p_items: items })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ items: data })
}
