import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil } from '@/lib/auth/permisos.server'
import PrintButton from '@/components/solicitudes/PrintButton'
import { cargarAjustes, cargarBitacora, cargarDecisiones, cargarEtapas, cargarProyecto, cargarPropuestos, cargarZonas } from '@/lib/inventario/datos'
import { nombreAccion, detalleBitacora } from '@/lib/inventario/bitacora'
import { NOMBRE_ESTADO_PROYECTO, NOMBRE_ESTADO_ZONA, fechaCorta } from '@/lib/inventario/formato'
import { num } from '@/lib/conteo/formato'

export const metadata: Metadata = { title: 'Acta de inventario — 2C Inventario' }
export const dynamic = 'force-dynamic'

const RESULTADO: Record<string, string> = {
  sin_diferencia: 'Sin diferencia', ajustado: 'Ajustado', reubicado: 'Reubicado', a_reconteo: 'A reconteo',
  sin_ubicar_a_cero: 'Sin ubicar → 0', dejado_igual: 'Dejado igual',
}
const DECISION: Record<string, string> = { cero: 'Confirmado en 0', dejar: 'Dejado como estaba', aceptar: 'Diferencia aceptada' }
const HITOS = new Set(['proyecto_creado', 'estado_cambiado', 'zona_aprobada', 'zona_aprobacion_revocada', 'reconteo_pedido', 'cierre_parcial', 'inventario_cerrado', 'inventario_anulado', 'producto_crear', 'producto_asociar', 'producto_descartar'])

