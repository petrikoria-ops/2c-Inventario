'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, X, Mail, KeyRound } from 'lucide-react'
import { useToast } from '@/contexts/ToastContext'
import { fechaHora } from '@/lib/utils'
import { PUESTOS_POR_DEPARTAMENTO, type NivelAcceso, type Departamento } from '@/lib/auth/permisos'
import type { SolicitudEnrolamiento } from '@/types'
import ClaveTemporalAviso from './ClaveTemporalAviso'

function nivelSugerido(departamento: string, puesto: string): NivelAcceso {
  const lista = PUESTOS_POR_DEPARTAMENTO[departamento as Departamento] ?? []
  return lista.find(p => p.puesto === puesto)?.nivel ?? 'maestro'
}

export default function PanelSolicitudes({ initialData }: { initialData: SolicitudEnrolamiento[] }) {
  const [solicitudes, setSolicitudes] = useState(initialData)
  const [abierta, setAbierta] = useState<number | null>(null)
  const [modo, setModo] = useState<'correo' | 'clave_temporal'>('correo')
  const [nivel, setNivel] = useState<NivelAcceso>('maestro')
  const [claveEmitida, setClaveEmitida] = useState<{ email: string; clave: string } | null>(null)
  const [procesando, setProcesando] = useState(false)
  const { showToast } = useToast()
  const router = useRouter()

  const abrir = (s: SolicitudEnrolamiento) => {
    setAbierta(s.id)
    setModo('correo')
    setNivel(nivelSugerido(s.departamento_solicitado, s.puesto_solicitado))
  }

  const resolver = async (s: SolicitudEnrolamiento, accion: 'aprobar' | 'rechazar') => {
    setProcesando(true)
    try {
      const res = await fetch(`/api/admin/solicitudes/${s.id}/${accion}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nivel_acceso: nivel, modo }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'No se pudo procesar la solicitud')
      setSolicitudes(prev => prev.map(x => x.id === s.id ? { ...x, estado: accion === 'aprobar' ? 'aprobada' : 'rechazada' } : x))
      setAbierta(null)
      if (accion === 'aprobar' && data.clave_temporal) {
        setClaveEmitida({ email: s.email, clave: data.clave_temporal })
        showToast(`Cuenta creada para ${s.email}`, 'success')
      } else {
        showToast(accion === 'aprobar' ? `Se invitó a ${s.email}` : 'Solicitud rechazada', 'success')
      }
      router.refresh()
    } catch (e: any) {
      showToast(e.message, 'error')
    } finally {
      setProcesando(false)
    }
  }

  const pendientes = solicitudes.filter(s => s.estado === 'pendiente')
  const resueltas   = solicitudes.filter(s => s.estado !== 'pendiente')

  return (
    <div className="panel">
      {claveEmitida && (
        <ClaveTemporalAviso email={claveEmitida.email} clave={claveEmitida.clave} onCerrar={() => setClaveEmitida(null)} />
      )}
      <div className="panel-header"><h2>Solicitudes pendientes</h2><span className="badge badge-yellow">{pendientes.length}</span></div>
      {pendientes.length === 0 ? (
        <div className="p-6 text-center text-sm text-brand-n500">No hay solicitudes pendientes.</div>
      ) : (
        <div className="divide-y" style={{ borderColor: 'rgb(var(--bd-hECEEF1))' }}>
          {pendientes.map(s => (
            <div key={s.id} className="p-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-semibold text-sm text-slate-800">{s.nombre_completo} <span className="text-brand-n500 font-normal">— {s.email}</span></div>
                  <div className="text-xs text-brand-n500 mt-0.5">{s.departamento_solicitado} · {s.puesto_solicitado} · {fechaHora(s.creado_en)}</div>
                </div>
                {abierta !== s.id && (
                  <button className="btn btn-primary btn-sm" onClick={() => abrir(s)}>Revisar</button>
                )}
              </div>

              {abierta === s.id && (
                <div className="mt-3 p-3 rounded-lg" style={{ background: 'rgb(var(--bg-hFAFBFC))', border: '1px solid rgb(var(--bd-hE8EAED))' }}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                    <div>
                      <label className="label" htmlFor={`nivel-${s.id}`}>Nivel de acceso a asignar</label>
                      <select id={`nivel-${s.id}`} className="select" value={nivel} onChange={e => setNivel(e.target.value as NivelAcceso)}>
                        <option value="maestro">Maestro</option>
                        <option value="modificador">Modificador (Supervisor)</option>
                        <option value="administrador">Administrador (Jefe de departamento / Visitador)</option>
                        <option value="admin_software">Administrador de software</option>
                        <option value="master">Master (acceso total)</option>
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor={`modo-${s.id}`}>Cómo entrega el acceso</label>
                      <select id={`modo-${s.id}`} className="select" value={modo} onChange={e => setModo(e.target.value as 'correo' | 'clave_temporal')}>
                        <option value="correo">Invitación por correo</option>
                        <option value="clave_temporal">Sin correo: clave temporal</option>
                      </select>
                    </div>
                  </div>
                  <p className="flex items-start gap-1.5 text-xs mb-3 text-brand-n500">
                    {modo === 'correo' ? <Mail size={13} className="flex-shrink-0 mt-0.5" /> : <KeyRound size={13} className="flex-shrink-0 mt-0.5" />}
                    {modo === 'correo'
                      ? 'Le llega un correo con un enlace para crear su contraseña. Tú nunca ves la clave.'
                      : 'Se crea la cuenta con una clave temporal que verás UNA sola vez. Al entrar, el sistema le pedirá definir la suya.'}
                  </p>
                  <div className="flex gap-2">
                    <button disabled={procesando} className="btn btn-success btn-sm" onClick={() => resolver(s, 'aprobar')}>
                      <Check size={13} /> {modo === 'correo' ? 'Aprobar e invitar' : 'Aprobar y crear clave'}
                    </button>
                    <button disabled={procesando} className="btn btn-danger btn-sm" onClick={() => resolver(s, 'rechazar')}>
                      <X size={13} /> Rechazar
                    </button>
                    <button disabled={procesando} className="btn btn-ghost btn-sm ml-auto" onClick={() => setAbierta(null)}>Cancelar</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {resueltas.length > 0 && (
        <>
          <div className="panel-header" style={{ borderTop: '1px solid rgb(var(--bd-hECEEF1))' }}><h2>Historial</h2></div>
          <div className="divide-y" style={{ borderColor: 'rgb(var(--bd-hECEEF1))' }}>
            {resueltas.map(s => (
              <div key={s.id} className="p-3 flex items-center justify-between text-sm">
                <span>{s.nombre_completo} <span className="text-brand-n500">— {s.email}</span></span>
                <span className={`badge ${s.estado === 'aprobada' ? 'badge-green' : 'badge-red'}`}>{s.estado}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
