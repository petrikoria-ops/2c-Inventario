import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import { cargarCategorias, cargarProyecto, cargarReconteo, cargarUbicacionesParaContar, cargarZonas } from '@/lib/inventario/datos'
import PantallaContarInv from '@/components/inventario/PantallaContarInv'

export const metadata: Metadata = { title: 'Contar inventario — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function ContarInventarioPage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const sb = getSupabaseServer()
  const { proyecto } = await cargarProyecto(sb, id)
  if (!proyecto) notFound()

  // Espejo de puede_aprobar_conteo(): quien aprueba cuenta en cualquier zona; el resto, solo en la suya (la base lo exige).
  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  const zonas = await cargarZonas(sb, id)
  const ubicaciones = await cargarUbicacionesParaContar(sb, proyecto, zonas, perfil.id, aprueba)
  const { ronda, items: reconteo } = proyecto.sesion_id ? await cargarReconteo(sb, proyecto.sesion_id) : { ronda: 1, items: [] }
  const categorias = ronda === 1 && proyecto.estado === 'en_conteo' ? await cargarCategorias(sb) : []

  return (
    <PantallaContarInv
      proyecto={{ id: proyecto.id, folio: proyecto.folio, nombre: proyecto.nombre, estado: proyecto.estado }}
      ubicaciones={ubicaciones}
      puedeReabrir={aprueba}
      ronda={ronda}
      reconteo={reconteo}
      categorias={categorias}
    />
  )
}
