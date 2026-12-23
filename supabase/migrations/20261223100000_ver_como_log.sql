-- =====================================================================
--  Registro de uso de «Ver como»  (bloque 7)
--
--  «Ver como» deja a un master / admin_software navegar la app con la vista de
--  otro departamento. No cambia permisos reales, pero sí es una acción que
--  conviene poder rastrear: quién, qué departamento/puesto simuló y cuándo.
--
--  · Solo el servidor escribe (llave de servicio, desde /api/ver-como): ni
--    siquiera un master puede insertar filas a mano con su sesión.
--  · Solo admin_software / master leen.
--  · Es de SOLO INSERCIÓN: un trigger impide UPDATE y DELETE (también para la
--    llave de servicio). Nada se corrige ni se borra; si hace falta limpiar,
--    se hace a propósito desde el SQL Editor (propietario) desactivando el trigger.
--
--  Despliegue: la migración puede ir antes o después del código; si el código
--  corre antes, «Ver como» sigue funcionando y el fallo del registro queda en
--  error_log (el cambio de vista no se bloquea por un fallo del registro).
--  Idempotente. No toca datos existentes.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.ver_como_log (
  id            bigserial PRIMARY KEY,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  usuario_id    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  usuario_email text,
  nivel_acceso  text,
  accion        text NOT NULL CHECK (accion IN ('iniciar', 'cambiar', 'terminar')),
  departamento  text,   -- departamento simulado (nulo al terminar)
  puesto        text    -- puesto simulado (nulo = el representativo del área)
);

CREATE INDEX IF NOT EXISTS idx_ver_como_log_creado  ON public.ver_como_log (creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_ver_como_log_usuario ON public.ver_como_log (usuario_id, creado_en DESC);

ALTER TABLE public.ver_como_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_lee_ver_como_log" ON public.ver_como_log;
CREATE POLICY "admin_lee_ver_como_log" ON public.ver_como_log
  FOR SELECT TO authenticated
  USING (public.es_admin_o_master());

REVOKE ALL ON public.ver_como_log FROM anon, authenticated;
GRANT SELECT ON public.ver_como_log TO authenticated;
-- service_role conserva sus privilegios (lo usa getSupabaseAdmin).

CREATE OR REPLACE FUNCTION public.ver_como_log_solo_insertar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'ver_como_log es de solo inserción'
    USING ERRCODE = '42501';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ver_como_log_solo_insertar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ver_como_log_inmutable ON public.ver_como_log;
CREATE TRIGGER ver_como_log_inmutable
  BEFORE UPDATE OR DELETE ON public.ver_como_log
  FOR EACH ROW EXECUTE FUNCTION public.ver_como_log_solo_insertar();
