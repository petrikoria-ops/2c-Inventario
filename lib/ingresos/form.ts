// Lógica pura del formulario de ingresos (sin React ni red): armar y validar la recepción antes de enviarla.
// La base vuelve a validar todo (guardar_recepcion / confirmar_recepcion); esto solo da el error claro antes.
// Igual que `leerCantidad` de lib/conteo/formato; copiada aquí para que las pruebas en Node importen este archivo (sin extensión no resuelve).
function leerCantidad(t: string): number {
  const limpio = t.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(limpio)) return NaN
  return Number(limpio)
}

export interface LineaIngreso {
  clave: string                       // identificador local de la fila
  material_id: number
  codigo: string
  descripcion: string
  unidad: string
  cantidad: string                    // lo que escribe la persona
  ubicacion_id: number | null         // null = la de la cabecera
  solicitud_item_id: number | null
}

export interface CabeceraIngreso {
  proveedor_id: number | null
  proveedor_nombre: string
  documento_tipo: 'guia' | 'factura' | 'otro' | ''
  documento_numero: string
  solicitud_id: number | null
  ubicacion_id: number | null
  notas: string
}

export interface ItemSolicitud { id: number; material_id: number | null; codigo: string; descripcion: string; unidad: string | null; pedida: number; recibido: number }

export const saldo = (i: ItemSolicitud) => Math.max(0, i.pedida - i.recibido)

/** Agrega el material; si ya está en la lista no duplica la fila (devuelve su clave para enfocarla). */
export function agregarMaterial(
  lineas: LineaIngreso[],
  m: { id: number; codigo: string; descripcion: string; unidad: string },
  itemsSolicitud: ItemSolicitud[] = [],
  nuevaClave: () => string,
): { lineas: LineaIngreso[]; clave: string; yaEstaba: boolean } {
  const ya = lineas.find(l => l.material_id === m.id)
  if (ya) return { lineas, clave: ya.clave, yaEstaba: true }
  const sol = itemsSolicitud.find(i => i.material_id === m.id && saldo(i) > 0) ?? itemsSolicitud.find(i => i.material_id === m.id)
  const clave = nuevaClave()
  return {
    lineas: [...lineas, { clave, material_id: m.id, codigo: m.codigo, descripcion: m.descripcion, unidad: m.unidad, cantidad: '', ubicacion_id: null, solicitud_item_id: sol?.id ?? null }],
    clave, yaEstaba: false,
  }
}

/** Una fila por cada ítem de la compra con saldo pendiente (cantidad = saldo). Salta los que ya están. */
export function agregarPendientes(lineas: LineaIngreso[], items: ItemSolicitud[], nuevaClave: () => string): LineaIngreso[] {
  const out = [...lineas]
  for (const i of items) {
    if (i.material_id == null || saldo(i) <= 0 || out.some(l => l.material_id === i.material_id)) continue
    out.push({ clave: nuevaClave(), material_id: i.material_id, codigo: i.codigo, descripcion: i.descripcion, unidad: i.unidad ?? '', cantidad: String(saldo(i)), ubicacion_id: null, solicitud_item_id: i.id })
  }
  return out
}

/** Errores que impiden CONFIRMAR (para guardar un borrador basta con menos). */
export function erroresParaConfirmar(c: CabeceraIngreso, lineas: LineaIngreso[]): string[] {
  const e: string[] = []
  if (!c.proveedor_id && !c.proveedor_nombre.trim()) e.push('Falta el proveedor.')
  if (!c.documento_tipo) e.push('Elige si es guía, factura u otro documento.')
  if (!c.documento_numero.trim()) e.push('Falta el N° de guía o factura.')
  if (lineas.length === 0) e.push('Agrega al menos un material.')
  lineas.forEach(l => {
    const n = leerCantidad(l.cantidad)
    if (Number.isNaN(n) || n <= 0) e.push(`${l.codigo}: escribe una cantidad mayor que 0.`)
  })
  return e
}

export function armarEnvio(c: CabeceraIngreso, lineas: LineaIngreso[]) {
  return {
    cabecera: {
      proveedor_id: c.proveedor_id, proveedor_nombre: c.proveedor_nombre.trim() || null,
      documento_tipo: c.documento_tipo || null, documento_numero: c.documento_numero.trim() || null,
      solicitud_id: c.solicitud_id, ubicacion_id: c.ubicacion_id, notas: c.notas.trim() || null,
    },
    items: lineas.map(l => ({ material_id: l.material_id, cantidad: leerCantidad(l.cantidad), ubicacion_id: l.ubicacion_id, solicitud_item_id: l.solicitud_item_id })),
  }
}
