import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireCrear, getPerfil, requireActivo } from '@/lib/auth/permisos.server'
import { ITEMS_PLANTILLA_RIC } from '@/lib/verificacionRic/plantilla'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const apagado = await requireActivo('verificacion_ric')
  if (apagado) return apagado
  const sb = getSupabaseServer()
  const { searchParams } = new URL(req.url)
  const proyectoId = searchParams.get('proyecto')

  let query = sb.from('verificaciones_ric').select('*').order('fecha_visita', { ascending: false })
  if (proyectoId) query = query.eq('proyecto_id', proyectoId)

  const { data, error } = await query
  if (error) return await respuestaError(error, 'app/api/verificacion-ric/route.ts')
  return NextResponse.json(data ?? [])
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('verificacion_ric')
  if (denegado) return denegado

  const sb = getSupabaseServer()
  const perfil = await getPerfil()
  const body = await req.json()

  if (!body.proyecto_id) return NextResponse.json({ error: 'Selecciona una obra' }, { status: 400 })

  // Alcance: al menos una de las dos partes tiene que aplicar. incluye_seccion_a
  // define si se siembra la plantilla A.0-A.11 (~90 ítems) — queda fijo tras
  // crear; incluye_anexo_sat se puede activar después porque no siembra nada.
  const incluyeSeccionA = body.incluye_seccion_a !== false
  const incluyeAnexoSat = body.incluye_anexo_sat === true
  if (!incluyeSeccionA && !incluyeAnexoSat) {
    return NextResponse.json({ error: 'Selecciona al menos un alcance: Sección A o Anexo SAT.' }, { status: 400 })
  }

  let proyectoNombre: string | null = null
  const { data: proyecto } = await sb.from('proyectos').select('nombre').eq('id', body.proyecto_id).maybeSingle()
  proyectoNombre = proyecto?.nombre ?? null

  // Correlativo RIC-YYYY-NNN — mismo patrón robusto (reintento ante
  // colisión de UNIQUE) que /api/herramientas/entregar.
  const year = new Date().getFullYear()
  const { data: last } = await sb
    .from('verificaciones_ric')
    .select('numero')
    .like('numero', `RIC-${year}-%`)
    .order('numero', { ascending: false })
    .limit(1)
  const baseSeq = last?.[0]?.numero ? parseInt(last[0].numero.split('-')[2] ?? '0', 10) : 0

  let verificacion: any = null
  let numero = ''
  let err: { message: string; code?: string } | null = null
  for (let i = 0; i <= 3; i++) {
    numero = `RIC-${year}-${String(baseSeq + 1 + i).padStart(3, '0')}`
    const res = await sb
      .from('verificaciones_ric')
      .insert({
        numero,
        proyecto_id: body.proyecto_id,
        proyecto_nombre: proyectoNombre,
        cliente_mandante: body.cliente_mandante || null,
        ubicacion: body.ubicacion || null,
        fecha_visita: body.fecha_visita || new Date().toISOString().slice(0, 10),
        inspectores: body.inspectores || null,
        num_tableros: body.num_tableros ? parseInt(body.num_tableros, 10) : null,
        incluye_seccion_a: incluyeSeccionA,
        incluye_anexo_sat: incluyeAnexoSat,
        creado_por: perfil?.id ?? null,
      })
      .select()
      .single()
    if (!res.error) { verificacion = res.data; err = null; break }
    err = res.error
    if (res.error.code !== '23505') break
  }

  if (err || !verificacion) return await respuestaError(err, 'app/api/verificacion-ric/route.ts')

  // Sembrar ítems desde la plantilla — se copia el texto, no se referencia,
  // para que una verificación ya creada no cambie si la plantilla se edita.
  // Solo si incluye Sección A: una verificación "solo SAT" no lleva estos
  // ~90 ítems (y no se pueden sembrar después — ver comentario de arriba).
  if (incluyeSeccionA) {
    const itemsRows = ITEMS_PLANTILLA_RIC.map(it => ({
      verificacion_id: verificacion.id,
      bloque: it.bloque,
      tipo: it.tipo,
      orden: it.orden,
      texto: it.texto,
    }))
    const { error: itemsErr } = await sb.from('verificaciones_ric_items').insert(itemsRows)
    if (itemsErr) return await respuestaError(itemsErr, 'app/api/verificacion-ric/route.ts')
  }

  return NextResponse.json({ id: verificacion.id, numero }, { status: 201 })
}
