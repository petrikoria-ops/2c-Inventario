'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Printer, Pencil, Check, X, EyeOff, Eye, Truck } from 'lucide-react'
import { NOMBRE_TIPO_LUGAR, TIPOS_LUGAR, normalizarCodigo, codigoValido, parsearListaUbicaciones, type TipoLugar } from '@/lib/ubicaciones'

interface Lugar { id: number; nombre: string; tipo: TipoLugar; activo: boolean }
interface Ubicacion { id: number; lugar_id: number; codigo: string; nombre: string | null; zona: string | null; activo: boolean }

async function llamar(url: string, metodo: string, cuerpo: unknown): Promise<{ ok: boolean; json: any }> {
  try {
    const res = await fetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    return { ok: res.ok, json: await res.json().catch(() => ({})) }
  } catch {
    return { ok: false, json: { error: 'Sin conexión. Revisa tu señal e inténtalo de nuevo.' } }
  }
}

export default function GestorUbicaciones({ lugares, ubicaciones, puedeGestionar }: { lugares: Lugar[]; ubicaciones: Ubicacion[]; puedeGestionar: boolean }) {
  const router = useRouter()
  const [lugarId, setLugarId] = useState<number>(lugares.find(l => l.activo)?.id ?? 0)
  const [verInactivas, setVerInactivas] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [nombre, setNombre] = useState('')
  const [lista, setLista] = useState('')
  const [modoLista, setModoLista] = useState(false)
  const [nuevoLugar, setNuevoLugar] = useState('')
  const [tipoLugar, setTipoLugar] = useState<TipoLugar>('vehiculo')
  const [editando, setEditando] = useState<number | null>(null)
  const [textoEdicion, setTextoEdicion] = useState('')
  const [seleccion, setSeleccion] = useState<Set<number>>(new Set())
  const [ocupado, setOcupado] = useState(false)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)

  const delLugar = useMemo(() => ubicaciones.filter(u => u.lugar_id === lugarId && (verInactivas || u.activo)), [ubicaciones, lugarId, verInactivas])
  const lugar = lugares.find(l => l.id === lugarId)

  const aviso = (tipo: 'ok' | 'error', texto: string) => setMensaje({ tipo, texto })
  const refrescar = () => router.refresh()

  async function crear() {
    if (ocupado || !lugarId) return
    setMensaje(null)
    if (modoLista) {
      const { validas, errores } = parsearListaUbicaciones(lista)
      if (errores.length) return aviso('error', errores.slice(0, 3).join(' '))
      if (!validas.length) return aviso('error', 'Escribe al menos una ubicación.')
    } else if (!codigoValido(normalizarCodigo(codigo))) {
      return aviso('error', 'Código no válido: usa letras, números y guiones (hasta 30), ej. A-02-03.')
    }
    setOcupado(true)
    const { ok, json } = await llamar('/api/ubicaciones', 'POST', modoLista ? { lugar_id: lugarId, lista } : { lugar_id: lugarId, codigo, nombre })
    setOcupado(false)
    if (!ok) return aviso('error', json.error ?? 'No se pudo crear.')
    aviso('ok', json.creadas === 1 ? 'Ubicación creada.' : `${json.creadas} ubicaciones creadas.`)
    setCodigo(''); setNombre(''); setLista('')
    refrescar()
  }

  async function guardarNombre(id: number) {
    setOcupado(true)
    const { ok, json } = await llamar(`/api/ubicaciones/${id}`, 'PATCH', { nombre: textoEdicion })
    setOcupado(false)
    if (!ok) return aviso('error', json.error ?? 'No se pudo guardar el nombre.')
    setEditando(null); aviso('ok', 'Nombre guardado.'); refrescar()
  }

  async function cambiarActivo(u: Ubicacion) {
    setOcupado(true)
    const { ok, json } = await llamar(`/api/ubicaciones/${u.id}`, 'PATCH', { activo: !u.activo })
    setOcupado(false)
    if (!ok) return aviso('error', json.error ?? 'No se pudo cambiar.')
    refrescar()
  }

  async function agregarLugar() {
    if (ocupado) return
    setOcupado(true)
    const { ok, json } = await llamar('/api/lugares', 'POST', { nombre: nuevoLugar, tipo: tipoLugar })
    setOcupado(false)
    if (!ok) return aviso('error', json.error ?? 'No se pudo agregar el lugar.')
    setNuevoLugar(''); setLugarId(json.id); aviso('ok', `«${json.nombre}» agregado.`); refrescar()
  }

  const alternar = (id: number) => setSeleccion(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const ids = Array.from(seleccion).join(',')

  return (
    <div className="space-y-4">
      {mensaje && <div role="status" className={`alert ${mensaje.tipo === 'ok' ? 'alert-green' : 'alert-red'} text-sm`}>{mensaje.texto}</div>}

      {/* Lugares */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lugares">
        {lugares.filter(l => l.activo).map(l => (
          <button key={l.id} type="button" role="tab" aria-selected={l.id === lugarId} onClick={() => { setLugarId(l.id); setSeleccion(new Set()) }}
            className={`px-3 py-1.5 rounded-lg border text-sm flex items-center gap-1.5 ${l.id === lugarId ? 'bg-brand-carbon text-white border-brand-carbon' : 'bg-white text-slate-700 border-brand-border hover:bg-brand-n50'}`}>
            {l.tipo === 'vehiculo' && <Truck size={13} />} {l.nombre}
            <span className="text-[11px] opacity-70">{ubicaciones.filter(u => u.lugar_id === l.id && u.activo).length}</span>
          </button>
        ))}
      </div>

      {puedeGestionar && (
        <details className="panel">
          <summary className="panel-header cursor-pointer"><h2>Agregar un vehículo u otro lugar</h2></summary>
          <div className="p-4 flex flex-wrap gap-2 items-end">
            <label className="text-xs text-brand-n500">Nombre
              <input className="input block mt-1 w-56" value={nuevoLugar} onChange={e => setNuevoLugar(e.target.value)} placeholder="Ej. Camioneta KJ-12-34" maxLength={60} />
            </label>
            <label className="text-xs text-brand-n500">Tipo
              <select className="input block mt-1" value={tipoLugar} onChange={e => setTipoLugar(e.target.value as TipoLugar)}>
                {TIPOS_LUGAR.map(t => <option key={t} value={t}>{NOMBRE_TIPO_LUGAR[t]}</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-secondary btn-sm" disabled={ocupado || nuevoLugar.trim().length < 2} onClick={agregarLugar}>Agregar lugar</button>
          </div>
        </details>
      )}

      {lugar && (
        <div className="panel">
          <div className="panel-header flex items-center justify-between gap-2">
            <h2>{lugar.nombre}</h2>
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setVerInactivas(v => !v)}>
                {verInactivas ? <EyeOff size={13} /> : <Eye size={13} />} {verInactivas ? 'Ocultar inactivas' : 'Ver inactivas'}
              </button>
              <Link
                href={`/etiquetas/qr?${ids ? `u=${ids}` : `lugar=${lugar.id}`}`}
                className="btn btn-primary btn-sm"
              ><Printer size={13} /> Rotular {ids ? `(${seleccion.size})` : 'todas'}</Link>
            </div>
          </div>

          {puedeGestionar && (
            <div className="p-4 border-b border-brand-n100 space-y-2">
              {!modoLista ? (
                <div className="flex flex-wrap gap-2 items-end">
                  <label className="text-xs text-brand-n500">Código (el del rótulo del estante)
                    <input className="input block mt-1 w-40 uppercase" value={codigo} onChange={e => setCodigo(e.target.value)} placeholder="A-02-03" maxLength={30} />
                  </label>
                  <label className="text-xs text-brand-n500 flex-1 min-w-[180px]">Nombre (opcional)
                    <input className="input block mt-1 w-full" value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Ej. Cables 2,5 mm" maxLength={80} />
                  </label>
                  <button type="button" className="btn btn-primary btn-sm" disabled={ocupado || !codigo.trim()} onClick={crear}><Plus size={13} /> Agregar</button>
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-xs text-brand-n500 block">Una por línea: <code>CÓDIGO</code> o <code>CÓDIGO ; nombre</code>
                    <textarea className="input block mt-1 w-full font-mono text-xs" rows={6} value={lista} onChange={e => setLista(e.target.value)} placeholder={'A-01-01 ; Tornillería\nA-01-02 ; Fijaciones\nA-01-03'} />
                  </label>
                  <button type="button" className="btn btn-primary btn-sm" disabled={ocupado || !lista.trim()} onClick={crear}><Plus size={13} /> Crear todas</button>
                </div>
              )}
              <button type="button" className="text-xs underline text-brand-n500" onClick={() => setModoLista(m => !m)}>
                {modoLista ? 'Agregar de a una' : 'Pegar varias a la vez'}
              </button>
              <p className="text-xs text-brand-n500">El código es fijo: después solo se puede cambiar el nombre. Si te equivocas, desactiva la ubicación y crea otra.</p>
            </div>
          )}

          {delLugar.length === 0 ? (
            <p className="p-4 text-sm text-brand-n500">Aún no hay ubicaciones en este lugar{puedeGestionar ? '. Agrega la primera arriba.' : '.'}</p>
          ) : (
            <ul className="divide-y divide-brand-n100">
              {delLugar.map(u => (
                <li key={u.id} className={`flex items-center gap-3 px-4 py-2.5 ${u.activo ? '' : 'opacity-60'}`}>
                  <input type="checkbox" aria-label={`Seleccionar ${u.codigo}`} checked={seleccion.has(u.id)} onChange={() => alternar(u.id)} className="w-4 h-4 accent-slate-700" />
                  <span className="font-mono font-semibold text-sm text-slate-800 w-28 flex-shrink-0">{u.codigo}</span>
                  <div className="flex-1 min-w-0">
                    {editando === u.id ? (
                      <div className="flex gap-1.5">
                        <input autoFocus className="input flex-1 py-1" value={textoEdicion} maxLength={80} onChange={e => setTextoEdicion(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') guardarNombre(u.id); if (e.key === 'Escape') setEditando(null) }} />
                        <button type="button" aria-label="Guardar nombre" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => guardarNombre(u.id)}><Check size={14} /></button>
                        <button type="button" aria-label="Cancelar" className="btn btn-ghost btn-sm" onClick={() => setEditando(null)}><X size={14} /></button>
                      </div>
                    ) : (
                      <span className={`text-sm ${u.nombre ? 'text-slate-700' : 'text-brand-n500 italic'}`}>{u.nombre ?? 'Sin nombre'}</span>
                    )}
                  </div>
                  {puedeGestionar && editando !== u.id && (
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button type="button" aria-label={`Poner nombre a ${u.codigo}`} className="btn btn-ghost btn-sm" onClick={() => { setEditando(u.id); setTextoEdicion(u.nombre ?? '') }}><Pencil size={13} /></button>
                      <button type="button" className="btn btn-ghost btn-sm text-xs" disabled={ocupado} onClick={() => cambiarActivo(u)}>{u.activo ? 'Desactivar' : 'Activar'}</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!puedeGestionar && <p className="text-xs text-brand-n500">Solo el Encargado de bodega (o quien lo apoya) agrega y renombra ubicaciones. Tú puedes consultarlas y rotularlas.</p>}
    </div>
  )
}
