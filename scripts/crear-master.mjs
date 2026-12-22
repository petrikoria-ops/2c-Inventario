// Crea una cuenta MASTER (acceso total) con clave temporal, sin pasar por la solicitud pública.
// Sirve para el primer master de una base nueva o para recuperar el acceso si se perdió el último.
//
//   node --env-file=<archivo-de-entorno> scripts/crear-master.mjs <correo> "<Nombre completo>" <archivo-salida>
//
// La clave temporal se escribe SOLO en <archivo-salida> (ponlo fuera del repo), nunca en pantalla.
// La cuenta queda con debe_cambiar_clave = true: al entrar, el sistema obliga a definir una propia.
// Necesita NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en el entorno. No lee ni imprime ningún .env.
// Importa el generador TypeScript directamente (Node 22.18+ / 24 lo soporta sin flags).
import { writeFileSync, existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { generarClaveTemporal, validarClave } from '../lib/auth/clave.ts';

const [correo, nombre, salida] = process.argv.slice(2);
if (!correo || !nombre || !salida) {
  console.error('Uso: node --env-file=<entorno> scripts/crear-master.mjs <correo> "<Nombre completo>" <archivo-salida>');
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) { console.error('El correo no es válido.'); process.exit(1); }
if (existsSync(salida)) { console.error(`${salida} ya existe: elige otro archivo (no se sobrescribe).`); process.exit(1); }
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !llave) { console.error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno.'); process.exit(1); }

const sb = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } });
const email = correo.trim().toLowerCase();
const clave = generarClaveTemporal();
if (validarClave(clave)) throw new Error('El generador produjo una clave que no cumple la política (error interno).');

const { data, error } = await sb.auth.admin.createUser({
  email, password: clave, email_confirm: true, user_metadata: { nombre_completo: nombre },
});
if (error || !data?.user) { console.error('No se pudo crear la cuenta:', error?.message ?? 'sin usuario'); process.exit(1); }

const { error: errPerfil } = await sb.from('perfiles').insert({
  id: data.user.id, nombre_completo: nombre, email,
  departamento: 'directiva', puesto: 'Gerente', nivel_acceso: 'master', debe_cambiar_clave: true,
});
if (errPerfil) {
  // Alta atómica: si falla el perfil se borra la cuenta recién creada (por su id).
  const { error: errBorrar } = await sb.auth.admin.deleteUser(data.user.id);
  console.error('No se pudo crear el perfil:', errPerfil.message);
  console.error(errBorrar ? `ATENCIÓN: tampoco se pudo borrar la cuenta ${data.user.id}; bórrala a mano en Supabase → Authentication.` : 'La cuenta recién creada se borró; no quedó nada a medias.');
  process.exit(1);
}

writeFileSync(salida, `2C Inventario — cuenta master\nCorreo: ${email}\nClave temporal: ${clave}\nAl entrar, el sistema te pedirá definir tu propia contraseña (mínimo 10 caracteres con mayúscula, minúscula y número).\n`, { mode: 0o600 });
console.log(`OK: cuenta master creada para ${email}. La clave temporal quedó en ${salida} (bórralo después de usarla).`);
