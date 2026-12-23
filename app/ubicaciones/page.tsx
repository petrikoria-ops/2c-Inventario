import { redirect } from 'next/navigation'
import { MapPin } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeVer, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import GestorUbicaciones from '@/components/ubicaciones/GestorUbicaciones'

export const metadata: Metadata = { title: 'Ubicaciones — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function UbicacionesPage() {
  const perfil = await getPerfil()
  if (!perfil || !puedeVer(perfil, 'materiales')) redirect('/')

  const sb = getSupabaseServer()
  const [lug, ubi] = await Promise.all([
    sb.from('lugares').select('*').order('id'),
    sb.from('ubicaciones').select('*').order('codigo'),
  ])
  const sinTablas = !!(lug.error || ubi.error)

  return (
    <div className="p-5 w-full max-w-4xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <MapPin size={18} style={{ color: 'rgb(var(--tx-h2E333A))' }} />
        </div>
        <div>
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Ubicaciones</h1>
          <p className="text-sm text-brand-n500">Bodega, oficina, taller y vehículos: estantes con código fijo, nombre y rótulo QR</p>
        </div>
      </div>
      {sinTablas ? (
        <div className="alert alert-yellow text-sm">
          Falta aplicar la migración <code>20261225110000_ubicaciones.sql</code> en la base. Hasta entonces esta pantalla no puede mostrar nada.
        </div>
      ) : (
        <GestorUbicaciones lugares={lug.data ?? []} ubicaciones={(ubi.data ?? []).filter(u => u.codigo !== 'SIN-UBICAR')} puedeGestionar={puedeGestionarUbicaciones(perfil)} />
      )}
    </div>
  )
}
