import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, UUID } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/ingresos/route.ts'

// Guarda (crea o reemplaza) el borrador de una recepción y, con confirmar:true, la confirma en el mismo paso.
//   { client_id, cabecera, items, confirmar? }
// Idempotente: el mismo client_id es SIEMPRE la misma recepción y confirmar nunca suma dos veces.
// Quién puede lo decide la base (puede_mover_stock()).
export async function POST(req: NextRequest) {
  const ent = await entrada('ingresos')
  if (ent.error) return ent.error
  const b = await req.json().catch(() => null)
  if (!b || typeof b.client_id !== 'string' || !UUID.test(b.client_id)) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  if (!Array.isArray(b.items) || b.items.length > 300) return NextResponse.json({ error: 'Los ítems no son válidos (máximo 300).' }, { status: 400 })

  const sb = getSupabaseServer()
  const g = await sb.rpc('guardar_recepcion', { p_client_id: b.client_id, p_cabecera: b.cabecera ?? {}, p_items: b.items })
  if (g.error) return await respuestaError(g.error, ARCHIVO)
  const guardada = g.data as { id: number; folio: string; estado: string }
  if (b.confirmar !== true) return NextResponse.json(guardada)

  const c = await sb.rpc('confirmar_recepcion', { p_id: guardada.id })
  if (c.error) return await respuestaError(c.error, ARCHIVO)   // el borrador queda guardado
  return NextResponse.json(c.data)
}
