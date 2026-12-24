import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/decidir/route.ts'

// Decisiones del jefe de bodega: { items: [{ ubicacion_id, material_id, decision: 'cero'|'dejar'|'aceptar'|'recontar', nota? }] }
//   cero / dejar → sobre lo NO contado (confirmar 0, o dejar el stock como está).
//   aceptar      → una diferencia fuera de tolerancia que se da por buena sin reconteo.
//   recontar     → pide el reconteo de esos ítems (el inventario vuelve a «en conteo»).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!proyecto || !Array.isArray(b?.items) || b.items.length === 0) return NextResponse.json({ error: 'No hay decisiones que guardar.' }, { status: 400 })
  if (b.items.length > 2000) return NextResponse.json({ error: 'Máximo 2.000 decisiones por vez.' }, { status: 400 })
  const items: { ubicacion_id: number; material_id: number; decision: string; nota: string | null }[] = []
  for (const x of b.items) {
    const u = idDe(String(x?.ubicacion_id)); const m = idDe(String(x?.material_id))
    if (!u || !m || !['cero', 'dejar', 'aceptar', 'recontar'].includes(x?.decision)) return NextResponse.json({ error: 'Una decisión no es válida.' }, { status: 400 })
    items.push({ ubicacion_id: u, material_id: m, decision: x.decision, nota: texto(x.nota, 300) })
  }
  const { data, error } = await getSupabaseServer().rpc('inventario_decidir', { p_proyecto: proyecto, p_items: items })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ guardadas: data })
}
