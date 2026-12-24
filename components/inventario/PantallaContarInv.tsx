'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Camera, Check, CheckCircle2, ChevronLeft, CloudOff, ImagePlus, Loader2, MapPin, PackageOpen, PackagePlus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import Escaner from '@/components/conteo/Escaner'
import { leerCodigoEscaneado } from '@/lib/ubicaciones'
import { buscarExacto, buscarTexto, estaVencido, guardarCatalogo, leerCatalogo, type MaterialLigero } from '@/lib/conteo/catalogoLocal'
import { leerCantidad, num } from '@/lib/conteo/formato'
import {
  agregarLinea, contadoLocal, descartarRechazada, enviarPendientes, leerCola, reenviarConModo, reintentarRechazada,
  type Almacen, type LineaCola,
} from '@/lib/conteo/cola'
import { almacenDeInventario } from '@/lib/inventario/cola'
import { nuevoId } from '@/lib/inventario/id'
import { reducirFoto } from '@/lib/inventario/foto'
import type { ItemReconteo, UbicacionContar } from '@/lib/inventario/datos'
import { NOMBRE_ESTADO_ITEM } from '@/lib/inventario/formato'

interface Propuesto { id: number; descripcion: string; unidad: string }
interface Parecido { tipo: 'material' | 'propuesto'; id: number; codigo: string; descripcion: string; unidad: string; estado: string }
interface Previo { cantidad: number; por?: string | null; en?: string | null; local?: boolean }
type EstadoItem = 'bueno' | 'danado' | 'obsoleto'

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }
const hora = (v?: string | null) => v ? new Date(v).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }) : ''

