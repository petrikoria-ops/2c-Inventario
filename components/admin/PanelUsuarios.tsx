'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil, Check, X, Power, Mail, KeyRound } from 'lucide-react'
import ClaveTemporalAviso from './ClaveTemporalAviso'
import { useToast } from '@/contexts/ToastContext'
import { PUESTOS_POR_DEPARTAMENTO, type Perfil, type NivelAcceso, type Departamento } from '@/lib/auth/permisos'

const NOMBRE_DEPARTAMENTO: Record<Departamento, string> = {
  bodega: 'Bodega', taller: 'Taller', oficina_tecnica: 'Oficina Técnica',
  prevencion: 'Prevención', rrhh: 'Recursos Humanos', directiva: 'Directiva',
  admin_software: 'Administración de software',
}

const DEPARTAMENTOS = Object.keys(PUESTOS_POR_DEPARTAMENTO) as Departamento[]

export default function PanelUsuarios({ initialData, miId, miNivel }: { initialData: Perfil[]; miId: string; miNivel: NivelAcceso }) {
  const [usuarios, setUsuarios] = useState(initialData)
  const [editando, setEditando] = useState<string | null>(null)
  const [form, setForm] = useState<{
    departamento: Departamento; puesto: string; nivel_acceso: NivelAcceso
    sec_licencia_numero: string; sec_licencia_clase: string; sec_licencia_vencimiento: string
    puede_enviar_mensajes: boolean
  }>({
    departamento: 'bodega', puesto: '', nivel_acceso: 'maestro',
    sec_licencia_numero: '', sec_licencia_clase: '', sec_licencia_vencimiento: '',
    puede_enviar_mensajes: false,
  })
  const [guardando, setGuardando] = useState(false)
  const [enviando, setEnviando] = useState<string | null>(null)
  const [claveEmitida, setClaveEmitida] = useState<{ email: string; clave: string } | null>(null)
  const { showToast } = useToast()
  const router = useRouter()

  const abrir = (u: Perfil) => {
    setEditando(u.id)
    setForm({
      departamento: u.departamento, puesto: u.puesto, nivel_acceso: u.nivel_acceso,
      sec_licencia_numero: u.sec_licencia_numero ?? '',
      sec_licencia_clase: u.sec_licencia_clase ?? '',
      sec_licencia_vencimiento: u.sec_licencia_vencimiento ?? '',
      puede_enviar_mensajes: u.puede_enviar_mensajes ?? false,
    })
  }

  const requiereLicenciaSec = form.nivel_acceso === 'administrador' || form.nivel_acceso === 'modificador'

  const guardar = async (id: string) => {
    setGuardando(true)
    try {
      const payload = {
        departamento: form.departamento, puesto: form.puesto, nivel_acceso: form.nivel_acceso,
        sec_licencia_numero: requiereLicenciaSec ? (form.sec_licencia_numero.trim() || null) : null,
        sec_licencia_clase: requiereLicenciaSec ? (form.sec_licencia_clase.trim() || null) : null,
        sec_licencia_vencimiento: requiereLicenciaSec ? (form.sec_licencia_vencimiento || null) : null,
        puede_enviar_mensajes: form.puede_enviar_mensajes,
      }
      const res = await fetch(`/api/admin/usuarios/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'No se pudo actualizar')
      setUsuarios(prev => prev.map(u => u.id === id ? { ...u, ...payload } : u))
      setEditando(null)
      showToast('Usuario actualizado', 'success')
      router.refresh()
    } catch (e: any) {
      showToast(e.message, 'error')
    } finally {
      setGuardando(false)
    }
  }

  const toggleActivo = async (u: Perfil) => {
    if (u.id === miId) { showToast('No puedes desactivar tu propia cuenta.', 'error'); return }
    if (u.activo && !confirm(`¿Desactivar a ${u.nombre_completo}? Perderá acceso al sistema.`)) return
    try {
      const res = await fetch(`/api/admin/usuarios/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activo: !u.activo }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'No se pudo actualizar')
      setUsuarios(prev => prev.map(x => x.id === u.id ? { ...x, activo: !x.activo } : x))
      showToast(u.activo ? 'Usuario desactivado' : 'Usuario reactivado', 'success')
      router.refresh()
    } catch (e: any) {
      showToast(e.message, 'error')
    }
  }

  // «Reenviar acceso»: correo (invitación o restablecer) o clave temporal para quien no tiene correo.
  const reenviarAcceso = async (u: Perfil, modo: 'correo' | 'clave_temporal') => {
    const aviso = modo === 'correo'
      ? `¿Enviar a ${u.email} un correo para que defina su contraseña?`
      : `¿Generar una clave temporal para ${u.nombre_completo}? Su contraseña actual dejará de funcionar y tendrá que definir una nueva al entrar.`
    if (!confirm(aviso)) return
    setEnviando(u.id + modo)
    try {
      const res = await fetch(`/api/admin/usuarios/${u.id}/acceso`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modo }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'No se pudo reenviar el acceso')
      setUsuarios(prev => prev.map(x => x.id === u.id ? { ...x, debe_cambiar_clave: true } : x))
      if (data.clave_temporal) setClaveEmitida({ email: u.email, clave: data.clave_temporal })
      showToast(modo === 'correo' ? `Correo enviado a ${u.email}` : 'Clave temporal generada', 'success')
    } catch (e: any) {
      showToast(e.message, 'error')
    } finally {
      setEnviando(null)
    }
  }

  const puestos = PUESTOS_POR_DEPARTAMENTO[form.departamento] ?? []

  return (
    <div className="panel">
      {claveEmitida && (
        <ClaveTemporalAviso email={claveEmitida.email} clave={claveEmitida.clave} onCerrar={() => setClaveEmitida(null)} />
      )}
      <div className="panel-header"><h2>Usuarios</h2><span className="badge badge-gray">{usuarios.length}</span></div>
      <div className="divide-y" style={{ borderColor: 'rgb(var(--bd-hECEEF1))' }}>
        {usuarios.map(u => (
          <div key={u.id} className={`p-3 ${!u.activo ? 'opacity-50' : ''}`}>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-800 truncate">
                  {u.nombre_completo} <span className="text-brand-n500 font-normal">— {u.email}</span>
                  {!u.activo && <span className="badge badge-gray ml-2">Inactivo</span>}
                  {u.debe_cambiar_clave && <span className="badge badge-yellow ml-2" title="Aún no define su propia contraseña">Acceso sin terminar</span>}
                </div>
                <div className="text-xs text-brand-n500">
                  {NOMBRE_DEPARTAMENTO[u.departamento] ?? u.departamento} · {u.puesto} · <span className="font-medium">{u.nivel_acceso}</span>
                  {u.puede_enviar_mensajes && !(u.nivel_acceso === 'master' || u.nivel_acceso === 'admin_software') && (
                    <span className="badge badge-green ml-2">Puede enviar mensajes</span>
                  )}
                </div>
              </div>
              {editando !== u.id && (
                <div className="flex gap-2 flex-shrink-0">
                  <button className="btn btn-outline btn-sm" onClick={() => abrir(u)}><Pencil size={12} /> Editar</button>
                  {u.id !== miId && u.activo && (u.nivel_acceso !== 'master' || miNivel === 'master') && (
                    <>
                      <button className="btn btn-outline btn-sm" disabled={enviando !== null} onClick={() => reenviarAcceso(u, 'correo')}
                        title="Manda un correo para que la persona defina su contraseña">
                        <Mail size={12} /> Reenviar acceso
                      </button>
                      <button className="btn btn-outline btn-sm" disabled={enviando !== null} onClick={() => reenviarAcceso(u, 'clave_temporal')}
                        title="Genera una clave temporal (para quien no tiene correo)">
                        <KeyRound size={12} /> Clave temporal
                      </button>
                    </>
                  )}
                  {u.id !== miId && (
                    <button className="btn btn-sm" style={{ color: u.activo ? '#DC2626' : '#059669' }} onClick={() => toggleActivo(u)}>
                      <Power size={12} /> {u.activo ? 'Desactivar' : 'Reactivar'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {editando === u.id && (
              <div className="mt-3 p-3 rounded-lg grid grid-cols-1 sm:grid-cols-3 gap-3" style={{ background: 'rgb(var(--bg-hFAFBFC))', border: '1px solid rgb(var(--bd-hE8EAED))' }}>
                <div>
                  <label className="label" htmlFor={`depto-${u.id}`}>Departamento</label>
                  <select id={`depto-${u.id}`} className="select" value={form.departamento}
                    onChange={e => setForm(f => ({ ...f, departamento: e.target.value as Departamento, puesto: '' }))}>
                    {DEPARTAMENTOS.map(d => <option key={d} value={d}>{NOMBRE_DEPARTAMENTO[d]}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`puesto-${u.id}`}>Puesto</label>
                  <select id={`puesto-${u.id}`} className="select" value={form.puesto}
                    onChange={e => setForm(f => ({ ...f, puesto: e.target.value }))}>
                    <option value="">— Selecciona —</option>
                    {puestos.map(p => <option key={p.puesto} value={p.puesto}>{p.puesto}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`nivel-${u.id}`}>Nivel de acceso</label>
                  <select id={`nivel-${u.id}`} className="select" value={form.nivel_acceso}
                    disabled={u.id === miId}
                    title={u.id === miId ? 'No puedes cambiar tu propio nivel de acceso.' : undefined}
                    onChange={e => setForm(f => ({ ...f, nivel_acceso: e.target.value as NivelAcceso }))}>
                    <option value="maestro">Maestro</option>
                    <option value="modificador">Modificador (Supervisor)</option>
                    <option value="administrador">Administrador (Jefe de departamento / Visitador)</option>
                    <option value="admin_software">Administrador de software</option>
                    {miNivel === 'master' && <option value="master">Master</option>}
                  </select>
                  {u.id === miId && <p className="text-xs text-brand-n500 mt-1">No puedes cambiar tu propio nivel.</p>}
                </div>
                <div className="sm:col-span-3 pt-2 border-t" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                  <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={form.puede_enviar_mensajes}
                      onChange={e => setForm(f => ({ ...f, puede_enviar_mensajes: e.target.checked }))} />
                    Puede enviar mensajes
                  </label>
                  <p className="text-xs text-brand-n500 mt-1">
                    Gerente y Administrador de software ya pueden enviar por su nivel — esto le da el permiso puntualmente a cualquier otra persona, sin cambiarle el nivel de acceso.
                  </p>
                </div>
                {requiereLicenciaSec && (
                  <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                    <div className="sm:col-span-3 text-xs font-medium text-brand-n500">Licencia SEC</div>
                    <div>
                      <label className="label" htmlFor={`sec-numero-${u.id}`}>N° de licencia</label>
                      <input id={`sec-numero-${u.id}`} className="input" value={form.sec_licencia_numero}
                        onChange={e => setForm(f => ({ ...f, sec_licencia_numero: e.target.value }))} />
                    </div>
                    <div>
                      <label className="label" htmlFor={`sec-clase-${u.id}`}>Clase</label>
                      <input id={`sec-clase-${u.id}`} className="input" placeholder="Ej: A, B, C, D"
                        value={form.sec_licencia_clase}
                        onChange={e => setForm(f => ({ ...f, sec_licencia_clase: e.target.value }))} />
                    </div>
                    <div>
                      <label className="label" htmlFor={`sec-vencimiento-${u.id}`}>Vencimiento</label>
                      <input id={`sec-vencimiento-${u.id}`} type="date" className="input"
                        value={form.sec_licencia_vencimiento}
                        onChange={e => setForm(f => ({ ...f, sec_licencia_vencimiento: e.target.value }))} />
                    </div>
                  </div>
                )}
                <div className="sm:col-span-3 flex gap-2">
                  <button disabled={guardando || !form.puesto} className="btn btn-success btn-sm" onClick={() => guardar(u.id)}>
                    <Check size={12} /> Guardar
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditando(null)}><X size={12} /> Cancelar</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
