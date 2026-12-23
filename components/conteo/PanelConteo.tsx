'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ClipboardCheck, Download, Play, RotateCcw, Lock, Ban, Loader2, AlertTriangle, CheckCircle2, UserPlus, Link2, Trash2, MapPin } from 'lucide-react'
import { num, NOMBRE_ESTADO } from '@/lib/conteo/formato'
import type { Sesion, ZonaDato, ReconteoDato } from '@/lib/conteo/datos'

interface Dif {
  o_ubicacion_id: number; o_ubicacion_codigo: string; o_material_id: number; o_material_codigo: string; o_descripcion: string; o_unidad: string
  o_contado: number | string | null; o_stock_sistema: number | string; o_diferencia: number | string | null; o_movido: boolean; o_ronda: number | null; o_aplicada: boolean
}
interface Revisar { id: number; ubicacion: string; codigo: string | null; descripcion: string | null; cantidad: number; por: string | null }
interface Persona { id: string; nombre: string; puesto: string }

async function llamar(url: string, metodo: string, cuerpo: unknown) {
  try {
    const res = await fetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    return { ok: res.ok, json: await res.json().catch(() => ({})) }
  } catch { return { ok: false, json: { error: 'Sin conexión. Inténtalo de nuevo.' } } }
}

export default function PanelConteo(p: {
  sesion: Sesion; zonas: ZonaDato[]; asignados: { id: string; nombre: string }[]; reconteo: ReconteoDato[]; porRevisar: Revisar[]
  diferencias: Dif[]; ajustes: number; aprueba: boolean; gestiona: boolean; puedeContar: boolean
  personas: Persona[]; ubicacionesLibres: { id: number; codigo: string; nombre: string | null }[]
}) {
  const router = useRouter()
  const { sesion } = p
  const abierto = sesion.estado === 'abierta' || sesion.estado === 'en_revision'
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)
  const [soloDif, setSoloDif] = useState(true)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [ceros, setCeros] = useState(false)
  const [editAsig, setEditAsig] = useState(false)
  const [asig, setAsig] = useState<Set<string>>(new Set(p.asignados.map(a => a.id)))
  const [buscarMat, setBuscarMat] = useState<{ linea: number; q: string; res: { id: number; codigo: string; descripcion: string }[] } | null>(null)

  const zonasPend = p.zonas.filter(z => !z.terminada).length
  const hayDif = p.diferencias.filter(d => !d.o_aplicada && (d.o_contado == null || Number(d.o_diferencia) !== 0))
  const lista = useMemo(() => (soloDif ? hayDif : p.diferencias), [soloDif, hayDif, p.diferencias])
  const clave = (d: Dif) => `${d.o_ubicacion_id}:${d.o_material_id}`
  const pendReconteo = p.reconteo.filter(r => !r.hecho).length

  async function accion(nombre: string, cuerpo: Record<string, unknown>, textoOk: string, confirmar?: string) {
    if (ocupado) return
    if (confirmar && !window.confirm(confirmar)) return
    setOcupado(nombre); setMsg(null)
    const r = await llamar(`/api/conteo/${sesion.id}`, 'PATCH', { accion: nombre, ...cuerpo })
    setOcupado(null)
    if (!r.ok) { setMsg({ tipo: 'error', texto: r.json.error ?? 'No se pudo completar.' }); return }
    let t = textoOk
    if (nombre === 'cerrar') {
      const j = r.json
      t = j.estado === 'cerrada'
        ? `Conteo cerrado: ${j.ajustados} ajustes, ${j.reubicados} ubicaciones asignadas, ${j.sin_diferencia} sin diferencia${j.sin_ubicar_a_cero ? `, ${j.sin_ubicar_a_cero} sin ubicar dados por no encontrados` : ''}.`
        : `Se aplicó lo que estaba claro (${j.ajustados} ajustes, ${j.reubicados} ubicados). ${j.a_reconteo} materiales quedaron para reconteo (ronda ${j.ronda}): su stock cambió después de contar o no se contaron.`
    }
    setMsg({ tipo: 'ok', texto: t }); setSel(new Set()); router.refresh()
  }

  async function zona(ubicacionId: number, terminada: boolean) {
    const r = await llamar(`/api/conteo/${sesion.id}/zona`, 'POST', { ubicacion_id: ubicacionId, terminada })
    if (!r.ok) { setMsg({ tipo: 'error', texto: r.json.error ?? 'No se pudo.' }); return }
    router.refresh()
  }

  async function buscarMaterial(linea: number, q: string) {
    setBuscarMat({ linea, q, res: [] })
    if (q.trim().length < 2) return
    try {
      const r = await fetch(`/api/conteo/buscar?q=${encodeURIComponent(q)}`)
      const j = await r.json().catch(() => ({}))
      setBuscarMat({ linea, q, res: j.materiales ?? [] })
    } catch { /* sin señal */ }
  }

  async function resolver(linea: number, materialId: number | null) {
    const r = await llamar(`/api/conteo/${sesion.id}/resolver`, 'POST', { linea_id: linea, material_id: materialId })
    if (!r.ok) { setMsg({ tipo: 'error', texto: r.json.error ?? 'No se pudo.' }); return }
    setBuscarMat(null); setMsg({ tipo: 'ok', texto: materialId ? 'Línea vinculada al material.' : 'Línea descartada.' }); router.refresh()
  }

  return (
    <div className="p-5 w-full max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}><ClipboardCheck size={18} /></div>
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">{sesion.nombre}</h1>
          <p className="text-sm text-brand-n500">{sesion.folio} · {NOMBRE_ESTADO[sesion.estado]}{sesion.ronda > 1 ? ` · ronda ${sesion.ronda}` : ''}{sesion.es_general ? ' · inventario general' : ''} · creado por {sesion.creado_por_nombre ?? '—'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {abierto && p.puedeContar && <Link href={`/conteo/${sesion.id}/contar`} className="btn btn-primary"><Play size={16} /> Contar</Link>}
          <a href={`/api/conteo/${sesion.id}/exportar`} className="btn btn-outline"><Download size={16} /> Excel</a>
        </div>
      </div>

      {msg && <div className={`alert text-sm ${msg.tipo === 'ok' ? 'alert-green' : 'alert-red'}`} role="status">{msg.texto}</div>}

      {/* Progreso por zona */}
      <section className="rounded-2xl border bg-white p-4" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-bold text-slate-800 text-sm">Avance por ubicación ({p.zonas.length - zonasPend} de {p.zonas.length} terminadas)</h2>
        </div>
        <div className="h-2 rounded-full bg-slate-100 overflow-hidden mb-3"><div className="h-full bg-emerald-600" style={{ width: `${p.zonas.length ? ((p.zonas.length - zonasPend) / p.zonas.length) * 100 : 0}%` }} /></div>
        <ul className="grid sm:grid-cols-2 gap-2">
          {p.zonas.map(z => (
            <li key={z.ubicacion_id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              <MapPin size={14} className={z.terminada ? 'text-emerald-700' : 'text-slate-500'} />
              <span className="flex-1 min-w-0 truncate"><b>{z.codigo}</b>{z.nombre ? ` · ${z.nombre}` : ''}
                <span className="block text-xs text-brand-n500">{z.contados} materiales{z.lineas_revisar ? ` · ${z.lineas_revisar} por revisar` : ''}{z.terminada ? ` · terminada${z.terminada_por ? ` por ${z.terminada_por}` : ''}` : ''}</span></span>
              {z.terminada && p.aprueba && abierto && <button type="button" className="btn btn-sm btn-outline" onClick={() => zona(z.ubicacion_id, false)}>Reabrir</button>}
              {!z.terminada && p.puedeContar && abierto && <button type="button" className="btn btn-sm btn-outline" onClick={() => { if (window.confirm(`¿Marcar ${z.codigo} como terminada?`)) zona(z.ubicacion_id, true) }}>Terminar</button>}
            </li>
          ))}
        </ul>
        {abierto && p.gestiona && p.ubicacionesLibres.length > 0 && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <select className="input" id="agregar-ub" defaultValue="">
              <option value="">Agregar otra ubicación…</option>
              {p.ubicacionesLibres.map(u => <option key={u.id} value={u.id}>{u.codigo}{u.nombre ? ` · ${u.nombre}` : ''}</option>)}
            </select>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => { const v = Number((document.getElementById('agregar-ub') as HTMLSelectElement).value); if (v) accion('agregar_ubicaciones', { ubicaciones: [v] }, 'Ubicación agregada.') }}>Agregar</button>
          </div>
        )}
      </section>

      {/* Personas */}
      <section className="rounded-2xl border bg-white p-4" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-bold text-slate-800 text-sm">Quién cuenta</h2>
          {abierto && p.gestiona && <button type="button" className="btn btn-sm btn-outline" onClick={() => setEditAsig(!editAsig)}><UserPlus size={14} /> {editAsig ? 'Cerrar' : 'Cambiar'}</button>}
        </div>
        {!editAsig ? (
          <p className="text-sm text-slate-700">{p.asignados.length ? p.asignados.map(a => a.nombre).join(', ') : 'Nadie asignado todavía (el jefe de bodega y Gerencia siempre pueden contar).'}</p>
        ) : (
          <div className="space-y-2">
            <div className="grid sm:grid-cols-2 gap-1.5 max-h-56 overflow-auto">
              {p.personas.map(x => (
                <label key={x.id} className="flex items-center gap-2 text-sm rounded-lg border px-2 py-1.5" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                  <input type="checkbox" checked={asig.has(x.id)} onChange={() => { const n = new Set(asig); n.has(x.id) ? n.delete(x.id) : n.add(x.id); setAsig(n) }} />
                  <span className="truncate">{x.nombre} <span className="text-brand-n500 text-xs">· {x.puesto}</span></span>
                </label>
              ))}
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => accion('asignar', { asignados: Array.from(asig) }, 'Personas actualizadas.').then(() => setEditAsig(false))}>Guardar</button>
          </div>
        )}
      </section>

      {/* Líneas por revisar */}
      {p.porRevisar.length > 0 && (
        <section className="rounded-2xl border bg-white p-4" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <h2 className="font-bold text-slate-800 text-sm mb-1 flex items-center gap-1"><AlertTriangle size={14} className="text-amber-700" /> Materiales no registrados («por revisar»): {p.porRevisar.length}</h2>
          <p className="text-xs text-brand-n500 mb-2">Mientras queden, el conteo no se puede cerrar. {p.aprueba ? 'Vincula cada uno a un material existente o descártalo.' : 'El jefe de bodega los resuelve.'}</p>
          <ul className="space-y-2">
            {p.porRevisar.map(l => (
              <li key={l.id} className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                <div><b>{l.ubicacion}</b> · {l.codigo ?? 'Sin código'} · {l.descripcion ?? 'sin descripción'} × {num(l.cantidad)} <span className="text-xs text-brand-n500">({l.por})</span></div>
                {p.aprueba && abierto && (
                  <div className="mt-2 space-y-1">
                    <div className="flex gap-2">
                      <input className="input flex-1" placeholder="Buscar el material por código o nombre…" value={buscarMat?.linea === l.id ? buscarMat.q : ''} onChange={e => buscarMaterial(l.id, e.target.value)} />
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => { if (window.confirm('¿Descartar esta línea? No se tendrá en cuenta en el conteo.')) resolver(l.id, null) }}><Trash2 size={13} /> Descartar</button>
                    </div>
                    {buscarMat?.linea === l.id && buscarMat.res.map(m => (
                      <button key={m.id} type="button" className="block w-full text-left text-xs px-2 py-1 rounded hover:bg-slate-50" onClick={() => resolver(l.id, m.id)}><Link2 size={11} className="inline mr-1" /><b>{m.codigo}</b> · {m.descripcion}</button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Revisión (solo jefe de bodega / Gerencia) */}
      {p.aprueba && (
        <section className="rounded-2xl border bg-white p-4 space-y-3" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-800 text-sm">Diferencias (contado vs sistema, por ubicación)</h2>
            <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={soloDif} onChange={e => setSoloDif(e.target.checked)} /> Solo con diferencia ({hayDif.length})</label>
          </div>
          {lista.length === 0 ? (
            <p className="text-sm text-brand-n500">{p.diferencias.length === 0 ? 'Todavía no hay nada contado.' : 'Sin diferencias.'}</p>
          ) : (
            <div className="overflow-auto max-h-[28rem] rounded-lg border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 sticky top-0"><tr>
                  {abierto && <th className="p-2 w-8"></th>}<th className="p-2 text-left">Ubicación</th><th className="p-2 text-left">Material</th>
                  <th className="p-2 text-right">Contado</th><th className="p-2 text-right">Sistema</th><th className="p-2 text-right">Dif.</th><th className="p-2 text-left">Nota</th></tr></thead>
                <tbody>
                  {lista.map(d => {
                    const dif = d.o_diferencia == null ? null : Number(d.o_diferencia)
                    return (
                      <tr key={clave(d)} className="border-t" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
                        {abierto && <td className="p-2"><input type="checkbox" disabled={d.o_aplicada} checked={sel.has(clave(d))} onChange={() => { const n = new Set(sel); n.has(clave(d)) ? n.delete(clave(d)) : n.add(clave(d)); setSel(n) }} aria-label="Elegir para recontar" /></td>}
                        <td className="p-2 font-semibold">{d.o_ubicacion_codigo}</td>
                        <td className="p-2"><b>{d.o_material_codigo}</b> <span className="text-slate-600">{d.o_descripcion}</span></td>
                        <td className="p-2 text-right">{d.o_contado == null ? <i className="text-amber-700">no contado</i> : num(d.o_contado)}</td>
                        <td className="p-2 text-right">{num(d.o_stock_sistema)}</td>
                        <td className={`p-2 text-right font-bold ${dif == null || dif === 0 ? '' : dif > 0 ? 'text-emerald-700' : 'text-red-700'}`}>{dif == null ? '—' : (dif > 0 ? '+' : '') + num(dif)}</td>
                        <td className="p-2 text-xs text-brand-n500">{d.o_aplicada ? 'Ya aplicado' : d.o_movido ? 'El stock se movió después de contar → se recontará' : ''}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {abierto && (
            <div className="space-y-3 pt-1">
              {zonasPend > 0 && <div className="alert alert-yellow text-sm">Faltan {zonasPend} ubicaciones por terminar para poder pedir reconteo o cerrar.</div>}
              {pendReconteo > 0 && <div className="alert alert-blue text-sm">Reconteo en curso: faltan {pendReconteo} materiales por recontar.</div>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-outline" disabled={!!ocupado || zonasPend > 0 || sel.size === 0}
                  onClick={() => accion('pedir_reconteo', { items: Array.from(sel).map(k => { const [u, m] = k.split(':').map(Number); return { ubicacion_id: u, material_id: m } }) }, 'Reconteo pedido.', `¿Pedir reconteo de ${sel.size} elemento(s)? Se vuelve a contar a ciegas.`)}>
                  <RotateCcw size={16} /> Recontar seleccionados ({sel.size})
                </button>
                <button type="button" className="btn btn-outline" disabled={!!ocupado || zonasPend > 0 || hayDif.length === 0}
                  onClick={() => accion('pedir_reconteo', {}, 'Reconteo pedido.', `¿Pedir reconteo de las ${hayDif.length} diferencias?`)}>
                  <RotateCcw size={16} /> Recontar todas las diferencias
                </button>
              </div>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={ceros} onChange={e => setCeros(e.target.checked)} />
                  <span>Dar por inexistente lo que tiene stock y <b>no se contó</b>{sesion.es_general ? ' y lo que sigue «sin ubicar» (inventario general)' : ''}. Se ajusta a 0. Sin marcar, eso queda para reconteo.</span></label>
              
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-success" disabled={!!ocupado || zonasPend > 0 || p.porRevisar.length > 0 || pendReconteo > 0}
                  onClick={() => accion('cerrar', { no_contados_en_cero: ceros }, '', `¿Cerrar el conteo ${sesion.folio} y aplicar los ajustes?\n\nTodo se aplica junto o no se aplica nada. Lo que cambió de stock después de contar NO se pisa: queda para reconteo.`)}>
                  {ocupado === 'cerrar' ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Aprobar y cerrar
                </button>
                <button type="button" className="btn btn-ghost" disabled={!!ocupado} onClick={() => accion('anular', { motivo: window.prompt('Motivo de la anulación (opcional):') ?? '' }, 'Conteo anulado.', '¿Anular este conteo? No se toca ningún stock.')}>
                  <Ban size={16} /> Anular conteo
                </button>
              </div>
              {(zonasPend > 0 || p.porRevisar.length > 0 || pendReconteo > 0) && (
                <p className="text-xs text-brand-n500 flex items-center gap-1"><Lock size={12} /> Para cerrar: todas las ubicaciones terminadas, sin líneas «por revisar» y sin reconteos pendientes.</p>
              )}
            </div>
          )}
          {!abierto && p.ajustes > 0 && <p className="text-sm text-slate-700">El cierre dejó {p.ajustes} registros de ajuste (se ven en el Excel, hoja «Ajustes»).</p>}
        </section>
      )}

      {!p.aprueba && (
        <p className="text-xs text-brand-n500">El conteo es a ciegas: aquí no se muestra el stock del sistema. Las diferencias y el cierre los ve y aprueba el jefe de bodega.</p>
      )}
    </div>
  )
}
