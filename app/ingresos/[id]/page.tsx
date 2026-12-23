import { notFound, redirect } from 'next/navigation'
import { PackagePlus } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeMoverStock } from '@/lib/auth/permisos.server'
import { cargarApoyo } from '@/lib/ingresos/cargar'
import type { CabeceraIngreso, LineaIngreso } from '@/lib/ingresos/form'
import FormularioIngreso from '@/components/ingresos/FormularioIngreso'

export const metadata: Metadata = { title: 'Ingreso — 2C Inventario' }
export const dynamic = 'force-dynamic'

export default async function IngresoPage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  if (!puedeMoverStock(perfil)) redirect('/ingresos')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const sb = getSupabaseServer()
  const { data: r } = await sb.from('recepciones').select('*').eq('id', id).maybeSingle()
  if (!r) notFound()
  const { data: items } = await sb.from('recepcion_items').select('id, material_id, cantidad, ubicacion_id, solicitud_item_id').eq('recepcion_id', id).order('id')
  const mids = Array.from(new Set((items ?? []).map(i => i.material_id)))
  const { data: mats } = mids.length ? await sb.from('materiales').select('id, codigo, descripcion, unidad').in('id', mids) : { data: [] as any[] }
  const mat = new Map((mats ?? []).map((m: any) => [m.id, m]))

  const apoyo = await cargarApoyo(sb)
  // Si la compra ligada ya no tiene saldo, igual se muestra (para ver el documento).
  let solicitudes = apoyo.solicitudes
  if (r.solicitud_id && !solicitudes.some(s => s.id === r.solicitud_id)) {
    const { data: s } = await sb.from('solicitudes_compra').select('id, numero, estado, obra').eq('id', r.solicitud_id).maybeSingle()
    if (s) solicitudes = [s, ...solicitudes]
  }

  const cabecera: CabeceraIngreso = {
    proveedor_id: r.proveedor_id, proveedor_nombre: r.proveedor_id ? '' : (r.proveedor_nombre ?? ''), documento_tipo: r.documento_tipo ?? '',
    documento_numero: r.documento_numero ?? '', solicitud_id: r.solicitud_id, ubicacion_id: r.ubicacion_id, notas: r.notas ?? '',
  }
  const lineas: LineaIngreso[] = (items ?? []).map(i => ({
    clave: `i${i.id}`, material_id: i.material_id, codigo: mat.get(i.material_id)?.codigo ?? String(i.material_id),
    descripcion: mat.get(i.material_id)?.descripcion ?? '', unidad: mat.get(i.material_id)?.unidad ?? '',
    cantidad: String(Number(i.cantidad)), ubicacion_id: i.ubicacion_id, solicitud_item_id: i.solicitud_item_id,
  }))
  const motivo = r.estado === 'confirmada'
    ? `Confirmado por ${r.confirmado_por_nombre ?? '—'} el ${new Date(r.confirmado_en).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}. Ya no se edita: un error se corrige con un ajuste de inventario.`
    : r.estado === 'anulada' ? 'Este borrador fue anulado.' : null

  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}><PackagePlus size={18} /></div>
        <div>
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Ingreso {r.folio}</h1>
          <p className="text-sm text-brand-n500">Recibió: {r.creado_por_nombre ?? '—'}</p>
        </div>
      </div>
      <FormularioIngreso
        inicial={{ client_id: r.client_id, id: r.id, folio: r.folio, estado: r.estado, cabecera, lineas, solo_lectura_motivo: motivo }}
        proveedores={apoyo.proveedores} ubicaciones={apoyo.ubicaciones} solicitudes={solicitudes}
      />
    </div>
  )
}
