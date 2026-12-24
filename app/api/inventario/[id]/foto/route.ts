import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, idDe } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/foto/route.ts'
const TIPOS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MAX = 5 * 1024 * 1024

// GET ?path=<proyecto>/<archivo> → URL firmada (5 min) para VER una foto en la revisión. Solo de este proyecto y solo
// si la persona tiene acceso a él (RLS) y la política del bucket la deja leer.
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const ruta = req.nextUrl.searchParams.get('path') ?? ''
  if (!proyecto || ruta.includes('..') || !ruta.startsWith(`${proyecto}/`)) return NextResponse.json({ error: 'Foto no válida.' }, { status: 400 })
  const sb = getSupabaseServer()
  const { data: p } = await sb.from('inventario_proyectos').select('id').eq('id', proyecto).maybeSingle()
  if (!p) return NextResponse.json({ error: 'Inventario no encontrado.' }, { status: 404 })
  const { data, error } = await sb.storage.from('inventario-fotos').createSignedUrl(ruta, 300)
  if (error || !data) return NextResponse.json({ error: 'No se pudo abrir la foto.' }, { status: 404 })
  return NextResponse.json({ url: data.signedUrl })
}

// Sube UNA foto de un producto al bucket privado «inventario-fotos» (ruta <proyecto>/<uuid>.<ext>) y devuelve
// la ruta, que luego va en la línea de conteo (foto_path). El celular ya la reduce; aquí se revisa tipo y tamaño.
// El bucket solo deja subir a quien cuenta o gestiona (política de la base). La foto es opcional.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  if (!proyecto) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const form = await req.formData().catch(() => null)
  const archivo = form?.get('foto')
  if (!(archivo instanceof File)) return NextResponse.json({ error: 'Falta la foto.' }, { status: 400 })
  const ext = TIPOS[archivo.type]
  if (!ext) return NextResponse.json({ error: 'La foto debe ser JPG, PNG o WebP.' }, { status: 400 })
  if (archivo.size > MAX) return NextResponse.json({ error: 'La foto pesa más de 5 MB.' }, { status: 400 })

  const sb = getSupabaseServer()
  const { data: p } = await sb.from('inventario_proyectos').select('id, estado').eq('id', proyecto).maybeSingle()   // RLS: solo quien tiene acceso
  if (!p) return NextResponse.json({ error: 'Inventario no encontrado.' }, { status: 404 })
  if (p.estado !== 'en_conteo') return NextResponse.json({ error: 'El inventario no está en conteo.' }, { status: 409 })

  const ruta = `${proyecto}/${randomUUID()}.${ext}`
  const { error } = await sb.storage.from('inventario-fotos').upload(ruta, await archivo.arrayBuffer(), { contentType: archivo.type, upsert: false })
  if (error) return await respuestaError({ code: (error as { statusCode?: string }).statusCode === '403' ? '42501' : undefined, message: error.message }, ARCHIVO)
  return NextResponse.json({ path: ruta }, { status: 201 })
}
