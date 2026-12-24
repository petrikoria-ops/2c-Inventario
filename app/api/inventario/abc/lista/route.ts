import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/abc/lista/route.ts'

// Materiales con su clase (búsqueda y página en la base). ?q=&clase=A|B|C|sin&desde=0&limite=50
export async function GET(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const u = req.nextUrl.searchParams
  const clase = u.get('clase')
  const { data, error } = await getSupabaseServer().rpc('abc_lista', {
    p_q: u.get('q')?.slice(0, 60) || null,
    p_clase: clase && ['A', 'B', 'C', 'sin'].includes(clase) ? clase : null,
    p_limite: Math.min(Math.max(Number(u.get('limite')) || 50, 1), 200),
    p_desde: Math.max(Number(u.get('desde')) || 0, 0),
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
