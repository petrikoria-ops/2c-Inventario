-- =====================================================================
--  Stock por ubicación  (uso real de bodega, fase 2: base del inventariado)
--
--  Hasta hoy el stock era un solo número por material (materiales.stock_actual). Para contar
--  por estante y, más adelante, elegir de dónde sale cada salida, hace falta saber CUÁNTO HAY
--  EN CADA UBICACIÓN. Esta migración agrega:
--
--   · ubicaciones.es_sistema + la ubicación «SIN-UBICAR» (en Bodega): todo el stock que ya existe
--     parte ahí y se va ubicando al contar. No se puede desactivar ni se puede crear a mano.
--   · stock_ubicacion(material, ubicación, cantidad >= 0): INVARIANTE: la suma por material es
--     igual a materiales.stock_actual. Nadie la escribe directo (sin permisos de escritura): solo
--     registrar_movimiento() y mover_entre_ubicaciones().
--   · registrar_movimiento() con un parámetro nuevo p_ubicacion_id (opcional):
--        entrada/devolución → suma en la ubicación dada (o en SIN-UBICAR);
--        salida             → descuenta de la ubicación dada (debe tener suficiente) o, si no se
--                             indica, primero de SIN-UBICAR y luego de las demás (compatibilidad:
--                             vales, despachos y entregas actuales siguen funcionando igual);
--        ajuste             → la diferencia se aplica en la ubicación dada (o, sin ella, suma en
--                             SIN-UBICAR / descuenta en el mismo orden de la salida).
--     Si el material tiene stock_actual distinto de la suma por ubicación (stock escrito a mano
--     en SQL), se cuadra contra SIN-UBICAR antes de mover.
--   · mover_entre_ubicaciones(): cambia stock de una ubicación a otra SIN alterar el total.
--     Queda registrado en movimientos_ubicacion.
--   · v_stock_descuadre: materiales donde la suma por ubicación ≠ stock_actual (diagnóstico).
--
--  ORDEN DE DESPLIEGUE: esta migración ANTES del código de conteo. El código anterior sigue
--  funcionando con la migración puesta (la firma nueva solo agrega un parámetro con valor por
--  defecto). Se elimina la firma vieja de 9 parámetros para que no haya funciones ambiguas.
--  Idempotente.
-- =====================================================================

-- 1. Ubicación de sistema ────────────────────────────────────────────
ALTER TABLE public.ubicaciones ADD COLUMN IF NOT EXISTS es_sistema boolean NOT NULL DEFAULT false;

INSERT INTO public.ubicaciones (lugar_id, codigo, nombre, es_sistema)
SELECT l.id, 'SIN-UBICAR', 'Sin ubicar (stock aún no ubicado en un estante)', true
FROM public.lugares l
WHERE l.nombre = 'Bodega'
ON CONFLICT (codigo) DO NOTHING;

-- La de sistema ni se desactiva ni deja de serlo ni cambia de lugar. Y nadie puede marcar otra como de sistema.
CREATE OR REPLACE FUNCTION public.ubicaciones_proteger_sistema()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.es_sistema AND (NEW.es_sistema IS DISTINCT FROM true OR NEW.activo IS DISTINCT FROM true
                           OR NEW.lugar_id IS DISTINCT FROM OLD.lugar_id) THEN
      RAISE EXCEPTION 'La ubicación SIN-UBICAR es del sistema: no se puede desactivar ni modificar.'
        USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF NOT OLD.es_sistema AND NEW.es_sistema THEN
      RAISE EXCEPTION 'No se puede marcar una ubicación como del sistema.' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    -- Solo la crea esta migración (corre como dueño de la base). Con sesión de usuario no.
    IF NEW.es_sistema AND auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'No se puede crear una ubicación del sistema.' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ubicaciones_proteger_sistema() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ubicaciones_proteger_sistema ON public.ubicaciones;
CREATE TRIGGER ubicaciones_proteger_sistema
  BEFORE INSERT OR UPDATE ON public.ubicaciones
  FOR EACH ROW EXECUTE FUNCTION public.ubicaciones_proteger_sistema();

CREATE OR REPLACE FUNCTION public.ubicacion_sin_ubicar()
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT id FROM public.ubicaciones WHERE es_sistema AND codigo = 'SIN-UBICAR';
$$;

