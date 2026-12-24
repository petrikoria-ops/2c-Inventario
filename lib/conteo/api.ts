import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getPerfil, puedeVer, requireActivo } from '@/lib/auth/permisos.server'

// Entrada común de las rutas de conteo: módulo encendido + persona con sesión y cuenta activa.
// Quién puede contar, ver diferencias o cerrar lo decide la BASE (funciones SECURITY DEFINER y RLS);
// aquí solo se corta lo evidente y se evita llegar a la base sin sesión.
export async function entrada(clave: 'conteo' | 'ingresos' | 'picking' | 'inventario_general' = 'conteo'): Promise<{ error: NextResponse } | { error: null }> {
  const apagado = await requireActivo(clave)
  if (apagado) return { error: apagado }
  const perfil = await getPerfil()
  if (!perfil || !perfil.activo) {
    return { error: NextResponse.json({ error: 'No autorizado.' }, { status: 403 }) }
  }
  return { error: null }
}

// Ver materiales para contar: quien tiene el módulo Materiales, o quien está asignado a algún conteo
// (puede ser alguien de otra área, ej. Oficina Central). Solo devuelve código, descripción y unidad.
export async function puedeBuscarMateriales(sb: SupabaseClient): Promise<boolean> {
  const perfil = await getPerfil()
  if (!perfil) return false
  if (puedeVer(perfil, 'materiales')) return true
  const { count } = await sb.from('conteo_asignados').select('sesion_id', { count: 'exact', head: true }).eq('usuario_id', perfil.id)
  return !!count
}

export function idDe(valor: string): number | null {
  const n = Number(valor)
  return Number.isInteger(n) && n > 0 ? n : null
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
