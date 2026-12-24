import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, numero, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/abc/config/route.ts'

// Plazos de cada clase, cortes del Pareto, ventana y ubicaciones por día. Solo el jefe de bodega o Gerencia (la base lo exige).
//   { dias_a, dias_b, dias_c, corte_a, corte_b, ventana_meses, ubicaciones_por_dia }
export async function PUT(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const b = await req.json().catch(() => null)
  const v = [b?.dias_a, b?.dias_b, b?.dias_c, b?.corte_a, b?.corte_b, b?.ventana_meses, b?.ubicaciones_por_dia].map(numero)
  if (v.some(x => x == null)) return NextResponse.json({ error: 'Completa todos los valores con números.' }, { status: 400 })
  const [a, bb, c, ca, cb, ven, dia] = v as number[]
  if (![a, bb, c, ven, dia].every(Number.isInteger)) return NextResponse.json({ error: 'Los plazos, la ventana y las ubicaciones por día son números enteros.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('abc_guardar_config', {
    p_dias_a: a, p_dias_b: bb, p_dias_c: c, p_corte_a: ca, p_corte_b: cb, p_ventana: ven, p_por_dia: dia,
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
