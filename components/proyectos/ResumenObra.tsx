import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { CalendarClock, Users, Wallet, ListChecks } from 'lucide-react'
import { clp, fechaCorta } from '@/lib/utils'
import { diasParaEntrega, entregaCerrada } from '@/lib/proyectos/estados'
import type { Proyecto } from '@/types'

// Ficha-resumen de una obra, arriba del hub: la info clave de un vistazo
// (avance, trabajadores, costo de materiales, entrega) + notas. Solo muestra
// datos que el hub ya tiene o que la página calcula; no es editable.
export default function ResumenObra({
  proyecto, nTrabajadores, avancePct, hasPlan, costoMateriales,
}: {
  proyecto: Proyecto
  nTrabajadores: number
  avancePct: number
  hasPlan: boolean
  costoMateriales: number
}) {
  const dias = diasParaEntrega(proyecto.fecha_entrega)
  const cerrada = entregaCerrada(proyecto.estado)

  let entregaColor = '#64748B'
  let entregaLabel = proyecto.fecha_entrega ? fechaCorta(proyecto.fecha_entrega) : 'Sin fecha'
  if (dias !== null && !cerrada) {
    if (dias < 0)        { entregaColor = '#DC2626'; entregaLabel = `Venció ${fechaCorta(proyecto.fecha_entrega)}` }
    else if (dias === 0) { entregaColor = '#D97706'; entregaLabel = 'Entrega hoy' }
    else if (dias <= 7)  { entregaColor = '#D97706'; entregaLabel = `Vence en ${dias} día${dias === 1 ? '' : 's'}` }
  }

  return (
    <div className="panel p-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KPI Icon={ListChecks} label="Avance">
          {hasPlan ? (
            <>
              <div className="text-xl font-bold text-slate-800 leading-none">{avancePct}%</div>
              <div className="h-1.5 rounded-full mt-2 bg-slate-100 overflow-hidden">
                <div className="h-full rounded-full transition-all" style={{ width: `${avancePct}%`, background: '#2563EB' }} />
              </div>
            </>
          ) : <div className="text-sm text-brand-n500">Sin plan de avance</div>}
        </KPI>

        <KPI Icon={Users} label="Trabajadores">
          <div className="text-xl font-bold text-slate-800 leading-none">{nTrabajadores}</div>
        </KPI>

        <KPI Icon={Wallet} label="Costo materiales">
          <div className="text-xl font-bold text-slate-800 leading-none">{clp(costoMateriales)}</div>
        </KPI>

        <KPI Icon={CalendarClock} label="Entrega">
          <div className="text-[15px] font-semibold leading-tight" style={{ color: entregaColor }}>{entregaLabel}</div>
          <div className="text-[11px] text-brand-n500 mt-1">Inicio: {fechaCorta(proyecto.fecha_inicio)}</div>
        </KPI>
      </div>

      {proyecto.notas && (
        <div className="mt-4 pt-3 border-t" style={{ borderColor: 'rgb(var(--bd-hEDEFF2))' }}>
          <span className="text-[11px] font-semibold uppercase tracking-wide text-brand-n500 block mb-1">Notas</span>
          <p className="text-sm text-slate-600 whitespace-pre-wrap">{proyecto.notas}</p>
        </div>
      )}
    </div>
  )
}

function KPI({ Icon, label, children }: { Icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-brand-n500 mb-2">
        <Icon size={13} className="flex-shrink-0" /> {label}
      </div>
      {children}
    </div>
  )
}
