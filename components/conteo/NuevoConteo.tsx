'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Loader2 } from 'lucide-react'

interface Lugar { id: number; nombre: string }
interface Ubi { id: number; lugar_id: number; codigo: string; nombre: string | null }
interface Persona { id: string; nombre: string; puesto: string }

export default function NuevoConteo({ lugares, ubicaciones, personas }: { lugares: Lugar[]; ubicaciones: Ubi[]; personas: Persona[] }) {
  const router = useRouter()
  const [abierto, setAbierto] = useState(false)
  const [nombre, setNombre] = useState('')
  const [lugarId, setLugarId] = useState<number>(lugares[0]?.id ?? 0)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [asig, setAsig] = useState<Set<string>>(new Set())
  const [general, setGeneral] = useState(false)
  const [filtro, setFiltro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const delLugar = useMemo(() => ubicaciones.filter(u => u.lugar_id === lugarId), [ubicaciones, lugarId])
  const personasVis = useMemo(() => personas.filter(p => !filtro || p.nombre.toLowerCase().includes(filtro.toLowerCase())), [personas, filtro])

  const alternar = <T,>(set: Set<T>, v: T, fijar: (s: Set<T>) => void) => { const n = new Set(set); n.has(v) ? n.delete(v) : n.add(v); fijar(n) }

  async function crear() {
    if (ocupado) return
    setError(null)
    if (nombre.trim().length < 2) { setError('Ponle un nombre al conteo (ej. «Inventario general bodega»).'); return }
    if (sel.size === 0) { setError('Elige al menos una ubicación a contar.'); return }
    setOcupado(true)
    try {
      const res = await fetch('/api/conteo', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre, lugar_id: lugarId, ubicaciones: Array.from(sel), asignados: Array.from(asig), general }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setError(j.error ?? 'No se pudo crear el conteo.'); return }
      router.push(`/conteo/${j.id}`)
      router.refresh()
    } catch { setError('Sin conexión. Inténtalo de nuevo.') }
    finally { setOcupado(false) }
  }

  if (!abierto) {
    return <button type="button" className="btn btn-primary" onClick={() => setAbierto(true)}><Plus size={16} /> Nuevo conteo</button>
  }

  return (
    <div className="rounded-2xl border bg-white p-4 space-y-4 mb-6" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
      <h2 className="font-bold text-slate-800">Nuevo conteo de inventario</h2>
      {error && <div className="alert alert-red text-sm">{error}</div>}
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block"><span className="label">Nombre</span>
          <input className="input w-full" value={nombre} onChange={e => setNombre(e.target.value)} maxLength={80} placeholder="Inventario general bodega" /></label>
        <label className="block"><span className="label">Lugar</span>
          <select className="input w-full" value={lugarId} onChange={e => { setLugarId(Number(e.target.value)); setSel(new Set()) }}>
            {lugares.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select></label>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="label mb-0">Ubicaciones a contar ({sel.size} de {delLugar.length})</span>
          <button type="button" className="text-xs underline" onClick={() => setSel(sel.size === delLugar.length ? new Set() : new Set(delLugar.map(u => u.id)))}>{sel.size === delLugar.length ? 'Quitar todas' : 'Elegir todas'}</button>
        </div>
        {delLugar.length === 0
          ? <p className="text-sm text-brand-n500">Este lugar no tiene ubicaciones. Créalas en «Ubicaciones».</p>
          : <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-56 overflow-auto">
              {delLugar.map(u => (
                <label key={u.id} className="flex items-center gap-2 text-sm rounded-lg border px-2 py-1.5" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                  <input type="checkbox" checked={sel.has(u.id)} onChange={() => alternar(sel, u.id, setSel)} />
                  <span className="truncate"><b>{u.codigo}</b>{u.nombre ? ` · ${u.nombre}` : ''}</span>
                </label>
              ))}
            </div>}
      </div>

      <div>
        <span className="label">Quién cuenta ({asig.size})</span>
        <input className="input w-full mb-2" value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar persona…" />
        <div className="grid sm:grid-cols-2 gap-1.5 max-h-48 overflow-auto">
          {personasVis.map(p => (
            <label key={p.id} className="flex items-center gap-2 text-sm rounded-lg border px-2 py-1.5" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              <input type="checkbox" checked={asig.has(p.id)} onChange={() => alternar(asig, p.id, setAsig)} />
              <span className="truncate">{p.nombre} <span className="text-brand-n500 text-xs">· {p.puesto}</span></span>
            </label>
          ))}
        </div>
        <p className="text-xs text-brand-n500 mt-1">Pueden contar desde su celular. El jefe de bodega y Gerencia siempre pueden. Se puede cambiar después.</p>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={general} onChange={e => setGeneral(e.target.checked)} />
        <span><b>Es un inventario general</b> (cubre toda la bodega). Al cerrar, el jefe podrá dar por no encontrado lo que quedó «sin ubicar».</span>
      </label>

      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" onClick={crear} disabled={ocupado}>{ocupado ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Crear conteo</button>
        <button type="button" className="btn btn-outline" onClick={() => setAbierto(false)}>Cancelar</button>
      </div>
    </div>
  )
}
