-- =====================================================================
--  Stock y folios en la base  (fase 1, bloque 5)
--
--  Problema: 5 rutas movían stock leyendo y actualizando en llamadas separadas
--  (carrera: dos salidas a la vez dejan stock negativo o un movimiento sin
--  descontar) y el campo `usuario` venía del navegador con `|| 'admin'`. Los
--  folios EH-/VD-/SC- se calculaban como «último + 1» en la ruta (dos usuarios
--  a la vez generaban el mismo).
--
--  Solución:
--   · siguiente_folio(prefijo): contador por (prefijo, año) con bloqueo de fila;
--     salta números ya ocupados. Año en hora de Chile.
--   · registrar_movimiento(...): UNA transacción, SELECT ... FOR UPDATE sobre el
--     material, usuario tomado de la sesión (auth.uid()), no del navegador.
--   · crear_vale_despacho / eliminar_vale_despacho / despachar_pedido_bodega /
--     resolver_ajuste_inventario: flujos completos y atómicos.
--   · CHECK de stock, precios y cantidades (tolerantes: si ya hay datos malos
--     solo avisan, no fallan).
--
--  Las funciones son SECURITY INVOKER (salvo siguiente_folio, que escribe una
--  tabla cerrada): respetan el RLS que se agregue después. Errores de negocio:
--  SQLSTATE P0001 con `hint` = 'stock_insuficiente' | 'stock_cambio' | 'estado'
--  | 'no_encontrado' | 'datos'; las rutas lo traducen a 400/404/409.
--
--  ORDEN DE DESPLIEGUE: esta migración PRIMERO, el código nuevo DESPUÉS (el
--  código nuevo llama a estas funciones). El código viejo sigue funcionando con
--  la migración puesta, salvo que intente dejar stock negativo (ahora lo impide).
--
--  Idempotente. No modifica filas existentes (solo agrega la columna
--  vales_despacho.creado_por y siembra contadores).
-- =====================================================================

-- 0. Columna de trazabilidad en vales ────────────────────────────────
ALTER TABLE public.vales_despacho ADD COLUMN IF NOT EXISTS creado_por uuid;

-- 1. Contadores de folio ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.folio_contadores (
  prefijo text    NOT NULL,
  anio    integer NOT NULL,
  ultimo  integer NOT NULL DEFAULT 0 CHECK (ultimo >= 0),
  PRIMARY KEY (prefijo, anio)
);
ALTER TABLE public.folio_contadores ENABLE ROW LEVEL SECURITY;      -- sin políticas: solo funciones definer / service_role
REVOKE ALL ON public.folio_contadores FROM anon, authenticated;

-- Siembra con el máximo actual del año en curso (hora de Chile).
DO $$
DECLARE
  r      record;
  v_anio integer := extract(year FROM (now() AT TIME ZONE 'America/Santiago'))::integer;
  v_max  integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('EH', 'entregas_herramientas'),
      ('VD', 'vales_despacho'),
      ('SC', 'solicitudes_compra')
    ) AS t(prefijo, tabla)
  LOOP
    IF to_regclass('public.' || r.tabla) IS NULL THEN CONTINUE; END IF;
    EXECUTE format(
      'SELECT coalesce(max(substring(numero FROM %L)::integer), 0) FROM public.%I WHERE numero ~ %L',
      '^' || r.prefijo || '-' || v_anio || '-([0-9]+)$',
      r.tabla,
      '^' || r.prefijo || '-' || v_anio || '-[0-9]+$'
    ) INTO v_max;
    INSERT INTO public.folio_contadores (prefijo, anio, ultimo) VALUES (r.prefijo, v_anio, v_max)
    ON CONFLICT (prefijo, anio) DO UPDATE SET ultimo = greatest(folio_contadores.ultimo, EXCLUDED.ultimo);
  END LOOP;
