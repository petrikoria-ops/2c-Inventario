-- =====================================================================
--  Códigos alternativos de un material (código de barras / etiqueta del proveedor)
--
--  Cuando se escanea un código que no existe, la persona que cuenta puede (a) proponer un producto nuevo
--  o (b) «agregar el código a un producto existente»: este código queda vinculado y la próxima vez se
--  reconoce solo. Un material puede tener varios códigos; un código pertenece a un solo material.
--
--  · Vincular desde el conteo: solo quien puede contar en ese inventario (zona asignada o jefe), con el
--    inventario en conteo. Queda en la bitácora del inventario (quién, qué código, a qué material).
--  · Un código que ya es de otro material (por código, código de barras o vínculo) NO se pisa.
--  · No toca stock ni el catálogo existente. Nada se borra.
--  · material_por_codigo(): busca por código, código de barras o vínculo; devuelve solo id, código,
--    descripción y unidad (NUNCA stock: conteo a ciegas).
--
--  Despliegue: DESPUÉS de 20261229100000 (proyecto de inventario). Idempotente. El código funciona
--  aunque esta migración falte (cae a la búsqueda por código), pero sin poder vincular.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.material_codigos (
  id                 bigserial PRIMARY KEY,
  material_id        bigint NOT NULL REFERENCES public.materiales(id),
  codigo             text NOT NULL CHECK (length(btrim(codigo)) BETWEEN 3 AND 60),
  proyecto_id        bigint REFERENCES public.inventario_proyectos(id),
  creado_por         uuid,
  creado_por_nombre  text,
  creado_en          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_material_codigos_codigo ON public.material_codigos (lower(btrim(codigo)));
CREATE INDEX IF NOT EXISTS idx_material_codigos_material ON public.material_codigos (material_id);

ALTER TABLE public.material_codigos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "material_codigos_leer" ON public.material_codigos;
CREATE POLICY "material_codigos_leer" ON public.material_codigos FOR SELECT TO authenticated USING (public.inventario_ve_gestion());
REVOKE ALL ON public.material_codigos FROM anon, authenticated;
GRANT SELECT ON public.material_codigos TO authenticated;

-- Buscar un material por lo que lee la pistola o la cámara ──────────────
CREATE OR REPLACE FUNCTION public.material_por_codigo(p_codigo text)
RETURNS TABLE (o_id bigint, o_codigo text, o_descripcion text, o_unidad text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v text := btrim(coalesce(p_codigo, ''));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id = auth.uid() AND p.activo) THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF v = '' THEN RETURN; END IF;
  RETURN QUERY
  SELECT m.id, m.codigo, m.descripcion, m.unidad::text
  FROM public.materiales m
  WHERE m.activo AND (
        lower(m.codigo) = lower(v)
     OR (m.codigo_barras IS NOT NULL AND lower(btrim(m.codigo_barras)) = lower(v))
     OR EXISTS (SELECT 1 FROM public.material_codigos c WHERE c.material_id = m.id AND lower(btrim(c.codigo)) = lower(v)))
  ORDER BY (lower(m.codigo) = lower(v)) DESC, m.id
  LIMIT 1;
END;
$$;

-- Vincular un código desconocido a un material existente (desde el conteo) ──
CREATE OR REPLACE FUNCTION public.inventario_vincular_codigo(p_proyecto bigint, p_material bigint, p_codigo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p     public.inventario_proyectos;
  v_cod   text := btrim(coalesce(p_codigo, ''));
  v_otro  record;
  v_mat   record;
BEGIN
  IF length(v_cod) < 3 OR length(v_cod) > 60 THEN
    RAISE EXCEPTION 'El código debe tener entre 3 y 60 caracteres' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.sesion_id IS NULL OR NOT public.conteo_puede_contar(v_p.sesion_id) THEN
    RAISE EXCEPTION 'No tienes permiso para vincular códigos en este inventario' USING ERRCODE = '42501';
  END IF;
  IF v_p.estado <> 'en_conteo' THEN
    RAISE EXCEPTION 'El inventario está %: no se vinculan códigos', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT id, codigo INTO v_mat FROM public.materiales WHERE id = p_material AND activo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Elige un material activo del catálogo' USING ERRCODE = 'P0001', HINT = 'datos'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('material_codigo:' || lower(v_cod), 0));
  SELECT * INTO v_otro FROM public.material_por_codigo(v_cod);
  IF FOUND THEN
    IF v_otro.o_id = p_material THEN
      RETURN jsonb_build_object('material_id', p_material, 'codigo', v_cod, 'ya_vinculado', true);
    END IF;
    RAISE EXCEPTION 'Ese código ya es del material % (%): no se pisa', v_otro.o_codigo, v_otro.o_descripcion
      USING ERRCODE = 'P0001', HINT = 'existe';
  END IF;

  INSERT INTO public.material_codigos (material_id, codigo, proyecto_id, creado_por, creado_por_nombre)
  VALUES (p_material, v_cod, p_proyecto, auth.uid(), public.usuario_actual());
  PERFORM public._inv_log(p_proyecto, 'codigo_vinculado', 'material', p_material::text, NULL,
                          jsonb_build_object('codigo', v_cod, 'material', v_mat.codigo));
  RETURN jsonb_build_object('material_id', p_material, 'codigo', v_cod, 'ya_vinculado', false);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.material_por_codigo(text), public.inventario_vincular_codigo(bigint, bigint, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.material_por_codigo(text), public.inventario_vincular_codigo(bigint, bigint, text) TO authenticated, service_role;
