-- =====================================================================
--  Salidas con picking  (uso real de bodega, fase 4)
--
--  Requiere 20261226100000_stock_por_ubicacion.sql (stock por ubicación) y la base de pedidos a
--  bodega (migration_pedidos_bodega.sql + 20261222130000_stock_y_folios.sql).
--
--  Ciclo de un PEDIDO A BODEGA:
--    pendiente → aprobado (RESERVA el stock) → en_picking (una sola persona lo prepara)
--              → preparado → despachado (crea el vale y descuenta stock en UNA transacción)
--    rechazado / cancelado liberan la reserva. Entrega parcial: al despachar con faltantes se elige
--    dejar el SALDO pendiente (vuelve a «aprobado», con su reserva) o CERRAR con faltante.
--
--  · Reserva: disponible = stock − reservado (vistas v_stock_reservado / v_stock_disponible). La
--    reserva vive en pedidos_bodega_items.cantidad_reservada y solo la mueven estas funciones.
--    Los vales de salida (crear_vale_despacho) respetan lo reservado.
--  · Picking: iniciar_picking arma la lista por ubicación (stock_ubicacion, sin tomar lo ya asignado
--    a otro pedido en preparación). picking_confirmar_linea valida la ubicación y el material
--    escaneados (o marca «manual») y guarda la cantidad: es un SET, no un suma, así que apretar dos
--    veces da lo mismo. Dos personas no pueden preparar el mismo pedido: lo bloquea la fila.
--  · Despacho: crear_vale_despacho ahora acepta la ubicación de cada ítem y, con
--    p_exigir_ubicacion, la EXIGE (salida manual en /salidas y despacho de pedidos).
--  · Seguridad: SECURITY DEFINER con puede_mover_stock() / puede_aprobar_pedido_bodega(); un
--    trigger impide cambiar estado, reservas y picking con UPDATE directo desde una sesión.
--    despachar_pedido_bodega(bigint) queda como envoltorio del despacho nuevo.
--
--  ORDEN DE DESPLIEGUE: después de 20261227100000 y ANTES del código de picking. Idempotente.
-- =====================================================================

-- 1. Quién aprueba pedidos (espejo de esJefeDeBodegaOGerencia en lib/auth/permisos.ts) ───────────
CREATE OR REPLACE FUNCTION public.puede_aprobar_pedido_bodega()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = auth.uid() AND p.activo
      AND (p.nivel_acceso IN ('master', 'admin_software')
           OR (p.departamento = 'bodega' AND p.puesto = 'Encargado de bodega'))
  );
$$;

REVOKE EXECUTE ON FUNCTION public.puede_aprobar_pedido_bodega() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.puede_aprobar_pedido_bodega() TO authenticated, service_role;

-- 2. Columnas nuevas y estados ───────────────────────────────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.pedidos_bodega'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%estado%' AND conname <> 'chk_pedidos_bodega_estado'
  LOOP
    EXECUTE format('ALTER TABLE public.pedidos_bodega DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pedidos_bodega_estado'
                 AND conrelid = 'public.pedidos_bodega'::regclass) THEN
    ALTER TABLE public.pedidos_bodega ADD CONSTRAINT chk_pedidos_bodega_estado
      CHECK (estado IN ('pendiente', 'aprobado', 'en_picking', 'preparado', 'despachado', 'rechazado', 'cancelado'));
  END IF;
END $$;

ALTER TABLE public.pedidos_bodega
  ADD COLUMN IF NOT EXISTS picking_por           uuid,
  ADD COLUMN IF NOT EXISTS picking_por_nombre    text,
  ADD COLUMN IF NOT EXISTS picking_en            timestamptz,
  ADD COLUMN IF NOT EXISTS preparado_en          timestamptz,
  ADD COLUMN IF NOT EXISTS cerrado_con_faltante  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS motivo_rechazo        text;

ALTER TABLE public.pedidos_bodega_items
  ADD COLUMN IF NOT EXISTS cantidad_reservada  numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cantidad_despachada numeric NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pedidos_items_reserva'
                 AND conrelid = 'public.pedidos_bodega_items'::regclass) THEN
    ALTER TABLE public.pedidos_bodega_items ADD CONSTRAINT chk_pedidos_items_reserva
      CHECK (cantidad_reservada >= 0 AND cantidad_despachada >= 0
             AND cantidad_reservada + cantidad_despachada <= cantidad_pedida);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pedidos_items_reservada ON public.pedidos_bodega_items (material_id) WHERE cantidad_reservada > 0;

ALTER TABLE public.vales_despacho_items
  ADD COLUMN IF NOT EXISTS ubicacion_id bigint REFERENCES public.ubicaciones(id);

-- 3. Líneas de picking y vales de cada pedido ────────────────────────
CREATE TABLE IF NOT EXISTS public.picking_lineas (
  id                  bigserial PRIMARY KEY,
  pedido_id           bigint NOT NULL REFERENCES public.pedidos_bodega(id) ON DELETE CASCADE,
  item_id             bigint NOT NULL REFERENCES public.pedidos_bodega_items(id) ON DELETE CASCADE,
  material_id         bigint NOT NULL REFERENCES public.materiales(id),
  ubicacion_id        bigint NOT NULL REFERENCES public.ubicaciones(id),
  orden               integer NOT NULL DEFAULT 0,
  cantidad_sugerida   numeric NOT NULL CHECK (cantidad_sugerida > 0),
  cantidad_preparada  numeric CHECK (cantidad_preparada IS NULL OR cantidad_preparada >= 0),
  estado              text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'preparada', 'faltante')),
  motivo_faltante     text,
  validacion          text CHECK (validacion IS NULL OR validacion IN ('escaneo', 'manual')),
  preparada_por       uuid,
  preparada_por_nombre text,
  preparada_en        timestamptz,
  despachada          boolean NOT NULL DEFAULT false,
  creado_en           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_picking_lineas_pedido ON public.picking_lineas (pedido_id, orden);
