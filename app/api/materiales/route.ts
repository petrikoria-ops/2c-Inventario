import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { estaBajoMinimo, escapeOrFilterValue } from '@/lib/utils'
import { getPerfil, requireCrear, puedeVerPrecios } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { registrarStockInicial } from '@/lib/inventario/stockInicial'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 1000

// Supervisor/Maestro/Ayudante no ven precio en ningún lugar que use este
// endpoint (tabla de materiales, y los buscadores de materiales de
// Solicitudes/Salidas/Pedidos a bodega, que también pegan acá) —
// ver puedeVerPrecios() en lib/auth/permisos.ts.
function ocultarPrecios<T extends { precio_unitario?: unknown }>(rows: T[]): T[] {
  return rows.map(r => ({ ...r, precio_unitario: 0 }))
}

export async function GET(req: NextRequest) {
  const sb = getSupabaseServer()
  const perfil = await getPerfil()
  const verPrecios = puedeVerPrecios(perfil)
  const { searchParams: p } = new URL(req.url)
  const q           = p.get('q') ?? ''
  const categoriaId = p.get('categoria') ?? ''
  const bajoMinimo  = p.get('bajo_minimo') === '1'
  const page        = Math.max(1, parseInt(p.get('page') ?? '1'))
  const limit       = parseInt(p.get('limit') ?? '50')
  const offset      = (page - 1) * limit

  if (bajoMinimo) {
    // stock_actual <= stock_minimo se filtra en JS porque PostgREST no
    // soporta comparar dos columnas — para no truncar en silencio si hay
    // más materiales que un límite fijo, se pagina hasta traerlos todos
    // (query nueva cada vuelta: reusar el builder entre awaits es frágil).
    const all: any[] = []
    let from = 0
    while (true) {
      let query = sb
        .from('materiales')
        .select('*,categorias(id,nombre,color),proveedores(id,nombre)')
        .eq('activo', true)
      if (q) {
        const safeQ = escapeOrFilterValue(q)
        query = query.or(`codigo.ilike."%${safeQ}%",descripcion.ilike."%${safeQ}%",codigo_barras.ilike."%${safeQ}%"`)
      }
      if (categoriaId) query = query.eq('categoria_id', categoriaId)

      const { data, error } = await query.order('codigo').range(from, from + PAGE_SIZE - 1)
      if (error) return await respuestaError(error, 'app/api/materiales/route.ts')
      all.push(...(data ?? []))
      if (!data || data.length < PAGE_SIZE) break
      from += PAGE_SIZE
    }
    const filtered = all.filter(m => estaBajoMinimo(m.stock_actual, m.stock_minimo))
    return NextResponse.json({ data: verPrecios ? filtered : ocultarPrecios(filtered), total: filtered.length, page: 1, limit: filtered.length })
  }

  let query = sb
    .from('materiales')
    .select('*,categorias(id,nombre,color),proveedores(id,nombre)', { count: 'exact' })
    .eq('activo', true)

  if (q) {
    const safeQ = escapeOrFilterValue(q)
    query = query.or(`codigo.ilike."%${safeQ}%",descripcion.ilike."%${safeQ}%",codigo_barras.ilike."%${safeQ}%"`)
  }
  if (categoriaId) query = query.eq('categoria_id', categoriaId)

  const { data, count, error } = await query.order('codigo').range(offset, offset + limit - 1)
  if (error) return await respuestaError(error, 'app/api/materiales/route.ts')

  return NextResponse.json({ data: verPrecios ? (data ?? []) : ocultarPrecios(data ?? []), total: count ?? 0, page, limit })
}

export async function POST(req: NextRequest) {
  const denegado = await requireCrear('materiales')
  if (denegado) return denegado
  const sb = getSupabaseServer()
  const body = await req.json()
  if (!puedeVerPrecios(await getPerfil())) delete body.precio_unitario

  // El código tiene UNIQUE en la base sin importar "activo": si el código
  // ya lo usó un material eliminado, el insert falla con un error crudo de
  // Postgres. Lo detectamos antes para devolver un mensaje claro y útil.
  if (body.codigo) {
    const { data: existente } = await sb
      .from('materiales')
      .select('id,activo')
      .eq('codigo', body.codigo)
      .maybeSingle()
    if (existente) {
      const msg = existente.activo
        ? `Ya existe un material activo con el código "${body.codigo}".`
        : `El código "${body.codigo}" ya lo usó un material eliminado anteriormente. Usa otro código, o pide que reactiven ese material en vez de crear uno nuevo.`
      return NextResponse.json({ error: msg }, { status: 409 })
    }
  }

  // Solo estas columnas se aceptan al crear (antes se insertaba el cuerpo completo, con cualquier campo).
  // El stock inicial NO se escribe directo: el material nace en 0 y la existencia entra como movimiento.
  const permitidas = ['codigo', 'descripcion', 'categoria_id', 'unidad', 'stock_minimo', 'ubicacion', 'precio_unitario', 'proveedor_id', 'codigo_barras', 'notas'] as const
  const fila: Record<string, unknown> = {}
  for (const k of permitidas) if (k in body) fila[k] = body[k]
  const inicial = Math.max(Number(body.stock_actual) || 0, 0)

  const { error, data } = await sb
    .from('materiales')
    .insert({ ...fila, stock_actual: 0 })
    .select('*,categorias(id,nombre,color),proveedores(id,nombre)')
    .single()
  if (error) return await respuestaError(error, 'app/api/materiales/route.ts')

  if (inicial > 0) {
    const fallos = await registrarStockInicial(sb, new Map([[data.codigo as string, inicial]]))
    if (fallos.length) return NextResponse.json({ ...data, aviso: fallos[0].error }, { status: 201 })
    const { data: actualizado } = await sb.from('materiales').select('*,categorias(id,nombre,color),proveedores(id,nombre)').eq('id', data.id).single()
    return NextResponse.json(actualizado ?? data, { status: 201 })
  }
  return NextResponse.json(data, { status: 201 })
}
