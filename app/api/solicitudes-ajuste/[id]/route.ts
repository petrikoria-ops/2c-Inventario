import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, esJefeDeBodegaOGerencia } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

// Aprobar/rechazar es lo único que se puede hacer sobre una solicitud ya
// creada (no hay edición de campos sueltos) — y exige
// esJefeDeBodegaOGerencia(), no el `modificar` genérico del módulo.
// Aprobar dispara registrar_movimiento (tipo='ajuste': `cantidad_reportada`
// es el nuevo stock total, no un delta) dentro de resolver_ajuste_inventario
// (migración 20261222130000): una sola transacción, y se RECHAZA con 409 si el
// stock ya no es el que había al pedir el ajuste (stock_actual_sistema), para no
// pisar lo que se movió en el intertanto. En ese caso hay que pedirlo de nuevo.
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!esJefeDeBodegaOGerencia(perfil)) {
    return NextResponse.json({ error: 'Solo el Encargado de bodega o Gerencia puede aprobar o rechazar un ajuste.' }, { status: 403 })
  }

  const { estado } = await req.json()
  if (estado !== 'aprobado' && estado !== 'rechazado') {
    return NextResponse.json({ error: 'estado debe ser "aprobado" o "rechazado"' }, { status: 400 })
  }

  const sb = getSupabaseServer()
  const { data, error } = await sb.rpc('resolver_ajuste_inventario', { p_id: Number(params.id), p_estado: estado })
  if (error) return respuestaError(error, 'api/solicitudes-ajuste/[id] PATCH')
  return NextResponse.json(data)
}