END $$;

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
  IF p_prefijo IS NULL OR p_prefijo NOT IN ('EH', 'VD', 'SC') THEN
    RAISE EXCEPTION 'Prefijo de folio no válido: %', p_prefijo USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.folio_contadores (prefijo, anio, ultimo) VALUES (p_prefijo, v_anio, 0)
  ON CONFLICT (prefijo, anio) DO NOTHING;

  -- Bloquea la fila del contador hasta el fin de la transacción: dos llamadas
  -- a la vez se ponen en fila y reciben números distintos.
  SELECT c.ultimo INTO v_ultimo
  FROM public.folio_contadores c
  WHERE c.prefijo = p_prefijo AND c.anio = v_anio
  FOR UPDATE;

  LOOP
    v_ultimo := v_ultimo + 1;
    v_folio  := p_prefijo || '-' || v_anio || '-' || lpad(v_ultimo::text, 3, '0');
    v_ocupado := CASE p_prefijo
      WHEN 'EH' THEN EXISTS (SELECT 1 FROM public.entregas_herramientas WHERE numero = v_folio)
      WHEN 'VD' THEN EXISTS (SELECT 1 FROM public.vales_despacho        WHERE numero = v_folio)
      ELSE           EXISTS (SELECT 1 FROM public.solicitudes_compra    WHERE numero = v_folio)
    END;
    EXIT WHEN NOT v_ocupado;   -- salta los que alguien ya ocupó a mano
  END LOOP;

  UPDATE public.folio_contadores SET ultimo = v_ultimo WHERE prefijo = p_prefijo AND anio = v_anio;
  RETURN v_folio;
END;
$$;

-- 2. Nombre del usuario de la sesión ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.usuario_actual()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT nombre_completo FROM public.perfiles WHERE id = auth.uid()), 'sistema');
$$;

-- 3. Movimiento de stock, atómico ────────────────────────────────────
--  p_cantidad: entrada/devolucion/salida = cantidad movida; ajuste = NUEVO stock total.
--  p_stock_esperado: si viene, el movimiento se rechaza (hint 'stock_cambio') cuando el
--  stock actual es otro (lo usa la aprobación de ajustes).
--  p_permitir_inactivo / p_precio: para reversiones de vales de materiales ya dados de baja.
CREATE OR REPLACE FUNCTION public.registrar_movimiento(
  p_material_id       bigint,
  p_tipo              text,
  p_cantidad          numeric,
  p_proyecto_id       bigint  DEFAULT NULL,
  p_motivo            text    DEFAULT NULL,
  p_notas             text    DEFAULT NULL,
  p_stock_esperado    numeric DEFAULT NULL,
  p_permitir_inactivo boolean DEFAULT false,
  p_precio            numeric DEFAULT NULL
)
RETURNS TABLE (o_movimiento_id bigint, o_stock_antes numeric, o_stock_despues numeric)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stock  numeric;
  v_precio numeric;
  v_nuevo  numeric;
  v_real   numeric;
  v_id     bigint;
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

  INSERT INTO public.movimientos
    (material_id, tipo, cantidad, stock_antes, stock_despues, proyecto_id, usuario, motivo, precio_unit, notas)
  VALUES
    (p_material_id, p_tipo, v_real, v_stock, v_nuevo, p_proyecto_id, public.usuario_actual(), p_motivo,
     coalesce(p_precio, v_precio), p_notas)
  RETURNING id INTO v_id;

  UPDATE public.materiales SET stock_actual = v_nuevo WHERE id = p_material_id;

  RETURN QUERY SELECT v_id, v_stock, v_nuevo;
END;
$$;

