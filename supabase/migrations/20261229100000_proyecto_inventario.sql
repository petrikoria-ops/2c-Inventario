-- =====================================================================
--  Proyecto de inventario (bodega)  — capa de PLANIFICACIÓN sobre el motor de conteo (fase 2)
--
--  Requiere 20261226110000_conteo_inventario.sql y 20261227100000_ingresos.sql (folio IN).
--
--  Qué agrega:
--   · Folio INV-AAAA-NNN (siguiente_folio conserva EH, VD, SC, PB, SA, CT, IN y suma INV).
--   · inventario_proyectos (cabecera, estados, tolerancia) 1:1 con una conteo_sesiones general; etapas,
--     zonas (ubicaciones + personas), productos propuestos, decisiones del jefe y BITÁCORA inmutable.
--   · Columnas nuevas en el conteo: estado del ítem (bueno/dañado/obsoleto), nota, foto, producto propuesto,
--     «ubicación vacía». La zona de cada contador se hace cumplir en la base (trigger).
--   · cerrar_conteo se REDEFINE (misma firma): para una sesión de proyecto respeta las decisiones por ítem
--     (confirmar 0 / dejar igual) y deja el folio INV en el motivo del ajuste. Para un conteo suelto (CT) se
--     comporta exactamente igual que antes.
--   · Módulo de permisos `inventario_general` (semilla en permisos_puesto, estado «en_desarrollo»).
--   · Bucket privado `inventario-fotos`.
--
--  Reglas que NO cambian: el stock solo se mueve con registrar_movimiento (ajuste con el folio en el motivo);
--  nadie escribe estas tablas directo (todo por funciones SECURITY DEFINER); el conteo sigue a ciegas
--  (conteo_lineas.stock_base no es legible).
--
--  Aprueba / cierra / resuelve productos nuevos / decide no contados: Encargado de bodega y Gerencia
--  (puede_aprobar_conteo). Arma plan y zonas: puede_gestionar_ubicaciones. Cuenta: quien está asignado a la
--  zona de esa ubicación (o quien aprueba).
--
--  ORDEN DE DESPLIEGUE: después de 20261228100000_picking.sql y ANTES del código. Idempotente.
--  Ojo: esta migración redefine siguiente_folio y cerrar_conteo; no vuelvas a pegar una más antigua después.
-- =====================================================================

-- 1. Folio INV ───────────────────────────────────────────────────────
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
  IF p_prefijo IS NULL OR p_prefijo NOT IN ('EH', 'VD', 'SC', 'PB', 'SA', 'CT', 'IN', 'INV') THEN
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
      WHEN 'EH'  THEN EXISTS (SELECT 1 FROM public.entregas_herramientas          WHERE numero = v_folio)
      WHEN 'VD'  THEN EXISTS (SELECT 1 FROM public.vales_despacho                 WHERE numero = v_folio)
      WHEN 'SC'  THEN EXISTS (SELECT 1 FROM public.solicitudes_compra             WHERE numero = v_folio)
      WHEN 'PB'  THEN EXISTS (SELECT 1 FROM public.pedidos_bodega                 WHERE numero = v_folio)
      WHEN 'SA'  THEN EXISTS (SELECT 1 FROM public.solicitudes_ajuste_inventario  WHERE numero = v_folio)
      WHEN 'CT'  THEN EXISTS (SELECT 1 FROM public.conteo_sesiones                WHERE folio  = v_folio)
      WHEN 'INV' THEN EXISTS (SELECT 1 FROM public.inventario_proyectos           WHERE folio  = v_folio)
      ELSE            EXISTS (SELECT 1 FROM public.recepciones                    WHERE folio  = v_folio)
    END;
    EXIT WHEN NOT v_ocupado;
  END LOOP;

  UPDATE public.folio_contadores SET ultimo = v_ultimo WHERE prefijo = p_prefijo AND anio = v_anio;
  RETURN v_folio;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.siguiente_folio(text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.siguiente_folio(text) TO authenticated, service_role;

-- 2. Prefijo de código por categoría (para los productos nuevos) ─────
--  Nullable y SIN sembrar: los prefijos reales de producción están «por verificar».
ALTER TABLE public.categorias ADD COLUMN IF NOT EXISTS prefijo_codigo text;
DO $$ BEGIN
  ALTER TABLE public.categorias
    ADD CONSTRAINT categorias_prefijo_codigo_ck CHECK (prefijo_codigo IS NULL OR prefijo_codigo ~ '^[A-Z]{2,5}$');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 3. Tablas ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.inventario_proyectos (
  id                  bigserial PRIMARY KEY,
  folio               text NOT NULL UNIQUE,
  client_id           uuid UNIQUE,
  nombre              text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 2 AND 80),
  lugar_id            bigint NOT NULL REFERENCES public.lugares(id),
  responsable_id      uuid REFERENCES public.perfiles(id),
  responsable_nombre  text,
  estado              text NOT NULL DEFAULT 'borrador'
                        CHECK (estado IN ('borrador', 'en_preparacion', 'en_conteo', 'en_revision', 'cerrado', 'anulado')),
  es_general          boolean NOT NULL DEFAULT true,
  alcance             text CHECK (alcance IS NULL OR length(alcance) <= 500),
  notas               text CHECK (notas IS NULL OR length(notas) <= 2000),
  fecha_plan_inicio   date,
  fecha_plan_fin      date,
  fecha_real_inicio   date,
  fecha_real_fin      date,
  tolerancia_pct      numeric NOT NULL DEFAULT 0 CHECK (tolerancia_pct >= 0 AND tolerancia_pct <= 100),
  tolerancia_abs      numeric NOT NULL DEFAULT 0 CHECK (tolerancia_abs >= 0),
  sesion_id           bigint UNIQUE REFERENCES public.conteo_sesiones(id),
  motivo_anulacion    text,
  creado_por          uuid,
  creado_por_nombre   text,
  creado_en           timestamptz NOT NULL DEFAULT now(),
  cerrado_por         uuid,
  cerrado_por_nombre  text,
  cerrado_en          timestamptz,
  CHECK (fecha_plan_inicio IS NULL OR fecha_plan_fin IS NULL OR fecha_plan_fin >= fecha_plan_inicio)
);

CREATE TABLE IF NOT EXISTS public.inventario_etapas (
  id                  bigserial PRIMARY KEY,
  proyecto_id         bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  orden               integer NOT NULL CHECK (orden BETWEEN 1 AND 20),
  nombre              text NOT NULL,
  modo                text NOT NULL DEFAULT 'manual' CHECK (modo IN ('manual', 'calculada')),
  responsable_id      uuid REFERENCES public.perfiles(id),
  responsable_nombre  text,
  fecha_plan          date,
  pct_manual          numeric NOT NULL DEFAULT 0 CHECK (pct_manual >= 0 AND pct_manual <= 100),
  notas               text CHECK (notas IS NULL OR length(notas) <= 500),
  UNIQUE (proyecto_id, orden)
);

CREATE TABLE IF NOT EXISTS public.inventario_zonas (
  id                  bigserial PRIMARY KEY,
  proyecto_id         bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  nombre              text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 2 AND 40),
  aprobada_por        uuid,
  aprobada_por_nombre text,
  aprobada_en         timestamptz,
  creado_en           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventario_zona_nombre ON public.inventario_zonas (proyecto_id, lower(btrim(nombre)));

CREATE TABLE IF NOT EXISTS public.inventario_zona_ubicaciones (
  zona_id       bigint NOT NULL REFERENCES public.inventario_zonas(id),
  proyecto_id   bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  ubicacion_id  bigint NOT NULL REFERENCES public.ubicaciones(id),
  PRIMARY KEY (proyecto_id, ubicacion_id)          -- una ubicación en una sola zona por proyecto
);
CREATE INDEX IF NOT EXISTS idx_inv_zona_ub_zona ON public.inventario_zona_ubicaciones (zona_id);

CREATE TABLE IF NOT EXISTS public.inventario_zona_asignados (
  zona_id       bigint NOT NULL REFERENCES public.inventario_zonas(id),
  proyecto_id   bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  usuario_id    uuid   NOT NULL REFERENCES public.perfiles(id),
  nombre        text,
  PRIMARY KEY (zona_id, usuario_id)
);
CREATE INDEX IF NOT EXISTS idx_inv_zona_asig_usuario ON public.inventario_zona_asignados (usuario_id, proyecto_id);

