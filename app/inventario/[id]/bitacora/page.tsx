import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronLeft, History } from 'lucide-react'
import type { Metadata } from 'next'
import { getSupabaseServer } from '@/lib/supabase/server'
import { getPerfil, puedeGestionarUbicaciones } from '@/lib/auth/permisos.server'
import { cargarBitacora, cargarProyecto } from '@/lib/inventario/datos'
import { NOMBRE_ACCION, detalleBitacora, nombreAccion } from '@/lib/inventario/bitacora'

export const metadata: Metadata = { title: 'Bitácora del inventario — 2C Inventario' }
export const dynamic = 'force-dynamic'

const BORDE = { borderColor: 'rgb(var(--bd-hE8EAED))' }

// Bitácora: quién hizo qué y cuándo. Solo se inserta (la base impide editar o borrar) y la leen quienes gestionan el inventario.
export default async function BitacoraPage({ params, searchParams }: { params: { id: string }; searchParams: { accion?: string; q?: string } }) {
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) redirect('/login')
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) notFound()
  const sb = getSupabaseServer()
  const { proyecto } = await cargarProyecto(sb, id)
  if (!proyecto) notFound()

  const aprueba = perfil.nivel_acceso === 'master' || (perfil.departamento === 'bodega' && perfil.nivel_acceso === 'administrador')
  if (!aprueba && !puedeGestionarUbicaciones(perfil)) redirect(`/inventario/${id}`)

  const todas = await cargarBitacora(sb, id)
  const accion = searchParams.accion && NOMBRE_ACCION[searchParams.accion] ? searchParams.accion : ''
  const q = (searchParams.q ?? '').trim().toLowerCase().slice(0, 60)
  const filas = todas.filter(e => (!accion || e.accion === accion)
    && (!q || `${e.usuario_nombre ?? ''} ${nombreAccion(e.accion)} ${detalleBitacora(e)}`.toLowerCase().includes(q))).reverse()   // lo más nuevo primero
  const usadas = Array.from(new Set(todas.map(e => e.accion)))

  return (
    <div className="p-5 w-full max-w-4xl">
      <Link href={`/inventario/${id}`} className="inline-flex items-center gap-1 text-sm text-brand-n500 mb-3"><ChevronLeft size={15} /> {proyecto.folio} · {proyecto.nombre}</Link>
      <div className="flex items-center gap-3 mb-4">
        <History size={20} className="text-slate-700" />
        <div className="flex-1">
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Bitácora</h1>
          <p className="text-sm text-brand-n500">{todas.length} registro(s). No se pueden editar ni borrar.</p>
        </div>
      </div>

      <form method="get" className="flex flex-wrap gap-2 mb-4">
        <select name="accion" defaultValue={accion} className="input">
          <option value="">Todas las acciones</option>
          {usadas.map(a => <option key={a} value={a}>{nombreAccion(a)}</option>)}
        </select>
        <input name="q" defaultValue={searchParams.q ?? ''} className="input flex-1 min-w-[10rem]" placeholder="Buscar persona o detalle…" maxLength={60} />
        <button className="btn btn-outline" type="submit">Filtrar</button>
        {(accion || q) && <Link href={`/inventario/${id}/bitacora`} className="btn btn-ghost">Quitar filtros</Link>}
      </form>

      {filas.length === 0 ? <p className="text-sm text-brand-n500">No hay registros con ese filtro.</p> : (
        <div className="rounded-2xl border bg-white overflow-x-auto" style={BORDE}>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-brand-n500"><th className="p-2">N°</th><th className="p-2">Fecha</th><th className="p-2">Quién</th><th className="p-2">Qué</th><th className="p-2">Detalle</th></tr></thead>
            <tbody>
              {filas.slice(0, 500).map(e => (
                <tr key={e.id} className="border-t align-top" style={BORDE}>
                  <td className="p-2 text-brand-n500">{e.id}</td>
                  <td className="p-2 whitespace-nowrap">{new Date(e.creado_en).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="p-2">{e.usuario_nombre ?? '—'}</td>
                  <td className="p-2 font-semibold">{nombreAccion(e.accion)}</td>
                  <td className="p-2">{detalleBitacora(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filas.length > 500 && <p className="text-xs text-brand-n500 p-2">Se muestran los 500 más recientes de {filas.length}. El Excel trae todos.</p>}
        </div>
      )}
    </div>
  )
}
