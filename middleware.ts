import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { PERFIL_COOKIE, PERFIL_TTL_SEG, firmarPerfilOk, leerPerfilOk } from '@/lib/auth/cookiePerfil'

// Protege la navegación de páginas: sin sesión válida, redirige a /login.
// La seguridad real la hace RLS en Supabase (auth.role()='authenticated'),
// no este middleware — esto es solo para mostrar /login en vez de una
// página rota. Por eso:
//   - Las rutas /api/* no pasan por aquí en absoluto: no redirigen nunca
//     y RLS ya las protege a nivel de datos; revisar la sesión ahí era
//     una llamada de red a Supabase Auth por cada fetch, sin ningún uso.
//   - Para páginas se usa getSession() (lee la cookie local, sin red) en
//     vez de getUser() (que sí pega a la red en cada request) — más rápido,
//     y no baja la seguridad real porque esa la sigue dando RLS.
//
// La cookie que recuerda «este usuario ya pasó la comprobación de perfil»
// vive en lib/auth/cookiePerfil.ts: va FIRMADA y dura 60 s (antes: sin firma
// y 30 min).

function nuevaUrl(req: NextRequest, pathname: string) {
  const url = req.nextUrl.clone()
  url.pathname = pathname
  url.search = ''
  return url
}

export async function middleware(req: NextRequest) {
  // El layout necesita saber en qué ruta está (interruptor por módulo: «Próximamente»): se la pasamos
  // como cabecera de la petición. Es un dato de la propia URL; no sale al navegador.
  const cabeceras = new Headers(req.headers)
  cabeceras.set('x-pathname', req.nextUrl.pathname)
  const siguiente = () => NextResponse.next({ request: { headers: cabeceras } })
  let res = siguiente()

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value))
          res = siguiente()
          cookiesToSet.forEach(({ name, value, options }) => res.cookies.set(name, value, options))
        },
      },
    },
  )

  const { data: { session } } = await supabase.auth.getSession()

  const path = req.nextUrl.pathname
  // /crear-password también es pública: el link del correo de invitación
  // llega sin sesión (los tokens vienen en la URL) — la sesión recién se
  // arma en el navegador cuando esa página carga y procesa el código.
  // /completar/[token] es el enlace público que se manda a alguien ajeno a
  // la app para que llene/firme una verificación — llega sin sesión, y su
  // control de acceso es el token (ver lib/enlacesPublicos/token.server.ts),
  // no esta cookie de sesión.
  const isPublicPage =
    path === '/login' ||
    path === '/solicitar-acceso' ||
    path === '/crear-password' ||
    path === '/auth/callback' ||
    path.startsWith('/completar/')

  const isPendingPage = path === '/pendiente-aprobacion'

  // BUG CRÍTICO corregido: esta rama faltaba por completo. Sin ella, un
  // request sin sesión a una página protegida no caía en ninguno de los
  // `if (session && ...)` de abajo y seguía de largo con `return res` — es
  // decir, cualquiera con un link directo a una página protegida entraba
  // sin pasar por /login. RLS igual bloqueaba los datos, pero el shell de
  // la app (sidebar, layout) se renderizaba igual. Sin sesión, a cualquier
  // página no pública, siempre a /login.
  if (!session && !isPublicPage) {
    return NextResponse.redirect(nuevaUrl(req, '/login'))
  }

  if (session && isPublicPage && path !== '/crear-password' && path !== '/auth/callback' && !path.startsWith('/completar/')) {
    return NextResponse.redirect(nuevaUrl(req, '/'))
  }

  // Con sesión, pero todavía sin perfil asignado (cuenta recién invitada,
  // o de un usuario creado antes de que existiera este sistema de roles):
  // se le confina a /pendiente-aprobacion en vez de dejarlo ver páginas
  // rotas o sin datos por culpa de RLS.
  //
  // Esta comprobación también cierra dos cosas que RLS no ve:
  //   · cuenta DESACTIVADA: el ban de Auth impide renovar la sesión, pero un
  //     token ya emitido sigue valiendo hasta ~1 h. Aquí se detecta en ≤ 60 s,
  //     se cierra la sesión y se manda a /login.
  //   · clave temporal / invitación sin terminar (debe_cambiar_clave): se lleva
  //     a /crear-password hasta que la persona defina la suya.
  //
  // PERFORMANCE: es un round-trip a Supabase y el middleware corre en TODAS las
  // navegaciones (incluidos los requests RSC de cada <Link>), así que el
  // resultado se memoriza 60 s en una cookie FIRMADA (ver cookiePerfil.ts).
  // Solo se cachea el caso positivo: quien no tiene perfil se vuelve a
  // comprobar en cada request, y entra apenas se le aprueba.
  //
  // Esto no relaja la seguridad: quién puede leer qué lo sigue decidiendo
  // RLS en Supabase con el JWT de cada consulta, no esta cookie.
  if (session && !isPublicPage) {
    const cache = await leerPerfilOk(req.cookies.get(PERFIL_COOKIE)?.value, session.user.id)
    let debeCambiarClave: boolean
    let nuevaCookie: string | null = null

    if (cache) {
      debeCambiarClave = cache.debeCambiarClave
    } else {
      const lectura = await supabase
        .from('perfiles').select('id, activo, debe_cambiar_clave').eq('id', session.user.id).maybeSingle()
      let perfil: { id: string; activo: boolean; debe_cambiar_clave?: boolean } | null = lectura.data
      if (lectura.error) {
        // Si el código se desplegó antes que la migración 20261222140000 la
        // columna nueva no existe y la consulta falla: sin este respaldo
        // TODOS los usuarios caerían en /pendiente-aprobacion.
        const respaldo = await supabase.from('perfiles').select('id, activo').eq('id', session.user.id).maybeSingle()
        perfil = respaldo.data
      }

      if (!perfil) {
        return isPendingPage ? res : NextResponse.redirect(nuevaUrl(req, '/pendiente-aprobacion'))
      }

      if (!perfil.activo) {
        // Cierra la sesión (limpia las cookies en `res`) y las pasa a la redirección.
        await supabase.auth.signOut()
        const salida = NextResponse.redirect(nuevaUrl(req, '/login'))
        res.cookies.getAll().forEach(c => salida.cookies.set(c))
        salida.cookies.delete(PERFIL_COOKIE)
        return salida
      }

      debeCambiarClave = !!perfil.debe_cambiar_clave
      nuevaCookie = await firmarPerfilOk(session.user.id, debeCambiarClave)
    }

    // Redirecciones que conservan las cookies de sesión que `res` haya renovado.
    const redirigir = (pathname: string) => {
      const salida = NextResponse.redirect(nuevaUrl(req, pathname))
      res.cookies.getAll().forEach(c => salida.cookies.set(c))
      return salida
    }

    let destino: NextResponse = res
    if (debeCambiarClave) {
      destino = redirigir('/crear-password')
    } else if (isPendingPage) {
      destino = redirigir('/')
    }

    if (nuevaCookie) {
      destino.cookies.set(PERFIL_COOKIE, nuevaCookie, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: PERFIL_TTL_SEG,
      })
    }
    return destino
  }

  return res
}

export const config = {
  matcher: [
    // /terreno/ son herramientas de terreno estáticas (public/terreno/*.html), públicas y sin sesión.
    '/((?!api/|terreno/|_next/static|_next/image|favicon.ico|logo-2c.png|.*\.png$|.*\.svg$).*)',
  ],
}
