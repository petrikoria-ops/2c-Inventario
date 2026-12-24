import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones, puedeModificar } from '@/lib/auth/permisos.server'
import { cargarActividad, cargarEtapas, cargarNoContados, cargarProyecto, cargarPropuestos, cargarRevision, cargarZonas, type Actividad, type FilaNoContado, type FilaRevision, type Propuesto } from '@/lib/inventario/datos'
import PanelInventario from '@/components/inventario/PanelInventario'

export const metadata: Metadata = { title: 'Proyecto de inventario — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function InventarioDetallePage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const sb = getSupabaseServer()
  const { proyecto } = await cargarProyecto(sb, id)
  if (!proyecto) notFound()
  const [etapas, zonas, lugar] = await Promise.all([
    cargarEtapas(sb, id), cargarZonas(sb, id),
    sb.from('lugares').select('nombre').eq('id', proyecto.lugar_id).maybeSingle(),
  ])

  // Espejos de la base (puede_gestionar_ubicaciones / puede_aprobar_conteo): la base es la barrera real.
  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  const gestiona = puedeGestionarUbicaciones(perfil) && puedeModificar(perfil, 'inventario_general')
  const puedeContar = proyecto.estado === 'en_conteo' && (aprueba || zonas.some(z => z.asignados.some(a => a.id === perfil.id)))

  let personas: { id: string; nombre: string; puesto: string }[] = []
  let ubicaciones: { id: number; codigo: string; nombre: string | null }[] = []
  if (gestiona && ['borrador', 'en_preparacion', 'en_conteo'].includes(proyecto.estado)) {
    const [cand, ubi] = await Promise.all([
      sb.rpc('conteo_candidatos'),
      sb.from('ubicaciones').select('id, codigo, nombre').eq('activo', true).eq('es_sistema', false).eq('lugar_id', proyecto.lugar_id).order('codigo'),
    ])
    personas = ((cand.data ?? []) as { o_id: string; o_nombre: string; o_puesto: string }[]).map(p => ({ id: p.o_id, nombre: p.o_nombre, puesto: p.o_puesto }))
    ubicaciones = ubi.data ?? []
  }

  // Revisión y cierre: solo quien aprueba (la base también lo exige) y mientras el inventario está vivo.
  const enRevisionViva = aprueba && ['en_conteo', 'en_revision'].includes(proyecto.estado)
  let propuestos: Propuesto[] = []
  let revision: FilaRevision[] = []
  let noContados: FilaNoContado[] = []
  let resumen = { contados: 0, exactos: 0, conDiferencia: 0 }
  if (aprueba && proyecto.sesion_id) {
    propuestos = await cargarPropuestos(sb, id)
    if (enRevisionViva) {
      const [rev, nc] = await Promise.all([cargarRevision(sb, id), cargarNoContados(sb, id)])
      const contadas = rev.filter(r => r.contado != null)
      const exactos = contadas.filter(r => r.diferencia === 0).length
      resumen = { contados: contadas.length, exactos, conDiferencia: contadas.length - exactos }
      // Solo viajan las filas con algo que mirar (diferencia, stock movido o decisión): el resto va en el resumen.
      revision = rev.filter(r => (r.contado != null && r.diferencia !== 0) || r.movido || r.decision)
      noContados = nc
    }
  }

  // Avance en vivo: solo para quien gestiona o aprueba (agregados de la base, sin stock del sistema).
  const veGestion = aprueba || puedeGestionarUbicaciones(perfil)
  const actividad: Actividad | null = veGestion && proyecto.sesion_id ? await cargarActividad(sb, id) : null

  return (
    <PanelInventario
      proyecto={proyecto}
      lugar={(lugar.data as { nombre?: string } | null)?.nombre ?? ''}
      etapas={etapas}
      zonas={zonas}
      gestiona={gestiona}
      puedeContar={puedeContar}
      aprueba={aprueba}
      propuestos={propuestos}
      revision={revision}
      resumen={resumen}
      noContados={noContados}
      personas={personas}
      ubicaciones={ubicaciones}
      veGestion={veGestion}
      actividad={actividad}
    />
  )
}
