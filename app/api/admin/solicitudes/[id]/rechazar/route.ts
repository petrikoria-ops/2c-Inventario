import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function POST(_req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || (perfil.nivel_acceso !== 'admin_software' && perfil.nivel_acceso !== 'master')) {
    return NextResponse.json({ error: 'No tienes permiso para rechazar solicitudes.' }, { status: 403 })
  }

  const sb = getSupabaseServer()
  const { data, error } = await sb.from('solicitudes_enrolamiento')
    .update({ estado: 'rechazada', resuelto_en: new Date().toISOString(), resuelto_por: perfil.id })
    .eq('id', params.id)
    .eq('estado', 'pendiente')
    .select('id')

  if (error) return respuestaError(error, 'app/api/admin/solicitudes/[id]/rechazar/route.ts')
  if (!data || data.length === 0) {
    return NextResponse.json({ error: 'La solicitud ya fue resuelta o no existe.' }, { status: 409 })
  }
  return NextResponse.json({ ok: true })
}
