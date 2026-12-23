import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

export async function POST(_req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || (perfil.nivel_acceso !== 'admin_software' && perfil.nivel_acceso !== 'master')) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  }

  const sb = getSupabaseServer()
  const { error } = await sb.from('error_log')
    .update({ resuelto: true, resuelto_en: new Date().toISOString(), resuelto_por: perfil.id })
    .eq('id', params.id)

  if (error) return await respuestaError(error, 'app/api/admin/errors/[id]/resolver/route.ts')
  return NextResponse.json({ ok: true })
}
