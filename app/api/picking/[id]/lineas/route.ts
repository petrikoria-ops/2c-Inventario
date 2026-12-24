import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada } from '@/lib/conteo/api'

export const dynamic = 'force-dynamic'

// Confirma (o corrige) una línea de picking. Es un SET: mandarla dos veces deja lo mismo.
//   { linea_id, cantidad, ubicacion?, material?, motivo? }
// ubicacion/material = lo escaneado; la base comprueba que sean los de la línea. Sin ellos queda «manual».
export async function POST(req: NextRequest) {
  const ent = await entrada('picking')
  if (ent.error) return ent.error
  const b = await req.json().catch(() => null)
  const cantidad = Number(b?.cantidad)
  if (!b || !Number.isInteger(b.linea_id) || b.linea_id <= 0 || !Number.isFinite(cantidad) || cantidad < 0) {
    return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  }
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null)
  const { data, error } = await getSupabaseServer().rpc('picking_confirmar_linea', {
    p_linea_id: b.linea_id, p_cantidad: cantidad, p_ub_codigo: texto(b.ubicacion), p_mat_codigo: texto(b.material), p_motivo: texto(b.motivo),
  })
  if (error) return await respuestaError(error, 'app/api/picking/[id]/lineas/route.ts')
  return NextResponse.json(data)
}
