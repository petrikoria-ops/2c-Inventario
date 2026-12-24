-- =====================================================================
--  Clasificación ABC y conteo cíclico (Proyecto de inventario, parte F)
--
--  · Clase A/B/C por material: se PROPONE por consumo valorizado (Pareto) y se puede fijar a mano.
--    Lo fijado a mano nunca lo pisa un recálculo. Los cortes (80 % / 95 %), la ventana (12 meses) y la
--    frecuencia de cada clase (A 30 días, B 90, C 365) son configurables; solo el jefe de bodega o
--    Gerencia los cambia. Quién clasifica: quien gestiona ubicaciones.
--  · Conteo cíclico: «lista del día» = ubicaciones con stock cuyo material ya cumplió el plazo de su clase
--    desde la última vez que un conteo lo verificó (conteo_ajustes). Se crea con el MISMO motor de conteo
--    (crear_conteo → /conteo, a ciegas, reconteo, cierre todo o nada); solo se marca con origen = 'ciclico'.
--    Un solo conteo cíclico abierto por lugar (evita el doble clic y listas cruzadas).
--  · No toca stock, ni materiales, ni el proyecto de inventario. El picking ya lee stock_ubicacion,
--    que es lo que ajusta el cierre del conteo: no hay nada que enlazar.
--
--  Despliegue: DESPUÉS de 20261226110000 (conteo) y 20261229100000 (proyecto de inventario);
--  ANTES del código de la parte F. Idempotente. No redefine cerrar_conteo ni siguiente_folio.
-- =====================================================================

-- 1. Marca de origen del conteo ───────────────────────────────────────
ALTER TABLE public.conteo_sesiones ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'manual';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conteo_sesiones_origen_chk') THEN
    ALTER TABLE public.conteo_sesiones ADD CONSTRAINT conteo_sesiones_origen_chk CHECK (origen IN ('manual', 'ciclico'));
  END IF;
END $$;

-- Un solo conteo cíclico vivo por lugar (respaldo del bloqueo de conteo_ciclico_crear).
CREATE UNIQUE INDEX IF NOT EXISTS uq_conteo_ciclico_abierto
  ON public.conteo_sesiones (lugar_id) WHERE origen = 'ciclico' AND estado IN ('abierta', 'en_revision');

CREATE INDEX IF NOT EXISTS idx_conteo_ajustes_material ON public.conteo_ajustes (material_id, creado_en DESC);

