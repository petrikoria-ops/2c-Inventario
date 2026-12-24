import Link from 'next/link'
import { ArrowRight, ClipboardCheck, ClipboardList, ListChecks, Smartphone, PackagePlus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { getSupabaseServer } from '@/lib/supabase/server'
import { logError } from '@/lib/errors/logError'
import { cargarZonas } from '@/lib/inventario/datos'
import { NOMBRE_ESTADO_PROYECTO, BADGE_PROYECTO } from '@/lib/inventario/formato'
import { NOMBRE_ESTADO } from '@/lib/conteo/formato'
import { cn } from '@/lib/utils'
import type { Perfil } from '@/lib/auth/permisos'

/**
 * «En curso»: lo que está abierto AHORA y espera a esta persona, arriba de todo en el Inicio (la idea del «¿cómo vamos?»
 * de CH y L Gestión: primero lo que requiere acción, con su avance y un botón directo; después los números).
 * Cada fuente respeta el interruptor de módulos y los permisos (lo que la base no deja leer simplemente no sale) y falla
 * sola: si una consulta cae, se registra y el resto del Inicio sigue. Nada de esto muestra stock del sistema.
 */
interface Item {
  key: string; Icon: LucideIcon; titulo: string; detalle: string; href: string; cta: string
  estado?: { texto: string; clase: string }; avance?: number; urgencia: number; atraso?: number
}

const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
const dias = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)

