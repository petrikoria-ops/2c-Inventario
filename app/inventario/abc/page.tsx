import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import { cargarConfigAbc, cargarListaAbc } from '@/lib/inventario/ciclico'
import ClasificacionAbc from '@/components/inventario/ClasificacionAbc'

export const metadata: Metadata = { title: 'Clasificación ABC — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function AbcPage() {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  if (!puedeGestionarUbicaciones(perfil)) redirect('/inventario')
  const sb = getSupabaseServer()
  // Espejo de puede_aprobar_conteo(): la base es la barrera real.
  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  const config = await cargarConfigAbc(sb)
  const lista = config ? await cargarListaAbc(sb) : { filas: [], total: 0 }

  return (
    <div className="p-5 w-full max-w-4xl">
      <Link href="/inventario" className="inline-flex items-center gap-1 text-sm text-brand-n500 mb-3"><ChevronLeft size={15} /> Proyecto de inventario</Link>
      <ClasificacionAbc config={config} aprueba={aprueba} inicial={lista.filas} total={lista.total} />
    </div>
  )
}