// Pantalla de conteo del celular del Proyecto de inventario. Mismo motor que el conteo suelto (cola local con
// reintentos, catálogo local, cámara/pistola, a ciegas) con estas diferencias:
//   · solo se ven las ubicaciones de TU zona (la base lo exige aunque se manipule la pantalla);
//   · una línea nueva NO pisa en silencio un conteo previo: se elige Sumar o Corregir;
//   · cada línea lleva estado (bueno/dañado/obsoleto), nota y foto opcionales;
//   · una ubicación se puede marcar «vacía».
export default function PantallaContarInv({ proyecto, ubicaciones, puedeReabrir, ronda, reconteo, categorias }: {
  proyecto: { id: number; folio: string; nombre: string; estado: string }
  ubicaciones: UbicacionContar[]
  puedeReabrir: boolean
  ronda: number
  reconteo: ItemReconteo[]
  categorias: { id: number; nombre: string }[]
}) {
  const router = useRouter()
  const abierto = proyecto.estado === 'en_conteo'
  const [almacen, setAlmacen] = useState<Almacen | null>(null)
  const [cola, setCola] = useState<LineaCola[]>([])
  const [catalogo, setCatalogo] = useState<MaterialLigero[]>([])
  const [enLinea, setEnLinea] = useState(true)
  const [enviando, setEnviando] = useState(false)

  const [ubicacionId, setUbicacionId] = useState<number | null>(null)
  const [texto, setTexto] = useState('')
  const [resultados, setResultados] = useState<MaterialLigero[]>([])
  const [buscando, setBuscando] = useState(false)
  const [material, setMaterial] = useState<MaterialLigero | null>(null)
  const [previo, setPrevio] = useState<Previo | null>(null)
  const [modo, setModo] = useState<'reemplazar' | 'sumar' | null>(null)
  const [cantidad, setCantidad] = useState('')
  const [estadoItem, setEstadoItem] = useState<EstadoItem>('bueno')
  const [nota, setNota] = useState('')
  const [fotoPath, setFotoPath] = useState<string | null>(null)
  const [fotoVista, setFotoVista] = useState<string | null>(null)
  const [subiendoFoto, setSubiendoFoto] = useState(false)
  const [propuesto, setPropuesto] = useState<Propuesto | null>(null)
  const [formNuevo, setFormNuevo] = useState(false)
  // Código leído que no existe: se abre un panel para crear el producto o agregar el código a uno que ya existe.
  const [sinCodigo, setSinCodigo] = useState<string | null>(null)
  const [sinCodigoModo, setSinCodigoModo] = useState<'elegir' | 'existente'>('elegir')
  const [vincQ, setVincQ] = useState('')
  const [vinculando, setVinculando] = useState(false)
  // Reconocer el producto por foto (sugiere candidatos del catálogo; la persona elige).
  const [reconociendo, setReconociendo] = useState(false)
  const [vistaFoto, setVistaFoto] = useState<string | null>(null)
  const reconRef = useRef<HTMLInputElement>(null)
  const [npDesc, setNpDesc] = useState('')
  const [npUnidad, setNpUnidad] = useState('un')
  const [npCategoria, setNpCategoria] = useState('')
  const [npMarca, setNpMarca] = useState('')
  const [npCb, setNpCb] = useState('')
  const [parecidos, setParecidos] = useState<Parecido[] | null>(null)
  const [proponiendo, setProponiendo] = useState(false)
  const [idPropuesta, setIdPropuesta] = useState(nuevoId)   // un id por intento: el reintento no duplica el producto
  const [camara, setCamara] = useState<'ubicacion' | 'material' | null>(null)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error' | 'aviso'; texto: string } | null>(null)
  const [trabajando, setTrabajando] = useState(false)
  const entradaRef = useRef<HTMLInputElement>(null)
  const cantidadRef = useRef<HTMLInputElement>(null)

  const ub = ubicaciones.find(u => u.ubicacion_id === ubicacionId) ?? null

  // ── Cola y envío ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const a = almacenDeInventario(window.localStorage)
    setAlmacen(a)
    setCola(leerCola(a, proyecto.id))
    setEnLinea(navigator.onLine)
    // Copia del catálogo (sin stock) para reconocer códigos al instante y sin señal.
    const guardado = leerCatalogo(window.localStorage)
    if (guardado) setCatalogo(guardado.materiales)
    if (estaVencido(guardado) && navigator.onLine) {
      fetch('/api/inventario/catalogo').then(r => r.ok ? r.json() : null).then(j => {
        if (j?.materiales) { guardarCatalogo(window.localStorage, j.materiales); setCatalogo(j.materiales) }
      }).catch(() => { /* sin señal: se usa la copia anterior, si hay */ })
    }
  }, [proyecto.id])

  const enviarUna = useCallback(async (l: LineaCola) => {
    try {
      const res = await fetch(`/api/inventario/${l.sesion_id}/lineas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: l.client_id, ubicacion_id: l.ubicacion_id, material_id: l.material_id, propuesto_id: l.propuesto_id ?? null,
          cantidad: l.cantidad, modo: l.modo, estado: l.estado_item ?? 'bueno', nota: l.nota ?? null, foto_path: l.foto_path ?? null,
        }),
      })
      return { status: res.status, json: await res.json().catch(() => ({})) }
    } catch { return null }   // sin red
  }, [])

  const enviandoRef = useRef(false)
  const sincronizar = useCallback(async () => {
    if (!almacen || enviandoRef.current) return
    if (!leerCola(almacen, proyecto.id).some(l => l.estado === 'pendiente')) return
    enviandoRef.current = true; setEnviando(true)
    try {
      const r = await enviarPendientes(almacen, proyecto.id, enviarUna, setCola)
      if (r.enviadas > 0) router.refresh()
    } finally { enviandoRef.current = false; setEnviando(false); setCola(leerCola(almacen, proyecto.id)) }
  }, [almacen, proyecto.id, enviarUna, router])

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

  // Avisar antes de cerrar o salir de la pestaña si queda algo sin enviar (la cola igual se conserva en el aparato).
  useEffect(() => {
    if (pendientes === 0) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [pendientes])

  // ── Entrada: pistola, cámara o teclado ───────────────────────────────────────
  const avisar = (tipo: 'ok' | 'error' | 'aviso', t: string) => setMensaje({ tipo, texto: t })

  function limpiarMaterial() {
    setMaterial(null); setPropuesto(null); setPrevio(null); setModo(null); setCantidad(''); setResultados([]); setEstadoItem('bueno'); setNota('')
    setSinCodigo(null); setSinCodigoModo('elegir'); setVincQ(''); setVistaFoto(null)
    setFormNuevo(false); setNpDesc(''); setNpUnidad('un'); setNpCategoria(''); setNpMarca(''); setNpCb(''); setParecidos(null); setIdPropuesta(nuevoId())
    setFotoPath(null); setFotoVista(v => { if (v) URL.revokeObjectURL(v); return null })
  }

  function elegirUbicacion(id: number) {
    setUbicacionId(id); limpiarMaterial(); setTexto(''); setMensaje(null)
    setTimeout(() => entradaRef.current?.focus(), 50)
  }

  async function elegirMaterial(m: MaterialLigero) {
    if (ubicacionId == null) return
    if (ronda > 1 && !reconteo.some(r => r.ubicacion_id === ubicacionId && r.material_id === m.id)) {
      avisar('error', `${m.codigo} no está en la lista de reconteo de esta ubicación.`); return
    }
    limpiarMaterial(); setTexto(''); setMensaje(null); setMaterial(m)
    // ¿Ya se contó aquí (en esta ronda)? Primero lo que sabe este aparato (sirve sin señal) y luego lo que dice el servidor.
    const local = contadoLocal((almacen ? leerCola(almacen, proyecto.id) : cola).filter(l => (l.ronda ?? 1) === ronda), ubicacionId, m.id)
    setPrevio(local != null ? { cantidad: local, local: true } : null)
    try {
      const r = await fetch(`/api/inventario/${proyecto.id}/consultar?ubicacion_id=${ubicacionId}&material_id=${m.id}`)
      if (r.ok) {
        const j = await r.json()
        if (j.contado) setPrevio({ cantidad: Number(j.contado.cantidad), por: j.contado.por, en: j.contado.en })
      }
    } catch { /* sin señal: queda lo local */ }
    setTimeout(() => cantidadRef.current?.focus(), 50)
  }

  const enReconteoAqui = (m: MaterialLigero) => ronda <= 1 || (ubicacionId != null && reconteo.some(r => r.ubicacion_id === ubicacionId && r.material_id === m.id))

  // Producto que no está en el catálogo: se abre el formulario (solo en la primera ronda; un reconteo no da de alta nada).
  function abrirNuevo(codigoLeido?: string) {
    if (ronda > 1) { avisar('aviso', 'En un reconteo solo se vuelven a contar los productos de la lista.'); return }
    const desc = texto.trim() && !codigoLeido ? texto.trim() : ''
    limpiarMaterial(); setFormNuevo(true); setNpDesc(desc); setNpCb(codigoLeido ?? ''); setTexto(''); setMensaje(null)
  }

  // Código que ningún material reconoce (ni por código, ni por código de barras, ni vinculado).
  function abrirSinCodigo(codigo: string) {
    if (ronda > 1) { avisar('aviso', `El código ${codigo} no está registrado. En un reconteo solo se vuelven a contar los productos de la lista.`); return }
    limpiarMaterial(); setSinCodigo(codigo); setTexto(''); setMensaje(null)
  }

  // Foto del producto → sugerencias del catálogo. La IA solo propone; se elige a mano. Necesita señal.
  async function reconocer(archivo: File | undefined) {
    if (!archivo || reconociendo) return
    setReconociendo(true); setMensaje(null); setResultados([]); setVistaFoto(null)
    try {
      const blob = await reducirFoto(archivo, 1024, 0.7)
      const imagen = await new Promise<string>((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = () => ko(new Error('lectura')); fr.readAsDataURL(blob) })
      const r = await fetch(`/api/inventario/${proyecto.id}/reconocer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imagen }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar('error', j.error ?? 'No se pudo reconocer la foto.'); return }
      const lista = ((j.sugerencias ?? []) as MaterialLigero[]).filter(enReconteoAqui)
      const v = j.vista ?? {}
      setVistaFoto([v.producto, v.marca, v.referencia, v.medidas].filter(Boolean).join(' · ') || null)
      setResultados(lista)
      avisar('aviso', lista.length ? 'Sugerencias según la foto: revisa y elige el correcto (la IA puede equivocarse).' : 'No encontré nada parecido en el catálogo. Búscalo por nombre o créalo como producto nuevo.')
    } catch { avisar('error', 'Sin señal: el reconocimiento por foto necesita conexión. Busca el producto por nombre.') }
    finally { setReconociendo(false); if (reconRef.current) reconRef.current.value = '' }
  }

  // Agrega el código leído a un material que ya existe y sigue contando ese material.
  async function vincular(m: MaterialLigero) {
    if (!sinCodigo || vinculando) return
    setVinculando(true)
    try {
      const r = await fetch(`/api/inventario/${proyecto.id}/vincular`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ material_id: m.id, codigo: sinCodigo }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar(j.hint === 'existe' ? 'aviso' : 'error', j.error ?? 'No se pudo agregar el código.'); return }
      const codigo = sinCodigo
      await elegirMaterial(m)
      avisar('ok', `Listo: el código ${codigo} ahora es de ${m.codigo}. La próxima vez se reconoce solo.`)
    } catch { avisar('error', 'Sin señal: para agregar un código a un producto hace falta señal. Inténtalo de nuevo.') }
    finally { setVinculando(false) }
  }

  async function buscarParecidos() {
    setParecidos(null)
    try {
      const r = await fetch(`/api/inventario/${proyecto.id}/parecidos?q=${encodeURIComponent(npDesc.trim())}&cb=${encodeURIComponent(npCb.trim())}`)
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar('error', j.error ?? 'No se pudo buscar.'); return }
      setParecidos(j.parecidos ?? [])
    } catch { avisar('error', 'Sin señal para buscar parecidos. Para dar de alta un producto nuevo hace falta señal.') }
  }

  async function proponer() {
    if (proponiendo) return
    if (npDesc.trim().length < 3) { avisar('error', 'Describe el producto (mínimo 3 letras).'); return }
    if (!npUnidad.trim()) { avisar('error', 'Indica la unidad.'); return }
    setProponiendo(true)
    try {
      const r = await fetch(`/api/inventario/${proyecto.id}/propuestos`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: idPropuesta, descripcion: npDesc, unidad: npUnidad, categoria_id: npCategoria || null, marca_ref: npMarca, codigo_barras: npCb, foto_path: fotoPath }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar(j.hint === 'existe' ? 'aviso' : 'error', j.hint === 'existe' ? `${j.error}. Búscalo y cuenta ese material, no uno nuevo.` : (j.error ?? 'No se pudo registrar el producto.')); return }
      const nuevoP = { id: Number(j.propuesto_id), descripcion: npDesc.trim(), unidad: npUnidad.trim() }
      limpiarMaterial()
      setPropuesto(nuevoP)
      avisar(j.duplicado ? 'aviso' : 'ok', j.duplicado ? 'Ya había uno igual propuesto en este inventario: se cuenta ese mismo.' : 'Producto propuesto. El jefe de bodega lo revisará; ahora cuenta cuántos hay.')
      setTimeout(() => cantidadRef.current?.focus(), 50)
    } catch { avisar('error', 'Sin señal: para dar de alta un producto nuevo hace falta señal. Anótalo y vuelve a intentar.') }
    finally { setProponiendo(false) }
  }

  async function contarPropuesto(p: Propuesto) {
    if (ubicacionId == null) return
    limpiarMaterial(); setPropuesto(p); setMensaje(null)
    try {
      const r = await fetch(`/api/inventario/${proyecto.id}/consultar?ubicacion_id=${ubicacionId}&propuesto_id=${p.id}`)
      if (r.ok) { const j = await r.json(); if (j.contado) setPrevio({ cantidad: Number(j.contado.cantidad), por: j.contado.por, en: j.contado.en }) }
    } catch { /* sin señal */ }
    setTimeout(() => cantidadRef.current?.focus(), 50)
  }

  async function buscar(q: string) {
    if (catalogo.length > 0) {
      const lista = buscarTexto(catalogo, q).filter(enReconteoAqui)
      setResultados(lista)
      if (lista.length === 0) avisar('aviso', 'No hay materiales con ese texto en el catálogo.')
      return
    }
    setBuscando(true)
    try {
      const r = await fetch(`/api/inventario/buscar?q=${encodeURIComponent(q)}`)
      const j = await r.json().catch(() => ({}))
      const lista: MaterialLigero[] = j.materiales ?? []
      setResultados(lista)
      if (lista.length === 0) avisar('aviso', 'No hay materiales con ese texto en el catálogo.')
    } catch { avisar('error', 'Sin señal para buscar. Escanea el código o espera a tener señal.') }
    finally { setBuscando(false) }
  }

  async function procesar(bruto: string) {
    const t = bruto.trim()
    if (!t || !abierto) return
    const { tipo, codigo } = leerCodigoEscaneado(t)
    const porCodigo = ubicaciones.find(u => u.codigo.toLowerCase() === codigo.toLowerCase())
    if (tipo === 'ubicacion' || (tipo === null && ubicacionId == null && porCodigo)) {
      if (!porCodigo) { avisar('error', `La ubicación ${codigo} no es de tu zona o no es parte de este inventario.`); return }
      if (porCodigo.terminada) { avisar('aviso', `${porCodigo.codigo} ya está ${porCodigo.vacia ? 'marcada vacía' : 'terminada'}.`); return }
      elegirUbicacion(porCodigo.ubicacion_id); return
    }
    if (ubicacionId == null) { avisar('aviso', 'Primero escanea o elige la ubicación (el estante).'); return }
    const local = buscarExacto(catalogo, codigo)
    if (local) { await elegirMaterial(local); return }
    try {
      const r = await fetch(`/api/inventario/buscar?codigo=${encodeURIComponent(t)}`)
      const j = await r.json().catch(() => ({}))
      if (j.material) { await elegirMaterial(j.material); return }
      if (tipo === null && porCodigo) { if (!porCodigo.terminada) elegirUbicacion(porCodigo.ubicacion_id); return }
    } catch {
      avisar('error', catalogo.length ? `El código ${codigo} no está en la copia del catálogo de este celular y no hay señal para consultarlo.` : 'Sin señal para reconocer el código. Intenta de nuevo o escríbelo.')
      return
    }
    // Parece un código (sin espacios, con dígitos) y nadie lo conoce: panel para crear o agregarlo a un producto existente.
    if (tipo === 'material' || (tipo === null && /^\S{4,60}$/.test(codigo) && /\d/.test(codigo))) { abrirSinCodigo(codigo); return }
    await buscar(t)
  }

  async function subirFoto(archivo: File | undefined) {
    if (!archivo) return
    setSubiendoFoto(true); setMensaje(null)
    try {
      const reducida = await reducirFoto(archivo)
      const fd = new FormData()
      fd.append('foto', new File([reducida], 'foto.jpg', { type: reducida.type || 'image/jpeg' }))
      const r = await fetch(`/api/inventario/${proyecto.id}/foto`, { method: 'POST', body: fd })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar('error', j.error ?? 'No se pudo subir la foto. Puedes guardar sin foto.'); return }
      setFotoPath(j.path); setFotoVista(v => { if (v) URL.revokeObjectURL(v); return URL.createObjectURL(reducida) })
    } catch { avisar('error', 'Sin señal: la foto no se pudo subir. Puedes guardar sin foto.') }
    finally { setSubiendoFoto(false) }
  }

  function guardar() {
    if (!almacen || ubicacionId == null || !ub || (!material && !propuesto) || subiendoFoto) return
    const n = leerCantidad(cantidad)
    if (Number.isNaN(n)) { avisar('error', 'Escribe una cantidad válida (0 o más).'); return }
    if (previo && !modo) { avisar('error', 'Ya se contó aquí: elige «Sumar» o «Corregir».'); return }
    const etiqueta = material ? `${material.codigo} · ${material.descripcion}` : `NUEVO · ${propuesto!.descripcion}`
    const nueva = agregarLinea(almacen, proyecto.id, {
      client_id: nuevoId(), sesion_id: proyecto.id, ubicacion_id: ubicacionId, ubicacion_codigo: ub.codigo,
      material_id: material?.id ?? null, propuesto_id: propuesto?.id ?? null, etiqueta, cantidad: n, modo: previo ? modo! : 'nuevo',
      estado_item: estadoItem, nota: nota.trim() || null, foto_path: fotoPath, ronda,
    })
    setCola(nueva)
    avisar('ok', `Guardado en este celular: ${etiqueta} × ${num(n)}`)
    limpiarMaterial(); setTexto('')
    setTimeout(() => entradaRef.current?.focus(), 50)
    sincronizar()
  }

  async function estadoUbicacion(accion: 'terminar' | 'vacia' | 'reabrir', u: UbicacionContar) {
    if (pendientes > 0 && (accion === 'terminar' || accion === 'vacia')) { avisar('aviso', `Hay ${pendientes} línea(s) por enviar. Espera a que se guarden antes de cerrar la ubicación.`); return }
    const pregunta = accion === 'terminar' ? `¿Terminaste de contar ${u.codigo}? Después solo el jefe de bodega puede reabrirla.`
      : accion === 'vacia' ? `¿${u.codigo} está vacía? Queda revisada; si el sistema decía que había stock, el jefe lo revisa después.`
      : `¿Reabrir ${u.codigo} para seguir contando?`
    if (!window.confirm(pregunta)) return
    setTrabajando(true)
    try {
      const r = await fetch(`/api/inventario/${proyecto.id}/ubicacion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ubicacion_id: u.ubicacion_id, accion }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { avisar('error', j.error ?? 'No se pudo completar la acción.'); return }
      setUbicacionId(null); limpiarMaterial()
      avisar('ok', accion === 'terminar' ? `${u.codigo} terminada.` : accion === 'vacia' ? `${u.codigo} marcada como vacía.` : `${u.codigo} reabierta.`)
      router.refresh()
    } catch { avisar('error', 'Sin señal. Inténtalo de nuevo cuando vuelva.') }
    finally { setTrabajando(false) }
  }

  // Reconteo: lo que falta recontar en esta ubicación (no contado ya en este celular).
  const porRecontar = useMemo(() => {
    if (ronda <= 1 || ubicacionId == null) return []
    return reconteo.filter(x => x.ubicacion_id === ubicacionId && !x.hecho
      && !cola.some(l => l.ubicacion_id === x.ubicacion_id && l.material_id === x.material_id && l.estado !== 'rechazada' && (l.ronda ?? 1) === ronda))
  }, [reconteo, cola, ubicacionId, ronda])

  // ¿Se contó algo en esta ubicación? (servidor + lo que hay en este celular). Sin nada, se puede marcar «vacía».
  const hechasAqui = useMemo(
    () => ub && (ub.contados > 0 || cola.some(l => l.ubicacion_id === ub.ubicacion_id && l.estado !== 'rechazada')) ? 1 : 0,
    [cola, ub],
  )

  const campoFoto = (
    <div>
      {fotoVista
        ? <div className="flex items-center gap-2"><img src={fotoVista} alt="Foto del producto" className="w-16 h-16 rounded-lg object-cover border" style={BORDE} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setFotoPath(null); setFotoVista(v => { if (v) URL.revokeObjectURL(v); return null }) }}><Trash2 size={13} /> Quitar foto</button></div>
        : <label className="btn btn-sm btn-outline cursor-pointer inline-flex">
            {subiendoFoto ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />} {subiendoFoto ? 'Subiendo…' : 'Agregar foto (opcional)'}
            <input type="file" accept="image/*" capture="environment" className="hidden" disabled={subiendoFoto} onChange={e => { subirFoto(e.target.files?.[0]); e.target.value = '' }} />
          </label>}
    </div>
  )

  // ── Presentación ─────────────────────────────────────────────────────────────
  const estadoGuardado = pendientes > 0
    ? <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 rounded-full px-2.5 py-1 text-xs font-semibold">{enviando ? <Loader2 size={13} className="animate-spin" /> : <CloudOff size={13} />} {pendientes} por enviar{!enLinea ? ' · sin señal' : ''} (se reintenta solo)</span>
    : <span className="inline-flex items-center gap-1 text-emerald-800 bg-emerald-50 rounded-full px-2.5 py-1 text-xs font-semibold"><CheckCircle2 size={13} /> Todo guardado</span>

  return (
    <div className="p-4 w-full max-w-xl mx-auto">
      <div className="flex items-center gap-2 mb-3">
        <Link href={`/inventario/${proyecto.id}`} className="btn-icon" aria-label="Volver al inventario"
          onClick={e => { if (pendientes > 0 && !window.confirm(`Hay ${pendientes} línea(s) sin enviar. Quedan guardadas en este celular y se envían al volver, pero conviene esperar. ¿Salir igual?`)) e.preventDefault() }}><ChevronLeft size={18} /></Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-bold text-slate-800 leading-tight truncate">{proyecto.nombre}</h1>
          <p className="text-xs text-brand-n500">{proyecto.folio} · conteo a ciegas</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">{estadoGuardado}</div>

      {abierto && ronda > 1 && <div className="alert alert-yellow text-sm mb-3">RECONTEO (ronda {ronda}): vuelve a contar solo lo de la lista, con cuidado. Si puedes, que lo cuente otra persona.</div>}
      {!abierto && <div className="alert alert-yellow text-sm mb-3">Este inventario está «{proyecto.estado.replace('_', ' ')}»: ya no recibe líneas.</div>}

      {rechazadas.length > 0 && (
        <div className="alert alert-red text-sm mb-3 space-y-2">
          <div className="font-semibold flex items-center gap-1"><AlertTriangle size={14} /> {rechazadas.length} línea(s) que el servidor no aceptó</div>
          {rechazadas.map(l => (
            <div key={l.client_id} className="bg-white/60 rounded-lg p-2">
              <div className="text-xs font-semibold">{l.ubicacion_codigo} · {l.etiqueta} × {num(l.cantidad)}</div>
              <div className="text-xs mb-1">{l.error}</div>
              <div className="flex flex-wrap gap-2">
                {l.hint === 'ya_contado' ? (
                  <>
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => { if (almacen) { setCola(reenviarConModo(almacen, proyecto.id, l.client_id, 'sumar')); sincronizar() } }}>Sumar a lo ya contado</button>
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => { if (almacen) { setCola(reenviarConModo(almacen, proyecto.id, l.client_id, 'reemplazar')); sincronizar() } }}>Corregir: «el total es {num(l.cantidad)}»</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => { if (almacen) { setCola(reintentarRechazada(almacen, proyecto.id, l.client_id)); sincronizar() } }}><RotateCcw size={12} /> Reintentar</button>
                )}
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { if (almacen && window.confirm('¿Descartar esta línea? Se pierde lo que contaste en ella.')) setCola(descartarRechazada(almacen, proyecto.id, l.client_id)) }}><Trash2 size={12} /> Descartar</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {mensaje && <div className={`alert text-sm mb-3 ${mensaje.tipo === 'ok' ? 'alert-green' : mensaje.tipo === 'error' ? 'alert-red' : 'alert-yellow'}`} role="status">{mensaje.texto}</div>}

      {/* 1. Ubicación */}
      {ubicacionId == null && abierto && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-700">1. ¿En qué ubicación estás?</h2>
          <button type="button" className="btn btn-primary w-full justify-center py-3" onClick={() => setCamara('ubicacion')}><Camera size={18} /> Escanear QR del estante</button>
          <form onSubmit={e => { e.preventDefault(); procesar(texto); setTexto('') }} className="flex gap-2">
            <input ref={entradaRef} className="input flex-1" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Código del estante (pistola o a mano)" autoCapitalize="characters" autoComplete="off" />
            <button className="btn btn-outline" type="submit">Ir</button>
          </form>
          <div className="space-y-2">
            {ubicaciones.length === 0 && <p className="text-sm text-brand-n500">No tienes ubicaciones asignadas en este inventario. Pídele al jefe de bodega que te asigne una zona.</p>}
            {ronda > 1 && <p className="text-xs text-amber-800">RECONTEO (ronda {ronda}): solo aparecen las ubicaciones con productos por recontar.</p>}
            {ubicaciones.filter(u => ronda <= 1 || reconteo.some(r => r.ubicacion_id === u.ubicacion_id)).map(u => (
              <div key={u.ubicacion_id} className={`rounded-xl border p-3 flex items-center gap-3 ${u.terminada ? 'bg-slate-50' : 'bg-white'}`} style={BORDE}>
                <button type="button" disabled={u.terminada} onClick={() => elegirUbicacion(u.ubicacion_id)} className="flex-1 min-w-0 flex items-center gap-3 text-left disabled:opacity-70">
                  <MapPin size={18} className={u.terminada ? 'text-emerald-700' : 'text-slate-600'} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-slate-800 text-sm">{u.codigo}{u.nombre ? ` · ${u.nombre}` : ''}</span>
                    <span className="block text-xs text-brand-n500">{u.zona} · {u.vacia ? 'Vacía' : u.terminada ? 'Terminada' : ronda > 1 ? `${reconteo.filter(r => r.ubicacion_id === u.ubicacion_id && !r.hecho).length} por recontar` : `${u.contados} materiales contados`}</span>
                  </span>
                  {u.terminada && <Check size={16} className="text-emerald-700" />}
                </button>
                {u.terminada && puedeReabrir && <button type="button" className="btn btn-sm btn-outline" disabled={trabajando} onClick={() => estadoUbicacion('reabrir', u)}>Reabrir</button>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 2. Material */}
      {ubicacionId != null && ub && abierto && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 rounded-xl p-3 bg-slate-50 border" style={BORDE}>
            <MapPin size={18} className="text-slate-700" />
            <div className="flex-1 min-w-0">
              <div className="text-xs text-brand-n500">Contando en · {ub.zona}</div>
              <div className="font-bold text-slate-800 text-sm truncate">{ub.codigo}{ub.nombre ? ` · ${ub.nombre}` : ''}</div>
            </div>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => { setUbicacionId(null); limpiarMaterial(); setMensaje(null) }}>Cambiar</button>
          </div>

          {formNuevo && (
            <div className="rounded-xl border p-3 space-y-3 bg-white" style={BORDE}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800 flex items-center gap-1.5"><PackagePlus size={15} /> Producto que no está en el catálogo</span>
                <button type="button" className="btn-icon" aria-label="Cancelar" onClick={limpiarMaterial}><X size={16} /></button>
              </div>
              <p className="text-xs text-brand-n500">Primero comprueba que no exista ya con otro nombre. El producto NO entra al catálogo: el jefe de bodega lo revisa y decide.</p>
              <label className="block"><span className="label">Descripción</span>
                <input className="input w-full" value={npDesc} maxLength={200} onChange={e => { setNpDesc(e.target.value); setParecidos(null) }} placeholder="Ej. Prensaestopa PG-21 negro" /></label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className="label">Unidad</span>
                  <input className="input w-full" value={npUnidad} maxLength={10} onChange={e => setNpUnidad(e.target.value)} placeholder="un, m, caja" /></label>
                <label className="block"><span className="label">Categoría</span>
                  <select className="input w-full" value={npCategoria} onChange={e => setNpCategoria(e.target.value)}>
                    <option value="">No sé</option>
                    {categorias.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select></label>
              </div>
              <label className="block"><span className="label">Marca / referencia (opcional)</span>
                <input className="input w-full" value={npMarca} maxLength={120} onChange={e => setNpMarca(e.target.value)} /></label>
              <label className="block"><span className="label">Código de barras o etiqueta (opcional)</span>
                <input className="input w-full" value={npCb} maxLength={60} onChange={e => { setNpCb(e.target.value); setParecidos(null) }} /></label>
              {campoFoto}

              <button type="button" className="btn btn-outline w-full justify-center" disabled={npDesc.trim().length < 2 && !npCb.trim()} onClick={buscarParecidos}><Search size={15} /> Buscar parecidos</button>
              {parecidos && (
                parecidos.length === 0
                  ? <p className="text-sm text-emerald-800">No se encontró nada parecido.</p>
                  : <ul className="rounded-xl border divide-y bg-white" style={BORDE}>
                      {parecidos.map(x => (
                        <li key={`${x.tipo}-${x.id}`} className="p-2.5 text-sm flex items-center gap-2">
                          <span className="flex-1 min-w-0"><b>{x.tipo === 'propuesto' ? 'Ya propuesto' : x.codigo}</b> · {x.descripcion} <span className="text-brand-n500">({x.unidad})</span></span>
                          <button type="button" className="btn btn-sm btn-outline"
                            onClick={() => x.tipo === 'material' ? elegirMaterial({ id: x.id, codigo: x.codigo, descripcion: x.descripcion, unidad: x.unidad }) : contarPropuesto({ id: x.id, descripcion: x.descripcion, unidad: x.unidad })}>Es este</button>
                        </li>
                      ))}
                    </ul>
              )}
              <button type="button" className="btn btn-primary w-full justify-center py-3" disabled={proponiendo || subiendoFoto || parecidos == null} onClick={proponer}>
                {proponiendo ? <Loader2 size={16} className="animate-spin" /> : <PackagePlus size={16} />} {parecidos == null ? 'Busca parecidos primero' : parecidos.length > 0 ? 'Ninguno es: registrar como nuevo' : 'Registrar como producto nuevo'}
              </button>
            </div>
          )}

          <input ref={reconRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => reconocer(e.target.files?.[0])} />

          {sinCodigo && !material && !propuesto && !formNuevo && (
            <div className="rounded-xl border p-3 space-y-3 bg-amber-50" style={BORDE} role="dialog" aria-label="Código no registrado">
              <div className="flex items-start gap-2">
                <AlertTriangle size={18} className="text-amber-700 mt-0.5 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-slate-800">Código no registrado</div>
                  <div className="text-sm break-all"><b>{sinCodigo}</b> no pertenece a ningún material. ¿Qué es?</div>
                </div>
                <button type="button" className="btn-icon" aria-label="Cancelar" onClick={limpiarMaterial}><X size={16} /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn btn-primary justify-center" onClick={() => abrirNuevo(sinCodigo)}><PackagePlus size={15} /> Es un producto nuevo</button>
                <button type="button" className={`btn justify-center ${sinCodigoModo === 'existente' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setSinCodigoModo('existente')}><Search size={15} /> Ya existe: agregar código</button>
              </div>
              <button type="button" className="btn btn-outline w-full justify-center" disabled={reconociendo} onClick={() => { setSinCodigoModo('existente'); reconRef.current?.click() }}>
                {reconociendo ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} Reconocer con foto
              </button>
              {sinCodigoModo === 'existente' && (
                <div className="space-y-2">
                  {vistaFoto && <p className="text-xs text-slate-700">La foto parece: <b>{vistaFoto}</b></p>}
                  <form onSubmit={e => { e.preventDefault(); if (vincQ.trim().length >= 2) buscar(vincQ.trim()) }} className="flex gap-2">
                    <input className="input flex-1" value={vincQ} onChange={e => setVincQ(e.target.value)} placeholder="Busca el producto por nombre o código" autoComplete="off" autoFocus />
                    <button className="btn btn-outline" type="submit" aria-label="Buscar"><Search size={16} /></button>
                  </form>
                  {buscando && <p className="text-xs text-brand-n500 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Buscando…</p>}
                  {resultados.length > 0 && (
                    <ul className="rounded-xl border divide-y bg-white" style={BORDE}>
                      {resultados.map(m => (
                        <li key={m.id} className="p-2.5 text-sm flex items-center gap-2">
                          <span className="flex-1 min-w-0"><b>{m.codigo}</b> · {m.descripcion} <span className="text-brand-n500">({m.unidad})</span></span>
                          <button type="button" className="btn btn-sm btn-outline" disabled={vinculando} onClick={() => vincular(m)}>{vinculando ? <Loader2 size={13} className="animate-spin" /> : 'Es este'}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-xs text-brand-n500">Al elegirlo, este código queda guardado en ese producto y queda anotado en la bitácora del inventario.</p>
                </div>
              )}
            </div>
          )}

          {!material && !propuesto && !formNuevo && !sinCodigo && (
            <>
              <h2 className="text-sm font-bold text-slate-700">2. Escanea el material o búscalo</h2>
              <button type="button" className="btn btn-primary w-full justify-center py-3" onClick={() => setCamara('material')}><Camera size={18} /> Escanear con la cámara</button>
              <form onSubmit={e => { e.preventDefault(); procesar(texto); setTexto('') }} className="flex gap-2">
                <input ref={entradaRef} className="input flex-1" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Pistola, código o nombre del material" autoComplete="off" autoFocus />
                <button className="btn btn-outline" type="submit" aria-label="Buscar"><Search size={16} /></button>
              </form>
              <button type="button" className="btn btn-outline w-full justify-center" disabled={reconociendo} onClick={() => reconRef.current?.click()}>
                {reconociendo ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} Reconocer con foto
              </button>
              {vistaFoto && <p className="text-xs text-slate-700">La foto parece: <b>{vistaFoto}</b></p>}
              {buscando && <p className="text-xs text-brand-n500 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Buscando…</p>}
              {resultados.length > 0 && (
                <ul className="rounded-xl border divide-y bg-white" style={BORDE}>
                  {resultados.map(m => (
                    <li key={m.id}><button type="button" className="w-full text-left p-3 text-sm" onClick={() => elegirMaterial(m)}><span className="font-semibold text-slate-800">{m.codigo}</span> · {m.descripcion} <span className="text-brand-n500">({m.unidad})</span></button></li>
                  ))}
                </ul>
              )}
              {ronda === 1 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => abrirNuevo()}><PackagePlus size={14} /> No está en el catálogo / producto nuevo</button>
              )}
              {porRecontar.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-600 mb-1">Por recontar aquí ({porRecontar.length})</h3>
                  <ul className="rounded-xl border divide-y bg-white" style={BORDE}>
                    {porRecontar.map(x => (
                      <li key={x.material_id}><button type="button" className="w-full text-left p-3 text-sm" onClick={() => elegirMaterial({ id: x.material_id, codigo: x.codigo, descripcion: x.descripcion, unidad: x.unidad })}><b>{x.codigo}</b> · {x.descripcion}</button></li>
                    ))}
                  </ul>
                </div>
              )}
              {hechasAqui === 0 && (
                <button type="button" className="btn btn-outline w-full justify-center" disabled={trabajando} onClick={() => estadoUbicacion('vacia', ub)}><PackageOpen size={16} /> Esta ubicación está vacía</button>
              )}
              <button type="button" className="btn btn-success w-full justify-center py-3" disabled={trabajando || hechasAqui === 0} onClick={() => estadoUbicacion('terminar', ub)}>
                {trabajando ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Terminé esta ubicación
              </button>
            </>
          )}

          {(material || propuesto) && (
            <div className="rounded-xl border p-3 space-y-3 bg-white" style={BORDE}>
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-slate-800 text-sm">{material ? material.codigo : 'PRODUCTO NUEVO (por revisar)'}</div>
                  <div className="text-sm text-slate-700">{material ? material.descripcion : propuesto!.descripcion}</div>
                  <div className="text-xs text-brand-n500">Unidad: {material ? material.unidad : propuesto!.unidad}</div>
                </div>
                <button type="button" className="btn-icon" aria-label="Elegir otro" onClick={limpiarMaterial}><X size={16} /></button>
              </div>

              {previo && (
                <div className="alert alert-yellow text-sm">
                  <div className="font-semibold flex items-center gap-1"><AlertTriangle size={14} /> Ya se contó aquí: {num(previo.cantidad)}{previo.por ? ` (por ${previo.por}${previo.en ? `, ${hora(previo.en)}` : ''})` : previo.local ? ' (en este celular)' : ''}</div>
                  <div className="flex gap-2 mt-2">
                    <button type="button" className={`btn btn-sm ${modo === 'sumar' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setModo('sumar')}>Sumar: «hay… más»</button>
                    <button type="button" className={`btn btn-sm ${modo === 'reemplazar' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setModo('reemplazar')}>Corregir: «el total es…»</button>
                  </div>
                </div>
              )}

              <label className="block">
                <span className="label">Cantidad contada ({material ? material.unidad : propuesto!.unidad})</span>
                <input ref={cantidadRef} className="input w-full text-2xl font-bold py-3" inputMode="decimal" value={cantidad} onChange={e => setCantidad(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); guardar() } }} placeholder="0" autoComplete="off" />
              </label>

              <div>
                <span className="label">Estado</span>
                <div className="grid grid-cols-3 gap-2">
                  {(['bueno', 'danado', 'obsoleto'] as const).map(e => (
                    <button key={e} type="button" onClick={() => setEstadoItem(e)} aria-pressed={estadoItem === e}
                      className={`btn btn-sm justify-center ${estadoItem === e ? 'btn-primary' : 'btn-outline'}`}>{NOMBRE_ESTADO_ITEM[e]}</button>
                  ))}
                </div>
                {estadoItem !== 'bueno' && <p className="text-xs text-brand-n500 mt-1">Se suma al total contado; queda marcado para que el jefe lo revise.</p>}
              </div>

              <label className="block"><span className="label">Nota (opcional)</span>
                <input className="input w-full" value={nota} maxLength={300} onChange={e => setNota(e.target.value)} placeholder="Ej. caja abierta, sin etiqueta" /></label>

              {campoFoto}

              <button type="button" className="btn btn-primary w-full justify-center py-3 text-base" onClick={guardar} disabled={cantidad.trim() === '' || (!!previo && !modo) || subiendoFoto}>
                <Check size={18} /> Guardar
              </button>
            </div>
          )}
        </section>
      )}

      {/* Últimas líneas */}
      {cola.length > 0 && (
        <section className="mt-6">
          <h2 className="text-xs font-bold text-slate-600 mb-1">Lo último que contaste en este celular</h2>
          <ul className="space-y-1">
            {[...cola].reverse().slice(0, 12).map(l => (
              <li key={l.client_id} className="flex items-center gap-2 text-xs bg-white rounded-lg border px-2.5 py-2" style={BORDE}>
                <span className="flex-1 min-w-0 truncate"><b>{l.ubicacion_codigo}</b> · {l.etiqueta}{l.estado_item && l.estado_item !== 'bueno' ? ` · ${NOMBRE_ESTADO_ITEM[l.estado_item]}` : ''}</span>
                <span className="font-bold">{l.modo === 'sumar' ? '+' : ''}{num(l.cantidad)}</span>
                {l.estado === 'guardada' && <span title={l.aviso} className="text-emerald-700 inline-flex items-center gap-0.5"><CheckCircle2 size={13} />{l.aviso ? '!' : ''}</span>}
                {l.estado === 'pendiente' && <span className="text-amber-700 inline-flex items-center gap-0.5"><CloudOff size={13} /> pendiente</span>}
                {l.estado === 'rechazada' && <span className="text-red-700 inline-flex items-center gap-0.5"><AlertTriangle size={13} /> rechazada</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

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
