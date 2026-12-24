import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/abc/material/route.ts'

// Fija la clase de un material a mano: { material_id, clase: 'A'|'B'|'C'|null, nota? }. clase = null lo devuelve al cálculo.
export async function PUT(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const b = await req.json().catch(() => null)
  const id = idDe(String(b?.material_id))
  if (!id || !(b?.clase === null || ['A', 'B', 'C'].includes(b?.clase))) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('abc_fijar', { p_material: id, p_clase: b.clase, p_nota: texto(b.nota, 200) })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
