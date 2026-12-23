'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { FUNCIONALIDADES, type EstadoModulo } from '@/lib/modulos/catalogo'

export default function PanelModulos({ estadosIniciales }: { estadosIniciales: Record<string, EstadoModulo> }) {
  const router = useRouter()
  const [estados, setEstados] = useState(estadosIniciales)
  const [guardando, setGuardando] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function cambiar(clave: string, estado: EstadoModulo) {
    if (guardando || estados[clave] === estado) return
    const anterior = estados[clave]
    setGuardando(clave); setError(null)
    setEstados(e => ({ ...e, [clave]: estado }))
    try {
      const res = await fetch('/api/admin/modulos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clave, estado }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'No se pudo guardar.')
      router.refresh()
    } catch (e) {
      setEstados(s => ({ ...s, [clave]: anterior }))
      setError(e instanceof Error ? e.message : 'No se pudo guardar.')
    } finally {
      setGuardando(null)
    }
  }

  const grupos = Array.from(new Set(FUNCIONALIDADES.map(f => f.grupo)))

  return (
    <div className="space-y-5">
      {error && <div role="alert" className="alert alert-red text-sm">{error}</div>}
      {grupos.map(grupo => (
        <div key={grupo} className="panel">
          <div className="panel-header"><h2>{grupo}</h2></div>
          <ul className="divide-y divide-brand-n100">
            {FUNCIONALIDADES.filter(f => f.grupo === grupo).map(f => {
              const activo = estados[f.clave] === 'activo'
              return (
                <li key={f.clave} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="text-sm text-slate-800">{f.nombre}</span>
                  <div role="radiogroup" aria-label={`Estado de ${f.nombre}`} className="inline-flex rounded-lg border border-brand-border overflow-hidden text-xs">
                    <button type="button" role="radio" aria-checked={activo} disabled={guardando === f.clave}
                      onClick={() => cambiar(f.clave, 'activo')}
                      className={`px-3 py-1.5 ${activo ? 'bg-emerald-600 text-white font-semibold' : 'bg-white text-brand-n500 hover:bg-brand-n50'}`}>Activo</button>
                    <button type="button" role="radio" aria-checked={!activo} disabled={guardando === f.clave}
                      onClick={() => cambiar(f.clave, 'en_desarrollo')}
                      className={`px-3 py-1.5 border-l border-brand-border ${!activo ? 'bg-amber-500 text-white font-semibold' : 'bg-white text-brand-n500 hover:bg-brand-n50'}`}>En desarrollo</button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      <p className="text-xs text-brand-n500">Un módulo «en desarrollo» desaparece del menú, del Inicio y de las API para los usuarios (se ve una sola línea «Próximamente»). Tú lo sigues viendo con la etiqueta «En desarrollo». El cambio rige de inmediato.</p>
    </div>
  )
}
