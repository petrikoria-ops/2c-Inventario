import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// POST /api/herramientas/entregar
// Body: { herramientas: [{id, codigo, descripcion, notas?}], trabajador_id, trabajador_nombre, usuario, observaciones }
// Efecto: crea entrega, actualiza responsable en cada herramienta

export async function POST(req: NextRequest) {
  const apagado = await requireActivo('herramientas_entrega')
  if (apagado) return apagado
  const denegado = await requireCrear('herramientas')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { herramientas, trabajador_id, trabajador_nombre, usuario, observaciones } = await req.json()

  if (!herramientas?.length)       return NextResponse.json({ error: 'Sin herramientas' }, { status: 400 })
  if (!trabajador_nombre?.trim())  return NextResponse.json({ error: 'Trabajador requerido' }, { status: 400 })

  // Folio EH-YYYY-NNN desde la base (siguiente_folio: contador con bloqueo, salta los
  // ocupados). Si aun así hubiera una colisión de UNIQUE (alguien insertó un folio a
  // mano en el intertanto) se pide el siguiente, hasta 3 veces.
  let entrega: any = null
  let numero = ''
  let entregaErr: { code?: string | null; message?: string | null } | null = null
  for (let i = 0; i <= 3; i++) {
    const { data: folio, error: errFolio } = await sb.rpc('siguiente_folio', { p_prefijo: 'EH' })
    if (errFolio || !folio) return respuestaError(errFolio, 'api/herramientas/entregar POST (folio)')
    numero = folio as string
    const res = await sb
      .from('entregas_herramientas')
      .insert({
        numero,
        trabajador_id:    trabajador_id || null,
        trabajador_nombre: trabajador_nombre.trim(),
        usuario:          usuario || 'admin',
        observaciones:    observaciones || null,
      })
      .select()
      .single()
    if (!res.error) { entrega = res.data; entregaErr = null; break }
    entregaErr = res.error
    if (res.error.code !== '23505') break
  }

  if (entregaErr || !entrega) return respuestaError(entregaErr, 'api/herramientas/entregar POST')

  // Insertar ítems
  const itemsRows = herramientas.map((h: any) => ({
    entrega_id:    entrega.id,
    herramienta_id: h.id,
    codigo:        h.codigo,
    descripcion:   h.descripcion,
    notas:         h.notas || null,
  }))
  const { error: itemsErr } = await sb.from('entregas_herramientas_items').insert(itemsRows)
  if (itemsErr) return await respuestaError(itemsErr, 'app/api/herramientas/entregar/route.ts')

  // Actualizar responsable en cada herramienta
  const herramientaIds: number[] = herramientas.map((h: any) => h.id)
  const { error: updErr } = await sb
    .from('herramientas')
    .update({ responsable: trabajador_nombre.trim() })
    .in('id', herramientaIds)
  if (updErr) return await respuestaError(updErr, 'app/api/herramientas/entregar/route.ts')

  return NextResponse.json({ id: entrega.id, numero }, { status: 201 })
}
