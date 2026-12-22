import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { sendMail } from '@/lib/email/sendMail'
import { escapeHtml, lineaSegura } from '@/lib/email/escapeHtml'
import { PUESTOS_POR_DEPARTAMENTO, type Departamento } from '@/lib/auth/permisos'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

// Ruta PÚBLICA (sin sesión). Por eso: tope de tamaño del cuerpo, validación
// estricta contra la lista oficial de departamentos/puestos, y nada del texto
// del solicitante entra sin escapar al correo que recibe el administrador.
const MAX_CUERPO = 4_000
const EMAIL_RE = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]{2,}$/

async function leerCuerpo(req: NextRequest): Promise<Record<string, unknown> | null> {
  const declarado = Number(req.headers.get('content-length') ?? 0)
  if (declarado > MAX_CUERPO) return null
  const texto = await req.text()
  if (texto.length > MAX_CUERPO) return null
  try {
    const json = JSON.parse(texto)
    return json && typeof json === 'object' && !Array.isArray(json) ? json : null
  } catch {
    return null
  }
}

export async function POST(req: NextRequest) {
  const body = await leerCuerpo(req)
  if (!body) return NextResponse.json({ error: 'Los datos enviados no son válidos.' }, { status: 400 })

  const nombre = typeof body.nombre_completo === 'string' ? body.nombre_completo.trim().replace(/\s+/g, ' ') : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const departamento = body.departamento_solicitado
  const puesto = body.puesto_solicitado

  if (!nombre || !email || typeof departamento !== 'string' || typeof puesto !== 'string') {
    return NextResponse.json({ error: 'Faltan datos del formulario.' }, { status: 400 })
  }
  if (nombre.length < 2 || nombre.length > 120 || /[\u0000-\u001f\u007f<>]/.test(nombre)) {
    return NextResponse.json({ error: 'El nombre no es válido (2 a 120 caracteres, sin símbolos < >).' }, { status: 400 })
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'El correo no es válido.' }, { status: 400 })
  }
  const puestosDepto = PUESTOS_POR_DEPARTAMENTO[departamento as Departamento]
  if (!Object.prototype.hasOwnProperty.call(PUESTOS_POR_DEPARTAMENTO, departamento) || !puestosDepto) {
    return NextResponse.json({ error: 'El departamento no es válido.' }, { status: 400 })
  }
  if (!puestosDepto.some(p => p.puesto === puesto)) {
    return NextResponse.json({ error: 'El puesto no corresponde a ese departamento.' }, { status: 400 })
  }

  const sb = getSupabaseServer()

  // Sin .select() después del insert: quien solicita acceso es anon (sin
  // sesión) y la única política de SELECT de esta tabla es para el
  // Administrador de software — pedir la fila de vuelta (RETURNING)
  // exige también permiso de lectura, y eso hacía fallar el insert
  // completo con un error de RLS aunque el INSERT en sí estuviera permitido.
  const { error } = await sb
    .from('solicitudes_enrolamiento')
    .insert({
      nombre_completo: nombre,
      email,
      departamento_solicitado: departamento,
      puesto_solicitado: puesto,
    })

  if (error) {
    // 23505 = ya hay una solicitud pendiente con ese correo (índice único parcial).
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'Ya hay una solicitud pendiente con ese correo. El administrador la revisará; no hace falta enviarla de nuevo.' },
        { status: 409 },
      )
    }
    return respuestaError(error, 'app/api/solicitudes-enrolamiento/route.ts')
  }

  const adminEmail = process.env.ADMIN_SOFTWARE_EMAIL
  if (adminEmail) {
    const sitio = escapeHtml(process.env.NEXT_PUBLIC_SITE_URL ?? '')
    // El aviso es un extra: si el SMTP falla la solicitud igual quedó guardada.
    await sendMail({
      to: adminEmail,
      subject: `Nueva solicitud de acceso — ${lineaSegura(nombre)}`,
      html: `
        <p>Hay una nueva solicitud de acceso a 2C Inventario:</p>
        <ul>
          <li><b>Nombre:</b> ${escapeHtml(nombre)}</li>
          <li><b>Email:</b> ${escapeHtml(email)}</li>
          <li><b>Departamento solicitado:</b> ${escapeHtml(departamento)}</li>
          <li><b>Puesto solicitado:</b> ${escapeHtml(puesto)}</li>
        </ul>
        <p>Entra a <a href="${sitio}/admin/solicitudes">/admin/solicitudes</a> (con tu sesión de Administrador de software) para aprobarla o rechazarla.</p>
      `,
    })
  }

  return NextResponse.json({ ok: true })
}
