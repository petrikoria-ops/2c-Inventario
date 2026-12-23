-- =====================================================================
--  Inventariado general: sesiones de conteo por zona  (uso real de bodega, fase 2)
--
--  Requiere 20261226100000_stock_por_ubicacion.sql.
--
--  Flujo:
--   1. Alguien que gestiona bodega crea un CONTEO (folio CT-AAAA-NNN) con las ubicaciones (zona)
--      a contar y las personas asignadas.
--   2. Cada persona cuenta a ciegas (no ve el stock del sistema): cada conteo es una LÍNEA
--      (ubicación + material + cantidad) que se guarda sola; reenviar la misma línea (mismo
--      client_id) no duplica. «reemplazar» = «el total aquí es X»; «sumar» = «encontré X más».
--      Un material sin código o no registrado se anota como texto y queda «por revisar».
--   3. Cuando todas las zonas están terminadas, el JEFE DE BODEGA (o Gerencia) ve las diferencias,
--      puede pedir RECONTEO (nueva ronda, también a ciegas) y finalmente CERRAR:
--      el cierre genera los ajustes en bloque, todo o nada (una sola transacción). Lo que cambió
--      de stock después de contar NO se pisa: queda marcado para reconteo. El stock que ya estaba en
--      SIN-UBICAR y se encuentra en un estante se REUBICA (no es ajuste).
--
--  Seguridad:
--   · Nadie escribe directo en las tablas del conteo: todo pasa por funciones SECURITY DEFINER
--     que revisan permisos (quién crea, quién cuenta, quién aprueba).
--   · conteo_lineas.stock_base (el stock del sistema al contar) NO es legible por usuarios.
--   · Aprueba/cierra solo: Encargado de bodega (departamento bodega, nivel administrador) y
--     Gerencia (master). Crea y asigna: puede_gestionar_ubicaciones().
--   · Preparado para herramientas (herramienta_id) pero hoy solo se cuentan materiales.
--
--  ORDEN DE DESPLIEGUE: después de 20261226100000_stock_por_ubicacion.sql y ANTES del código de conteo.
--  Idempotente.
-- =====================================================================

-- 1. Folio CT ────────────────────────────────────────────────────────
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
  IF p_prefijo IS NULL OR p_prefijo NOT IN ('EH', 'VD', 'SC', 'PB', 'SA', 'CT') THEN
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
      ELSE           EXISTS (SELECT 1 FROM public.conteo_sesiones                WHERE folio  = v_folio)
    END;
    EXIT WHEN NOT v_ocupado;
  END LOOP;

  UPDATE public.folio_contadores SET ultimo = v_ultimo WHERE prefijo = p_prefijo AND anio = v_anio;
  RETURN v_folio;
END;
$$;

-- (La función se crea antes que la tabla conteo_sesiones: plpgsql no la resuelve hasta ejecutarla.)
REVOKE EXECUTE ON FUNCTION public.siguiente_folio(text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.siguiente_folio(text) TO authenticated, service_role;

-- 2. Permisos ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.puede_aprobar_conteo()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = auth.uid() AND p.activo
      AND (p.nivel_acceso = 'master' OR (p.departamento = 'bodega' AND p.nivel_acceso = 'administrador'))
  );
$$;

REVOKE EXECUTE ON FUNCTION public.puede_aprobar_conteo() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.puede_aprobar_conteo() TO authenticated, service_role;

-- 3. Tablas ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.conteo_sesiones (
  id                  bigserial PRIMARY KEY,
  folio               text NOT NULL UNIQUE,
  nombre              text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 2 AND 80),
  lugar_id            bigint NOT NULL REFERENCES public.lugares(id),
  tipo_item           text NOT NULL DEFAULT 'material' CHECK (tipo_item IN ('material', 'herramienta')),
  es_general          boolean NOT NULL DEFAULT false,
  estado              text NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'en_revision', 'cerrada', 'anulada')),
  ronda               integer NOT NULL DEFAULT 1 CHECK (ronda >= 1),
  notas               text,
  creado_por          uuid,
  creado_por_nombre   text,
  creado_en           timestamptz NOT NULL DEFAULT now(),
  cerrado_por         uuid,
  cerrado_por_nombre  text,
  cerrado_en          timestamptz
);

CREATE TABLE IF NOT EXISTS public.conteo_ubicaciones (
  sesion_id        bigint NOT NULL REFERENCES public.conteo_sesiones(id),
  ubicacion_id     bigint NOT NULL REFERENCES public.ubicaciones(id),
  terminada        boolean NOT NULL DEFAULT false,
  terminada_por    text,
  terminada_en     timestamptz,
  PRIMARY KEY (sesion_id, ubicacion_id)
);

CREATE TABLE IF NOT EXISTS public.conteo_asignados (
  sesion_id   bigint NOT NULL REFERENCES public.conteo_sesiones(id),
  usuario_id  uuid   NOT NULL REFERENCES public.perfiles(id),
  nombre      text,
  PRIMARY KEY (sesion_id, usuario_id)
);

CREATE TABLE IF NOT EXISTS public.conteo_lineas (
  id                  bigserial PRIMARY KEY,
  sesion_id           bigint NOT NULL REFERENCES public.conteo_sesiones(id),
  ubicacion_id        bigint NOT NULL REFERENCES public.ubicaciones(id),
  ronda               integer NOT NULL DEFAULT 1,
  material_id         bigint REFERENCES public.materiales(id),
  herramienta_id      bigint,   -- reservado: conteo de herramientas como unidades (aún no se usa)
  codigo_texto        text CHECK (codigo_texto IS NULL OR length(btrim(codigo_texto)) BETWEEN 1 AND 60),
  descripcion_texto   text CHECK (descripcion_texto IS NULL OR length(btrim(descripcion_texto)) BETWEEN 1 AND 200),
  cantidad            numeric NOT NULL CHECK (cantidad >= 0 AND cantidad <= 1000000),
  stock_base          numeric,  -- stock del sistema en esa ubicación al contar (NO legible por usuarios: conteo a ciegas)
  contado_por         uuid,
  contado_por_nombre  text,
  contado_en          timestamptz NOT NULL DEFAULT now(),
  client_id           uuid NOT NULL UNIQUE,
  anulada             boolean NOT NULL DEFAULT false,
  resuelta            boolean NOT NULL DEFAULT false,
  resuelta_nota       text,
  aplicada            boolean NOT NULL DEFAULT false,   -- ya se aplicó en un cierre (no se vuelve a tocar)
  CHECK (NOT (material_id IS NOT NULL AND herramienta_id IS NOT NULL)),
  CHECK (material_id IS NOT NULL OR herramienta_id IS NOT NULL OR codigo_texto IS NOT NULL OR descripcion_texto IS NOT NULL)
);

