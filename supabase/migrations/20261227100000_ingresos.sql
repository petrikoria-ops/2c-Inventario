-- =====================================================================
--  Ingresos (recepciones de mercadería)  (uso real de bodega, fase 3)
--
--  Requiere 20261226100000_stock_por_ubicacion.sql (stock por ubicación).
--
--  Una RECEPCIÓN (folio IN-AAAA-NNN) es lo que llegó a bodega en un viaje del proveedor:
--  varios ítems, proveedor, N° de guía o factura, ubicación y quién recibió. Puede ir ligada a una
--  solicitud de compra (recepción PARCIAL: lo recibido se suma por ítem y el saldo se calcula;
--  la solicitud no cambia de estado: «comprado» solo significa que se pidió, no que llegó).
--
--  Flujo: borrador (se puede editar y guardar varias veces) → CONFIRMAR. Confirmar suma el stock
--  UNA sola vez: la función bloquea la recepción, y si se vuelve a llamar (doble clic, reintento)
--  responde «ya confirmada» sin sumar de nuevo. Cada ítem entra con registrar_movimiento('entrada')
--  en una sola transacción: si un ítem falla (ej. material dado de baja) no entra NINGUNO.
--  La misma guía/factura de un mismo proveedor no se puede ingresar dos veces.
--
--  Seguridad: sin escritura directa; todo por funciones que revisan puede_mover_stock()
--  (personal de bodega y taller, Gerencia, Administrador de software). Una recepción confirmada no
--  se edita ni se anula: un error se corrige con un ajuste.
--
--  ORDEN DE DESPLIEGUE: después de 20261226110000 y ANTES del código de ingresos. Idempotente.
-- =====================================================================

-- 1. Folio IN ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.siguiente_folio(p_prefijo text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_anio    integer := extract(year FROM (now() AT TIME ZONE 'America/Santiago'))::integer;
  v_ultimo  integer;
  v_folio   text;
  v_ocupado boolean;
BEGIN
  IF p_prefijo IS NULL OR p_prefijo NOT IN ('EH', 'VD', 'SC', 'PB', 'SA', 'CT', 'IN') THEN
    RAISE EXCEPTION 'Prefijo de folio no válido: %', p_prefijo USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.folio_contadores (prefijo, anio, ultimo) VALUES (p_prefijo, v_anio, 0)
  ON CONFLICT (prefijo, anio) DO NOTHING;

  SELECT c.ultimo INTO v_ultimo
  FROM public.folio_contadores c
  WHERE c.prefijo = p_prefijo AND c.anio = v_anio
  FOR UPDATE;

  LOOP
    v_ultimo := v_ultimo + 1;
    v_folio  := p_prefijo || '-' || v_anio || '-' || lpad(v_ultimo::text, 3, '0');
    v_ocupado := CASE p_prefijo
      WHEN 'EH' THEN EXISTS (SELECT 1 FROM public.entregas_herramientas          WHERE numero = v_folio)
      WHEN 'VD' THEN EXISTS (SELECT 1 FROM public.vales_despacho                 WHERE numero = v_folio)
      WHEN 'SC' THEN EXISTS (SELECT 1 FROM public.solicitudes_compra             WHERE numero = v_folio)
      WHEN 'PB' THEN EXISTS (SELECT 1 FROM public.pedidos_bodega                 WHERE numero = v_folio)
      WHEN 'SA' THEN EXISTS (SELECT 1 FROM public.solicitudes_ajuste_inventario  WHERE numero = v_folio)
      WHEN 'CT' THEN EXISTS (SELECT 1 FROM public.conteo_sesiones                WHERE folio  = v_folio)
      ELSE           EXISTS (SELECT 1 FROM public.recepciones                    WHERE folio  = v_folio)
    END;
    EXIT WHEN NOT v_ocupado;
  END LOOP;

  UPDATE public.folio_contadores SET ultimo = v_ultimo WHERE prefijo = p_prefijo AND anio = v_anio;
  RETURN v_folio;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.siguiente_folio(text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.siguiente_folio(text) TO authenticated, service_role;

-- 2. Tablas ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.recepciones (
  id                    bigserial PRIMARY KEY,
  folio                 text NOT NULL UNIQUE,
  client_id             uuid NOT NULL UNIQUE,
  estado                text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'confirmada', 'anulada')),
  proveedor_id          bigint REFERENCES public.proveedores(id),
  proveedor_nombre      text CHECK (proveedor_nombre IS NULL OR length(btrim(proveedor_nombre)) BETWEEN 1 AND 120),
  documento_tipo        text CHECK (documento_tipo IS NULL OR documento_tipo IN ('guia', 'factura', 'otro')),
  documento_numero      text CHECK (documento_numero IS NULL OR length(btrim(documento_numero)) BETWEEN 1 AND 40),
  solicitud_id          bigint REFERENCES public.solicitudes_compra(id),
  ubicacion_id          bigint REFERENCES public.ubicaciones(id),
  notas                 text CHECK (notas IS NULL OR length(notas) <= 500),
  creado_por            uuid,
  creado_por_nombre     text,
  creado_en             timestamptz NOT NULL DEFAULT now(),
  confirmado_por        uuid,
  confirmado_por_nombre text,
  confirmado_en         timestamptz
);

