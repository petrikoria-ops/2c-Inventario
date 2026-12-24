import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/abc/calcular/route.ts'

// Propone (aplicar = false) o escribe (aplicar = true) la clase A/B/C por consumo valorizado.
// Lo fijado a mano no se toca. Quién puede lo decide la base.
export async function POST(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const b = await req.json().catch(() => null)
  const { data, error } = await getSupabaseServer().rpc('abc_calcular', { p_aplicar: b?.aplicar === true })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
