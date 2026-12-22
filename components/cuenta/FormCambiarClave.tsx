'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, KeyRound } from 'lucide-react'
import { useToast } from '@/contexts/ToastContext'
import { validarClave } from '@/lib/auth/clave'

export default function FormCambiarClave() {
  const [actual, setActual] = useState('')
  const [nueva, setNueva] = useState('')
  const [confirmar, setConfirmar] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const { showToast } = useToast()
  const router = useRouter()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const motivo = validarClave(nueva)
    if (motivo) return setError(motivo)
    if (nueva !== confirmar) return setError('Las contraseñas nuevas no coinciden.')
    if (nueva === actual) return setError('La contraseña nueva debe ser distinta de la actual.')
    setLoading(true)
    try {
      const res = await fetch('/api/cuenta/clave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actual, nueva }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'No se pudo cambiar la contraseña.')
      setActual(''); setNueva(''); setConfirmar('')
      showToast('Contraseña actualizada', 'success')
      router.refresh()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={submit} className="panel">
      <div className="panel-header"><h2>Cambiar contraseña</h2></div>
      <div className="p-4 space-y-3 max-w-sm">
        <div>
          <label className="label" htmlFor="clave-actual">Contraseña actual</label>
          <input id="clave-actual" type="password" required autoComplete="current-password" className="input"
            value={actual} onChange={e => setActual(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="clave-nueva">Contraseña nueva</label>
          <input id="clave-nueva" type="password" required autoComplete="new-password" className="input"
            value={nueva} onChange={e => setNueva(e.target.value)}
            placeholder="Mínimo 10, con mayúscula, minúscula y número" />
        </div>
        <div>
          <label className="label" htmlFor="clave-confirmar">Repite la contraseña nueva</label>
          <input id="clave-confirmar" type="password" required autoComplete="new-password" className="input"
            value={confirmar} onChange={e => setConfirmar(e.target.value)} />
        </div>
        {error && <div className="alert alert-red text-sm">{error}</div>}
        <button type="submit" disabled={loading} className="btn btn-primary">
          {loading ? <><Loader2 size={14} className="animate-spin" /> Guardando…</> : <><KeyRound size={14} /> Cambiar contraseña</>}
        </button>
      </div>
    </form>
  )
}
