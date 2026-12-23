import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import { cargarSesion } from '@/lib/conteo/datos'
import PanelConteo from '@/components/conteo/PanelConteo'

export const metadata: Metadata = { title: 'Conteo — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function ConteoDetallePage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const sb = getSupabaseServer()
  const r = await cargarSesion(sb, id)
  if (!r.sesion) notFound()

  // Espejo de puede_aprobar_conteo() / puede_gestionar_ubicaciones() (la base es la barrera real).
  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  const gestiona = puedeGestionarUbicaciones(perfil)
  const asignados = r.asignados ?? []
  const puedeContar = aprueba || asignados.some(a => a.usuario_id === perfil.id)

  const revisar = await sb.from('conteo_lineas')
    .select('id, ubicacion_id, codigo_texto, descripcion_texto, cantidad, contado_por_nombre')
    .eq('sesion_id', id).is('material_id', null).eq('anulada', false).eq('resuelta', false).order('id')
  const codUb = new Map((r.zonas ?? []).map(z => [z.ubicacion_id, z.codigo]))

  let diferencias: any[] = []
  let ajustes: any[] = []
  if (aprueba) {
    const d = await sb.rpc('conteo_diferencias', { p_sesion: id })
    diferencias = d.data ?? []
    const a = await sb.from('conteo_ajustes').select('id, ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, reubicado, resultado').eq('sesion_id', id).order('id')
    ajustes = a.data ?? []
  }

  let personas: { id: string; nombre: string; puesto: string }[] = []
  let ubicacionesLibres: { id: number; codigo: string; nombre: string | null }[] = []
  if (gestiona && (r.sesion.estado === 'abierta' || r.sesion.estado === 'en_revision')) {
    const [cand, ubi] = await Promise.all([
      sb.rpc('conteo_candidatos'),
      sb.from('ubicaciones').select('id, codigo, nombre').eq('activo', true).eq('es_sistema', false).eq('lugar_id', r.sesion.lugar_id).order('codigo'),
    ])
    personas = ((cand.data ?? []) as { o_id: string; o_nombre: string; o_puesto: string }[]).map(p => ({ id: p.o_id, nombre: p.o_nombre, puesto: p.o_puesto }))
    const ya = new Set((r.zonas ?? []).map(z => z.ubicacion_id))
    ubicacionesLibres = (ubi.data ?? []).filter(u => !ya.has(u.id))
  }

  return (
    <PanelConteo
      sesion={r.sesion}
      zonas={r.zonas ?? []}
      asignados={asignados.map(a => ({ id: a.usuario_id, nombre: a.nombre ?? '' }))}
      reconteo={r.reconteo ?? []}
      porRevisar={(revisar.data ?? []).map(l => ({ id: l.id, ubicacion: codUb.get(l.ubicacion_id) ?? '', codigo: l.codigo_texto, descripcion: l.descripcion_texto, cantidad: Number(l.cantidad), por: l.contado_por_nombre }))}
      diferencias={diferencias}
      ajustes={ajustes.length}
      aprueba={aprueba}
      gestiona={gestiona}
      puedeContar={puedeContar}
      personas={personas}
      ubicacionesLibres={ubicacionesLibres}
    />
  )
}
