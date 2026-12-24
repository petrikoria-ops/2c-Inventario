import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/ubicacion/route.ts'

// Estado de una ubicación del conteo: { ubicacion_id, accion: 'terminar' | 'reabrir' | 'vacia' | 'quitar_vacia' }.
//   terminar / vacia → quien está en la zona.   reabrir → solo el jefe de bodega o Gerencia (lo decide la base).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  const ubicacion = idDe(String(b?.ubicacion_id))
  const accion = b?.accion
  if (!proyecto || !ubicacion || !['terminar', 'reabrir', 'vacia', 'quitar_vacia'].includes(accion)) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const sb = getSupabaseServer()
  const { error } = accion === 'terminar' || accion === 'reabrir'
    ? await sb.rpc('inventario_terminar_ubicacion', { p_proyecto: proyecto, p_ubicacion: ubicacion, p_terminada: accion === 'terminar' })
    : await sb.rpc('inventario_marcar_vacia', { p_proyecto: proyecto, p_ubicacion: ubicacion, p_vacia: accion === 'vacia' })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
