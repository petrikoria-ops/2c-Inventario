-- =====================================================================
--  Cierre de permisos y perfiles  (fase 1, bloques 3-4)
--
--  Qué cierra:
--   · permisos_puesto y permisos_usuario_overrides tenían
--     "authenticated_full_access ... USING (true)": cualquier usuario con
--     sesión podía darse permisos escribiendo directo por PostgREST.
--   · perfiles tenía "admin_gestiona_perfiles FOR ALL": un admin_software
--     podía subirse a master (o reactivarse) escribiendo directo.
--
--  Cómo:
--   1. Se eliminan esas políticas de escritura y se quitan los privilegios
--      INSERT/UPDATE/DELETE/TRUNCATE a anon y authenticated. Las escrituras
--      van por la llave de servicio (getSupabaseAdmin, solo servidor).
--   2. Lectura: cada usuario ve solo SU puesto y SUS excepciones; admin_software
--      y master ven todo (lo que necesita /admin/permisos).
--   3. Trigger perfiles_guardia: segunda barrera si alguien reabre la escritura.
--      Con sesión de usuario (auth.uid() no nulo): solo admin_software/master
--      escriben; solo un master otorga master o toca la cuenta de un master;
--      nadie cambia su propio nivel ni su propio activo.
--   4. search_path fijo en las funciones SECURITY DEFINER que aún no lo tenían.
--
--  ORDEN DE DESPLIEGUE: primero el código (las rutas /api/admin/permisos/* y
--  /api/admin/usuarios/[id] ya escriben con la llave de servicio), DESPUÉS
--  esta migración. Al revés, el PATCH de usuarios y la matriz de permisos
--  fallarían mientras tanto.
--
--  Idempotente: se puede ejecutar más de una vez. No toca datos.
-- =====================================================================

-- 1. Políticas de escritura fuera ────────────────────────────────────
DROP POLICY IF EXISTS "authenticated_full_access" ON public.permisos_puesto;
DROP POLICY IF EXISTS "authenticated_full_access" ON public.permisos_usuario_overrides;
DROP POLICY IF EXISTS "admin_gestiona_perfiles"   ON public.perfiles;

-- 2. Lectura acotada ─────────────────────────────────────────────────
DROP POLICY IF EXISTS "permisos_puesto_leer" ON public.permisos_puesto;
CREATE POLICY "permisos_puesto_leer" ON public.permisos_puesto
  FOR SELECT TO authenticated
  USING (
    public.es_admin_o_master()
    OR EXISTS (
      SELECT 1 FROM public.perfiles p
      WHERE p.id = auth.uid() AND p.activo
        AND p.departamento = permisos_puesto.departamento
        AND p.puesto = permisos_puesto.puesto
    )
  );

DROP POLICY IF EXISTS "permisos_overrides_leer" ON public.permisos_usuario_overrides;
CREATE POLICY "permisos_overrides_leer" ON public.permisos_usuario_overrides
  FOR SELECT TO authenticated
  USING (usuario_id = auth.uid() OR public.es_admin_o_master());

-- 3. Sin privilegios de escritura para los roles de la API ───────────
--    (service_role los conserva: es el que usa getSupabaseAdmin).
REVOKE ALL ON public.permisos_puesto, public.permisos_usuario_overrides, public.perfiles FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON public.permisos_puesto, public.permisos_usuario_overrides, public.perfiles
  FROM authenticated;
GRANT SELECT ON public.permisos_puesto, public.permisos_usuario_overrides, public.perfiles TO authenticated;

-- 4. Guardia de perfiles ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.perfiles_guardia()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_nivel text;
BEGIN
  -- Sin sesión de usuario (llave de servicio, migraciones, SQL Editor): la
  -- autorización la hace el código del servidor que llama.
  IF v_uid IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_nivel := public.mi_nivel_acceso();   -- NULL si la cuenta está inactiva

  IF v_nivel IS NULL OR v_nivel NOT IN ('admin_software', 'master') THEN
    RAISE EXCEPTION 'Solo admin_software o master pueden modificar perfiles'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_nivel <> 'master' OR OLD.id = v_uid THEN
      RAISE EXCEPTION 'Solo un master puede eliminar perfiles ajenos'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.nivel_acceso = 'master' AND v_nivel <> 'master' THEN
      RAISE EXCEPTION 'Solo un master puede crear un perfil master'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF OLD.nivel_acceso = 'master' AND v_nivel <> 'master' THEN
    RAISE EXCEPTION 'Solo un master puede modificar la cuenta de un master'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.nivel_acceso = 'master' AND OLD.nivel_acceso IS DISTINCT FROM 'master' AND v_nivel <> 'master' THEN
    RAISE EXCEPTION 'Solo un master puede otorgar el nivel master'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.id = v_uid AND (
       NEW.nivel_acceso IS DISTINCT FROM OLD.nivel_acceso
    OR NEW.activo       IS DISTINCT FROM OLD.activo
  ) THEN
    RAISE EXCEPTION 'Nadie puede cambiar su propio nivel de acceso ni su propio estado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.perfiles_guardia() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_perfiles_guardia ON public.perfiles;
CREATE TRIGGER zz_perfiles_guardia
  BEFORE INSERT OR UPDATE OR DELETE ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION public.perfiles_guardia();

-- 5. search_path fijo en las funciones SECURITY DEFINER existentes ───
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS f
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind = 'f'
      AND p.prosecdef
      AND p.proconfig IS NULL
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', r.f);
  END LOOP;
END $$;
