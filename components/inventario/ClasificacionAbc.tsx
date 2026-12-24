'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Calculator, Loader2, RefreshCw, Save } from 'lucide-react'
import type { ConfigAbc, FilaAbc } from '@/lib/inventario/ciclico'
import { filaAbc } from '@/lib/inventario/ciclico'
import { llamar } from '@/lib/inventario/cliente'
import { fechaCorta } from '@/lib/inventario/formato'
import { num } from '@/lib/conteo/formato'

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }
const BADGE_CLASE: Record<string, string> = { A: 'badge-red', B: 'badge-yellow', C: 'badge-gray' }
const PAGINA = 50

interface Calculo {
  aplicado: boolean; escritas: number; ventana_meses: number; corte_a: number; corte_b: number
  a: number; b: number; c: number; sin_precio: number; con_consumo: number
  valor_total: number; valor_a: number; valor_b: number; manuales: number; cambian: number; nuevos: number
}
const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL')

export default function ClasificacionAbc({ config, aprueba, inicial, total }: { config: ConfigAbc | null; aprueba: boolean; inicial: FilaAbc[]; total: number }) {
  const [filas, setFilas] = useState<FilaAbc[]>(inicial)
  const [tot, setTot] = useState(total)
  const [q, setQ] = useState('')
  const [clase, setClase] = useState('')
  const [calculo, setCalculo] = useState<Calculo | null>(null)
  const [cfg, setCfg] = useState(config)
  const [form, setForm] = useState(() => config ? { dias_a: String(config.dias_a), dias_b: String(config.dias_b), dias_c: String(config.dias_c), corte_a: String(config.corte_a), corte_b: String(config.corte_b), ventana_meses: String(config.ventana_meses), ubicaciones_por_dia: String(config.ubicaciones_por_dia) } : null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const primera = useRef(true)

  const cargar = useCallback(async (desde: number, reemplazar: boolean) => {
    const p = new URLSearchParams({ desde: String(desde), limite: String(PAGINA) })
    if (q.trim()) p.set('q', q.trim())
    if (clase) p.set('clase', clase)
    const r = await llamar(`/api/inventario/abc/lista?${p}`, 'GET')
    if (!r.ok) { setError(r.json.error ?? 'No se pudo leer la lista.'); return }
    const rows = (r.json as Record<string, any>[]).map(filaAbc)
    setFilas(prev => reemplazar ? rows : [...prev, ...rows])
    setTot(rows.length ? Number((r.json as Record<string, any>[])[0].o_total) : (reemplazar ? 0 : tot))
  }, [q, clase, tot])

  // Busca al escribir (con una pausa corta) y al cambiar el filtro; la primera carga ya viene del servidor.
  useEffect(() => {
    if (primera.current) { primera.current = false; return }
    const t = setTimeout(() => { cargar(0, true) }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, clase])

  async function calcular(aplicar: boolean) {
    if (ocupado) return
    if (aplicar && !window.confirm('Se escribirá la clase calculada en cada material. Lo que fijaste a mano no se toca. ¿Aplicar?')) return
    setOcupado(aplicar ? 'aplicar' : 'calcular'); setError(null); setOk(null)
    const r = await llamar('/api/inventario/abc/calcular', 'POST', { aplicar })
    setOcupado(null)
    if (!r.ok) { setError(r.json.error ?? 'No se pudo calcular.'); return }
    setCalculo(r.json as Calculo)
    if (aplicar) { setOk(`Listo: ${r.json.escritas} materiales clasificados.`); cargar(0, true) }
  }

  async function guardarConfig() {
    if (!form || ocupado) return
    setOcupado('config'); setError(null); setOk(null)
    const r = await llamar('/api/inventario/abc/config', 'PUT', Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === '' ? null : Number(String(v).replace(',', '.'))])))
    setOcupado(null)
    if (!r.ok) { setError(r.json.error ?? 'No se pudo guardar.'); return }
    setCfg(r.json as ConfigAbc); setOk('Configuración guardada. Los plazos rigen desde ahora; para cambiar los cortes, vuelve a calcular.')
  }

  async function fijar(f: FilaAbc, valor: string) {
    setError(null); setOk(null)
    const nueva = valor === '' ? null : valor
    const r = await llamar('/api/inventario/abc/material', 'PUT', { material_id: f.material_id, clase: nueva })
    if (!r.ok) { setError(r.json.error ?? 'No se pudo guardar la clase.'); return }
    setFilas(prev => prev.map(x => x.material_id === f.material_id ? { ...x, clase: nueva as FilaAbc['clase'], origen: nueva ? 'manual' : null, valor: nueva ? x.valor : null } : x))
  }

  if (!cfg || !form) {
    return <div className="alert alert-yellow text-sm">Falta aplicar la migración <code>20261231100000_abc_conteo_ciclico.sql</code> en la base.</div>
  }
  const campo = (k: keyof typeof form, etiqueta: string, ayuda?: string) => (
    <label className="block"><span className="label">{etiqueta}</span>
      <input className="input w-full" inputMode="decimal" value={form[k]} disabled={!aprueba} onChange={e => setForm({ ...form, [k]: e.target.value })} />
      {ayuda && <span className="text-xs text-brand-n500">{ayuda}</span>}</label>
  )

  return (
    <div>
      <div className="flex flex-wrap items-start gap-3 mb-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Clasificación ABC</h1>
          <p className="text-sm text-brand-n500">La clase decide cada cuánto se vuelve a contar un material. Se propone por consumo valorizado de los últimos {cfg.ventana_meses} meses y puedes fijarla a mano.</p>
        </div>
        <Link href="/inventario/ciclico" className="btn btn-outline"><RefreshCw size={16} /> Conteo cíclico</Link>
      </div>

      {error && <div className="alert alert-red text-sm mb-3" role="alert">{error}</div>}
      {ok && <div className="alert alert-green text-sm mb-3" role="status">{ok}</div>}

      <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
        <h2 className="font-bold text-slate-800 mb-2">Reglas</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {campo('dias_a', 'A: contar cada (días)')}{campo('dias_b', 'B: contar cada (días)')}{campo('dias_c', 'C: contar cada (días)')}
          {campo('ubicaciones_por_dia', 'Ubicaciones por día')}
          {campo('corte_a', 'Corte A (% del valor)', 'hasta cubrir este %')}{campo('corte_b', 'Corte B (% del valor)', 'el resto es C')}{campo('ventana_meses', 'Ventana (meses)', 'de consumo mirado')}
        </div>
        {aprueba
          ? <button type="button" className="btn btn-outline mt-3" onClick={guardarConfig} disabled={!!ocupado}>{ocupado === 'config' ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar reglas</button>
          : <p className="text-xs text-brand-n500 mt-2">Solo el jefe de bodega o Gerencia cambian las reglas.</p>}
        {cfg.actualizado_por && <p className="text-xs text-brand-n500 mt-2">Último cambio: {cfg.actualizado_por}, {fechaCorta(cfg.actualizado_en)}.</p>}
      </section>

      <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
        <h2 className="font-bold text-slate-800 mb-2">Calcular</h2>
        <p className="text-sm text-brand-n500 mb-3">Valor = (salidas − devoluciones) × precio actual. Los materiales con consumo pero sin precio no se pueden valorizar: quedan sin clase (se cuentan como C) hasta que les pongas precio o los fijes a mano.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline" onClick={() => calcular(false)} disabled={!!ocupado}>{ocupado === 'calcular' ? <Loader2 size={16} className="animate-spin" /> : <Calculator size={16} />} Ver propuesta</button>
          <button type="button" className="btn btn-primary" onClick={() => calcular(true)} disabled={!!ocupado}>{ocupado === 'aplicar' ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Aplicar</button>
        </div>
        {calculo && (
          <div className="mt-3 text-sm space-y-1">
            <p><b>{calculo.aplicado ? 'Aplicado' : 'Propuesta (nada se escribió)'}:</b> A {calculo.a} · B {calculo.b} · C {calculo.c} · sin precio {calculo.sin_precio}.</p>
            <p className="text-brand-n500">Consumo valorizado total {clp(calculo.valor_total)}: A concentra {clp(calculo.valor_a)}, B {clp(calculo.valor_b)}. {calculo.nuevos} materiales sin clase previa, {calculo.cambian} cambiarían de clase, {calculo.manuales} fijados a mano se respetan.</p>
          </div>
        )}
      </section>

      <section className="rounded-2xl border bg-white p-4" style={BORDE}>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h2 className="font-bold text-slate-800 flex-1">Materiales <span className="text-xs font-normal text-brand-n500">({tot})</span></h2>
          <input className="input" placeholder="Buscar código o descripción…" value={q} onChange={e => setQ(e.target.value)} maxLength={60} aria-label="Buscar" />
          <select className="input" value={clase} onChange={e => setClase(e.target.value)} aria-label="Filtrar por clase">
            <option value="">Todas</option><option value="A">A</option><option value="B">B</option><option value="C">C</option><option value="sin">Sin clase</option>
          </select>
        </div>
        {filas.length === 0 ? <p className="text-sm text-brand-n500 py-3">No hay materiales con ese filtro.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-brand-n500"><th className="p-2">Material</th><th className="p-2">Clase</th><th className="p-2 text-right">Consumo $</th><th className="p-2">Último conteo</th></tr></thead>
              <tbody>
                {filas.map(f => (
                  <tr key={f.material_id} className="border-t" style={BORDE}>
                    <td className="p-2"><span className="font-semibold">{f.codigo}</span> <span className="text-brand-n500">{f.descripcion}</span></td>
                    <td className="p-2 whitespace-nowrap">
                      <select className="input py-1" aria-label={`Clase de ${f.codigo}`} value={f.origen === 'manual' ? f.clase ?? '' : ''} onChange={e => fijar(f, e.target.value)}>
                        <option value="">{f.clase ? `${f.clase} (calculada)` : 'Sin clase (C)'}</option>
                        <option value="A">A (fija)</option><option value="B">B (fija)</option><option value="C">C (fija)</option>
                      </select>
                      {f.clase && <span className={`badge ml-2 ${BADGE_CLASE[f.clase]}`}>{f.clase}{f.origen === 'manual' ? ' · manual' : ''}</span>}
                    </td>
                    <td className="p-2 text-right">{f.valor == null ? '—' : num(Math.round(f.valor))}</td>
                    <td className="p-2 text-xs text-brand-n500">{f.ultimo ? fechaCorta(f.ultimo) : 'nunca'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {filas.length < tot && <button type="button" className="btn btn-outline mt-3" onClick={() => cargar(filas.length, false)}>Ver más ({tot - filas.length})</button>}
      </section>
    </div>
  )
}
