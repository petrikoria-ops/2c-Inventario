import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, UUID } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/route.ts'

// Crea un conteo: { nombre, lugar_id, ubicaciones: number[], asignados?: uuid[], general?: boolean, notas? }.
// Quién puede lo valida la base (crear_conteo): Encargado/Ayudante de encargado de bodega y taller, Gerencia.
export async function POST(req: NextRequest) {
  const ent = await entrada()
  if (ent.error) return ent.error
  const b = await req.json().catch(() => null)
  const ubicaciones = Array.isArray(b?.ubicaciones) ? b.ubicaciones.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : []
  const asignados = Array.isArray(b?.asignados) ? b.asignados.filter((x: unknown) => typeof x === 'string' && UUID.test(x)) : []
  const lugar = Number(b?.lugar_id)
  if (typeof b?.nombre !== 'string' || b.nombre.trim().length < 2) return NextResponse.json({ error: 'Ponle un nombre al conteo.' }, { status: 400 })
  if (!Number.isInteger(lugar) || lugar <= 0) return NextResponse.json({ error: 'Elige el lugar.' }, { status: 400 })
  if (ubicaciones.length === 0) return NextResponse.json({ error: 'Elige al menos una ubicación a contar.' }, { status: 400 })
  if (ubicaciones.length > 500) return NextResponse.json({ error: 'Máximo 500 ubicaciones por conteo.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().rpc('crear_conteo', {
    p_nombre: b.nombre.trim().slice(0, 80),
    p_lugar_id: lugar,
    p_ubicaciones: ubicaciones,
    p_asignados: asignados,
    p_general: b?.general === true,
    p_notas: typeof b?.notas === 'string' ? b.notas.slice(0, 500) : null,
  })
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json(data, { status: 201 })
}
