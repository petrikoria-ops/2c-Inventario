import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import { cargarSesion } from '@/lib/conteo/datos'
import PantallaContar from '@/components/conteo/PantallaContar'

export const metadata: Metadata = { title: 'Contar — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function ContarPage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const r = await cargarSesion(getSupabaseServer(), id)
  if (!r.sesion) notFound()

  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  return (
    <PantallaContar
      sesion={{ id: r.sesion.id, folio: r.sesion.folio, nombre: r.sesion.nombre, ronda: r.sesion.ronda, estado: r.sesion.estado }}
      zonas={(r.zonas ?? []).map(z => ({ ubicacion_id: z.ubicacion_id, codigo: z.codigo, nombre: z.nombre, terminada: z.terminada, contados: z.contados }))}
      reconteo={(r.reconteo ?? []).map(x => ({ ubicacion_id: x.ubicacion_id, material_id: x.material_id, codigo: x.codigo, descripcion: x.descripcion, unidad: x.unidad, hecho: x.hecho }))}
      puedeReabrir={aprueba}
    />
  )
}
