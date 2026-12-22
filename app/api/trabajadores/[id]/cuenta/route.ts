import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

const ARCHIVO = 'app/api/trabajadores/[id]/cuenta/route.ts'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Vincula (o suelta) la cuenta de una persona con su ficha de trabajador.
// Es OPCIONAL: no todo trabajador tiene cuenta y no toda cuenta tiene ficha.
// Solo admin_software / master. Una cuenta solo puede estar en UNA ficha
// (índice único parcial uq_trabajadores_perfil).
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || (perfil.nivel_acceso !== 'admin_software' && perfil.nivel_acceso !== 'master')) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  }

  const trabajadorId = Number(params.id)
  if (!Number.isInteger(trabajadorId) || trabajadorId <= 0) {
    return NextResponse.json({ error: 'Trabajador no válido.' }, { status: 400 })
  }
  const body = await req.json().catch(() => null)
  const perfilId = body?.perfil_id
  if (perfilId !== null && !(typeof perfilId === 'string' && UUID.test(perfilId))) {
    return NextResponse.json({ error: 'Cuenta no válida.' }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  if (perfilId !== null) {
    const { data: existe } = await admin.from('perfiles').select('id').eq('id', perfilId).maybeSingle()
    if (!existe) return NextResponse.json({ error: 'No existe esa cuenta.' }, { status: 404 })
  }

  const { data, error } = await admin
    .from('trabajadores').update({ perfil_id: perfilId }).eq('id', trabajadorId).select('id')
  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Esa cuenta ya está vinculada a otra ficha de trabajador.' }, { status: 409 })
    }
    return respuestaError(error, ARCHIVO)
  }
  if (!data || data.length === 0) return NextResponse.json({ error: 'Trabajador no encontrado.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