CREATE TABLE IF NOT EXISTS public.recepcion_items (
  id                 bigserial PRIMARY KEY,
  recepcion_id       bigint NOT NULL REFERENCES public.recepciones(id),
  material_id        bigint NOT NULL REFERENCES public.materiales(id),
  cantidad           numeric NOT NULL CHECK (cantidad > 0 AND cantidad <= 10000000),
  ubicacion_id       bigint REFERENCES public.ubicaciones(id),
  solicitud_item_id  bigint REFERENCES public.solicitudes_compra_items(id),
  notas              text CHECK (notas IS NULL OR length(notas) <= 200),
  movimiento_id      bigint
);

CREATE INDEX IF NOT EXISTS idx_recepcion_items_recepcion ON public.recepcion_items (recepcion_id);
CREATE INDEX IF NOT EXISTS idx_recepcion_items_sol_item  ON public.recepcion_items (solicitud_item_id) WHERE solicitud_item_id IS NOT NULL;

-- Respaldo de la regla «la misma guía/factura del mismo proveedor, una sola vez».
CREATE UNIQUE INDEX IF NOT EXISTS uq_recepcion_documento ON public.recepciones (
  (coalesce(proveedor_id::text, lower(btrim(proveedor_nombre)))), documento_tipo, (lower(btrim(documento_numero)))
) WHERE estado = 'confirmada';

ALTER TABLE public.recepciones      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recepcion_items  ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "recepciones_leer"     ON public.recepciones;
DROP POLICY IF EXISTS "recepcion_items_leer" ON public.recepcion_items;
CREATE POLICY "recepciones_leer"     ON public.recepciones     FOR SELECT TO authenticated USING (public.puede_mover_stock());
CREATE POLICY "recepcion_items_leer" ON public.recepcion_items FOR SELECT TO authenticated USING (public.puede_mover_stock());
REVOKE ALL ON public.recepciones, public.recepcion_items FROM anon, authenticated;
GRANT SELECT ON public.recepciones, public.recepcion_items TO authenticated;

-- Lo recibido (confirmado) por cada ítem de una solicitud de compra → saldo = pedido − recibido.
CREATE OR REPLACE VIEW public.v_solicitud_item_recibido
WITH (security_invoker = true) AS
SELECT i.solicitud_item_id, sum(i.cantidad) AS recibido
FROM public.recepcion_items i
JOIN public.recepciones r ON r.id = i.recepcion_id AND r.estado = 'confirmada'
WHERE i.solicitud_item_id IS NOT NULL
GROUP BY i.solicitud_item_id;

REVOKE ALL ON public.v_solicitud_item_recibido FROM anon, authenticated;
GRANT SELECT ON public.v_solicitud_item_recibido TO authenticated;

