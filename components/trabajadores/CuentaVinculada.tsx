'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserCog, Check, Unlink } from 'lucide-react'
import { useToast } from '@/contexts/ToastContext'
import { NOMBRE_MODULO, type Modulo } from '@/lib/auth/permisos'

export interface CuentaOpcion { id: string; nombre_completo: string; email: string; puesto: string; vinculadaA: number | null }
export interface PermisoEfectivo { modulo: Modulo; ver: boolean; crear: boolean; modificar: boolean; eliminar: boolean }

interface Props {
  trabajadorId: number
  perfilId: string | null
  cuentas: CuentaOpcion[]
  /** Permisos efectivos de la cuenta vinculada (puesto + excepciones); null si no hay cuenta. */
  efectivos: { nivel: string; accesoTotal: boolean; filas: PermisoEfectivo[] } | null
}

const Si = () => <span className="text-emerald-700 font-semibold" aria-label="sí">✓</span>
const No = () => <span className="text-brand-n500" aria-label="no">—</span>

// Solo lo ve un admin_software / master (la página no lo monta para nadie más).
export default function CuentaVinculada({ trabajadorId, perfilId, cuentas, efectivos }: Props) {
  const [sel, setSel] = useState(perfilId ?? '')
  const [guardando, setGuardando] = useState(false)
  const { showToast } = useToast()
  const router = useRouter()

  const guardar = async (nuevo: string | null) => {
    setGuardando(true)
    try {
      const res = await fetch(`/api/trabajadores/${trabajadorId}/cuenta`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ perfil_id: nuevo }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'No se pudo guardar el vínculo')
      if (nuevo === null) setSel('')
      showToast(nuevo ? 'Cuenta vinculada a la ficha' : 'Vínculo quitado', 'success')
      router.refresh()
    } catch (e: any) {
      showToast(e.message, 'error')
    } finally {
      setGuardando(false)
    }
  }

  const visibles = efectivos?.filas.filter(f => f.ver || f.crear || f.modificar || f.eliminar) ?? []

  return (
    <div className="panel">
      <div className="panel-header"><h2 className="flex items-center gap-2"><UserCog size={15} /> Cuenta de acceso</h2></div>
      <div className="p-4 space-y-4">
        <p className="text-xs text-brand-n500">
          Opcional: vincula esta ficha con la cuenta con la que la persona entra al sistema. Una cuenta solo puede estar en una ficha.
        </p>
        <div className="flex gap-2 flex-wrap items-end">
          <div className="min-w-[16rem] flex-1">
            <label className="label" htmlFor="cuenta-vinculada">Cuenta</label>
            <select id="cuenta-vinculada" className="select" value={sel} onChange={e => setSel(e.target.value)}>
              <option value="">— Sin cuenta vinculada —</option>
              {cuentas.map(c => (
                <option key={c.id} value={c.id} disabled={c.vinculadaA !== null && c.vinculadaA !== trabajadorId}>
                  {c.nombre_completo} · {c.email} · {c.puesto}{c.vinculadaA !== null && c.vinculadaA !== trabajadorId ? ' (ya vinculada a otra ficha)' : ''}
                </option>
              ))}
            </select>
          </div>
          <button className="btn btn-success btn-sm" disabled={guardando || sel === (perfilId ?? '') || sel === ''} onClick={() => guardar(sel)}>
            <Check size={12} /> Vincular
          </button>
          {perfilId && (
            <button className="btn btn-outline btn-sm" disabled={guardando} onClick={() => guardar(null)}>
              <Unlink size={12} /> Quitar vínculo
            </button>
          )}
        </div>

        {efectivos && (
          <div>
            <h3 className="text-sm font-semibold text-slate-800 mb-1">Permisos efectivos</h3>
            {efectivos.accesoTotal ? (
              <p className="text-sm text-brand-n500">
                Nivel <b>{efectivos.nivel}</b>: acceso total a todos los módulos (no depende de la matriz de permisos).
              </p>
            ) : visibles.length === 0 ? (
              <p className="text-sm text-brand-n500">Esta cuenta no tiene permisos sobre ningún módulo.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-brand-n500">
                      <th className="py-1 pr-3 font-medium">Módulo</th>
                      <th className="py-1 px-2 font-medium text-center">Ver</th>
                      <th className="py-1 px-2 font-medium text-center">Crear</th>
                      <th className="py-1 px-2 font-medium text-center">Modificar</th>
                      <th className="py-1 px-2 font-medium text-center">Eliminar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibles.map(f => (
                      <tr key={f.modulo} className="border-t" style={{ borderColor: 'rgb(var(--bd-hECEEF1))' }}>
                        <td className="py-1 pr-3">{NOMBRE_MODULO[f.modulo] ?? f.modulo}</td>
                        <td className="py-1 px-2 text-center">{f.ver ? <Si /> : <No />}</td>
                        <td className="py-1 px-2 text-center">{f.crear ? <Si /> : <No />}</td>
                        <td className="py-1 px-2 text-center">{f.modificar ? <Si /> : <No />}</td>
                        <td className="py-1 px-2 text-center">{f.eliminar ? <Si /> : <No />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

