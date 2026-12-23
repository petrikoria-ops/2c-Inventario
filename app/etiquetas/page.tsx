import { redirect } from 'next/navigation'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeVer } from '@/lib/auth/permisos.server'
import Link from 'next/link'
import GeneradorEtiquetas from '@/components/etiquetas/GeneradorEtiquetas'

export const metadata = { title: 'Etiquetas de obra — 2C Inventario' }
export const dynamic  = 'force-dynamic'

export default async function EtiquetasPage() {
  const perfil = await getPerfil()
  if (perfil && !puedeVer(perfil, 'etiquetas')) redirect('/')

  const sb = getSupabaseServer()
  const { data: proyectos } = await sb
    .from('proyectos')
    .select('id, ot, nombre, cliente')
    .in('estado', ['en_proceso', 'presupuesto'])
    .order('ot', { ascending: false })

  return (
    <>
      <div className="px-5 pt-4 text-sm">
        <Link href="/etiquetas/qr" className="underline font-medium text-slate-700">Rótulos con código QR para estantes y materiales →</Link>
      </div>
      <GeneradorEtiquetas proyectos={proyectos ?? []} />
    </>
  )
}