-- 3. Guardar (crear o reemplazar) un borrador ────────────────────────
--  Idempotente por p_client_id: el mismo formulario guardado dos veces es UNA recepción.
--  p_cabecera: {proveedor_id?, proveedor_nombre?, documento_tipo?, documento_numero?, solicitud_id?, ubicacion_id?, notas?}
--  p_items:    [{material_id, cantidad, ubicacion_id?, solicitud_item_id?, notas?}, ...]  (reemplaza los anteriores)
CREATE OR REPLACE FUNCTION public.guardar_recepcion(p_client_id uuid, p_cabecera jsonb, p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_r         public.recepciones;
  v_prov_id   bigint;
  v_prov_nom  text;
  v_tipo      text;
  v_num       text;
  v_sol       bigint;
  v_ub        bigint;
  v_n         integer;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para registrar ingresos' USING ERRCODE = '42501';
  END IF;
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador del formulario' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  p_cabecera := coalesce(p_cabecera, '{}'::jsonb);
  p_items    := coalesce(p_items, '[]'::jsonb);
  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Los ítems no son válidos' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF jsonb_array_length(p_items) > 300 THEN
    RAISE EXCEPTION 'Máximo 300 ítems por recepción' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  -- Dos guardados «a la vez» del mismo formulario se ponen en fila.
  PERFORM pg_advisory_xact_lock(hashtextextended('recepcion:' || p_client_id::text, 0));

  v_prov_id  := nullif(p_cabecera ->> 'proveedor_id', '')::bigint;
  v_prov_nom := nullif(btrim(coalesce(p_cabecera ->> 'proveedor_nombre', '')), '');
  v_tipo     := nullif(p_cabecera ->> 'documento_tipo', '');
  v_num      := nullif(btrim(coalesce(p_cabecera ->> 'documento_numero', '')), '');
  v_sol      := nullif(p_cabecera ->> 'solicitud_id', '')::bigint;
  v_ub       := nullif(p_cabecera ->> 'ubicacion_id', '')::bigint;

  IF v_prov_id IS NOT NULL THEN
    SELECT p.nombre INTO v_prov_nom FROM public.proveedores p WHERE p.id = v_prov_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Proveedor no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  END IF;
  IF v_tipo IS NOT NULL AND v_tipo NOT IN ('guia', 'factura', 'otro') THEN
    RAISE EXCEPTION 'Tipo de documento no válido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF v_sol IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.solicitudes_compra WHERE id = v_sol) THEN
    RAISE EXCEPTION 'Solicitud de compra no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;
  IF v_ub IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ubicaciones WHERE id = v_ub AND activo AND NOT es_sistema) THEN
    RAISE EXCEPTION 'La ubicación no existe o está desactivada' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT * INTO v_r FROM public.recepciones WHERE client_id = p_client_id FOR UPDATE;
  IF FOUND THEN
    IF v_r.estado <> 'borrador' THEN
      RAISE EXCEPTION 'La recepción % ya está %: no se puede editar', v_r.folio, v_r.estado USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    IF v_r.creado_por IS DISTINCT FROM auth.uid() AND NOT public.puede_gestionar_ubicaciones() THEN
      RAISE EXCEPTION 'Este borrador es de otra persona' USING ERRCODE = '42501';
    END IF;
    UPDATE public.recepciones
       SET proveedor_id = v_prov_id, proveedor_nombre = v_prov_nom, documento_tipo = v_tipo, documento_numero = v_num,
           solicitud_id = v_sol, ubicacion_id = v_ub, notas = nullif(btrim(coalesce(p_cabecera ->> 'notas', '')), '')
     WHERE id = v_r.id
    RETURNING * INTO v_r;
    DELETE FROM public.recepcion_items WHERE recepcion_id = v_r.id;
  ELSE
    INSERT INTO public.recepciones
      (folio, client_id, proveedor_id, proveedor_nombre, documento_tipo, documento_numero, solicitud_id, ubicacion_id, notas,
       creado_por, creado_por_nombre)
    VALUES
      (public.siguiente_folio('IN'), p_client_id, v_prov_id, v_prov_nom, v_tipo, v_num, v_sol, v_ub,
       nullif(btrim(coalesce(p_cabecera ->> 'notas', '')), ''), auth.uid(), public.usuario_actual())
    RETURNING * INTO v_r;
  END IF;

  -- Ítems
  SELECT count(*) INTO v_n
  FROM jsonb_to_recordset(p_items) AS x(material_id bigint, cantidad numeric, ubicacion_id bigint, solicitud_item_id bigint, notas text)
  WHERE x.material_id IS NULL OR x.cantidad IS NULL OR x.cantidad <= 0 OR x.cantidad > 10000000
     OR NOT EXISTS (SELECT 1 FROM public.materiales m WHERE m.id = x.material_id AND m.activo);
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % ítems con material inexistente, dado de baja o con cantidad no válida', v_n USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT count(*) INTO v_n
  FROM jsonb_to_recordset(p_items) AS x(material_id bigint, cantidad numeric, ubicacion_id bigint, solicitud_item_id bigint, notas text)
  WHERE x.ubicacion_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.ubicaciones u WHERE u.id = x.ubicacion_id AND u.activo AND NOT u.es_sistema);
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % ítems con una ubicación inexistente o desactivada', v_n USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT count(*) INTO v_n
  FROM jsonb_to_recordset(p_items) AS x(material_id bigint, cantidad numeric, ubicacion_id bigint, solicitud_item_id bigint, notas text)
  WHERE x.solicitud_item_id IS NOT NULL
    AND (v_sol IS NULL OR NOT EXISTS (SELECT 1 FROM public.solicitudes_compra_items si
                                      WHERE si.id = x.solicitud_item_id AND si.solicitud_id = v_sol AND si.material_id = x.material_id));
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % ítems ligados a una solicitud de compra que no corresponde (o a otro material)', v_n USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  INSERT INTO public.recepcion_items (recepcion_id, material_id, cantidad, ubicacion_id, solicitud_item_id, notas)
  SELECT v_r.id, x.material_id, x.cantidad, x.ubicacion_id, x.solicitud_item_id, nullif(btrim(coalesce(x.notas, '')), '')
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord),
       LATERAL jsonb_to_record(e.v) AS x(material_id bigint, cantidad numeric, ubicacion_id bigint, solicitud_item_id bigint, notas text)
  ORDER BY e.ord;

  RETURN jsonb_build_object('id', v_r.id, 'folio', v_r.folio, 'estado', v_r.estado);