// Acta imprimible (A4). Solo para quien aprueba conteos: incluye el stock del sistema y los ajustes. Un inventario sin cerrar
// sale con la marca «BORRADOR»: el acta definitiva es la del inventario cerrado.
export default async function ActaPage({ params }: { params: { id: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()
  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  if (!aprueba) redirect(`/inventario/${id}`)

  const sb = getSupabaseServer()
  const { proyecto: p } = await cargarProyecto(sb, id)
  if (!p) notFound()
  const [etapas, zonas, propuestos, decisiones, bitacora, lugar] = await Promise.all([
    cargarEtapas(sb, id), cargarZonas(sb, id), cargarPropuestos(sb, id), cargarDecisiones(sb, id), cargarBitacora(sb, id),
    sb.from('lugares').select('nombre').eq('id', p.lugar_id).maybeSingle(),
  ])
  const ajustes = p.sesion_id ? await cargarAjustes(sb, p.sesion_id) : []
  const { data: ses } = p.sesion_id ? await sb.from('conteo_sesiones').select('ronda, folio').eq('id', p.sesion_id).maybeSingle() : { data: null }
  const definitiva = p.estado === 'cerrado'
  const conAjuste = ajustes.filter(a => ['ajustado', 'sin_ubicar_a_cero'].includes(a.resultado))
  const hitos = bitacora.filter(b => HITOS.has(b.accion))
  const ubTotal = zonas.reduce((s, z) => s + z.total, 0)
  const personas = Array.from(new Set(zonas.flatMap(z => z.asignados.map(a => a.nombre))))
  const generado = new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago' })
  const dt = (v?: string | null) => v ? new Date(v).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' }) : '—'

  return (
    <>
      <style>{`
        @media print {
          aside, .no-print { display: none !important; }
          main { margin: 0 !important; padding: 0 !important; background: white !important; }
          .print-doc { box-shadow: none !important; margin: 0 !important; border: none !important; }
          @page { margin: 1.5cm; size: A4; }
          tr { break-inside: avoid; }
          h2 { break-after: avoid; }
        }
        .doc-th { background-color: #2E333A; color: #9AA3AE; padding: 6px 8px; text-align: left; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
        .doc-td { padding: 5px 8px; font-size: 11px; border-bottom: 1px solid #ECEEF1; vertical-align: top; }
        .doc-r { text-align: right; }
        .doc-h2 { font-size: 12px; font-weight: 700; margin: 18px 0 6px; text-transform: uppercase; letter-spacing: 0.05em; color: #2E333A; }
      `}</style>

      <div className="no-print flex items-center gap-3 p-4 bg-white border-b border-slate-200 shadow-sm">
        <Link href={`/inventario/${id}`} className="btn btn-ghost btn-sm">← Volver</Link>
        <span className="text-sm text-brand-n500 flex-1">Acta del inventario <strong className="text-slate-800">{p.folio}</strong>{!definitiva && ' (borrador: aún no está cerrado)'}</span>
        <PrintButton />
      </div>

      <div className="print-doc bg-white max-w-3xl mx-auto my-8 p-10 shadow-lg rounded-xl relative" style={{ border: '1px solid #E2E4E7' }}>
        {!definitiva && <div className="absolute top-3 right-4 text-xs font-bold tracking-widest" style={{ color: '#B45309' }}>BORRADOR · {NOMBRE_ESTADO_PROYECTO[p.estado] ?? p.estado}</div>}

        <div className="flex justify-between items-start mb-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-2c.png" alt="2C Montajes" style={{ height: 44, width: 'auto' }} />
            <div>
              <p className="font-bold text-sm" style={{ color: '#181818' }}>2C MONTAJES Y PROYECTOS ELÉCTRICOS</p>
              <p className="text-xs" style={{ color: 'var(--n-500)' }}>Acta de inventario</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-widest mb-1" style={{ color: 'var(--n-500)' }}>Inventario</p>
            <p className="text-2xl font-bold leading-tight" style={{ color: '#F0C000' }}>{p.folio}</p>
          </div>
        </div>

        <table className="w-full mb-2"><tbody>
          {[
            ['Nombre', p.nombre], ['Lugar', (lugar.data as { nombre?: string } | null)?.nombre ?? '—'], ['Responsable', p.responsable_nombre ?? '—'],
            ['Alcance', p.alcance ?? '—'], ['Estado', NOMBRE_ESTADO_PROYECTO[p.estado] ?? p.estado],
            ['Fechas previstas', `${fechaCorta(p.fecha_plan_inicio)} a ${fechaCorta(p.fecha_plan_fin)}`], ['Fechas reales', `${fechaCorta(p.fecha_real_inicio)} a ${fechaCorta(p.fecha_real_fin)}`],
            ['Tolerancia', `${p.tolerancia_pct}% o ${p.tolerancia_abs} unidades`], ['Cerrado por', definitiva ? `${dt(p.sesion_id ? bitacora.filter(b => b.accion === 'inventario_cerrado').at(-1)?.creado_en : null)} · ${bitacora.filter(b => b.accion === 'inventario_cerrado').at(-1)?.usuario_nombre ?? '—'}` : '—'],
          ].map(([k, v]) => <tr key={k}><td className="doc-td" style={{ width: '28%', color: '#6B7280' }}>{k}</td><td className="doc-td"><b>{v}</b></td></tr>)}
        </tbody></table>
        {p.motivo_anulacion && <p className="doc-td" style={{ color: '#B45309' }}>Anulado: {p.motivo_anulacion}</p>}

        <h2 className="doc-h2">Resumen</h2>
        <table className="w-full"><tbody>
          {[
            ['Zonas / ubicaciones', `${zonas.length} zonas · ${ubTotal} ubicaciones`], ['Personas que contaron', personas.length ? personas.join(', ') : '—'],
            ['Rondas de conteo', ses ? String((ses as { ronda: number }).ronda) : '—'],
            ['Ajustes de stock aplicados', definitiva ? `${conAjuste.length} (de ${ajustes.length} materiales revisados)` : 'Aún no hay (el inventario no está cerrado)'],
            ['Productos nuevos', `${propuestos.length} propuestos: ${propuestos.filter(q => q.estado === 'creado').length} creados, ${propuestos.filter(q => q.estado === 'asociado').length} asociados, ${propuestos.filter(q => q.estado === 'descartado').length} descartados, ${propuestos.filter(q => q.estado === 'propuesto').length} sin resolver`],
          ].map(([k, v]) => <tr key={k}><td className="doc-td" style={{ width: '28%', color: '#6B7280' }}>{k}</td><td className="doc-td">{v}</td></tr>)}
        </tbody></table>

        <h2 className="doc-h2">Zonas</h2>
        <table className="w-full"><thead><tr><th className="doc-th">Zona</th><th className="doc-th">Personas</th><th className="doc-th doc-r">Ubic.</th><th className="doc-th">Estado</th><th className="doc-th">Aprobada por</th></tr></thead>
          <tbody>{zonas.map(z => <tr key={z.id}><td className="doc-td"><b>{z.nombre}</b></td><td className="doc-td">{z.asignados.map(a => a.nombre).join(', ') || '—'}</td><td className="doc-td doc-r">{z.revisadas}/{z.total}</td><td className="doc-td">{NOMBRE_ESTADO_ZONA[z.estado] ?? z.estado}</td><td className="doc-td">{z.aprobada_por ? `${z.aprobada_por} · ${dt(z.aprobada_en)}` : '—'}</td></tr>)}</tbody></table>

        <h2 className="doc-h2">Etapas</h2>
        <table className="w-full"><thead><tr><th className="doc-th">Etapa</th><th className="doc-th">Responsable</th><th className="doc-th doc-r">Avance</th></tr></thead>
          <tbody>{etapas.map(e => <tr key={e.id}><td className="doc-td">{e.orden}. {e.nombre}</td><td className="doc-td">{e.responsable ?? '—'}</td><td className="doc-td doc-r">{Math.round(e.pct)}%</td></tr>)}</tbody></table>

        {ajustes.length > 0 && (<>
          <h2 className="doc-h2">Resultado por material</h2>
          <table className="w-full"><thead><tr><th className="doc-th">Ubic.</th><th className="doc-th">Material</th><th className="doc-th doc-r">Contado</th><th className="doc-th doc-r">Sistema</th><th className="doc-th doc-r">Dif.</th><th className="doc-th">Resultado</th></tr></thead>
            <tbody>{ajustes.map((a, i) => <tr key={i}><td className="doc-td">{a.ubicacion}</td><td className="doc-td"><b>{a.codigo}</b> {a.descripcion}</td><td className="doc-td doc-r">{a.contado == null ? '—' : num(a.contado)}</td><td className="doc-td doc-r">{num(a.stock_sistema)}</td><td className="doc-td doc-r">{a.diferencia == null ? '—' : num(a.diferencia)}</td><td className="doc-td">{RESULTADO[a.resultado] ?? a.resultado}{a.ronda > 1 ? ` (ronda ${a.ronda})` : ''}</td></tr>)}</tbody></table>
        </>)}

        {propuestos.length > 0 && (<>
          <h2 className="doc-h2">Productos nuevos</h2>
          <table className="w-full"><thead><tr><th className="doc-th">Producto</th><th className="doc-th">Propuesto por</th><th className="doc-th doc-r">Contado</th><th className="doc-th">Resolución</th></tr></thead>
            <tbody>{propuestos.map(q => <tr key={q.id}><td className="doc-td"><b>{q.descripcion}</b> ({q.unidad}){q.marca_ref ? ` · ${q.marca_ref}` : ''}</td><td className="doc-td">{q.propuesto_nombre ?? '—'}</td><td className="doc-td doc-r">{num(q.cantidad)}</td><td className="doc-td">{q.estado === 'propuesto' ? 'Sin resolver' : q.estado}{q.motivo ? `: ${q.motivo}` : ''}</td></tr>)}</tbody></table>
        </>)}

        {decisiones.length > 0 && (<>
          <h2 className="doc-h2">Decisiones del jefe de bodega</h2>
          <table className="w-full"><thead><tr><th className="doc-th">Ubic.</th><th className="doc-th">Material</th><th className="doc-th">Decisión</th><th className="doc-th">Quién y cuándo</th></tr></thead>
            <tbody>{decisiones.map((d, i) => <tr key={i}><td className="doc-td">{d.ubicacion}</td><td className="doc-td"><b>{d.codigo}</b> {d.descripcion}</td><td className="doc-td">{DECISION[d.decision] ?? d.decision}{d.nota ? ` (${d.nota})` : ''}</td><td className="doc-td">{d.decidido_nombre ?? '—'} · {dt(d.decidido_en)}</td></tr>)}</tbody></table>
        </>)}

        <h2 className="doc-h2">Hitos (bitácora)</h2>
        <table className="w-full"><thead><tr><th className="doc-th">Fecha</th><th className="doc-th">Quién</th><th className="doc-th">Qué</th></tr></thead>
          <tbody>{hitos.map(b => <tr key={b.id}><td className="doc-td" style={{ whiteSpace: 'nowrap' }}>{dt(b.creado_en)}</td><td className="doc-td">{b.usuario_nombre ?? '—'}</td><td className="doc-td">{nombreAccion(b.accion)}{detalleBitacora(b) ? ` — ${detalleBitacora(b)}` : ''}</td></tr>)}</tbody></table>

        <div className="grid grid-cols-3 gap-8 mt-16 text-center text-xs" style={{ color: '#374151' }}>
          {['Responsable del inventario', 'Encargado de bodega', 'Gerencia'].map(f => <div key={f}><div style={{ borderTop: '1px solid #374151', paddingTop: 6 }}>{f}</div></div>)}
        </div>
        <p className="text-[10px] mt-8" style={{ color: 'var(--n-500)' }}>Generada el {generado} por {perfil.nombre_completo}. La bitácora completa y el detalle línea por línea están en el Excel del inventario.</p>
      </div>
    </>
  )
}
