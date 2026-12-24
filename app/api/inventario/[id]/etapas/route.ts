import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, fechaISO, idDe, numero, respuestaInventario, texto, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/etapas/route.ts'

// Edita una etapa del plan: { etapa_id, responsable_id?, fecha_plan?, pct?, notas? }.
// Las etapas calculadas (4 a 7) no aceptan avance manual: la base lo rechaza.
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  const etapa = idDe(String(b?.etapa_id))
  if (!proyecto || !etapa) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const pct = b.pct == null || b.pct === '' ? null : numero(b.pct)
  if (pct != null && (pct < 0 || pct > 100)) return NextResponse.json({ error: 'El avance va de 0 a 100.' }, { status: 400 })

  const sb = getSupabaseServer()
  // La etapa debe ser de ESTE proyecto (la URL y el cuerpo no pueden contradecirse).
  const { data: e } = await sb.from('inventario_etapas').select('id').eq('id', etapa).eq('proyecto_id', proyecto).maybeSingle()
  if (!e) return NextResponse.json({ error: 'Etapa no encontrada.' }, { status: 404 })
  const { error } = await sb.rpc('inventario_actualizar_etapa', {
    p_etapa: etapa,
    p_responsable: typeof b.responsable_id === 'string' && UUID.test(b.responsable_id) ? b.responsable_id : null,
    p_fecha_plan: fechaISO(b.fecha_plan),
    p_pct: pct,
    p_notas: texto(b.notas, 500),
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json({ ok: true })
}
