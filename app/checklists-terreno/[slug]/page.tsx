import { notFound, redirect } from 'next/navigation'
import { getPerfil, puedeVer } from '@/lib/auth/permisos.server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { OBRAS_TERRENO } from '@/lib/terreno/obras'
import { leerInformeObra, type InformeObra } from '@/lib/terreno/informe'
import InformeTerreno from '@/components/terreno/InformeTerreno'
import { AlertTriangle } from 'lucide-react'
import type { Metadata } from 'next'

export const dynamic = 'force-dynamic'

type Params = { params: { slug: string } }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const obra = OBRAS_TERRENO[params.slug]
  return { title: `${obra ? obra.nombre + ' · ' : ''}Checklists de terreno — 2C Inventario` }
}

export default async function ChecklistTerrenoDetallePage({ params }: Params) {
  const perfil = await getPerfil()
  if (perfil && !puedeVer(perfil, 'checklists_terreno')) redirect('/')

  const obra = OBRAS_TERRENO[params.slug]
  if (!obra) notFound()

  // Lee directo de Storage con la service_role (igual que el flujo público,
  // ver lib/terreno/informe.ts) — si falta SUPABASE_SERVICE_ROLE_KEY o el
  // bucket no responde, se muestra el error en vez de romper la página.
  let informe: InformeObra | null = null
  let error: string | null = null
  try {
    informe = await leerInformeObra(getSupabaseAdmin(), params.slug)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }

  if (error || !informe) {
    return (
      <div className="p-5 w-full max-w-3xl">
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-start gap-2">
          <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold mb-1">No se pudo cargar el informe de {obra.nombre}.</p>
            <p>{error || 'Error desconocido.'}</p>
            <p className="mt-2 text-xs text-red-600">Si el error menciona credenciales, revisa que <code>SUPABASE_SERVICE_ROLE_KEY</code> esté configurada en Vercel.</p>
          </div>
        </div>
      </div>
    )
  }

  return <InformeTerreno slug={params.slug} obraNombre={obra.nombre} initialData={informe} />
}
