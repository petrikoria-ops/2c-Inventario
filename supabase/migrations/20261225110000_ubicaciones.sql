-- =====================================================================
--  Lugares y ubicaciones con código fijo  (uso real de bodega, fase 1)
--
--  · lugares: dónde hay stock/estantes — Bodega, Oficina Central, Taller de tableros
--    (sembrados) y los vehículos que se agreguen (tipo 'vehiculo').
--  · ubicaciones: un estante/zona dentro de un lugar, con CÓDIGO FIJO (ej. A-02-03)
--    que no se puede cambiar después (es lo que lleva el QR y el rótulo físico) y un
--    NOMBRE opcional editable para que la gente lo reconozca.
--
--  Seguridad:
--   · Todos los usuarios con sesión LEEN.
--   · Escriben solo quienes gestionan la bodega: Encargado y Ayudante de encargado /
--     Chofer-bodeguero (y sus pares de Taller), Gerencia y Administrador de software
--     (puede_gestionar_ubicaciones()). Un Bodeguero o Ayudante de bodega no.
--   · Nada se borra: se desactiva (activo = false). Sin política de DELETE.
--   · El código de una ubicación queda fijo: ni con la llave de servicio se cambia.
--
--  No toca materiales ni stock (la distribución del stock por ubicación llega con el conteo).
--  Despliegue: puede ir antes o después del código. Idempotente.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.puede_gestionar_ubicaciones()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = auth.uid() AND p.activo
      AND (
        p.nivel_acceso IN ('admin_software', 'master')
        OR (p.departamento IN ('bodega', 'taller') AND p.nivel_acceso IN ('administrador', 'modificador'))
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.puede_gestionar_ubicaciones() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.puede_gestionar_ubicaciones() TO authenticated, service_role;

-- 1. Lugares ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lugares (
  id        bigserial PRIMARY KEY,
  nombre    text NOT NULL UNIQUE CHECK (length(btrim(nombre)) BETWEEN 2 AND 60),
  tipo      text NOT NULL DEFAULT 'otro' CHECK (tipo IN ('bodega', 'oficina', 'taller', 'vehiculo', 'otro')),
  activo    boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.lugares (nombre, tipo) VALUES
  ('Bodega', 'bodega'),
  ('Oficina Central', 'oficina'),
  ('Taller de tableros', 'taller')
ON CONFLICT (nombre) DO NOTHING;

-- 2. Ubicaciones ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ubicaciones (
  id        bigserial PRIMARY KEY,
  lugar_id  bigint NOT NULL REFERENCES public.lugares(id),
  codigo    text NOT NULL UNIQUE CHECK (codigo ~ '^[A-Z0-9][A-Z0-9-]{0,29}$'),
  nombre    text CHECK (nombre IS NULL OR length(btrim(nombre)) BETWEEN 1 AND 80),
  zona      text CHECK (zona IS NULL OR length(btrim(zona)) BETWEEN 1 AND 40),
  activo    boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ubicaciones_lugar ON public.ubicaciones (lugar_id, codigo);

CREATE OR REPLACE FUNCTION public.ubicaciones_codigo_fijo()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.codigo IS DISTINCT FROM OLD.codigo THEN
    RAISE EXCEPTION 'El código de una ubicación no se puede cambiar (es el que lleva el rótulo y el QR). Desactívala y crea otra.'
      USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ubicaciones_codigo_fijo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ubicaciones_codigo_fijo ON public.ubicaciones;
CREATE TRIGGER ubicaciones_codigo_fijo
  BEFORE UPDATE ON public.ubicaciones
  FOR EACH ROW EXECUTE FUNCTION public.ubicaciones_codigo_fijo();

-- 3. RLS y permisos ──────────────────────────────────────────────────
ALTER TABLE public.lugares     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ubicaciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lugares_leer"   ON public.lugares;
DROP POLICY IF EXISTS "lugares_crear"  ON public.lugares;
DROP POLICY IF EXISTS "lugares_editar" ON public.lugares;
CREATE POLICY "lugares_leer"   ON public.lugares FOR SELECT TO authenticated USING (true);
CREATE POLICY "lugares_crear"  ON public.lugares FOR INSERT TO authenticated WITH CHECK (public.puede_gestionar_ubicaciones());
CREATE POLICY "lugares_editar" ON public.lugares FOR UPDATE TO authenticated
  USING (public.puede_gestionar_ubicaciones()) WITH CHECK (public.puede_gestionar_ubicaciones());

DROP POLICY IF EXISTS "ubicaciones_leer"   ON public.ubicaciones;
DROP POLICY IF EXISTS "ubicaciones_crear"  ON public.ubicaciones;
DROP POLICY IF EXISTS "ubicaciones_editar" ON public.ubicaciones;
CREATE POLICY "ubicaciones_leer"   ON public.ubicaciones FOR SELECT TO authenticated USING (true);
CREATE POLICY "ubicaciones_crear"  ON public.ubicaciones FOR INSERT TO authenticated WITH CHECK (public.puede_gestionar_ubicaciones());
CREATE POLICY "ubicaciones_editar" ON public.ubicaciones FOR UPDATE TO authenticated
  USING (public.puede_gestionar_ubicaciones()) WITH CHECK (public.puede_gestionar_ubicaciones());

REVOKE ALL ON public.lugares, public.ubicaciones FROM anon, authenticated;
GRANT SELECT ON public.lugares, public.ubicaciones TO authenticated;
GRANT INSERT (nombre, tipo) ON public.lugares TO authenticated;
GRANT UPDATE (nombre, tipo, activo) ON public.lugares TO authenticated;
GRANT INSERT (lugar_id, codigo, nombre, zona) ON public.ubicaciones TO authenticated;
GRANT UPDATE (nombre, zona, activo) ON public.ubicaciones TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.lugares_id_seq, public.ubicaciones_id_seq TO authenticated;
