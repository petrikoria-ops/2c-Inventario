'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Camera, Check, Loader2, Lock, MapPin, Printer, ScanLine, AlertTriangle, ArrowLeft } from 'lucide-react'
import { useToast } from '@/contexts/ToastContext'
import Escaner from '@/components/conteo/Escaner'
import { leerCantidad } from '@/lib/conteo/formato'
import { ESTADO_PEDIDO, leerEscaneo, resumenLineas, siguientePendiente, type LineaPicking } from '@/lib/picking/pedido'

interface Pedido {
  id: number; numero: string; estado: string; solicitante: string; observaciones: string | null
  pickingPor: string | null; pickingPorNombre: string | null; cerradoConFaltante: boolean; obra: string | null
}
interface ItemResumen { id: number; codigo: string; descripcion: string; unidad: string; pedida: number; reservada: number; despachada: number }

const nf = (n: number) => new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(n)

export default function PantallaPicking({ pedido, items, lineas: lineasIniciales, vales, yo, esEncargado }: {
  pedido: Pedido; items: ItemResumen[]; lineas: LineaPicking[]; vales: { id: number; numero: string }[]; yo: string; esEncargado: boolean
}) {
  const router = useRouter()
  const { showToast } = useToast()
  const [lineas, setLineas] = useState<LineaPicking[]>(lineasIniciales)
  useEffect(() => setLineas(lineasIniciales), [lineasIniciales])

  const [activaId, setActivaId] = useState<number | null>(() => siguientePendiente(lineasIniciales))
  const [ubOk, setUbOk] = useState(false)
  const [matOk, setMatOk] = useState(false)
  const [lectura, setLectura] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [motivo, setMotivo] = useState('')
  const [modoFaltante, setModoFaltante] = useState(false)
  const [camara, setCamara] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [vale, setVale] = useState<{ id: number; numero: string; completo: boolean } | null>(null)
  const enCurso = useRef(false)

  const activa = lineas.find(l => l.id === activaId) ?? null
  const res = resumenLineas(lineas)
  const mio = pedido.pickingPor === yo
  const [claseBadge, textoBadge] = ESTADO_PEDIDO[pedido.estado as keyof typeof ESTADO_PEDIDO] ?? ['badge-gray', pedido.estado]

  // Al cambiar de línea se limpia lo escaneado y se propone la cantidad sugerida.
  useEffect(() => {
    setUbOk(false); setMatOk(false); setLectura(''); setMotivo(''); setModoFaltante(false); setAviso(null)
    setCantidad(activa ? String(activa.preparada ?? activa.sugerida) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activaId])

  // Una sola operación a la vez (doble toque no repite nada): corre la acción y devuelve su resultado.
  async function correr<T>(fn: () => Promise<T>): Promise<T | null> {
    if (enCurso.current) return null
    enCurso.current = true; setOcupado(true)
    try { return await fn() } finally { enCurso.current = false; setOcupado(false) }
  }

  async function llamar(url: string, metodo: string, cuerpo: unknown) {
    const r = await fetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error([data.error, ...(data.stockErrors ?? [])].filter(Boolean).join(' — ') || 'No se pudo completar.')
    return data
  }

  async function accion(accion: 'iniciar' | 'terminar' | 'liberar', confirmar?: string) {
    if (confirmar && !confirm(confirmar)) return
    await correr(async () => {
      try {
        await llamar(`/api/picking/${pedido.id}`, 'PATCH', { accion })
        router.refresh()
      } catch (e: any) { showToast(e.message, 'error') }
    })
  }

  function leer(texto: string) {
    if (!activa || !texto.trim()) return
    const r = leerEscaneo(activa, texto)
    if (r.tipo === 'ubicacion') { setUbOk(true); setAviso(null) }
    else if (r.tipo === 'material') { setMatOk(true); setAviso(null) }
    else setAviso(r.error ?? 'No coincide.')
    setLectura('')
  }

  async function confirmar() {
    if (!activa) return
    const n = leerCantidad(cantidad)
    if (!Number.isFinite(n) || n < 0) { setAviso('Escribe una cantidad válida.'); return }
    if (n > activa.sugerida) { setAviso(`Esta línea es de ${nf(activa.sugerida)}; no puedes preparar más.`); return }
    if (n < activa.sugerida && !motivo.trim()) { setModoFaltante(true); setAviso('Indica el motivo del faltante.'); return }
    await correr(async () => {
      try {
        const d = await llamar(`/api/picking/${pedido.id}/lineas`, 'POST', {
          linea_id: activa.id, cantidad: n, ubicacion: ubOk ? activa.ub_codigo : null, material: matOk ? activa.codigo : null, motivo: motivo.trim() || null,
        })
        const nuevas = lineas.map(l => l.id === activa.id
          ? { ...l, estado: d.estado, preparada: d.cantidad_preparada, validacion: d.validacion, motivo_faltante: d.estado === 'faltante' ? (motivo.trim() || 'No había') : null }
          : l)
        setLineas(nuevas)
        setActivaId(siguientePendiente(nuevas, activa.id))
      } catch (e: any) {
        // Sin señal o rechazada: la línea sigue pendiente (no se da por guardada) y se puede reintentar.
        setAviso(e instanceof TypeError ? 'Sin señal: la línea NO se guardó. Reintenta cuando vuelva.' : e.message)
      }
    })
  }

  async function despachar(cerrar: boolean) {
    const txt = cerrar
      ? 'Se despacha lo preparado y el pedido se CIERRA con faltante: lo que no se entregó deja de estar reservado. ¿Seguir?'
      : 'Se genera el vale de despacho y se descuenta el stock de cada ubicación. ¿Seguir?'
    if (!confirm(txt)) return
    await correr(async () => {
      try {
        const d = await llamar(`/api/pedidos-bodega/${pedido.id}/despachar`, 'POST', { cerrar })
        setVale({ id: d.vale_id, numero: d.vale_numero, completo: !!d.completo })
        showToast(`Vale ${d.vale_numero} creado — stock actualizado`, 'success')
        router.refresh()
      } catch (e: any) { showToast(e.message, 'error') }
    })
  }

  const faltantes = lineas.filter(l => l.estado === 'faltante')
  const preparadoTotal = lineas.reduce((s, l) => s + (l.preparada ?? 0), 0)
  const hayFaltante = faltantes.length > 0 || items.reduce((s, i) => s + i.reservada, 0) > preparadoTotal

  return (
    <div className="p-5 w-full max-w-3xl">
      <div className="flex items-center gap-3 mb-4">
        <Link href="/picking" className="btn btn-ghost btn-sm"><ArrowLeft size={14} /></Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg font-bold text-slate-800 leading-tight">{pedido.numero}</h1>
            <span className={`badge ${claseBadge}`}>{textoBadge}</span>
          </div>
          <p className="text-sm text-brand-n500 truncate">{pedido.obra ?? 'Sin obra'} · pidió {pedido.solicitante}</p>
        </div>
      </div>

      {/* Resumen de lo pedido */}
      <div className="panel mb-4">
        <div className="panel-header"><h2>Pedido</h2></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><th className="th">Material</th><th className="th td-r">Pedido</th><th className="th td-r">Reservado</th><th className="th td-r">Despachado</th></tr></thead>
            <tbody>
              {items.map(i => (
                <tr key={i.id}>
                  <td className="td"><span className="code">{i.codigo}</span> <span className="text-slate-600">{i.descripcion}</span></td>
                  <td className="td td-r">{nf(i.pedida)} {i.unidad}</td>
                  <td className="td td-r">{nf(i.reservada)}</td>
                  <td className="td td-r">{nf(i.despachada)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pedido.observaciones && <p className="px-4 pb-3 text-sm text-slate-600">Obs.: {pedido.observaciones}</p>}
      </div>

      {vale && (
        <div className="alert alert-green mb-4 flex items-center gap-3 flex-wrap">
          <Check size={16} />
          <span className="flex-1">Despachado: vale <strong>{vale.numero}</strong>{vale.completo ? '' : ' (entrega parcial)'}.</span>
          <Link href={`/salidas/${vale.id}/imprimir`} className="btn btn-outline btn-sm"><Printer size={13} /> Imprimir vale</Link>
        </div>
      )}

      {/* Aprobado: empezar */}
      {pedido.estado === 'aprobado' && (
        <div className="panel p-4 mb-4">
          <p className="text-sm text-slate-700 mb-3">
            Al empezar, el pedido queda a tu nombre y nadie más puede prepararlo. Se arma la lista de dónde sacar cada material.
          </p>
          <button onClick={() => accion('iniciar')} disabled={ocupado} className="btn btn-primary">
            {ocupado ? <><Loader2 size={14} className="animate-spin" /> Armando la lista…</> : 'Empezar a preparar'}
          </button>
          {vales.length > 0 && <p className="text-xs text-brand-n500 mt-2">Entregas anteriores: {vales.map(v => v.numero).join(', ')}. Se prepara solo el saldo.</p>}
        </div>
      )}

      {/* En preparación por otra persona */}
      {pedido.estado === 'en_picking' && !mio && (
        <div className="alert alert-yellow mb-4 flex items-center gap-3 flex-wrap">
          <Lock size={16} />
          <span className="flex-1">Lo está preparando <strong>{pedido.pickingPorNombre ?? 'otra persona'}</strong>. Mientras tanto no se puede tocar.</span>
          {esEncargado && <button onClick={() => accion('liberar', '¿Soltar el pedido? Se descarta su lista y otra persona podrá prepararlo.')} disabled={ocupado} className="btn btn-outline btn-sm">Liberar</button>}
        </div>
      )}

      {/* En preparación (mío): lista de líneas */}
      {pedido.estado === 'en_picking' && mio && (
        <>
          <div className="flex items-center gap-3 mb-3">
            <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${res.total ? (100 * res.hechas) / res.total : 0}%` }} />
            </div>
            <span className="text-sm text-slate-700 whitespace-nowrap">{res.hechas} de {res.total} líneas</span>
          </div>

          {activa && (
            <div className="panel p-4 mb-4" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              <div className="flex items-start gap-3">
                <MapPin size={18} className="mt-1 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-brand-n500">Ve a</p>
                  <p className="text-xl font-bold code">{activa.ub_codigo}{activa.ub_nombre ? <span className="text-sm font-normal text-slate-600"> · {activa.ub_nombre}</span> : null}</p>
                  <p className="mt-2 text-xs text-brand-n500">Saca</p>
                  <p className="text-lg font-semibold text-slate-800">{nf(activa.sugerida)} {activa.unidad} <span className="code text-sm">{activa.codigo}</span></p>
                  <p className="text-sm text-slate-600">{activa.descripcion}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 mt-3 text-sm">
                <div className={`rounded-lg px-3 py-2 border ${ubOk ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'border-slate-200 text-slate-500'}`}>
                  {ubOk ? <Check size={13} className="inline mr-1" /> : <ScanLine size={13} className="inline mr-1" />} Ubicación {ubOk ? 'confirmada' : 'sin escanear'}
                </div>
                <div className={`rounded-lg px-3 py-2 border ${matOk ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'border-slate-200 text-slate-500'}`}>
                  {matOk ? <Check size={13} className="inline mr-1" /> : <ScanLine size={13} className="inline mr-1" />} Material {matOk ? 'confirmado' : 'sin escanear'}
                </div>
              </div>

              <div className="flex gap-2 mt-3">
                <input className="input flex-1" value={lectura} autoFocus onChange={e => setLectura(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); leer(lectura) } }}
                  placeholder="Escanea con la pistola o escribe el código y Enter" aria-label="Código leído" />
                <button type="button" onClick={() => setCamara(true)} className="btn btn-outline"><Camera size={15} /> Cámara</button>
              </div>

              <div className="flex gap-2 mt-3 items-end">
                <div className="w-32">
                  <label className="label" htmlFor="pk-cant">Cantidad</label>
                  <input id="pk-cant" className="input w-full text-right" inputMode="decimal" value={cantidad} onChange={e => setCantidad(e.target.value)} />
                </div>
                <button onClick={() => confirmar()} disabled={ocupado} className="btn btn-primary flex-1">
                  {ocupado ? <><Loader2 size={14} className="animate-spin" /> Guardando…</> : (ubOk && matOk ? 'Confirmar' : 'Confirmar sin escanear')}
                </button>
                <button onClick={() => { setModoFaltante(true); setCantidad('0') }} disabled={ocupado} className="btn btn-ghost" title="No había o había menos">Faltante</button>
              </div>

              {(modoFaltante || (leerCantidad(cantidad) < activa.sugerida)) && (
                <div className="mt-3">
                  <label className="label" htmlFor="pk-motivo">Motivo del faltante</label>
                  <input id="pk-motivo" className="input w-full" value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej: no había, estaba dañado…" />
                </div>
              )}
              {aviso && <p className="mt-3 text-sm text-red-600 flex items-center gap-1"><AlertTriangle size={14} /> {aviso}</p>}
            </div>
          )}

          <div className="panel mb-4">
            <div className="panel-header"><h2>Lista de preparación</h2></div>
            <ul>
              {lineas.map(l => (
                <li key={l.id}>
                  <button onClick={() => setActivaId(l.id)} className={`w-full text-left px-4 py-2.5 flex items-center gap-3 border-b border-slate-100 ${l.id === activaId ? 'bg-blue-50' : ''}`}>
                    <span className="code text-xs w-20 flex-shrink-0">{l.ub_codigo}</span>
                    <span className="flex-1 min-w-0 text-sm truncate"><span className="code">{l.codigo}</span> {l.descripcion}</span>
                    <span className="text-sm text-slate-600 flex-shrink-0">{l.estado === 'pendiente' ? nf(l.sugerida) : `${nf(l.preparada ?? 0)} / ${nf(l.sugerida)}`}</span>
                    <span className={`badge flex-shrink-0 ${l.estado === 'preparada' ? 'badge-green' : l.estado === 'faltante' ? 'badge-red' : 'badge-gray'}`}>
                      {l.estado === 'preparada' ? 'Listo' : l.estado === 'faltante' ? 'Faltante' : 'Pendiente'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex gap-2 flex-wrap">
            <button onClick={() => accion('terminar')} disabled={ocupado || res.pendientes > 0} className="btn btn-primary">
              Terminar preparación{res.pendientes > 0 ? ` (faltan ${res.pendientes})` : ''}
            </button>
            <button onClick={() => accion('liberar', '¿Soltar el pedido? Se descarta lo que llevas preparado.')} disabled={ocupado} className="btn btn-ghost">Soltar pedido</button>
          </div>
        </>
      )}

      {/* Preparado: despachar */}
      {pedido.estado === 'preparado' && (
        <div className="panel p-4 mb-4">
          <p className="text-sm font-medium text-slate-800 mb-2">Preparado: {res.hechas} línea(s){faltantes.length ? `, ${faltantes.length} con faltante` : ''}.</p>
          <ul className="text-sm text-slate-600 mb-3">
            {lineas.map(l => (
              <li key={l.id} className="flex gap-2 py-0.5">
                <span className="code w-20">{l.ub_codigo}</span>
                <span className="flex-1 truncate"><span className="code">{l.codigo}</span> {l.descripcion}</span>
                <span>{nf(l.preparada ?? 0)} / {nf(l.sugerida)}</span>
                {l.estado === 'faltante' && <span className="text-red-600">{l.motivo_faltante ?? 'faltante'}</span>}
              </li>
            ))}
          </ul>
          {(mio || esEncargado) ? (
            <div className="flex gap-2 flex-wrap">
              {hayFaltante ? (
                <>
                  <button onClick={() => despachar(false)} disabled={ocupado} className="btn btn-primary" title="Entrega lo preparado y el resto queda pendiente">Despachar y dejar saldo pendiente</button>
                  <button onClick={() => despachar(true)} disabled={ocupado} className="btn btn-outline" title="Entrega lo preparado y cierra el pedido">Despachar y cerrar con faltante</button>
                </>
              ) : (
                <button onClick={() => despachar(false)} disabled={ocupado} className="btn btn-primary">
                  {ocupado ? <><Loader2 size={14} className="animate-spin" /> Despachando…</> : 'Despachar'}
                </button>
              )}
              <button onClick={() => accion('liberar', '¿Volver a preparar? Se descarta la lista actual.')} disabled={ocupado} className="btn btn-ghost">Volver a preparar</button>
            </div>
          ) : (
            <p className="text-sm text-brand-n500">Lo despacha quien lo preparó ({pedido.pickingPorNombre ?? '—'}) o el Encargado de bodega.</p>
          )}
        </div>
      )}

      {/* Terminados */}
      {['despachado', 'rechazado', 'cancelado'].includes(pedido.estado) && !vale && (
        <div className="panel p-4 mb-4 text-sm text-slate-700">
          Este pedido está <strong>{textoBadge.toLowerCase()}</strong>{pedido.cerradoConFaltante ? ' (cerrado con faltante)' : ''}.
          {vales.length > 0 && (
            <div className="mt-2 flex gap-2 flex-wrap">
              {vales.map(v => <Link key={v.id} href={`/salidas/${v.id}/imprimir`} className="btn btn-outline btn-sm"><Printer size={13} /> {v.numero}</Link>)}
            </div>
          )}
        </div>
      )}

      {camara && (
        <Escaner titulo={activa ? `Escanea ${ubOk ? 'el material' : 'la ubicación'} de ${activa.ub_codigo}` : 'Escanear'} onCerrar={() => setCamara(false)}
          onLectura={t => { leer(t) }} />
      )}
    </div>
  )
}