-- 4. Vale de despacho (salida de varios materiales), atómico ─────────
--  p_items: [{material_id, cantidad_entregada, codigo?, descripcion?, unidad?}, ...]
--  p_solicitado_por: texto libre del formulario («Solicitado por»); si viene vacío se usa la
--  sesión. El usuario real que registra queda en vales_despacho.creado_por y en movimientos.usuario.
CREATE OR REPLACE FUNCTION public.crear_vale_despacho(
  p_items           jsonb,
  p_proyecto_id     bigint DEFAULT NULL,
  p_solicitado_por  text   DEFAULT NULL,
  p_motivo          text   DEFAULT NULL,
  p_observaciones   text   DEFAULT NULL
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
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Sin ítems' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  -- Cantidades válidas
  FOR v_e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_cant := (v_e ->> 'cantidad_entregada')::numeric;
    IF v_cant IS NULL OR v_cant <= 0 THEN
      RAISE EXCEPTION 'Cada ítem necesita una cantidad mayor que cero' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  END LOOP;

  -- Bloquea los materiales en orden de id (evita deadlocks entre vales a la vez)
  -- y valida el stock sumando los ítems repetidos del mismo material.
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
    ELSIF v_m.stock_actual < v_g.total THEN
      v_errores := v_errores || format('%s: disponible %s, solicitado %s', v_m.codigo, trim_scale(v_m.stock_actual), trim_scale(v_g.total));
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
    SELECT m.codigo, m.descripcion, m.unidad, m.precio_unitario INTO v_m FROM public.materiales m WHERE m.id = v_mid;

    INSERT INTO public.vales_despacho_items (vale_id, material_id, codigo, descripcion, unidad, cantidad_entregada, precio_unit)
    VALUES (v_vale, v_mid,
            coalesce(nullif(v_e ->> 'codigo', ''), v_m.codigo),
            coalesce(nullif(v_e ->> 'descripcion', ''), v_m.descripcion),
            coalesce(nullif(v_e ->> 'unidad', ''), v_m.unidad, 'UN'),
            v_cant, v_m.precio_unitario);

    PERFORM public.registrar_movimiento(v_mid, 'salida', v_cant, p_proyecto_id,
                                        coalesce(p_motivo, 'Vale ' || v_numero),
                                        'Vale de despacho ' || v_numero);
  END LOOP;

  RETURN QUERY SELECT v_vale, v_numero;
END;
$$;

-- 5. Eliminar un vale devolviendo el stock, atómico ──────────────────
CREATE OR REPLACE FUNCTION public.eliminar_vale_despacho(p_vale_id bigint)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_numero text;
  v_i      record;
  v_n      integer := 0;
BEGIN
  SELECT v.numero INTO v_numero FROM public.vales_despacho v WHERE v.id = p_vale_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vale no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;

  FOR v_i IN
    SELECT material_id, cantidad_entregada, precio_unit
    FROM public.vales_despacho_items WHERE vale_id = p_vale_id
    ORDER BY material_id, id
  LOOP
    PERFORM public.registrar_movimiento(
      v_i.material_id, 'devolucion', v_i.cantidad_entregada, NULL,
      'Reversión por eliminación de vale ' || v_numero,
      'Vale ' || v_numero || ' eliminado — stock restituido',
      NULL, true, v_i.precio_unit);
    v_n := v_n + 1;
  END LOOP;

  DELETE FROM public.vales_despacho WHERE id = p_vale_id;
  RETURN v_n;
END;
$$;

-- 6. Despachar un pedido a bodega, atómico ───────────────────────────
CREATE OR REPLACE FUNCTION public.despachar_pedido_bodega(p_pedido_id bigint)
RETURNS TABLE (o_vale_id bigint, o_numero text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p     record;
  v_items jsonb;
  v_vale  bigint;
  v_num   text;
BEGIN
  SELECT * INTO v_p FROM public.pedidos_bodega WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;
  IF v_p.estado <> 'aprobado' THEN
    RAISE EXCEPTION 'Este pedido está "%" — solo se puede despachar uno aprobado.', v_p.estado
      USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
           'material_id', i.material_id, 'cantidad_entregada', i.cantidad_pedida,
           'codigo', i.codigo, 'descripcion', i.descripcion, 'unidad', i.unidad) ORDER BY i.id)
  INTO v_items
  FROM public.pedidos_bodega_items i WHERE i.pedido_id = p_pedido_id;

  IF v_items IS NULL THEN
    RAISE EXCEPTION 'El pedido no tiene ítems' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT c.o_vale_id, c.o_numero INTO v_vale, v_num
  FROM public.crear_vale_despacho(v_items, v_p.proyecto_id, NULL, 'Pedido a bodega ' || v_p.numero, v_p.observaciones) c;

  UPDATE public.pedidos_bodega SET estado = 'despachado', vale_despacho_id = v_vale WHERE id = p_pedido_id;

  RETURN QUERY SELECT v_vale, v_num;
END;
$$;

-- 7. Aprobar o rechazar un ajuste de inventario, atómico ─────────────
--  Se rechaza con hint 'stock_cambio' si el stock ya no es el que había al pedir el ajuste
--  (stock_actual_sistema). El permiso de «quién puede aprobar» lo valida la ruta.
CREATE OR REPLACE FUNCTION public.resolver_ajuste_inventario(p_id bigint, p_estado text)
RETURNS public.solicitudes_ajuste_inventario
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s   public.solicitudes_ajuste_inventario;
  v_mov bigint;
