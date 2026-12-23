import { redirect } from 'next/navigation'
import { PackagePlus } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeMoverStock } from '@/lib/auth/permisos.server'
import { cargarApoyo, cabeceraVacia } from '@/lib/ingresos/cargar'
import FormularioIngreso from '@/components/ingresos/FormularioIngreso'

export const metadata: Metadata = { title: 'Nuevo ingreso — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function NuevoIngresoPage() {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  if (!puedeMoverStock(perfil)) redirect('/ingresos')
  const apoyo = await cargarApoyo(getSupabaseServer())
  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}><PackagePlus size={18} /></div>
        <h1 className="text-lg font-bold text-slate-800">Nuevo ingreso</h1>
      </div>
      {apoyo.error ? <div className="alert alert-yellow text-sm">Falta aplicar las migraciones de ingresos y stock por ubicación.</div> : (
        <FormularioIngreso
          inicial={{ client_id: '', id: null, folio: null, estado: 'borrador', cabecera: cabeceraVacia, lineas: [], solo_lectura_motivo: null }}
          proveedores={apoyo.proveedores} ubicaciones={apoyo.ubicaciones} solicitudes={apoyo.solicitudes}
        />
      )}
    </div>
  )
}
