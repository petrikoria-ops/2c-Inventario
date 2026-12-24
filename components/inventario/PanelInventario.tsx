'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft, FileSpreadsheet, History, Loader2, Printer, MapPin, Pencil, Play, Plus, Save, Smartphone, Trash2, Users, X } from 'lucide-react'
import type { Actividad, Etapa, FilaNoContado, FilaRevision, Propuesto, Proyecto, ZonaInv } from '@/lib/inventario/datos'
import AvanceEnVivo from './AvanceEnVivo'
import RevisionInventario, { type ResumenRevision } from './RevisionInventario'
import { llamar } from '@/lib/inventario/cliente'
import { BADGE_PROYECTO, BADGE_ZONA, NOMBRE_ESTADO_PROYECTO, NOMBRE_ESTADO_ZONA, SIGUIENTE_ESTADO, fechaCorta } from '@/lib/inventario/formato'

interface Persona { id: string; nombre: string; puesto: string }
interface Ubi { id: number; codigo: string; nombre: string | null }

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }


function Barra({ valor, total }: { valor: number; total: number }) {
  const pct = total > 0 ? Math.round((valor / total) * 100) : 0
  return (
    <div className="flex items-center gap-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} /></div>
      <span className="text-xs font-semibold text-slate-700 w-10 text-right">{pct}%</span>
    </div>
  )
}