-- 2. Configuración y clases ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.abc_config (
  id                  integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  dias_a              integer NOT NULL DEFAULT 30  CHECK (dias_a BETWEEN 1 AND 730),
  dias_b              integer NOT NULL DEFAULT 90  CHECK (dias_b BETWEEN 1 AND 730),
  dias_c              integer NOT NULL DEFAULT 365 CHECK (dias_c BETWEEN 1 AND 730),
  corte_a             numeric NOT NULL DEFAULT 80  CHECK (corte_a > 0 AND corte_a < 100),
  corte_b             numeric NOT NULL DEFAULT 95  CHECK (corte_b > 0 AND corte_b <= 100),
  ventana_meses       integer NOT NULL DEFAULT 12  CHECK (ventana_meses BETWEEN 1 AND 36),
  ubicaciones_por_dia integer NOT NULL DEFAULT 10  CHECK (ubicaciones_por_dia BETWEEN 1 AND 200),
  actualizado_por     text,
  actualizado_en      timestamptz NOT NULL DEFAULT now(),
  CHECK (dias_a <= dias_b AND dias_b <= dias_c AND corte_a < corte_b)
);
INSERT INTO public.abc_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.material_abc (
  material_id     bigint PRIMARY KEY REFERENCES public.materiales(id),
  clase           text NOT NULL CHECK (clase IN ('A', 'B', 'C')),
  origen          text NOT NULL DEFAULT 'auto' CHECK (origen IN ('auto', 'manual')),
  valor_consumo   numeric,                       -- consumo valorizado en la ventana (solo si fue calculada)
  nota            text CHECK (nota IS NULL OR length(nota) <= 200),
  clasificado_por text,
  clasificado_en  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.abc_config   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_abc ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "abc_config_leer"   ON public.abc_config;
DROP POLICY IF EXISTS "material_abc_leer" ON public.material_abc;
CREATE POLICY "abc_config_leer"   ON public.abc_config   FOR SELECT TO authenticated USING (public.inventario_ve_gestion());
CREATE POLICY "material_abc_leer" ON public.material_abc FOR SELECT TO authenticated USING (public.inventario_ve_gestion());
REVOKE ALL ON public.abc_config, public.material_abc FROM anon, authenticated;
GRANT SELECT ON public.abc_config, public.material_abc TO authenticated;

-- 3. Propuesta de clases (privada: la usan las funciones de abajo) ─────
--  Valor = (salidas − devoluciones) de la ventana × precio unitario actual. Pareto sobre lo que tiene
--  valor: A hasta cubrir corte_a % del total, B hasta corte_b %, el resto C. Sin consumo → C.
--  Con consumo pero SIN precio no se puede valorizar: NO se inventa clase (sin_precio = true).
CREATE OR REPLACE FUNCTION public._abc_clasificar()
RETURNS TABLE (o_material_id bigint, o_clase text, o_valor numeric, o_sin_precio boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH cfg AS (SELECT * FROM public.abc_config WHERE id = 1),
  neto AS (
    SELECT m.id, m.precio_unitario,
           greatest(coalesce(sum(CASE mv.tipo WHEN 'salida' THEN mv.cantidad WHEN 'devolucion' THEN -mv.cantidad END), 0), 0) AS cant
    FROM public.materiales m
    LEFT JOIN public.movimientos mv
           ON mv.material_id = m.id AND mv.tipo IN ('salida', 'devolucion')
          AND mv.fecha >= now() - make_interval(months => (SELECT ventana_meses FROM cfg))
    WHERE m.activo
    GROUP BY m.id, m.precio_unitario
  ),
  val AS (SELECT id, cant, precio_unitario, cant * precio_unitario AS valor FROM neto),
  pareto AS (
    SELECT id, valor,
           sum(valor) OVER (ORDER BY valor DESC, id) - valor AS antes,
           sum(valor) OVER () AS total
    FROM val WHERE valor > 0
  )
  SELECT v.id,
         CASE
           WHEN p.id IS NOT NULL THEN
             CASE WHEN p.antes * 100 / p.total < (SELECT corte_a FROM cfg) THEN 'A'
                  WHEN p.antes * 100 / p.total < (SELECT corte_b FROM cfg) THEN 'B'
                  ELSE 'C' END
           WHEN v.cant = 0 THEN 'C'
           ELSE NULL                                   -- consumo sin precio: no se clasifica
         END,
         v.valor,
         (v.cant > 0 AND v.precio_unitario <= 0)
  FROM val v LEFT JOIN pareto p ON p.id = v.id;
$$;

REVOKE EXECUTE ON FUNCTION public._abc_clasificar() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public._abc_clasificar() TO service_role;

-- 4. Calcular / aplicar ──────────────────────────────────────────────
--  p_aplicar = false: solo muestra qué pasaría. true: escribe las clases «auto» (las manuales no se tocan).
CREATE OR REPLACE FUNCTION public.abc_calcular(p_aplicar boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cfg      public.abc_config;
  v_res      jsonb;
  v_escritas integer := 0;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para clasificar materiales' USING ERRCODE = '42501';
  END IF;
  IF p_aplicar THEN PERFORM pg_advisory_xact_lock(hashtext('abc_calcular')); END IF;
  SELECT * INTO v_cfg FROM public.abc_config WHERE id = 1;

  SELECT jsonb_build_object(
           'ventana_meses', v_cfg.ventana_meses,
           'corte_a', v_cfg.corte_a, 'corte_b', v_cfg.corte_b,
           'a', count(*) FILTER (WHERE c.o_clase = 'A'),
           'b', count(*) FILTER (WHERE c.o_clase = 'B'),
           'c', count(*) FILTER (WHERE c.o_clase = 'C'),
           'sin_precio', count(*) FILTER (WHERE c.o_sin_precio),
           'con_consumo', count(*) FILTER (WHERE c.o_valor > 0),
           'valor_total', coalesce(sum(c.o_valor), 0),
           'valor_a', coalesce(sum(c.o_valor) FILTER (WHERE c.o_clase = 'A'), 0),
           'valor_b', coalesce(sum(c.o_valor) FILTER (WHERE c.o_clase = 'B'), 0),
           'manuales', (SELECT count(*) FROM public.material_abc WHERE origen = 'manual'),
           'cambian', count(*) FILTER (WHERE c.o_clase IS NOT NULL AND ma.material_id IS NOT NULL AND ma.origen = 'auto' AND ma.clase <> c.o_clase),
           'nuevos', count(*) FILTER (WHERE c.o_clase IS NOT NULL AND ma.material_id IS NULL)
         )
    INTO v_res
  FROM public._abc_clasificar() c
  LEFT JOIN public.material_abc ma ON ma.material_id = c.o_material_id;

  IF p_aplicar THEN
    WITH up AS (
      INSERT INTO public.material_abc AS ma (material_id, clase, origen, valor_consumo, clasificado_por, clasificado_en)
      SELECT c.o_material_id, c.o_clase, 'auto', c.o_valor, public.usuario_actual(), now()
      FROM public._abc_clasificar() c WHERE c.o_clase IS NOT NULL
      ON CONFLICT (material_id) DO UPDATE
        SET clase = EXCLUDED.clase, valor_consumo = EXCLUDED.valor_consumo,
            clasificado_por = EXCLUDED.clasificado_por, clasificado_en = EXCLUDED.clasificado_en
        WHERE ma.origen = 'auto'
      RETURNING 1
    )
    SELECT count(*) INTO v_escritas FROM up;
  END IF;

  RETURN v_res || jsonb_build_object('aplicado', p_aplicar, 'escritas', v_escritas);
END;
$$;

-- 5. Fijar la clase a mano (o devolverla al cálculo) ──────────────────
CREATE OR REPLACE FUNCTION public.abc_fijar(p_material bigint, p_clase text, p_nota text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para clasificar materiales' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.materiales WHERE id = p_material AND activo) THEN
    RAISE EXCEPTION 'El material no existe o está desactivado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
  END IF;
  IF p_clase IS NULL THEN
    -- Vuelve al cálculo: se borra la clase fijada; el próximo «aplicar» la recalcula.
    DELETE FROM public.material_abc WHERE material_id = p_material AND origen = 'manual';
    RETURN jsonb_build_object('material_id', p_material, 'clase', NULL, 'origen', NULL);
  END IF;
  IF p_clase NOT IN ('A', 'B', 'C') THEN
    RAISE EXCEPTION 'La clase debe ser A, B o C' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_nota IS NOT NULL AND length(btrim(p_nota)) > 200 THEN
    RAISE EXCEPTION 'La nota es demasiado larga (máx. 200)' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  INSERT INTO public.material_abc AS ma (material_id, clase, origen, nota, clasificado_por, clasificado_en)
  VALUES (p_material, p_clase, 'manual', nullif(btrim(coalesce(p_nota, '')), ''), public.usuario_actual(), now())
  ON CONFLICT (material_id) DO UPDATE
    SET clase = EXCLUDED.clase, origen = 'manual', nota = EXCLUDED.nota, valor_consumo = ma.valor_consumo,
        clasificado_por = EXCLUDED.clasificado_por, clasificado_en = EXCLUDED.clasificado_en;
  RETURN jsonb_build_object('material_id', p_material, 'clase', p_clase, 'origen', 'manual');
END;
$$;

-- 6. Configuración (jefe de bodega o Gerencia) ────────────────────────
CREATE OR REPLACE FUNCTION public.abc_guardar_config(
  p_dias_a integer, p_dias_b integer, p_dias_c integer,
  p_corte_a numeric, p_corte_b numeric, p_ventana integer, p_por_dia integer
)
RETURNS public.abc_config
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v public.abc_config;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia cambian la configuración' USING ERRCODE = '42501';
  END IF;
  IF p_dias_a IS NULL OR p_dias_b IS NULL OR p_dias_c IS NULL OR p_corte_a IS NULL OR p_corte_b IS NULL OR p_ventana IS NULL OR p_por_dia IS NULL
     OR p_dias_a NOT BETWEEN 1 AND 730 OR p_dias_b NOT BETWEEN 1 AND 730 OR p_dias_c NOT BETWEEN 1 AND 730
     OR NOT (p_dias_a <= p_dias_b AND p_dias_b <= p_dias_c)
     OR p_corte_a <= 0 OR p_corte_a >= p_corte_b OR p_corte_b > 100
     OR p_ventana NOT BETWEEN 1 AND 36 OR p_por_dia NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Revisa los valores: los plazos van de 1 a 730 días y A ≤ B ≤ C; los cortes, A < B ≤ 100 %%; ventana de 1 a 36 meses; hasta 200 ubicaciones por día'
      USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  UPDATE public.abc_config
     SET dias_a = p_dias_a, dias_b = p_dias_b, dias_c = p_dias_c, corte_a = p_corte_a, corte_b = p_corte_b,
         ventana_meses = p_ventana, ubicaciones_por_dia = p_por_dia,
         actualizado_por = public.usuario_actual(), actualizado_en = now()
   WHERE id = 1
   RETURNING * INTO v;
  RETURN v;
END;
$$;

-- 7. Base del conteo cíclico (privada) ────────────────────────────────
--  Una fila por (ubicación, material con stock) del lugar. «Última verificación» = último ajuste de un
--  conteo cerrado que no quedó a reconteo. Sin verificación = nunca contado = vencido.
CREATE OR REPLACE FUNCTION public._ciclico_base(p_lugar bigint)
RETURNS TABLE (o_ubicacion_id bigint, o_material_id bigint, o_clase text, o_ultimo timestamptz, o_nunca boolean, o_vencido boolean, o_atraso integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH cfg AS (SELECT * FROM public.abc_config WHERE id = 1),
  ult AS (
    SELECT a.material_id, max(a.creado_en) AS ultimo
    FROM public.conteo_ajustes a WHERE a.resultado <> 'a_reconteo' GROUP BY a.material_id
  ),
  b AS (
    SELECT su.ubicacion_id, su.material_id, coalesce(ma.clase, 'C') AS clase, u.ultimo,
           CASE coalesce(ma.clase, 'C') WHEN 'A' THEN cfg.dias_a WHEN 'B' THEN cfg.dias_b ELSE cfg.dias_c END AS dias
    FROM public.stock_ubicacion su
    JOIN public.ubicaciones ub ON ub.id = su.ubicacion_id AND ub.activo AND NOT ub.es_sistema AND ub.lugar_id = p_lugar
    JOIN public.materiales m   ON m.id = su.material_id AND m.activo
    LEFT JOIN public.material_abc ma ON ma.material_id = su.material_id
    LEFT JOIN ult u ON u.material_id = su.material_id
    CROSS JOIN cfg
    WHERE su.cantidad > 0
  )
  SELECT b.ubicacion_id, b.material_id, b.clase, b.ultimo,
         b.ultimo IS NULL,
         b.ultimo IS NULL OR b.ultimo + make_interval(days => b.dias) <= now(),
         CASE WHEN b.ultimo IS NULL THEN NULL
              ELSE greatest(0, floor(extract(epoch FROM (now() - (b.ultimo + make_interval(days => b.dias)))) / 86400))::integer END
  FROM b;
$$;

REVOKE EXECUTE ON FUNCTION public._ciclico_base(bigint) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public._ciclico_base(bigint) TO service_role;

-- 8. Lista del día ───────────────────────────────────────────────────
--  Ubicaciones con algo vencido, sin conteo vivo, de la clase más exigente y el mayor atraso primero.
--  No devuelve cantidades de stock.
CREATE OR REPLACE FUNCTION public.conteo_ciclico_pendiente(p_lugar bigint, p_limite integer DEFAULT NULL)
RETURNS TABLE (o_ubicacion_id bigint, o_codigo text, o_nombre text, o_vencidos integer, o_materiales integer,
               o_nunca integer, o_peor_clase text, o_atraso_max integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_lim integer;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para ver el conteo cíclico' USING ERRCODE = '42501';
  END IF;
  v_lim := coalesce(p_limite, (SELECT ubicaciones_por_dia FROM public.abc_config WHERE id = 1));
  RETURN QUERY
  SELECT ub.id, ub.codigo, ub.nombre,
         (count(*) FILTER (WHERE c.o_vencido))::integer,
         count(*)::integer,
         (count(*) FILTER (WHERE c.o_nunca))::integer,
         min(c.o_clase) FILTER (WHERE c.o_vencido),
         max(c.o_atraso) FILTER (WHERE c.o_vencido)
  FROM public._ciclico_base(p_lugar) c
  JOIN public.ubicaciones ub ON ub.id = c.o_ubicacion_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.conteo_ubicaciones cu JOIN public.conteo_sesiones cs ON cs.id = cu.sesion_id
    WHERE cu.ubicacion_id = ub.id AND cs.estado IN ('abierta', 'en_revision'))
  GROUP BY ub.id, ub.codigo, ub.nombre
  HAVING count(*) FILTER (WHERE c.o_vencido) > 0
  ORDER BY min(c.o_clase) FILTER (WHERE c.o_vencido),
           (count(*) FILTER (WHERE c.o_nunca)) > 0 DESC,
           max(c.o_atraso) FILTER (WHERE c.o_vencido) DESC NULLS LAST,
           ub.codigo
  LIMIT v_lim;
END;
$$;

-- Resumen para el encabezado de la pantalla (materiales con stock en el lugar, una vez cada uno).
CREATE OR REPLACE FUNCTION public.conteo_ciclico_resumen(p_lugar bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para ver el conteo cíclico' USING ERRCODE = '42501';
  END IF;
  WITH m AS (
    SELECT o_material_id, min(o_clase) AS clase, bool_or(o_vencido) AS vencido, bool_and(o_nunca) AS nunca
    FROM public._ciclico_base(p_lugar) GROUP BY o_material_id
  )
  SELECT jsonb_build_object(
    'materiales', count(*),
    'vencidos', count(*) FILTER (WHERE vencido),
    'nunca', count(*) FILTER (WHERE nunca),
    'a_vencidos', count(*) FILTER (WHERE vencido AND clase = 'A'),
    'b_vencidos', count(*) FILTER (WHERE vencido AND clase = 'B'),
    'c_vencidos', count(*) FILTER (WHERE vencido AND clase = 'C'),
    'a_total', count(*) FILTER (WHERE clase = 'A'),
    'b_total', count(*) FILTER (WHERE clase = 'B'),
    'c_total', count(*) FILTER (WHERE clase = 'C'),
    'sin_clase', (SELECT count(*) FROM m JOIN public.materiales mt ON mt.id = m.o_material_id
                  WHERE NOT EXISTS (SELECT 1 FROM public.material_abc x WHERE x.material_id = mt.id)),
    'ubicaciones_pendientes', (SELECT count(*) FROM public.conteo_ciclico_pendiente(p_lugar, 100000)),
    'abierto', (SELECT jsonb_build_object('id', s.id, 'folio', s.folio, 'estado', s.estado)
                FROM public.conteo_sesiones s
                WHERE s.origen = 'ciclico' AND s.lugar_id = p_lugar AND s.estado IN ('abierta', 'en_revision') LIMIT 1)
  ) INTO v FROM m;
  RETURN v;
END;
$$;

-- 9. Crear el conteo del día (mismo motor de conteo) ───────────────────
--  p_ubicaciones NULL → la lista del día. Con una lista, se respeta (cada una debe estar libre).
CREATE OR REPLACE FUNCTION public.conteo_ciclico_crear(
  p_lugar bigint, p_ubicaciones bigint[] DEFAULT NULL, p_asignados uuid[] DEFAULT '{}', p_nombre text DEFAULT NULL
)
RETURNS public.conteo_sesiones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s      public.conteo_sesiones;
  v_ubs    bigint[];
  v_ocup   text;
  v_abierto text;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para crear conteos' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('conteo_ciclico'));

  SELECT folio INTO v_abierto FROM public.conteo_sesiones
   WHERE origen = 'ciclico' AND lugar_id = p_lugar AND estado IN ('abierta', 'en_revision') LIMIT 1;
  IF v_abierto IS NOT NULL THEN
    RAISE EXCEPTION 'Ya hay un conteo cíclico abierto (%): termínalo o anúlalo antes de crear otro', v_abierto
      USING ERRCODE = 'P0001', HINT = 'ya_existe';
  END IF;

  IF p_ubicaciones IS NULL THEN
    SELECT coalesce(array_agg(o_ubicacion_id), '{}') INTO v_ubs FROM public.conteo_ciclico_pendiente(p_lugar);
  ELSE
    v_ubs := p_ubicaciones;
    SELECT string_agg(ub.codigo, ', ') INTO v_ocup
    FROM public.ubicaciones ub
    WHERE ub.id = ANY (v_ubs) AND EXISTS (
      SELECT 1 FROM public.conteo_ubicaciones cu JOIN public.conteo_sesiones cs ON cs.id = cu.sesion_id
      WHERE cu.ubicacion_id = ub.id AND cs.estado IN ('abierta', 'en_revision'));
    IF v_ocup IS NOT NULL THEN
      RAISE EXCEPTION 'Ya están en otro conteo abierto: %', v_ocup USING ERRCODE = 'P0001', HINT = 'ocupada';
    END IF;
  END IF;
  IF cardinality(v_ubs) = 0 THEN
    RAISE EXCEPTION 'No hay nada vencido para contar hoy' USING ERRCODE = 'P0001', HINT = 'nada_pendiente';
  END IF;

  SELECT * INTO v_s FROM public.crear_conteo(
    coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), 'Conteo cíclico ' || to_char(now() AT TIME ZONE 'America/Santiago', 'DD/MM/YYYY')),
    p_lugar, v_ubs, coalesce(p_asignados, '{}'), false, 'Conteo cíclico por clase ABC');
  UPDATE public.conteo_sesiones SET origen = 'ciclico' WHERE id = v_s.id RETURNING * INTO v_s;
  RETURN v_s;
END;
$$;

-- 10. Lista de materiales con su clase (con búsqueda y paginación en la base) ─
CREATE OR REPLACE FUNCTION public.abc_lista(p_q text DEFAULT NULL, p_clase text DEFAULT NULL, p_limite integer DEFAULT 50, p_desde integer DEFAULT 0)
RETURNS TABLE (o_material_id bigint, o_codigo text, o_descripcion text, o_clase text, o_origen text, o_valor numeric,
               o_nota text, o_ultimo timestamptz, o_total bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_q text := nullif(btrim(coalesce(p_q, '')), '');
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para ver la clasificación' USING ERRCODE = '42501';
  END IF;
  IF p_clase IS NOT NULL AND p_clase NOT IN ('A', 'B', 'C', 'sin') THEN
    RAISE EXCEPTION 'Clase no válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  RETURN QUERY
  SELECT m.id, m.codigo, m.descripcion, ma.clase, ma.origen, ma.valor_consumo, ma.nota,
         (SELECT max(a.creado_en) FROM public.conteo_ajustes a WHERE a.material_id = m.id AND a.resultado <> 'a_reconteo'),
         count(*) OVER ()
  FROM public.materiales m
  LEFT JOIN public.material_abc ma ON ma.material_id = m.id
  WHERE m.activo
    AND (v_q IS NULL OR m.codigo ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%' OR m.descripcion ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
    AND (p_clase IS NULL OR (p_clase = 'sin' AND ma.clase IS NULL) OR ma.clase = p_clase)
  ORDER BY ma.clase NULLS LAST, ma.valor_consumo DESC NULLS LAST, m.codigo
  LIMIT least(greatest(coalesce(p_limite, 50), 1), 200) OFFSET greatest(coalesce(p_desde, 0), 0);
END;
$$;

-- 11. Permisos de ejecución ───────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.abc_calcular(boolean),
                           public.abc_fijar(bigint, text, text),
                           public.abc_guardar_config(integer, integer, integer, numeric, numeric, integer, integer),
                           public.conteo_ciclico_pendiente(bigint, integer),
                           public.conteo_ciclico_resumen(bigint),
                           public.conteo_ciclico_crear(bigint, bigint[], uuid[], text),
                           public.abc_lista(text, text, integer, integer)
  FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.abc_calcular(boolean),
                           public.abc_fijar(bigint, text, text),
                           public.abc_guardar_config(integer, integer, integer, numeric, numeric, integer, integer),
                           public.conteo_ciclico_pendiente(bigint, integer),
                           public.conteo_ciclico_resumen(bigint),
                           public.conteo_ciclico_crear(bigint, bigint[], uuid[], text),
                           public.abc_lista(text, text, integer, integer)
  TO authenticated, service_role;
