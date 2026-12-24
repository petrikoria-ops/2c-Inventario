'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Ban, Check, CheckCircle2, ExternalLink, Loader2, Lock, PackagePlus, RotateCcw, Search, X } from 'lucide-react'
import type { FilaNoContado, FilaRevision, Propuesto, ZonaInv } from '@/lib/inventario/datos'
import { llamar } from '@/lib/inventario/cliente'
import { NOMBRE_ESTADO_ITEM } from '@/lib/inventario/formato'
import { num } from '@/lib/conteo/formato'

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }

export interface ResumenRevision { contados: number; exactos: number; conDiferencia: number }

// Revisión y cierre del inventario (solo jefe de bodega / Gerencia). Todo lo que aquí se decide queda en la
// bitácora y lo valida la base: esta pantalla solo ordena lo pendiente y avisa por qué todavía no se puede cerrar.
export default function RevisionInventario({ proyecto, zonas, propuestos, revision, resumen, noContados }: {
  proyecto: { id: number; estado: string; folio: string }
  zonas: ZonaInv[]
  propuestos: Propuesto[]
  revision: FilaRevision[]
  resumen: ResumenRevision
  noContados: FilaNoContado[]
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [soloPendientes, setSoloPendientes] = useState(true)
  const [anulando, setAnulando] = useState(false)
  const [motivo, setMotivo] = useState('')

  const enConteo = proyecto.estado === 'en_conteo'
  const enRevision = proyecto.estado === 'en_revision'
  const pendProp = propuestos.filter(p => p.estado === 'propuesto')
  const sinAprobar = zonas.filter(z => z.estado !== 'aprobada').length
  const sinContar = zonas.filter(z => z.estado !== 'contada' && z.estado !== 'aprobada').length
  const ncSinDecision = noContados.filter(n => !n.decision).length
  const movidos = revision.filter(r => r.movido && !r.aplicada).length
  const fuera = revision.filter(r => r.fuera && r.ronda === 1 && !r.aplicada && r.decision !== 'aceptar').length
  const bloqueos = [
    { ok: sinAprobar === 0, texto: sinAprobar === 0 ? 'Todas las zonas están aprobadas' : `${sinAprobar} zona(s) sin aprobar` },
    { ok: pendProp.length === 0, texto: pendProp.length === 0 ? 'No quedan productos nuevos sin resolver' : `${pendProp.length} producto(s) nuevo(s) sin resolver` },
    { ok: ncSinDecision === 0, texto: ncSinDecision === 0 ? 'Todo lo no contado tiene decisión' : `${ncSinDecision} material(es) no contado(s) sin decisión` },
    { ok: movidos === 0, texto: movidos === 0 ? 'El stock no se movió desde que se contó' : `${movidos} material(es) con stock movido desde que se contó (hay que recontar)` },
    { ok: fuera === 0, texto: fuera === 0 ? 'Ninguna diferencia fuera de tolerancia sin resolver' : `${fuera} diferencia(s) fuera de tolerancia sin recontar ni aceptar` },
  ]
  const puedeCerrar = enRevision && bloqueos.every(b => b.ok)

  async function accion(clave: string, f: () => Promise<{ ok: boolean; json: any }>, mensaje: string | ((j: any) => string)): Promise<boolean> {
    if (ocupado) return false
    setOcupado(clave); setError(null); setOk(null)
    const r = await f()
    setOcupado(null)
    if (!r.ok) { setError(r.json?.error ?? 'No se pudo completar la acción.'); return false }
    setOk(typeof mensaje === 'function' ? mensaje(r.json) : mensaje)
    router.refresh()
    return true
  }

  const base = `/api/inventario/${proyecto.id}`
  const decidir = (clave: string, items: { ubicacion_id: number; material_id: number; decision: string }[], msg: string) =>
    accion(clave, () => llamar(`${base}/decidir`, 'POST', { items }), msg)

  const filas = revision.filter(r => !soloPendientes || ((r.fuera && !r.aplicada) || r.movido))

  return (
    <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
      <h2 className="font-bold text-slate-800 text-sm mb-1">Revisión y cierre</h2>
      <p className="text-xs text-brand-n500 mb-3">
        {enConteo ? 'Mientras se cuenta puedes ir aprobando zonas y resolviendo productos nuevos. Cuando todas las zonas estén contadas, pasa el inventario a revisión.'
          : 'Resuelve lo pendiente y cierra. Al cerrar se ajusta el stock de una sola vez; si algo falla, no se toca nada.'}
      </p>

      {error && <div className="alert alert-red text-sm mb-3" role="alert">{error}</div>}
      {ok && <div className="alert alert-green text-sm mb-3" role="status">{ok}</div>}

      {/* Qué falta */}
      <ul className="space-y-1 mb-3 text-sm">
        {enConteo && <li className="flex items-center gap-2">{sinContar === 0 ? <CheckCircle2 size={15} className="text-emerald-700" /> : <AlertTriangle size={15} className="text-amber-700" />}{sinContar === 0 ? 'Todas las zonas están contadas' : `${sinContar} zona(s) aún sin terminar de contar`}</li>}
        {bloqueos.map(b => (
          <li key={b.texto} className="flex items-center gap-2">{b.ok ? <CheckCircle2 size={15} className="text-emerald-700" /> : <AlertTriangle size={15} className="text-amber-700" />}{b.texto}</li>
        ))}
      </ul>

      <div className="flex flex-wrap gap-2 mb-4">
        {enConteo && (
          <button type="button" className="btn btn-primary" disabled={!!ocupado || sinContar > 0}
            onClick={() => { if (window.confirm('¿Pasar a revisión? Ya nadie podrá contar hasta que se pida un reconteo.')) accion('rev', () => llamar(`${base}/estado`, 'POST', { nuevo: 'en_revision' }), 'El inventario está en revisión.') }}>
            {ocupado === 'rev' ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />} Pasar a revisión
          </button>
        )}
        <button type="button" className="btn btn-outline" disabled={!!ocupado}
          onClick={() => { if (window.confirm('¿Pedir reconteo de todo lo pendiente (no contado sin decisión, stock movido y diferencias sin aceptar)? El inventario vuelve a «en conteo».')) accion('rec', () => llamar(`${base}/reconteo`, 'POST', {}), j => `Reconteo pedido: ${j.items} ítem(s).`) }}>
          {ocupado === 'rec' ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />} Pedir reconteo de lo pendiente
        </button>
        {enRevision && (
          <button type="button" className="btn btn-success" disabled={!!ocupado || !puedeCerrar}
            title={puedeCerrar ? undefined : 'Falta resolver lo marcado arriba'}
            onClick={() => {
              if (!window.confirm(`¿Cerrar ${proyecto.folio}? Se ajusta el stock de una sola vez y no se puede deshacer (se corrige con un ajuste nuevo).`)) return
              accion('cerrar', () => llamar(`${base}/cerrar`, 'POST'),
                j => j.estado === 'cerrada' ? `Cerrado: ${j.ajustados} ajustado(s), ${j.reubicados} reubicado(s), ${j.sin_diferencia} sin diferencia.` : `El stock se movió justo ahora: ${j.a_reconteo} ítem(s) quedaron en reconteo y no se tocaron.`)
            }}>
            {ocupado === 'cerrar' ? <Loader2 size={15} className="animate-spin" /> : <Lock size={15} />} Cerrar inventario
          </button>
        )}
        {!anulando && <button type="button" className="btn btn-ghost" onClick={() => setAnulando(true)}><Ban size={15} /> Anular</button>}
      </div>

      {anulando && (
        <div className="rounded-xl border p-3 mb-4 bg-slate-50 space-y-2" style={BORDE}>
          <p className="text-sm text-slate-700">Anular no toca el stock. Quedan el motivo y quién lo hizo.</p>
          <input className="input w-full" value={motivo} maxLength={300} onChange={e => setMotivo(e.target.value)} placeholder="Motivo de la anulación" />
          <div className="flex gap-2">
            <button type="button" className="btn btn-danger" disabled={!!ocupado || motivo.trim().length < 3}
              onClick={() => accion('anular', () => llamar(`${base}/anular`, 'POST', { motivo }), 'Inventario anulado.')}>
              {ocupado === 'anular' ? <Loader2 size={15} className="animate-spin" /> : <Ban size={15} />} Confirmar anulación
            </button>
            <button type="button" className="btn btn-outline" onClick={() => { setAnulando(false); setMotivo('') }}>No anular</button>
          </div>
        </div>
      )}

      {/* Productos nuevos */}
      <h3 className="font-bold text-slate-800 text-sm mt-5 mb-1 flex items-center gap-1.5"><PackagePlus size={15} /> Productos nuevos ({pendProp.length} por resolver)</h3>
      {propuestos.length === 0 ? <p className="text-sm text-brand-n500">Nadie ha propuesto productos nuevos.</p> : (
        <ul className="space-y-2">
          {propuestos.map(p => <TarjetaPropuesto key={p.id} p={p} proyectoId={proyecto.id} puedeResolver={enConteo || enRevision} ocupado={ocupado} accion={accion} />)}
        </ul>
      )}

      {/* Diferencias */}
      <h3 className="font-bold text-slate-800 text-sm mt-6 mb-1">Diferencias contra el sistema</h3>
      <p className="text-xs text-brand-n500 mb-2">{num(resumen.contados)} materiales contados · {num(resumen.exactos)} sin diferencia · {num(resumen.conDiferencia)} con diferencia. «Fuera de tolerancia»: se recuenta o se acepta.</p>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" checked={soloPendientes} onChange={e => setSoloPendientes(e.target.checked)} /> Solo lo que requiere decisión (fuera de tolerancia o stock movido)</label>
      {filas.length === 0 ? <p className="text-sm text-brand-n500">{soloPendientes ? 'No hay diferencias pendientes de decisión.' : 'No hay diferencias.'}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-brand-n500"><th className="py-1 pr-2">Ubicación</th><th className="pr-2">Material</th><th className="pr-2 text-right">Contado</th><th className="pr-2 text-right">Sistema</th><th className="pr-2 text-right">Dif.</th><th className="pr-2">Detalle</th><th /></tr></thead>
            <tbody>
              {filas.slice(0, 300).map(r => (
                <tr key={`${r.ubicacion_id}-${r.material_id}`} className="border-t align-top" style={BORDE}>
                  <td className="py-1.5 pr-2 font-semibold">{r.ubicacion}</td>
                  <td className="pr-2"><b>{r.codigo}</b> {r.descripcion}</td>
                  <td className="pr-2 text-right">{r.contado == null ? '—' : num(r.contado)}</td>
                  <td className="pr-2 text-right">{num(r.sistema)}</td>
                  <td className={`pr-2 text-right font-bold ${r.diferencia && r.diferencia < 0 ? 'text-red-700' : 'text-amber-700'}`}>{r.diferencia == null ? '—' : (r.diferencia > 0 ? '+' : '') + num(r.diferencia)}</td>
                  <td className="pr-2 space-x-1">
                    {r.fuera && <span className="badge badge-red">fuera de tolerancia</span>}
                    {r.movido && <span className="badge badge-yellow">stock movido</span>}
                    {r.base_tardia && <span className="badge badge-yellow" title="La referencia del sistema se tomó al asociar el producto nuevo, no al contar">base tardía</span>}
                    {r.mismo_contador && <span className="badge badge-yellow" title="Lo recontó la misma persona que lo contó antes">mismo contador</span>}
                    {Object.entries(r.estados).filter(([e, n]) => e !== 'bueno' && Number(n) > 0).map(([e, n]) => <span key={e} className="badge badge-gray">{NOMBRE_ESTADO_ITEM[e] ?? e}: {num(Number(n))}</span>)}
                    {r.decision === 'aceptar' && <span className="badge badge-green">aceptada</span>}
                    <span className="block text-brand-n500">ronda {r.ronda}{r.contado_por ? ` · ${r.contado_por}` : ''}</span>
                  </td>
                  <td className="text-right whitespace-nowrap">
                    {(enConteo || enRevision) && !r.aplicada && (
                      <>
                        {r.fuera && !r.movido && r.decision !== 'aceptar' && r.ronda === 1 && (
                          <button type="button" className="btn btn-sm btn-outline mr-1" disabled={!!ocupado} onClick={() => decidir(`ac${r.ubicacion_id}-${r.material_id}`, [{ ubicacion_id: r.ubicacion_id, material_id: r.material_id, decision: 'aceptar' }], `${r.codigo} aceptado.`)}><Check size={12} /> Aceptar</button>
                        )}
                        <button type="button" className="btn btn-sm btn-outline" disabled={!!ocupado}
                          onClick={() => accion(`rc${r.ubicacion_id}-${r.material_id}`, () => llamar(`/api/inventario/${proyecto.id}/reconteo`, 'POST', { items: [{ ubicacion_id: r.ubicacion_id, material_id: r.material_id }] }), `${r.codigo}: reconteo pedido.`)}><RotateCcw size={12} /> Recontar</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filas.length > 300 && <p className="text-xs text-brand-n500 mt-1">Se muestran las primeras 300 de {filas.length}.</p>}
        </div>
      )}

      {/* No contados */}
      <h3 className="font-bold text-slate-800 text-sm mt-6 mb-1">Lo que el sistema tiene y no se contó ({noContados.length}; {ncSinDecision} sin decisión)</h3>
      <p className="text-xs text-brand-n500 mb-2">Nunca pasa a 0 solo. Para cada uno: confirmar 0 (no está), dejarlo como está o pedir que se recuente. «SIN-UBICAR» es stock que no tiene estante.</p>
      {noContados.length === 0 ? <p className="text-sm text-brand-n500">No hay materiales sin contar.</p> : (
        <>
          {ncSinDecision > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              <button type="button" className="btn btn-sm btn-outline" disabled={!!ocupado}
                onClick={() => { if (window.confirm(`¿Dejar el stock como está en los ${ncSinDecision} materiales sin decisión?`)) decidir('nc-dejar', noContados.filter(n => !n.decision).map(n => ({ ubicacion_id: n.ubicacion_id, material_id: n.material_id, decision: 'dejar' })), 'Decidido: se deja como está.') }}>Dejar todo igual ({ncSinDecision})</button>
              <button type="button" className="btn btn-sm btn-outline" disabled={!!ocupado}
                onClick={() => { if (window.confirm(`¿Confirmar en 0 los ${ncSinDecision} materiales sin decisión? Al cerrar, su stock queda en 0.`)) decidir('nc-cero', noContados.filter(n => !n.decision).map(n => ({ ubicacion_id: n.ubicacion_id, material_id: n.material_id, decision: 'cero' })), 'Decidido: se confirma en 0.') }}>Confirmar todo en 0 ({ncSinDecision})</button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-brand-n500"><th className="py-1 pr-2">Ubicación</th><th className="pr-2">Material</th><th className="pr-2 text-right">Sistema</th><th>Decisión</th></tr></thead>
              <tbody>
                {noContados.slice(0, 300).map(n => (
                  <tr key={`${n.ubicacion_id}-${n.material_id}`} className="border-t" style={BORDE}>
                    <td className="py-1.5 pr-2 font-semibold">{n.ubicacion}</td>
                    <td className="pr-2"><b>{n.codigo}</b> {n.descripcion}</td>
                    <td className="pr-2 text-right">{num(n.stock)} {n.unidad}</td>
                    <td className="whitespace-nowrap">
                      {(enConteo || enRevision) ? (
                        <select className="input py-1 text-xs" value={n.decision ?? ''} disabled={!!ocupado}
                          onChange={e => { if (e.target.value) decidir(`nc${n.ubicacion_id}-${n.material_id}`, [{ ubicacion_id: n.ubicacion_id, material_id: n.material_id, decision: e.target.value }], `${n.codigo}: decisión guardada.`) }}>
                          <option value="">Sin decisión</option>
                          <option value="dejar">Dejar como está</option>
                          <option value="cero">Confirmar en 0</option>
                          <option value="recontar">Recontar</option>
                        </select>
                      ) : (n.decision ?? '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {noContados.length > 300 && <p className="text-xs text-brand-n500 mt-1">Se muestran los primeros 300 de {noContados.length}; los botones de arriba actúan sobre todos.</p>}
          </div>
        </>
      )}
    </section>
  )
}

const NOMBRE_ESTADO_PROP: Record<string, string> = { propuesto: 'Por resolver', creado: 'Creado', asociado: 'Asociado', descartado: 'Descartado' }

function TarjetaPropuesto({ p, proyectoId, puedeResolver, ocupado, accion }: {
  p: Propuesto; proyectoId: number; puedeResolver: boolean; ocupado: string | null
  accion: (clave: string, f: () => Promise<{ ok: boolean; json: any }>, m: string) => Promise<boolean>
}) {
  const [modo, setModo] = useState<'crear' | 'asociar' | 'descartar' | null>(null)
  const [codigo, setCodigo] = useState('')
  const [vista, setVista] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<{ id: number; codigo: string; descripcion: string; unidad: string }[]>([])
  const [elegido, setElegido] = useState<number | null>(null)
  const base = `/api/inventario/${proyectoId}`
  const pendiente = p.estado === 'propuesto'

  async function abrirCrear() {
    setModo('crear'); setVista(null)
    if (p.categoria_id) {
      const r = await llamar(`${base}/codigo?categoria_id=${p.categoria_id}`, 'GET')
      setVista(r.ok ? r.json.codigo : null)
    }
  }
  async function buscar() {
    if (q.trim().length < 2) return
    const r = await fetch(`/api/inventario/buscar?q=${encodeURIComponent(q.trim())}`).then(x => x.json()).catch(() => ({}))
    setResultados(r.materiales ?? [])
  }
  async function verFoto() {
    const r = await llamar(`${base}/foto?path=${encodeURIComponent(p.foto_path ?? '')}`, 'GET')
    if (r.ok && r.json.url) window.open(r.json.url, '_blank', 'noopener')
  }

  return (
    <li className="rounded-xl border p-3" style={BORDE}>
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-slate-800 text-sm">{p.descripcion} <span className="text-brand-n500 font-normal">({p.unidad})</span></div>
          <div className="text-xs text-brand-n500">
            {p.categoria ?? 'Sin categoría'}{p.marca_ref ? ` · ${p.marca_ref}` : ''}{p.codigo_barras ? ` · cód. ${p.codigo_barras}` : ''} · propuesto por {p.propuesto_nombre ?? '—'} · {p.lineas} línea(s), {num(p.cantidad)} {p.unidad} contados
          </div>
          {p.estado !== 'propuesto' && <div className="text-xs mt-0.5">{NOMBRE_ESTADO_PROP[p.estado]}{p.motivo ? `: ${p.motivo}` : ''}</div>}
        </div>
        {p.foto_path && <button type="button" className="btn btn-sm btn-outline" onClick={verFoto}><ExternalLink size={12} /> Foto</button>}
        <span className={`badge ${p.estado === 'propuesto' ? 'badge-yellow' : p.estado === 'descartado' ? 'badge-gray' : 'badge-green'}`}>{NOMBRE_ESTADO_PROP[p.estado]}</span>
      </div>

      {pendiente && puedeResolver && !modo && (
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" className="btn btn-sm btn-primary" onClick={abrirCrear}>Crear material nuevo</button>
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setModo('asociar')}>Es uno que ya existe</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setModo('descartar')}>Descartar</button>
        </div>
      )}

      {modo === 'crear' && (
        <div className="mt-2 space-y-2">
          <label className="block"><span className="label">Código del material</span>
            <input className="input w-full" value={codigo} maxLength={30} onChange={e => setCodigo(e.target.value.toUpperCase())}
              placeholder={vista ? `Vacío = ${vista}` : p.categoria_id ? 'Esa categoría no tiene prefijo: escribe el código' : 'Escribe el código (no tiene categoría)'} /></label>
          <p className="text-xs text-brand-n500">Nace con stock 0 y precio 0 (el precio se completa en Materiales). El stock entra con el ajuste del cierre.</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm btn-primary" disabled={!!ocupado || (!codigo.trim() && !vista)}
              onClick={async () => { if (await accion(`pc${p.id}`, () => llamar(`${base}/propuestos/${p.id}`, 'POST', { accion: 'crear', codigo: codigo.trim() || null }), 'Material creado.')) setModo(null) }}>Crear</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setModo(null)}>Cancelar</button>
          </div>
        </div>
      )}

      {modo === 'asociar' && (
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            <input className="input flex-1" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); buscar() } }} placeholder="Busca el material por código o nombre" />
            <button type="button" className="btn btn-outline" onClick={buscar}><Search size={15} /></button>
          </div>
          {resultados.length > 0 && (
            <ul className="rounded-lg border divide-y max-h-48 overflow-auto bg-white" style={BORDE}>
              {resultados.map(m => (
                <li key={m.id}><button type="button" className={`w-full text-left p-2 text-sm ${elegido === m.id ? 'bg-emerald-50' : ''}`} onClick={() => setElegido(m.id)}><b>{m.codigo}</b> · {m.descripcion} ({m.unidad})</button></li>
              ))}
            </ul>
          )}
          <p className="text-xs text-brand-n500">Sus cantidades pasan a ese material. La referencia del sistema se toma ahora, no al contar: quedará marcado «base tardía».</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm btn-primary" disabled={!!ocupado || !elegido}
              onClick={async () => { if (await accion(`pa${p.id}`, () => llamar(`${base}/propuestos/${p.id}`, 'POST', { accion: 'asociar', material_id: elegido }), 'Producto asociado.')) setModo(null) }}>Asociar</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setModo(null)}>Cancelar</button>
          </div>
        </div>
      )}

      {modo === 'descartar' && (
        <div className="mt-2 space-y-2">
          <input className="input w-full" value={motivo} maxLength={300} onChange={e => setMotivo(e.target.value)} placeholder="Motivo (ej. duplicado de otro, error de conteo)" />
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm btn-danger" disabled={!!ocupado || motivo.trim().length < 3}
              onClick={async () => { if (await accion(`pd${p.id}`, () => llamar(`${base}/propuestos/${p.id}`, 'POST', { accion: 'descartar', motivo }), 'Producto descartado.')) setModo(null) }}><X size={12} /> Descartar</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setModo(null)}>Cancelar</button>
          </div>
        </div>
      )}
    </li>
  )
}
