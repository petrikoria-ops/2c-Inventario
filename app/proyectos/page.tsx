import { getSupabaseServer } from '@/lib/supabase/server'
import VistasProyectos from '@/components/proyectos/VistasProyectos'
import { redirect } from 'next/navigation'
import { getPerfil, puedeVer, puedeEditar } from '@/lib/auth/permisos.server'
import type { Metadata } from 'next'
import { estaApagada } from '@/lib/modulos/catalogo'

export const metadata: Metadata = { title: 'Obras — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function ProyectosPage() {
  const sb = getSupabaseServer()
  const [{ data }, perfil] = await Promise.all([
    sb.from('proyectos').select('*').order('creado_en', { ascending: false }),
    getPerfil(),
  ])
  if (perfil && !puedeVer(perfil, 'proyectos')) redirect('/')
  const editable = !perfil || puedeEditar(perfil, 'proyectos')
  // Con el detalle de obra «en desarrollo» la lista sirve solo como destino (sin enlaces a la ficha).
  const verDetalleObra = !estaApagada(perfil, 'proyectos_detalle')
  return <div className="p-5"><VistasProyectos initialData={data ?? []} editable={editable} verDetalleObra={verDetalleObra} /></div>
}
