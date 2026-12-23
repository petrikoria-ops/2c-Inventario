import { getSupabaseServer } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { requireModificar } from '@/lib/auth/permisos.server'
import { respuestaError } from '@/lib/errors/respuestaError'
import { registrarStockInicial } from '@/lib/inventario/stockInicial'

export const dynamic = 'force-dynamic'

// POST /api/materiales/upsert
// Body: { rows: MappedRow[], updateStock: boolean }
// Returns: { added, updated, errors }

interface MappedRow {
  codigo:           string
  descripcion:      string
  categoria_nombre: string
  unidad:           string
  stock_actual:     number | null
  stock_minimo:     number | null
  precio_unitario:  number | null
  ubicacion:        string
  notas:            string
}

export async function POST(req: Request) {
  const denegado = await requireModificar('materiales')
  if (denegado) return denegado

  const { rows, updateStock } = (await req.json()) as {
    rows: MappedRow[]
    updateStock: boolean
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ added: 0, updated: 0, errors: [] })
  }

  const sb = getSupabaseServer()

  // 1. Obtener categorías existentes y crear las faltantes
  const _catSet = rows.map(r => r.categoria_nombre).filter(Boolean)
  const categoriaNombres = _catSet.filter((v, i) => _catSet.indexOf(v) === i)
  const { data: cats } = await sb.from('categorias').select('id, nombre')
  const catMap = new Map<string, number>(
    (cats ?? []).map((c: any) => [c.nombre.toLowerCase(), c.id])
  )
  for (const nombre of categoriaNombres) {
    const key = nombre.toLowerCase()
    if (!catMap.has(key)) {
      const { data: newCat } = await sb
        .from('categorias')
        .insert({ nombre })
        .select('id')
        .single()
      if (newCat) catMap.set(key, (newCat as any).id)
    }
  }

  // 2. Detectar cuáles códigos ya existen
  const codigos = rows.map(r => r.codigo).filter(Boolean)
  const { data: existing } = await sb
    .from('materiales')
    .select('codigo')
    .in('codigo', codigos)
  const existingSet = new Set<string>((existing ?? []).map((e: any) => e.codigo))

  // 3. Separar en filas nuevas y a actualizar
  const toInsert: any[] = []
  const toUpdate: any[] = []
  const errors:   { codigo: string; error: string }[] = []
  const stockInicial = new Map<string, number>()

  for (const row of rows) {
    if (!row.codigo || !row.descripcion) {
      errors.push({
        codigo: row.codigo ?? '(sin código)',
        error: 'Código y descripción son obligatorios',
      })
      continue
    }

    const catId = row.categoria_nombre
      ? catMap.get(row.categoria_nombre.toLowerCase())
      : undefined

    const base: any = {
      codigo:          row.codigo.toString().trim(),
      descripcion:     row.descripcion.toString().trim(),
      unidad:          row.unidad || 'UN',
      stock_minimo:    Number(row.stock_minimo)    || 0,
      precio_unitario: Number(row.precio_unitario) || 0,
      ubicacion:       row.ubicacion || null,
      notas:           row.notas    || null,
      activo:          true,
    }
    if (catId) base.categoria_id = catId

    if (existingSet.has(row.codigo)) {
      // El stock de un material que YA existe no se sobrescribe desde aquí: se
      // movería sin dejar movimiento (rompe la regla «stock solo vía movimientos»).
      // Para corregirlo hay que registrar un ajuste (/api/movimientos o una
      // solicitud de ajuste). Se avisa en `errors` en vez de ignorarlo en silencio.
      if (updateStock && row.stock_actual != null) {
        errors.push({
          codigo: row.codigo,
          error: 'El stock de un material existente no se actualiza desde la importación: registra un ajuste de inventario.',
        })
      }
      toUpdate.push(base)
    } else {
      const inicial = Math.max(Number(row.stock_actual) || 0, 0)
      if (inicial > 0) stockInicial.set(base.codigo, inicial)
      base.stock_actual = 0   // el stock inicial entra como movimiento (registrar_movimiento), no escrito directo
      toInsert.push(base)
    }
  }

  // 4. Insertar nuevos
  let added = 0
  if (toInsert.length > 0) {
    const { error: errIns } = await sb.from('materiales').insert(toInsert)
    if (errIns) {
      return await respuestaError(errIns, 'app/api/materiales/upsert/route.ts')
    }
    added = toInsert.length
    if (stockInicial.size) errors.push(...await registrarStockInicial(sb, stockInicial, 'Stock inicial (importación)'))
  }

  // 5. Upsert existentes (ON CONFLICT codigo DO UPDATE)
  let updated = 0
  if (toUpdate.length > 0) {
    const { error: errUpd } = await sb
      .from('materiales')
      .upsert(toUpdate, { onConflict: 'codigo' })
    if (errUpd) {
      return await respuestaError(errUpd, 'app/api/materiales/upsert/route.ts')
    }
    updated = toUpdate.length
  }

  return NextResponse.json({ added, updated, errors })
}
