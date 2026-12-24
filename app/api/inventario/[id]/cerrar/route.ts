import { NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/cerrar/route.ts'

// Cierra el inventario (solo jefe de bodega o Gerencia): todo o nada, en una transacción de la base. Si falta algo
// (zonas sin aprobar, productos nuevos sin resolver, no contados sin decisión, stock movido…) responde con el motivo y
// NO toca el stock. Un doble clic no duplica ajustes: el segundo recibe «ya está cerrado» (hint estado).
// Si el stock se movió justo entre la revisión y el cierre, devuelve estado «en_revision» con reconteo (no se pisa nada).
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  if (!proyecto) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('cerrar_inventario', { p_proyecto: proyecto })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
