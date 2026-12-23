import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

// Genera una solicitud de compra con los ítems faltantes del BOM de un proyecto
export async function POST(req: NextRequest, { params }: Ctx) {
  const denegado = await requireCrear('compras')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const { faltantes, observaciones } = await req.json() as {
    faltantes: { codigo: string; descripcion: string; unidad: string; faltante: number; material_id: number | null }[]
    observaciones?: string
  }

  if (!faltantes?.length) {
    return NextResponse.json({ error: 'No hay ítems faltantes' }, { status: 400 })
  }

  // Obtener info del proyecto para la observación
  const { data: proy } = await sb.from('proyectos').select('ot,nombre').eq('id', params.id).single()

  // Obtener precios de los materiales
  const materialIds = faltantes.map(f => f.material_id).filter((id): id is number => id != null)
  const { data: mats } = materialIds.length
    ? await sb.from('materiales').select('id,precio_unitario,proveedores(nombre)').in('id', materialIds)
    : { data: [] as any[] }
  const matMap: Record<number, any> = {}
  ;(mats ?? []).forEach((m: any) => { matMap[m.id] = m })

  // Folio SC-YYYY-NNN desde la base (siguiente_folio): sin «último + 1» en la ruta.
  const { data: folio, error: errFolio } = await sb.rpc('siguiente_folio', { p_prefijo: 'SC' })
  if (errFolio || !folio) return respuestaError(errFolio, 'api/proyectos/[id]/solicitud POST (folio)')
  const numero = folio as string

  // Crear solicitud
  const obs = observaciones || (proy ? `Generada desde proyecto ${proy.ot} — ${proy.nombre}` : 'Generada desde factibilidad')
  const { data: sol, error: solErr } = await sb
    .from('solicitudes_compra')
    .insert({ numero, observaciones: obs })
    .select()
    .single()

  if (solErr) return await respuestaError(solErr, 'app/api/proyectos/[id]/solicitud/route.ts')

  // Crear ítems
  const solItems = faltantes.map(f => {
    const mat = f.material_id ? matMap[f.material_id] : null
    return {
      solicitud_id:       sol.id,
      material_id:        f.material_id,
      codigo:             f.codigo,
      descripcion:        f.descripcion,
      unidad:             f.unidad,
      cantidad_pedida:    f.faltante,
      proveedor_sugerido: mat?.proveedores?.nombre ?? null,
      precio_unitario:    mat?.precio_unitario ?? null,
    }
  })

  const { error: itemsErr } = await sb.from('solicitudes_compra_items').insert(solItems)
  if (itemsErr) return await respuestaError(itemsErr, 'app/api/proyectos/[id]/solicitud/route.ts')

  return NextResponse.json({ id: sol.id, numero }, { status: 201 })
}
