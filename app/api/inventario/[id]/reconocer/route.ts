import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import { logError } from '@/lib/errors/logError'
import { entrada, idDe } from '@/lib/inventario/api'
import { describirFoto, ErrorReconocimiento } from '@/lib/inventario/reconocer'
import { candidatosPorSolapamiento } from '@/lib/solicitudes/aiMatch'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const ARCHIVO = 'app/api/inventario/[id]/reconocer/route.ts'
const MAX_DATA_URL = 2_800_000                         // ~2 MB de foto: el celular la reduce antes (≈1024 px)
const VENTANA_MS = 60_000
const MAX_POR_VENTANA = 10
const usos = new Map<string, number[]>()              // freno por persona (mejor esfuerzo en un servidor sin estado)

function demasiado(uid: string): boolean {
  const ahora = Date.now()
  const lista = (usos.get(uid) ?? []).filter(t => ahora - t < VENTANA_MS)
  if (lista.length >= MAX_POR_VENTANA) { usos.set(uid, lista); return true }
  lista.push(ahora); usos.set(uid, lista)
  return false
}

// Sugiere materiales del catálogo a partir de una foto: { imagen: 'data:image/jpeg;base64,…' }.
// Devuelve lo que la IA vio y hasta 6 candidatos (id, código, descripción, unidad: NUNCA stock). Solo quien cuenta en
// este inventario y mientras está en conteo. La foto no se guarda; el catálogo no sale de esta app.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const perfil = await getPerfil()
  if (!proyecto || !perfil) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const b = await req.json().catch(() => null)
  const imagen = typeof b?.imagen === 'string' ? b.imagen : ''
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(imagen) || imagen.length > MAX_DATA_URL) {
    return NextResponse.json({ error: 'La foto no es válida o es demasiado grande.' }, { status: 400 })
  }

  const sb = getSupabaseServer()
  // Debe poder contar en este inventario (la base lo decide: RLS + conteo_puede_contar) y estar en conteo.
  const { data: p } = await sb.from('inventario_proyectos').select('estado, sesion_id').eq('id', proyecto).maybeSingle()
  if (!p || p.estado !== 'en_conteo' || !p.sesion_id) return NextResponse.json({ error: 'Este inventario no está en conteo.' }, { status: 409 })
  const { data: puede } = await sb.rpc('conteo_puede_contar', { p_sesion: p.sesion_id })
  if (puede !== true) return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  if (demasiado(perfil.id)) return NextResponse.json({ error: 'Muchas fotos seguidas. Espera un minuto o busca por nombre.' }, { status: 429 })

  let vista
  try { vista = await describirFoto(imagen) } catch (e) {
    const err = e instanceof ErrorReconocimiento ? e : new ErrorReconocimiento('No se pudo reconocer la foto.', 502)
    if (err.estado !== 503) await logError({ mensaje: `Reconocimiento por foto: ${err.message}`, archivo: ARCHIVO })
    return NextResponse.json({ error: err.message }, { status: err.estado })
  }

  // Calce contra el catálogo (aquí, sin mandar el catálogo a ningún tercero).
  const palabras = Array.from(new Set([
    ...vista.palabras_clave, ...(vista.producto?.split(/\s+/) ?? []), ...(vista.medidas?.split(/[\s,;]+/) ?? []), vista.marca ?? '', vista.referencia ?? '',
  ].map(x => x.replace(/[%,()*\\'"]/g, ' ').trim()).filter(x => x.length >= 3))).slice(0, 10)
  const sugerencias: { id: number; codigo: string; descripcion: string; unidad: string }[] = []
  const vistos = new Set<number>()
  const poner = (m: { id: number; codigo: string; descripcion: string; unidad: string }) => { if (!vistos.has(m.id)) { vistos.add(m.id); sugerencias.push(m) } }

  if (vista.codigo_barras) {
    const { data } = await sb.rpc('material_por_codigo', { p_codigo: vista.codigo_barras })
    const f = ((data ?? []) as { o_id: number; o_codigo: string; o_descripcion: string; o_unidad: string }[])[0]
    if (f) poner({ id: f.o_id, codigo: f.o_codigo, descripcion: f.o_descripcion, unidad: f.o_unidad })
  }
  if (palabras.length > 0) {
    const filtro = palabras.map(w => `descripcion.ilike.%${w}%,codigo.ilike.%${w}%`).join(',')
    const { data } = await sb.from('materiales').select('id, codigo, descripcion, unidad').eq('activo', true).or(filtro).limit(150)
    const cands = (data ?? []) as { id: number; codigo: string; descripcion: string; unidad: string }[]
    const texto = [vista.producto, vista.marca, vista.referencia, vista.medidas, ...vista.palabras_clave].filter(Boolean).join(' ')
    for (const c of candidatosPorSolapamiento(texto, cands.map(m => ({ id: m.id, codigo: m.codigo, descripcion: m.descripcion })), 6)) {
      const m = cands.find(x => x.id === c.id); if (m) poner(m)
    }
  }
  return NextResponse.json({ vista, sugerencias: sugerencias.slice(0, 6) })
}
