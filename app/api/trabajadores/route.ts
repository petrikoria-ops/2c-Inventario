import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { escapeOrFilterValue } from '@/lib/utils'
import { getPerfil, puedeVer, requireCrear } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// GET queda abierto a cualquier autenticado porque Entrega de herramientas
// y Trabajadores de obra necesitan buscar trabajadores por nombre desde
// departamentos sin acceso al módulo Trabajadores (bodega/taller/oficina
// técnica). El RUT sí es exclusivo de RRHH/directiva/admin — se omite del
// resto de las respuestas (ver AUD-010).
export async function GET(req: NextRequest) {
  const perfil = await getPerfil()
  if (!perfil) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })

  const sb = getSupabaseServer()
  const { searchParams } = new URL(req.url)
  const q = searchParams.get('q') ?? ''
  const soloActivos = searchParams.get('activos') !== 'false'

  let query = sb.from('trabajadores').select('*').order('nombre')
  if (soloActivos) query = query.eq('activo', true)
  if (q) {
    const safeQ = escapeOrFilterValue(q)
    query = query.or(`nombre.ilike."%${safeQ}%",rut.ilike."%${safeQ}%"`)
  }

  const { data, error } = await query
  if (error) return await respuestaError(error, 'app/api/trabajadores/route.ts')

  const verCompleto = puedeVer(perfil, 'trabajadores')
  // perfil_id (la cuenta vinculada) no sale en esta lista abierta: se administra en la ficha.
  const sinCuenta = (data ?? []).map(({ perfil_id, ...resto }) => resto)
  const salida = verCompleto ? sinCuenta : sinCuenta.map(({ rut, ...resto }) => resto)
  return NextResponse.json({ data: salida })
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('trabajadores')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const body = await req.json()
  const { perfil_id: _perfilId, ...datos } = body ?? {}
  if (!body.nombre?.trim()) return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })

  const { data, error } = await sb
    .from('trabajadores')
    // perfil_id no se acepta aquí: el vínculo con una cuenta solo lo hace un admin (PUT /api/trabajadores/[id]/cuenta).
    .insert({ ...datos, activo: true })
    .select()
    .single()

  if (error) return await respuestaError(error, 'app/api/trabajadores/route.ts')
  return NextResponse.json(data, { status: 201 })
}
