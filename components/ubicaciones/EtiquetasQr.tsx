'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Printer, Search, X } from 'lucide-react'
import QrImagen from './QrImagen'
import { contenidoQr } from '@/lib/ubicaciones'

interface Lugar { id: number; nombre: string }
interface Ubi { id: number; lugar_id: number; codigo: string; nombre: string | null }
interface Mat { id: number; codigo: string; descripcion: string }

// Hoja de rótulos con QR para pegar en estantes (ubicaciones) y en cajas/productos (materiales).
// El QR lleva solo un código con prefijo (U:… / M:…), sin datos sensibles. La hoja se ve y se imprime SIEMPRE
// en claro (.print-doc), aunque la app esté en modo oscuro.
export default function EtiquetasQr({ lugares, ubicaciones, ubicacionesIniciales, pestanaInicial }: {
  lugares: Lugar[]; ubicaciones: Ubi[]; ubicacionesIniciales: number[]; pestanaInicial: 'ubicaciones' | 'materiales'
}) {
  const [pestana, setPestana] = useState<'ubicaciones' | 'materiales'>(pestanaInicial)
  const [selU, setSelU] = useState<Set<number>>(new Set(ubicacionesIniciales))
  const [materiales, setMateriales] = useState<Mat[]>([])
  const [busqueda, setBusqueda] = useState('')
  const [resultados, setResultados] = useState<Mat[]>([])
  const [buscando, setBuscando] = useState(false)
  const [errorBusqueda, setErrorBusqueda] = useState<string | null>(null)
  const sec = useRef(0)

  useEffect(() => {
    const q = busqueda.trim()
    if (q.length < 2) { setResultados([]); setErrorBusqueda(null); return }
    const mi = ++sec.current
    const h = setTimeout(async () => {
      setBuscando(true); setErrorBusqueda(null)
      try {
        const res = await fetch(`/api/materiales?q=${encodeURIComponent(q)}&limit=20`)
        const json = await res.json()
        if (mi !== sec.current) return
        if (!res.ok) throw new Error(json.error ?? 'No se pudo buscar.')
        setResultados((json.data ?? []).map((m: Mat) => ({ id: m.id, codigo: m.codigo, descripcion: m.descripcion })))
      } catch (e) {
        if (mi === sec.current) setErrorBusqueda(e instanceof Error ? e.message : 'No se pudo buscar.')
      } finally { if (mi === sec.current) setBuscando(false) }
    }, 300)
    return () => clearTimeout(h)
  }, [busqueda])

  const porLugar = useMemo(() => lugares.map(l => ({ lugar: l, items: ubicaciones.filter(u => u.lugar_id === l.id) })).filter(g => g.items.length), [lugares, ubicaciones])
  const etiquetasU = ubicaciones.filter(u => selU.has(u.id))
  const nombreLugar = (id: number) => lugares.find(l => l.id === id)?.nombre ?? ''
  const hayQueImprimir = pestana === 'ubicaciones' ? etiquetasU.length > 0 : materiales.length > 0

  const alternarU = (id: number) => setSelU(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const agregarMat = (m: Mat) => setMateriales(l => l.some(x => x.id === m.id) ? l : [...l, m])

  return (
    <div className="p-5 w-full">
      <style>{`
        @page { size: A4 portrait; margin: 8mm; }
        @media print {
          body * { visibility: hidden !important; }
          .qr-hoja, .qr-hoja * { visibility: visible !important; }
          .qr-hoja { position: absolute; left: 0; top: 0; width: 100%; border: 0 !important; padding: 0 !important; }
        }
      `}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Rótulos con código QR</h1>
          <p className="text-sm text-brand-n500">Para pegar en estantes y en productos. El QR lleva solo un código, sin datos sensibles.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/ubicaciones" className="btn btn-ghost btn-sm">Volver a ubicaciones</Link>
          <button type="button" className="btn btn-primary btn-sm" disabled={!hayQueImprimir} onClick={() => window.print()}><Printer size={14} /> Imprimir</button>
        </div>
      </div>

      <div className="no-print flex gap-2 mb-4" role="tablist">
        {(['ubicaciones', 'materiales'] as const).map(p => (
          <button key={p} type="button" role="tab" aria-selected={pestana === p} onClick={() => setPestana(p)}
            className={`px-3 py-1.5 rounded-lg border text-sm ${pestana === p ? 'bg-brand-carbon text-white border-brand-carbon' : 'bg-white text-slate-700 border-brand-border hover:bg-brand-n50'}`}>
            {p === 'ubicaciones' ? `Ubicaciones (${etiquetasU.length})` : `Materiales (${materiales.length})`}
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-[300px_1fr] gap-5 items-start">
        <div className="no-print panel max-h-[70vh] overflow-y-auto">
          {pestana === 'ubicaciones' ? (
            <div className="p-3 space-y-3">
              {porLugar.length === 0 && <p className="text-sm text-brand-n500">Aún no hay ubicaciones. Créalas en «Ubicaciones».</p>}
              {porLugar.map(({ lugar, items }) => (
                <div key={lugar.id}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-brand-n500">{lugar.nombre}</span>
                    <button type="button" className="text-xs underline text-brand-n500"
                      onClick={() => setSelU(s => { const n = new Set(s); const todas = items.every(i => n.has(i.id)); items.forEach(i => todas ? n.delete(i.id) : n.add(i.id)); return n })}>
                      {items.every(i => selU.has(i.id)) ? 'Quitar todas' : 'Marcar todas'}
                    </button>
                  </div>
                  {items.map(u => (
                    <label key={u.id} className="flex items-center gap-2 py-1 text-sm cursor-pointer">
                      <input type="checkbox" checked={selU.has(u.id)} onChange={() => alternarU(u.id)} className="w-4 h-4 accent-slate-700" />
                      <span className="font-mono font-semibold">{u.codigo}</span>
                      {u.nombre && <span className="text-brand-n500 truncate">{u.nombre}</span>}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="p-3 space-y-3">
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-brand-n500" />
                <input className="input w-full pl-8" placeholder="Busca por código o descripción…" value={busqueda} onChange={e => setBusqueda(e.target.value)} />
              </div>
              {buscando && <p className="text-xs text-brand-n500">Buscando…</p>}
              {errorBusqueda && <p role="alert" className="text-xs text-red-700">{errorBusqueda}</p>}
              <ul className="divide-y divide-brand-n100">
                {resultados.map(m => (
                  <li key={m.id}>
                    <button type="button" className="w-full text-left py-2 text-sm hover:bg-brand-n50 disabled:opacity-50" disabled={materiales.some(x => x.id === m.id)} onClick={() => agregarMat(m)}>
                      <span className="font-mono font-semibold">{m.codigo}</span> <span className="text-brand-n500">{m.descripcion}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {busqueda.trim().length >= 2 && !buscando && !errorBusqueda && resultados.length === 0 && <p className="text-xs text-brand-n500">Sin resultados.</p>}
              {materiales.length > 0 && (
                <div className="pt-2 border-t border-brand-n100">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-brand-n500">Para imprimir</span>
                    <button type="button" className="text-xs underline text-brand-n500" onClick={() => setMateriales([])}>Vaciar</button>
                  </div>
                  {materiales.map(m => (
                    <div key={m.id} className="flex items-center gap-2 py-1 text-sm">
                      <span className="font-mono font-semibold flex-shrink-0">{m.codigo}</span>
                      <span className="text-brand-n500 truncate flex-1">{m.descripcion}</span>
                      <button type="button" aria-label={`Quitar ${m.codigo}`} onClick={() => setMateriales(l => l.filter(x => x.id !== m.id))}><X size={13} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="qr-hoja print-doc panel p-3">
          {!hayQueImprimir ? (
            <p className="no-print text-sm text-brand-n500 p-4">Elige a la izquierda lo que quieres rotular y aparecerá aquí la hoja lista para imprimir.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" style={{ gridAutoRows: 'min-content' }}>
              {pestana === 'ubicaciones'
                ? etiquetasU.map(u => (
                    <Rotulo key={u.id} qr={contenidoQr('ubicacion', u.codigo)} codigo={u.codigo} linea1={u.nombre ?? ''} linea2={nombreLugar(u.lugar_id)} />
                  ))
                : materiales.map(m => (
                    <Rotulo key={m.id} qr={contenidoQr('material', m.codigo)} codigo={m.codigo} linea1={m.descripcion} linea2="" />
                  ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Rotulo({ qr, codigo, linea1, linea2 }: { qr: string; codigo: string; linea1: string; linea2: string }) {
  return (
    <div className="flex items-center gap-2 rounded border border-slate-300 p-2 bg-white text-black" style={{ breakInside: 'avoid', minHeight: '30mm' }}>
      <QrImagen texto={qr} className="w-[24mm] h-[24mm] flex-shrink-0" titulo={`QR de ${codigo}`} />
      <div className="min-w-0">
        <div className="font-mono font-bold leading-tight" style={{ fontSize: '14pt' }}>{codigo}</div>
        {linea1 && <div className="leading-tight" style={{ fontSize: '8pt' }}>{linea1}</div>}
        {linea2 && <div className="leading-tight text-slate-600" style={{ fontSize: '7pt' }}>{linea2}</div>}
      </div>
    </div>
  )
}