ALTER TABLE public.conteo_lineas ADD COLUMN IF NOT EXISTS aplicada boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_conteo_lineas_clave ON public.conteo_lineas (sesion_id, ubicacion_id, material_id) WHERE NOT anulada;

CREATE TABLE IF NOT EXISTS public.conteo_reconteo (
  id           bigserial PRIMARY KEY,
  sesion_id    bigint NOT NULL REFERENCES public.conteo_sesiones(id),
  ronda        integer NOT NULL,
  ubicacion_id bigint NOT NULL REFERENCES public.ubicaciones(id),
  material_id  bigint NOT NULL REFERENCES public.materiales(id),
  motivo       text NOT NULL CHECK (motivo IN ('diferencia', 'stock_movido', 'no_contado')),
  UNIQUE (sesion_id, ronda, ubicacion_id, material_id)
);

CREATE TABLE IF NOT EXISTS public.conteo_ajustes (
  id             bigserial PRIMARY KEY,
  sesion_id      bigint NOT NULL REFERENCES public.conteo_sesiones(id),
  ronda          integer NOT NULL,
  ubicacion_id   bigint NOT NULL REFERENCES public.ubicaciones(id),
  material_id    bigint NOT NULL REFERENCES public.materiales(id),
  contado        numeric,
  stock_sistema  numeric NOT NULL,
  diferencia     numeric,
  reubicado      numeric NOT NULL DEFAULT 0,
  resultado      text NOT NULL CHECK (resultado IN ('sin_diferencia', 'ajustado', 'reubicado', 'a_reconteo', 'sin_ubicar_a_cero')),
  movimiento_id  bigint,
  creado_en      timestamptz NOT NULL DEFAULT now()
);

