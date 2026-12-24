import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, respuestaInventario, texto, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/propuestos/route.ts'

// Propone un producto que no está en el catálogo (desde el celular, durante el conteo).
//   { client_id, descripcion, unidad, categoria_id?, marca_ref?, codigo_barras?, foto_path? }
// Idempotente por client_id. Si ya existe en el catálogo responde 400 con hint «existe» (se cuenta ese material);
// si ya hay uno igual pendiente en este inventario devuelve el mismo (duplicado: true) en vez de crear otro.
// El producto NO entra al catálogo: queda «propuesto» hasta que el jefe de bodega lo crea, asocia o descarta.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!proyecto || !b) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  if (typeof b.client_id !== 'string' || !UUID.test(b.client_id)) return NextResponse.json({ error: 'Falta el identificador.' }, { status: 400 })
  const descripcion = texto(b.descripcion, 200)
  const unidad = texto(b.unidad, 10)
  if (!descripcion || descripcion.length < 3) return NextResponse.json({ error: 'Describe el producto (mínimo 3 letras).' }, { status: 400 })
  if (!unidad) return NextResponse.json({ error: 'Indica la unidad (m, un, caja…).' }, { status: 400 })
  const categoria = b.categoria_id == null || b.categoria_id === '' ? null : idDe(String(b.categoria_id))
  if (b.categoria_id != null && b.categoria_id !== '' && !categoria) return NextResponse.json({ error: 'Categoría no válida.' }, { status: 400 })
  const foto = texto(b.foto_path, 200)
  if (foto && (foto.includes('..') || !foto.startsWith(`${proyecto}/`))) return NextResponse.json({ error: 'La foto no es válida.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().rpc('inventario_proponer', {
    p_client_id: b.client_id, p_proyecto: proyecto, p_descripcion: descripcion, p_unidad: unidad, p_categoria_id: categoria,
    p_marca_ref: texto(b.marca_ref, 120), p_codigo_barras: texto(b.codigo_barras, 60), p_foto_path: foto,
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data, { status: 201 })
}
