import { NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, puedeBuscarMateriales } from '@/lib/conteo/api'
import { fetchAllMateriales } from '@/lib/supabase/fetchAll'

export const dynamic = 'force-dynamic'

// Catálogo liviano (id, código, descripción, unidad) para que el celular reconozca códigos aun sin señal.
// Sin stock ni precios: el conteo es a ciegas. Quien cuenta (asignado a una zona) puede pedirlo aunque no vea Materiales.
export async function GET() {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const sb = getSupabaseServer()
  if (!(await puedeBuscarMateriales(sb))) return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  const materiales = await fetchAllMateriales<{ id: number; codigo: string; descripcion: string; unidad: string }>(sb, 'id, codigo, descripcion, unidad')
  return NextResponse.json({ materiales }, { headers: { 'Cache-Control': 'no-store' } })
}
