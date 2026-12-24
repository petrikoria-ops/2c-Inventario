import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear } from '@/lib/auth/permisos.server'
import { entrada, fechaISO, idDe, numero, respuestaInventario, texto, UUID } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/route.ts'

// Crea un proyecto de inventario (borrador). Idempotente por client_id: si la señal se cae y se reenvía,
// la base devuelve el mismo proyecto. Quién puede lo decide la base (gestionar ubicaciones).
//   { client_id, nombre, lugar_id, responsable_id?, inicio?, fin?, alcance?, notas?, tolerancia_pct?, tolerancia_abs? }
export async function POST(req: NextRequest) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireCrear('inventario_general')
  if (denegado) return denegado
  const b = await req.json().catch(() => null)
  const lugar = idDe(String(b?.lugar_id))
  if (typeof b?.client_id !== 'string' || !UUID.test(b.client_id)) return NextResponse.json({ error: 'Falta el identificador del proyecto.' }, { status: 400 })
  if (typeof b?.nombre !== 'string' || b.nombre.trim().length < 2) return NextResponse.json({ error: 'Ponle un nombre al inventario.' }, { status: 400 })
  if (!lugar) return NextResponse.json({ error: 'Elige el lugar.' }, { status: 400 })
  const tolPct = b.tolerancia_pct == null || b.tolerancia_pct === '' ? 0 : numero(b.tolerancia_pct)
  const tolAbs = b.tolerancia_abs == null || b.tolerancia_abs === '' ? 0 : numero(b.tolerancia_abs)
  if (tolPct == null || tolPct < 0 || tolPct > 100 || tolAbs == null || tolAbs < 0) return NextResponse.json({ error: 'La tolerancia no es válida.' }, { status: 400 })

  const { data, error } = await getSupabaseServer().rpc('inventario_crear_proyecto', {
    p_client_id: b.client_id,
    p_nombre: b.nombre.trim().slice(0, 80),
    p_lugar_id: lugar,
    p_responsable: typeof b.responsable_id === 'string' && UUID.test(b.responsable_id) ? b.responsable_id : null,
    p_inicio: fechaISO(b.inicio),
    p_fin: fechaISO(b.fin),
    p_alcance: texto(b.alcance, 500),
    p_notas: texto(b.notas, 2000),
    p_general: true,
    p_tol_pct: tolPct,
    p_tol_abs: tolAbs,
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data, { status: 201 })
}
