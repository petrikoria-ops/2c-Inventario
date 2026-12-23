'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, RefreshCw, Camera as CameraIcon, AlertTriangle, Clock } from 'lucide-react'
import { fechaHora } from '@/lib/utils'
import type { FotoNube } from '@/lib/terreno/obras'
import type { InformeObra, EstadoTerreno } from '@/lib/terreno/informe'

type EstadoChecklist = Extract<EstadoTerreno, { tipo: 'checklist' }>
type EstadoRuta = Extract<EstadoTerreno, { tipo: 'ruta' }>

function horaDe(ms: number): string {
  if (!ms) return '—'
  return new Date(ms).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function hace(ms: number): string {
  if (!ms) return '—'
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return 'hace instantes'
  const m = Math.round(s / 60)
  if (m < 60) return `hace ${m} min`
  const h = Math.round(m / 60)
  return `hace ${h} h`
}

export default function InformeTerreno({ slug, obraNombre, initialData }: { slug: string; obraNombre: string; initialData: InformeObra }) {
  const [data, setData] = useState(initialData)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Avance del equipo cada 60 s (solo estados, sin volver a firmar fotos) —
  // mismo intervalo de orden de magnitud que usa el propio checklist/ruta
  // para verse entre teléfonos (15 s en fotos.html; acá basta con menos
  // frecuencia porque no hay nadie tomando fotos desde este panel).
  useEffect(() => {
    const t = setInterval(async () => {
      if (document.hidden) return
      try {
        const r = await fetch(`/api/checklists-terreno/${slug}?solo=estados`)
        if (!r.ok) return
        const j = await r.json()
        setData(d => ({ ...d, estados: j.estados, ahora: j.ahora }))
      } catch { /* silencioso: se reintenta en el próximo ciclo */ }
    }, 60000)
    return () => clearInterval(t)
  }, [slug])

  async function actualizar() {
    setCargando(true); setError(null)
    try {
      const r = await fetch(`/api/checklists-terreno/${slug}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'No se pudo actualizar.')
      setData(j)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCargando(false)
    }
  }

  const checklists = useMemo(
    () => data.estados.filter((e): e is EstadoChecklist => e.tipo === 'checklist'),
    [data.estados],
  )
  const rutas = useMemo(
    () => data.estados.filter((e): e is EstadoRuta => e.tipo === 'ruta'),
    [data.estados],
  )

  // Las fotos borradas en el teléfono siguen en Storage (el borrado ahí es
  // solo local) — se ocultan acá con la misma lista `borradas` que ya usa
  // el informe en vivo de fotos.html para no repintarlas como vigentes.
  const borradas = useMemo(() => new Set(checklists.flatMap(e => e.datos.borradas || [])), [checklists])
  const fotos = useMemo(() => data.fotos.filter(f => !borradas.has(f.id)), [data.fotos, borradas])

  const porSeccion = useMemo(() => {
    const m = new Map<string, Map<string, FotoNube[]>>()
    for (const f of fotos) {
      const sec = f.seccion || 'Sin sección', item = f.item || 'Sin ítem'
      if (!m.has(sec)) m.set(sec, new Map())
      const porItem = m.get(sec)!
      if (!porItem.has(item)) porItem.set(item, [])
      porItem.get(item)!.push(f)
    }
    return m
  }, [fotos])

  return (
    <div className="p-5 w-full">
      <div className="flex items-start justify-between gap-3 mb-5 flex-wrap">
        <div className="flex items-center gap-3">
          <Link
            href="/checklists-terreno"
            className="w-9 h-9 rounded-xl flex items-center justify-center bg-white border hover:border-slate-300 transition-colors flex-shrink-0"
            style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}
          >
            <ChevronLeft size={18} className="text-brand-n500" />
          </Link>
          <div>
            <h1 className="text-lg font-bold text-slate-800 leading-tight">{obraNombre}</h1>
            <p className="text-sm text-brand-n500">Checklist de fotos y ruta — informe en vivo</p>
          </div>
        </div>
        <button
          onClick={actualizar}
          disabled={cargando}
          className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-white border text-sm font-medium text-slate-700 hover:border-slate-300 disabled:opacity-50 transition-colors"
          style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}
        >
          <RefreshCw size={15} className={cargando ? 'animate-spin' : ''} />
          {cargando ? 'Actualizando…' : 'Actualizar fotos'}
        </button>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 flex items-start gap-2">
          <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" /> {error}
        </div>
      )}

      <p className="text-xs text-brand-n500 flex items-center gap-1.5 mb-5">
        <Clock size={13} /> Actualizado {hace(data.ahora)} · {fotos.length} {fotos.length === 1 ? 'foto' : 'fotos'} · los enlaces de fotos vencen a la hora: si una no carga, pulsa &quot;Actualizar fotos&quot;
      </p>

      {!checklists.length && !rutas.length ? (
        <p className="text-sm text-brand-n500 mb-8">Ningún teléfono ha subido estado todavía.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-8">
          {checklists.map(e => <TarjetaChecklist key={'c' + e.dispositivo} e={e} />)}
          {rutas.map(e => <TarjetaRuta key={'r' + e.dispositivo} e={e} />)}
        </div>
      )}

      <h2 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
        <CameraIcon size={16} /> Fotos por sección
      </h2>
      {!porSeccion.size ? (
        <p className="text-sm text-brand-n500">Todavía no hay fotos respaldadas.</p>
      ) : (
        <div className="space-y-2">
          {Array.from(porSeccion.entries()).map(([sec, items]) => (
            <details key={sec} className="rounded-xl bg-white border overflow-hidden" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-800 flex items-center justify-between gap-2">
                <span>{sec}</span>
                <span className="text-xs font-normal text-brand-n500 flex-shrink-0">
                  {Array.from(items.values()).reduce((n, a) => n + a.length, 0)} fotos
                </span>
              </summary>
              <div className="px-4 pb-4 space-y-4">
                {Array.from(items.entries()).map(([item, lista]) => (
                  <div key={item}>
                    <p className="text-xs font-semibold text-slate-600 mb-2">{item}</p>
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                      {lista.map(f => (
                        <a
                          key={f.id}
                          href={f.url ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="group relative aspect-square rounded-lg overflow-hidden bg-slate-100 border block"
                          style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}
                          title={`${f.autor || '—'}${f.slot ? ' · ' + f.slot : ''} · ${fechaHora(f.subida)}`}
                        >
                          {f.mini || f.url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={f.mini ?? f.url ?? ''} alt="" loading="lazy" className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400 text-center px-1">Sin vista previa</div>
                          )}
                          <span className="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[10px] px-1 py-0.5 truncate">
                            {f.autor || '—'}
                          </span>
                        </a>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  )
}

function TarjetaChecklist({ e }: { e: EstadoChecklist }) {
  const items = e.datos.secciones.flatMap(s => s.items)
  const total = items.length
  const hechos = items.filter(it => it.na || it.fotos > 0).length
  const pct = total ? Math.round((hechos / total) * 100) : 0
  return (
    <div className="p-4 rounded-xl bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
      <div className="flex items-center justify-between mb-1 gap-2">
        <p className="text-sm font-semibold text-slate-800 truncate">{e.autor || e.dispositivo}</p>
        <span className="text-[10px] uppercase font-bold tracking-wide text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded flex-shrink-0">Checklist</span>
      </div>
      <p className="text-xs text-brand-n500 mb-2">{hechos}/{total} ítems · {hace(e.ts)} · {horaDe(e.ts)}</p>
      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
        <div className="h-full bg-teal-500 transition-all" style={{ width: pct + '%' }} />
      </div>
    </div>
  )
}

function TarjetaRuta({ e }: { e: EstadoRuta }) {
  const vals = Object.values(e.datos.est || {})
  const ok = vals.filter(v => v.s === 'ok').length
  const obs = vals.filter(v => v.s === 'obs').length
  const total = (e.datos.tot?.E || 0) + (e.datos.tot?.L || 0)
  const pctOk = total ? (ok / total) * 100 : 0
  const pctObs = total ? (obs / total) * 100 : 0
  return (
    <div className="p-4 rounded-xl bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
      <div className="flex items-center justify-between mb-1 gap-2">
        <p className="text-sm font-semibold text-slate-800 truncate">{e.autor || e.dispositivo}</p>
        <span className="text-[10px] uppercase font-bold tracking-wide text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded flex-shrink-0">Ruta</span>
      </div>
      <p className="text-xs text-brand-n500 mb-2">
        {ok + obs}/{total} circuitos{obs ? ` · ${obs} con observación` : ''} · {hace(e.ts)} · {horaDe(e.ts)}
      </p>
      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden flex">
        <div className="h-full bg-emerald-500" style={{ width: pctOk + '%' }} />
        <div className="h-full bg-amber-500" style={{ width: pctObs + '%' }} />
      </div>
    </div>
  )
}
