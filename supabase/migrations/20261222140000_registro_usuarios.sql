-- =====================================================================
--  Registro de usuarios  (fase 1B, bloque 5)
--
--  Qué agrega:
--   1. perfiles.debe_cambiar_clave: la cuenta nace con clave temporal (o con
--      el link de invitación) y el middleware la lleva a /crear-password hasta
--      que defina la suya. Nadie con sesión puede escribir esta columna
--      (perfiles ya no tiene UPDATE para authenticated): solo el servidor.
--   2. solicitudes_enrolamiento:
--        · el código de verificación se retira (se comparaba en el navegador y
--          no protegía nada): la columna queda opcional, ya no se genera;
--        · una sola solicitud PENDIENTE por correo (índice único parcial);
--        · topes de largo y departamento válido (CHECK NOT VALID: no revisa
--          las filas que ya existen, sí las nuevas);
--        · el INSERT público ya no puede nacer «resuelto».
--   3. trabajadores.perfil_id: vínculo OPCIONAL ficha ↔ cuenta, único mientras
--      no sea nulo. Al borrar la cuenta solo se suelta el vínculo.
--
--  ORDEN DE DESPLIEGUE: MIGRACIÓN primero, código después. Es aditiva: el
--  código viejo sigue funcionando con ella (sigue mandando el código, que ahora
--  es opcional). El código nuevo necesita estas columnas.
--
--  Idempotente. No modifica ni borra filas.
-- =====================================================================

-- 1. Cambio de clave obligatorio ─────────────────────────────────────
ALTER TABLE public.perfiles
  ADD COLUMN IF NOT EXISTS debe_cambiar_clave boolean NOT NULL DEFAULT false;

-- 2. Solicitudes de acceso ───────────────────────────────────────────
ALTER TABLE public.solicitudes_enrolamiento
  ALTER COLUMN codigo_verificacion DROP NOT NULL;

-- Una pendiente por correo. Si ya hay duplicados pendientes en producción el
-- índice no se puede crear: se avisa y se salta (resolver a mano y volver a
-- correr; no se borra nada).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.solicitudes_enrolamiento
    WHERE estado = 'pendiente'
    GROUP BY lower(email) HAVING count(*) > 1
  ) THEN
    RAISE WARNING 'Hay solicitudes PENDIENTES duplicadas por correo: no se creó uq_solicitud_pendiente_email. Resuélvelas (aprobar o rechazar) y vuelve a ejecutar esta migración.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitud_pendiente_email
      ON public.solicitudes_enrolamiento (lower(email))
      WHERE estado = 'pendiente';
  END IF;
END $$;

DO $$
BEGIN
  ALTER TABLE public.solicitudes_enrolamiento
    ADD CONSTRAINT ck_solicitud_datos CHECK (
      char_length(nombre_completo) BETWEEN 2 AND 120
      AND char_length(email) BETWEEN 5 AND 254
      AND char_length(puesto_solicitado) BETWEEN 1 AND 80
      AND departamento_solicitado IN (
        'bodega', 'taller', 'oficina_tecnica', 'prevencion',
        'rrhh', 'directiva', 'admin_software'
      )
    ) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- El INSERT público solo puede crear solicitudes pendientes y sin resolver.
DROP POLICY IF EXISTS "cualquiera_solicita" ON public.solicitudes_enrolamiento;
CREATE POLICY "cualquiera_solicita" ON public.solicitudes_enrolamiento
  FOR INSERT TO anon, authenticated
  WITH CHECK (estado = 'pendiente' AND resuelto_en IS NULL AND resuelto_por IS NULL);

-- 3. Ficha de trabajador ↔ cuenta (opcional) ─────────────────────────
ALTER TABLE public.trabajadores
  ADD COLUMN IF NOT EXISTS perfil_id uuid REFERENCES public.perfiles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_trabajadores_perfil
  ON public.trabajadores (perfil_id)
  WHERE perfil_id IS NOT NULL;
