'use client'

import { useState } from 'react'
import { Sun, Moon, MonitorSmartphone } from 'lucide-react'
import { MODOS, MODO_COOKIE, MODO_COOKIE_OPCIONES, type Modo } from '@/lib/temas/modo'

const OPCIONES: Record<Modo, { titulo: string; detalle: string; Icono: typeof Sun }> = {
  claro:  { titulo: 'Claro',      detalle: 'Clásico 2C, como siempre', Icono: Sun },
  oscuro: { titulo: 'Oscuro',     detalle: 'En pruebas',               Icono: Moon },
  auto:   { titulo: 'Automático', detalle: 'Sigue a tu equipo',        Icono: MonitorSmartphone },
}

// Aplica el modo en la página al instante (sin recargar) y deja la cookie para el servidor.
export function aplicarModo(modo: Modo) {
  const html = document.documentElement
  const oscuro = modo === 'oscuro' || (modo === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  html.setAttribute('data-modo', modo)
  if (oscuro) html.setAttribute('data-tema', 'oscuro'); else html.removeAttribute('data-tema')
  document.cookie = `${MODO_COOKIE}=${modo}; path=${MODO_COOKIE_OPCIONES.path}; max-age=${MODO_COOKIE_OPCIONES.maxAge}; samesite=lax`
}

export default function SelectorVista({ inicial }: { inicial: Modo }) {
  const [modo, setModo] = useState<Modo>(inicial)
  const [aviso, setAviso] = useState<string | null>(null)

  async function elegir(nuevo: Modo) {
    if (nuevo === modo) return
    const anterior = modo
    setModo(nuevo); aplicarModo(nuevo); setAviso(null)
    try {
      const res = await fetch('/api/cuenta/vista', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo: nuevo }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'No se pudo guardar.')
      if (json.guardado === false) setAviso('Se aplicó en este navegador, pero no pudimos guardarlo en tu cuenta todavía.')
    } catch (e) {
      setModo(anterior); aplicarModo(anterior)
      setAviso(e instanceof Error ? e.message : 'No se pudo guardar.')
    }
  }

  return (
    <div className="panel">
      <div className="panel-header"><h2>Vista</h2></div>
      <div className="p-4 space-y-3">
        <div role="radiogroup" aria-label="Modo de color" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {MODOS.map((m) => {
            const { titulo, detalle, Icono } = OPCIONES[m]
            const activo = modo === m
            return (
              <button
                key={m} type="button" role="radio" aria-checked={activo} onClick={() => elegir(m)}
                className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${activo ? 'border-brand-carbon bg-brand-n100' : 'border-brand-border bg-white hover:bg-brand-n50'}`}
              >
                <Icono size={18} className="text-slate-700 flex-shrink-0" />
                <span>
                  <span className="block text-sm font-medium text-slate-800">{titulo}</span>
                  <span className="block text-xs text-brand-n500">{detalle}</span>
                </span>
              </button>
            )
          })}
        </div>
        <p className="text-xs text-brand-n500">Se guarda en tu cuenta y vale en todos tus equipos. Los documentos para imprimir siempre salen en claro.</p>
        {aviso && <p role="status" className="text-xs text-amber-700">{aviso}</p>}
      </div>
    </div>
  )
}
