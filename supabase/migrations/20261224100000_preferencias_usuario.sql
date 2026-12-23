-- =====================================================================
--  Preferencias de vista por usuario  (bloque 8, fase T-2)
--
--  Guarda el modo de color que eligió cada persona en «Mi cuenta → Vista»:
--  claro | oscuro | auto (sigue al sistema). Es de la PERSONA, no del puesto.
--
--  · Cada usuario solo ve, crea y cambia SU fila (auth.uid()). Nadie más,
--    ni siquiera un master: no hay política de lectura ajena.
--  · Sin DELETE para usuarios (la fila se borra sola si se borra la cuenta).
--  · Un solo dato acotado por CHECK: no hay texto libre ni JSON que crezca.
--  · Sin la fila, la app usa 'claro' (= Clásico 2C, igual que siempre).
--
--  Despliegue: puede ir antes o después del código. Si el código corre antes,
--  el selector sigue funcionando con la cookie del navegador y el fallo de
--  guardado queda en error_log. Idempotente. No toca datos existentes.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.preferencias_usuario (
  usuario_id     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  modo           text NOT NULL DEFAULT 'claro' CHECK (modo IN ('claro', 'oscuro', 'auto')),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.preferencias_usuario ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pref_leer_propia" ON public.preferencias_usuario;
CREATE POLICY "pref_leer_propia" ON public.preferencias_usuario
  FOR SELECT TO authenticated
  USING (usuario_id = auth.uid());

DROP POLICY IF EXISTS "pref_crear_propia" ON public.preferencias_usuario;
CREATE POLICY "pref_crear_propia" ON public.preferencias_usuario
  FOR INSERT TO authenticated
  WITH CHECK (usuario_id = auth.uid());

DROP POLICY IF EXISTS "pref_cambiar_propia" ON public.preferencias_usuario;
CREATE POLICY "pref_cambiar_propia" ON public.preferencias_usuario
  FOR UPDATE TO authenticated
  USING (usuario_id = auth.uid())
  WITH CHECK (usuario_id = auth.uid());

REVOKE ALL ON public.preferencias_usuario FROM anon, authenticated;
GRANT SELECT, INSERT (usuario_id, modo), UPDATE (modo) ON public.preferencias_usuario TO authenticated;

CREATE OR REPLACE FUNCTION public.preferencias_usuario_sellar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.actualizado_en := now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.preferencias_usuario_sellar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS preferencias_usuario_sellar ON public.preferencias_usuario;
CREATE TRIGGER preferencias_usuario_sellar
  BEFORE UPDATE ON public.preferencias_usuario
  FOR EACH ROW EXECUTE FUNCTION public.preferencias_usuario_sellar();
