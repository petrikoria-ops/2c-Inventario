import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ClipboardCheck, ChevronRight } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import NuevoConteo from '@/components/conteo/NuevoConteo'
import { NOMBRE_ESTADO } from '@/lib/conteo/formato'

export const metadata: Metadata = { title: 'Conteo de inventario — 2C Inventario' }
export const dynamic = 'force-dynamic'

const BADGE: Record<string, string> = { abierta: 'badge-blue', en_revision: 'badge-yellow', cerrada: 'badge-green', anulada: 'badge-gray' }

export default async function ConteoPage() {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const gestiona = puedeGestionarUbicaciones(perfil)
  const sb = getSupabaseServer()

  const ses = await sb.from('conteo_sesiones').select('id, folio, nombre, estado, ronda, es_general, creado_en').order('id', { ascending: false }).limit(100)
  const sinTablas = !!ses.error

  let lugares: { id: number; nombre: string }[] = []
  let ubicaciones: { id: number; lugar_id: number; codigo: string; nombre: string | null }[] = []
  let personas: { id: string; nombre: string; puesto: string }[] = []
  if (gestiona && !sinTablas) {
    const [lug, ubi, cand] = await Promise.all([
      sb.from('lugares').select('id, nombre').eq('activo', true).order('id'),
      sb.from('ubicaciones').select('id, lugar_id, codigo, nombre').eq('activo', true).eq('es_sistema', false).order('codigo'),
      sb.rpc('conteo_candidatos'),
    ])
    lugares = lug.data ?? []
    ubicaciones = ubi.data ?? []
    personas = ((cand.data ?? []) as { o_id: string; o_nombre: string; o_puesto: string }[]).map(p => ({ id: p.o_id, nombre: p.o_nombre, puesto: p.o_puesto }))
  }

  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <ClipboardCheck size={18} style={{ color: 'rgb(var(--tx-h2E333A))' }} />
        </div>
        <div className="flex-1">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Conteo de inventario</h1>
          <p className="text-sm text-brand-n500">Se cuenta por ubicación, a ciegas, desde el celular. El jefe de bodega aprueba los ajustes.</p>
        </div>
      </div>

      {sinTablas ? (
        <div className="alert alert-yellow text-sm">
          Falta aplicar las migraciones <code>20261226100000_stock_por_ubicacion.sql</code> y <code>20261226110000_conteo_inventario.sql</code> en la base.
        </div>
      ) : (
        <>
          {gestiona && <NuevoConteo lugares={lugares} ubicaciones={ubicaciones} personas={personas} />}
          {(ses.data ?? []).length === 0 ? (
            <div className="rounded-2xl border bg-white p-6 text-sm text-brand-n500" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              {gestiona ? 'Aún no hay conteos. Crea el primero con «Nuevo conteo».' : 'No tienes conteos asignados por ahora.'}
            </div>
          ) : (
            <ul className="space-y-2">
              {(ses.data ?? []).map(s => (
                <li key={s.id}>
                  <Link href={`/conteo/${s.id}`} className="flex items-center gap-3 rounded-xl border bg-white p-3.5" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-slate-800 text-sm truncate">{s.nombre}</div>
                      <div className="text-xs text-brand-n500">{s.folio}{s.es_general ? ' · general' : ''}{s.ronda > 1 ? ` · ronda ${s.ronda}` : ''}</div>
                    </div>
                    <span className={`badge ${BADGE[s.estado] ?? 'badge-gray'}`}>{NOMBRE_ESTADO[s.estado] ?? s.estado}</span>
                    <ChevronRight size={16} className="text-slate-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
