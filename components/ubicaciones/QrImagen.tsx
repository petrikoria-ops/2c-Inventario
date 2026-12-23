'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

// QR como SVG (nítido al imprimir a cualquier tamaño). El texto que codifica va solo en el QR, nunca dentro del SVG.
export default function QrImagen({ texto, className, titulo }: { texto: string; className?: string; titulo?: string }) {
  const [svg, setSvg] = useState<string>('')
  useEffect(() => {
    let vivo = true
    QRCode.toString(texto, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then(s => { if (vivo) setSvg(s) })
      .catch(() => { if (vivo) setSvg('') })
    return () => { vivo = false }
  }, [texto])
  return (
    <div
      role="img" aria-label={titulo ?? `Código QR de ${texto}`}
      className={`[&>svg]:w-full [&>svg]:h-full ${className ?? ''}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