END;
$$;

-- 4. Confirmar: suma el stock una sola vez ───────────────────────────
CREATE OR REPLACE FUNCTION public.confirmar_recepcion(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_r      public.recepciones;
  v_dup    text;
  v_n      integer;
  it       record;
  v_mov    bigint;
  v_motivo text;
  v_ub     bigint;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para confirmar ingresos' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_r FROM public.recepciones WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recepción no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;

  -- Segunda llamada (doble clic, reintento): no suma de nuevo.
  IF v_r.estado = 'confirmada' THEN
    RETURN jsonb_build_object('id', v_r.id, 'folio', v_r.folio, 'estado', 'confirmada', 'ya_confirmada', true);
  END IF;
  IF v_r.estado <> 'borrador' THEN
    RAISE EXCEPTION 'La recepción % está %', v_r.folio, v_r.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  IF v_r.proveedor_id IS NULL AND v_r.proveedor_nombre IS NULL THEN
    RAISE EXCEPTION 'Falta el proveedor' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF v_r.documento_tipo IS NULL OR v_r.documento_numero IS NULL THEN
    RAISE EXCEPTION 'Falta el N° de guía o factura' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT count(*) INTO v_n FROM public.recepcion_items WHERE recepcion_id = v_r.id;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'La recepción no tiene ítems' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT x.folio INTO v_dup FROM public.recepciones x
   WHERE x.estado = 'confirmada' AND x.id <> v_r.id
     AND coalesce(x.proveedor_id::text, lower(btrim(x.proveedor_nombre))) = coalesce(v_r.proveedor_id::text, lower(btrim(v_r.proveedor_nombre)))
     AND x.documento_tipo = v_r.documento_tipo
     AND lower(btrim(x.documento_numero)) = lower(btrim(v_r.documento_numero))
   LIMIT 1;
  IF v_dup IS NOT NULL THEN
    RAISE EXCEPTION 'Esa % ya se ingresó en %', CASE v_r.documento_tipo WHEN 'guia' THEN 'guía' WHEN 'factura' THEN 'factura' ELSE 'documento' END, v_dup
      USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  v_motivo := 'Ingreso ' || v_r.folio || ' · ' || CASE v_r.documento_tipo WHEN 'guia' THEN 'guía ' WHEN 'factura' THEN 'factura ' ELSE 'doc. ' END
              || v_r.documento_numero || ' · ' || coalesce(v_r.proveedor_nombre, 'proveedor');

  FOR it IN SELECT * FROM public.recepcion_items WHERE recepcion_id = v_r.id ORDER BY material_id, id LOOP
    v_ub := coalesce(it.ubicacion_id, v_r.ubicacion_id);
    SELECT x.o_movimiento_id INTO v_mov FROM public.registrar_movimiento(
      it.material_id, 'entrada', it.cantidad, NULL, v_motivo, it.notas, NULL, false, NULL, v_ub) x;
    UPDATE public.recepcion_items SET movimiento_id = v_mov WHERE id = it.id;
  END LOOP;

  UPDATE public.recepciones
     SET estado = 'confirmada', confirmado_por = auth.uid(), confirmado_por_nombre = public.usuario_actual(), confirmado_en = now()
   WHERE id = v_r.id;

  RETURN jsonb_build_object('id', v_r.id, 'folio', v_r.folio, 'estado', 'confirmada', 'ya_confirmada', false, 'items', v_n);
END;
$$;

-- 5. Anular un borrador ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.anular_recepcion(p_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_r public.recepciones;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_r FROM public.recepciones WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recepción no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_r.estado <> 'borrador' THEN
    RAISE EXCEPTION 'La recepción % está %: solo se anulan borradores (un error ya confirmado se corrige con un ajuste)', v_r.folio, v_r.estado
      USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_r.creado_por IS DISTINCT FROM auth.uid() AND NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'Este borrador es de otra persona' USING ERRCODE = '42501';
  END IF;
  UPDATE public.recepciones SET estado = 'anulada' WHERE id = p_id;
END;
$$;

-- 6. El módulo «ingresos» pasa a activo (si nadie lo cambió a mano) ──
DO $$
BEGIN
  IF to_regclass('public.modulos_estado') IS NOT NULL THEN
    UPDATE public.modulos_estado
       SET estado = 'activo', actualizado_en = now()
     WHERE clave = 'ingresos' AND estado = 'en_desarrollo' AND actualizado_por IS NULL;
  END IF;
END $$;

-- 7. Permisos de ejecución ───────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.guardar_recepcion(uuid,jsonb,jsonb)',
    'public.confirmar_recepcion(bigint)',
    'public.anular_recepcion(bigint)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
