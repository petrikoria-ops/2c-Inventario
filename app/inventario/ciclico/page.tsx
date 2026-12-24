import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import { cargarConfigAbc, cargarPendienteCiclico, cargarResumenCiclico, cargarSesionesCiclicas } from '@/lib/inventario/ciclico'
import ConteoCiclico from '@/components/inventario/ConteoCiclico'

export const metadata: Metadata = { title: 'Conteo cíclico — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function CiclicoPage({ searchParams }: { searchParams: { lugar?: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  if (!puedeGestionarUbicaciones(perfil)) redirect('/inventario')
  const sb = getSupabaseServer()

  const { data: lugaresData } = await sb.from('lugares').select('id, nombre, tipo').eq('activo', true).order('id')
  const lugares = (lugaresData ?? []) as { id: number; nombre: string; tipo: string }[]
  const pedido = Number(searchParams.lugar)
  const lugar = lugares.find(l => l.id === pedido) ?? lugares.find(l => l.tipo === 'bodega') ?? lugares[0]

  const config = await cargarConfigAbc(sb)
  const resumen = lugar && config ? await cargarResumenCiclico(sb, lugar.id) : null
  const [pendiente, sesiones, cand] = lugar && resumen
    ? await Promise.all([cargarPendienteCiclico(sb, lugar.id), cargarSesionesCiclicas(sb, lugar.id), sb.rpc('conteo_candidatos')])
    : [[], [], { data: [] }]
  const personas = ((cand.data ?? []) as { o_id: string; o_nombre: string; o_puesto: string }[]).map(p => ({ id: p.o_id, nombre: p.o_nombre, puesto: p.o_puesto }))

  return (
    <div className="p-5 w-full max-w-4xl">
      <Link href="/inventario" className="inline-flex items-center gap-1 text-sm text-brand-n500 mb-3"><ChevronLeft size={15} /> Proyecto de inventario</Link>
      <ConteoCiclico lugares={lugares} lugarId={lugar?.id ?? 0} config={config} resumen={resumen} pendiente={pendiente} sesiones={sesiones} personas={personas} />
    </div>
  )
}
