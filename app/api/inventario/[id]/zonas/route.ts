import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/zonas/route.ts'

// Crea o edita una zona: { zona_id?: number, nombre, ubicaciones: number[], asignados: uuid[] }.
// Una ubicación pertenece a UNA sola zona (la base lo exige). Quién arma zonas lo decide la base.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!proyecto || !b) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  if (typeof b.nombre !== 'string' || b.nombre.trim().length < 2) return NextResponse.json({ error: 'Ponle un nombre a la zona (mínimo 2 letras).' }, { status: 400 })
  const ubicaciones = Array.isArray(b.ubicaciones) ? b.ubicaciones.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : []
  const asignados = Array.isArray(b.asignados) ? b.asignados.filter((x: unknown) => typeof x === 'string' && UUID.test(x)) : []
  if (ubicaciones.length > 500) return NextResponse.json({ error: 'Máximo 500 ubicaciones por zona.' }, { status: 400 })
  const zona = b.zona_id == null ? null : idDe(String(b.zona_id))
  if (b.zona_id != null && !zona) return NextResponse.json({ error: 'Zona no válida.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().rpc('inventario_guardar_zona', {
    p_proyecto: proyecto, p_zona: zona, p_nombre: b.nombre.trim().slice(0, 40), p_ubicaciones: ubicaciones, p_asignados: asignados,
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ zona_id: data }, { status: zona ? 200 : 201 })
}

// Elimina una zona (solo mientras el inventario no está en conteo): ?zona_id=
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const zona = idDe(req.nextUrl.searchParams.get('zona_id') ?? '')
  if (!proyecto || !zona) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const sb = getSupabaseServer()
  const { data: z } = await sb.from('inventario_zonas').select('id').eq('id', zona).eq('proyecto_id', proyecto).maybeSingle()
  if (!z) return NextResponse.json({ error: 'Zona no encontrada.' }, { status: 404 })
  const { error } = await sb.rpc('inventario_eliminar_zona', { p_zona: zona })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
