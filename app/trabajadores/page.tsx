import { redirect } from 'next/navigation'
import { getSupabaseServer } from '@/lib/supabase/server'
import TablaTrabjadores from '@/components/trabajadores/TablaTrabjadores'
import { getPerfil, puedeVer, puedeEditar } from '@/lib/auth/permisos.server'

export const dynamic  = 'force-dynamic'
export const metadata = { title: 'Trabajadores | 2C Inventario' }

export default async function TrabajadoresPage() {
  const sb = getSupabaseServer()

  // El perfil y la lista de trabajadores no dependen entre sí: se piden
  // juntos en vez de encadenar los viajes a Supabase del perfil por delante
  // de la consulta. El permiso se sigue comprobando antes de renderizar.
  const [perfil, { data }] = await Promise.all([
    getPerfil(),
    sb.from('trabajadores').select('id,nombre,rut,cargo,telefono,activo,creado_en').eq('activo', true).order('nombre'),
  ])

  if (!perfil || !puedeVer(perfil, 'trabajadores')) redirect('/')

  const editable = puedeEditar(perfil, 'trabajadores')
  return (
    <div className="p-5 w-full">
      <div className="mb-5">
        <h1 className="text-xl font-bold" style={{ color: 'rgb(var(--tx-h2E333A))' }}>Trabajadores</h1>
        <p className="text-sm text-brand-n500">Registro de personal para asignación de herramientas</p>
      </div>
      <TablaTrabjadores initialData={data ?? []} editable={editable} />
    </div>
  )
}
