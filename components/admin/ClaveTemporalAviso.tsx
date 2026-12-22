'use client'
import { useState } from 'react'
import { KeyRound, Copy, Check, X } from 'lucide-react'

// Muestra una clave temporal UNA sola vez. No se guarda en ningún lado: si se
// cierra sin copiarla hay que generar otra («Reenviar acceso» → clave temporal).
export default function ClaveTemporalAviso({ email, clave, onCerrar }: { email: string; clave: string; onCerrar: () => void }) {
  const [copiada, setCopiada] = useState(false)

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(clave)
      setCopiada(true)
    } catch {
      // Sin permiso de portapapeles: la clave sigue visible para anotarla.
    }
  }

  return (
    <div className="alert alert-yellow m-3 text-sm" role="status">
      <div className="flex items-start gap-2">
        <KeyRound size={16} className="flex-shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Clave temporal de {email}</div>
          <div className="mt-1 flex items-center gap-2 flex-wrap">
            <code className="px-2 py-1 rounded bg-white border text-base tracking-wide select-all">{clave}</code>
            <button className="btn btn-outline btn-sm" onClick={copiar}>
              {copiada ? <><Check size={12} /> Copiada</> : <><Copy size={12} /> Copiar</>}
            </button>
          </div>
          <p className="text-xs mt-2">
            Entrégasela en persona. <b>No se vuelve a mostrar.</b> Al entrar con ella, el sistema le exigirá definir su propia contraseña.
          </p>
        </div>
        <button className="btn btn-ghost btn-sm flex-shrink-0" onClick={onCerrar} aria-label="Cerrar aviso"><X size={13} /></button>
      </div>
    </div>
  )
}
