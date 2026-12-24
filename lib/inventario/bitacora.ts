import type { EntradaBitacora } from './datos'

// Texto legible de cada acción de la bitácora (la base guarda un código estable; aquí se traduce para personas).
export const NOMBRE_ACCION: Record<string, string> = {
  proyecto_creado: 'Se creó el inventario',
  proyecto_editado: 'Se editó el plan',
  etapa_editada: 'Se actualizó una etapa',
  zona_creada: 'Se creó una zona',
  zona_editada: 'Se editó una zona',
  zona_eliminada: 'Se eliminó una zona',
  estado_cambiado: 'Cambió el estado',
  ubicacion_terminada: 'Se terminó de contar una ubicación',
  ubicacion_reabierta: 'Se reabrió una ubicación',
  ubicacion_vacia: 'Se marcó una ubicación vacía',
  ubicacion_vacia_quitada: 'Se quitó la marca de vacía',
  zona_aprobada: 'Se aprobó una zona',
  zona_aprobacion_revocada: 'Se revocó la aprobación de una zona',
  producto_propuesto: 'Se propuso un producto nuevo',
  producto_crear: 'Se creó el material de un producto nuevo',
  producto_asociar: 'Se asoció un producto nuevo a uno existente',
  producto_descartar: 'Se descartó un producto nuevo',
  codigo_vinculado: 'Se agregó un código a un producto existente',
  decisiones: 'El jefe tomó decisiones',
  reconteo_pedido: 'Se pidió un reconteo',
  cierre_parcial: 'Cierre parcial (quedó en reconteo)',
  inventario_cerrado: 'Se cerró el inventario',
  inventario_anulado: 'Se anuló el inventario',
}

export const nombreAccion = (a: string) => NOMBRE_ACCION[a] ?? a

const ESTADOS: Record<string, string> = { borrador: 'borrador', en_preparacion: 'en preparación', en_conteo: 'en conteo', en_revision: 'en revisión', cerrado: 'cerrado', anulado: 'anulado' }

/** Una línea de detalle corta (qué cambió) sacada de antes/después/nota. Sin inventar: si no hay datos, queda vacío. */
export function detalleBitacora(e: EntradaBitacora): string {
  const d = e.despues && typeof e.despues === 'object' ? e.despues : null
  const a = e.antes && typeof e.antes === 'object' ? e.antes : null
  const partes: string[] = []
  if (e.accion === 'estado_cambiado' && a?.estado && d?.estado) partes.push(`${ESTADOS[a.estado] ?? a.estado} → ${ESTADOS[d.estado] ?? d.estado}`)
  else if (e.accion === 'inventario_cerrado' && d) partes.push(`${d.ajustados ?? 0} ajustado(s), ${d.reubicados ?? 0} reubicado(s), ${d.sin_diferencia ?? 0} sin diferencia`)
  else if (e.accion === 'cierre_parcial' && d) partes.push(`${d.a_reconteo ?? 0} ítem(s) a reconteo`)
  else if (e.accion === 'reconteo_pedido' && d) partes.push(`${d.items ?? 0} ítem(s)`)
  else if (e.accion === 'decisiones' && Array.isArray(d)) partes.push(`${d.length} decisión(es)`)
  else if (e.accion === 'producto_propuesto' && d?.descripcion) partes.push(`${d.descripcion} (${d.unidad ?? ''})`)
  else if (e.accion === 'codigo_vinculado' && d?.codigo) partes.push(`${d.codigo} → ${d.material ?? ''}`)
  else if (d && typeof d.nombre === 'string') partes.push(d.nombre)
  if (e.nota) partes.push(e.nota)
  return partes.join(' · ')
}
