-- =====================================================================
--  Interruptor por módulo («Próximamente»)  (uso real de bodega, fase 1)
--
--  Cada funcionalidad de la app está 'activo' o 'en_desarrollo'. Los usuarios
--  solo ven lo activo (y una línea «Próximamente»); el Administrador de software
--  lo ve todo con la etiqueta «En desarrollo». La app lo valida en menú, páginas
--  y API (lib/modulos/catalogo.ts, getPerfil, requireActivo).
--
--  · Todos los usuarios con sesión LEEN la tabla (la app necesita saber el estado).
--  · Nadie escribe con su sesión: solo el servidor con la llave de servicio, desde
--    /api/admin/modulos, después de comprobar que es admin_software.
--  · Cada cambio queda con quién y cuándo (trigger).
--  · Siembra los estados iniciales con ON CONFLICT DO NOTHING (nunca pisa lo ya elegido).
--
--  Despliegue: puede ir antes o después del código. Sin la tabla (o sin una clave)
--  la app usa el estado por defecto del catálogo, que es el mismo de esta siembra.
--  Idempotente. No toca datos existentes.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.modulos_estado (
  clave          text PRIMARY KEY CHECK (length(clave) BETWEEN 1 AND 60),
  estado         text NOT NULL CHECK (estado IN ('activo', 'en_desarrollo')),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_por uuid
);

ALTER TABLE public.modulos_estado ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "modulos_estado_leer" ON public.modulos_estado;
CREATE POLICY "modulos_estado_leer" ON public.modulos_estado
  FOR SELECT TO authenticated
  USING (true);

REVOKE ALL ON public.modulos_estado FROM anon, authenticated;
GRANT SELECT ON public.modulos_estado TO authenticated;
-- service_role conserva sus privilegios (getSupabaseAdmin).

CREATE OR REPLACE FUNCTION public.modulos_estado_sellar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.actualizado_en := now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.modulos_estado_sellar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS modulos_estado_sellar ON public.modulos_estado;
CREATE TRIGGER modulos_estado_sellar
  BEFORE UPDATE ON public.modulos_estado
  FOR EACH ROW EXECUTE FUNCTION public.modulos_estado_sellar();

INSERT INTO public.modulos_estado (clave, estado) VALUES
  ('materiales', 'activo'),
  ('importar', 'activo'),
  ('movimientos', 'activo'),
  ('solicitudes_ajuste', 'activo'),
  ('pedidos_bodega', 'activo'),
  ('despachos', 'activo'),
  ('etiquetas', 'activo'),
  ('ubicaciones', 'activo'),
  ('proyectos', 'activo'),
  ('conteo', 'en_desarrollo'),
  ('ingresos', 'en_desarrollo'),
  ('picking', 'en_desarrollo'),
  ('herramientas', 'en_desarrollo'),
  ('herramientas_entrega', 'en_desarrollo'),
  ('trabajadores', 'en_desarrollo'),
  ('entrega_mano', 'en_desarrollo'),
  ('compras', 'en_desarrollo'),
  ('proveedores', 'en_desarrollo'),
  ('proyectos_detalle', 'en_desarrollo'),
  ('avance_obra', 'en_desarrollo'),
  ('checklists_terreno', 'en_desarrollo'),
  ('verificacion_ric', 'en_desarrollo'),
  ('checklist_drs', 'en_desarrollo'),
  ('pruebas_alimentadores', 'en_desarrollo'),
  ('prevencion_riesgos', 'en_desarrollo'),
  ('tableros', 'en_desarrollo'),
  ('recursos_tecnicos', 'en_desarrollo'),
  ('checklist', 'en_desarrollo'),
  ('agente', 'en_desarrollo'),
  ('metricas', 'en_desarrollo'),
  ('mensajes', 'en_desarrollo'),
  ('itinerario', 'en_desarrollo')
ON CONFLICT (clave) DO NOTHING;
