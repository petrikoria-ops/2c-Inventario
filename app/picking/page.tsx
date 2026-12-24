import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ListChecks, Lock } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeMoverStock } from '@/lib/auth/permisos.server'
import { ESTADO_PEDIDO } from '@/lib/picking/pedido'
import { fechaHora } from '@/lib/utils'

export const metadata: Metadata = { title: 'Preparar pedidos — 2C Inventario' }
export const dynamic = 'force-dynamic'

// Pedidos aprobados que bodega tiene que armar (picking), los que se están preparando y los listos para despachar.
export default async function PickingPage() {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  if (!puedeMoverStock(perfil)) redirect('/')

  const sb = getSupabaseServer()
  const { data, error } = await sb
    .from('pedidos_bodega')
    .select('id, numero, estado, solicitante_nombre, picking_por, picking_por_nombre, picking_en, vale_despacho_id, creado_en, aprobado_en, pedidos_bodega_items(id), proyectos(ot, nombre)')
    .in('estado', ['aprobado', 'en_picking', 'preparado'])
    .order('aprobado_en', { ascending: true })
  const pedidos = (data ?? []) as any[]

  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}><ListChecks size={18} /></div>
        <div className="flex-1">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Preparar pedidos</h1>
          <p className="text-sm text-brand-n500">Lista por ubicación, escaneo y despacho</p>
        </div>
        <Link href="/pedidos-bodega" className="btn btn-ghost btn-sm">Todos los pedidos</Link>
      </div>

      {error ? (
        <div className="alert alert-red">No se pudo cargar. Si acabas de agregar esta función, confirma que se aplicó la migración 20261228100000_picking.sql en Supabase.</div>
      ) : pedidos.length === 0 ? (
        <div className="panel py-14 text-center text-brand-n500">
          <ListChecks size={34} className="mx-auto mb-2" />
          <p className="font-medium">No hay pedidos para preparar</p>
          <p className="text-sm">Aparecen aquí cuando el Encargado de bodega los aprueba.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {pedidos.map(p => {
            const [clase, texto] = ESTADO_PEDIDO[p.estado as keyof typeof ESTADO_PEDIDO] ?? ['badge-gray', p.estado]
            const mio = p.picking_por === perfil.id
            return (
              <Link key={p.id} href={`/picking/${p.id}`} className="panel p-4 flex items-center gap-3 hover:shadow-md transition-shadow">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="code font-bold">{p.numero}</span>
                    <span className={`badge ${clase}`}>{texto}</span>
                    {p.estado === 'en_picking' && (
                      <span className="text-xs text-brand-n500 flex items-center gap-1"><Lock size={10} /> {mio ? 'lo preparas tú' : p.picking_por_nombre}</span>
                    )}
                    {p.estado === 'aprobado' && p.vale_despacho_id && <span className="text-xs text-brand-n500">saldo pendiente</span>}
                  </div>
                  <p className="text-sm text-slate-600 truncate">
                    {p.proyectos ? `${p.proyectos.ot} — ${p.proyectos.nombre}` : 'Sin obra'} · pidió {p.solicitante_nombre} · {p.pedidos_bodega_items?.length ?? 0} ítem(s)
                  </p>
                  <p className="text-xs text-brand-n500">Aprobado {p.aprobado_en ? fechaHora(p.aprobado_en) : '—'}</p>
                </div>
                <span className="btn btn-outline btn-sm">{p.estado === 'preparado' ? 'Despachar' : mio ? 'Seguir' : p.estado === 'en_picking' ? 'Ver' : 'Preparar'}</span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