REVOKE EXECUTE ON FUNCTION public.ubicacion_sin_ubicar() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.ubicacion_sin_ubicar() TO authenticated, service_role;

-- 2. Stock por ubicación ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.stock_ubicacion (
  material_id    bigint NOT NULL REFERENCES public.materiales(id),
  ubicacion_id   bigint NOT NULL REFERENCES public.ubicaciones(id),
  cantidad       numeric NOT NULL DEFAULT 0 CHECK (cantidad >= 0),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, ubicacion_id)
);

CREATE INDEX IF NOT EXISTS idx_stock_ubicacion_ubicacion ON public.stock_ubicacion (ubicacion_id);

ALTER TABLE public.stock_ubicacion ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "stock_ubicacion_leer" ON public.stock_ubicacion;
CREATE POLICY "stock_ubicacion_leer" ON public.stock_ubicacion FOR SELECT TO authenticated USING (true);

-- Solo lectura para usuarios: se escribe únicamente desde las funciones de movimiento.
REVOKE ALL ON public.stock_ubicacion FROM anon, authenticated;
GRANT SELECT ON public.stock_ubicacion TO authenticated;

-- Siembra: todo el stock que ya existe parte en SIN-UBICAR (solo materiales que aún no tienen filas).
INSERT INTO public.stock_ubicacion (material_id, ubicacion_id, cantidad)
SELECT m.id, public.ubicacion_sin_ubicar(), m.stock_actual
FROM public.materiales m
WHERE m.stock_actual > 0
  AND public.ubicacion_sin_ubicar() IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.stock_ubicacion s WHERE s.material_id = m.id);

-- 3. Cambios de ubicación (sin cambiar el total) ─────────────────────
CREATE TABLE IF NOT EXISTS public.movimientos_ubicacion (
  id           bigserial PRIMARY KEY,
  material_id  bigint NOT NULL REFERENCES public.materiales(id),
  desde_id     bigint NOT NULL REFERENCES public.ubicaciones(id),
  hasta_id     bigint NOT NULL REFERENCES public.ubicaciones(id),
  cantidad     numeric NOT NULL CHECK (cantidad > 0),
  motivo       text,
  usuario      text,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  CHECK (desde_id <> hasta_id)
);

CREATE INDEX IF NOT EXISTS idx_mov_ubicacion_material ON public.movimientos_ubicacion (material_id, creado_en DESC);

ALTER TABLE public.movimientos_ubicacion ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "movimientos_ubicacion_leer" ON public.movimientos_ubicacion;
CREATE POLICY "movimientos_ubicacion_leer" ON public.movimientos_ubicacion FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.movimientos_ubicacion FROM anon, authenticated;
GRANT SELECT ON public.movimientos_ubicacion TO authenticated;
-- La secuencia la usa solo el dueño (funciones SECURITY DEFINER): sin permisos para usuarios.

