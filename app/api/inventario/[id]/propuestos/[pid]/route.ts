import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/propuestos/[pid]/route.ts'

// El jefe de bodega resuelve un producto propuesto: { accion: 'crear' | 'asociar' | 'descartar', material_id?, codigo?, motivo? }.
//   crear    → material nuevo con stock 0 y precio 0 (el stock entra con el ajuste del cierre). Sin código: usa PREFIJO-NNN de su categoría.
//   asociar  → es un material que ya existe: sus cantidades pasan a ese material.
//   descartar→ con motivo; sus líneas quedan fuera del cálculo.
export async function POST(req: NextRequest, { params }: { params: { id: string; pid: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const denegado = await requireModificar('inventario_general')
  if (denegado) return denegado
  const proyecto = idDe(params.id)
  const pid = idDe(params.pid)
  const b = await req.json().catch(() => null)
  if (!proyecto || !pid || !['crear', 'asociar', 'descartar'].includes(b?.accion)) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const material = b.material_id == null ? null : idDe(String(b.material_id))
  if (b.accion === 'asociar' && !material) return NextResponse.json({ error: 'Elige el material del catálogo.' }, { status: 400 })

  const sb = getSupabaseServer()
  const { data: q } = await sb.from('inventario_propuestos').select('id').eq('id', pid).eq('proyecto_id', proyecto).maybeSingle()
  if (!q) return NextResponse.json({ error: 'Producto no encontrado.' }, { status: 404 })
  const { data, error } = await sb.rpc('inventario_resolver_propuesto', {
    p_propuesto: pid, p_accion: b.accion, p_material_id: material, p_codigo: texto(b.codigo, 30), p_motivo: texto(b.motivo, 300),
  })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
