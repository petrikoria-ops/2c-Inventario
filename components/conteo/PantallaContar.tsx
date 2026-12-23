'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Camera, Check, CheckCircle2, CloudOff, Loader2, MapPin, Search, X, AlertTriangle, ChevronLeft, RotateCcw, Trash2, PackageX } from 'lucide-react'
import Escaner from './Escaner'
import { leerCodigoEscaneado } from '@/lib/ubicaciones'
import { buscarExacto, buscarTexto, estaVencido, guardarCatalogo, leerCatalogo, type MaterialLigero } from '@/lib/conteo/catalogoLocal'
import { leerCantidad, num } from '@/lib/conteo/formato'
import {
  agregarLinea, contadoLocal, descartarRechazada, enviarPendientes, leerCola, reintentarRechazada,
  type Almacen, type LineaCola,
} from '@/lib/conteo/cola'

export interface Zona { ubicacion_id: number; codigo: string; nombre: string | null; terminada: boolean; contados: number }
export interface ItemReconteo { ubicacion_id: number; material_id: number; codigo: string; descripcion: string; unidad: string; hecho: boolean }
interface Material { id: number; codigo: string; descripcion: string; unidad: string }
interface Previo { cantidad: number; por?: string | null; en?: string | null; local?: boolean }

function nuevoId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c?.randomUUID) return c.randomUUID()
  const b = new Uint8Array(16)
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const hora = (v?: string | null) => v ? new Date(v).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }) : ''

