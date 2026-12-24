import { Activity, AlertTriangle, Clock, Users } from 'lucide-react'
import type { Actividad, Proyecto, ZonaInv } from '@/lib/inventario/datos'
import { num } from '@/lib/conteo/formato'

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }
const hora = (v?: string | null) => v ? new Date(v).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }) : '—'

function haceCuanto(v?: string | null): string {
  if (!v) return 'sin actividad'
  const min = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 60000))
  if (min < 1) return 'ahora mismo'
  if (min < 60) return `hace ${min} min`
  if (min < 60 * 24) return `hace ${Math.round(min / 60)} h`
  return `hace ${Math.round(min / 1440)} d`
}

function dias(a: string, b: string): number { return Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000) }

function Tarjeta({ titulo, valor, detalle, alerta }: { titulo: string; valor: string; detalle?: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border p-3 bg-white" style={BORDE}>
      <div className="text-xs text-brand-n500">{titulo}</div>
      <div className={`text-xl font-bold ${alerta ? 'text-amber-700' : 'text-slate-800'}`}>{valor}</div>
      {detalle && <div className="text-xs text-brand-n500 mt-0.5">{detalle}</div>}
    </div>
  )
}

// Panel de avance en vivo (solo quien gestiona el inventario). Los datos vienen agregados desde la base
// (inventario_actividad) y la página se relee sola mientras se cuenta. Nada de esto muestra stock del sistema.
export default function AvanceEnVivo({ proyecto, zonas, actividad, porResolver }: {
  proyecto: Proyecto; zonas: ZonaInv[]; actividad: Actividad | null; porResolver: number
}) {
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
  const totUb = zonas.reduce((s, z) => s + z.total, 0)
  const revUb = zonas.reduce((s, z) => s + z.revisadas, 0)
  const zonasAprobadas = zonas.filter(z => z.estado === 'aprobada').length
  const viva = ['en_conteo', 'en_revision'].includes(proyecto.estado)

  // Plan contra realidad: solo con fechas previstas y mientras no esté cerrado.
  let plan: { texto: string; alerta: boolean } | null = null
  if (proyecto.fecha_plan_fin && !['cerrado', 'anulado'].includes(proyecto.estado)) {
    const resta = dias(hoy, proyecto.fecha_plan_fin)
    plan = resta < 0 ? { texto: `${-resta} día(s) de atraso sobre el término previsto`, alerta: true }
      : resta === 0 ? { texto: 'Hoy vence el término previsto', alerta: true } : { texto: `Faltan ${resta} día(s) para el término previsto`, alerta: false }
  }
  const pctUb = totUb > 0 ? Math.round((revUb / totUb) * 100) : 0

  return (
    <section className="rounded-2xl border bg-white p-4 mb-5" style={BORDE}>
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-bold text-slate-800 text-sm flex items-center gap-1.5"><Activity size={15} /> Avance en vivo</h2>
        {viva && <span className="text-xs text-brand-n500 flex items-center gap-1"><Clock size={12} /> se actualiza sola cada 20 s</span>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        <Tarjeta titulo="Ubicaciones revisadas" valor={`${revUb} / ${totUb}`} detalle={`${pctUb}%`} />
        <Tarjeta titulo="Zonas aprobadas" valor={`${zonasAprobadas} / ${zonas.length}`} />
        <Tarjeta titulo="Líneas registradas" valor={actividad ? num(actividad.lineas) : '—'} detalle={actividad ? `${num(actividad.materiales)} productos distintos` : undefined} />
        <Tarjeta titulo="Ritmo (última hora)" valor={actividad ? `${num(actividad.ultima_hora)} líneas` : '—'} detalle={actividad ? `última: ${haceCuanto(actividad.ultima)}` : undefined} />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        <Tarjeta titulo="Dañados / obsoletos" valor={actividad ? `${num(actividad.danado)} / ${num(actividad.obsoleto)}` : '—'} detalle="líneas marcadas" />
        <Tarjeta titulo="Productos nuevos por resolver" valor={String(porResolver)} alerta={porResolver > 0 && proyecto.estado === 'en_revision'} />
        {plan && <div className="col-span-2"><Tarjeta titulo="Plan" valor={plan.texto} alerta={plan.alerta} /></div>}
      </div>

      {actividad === null && (
        <div className="alert alert-yellow text-sm mb-3 flex items-start gap-2"><AlertTriangle size={15} className="mt-0.5 flex-shrink-0" /> No se pudo leer la actividad. Si es la primera vez, falta aplicar la migración <code>20261230100000_inventario_actividad.sql</code>.</div>
      )}

      {actividad && actividad.personas.length > 0 && (
        <>
          <h3 className="text-xs font-bold text-slate-600 mb-1 flex items-center gap-1"><Users size={13} /> Quién está contando</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-brand-n500"><th className="py-1 pr-2">Persona</th><th className="pr-2 text-right">Líneas</th><th className="pr-2 text-right">Productos</th><th className="pr-2 text-right">Última hora</th><th className="text-right">Última línea</th></tr></thead>
              <tbody>
                {actividad.personas.map(p => (
                  <tr key={p.nombre} className="border-t" style={BORDE}>
                    <td className="py-1.5 pr-2 font-semibold">{p.nombre}</td>
                    <td className="pr-2 text-right">{num(p.lineas)}</td>
                    <td className="pr-2 text-right">{num(p.materiales)}</td>
                    <td className="pr-2 text-right">{num(p.ultima_hora)}</td>
                    <td className="text-right">{hora(p.ultima)} <span className="text-brand-n500">({haceCuanto(p.ultima)})</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
