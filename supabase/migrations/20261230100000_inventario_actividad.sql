-- Proyecto de inventario — parte E: actividad en vivo (quién cuenta, a qué ritmo).
-- Aditiva e idempotente. Una sola función de LECTURA; no toca tablas ni stock.
-- ORDEN DE DESPLIEGUE: aplicar DESPUÉS de 20261229100000_proyecto_inventario.sql y ANTES del código de la parte E
-- (el panel la llama; sin ella el panel muestra el resto y avisa que falta aplicarla).

--  Resumen agregado de lo contado en el proyecto (se calcula en la base: PostgREST corta a 1.000 filas por consulta).
--  Solo para quien gestiona el inventario (jefe de bodega, Gerencia, quien arma zonas). Nunca devuelve stock del sistema.
CREATE OR REPLACE FUNCTION public.inventario_actividad(p_proyecto bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ses bigint;
  v_r   jsonb;
  v_per jsonb;
BEGIN
  IF NOT public.inventario_ve_gestion() THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT sesion_id INTO v_ses FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;
  IF v_ses IS NULL THEN
    RETURN jsonb_build_object('lineas', 0, 'materiales', 0, 'ultima_hora', 0, 'ultima', NULL, 'danado', 0, 'obsoleto', 0, 'personas', '[]'::jsonb);
  END IF;

  SELECT jsonb_build_object(
           'lineas',      count(*),
           'materiales',  count(DISTINCT coalesce(l.material_id::text, 'p' || l.propuesto_id::text)),
           'ultima_hora', count(*) FILTER (WHERE l.contado_en > now() - interval '1 hour'),
           'ultima',      max(l.contado_en),
           'danado',      count(*) FILTER (WHERE l.estado_item = 'danado'),
           'obsoleto',    count(*) FILTER (WHERE l.estado_item = 'obsoleto'))
    INTO v_r
  FROM public.conteo_lineas l
  WHERE l.sesion_id = v_ses AND NOT l.anulada;

  SELECT coalesce(jsonb_agg(jsonb_build_object('nombre', x.nombre, 'lineas', x.lineas, 'materiales', x.materiales,
                                               'ultima', x.ultima, 'ultima_hora', x.ultima_hora) ORDER BY x.ultima DESC), '[]'::jsonb)
    INTO v_per
  FROM (
    SELECT coalesce(l.contado_por_nombre, '—') AS nombre,
           count(*) AS lineas,
           count(DISTINCT coalesce(l.material_id::text, 'p' || l.propuesto_id::text)) AS materiales,
           max(l.contado_en) AS ultima,
           count(*) FILTER (WHERE l.contado_en > now() - interval '1 hour') AS ultima_hora
    FROM public.conteo_lineas l
    WHERE l.sesion_id = v_ses AND NOT l.anulada
    GROUP BY 1
  ) x;

  RETURN v_r || jsonb_build_object('personas', v_per);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.inventario_actividad(bigint) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.inventario_actividad(bigint) TO authenticated, service_role;
