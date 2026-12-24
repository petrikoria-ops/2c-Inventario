// Textos y colores compartidos del Proyecto de inventario (solo datos: sirve en servidor y en cliente).

export const NOMBRE_ESTADO_PROYECTO: Record<string, string> = {
  borrador: 'Borrador', en_preparacion: 'En preparación', en_conteo: 'En conteo',
  en_revision: 'En revisión', cerrado: 'Cerrado', anulado: 'Anulado',
}
export const BADGE_PROYECTO: Record<string, string> = {
  borrador: 'badge-gray', en_preparacion: 'badge-blue', en_conteo: 'badge-yellow',
  en_revision: 'badge-yellow', cerrado: 'badge-green', anulado: 'badge-gray',
}

export const NOMBRE_ESTADO_ZONA: Record<string, string> = {
  pendiente: 'Pendiente', contando: 'Contando', contada: 'Contada', en_reconteo: 'En reconteo', aprobada: 'Aprobada',
}
export const BADGE_ZONA: Record<string, string> = {
  pendiente: 'badge-gray', contando: 'badge-yellow', contada: 'badge-blue', en_reconteo: 'badge-yellow', aprobada: 'badge-green',
}

export const NOMBRE_ESTADO_ITEM: Record<string, string> = { bueno: 'Bueno', danado: 'Dañado', obsoleto: 'Obsoleto' }

/** Siguiente paso del proyecto, con lo que significa (para el botón y su confirmación). */
export const SIGUIENTE_ESTADO: Record<string, { a: 'en_preparacion' | 'en_conteo'; boton: string; aviso: string } | undefined> = {
  borrador: { a: 'en_preparacion', boton: 'Pasar a preparación', aviso: 'Desde aquí se arman las zonas y se asigna a las personas.' },
  en_preparacion: {
    a: 'en_conteo', boton: 'Iniciar el conteo',
    aviso: 'Se abre el conteo: cada persona cuenta solo en su zona, desde el celular. Las zonas ya no se pueden cambiar sin cuidado.',
  },
}

export const fechaCorta = (v?: string | null) => v ? new Date(v.length === 10 ? v + 'T12:00:00' : v).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Santiago' }) : '—'
