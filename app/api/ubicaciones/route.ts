import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones, requireActivo } from '@/lib/auth/permisos.server'
import { parsearListaUbicaciones, codigoValido, normalizarCodigo } from '@/lib/ubicaciones'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/ubicaciones/route.ts'
const MAX_LOTE = 200

export async function GET() {
  const apagado = await requireActivo('ubicaciones')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const [lug, ubi] = await Promise.all([
    sb.from('lugares').select('*').order('id'),
    sb.from('ubicaciones').select('*').order('codigo'),
  ])
  if (lug.error) return await respuestaError(lug.error, ARCHIVO)
  if (ubi.error) return await respuestaError(ubi.error, ARCHIVO)
  return NextResponse.json({ lugares: lug.data, ubicaciones: ubi.data })
}

// Crea una ubicación { lugar_id, codigo, nombre?, zona? } o varias { lugar_id, lista: "COD ; nombre\n…" }.
// Todo o nada: si una línea falla (código repetido, etc.) no se crea ninguna.
export async function POST(req: NextRequest) {
  const apagado = await requireActivo('ubicaciones')
  if (apagado) return apagado
  const perfil = await getPerfil()
  if (!puedeGestionarUbicaciones(perfil)) {
    return NextResponse.json({ error: 'Solo el Encargado de bodega (o quien lo apoya) crea ubicaciones.' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const lugarId = Number(body?.lugar_id)
  if (!Number.isInteger(lugarId) || lugarId <= 0) return NextResponse.json({ error: 'Elige un lugar.' }, { status: 400 })

  let filas: { lugar_id: number; codigo: string; nombre: string | null; zona: string | null }[] = []
  if (typeof body?.lista === 'string') {
    const { validas, errores } = parsearListaUbicaciones(body.lista)
    if (errores.length) return NextResponse.json({ error: errores.slice(0, 5).join(' ') }, { status: 400 })
    filas = validas.map(v => ({ lugar_id: lugarId, codigo: v.codigo, nombre: v.nombre, zona: null }))
  } else {
    const codigo = normalizarCodigo(String(body?.codigo ?? ''))
    if (!codigoValido(codigo)) return NextResponse.json({ error: 'Código no válido: usa letras, números y guiones (hasta 30), ej. A-02-03.' }, { status: 400 })
    const nombre = typeof body?.nombre === 'string' && body.nombre.trim() ? body.nombre.trim().slice(0, 80) : null
    const zona = typeof body?.zona === 'string' && body.zona.trim() ? body.zona.trim().slice(0, 40) : null
    filas = [{ lugar_id: lugarId, codigo, nombre, zona }]
  }
  if (filas.length === 0) return NextResponse.json({ error: 'No hay nada que crear.' }, { status: 400 })
  if (filas.length > MAX_LOTE) return NextResponse.json({ error: `Máximo ${MAX_LOTE} ubicaciones por vez.` }, { status: 400 })

  const { data, error } = await getSupabaseServer().from('ubicaciones').insert(filas).select()
  if (error) return await respuestaError(error, ARCHIVO)
  return NextResponse.json({ creadas: data?.length ?? 0, ubicaciones: data }, { status: 201 })
}
