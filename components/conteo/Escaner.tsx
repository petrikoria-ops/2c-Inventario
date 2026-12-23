'use client'

import { useEffect, useRef, useState } from 'react'
import { X, Camera } from 'lucide-react'

// Lector con la cámara del celular (QR y códigos de barras). Usa @zxing/browser (decodifica el video con
// JavaScript), así funciona también en Safari de iPhone y Chrome de Android, que no tienen BarcodeDetector.
// Requisitos del navegador: página en HTTPS y permiso de cámara (ver Permissions-Policy en next.config.mjs).
// Si no hay cámara o se niega el permiso, se avisa y la persona sigue con la pistola o escribiendo.
export default function Escaner({ titulo, onLectura, onCerrar }: { titulo: string; onLectura: (texto: string) => void; onCerrar: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [listo, setListo] = useState(false)
  // La última lectura se ignora si se repite en menos de 1,5 s (el video lee varias veces el mismo código).
  const ultima = useRef<{ t: string; en: number }>({ t: '', en: 0 })
  const alLeer = useRef(onLectura)
  alLeer.current = onLectura

  useEffect(() => {
    let parar: (() => void) | null = null
    let cancelado = false

    async function iniciar() {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Este navegador no permite usar la cámara aquí (hace falta HTTPS). Usa la pistola o escribe el código.')
        return
      }
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser')
        if (cancelado || !video.current) return
        const lector = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 150 })
        const controles = await lector.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: 'environment' } } },
          video.current,
          (resultado) => {
            if (!resultado) return
            const texto = resultado.getText()
            const ahora = Date.now()
            if (texto === ultima.current.t && ahora - ultima.current.en < 1500) return
            ultima.current = { t: texto, en: ahora }
            try { navigator.vibrate?.(60) } catch { /* algunos navegadores no vibran */ }
            alLeer.current(texto)
          },
        )
        if (cancelado) { controles.stop(); return }
        parar = () => controles.stop()
        setListo(true)
      } catch (e: any) {
        const nombre = e?.name ?? ''
        setError(
          nombre === 'NotAllowedError' || nombre === 'SecurityError'
            ? 'No diste permiso a la cámara. Actívalo en los ajustes del navegador para este sitio, o usa la pistola / escribe el código.'
            : nombre === 'NotFoundError' || nombre === 'OverconstrainedError'
              ? 'No se encontró una cámara en este aparato.'
              : 'No se pudo abrir la cámara. Usa la pistola o escribe el código.',
        )
      }
    }
    iniciar()
    return () => { cancelado = true; parar?.() }
  }, [])

  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex flex-col" role="dialog" aria-label={titulo}>
      <div className="flex items-center justify-between p-3 text-white">
        <div className="flex items-center gap-2 font-semibold text-sm"><Camera size={16} /> {titulo}</div>
        <button type="button" onClick={onCerrar} className="p-2 rounded-lg bg-white/15" aria-label="Cerrar cámara"><X size={18} /></button>
      </div>
      <div className="flex-1 relative flex items-center justify-center">
        {error ? (
          <p className="text-white text-sm text-center px-6 max-w-sm">{error}</p>
        ) : (
          <>
            <video ref={video} className="w-full h-full object-cover" playsInline muted autoPlay />
            <div className="absolute inset-x-10 top-1/3 h-1/3 border-2 border-white/80 rounded-xl pointer-events-none" />
            {!listo && <p className="absolute bottom-6 text-white/80 text-xs">Abriendo la cámara…</p>}
          </>
        )}
      </div>
      <p className="p-3 text-center text-white/70 text-xs">Apunta al QR o al código. Se lee solo.</p>
    </div>
  )
}