-- 4. Quién ve qué ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.conteo_acceso(p_sesion bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.puede_gestionar_ubicaciones() OR public.puede_aprobar_conteo()
      OR EXISTS (SELECT 1 FROM public.conteo_asignados a WHERE a.sesion_id = p_sesion AND a.usuario_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.conteo_puede_contar(p_sesion bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id = auth.uid() AND p.activo)
     AND (public.puede_aprobar_conteo()
          OR EXISTS (SELECT 1 FROM public.conteo_asignados a WHERE a.sesion_id = p_sesion AND a.usuario_id = auth.uid()));
$$;

REVOKE EXECUTE ON FUNCTION public.conteo_acceso(bigint), public.conteo_puede_contar(bigint) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.conteo_acceso(bigint), public.conteo_puede_contar(bigint) TO authenticated, service_role;

ALTER TABLE public.conteo_sesiones    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conteo_ubicaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conteo_asignados   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conteo_lineas      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conteo_reconteo    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conteo_ajustes     ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "conteo_sesiones_leer"    ON public.conteo_sesiones;
DROP POLICY IF EXISTS "conteo_ubicaciones_leer" ON public.conteo_ubicaciones;
DROP POLICY IF EXISTS "conteo_asignados_leer"   ON public.conteo_asignados;
DROP POLICY IF EXISTS "conteo_lineas_leer"      ON public.conteo_lineas;
DROP POLICY IF EXISTS "conteo_reconteo_leer"    ON public.conteo_reconteo;
DROP POLICY IF EXISTS "conteo_ajustes_leer"     ON public.conteo_ajustes;
CREATE POLICY "conteo_sesiones_leer"    ON public.conteo_sesiones    FOR SELECT TO authenticated USING (public.conteo_acceso(id));
CREATE POLICY "conteo_ubicaciones_leer" ON public.conteo_ubicaciones FOR SELECT TO authenticated USING (public.conteo_acceso(sesion_id));
CREATE POLICY "conteo_asignados_leer"   ON public.conteo_asignados   FOR SELECT TO authenticated USING (public.conteo_acceso(sesion_id));
CREATE POLICY "conteo_lineas_leer"      ON public.conteo_lineas      FOR SELECT TO authenticated USING (public.conteo_acceso(sesion_id));
CREATE POLICY "conteo_reconteo_leer"    ON public.conteo_reconteo    FOR SELECT TO authenticated USING (public.conteo_acceso(sesion_id));
-- Los ajustes llevan el stock del sistema: solo quien aprueba.
CREATE POLICY "conteo_ajustes_leer"     ON public.conteo_ajustes     FOR SELECT TO authenticated USING (public.puede_aprobar_conteo());

REVOKE ALL ON public.conteo_sesiones, public.conteo_ubicaciones, public.conteo_asignados,
              public.conteo_lineas, public.conteo_reconteo, public.conteo_ajustes FROM anon, authenticated;
GRANT SELECT ON public.conteo_sesiones, public.conteo_ubicaciones, public.conteo_asignados,
                public.conteo_reconteo, public.conteo_ajustes TO authenticated;
-- conteo_lineas: todas las columnas MENOS stock_base (conteo a ciegas).
GRANT SELECT (id, sesion_id, ubicacion_id, ronda, material_id, herramienta_id, codigo_texto, descripcion_texto,
              cantidad, contado_por, contado_por_nombre, contado_en, client_id, anulada, resuelta, resuelta_nota, aplicada)
  ON public.conteo_lineas TO authenticated;

-- 5. Crear conteo y asignar ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crear_conteo(
  p_nombre      text,
  p_lugar_id    bigint,
  p_ubicaciones bigint[],
  p_asignados   uuid[]  DEFAULT '{}',
  p_general     boolean DEFAULT false,
  p_notas       text    DEFAULT NULL
)
RETURNS public.conteo_sesiones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s     public.conteo_sesiones;
  v_malas integer;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para crear conteos' USING ERRCODE = '42501';
  END IF;
  IF p_nombre IS NULL OR length(btrim(p_nombre)) < 2 THEN
    RAISE EXCEPTION 'Falta el nombre del conteo' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_ubicaciones IS NULL OR cardinality(p_ubicaciones) = 0 THEN
    RAISE EXCEPTION 'Elige al menos una ubicación a contar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lugares WHERE id = p_lugar_id AND activo) THEN
    RAISE EXCEPTION 'Lugar no válido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT count(*) INTO v_malas
  FROM unnest(p_ubicaciones) AS x(id)
  WHERE NOT EXISTS (SELECT 1 FROM public.ubicaciones u
                    WHERE u.id = x.id AND u.activo AND NOT u.es_sistema AND u.lugar_id = p_lugar_id);
  IF v_malas > 0 THEN
    RAISE EXCEPTION 'Hay ubicaciones que no existen, están desactivadas o no son de ese lugar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  INSERT INTO public.conteo_sesiones (folio, nombre, lugar_id, es_general, notas, creado_por, creado_por_nombre)
  VALUES (public.siguiente_folio('CT'), btrim(p_nombre), p_lugar_id, coalesce(p_general, false),
          nullif(btrim(coalesce(p_notas, '')), ''), auth.uid(), public.usuario_actual())
  RETURNING * INTO v_s;

  INSERT INTO public.conteo_ubicaciones (sesion_id, ubicacion_id)
  SELECT DISTINCT v_s.id, x FROM unnest(p_ubicaciones) AS x;

  INSERT INTO public.conteo_asignados (sesion_id, usuario_id, nombre)
  SELECT v_s.id, p.id, p.nombre_completo
  FROM public.perfiles p WHERE p.id = ANY (coalesce(p_asignados, '{}')) AND p.activo;

  RETURN v_s;
END;
$$;

CREATE OR REPLACE FUNCTION public.conteo_asignar(p_sesion bigint, p_asignados uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_estado text;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para asignar personas al conteo' USING ERRCODE = '42501';
  END IF;
  SELECT estado INTO v_estado FROM public.conteo_sesiones WHERE id = p_sesion FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  DELETE FROM public.conteo_asignados WHERE sesion_id = p_sesion AND NOT (usuario_id = ANY (coalesce(p_asignados, '{}')));
  INSERT INTO public.conteo_asignados (sesion_id, usuario_id, nombre)
  SELECT p_sesion, p.id, p.nombre_completo
  FROM public.perfiles p WHERE p.id = ANY (coalesce(p_asignados, '{}')) AND p.activo
  ON CONFLICT (sesion_id, usuario_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.conteo_agregar_ubicaciones(p_sesion bigint, p_ubicaciones bigint[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s     public.conteo_sesiones;
  v_malas integer;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para modificar el conteo' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_s FROM public.conteo_sesiones WHERE id = p_sesion FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_s.estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_s.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_malas
  FROM unnest(p_ubicaciones) AS x(id)
  WHERE NOT EXISTS (SELECT 1 FROM public.ubicaciones u
                    WHERE u.id = x.id AND u.activo AND NOT u.es_sistema AND u.lugar_id = v_s.lugar_id);
  IF v_malas > 0 THEN
    RAISE EXCEPTION 'Hay ubicaciones que no existen, están desactivadas o no son de ese lugar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  INSERT INTO public.conteo_ubicaciones (sesion_id, ubicacion_id)
  SELECT DISTINCT p_sesion, x FROM unnest(p_ubicaciones) AS x
  ON CONFLICT (sesion_id, ubicacion_id) DO NOTHING;
END;
$$;

-- Personas que se pueden asignar (solo nombre y puesto: el resto del perfil no se expone).
CREATE OR REPLACE FUNCTION public.conteo_candidatos()
RETURNS TABLE (o_id uuid, o_nombre text, o_departamento text, o_puesto text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.id, p.nombre_completo, p.departamento::text, p.puesto::text
  FROM public.perfiles p WHERE p.activo ORDER BY p.nombre_completo;
END;
$$;

-- 6. Guardar una línea de conteo (idempotente) ───────────────────────
--  p_modo: 'reemplazar' = «el total aquí es X» (anula las líneas anteriores de esa ubicación y
--  material en la ronda actual; quedan en el historial) · 'sumar' = «encontré X más».
--  Devuelve: linea_id, repetido (true si ese client_id ya estaba guardado), anterior (lo que había
--  contado antes en esa ubicación, para avisar), total (total contado ahora en esa ubicación).
CREATE OR REPLACE FUNCTION public.guardar_conteo_linea(
  p_client_id         uuid,
  p_sesion            bigint,
  p_ubicacion_id      bigint,
  p_material_id       bigint,
  p_cantidad          numeric,
  p_modo              text DEFAULT 'reemplazar',
  p_codigo_texto      text DEFAULT NULL,
  p_descripcion_texto text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s        public.conteo_sesiones;
  v_cu       public.conteo_ubicaciones;
  v_ex       public.conteo_lineas;
  v_base     numeric;
  v_ant_cant numeric;
  v_ant_por  text;
  v_ant_en   timestamptz;
  v_id       bigint;
  v_total    numeric;
  v_codigo   text := nullif(btrim(coalesce(p_codigo_texto, '')), '');
  v_desc     text := nullif(btrim(coalesce(p_descripcion_texto, '')), '');
BEGIN
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador de la línea' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  -- Dos envíos a la vez de la misma línea se ponen en fila.
  PERFORM pg_advisory_xact_lock(hashtextextended('conteo_linea:' || p_client_id::text, 0));

  SELECT * INTO v_ex FROM public.conteo_lineas WHERE client_id = p_client_id;
  IF FOUND THEN
    IF v_ex.sesion_id <> p_sesion THEN
      RAISE EXCEPTION 'Identificador de línea repetido en otro conteo' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF NOT public.conteo_puede_contar(p_sesion) THEN
      RAISE EXCEPTION 'No tienes permiso para contar en este conteo' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('linea_id', v_ex.id, 'repetido', true, 'anterior', NULL, 'total', v_ex.cantidad);
  END IF;

  IF NOT public.conteo_puede_contar(p_sesion) THEN
    RAISE EXCEPTION 'No tienes permiso para contar en este conteo' USING ERRCODE = '42501';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad < 0 OR p_cantidad > 1000000 THEN
    RAISE EXCEPTION 'La cantidad no es válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_modo IS NULL OR p_modo NOT IN ('reemplazar', 'sumar') THEN
    RAISE EXCEPTION 'Modo de conteo no válido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT * INTO v_s FROM public.conteo_sesiones WHERE id = p_sesion FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_s.estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo está % y ya no recibe líneas', v_s.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_s.tipo_item <> 'material' THEN
    RAISE EXCEPTION 'Por ahora solo se cuentan materiales' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT * INTO v_cu FROM public.conteo_ubicaciones WHERE sesion_id = p_sesion AND ubicacion_id = p_ubicacion_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Esa ubicación no es parte de este conteo' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF v_cu.terminada THEN
    RAISE EXCEPTION 'La ubicación ya está marcada como terminada; pide que la reabran' USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  IF p_material_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.materiales WHERE id = p_material_id AND activo) THEN
      RAISE EXCEPTION 'Material no encontrado o dado de baja' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
    END IF;
    IF v_s.ronda > 1 AND NOT EXISTS (SELECT 1 FROM public.conteo_reconteo r
                                     WHERE r.sesion_id = p_sesion AND r.ronda = v_s.ronda
                                       AND r.ubicacion_id = p_ubicacion_id AND r.material_id = p_material_id) THEN
      RAISE EXCEPTION 'Ese material no está en la lista de reconteo de esta ubicación' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    -- Una persona a la vez por (ubicación, material): evita que dos «reemplazar» se pisen.
    PERFORM pg_advisory_xact_lock(hashtextextended('conteo_clave:' || p_sesion || ':' || p_ubicacion_id || ':' || p_material_id, 0));

    SELECT sum(l.cantidad) INTO v_ant_cant FROM public.conteo_lineas l
     WHERE l.sesion_id = p_sesion AND l.ubicacion_id = p_ubicacion_id AND l.material_id = p_material_id
       AND l.ronda = v_s.ronda AND NOT l.anulada;
    SELECT l.contado_por_nombre, l.contado_en INTO v_ant_por, v_ant_en FROM public.conteo_lineas l
     WHERE l.sesion_id = p_sesion AND l.ubicacion_id = p_ubicacion_id AND l.material_id = p_material_id
       AND l.ronda = v_s.ronda AND NOT l.anulada
     ORDER BY l.id DESC LIMIT 1;

    IF p_modo = 'sumar' AND v_ant_cant IS NOT NULL THEN
      -- La referencia del sistema es la de la primera línea (si el stock se movió entre medio, se detecta al cerrar).
      SELECT l.stock_base INTO v_base FROM public.conteo_lineas l
       WHERE l.sesion_id = p_sesion AND l.ubicacion_id = p_ubicacion_id AND l.material_id = p_material_id
         AND l.ronda = v_s.ronda AND NOT l.anulada
       ORDER BY l.id LIMIT 1;
    ELSE
      SELECT coalesce((SELECT s.cantidad FROM public.stock_ubicacion s
                       WHERE s.material_id = p_material_id AND s.ubicacion_id = p_ubicacion_id), 0) INTO v_base;
    END IF;

    IF p_modo = 'reemplazar' THEN
      UPDATE public.conteo_lineas SET anulada = true
       WHERE sesion_id = p_sesion AND ubicacion_id = p_ubicacion_id AND material_id = p_material_id
         AND ronda = v_s.ronda AND NOT anulada;
    END IF;
  ELSE
    IF v_codigo IS NULL AND v_desc IS NULL THEN
      RAISE EXCEPTION 'Indica el código o una descripción del material' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF v_s.ronda > 1 THEN
      RAISE EXCEPTION 'En un reconteo solo se cuentan los materiales de la lista' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    v_base := NULL;
    SELECT sum(l.cantidad) INTO v_ant_cant FROM public.conteo_lineas l
     WHERE l.sesion_id = p_sesion AND l.ubicacion_id = p_ubicacion_id AND l.material_id IS NULL AND NOT l.anulada
       AND lower(coalesce(l.codigo_texto, '')) = lower(coalesce(v_codigo, ''))
       AND lower(coalesce(l.descripcion_texto, '')) = lower(coalesce(v_desc, ''));
    IF p_modo = 'reemplazar' THEN
      UPDATE public.conteo_lineas SET anulada = true
       WHERE sesion_id = p_sesion AND ubicacion_id = p_ubicacion_id AND material_id IS NULL AND NOT anulada
         AND lower(coalesce(codigo_texto, '')) = lower(coalesce(v_codigo, ''))
         AND lower(coalesce(descripcion_texto, '')) = lower(coalesce(v_desc, ''));
    END IF;
  END IF;

  INSERT INTO public.conteo_lineas
    (sesion_id, ubicacion_id, ronda, material_id, codigo_texto, descripcion_texto, cantidad, stock_base,
     contado_por, contado_por_nombre, client_id)
  VALUES
    (p_sesion, p_ubicacion_id, v_s.ronda, p_material_id,
     CASE WHEN p_material_id IS NULL THEN v_codigo END, CASE WHEN p_material_id IS NULL THEN v_desc END,
     p_cantidad, v_base, auth.uid(), public.usuario_actual(), p_client_id)
  RETURNING id INTO v_id;

  v_total := CASE WHEN p_modo = 'sumar' THEN coalesce(v_ant_cant, 0) + p_cantidad ELSE p_cantidad END;

  RETURN jsonb_build_object(
    'linea_id', v_id, 'repetido', false, 'total', v_total,
    'anterior', CASE WHEN v_ant_cant IS NULL THEN NULL
                     ELSE jsonb_build_object('cantidad', v_ant_cant, 'por', v_ant_por, 'en', v_ant_en) END);
END;
$$;

-- Marcar/reabrir una ubicación como terminada.
CREATE OR REPLACE FUNCTION public.conteo_terminar_ubicacion(p_sesion bigint, p_ubicacion_id bigint, p_terminada boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_estado text;
BEGIN
  IF NOT public.conteo_puede_contar(p_sesion) THEN
    RAISE EXCEPTION 'No tienes permiso en este conteo' USING ERRCODE = '42501';
  END IF;
  -- Reabrir una zona terminada: solo quien aprueba.
  IF NOT p_terminada AND NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia reabre una ubicación terminada' USING ERRCODE = '42501';
  END IF;
  SELECT estado INTO v_estado FROM public.conteo_sesiones WHERE id = p_sesion FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  UPDATE public.conteo_ubicaciones
     SET terminada = p_terminada,
         terminada_por = CASE WHEN p_terminada THEN public.usuario_actual() END,
         terminada_en  = CASE WHEN p_terminada THEN now() END
   WHERE sesion_id = p_sesion AND ubicacion_id = p_ubicacion_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Esa ubicación no es parte de este conteo' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
END;
$$;

-- 7. Resultado del conteo por (ubicación, material) ──────────────────
--  Interna: la usan conteo_diferencias y cerrar_conteo. contado = suma de líneas activas de la
--  ronda más reciente de esa clave; base = stock del sistema al contar (primera línea);
--  actual = stock hoy. contado NULL = tiene stock en una ubicación del conteo y no se contó.
CREATE OR REPLACE FUNCTION public._conteo_claves(p_sesion bigint)
RETURNS TABLE (o_ubicacion_id bigint, o_material_id bigint, o_contado numeric, o_base numeric, o_ronda integer, o_actual numeric, o_aplicada boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH act AS (
    SELECT l.id, l.ubicacion_id, l.material_id, l.ronda, l.cantidad, l.stock_base, l.aplicada
    FROM public.conteo_lineas l
    WHERE l.sesion_id = p_sesion AND NOT l.anulada AND l.material_id IS NOT NULL
  ), rmax AS (
    SELECT a.ubicacion_id, a.material_id, max(a.ronda) AS ronda FROM act a GROUP BY a.ubicacion_id, a.material_id
  ), contados AS (
    SELECT r.ubicacion_id, r.material_id, r.ronda,
           (SELECT sum(a.cantidad) FROM act a
             WHERE a.ubicacion_id = r.ubicacion_id AND a.material_id = r.material_id AND a.ronda = r.ronda) AS contado,
           (SELECT a.stock_base FROM act a
             WHERE a.ubicacion_id = r.ubicacion_id AND a.material_id = r.material_id AND a.ronda = r.ronda
             ORDER BY a.id LIMIT 1) AS base,
           (SELECT bool_and(a.aplicada) FROM act a
             WHERE a.ubicacion_id = r.ubicacion_id AND a.material_id = r.material_id AND a.ronda = r.ronda) AS aplicada
    FROM rmax r
  )
  SELECT c.ubicacion_id, c.material_id, c.contado, c.base, c.ronda, coalesce(s.cantidad, 0), c.aplicada
  FROM contados c
  LEFT JOIN public.stock_ubicacion s ON s.ubicacion_id = c.ubicacion_id AND s.material_id = c.material_id
  UNION ALL
  SELECT s.ubicacion_id, s.material_id, NULL::numeric, NULL::numeric, NULL::integer, s.cantidad, false
  FROM public.stock_ubicacion s
  JOIN public.conteo_ubicaciones cu ON cu.sesion_id = p_sesion AND cu.ubicacion_id = s.ubicacion_id
  JOIN public.materiales m ON m.id = s.material_id AND m.activo
  WHERE s.cantidad > 0
    AND NOT EXISTS (SELECT 1 FROM act a WHERE a.ubicacion_id = s.ubicacion_id AND a.material_id = s.material_id)
  ORDER BY 2, 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._conteo_claves(bigint) FROM PUBLIC, anon, authenticated;

-- Diferencias para quien aprueba (el resto no ve el stock del sistema).
CREATE OR REPLACE FUNCTION public.conteo_diferencias(p_sesion bigint)
RETURNS TABLE (
  o_ubicacion_id bigint, o_ubicacion_codigo text, o_material_id bigint, o_material_codigo text,
  o_descripcion text, o_unidad text, o_contado numeric, o_stock_sistema numeric, o_diferencia numeric,
  o_movido boolean, o_ronda integer, o_aplicada boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia ven las diferencias' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT k.o_ubicacion_id, u.codigo, k.o_material_id, m.codigo, m.descripcion, m.unidad::text,
         k.o_contado, k.o_actual,
         CASE WHEN k.o_contado IS NULL THEN NULL ELSE k.o_contado - k.o_actual END,
         (k.o_base IS NOT NULL AND NOT coalesce(k.o_aplicada, false) AND k.o_base IS DISTINCT FROM k.o_actual),
         k.o_ronda, coalesce(k.o_aplicada, false)
  FROM public._conteo_claves(p_sesion) k
  JOIN public.ubicaciones u ON u.id = k.o_ubicacion_id
  JOIN public.materiales  m ON m.id = k.o_material_id
  ORDER BY u.codigo, m.codigo;
END;
$$;

-- 8. Pedir reconteo ──────────────────────────────────────────────────
--  p_items: [{ubicacion_id, material_id}, ...]; NULL = todas las que tienen diferencia o no se contaron.
CREATE OR REPLACE FUNCTION public.conteo_pedir_reconteo(p_sesion bigint, p_items jsonb DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s     public.conteo_sesiones;
  v_nueva integer;
  v_n     integer;
  v_bad   integer;
  v_pend  integer;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia piden reconteos' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_s FROM public.conteo_sesiones WHERE id = p_sesion FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_s.estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_s.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_pend FROM public.conteo_ubicaciones WHERE sesion_id = p_sesion AND NOT terminada;
  IF v_pend > 0 THEN
    RAISE EXCEPTION 'Faltan % ubicaciones por terminar antes de pedir un reconteo', v_pend USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_pend FROM public.conteo_reconteo r
   WHERE r.sesion_id = p_sesion AND r.ronda = v_s.ronda
     AND NOT EXISTS (SELECT 1 FROM public.conteo_lineas l WHERE l.sesion_id = p_sesion AND l.ubicacion_id = r.ubicacion_id
                       AND l.material_id = r.material_id AND l.ronda = r.ronda AND NOT l.anulada);
  IF v_pend > 0 THEN
    RAISE EXCEPTION 'Aún faltan % materiales del reconteo actual', v_pend USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  v_nueva := v_s.ronda + 1;

  IF p_items IS NULL THEN
    INSERT INTO public.conteo_reconteo (sesion_id, ronda, ubicacion_id, material_id, motivo)
    SELECT p_sesion, v_nueva, k.o_ubicacion_id, k.o_material_id,
           CASE WHEN k.o_contado IS NULL THEN 'no_contado'
                WHEN k.o_base IS DISTINCT FROM k.o_actual THEN 'stock_movido' ELSE 'diferencia' END
    FROM public._conteo_claves(p_sesion) k
    WHERE NOT coalesce(k.o_aplicada, false) AND (k.o_contado IS NULL OR k.o_contado <> k.o_actual);
  ELSE
    SELECT count(*) INTO v_bad
    FROM jsonb_to_recordset(p_items) AS x(ubicacion_id bigint, material_id bigint)
    WHERE NOT EXISTS (SELECT 1 FROM public._conteo_claves(p_sesion) k
                      WHERE k.o_ubicacion_id = x.ubicacion_id AND k.o_material_id = x.material_id);
    IF v_bad > 0 THEN
      RAISE EXCEPTION 'Hay % elementos que no pertenecen a este conteo', v_bad USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    INSERT INTO public.conteo_reconteo (sesion_id, ronda, ubicacion_id, material_id, motivo)
    SELECT p_sesion, v_nueva, k.o_ubicacion_id, k.o_material_id,
           CASE WHEN k.o_contado IS NULL THEN 'no_contado'
                WHEN k.o_base IS DISTINCT FROM k.o_actual THEN 'stock_movido' ELSE 'diferencia' END
    FROM public._conteo_claves(p_sesion) k
    JOIN (SELECT DISTINCT * FROM jsonb_to_recordset(p_items) AS y(ubicacion_id bigint, material_id bigint)) x
      ON x.ubicacion_id = k.o_ubicacion_id AND x.material_id = k.o_material_id;
  END IF;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'No hay nada que recontar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  UPDATE public.conteo_ubicaciones cu SET terminada = false, terminada_por = NULL, terminada_en = NULL
   WHERE cu.sesion_id = p_sesion
     AND EXISTS (SELECT 1 FROM public.conteo_reconteo r WHERE r.sesion_id = p_sesion AND r.ronda = v_nueva AND r.ubicacion_id = cu.ubicacion_id);
  UPDATE public.conteo_sesiones SET ronda = v_nueva, estado = 'en_revision' WHERE id = p_sesion;
  RETURN v_n;
END;
$$;

-- 9. Resolver una línea «por revisar» (material no registrado) ───────
CREATE OR REPLACE FUNCTION public.conteo_resolver_linea(p_linea bigint, p_material_id bigint DEFAULT NULL, p_nota text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_l public.conteo_lineas;
  v_estado text;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia resuelven líneas por revisar' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_l FROM public.conteo_lineas WHERE id = p_linea FOR UPDATE;
  IF NOT FOUND OR v_l.material_id IS NOT NULL OR v_l.anulada THEN
    RAISE EXCEPTION 'La línea no está por revisar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT estado INTO v_estado FROM public.conteo_sesiones WHERE id = v_l.sesion_id FOR SHARE;
  IF v_estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF p_material_id IS NULL THEN
    -- Descartar: queda anotada y fuera del cálculo.
    UPDATE public.conteo_lineas SET anulada = true, resuelta = true,
           resuelta_nota = coalesce(nullif(btrim(p_nota), ''), 'Descartada') WHERE id = p_linea;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.materiales WHERE id = p_material_id AND activo) THEN
      RAISE EXCEPTION 'Material no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
    END IF;
    UPDATE public.conteo_lineas
       SET material_id = p_material_id, resuelta = true,
           resuelta_nota = coalesce(nullif(btrim(p_nota), ''), 'Vinculada a un material'),
           stock_base = coalesce((SELECT s.cantidad FROM public.stock_ubicacion s
                                  WHERE s.material_id = p_material_id AND s.ubicacion_id = v_l.ubicacion_id), 0)
     WHERE id = p_linea;
  END IF;
END;
$$;

-- 10. Cerrar el conteo: ajustes en bloque, todo o nada ───────────────
--  Solo jefe de bodega o Gerencia. Una sola transacción: si algo falla, no se aplica NADA.
--  p_no_contados_en_cero: lo que tiene stock en una ubicación del conteo y no se contó se da por
--  inexistente (queda en 0); en un conteo general, además el stock que sigue en SIN-UBICAR.
--  Sin eso, esos casos quedan para reconteo.
CREATE OR REPLACE FUNCTION public.cerrar_conteo(p_sesion bigint, p_no_contados_en_cero boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s        public.conteo_sesiones;
  v_sin      bigint := public.ubicacion_sin_ubicar();
  k          record;
  r          record;
  v_n        integer;
  v_codes    text;
  v_actual   numeric;
  v_contado  numeric;
  v_diff     numeric;
  v_sin_hay  numeric;
  v_reub     numeric;
  v_rest     numeric;
  v_total    numeric;
  v_mov      bigint;
  v_motivo   text;
  v_nueva    integer;
  c_ajust    integer := 0;
  c_reub     integer := 0;
  c_igual    integer := 0;
  c_recont   integer := 0;
  c_cero     integer := 0;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia cierran un conteo' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_s FROM public.conteo_sesiones WHERE id = p_sesion FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_s.estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_s.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  v_motivo := 'Ajuste por conteo ' || v_s.folio;
  v_nueva  := v_s.ronda + 1;

  SELECT count(*) INTO v_n FROM public.conteo_ubicaciones WHERE sesion_id = p_sesion AND NOT terminada;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Faltan % ubicaciones por terminar', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_n FROM public.conteo_lineas
   WHERE sesion_id = p_sesion AND material_id IS NULL AND herramienta_id IS NULL AND NOT anulada AND NOT resuelta;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % líneas «por revisar» (materiales no registrados): vincúlalas a un material o descártalas antes de cerrar', v_n
      USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_n FROM public.conteo_reconteo q
   WHERE q.sesion_id = p_sesion AND q.ronda = v_s.ronda
     AND NOT EXISTS (SELECT 1 FROM public.conteo_lineas l WHERE l.sesion_id = p_sesion AND l.ubicacion_id = q.ubicacion_id
                       AND l.material_id = q.material_id AND l.ronda = q.ronda AND NOT l.anulada);
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Aún faltan % materiales del reconteo', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  -- Materiales dados de baja con conteo: el cierre se detiene antes de tocar nada.
  SELECT string_agg(DISTINCT m.codigo, ', ') INTO v_codes
  FROM public._conteo_claves(p_sesion) c JOIN public.materiales m ON m.id = c.o_material_id
  WHERE NOT m.activo;
  IF v_codes IS NOT NULL THEN
    RAISE EXCEPTION 'Hay materiales dados de baja con conteo (%): vuélvelos a activar o descarta esas líneas', v_codes
      USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  FOR k IN SELECT * FROM public._conteo_claves(p_sesion) c WHERE NOT coalesce(c.o_aplicada, false) LOOP
    -- Siempre se vuelve a leer el stock real justo antes de tocarlo.
    PERFORM 1 FROM public.materiales WHERE id = k.o_material_id FOR UPDATE;
    SELECT coalesce((SELECT s.cantidad FROM public.stock_ubicacion s
                     WHERE s.material_id = k.o_material_id AND s.ubicacion_id = k.o_ubicacion_id), 0) INTO v_actual;

    IF k.o_contado IS NULL THEN
      IF NOT p_no_contados_en_cero THEN
        INSERT INTO public.conteo_reconteo (sesion_id, ronda, ubicacion_id, material_id, motivo)
        VALUES (p_sesion, v_nueva, k.o_ubicacion_id, k.o_material_id, 'no_contado') ON CONFLICT DO NOTHING;
        INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, resultado)
        VALUES (p_sesion, v_s.ronda, k.o_ubicacion_id, k.o_material_id, NULL, v_actual, 'a_reconteo');
        c_recont := c_recont + 1;
        CONTINUE;
      END IF;
      v_contado := 0;
    ELSE
      IF v_actual IS DISTINCT FROM k.o_base THEN
        -- El stock se movió después de contar: no se pisa, se vuelve a contar.
        INSERT INTO public.conteo_reconteo (sesion_id, ronda, ubicacion_id, material_id, motivo)
        VALUES (p_sesion, v_nueva, k.o_ubicacion_id, k.o_material_id, 'stock_movido') ON CONFLICT DO NOTHING;
        INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, resultado)
        VALUES (p_sesion, v_s.ronda, k.o_ubicacion_id, k.o_material_id, k.o_contado, v_actual, 'a_reconteo');
        c_recont := c_recont + 1;
        CONTINUE;
      END IF;
      v_contado := k.o_contado;
    END IF;

    v_diff := v_contado - v_actual;
    v_mov := NULL; v_reub := 0;

    IF v_diff = 0 THEN
      INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, resultado)
      VALUES (p_sesion, v_s.ronda, k.o_ubicacion_id, k.o_material_id, v_contado, v_actual, 0, 'sin_diferencia');
      UPDATE public.conteo_lineas SET aplicada = true
       WHERE sesion_id = p_sesion AND ubicacion_id = k.o_ubicacion_id AND material_id = k.o_material_id AND ronda = k.o_ronda AND NOT anulada;
      c_igual := c_igual + 1;
      CONTINUE;
    END IF;

    IF v_diff > 0 THEN
      -- Lo que sobra primero se explica con stock que estaba «sin ubicar» (se reubica, no es ajuste).
      SELECT coalesce((SELECT s.cantidad FROM public.stock_ubicacion s
                       WHERE s.material_id = k.o_material_id AND s.ubicacion_id = v_sin), 0) INTO v_sin_hay;
      v_reub := least(v_diff, v_sin_hay);
      IF v_reub > 0 THEN
        PERFORM public.mover_entre_ubicaciones(k.o_material_id, v_sin, k.o_ubicacion_id, v_reub, 'Ubicado por conteo ' || v_s.folio, true);
        c_reub := c_reub + 1;
      END IF;
    END IF;
    v_rest := v_diff - v_reub;

    IF v_rest <> 0 THEN
      SELECT m.stock_actual INTO v_total FROM public.materiales m WHERE m.id = k.o_material_id;
      SELECT x.o_movimiento_id INTO v_mov FROM public.registrar_movimiento(
        k.o_material_id, 'ajuste', v_total + v_rest, NULL, v_motivo, NULL, NULL, false, NULL, k.o_ubicacion_id) x;
      c_ajust := c_ajust + 1;
    END IF;

    INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, reubicado, resultado, movimiento_id)
    VALUES (p_sesion, v_s.ronda, k.o_ubicacion_id, k.o_material_id, v_contado, v_actual, v_diff, v_reub,
            CASE WHEN v_rest <> 0 THEN 'ajustado' ELSE 'reubicado' END, v_mov);
    UPDATE public.conteo_lineas SET aplicada = true
     WHERE sesion_id = p_sesion AND ubicacion_id = k.o_ubicacion_id AND material_id = k.o_material_id AND ronda = k.o_ronda AND NOT anulada;
  END LOOP;

  -- Conteo general: lo que sigue «sin ubicar» no se encontró en ningún estante → a cero (solo si se pidió
  -- y no hay reconteos pendientes, que podrían todavía ubicar parte de ese stock).
  IF v_s.es_general AND p_no_contados_en_cero AND c_recont = 0 AND v_sin IS NOT NULL THEN
    FOR r IN
      SELECT s.material_id, s.cantidad
      FROM public.stock_ubicacion s JOIN public.materiales m ON m.id = s.material_id AND m.activo
      WHERE s.ubicacion_id = v_sin AND s.cantidad > 0
      ORDER BY s.material_id
    LOOP
      PERFORM 1 FROM public.materiales WHERE id = r.material_id FOR UPDATE;
      SELECT m.stock_actual INTO v_total FROM public.materiales m WHERE m.id = r.material_id;
      SELECT x.o_movimiento_id INTO v_mov FROM public.registrar_movimiento(
        r.material_id, 'ajuste', v_total - r.cantidad, NULL, v_motivo || ' (no encontrado en ningún estante)', NULL, NULL, false, NULL, v_sin) x;
      INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, resultado, movimiento_id)
      VALUES (p_sesion, v_s.ronda, v_sin, r.material_id, 0, r.cantidad, -r.cantidad, 'sin_ubicar_a_cero', v_mov);
      c_cero := c_cero + 1;
    END LOOP;
  END IF;

  IF c_recont > 0 THEN
    UPDATE public.conteo_ubicaciones cu SET terminada = false, terminada_por = NULL, terminada_en = NULL
     WHERE cu.sesion_id = p_sesion
       AND EXISTS (SELECT 1 FROM public.conteo_reconteo q WHERE q.sesion_id = p_sesion AND q.ronda = v_nueva AND q.ubicacion_id = cu.ubicacion_id);
    UPDATE public.conteo_sesiones SET ronda = v_nueva, estado = 'en_revision' WHERE id = p_sesion;
  ELSE
    UPDATE public.conteo_sesiones
       SET estado = 'cerrada', cerrado_por = auth.uid(), cerrado_por_nombre = public.usuario_actual(), cerrado_en = now()
     WHERE id = p_sesion;
  END IF;

  RETURN jsonb_build_object(
    'estado', CASE WHEN c_recont > 0 THEN 'en_revision' ELSE 'cerrada' END,
    'ajustados', c_ajust, 'reubicados', c_reub, 'sin_diferencia', c_igual,
    'a_reconteo', c_recont, 'sin_ubicar_a_cero', c_cero,
    'ronda', CASE WHEN c_recont > 0 THEN v_nueva ELSE v_s.ronda END);
END;
$$;

-- 11. Anular un conteo (no toca stock) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.conteo_anular(p_sesion bigint, p_motivo text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_estado text;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia anulan un conteo' USING ERRCODE = '42501';
  END IF;
  SELECT estado INTO v_estado FROM public.conteo_sesiones WHERE id = p_sesion FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conteo no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_estado NOT IN ('abierta', 'en_revision') THEN
    RAISE EXCEPTION 'El conteo ya está %', v_estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  UPDATE public.conteo_sesiones
     SET estado = 'anulada', cerrado_por = auth.uid(), cerrado_por_nombre = public.usuario_actual(), cerrado_en = now(),
         notas = coalesce(notas || E'\n', '') || 'Anulado: ' || coalesce(nullif(btrim(p_motivo), ''), 'sin motivo')
   WHERE id = p_sesion;
END;
$$;

-- 11b. El conteo pasa a «activo» (interruptor por módulo) ────────────
--  Solo si sigue como lo sembró la migración de módulos (nadie lo cambió a mano: actualizado_por vacío).
--  Si el Administrador de software lo apaga o lo enciende en /admin/modulos, esta migración no lo pisa.
DO $$
BEGIN
  IF to_regclass('public.modulos_estado') IS NOT NULL THEN
    UPDATE public.modulos_estado
       SET estado = 'activo', actualizado_en = now()
     WHERE clave = 'conteo' AND estado = 'en_desarrollo' AND actualizado_por IS NULL;
  END IF;
END $$;

-- 12. Permisos de ejecución ──────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.crear_conteo(text,bigint,bigint[],uuid[],boolean,text)',
    'public.conteo_asignar(bigint,uuid[])',
    'public.conteo_agregar_ubicaciones(bigint,bigint[])',
    'public.conteo_candidatos()',
    'public.guardar_conteo_linea(uuid,bigint,bigint,bigint,numeric,text,text,text)',
    'public.conteo_terminar_ubicacion(bigint,bigint,boolean)',
    'public.conteo_diferencias(bigint)',
    'public.conteo_pedir_reconteo(bigint,jsonb)',
    'public.conteo_resolver_linea(bigint,bigint,text)',
    'public.cerrar_conteo(bigint,boolean)',
    'public.conteo_anular(bigint,text)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
