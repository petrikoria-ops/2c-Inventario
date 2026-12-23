import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/ubicaciones/[id]/route.ts'

// Cambia nombre, zona o activo. El CÓDIGO no se cambia nunca (lo impide la base).
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const apagado = await requireActivo('ubicaciones')
  if (apagado) return apagado
  const perfil = await getPerfil()
  if (!puedeGestionarUbicaciones(perfil)) {
    return NextResponse.json({ error: 'Solo el Encargado de bodega (o quien lo apoya) edita ubicaciones.' }, { status: 403 })
  }
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Id no válido' }, { status: 400 })

  const body = await req.json().catch(() => null)
  const cambios: Record<string, unknown> = {}
  if ('nombre' in (body ?? {})) {
    const n = typeof body.nombre === 'string' ? body.nombre.trim() : ''
    if (n.length > 80) return NextResponse.json({ error: 'El nombre pasa de 80 caracteres.' }, { status: 400 })
    cambios.nombre = n || null
  }
  if ('zona' in (body ?? {})) {
    const z = typeof body.zona === 'string' ? body.zona.trim() : ''
    if (z.length > 40) return NextResponse.json({ error: 'La zona pasa de 40 caracteres.' }, { status: 400 })
    cambios.zona = z || null
  }
  if ('activo' in (body ?? {})) {
    if (typeof body.activo !== 'boolean') return NextResponse.json({ error: 'activo debe ser verdadero o falso' }, { status: 400 })
    cambios.activo = body.activo
  }
  if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'Nada que cambiar.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().from('ubicaciones').update(cambios).eq('id', id).select().maybeSingle()
  if (error) return await respuestaError(error, ARCHIVO)
  if (!data) return NextResponse.json({ error: 'Ubicación no encontrada.' }, { status: 404 })
  return NextResponse.json(data)
}
