import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { escapeOrFilterValue } from '@/lib/utils'
import { requireCrear, requireActivo } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const apagado = await requireActivo('proveedores')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const q = new URL(req.url).searchParams.get('q') ?? ''
  let query = sb.from('proveedores').select('*').eq('activo', true)
  if (q) {
    const safeQ = escapeOrFilterValue(q)
    query = query.or(`nombre.ilike."%${safeQ}%",rut.ilike."%${safeQ}%",contacto.ilike."%${safeQ}%"`)
  }
  const { data, error } = await query.order('nombre')
  if (error) return await respuestaError(error, 'app/api/proveedores/route.ts')
  return NextResponse.json(data)
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('proveedores')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const { data, error } = await sb.from('proveedores').insert(await req.json()).select().single()
  if (error) return await respuestaError(error, 'app/api/proveedores/route.ts')
  return NextResponse.json(data, { status: 201 })
}