export default function PanelInventario({ proyecto, lugar, etapas, zonas, gestiona, puedeContar, aprueba, propuestos, revision, resumen, noContados, personas, ubicaciones, veGestion, actividad }: {
  proyecto: Proyecto; lugar: string; etapas: Etapa[]; zonas: ZonaInv[]; gestiona: boolean; puedeContar: boolean; aprueba: boolean
  propuestos: Propuesto[]; revision: FilaRevision[]; resumen: ResumenRevision; noContados: FilaNoContado[]; personas: Persona[]; ubicaciones: Ubi[]; veGestion: boolean; actividad: Actividad | null
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [editandoPlan, setEditandoPlan] = useState(false)
  const [zonaEdit, setZonaEdit] = useState<ZonaInv | 'nueva' | null>(null)

  // Avance en vivo: mientras se cuenta, la página se vuelve a leer sola (no si hay un formulario abierto ni la pestaña está oculta).
  const enConteo = proyecto.estado === 'en_conteo'
  const editando = editandoPlan || zonaEdit != null
  useEffect(() => {
    if (!enConteo || editando) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') router.refresh() }, 20000)
    return () => clearInterval(t)
  }, [enConteo, editando, router])

  const editable = gestiona && ['borrador', 'en_preparacion', 'en_conteo'].includes(proyecto.estado)
  const totUb = zonas.reduce((s, z) => s + z.total, 0)
  const revUb = zonas.reduce((s, z) => s + z.revisadas, 0)
  const siguiente = SIGUIENTE_ESTADO[proyecto.estado]

  async function accion(clave: string, f: () => Promise<{ ok: boolean; json: any }>, mensaje?: string): Promise<boolean> {
    if (ocupado) return false
    setOcupado(clave); setError(null); setOk(null)
    const r = await f()
    setOcupado(null)
    if (!r.ok) { setError(r.json?.error ?? 'No se pudo completar la acción.'); return false }
    if (mensaje) setOk(mensaje)
    router.refresh()
    return true
  }

  async function avanzar() {
    if (!siguiente) return
    if (!window.confirm(`${siguiente.boton}\n\n${siguiente.aviso}`)) return
    await accion('estado', () => llamar(`/api/inventario/${proyecto.id}/estado`, 'POST', { nuevo: siguiente.a }),
      siguiente.a === 'en_conteo' ? 'El conteo está abierto. Cada persona ya puede contar en su zona.' : 'Listo: ahora arma las zonas y asigna a las personas.')
  }

  return (
    <div className="p-5 w-full max-w-4xl">
      <Link href="/inventario" className="inline-flex items-center gap-1 text-sm text-brand-n500 mb-3"><ChevronLeft size={15} /> Todos los inventarios</Link>

      <div className="flex flex-wrap items-start gap-3 mb-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">{proyecto.nombre}</h1>
          <p className="text-sm text-brand-n500">{proyecto.folio} · {lugar}{proyecto.responsable_nombre ? ` · responsable: ${proyecto.responsable_nombre}` : ''}</p>
        </div>
        <span className={`badge ${BADGE_PROYECTO[proyecto.estado] ?? 'badge-gray'}`}>{NOMBRE_ESTADO_PROYECTO[proyecto.estado] ?? proyecto.estado}</span>
      </div>

      {error && <div className="alert alert-red text-sm mb-3" role="alert">{error}</div>}
      {ok && <div className="alert alert-green text-sm mb-3" role="status">{ok}</div>}

      <div className="flex flex-wrap gap-2 mb-5">
        {puedeContar && <Link href={`/inventario/${proyecto.id}/contar`} className="btn btn-primary"><Smartphone size={16} /> Contar desde el celular</Link>}
        {veGestion && proyecto.sesion_id && <a href={`/api/inventario/${proyecto.id}/exportar`} className="btn btn-outline"><FileSpreadsheet size={16} /> Excel</a>}
        {aprueba && proyecto.sesion_id && <Link href={`/inventario/${proyecto.id}/imprimir`} className="btn btn-outline"><Printer size={16} /> Acta</Link>}
        {veGestion && <Link href={`/inventario/${proyecto.id}/bitacora`} className="btn btn-outline"><History size={16} /> Bitácora</Link>}
        {gestiona && siguiente && (
          <button type="button" className="btn btn-success" onClick={avanzar} disabled={!!ocupado}>
            {ocupado === 'estado' ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />} {siguiente.boton}
          </button>
        )}
      </div>

      {proyecto.estado === 'anulado' && <div className="alert alert-yellow text-sm mb-4">Inventario anulado{proyecto.motivo_anulacion ? ': ' + proyecto.motivo_anulacion : ''}. No se tocó el stock.</div>}
      {proyecto.estado === 'cerrado' && <div className="alert alert-green text-sm mb-4">Inventario cerrado el {fechaCorta(proyecto.fecha_real_fin)}. El stock ya se ajustó; una corrección posterior se hace con un ajuste nuevo.</div>}

      {veGestion && ['en_conteo', 'en_revision', 'cerrado'].includes(proyecto.estado) && (
        <AvanceEnVivo proyecto={proyecto} zonas={zonas} actividad={actividad} porResolver={propuestos.filter(q => q.estado === 'propuesto').length} />
      )}

      {aprueba && ['en_conteo', 'en_revision'].includes(proyecto.estado) && (
        <RevisionInventario proyecto={{ id: proyecto.id, estado: proyecto.estado, folio: proyecto.folio }} zonas={zonas} propuestos={propuestos} revision={revision} resumen={resumen} noContados={noContados} />
      )}

      {/* Avance general */}
      <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-bold text-slate-800 text-sm">Avance del conteo</h2>
          <span className="text-xs text-brand-n500">{revUb} de {totUb} ubicaciones revisadas</span>
        </div>
        <Barra valor={revUb} total={totUb} />
        {proyecto.estado === 'en_conteo' && <p className="text-xs text-brand-n500 mt-2">Se actualiza sola cada 20 segundos. Una ubicación cuenta como revisada cuando quien la contó la marca «terminada» (o «vacía»).</p>}
      </section>

      {/* Datos del plan */}
      <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-bold text-slate-800 text-sm">Plan</h2>
          {editable && !editandoPlan && <button type="button" className="btn btn-sm btn-outline" onClick={() => setEditandoPlan(true)}><Pencil size={13} /> Editar</button>}
        </div>
        {editandoPlan
          ? <EditorPlan proyecto={proyecto} personas={personas} ocupado={ocupado === 'plan'} onCancelar={() => setEditandoPlan(false)}
              onGuardar={async cuerpo => { if (await accion('plan', () => llamar(`/api/inventario/${proyecto.id}`, 'PUT', cuerpo), 'Plan guardado.')) setEditandoPlan(false) }} />
          : (
            <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
              <Dato k="Inicio previsto" v={fechaCorta(proyecto.fecha_plan_inicio)} />
              <Dato k="Término previsto" v={fechaCorta(proyecto.fecha_plan_fin)} />
              <Dato k="Inicio real" v={fechaCorta(proyecto.fecha_real_inicio)} />
              <Dato k="Término real" v={fechaCorta(proyecto.fecha_real_fin)} />
              <Dato k="Tolerancia" v={`${proyecto.tolerancia_pct}% o ${proyecto.tolerancia_abs} unidades`} />
              <Dato k="Alcance" v={proyecto.alcance || '—'} />
              {proyecto.notas && <div className="sm:col-span-2"><Dato k="Notas" v={proyecto.notas} /></div>}
            </dl>
          )}
      </section>

      {/* Etapas */}
      <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
        <h2 className="font-bold text-slate-800 text-sm mb-1">Etapas</h2>
        <p className="text-xs text-brand-n500 mb-3">Las etapas marcadas «automática» se calculan solas con el conteo; las demás las actualiza el responsable.</p>
        <ul className="divide-y" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          {etapas.map(e => (
            <FilaEtapa key={e.id} etapa={e} personas={personas} editable={editable} ocupado={ocupado === `etapa${e.id}`}
              onGuardar={cuerpo => accion(`etapa${e.id}`, () => llamar(`/api/inventario/${proyecto.id}/etapas`, 'PUT', { etapa_id: e.id, ...cuerpo }), `«${e.nombre}» actualizada.`)} />
          ))}
        </ul>
      </section>

      {/* Zonas */}
      <section className="rounded-2xl border bg-white p-4" style={BORDE}>
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-bold text-slate-800 text-sm">Zonas y personas</h2>
          {editable && zonaEdit == null && <button type="button" className="btn btn-sm btn-primary" onClick={() => setZonaEdit('nueva')}><Plus size={13} /> Nueva zona</button>}
        </div>
        <p className="text-xs text-brand-n500 mb-3">Cada persona cuenta solo en las ubicaciones de su zona. Una ubicación pertenece a una sola zona.</p>

        {zonaEdit != null && (
          <EditorZona zona={zonaEdit === 'nueva' ? null : zonaEdit} zonas={zonas} ubicaciones={ubicaciones} personas={personas}
            enConteo={proyecto.estado === 'en_conteo'} ocupado={ocupado === 'zona'} onCancelar={() => setZonaEdit(null)}
            onGuardar={async cuerpo => { if (await accion('zona', () => llamar(`/api/inventario/${proyecto.id}/zonas`, 'POST', cuerpo), 'Zona guardada.')) setZonaEdit(null) }} />
        )}

        {zonas.length === 0
          ? <p className="text-sm text-brand-n500">{editable ? 'Aún no hay zonas. Crea la primera con «Nueva zona».' : 'Este inventario no tiene zonas.'}</p>
          : (
            <ul className="space-y-2">
              {zonas.map(z => (
                <li key={z.id} className="rounded-xl border p-3" style={BORDE}>
                  <div className="flex items-center gap-2 mb-1.5">
                    <MapPin size={15} className="text-slate-600" />
                    <span className="font-semibold text-slate-800 text-sm flex-1 min-w-0 truncate">{z.nombre}</span>
                    <span className={`badge ${BADGE_ZONA[z.estado] ?? 'badge-gray'}`}>{NOMBRE_ESTADO_ZONA[z.estado] ?? z.estado}</span>
                    {aprueba && z.estado === 'contada' && ['en_conteo', 'en_revision'].includes(proyecto.estado) && (
                      <button type="button" className="btn btn-sm btn-success" disabled={!!ocupado}
                        onClick={() => accion('apr' + z.id, () => llamar('/api/inventario/' + proyecto.id + '/zonas/' + z.id + '/aprobar', 'POST'), 'Zona «' + z.nombre + '» aprobada.')}>Aprobar</button>
                    )}
                    {editable && (
                      <>
                        <button type="button" className="btn-icon" aria-label={`Editar ${z.nombre}`} onClick={() => setZonaEdit(z)}><Pencil size={14} /></button>
                        {proyecto.estado !== 'en_conteo' && (
                          <button type="button" className="btn-icon" aria-label={`Eliminar ${z.nombre}`} disabled={!!ocupado}
                            onClick={() => { if (window.confirm(`¿Eliminar la zona «${z.nombre}»? Sus ubicaciones quedan libres.`)) accion('del' + z.id, () => llamar(`/api/inventario/${proyecto.id}/zonas?zona_id=${z.id}`, 'DELETE'), 'Zona eliminada.') }}>
                            <Trash2 size={14} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  <Barra valor={z.revisadas} total={z.total} />
                  <p className="text-xs text-brand-n500 mt-1.5">{z.revisadas} de {z.total} ubicaciones revisadas{z.vacias > 0 ? ` (${z.vacias} vacías)` : ''}</p>
                  <p className="text-xs text-slate-700 mt-1.5 flex flex-wrap gap-1">
                    {z.ubicaciones.map(u => <span key={u.id} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium">{u.codigo}</span>)}
                  </p>
                  <p className="text-xs text-slate-700 mt-1.5 flex items-center gap-1 flex-wrap">
                    <Users size={12} className="text-slate-500" />
                    {z.asignados.length === 0 ? <span className="text-amber-800">Sin personas asignadas</span> : z.asignados.map(a => a.nombre).join(', ')}
                  </p>
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  )
}

function Dato({ k, v }: { k: string; v: string }) {
  return <div><dt className="text-xs text-brand-n500">{k}</dt><dd className="text-slate-800">{v}</dd></div>
}

function EditorPlan({ proyecto, personas, ocupado, onGuardar, onCancelar }: {
  proyecto: Proyecto; personas: Persona[]; ocupado: boolean; onCancelar: () => void
  onGuardar: (c: Record<string, unknown>) => void
}) {
  const [nombre, setNombre] = useState(proyecto.nombre)
  const [responsable, setResponsable] = useState(proyecto.responsable_id ?? '')
  const [inicio, setInicio] = useState(proyecto.fecha_plan_inicio ?? '')
  const [fin, setFin] = useState(proyecto.fecha_plan_fin ?? '')
  const [alcance, setAlcance] = useState(proyecto.alcance ?? '')
  const [notas, setNotas] = useState(proyecto.notas ?? '')
  const [tolPct, setTolPct] = useState(String(proyecto.tolerancia_pct))
  const [tolAbs, setTolAbs] = useState(String(proyecto.tolerancia_abs))
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block"><span className="label">Nombre</span><input className="input w-full" value={nombre} maxLength={80} onChange={e => setNombre(e.target.value)} /></label>
        <label className="block"><span className="label">Responsable</span>
          <select className="input w-full" value={responsable} onChange={e => setResponsable(e.target.value)}>
            <option value="">{proyecto.responsable_nombre ? `Sigue: ${proyecto.responsable_nombre}` : 'Sin asignar'}</option>
            {personas.map(p => <option key={p.id} value={p.id}>{p.nombre} · {p.puesto}</option>)}
          </select></label>
        <label className="block"><span className="label">Inicio previsto</span><input type="date" className="input w-full" value={inicio} onChange={e => setInicio(e.target.value)} /></label>
        <label className="block"><span className="label">Término previsto</span><input type="date" className="input w-full" value={fin} onChange={e => setFin(e.target.value)} /></label>
        <label className="block"><span className="label">Tolerancia (%)</span><input className="input w-full" inputMode="decimal" value={tolPct} onChange={e => setTolPct(e.target.value)} /></label>
        <label className="block"><span className="label">Tolerancia (unidades)</span><input className="input w-full" inputMode="decimal" value={tolAbs} onChange={e => setTolAbs(e.target.value)} /></label>
      </div>
      <label className="block"><span className="label">Alcance</span><input className="input w-full" value={alcance} maxLength={500} onChange={e => setAlcance(e.target.value)} /></label>
      <label className="block"><span className="label">Notas</span><textarea className="input w-full" rows={2} value={notas} maxLength={2000} onChange={e => setNotas(e.target.value)} /></label>
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={ocupado} onClick={() => onGuardar({ nombre, responsable_id: responsable || null, inicio: inicio || null, fin: fin || null, alcance, notas, tolerancia_pct: tolPct, tolerancia_abs: tolAbs })}>
          {ocupado ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  )
}

function FilaEtapa({ etapa, personas, editable, ocupado, onGuardar }: {
  etapa: Etapa; personas: Persona[]; editable: boolean; ocupado: boolean; onGuardar: (c: Record<string, unknown>) => void
}) {
  const auto = etapa.modo === 'calculada'
  const [abierta, setAbierta] = useState(false)
  const [responsable, setResponsable] = useState('')
  const [fecha, setFecha] = useState(etapa.fecha_plan ?? '')
  const [pct, setPct] = useState(String(Math.round(etapa.pct)))
  const [notas, setNotas] = useState(etapa.notas ?? '')
  return (
    <li className="py-2.5">
      <div className="flex items-center gap-2">
        <span className="w-6 h-6 rounded-full bg-slate-100 text-xs font-bold text-slate-700 flex items-center justify-center flex-shrink-0">{etapa.orden}</span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-slate-800">{etapa.nombre} {auto && <span className="badge badge-blue ml-1">automática</span>}</div>
          <div className="text-xs text-brand-n500">{etapa.responsable ?? 'Sin responsable'} · {etapa.fecha_plan ? fechaCorta(etapa.fecha_plan) : 'sin fecha'}{etapa.notas ? ` · ${etapa.notas}` : ''}</div>
        </div>
        <div className="w-28 hidden sm:block"><Barra valor={etapa.pct} total={100} /></div>
        {editable && !abierta && <button type="button" className="btn-icon" aria-label={`Editar ${etapa.nombre}`} onClick={() => setAbierta(true)}><Pencil size={14} /></button>}
      </div>
      {abierta && (
        <div className="mt-2 grid sm:grid-cols-4 gap-2 items-end">
          <label className="block sm:col-span-2"><span className="label">Responsable</span>
            <select className="input w-full" value={responsable} onChange={e => setResponsable(e.target.value)}>
              <option value="">{etapa.responsable ? `Sigue: ${etapa.responsable}` : 'Sin asignar'}</option>
              {personas.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select></label>
          <label className="block"><span className="label">Fecha prevista</span><input type="date" className="input w-full" value={fecha} onChange={e => setFecha(e.target.value)} /></label>
          {!auto && <label className="block"><span className="label">Avance (%)</span><input className="input w-full" inputMode="numeric" value={pct} onChange={e => setPct(e.target.value)} /></label>}
          <label className="block sm:col-span-3"><span className="label">Nota</span><input className="input w-full" maxLength={500} value={notas} onChange={e => setNotas(e.target.value)} /></label>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm btn-primary" disabled={ocupado}
              onClick={() => { onGuardar({ responsable_id: responsable || null, fecha_plan: fecha || null, pct: auto ? null : pct, notas }); setAbierta(false) }}>
              {ocupado ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Guardar
            </button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setAbierta(false)}><X size={13} /></button>
          </div>
        </div>
      )}
    </li>
  )
}

function EditorZona({ zona, zonas, ubicaciones, personas, enConteo, ocupado, onGuardar, onCancelar }: {
  zona: ZonaInv | null; zonas: ZonaInv[]; ubicaciones: Ubi[]; personas: Persona[]; enConteo: boolean; ocupado: boolean
  onGuardar: (c: Record<string, unknown>) => void; onCancelar: () => void
}) {
  const [nombre, setNombre] = useState(zona?.nombre ?? '')
  const [ubs, setUbs] = useState<Set<number>>(new Set(zona?.ubicaciones.map(u => u.id) ?? []))
  const [asig, setAsig] = useState<Set<string>>(new Set(zona?.asignados.map(a => a.id) ?? []))
  const [filtro, setFiltro] = useState('')
  const [error, setError] = useState<string | null>(null)

  // Ubicaciones ya tomadas por OTRA zona: no se pueden elegir (la base también lo impide).
  const enOtra = useMemo(() => {
    const m = new Map<number, string>()
    for (const z of zonas) if (z.id !== zona?.id) for (const u of z.ubicaciones) m.set(u.id, z.nombre)
    return m
  }, [zonas, zona])
  const propias = new Set(zona?.ubicaciones.map(u => u.id) ?? [])
  const libres = ubicaciones.filter(u => !enOtra.has(u.id))
  const alternar = <T,>(s: Set<T>, v: T, f: (n: Set<T>) => void) => { const n = new Set(s); n.has(v) ? n.delete(v) : n.add(v); f(n) }
  const personasVis = personas.filter(p => !filtro || p.nombre.toLowerCase().includes(filtro.toLowerCase()))

  function guardar() {
    setError(null)
    if (nombre.trim().length < 2) { setError('Ponle un nombre a la zona (mínimo 2 letras).'); return }
    if (ubs.size === 0) { setError('Elige al menos una ubicación.'); return }
    onGuardar({ zona_id: zona?.id ?? null, nombre, ubicaciones: Array.from(ubs), asignados: Array.from(asig) })
  }

  return (
    <div className="rounded-xl border p-3 mb-3 space-y-3 bg-slate-50" style={BORDE}>
      <h3 className="font-bold text-slate-800 text-sm">{zona ? `Editar «${zona.nombre}»` : 'Nueva zona'}</h3>
      {error && <div className="alert alert-red text-sm">{error}</div>}
      <label className="block"><span className="label">Nombre de la zona</span><input className="input w-full" value={nombre} maxLength={40} onChange={e => setNombre(e.target.value)} placeholder="Pasillo A" /></label>

      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="label mb-0">Ubicaciones ({ubs.size})</span>
          <button type="button" className="text-xs underline" onClick={() => setUbs(new Set(ubs.size === libres.length ? [] : libres.map(u => u.id)))}>
            {ubs.size === libres.length ? 'Quitar todas' : 'Elegir todas las libres'}
          </button>
        </div>
        {enConteo && <p className="text-xs text-amber-800 mb-1">Con el conteo en curso solo se pueden agregar ubicaciones, no quitar.</p>}
        {libres.length === 0
          ? <p className="text-sm text-brand-n500">No quedan ubicaciones libres en este lugar.</p>
          : <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-48 overflow-auto">
              {libres.map(u => (
                <label key={u.id} className="flex items-center gap-2 text-sm rounded-lg border bg-white px-2 py-1.5" style={BORDE}>
                  <input type="checkbox" checked={ubs.has(u.id)} disabled={enConteo && propias.has(u.id)} onChange={() => alternar(ubs, u.id, setUbs)} />
                  <span className="truncate"><b>{u.codigo}</b>{u.nombre ? ` · ${u.nombre}` : ''}</span>
                </label>
              ))}
            </div>}
        {enOtra.size > 0 && <p className="text-xs text-brand-n500 mt-1">{enOtra.size} ubicación(es) ya están en otras zonas y no se muestran.</p>}
      </div>

      <div>
        <span className="label">Quién cuenta en esta zona ({asig.size})</span>
        <input className="input w-full mb-2" value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar persona…" />
        <div className="grid sm:grid-cols-2 gap-1.5 max-h-40 overflow-auto">
          {personasVis.map(p => (
            <label key={p.id} className="flex items-center gap-2 text-sm rounded-lg border bg-white px-2 py-1.5" style={BORDE}>
              <input type="checkbox" checked={asig.has(p.id)} onChange={() => alternar(asig, p.id, setAsig)} />
              <span className="truncate">{p.nombre} <span className="text-brand-n500 text-xs">· {p.puesto}</span></span>
            </label>
          ))}
        </div>
        <p className="text-xs text-brand-n500 mt-1">El jefe de bodega y Gerencia pueden contar en cualquier zona sin estar en esta lista.</p>
      </div>

      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={ocupado} onClick={guardar}>{ocupado ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar zona</button>
        <button type="button" className="btn btn-outline" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  )
}