CREATE INDEX IF NOT EXISTS idx_picking_lineas_ubicacion ON public.picking_lineas (material_id, ubicacion_id) WHERE NOT despachada;

CREATE TABLE IF NOT EXISTS public.pedidos_bodega_vales (
  vale_id    bigint PRIMARY KEY REFERENCES public.vales_despacho(id) ON DELETE CASCADE,
  pedido_id  bigint NOT NULL REFERENCES public.pedidos_bodega(id) ON DELETE CASCADE,
  creado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pedidos_bodega_vales_pedido ON public.pedidos_bodega_vales (pedido_id);

ALTER TABLE public.picking_lineas       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos_bodega_vales ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "picking_lineas_leer" ON public.picking_lineas;
DROP POLICY IF EXISTS "pedidos_bodega_vales_leer" ON public.pedidos_bodega_vales;
CREATE POLICY "picking_lineas_leer"       ON public.picking_lineas       FOR SELECT TO authenticated USING (public.puede_mover_stock());
CREATE POLICY "pedidos_bodega_vales_leer" ON public.pedidos_bodega_vales FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.picking_lineas, public.pedidos_bodega_vales FROM anon, authenticated;
GRANT SELECT ON public.picking_lineas, public.pedidos_bodega_vales TO authenticated;

-- 4. Stock reservado y disponible ────────────────────────────────────
CREATE OR REPLACE VIEW public.v_stock_reservado
WITH (security_invoker = true) AS
  SELECT i.material_id, sum(i.cantidad_reservada) AS reservado
  FROM public.pedidos_bodega_items i
  WHERE i.material_id IS NOT NULL AND i.cantidad_reservada > 0
  GROUP BY i.material_id;

CREATE OR REPLACE VIEW public.v_stock_disponible
WITH (security_invoker = true) AS
  SELECT m.id AS material_id, m.stock_actual, coalesce(r.reservado, 0) AS reservado,
         m.stock_actual - coalesce(r.reservado, 0) AS disponible
  FROM public.materiales m
  LEFT JOIN public.v_stock_reservado r ON r.material_id = m.id;

REVOKE ALL ON public.v_stock_reservado, public.v_stock_disponible FROM anon, authenticated;
GRANT SELECT ON public.v_stock_reservado, public.v_stock_disponible TO authenticated;

-- 5. Guardia: estado, reservas y picking solo cambian desde las funciones de abajo ───────────────
--  Una sesión de usuario (auth.uid() no nulo) no puede cambiarlos con UPDATE/INSERT/DELETE directo.
--  Quien trabaja en el SQL Editor (sin sesión) no se ve afectado.
CREATE OR REPLACE FUNCTION public._guardia_pedidos()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF v_ctx ~ '(aprobar_pedido_bodega|reservar_pedido_bodega|_reservar_pedido|rechazar_pedido_bodega|cancelar_pedido_bodega|_liberar_pedido|iniciar_picking|picking_confirmar_linea|terminar_picking|liberar_picking|despachar_pedido_picking)\(' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME = 'pedidos_bodega' THEN
    IF TG_OP = 'INSERT' AND NEW.estado <> 'pendiente' THEN
      RAISE EXCEPTION 'Un pedido nuevo siempre nace pendiente' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND
          (NEW.estado, NEW.aprobado_por, NEW.aprobado_por_nombre, NEW.aprobado_en, NEW.picking_por, NEW.picking_por_nombre,
           NEW.picking_en, NEW.preparado_en, NEW.cerrado_con_faltante, NEW.motivo_rechazo)
          IS DISTINCT FROM
          (OLD.estado, OLD.aprobado_por, OLD.aprobado_por_nombre, OLD.aprobado_en, OLD.picking_por, OLD.picking_por_nombre,
           OLD.picking_en, OLD.preparado_en, OLD.cerrado_con_faltante, OLD.motivo_rechazo) THEN
      RAISE EXCEPTION 'El estado del pedido solo cambia con las acciones de aprobar, preparar y despachar' USING ERRCODE = '42501';
    ELSIF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM public.pedidos_bodega_items i WHERE i.pedido_id = OLD.id AND i.cantidad_reservada > 0) THEN
      RAISE EXCEPTION 'Un pedido con stock reservado no se borra: cancélalo o recházalo' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'pedidos_bodega_items' THEN
    IF TG_OP = 'INSERT' AND (NEW.cantidad_reservada <> 0 OR NEW.cantidad_despachada <> 0) THEN
      RAISE EXCEPTION 'La reserva no se escribe directo' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (NEW.cantidad_reservada, NEW.cantidad_despachada) IS DISTINCT FROM (OLD.cantidad_reservada, OLD.cantidad_despachada) THEN
      RAISE EXCEPTION 'La reserva no se escribe directo' USING ERRCODE = '42501';
    ELSIF TG_OP = 'DELETE' AND (OLD.cantidad_reservada > 0 OR OLD.cantidad_despachada > 0) THEN
      RAISE EXCEPTION 'Un ítem con reserva o despacho no se borra' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._guardia_pedidos() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_pedidos_guardia ON public.pedidos_bodega;
