'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Camera, CheckCircle2, Loader2, Save, Search, Trash2, X, AlertTriangle, PackagePlus } from 'lucide-react'
import Escaner from '@/components/conteo/Escaner'
import { leerCodigoEscaneado } from '@/lib/ubicaciones'
import { num } from '@/lib/conteo/formato'
import { buscarExacto, buscarTexto, estaVencido, guardarCatalogo, leerCatalogo, type MaterialLigero } from '@/lib/conteo/catalogoLocal'
import {
  agregarMaterial, agregarPendientes, armarEnvio, erroresParaConfirmar, saldo,
  type CabeceraIngreso, type ItemSolicitud, type LineaIngreso,
} from '@/lib/ingresos/form'

interface Opcion { id: number; nombre: string }
interface Ubi { id: number; codigo: string; nombre: string | null; lugar: string }
interface SolicitudAbierta { id: number; numero: string; estado: string; obra: string | null }

function nuevoId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c?.randomUUID) return c.randomUUID()
  const b = new Uint8Array(16)
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }

export default function FormularioIngreso({ inicial, proveedores, ubicaciones, solicitudes }: {
  inicial: { client_id: string; id: number | null; folio: string | null; estado: 'borrador' | 'confirmada' | 'anulada'; cabecera: CabeceraIngreso; lineas: LineaIngreso[]; solo_lectura_motivo: string | null }
  proveedores: Opcion[]; ubicaciones: Ubi[]; solicitudes: SolicitudAbierta[]
}) {
  const router = useRouter()
  const bloqueado = inicial.estado !== 'borrador'
  // Un solo identificador por formulario: guardar/confirmar dos veces es SIEMPRE la misma recepción.
  const clientId = useRef(inicial.client_id || nuevoId())
  const [cab, setCab] = useState<CabeceraIngreso>(inicial.cabecera)
  const [lineas, setLineas] = useState<LineaIngreso[]>(inicial.lineas)
  const [itemsSol, setItemsSol] = useState<ItemSolicitud[]>([])
  const [texto, setTexto] = useState('')
  const [resultados, setResultados] = useState<MaterialLigero[]>([])
  const [catalogo, setCatalogo] = useState<MaterialLigero[]>([])
  const [camara, setCamara] = useState(false)
  const [ocupado, setOcupado] = useState<null | 'guardar' | 'confirmar'>(null)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error' | 'aviso'; texto: string } | null>(null)
  const [listo, setListo] = useState<{ folio: string; items: number } | null>(null)
  const enfocar = useRef<string | null>(null)
  const enCurso = useRef(false)

  const solicitudSel = solicitudes.find(s => s.id === cab.solicitud_id) ?? null

  useEffect(() => {
    const a = window.localStorage
    const g = leerCatalogo(a)
    if (g) setCatalogo(g.materiales)
    if (!bloqueado && estaVencido(g) && navigator.onLine) {
      fetch('/api/ingresos/catalogo').then(r => r.ok ? r.json() : null).then(j => { if (j?.materiales) { guardarCatalogo(a, j.materiales); setCatalogo(j.materiales) } }).catch(() => {})
    }
  }, [bloqueado])

  useEffect(() => {
    if (!cab.solicitud_id) { setItemsSol([]); return }
    let vivo = true
    fetch(`/api/ingresos/solicitud/${cab.solicitud_id}`).then(r => r.ok ? r.json() : null).then(j => { if (vivo && j) setItemsSol(j.items) }).catch(() => {})
    return () => { vivo = false }
  }, [cab.solicitud_id])

  useEffect(() => {
    if (enfocar.current) { document.getElementById(`cant-${enfocar.current}`)?.focus(); enfocar.current = null }
  }, [lineas])

  const set = <K extends keyof CabeceraIngreso>(k: K, v: CabeceraIngreso[K]) => setCab(c => ({ ...c, [k]: v }))
  const errores = useMemo(() => erroresParaConfirmar(cab, lineas), [cab, lineas])

  function anadir(m: { id: number; codigo: string; descripcion: string; unidad: string }) {
    const r = agregarMaterial(lineas, m, itemsSol, nuevoId)
    setLineas(r.lineas); enfocar.current = r.clave; setResultados([]); setTexto('')
    setMsg(r.yaEstaba ? { tipo: 'aviso', texto: `${m.codigo} ya está en la lista: suma la cantidad ahí.` } : null)
  }

  async function procesar(bruto: string) {
    const t = bruto.trim()
    if (!t || bloqueado) return
    const { tipo, codigo } = leerCodigoEscaneado(t)
    const ub = ubicaciones.find(x => x.codigo.toLowerCase() === codigo.toLowerCase())
    if (tipo === 'ubicacion' || (tipo === null && ub)) {
      if (!ub) { setMsg({ tipo: 'error', texto: `La ubicación ${codigo} no existe.` }); return }
      set('ubicacion_id', ub.id); setMsg({ tipo: 'ok', texto: `Ubicación por defecto: ${ub.codigo}` }); setTexto(''); return
    }
    const local = buscarExacto(catalogo, codigo)
    if (local) { anadir(local); return }
    try {
      const r = await fetch(`/api/ingresos/buscar?codigo=${encodeURIComponent(t)}`)
      const j = await r.json().catch(() => ({}))
      if (j.material) { anadir(j.material); return }
    } catch { setMsg({ tipo: 'error', texto: 'Sin señal para reconocer el código.' }); return }
    if (tipo === 'material') { setMsg({ tipo: 'error', texto: `El código ${codigo} no está registrado como material.` }); return }
    if (catalogo.length) {
      const lista = buscarTexto(catalogo, t)
      setResultados(lista)
      if (lista.length === 0) setMsg({ tipo: 'aviso', texto: 'No hay materiales con ese texto.' })
      return
    }
    try {
      const r = await fetch(`/api/ingresos/buscar?q=${encodeURIComponent(t)}`)
      const j = await r.json().catch(() => ({}))
      setResultados(j.materiales ?? [])
    } catch { setMsg({ tipo: 'error', texto: 'Sin señal para buscar.' }) }
  }

  async function enviar(confirmar: boolean) {
    if (enCurso.current || bloqueado) return          // doble clic: el segundo se ignora
    if (confirmar) {
      if (errores.length) { setMsg({ tipo: 'error', texto: errores[0] + (errores.length > 1 ? ` (y ${errores.length - 1} más)` : '') }); return }
      if (!window.confirm(`¿Confirmar el ingreso de ${lineas.length} material(es)? Se suma al stock y no se puede deshacer (un error se corrige con un ajuste).`)) return
    }
    enCurso.current = true
    setOcupado(confirmar ? 'confirmar' : 'guardar'); setMsg(null)
    try {
      const res = await fetch('/api/ingresos', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId.current, ...armarEnvio(cab, lineas), confirmar }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setMsg({ tipo: 'error', texto: (j.error ?? 'No se pudo guardar.') + (confirmar ? ' El borrador quedó guardado.' : '') }); return }
      if (confirmar) { setListo({ folio: j.folio, items: lineas.length }); router.refresh(); return }
      setMsg({ tipo: 'ok', texto: `Borrador ${j.folio} guardado.` })
      if (!inicial.id) router.replace(`/ingresos/${j.id}`)
    } catch { setMsg({ tipo: 'error', texto: 'Sin conexión. Lo que escribiste sigue en pantalla: intenta de nuevo cuando haya señal (no se duplica).' }) }
    finally { enCurso.current = false; setOcupado(null) }
  }

  async function anular() {
    if (!inicial.id || !window.confirm('¿Descartar este borrador?')) return
    const r = await fetch(`/api/ingresos/${inicial.id}`, { method: 'DELETE' })
    if (r.ok) { router.push('/ingresos'); router.refresh() } else setMsg({ tipo: 'error', texto: (await r.json().catch(() => ({}))).error ?? 'No se pudo.' })
  }

  if (listo) {
    return (
      <div className="rounded-2xl border bg-white p-6 text-center space-y-3" style={BORDE}>
        <CheckCircle2 size={36} className="mx-auto text-emerald-700" />
        <h2 className="text-lg font-bold text-slate-800">Ingreso {listo.folio} confirmado</h2>
        <p className="text-sm text-slate-600">Se sumó el stock de {listo.items} material(es) a sus ubicaciones.</p>
        <div className="flex justify-center gap-2">
          <a href="/ingresos/nueva" className="btn btn-primary"><PackagePlus size={16} /> Otro ingreso</a>
          <a href="/ingresos" className="btn btn-outline">Ver ingresos</a>
        </div>
      </div>
    )
  }

  const ubicLabel = (u: Ubi) => `${u.codigo}${u.nombre ? ` · ${u.nombre}` : ''} (${u.lugar})`
  const campo = 'input w-full'

  return (
    <div className="space-y-4">
      {inicial.solo_lectura_motivo && <div className="alert alert-blue text-sm">{inicial.solo_lectura_motivo}</div>}
      {msg && <div className={`alert text-sm ${msg.tipo === 'ok' ? 'alert-green' : msg.tipo === 'error' ? 'alert-red' : 'alert-yellow'}`} role="status">{msg.texto}</div>}

      <section className="rounded-2xl border bg-white p-4 space-y-3" style={BORDE}>
        <h2 className="font-bold text-slate-800 text-sm">Documento y proveedor</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block"><span className="label">Proveedor</span>
            <select className={campo} disabled={bloqueado} value={cab.proveedor_id ?? ''} onChange={e => { const v = e.target.value; setCab(c => ({ ...c, proveedor_id: v ? Number(v) : null, proveedor_nombre: v ? '' : c.proveedor_nombre })) }}>
              <option value="">Otro (escribir abajo)…</option>
              {proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select></label>
          {!cab.proveedor_id && (
            <label className="block"><span className="label">Nombre del proveedor</span>
              <input className={campo} disabled={bloqueado} value={cab.proveedor_nombre} onChange={e => set('proveedor_nombre', e.target.value)} maxLength={120} placeholder="Ej. Ferretería Los Andes" /></label>
          )}
          <label className="block"><span className="label">Documento</span>
            <select className={campo} disabled={bloqueado} value={cab.documento_tipo} onChange={e => set('documento_tipo', e.target.value as CabeceraIngreso['documento_tipo'])}>
              <option value="">Elegir…</option><option value="guia">Guía de despacho</option><option value="factura">Factura</option><option value="otro">Otro</option>
            </select></label>
          <label className="block"><span className="label">N° del documento</span>
            <input className={campo} disabled={bloqueado} value={cab.documento_numero} onChange={e => set('documento_numero', e.target.value)} maxLength={40} placeholder="Ej. 123456" /></label>
          <label className="block"><span className="label">Ligada a una compra (opcional)</span>
            <select className={campo} disabled={bloqueado} value={cab.solicitud_id ?? ''} onChange={e => set('solicitud_id', e.target.value ? Number(e.target.value) : null)}>
              <option value="">Sin compra asociada</option>
              {solicitudes.map(s => <option key={s.id} value={s.id}>{s.numero} · {s.estado}{s.obra ? ` · ${s.obra}` : ''}</option>)}
            </select></label>
          <label className="block"><span className="label">Ubicación por defecto</span>
            <select className={campo} disabled={bloqueado} value={cab.ubicacion_id ?? ''} onChange={e => set('ubicacion_id', e.target.value ? Number(e.target.value) : null)}>
              <option value="">Sin ubicar (queda en «SIN-UBICAR» hasta contarla)</option>
              {ubicaciones.map(u => <option key={u.id} value={u.id}>{ubicLabel(u)}</option>)}
            </select></label>
        </div>
        <label className="block"><span className="label">Notas</span>
          <input className={campo} disabled={bloqueado} value={cab.notas} onChange={e => set('notas', e.target.value)} maxLength={500} /></label>
        {!bloqueado && <p className="text-xs text-brand-n500">Quien recibe es quien registra: queda con tu nombre.</p>}
      </section>

      {solicitudSel && itemsSol.length > 0 && (
        <section className="rounded-2xl border bg-white p-4" style={BORDE}>
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-bold text-slate-800 text-sm">Compra {solicitudSel.numero}: pedido vs recibido</h2>
            {!bloqueado && <button type="button" className="btn btn-sm btn-outline" onClick={() => setLineas(l => agregarPendientes(l, itemsSol, nuevoId))}>Agregar lo pendiente</button>}
          </div>
          <ul className="text-sm divide-y" style={BORDE}>
            {itemsSol.map(i => (
              <li key={i.id} className="py-1.5 flex items-center gap-2">
                <span className="flex-1 min-w-0 truncate"><b>{i.codigo}</b> {i.descripcion}</span>
                <span className="text-xs text-brand-n500">pedido {num(i.pedida)} · recibido {num(i.recibido)}</span>
                <span className={`text-xs font-bold ${saldo(i) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{saldo(i) > 0 ? `faltan ${num(saldo(i))}` : 'completo'}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-brand-n500 mt-2">Si llega solo una parte, recibe esa parte: el saldo queda pendiente para la próxima entrega.</p>
        </section>
      )}

      <section className="rounded-2xl border bg-white p-4 space-y-3" style={BORDE}>
        <h2 className="font-bold text-slate-800 text-sm">Materiales recibidos ({lineas.length})</h2>
        {!bloqueado && (
          <>
            <div className="flex gap-2">
              <form className="flex-1 flex gap-2" onSubmit={e => { e.preventDefault(); procesar(texto) }}>
                <input className="input flex-1" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Escanea (pistola) o escribe código o nombre" autoComplete="off" />
                <button className="btn btn-outline" type="submit" aria-label="Buscar"><Search size={16} /></button>
              </form>
              <button type="button" className="btn btn-primary" onClick={() => setCamara(true)}><Camera size={16} /> <span className="hidden sm:inline">Cámara</span></button>
            </div>
            {resultados.length > 0 && (
              <ul className="rounded-xl border divide-y bg-white" style={BORDE}>
                {resultados.map(m => <li key={m.id}><button type="button" className="w-full text-left p-2.5 text-sm" onClick={() => anadir(m)}><b>{m.codigo}</b> · {m.descripcion} <span className="text-brand-n500">({m.unidad})</span></button></li>)}
              </ul>
            )}
          </>
        )}
        {lineas.length === 0 ? <p className="text-sm text-brand-n500">Aún no hay materiales. Escanea el código o búscalo por nombre.</p> : (
          <ul className="space-y-2">
            {lineas.map(l => (
              <li key={l.clave} className="rounded-xl border p-3 space-y-2" style={BORDE}>
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0 text-sm"><b>{l.codigo}</b> · {l.descripcion}</div>
                  {!bloqueado && <button type="button" className="btn-icon" aria-label="Quitar" onClick={() => setLineas(ls => ls.filter(x => x.clave !== l.clave))}><X size={16} /></button>}
                </div>
                <div className="flex flex-wrap gap-2 items-end">
                  <label className="block w-32"><span className="label">Cantidad ({l.unidad})</span>
                    <input id={`cant-${l.clave}`} className="input w-full font-bold" inputMode="decimal" disabled={bloqueado} value={l.cantidad} onChange={e => setLineas(ls => ls.map(x => x.clave === l.clave ? { ...x, cantidad: e.target.value } : x))} placeholder="0" /></label>
                  <label className="block flex-1 min-w-[10rem]"><span className="label">Ubicación</span>
                    <select className="input w-full" disabled={bloqueado} value={l.ubicacion_id ?? ''} onChange={e => setLineas(ls => ls.map(x => x.clave === l.clave ? { ...x, ubicacion_id: e.target.value ? Number(e.target.value) : null } : x))}>
                      <option value="">{cab.ubicacion_id ? 'La de arriba' : 'Sin ubicar'}</option>
                      {ubicaciones.map(u => <option key={u.id} value={u.id}>{ubicLabel(u)}</option>)}
                    </select></label>
                  {l.solicitud_item_id && <span className="text-xs text-brand-n500 pb-2">de la compra</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!bloqueado && (
        <div className="space-y-2">
          {errores.length > 0 && lineas.length > 0 && <p className="text-xs text-amber-800 flex items-center gap-1"><AlertTriangle size={12} /> Para confirmar: {errores[0]}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-success" onClick={() => enviar(true)} disabled={!!ocupado}>
              {ocupado === 'confirmar' ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Confirmar ingreso
            </button>
            <button type="button" className="btn btn-outline" onClick={() => enviar(false)} disabled={!!ocupado}>
              {ocupado === 'guardar' ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar borrador
            </button>
            {inicial.id && <button type="button" className="btn btn-ghost" onClick={anular} disabled={!!ocupado}><Trash2 size={16} /> Descartar</button>}
          </div>
        </div>
      )}

      {camara && <Escaner titulo="Escanea el material o el estante" onCerrar={() => setCamara(false)} onLectura={t => { setCamara(false); procesar(t) }} />}
    </div>
  )
}
