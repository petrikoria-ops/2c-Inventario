'use client'
import Link from 'next/link'
import { ClipboardCheck, ShieldCheck, ArrowRight, Plus } from 'lucide-react'
import { BadgeEstadoProy } from '@/components/ui/Badge'
import TrabajadoresObra from './TrabajadoresObra'
import AvanceObra from './AvanceObra'
import TablerosObra from './TablerosObra'
import ResumenObra from './ResumenObra'
import type { Proyecto, ProyectoTrabajador, AvanceObra as AvanceObraType, AvanceObraItem, VerificacionRic, ChecklistDrs, Tablero } from '@/types'

interface Props {
  proyecto: Proyecto
  costoMateriales: number
  initialTrabajadores: ProyectoTrabajador[]
  initialAvance: (AvanceObraType & { avances_obra_items: AvanceObraItem[] }) | null
  verificaciones: Pick<VerificacionRic, 'id' | 'numero' | 'fecha_visita' | 'estado'>[]
  checklistsDrs: Pick<ChecklistDrs, 'id' | 'numero' | 'fecha_visita' | 'estado'>[]
  initialTableros: Tablero[] | null
  editableProyecto: boolean
  editableAvance: boolean
  editableRic: boolean
  editableDrs: boolean
  editableTableros: boolean
  puedeEstructurarAvance: boolean
}

export default function ProyectoHub({
  proyecto, costoMateriales, initialTrabajadores, initialAvance, verificaciones, checklistsDrs, initialTableros,
  editableProyecto, editableAvance, editableRic, editableDrs, editableTableros, puedeEstructurarAvance,
}: Props) {
  const itemsAvance = initialAvance?.avances_obra_items ?? []
  const hasPlan = itemsAvance.length > 0
  const avancePct = hasPlan ? Math.round(itemsAvance.filter(i => i.completado).length / itemsAvance.length * 100) : 0
  return (
    <div className="p-5 w-full max-w-5xl mx-auto">
      {/* Cabecera */}
      <div className="flex items-start justify-between mb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="code">{proyecto.ot}</span>
            <BadgeEstadoProy estado={proyecto.estado} />
          </div>
          <h1 className="text-lg font-bold text-slate-800">{proyecto.nombre}</h1>
          {proyecto.cliente && <p className="text-sm text-brand-n500">{proyecto.cliente}</p>}
        </div>
        <Link href={`/proyectos/${proyecto.id}/factibilidad`} className="btn btn-outline btn-sm">
          <ClipboardCheck size={13} /> Factibilidad
        </Link>
      </div>

      <div className="space-y-5">
        <ResumenObra
          proyecto={proyecto}
          nTrabajadores={initialTrabajadores.length}
          avancePct={avancePct}
          hasPlan={hasPlan}
          costoMateriales={costoMateriales}
        />

        <TrabajadoresObra proyectoId={proyecto.id} initialData={initialTrabajadores} editable={editableProyecto} />

        <AvanceObra proyectoId={proyecto.id} initialAvance={initialAvance} puedeEstructurar={puedeEstructurarAvance} editable={editableAvance} />

        {initialTableros !== null && (
          <TablerosObra proyectoId={proyecto.id} initialData={initialTableros} editable={editableTableros} />
        )}

        {/* Verificaciones RIC */}
        <div className="panel">
          <div className="panel-header">
            <ShieldCheck size={14} style={{ color: 'var(--n-500)' }} />
            <h2>Verificaciones RIC N°18/19</h2>
            {editableRic && (
              <Link href={`/verificacion-ric/nueva?proyecto=${proyecto.id}`} className="btn btn-primary btn-sm ml-auto">
                <Plus size={13} /> Nueva
              </Link>
            )}
          </div>
          {verificaciones.length === 0 ? (
            <div className="p-6 text-center text-brand-n500 text-sm">
              Esta obra todavía no tiene ninguna verificación RIC registrada.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'rgb(var(--bd-hEDEFF2))' }}>
              {verificaciones.map(v => (
                <Link key={v.id} href={`/verificacion-ric/${v.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
                  <span className="code">{v.numero}</span>
                  <span className="text-xs text-brand-n500">{new Date(v.fecha_visita).toLocaleDateString('es-CL')}</span>
                  <span className={`badge ml-auto ${v.estado === 'completa' ? 'badge-green' : 'badge-yellow'}`}>
                    {v.estado === 'completa' ? 'Completa' : 'En progreso'}
                  </span>
                  <ArrowRight size={14} className="text-slate-300" />
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Checklists DRS */}
        <div className="panel">
          <div className="panel-header">
            <ClipboardCheck size={14} style={{ color: 'var(--n-500)' }} />
            <h2>Checklist DRS</h2>
            {editableDrs && (
              <Link href={`/checklist-drs/nueva?proyecto=${proyecto.id}`} className="btn btn-primary btn-sm ml-auto">
                <Plus size={13} /> Nuevo
              </Link>
            )}
          </div>
          {checklistsDrs.length === 0 ? (
            <div className="p-6 text-center text-brand-n500 text-sm">
              Esta obra todavía no tiene ningún checklist DRS registrado.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'rgb(var(--bd-hEDEFF2))' }}>
              {checklistsDrs.map(c => (
                <Link key={c.id} href={`/checklist-drs/${c.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
                  <span className="code">{c.numero}</span>
                  <span className="text-xs text-brand-n500">{new Date(c.fecha_visita).toLocaleDateString('es-CL')}</span>
                  <span className={`badge ml-auto ${c.estado === 'completa' ? 'badge-green' : 'badge-yellow'}`}>
                    {c.estado === 'completa' ? 'Completa' : 'En progreso'}
                  </span>
                  <ArrowRight size={14} className="text-slate-300" />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
