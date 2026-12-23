import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

const CAMPOS = ['ver', 'crear', 'modificar', 'eliminar'] as const

// Upsert de una sola celda de la matriz — el resto de columnas del row
// (si ya existe) no se tocan; PostgREST solo actualiza las columnas
// presentes en el payload ante conflicto.
export async function PATCH(req: NextRequest) {
  const denegado = await requireAdmin()
  if (denegado) return denegado

  const body = await req.json()
  const { departamento, puesto, modulo, campo, valor } = body

  if (!departamento || !puesto || !modulo || !CAMPOS.includes(campo) || typeof valor !== 'boolean') {
    return NextResponse.json({ error: 'Parámetros inválidos' }, { status: 400 })
  }

  const sb = getSupabaseAdmin()
  const { data, error } = await sb
    .from('permisos_puesto')
    .upsert({ departamento, puesto, modulo, [campo]: valor }, { onConflict: 'departamento,puesto,modulo' })
    .select()
    .single()

  if (error) return await respuestaError(error, 'app/api/admin/permisos/puesto/route.ts')
  return NextResponse.json(data)
}
