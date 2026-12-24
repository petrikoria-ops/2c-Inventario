import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ClipboardList, ChevronRight, RefreshCw, Tags } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones, puedeCrear } from '@/lib/auth/permisos.server'
import NuevoInventario from '@/components/inventario/NuevoInventario'
import { BADGE_PROYECTO, NOMBRE_ESTADO_PROYECTO, fechaCorta } from '@/lib/inventario/formato'

export const metadata: Metadata = { title: 'Proyecto de inventario — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function InventarioPage() {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const gestiona = puedeGestionarUbicaciones(perfil) && puedeCrear(perfil, 'inventario_general')
  const sb = getSupabaseServer()

  const lista = await sb.from('inventario_proyectos').select('id, folio, nombre, estado, fecha_plan_inicio, fecha_plan_fin, creado_en').order('id', { ascending: false }).limit(100)
  const sinTablas = !!lista.error

  let lugares: { id: number; nombre: string }[] = []
  let personas: { id: string; nombre: string; puesto: string }[] = []
  if (gestiona && !sinTablas) {
    const [lug, cand] = await Promise.all([
      sb.from('lugares').select('id, nombre').eq('activo', true).order('id'),
      sb.rpc('conteo_candidatos'),
    ])
    lugares = lug.data ?? []
    personas = ((cand.data ?? []) as { o_id: string; o_nombre: string; o_puesto: string }[]).map(p => ({ id: p.o_id, nombre: p.o_nombre, puesto: p.o_puesto }))
  }

  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <ClipboardList size={18} style={{ color: 'rgb(var(--tx-h2E333A))' }} />
        </div>
        <div className="flex-1">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Proyecto de inventario</h1>
          <p className="text-sm text-brand-n500">Planifica el inventario general, reparte zonas y cuenta desde el celular, con avance en vivo.</p>
        </div>
      </div>

      {puedeGestionarUbicaciones(perfil) && (
        <div className="flex flex-wrap gap-2 mb-5">
          <Link href="/inventario/ciclico" className="btn btn-outline"><RefreshCw size={16} /> Conteo cíclico</Link>
          <Link href="/inventario/abc" className="btn btn-outline"><Tags size={16} /> Clasificación ABC</Link>
        </div>
      )}

      {sinTablas ? (
        <div className="alert alert-yellow text-sm">Falta aplicar la migración <code>20261229100000_proyecto_inventario.sql</code> en la base.</div>
      ) : (
        <>
          {gestiona && <NuevoInventario lugares={lugares} personas={personas} />}
          {(lista.data ?? []).length === 0 ? (
            <div className="rounded-2xl border bg-white p-6 text-sm text-brand-n500" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              {gestiona ? 'Aún no hay inventarios. Crea el primero con «Nuevo inventario».' : 'No tienes inventarios asignados por ahora.'}
            </div>
          ) : (
            <ul className="space-y-2">
              {(lista.data ?? []).map(p => (
                <li key={p.id}>
                  <Link href={`/inventario/${p.id}`} className="flex items-center gap-3 rounded-xl border bg-white p-3.5" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-slate-800 text-sm truncate">{p.nombre}</div>
                      <div className="text-xs text-brand-n500">{p.folio}{p.fecha_plan_inicio ? ` · desde ${fechaCorta(p.fecha_plan_inicio)}` : ''}{p.fecha_plan_fin ? ` · hasta ${fechaCorta(p.fecha_plan_fin)}` : ''}</div>
                    </div>
                    <span className={`badge ${BADGE_PROYECTO[p.estado] ?? 'badge-gray'}`}>{NOMBRE_ESTADO_PROYECTO[p.estado] ?? p.estado}</span>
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