-- 4. Escritura de stock por ubicación (solo desde las funciones de movimiento) ──
--  SECURITY DEFINER para poder escribir aunque el usuario no tenga permiso sobre la tabla; por eso
--  verifica quién la llama: la pila de llamadas (PG_CONTEXT) debe pasar por registrar_movimiento()
--  o mover_entre_ubicaciones(). Desde un SELECT/RPC directo falla.
CREATE OR REPLACE FUNCTION public._aplicar_stock_ubicacion(p_material_id bigint, p_ubicacion_id bigint, p_delta numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx   text;
  v_nueva numeric;
BEGIN
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF position('registrar_movimiento(' IN v_ctx) = 0 AND position('mover_entre_ubicaciones(' IN v_ctx) = 0 THEN
    RAISE EXCEPTION 'El stock por ubicación solo se modifica con registrar_movimiento' USING ERRCODE = '42501';
  END IF;
  IF p_delta IS NULL OR p_delta = 0 THEN RETURN; END IF;

  -- El material siempre se bloquea antes (lo hacen las funciones que llaman); aquí por seguridad.
  PERFORM 1 FROM public.materiales WHERE id = p_material_id FOR UPDATE;

  INSERT INTO public.stock_ubicacion AS s (material_id, ubicacion_id, cantidad)
  VALUES (p_material_id, p_ubicacion_id, 0)
  ON CONFLICT (material_id, ubicacion_id) DO NOTHING;

  UPDATE public.stock_ubicacion
     SET cantidad = cantidad + p_delta, actualizado_en = now()
   WHERE material_id = p_material_id AND ubicacion_id = p_ubicacion_id
  RETURNING cantidad INTO v_nueva;

  IF v_nueva < 0 THEN
    RAISE EXCEPTION 'La ubicación no tiene suficiente stock de este material' USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._aplicar_stock_ubicacion(bigint, bigint, numeric) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public._aplicar_stock_ubicacion(bigint, bigint, numeric) TO authenticated, service_role;

-- Descuenta `p_cantidad` repartiéndolo: primero SIN-UBICAR, luego las demás (más cantidad primero).
CREATE OR REPLACE FUNCTION public._descontar_stock_ubicacion(p_material_id bigint, p_cantidad numeric)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  r       record;
  v_resto numeric := p_cantidad;
  v_toma  numeric;
BEGIN
  FOR r IN
    SELECT s.ubicacion_id, s.cantidad
    FROM public.stock_ubicacion s
    JOIN public.ubicaciones u ON u.id = s.ubicacion_id
    WHERE s.material_id = p_material_id AND s.cantidad > 0
    ORDER BY u.es_sistema DESC, s.cantidad DESC, s.ubicacion_id
  LOOP
    EXIT WHEN v_resto <= 0;
    v_toma := least(r.cantidad, v_resto);
    PERFORM public._aplicar_stock_ubicacion(p_material_id, r.ubicacion_id, -v_toma);
    v_resto := v_resto - v_toma;
  END LOOP;
  IF v_resto > 0 THEN
    RAISE EXCEPTION 'Stock insuficiente por ubicación (faltan %)', trim_scale(v_resto)
      USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._descontar_stock_ubicacion(bigint, numeric) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public._descontar_stock_ubicacion(bigint, numeric) TO authenticated, service_role;

-- 5. registrar_movimiento con ubicación ──────────────────────────────
--  Misma regla de siempre (una transacción, bloqueo del material, historial en movimientos) más el
--  reparto por ubicación. p_cantidad: entrada/devolucion/salida = cantidad movida; ajuste = NUEVO
--  stock total del material (no de la ubicación).
DROP FUNCTION IF EXISTS public.registrar_movimiento(bigint, text, numeric, bigint, text, text, numeric, boolean, numeric);

CREATE OR REPLACE FUNCTION public.registrar_movimiento(
  p_material_id       bigint,
  p_tipo              text,
  p_cantidad          numeric,
  p_proyecto_id       bigint  DEFAULT NULL,
  p_motivo            text    DEFAULT NULL,
  p_notas             text    DEFAULT NULL,
  p_stock_esperado    numeric DEFAULT NULL,
  p_permitir_inactivo boolean DEFAULT false,
  p_precio            numeric DEFAULT NULL,
  p_ubicacion_id      bigint  DEFAULT NULL
)
RETURNS TABLE (o_movimiento_id bigint, o_stock_antes numeric, o_stock_despues numeric)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stock   numeric;
  v_precio  numeric;
  v_nuevo   numeric;
  v_real    numeric;
  v_id      bigint;
  v_suma    numeric;
  v_sin     bigint := public.ubicacion_sin_ubicar();
  v_ub_act  boolean;
  v_ub_cod  text;
  v_en_ub   numeric;
  v_delta   numeric;
BEGIN
  IF p_cantidad IS NULL THEN
    RAISE EXCEPTION 'Falta la cantidad' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('entrada', 'salida', 'ajuste', 'devolucion') THEN
    RAISE EXCEPTION 'Tipo de movimiento inválido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT m.stock_actual, m.precio_unitario INTO v_stock, v_precio
  FROM public.materiales m
  WHERE m.id = p_material_id AND (m.activo OR p_permitir_inactivo)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Material no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;

  IF p_stock_esperado IS NOT NULL AND v_stock IS DISTINCT FROM p_stock_esperado THEN
    RAISE EXCEPTION 'El stock cambió desde que se pidió el ajuste (entonces %, ahora %). Pide el ajuste de nuevo.',
      trim_scale(p_stock_esperado), trim_scale(v_stock)
      USING ERRCODE = 'P0001', HINT = 'stock_cambio';
  END IF;

  IF p_ubicacion_id IS NOT NULL THEN
    SELECT u.activo, u.codigo INTO v_ub_act, v_ub_cod FROM public.ubicaciones u WHERE u.id = p_ubicacion_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ubicación no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
    END IF;
    IF NOT v_ub_act AND p_tipo IN ('entrada', 'devolucion') THEN
      RAISE EXCEPTION 'La ubicación % está desactivada: no se puede ingresar stock ahí', v_ub_cod
        USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  END IF;

  -- Cuadra la suma por ubicación con el stock total (solo si alguien escribió stock a mano en SQL).
  SELECT coalesce(sum(s.cantidad), 0) INTO v_suma FROM public.stock_ubicacion s WHERE s.material_id = p_material_id;
  IF v_suma < v_stock THEN
    PERFORM public._aplicar_stock_ubicacion(p_material_id, v_sin, v_stock - v_suma);
  ELSIF v_suma > v_stock THEN
    PERFORM public._descontar_stock_ubicacion(p_material_id, v_suma - v_stock);
  END IF;

  IF p_tipo = 'ajuste' THEN
    IF p_cantidad < 0 THEN
      RAISE EXCEPTION 'El stock no puede ser negativo' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    v_nuevo := p_cantidad;
    v_real  := abs(v_nuevo - v_stock);
  ELSE
    IF abs(p_cantidad) = 0 THEN
      RAISE EXCEPTION 'La cantidad debe ser mayor que cero' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    v_real := abs(p_cantidad);
    IF p_tipo = 'salida' THEN
      v_nuevo := v_stock - v_real;
      IF v_nuevo < 0 THEN
        RAISE EXCEPTION 'Stock insuficiente (disponible %, solicitado %)', trim_scale(v_stock), trim_scale(v_real)
          USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
      END IF;
    ELSE
      v_nuevo := v_stock + v_real;
    END IF;
  END IF;

  -- Reparto por ubicación
  v_delta := v_nuevo - v_stock;
  IF v_delta > 0 THEN
    PERFORM public._aplicar_stock_ubicacion(p_material_id, coalesce(p_ubicacion_id, v_sin), v_delta);
  ELSIF v_delta < 0 THEN
    IF p_ubicacion_id IS NOT NULL THEN
      SELECT coalesce((SELECT s.cantidad FROM public.stock_ubicacion s
                       WHERE s.material_id = p_material_id AND s.ubicacion_id = p_ubicacion_id), 0) INTO v_en_ub;
      IF v_en_ub < -v_delta THEN
        RAISE EXCEPTION 'En la ubicación % hay % y se piden % (stock total del material: %)',
          v_ub_cod, trim_scale(v_en_ub), trim_scale(-v_delta), trim_scale(v_stock)
          USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
      END IF;
      PERFORM public._aplicar_stock_ubicacion(p_material_id, p_ubicacion_id, v_delta);
    ELSE
      PERFORM public._descontar_stock_ubicacion(p_material_id, -v_delta);
    END IF;
  END IF;

  INSERT INTO public.movimientos
    (material_id, tipo, cantidad, stock_antes, stock_despues, proyecto_id, usuario, motivo, precio_unit, notas)
  VALUES
    (p_material_id, p_tipo, v_real, v_stock, v_nuevo, p_proyecto_id, public.usuario_actual(), p_motivo,
     coalesce(p_precio, v_precio),
     CASE WHEN p_ubicacion_id IS NOT NULL AND p_ubicacion_id IS DISTINCT FROM v_sin
          THEN nullif(btrim(coalesce(p_notas, '') || ' [ubicación ' || v_ub_cod || ']'), '')
          ELSE p_notas END)
  RETURNING id INTO v_id;

  UPDATE public.materiales SET stock_actual = v_nuevo WHERE id = p_material_id;

  RETURN QUERY SELECT v_id, v_stock, v_nuevo;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.registrar_movimiento(bigint, text, numeric, bigint, text, text, numeric, boolean, numeric, bigint) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.registrar_movimiento(bigint, text, numeric, bigint, text, text, numeric, boolean, numeric, bigint) TO authenticated, service_role;

-- 6. Quién puede cambiar stock de ubicación ──────────────────────────
--  Personal de bodega y taller (cualquier nivel), Gerencia y Administrador de software.
CREATE OR REPLACE FUNCTION public.puede_mover_stock()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = auth.uid() AND p.activo
      AND (p.nivel_acceso IN ('admin_software', 'master') OR p.departamento IN ('bodega', 'taller'))
  );
