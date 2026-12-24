import { NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/zonas/[zid]/aprobar/route.ts'

// El jefe de bodega aprueba una zona ya contada. Si después alguien la reabre, la aprobación se revoca sola.
export async function POST(_req: Request, { params }: { params: { id: string; zid: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const zona = idDe(params.zid)
  if (!proyecto || !zona) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const sb = getSupabaseServer()
  const { data: z } = await sb.from('inventario_zonas').select('id').eq('id', zona).eq('proyecto_id', proyecto).maybeSingle()
  if (!z) return NextResponse.json({ error: 'Zona no encontrada.' }, { status: 404 })
  const { error } = await sb.rpc('inventario_aprobar_zona', { p_zona: zona })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
