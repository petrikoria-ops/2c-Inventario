// ── Content-Security-Policy ───────────────────────────────────────────────
// Next 14 (App Router) sin nonce inyecta scripts inline (hidratación, RSC), así
// que script-src necesita 'unsafe-inline'. Lo que SÍ se cierra: orígenes de
// scripts/conexiones/imágenes, <object>, <base>, formularios y quién puede
// enmarcar la app (frame-ancestors).
//
// Qué usa la app (por eso cada origen):
//   · Supabase: REST/Auth/Storage (connect-src), Realtime (wss), fotos por URL
//     firmada (img-src) y el PUT directo de las fotos de /terreno (connect-src).
//   · /terreno (public/terreno/*.html): <input capture> (la cámara es del sistema,
//     no getUserMedia), imágenes y Web Workers blob: / data:.
//   · next/font/google se descarga en el build y se sirve desde el mismo dominio.
//   · Documentos: se abren en pestaña nueva (window.open), no en <iframe>; aun así
//     frame-src deja Supabase por si algún PDF se incrusta.
//
// MODO: por defecto va en REPORT-ONLY (no bloquea nada; las violaciones llegan a
// /api/csp-report y se ven en los logs de Vercel). Para BLOQUEAR, define
// CSP_ENFORCE=1 en Vercel y vuelve a desplegar. Solo se envía en producción
// (en desarrollo Next necesita eval y websockets de HMR).
function origenSupabase() {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin
  } catch {
    return 'https://*.supabase.co'   // sin la variable en el build: cualquier proyecto de Supabase
  }
}
function politicaCsp() {
  const sb = origenSupabase()
  const sbWs = sb.startsWith('https://') ? sb.replace('https://', 'wss://') : 'wss://*.supabase.co'
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${sb}`,
    "font-src 'self' data:",
    `connect-src 'self' ${sb} ${sbWs}`,
    "media-src 'self' blob: data:",
    "worker-src 'self' blob:",
    `frame-src 'self' blob: ${sb}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
    'report-uri /api/csp-report',
  ].join('; ')
}
const enProduccion = process.env.NODE_ENV === 'production'
const cabeceraCsp = {
  key: process.env.CSP_ENFORCE === '1' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only',
  value: politicaCsp(),
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Client Router Cache: cuánto tiempo el navegador puede reutilizar el RSC
    // payload de una ruta ya visitada al volver a ella con <Link>.
    //
    // Estaba en `dynamic: 0`, que lo desactivaba por completo: TODA navegación
    // entre pestañas —incluso volver a una que se acababa de ver— disparaba un
    // request nuevo al servidor (Chile → función en us-east-1 → Supabase →
    // vuelta), con sus ~250ms de red antes de siquiera empezar a consultar.
    // Peor todavía: con staleTime 0 el prefetch de <Link> queda inservible
    // (lo que se precarga se descarta al instante), así que el menú lateral
    // estaba precargando rutas para nada.
    //
    // El motivo original de ponerlo en 0 era que /materiales mostraba datos
    // viejos al volver desde otra pestaña. Eso ahora se resuelve donde
    // corresponde: cada flujo que muta datos llama a router.refresh(), que
    // invalida esta caché entera al instante. Así se tiene lo mejor de los
    // dos lados — navegación instantánea entre pestañas, y dato fresco apenas
    // alguien crea/edita/elimina algo.
    staleTimes: {
      dynamic: 30,  // rutas dinámicas (todas las de la app)
      static: 180,  // rutas estáticas / prefetch completo
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          ...(enProduccion ? [cabeceraCsp] : []),
        ],
      },
      {
        // Conteo e ingresos: la cámara del celular lee el QR de estantes y materiales.
        // Solo en estas rutas y solo del propio sitio (el resto de la app sigue sin cámara).
        source: '/(conteo|ingresos|picking)/:path*',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
        ],
      },
      {
        // Herramientas de terreno (public/terreno/*.html): sacan fotos con la
        // cámara del teléfono, así que aquí se permite la cámara (va después
        // de la regla general para sobrescribir su Permissions-Policy).
        source: '/terreno/:path*',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
}
export default nextConfig
