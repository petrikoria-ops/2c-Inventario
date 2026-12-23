import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// Renombra o desactiva un lugar: { nombre?, activo? }.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const apagado = await requireActivo('ubicaciones')
  if (apagado) return apagado
  if (!puedeGestionarUbicaciones(await getPerfil())) {
    return NextResponse.json({ error: 'Solo el Encargado de bodega (o quien lo apoya) edita lugares.' }, { status: 403 })
  }
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Id no válido' }, { status: 400 })
  const body = await req.json().catch(() => null)
  const cambios: Record<string, unknown> = {}
  if ('nombre' in (body ?? {})) {
    const n = typeof body.nombre === 'string' ? body.nombre.trim() : ''
    if (n.length < 2 || n.length > 60) return NextResponse.json({ error: 'El nombre debe tener entre 2 y 60 caracteres.' }, { status: 400 })
    cambios.nombre = n
  }
  if ('activo' in (body ?? {})) {
    if (typeof body.activo !== 'boolean') return NextResponse.json({ error: 'activo debe ser verdadero o falso' }, { status: 400 })
    cambios.activo = body.activo
  }
  if (Object.keys(cambios).length === 0) return NextResponse.json({ error: 'Nada que cambiar.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().from('lugares').update(cambios).eq('id', id).select().maybeSingle()
  if (error) return await respuestaError(error, 'app/api/lugares/[id]/route.ts')
  if (!data) return NextResponse.json({ error: 'Lugar no encontrado.' }, { status: 404 })
  return NextResponse.json(data)
}