export default function PantallaContar({ sesion, zonas, reconteo, puedeReabrir }: {
  sesion: { id: number; folio: string; nombre: string; ronda: number; estado: string }
  zonas: Zona[]
  reconteo: ItemReconteo[]
  puedeReabrir: boolean
}) {
  const router = useRouter()
  const abierta = sesion.estado === 'abierta' || sesion.estado === 'en_revision'
  const [almacen, setAlmacen] = useState<Almacen | null>(null)
  const [cola, setCola] = useState<LineaCola[]>([])
  const [catalogo, setCatalogo] = useState<MaterialLigero[]>([])
  const [enLinea, setEnLinea] = useState(true)
  const [enviando, setEnviando] = useState(false)

  const [ubicacionId, setUbicacionId] = useState<number | null>(null)
  const [texto, setTexto] = useState('')
  const [resultados, setResultados] = useState<Material[]>([])
  const [buscando, setBuscando] = useState(false)
  const [material, setMaterial] = useState<Material | null>(null)
  const [previo, setPrevio] = useState<Previo | null>(null)
  const [modo, setModo] = useState<'reemplazar' | 'sumar' | null>(null)
  const [cantidad, setCantidad] = useState('')
  const [sinRegistro, setSinRegistro] = useState(false)
  const [codTexto, setCodTexto] = useState('')
  const [descTexto, setDescTexto] = useState('')
  const [camara, setCamara] = useState<'ubicacion' | 'material' | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error' | 'aviso'; texto: string } | null>(null)
  const [terminando, setTerminando] = useState(false)
  const entradaRef = useRef<HTMLInputElement>(null)
  const cantidadRef = useRef<HTMLInputElement>(null)

  const zona = zonas.find(z => z.ubicacion_id === ubicacionId) ?? null

  // ── Cola y envío ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const a = window.localStorage
    setAlmacen(a)
    setCola(leerCola(a, sesion.id))
    setEnLinea(navigator.onLine)
    // Copia del catálogo (sin stock) para reconocer códigos al instante y sin señal.
    const guardado = leerCatalogo(a)
    if (guardado) setCatalogo(guardado.materiales)
    if (estaVencido(guardado) && navigator.onLine) {
      fetch('/api/conteo/catalogo').then(r => r.ok ? r.json() : null).then(j => {
        if (j?.materiales) { guardarCatalogo(a, j.materiales); setCatalogo(j.materiales) }
      }).catch(() => { /* sin señal: se usa la copia anterior, si hay */ })
    }
  }, [sesion.id])

  const enviarUna = useCallback(async (l: LineaCola) => {
    try {
      const res = await fetch(`/api/conteo/${l.sesion_id}/lineas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: l.client_id, ubicacion_id: l.ubicacion_id, material_id: l.material_id, cantidad: l.cantidad, modo: l.modo,
          codigo_texto: l.codigo_texto ?? null, descripcion_texto: l.descripcion_texto ?? null,
        }),
      })
      return { status: res.status, json: await res.json().catch(() => ({})) }
    } catch { return null }   // sin red
  }, [])

  const enviandoRef = useRef(false)
  const sincronizar = useCallback(async () => {
    if (!almacen || enviandoRef.current) return
    if (!leerCola(almacen, sesion.id).some(l => l.estado === 'pendiente')) return
    enviandoRef.current = true; setEnviando(true)
    try {
      const r = await enviarPendientes(almacen, sesion.id, enviarUna, setCola)
      if (r.enviadas > 0) router.refresh()
    } finally { enviandoRef.current = false; setEnviando(false); setCola(leerCola(almacen, sesion.id)) }
  }, [almacen, sesion.id, enviarUna, router])

  useEffect(() => {
    if (!almacen) return
    sincronizar()
    const t = setInterval(sincronizar, 8000)
    const alVolver = () => { setEnLinea(true); sincronizar() }
    const alIrse = () => setEnLinea(false)
    const alVer = () => { if (document.visibilityState === 'visible') sincronizar() }
    window.addEventListener('online', alVolver); window.addEventListener('offline', alIrse)
    document.addEventListener('visibilitychange', alVer)
    return () => { clearInterval(t); window.removeEventListener('online', alVolver); window.removeEventListener('offline', alIrse); document.removeEventListener('visibilitychange', alVer) }
  }, [almacen, sincronizar])

  const pendientes = cola.filter(l => l.estado === 'pendiente').length
  const rechazadas = cola.filter(l => l.estado === 'rechazada')

  // ── Entrada: pistola, cámara o teclado ───────────────────────────────────────
  const avisar = (tipo: 'ok' | 'error' | 'aviso', t: string) => setMensaje({ tipo, texto: t })

  function elegirUbicacion(id: number) {
    setUbicacionId(id); limpiarMaterial(); setTexto(''); setMensaje(null)
    setTimeout(() => entradaRef.current?.focus(), 50)
  }

  function limpiarMaterial() {
    setMaterial(null); setPrevio(null); setModo(null); setCantidad(''); setResultados([]); setSinRegistro(false); setCodTexto(''); setDescTexto('')
  }

  async function elegirMaterial(m: Material) {
    if (ubicacionId == null) return
    if (sesion.ronda > 1 && !reconteo.some(r => r.ubicacion_id === ubicacionId && r.material_id === m.id)) {
      avisar('error', `${m.codigo} no está en la lista de reconteo de esta ubicación.`); return
    }
    setMaterial(m); setResultados([]); setTexto(''); setModo(null); setCantidad(''); setMensaje(null)
    // ¿Ya se contó aquí? Primero lo que sabe este aparato (sirve sin señal) y luego lo que dice el servidor.
    const local = contadoLocal(almacen ? leerCola(almacen, sesion.id) : cola, ubicacionId, m.id)
    setPrevio(local != null ? { cantidad: local, local: true } : null)
    try {
      const r = await fetch(`/api/conteo/${sesion.id}/consultar?ubicacion_id=${ubicacionId}&material_id=${m.id}`)
      if (r.ok) {
        const j = await r.json()
        if (j.contado) setPrevio({ cantidad: Number(j.contado.cantidad), por: j.contado.por, en: j.contado.en })
      }
    } catch { /* sin señal: queda lo local */ }
    setTimeout(() => cantidadRef.current?.focus(), 50)
  }

  async function buscar(q: string) {
    if (catalogo.length > 0) {
      let lista = buscarTexto(catalogo, q)
      if (sesion.ronda > 1 && ubicacionId != null) {
        const ids = new Set(reconteo.filter(x => x.ubicacion_id === ubicacionId).map(x => x.material_id))
        lista = lista.filter(m => ids.has(m.id))
      }
      setResultados(lista)
      if (lista.length === 0) avisar('aviso', 'No hay materiales con ese texto. Si el material no está registrado, usa «No está registrado».')
      return
    }
    setBuscando(true)
    try {
      const r = await fetch(`/api/conteo/buscar?q=${encodeURIComponent(q)}`)
      const j = await r.json().catch(() => ({}))
      let lista: Material[] = j.materiales ?? []
      if (sesion.ronda > 1 && ubicacionId != null) {
        const ids = new Set(reconteo.filter(x => x.ubicacion_id === ubicacionId).map(x => x.material_id))
        lista = lista.filter(m => ids.has(m.id))
      }
      setResultados(lista)
      if (lista.length === 0) avisar('aviso', 'No hay materiales con ese texto. Si el material no está registrado, usa «No está registrado».')
    } catch { avisar('error', 'Sin señal para buscar. Escanea el código o espera a tener señal.') }
    finally { setBuscando(false) }
  }

  async function procesar(bruto: string) {
    const t = bruto.trim()
    if (!t || !abierta) return
    const { tipo, codigo } = leerCodigoEscaneado(t)
    const zonaPorCodigo = zonas.find(z => z.codigo.toLowerCase() === codigo.toLowerCase())
    if (tipo === 'ubicacion' || (tipo === null && ubicacionId == null && zonaPorCodigo)) {
      if (!zonaPorCodigo) { avisar('error', `La ubicación ${codigo} no es parte de este conteo.`); return }
      if (zonaPorCodigo.terminada) { avisar('aviso', `${zonaPorCodigo.codigo} ya está terminada.`); return }
      elegirUbicacion(zonaPorCodigo.ubicacion_id); return
    }
    if (ubicacionId == null) { avisar('aviso', 'Primero escanea o elige la ubicación (el estante).'); return }
    const local = buscarExacto(catalogo, codigo)
    if (local) { await elegirMaterial(local); return }
    try {
      const r = await fetch(`/api/conteo/buscar?codigo=${encodeURIComponent(t)}`)
      const j = await r.json().catch(() => ({}))
      if (j.material) { await elegirMaterial(j.material); return }
      if (tipo === null && zonaPorCodigo) { if (!zonaPorCodigo.terminada) elegirUbicacion(zonaPorCodigo.ubicacion_id); return }
    } catch {
      avisar('error', catalogo.length ? `El código ${codigo} no está en la copia del catálogo de este celular y no hay señal para consultarlo.` : 'Sin señal para reconocer el código. Intenta de nuevo o escríbelo.')
      return
    }
    // Sin coincidencia exacta: se busca como texto
    if (tipo === 'material') {
      if (sesion.ronda > 1) { avisar('error', `El código ${codigo} no está en la lista de reconteo.`); return }
      avisar('aviso', `El código ${codigo} no está registrado.`); setSinRegistro(true); setCodTexto(codigo); return
    }
    await buscar(t)
  }

  function guardar() {
    if (!almacen || ubicacionId == null || !zona) return
    const n = leerCantidad(cantidad)
    if (Number.isNaN(n)) { avisar('error', 'Escribe una cantidad válida (0 o más).'); return }
    let etiqueta: string
    if (sinRegistro) {
      if (!codTexto.trim() && !descTexto.trim()) { avisar('error', 'Escribe el código o una descripción del material.'); return }
      etiqueta = `${codTexto.trim() || 'Sin código'} · ${descTexto.trim() || 'sin descripción'} (por revisar)`
    } else {
      if (!material) return
      if (previo && !modo) { avisar('error', 'Ya se contó aquí: elige «Reemplazar» o «Sumar».'); return }
      etiqueta = `${material.codigo} · ${material.descripcion}`
    }
    const nueva = agregarLinea(almacen, sesion.id, {
      client_id: nuevoId(), sesion_id: sesion.id, ubicacion_id: ubicacionId, ubicacion_codigo: zona.codigo,
      material_id: sinRegistro ? null : material!.id, etiqueta, cantidad: n,
      modo: modo ?? 'reemplazar',
      codigo_texto: sinRegistro ? (codTexto.trim() || null) : null,
      descripcion_texto: sinRegistro ? (descTexto.trim() || null) : null,
    })
    setCola(nueva)
    avisar('ok', `Guardado en este celular: ${etiqueta} × ${num(n)}`)
    limpiarMaterial(); setTexto('')
    setTimeout(() => entradaRef.current?.focus(), 50)
    sincronizar()
  }

  async function terminarZona() {
    if (!zona) return
    if (pendientes > 0) { avisar('aviso', `Hay ${pendientes} línea(s) por enviar. Espera a que se guarden antes de terminar la ubicación.`); return }
    if (!window.confirm(`¿Terminaste de contar ${zona.codigo}? Después solo el jefe de bodega puede reabrirla.`)) return
    setTerminando(true)
    try {
      const r = await fetch(`/api/conteo/${sesion.id}/zona`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ubicacion_id: zona.ubicacion_id, terminada: true }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar('error', j.error ?? 'No se pudo terminar la ubicación.'); return }
      setUbicacionId(null); limpiarMaterial(); setMensaje({ tipo: 'ok', texto: `${zona.codigo} terminada.` }); router.refresh()
    } catch { avisar('error', 'Sin señal. Inténtalo de nuevo cuando vuelva.') }
    finally { setTerminando(false) }
  }

  const porRecontar = useMemo(() => {
    if (sesion.ronda <= 1 || ubicacionId == null) return []
    return reconteo.filter(r => r.ubicacion_id === ubicacionId && !r.hecho && !cola.some(l => l.ubicacion_id === r.ubicacion_id && l.material_id === r.material_id && l.estado !== 'rechazada' && l.creado_en > 0 && l.sesion_id === sesion.id))
  }, [reconteo, cola, ubicacionId, sesion])

  // ── Presentación ─────────────────────────────────────────────────────────────
  const estadoGuardado = pendientes > 0
    ? <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 rounded-full px-2.5 py-1 text-xs font-semibold">{enviando ? <Loader2 size={13} className="animate-spin" /> : <CloudOff size={13} />} {pendientes} por enviar{!enLinea ? ' · sin señal' : ''} (se reintenta solo)</span>
    : <span className="inline-flex items-center gap-1 text-emerald-800 bg-emerald-50 rounded-full px-2.5 py-1 text-xs font-semibold"><CheckCircle2 size={13} /> Todo guardado</span>

  return (
    <div className="p-4 w-full max-w-xl mx-auto">
      <div className="flex items-center gap-2 mb-3">
        <Link href={`/conteo/${sesion.id}`} className="btn-icon" aria-label="Volver al conteo"><ChevronLeft size={18} /></Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-bold text-slate-800 leading-tight truncate">{sesion.nombre}</h1>
          <p className="text-xs text-brand-n500">{sesion.folio}{sesion.ronda > 1 ? ` · RECONTEO ronda ${sesion.ronda}` : ''} · conteo a ciegas</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">{estadoGuardado}</div>

      {!abierta && <div className="alert alert-yellow text-sm mb-3">Este conteo está {sesion.estado === 'cerrada' ? 'cerrado' : 'anulado'}: ya no recibe líneas.</div>}

      {rechazadas.length > 0 && (
        <div className="alert alert-red text-sm mb-3 space-y-2">
          <div className="font-semibold flex items-center gap-1"><AlertTriangle size={14} /> {rechazadas.length} línea(s) que el servidor no aceptó</div>
          {rechazadas.map(l => (
            <div key={l.client_id} className="bg-white/60 rounded-lg p-2">
              <div className="text-xs font-semibold">{l.ubicacion_codigo} · {l.etiqueta} × {num(l.cantidad)}</div>
              <div className="text-xs mb-1">{l.error}</div>
              <div className="flex gap-2">
                <button type="button" className="btn btn-sm btn-outline" onClick={() => { if (almacen) { setCola(reintentarRechazada(almacen, sesion.id, l.client_id)); sincronizar() } }}><RotateCcw size={12} /> Reintentar</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { if (almacen && window.confirm('¿Descartar esta línea? Se pierde lo que contaste en ella.')) setCola(descartarRechazada(almacen, sesion.id, l.client_id)) }}><Trash2 size={12} /> Descartar</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {mensaje && (
        <div className={`alert text-sm mb-3 ${mensaje.tipo === 'ok' ? 'alert-green' : mensaje.tipo === 'error' ? 'alert-red' : 'alert-yellow'}`} role="status">{mensaje.texto}</div>
      )}

      {/* 1. Ubicación */}
      {ubicacionId == null && abierta && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-700">1. ¿En qué ubicación estás?</h2>
          <button type="button" className="btn btn-primary w-full justify-center py-3" onClick={() => setCamara('ubicacion')}><Camera size={18} /> Escanear QR del estante</button>
          <form onSubmit={e => { e.preventDefault(); procesar(texto); setTexto('') }} className="flex gap-2">
            <input ref={entradaRef} className="input flex-1" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Código del estante (pistola o a mano)" autoCapitalize="characters" autoComplete="off" />
            <button className="btn btn-outline" type="submit">Ir</button>
          </form>
          <div className="space-y-2">
            {zonas.length === 0 && <p className="text-sm text-brand-n500">Este conteo no tiene ubicaciones.</p>}
            {zonas.map(z => {
              const tocaRecontar = sesion.ronda > 1 ? reconteo.filter(r => r.ubicacion_id === z.ubicacion_id && !r.hecho).length : null
              const oculta = sesion.ronda > 1 && !reconteo.some(r => r.ubicacion_id === z.ubicacion_id)
              if (oculta) return null
              return (
                <button key={z.ubicacion_id} type="button" disabled={z.terminada} onClick={() => elegirUbicacion(z.ubicacion_id)}
                  className={`w-full text-left rounded-xl border p-3 flex items-center gap-3 ${z.terminada ? 'bg-slate-50 opacity-70' : 'bg-white active:scale-[.99]'}`} style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                  <MapPin size={18} className={z.terminada ? 'text-emerald-700' : 'text-slate-600'} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-slate-800 text-sm">{z.codigo}{z.nombre ? ` · ${z.nombre}` : ''}</span>
                    <span className="block text-xs text-brand-n500">{z.terminada ? 'Terminada' : tocaRecontar != null ? `${tocaRecontar} por recontar` : `${z.contados} materiales contados`}</span>
                  </span>
                  {z.terminada && <Check size={16} className="text-emerald-700" />}
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* 2. Material */}
      {ubicacionId != null && zona && abierta && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 rounded-xl p-3 bg-slate-50 border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
            <MapPin size={18} className="text-slate-700" />
            <div className="flex-1 min-w-0">
              <div className="text-xs text-brand-n500">Contando en</div>
              <div className="font-bold text-slate-800 text-sm truncate">{zona.codigo}{zona.nombre ? ` · ${zona.nombre}` : ''}</div>
            </div>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => { setUbicacionId(null); limpiarMaterial(); setMensaje(null) }}>Cambiar</button>
          </div>

          {!material && !sinRegistro && (
            <>
              <h2 className="text-sm font-bold text-slate-700">2. Escanea el material o búscalo</h2>
              <button type="button" className="btn btn-primary w-full justify-center py-3" onClick={() => setCamara('material')}><Camera size={18} /> Escanear con la cámara</button>
              <form onSubmit={e => { e.preventDefault(); procesar(texto); setTexto('') }} className="flex gap-2">
                <input ref={entradaRef} className="input flex-1" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Pistola, código o nombre del material" autoComplete="off" autoFocus />
                <button className="btn btn-outline" type="submit" aria-label="Buscar"><Search size={16} /></button>
              </form>
              {buscando && <p className="text-xs text-brand-n500 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Buscando…</p>}
              {resultados.length > 0 && (
                <ul className="rounded-xl border divide-y bg-white" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                  {resultados.map(m => (
                    <li key={m.id}><button type="button" className="w-full text-left p-3 text-sm" onClick={() => elegirMaterial(m)}><span className="font-semibold text-slate-800">{m.codigo}</span> · {m.descripcion} <span className="text-brand-n500">({m.unidad})</span></button></li>
                  ))}
                </ul>
              )}
              {porRecontar.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-600 mb-1">Por recontar aquí ({porRecontar.length})</h3>
                  <ul className="rounded-xl border divide-y bg-white" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                    {porRecontar.map(r => (
                      <li key={r.material_id}><button type="button" className="w-full text-left p-3 text-sm" onClick={() => elegirMaterial({ id: r.material_id, codigo: r.codigo, descripcion: r.descripcion, unidad: r.unidad })}><span className="font-semibold">{r.codigo}</span> · {r.descripcion}</button></li>
                    ))}
                  </ul>
                </div>
              )}
              {sesion.ronda === 1 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSinRegistro(true)}><PackageX size={14} /> No está registrado / no tiene código</button>
              )}
            </>
          )}

          {(material || sinRegistro) && (
            <div className="rounded-xl border p-3 space-y-3 bg-white" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              {material && (
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-slate-800 text-sm">{material.codigo}</div>
                    <div className="text-sm text-slate-700">{material.descripcion}</div>
                    <div className="text-xs text-brand-n500">Unidad: {material.unidad}</div>
                  </div>
                  <button type="button" className="btn-icon" aria-label="Elegir otro" onClick={limpiarMaterial}><X size={16} /></button>
                </div>
              )}
              {sinRegistro && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between"><span className="text-sm font-bold text-slate-800">Material no registrado (queda «por revisar»)</span><button type="button" className="btn-icon" aria-label="Cancelar" onClick={limpiarMaterial}><X size={16} /></button></div>
                  <input className="input w-full" value={codTexto} onChange={e => setCodTexto(e.target.value)} placeholder="Código (si lo tiene)" maxLength={60} />
                  <input className="input w-full" value={descTexto} onChange={e => setDescTexto(e.target.value)} placeholder="Descripción" maxLength={200} />
                </div>
              )}
              {previo && (
                <div className="alert alert-yellow text-sm">
                  <div className="font-semibold flex items-center gap-1"><AlertTriangle size={14} /> Ya se contó aquí: {num(previo.cantidad)}{previo.por ? ` (por ${previo.por}${previo.en ? `, ${hora(previo.en)}` : ''})` : previo.local ? ' (en este celular)' : ''}</div>
                  <div className="flex gap-2 mt-2">
                    <button type="button" className={`btn btn-sm ${modo === 'reemplazar' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setModo('reemplazar')}>Reemplazar: «el total es…»</button>
                    <button type="button" className={`btn btn-sm ${modo === 'sumar' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setModo('sumar')}>Sumar: «hay… más»</button>
                  </div>
                </div>
              )}
              <label className="block">
                <span className="label">Cantidad contada{material ? ` (${material.unidad})` : ''}</span>
                <input ref={cantidadRef} className="input w-full text-2xl font-bold py-3" inputMode="decimal" value={cantidad} onChange={e => setCantidad(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); guardar() } }} placeholder="0" autoComplete="off" />
              </label>
              <button type="button" className="btn btn-primary w-full justify-center py-3 text-base" onClick={guardar} disabled={cantidad.trim() === '' || (!!previo && !modo)}>
                <Check size={18} /> Guardar
              </button>
            </div>
          )}

          {!material && !sinRegistro && (
            <button type="button" className="btn btn-success w-full justify-center py-3" onClick={terminarZona} disabled={terminando}>
              {terminando ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Terminé esta ubicación
            </button>
          )}
        </section>
      )}

      {/* Últimas líneas */}
      {cola.length > 0 && (
        <section className="mt-6">
          <h2 className="text-xs font-bold text-slate-600 mb-1">Lo último que contaste en este celular</h2>
          <ul className="space-y-1">
            {[...cola].reverse().slice(0, 12).map(l => (
              <li key={l.client_id} className="flex items-center gap-2 text-xs bg-white rounded-lg border px-2.5 py-2" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                <span className="flex-1 min-w-0 truncate"><b>{l.ubicacion_codigo}</b> · {l.etiqueta}</span>
                <span className="font-bold">{l.modo === 'sumar' ? '+' : ''}{num(l.cantidad)}</span>
                {l.estado === 'guardada' && <span title={l.aviso} className="text-emerald-700 inline-flex items-center gap-0.5"><CheckCircle2 size={13} />{l.aviso ? '!' : ''}</span>}
                {l.estado === 'pendiente' && <span className="text-amber-700 inline-flex items-center gap-0.5"><CloudOff size={13} /> pendiente</span>}
                {l.estado === 'rechazada' && <span className="text-red-700 inline-flex items-center gap-0.5"><AlertTriangle size={13} /> rechazada</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {puedeReabrir && <p className="mt-4 text-xs text-brand-n500">Como jefe de bodega puedes reabrir ubicaciones terminadas desde la pantalla del conteo.</p>}

      {camara && (
        <Escaner
          titulo={camara === 'ubicacion' ? 'Escanea el QR del estante' : 'Escanea el material'}
          onCerrar={() => setCamara(null)}
          onLectura={t => { setCamara(null); procesar(t) }}
        />
      )}
    </div>
  )
}
