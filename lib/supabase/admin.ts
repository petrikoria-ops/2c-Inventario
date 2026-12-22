import 'server-only'
import { createClient } from '@supabase/supabase-js'

// Cliente con la service_role key — se salta RLS por completo. SOLO se
// usa server-side: administración de usuarios (invitar, listar, banear),
// escritura de `perfiles` y de las tablas de permisos (la base ya no deja
// escribirlas con la sesión del usuario), y las rutas públicas de terreno.
// `server-only` hace que el build falle si algún Client Component lo importa.
export function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('Falta SUPABASE_SERVICE_ROLE_KEY en las variables de entorno.')
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}