CREATE TRIGGER zz_pedidos_guardia BEFORE INSERT OR UPDATE OR DELETE ON public.pedidos_bodega
  FOR EACH ROW EXECUTE FUNCTION public._guardia_pedidos();
DROP TRIGGER IF EXISTS zz_pedidos_items_guardia ON public.pedidos_bodega_items;
CREATE TRIGGER zz_pedidos_items_guardia BEFORE INSERT OR UPDATE OR DELETE ON public.pedidos_bodega_items
  FOR EACH ROW EXECUTE FUNCTION public._guardia_pedidos();

-- 6. Vale de despacho: ubicación por ítem, reserva respetada ─────────
--  p_items: [{material_id, cantidad_entregada, ubicacion_id?, codigo?, descripcion?, unidad?}, ...]
--  p_exigir_ubicacion: cada ítem DEBE traer ubicacion_id (salida manual y despacho de pedidos).
--  El stock a repartir es el disponible: stock − lo reservado para pedidos.
CREATE OR REPLACE FUNCTION public.crear_vale_despacho(
  p_items             jsonb,
  p_proyecto_id       bigint  DEFAULT NULL,
  p_solicitado_por    text    DEFAULT NULL,
  p_motivo            text    DEFAULT NULL,
  p_observaciones     text    DEFAULT NULL,
  p_exigir_ubicacion  boolean DEFAULT false
)
RETURNS TABLE (o_vale_id bigint, o_numero text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_errores text[] := '{}';
  v_g       record;
  v_e       jsonb;
  v_m       record;
  v_numero  text;
  v_vale    bigint;
  v_cant    numeric;
  v_mid     bigint;
  v_ub      bigint;
  v_res     numeric;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Sin ítems' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  FOR v_e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_cant := (v_e ->> 'cantidad_entregada')::numeric;
    IF v_cant IS NULL OR v_cant <= 0 THEN
      RAISE EXCEPTION 'Cada ítem necesita una cantidad mayor que cero' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF p_exigir_ubicacion AND nullif(v_e ->> 'ubicacion_id', '') IS NULL THEN
      RAISE EXCEPTION 'Elige de qué ubicación sale cada material' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  END LOOP;

  -- Bloquea los materiales en orden de id (evita deadlocks entre vales a la vez)
  -- y valida el disponible sumando los ítems repetidos del mismo material.
  FOR v_g IN
    SELECT (e ->> 'material_id')::bigint AS material_id,
           sum((e ->> 'cantidad_entregada')::numeric) AS total,
           min(e ->> 'codigo') AS codigo
    FROM jsonb_array_elements(p_items) e
    GROUP BY 1
    ORDER BY 1 NULLS FIRST
  LOOP
    SELECT m.codigo, m.stock_actual INTO v_m
    FROM public.materiales m
    WHERE m.id = v_g.material_id AND m.activo
    FOR UPDATE;

    IF NOT FOUND THEN
      v_errores := v_errores || format('%s: material no encontrado', coalesce(v_g.codigo, 'ID ' || coalesce(v_g.material_id::text, '(vacío)')));
    ELSE
      SELECT coalesce(sum(i.cantidad_reservada), 0) INTO v_res
        FROM public.pedidos_bodega_items i WHERE i.material_id = v_g.material_id;
      IF v_m.stock_actual - v_res < v_g.total THEN
        v_errores := v_errores || format('%s: disponible %s, solicitado %s%s', v_m.codigo,
          trim_scale(greatest(v_m.stock_actual - v_res, 0)), trim_scale(v_g.total),
          CASE WHEN v_res > 0 THEN format(' (hay %s reservado para pedidos)', trim_scale(v_res)) ELSE '' END);
      END IF;
    END IF;
  END LOOP;

  IF cardinality(v_errores) > 0 THEN
    RAISE EXCEPTION 'Stock insuficiente' USING ERRCODE = 'P0001', HINT = 'stock_insuficiente',
      DETAIL = array_to_string(v_errores, E'\n');
  END IF;

  v_numero := public.siguiente_folio('VD');

  INSERT INTO public.vales_despacho (numero, proyecto_id, usuario, motivo, observaciones, creado_por)
  VALUES (v_numero, p_proyecto_id, coalesce(nullif(btrim(p_solicitado_por), ''), public.usuario_actual()),
          p_motivo, p_observaciones, auth.uid())
  RETURNING id INTO v_vale;

  FOR v_e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_mid  := (v_e ->> 'material_id')::bigint;
    v_cant := (v_e ->> 'cantidad_entregada')::numeric;
    v_ub   := nullif(v_e ->> 'ubicacion_id', '')::bigint;
    SELECT m.codigo, m.descripcion, m.unidad, m.precio_unitario INTO v_m FROM public.materiales m WHERE m.id = v_mid;

    INSERT INTO public.vales_despacho_items (vale_id, material_id, codigo, descripcion, unidad, cantidad_entregada, precio_unit, ubicacion_id)
    VALUES (v_vale, v_mid,
            coalesce(nullif(v_e ->> 'codigo', ''), v_m.codigo),
            coalesce(nullif(v_e ->> 'descripcion', ''), v_m.descripcion),
            coalesce(nullif(v_e ->> 'unidad', ''), v_m.unidad, 'UN'),
            v_cant, v_m.precio_unitario, v_ub);

    PERFORM public.registrar_movimiento(v_mid, 'salida', v_cant, p_proyecto_id,
                                        coalesce(p_motivo, 'Vale ' || v_numero),
                                        'Vale de despacho ' || v_numero,
                                        NULL, false, NULL, v_ub);
  END LOOP;

  RETURN QUERY SELECT v_vale, v_numero;
END;
$$;

DROP FUNCTION IF EXISTS public.crear_vale_despacho(jsonb, bigint, text, text, text);

-- 7. Reservar / liberar ──────────────────────────────────────────────
--  Libera la reserva de un pedido y descarta su lista de picking pendiente. No cambia el estado.
CREATE OR REPLACE FUNCTION public._liberar_pedido(p_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.pedidos_bodega_items SET cantidad_reservada = 0 WHERE pedido_id = p_id AND cantidad_reservada <> 0;
  DELETE FROM public.picking_lineas WHERE pedido_id = p_id AND NOT despachada;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._liberar_pedido(bigint) FROM PUBLIC, anon, authenticated;

-- Reserva el stock disponible para lo que a un pedido le falta reservar (pedido − despachado − ya
-- reservado). Sin p_parcial, si algún ítem no alcanza: error stock_insuficiente con el detalle y no
-- se reserva nada. Con p_parcial reserva lo que hay (y falla solo si no hay nada).
CREATE OR REPLACE FUNCTION public._reservar_pedido(p_id bigint, p_parcial boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g        record;
  it         record;
  v_stock    numeric;
  v_res      numeric;
  v_disp     numeric;
  v_need     numeric;
  v_dar      numeric;
  v_total    numeric := 0;
  v_sin      numeric := 0;
  v_errores  text[] := '{}';
BEGIN
  IF EXISTS (SELECT 1 FROM public.pedidos_bodega_items WHERE pedido_id = p_id AND material_id IS NULL) THEN
    RAISE EXCEPTION 'Hay ítems que no están ligados a un material del catálogo; no se pueden reservar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  FOR v_g IN SELECT DISTINCT material_id FROM public.pedidos_bodega_items WHERE pedido_id = p_id ORDER BY material_id LOOP
    SELECT m.stock_actual INTO v_stock FROM public.materiales m WHERE m.id = v_g.material_id AND m.activo FOR UPDATE;
    IF NOT FOUND THEN
      v_errores := v_errores || format('material %s: no encontrado o dado de baja', v_g.material_id);
      CONTINUE;
    END IF;
    SELECT coalesce(sum(i.cantidad_reservada), 0) INTO v_res FROM public.pedidos_bodega_items i WHERE i.material_id = v_g.material_id;
    v_disp := greatest(v_stock - v_res, 0);

    FOR it IN SELECT * FROM public.pedidos_bodega_items WHERE pedido_id = p_id AND material_id = v_g.material_id ORDER BY id LOOP
      v_need := it.cantidad_pedida - it.cantidad_despachada - it.cantidad_reservada;
      CONTINUE WHEN v_need <= 0;
      v_dar := least(v_need, v_disp);
      IF v_dar < v_need THEN
        v_errores := v_errores || format('%s: disponible %s, falta reservar %s', it.codigo, trim_scale(v_dar), trim_scale(v_need));
        v_sin := v_sin + (v_need - v_dar);
      END IF;
      IF v_dar > 0 THEN
        UPDATE public.pedidos_bodega_items SET cantidad_reservada = cantidad_reservada + v_dar WHERE id = it.id;
        v_disp := v_disp - v_dar;
        v_total := v_total + v_dar;
      END IF;
    END LOOP;
  END LOOP;

  IF cardinality(v_errores) > 0 AND (NOT p_parcial OR v_total = 0) THEN
    RAISE EXCEPTION 'No hay stock disponible para reservar todo el pedido' USING ERRCODE = 'P0001', HINT = 'stock_insuficiente',
      DETAIL = array_to_string(v_errores, E'\n');
  END IF;
  RETURN jsonb_build_object('reservado', v_total, 'sin_reservar', v_sin);
END;
$$;
REVOKE EXECUTE ON FUNCTION public._reservar_pedido(bigint, boolean) FROM PUBLIC, anon, authenticated;

-- Aprueba un pedido pendiente y RESERVA el stock (ver _reservar_pedido).
CREATE OR REPLACE FUNCTION public.aprobar_pedido_bodega(p_id bigint, p_aceptar_parcial boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p public.pedidos_bodega;
  v_r jsonb;
BEGIN
  IF NOT public.puede_aprobar_pedido_bodega() THEN
    RAISE EXCEPTION 'Solo el Encargado de bodega o Gerencia puede aprobar o rechazar un pedido' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'Este pedido está "%": solo se aprueba uno pendiente', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pedidos_bodega_items WHERE pedido_id = p_id) THEN
    RAISE EXCEPTION 'El pedido no tiene ítems' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  v_r := public._reservar_pedido(p_id, p_aceptar_parcial);

  UPDATE public.pedidos_bodega
     SET estado = 'aprobado', aprobado_por = auth.uid(), aprobado_por_nombre = public.usuario_actual(), aprobado_en = now()
   WHERE id = p_id;
  RETURN v_r || jsonb_build_object('id', p_id, 'numero', v_p.numero, 'estado', 'aprobado');
END;
$$;

-- Completa la reserva de un pedido ya aprobado (aprobado antes de existir la reserva, aprobado con
-- reserva parcial, o cuando llegó stock). Solo mientras nadie lo esté preparando.
CREATE OR REPLACE FUNCTION public.reservar_pedido_bodega(p_id bigint, p_aceptar_parcial boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p public.pedidos_bodega;
  v_r jsonb;
BEGIN
  IF NOT public.puede_aprobar_pedido_bodega() THEN
    RAISE EXCEPTION 'Solo el Encargado de bodega o Gerencia puede reservar stock' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado <> 'aprobado' THEN
    RAISE EXCEPTION 'Este pedido está "%": la reserva se completa solo en uno aprobado', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  v_r := public._reservar_pedido(p_id, p_aceptar_parcial);
  RETURN v_r || jsonb_build_object('id', p_id, 'numero', v_p.numero, 'estado', 'aprobado');
END;
$$;

CREATE OR REPLACE FUNCTION public.rechazar_pedido_bodega(p_id bigint, p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p public.pedidos_bodega;
BEGIN
  IF NOT public.puede_aprobar_pedido_bodega() THEN
    RAISE EXCEPTION 'Solo el Encargado de bodega o Gerencia puede aprobar o rechazar un pedido' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado NOT IN ('pendiente', 'aprobado', 'en_picking', 'preparado') THEN
    RAISE EXCEPTION 'Este pedido está "%": ya no se puede rechazar', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  PERFORM public._liberar_pedido(p_id);
  UPDATE public.pedidos_bodega
     SET estado = 'rechazado', motivo_rechazo = nullif(btrim(coalesce(p_motivo, '')), ''),
         aprobado_por = auth.uid(), aprobado_por_nombre = public.usuario_actual(), aprobado_en = now(),
         picking_por = NULL, picking_por_nombre = NULL, picking_en = NULL
   WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'numero', v_p.numero, 'estado', 'rechazado');
END;
$$;

-- Cancela quien pidió (mientras esté pendiente o aprobado) o el Encargado/Gerencia (hasta preparado).
CREATE OR REPLACE FUNCTION public.cancelar_pedido_bodega(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p public.pedidos_bodega;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id = auth.uid() AND p.activo) THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado NOT IN ('pendiente', 'aprobado', 'en_picking', 'preparado') THEN
    RAISE EXCEPTION 'Este pedido está "%": ya no se puede cancelar', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF NOT (public.puede_aprobar_pedido_bodega() OR (v_p.solicitante_id = auth.uid() AND v_p.estado IN ('pendiente', 'aprobado'))) THEN
    RAISE EXCEPTION 'Solo quien pidió (antes de prepararlo) o el Encargado de bodega puede cancelar este pedido' USING ERRCODE = '42501';
  END IF;
  PERFORM public._liberar_pedido(p_id);
  UPDATE public.pedidos_bodega
     SET estado = 'cancelado', picking_por = NULL, picking_por_nombre = NULL, picking_en = NULL
   WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'numero', v_p.numero, 'estado', 'cancelado');
END;
$$;

-- 8. Picking ─────────────────────────────────────────────────────────
-- Toma el pedido (una sola persona) y arma la lista por ubicación. Si ya lo tiene esa misma
-- persona, lo retoma sin duplicar nada.
CREATE OR REPLACE FUNCTION public.iniciar_picking(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p      public.pedidos_bodega;
  it       record;
  s        record;
  v_falta  numeric;
  v_toma   numeric;
  v_n      integer := 0;
  v_sin    numeric := 0;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para preparar pedidos' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;

  IF v_p.estado = 'en_picking' THEN
    IF v_p.picking_por = auth.uid() THEN
      RETURN jsonb_build_object('id', p_id, 'estado', 'en_picking', 'retomado', true);
    END IF;
    RAISE EXCEPTION 'Lo está preparando % desde el %. Que lo termine, o que el Encargado lo libere.',
      coalesce(v_p.picking_por_nombre, 'otra persona'), to_char(v_p.picking_en AT TIME ZONE 'America/Santiago', 'DD-MM HH24:MI')
      USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_p.estado <> 'aprobado' THEN
    RAISE EXCEPTION 'Este pedido está "%": solo se prepara uno aprobado', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pedidos_bodega_items WHERE pedido_id = p_id AND cantidad_reservada > 0) THEN
    RAISE EXCEPTION 'El pedido no tiene nada reservado para preparar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  -- Una sola asignación de ubicaciones a la vez: dos pedidos no se reparten las mismas unidades.
  PERFORM pg_advisory_xact_lock(hashtext('picking_asignar'));
  DELETE FROM public.picking_lineas WHERE pedido_id = p_id AND NOT despachada;

  FOR it IN SELECT * FROM public.pedidos_bodega_items WHERE pedido_id = p_id AND cantidad_reservada > 0 ORDER BY id LOOP
    v_falta := it.cantidad_reservada;
    FOR s IN
      SELECT su.ubicacion_id,
             su.cantidad - coalesce((SELECT sum(l.cantidad_sugerida) FROM public.picking_lineas l
                                      WHERE l.material_id = su.material_id AND l.ubicacion_id = su.ubicacion_id AND NOT l.despachada), 0) AS libre
      FROM public.stock_ubicacion su
      JOIN public.ubicaciones u ON u.id = su.ubicacion_id
      JOIN public.lugares lg ON lg.id = u.lugar_id
      WHERE su.material_id = it.material_id AND su.cantidad > 0
      ORDER BY u.es_sistema, lg.nombre, coalesce(u.zona, ''), u.codigo
    LOOP
      EXIT WHEN v_falta <= 0;
      v_toma := least(v_falta, s.libre);
      IF v_toma > 0 THEN
        INSERT INTO public.picking_lineas (pedido_id, item_id, material_id, ubicacion_id, cantidad_sugerida)
        VALUES (p_id, it.id, it.material_id, s.ubicacion_id, v_toma);
        v_falta := v_falta - v_toma;
        v_n := v_n + 1;
      END IF;
    END LOOP;
    v_sin := v_sin + v_falta;
  END LOOP;

  IF v_n = 0 THEN
    RAISE EXCEPTION 'No hay stock ubicado para armar la lista de este pedido' USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
  END IF;

  -- Orden de recorrido: por lugar, zona y código de ubicación; el stock «sin ubicar» al final.
  UPDATE public.picking_lineas l SET orden = r.rn
  FROM (SELECT l2.id, row_number() OVER (ORDER BY u.es_sistema, lg.nombre, coalesce(u.zona, ''), u.codigo, l2.id) AS rn
        FROM public.picking_lineas l2
        JOIN public.ubicaciones u ON u.id = l2.ubicacion_id
        JOIN public.lugares lg ON lg.id = u.lugar_id
        WHERE l2.pedido_id = p_id AND NOT l2.despachada) r
  WHERE l.id = r.id;

  UPDATE public.pedidos_bodega
     SET estado = 'en_picking', picking_por = auth.uid(), picking_por_nombre = public.usuario_actual(), picking_en = now(), preparado_en = NULL
   WHERE id = p_id;

  RETURN jsonb_build_object('id', p_id, 'estado', 'en_picking', 'retomado', false, 'lineas', v_n, 'sin_ubicar', v_sin);
END;
$$;

-- Confirma (o corrige) una línea. Es un SET: confirmar dos veces la misma línea deja lo mismo.
--  p_ub_codigo / p_mat_codigo: lo escaneado. Si vienen, deben coincidir con la línea; si no vienen
--  (digitado sin escáner) la línea queda marcada «manual».
CREATE OR REPLACE FUNCTION public.picking_confirmar_linea(
  p_linea_id    bigint,
  p_cantidad    numeric,
  p_ub_codigo   text DEFAULT NULL,
  p_mat_codigo  text DEFAULT NULL,
  p_motivo      text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l       public.picking_lineas;
  v_p     public.pedidos_bodega;
  v_ubcod text;
  v_matcod text;
  v_en_ub numeric;
  v_estado text;
  v_val   text;
  v_pend  integer;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para preparar pedidos' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO l FROM public.picking_lineas WHERE id = p_linea_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Línea no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = l.pedido_id FOR UPDATE;
  SELECT * INTO l FROM public.picking_lineas WHERE id = p_linea_id;

  IF v_p.estado <> 'en_picking' THEN
    RAISE EXCEPTION 'El pedido % está "%": no se pueden confirmar líneas', v_p.numero, v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_p.picking_por IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Este pedido lo está preparando %', coalesce(v_p.picking_por_nombre, 'otra persona') USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF l.despachada THEN
    RAISE EXCEPTION 'Esa línea ya se despachó' USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad < 0 THEN
    RAISE EXCEPTION 'La cantidad no es válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_cantidad > l.cantidad_sugerida THEN
    RAISE EXCEPTION 'Esta línea es de %; no puedes preparar más', trim_scale(l.cantidad_sugerida) USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT u.codigo INTO v_ubcod FROM public.ubicaciones u WHERE u.id = l.ubicacion_id;
  SELECT m.codigo INTO v_matcod FROM public.materiales m WHERE m.id = l.material_id;
  IF nullif(btrim(coalesce(p_ub_codigo, '')), '') IS NOT NULL AND upper(btrim(p_ub_codigo)) <> upper(v_ubcod) THEN
    RAISE EXCEPTION 'Esa no es la ubicación de la línea (se esperaba %)', v_ubcod USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF nullif(btrim(coalesce(p_mat_codigo, '')), '') IS NOT NULL AND upper(btrim(p_mat_codigo)) <> upper(v_matcod) THEN
    RAISE EXCEPTION 'Ese no es el material de la línea (se esperaba %)', v_matcod USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT coalesce((SELECT s.cantidad FROM public.stock_ubicacion s WHERE s.material_id = l.material_id AND s.ubicacion_id = l.ubicacion_id), 0) INTO v_en_ub;
  IF v_en_ub < p_cantidad THEN
    RAISE EXCEPTION 'En % el sistema tiene % y quieres preparar %', v_ubcod, trim_scale(v_en_ub), trim_scale(p_cantidad)
      USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
  END IF;

  v_estado := CASE WHEN p_cantidad = l.cantidad_sugerida THEN 'preparada' ELSE 'faltante' END;
  v_val := CASE WHEN nullif(btrim(coalesce(p_ub_codigo, '')), '') IS NOT NULL AND nullif(btrim(coalesce(p_mat_codigo, '')), '') IS NOT NULL
                THEN 'escaneo' ELSE 'manual' END;

  UPDATE public.picking_lineas
     SET cantidad_preparada = p_cantidad, estado = v_estado, validacion = v_val,
         motivo_faltante = CASE WHEN v_estado = 'faltante' THEN coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'No había') ELSE NULL END,
         preparada_por = auth.uid(), preparada_por_nombre = public.usuario_actual(), preparada_en = now()
   WHERE id = p_linea_id;

  SELECT count(*) INTO v_pend FROM public.picking_lineas WHERE pedido_id = l.pedido_id AND NOT despachada AND estado = 'pendiente';
  RETURN jsonb_build_object('id', p_linea_id, 'estado', v_estado, 'cantidad_preparada', p_cantidad, 'validacion', v_val, 'pendientes', v_pend);
END;
$$;

-- Termina la preparación: todas las líneas confirmadas. Informa lo que faltó.
CREATE OR REPLACE FUNCTION public.terminar_picking(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p     public.pedidos_bodega;
  v_pend  integer;
  v_falt  jsonb;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para preparar pedidos' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado = 'preparado' AND v_p.picking_por = auth.uid() THEN
    NULL;  -- segunda llamada: responde igual sin cambiar nada
  ELSIF v_p.estado <> 'en_picking' THEN
    RAISE EXCEPTION 'El pedido % está "%"', v_p.numero, v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  ELSIF v_p.picking_por IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Este pedido lo está preparando %', coalesce(v_p.picking_por_nombre, 'otra persona') USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  SELECT count(*) INTO v_pend FROM public.picking_lineas WHERE pedido_id = p_id AND NOT despachada AND estado = 'pendiente';
  IF v_pend > 0 THEN
    RAISE EXCEPTION 'Faltan % línea(s) por confirmar (o marcar como faltante)', v_pend USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  IF v_p.estado = 'en_picking' THEN
    UPDATE public.pedidos_bodega SET estado = 'preparado', preparado_en = now() WHERE id = p_id;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', x.id, 'codigo', x.codigo, 'falta', x.falta) ORDER BY x.id), '[]'::jsonb) INTO v_falt
  FROM (SELECT i.id, i.codigo,
               i.cantidad_reservada - coalesce((SELECT sum(l.cantidad_preparada) FROM public.picking_lineas l
                                                 WHERE l.item_id = i.id AND NOT l.despachada), 0) AS falta
        FROM public.pedidos_bodega_items i WHERE i.pedido_id = p_id AND i.cantidad_reservada > 0) x
  WHERE x.falta > 0;

  RETURN jsonb_build_object('id', p_id, 'estado', 'preparado', 'faltantes', v_falt, 'con_faltante', jsonb_array_length(v_falt) > 0);
END;
$$;

-- Suelta el pedido (lo prepara otra persona, o se rehace): vuelve a «aprobado» con su reserva.
CREATE OR REPLACE FUNCTION public.liberar_picking(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p public.pedidos_bodega;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para preparar pedidos' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado = 'aprobado' THEN
    RETURN jsonb_build_object('id', p_id, 'estado', 'aprobado', 'ya_liberado', true);
  END IF;
  IF v_p.estado NOT IN ('en_picking', 'preparado') THEN
    RAISE EXCEPTION 'El pedido % está "%": no hay nada que liberar', v_p.numero, v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_p.picking_por IS DISTINCT FROM auth.uid() AND NOT public.puede_aprobar_pedido_bodega() THEN
    RAISE EXCEPTION 'Solo quien lo prepara o el Encargado de bodega puede liberarlo' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.picking_lineas WHERE pedido_id = p_id AND NOT despachada;
  UPDATE public.pedidos_bodega
     SET estado = 'aprobado', picking_por = NULL, picking_por_nombre = NULL, picking_en = NULL, preparado_en = NULL
   WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'estado', 'aprobado', 'ya_liberado', false);
END;
$$;

-- 9. Despacho (entrega total o parcial) ──────────────────────────────
--  Crea el vale, descuenta cada línea de SU ubicación y mueve la reserva, todo en una transacción.
--  Con faltantes: p_cerrar = false deja el saldo pendiente (vuelve a «aprobado» con su reserva);
--  p_cerrar = true cierra el pedido con faltante y libera lo que quedaba reservado.
CREATE OR REPLACE FUNCTION public.despachar_pedido_picking(p_id bigint, p_cerrar boolean DEFAULT false)
RETURNS TABLE (o_vale_id bigint, o_numero text, o_estado text, o_completo boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p      public.pedidos_bodega;
  v_items  jsonb;
  v_vale   bigint;
  v_num    text;
  v_saldo  numeric;
  v_resta  numeric;
  v_estado text;
  v_cierra boolean;
BEGIN
  IF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para despachar pedidos' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado <> 'preparado' THEN
    RAISE EXCEPTION 'Este pedido está "%": solo se despacha uno ya preparado (picking terminado)', v_p.estado
      USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_p.picking_por IS DISTINCT FROM auth.uid() AND NOT public.puede_aprobar_pedido_bodega() THEN
    RAISE EXCEPTION 'Solo quien lo preparó o el Encargado de bodega puede despacharlo' USING ERRCODE = '42501';
  END IF;

  -- Lo preparado, por ítem y ubicación
  SELECT jsonb_agg(jsonb_build_object(
           'material_id', x.material_id, 'ubicacion_id', x.ubicacion_id, 'cantidad_entregada', x.cant,
           'codigo', x.codigo, 'descripcion', x.descripcion, 'unidad', x.unidad) ORDER BY x.item_id, x.ubicacion_id)
  INTO v_items
  FROM (SELECT l.item_id, l.material_id, l.ubicacion_id, sum(l.cantidad_preparada) AS cant, min(i.codigo) AS codigo,
               min(i.descripcion) AS descripcion, min(i.unidad) AS unidad
        FROM public.picking_lineas l JOIN public.pedidos_bodega_items i ON i.id = l.item_id
        WHERE l.pedido_id = p_id AND NOT l.despachada AND coalesce(l.cantidad_preparada, 0) > 0
        GROUP BY l.item_id, l.material_id, l.ubicacion_id) x;

  IF v_items IS NULL THEN
    RAISE EXCEPTION 'No se preparó nada: libera el picking o cancela el pedido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  -- La reserva pasa a «despachado» antes de crear el vale (así el vale no choca con su propia reserva).
  UPDATE public.pedidos_bodega_items i
     SET cantidad_despachada = i.cantidad_despachada + p.cant,
         cantidad_reservada  = i.cantidad_reservada - p.cant
  FROM (SELECT l.item_id, sum(l.cantidad_preparada) AS cant FROM public.picking_lineas l
        WHERE l.pedido_id = p_id AND NOT l.despachada AND coalesce(l.cantidad_preparada, 0) > 0 GROUP BY l.item_id) p
  WHERE i.id = p.item_id;

  SELECT c.o_vale_id, c.o_numero INTO v_vale, v_num
  FROM public.crear_vale_despacho(v_items, v_p.proyecto_id, NULL, 'Pedido a bodega ' || v_p.numero, v_p.observaciones, true) c;

  UPDATE public.picking_lineas SET despachada = true WHERE pedido_id = p_id AND NOT despachada;
  INSERT INTO public.pedidos_bodega_vales (vale_id, pedido_id) VALUES (v_vale, p_id);

  SELECT coalesce(sum(i.cantidad_pedida - i.cantidad_despachada), 0), coalesce(sum(i.cantidad_reservada), 0)
    INTO v_saldo, v_resta FROM public.pedidos_bodega_items i WHERE i.pedido_id = p_id;

  v_cierra := (v_saldo = 0) OR p_cerrar OR (v_resta = 0);   -- sin nada reservado ya no hay qué seguir preparando
  IF v_cierra THEN
    UPDATE public.pedidos_bodega_items SET cantidad_reservada = 0 WHERE pedido_id = p_id AND cantidad_reservada <> 0;
    UPDATE public.pedidos_bodega
       SET estado = 'despachado', vale_despacho_id = v_vale, cerrado_con_faltante = (v_saldo > 0),
           picking_por = NULL, picking_por_nombre = NULL, picking_en = NULL
     WHERE id = p_id;
    v_estado := 'despachado';
  ELSE
    UPDATE public.pedidos_bodega
       SET estado = 'aprobado', vale_despacho_id = v_vale,
           picking_por = NULL, picking_por_nombre = NULL, picking_en = NULL, preparado_en = NULL
     WHERE id = p_id;
    v_estado := 'aprobado';
  END IF;

  RETURN QUERY SELECT v_vale, v_num, v_estado, (v_saldo = 0);
END;
$$;

-- Envoltorio del nombre antiguo (el código viejo y los scripts que lo llaman): ahora exige picking.
CREATE OR REPLACE FUNCTION public.despachar_pedido_bodega(p_pedido_id bigint)
RETURNS TABLE (o_vale_id bigint, o_numero text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY SELECT d.o_vale_id, d.o_numero FROM public.despachar_pedido_picking(p_pedido_id, false) d;
END;
$$;

-- 10. El módulo «picking» pasa a activo (si nadie lo cambió a mano) ──
DO $$
BEGIN
  IF to_regclass('public.modulos_estado') IS NOT NULL THEN
    UPDATE public.modulos_estado
       SET estado = 'activo', actualizado_en = now()
     WHERE clave = 'picking' AND estado = 'en_desarrollo' AND actualizado_por IS NULL;
  END IF;
END $$;

-- 11. Permisos de ejecución ──────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.crear_vale_despacho(jsonb,bigint,text,text,text,boolean)',
    'public.aprobar_pedido_bodega(bigint,boolean)',
    'public.reservar_pedido_bodega(bigint,boolean)',
    'public.rechazar_pedido_bodega(bigint,text)',
    'public.cancelar_pedido_bodega(bigint)',
    'public.iniciar_picking(bigint)',
    'public.picking_confirmar_linea(bigint,numeric,text,text,text)',
    'public.terminar_picking(bigint)',
    'public.liberar_picking(bigint)',
    'public.despachar_pedido_picking(bigint,boolean)',
    'public.despachar_pedido_bodega(bigint)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
