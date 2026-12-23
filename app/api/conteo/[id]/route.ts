import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe, UUID } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/conteo/[id]/route.ts'

// Acciones de gestión sobre un conteo (todas validadas por la base según el puesto):
//   { accion: 'asignar', asignados: uuid[] }            · gestiona bodega
//   { accion: 'agregar_ubicaciones', ubicaciones: [] }  · gestiona bodega
//   { accion: 'pedir_reconteo', items?: [{ubicacion_id, material_id}] }  · jefe de bodega / Gerencia
//   { accion: 'cerrar', no_contados_en_cero?: boolean }                 · jefe de bodega / Gerencia (todo o nada)
//   { accion: 'anular', motivo? }                                       · jefe de bodega / Gerencia
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada()
  if (ent.error) return ent.error
  const id = idDe(params.id)
  if (!id) return NextResponse.json({ error: 'Conteo no válido.' }, { status: 400 })
  const b = await req.json().catch(() => null)
  const sb = getSupabaseServer()

  switch (b?.accion) {
    case 'asignar': {
      const asignados = Array.isArray(b.asignados) ? b.asignados.filter((x: unknown) => typeof x === 'string' && UUID.test(x)) : []
      const { error } = await sb.rpc('conteo_asignar', { p_sesion: id, p_asignados: asignados })
      if (error) return await respuestaError(error, ARCHIVO)
      return NextResponse.json({ ok: true })
    }
    case 'agregar_ubicaciones': {
      const ubi = Array.isArray(b.ubicaciones) ? b.ubicaciones.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : []
      if (ubi.length === 0) return NextResponse.json({ error: 'Elige ubicaciones.' }, { status: 400 })
      const { error } = await sb.rpc('conteo_agregar_ubicaciones', { p_sesion: id, p_ubicaciones: ubi })
      if (error) return await respuestaError(error, ARCHIVO)
      return NextResponse.json({ ok: true })
    }
    case 'pedir_reconteo': {
      const items = Array.isArray(b.items)
        ? b.items.map((x: any) => ({ ubicacion_id: Number(x?.ubicacion_id), material_id: Number(x?.material_id) }))
            .filter((x: any) => Number.isInteger(x.ubicacion_id) && Number.isInteger(x.material_id))
        : null
      const { data, error } = await sb.rpc('conteo_pedir_reconteo', { p_sesion: id, p_items: items })
      if (error) return await respuestaError(error, ARCHIVO)
      return NextResponse.json({ reconteos: data })
    }
    case 'cerrar': {
      const { data, error } = await sb.rpc('cerrar_conteo', { p_sesion: id, p_no_contados_en_cero: b.no_contados_en_cero === true })
      if (error) return await respuestaError(error, ARCHIVO)
      return NextResponse.json(data)
    }
    case 'anular': {
      const { error } = await sb.rpc('conteo_anular', { p_sesion: id, p_motivo: typeof b.motivo === 'string' ? b.motivo.slice(0, 200) : null })
      if (error) return await respuestaError(error, ARCHIVO)
      return NextResponse.json({ ok: true })
    }
    default:
      return NextResponse.json({ error: 'Acción no válida.' }, { status: 400 })
  }
}
