import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar, requireEliminar, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function GET(_: NextRequest, { params }: Ctx) {
  const apagado = await requireActivo('pruebas_alimentadores')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const { data, error } = await sb
    .from('pruebas_alimentadores')
    .select('*,pruebas_alimentadores_alimentadores(*,pruebas_alimentadores_items(*))')
    .eq('id', params.id)
    .single()

  if (error) return await respuestaError(error, 'app/api/pruebas-alimentadores/[id]/route.ts')
  return NextResponse.json(data)
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denegado = await requireModificar('pruebas_alimentadores')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const body = await req.json()
  const patch: Record<string, unknown> = {}

  for (const campo of [
    'cliente_mandante', 'ubicacion', 'fecha_visita', 'inspectores',
    'instrumento', 'observaciones',
    'estado', 'firma_nombre', 'firma_rut', 'firma_cargo', 'firma_imagen_url',
    'verificacion_ric_id',
  ]) {
    if (body[campo] !== undefined) patch[campo] = body[campo]
  }

  // Vincular a una obra real del sistema — ver mismo criterio en
  // /api/verificacion-ric/[id].
  if (body.proyecto_id !== undefined) {
    patch.proyecto_id = body.proyecto_id || null
    if (body.proyecto_id) {
      const { data: proyecto } = await sb.from('proyectos').select('nombre').eq('id', body.proyecto_id).maybeSingle()
      patch.proyecto_nombre = proyecto?.nombre ?? null
    }
  }

  const { data, error } = await sb
    .from('pruebas_alimentadores')
    .update(patch)
    .eq('id', params.id)
    .select()
    .single()

  if (error) return await respuestaError(error, 'app/api/pruebas-alimentadores/[id]/route.ts')
  return NextResponse.json(data)
}

// Elimina el test completo (alimentadores + mediciones en cascada) — sin
// importar el estado.
export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denegado = await requireEliminar('pruebas_alimentadores')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { error } = await sb.from('pruebas_alimentadores').delete().eq('id', params.id)
  if (error) return await respuestaError(error, 'app/api/pruebas-alimentadores/[id]/route.ts')
  return NextResponse.json({ ok: true })
}
