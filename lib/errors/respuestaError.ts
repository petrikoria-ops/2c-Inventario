import { NextResponse } from 'next/server'
import { logError } from './logError'

// Traduce un error de Supabase/Postgres a una respuesta HTTP segura: el cliente
// nunca recibe el texto crudo de la base (nombres de tablas, constraints, SQL).
// El detalle real va a `error_log` (solo lo ven admin_software/master).
//
// Mapeo por SQLSTATE (mismo criterio que CHL-Gestión, app/api/terreno/sync):
//   P0001  → regla de negocio levantada por nuestras funciones SQL: su mensaje SÍ es
//            para el usuario. El `hint` decide el estado HTTP:
//              stock_insuficiente 400 · stock_cambio 409 · estado 409 · no_encontrado 404 · datos 400
//   42501  → 403 sin permiso            23503 → 409 referencia
//   23505  → 409 ya existe               22P02/23502/23514/22003/22023 → 400 datos no válidos
//   PGRST116 (.single() sin fila) → 404
//   otro   → 500 genérico + error_log

export interface ErrorDb {
  code?: string | null
  message?: string | null
  hint?: string | null
  details?: string | null
}

const POR_HINT: Record<string, number> = {
  stock_insuficiente: 400,
  stock_cambio: 409,
  estado: 409,
  no_encontrado: 404,
  datos: 400,
}

const GENERICO = 'Ocurrió un error inesperado. Intenta de nuevo; si persiste, avisa al administrador.'

interface Clasificado { status: number; mensaje: string; registrar: boolean; stockErrors?: string[] }

function clasificar(error: ErrorDb | null | undefined): Clasificado {
  const code = error?.code ?? ''

  if (code === 'P0001') {
    const clasif: Clasificado = {
      status: POR_HINT[error?.hint ?? ''] ?? 400,
      mensaje: error?.message ?? 'No se pudo completar la operación.',
      registrar: false,
    }
    // El detalle (una línea por ítem) viaja como `stockErrors`, que la UI ya sabe mostrar.
    if (error?.hint === 'stock_insuficiente' && error.details) {
      clasif.stockErrors = error.details.split('\n').filter(Boolean)
    }
    return clasif
  }
  if (code === '42501') return { status: 403, mensaje: 'No tienes permiso para realizar esta operación.', registrar: false }
  if (code === 'PGRST116') return { status: 404, mensaje: 'No se encontró el registro.', registrar: false }
  if (code === '23503') return { status: 409, mensaje: 'No se puede completar: el registro está relacionado con otros datos.', registrar: false }
  if (code === '23505') return { status: 409, mensaje: 'Ya existe un registro con ese valor.', registrar: false }
  if (['22P02', '23502', '23514', '22003', '22023'].includes(code)) {
    return { status: 400, mensaje: 'Los datos enviados no son válidos.', registrar: false }
  }
  return { status: 500, mensaje: GENERICO, registrar: true }
}

/** Texto seguro para mostrar al usuario (p. ej. el error de UNA fila en una importación). */
export function mensajeSeguro(error: ErrorDb | null | undefined): string {
  return clasificar(error).mensaje
}

export async function respuestaError(
  error: ErrorDb | null | undefined,
  contexto: string,
): Promise<NextResponse> {
  const c = clasificar(error)
  if (c.registrar) {
    await logError({ mensaje: `[${error?.code || 'sin código'}] ${error?.message ?? 'Error desconocido'}`, archivo: contexto })
  }
  const cuerpo: Record<string, unknown> = { error: c.mensaje }
  if (c.stockErrors) cuerpo.stockErrors = c.stockErrors
  return NextResponse.json(cuerpo, { status: c.status })
}
