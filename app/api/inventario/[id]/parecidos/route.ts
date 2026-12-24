import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/parecidos/route.ts'

// Antes de proponer un producto nuevo: ¿ya existe algo parecido? Busca por código, código de barras y descripción,
// en el catálogo y entre los propuestos de este inventario. No devuelve stock (conteo a ciegas). ?q=&cb=
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  if (!proyecto) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('inventario_buscar_parecidos', {
    p_proyecto: proyecto, p_texto: texto(req.nextUrl.searchParams.get('q'), 120) ?? '', p_codigo_barras: texto(req.nextUrl.searchParams.get('cb'), 60),
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({
    parecidos: ((data ?? []) as any[]).map(r => ({ tipo: r.o_tipo, id: r.o_id, codigo: r.o_codigo, descripcion: r.o_descripcion, unidad: r.o_unidad, estado: r.o_estado })),
  })
}
