import { redirect } from 'next/navigation'
import { ToggleRight } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import { resolverEstados } from '@/lib/modulos/catalogo'
import PanelModulos from '@/components/admin/PanelModulos'

export const metadata: Metadata = { title: 'Módulos — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function AdminModulosPage() {
  const perfil = await getPerfil()
  if (!perfil || perfil.nivel_acceso !== 'admin_software') redirect('/')

  const { data, error } = await getSupabaseServer().from('modulos_estado').select('clave,estado,actualizado_en')
  const estados = resolverEstados(error ? null : data)

  return (
    <div className="p-5 md:p-7 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <ToggleRight size={18} style={{ color: 'rgb(var(--tx-h2E333A))' }} />
        </div>
        <div>
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Módulos</h1>
          <p className="text-sm text-brand-n500">Qué ven los usuarios. Lo «en desarrollo» solo lo ves tú.</p>
        </div>
      </div>
      {error && (
        <div className="alert alert-yellow mb-4 text-sm">
          La tabla <code>modulos_estado</code> aún no existe en la base: se muestran los valores por defecto y no se podrá guardar hasta aplicar la migración <code>20261225100000_modulos_estado.sql</code>.
        </div>
      )}
      <PanelModulos estadosIniciales={estados} />
    </div>
  )
}
