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
//   23505  → 409 ya existe               22P02/23502/23514/22003 → 400 datos no válidos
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

export async function respuestaError(
  error: ErrorDb | null | undefined,
  contexto: string,
): Promise<NextResponse> {
  const code = error?.code ?? ''
  const mensaje = error?.message ?? 'Error desconocido'

  if (code === 'P0001') {
    const status = POR_HINT[error?.hint ?? ''] ?? 400
    const cuerpo: Record<string, unknown> = { error: mensaje }
    // El detalle (una línea por ítem) viaja como `stockErrors`, que la UI ya sabe mostrar.
    if (error?.hint === 'stock_insuficiente' && error.details) {
      cuerpo.stockErrors = error.details.split('\n').filter(Boolean)
    }
    return NextResponse.json(cuerpo, { status })
  }
  if (code === '42501') {
    return NextResponse.json({ error: 'No tienes permiso para realizar esta operación.' }, { status: 403 })
  }
  if (code === '23503') {
    return NextResponse.json({ error: 'No se puede completar: el registro está relacionado con otros datos.' }, { status: 409 })
  }
  if (code === '23505') {
    return NextResponse.json({ error: 'Ya existe un registro con ese valor.' }, { status: 409 })
  }
  if (['22P02', '23502', '23514', '22003', '22023'].includes(code)) {
    return NextResponse.json({ error: 'Los datos enviados no son válidos.' }, { status: 400 })
  }

  await logError({ mensaje: `[${code || 'sin código'}] ${mensaje}`, archivo: contexto })
  return NextResponse.json(
    { error: 'Ocurrió un error inesperado. Intenta de nuevo; si persiste, avisa al administrador.' },
    { status: 500 },
  )
}
