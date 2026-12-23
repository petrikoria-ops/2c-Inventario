import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe, UUID } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/[id]/lineas/route.ts'

// Guarda UNA línea de conteo. Idempotente por client_id: si la señal se cae y el celular reenvía la
// misma línea, la base la reconoce y responde «repetido» sin duplicar.
//   { client_id, ubicacion_id, material_id | null, cantidad, modo: 'reemplazar'|'sumar', codigo_texto?, descripcion_texto? }
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada()
  if (ent.error) return ent.error
  const sesion = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!sesion || !b) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  if (typeof b.client_id !== 'string' || !UUID.test(b.client_id)) return NextResponse.json({ error: 'Falta el identificador de la línea.' }, { status: 400 })
  const ubicacion = idDe(String(b.ubicacion_id))
  const material = b.material_id == null ? null : idDe(String(b.material_id))
  const cantidad = Number(b.cantidad)
  if (!ubicacion) return NextResponse.json({ error: 'Falta la ubicación.' }, { status: 400 })
  if (b.material_id != null && !material) return NextResponse.json({ error: 'Material no válido.' }, { status: 400 })
  if (!Number.isFinite(cantidad) || cantidad < 0) return NextResponse.json({ error: 'La cantidad no es válida.' }, { status: 400 })
  const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

  const { data, error } = await getSupabaseServer().rpc('guardar_conteo_linea', {
    p_client_id: b.client_id,
    p_sesion: sesion,
    p_ubicacion_id: ubicacion,
    p_material_id: material,
    p_cantidad: cantidad,
    p_modo: b.modo === 'sumar' ? 'sumar' : 'reemplazar',
    p_codigo_texto: texto(b.codigo_texto, 60),
    p_descripcion_texto: texto(b.descripcion_texto, 200),
  })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json(data)
}
