// Base Postgres LOCAL en memoria (PGlite) con las migraciones del repo: prueba triggers, funciones y RLS sin tocar producción.
// Lo usa scripts/prueba-local.mjs (npm run probar). Adaptado de CHL-Gestion/scripts/pg-local.mjs.
//
// Orden de aplicación:
//   1. supabase/orden-local.txt  → las migraciones LEGADAS (SQL manual), una por línea, en orden de dependencias.
//   2. supabase/migrations/*.sql → las migraciones nuevas con fecha, por orden de nombre. Se aplican DOS veces
//      para comprobar que son idempotentes.
// IMPORTANTE: esto valida contra lo que dicen los archivos, no contra lo que hay en producción. Compara el catálogo
// local con producción (docs/consulta-estado-produccion.sql) antes de fiarte del resultado.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = process.env.APP_RAIZ ?? fileURLToPath(new URL('..', import.meta.url));

async function cargarPGlite() {
  const rutas = [process.env.PGLITE, `${RAIZ}/node_modules/@electric-sql/pglite/dist/index.js`];
  const ruta = rutas.find((r) => r && existsSync(r));
  if (!ruta) throw new Error('No encontré PGlite. Instálalo con: npm i -D @electric-sql/pglite');
  return (await import(pathToFileURL(ruta).href)).PGlite;
}

// Lo mínimo de Supabase que usan las migraciones: roles, auth.uid(), Storage y la publicación realtime.
const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb, banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;
grant usage on schema public, auth, storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

export async function crearBase() {
  const PGlite = await cargarPGlite();
  const db = new PGlite();
  await db.exec(STUBS);

  const aplicar = async (ruta, nombre, legada = false) => {
    let sql = readFileSync(ruta, 'utf8').replace(/create extension if not exists pgcrypto[^;]*;/gi, '');
    // Hallazgo: las migraciones legadas capturan solo duplicate_object, pero un UNIQUE repetido lanza duplicate_table
    // (42P07) y el script se corta (migration_00 agrega uq_entregas_herramientas_numero dos veces). No se edita el
    // archivo (puede estar aplicado en producción); solo en la base local se amplía la captura.
    if (legada) sql = sql.replace(/EXCEPTION\s+WHEN\s+duplicate_object\s+THEN/gi, 'EXCEPTION WHEN duplicate_object OR duplicate_table THEN');
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`Migración ${nombre}: ${e.message}${e.where ? ` — ${e.where}` : ''}`);
    }
  };

  // 1. Legadas, en el orden explícito.
  const lista = readFileSync(`${RAIZ}/supabase/orden-local.txt`, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  for (const f of lista) await aplicar(`${RAIZ}/supabase/${f}`, f, true);

  // 2. Nuevas con fecha: dos pasadas (la segunda prueba la idempotencia).
  const carpeta = `${RAIZ}/supabase/migrations`;
  const nuevas = existsSync(carpeta) ? readdirSync(carpeta).filter((f) => f.endsWith('.sql')).sort() : [];
  for (const f of nuevas) await aplicar(`${carpeta}/${f}`, f);
  for (const f of nuevas) await aplicar(`${carpeta}/${f}`, `${f} (2.ª pasada)`);

  const filas = async (sql, args = []) => (await db.query(sql, args)).rows;
  const una = async (sql, args = []) => (await filas(sql, args))[0];
  let n = 0;
  /** Crea una cuenta y su perfil. `nivel` = nivel_acceso. */
  const usuario = async (nivel, { departamento = 'bodega', puesto = 'Bodeguero', activo = true } = {}) => {
    const correo = `${nivel}${++n}@example.com`;
    const { id } = await una('insert into auth.users (email) values ($1) returning id', [correo]);
    await db.query(
      'insert into public.perfiles (id, nombre_completo, email, departamento, puesto, nivel_acceso, activo) values ($1, $2, $3, $4, $5, $6, $7)',
      [id, `${nivel} ${n}`, correo, departamento, puesto, nivel, activo],
    );
    return id;
  };
  /** Ejecuta `fn` con la sesión de `uid` (null = anónimo) y las políticas RLS activas.
   *  `rol` fuerza el rol de la base: 'service_role' simula getSupabaseAdmin (sin sesión de usuario: pasar uid = null). */
  const como = async (uid, fn, rol = uid ? 'authenticated' : 'anon') => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${rol};`);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
    }
  };
  /** Con la sesión de `uid` pero SIN cambiar de rol (dueño de la base): salta los privilegios y RLS,
   *  así se prueba un trigger aislado de la barrera de privilegios. */
  const conSesion = async (uid, fn) => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false);`);
    try {
      return await fn();
    } finally {
      await db.exec(`select set_config('request.jwt.claim.sub', '', false);`);
    }
  };
  /** Devuelve el mensaje de error de `fn`, o null si no falló. */
  const error = async (fn) => {
    try {
      await fn();
      return null;
    } catch (e) {
      return e.message;
    }
  };
  /** Igual que `error` pero devuelve el código SQLSTATE (p. ej. 42501), o null. */
  const codigo = async (fn) => {
    try {
      await fn();
      return null;
    } catch (e) {
      return e.code ?? e.message;
    }
  };
  const hay = async (tabla, columna = 'id') =>
    !!(await una(`select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = $2`, [tabla, columna]));
  /** Inserta un objeto y devuelve la fila. */
  const crear = async (tabla, fila) => {
    const k = Object.keys(fila);
    const v = k.map((c) => (fila[c] !== null && typeof fila[c] === 'object' && !Array.isArray(fila[c]) ? JSON.stringify(fila[c]) : fila[c]));
    return una(`insert into public.${tabla} (${k.join(', ')}) values (${k.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, v);
  };
  const editar = async (tabla, id, cambios) => {
    const k = Object.keys(cambios);
    return una(`update public.${tabla} set ${k.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1 returning *`, [id, ...k.map((c) => cambios[c])]);
  };
  return { db, filas, una, usuario, como, conSesion, error, codigo, hay, crear, editar };
}

let buenas = 0;
let malas = 0;
export function ok(cond, texto) {
  if (cond) buenas++;
  else malas++;
  console.log(`${cond ? '  ok   ' : '  FALLA'} ${texto}`);
}
export function cerrar() {
  console.log(`\n${buenas} correctas · ${malas} con falla`);
  process.exitCode = malas ? 1 : 0;
}