export default async function EnCurso({ perfil, perfilReal, activa, ver, acento }: {
  perfil: Perfil | null; perfilReal: Perfil | null
  activa: (clave: string) => boolean; ver: (modulo: any) => boolean; acento: string
}) {
  const sb = getSupabaseServer()
  const items: Item[] = []
  const yo = perfilReal?.id
  const aprueba = perfilReal?.nivel_acceso === 'master' || (perfilReal?.departamento === 'bodega' && perfilReal?.nivel_acceso === 'administrador')
  const hoy = hoyChile()
  const sesionesDeProyectos = new Set<number>()

  // 1. Proyectos de inventario vivos
  if (activa('inventario_general') && ver('inventario_general')) {
    try {
      const { data, error } = await sb.from('inventario_proyectos')
        .select('id, folio, nombre, estado, sesion_id, fecha_plan_fin')
        .in('estado', ['en_preparacion', 'en_conteo', 'en_revision']).order('id', { ascending: false }).limit(5)
      if (error) throw error
      for (const p of (data ?? []) as { id: number; folio: string; nombre: string; estado: string; sesion_id: number | null; fecha_plan_fin: string | null }[]) {
        if (p.sesion_id) sesionesDeProyectos.add(p.sesion_id)
        const zonas = await cargarZonas(sb, p.id)
        const total = zonas.reduce((s, z) => s + z.total, 0)
        const rev = zonas.reduce((s, z) => s + z.revisadas, 0)
        const aprobadas = zonas.filter(z => z.estado === 'aprobada').length
        const miZona = !!yo && zonas.some(z => z.asignados.some(a => a.id === yo))
        const puedeContar = p.estado === 'en_conteo' && (miZona || aprueba)
        const atraso = p.fecha_plan_fin && p.fecha_plan_fin < hoy ? dias(p.fecha_plan_fin, hoy) : 0
        items.push({
          key: `inv-${p.id}`, Icon: ClipboardList, titulo: p.nombre,
          detalle: `${p.folio} · ` + (p.estado === 'en_preparacion' ? `${zonas.length} zona(s) armadas` : `${rev}/${total} ubicaciones revisadas · ${aprobadas}/${zonas.length} zonas aprobadas`)
            + (miZona ? ' · tienes una zona asignada' : ''),
          href: puedeContar ? `/inventario/${p.id}/contar` : `/inventario/${p.id}`,
          cta: puedeContar ? 'Contar ahora' : p.estado === 'en_revision' && aprueba ? 'Revisar y cerrar' : 'Abrir',
          estado: { texto: NOMBRE_ESTADO_PROYECTO[p.estado] ?? p.estado, clase: BADGE_PROYECTO[p.estado] ?? 'badge-gray' },
          avance: p.estado === 'en_preparacion' || total === 0 ? undefined : Math.round((rev / total) * 100),
          urgencia: (puedeContar && miZona ? 0 : p.estado === 'en_revision' && aprueba ? 1 : 3) - (atraso > 0 ? 0.5 : 0),
          atraso,
        })
      }
    } catch (err: any) {
      await logError({ mensaje: `Inicio · en curso (inventarios): ${err?.message ?? 'error'}`, archivo: 'components/hub/EnCurso.tsx', departamento: perfil?.departamento ?? null })
    }
  }

  // 2. Conteos abiertos que no son de un proyecto (por zona, cíclicos)
  if (activa('conteo') && ver('materiales')) {
    try {
      const { data, error } = await sb.from('conteo_sesiones').select('id, folio, nombre, estado, ronda')
        .in('estado', ['abierta', 'en_revision']).order('id', { ascending: false }).limit(6)
      if (error) throw error
      for (const s of ((data ?? []) as { id: number; folio: string; nombre: string; estado: string; ronda: number }[]).filter(x => !sesionesDeProyectos.has(x.id)).slice(0, 4)) {
        items.push({
          key: `ct-${s.id}`, Icon: ClipboardCheck, titulo: s.nombre,
          detalle: `${s.folio}${s.ronda > 1 ? ` · ronda ${s.ronda}` : ''}`, href: `/conteo/${s.id}`, cta: 'Abrir',
          estado: { texto: NOMBRE_ESTADO[s.estado] ?? s.estado, clase: s.estado === 'en_revision' ? 'badge-yellow' : 'badge-blue' }, urgencia: 4,
        })
      }
    } catch (err: any) {
      await logError({ mensaje: `Inicio · en curso (conteos): ${err?.message ?? 'error'}`, archivo: 'components/hub/EnCurso.tsx', departamento: perfil?.departamento ?? null })
    }
  }

  // 3. Pedidos a bodega por preparar y recepciones sin confirmar
  if (activa('pedidos_bodega') && ver('pedidos_bodega')) {
    try {
      const { count, error } = await sb.from('pedidos_bodega').select('id', { count: 'exact', head: true }).in('estado', ['aprobado', 'en_picking'])
      if (error) throw error
      if (count) items.push({ key: 'pedidos', Icon: ListChecks, titulo: `${count} pedido${count !== 1 ? 's' : ''} por preparar`, detalle: 'Aprobados o en preparación', href: '/picking', cta: 'Preparar', urgencia: 2 })
    } catch (err: any) {
      await logError({ mensaje: `Inicio · en curso (pedidos): ${err?.message ?? 'error'}`, archivo: 'components/hub/EnCurso.tsx', departamento: perfil?.departamento ?? null })
    }
  }
  if (activa('ingresos') && ver('materiales')) {
    try {
      const { count, error } = await sb.from('recepciones').select('id', { count: 'exact', head: true }).eq('estado', 'borrador')
      if (error) throw error
      if (count) items.push({ key: 'recepciones', Icon: PackagePlus, titulo: `${count} recepción${count !== 1 ? 'es' : ''} sin confirmar`, detalle: 'Borradores: el stock aún no entra', href: '/ingresos', cta: 'Revisar', urgencia: 3 })
    } catch (err: any) {
      await logError({ mensaje: `Inicio · en curso (recepciones): ${err?.message ?? 'error'}`, archivo: 'components/hub/EnCurso.tsx', departamento: perfil?.departamento ?? null })
    }
  }

  if (items.length === 0) return null
  items.sort((a, b) => a.urgencia - b.urgencia)

  return (
    <div className="mb-9 anim-fade-up">
      <h2 className="seccion-label" style={{ '--seccion-acento': acento } as React.CSSProperties}>
        <span className="dot" /> En curso ahora
      </h2>
      <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {items.map(it => (
          <li key={it.key}>
            <Link href={it.href} className="panel flex items-center gap-3 p-4 hover:shadow-md transition-shadow group h-full">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center text-white flex-shrink-0" style={{ background: acento }}>
                <it.Icon size={19} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-800 text-[14px] leading-tight truncate">{it.titulo}</span>
                  {it.estado && <span className={cn('badge', it.estado.clase)}>{it.estado.texto}</span>}
                  {!!it.atraso && <span className="badge badge-red">Atrasado {it.atraso} d</span>}
                </div>
                <div className="text-xs text-brand-n500 leading-snug mt-0.5">{it.detalle}</div>
                {it.avance != null && (
                  <div className="flex items-center gap-2 mt-2" role="progressbar" aria-valuenow={it.avance} aria-valuemin={0} aria-valuemax={100}>
                    <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${it.avance}%` }} /></div>
                    <span className="text-[11px] font-semibold text-slate-600 w-9 text-right">{it.avance}%</span>
                  </div>
                )}
              </div>
              <span className="btn btn-sm btn-primary flex-shrink-0 hidden sm:inline-flex">
                {it.cta === 'Contar ahora' ? <Smartphone size={14} /> : null}{it.cta} <ArrowRight size={13} />
              </span>
              <ArrowRight size={16} className="text-slate-300 sm:hidden flex-shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
