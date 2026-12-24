'use client'
import { useState, useCallback } from 'react'
import Link from 'next/link'
import { PackageOpen, Check, X, Printer, ListChecks, Ban, Lock } from 'lucide-react'
import { useToast } from '@/contexts/ToastContext'
import { fechaHora, cn } from '@/lib/utils'
import type { PedidoBodega } from '@/types'
import { ESTADO_PEDIDO, sinReservar } from '@/lib/picking/pedido'

interface Props {
  initialData: PedidoBodega[]
  /** Encargado de bodega o Gerencia: aprueba, rechaza y reserva. */
  puedeAprobar?: boolean
  /** Personal de bodega/taller: prepara (picking) y despacha. */
  puedePreparar?: boolean
  /** Quien mira la lista (puede cancelar sus propios pedidos). */
  usuarioId?: string | null
}

async function pedir(id: number, cuerpo: Record<string, unknown>) {
  const res = await fetch(`/api/pedidos-bodega/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, data }
}

export default function TablaPedidos({ initialData, puedeAprobar = false, puedePreparar = false, usuarioId = null }: Props) {
  const [rows, setRows] = useState<PedidoBodega[]>(initialData)
  const [busyId, setBusyId] = useState<number | null>(null)
  const { showToast } = useToast()

  // Una acción sobre un pedido. Si no alcanza el stock para reservarlo todo, se ofrece reservar solo lo que hay.
  const accion = useCallback(async (id: number, cuerpo: Record<string, unknown>, mensaje: string) => {
    setBusyId(id)
    try {
      let r = await pedir(id, cuerpo)
      if (!r.ok && Array.isArray(r.data.stockErrors) && r.data.stockErrors.length && (cuerpo.estado === 'aprobado' || cuerpo.reservar)) {
        const ok = confirm(`No hay stock para reservar todo el pedido:\n\n${r.data.stockErrors.join('\n')}\n\n¿Reservar solo lo que hay disponible?`)
        if (!ok) return
        r = await pedir(id, { ...cuerpo, aceptar_parcial: true })
      }
      if (!r.ok) throw new Error([r.data.error, ...(r.data.stockErrors ?? [])].filter(Boolean).join(' — ') || 'Error al actualizar')
      setRows(prev => prev.map(p => p.id === id ? r.data : p))
      showToast(`Pedido ${r.data.numero}: ${mensaje}`, 'success')
    } catch (e: any) {
      showToast(e.message, 'error')
    } finally {
      setBusyId(null)
    }
  }, [showToast])

  const rechazar = (p: PedidoBodega) => {
    const motivo = prompt(`Rechazar ${p.numero}. Motivo (opcional):`)
    if (motivo === null) return
    accion(p.id, { estado: 'rechazado', motivo }, 'rechazado')
  }

  const cancelar = (p: PedidoBodega) => {
    if (!confirm(`¿Cancelar el pedido ${p.numero}? Se libera lo reservado.`)) return
    accion(p.id, { estado: 'cancelado' }, 'cancelado')
  }

  if (rows.length === 0) {
    return (
      <div className="panel py-16 text-center">
        <PackageOpen size={36} className="mx-auto mb-3" style={{ color: 'rgb(var(--tx-hD8D8D8))' }} />
        <p className="font-medium mb-1 text-brand-n500">No hay pedidos a bodega</p>
      </div>
    )
  }

  return (
    <div className="panel">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">N° Pedido</th>
              <th className="th">Fecha</th>
              <th className="th">Solicitante</th>
              <th className="th">Obra</th>
              <th className="th td-r">Ítems</th>
              <th className="th">Estado</th>
              <th className="th">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(p => {
              const items = p.pedidos_bodega_items ?? []
              const faltaReservar = p.estado === 'aprobado' && items.some(i => sinReservar(i) > 0)
              const [claseBadge, textoBadge] = ESTADO_PEDIDO[p.estado] ?? ['badge-gray', p.estado]
              const esMio = !!usuarioId && p.solicitante_id === usuarioId
              const puedeCancelar = (puedeAprobar && ['pendiente', 'aprobado', 'en_picking', 'preparado'].includes(p.estado))
                || (esMio && (p.estado === 'pendiente' || p.estado === 'aprobado'))
              const acciones = [
                puedeAprobar && p.estado === 'pendiente',
                puedeAprobar && faltaReservar,
                puedePreparar && ['aprobado', 'en_picking', 'preparado'].includes(p.estado),
                p.vale_despacho_id && (p.estado === 'despachado' || p.estado === 'aprobado'),
                puedeCancelar,
              ].some(Boolean)
              return (
                <tr key={p.id} className="tr-hover">
                  <td className="td"><span className="code font-bold" style={{ color: 'rgb(var(--tx-h2E333A))' }}>{p.numero}</span></td>
                  <td className="td text-sm text-slate-600">{fechaHora(p.creado_en)}</td>
                  <td className="td text-sm">{p.solicitante_nombre}</td>
                  <td className="td text-sm text-brand-n500">{p.proyectos ? <span className="code">{p.proyectos.ot}</span> : '—'}</td>
                  <td className="td-r"><span className="badge badge-blue">{items.length}</span></td>
                  <td className="td">
                    <span className={cn('badge', claseBadge)}>{textoBadge}</span>
                    {p.estado === 'en_picking' && p.picking_por_nombre && (
                      <div className="text-xs text-brand-n500 mt-0.5 flex items-center gap-1"><Lock size={10} /> {p.picking_por_nombre}</div>
                    )}
                    {p.estado === 'aprobado' && p.vale_despacho_id && <div className="text-xs text-brand-n500 mt-0.5">entrega parcial · saldo pendiente</div>}
                    {p.estado === 'despachado' && p.cerrado_con_faltante && <div className="text-xs text-yellow-700 mt-0.5">cerrado con faltante</div>}
                    {p.estado === 'aprobado' && faltaReservar && <div className="text-xs text-yellow-700 mt-0.5">falta reservar stock</div>}
                    {p.estado === 'rechazado' && p.motivo_rechazo && <div className="text-xs text-brand-n500 mt-0.5">{p.motivo_rechazo}</div>}
                  </td>
                  <td className="td">
                    <div className="flex gap-1 flex-wrap">
                      {puedeAprobar && p.estado === 'pendiente' && (
                        <>
                          <button onClick={() => accion(p.id, { estado: 'aprobado' }, 'aprobado y stock reservado')} disabled={busyId === p.id}
                            className="btn btn-ghost btn-sm" style={{ color: '#059669' }} title="Aprobar y reservar el stock">
                            <Check size={13} /> Aprobar
                          </button>
                          <button onClick={() => rechazar(p)} disabled={busyId === p.id}
                            className="btn btn-ghost btn-sm" style={{ color: '#DC2626' }} title="Rechazar">
                            <X size={13} /> Rechazar
                          </button>
                        </>
                      )}
                      {puedeAprobar && faltaReservar && (
                        <button onClick={() => accion(p.id, { reservar: true }, 'reserva completada')} disabled={busyId === p.id}
                          className="btn btn-ghost btn-sm" title="Reservar el stock que todavía no se reservó">
                          Reservar lo que falta
                        </button>
                      )}
                      {puedePreparar && ['aprobado', 'en_picking', 'preparado'].includes(p.estado) && (
                        <Link href={`/picking/${p.id}`} className="btn btn-outline btn-sm" title="Armar la lista por ubicación y despachar">
                          <ListChecks size={13} /> {p.estado === 'aprobado' ? 'Preparar' : p.estado === 'preparado' ? 'Despachar' : 'Abrir'}
                        </Link>
                      )}
                      {p.vale_despacho_id && (p.estado === 'despachado' || p.estado === 'aprobado') && (
                        <Link href={`/salidas/${p.vale_despacho_id}/imprimir`} className="btn btn-ghost btn-sm">
                          <Printer size={13} /> Ver vale
                        </Link>
                      )}
                      {puedeCancelar && (
                        <button onClick={() => cancelar(p)} disabled={busyId === p.id} className="btn btn-ghost btn-sm" style={{ color: '#6B7280' }} title="Cancelar y liberar lo reservado">
                          <Ban size={13} /> Cancelar
                        </button>
                      )}
                      {!acciones && <span className="text-xs text-brand-n500">—</span>}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
