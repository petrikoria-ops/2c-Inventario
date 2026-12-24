'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Loader2 } from 'lucide-react'
import { nuevoId } from '@/lib/inventario/id'

interface Lugar { id: number; nombre: string }
interface Persona { id: string; nombre: string; puesto: string }

export default function NuevoInventario({ lugares, personas }: { lugares: Lugar[]; personas: Persona[] }) {
  const router = useRouter()
  const [abierto, setAbierto] = useState(false)
  const [nombre, setNombre] = useState('')
  const [lugarId, setLugarId] = useState<number>(lugares[0]?.id ?? 0)
  const [responsable, setResponsable] = useState('')
  const [inicio, setInicio] = useState('')
  const [fin, setFin] = useState('')
  const [alcance, setAlcance] = useState('')
  const [notas, setNotas] = useState('')
  const [tolPct, setTolPct] = useState('0')
  const [tolAbs, setTolAbs] = useState('0')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Un solo identificador por intento: si se hace doble clic o se reintenta tras un corte, la base devuelve el mismo proyecto.
  const [clientId] = useState(nuevoId)

  async function crear() {
    if (ocupado) return
    setError(null)
    if (nombre.trim().length < 2) { setError('Ponle un nombre (ej. «Inventario general 2027»).'); return }
    if (!lugarId) { setError('Elige el lugar.'); return }
    if (inicio && fin && fin < inicio) { setError('La fecha de término no puede ser antes del inicio.'); return }
    setOcupado(true)
    try {
      const res = await fetch('/api/inventario', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId, nombre, lugar_id: lugarId, responsable_id: responsable || null, inicio: inicio || null, fin: fin || null,
          alcance, notas, tolerancia_pct: tolPct, tolerancia_abs: tolAbs,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setError(j.error ?? 'No se pudo crear el inventario.'); return }
      router.push(`/inventario/${j.id}`)
      router.refresh()
    } catch { setError('Sin conexión. Inténtalo de nuevo (no se duplica).') }
    finally { setOcupado(false) }
  }

  if (!abierto) return <button type="button" className="btn btn-primary mb-5" onClick={() => setAbierto(true)}><Plus size={16} /> Nuevo inventario</button>

  return (
    <div className="rounded-2xl border bg-white p-4 space-y-3 mb-6" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
      <h2 className="font-bold text-slate-800">Nuevo proyecto de inventario</h2>
      {error && <div className="alert alert-red text-sm">{error}</div>}
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block"><span className="label">Nombre</span>
          <input className="input w-full" value={nombre} onChange={e => setNombre(e.target.value)} maxLength={80} placeholder="Inventario general bodega" /></label>
        <label className="block"><span className="label">Lugar</span>
          <select className="input w-full" value={lugarId} onChange={e => setLugarId(Number(e.target.value))}>
            {lugares.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select></label>
        <label className="block"><span className="label">Responsable (opcional)</span>
          <select className="input w-full" value={responsable} onChange={e => setResponsable(e.target.value)}>
            <option value="">Sin asignar</option>
            {personas.map(p => <option key={p.id} value={p.id}>{p.nombre} · {p.puesto}</option>)}
          </select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="label">Inicio previsto</span><input type="date" className="input w-full" value={inicio} onChange={e => setInicio(e.target.value)} /></label>
          <label className="block"><span className="label">Término previsto</span><input type="date" className="input w-full" value={fin} onChange={e => setFin(e.target.value)} /></label>
        </div>
      </div>
      <label className="block"><span className="label">Alcance (qué se cuenta)</span>
        <input className="input w-full" value={alcance} onChange={e => setAlcance(e.target.value)} maxLength={500} placeholder="Toda la bodega central, incluido el entrepiso" /></label>
      <label className="block"><span className="label">Notas</span>
        <textarea className="input w-full" rows={2} value={notas} onChange={e => setNotas(e.target.value)} maxLength={2000} /></label>
      <div className="grid grid-cols-2 gap-3 max-w-md">
        <label className="block"><span className="label">Tolerancia (%)</span><input className="input w-full" inputMode="decimal" value={tolPct} onChange={e => setTolPct(e.target.value)} /></label>
        <label className="block"><span className="label">Tolerancia (unidades)</span><input className="input w-full" inputMode="decimal" value={tolAbs} onChange={e => setTolAbs(e.target.value)} /></label>
      </div>
      <p className="text-xs text-brand-n500">La tolerancia es cuánta diferencia entre lo contado y el sistema se acepta sin pedir reconteo. En 0 se revisa toda diferencia. Se puede cambiar antes de cerrar.</p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" onClick={crear} disabled={ocupado}>{ocupado ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Crear inventario</button>
        <button type="button" className="btn btn-outline" onClick={() => setAbierto(false)}>Cancelar</button>
      </div>
    </div>
  )
}
