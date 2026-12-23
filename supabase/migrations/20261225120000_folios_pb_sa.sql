-- =====================================================================
--  Folios PB (pedidos a bodega) y SA (solicitudes de ajuste) en la base
--
--  Problema: las rutas calculaban PB-AAAA-NNN y SA-AAAA-NNN como «cantidad de filas del
--  año + 1»: dos personas a la vez (o una fila borrada) generaban el mismo número.
--  Solución: se amplía siguiente_folio() (la misma de EH/VD/SC: contador por prefijo y año con
--  bloqueo de fila, que además salta los números ya ocupados) a los prefijos PB y SA, y se
--  siembra cada contador con el máximo actual del año en curso (hora de Chile).
--
--  ORDEN DE DESPLIEGUE: esta migración PRIMERO, el código nuevo DESPUÉS (el código nuevo pide
--  folios PB/SA y con la función vieja respondería «prefijo no válido»). El código viejo sigue
--  funcionando con la migración puesta.
--  Idempotente. No modifica filas existentes.
-- =====================================================================

DO $$
DECLARE
  r      record;
  v_anio integer := extract(year FROM (now() AT TIME ZONE 'America/Santiago'))::integer;
  v_max  integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('PB', 'pedidos_bodega'),
      ('SA', 'solicitudes_ajuste_inventario')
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
  IF p_prefijo IS NULL OR p_prefijo NOT IN ('EH', 'VD', 'SC', 'PB', 'SA') THEN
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
      WHEN 'EH' THEN EXISTS (SELECT 1 FROM public.entregas_herramientas          WHERE numero = v_folio)
      WHEN 'VD' THEN EXISTS (SELECT 1 FROM public.vales_despacho                 WHERE numero = v_folio)
      WHEN 'SC' THEN EXISTS (SELECT 1 FROM public.solicitudes_compra             WHERE numero = v_folio)
      WHEN 'PB' THEN EXISTS (SELECT 1 FROM public.pedidos_bodega                 WHERE numero = v_folio)
      ELSE           EXISTS (SELECT 1 FROM public.solicitudes_ajuste_inventario  WHERE numero = v_folio)
    END;
    EXIT WHEN NOT v_ocupado;   -- salta los que alguien ya ocupó a mano
  END LOOP;

  UPDATE public.folio_contadores SET ultimo = v_ultimo WHERE prefijo = p_prefijo AND anio = v_anio;
  RETURN v_folio;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.siguiente_folio(text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.siguiente_folio(text) TO authenticated, service_role;
