import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeVer } from '@/lib/auth/permisos.server'
import EtiquetasQr from '@/components/ubicaciones/EtiquetasQr'

export const metadata: Metadata = { title: 'Rótulos QR — 2C Inventario' }
export const dynamic = 'force-dynamic'

const ids = (v: string | string[] | undefined) =>
  (typeof v === 'string' ? v.split(',') : []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 500)

export default async function EtiquetasQrPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const perfil = await getPerfil()
  if (!perfil || !(puedeVer(perfil, 'etiquetas') || puedeVer(perfil, 'materiales'))) redirect('/')

  const sb = getSupabaseServer()
  const [lug, ubi] = await Promise.all([
    sb.from('lugares').select('id,nombre,tipo,activo').order('id'),
    sb.from('ubicaciones').select('id,lugar_id,codigo,nombre,activo').eq('activo', true).order('codigo'),
  ])
  const elegidas = ids(searchParams.u)
  // SIN-UBICAR es una ubicación del sistema (stock aún no ubicado): no se rotula.
  const ubicacionesRotulables = (ubi.data ?? []).filter(u => u.codigo !== 'SIN-UBICAR')
  const lugarParam = Number(typeof searchParams.lugar === 'string' ? searchParams.lugar : 0) || null

  return (
    <EtiquetasQr
      lugares={lug.data ?? []}
      ubicaciones={ubicacionesRotulables}
      ubicacionesIniciales={elegidas.length ? elegidas : (lugarParam ? ubicacionesRotulables.filter(u => u.lugar_id === lugarParam).map(u => u.id) : [])}
      pestanaInicial={elegidas.length || lugarParam ? 'ubicaciones' : (typeof searchParams.m === 'string' ? 'materiales' : 'ubicaciones')}
    />
  )
}
