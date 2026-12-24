import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/codigo/route.ts'

// Código que se asignaría a un producto nuevo de esa categoría (PREFIJO-NNN). Solo lo ve quien gestiona.
// Es una vista previa: el código definitivo se calcula al crear el material.
export async function GET(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const categoria = idDe(req.nextUrl.searchParams.get('categoria_id') ?? '')
  if (!categoria) return NextResponse.json({ error: 'Elige la categoría.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('inventario_siguiente_codigo', { p_categoria: categoria })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ codigo: data })
}
