'use client'

import { createContext, useContext } from 'react'
import Link from 'next/link'
import type { ComponentProps } from 'react'

// Interruptor por módulo: si el detalle de obra está «en desarrollo», la lista de Obras sirve solo como
// destino (se ve la obra, pero no se entra a su ficha). El contexto lo fija VistasProyectos.
export const DetalleObraContext = createContext(true)

export default function EnlaceObra({ href, className, children, ...resto }: ComponentProps<typeof Link>) {
  const verDetalle = useContext(DetalleObraContext)
  if (verDetalle) return <Link href={href} className={className} {...resto}>{children}</Link>
  // Sin enlace: mismo aspecto sin el efecto de «clic».
  const { title, style } = resto as { title?: string; style?: React.CSSProperties }
  return <span className={(className ?? '').replace(/hover:\S+/g, '')} title={title} style={style}>{children}</span>
}
