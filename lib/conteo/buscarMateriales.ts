import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { entrada, puedeBuscarMateriales } from '@/lib/conteo/api'
import { leerCodigoEscaneado } from '@/lib/ubicaciones'


// Busca materiales para contar. Solo devuelve id, código, descripción y unidad: NO el stock (conteo a ciegas).
//   ?q=texto   → coincidencias por código o descripción (máx. 20)
//   ?codigo=X  → coincidencia EXACTA por código (lo que lee la pistola o la cámara; acepta «M:CÓDIGO»)
export async function buscarMateriales(req: NextRequest, clave: 'conteo' | 'ingresos' | 'inventario_general', archivo: string) {
  const ent = await entrada(clave)
  if (ent.error) return ent.error
  const sb = getSupabaseServer()
  if (!(await puedeBuscarMateriales(sb))) return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
  const exacto = req.nextUrl.searchParams.get('codigo')
  if (exacto !== null) {
    const { codigo } = leerCodigoEscaneado(exacto)
    if (!codigo) return NextResponse.json({ material: null })
    // Por código, código de barras o un código vinculado desde el conteo (material_por_codigo). Si esa función aún no
    // está en la base (falta la migración), se busca solo por código, como antes.
    const viaje = await sb.rpc('material_por_codigo', { p_codigo: codigo })
    if (!viaje.error) {
      const f = ((viaje.data ?? []) as { o_id: number; o_codigo: string; o_descripcion: string; o_unidad: string }[])[0]
      return NextResponse.json({ material: f ? { id: f.o_id, codigo: f.o_codigo, descripcion: f.o_descripcion, unidad: f.o_unidad } : null })
    }
    const { data, error } = await sb.from('materiales').select('id, codigo, descripcion, unidad')
      .eq('activo', true).ilike('codigo', codigo.replace(/[%_\\]/g, '\\$&')).limit(10)
    if (error) return await respuestaError(error, archivo)
    const m = (data ?? []).find(x => x.codigo.toLowerCase() === codigo.toLowerCase()) ?? null
    return NextResponse.json({ material: m })
  }
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().replace(/[%,()*\\]/g, ' ').slice(0, 60)
  if (q.length < 2) return NextResponse.json({ materiales: [] })
  const { data, error } = await sb.from('materiales').select('id, codigo, descripcion, unidad')
    .eq('activo', true).or(`codigo.ilike.%${q}%,descripcion.ilike.%${q}%`).order('codigo').limit(20)
  if (error) return await respuestaError(error, archivo)
  return NextResponse.json({ materiales: data ?? [] })
}
