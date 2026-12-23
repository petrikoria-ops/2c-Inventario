import { redirect } from 'next/navigation'
import Link from 'next/link'
import { PackagePlus, ChevronRight } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeMoverStock } from '@/lib/auth/permisos.server'

export const metadata: Metadata = { title: 'Ingresos — 2C Inventario' }
export const dynamic = 'force-dynamic'

const BADGE: Record<string, string> = { borrador: 'badge-yellow', confirmada: 'badge-green', anulada: 'badge-gray' }
const NOMBRE: Record<string, string> = { borrador: 'Borrador', confirmada: 'Confirmado', anulada: 'Anulado' }

export default async function IngresosPage() {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const puede = puedeMoverStock(perfil)
  const sb = getSupabaseServer()
  const r = await sb.from('recepciones')
    .select('id, folio, estado, proveedor_nombre, documento_tipo, documento_numero, creado_por_nombre, creado_en, recepcion_items(id)')
    .order('id', { ascending: false }).limit(100)
  const sinTablas = !!r.error

  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}><PackagePlus size={18} /></div>
        <div className="flex-1">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Ingresos</h1>
          <p className="text-sm text-brand-n500">Lo que llega de proveedores: guía o factura, ubicación y quién recibió</p>
        </div>
        {puede && !sinTablas && <Link href="/ingresos/nueva" className="btn btn-primary"><PackagePlus size={16} /> Nuevo ingreso</Link>}
      </div>
      {sinTablas ? (
        <div className="alert alert-yellow text-sm">Falta aplicar la migración <code>20261227100000_ingresos.sql</code> (y las de stock por ubicación) en la base.</div>
      ) : !puede ? (
        <div className="alert alert-blue text-sm">Los ingresos los registra el personal de bodega.</div>
      ) : (r.data ?? []).length === 0 ? (
        <div className="rounded-2xl border bg-white p-6 text-sm text-brand-n500" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>Aún no hay ingresos. Crea el primero con «Nuevo ingreso».</div>
      ) : (
        <ul className="space-y-2">
          {(r.data ?? []).map((x: any) => (
            <li key={x.id}>
              <Link href={`/ingresos/${x.id}`} className="flex items-center gap-3 rounded-xl border bg-white p-3.5" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-slate-800 text-sm truncate">{x.folio} · {x.proveedor_nombre ?? 'Sin proveedor'}</div>
                  <div className="text-xs text-brand-n500">{x.documento_tipo ? `${x.documento_tipo === 'guia' ? 'Guía' : x.documento_tipo === 'factura' ? 'Factura' : 'Doc.'} ${x.documento_numero ?? ''} · ` : ''}{x.recepcion_items?.length ?? 0} ítems · {x.creado_por_nombre}</div>
                </div>
                <span className={`badge ${BADGE[x.estado] ?? 'badge-gray'}`}>{NOMBRE[x.estado] ?? x.estado}</span>
                <ChevronRight size={16} className="text-slate-400" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