$$;

REVOKE EXECUTE ON FUNCTION public.puede_mover_stock() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.puede_mover_stock() TO authenticated, service_role;

-- 7. Mover stock entre ubicaciones (no cambia el total) ──────────────
--  p_sin_permiso: solo lo usa cerrar_conteo (que ya validó que quien cierra es jefe de bodega o Gerencia).
CREATE OR REPLACE FUNCTION public.mover_entre_ubicaciones(
  p_material_id bigint,
  p_desde_id    bigint,
  p_hasta_id    bigint,
  p_cantidad    numeric,
  p_motivo      text DEFAULT NULL,
  p_sin_permiso boolean DEFAULT false
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id   bigint;
  v_hay  numeric;
  v_act  boolean;
  v_cod  text;
  v_ctx  text;
BEGIN
  IF p_sin_permiso THEN
    -- Solo desde otra función de este módulo (cerrar_conteo): nunca por RPC directo.
    GET DIAGNOSTICS v_ctx = PG_CONTEXT;
    IF position('cerrar_conteo(' IN v_ctx) = 0 THEN
      RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.puede_mover_stock() THEN
    RAISE EXCEPTION 'No tienes permiso para mover stock entre ubicaciones' USING ERRCODE = '42501';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RAISE EXCEPTION 'La cantidad debe ser mayor que cero' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_desde_id IS NULL OR p_hasta_id IS NULL OR p_desde_id = p_hasta_id THEN
    RAISE EXCEPTION 'Elige dos ubicaciones distintas' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  PERFORM 1 FROM public.materiales WHERE id = p_material_id AND activo FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Material no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;

  SELECT u.activo, u.codigo INTO v_act, v_cod FROM public.ubicaciones u WHERE u.id = p_hasta_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ubicación de destino no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;
  IF NOT v_act THEN
    RAISE EXCEPTION 'La ubicación % está desactivada', v_cod USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  PERFORM 1 FROM public.ubicaciones WHERE id = p_desde_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ubicación de origen no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;

  SELECT coalesce((SELECT s.cantidad FROM public.stock_ubicacion s
                   WHERE s.material_id = p_material_id AND s.ubicacion_id = p_desde_id), 0) INTO v_hay;
  IF v_hay < p_cantidad THEN
    RAISE EXCEPTION 'En la ubicación de origen hay % y se quieren mover %', trim_scale(v_hay), trim_scale(p_cantidad)
      USING ERRCODE = 'P0001', HINT = 'stock_insuficiente';
  END IF;

  PERFORM public._aplicar_stock_ubicacion(p_material_id, p_desde_id, -p_cantidad);
  PERFORM public._aplicar_stock_ubicacion(p_material_id, p_hasta_id,  p_cantidad);

  INSERT INTO public.movimientos_ubicacion (material_id, desde_id, hasta_id, cantidad, motivo, usuario)
  VALUES (p_material_id, p_desde_id, p_hasta_id, p_cantidad, p_motivo, public.usuario_actual())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mover_entre_ubicaciones(bigint, bigint, bigint, numeric, text, boolean) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.mover_entre_ubicaciones(bigint, bigint, bigint, numeric, text, boolean) TO authenticated, service_role;

-- 8. Diagnóstico ─────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.v_stock_descuadre
WITH (security_invoker = true) AS
SELECT m.id AS material_id, m.codigo, m.stock_actual,
       coalesce(s.suma, 0) AS suma_ubicaciones
FROM public.materiales m
LEFT JOIN (SELECT material_id, sum(cantidad) AS suma FROM public.stock_ubicacion GROUP BY material_id) s ON s.material_id = m.id
WHERE m.stock_actual IS DISTINCT FROM coalesce(s.suma, 0);

REVOKE ALL ON public.v_stock_descuadre FROM anon, authenticated;
GRANT SELECT ON public.v_stock_descuadre TO authenticated;
