'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ClipboardCheck, Loader2, RefreshCw, Settings2 } from 'lucide-react'
import type { ConfigAbc, ResumenCiclico, SesionCiclica, UbicacionCiclica } from '@/lib/inventario/ciclico'
import { llamar } from '@/lib/inventario/cliente'
import { NOMBRE_ESTADO } from '@/lib/conteo/formato'

interface Lugar { id: number; nombre: string }
interface Persona { id: string; nombre: string; puesto: string }
const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }
const BADGE_CLASE: Record<string, string> = { A: 'badge-red', B: 'badge-yellow', C: 'badge-gray' }

function Tarjeta({ titulo, valor, detalle, alerta }: { titulo: string; valor: number | string; detalle?: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border p-3 bg-white" style={BORDE}>
      <div className="text-xs text-brand-n500">{titulo}</div>
      <div className={`text-xl font-bold ${alerta ? 'text-amber-700' : 'text-slate-800'}`}>{valor}</div>
      {detalle && <div className="text-xs text-brand-n500 mt-0.5">{detalle}</div>}
    </div>
  )
}

// Conteo cíclico: la «lista del día» (ubicaciones con algo vencido según la clase A/B/C) y el botón que crea el
// conteo con el mismo motor de /conteo. Un doble clic no crea dos: la base solo deja un conteo cíclico abierto por lugar.
export default function ConteoCiclico({ lugares, lugarId, config, resumen, pendiente, sesiones, personas }: {
  lugares: Lugar[]; lugarId: number; config: ConfigAbc | null; resumen: ResumenCiclico | null
  pendiente: UbicacionCiclica[]; sesiones: SesionCiclica[]; personas: Persona[]
}) {
  const router = useRouter()
  const [elegidas, setElegidas] = useState<Set<number>>(() => new Set(pendiente.map(u => u.id)))
  const [asignados, setAsignados] = useState<Set<string>>(new Set())
  const [nombre, setNombre] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cantElegidas = useMemo(() => pendiente.filter(u => elegidas.has(u.id)).length, [pendiente, elegidas])

  function alternar<T>(set: Set<T>, v: T, poner: (s: Set<T>) => void) {
    const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); poner(n)
  }

  async function crear() {
    if (ocupado) return
    setError(null)
    if (cantElegidas === 0) { setError('Elige al menos una ubicación.'); return }
    if (asignados.size === 0 && !window.confirm('No asignaste a nadie: solo el jefe de bodega podrá contar. ¿Crear igual?')) return
    setOcupado(true)
    const r = await llamar('/api/inventario/ciclico', 'POST', {
      lugar_id: lugarId, ubicaciones: pendiente.filter(u => elegidas.has(u.id)).map(u => u.id), asignados: Array.from(asignados), nombre: nombre || undefined,
    })
    setOcupado(false)
    if (!r.ok) { setError(r.json.error ?? 'No se pudo crear el conteo.'); router.refresh(); return }
    router.push(`/conteo/${r.json.id}`)
  }

  if (!config || !resumen) {
    return (
      <div className="alert alert-yellow text-sm">
        Falta aplicar la migración <code>20261231100000_abc_conteo_ciclico.sql</code> en la base (o no hay un lugar activo). Mientras tanto no hay conteo cíclico.
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-start gap-3 mb-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-bold text-slate-800 leading-tight flex items-center gap-2"><RefreshCw size={18} /> Conteo cíclico</h1>
          <p className="text-sm text-brand-n500">Cada material se vuelve a contar según su clase: A cada {config.dias_a} días, B cada {config.dias_b}, C cada {config.dias_c}. Se cuenta a ciegas, igual que el inventario general.</p>
        </div>
        <Link href="/inventario/abc" className="btn btn-outline"><Settings2 size={16} /> Clasificación ABC</Link>
      </div>

      {lugares.length > 1 && (
        <form method="get" className="mb-4 flex items-center gap-2">
          <label className="label mb-0" htmlFor="lugar">Lugar</label>
          <select id="lugar" name="lugar" defaultValue={lugarId} className="input" onChange={e => e.currentTarget.form?.submit()}>
            {lugares.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select>
        </form>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <Tarjeta titulo="Materiales con stock" valor={resumen.materiales} detalle={`A ${resumen.a_total} · B ${resumen.b_total} · C ${resumen.c_total}`} />
        <Tarjeta titulo="Vencidos" valor={resumen.vencidos} alerta={resumen.vencidos > 0} detalle={`A ${resumen.a_vencidos} · B ${resumen.b_vencidos} · C ${resumen.c_vencidos}`} />
        <Tarjeta titulo="Nunca contados" valor={resumen.nunca} alerta={resumen.nunca > 0} detalle="aparecen primero en su clase" />
        <Tarjeta titulo="Sin clase asignada" valor={resumen.sin_clase} alerta={resumen.sin_clase > 0} detalle="se cuentan como C" />
      </div>

      {resumen.abierto && (
        <div className="alert alert-blue text-sm mb-4">
          Hay un conteo cíclico abierto: <Link href={`/conteo/${resumen.abierto.id}`} className="font-semibold underline">{resumen.abierto.folio}</Link> ({NOMBRE_ESTADO[resumen.abierto.estado] ?? resumen.abierto.estado}).
          Ciérralo o anúlalo para crear el de otro día.
        </div>
      )}
      {error && <div className="alert alert-red text-sm mb-3" role="alert">{error}</div>}

      <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-bold text-slate-800 flex-1">Lista del día</h2>
          <span className="text-xs text-brand-n500">{pendiente.length} de {resumen.ubicaciones_pendientes} ubicaciones pendientes (máx. {config.ubicaciones_por_dia} por día)</span>
        </div>
        {pendiente.length === 0 ? (
          <p className="text-sm text-brand-n500 py-3">{resumen.abierto ? 'Lo pendiente ya está en el conteo abierto.' : 'Nada vencido hoy: todo lo que tiene stock está al día.'}</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-brand-n500"><th className="p-2 w-8"></th><th className="p-2">Ubicación</th><th className="p-2">Clase</th><th className="p-2">Vencidos</th><th className="p-2">Atraso</th></tr></thead>
                <tbody>
                  {pendiente.map(u => (
                    <tr key={u.id} className="border-t" style={BORDE}>
                      <td className="p-2"><input type="checkbox" aria-label={`Contar ${u.codigo}`} checked={elegidas.has(u.id)} onChange={() => alternar(elegidas, u.id, setElegidas)} /></td>
                      <td className="p-2"><span className="font-semibold">{u.codigo}</span>{u.nombre ? <span className="text-brand-n500"> · {u.nombre}</span> : null}</td>
                      <td className="p-2">{u.peor_clase && <span className={`badge ${BADGE_CLASE[u.peor_clase] ?? 'badge-gray'}`}>{u.peor_clase}</span>}</td>
                      <td className="p-2">{u.vencidos} de {u.materiales}{u.nunca > 0 ? <span className="text-xs text-amber-700"> · {u.nunca} nunca contados</span> : null}</td>
                      <td className="p-2 text-xs text-brand-n500">{u.atraso_max == null ? '—' : u.atraso_max === 0 ? 'vence hoy' : `${u.atraso_max} d`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!resumen.abierto && (
              <div className="mt-4 space-y-3">
                <label className="block"><span className="label">Nombre (opcional)</span>
                  <input className="input w-full" value={nombre} onChange={e => setNombre(e.target.value)} maxLength={80} placeholder="Conteo cíclico del día" /></label>
                <div>
                  <span className="label">¿Quién cuenta?</span>
                  <div className="flex flex-wrap gap-2">
                    {personas.map(p => (
                      <label key={p.id} className={`text-xs border rounded-full px-3 py-1 cursor-pointer ${asignados.has(p.id) ? 'bg-slate-800 text-white' : 'bg-white'}`} style={BORDE}>
                        <input type="checkbox" className="sr-only" checked={asignados.has(p.id)} onChange={() => alternar(asignados, p.id, setAsignados)} />
                        {p.nombre} <span className="opacity-60">· {p.puesto}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <button type="button" className="btn btn-primary" onClick={crear} disabled={ocupado || cantElegidas === 0}>
                  {ocupado ? <Loader2 size={16} className="animate-spin" /> : <ClipboardCheck size={16} />} Crear conteo con {cantElegidas} ubicación(es)
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {sesiones.length > 0 && (
        <section className="rounded-2xl border bg-white p-4" style={BORDE}>
          <h2 className="font-bold text-slate-800 mb-2">Conteos cíclicos recientes</h2>
          <ul className="divide-y" style={BORDE}>
            {sesiones.map(s => (
              <li key={s.id} className="py-2 flex items-center gap-2 text-sm">
                <Link href={`/conteo/${s.id}`} className="font-semibold underline">{s.folio}</Link>
                <span className="flex-1 truncate text-brand-n500">{s.nombre}</span>
                <span className="text-xs">{NOMBRE_ESTADO[s.estado] ?? s.estado}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
