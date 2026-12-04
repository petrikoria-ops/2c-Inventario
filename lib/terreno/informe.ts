import type { SupabaseClient } from '@supabase/supabase-js'
import { BUCKET_DATOS, OBRAS_TERRENO, asegurarBucket, asegurarBucketDatos, listarFotos, type FotoNube } from './obras'

// Lo que cada teléfono deja en su checklist (public/terreno/*/fotos.html,
// función nubeEstadoSubir()) para el informe en vivo: 1 archivo por
// teléfono en `obras/<slug>/estado/checklist-<dispositivo>.json`.
export interface ItemChecklistEstado {
  id: string
  nombre: string
  ref: string
  na: boolean
  nota: string
  /** fotos tomadas para este ítem (en este teléfono) */
  fotos: number
  /** de esas, cuántas ya confirmó la nube */
  enNube: number
}

export interface SeccionChecklistEstado {
  id: string
  titulo: string
  tipos: string[] | null
  items: ItemChecklistEstado[]
}

export interface DatosChecklist {
  obra: string
  tecnico: string
  /** ids de fotos borradas en el teléfono — para no mostrarlas como vigentes */
  borradas: string[]
  secciones: SeccionChecklistEstado[]
}

// Lo que cada teléfono deja en su ruta (public/terreno/*/ruta.html, el
// fetch a /api/terreno/estado con tipo:'ruta'): 1 archivo por teléfono en
// `obras/<slug>/estado/ruta-<dispositivo>.json`.
export interface DatosRuta {
  /** estado de cada circuito por id: s='ok'|'obs'|'' (pendiente), n=nota, t=último cambio (ms) */
  est: Record<string, { s?: string; n?: string; t?: number }>
  /** total de circuitos por módulo: E = enchufes, L = iluminación */
  tot: { E: number; L: number }
  /** grupo (tablero) y descripción de cada circuito marcado, para mostrarlo sin tener que recargar el plano */
  info: Record<string, { g?: string; d?: string }>
}

export type EstadoTerreno =
  | { tipo: 'checklist'; dispositivo: string; autor: string; ts: number; datos: DatosChecklist }
  | { tipo: 'ruta'; dispositivo: string; autor: string; ts: number; datos: DatosRuta }

export interface InformeObra {
  obra: string
  ahora: number
  fotos: FotoNube[]
  estados: EstadoTerreno[]
}

/**
 * Lee el informe en vivo de una obra (fotos + estado de checklist/ruta de
 * cada teléfono) directo de Storage con la service_role — misma lógica que
 * usaba antes `app/api/terreno/informe/route.ts` a mano, ahora compartida con
 * la vista autenticada de la app (`app/api/checklists-terreno/[slug]/route.ts`).
 *
 * `soloEstados` omite `listarFotos` (sin firmar URLs): más liviano, lo usa
 * el teléfono para ver el avance del equipo y el polling de la vista in-app.
 */
export async function leerInformeObra(
  sb: SupabaseClient, slug: string, opts: { soloEstados?: boolean } = {},
): Promise<InformeObra> {
  await asegurarBucket(sb)
  await asegurarBucketDatos(sb)
  const fotos = opts.soloEstados ? [] : await listarFotos(sb, slug)

  const prefijo = `obras/${slug}/estado`
  const { data: lista, error } = await sb.storage.from(BUCKET_DATOS).list(prefijo, { limit: 100 })
  if (error) throw error
  const estados: EstadoTerreno[] = []
  for (const o of (lista ?? []).filter(x => x.id && x.name.endsWith('.json'))) {
    const { data } = await sb.storage.from(BUCKET_DATOS).download(`${prefijo}/${o.name}`)
    if (!data) continue
    try { estados.push(JSON.parse(await data.text()) as EstadoTerreno) } catch { /* archivo dañado: se ignora */ }
  }
  return { obra: OBRAS_TERRENO[slug].nombre, ahora: Date.now(), fotos, estados }
}
