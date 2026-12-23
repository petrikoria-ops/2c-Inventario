'use client'

import { useEffect } from 'react'
import { aplicarModo } from '@/components/cuenta/SelectorVista'
import type { Modo } from '@/lib/temas/modo'

// · Si el modo vino de la base (equipo nuevo, sin cookie), lo deja en la cookie para pintar sin parpadeo la próxima vez.
// · En «auto», sigue al sistema si cambia mientras la app está abierta.
export default function TemaSync({ modo, guardarCookie }: { modo: Modo; guardarCookie: boolean }) {
  useEffect(() => {
    if (guardarCookie) aplicarModo(modo)
    if (modo !== 'auto') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const alCambiar = () => aplicarModo('auto')
    mq.addEventListener('change', alCambiar)
    return () => mq.removeEventListener('change', alCambiar)
  }, [modo, guardarCookie])
  return null
}
