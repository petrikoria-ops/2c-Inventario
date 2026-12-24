import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, numero, respuestaInventario, texto, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/lineas/route.ts'

// Guarda UNA línea de conteo del proyecto. Idempotente por client_id (si se cae la señal y el celular
// reenvía la misma línea, la base la reconoce y responde «repetido» sin duplicar).
//   { client_id, ubicacion_id, material_id | propuesto_id, cantidad, modo: 'nuevo'|'reemplazar'|'sumar',
//     estado?: 'bueno'|'danado'|'obsoleto', nota?, foto_path? }
// «nuevo» NO pisa en silencio: si ya hay conteo responde 400 con hint «ya_contado» y la pantalla ofrece sumar o corregir.
// Que la persona esté en la zona de esa ubicación lo exige la base (trigger + función), no esta ruta.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!proyecto || !b) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  if (typeof b.client_id !== 'string' || !UUID.test(b.client_id)) return NextResponse.json({ error: 'Falta el identificador de la línea.' }, { status: 400 })
  const ubicacion = idDe(String(b.ubicacion_id))
  const material = b.material_id == null ? null : idDe(String(b.material_id))
  const propuesto = b.propuesto_id == null ? null : idDe(String(b.propuesto_id))
  const cantidad = numero(b.cantidad)
  if (!ubicacion) return NextResponse.json({ error: 'Falta la ubicación.' }, { status: 400 })
  if ((material == null) === (propuesto == null)) return NextResponse.json({ error: 'Indica un material del catálogo o un producto propuesto.' }, { status: 400 })
  if (cantidad == null || cantidad < 0) return NextResponse.json({ error: 'La cantidad no es válida.' }, { status: 400 })
  const modo = ['nuevo', 'reemplazar', 'sumar'].includes(b.modo) ? b.modo : 'nuevo'
  const estado = ['bueno', 'danado', 'obsoleto'].includes(b.estado) ? b.estado : 'bueno'
  const foto = texto(b.foto_path, 200)
  if (foto && (foto.includes('..') || !foto.startsWith(`${proyecto}/`))) return NextResponse.json({ error: 'La foto no es válida.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().rpc('inventario_guardar_linea', {
    p_client_id: b.client_id,
    p_proyecto: proyecto,
    p_ubicacion_id: ubicacion,
    p_material_id: material,
    p_cantidad: cantidad,
    p_modo: modo,
    p_estado: estado,
    p_nota: texto(b.nota, 300),
    p_foto_path: foto,
    p_propuesto_id: propuesto,
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
