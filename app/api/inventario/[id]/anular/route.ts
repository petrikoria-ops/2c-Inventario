import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/anular/route.ts'

// Anula un inventario no cerrado: { motivo }. No toca el stock. Uno cerrado no se anula (se corrige con un ajuste).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  const motivo = texto(b?.motivo, 300)
  if (!proyecto) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  if (!motivo || motivo.length < 3) return NextResponse.json({ error: 'Indica el motivo de la anulación.' }, { status: 400 })
  const { error } = await getSupabaseServer().rpc('inventario_anular', { p_proyecto: proyecto, p_motivo: motivo })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
