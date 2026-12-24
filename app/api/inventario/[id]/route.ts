import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, fechaISO, idDe, numero, respuestaInventario, texto, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/route.ts'

// Edita los datos del plan (nombre, responsable, fechas, alcance, notas, tolerancia). Solo lo enviado cambia.
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const id = idDe(params.id)
  const b = await req.json().catch(() => null)
  if (!id || !b) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const tolPct = b.tolerancia_pct == null || b.tolerancia_pct === '' ? null : numero(b.tolerancia_pct)
  const tolAbs = b.tolerancia_abs == null || b.tolerancia_abs === '' ? null : numero(b.tolerancia_abs)
  if ((tolPct != null && (tolPct < 0 || tolPct > 100)) || (tolAbs != null && tolAbs < 0)) return NextResponse.json({ error: 'La tolerancia no es válida.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().rpc('inventario_actualizar_proyecto', {
    p_id: id,
    p_nombre: typeof b.nombre === 'string' && b.nombre.trim().length >= 2 ? b.nombre.trim().slice(0, 80) : null,
    p_responsable: typeof b.responsable_id === 'string' && UUID.test(b.responsable_id) ? b.responsable_id : null,
    p_inicio: fechaISO(b.inicio),
    p_fin: fechaISO(b.fin),
    p_alcance: texto(b.alcance, 500),
    p_notas: texto(b.notas, 2000),
    p_tol_pct: tolPct,
    p_tol_abs: tolAbs,
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