CREATE TABLE IF NOT EXISTS public.inventario_propuestos (
  id                bigserial PRIMARY KEY,
  proyecto_id       bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  client_id         uuid NOT NULL UNIQUE,
  descripcion       text NOT NULL CHECK (length(btrim(descripcion)) BETWEEN 3 AND 200),
  unidad            text NOT NULL CHECK (length(btrim(unidad)) BETWEEN 1 AND 10),
  categoria_id      bigint REFERENCES public.categorias(id),
  marca_ref         text CHECK (marca_ref IS NULL OR length(marca_ref) <= 120),
  codigo_barras     text CHECK (codigo_barras IS NULL OR length(codigo_barras) <= 60),
  foto_path         text CHECK (foto_path IS NULL OR length(foto_path) <= 200),
  estado            text NOT NULL DEFAULT 'propuesto' CHECK (estado IN ('propuesto', 'creado', 'asociado', 'descartado')),
  material_id       bigint REFERENCES public.materiales(id),
  motivo            text,
  propuesto_por     uuid,
  propuesto_nombre  text,
  creado_en         timestamptz NOT NULL DEFAULT now(),
  resuelto_por      uuid,
  resuelto_nombre   text,
  resuelto_en       timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventario_propuesto_pend
  ON public.inventario_propuestos (proyecto_id, lower(btrim(descripcion)), lower(btrim(unidad))) WHERE estado = 'propuesto';

-- Decisiones del jefe sobre lo no contado (cero / dejar) y sobre diferencias que acepta sin reconteo.
CREATE TABLE IF NOT EXISTS public.inventario_decisiones (
  proyecto_id    bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  ubicacion_id   bigint NOT NULL REFERENCES public.ubicaciones(id),
  material_id    bigint NOT NULL REFERENCES public.materiales(id),
  decision       text   NOT NULL CHECK (decision IN ('cero', 'dejar', 'aceptar')),
  nota           text,
  decidido_por   uuid,
  decidido_nombre text,
  decidido_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (proyecto_id, ubicacion_id, material_id)
);

-- Bitácora: solo se inserta (quién, qué, cuándo, valor anterior y nuevo).
CREATE TABLE IF NOT EXISTS public.inventario_bitacora (
  id              bigserial PRIMARY KEY,
  proyecto_id     bigint NOT NULL REFERENCES public.inventario_proyectos(id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  usuario_id      uuid,
  usuario_nombre  text,
  accion          text NOT NULL,
  entidad         text NOT NULL,
  entidad_id      text,
  antes           jsonb,
  despues         jsonb,
  nota            text
);
CREATE INDEX IF NOT EXISTS idx_inv_bitacora_proyecto ON public.inventario_bitacora (proyecto_id, id);

CREATE OR REPLACE FUNCTION public._inv_bitacora_inmutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'inventario_bitacora es de solo inserción' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS inventario_bitacora_inmutable ON public.inventario_bitacora;
CREATE TRIGGER inventario_bitacora_inmutable
  BEFORE UPDATE OR DELETE ON public.inventario_bitacora
  FOR EACH ROW EXECUTE FUNCTION public._inv_bitacora_inmutable();

-- 4. Columnas nuevas del conteo ──────────────────────────────────────
ALTER TABLE public.conteo_lineas
  ADD COLUMN IF NOT EXISTS estado_item  text NOT NULL DEFAULT 'bueno' CHECK (estado_item IN ('bueno', 'danado', 'obsoleto')),
  ADD COLUMN IF NOT EXISTS nota         text CHECK (nota IS NULL OR length(nota) <= 300),
  ADD COLUMN IF NOT EXISTS foto_path    text CHECK (foto_path IS NULL OR length(foto_path) <= 200),
  ADD COLUMN IF NOT EXISTS propuesto_id bigint REFERENCES public.inventario_propuestos(id),
  ADD COLUMN IF NOT EXISTS base_tardia  boolean NOT NULL DEFAULT false;   -- stock_base tomado al asociar, no al contar
CREATE INDEX IF NOT EXISTS idx_conteo_lineas_propuesto ON public.conteo_lineas (propuesto_id) WHERE propuesto_id IS NOT NULL;

ALTER TABLE public.conteo_ubicaciones ADD COLUMN IF NOT EXISTS vacia boolean NOT NULL DEFAULT false;

-- El resultado «dejado_igual» (el jefe dejó el stock como estaba) entra en el CHECK de conteo_ajustes.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.conteo_ajustes'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%sin_ubicar_a_cero%'
             AND pg_get_constraintdef(oid) NOT LIKE '%dejado_igual%'
  LOOP
    EXECUTE format('ALTER TABLE public.conteo_ajustes DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.conteo_ajustes'::regclass AND conname = 'conteo_ajustes_resultado_ck') THEN
    ALTER TABLE public.conteo_ajustes ADD CONSTRAINT conteo_ajustes_resultado_ck
      CHECK (resultado IN ('sin_diferencia', 'ajustado', 'reubicado', 'a_reconteo', 'sin_ubicar_a_cero', 'dejado_igual'));
  END IF;
END $$;

-- 5. Quién ve qué (RLS) ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.inventario_acceso(p_proyecto bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.puede_gestionar_ubicaciones() OR public.puede_aprobar_conteo()
      OR EXISTS (SELECT 1 FROM public.inventario_zona_asignados z
                 JOIN public.perfiles p ON p.id = z.usuario_id AND p.activo
                 WHERE z.proyecto_id = p_proyecto AND z.usuario_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.inventario_ve_gestion()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.puede_gestionar_ubicaciones() OR public.puede_aprobar_conteo();
$$;

-- ¿Puede esta persona contar en esa ubicación del proyecto? Quien aprueba, en cualquiera; el resto, en su zona.
CREATE OR REPLACE FUNCTION public._inv_en_mi_zona(p_proyecto bigint, p_ubicacion bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.puede_aprobar_conteo()
      OR EXISTS (SELECT 1
                 FROM public.inventario_zona_asignados za
                 JOIN public.inventario_zona_ubicaciones zu ON zu.zona_id = za.zona_id
                 JOIN public.perfiles p ON p.id = za.usuario_id AND p.activo
                 WHERE za.proyecto_id = p_proyecto AND za.usuario_id = auth.uid() AND zu.ubicacion_id = p_ubicacion);
$$;

ALTER TABLE public.inventario_proyectos         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_etapas            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_zonas             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_zona_ubicaciones  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_zona_asignados    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_propuestos        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_decisiones        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_bitacora          ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "inv_proyectos_leer"  ON public.inventario_proyectos;
DROP POLICY IF EXISTS "inv_etapas_leer"     ON public.inventario_etapas;
DROP POLICY IF EXISTS "inv_zonas_leer"      ON public.inventario_zonas;
DROP POLICY IF EXISTS "inv_zona_ub_leer"    ON public.inventario_zona_ubicaciones;
DROP POLICY IF EXISTS "inv_zona_asig_leer"  ON public.inventario_zona_asignados;
DROP POLICY IF EXISTS "inv_propuestos_leer" ON public.inventario_propuestos;
DROP POLICY IF EXISTS "inv_decisiones_leer" ON public.inventario_decisiones;
DROP POLICY IF EXISTS "inv_bitacora_leer"   ON public.inventario_bitacora;
CREATE POLICY "inv_proyectos_leer"  ON public.inventario_proyectos        FOR SELECT TO authenticated USING (public.inventario_acceso(id));
CREATE POLICY "inv_etapas_leer"     ON public.inventario_etapas           FOR SELECT TO authenticated USING (public.inventario_acceso(proyecto_id));
CREATE POLICY "inv_zonas_leer"      ON public.inventario_zonas            FOR SELECT TO authenticated USING (public.inventario_acceso(proyecto_id));
CREATE POLICY "inv_zona_ub_leer"    ON public.inventario_zona_ubicaciones FOR SELECT TO authenticated USING (public.inventario_acceso(proyecto_id));
CREATE POLICY "inv_zona_asig_leer"  ON public.inventario_zona_asignados   FOR SELECT TO authenticated USING (public.inventario_acceso(proyecto_id));
CREATE POLICY "inv_propuestos_leer" ON public.inventario_propuestos       FOR SELECT TO authenticated USING (public.inventario_acceso(proyecto_id));
CREATE POLICY "inv_decisiones_leer" ON public.inventario_decisiones       FOR SELECT TO authenticated USING (public.puede_aprobar_conteo());
CREATE POLICY "inv_bitacora_leer"   ON public.inventario_bitacora         FOR SELECT TO authenticated USING (public.inventario_ve_gestion());

REVOKE ALL ON public.inventario_proyectos, public.inventario_etapas, public.inventario_zonas,
              public.inventario_zona_ubicaciones, public.inventario_zona_asignados, public.inventario_propuestos,
              public.inventario_decisiones, public.inventario_bitacora FROM anon, authenticated;
GRANT SELECT ON public.inventario_proyectos, public.inventario_etapas, public.inventario_zonas,
                public.inventario_zona_ubicaciones, public.inventario_zona_asignados, public.inventario_propuestos,
                public.inventario_decisiones, public.inventario_bitacora TO authenticated;
-- Las columnas nuevas de las líneas son legibles (stock_base y base_tardia siguen cerradas: conteo a ciegas).
GRANT SELECT (estado_item, nota, foto_path, propuesto_id) ON public.conteo_lineas TO authenticated;

-- 6. Auxiliares internos ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._inv_log(
  p_proyecto bigint, p_accion text, p_entidad text, p_entidad_id text,
  p_antes jsonb, p_despues jsonb, p_nota text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.inventario_bitacora (proyecto_id, usuario_id, usuario_nombre, accion, entidad, entidad_id, antes, despues, nota)
  VALUES (p_proyecto, auth.uid(), public.usuario_actual(), p_accion, p_entidad, p_entidad_id, p_antes, p_despues, p_nota);
END;
$$;

-- Estado de una zona, calculado de los datos reales del conteo.
CREATE OR REPLACE FUNCTION public._inv_zona_estado(p_zona bigint)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_z      public.inventario_zonas;
  v_p      public.inventario_proyectos;
  v_total  integer;
  v_term   integer;
  v_ronda  integer := 1;
  v_rec    boolean := false;
  v_pend   boolean := false;
  v_lin    boolean;
BEGIN
  SELECT * INTO v_z FROM public.inventario_zonas WHERE id = p_zona;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = v_z.proyecto_id;

  SELECT count(*), count(*) FILTER (WHERE coalesce(cu.terminada, false))
    INTO v_total, v_term
  FROM public.inventario_zona_ubicaciones zu
  LEFT JOIN public.conteo_ubicaciones cu ON cu.sesion_id = v_p.sesion_id AND cu.ubicacion_id = zu.ubicacion_id
  WHERE zu.zona_id = p_zona;

  IF v_total = 0 OR v_p.sesion_id IS NULL THEN RETURN 'pendiente'; END IF;

  SELECT s.ronda INTO v_ronda FROM public.conteo_sesiones s WHERE s.id = v_p.sesion_id;
  IF v_ronda > 1 THEN
    SELECT EXISTS (SELECT 1 FROM public.conteo_reconteo q
                   JOIN public.inventario_zona_ubicaciones zu ON zu.zona_id = p_zona AND zu.ubicacion_id = q.ubicacion_id
                   WHERE q.sesion_id = v_p.sesion_id AND q.ronda = v_ronda) INTO v_rec;
    SELECT EXISTS (SELECT 1 FROM public.conteo_reconteo q
                   JOIN public.inventario_zona_ubicaciones zu ON zu.zona_id = p_zona AND zu.ubicacion_id = q.ubicacion_id
                   WHERE q.sesion_id = v_p.sesion_id AND q.ronda = v_ronda
                     AND NOT EXISTS (SELECT 1 FROM public.conteo_lineas l
                                     WHERE l.sesion_id = v_p.sesion_id AND l.ubicacion_id = q.ubicacion_id
                                       AND l.material_id = q.material_id AND l.ronda = q.ronda AND NOT l.anulada)) INTO v_pend;
  END IF;

  IF v_z.aprobada_en IS NOT NULL AND v_term = v_total AND NOT v_pend THEN RETURN 'aprobada'; END IF;
  IF v_rec AND (v_pend OR v_term < v_total) THEN RETURN 'en_reconteo'; END IF;
  IF v_term = v_total THEN RETURN 'contada'; END IF;
  SELECT v_term > 0 OR EXISTS (SELECT 1 FROM public.conteo_lineas l
                               JOIN public.inventario_zona_ubicaciones zu ON zu.zona_id = p_zona AND zu.ubicacion_id = l.ubicacion_id
                               WHERE l.sesion_id = v_p.sesion_id AND NOT l.anulada) INTO v_lin;
  RETURN CASE WHEN v_lin THEN 'contando' ELSE 'pendiente' END;
END;
$$;

-- Resultado por (ubicación, material) con tolerancia, «movido» y decisión del jefe.
CREATE OR REPLACE FUNCTION public._inv_claves(p_proyecto bigint)
RETURNS TABLE (
  o_ubicacion_id bigint, o_material_id bigint, o_contado numeric, o_base numeric, o_ronda integer,
  o_actual numeric, o_aplicada boolean, o_fuera boolean, o_movido boolean, o_decision text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_p public.inventario_proyectos;
BEGIN
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND OR v_p.sesion_id IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT k.o_ubicacion_id, k.o_material_id, k.o_contado, k.o_base, k.o_ronda, k.o_actual,
         coalesce(k.o_aplicada, false),
         -- Lo contado de un producto nuevo (propuesto) no es una «diferencia» a recontar: se revisa en su propio paso.
         (k.o_contado IS NOT NULL
          AND NOT (abs(k.o_contado - k.o_actual) <= v_p.tolerancia_abs
                   OR (k.o_actual > 0 AND abs(k.o_contado - k.o_actual) * 100 / k.o_actual <= v_p.tolerancia_pct))
          AND NOT EXISTS (SELECT 1 FROM public.conteo_lineas l
                          WHERE l.sesion_id = v_p.sesion_id AND l.ubicacion_id = k.o_ubicacion_id AND l.material_id = k.o_material_id
                            AND l.propuesto_id IS NOT NULL AND NOT l.anulada)),
         (k.o_base IS NOT NULL AND NOT coalesce(k.o_aplicada, false) AND k.o_base IS DISTINCT FROM k.o_actual),
         d.decision
  FROM public._conteo_claves(v_p.sesion_id) k
  LEFT JOIN public.inventario_decisiones d
         ON d.proyecto_id = p_proyecto AND d.ubicacion_id = k.o_ubicacion_id AND d.material_id = k.o_material_id;
END;
$$;

-- No contados: stock en una ubicación del proyecto sin conteo, y (en un proyecto general) lo que quedaría
-- «sin ubicar» después de reubicar lo encontrado. Nunca pasan a 0 solos.
CREATE OR REPLACE FUNCTION public._inv_no_contados(p_proyecto bigint)
RETURNS TABLE (o_ubicacion_id bigint, o_material_id bigint, o_stock numeric, o_decision text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p   public.inventario_proyectos;
  v_sin bigint := public.ubicacion_sin_ubicar();
BEGIN
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND OR v_p.sesion_id IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH k AS MATERIALIZED (SELECT * FROM public._inv_claves(p_proyecto))
  SELECT k.o_ubicacion_id, k.o_material_id, k.o_actual, k.o_decision
  FROM k WHERE k.o_contado IS NULL AND NOT k.o_aplicada
  UNION ALL
  SELECT v_sin, s.material_id,
         s.cantidad - least(s.cantidad, coalesce((SELECT sum(greatest(x.o_contado - x.o_actual, 0)) FROM k x
                                                  WHERE x.o_material_id = s.material_id AND x.o_contado IS NOT NULL AND NOT x.o_aplicada), 0)),
         d.decision
  FROM public.stock_ubicacion s
  JOIN public.materiales m ON m.id = s.material_id AND m.activo
  LEFT JOIN public.inventario_decisiones d ON d.proyecto_id = p_proyecto AND d.ubicacion_id = v_sin AND d.material_id = s.material_id
  WHERE v_p.es_general AND v_sin IS NOT NULL AND s.ubicacion_id = v_sin AND s.cantidad > 0
    AND s.cantidad - least(s.cantidad, coalesce((SELECT sum(greatest(x.o_contado - x.o_actual, 0)) FROM k x
                                                 WHERE x.o_material_id = s.material_id AND x.o_contado IS NOT NULL AND NOT x.o_aplicada), 0)) > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public._inv_sync_asignados(p_proyecto bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_ses bigint;
BEGIN
  SELECT sesion_id INTO v_ses FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF v_ses IS NULL THEN RETURN; END IF;
  INSERT INTO public.conteo_asignados (sesion_id, usuario_id, nombre)
  SELECT DISTINCT v_ses, za.usuario_id, p.nombre_completo
  FROM public.inventario_zona_asignados za JOIN public.perfiles p ON p.id = za.usuario_id AND p.activo
  WHERE za.proyecto_id = p_proyecto
  ON CONFLICT (sesion_id, usuario_id) DO NOTHING;
  DELETE FROM public.conteo_asignados ca
   WHERE ca.sesion_id = v_ses
     AND NOT EXISTS (SELECT 1 FROM public.inventario_zona_asignados za WHERE za.proyecto_id = p_proyecto AND za.usuario_id = ca.usuario_id);
END;
$$;

-- 7. Cumplir la zona en la base ──────────────────────────────────────
--  Toda línea de conteo de una sesión de proyecto: el proyecto debe estar «en conteo» y la persona debe
--  estar asignada a la zona de esa ubicación (quien aprueba, en cualquiera). Una línea nueva en una
--  ubicación marcada «vacía» la desmarca. Cubre también la llamada directa a guardar_conteo_linea.
CREATE OR REPLACE FUNCTION public._inv_guardia_linea()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_p public.inventario_proyectos;
BEGIN
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE sesion_id = NEW.sesion_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF v_p.estado <> 'en_conteo' THEN
    RAISE EXCEPTION 'El inventario % está % y no recibe líneas', v_p.folio, v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF NOT public._inv_en_mi_zona(v_p.id, NEW.ubicacion_id) THEN
    RAISE EXCEPTION 'No estás asignado a la zona de esa ubicación' USING ERRCODE = '42501';
  END IF;
  UPDATE public.conteo_ubicaciones SET vacia = false
   WHERE sesion_id = NEW.sesion_id AND ubicacion_id = NEW.ubicacion_id AND vacia;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS inv_guardia_linea ON public.conteo_lineas;
CREATE TRIGGER inv_guardia_linea
  BEFORE INSERT ON public.conteo_lineas
  FOR EACH ROW EXECUTE FUNCTION public._inv_guardia_linea();

-- Si una ubicación terminada se reabre, la aprobación de su zona deja de valer.
CREATE OR REPLACE FUNCTION public._inv_revocar_aprobacion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE z record;
BEGIN
  FOR z IN
    SELECT iz.id, iz.proyecto_id, iz.nombre
    FROM public.inventario_zona_ubicaciones zu
    JOIN public.inventario_zonas iz ON iz.id = zu.zona_id AND iz.aprobada_en IS NOT NULL
    JOIN public.inventario_proyectos p ON p.id = zu.proyecto_id AND p.sesion_id = NEW.sesion_id
    WHERE zu.ubicacion_id = NEW.ubicacion_id
  LOOP
    UPDATE public.inventario_zonas SET aprobada_por = NULL, aprobada_por_nombre = NULL, aprobada_en = NULL WHERE id = z.id;
    PERFORM public._inv_log(z.proyecto_id, 'zona_aprobacion_revocada', 'zona', z.id::text,
                            jsonb_build_object('aprobada', true), jsonb_build_object('aprobada', false), z.nombre);
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS inv_revocar_aprobacion ON public.conteo_ubicaciones;
CREATE TRIGGER inv_revocar_aprobacion
  AFTER UPDATE OF terminada ON public.conteo_ubicaciones
  FOR EACH ROW WHEN (OLD.terminada AND NOT NEW.terminada)
  EXECUTE FUNCTION public._inv_revocar_aprobacion();

-- 8. Plan: crear, editar, etapas ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.inventario_crear_proyecto(
  p_client_id   uuid,
  p_nombre      text,
  p_lugar_id    bigint,
  p_responsable uuid    DEFAULT NULL,
  p_inicio      date    DEFAULT NULL,
  p_fin         date    DEFAULT NULL,
  p_alcance     text    DEFAULT NULL,
  p_notas       text    DEFAULT NULL,
  p_general     boolean DEFAULT true,
  p_tol_pct     numeric DEFAULT 0,
  p_tol_abs     numeric DEFAULT 0
)
RETURNS public.inventario_proyectos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p    public.inventario_proyectos;
  v_resp text;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para crear inventarios' USING ERRCODE = '42501';
  END IF;
  IF p_client_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('inv_proyecto:' || p_client_id::text, 0));
    SELECT * INTO v_p FROM public.inventario_proyectos WHERE client_id = p_client_id;
    IF FOUND THEN RETURN v_p; END IF;     -- doble clic o reintento: no duplica
  END IF;
  IF p_nombre IS NULL OR length(btrim(p_nombre)) < 2 OR length(btrim(p_nombre)) > 80 THEN
    RAISE EXCEPTION 'El nombre debe tener entre 2 y 80 caracteres' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lugares WHERE id = p_lugar_id AND activo) THEN
    RAISE EXCEPTION 'Lugar no válido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_fin IS NOT NULL AND p_inicio IS NOT NULL AND p_fin < p_inicio THEN
    RAISE EXCEPTION 'La fecha de término es anterior a la de inicio' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_tol_pct < 0 OR p_tol_pct > 100 OR p_tol_abs < 0 THEN
    RAISE EXCEPTION 'La tolerancia no es válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_responsable IS NOT NULL THEN
    SELECT nombre_completo INTO v_resp FROM public.perfiles WHERE id = p_responsable AND activo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Responsable no válido' USING ERRCODE = 'P0001', HINT = 'datos'; END IF;
  END IF;

  INSERT INTO public.inventario_proyectos
    (folio, client_id, nombre, lugar_id, responsable_id, responsable_nombre, es_general, alcance, notas,
     fecha_plan_inicio, fecha_plan_fin, tolerancia_pct, tolerancia_abs, creado_por, creado_por_nombre)
  VALUES
    (public.siguiente_folio('INV'), p_client_id, btrim(p_nombre), p_lugar_id, p_responsable, v_resp, coalesce(p_general, true),
     nullif(btrim(coalesce(p_alcance, '')), ''), nullif(btrim(coalesce(p_notas, '')), ''),
     p_inicio, p_fin, p_tol_pct, p_tol_abs, auth.uid(), public.usuario_actual())
  RETURNING * INTO v_p;

  INSERT INTO public.inventario_etapas (proyecto_id, orden, nombre, modo) VALUES
    (v_p.id, 1, '5S: separar, ordenar y limpiar',          'manual'),
    (v_p.id, 2, 'Definir y rotular ubicaciones',           'manual'),
    (v_p.id, 3, 'Piloto en una zona',                      'manual'),
    (v_p.id, 4, 'Conteo general',                          'calculada'),
    (v_p.id, 5, 'Reconteo de diferencias',                 'calculada'),
    (v_p.id, 6, 'Revisión de productos nuevos',            'calculada'),
    (v_p.id, 7, 'Aprobación y cierre',                     'calculada'),
    (v_p.id, 8, 'Clasificación ABC y conteo cíclico',      'manual');

  PERFORM public._inv_log(v_p.id, 'proyecto_creado', 'proyecto', v_p.id::text, NULL,
                          jsonb_build_object('folio', v_p.folio, 'nombre', v_p.nombre, 'estado', v_p.estado));
  RETURN v_p;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_actualizar_proyecto(
  p_id          bigint,
  p_nombre      text    DEFAULT NULL,
  p_responsable uuid    DEFAULT NULL,
  p_inicio      date    DEFAULT NULL,
  p_fin         date    DEFAULT NULL,
  p_alcance     text    DEFAULT NULL,
  p_notas       text    DEFAULT NULL,
  p_tol_pct     numeric DEFAULT NULL,
  p_tol_abs     numeric DEFAULT NULL
)
RETURNS public.inventario_proyectos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_a    public.inventario_proyectos;
  v_n    public.inventario_proyectos;
  v_resp text;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para editar el plan' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_a FROM public.inventario_proyectos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_a.estado IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El inventario ya está %: no se edita (se corrige con un ajuste nuevo)', v_a.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF p_nombre IS NOT NULL AND (length(btrim(p_nombre)) < 2 OR length(btrim(p_nombre)) > 80) THEN
    RAISE EXCEPTION 'El nombre debe tener entre 2 y 80 caracteres' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_responsable IS NOT NULL THEN
    SELECT nombre_completo INTO v_resp FROM public.perfiles WHERE id = p_responsable AND activo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Responsable no válido' USING ERRCODE = 'P0001', HINT = 'datos'; END IF;
  END IF;
  IF coalesce(p_fin, v_a.fecha_plan_fin) < coalesce(p_inicio, v_a.fecha_plan_inicio) THEN
    RAISE EXCEPTION 'La fecha de término es anterior a la de inicio' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF (p_tol_pct IS NOT NULL AND (p_tol_pct < 0 OR p_tol_pct > 100)) OR (p_tol_abs IS NOT NULL AND p_tol_abs < 0) THEN
    RAISE EXCEPTION 'La tolerancia no es válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  UPDATE public.inventario_proyectos SET
    nombre             = coalesce(nullif(btrim(coalesce(p_nombre, '')), ''), nombre),
    responsable_id     = coalesce(p_responsable, responsable_id),
    responsable_nombre = coalesce(v_resp, responsable_nombre),
    fecha_plan_inicio  = coalesce(p_inicio, fecha_plan_inicio),
    fecha_plan_fin     = coalesce(p_fin, fecha_plan_fin),
    alcance            = CASE WHEN p_alcance IS NULL THEN alcance ELSE nullif(btrim(p_alcance), '') END,
    notas              = CASE WHEN p_notas IS NULL THEN notas ELSE nullif(btrim(p_notas), '') END,
    tolerancia_pct     = coalesce(p_tol_pct, tolerancia_pct),
    tolerancia_abs     = coalesce(p_tol_abs, tolerancia_abs)
  WHERE id = p_id RETURNING * INTO v_n;

  PERFORM public._inv_log(p_id, 'proyecto_editado', 'proyecto', p_id::text,
    jsonb_build_object('nombre', v_a.nombre, 'responsable', v_a.responsable_nombre, 'inicio', v_a.fecha_plan_inicio, 'fin', v_a.fecha_plan_fin,
                       'alcance', v_a.alcance, 'notas', v_a.notas, 'tolerancia_pct', v_a.tolerancia_pct, 'tolerancia_abs', v_a.tolerancia_abs),
    jsonb_build_object('nombre', v_n.nombre, 'responsable', v_n.responsable_nombre, 'inicio', v_n.fecha_plan_inicio, 'fin', v_n.fecha_plan_fin,
                       'alcance', v_n.alcance, 'notas', v_n.notas, 'tolerancia_pct', v_n.tolerancia_pct, 'tolerancia_abs', v_n.tolerancia_abs));
  RETURN v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_actualizar_etapa(
  p_etapa       bigint,
  p_responsable uuid    DEFAULT NULL,
  p_fecha_plan  date    DEFAULT NULL,
  p_pct         numeric DEFAULT NULL,
  p_notas       text    DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_e    public.inventario_etapas;
  v_est  text;
  v_resp text;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para editar el plan' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_e FROM public.inventario_etapas WHERE id = p_etapa FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Etapa no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  SELECT estado INTO v_est FROM public.inventario_proyectos WHERE id = v_e.proyecto_id;
  IF v_est IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El inventario ya está %: no se edita', v_est USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF p_pct IS NOT NULL THEN
    IF v_e.modo = 'calculada' THEN
      RAISE EXCEPTION 'El avance de esta etapa se calcula con los datos reales; no se escribe a mano' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF p_pct < 0 OR p_pct > 100 THEN
      RAISE EXCEPTION 'El avance debe estar entre 0 y 100' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  END IF;
  IF p_responsable IS NOT NULL THEN
    SELECT nombre_completo INTO v_resp FROM public.perfiles WHERE id = p_responsable AND activo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Responsable no válido' USING ERRCODE = 'P0001', HINT = 'datos'; END IF;
  END IF;

  UPDATE public.inventario_etapas SET
    responsable_id     = coalesce(p_responsable, responsable_id),
    responsable_nombre = coalesce(v_resp, responsable_nombre),
    fecha_plan         = coalesce(p_fecha_plan, fecha_plan),
    pct_manual         = coalesce(p_pct, pct_manual),
    notas              = CASE WHEN p_notas IS NULL THEN notas ELSE nullif(btrim(p_notas), '') END
  WHERE id = p_etapa;

  PERFORM public._inv_log(v_e.proyecto_id, 'etapa_editada', 'etapa', p_etapa::text,
    jsonb_build_object('nombre', v_e.nombre, 'responsable', v_e.responsable_nombre, 'fecha_plan', v_e.fecha_plan, 'pct', v_e.pct_manual),
    jsonb_build_object('responsable', coalesce(v_resp, v_e.responsable_nombre), 'fecha_plan', coalesce(p_fecha_plan, v_e.fecha_plan), 'pct', coalesce(p_pct, v_e.pct_manual)));
END;
$$;

-- Etapas con su avance: las calculadas (4 a 7) salen de los datos reales; las manuales, de lo escrito.
CREATE OR REPLACE FUNCTION public.inventario_etapas(p_proyecto bigint)
RETURNS TABLE (
  o_id bigint, o_orden integer, o_nombre text, o_modo text, o_responsable_id uuid, o_responsable text,
  o_fecha_plan date, o_notas text, o_pct numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p      public.inventario_proyectos;
  v_ub_t   integer := 0;
  v_ub_r   integer := 0;
  v_dif_t  integer := 0;
  v_dif_p  integer := 0;
  v_prop_t integer := 0;
  v_prop_r integer := 0;
  v_zon_t  integer := 0;
  v_zon_a  integer := 0;
  v_p4 numeric; v_p5 numeric; v_p6 numeric; v_p7 numeric;
BEGIN
  IF NOT public.inventario_acceso(p_proyecto) THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;

  IF v_p.sesion_id IS NOT NULL THEN
    SELECT count(*), count(*) FILTER (WHERE terminada) INTO v_ub_t, v_ub_r
    FROM public.conteo_ubicaciones WHERE sesion_id = v_p.sesion_id;
  ELSE
    SELECT count(*) INTO v_ub_t FROM public.inventario_zona_ubicaciones WHERE proyecto_id = p_proyecto;
  END IF;
  SELECT count(*), count(*) FILTER (WHERE estado <> 'propuesto') INTO v_prop_t, v_prop_r
  FROM public.inventario_propuestos WHERE proyecto_id = p_proyecto;
  SELECT count(*), count(*) FILTER (WHERE public._inv_zona_estado(z.id) = 'aprobada') INTO v_zon_t, v_zon_a
  FROM public.inventario_zonas z WHERE z.proyecto_id = p_proyecto;

  IF v_p.sesion_id IS NOT NULL THEN
    WITH c AS MATERIALIZED (SELECT * FROM public._inv_claves(p_proyecto)),
         s AS (SELECT c.o_ubicacion_id u, c.o_material_id m FROM c WHERE c.o_fuera
               UNION
               SELECT q.ubicacion_id, q.material_id FROM public.conteo_reconteo q
                WHERE q.sesion_id = v_p.sesion_id AND q.motivo = 'diferencia')
    SELECT (SELECT count(*) FROM s),
           (SELECT count(*) FROM c WHERE c.o_fuera AND c.o_ronda = 1 AND NOT c.o_aplicada AND c.o_decision IS DISTINCT FROM 'aceptar')
      INTO v_dif_t, v_dif_p;
  END IF;

  v_p4 := CASE WHEN v_ub_t = 0 THEN 0 ELSE round(100.0 * v_ub_r / v_ub_t, 1) END;
  v_p5 := CASE WHEN v_dif_t > 0 THEN round(100.0 * (v_dif_t - v_dif_p) / v_dif_t, 1)
               WHEN v_ub_t > 0 AND v_ub_r = v_ub_t THEN 100 ELSE 0 END;
  v_p6 := CASE WHEN v_prop_t > 0 THEN round(100.0 * v_prop_r / v_prop_t, 1)
               WHEN v_ub_t > 0 AND v_ub_r = v_ub_t THEN 100 ELSE 0 END;
  v_p7 := CASE WHEN v_p.estado = 'cerrado' THEN 100
               WHEN v_zon_t > 0 THEN round(100.0 * v_zon_a / v_zon_t, 1) ELSE 0 END;
  IF v_p.estado = 'cerrado' THEN v_p4 := 100; v_p5 := 100; v_p6 := 100; END IF;

  RETURN QUERY
  SELECT e.id, e.orden, e.nombre, e.modo, e.responsable_id, e.responsable_nombre, e.fecha_plan, e.notas,
         CASE WHEN e.modo = 'manual' THEN e.pct_manual
              WHEN e.orden = 4 THEN v_p4 WHEN e.orden = 5 THEN v_p5 WHEN e.orden = 6 THEN v_p6 ELSE v_p7 END
  FROM public.inventario_etapas e WHERE e.proyecto_id = p_proyecto ORDER BY e.orden;
END;
$$;

-- 9. Zonas y estados del proyecto ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.inventario_guardar_zona(
  p_proyecto    bigint,
  p_zona        bigint,
  p_nombre      text,
  p_ubicaciones bigint[],
  p_asignados   uuid[] DEFAULT '{}'
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p      public.inventario_proyectos;
  v_zona   bigint := p_zona;
  v_malas  integer;
  v_cod    text;
  v_nuevas bigint[];
  v_quita  integer;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para armar zonas' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado NOT IN ('borrador', 'en_preparacion', 'en_conteo') THEN
    RAISE EXCEPTION 'El inventario ya está %: no se editan zonas', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF p_nombre IS NULL OR length(btrim(p_nombre)) < 2 OR length(btrim(p_nombre)) > 40 THEN
    RAISE EXCEPTION 'El nombre de la zona debe tener entre 2 y 40 caracteres' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_ubicaciones IS NULL OR cardinality(p_ubicaciones) = 0 THEN
    RAISE EXCEPTION 'Elige al menos una ubicación' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT count(*) INTO v_malas FROM unnest(p_ubicaciones) AS x(id)
   WHERE NOT EXISTS (SELECT 1 FROM public.ubicaciones u
                     WHERE u.id = x.id AND u.activo AND NOT u.es_sistema AND u.lugar_id = v_p.lugar_id);
  IF v_malas > 0 THEN
    RAISE EXCEPTION 'Hay ubicaciones que no existen, están desactivadas, son del sistema o no son de ese lugar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT string_agg(u.codigo, ', ') INTO v_cod
  FROM public.inventario_zona_ubicaciones zu JOIN public.ubicaciones u ON u.id = zu.ubicacion_id
  WHERE zu.proyecto_id = p_proyecto AND zu.ubicacion_id = ANY (p_ubicaciones) AND zu.zona_id IS DISTINCT FROM v_zona;
  IF v_cod IS NOT NULL THEN
    RAISE EXCEPTION 'Esas ubicaciones ya están en otra zona: %', v_cod USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_asignados, '{}')) AS a(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id = a.id AND p.activo)) THEN
    RAISE EXCEPTION 'Hay personas asignadas que no existen o están inactivas' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  IF v_zona IS NULL THEN
    BEGIN
      INSERT INTO public.inventario_zonas (proyecto_id, nombre) VALUES (p_proyecto, btrim(p_nombre)) RETURNING id INTO v_zona;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Ya hay una zona con ese nombre' USING ERRCODE = 'P0001', HINT = 'datos';
    END;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.inventario_zonas WHERE id = v_zona AND proyecto_id = p_proyecto) THEN
      RAISE EXCEPTION 'Zona no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado';
    END IF;
    BEGIN
      UPDATE public.inventario_zonas SET nombre = btrim(p_nombre) WHERE id = v_zona;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Ya hay una zona con ese nombre' USING ERRCODE = 'P0001', HINT = 'datos';
    END;
  END IF;

  -- Ubicaciones: con el conteo en curso solo se pueden AGREGAR.
  SELECT count(*) INTO v_quita FROM public.inventario_zona_ubicaciones
   WHERE zona_id = v_zona AND NOT (ubicacion_id = ANY (p_ubicaciones));
  IF v_quita > 0 THEN
    IF v_p.estado = 'en_conteo' THEN
      RAISE EXCEPTION 'Con el conteo en curso no se pueden quitar ubicaciones de una zona' USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    DELETE FROM public.inventario_zona_ubicaciones WHERE zona_id = v_zona AND NOT (ubicacion_id = ANY (p_ubicaciones));
  END IF;
  SELECT coalesce(array_agg(x), '{}') INTO v_nuevas
  FROM (SELECT DISTINCT x FROM unnest(p_ubicaciones) AS x
        WHERE NOT EXISTS (SELECT 1 FROM public.inventario_zona_ubicaciones zu WHERE zu.zona_id = v_zona AND zu.ubicacion_id = x)) q;
  INSERT INTO public.inventario_zona_ubicaciones (zona_id, proyecto_id, ubicacion_id)
  SELECT v_zona, p_proyecto, x FROM unnest(v_nuevas) AS x;
  IF v_p.estado = 'en_conteo' AND cardinality(v_nuevas) > 0 THEN
    PERFORM public.conteo_agregar_ubicaciones(v_p.sesion_id, v_nuevas);
  END IF;

  -- Personas
  DELETE FROM public.inventario_zona_asignados WHERE zona_id = v_zona AND NOT (usuario_id = ANY (coalesce(p_asignados, '{}')));
  INSERT INTO public.inventario_zona_asignados (zona_id, proyecto_id, usuario_id, nombre)
  SELECT v_zona, p_proyecto, p.id, p.nombre_completo FROM public.perfiles p
   WHERE p.id = ANY (coalesce(p_asignados, '{}')) AND p.activo
  ON CONFLICT (zona_id, usuario_id) DO NOTHING;
  PERFORM public._inv_sync_asignados(p_proyecto);

  PERFORM public._inv_log(p_proyecto, CASE WHEN p_zona IS NULL THEN 'zona_creada' ELSE 'zona_editada' END, 'zona', v_zona::text, NULL,
    jsonb_build_object('nombre', btrim(p_nombre), 'ubicaciones', cardinality(p_ubicaciones), 'asignados', cardinality(coalesce(p_asignados, '{}'))));
  RETURN v_zona;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_eliminar_zona(p_zona bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_z public.inventario_zonas;
  v_p public.inventario_proyectos;
BEGIN
  IF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para armar zonas' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_z FROM public.inventario_zonas WHERE id = p_zona FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Zona no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = v_z.proyecto_id FOR UPDATE;
  IF v_p.estado NOT IN ('borrador', 'en_preparacion') THEN
    RAISE EXCEPTION 'Con el inventario % no se eliminan zonas', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  DELETE FROM public.inventario_zona_asignados WHERE zona_id = p_zona;
  DELETE FROM public.inventario_zona_ubicaciones WHERE zona_id = p_zona;
  DELETE FROM public.inventario_zonas WHERE id = p_zona;
  PERFORM public._inv_log(v_p.id, 'zona_eliminada', 'zona', p_zona::text, jsonb_build_object('nombre', v_z.nombre), NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_zonas(p_proyecto bigint)
RETURNS TABLE (
  o_zona_id bigint, o_nombre text, o_estado text, o_total integer, o_revisadas integer, o_vacias integer,
  o_ubicaciones jsonb, o_asignados jsonb, o_aprobada_por text, o_aprobada_en timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_ses bigint;
BEGIN
  IF NOT public.inventario_acceso(p_proyecto) THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT sesion_id INTO v_ses FROM public.inventario_proyectos WHERE id = p_proyecto;
  RETURN QUERY
  SELECT z.id, z.nombre, public._inv_zona_estado(z.id),
         (SELECT count(*)::integer FROM public.inventario_zona_ubicaciones zu WHERE zu.zona_id = z.id),
         (SELECT count(*)::integer FROM public.inventario_zona_ubicaciones zu
            JOIN public.conteo_ubicaciones cu ON cu.sesion_id = v_ses AND cu.ubicacion_id = zu.ubicacion_id AND cu.terminada
           WHERE zu.zona_id = z.id),
         (SELECT count(*)::integer FROM public.inventario_zona_ubicaciones zu
            JOIN public.conteo_ubicaciones cu ON cu.sesion_id = v_ses AND cu.ubicacion_id = zu.ubicacion_id AND cu.vacia
           WHERE zu.zona_id = z.id),
         coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'codigo', u.codigo) ORDER BY u.codigo)
                   FROM public.inventario_zona_ubicaciones zu JOIN public.ubicaciones u ON u.id = zu.ubicacion_id
                   WHERE zu.zona_id = z.id), '[]'::jsonb),
         coalesce((SELECT jsonb_agg(jsonb_build_object('id', za.usuario_id, 'nombre', za.nombre) ORDER BY za.nombre)
                   FROM public.inventario_zona_asignados za WHERE za.zona_id = z.id), '[]'::jsonb),
         z.aprobada_por_nombre, z.aprobada_en
  FROM public.inventario_zonas z WHERE z.proyecto_id = p_proyecto ORDER BY z.nombre;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_cambiar_estado(p_proyecto bigint, p_nuevo text, p_nota text DEFAULT NULL)
RETURNS public.inventario_proyectos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p    public.inventario_proyectos;
  v_s    public.conteo_sesiones;
  v_ubs  bigint[];
  v_asig uuid[];
  v_n    integer;
BEGIN
  IF p_nuevo IS NULL OR p_nuevo NOT IN ('en_preparacion', 'en_conteo', 'en_revision') THEN
    RAISE EXCEPTION 'Cambio de estado no válido (el cierre y la anulación tienen su propia función)' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_nuevo = 'en_revision' THEN
    IF NOT public.puede_aprobar_conteo() THEN
      RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia pasan el inventario a revisión' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.puede_gestionar_ubicaciones() THEN
    RAISE EXCEPTION 'No tienes permiso para cambiar el estado del inventario' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;

  IF p_nuevo = 'en_preparacion' THEN
    IF v_p.estado <> 'borrador' THEN
      RAISE EXCEPTION 'El inventario está %, no en borrador', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.inventario_zona_ubicaciones WHERE proyecto_id = p_proyecto) THEN
      RAISE EXCEPTION 'Arma al menos una zona con ubicaciones antes de preparar el inventario' USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    UPDATE public.inventario_proyectos SET estado = 'en_preparacion' WHERE id = p_proyecto;

  ELSIF p_nuevo = 'en_conteo' THEN
    IF v_p.estado <> 'en_preparacion' THEN
      RAISE EXCEPTION 'El inventario está %, no en preparación', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    SELECT count(*) INTO v_n FROM public.inventario_zonas z
     WHERE z.proyecto_id = p_proyecto AND NOT EXISTS (SELECT 1 FROM public.inventario_zona_ubicaciones zu WHERE zu.zona_id = z.id);
    IF v_n > 0 THEN
      RAISE EXCEPTION 'Hay % zonas sin ubicaciones', v_n USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    SELECT array_agg(DISTINCT ubicacion_id) INTO v_ubs FROM public.inventario_zona_ubicaciones WHERE proyecto_id = p_proyecto;
    SELECT coalesce(array_agg(DISTINCT usuario_id), '{}') INTO v_asig FROM public.inventario_zona_asignados WHERE proyecto_id = p_proyecto;
    SELECT * INTO v_s FROM public.crear_conteo(v_p.nombre, v_p.lugar_id, v_ubs, v_asig, v_p.es_general, 'Proyecto ' || v_p.folio);
    UPDATE public.inventario_proyectos
       SET estado = 'en_conteo', sesion_id = v_s.id, fecha_real_inicio = (now() AT TIME ZONE 'America/Santiago')::date
     WHERE id = p_proyecto;
    PERFORM public._inv_sync_asignados(p_proyecto);

  ELSE  -- en_revision
    IF v_p.estado <> 'en_conteo' THEN
      RAISE EXCEPTION 'El inventario está %, no en conteo', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    SELECT count(*) INTO v_n FROM public.inventario_zonas z
     WHERE z.proyecto_id = p_proyecto AND public._inv_zona_estado(z.id) NOT IN ('contada', 'aprobada');
    IF v_n > 0 THEN
      RAISE EXCEPTION 'Hay % zonas que aún no están contadas', v_n USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    UPDATE public.inventario_proyectos SET estado = 'en_revision' WHERE id = p_proyecto;
  END IF;

  PERFORM public._inv_log(p_proyecto, 'estado_cambiado', 'proyecto', p_proyecto::text,
                          jsonb_build_object('estado', v_p.estado), jsonb_build_object('estado', p_nuevo), p_nota);
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  RETURN v_p;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_aprobar_zona(p_zona bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_z public.inventario_zonas;
  v_p public.inventario_proyectos;
  v_e text;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia aprueban zonas' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_z FROM public.inventario_zonas WHERE id = p_zona FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Zona no encontrada' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = v_z.proyecto_id FOR UPDATE;
  IF v_p.estado NOT IN ('en_conteo', 'en_revision') THEN
    RAISE EXCEPTION 'El inventario está %: no se aprueban zonas', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  v_e := public._inv_zona_estado(p_zona);
  IF v_e <> 'contada' THEN
    RAISE EXCEPTION 'La zona está «%»: solo se aprueba una zona contada', v_e USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  UPDATE public.inventario_zonas
     SET aprobada_por = auth.uid(), aprobada_por_nombre = public.usuario_actual(), aprobada_en = now()
   WHERE id = p_zona;
  PERFORM public._inv_log(v_p.id, 'zona_aprobada', 'zona', p_zona::text,
                          jsonb_build_object('estado', v_e), jsonb_build_object('estado', 'aprobada'), v_z.nombre);
END;
$$;

-- 10. Conteo en la zona ──────────────────────────────────────────────
--  p_modo: 'nuevo' (falla con hint 'ya_contado' si ahí ya hay conteo: nunca duplica en silencio),
--          'reemplazar' (corregir: «el total aquí es X»), 'sumar' («encontré X más»).
--  Idempotente por p_client_id (reintento sin señal = mismo resultado, sin duplicar).
CREATE OR REPLACE FUNCTION public.inventario_guardar_linea(
  p_client_id    uuid,
  p_proyecto     bigint,
  p_ubicacion_id bigint,
  p_material_id  bigint,
  p_cantidad     numeric,
  p_modo         text DEFAULT 'nuevo',
  p_estado       text DEFAULT 'bueno',
  p_nota         text DEFAULT NULL,
  p_foto_path    text DEFAULT NULL,
  p_propuesto_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p      public.inventario_proyectos;
  v_prop   public.inventario_propuestos;
  v_s      public.conteo_sesiones;
  v_mat    bigint := p_material_id;
  v_codigo text;
  v_desc   text;
  v_modo   text := p_modo;
  v_r      jsonb;
  v_linea  bigint;
  v_prev   record;
  v_mismo  boolean := false;
BEGIN
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador de la línea' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_modo IS NULL OR p_modo NOT IN ('nuevo', 'reemplazar', 'sumar') THEN
    RAISE EXCEPTION 'Modo de conteo no válido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_estado IS NULL OR p_estado NOT IN ('bueno', 'danado', 'obsoleto') THEN
    RAISE EXCEPTION 'Estado del material no válido' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_nota IS NOT NULL AND length(p_nota) > 300 THEN
    RAISE EXCEPTION 'La nota es muy larga (máx. 300)' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF (p_material_id IS NULL) = (p_propuesto_id IS NULL) THEN
    RAISE EXCEPTION 'Indica un material del catálogo o un producto propuesto (uno solo)' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF p_foto_path IS NOT NULL AND (length(p_foto_path) > 200 OR p_foto_path NOT LIKE p_proyecto::text || '/%' OR p_foto_path LIKE '%..%') THEN
    RAISE EXCEPTION 'Ruta de foto no válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  -- Reintento de una línea ya guardada: se devuelve lo mismo (la guardia de zona no se vuelve a evaluar).
  IF EXISTS (SELECT 1 FROM public.conteo_lineas WHERE client_id = p_client_id) THEN
    SELECT * INTO v_s FROM public.conteo_sesiones WHERE id = v_p.sesion_id;
    v_r := public.guardar_conteo_linea(p_client_id, v_p.sesion_id, p_ubicacion_id, coalesce(v_mat, 0), p_cantidad, 'reemplazar');
    RETURN v_r;
  END IF;

  IF v_p.estado <> 'en_conteo' OR v_p.sesion_id IS NULL THEN
    RAISE EXCEPTION 'El inventario está %: no recibe líneas', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF NOT public._inv_en_mi_zona(p_proyecto, p_ubicacion_id) THEN
    RAISE EXCEPTION 'No estás asignado a la zona de esa ubicación' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_s FROM public.conteo_sesiones WHERE id = v_p.sesion_id;

  IF p_propuesto_id IS NOT NULL THEN
    SELECT * INTO v_prop FROM public.inventario_propuestos WHERE id = p_propuesto_id AND proyecto_id = p_proyecto;
    IF NOT FOUND THEN RAISE EXCEPTION 'Producto propuesto no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
    IF v_prop.estado = 'descartado' THEN
      RAISE EXCEPTION 'Ese producto propuesto fue descartado' USING ERRCODE = 'P0001', HINT = 'estado';
    END IF;
    IF v_prop.material_id IS NOT NULL THEN
      v_mat := v_prop.material_id;        -- ya resuelto: se cuenta como el material
    ELSE
      v_codigo := 'PROP-' || v_prop.id;
      v_desc   := v_prop.descripcion;
    END IF;
  END IF;

  IF v_modo = 'nuevo' THEN
    SELECT l.contado_por_nombre AS por, l.contado_en AS en, l.cantidad INTO v_prev
    FROM public.conteo_lineas l
    WHERE l.sesion_id = v_p.sesion_id AND l.ubicacion_id = p_ubicacion_id AND l.ronda = v_s.ronda AND NOT l.anulada
      AND ((v_mat IS NOT NULL AND l.material_id = v_mat) OR (p_propuesto_id IS NOT NULL AND l.propuesto_id = p_propuesto_id))
    ORDER BY l.id DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Ya se contó aquí (% por %): elige sumar o corregir', v_prev.cantidad, coalesce(v_prev.por, 'alguien')
        USING ERRCODE = 'P0001', HINT = 'ya_contado';
    END IF;
    v_modo := 'reemplazar';
  END IF;

  v_r := public.guardar_conteo_linea(p_client_id, v_p.sesion_id, p_ubicacion_id, v_mat, p_cantidad, v_modo, v_codigo, v_desc);

  IF NOT coalesce((v_r->>'repetido')::boolean, false) THEN
    v_linea := (v_r->>'linea_id')::bigint;
    UPDATE public.conteo_lineas
       SET estado_item = p_estado, nota = nullif(btrim(coalesce(p_nota, '')), ''), foto_path = p_foto_path,
           propuesto_id = p_propuesto_id
     WHERE id = v_linea;
    -- Reconteo: ¿la misma persona que contó antes? (aviso; se prefiere otra persona)
    IF v_s.ronda > 1 AND v_mat IS NOT NULL THEN
      v_mismo := EXISTS (SELECT 1 FROM public.conteo_lineas l
                         WHERE l.sesion_id = v_p.sesion_id AND l.ubicacion_id = p_ubicacion_id AND l.material_id = v_mat
                           AND l.ronda < v_s.ronda AND l.contado_por = auth.uid());
    END IF;
  END IF;
  RETURN v_r || jsonb_build_object('mismo_contador', v_mismo);
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_terminar_ubicacion(p_proyecto bigint, p_ubicacion bigint, p_terminada boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_p public.inventario_proyectos;
BEGIN
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF NOT public._inv_en_mi_zona(p_proyecto, p_ubicacion) THEN
    RAISE EXCEPTION 'No estás asignado a la zona de esa ubicación' USING ERRCODE = '42501';
  END IF;
  IF v_p.estado <> 'en_conteo' OR v_p.sesion_id IS NULL THEN
    RAISE EXCEPTION 'El inventario está %', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  PERFORM public.conteo_terminar_ubicacion(v_p.sesion_id, p_ubicacion, p_terminada);
  PERFORM public._inv_log(p_proyecto, CASE WHEN p_terminada THEN 'ubicacion_terminada' ELSE 'ubicacion_reabierta' END,
                          'ubicacion', p_ubicacion::text, NULL, NULL);
END;
$$;

-- «Vacía»: la ubicación se revisó y no hay nada. Queda revisada. Si el sistema decía que había stock, ese
-- stock aparece en «no contados» para que el jefe decida (no se ajusta solo).
CREATE OR REPLACE FUNCTION public.inventario_marcar_vacia(p_proyecto bigint, p_ubicacion bigint, p_vacia boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_p public.inventario_proyectos;
BEGIN
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF NOT public._inv_en_mi_zona(p_proyecto, p_ubicacion) THEN
    RAISE EXCEPTION 'No estás asignado a la zona de esa ubicación' USING ERRCODE = '42501';
  END IF;
  IF v_p.estado <> 'en_conteo' OR v_p.sesion_id IS NULL THEN
    RAISE EXCEPTION 'El inventario está %', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conteo_ubicaciones WHERE sesion_id = v_p.sesion_id AND ubicacion_id = p_ubicacion) THEN
    RAISE EXCEPTION 'Esa ubicación no es parte de este inventario' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_vacia THEN
    IF EXISTS (SELECT 1 FROM public.conteo_lineas WHERE sesion_id = v_p.sesion_id AND ubicacion_id = p_ubicacion AND NOT anulada) THEN
      RAISE EXCEPTION 'Esa ubicación ya tiene líneas contadas: no está vacía' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    UPDATE public.conteo_ubicaciones
       SET vacia = true, terminada = true, terminada_por = public.usuario_actual(), terminada_en = now()
     WHERE sesion_id = v_p.sesion_id AND ubicacion_id = p_ubicacion;
  ELSE
    UPDATE public.conteo_ubicaciones
       SET vacia = false, terminada = false, terminada_por = NULL, terminada_en = NULL
     WHERE sesion_id = v_p.sesion_id AND ubicacion_id = p_ubicacion AND vacia;
  END IF;
  PERFORM public._inv_log(p_proyecto, CASE WHEN p_vacia THEN 'ubicacion_vacia' ELSE 'ubicacion_vacia_quitada' END,
                          'ubicacion', p_ubicacion::text, NULL, NULL);
END;
$$;

-- 11. Productos nuevos ───────────────────────────────────────────────
--  Busca parecidos por código, código de barras y descripción. NO devuelve stock (conteo a ciegas).
CREATE OR REPLACE FUNCTION public.inventario_buscar_parecidos(p_proyecto bigint, p_texto text, p_codigo_barras text DEFAULT NULL)
RETURNS TABLE (o_tipo text, o_id bigint, o_codigo text, o_descripcion text, o_unidad text, o_estado text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ses    bigint;
  v_texto  text := lower(btrim(coalesce(p_texto, '')));
  v_cb     text := nullif(btrim(coalesce(p_codigo_barras, '')), '');
  v_tokens text[];
BEGIN
  SELECT sesion_id INTO v_ses FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF v_ses IS NULL OR NOT public.conteo_puede_contar(v_ses) THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(array_agg(regexp_replace(t, '([%_\\])', '\\\1', 'g')), '{}') INTO v_tokens
  FROM unnest(regexp_split_to_array(v_texto, '\s+')) AS t WHERE length(t) >= 3;
  IF v_cb IS NULL AND cardinality(v_tokens) = 0 AND length(v_texto) < 2 THEN RETURN; END IF;

  RETURN QUERY
  SELECT * FROM (
    SELECT 'material'::text, m.id, m.codigo, m.descripcion, m.unidad::text, CASE WHEN m.activo THEN 'activo' ELSE 'inactivo' END
    FROM public.materiales m
    WHERE (v_cb IS NOT NULL AND m.codigo_barras = v_cb)
       OR (length(v_texto) >= 2 AND lower(m.codigo) = v_texto)
       OR (cardinality(v_tokens) > 0 AND NOT EXISTS (SELECT 1 FROM unnest(v_tokens) t WHERE m.descripcion NOT ILIKE '%' || t || '%'))
    UNION ALL
    SELECT 'propuesto'::text, q.id, 'PROP-' || q.id, q.descripcion, q.unidad, q.estado
    FROM public.inventario_propuestos q
    WHERE q.proyecto_id = p_proyecto AND q.estado <> 'descartado'
      AND ((v_cb IS NOT NULL AND q.codigo_barras = v_cb)
           OR (cardinality(v_tokens) > 0 AND NOT EXISTS (SELECT 1 FROM unnest(v_tokens) t WHERE q.descripcion NOT ILIKE '%' || t || '%')))
  ) x
  ORDER BY 1, 3
  LIMIT 20;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_proponer(
  p_client_id     uuid,
  p_proyecto      bigint,
  p_descripcion   text,
  p_unidad        text,
  p_categoria_id  bigint DEFAULT NULL,
  p_marca_ref     text   DEFAULT NULL,
  p_codigo_barras text   DEFAULT NULL,
  p_foto_path     text   DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p    public.inventario_proyectos;
  v_prop public.inventario_propuestos;
  v_desc text := btrim(coalesce(p_descripcion, ''));
  v_uni  text := btrim(coalesce(p_unidad, ''));
  v_cb   text := nullif(btrim(coalesce(p_codigo_barras, '')), '');
  v_m    record;
BEGIN
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('inv_propuesto:' || p_client_id::text, 0));
  SELECT * INTO v_prop FROM public.inventario_propuestos WHERE client_id = p_client_id;
  IF FOUND THEN
    IF NOT public.inventario_acceso(v_prop.proyecto_id) THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
    RETURN jsonb_build_object('propuesto_id', v_prop.id, 'repetido', true, 'duplicado', false);
  END IF;

  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.sesion_id IS NULL OR NOT public.conteo_puede_contar(v_p.sesion_id) THEN
    RAISE EXCEPTION 'No tienes permiso para proponer productos en este inventario' USING ERRCODE = '42501';
  END IF;
  IF v_p.estado <> 'en_conteo' THEN
    RAISE EXCEPTION 'El inventario está %: no se proponen productos', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF length(v_desc) < 3 OR length(v_desc) > 200 THEN
    RAISE EXCEPTION 'La descripción debe tener entre 3 y 200 caracteres' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF length(v_uni) < 1 OR length(v_uni) > 10 THEN
    RAISE EXCEPTION 'Indica la unidad (máx. 10 caracteres)' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_categoria_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.categorias WHERE id = p_categoria_id) THEN
    RAISE EXCEPTION 'Categoría no válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  IF p_foto_path IS NOT NULL AND (length(p_foto_path) > 200 OR p_foto_path NOT LIKE p_proyecto::text || '/%' OR p_foto_path LIKE '%..%') THEN
    RAISE EXCEPTION 'Ruta de foto no válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  -- Ya está en el catálogo oficial: no se propone, se cuenta ese material.
  SELECT m.codigo, m.descripcion INTO v_m FROM public.materiales m
   WHERE m.activo AND ((v_cb IS NOT NULL AND m.codigo_barras = v_cb) OR lower(btrim(m.descripcion)) = lower(v_desc))
   ORDER BY m.codigo LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Ya existe en el catálogo: % — %', v_m.codigo, v_m.descripcion USING ERRCODE = 'P0001', HINT = 'existe';
  END IF;

  -- Ya hay un propuesto igual pendiente en este inventario: se reutiliza, no se duplica.
  SELECT * INTO v_prop FROM public.inventario_propuestos
   WHERE proyecto_id = p_proyecto AND estado = 'propuesto' AND lower(btrim(descripcion)) = lower(v_desc) AND lower(btrim(unidad)) = lower(v_uni);
  IF FOUND THEN
    RETURN jsonb_build_object('propuesto_id', v_prop.id, 'repetido', false, 'duplicado', true);
  END IF;

  INSERT INTO public.inventario_propuestos
    (proyecto_id, client_id, descripcion, unidad, categoria_id, marca_ref, codigo_barras, foto_path, propuesto_por, propuesto_nombre)
  VALUES (p_proyecto, p_client_id, v_desc, v_uni, p_categoria_id, nullif(btrim(coalesce(p_marca_ref, '')), ''), v_cb,
          p_foto_path, auth.uid(), public.usuario_actual())
  RETURNING * INTO v_prop;
  PERFORM public._inv_log(p_proyecto, 'producto_propuesto', 'propuesto', v_prop.id::text, NULL,
                          jsonb_build_object('descripcion', v_desc, 'unidad', v_uni));
  RETURN jsonb_build_object('propuesto_id', v_prop.id, 'repetido', false, 'duplicado', false);
END;
$$;

-- Regla de código para productos nuevos: PREFIJO-NNN (prefijo de la categoría; correlativo = mayor existente + 1).
CREATE OR REPLACE FUNCTION public.inventario_siguiente_codigo(p_categoria bigint)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pref text;
  v_max  integer;
  v_cod  text;
BEGIN
  IF NOT public.inventario_ve_gestion() THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT prefijo_codigo INTO v_pref FROM public.categorias WHERE id = p_categoria;
  IF v_pref IS NULL THEN
    RAISE EXCEPTION 'Esa categoría no tiene prefijo de código: escribe el código a mano' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('inv_codigo:' || v_pref, 0));
  SELECT coalesce(max(substring(m.codigo FROM '^' || v_pref || '-([0-9]+)$')::integer), 0) INTO v_max
  FROM public.materiales m WHERE m.codigo ~ ('^' || v_pref || '-[0-9]+$');
  LOOP
    v_max := v_max + 1;
    v_cod := v_pref || '-' || lpad(v_max::text, 3, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.materiales WHERE codigo = v_cod);
  END LOOP;
  RETURN v_cod;
END;
$$;

--  p_accion: 'crear' (material nuevo con stock 0 y sin precio; el stock entra con el ajuste del cierre),
--            'asociar' (a un material existente; sus cantidades pasan a ese material),
--            'descartar' (con motivo; sus líneas quedan fuera del cálculo).
CREATE OR REPLACE FUNCTION public.inventario_resolver_propuesto(
  p_propuesto   bigint,
  p_accion      text,
  p_material_id bigint DEFAULT NULL,
  p_codigo      text   DEFAULT NULL,
  p_motivo      text   DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_q    public.inventario_propuestos;
  v_p    public.inventario_proyectos;
  v_mat  bigint;
  v_cod  text := upper(btrim(coalesce(p_codigo, '')));
  v_n    integer;
  v_nota text;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia resuelven productos nuevos' USING ERRCODE = '42501';
  END IF;
  IF p_accion IS NULL OR p_accion NOT IN ('crear', 'asociar', 'descartar') THEN
    RAISE EXCEPTION 'Acción no válida' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT * INTO v_q FROM public.inventario_propuestos WHERE id = p_propuesto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Producto propuesto no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = v_q.proyecto_id FOR UPDATE;
  IF v_p.estado NOT IN ('en_conteo', 'en_revision') THEN
    RAISE EXCEPTION 'El inventario está %: no se resuelven productos', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_q.estado <> 'propuesto' THEN
    RAISE EXCEPTION 'Ese producto ya fue resuelto (%)', v_q.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  IF p_accion = 'descartar' THEN
    IF p_motivo IS NULL OR length(btrim(p_motivo)) < 3 THEN
      RAISE EXCEPTION 'Indica el motivo para descartar' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    UPDATE public.conteo_lineas SET anulada = true, resuelta = true, resuelta_nota = 'Producto propuesto descartado: ' || btrim(p_motivo)
     WHERE propuesto_id = p_propuesto AND NOT anulada;
    UPDATE public.inventario_propuestos
       SET estado = 'descartado', motivo = btrim(p_motivo), resuelto_por = auth.uid(), resuelto_nombre = public.usuario_actual(), resuelto_en = now()
     WHERE id = p_propuesto;
    v_nota := 'descartado';

  ELSIF p_accion = 'asociar' THEN
    IF p_material_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.materiales WHERE id = p_material_id AND activo) THEN
      RAISE EXCEPTION 'Elige un material activo del catálogo' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    v_mat := p_material_id;
    -- La referencia del sistema se toma al asociar (no al contar): queda marcada para que el jefe lo sepa.
    UPDATE public.conteo_lineas l
       SET material_id = v_mat, resuelta = true, resuelta_nota = 'Producto propuesto asociado a un material existente',
           base_tardia = true,
           stock_base = coalesce((SELECT s.cantidad FROM public.stock_ubicacion s WHERE s.material_id = v_mat AND s.ubicacion_id = l.ubicacion_id), 0)
     WHERE l.propuesto_id = p_propuesto AND NOT l.anulada AND l.material_id IS NULL;
    UPDATE public.inventario_propuestos
       SET estado = 'asociado', material_id = v_mat, motivo = nullif(btrim(coalesce(p_motivo, '')), ''),
           resuelto_por = auth.uid(), resuelto_nombre = public.usuario_actual(), resuelto_en = now()
     WHERE id = p_propuesto;
    v_nota := 'asociado';

  ELSE  -- crear
    IF v_cod = '' THEN
      IF v_q.categoria_id IS NULL THEN
        RAISE EXCEPTION 'Indica el código del material nuevo' USING ERRCODE = 'P0001', HINT = 'datos';
      END IF;
      v_cod := public.inventario_siguiente_codigo(v_q.categoria_id);
    END IF;
    IF v_cod !~ '^[A-Z0-9][A-Z0-9._-]{1,29}$' THEN
      RAISE EXCEPTION 'El código no es válido (letras, números, punto o guion; 2 a 30 caracteres)' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    BEGIN
      INSERT INTO public.materiales (codigo, descripcion, categoria_id, unidad, stock_actual, stock_minimo, precio_unitario, codigo_barras, notas, activo)
      VALUES (v_cod, v_q.descripcion, v_q.categoria_id, v_q.unidad, 0, 0, 0, v_q.codigo_barras,
              'Creado en inventario ' || v_p.folio || coalesce('. Marca/referencia: ' || v_q.marca_ref, ''), true)
      RETURNING id INTO v_mat;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Ya existe un material con el código %', v_cod USING ERRCODE = 'P0001', HINT = 'datos';
    END;
    UPDATE public.conteo_lineas l
       SET material_id = v_mat, resuelta = true, resuelta_nota = 'Producto nuevo creado: ' || v_cod, stock_base = 0
     WHERE l.propuesto_id = p_propuesto AND NOT l.anulada AND l.material_id IS NULL;
    UPDATE public.inventario_propuestos
       SET estado = 'creado', material_id = v_mat, resuelto_por = auth.uid(), resuelto_nombre = public.usuario_actual(), resuelto_en = now()
     WHERE id = p_propuesto;
    v_nota := 'creado ' || v_cod;
  END IF;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM public._inv_log(v_p.id, 'producto_' || p_accion, 'propuesto', p_propuesto::text,
                          jsonb_build_object('estado', 'propuesto', 'descripcion', v_q.descripcion),
                          jsonb_build_object('estado', CASE p_accion WHEN 'crear' THEN 'creado' WHEN 'asociar' THEN 'asociado' ELSE 'descartado' END,
                                             'material_id', v_mat), coalesce(p_motivo, v_nota));
  RETURN jsonb_build_object('estado', CASE p_accion WHEN 'crear' THEN 'creado' WHEN 'asociar' THEN 'asociado' ELSE 'descartado' END,
                            'material_id', v_mat);
END;
$$;

-- 12. Revisión, decisiones y reconteo ────────────────────────────────
CREATE OR REPLACE FUNCTION public.inventario_revision(p_proyecto bigint)
RETURNS TABLE (
  o_ubicacion_id bigint, o_ubicacion text, o_material_id bigint, o_codigo text, o_descripcion text, o_unidad text,
  o_contado numeric, o_sistema numeric, o_diferencia numeric, o_fuera boolean, o_movido boolean, o_base_tardia boolean,
  o_ronda integer, o_contado_por text, o_primera_ronda_por text, o_mismo_contador boolean,
  o_estados jsonb, o_decision text, o_aplicada boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia ven la revisión' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT k.o_ubicacion_id, u.codigo, k.o_material_id, m.codigo, m.descripcion, m.unidad::text,
         k.o_contado, k.o_actual, CASE WHEN k.o_contado IS NULL THEN NULL ELSE k.o_contado - k.o_actual END,
         k.o_fuera, k.o_movido,
         coalesce((SELECT bool_or(l.base_tardia) FROM public.conteo_lineas l
                    WHERE l.sesion_id = s.id AND l.ubicacion_id = k.o_ubicacion_id AND l.material_id = k.o_material_id AND NOT l.anulada), false),
         k.o_ronda,
         (SELECT l.contado_por_nombre FROM public.conteo_lineas l
           WHERE l.sesion_id = s.id AND l.ubicacion_id = k.o_ubicacion_id AND l.material_id = k.o_material_id AND NOT l.anulada
           ORDER BY l.ronda DESC, l.id DESC LIMIT 1),
         (SELECT l.contado_por_nombre FROM public.conteo_lineas l
           WHERE l.sesion_id = s.id AND l.ubicacion_id = k.o_ubicacion_id AND l.material_id = k.o_material_id AND l.ronda = 1
           ORDER BY l.id LIMIT 1),
         coalesce(k.o_ronda > 1 AND EXISTS (
           SELECT 1 FROM public.conteo_lineas a JOIN public.conteo_lineas b
             ON b.sesion_id = a.sesion_id AND b.ubicacion_id = a.ubicacion_id AND b.material_id = a.material_id AND b.ronda < a.ronda
           WHERE a.sesion_id = s.id AND a.ubicacion_id = k.o_ubicacion_id AND a.material_id = k.o_material_id
             AND a.ronda = k.o_ronda AND NOT a.anulada AND a.contado_por = b.contado_por), false),
         coalesce((SELECT jsonb_object_agg(e.estado_item, e.n) FROM (
                     SELECT l.estado_item, sum(l.cantidad) AS n FROM public.conteo_lineas l
                      WHERE l.sesion_id = s.id AND l.ubicacion_id = k.o_ubicacion_id AND l.material_id = k.o_material_id
                        AND l.ronda = k.o_ronda AND NOT l.anulada GROUP BY l.estado_item) e), '{}'::jsonb),
         k.o_decision, k.o_aplicada
  FROM public._inv_claves(p_proyecto) k
  JOIN public.inventario_proyectos pr ON pr.id = p_proyecto
  JOIN public.conteo_sesiones s ON s.id = pr.sesion_id
  JOIN public.ubicaciones u ON u.id = k.o_ubicacion_id
  JOIN public.materiales m ON m.id = k.o_material_id
  ORDER BY u.codigo, m.codigo;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_no_contados(p_proyecto bigint)
RETURNS TABLE (o_ubicacion_id bigint, o_ubicacion text, o_material_id bigint, o_codigo text, o_descripcion text, o_unidad text, o_stock numeric, o_decision text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia ven los no contados' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT n.o_ubicacion_id, u.codigo, n.o_material_id, m.codigo, m.descripcion, m.unidad::text, n.o_stock, n.o_decision
  FROM public._inv_no_contados(p_proyecto) n
  JOIN public.ubicaciones u ON u.id = n.o_ubicacion_id
  JOIN public.materiales m ON m.id = n.o_material_id
  ORDER BY u.codigo, m.codigo;
END;
$$;

-- Reconteo: p_items [{ubicacion_id, material_id}]; NULL = lo que no se contó (sin decisión), lo movido y las
-- diferencias fuera de tolerancia que el jefe no aceptó.
CREATE OR REPLACE FUNCTION public.inventario_pedir_reconteo(p_proyecto bigint, p_items jsonb DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p     public.inventario_proyectos;
  v_items jsonb := p_items;
  v_n     integer;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia piden reconteos' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado NOT IN ('en_conteo', 'en_revision') OR v_p.sesion_id IS NULL THEN
    RAISE EXCEPTION 'El inventario está %: no se piden reconteos', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_items IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('ubicacion_id', k.o_ubicacion_id, 'material_id', k.o_material_id)), '[]'::jsonb)
      INTO v_items
    FROM public._inv_claves(p_proyecto) k
    WHERE NOT k.o_aplicada
      AND ((k.o_contado IS NULL AND k.o_decision IS NULL)
           OR k.o_movido
           OR (k.o_fuera AND k.o_ronda = 1 AND k.o_decision IS DISTINCT FROM 'aceptar'));
    IF jsonb_array_length(v_items) = 0 THEN
      RAISE EXCEPTION 'No hay nada que recontar' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
  END IF;
  v_n := public.conteo_pedir_reconteo(v_p.sesion_id, v_items);
  -- Lo que se vuelve a contar pierde su decisión anterior.
  DELETE FROM public.inventario_decisiones d
   USING jsonb_to_recordset(v_items) AS x(ubicacion_id bigint, material_id bigint)
   WHERE d.proyecto_id = p_proyecto AND d.ubicacion_id = x.ubicacion_id AND d.material_id = x.material_id;
  UPDATE public.inventario_proyectos SET estado = 'en_conteo' WHERE id = p_proyecto;
  PERFORM public._inv_log(p_proyecto, 'reconteo_pedido', 'proyecto', p_proyecto::text, NULL,
                          jsonb_build_object('items', v_n), NULL);
  RETURN v_n;
END;
$$;

--  p_items: [{ubicacion_id, material_id, decision: 'cero'|'dejar'|'aceptar'|'recontar', nota}]
--   · cero / dejar: solo sobre lo no contado (confirmar 0, o dejar el stock como está).
--   · aceptar: una diferencia fuera de tolerancia que el jefe da por buena sin reconteo.
--   · recontar: pide el reconteo de esos ítems.
CREATE OR REPLACE FUNCTION public.inventario_decidir(p_proyecto bigint, p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p    public.inventario_proyectos;
  r      record;
  v_rec  jsonb := '[]'::jsonb;
  v_n    integer := 0;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia deciden sobre lo no contado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado NOT IN ('en_conteo', 'en_revision') OR v_p.sesion_id IS NULL THEN
    RAISE EXCEPTION 'El inventario está %: no se toman decisiones', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'No hay decisiones que guardar' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;

  FOR r IN SELECT * FROM jsonb_to_recordset(p_items) AS x(ubicacion_id bigint, material_id bigint, decision text, nota text) LOOP
    IF r.decision IS NULL OR r.decision NOT IN ('cero', 'dejar', 'aceptar', 'recontar') THEN
      RAISE EXCEPTION 'Decisión no válida' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF r.decision IN ('cero', 'dejar') AND NOT EXISTS (
         SELECT 1 FROM public._inv_no_contados(p_proyecto) n WHERE n.o_ubicacion_id = r.ubicacion_id AND n.o_material_id = r.material_id) THEN
      RAISE EXCEPTION 'Ese material no está en la lista de no contados' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF r.decision = 'aceptar' AND NOT EXISTS (
         SELECT 1 FROM public._inv_claves(p_proyecto) k
          WHERE k.o_ubicacion_id = r.ubicacion_id AND k.o_material_id = r.material_id AND k.o_contado IS NOT NULL AND k.o_fuera) THEN
      RAISE EXCEPTION 'Solo se acepta una diferencia fuera de tolerancia ya contada' USING ERRCODE = 'P0001', HINT = 'datos';
    END IF;
    IF r.decision = 'recontar' THEN
      v_rec := v_rec || jsonb_build_object('ubicacion_id', r.ubicacion_id, 'material_id', r.material_id);
    ELSE
      INSERT INTO public.inventario_decisiones (proyecto_id, ubicacion_id, material_id, decision, nota, decidido_por, decidido_nombre)
      VALUES (p_proyecto, r.ubicacion_id, r.material_id, r.decision, nullif(btrim(coalesce(r.nota, '')), ''), auth.uid(), public.usuario_actual())
      ON CONFLICT (proyecto_id, ubicacion_id, material_id)
      DO UPDATE SET decision = EXCLUDED.decision, nota = EXCLUDED.nota, decidido_por = EXCLUDED.decidido_por,
                    decidido_nombre = EXCLUDED.decidido_nombre, decidido_en = now();
      v_n := v_n + 1;
    END IF;
  END LOOP;
  IF jsonb_array_length(v_rec) > 0 THEN
    v_n := v_n + public.inventario_pedir_reconteo(p_proyecto, v_rec);
  END IF;
  PERFORM public._inv_log(p_proyecto, 'decisiones', 'proyecto', p_proyecto::text, NULL, p_items);
  RETURN v_n;
END;
$$;

-- 13. Cierre y anulación ─────────────────────────────────────────────
--  Una transacción. Exige: zonas aprobadas, ningún producto propuesto sin resolver, decisión sobre cada no
--  contado, cada diferencia fuera de tolerancia recontada o aceptada, y ningún stock movido desde que se contó.
--  Repetirlo no duplica: el candado de fila hace que la segunda llamada vea «cerrado» y falle sin tocar nada.
CREATE OR REPLACE FUNCTION public.cerrar_inventario(p_proyecto bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p   public.inventario_proyectos;
  v_n   integer;
  v_r   jsonb;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia cierran un inventario' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado <> 'en_revision' OR v_p.sesion_id IS NULL THEN
    RAISE EXCEPTION 'El inventario está %: solo se cierra uno en revisión', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  SELECT count(*) INTO v_n FROM public.inventario_zonas z WHERE z.proyecto_id = p_proyecto AND public._inv_zona_estado(z.id) <> 'aprobada';
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % zonas sin aprobar', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_n FROM public.inventario_propuestos WHERE proyecto_id = p_proyecto AND estado = 'propuesto';
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % productos nuevos sin resolver (crear, asociar o descartar)', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_n FROM public.conteo_lineas
   WHERE sesion_id = v_p.sesion_id AND material_id IS NULL AND NOT anulada AND NOT resuelta;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % líneas por revisar sin resolver', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_n FROM public._inv_no_contados(p_proyecto) n WHERE n.o_decision IS NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % materiales no contados sin decisión (recontar, dejar igual o confirmar 0)', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  SELECT count(*) INTO v_n FROM public._inv_claves(p_proyecto) k WHERE k.o_movido;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'El stock de % materiales cambió desde que se contó: pide su reconteo (no se pisa un movimiento posterior)', v_n
      USING ERRCODE = 'P0001', HINT = 'stock_movido';
  END IF;
  SELECT count(*) INTO v_n FROM public._inv_claves(p_proyecto) k
   WHERE k.o_fuera AND k.o_ronda = 1 AND NOT k.o_aplicada AND k.o_decision IS DISTINCT FROM 'aceptar';
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Hay % diferencias fuera de tolerancia sin reconteo ni aceptación', v_n USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;

  v_r := public.cerrar_conteo(v_p.sesion_id, false);

  IF v_r->>'estado' = 'cerrada' THEN
    UPDATE public.inventario_proyectos
       SET estado = 'cerrado', cerrado_por = auth.uid(), cerrado_por_nombre = public.usuario_actual(), cerrado_en = now(),
           fecha_real_fin = (now() AT TIME ZONE 'America/Santiago')::date
     WHERE id = p_proyecto;
    PERFORM public._inv_log(p_proyecto, 'inventario_cerrado', 'proyecto', p_proyecto::text,
                            jsonb_build_object('estado', 'en_revision'), jsonb_build_object('estado', 'cerrado') || v_r);
  ELSE
    -- Carrera: el stock se movió entre la revisión y el cierre. cerrar_conteo no lo pisó: queda en reconteo.
    UPDATE public.inventario_proyectos SET estado = 'en_conteo' WHERE id = p_proyecto;
    PERFORM public._inv_log(p_proyecto, 'cierre_parcial', 'proyecto', p_proyecto::text,
                            jsonb_build_object('estado', 'en_revision'), jsonb_build_object('estado', 'en_conteo') || v_r);
  END IF;
  RETURN v_r;
END;
$$;

CREATE OR REPLACE FUNCTION public.inventario_anular(p_proyecto bigint, p_motivo text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_p public.inventario_proyectos;
BEGIN
  IF NOT public.puede_aprobar_conteo() THEN
    RAISE EXCEPTION 'Solo el jefe de bodega o Gerencia anulan un inventario' USING ERRCODE = '42501';
  END IF;
  IF p_motivo IS NULL OR length(btrim(p_motivo)) < 3 THEN
    RAISE EXCEPTION 'Indica el motivo de la anulación' USING ERRCODE = 'P0001', HINT = 'datos';
  END IF;
  SELECT * INTO v_p FROM public.inventario_proyectos WHERE id = p_proyecto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventario no encontrado' USING ERRCODE = 'P0001', HINT = 'no_encontrado'; END IF;
  IF v_p.estado IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El inventario ya está %', v_p.estado USING ERRCODE = 'P0001', HINT = 'estado';
  END IF;
  IF v_p.sesion_id IS NOT NULL THEN
    PERFORM public.conteo_anular(v_p.sesion_id, 'Inventario ' || v_p.folio || ' anulado: ' || btrim(p_motivo));
  END IF;
  UPDATE public.inventario_proyectos SET estado = 'anulado', motivo_anulacion = btrim(p_motivo) WHERE id = p_proyecto;
  PERFORM public._inv_log(p_proyecto, 'inventario_anulado', 'proyecto', p_proyecto::text,
                          jsonb_build_object('estado', v_p.estado), jsonb_build_object('estado', 'anulado'), btrim(p_motivo));
END;
$$;

-- 14. cerrar_conteo REDEFINIDA (misma firma) ─────────────────────────
--  Cambios respecto de 20261226110000, solo para sesiones de un proyecto de inventario:
--   · el motivo del ajuste lleva el folio INV;
--   · un no contado con decisión «cero» se confirma en 0 y con «dejar» queda como está (nunca a 0 solo);
--   · en el conteo general, lo que sigue «sin ubicar» pasa a 0 solo si el jefe lo confirmó (decisión «cero»).
--  Para un conteo suelto (CT) el comportamiento es el mismo de siempre.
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
  v_proy     bigint;
  v_folio    text;
  v_dec      text;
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
  SELECT id, folio INTO v_proy, v_folio FROM public.inventario_proyectos WHERE sesion_id = p_sesion;
  v_motivo := CASE WHEN v_proy IS NOT NULL THEN 'Ajuste por inventario ' || v_folio ELSE 'Ajuste por conteo ' || v_s.folio END;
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
      v_dec := NULL;
      IF v_proy IS NOT NULL THEN
        SELECT d.decision INTO v_dec FROM public.inventario_decisiones d
         WHERE d.proyecto_id = v_proy AND d.ubicacion_id = k.o_ubicacion_id AND d.material_id = k.o_material_id;
      END IF;
      IF v_dec = 'dejar' THEN
        INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, diferencia, resultado)
        VALUES (p_sesion, v_s.ronda, k.o_ubicacion_id, k.o_material_id, NULL, v_actual, 0, 'dejado_igual');
        c_igual := c_igual + 1;
        CONTINUE;
      ELSIF v_dec = 'cero' OR p_no_contados_en_cero THEN
        v_contado := 0;
      ELSE
        INSERT INTO public.conteo_reconteo (sesion_id, ronda, ubicacion_id, material_id, motivo)
        VALUES (p_sesion, v_nueva, k.o_ubicacion_id, k.o_material_id, 'no_contado') ON CONFLICT DO NOTHING;
        INSERT INTO public.conteo_ajustes (sesion_id, ronda, ubicacion_id, material_id, contado, stock_sistema, resultado)
        VALUES (p_sesion, v_s.ronda, k.o_ubicacion_id, k.o_material_id, NULL, v_actual, 'a_reconteo');
        c_recont := c_recont + 1;
        CONTINUE;
      END IF;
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

  -- Conteo general: lo que sigue «sin ubicar» no se encontró en ningún estante → a cero. En un conteo suelto,
  -- si se pidió; en un proyecto de inventario, SOLO lo que el jefe confirmó en 0. Solo si no hay reconteos
  -- pendientes (podrían todavía ubicar parte de ese stock).
  IF v_s.es_general AND c_recont = 0 AND v_sin IS NOT NULL AND (p_no_contados_en_cero OR v_proy IS NOT NULL) THEN
    FOR r IN
      SELECT s.material_id, s.cantidad
      FROM public.stock_ubicacion s JOIN public.materiales m ON m.id = s.material_id AND m.activo
      WHERE s.ubicacion_id = v_sin AND s.cantidad > 0
      ORDER BY s.material_id
    LOOP
      IF NOT p_no_contados_en_cero AND NOT EXISTS (
           SELECT 1 FROM public.inventario_decisiones d
            WHERE d.proyecto_id = v_proy AND d.ubicacion_id = v_sin AND d.material_id = r.material_id AND d.decision = 'cero') THEN
        CONTINUE;
      END IF;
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

-- 15. Permisos del módulo `inventario_general` y estado «en desarrollo» ─
--  Se siembra solo Bodega (ON CONFLICT DO NOTHING: no pisa lo que el admin ya ajustó en /admin/permisos).
--   · ver y crear (contar, proponer productos): todo el personal de bodega.
--   · modificar (armar plan y zonas): Chofer-bodeguero, Ayudante de encargado y Encargado.
INSERT INTO public.permisos_puesto (departamento, puesto, modulo, ver, crear, modificar) VALUES
  ('bodega', 'Ayudante de bodega',    'inventario_general', true, true,  false),
  ('bodega', 'Bodeguero',             'inventario_general', true, true,  false),
  ('bodega', 'Chofer-bodeguero',      'inventario_general', true, true,  true),
  ('bodega', 'Encargado de bodega',   'inventario_general', true, true,  true),
  ('bodega', 'Ayudante de encargado', 'inventario_general', true, true,  true)
ON CONFLICT (departamento, puesto, modulo) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.modulos_estado') IS NOT NULL THEN
    INSERT INTO public.modulos_estado (clave, estado) VALUES ('inventario_general', 'en_desarrollo')
    ON CONFLICT (clave) DO NOTHING;
  END IF;
END $$;

-- 16. Fotos: bucket privado ──────────────────────────────────────────
--  Ruta: <id del proyecto>/<archivo>. Sube y ve quien está en un inventario (asignado, gestiona o aprueba).
CREATE OR REPLACE FUNCTION public.inventario_puede_fotos()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.puede_gestionar_ubicaciones() OR public.puede_aprobar_conteo()
      OR EXISTS (SELECT 1 FROM public.inventario_zona_asignados z
                 JOIN public.perfiles p ON p.id = z.usuario_id AND p.activo WHERE z.usuario_id = auth.uid());
$$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('inventario-fotos', 'inventario-fotos', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "inventario_fotos_ver"   ON storage.objects;
DROP POLICY IF EXISTS "inventario_fotos_subir" ON storage.objects;
CREATE POLICY "inventario_fotos_ver" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'inventario-fotos' AND public.inventario_puede_fotos());
CREATE POLICY "inventario_fotos_subir" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'inventario-fotos' AND public.inventario_puede_fotos());

-- 17. Permisos de ejecución ──────────────────────────────────────────
--  Las funciones públicas del módulo (inventario_*, cerrar_inventario) las llama la sesión; las internas
--  (_inv_*) no se llaman por RPC.
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.proname LIKE 'inventario\_%' ESCAPE '\' OR p.proname LIKE '\_inv\_%' ESCAPE '\'
           OR p.proname IN ('cerrar_inventario', 'cerrar_conteo'))
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname NOT LIKE '\_inv\_%' ESCAPE '\' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f.sig);
    END IF;
  END LOOP;
END $$;