BEGIN
  IF p_estado IS NULL OR p_estado NOT IN ('aprobado', 'rechazado') THEN
    RAISE EXCEPTION 'estado debe ser "aprobado" o "rechazado"' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT * INTO v_s FROM public.solicitudes_ajuste_inventario WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;
  IF v_s.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'Esta solicitud ya fue %', v_s.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  IF p_estado = 'aprobado' THEN
    SELECT r.o_movimiento_id INTO v_mov
    FROM public.registrar_movimiento(
      v_s.material_id, 'ajuste', v_s.cantidad_reportada, NULL,
      format('Ajuste aprobado (%s): %s', v_s.numero, v_s.motivo), v_s.observaciones,
      v_s.stock_actual_sistema) r;
  END IF;

  UPDATE public.solicitudes_ajuste_inventario
     SET estado = p_estado,
         aprobado_por = auth.uid(),
         aprobado_por_nombre = public.usuario_actual(),
         aprobado_en = now(),
         movimiento_id = v_mov
   WHERE id = p_id
  RETURNING * INTO v_s;

  RETURN v_s;
END;
$$;

-- 8. Permisos de ejecución: solo usuarios con sesión (y service_role) ─
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.siguiente_folio(text)',
    'public.usuario_actual()',
    'public.registrar_movimiento(bigint,text,numeric,bigint,text,text,numeric,boolean,numeric)',
    'public.crear_vale_despacho(jsonb,bigint,text,text,text)',
    'public.eliminar_vale_despacho(bigint)',
    'public.despachar_pedido_bodega(bigint)',
    'public.resolver_ajuste_inventario(bigint,text)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- 9. Integridad tolerante: CHECK de stock, precios y cantidades ──────
--  Cada restricción va en su propio bloque: si ya hay datos que la incumplen, avisa
--  (NOTICE) y sigue, en vez de abortar toda la migración.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
      ('materiales',             'chk_materiales_stock_no_negativo',     'stock_actual >= 0'),
      ('materiales',             'chk_materiales_stock_min_no_negativo', 'stock_minimo >= 0'),
      ('materiales',             'chk_materiales_precio_no_negativo',    'precio_unitario >= 0'),
      ('movimientos',            'chk_movimientos_cantidad_no_negativa', 'cantidad >= 0'),
      ('movimientos',            'chk_movimientos_stock_despues_no_neg', 'stock_despues >= 0'),
      ('solicitudes_compra_items','chk_sol_items_cantidad_positiva',     'cantidad_pedida > 0'),
      ('solicitudes_compra_items','chk_sol_items_precio_no_negativo',    'precio_unitario >= 0'),
      ('pedidos_bodega_items',   'chk_pedidos_items_cantidad_positiva',  'cantidad_pedida > 0'),
      ('vales_despacho_items',   'chk_vales_items_cantidad_positiva',    'cantidad_entregada > 0')
    ) AS t(tabla, nombre, expr)
  LOOP
    BEGIN
      IF to_regclass('public.' || c.tabla) IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM pg_constraint
                         WHERE conname = c.nombre AND conrelid = to_regclass('public.' || c.tabla)) THEN
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s)', c.tabla, c.nombre, c.expr);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'No se agregó % en %: %', c.nombre, c.tabla, SQLERRM;
    END;
  END LOOP;

  -- UNIQUE de folios (por si alguna base no lo tiene)
  FOR c IN SELECT * FROM (VALUES
      ('entregas_herramientas', 'uq_entregas_herramientas_numero'),
      ('vales_despacho',        'uq_vales_despacho_numero_folio'),
      ('solicitudes_compra',    'uq_solicitudes_compra_numero_folio')
    ) AS t(tabla, nombre)
  LOOP
    BEGIN
      IF to_regclass('public.' || c.tabla) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM pg_constraint k
           WHERE k.conrelid = to_regclass('public.' || c.tabla) AND k.contype = 'u'
             AND k.conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = to_regclass('public.' || c.tabla) AND attname = 'numero')]
         ) THEN
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I UNIQUE (numero)', c.tabla, c.nombre);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'No se agregó UNIQUE en %: %', c.tabla, SQLERRM;
    END;
  END LOOP;
END $$;
