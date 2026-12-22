import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getPerfil } from '@/lib/auth/permisos.server'
import { PUESTOS_POR_DEPARTAMENTO, type Departamento } from '@/lib/auth/permisos'
import { generarClaveTemporal } from '@/lib/auth/clave'
import { logError } from '@/lib/errors/logError'
import { respuestaError } from '@/lib/errors/respuestaError'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

const ARCHIVO = 'app/api/admin/solicitudes/[id]/aprobar/route.ts'
const NIVELES = ['maestro', 'modificador', 'administrador', 'admin_software', 'master']

// Alta EN UN SOLO PASO que se deshace si algo falla:
//   1. RESERVA la solicitud con un update condicional (estado 'pendiente' →
//      'aprobada'). Si dos admins aprueban a la vez, solo uno la consigue.
//   2. Crea la cuenta de Auth: invitación por correo, o clave temporal para
//      quien no tiene correo (se devuelve UNA vez en la respuesta).
//   3. Crea el perfil (con debe_cambiar_clave).
//   Si falla el 2 o el 3: se borra la cuenta recién creada (solo la que se creó
//   en ESTA llamada, por su id) y la solicitud vuelve a 'pendiente'. Antes un
//   fallo del perfil dejaba una cuenta huérfana y atrapada en /pendiente-aprobacion.
export async function POST(req: NextRequest, { params }: Ctx) {
  const perfil = await getPerfil()
  if (!perfil || (perfil.nivel_acceso !== 'admin_software' && perfil.nivel_acceso !== 'master')) {
    return NextResponse.json({ error: 'No tienes permiso para aprobar solicitudes.' }, { status: 403 })
  }

  const solicitudId = Number(params.id)
  if (!Number.isInteger(solicitudId) || solicitudId <= 0) {
    return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 })
  }

  const body = await req.json().catch(() => null)
  const nivel_acceso = body?.nivel_acceso
  const modo: 'correo' | 'clave_temporal' = body?.modo === 'clave_temporal' ? 'clave_temporal' : 'correo'
  if (typeof nivel_acceso !== 'string' || !NIVELES.includes(nivel_acceso)) {
    return NextResponse.json({ error: 'Falta el nivel de acceso a asignar (o no es válido).' }, { status: 400 })
  }
  // "master" es el nivel de mayor privilegio del sistema — solo alguien que
  // ya es master puede otorgarlo al aprobar una solicitud de acceso.
  if (nivel_acceso === 'master' && perfil.nivel_acceso !== 'master') {
    return NextResponse.json({ error: 'Solo un usuario master puede asignar el nivel master.' }, { status: 403 })
  }

  const admin = getSupabaseAdmin()

  const { data: solicitud, error: errSol } = await admin
    .from('solicitudes_enrolamiento').select('*').eq('id', solicitudId).maybeSingle()
  if (errSol) return respuestaError(errSol, ARCHIVO)
  if (!solicitud) return NextResponse.json({ error: 'Solicitud no encontrada.' }, { status: 404 })
  if (solicitud.estado !== 'pendiente') return NextResponse.json({ error: 'Esta solicitud ya fue resuelta.' }, { status: 409 })

  // Defensa en profundidad: lo que se va a escribir en `perfiles` sale de una
  // fila que llegó por una ruta pública.
  const puestos = PUESTOS_POR_DEPARTAMENTO[solicitud.departamento_solicitado as Departamento]
  if (!puestos || !puestos.some(p => p.puesto === solicitud.puesto_solicitado)) {
    return NextResponse.json({ error: 'El departamento o el puesto de la solicitud no son válidos. Recházala y pide que la envíen de nuevo.' }, { status: 400 })
  }

  // 1. Reserva
  const { data: reservada, error: errReserva } = await admin
    .from('solicitudes_enrolamiento')
    .update({ estado: 'aprobada', resuelto_en: new Date().toISOString(), resuelto_por: perfil.id })
    .eq('id', solicitudId)
    .eq('estado', 'pendiente')
    .select('id')
  if (errReserva) return respuestaError(errReserva, ARCHIVO)
  if (!reservada || reservada.length === 0) {
    return NextResponse.json({ error: 'Esta solicitud ya fue resuelta por otra persona.' }, { status: 409 })
  }

  const devolverAPendiente = async () => {
    const { error } = await admin
      .from('solicitudes_enrolamiento')
      .update({ estado: 'pendiente', resuelto_en: null, resuelto_por: null })
      .eq('id', solicitudId)
      .eq('estado', 'aprobada')
    if (error) {
      await logError({
        mensaje: `No se pudo devolver la solicitud #${solicitudId} a pendiente tras un fallo: ${error.message}`,
        archivo: ARCHIVO, usuario: perfil.email,
      })
    }
  }

  // 2. Cuenta de Auth
  let userId: string | null = null
  let claveTemporal: string | null = null
  let errCuenta: { message: string; code?: string; status?: number } | null = null

  if (modo === 'clave_temporal') {
    claveTemporal = generarClaveTemporal()
    const { data, error } = await admin.auth.admin.createUser({
      email: solicitud.email,
      password: claveTemporal,
      email_confirm: true,
      user_metadata: { nombre_completo: solicitud.nombre_completo },
    })
    userId = data?.user?.id ?? null
    errCuenta = error
  } else {
    // redirectTo apunta a /crear-password: esa pantalla es la que de verdad
    // le pide y guarda la contraseña. Este dominio debe estar en Supabase →
    // Authentication → URL Configuration → Redirect URLs.
    const { data, error } = await admin.auth.admin.inviteUserByEmail(solicitud.email, {
      redirectTo: `${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/crear-password`,
    })
    userId = data?.user?.id ?? null
    errCuenta = error
  }

  if (errCuenta || !userId) {
    await devolverAPendiente()
    await logError({
      mensaje: `Fallo al crear la cuenta (${modo}) para la solicitud #${solicitudId}: ${errCuenta?.message ?? 'sin usuario'}`,
      archivo: ARCHIVO, usuario: perfil.email,
    })
    if (errCuenta?.code === 'email_exists' || errCuenta?.status === 422) {
      return NextResponse.json({
        error: 'Ya existe una cuenta de acceso con ese correo (puede ser un intento anterior). La solicitud sigue pendiente; un master debe revisarla en Supabase → Authentication.',
      }, { status: 409 })
    }
    return NextResponse.json({ error: 'No se pudo crear la cuenta de acceso. La solicitud sigue pendiente; intenta de nuevo.' }, { status: 502 })
  }

  // 3. Perfil
  const { error: errPerfil } = await admin.from('perfiles').insert({
    id: userId,
    nombre_completo: solicitud.nombre_completo,
    email: solicitud.email,
    departamento: solicitud.departamento_solicitado,
    puesto: solicitud.puesto_solicitado,
    nivel_acceso,
    debe_cambiar_clave: true,
  })
  if (errPerfil) {
    // Se deshace SOLO lo que creó esta llamada, por id.
    const { error: errBorrar } = await admin.auth.admin.deleteUser(userId)
    await devolverAPendiente()
    await logError({
      mensaje: `Fallo al crear el perfil de ${solicitud.email} (solicitud #${solicitudId}): ${errPerfil.message}.` +
        (errBorrar ? ` Además NO se pudo borrar la cuenta ${userId}: ${errBorrar.message} — borrarla a mano en Supabase → Authentication.` : ' La cuenta recién creada se borró.'),
      archivo: ARCHIVO, usuario: perfil.email,
    })
    return respuestaError(errPerfil, ARCHIVO)
  }

  return NextResponse.json({ ok: true, modo, ...(claveTemporal ? { clave_temporal: claveTemporal } : {}) })
}
