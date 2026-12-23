import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getPerfil, puedeVer } from '@/lib/auth/permisos.server'
import { OBRAS_TERRENO } from '@/lib/terreno/obras'
import { Camera, ChevronRight } from 'lucide-react'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Checklists de terreno — 2C Inventario' }
export const dynamic = 'force-dynamic'

// Lista de obras con herramienta de terreno (public/terreno/<slug>/*.html,
// ver lib/terreno/obras.ts) — entra cada una a /checklists-terreno/<slug>
// para ver sus fotos y el avance de checklist/ruta de cada teléfono, sin
// necesitar el código de obra (ya autenticado en la app).
export default async function ChecklistsTerrenoPage() {
  const perfil = await getPerfil()
  if (perfil && !puedeVer(perfil, 'checklists_terreno')) redirect('/')

  const obras = Object.entries(OBRAS_TERRENO).map(([slug, o]) => ({ slug, nombre: o.nombre }))

  return (
    <div className="p-5 w-full">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <Camera size={18} style={{ color: 'rgb(var(--tx-h2E333A))' }} />
        </div>
        <div>
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Checklists de terreno</h1>
          <p className="text-sm text-brand-n500">Fotos y avance de ruta que el equipo respalda desde la obra</p>
        </div>
      </div>

      {!obras.length ? (
        <p className="text-sm text-brand-n500">No hay obras registradas todavía — se agregan en `lib/terreno/obras.ts`.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {obras.map(o => (
            <Link
              key={o.slug}
              href={`/checklists-terreno/${o.slug}`}
              className="flex items-center justify-between gap-3 p-4 rounded-xl bg-white border hover:border-slate-300 hover:shadow-sm transition-all"
              style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}
            >
              <div>
                <p className="font-semibold text-slate-800 text-sm">{o.nombre}</p>
                <p className="text-xs text-brand-n500 mt-0.5">Ver fotos y estado en vivo</p>
              </div>
              <ChevronRight size={18} className="text-brand-n500 flex-shrink-0" />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
