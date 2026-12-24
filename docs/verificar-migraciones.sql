-- SOLO LECTURA. Pégalo en el SQL Editor de Supabase: cada fila dice si una migración ya está aplicada
-- (ok = true). Las que salgan en false se aplican en orden de fecha (ver docs/bodega-uso-real.md).
select * from (
 select '20261222120000 permisos: trigger zz_perfiles_guardia' c, exists(select 1 from pg_trigger where tgname='zz_perfiles_guardia' and not tgisinternal) ok
 union all select '20261222120000 permisos: ya NO existe authenticated_full_access en permisos_puesto', not exists(select 1 from pg_policies where tablename='permisos_puesto' and policyname='authenticated_full_access')
 union all select '20261222120000 permisos: ya NO existe authenticated_full_access en permisos_usuario_overrides', not exists(select 1 from pg_policies where tablename='permisos_usuario_overrides' and policyname='authenticated_full_access')
 union all select '20261222130000 stock: tabla folio_contadores', to_regclass('public.folio_contadores') is not null
 union all select '20261222130000 stock: registrar_movimiento (existe, con 9 o 10 args)', to_regprocedure('public.registrar_movimiento(bigint,text,numeric,bigint,text,text,numeric,boolean,numeric)') is not null or to_regprocedure('public.registrar_movimiento(bigint,text,numeric,bigint,text,text,numeric,boolean,numeric,bigint)') is not null
 union all select '20261222130000 stock: siguiente_folio', exists(select 1 from pg_proc where proname='siguiente_folio' and pronamespace='public'::regnamespace)
 union all select '20261222130000 stock: crear_vale_despacho', exists(select 1 from pg_proc where proname='crear_vale_despacho' and pronamespace='public'::regnamespace)
 union all select '20261222130000 stock: despachar_pedido_bodega', to_regprocedure('public.despachar_pedido_bodega(bigint)') is not null
 union all select '20261222130000 stock: resolver_ajuste_inventario', to_regprocedure('public.resolver_ajuste_inventario(bigint,text)') is not null
 union all select '20261222130000 stock: vales_despacho.creado_por', exists(select 1 from information_schema.columns where table_name='vales_despacho' and column_name='creado_por')
 union all select '20261222140000 registro: perfiles.debe_cambiar_clave', exists(select 1 from information_schema.columns where table_name='perfiles' and column_name='debe_cambiar_clave')
 union all select '20261222140000 registro: índice uq_trabajadores_perfil', to_regclass('public.uq_trabajadores_perfil') is not null
 union all select '20261222140000 registro: índice uq_solicitud_pendiente_email', to_regclass('public.uq_solicitud_pendiente_email') is not null
 union all select '20261223100000 ver_como_log', to_regclass('public.ver_como_log') is not null
 union all select '20261224100000 preferencias_usuario', to_regclass('public.preferencias_usuario') is not null
 union all select '20261225100000 modulos_estado', to_regclass('public.modulos_estado') is not null
 union all select '20261225110000 lugares y ubicaciones', to_regclass('public.lugares') is not null and to_regclass('public.ubicaciones') is not null
 union all select '20261225120000 folios PB y SA (siguiente_folio acepta PB)', exists(select 1 from pg_proc where proname='siguiente_folio' and pronamespace='public'::regnamespace and prosrc like '%''PB''%')
 union all select '20261226100000 stock por ubicación: registrar_movimiento con p_ubicacion_id (10 args) y SIN la firma vieja', to_regprocedure('public.registrar_movimiento(bigint,text,numeric,bigint,text,text,numeric,boolean,numeric,bigint)') is not null and to_regprocedure('public.registrar_movimiento(bigint,text,numeric,bigint,text,text,numeric,boolean,numeric)') is null
 union all select '20261226100000 stock por ubicación: tabla stock_ubicacion y ubicación SIN-UBICAR', to_regclass('public.stock_ubicacion') is not null and exists(select 1 from public.ubicaciones where codigo='SIN-UBICAR' and es_sistema)
 union all select '20261226110000 conteo: tablas y cerrar_conteo', to_regclass('public.conteo_sesiones') is not null and to_regclass('public.conteo_lineas') is not null and to_regprocedure('public.cerrar_conteo(bigint,boolean)') is not null
 union all select '20261226110000 conteo: siguiente_folio acepta CT', exists(select 1 from pg_proc where proname='siguiente_folio' and pronamespace='public'::regnamespace and prosrc like '%''CT''%')
 union all select '20261227100000 ingresos: tablas y funciones', to_regclass('public.recepciones') is not null and to_regclass('public.recepcion_items') is not null and to_regprocedure('public.confirmar_recepcion(bigint)') is not null
 union all select '20261227100000 ingresos: siguiente_folio acepta IN', exists(select 1 from pg_proc where proname='siguiente_folio' and pronamespace='public'::regnamespace and prosrc like '%''IN''%')
 union all select '20261228100000 picking: tablas y funciones', to_regclass('public.picking_lineas') is not null and to_regclass('public.pedidos_bodega_vales') is not null and to_regprocedure('public.despachar_pedido_picking(bigint,boolean)') is not null and to_regprocedure('public.aprobar_pedido_bodega(bigint,boolean)') is not null
 union all select '20261228100000 picking: crear_vale_despacho con p_exigir_ubicacion (6 args) y SIN la firma vieja', to_regprocedure('public.crear_vale_despacho(jsonb,bigint,text,text,text,boolean)') is not null and to_regprocedure('public.crear_vale_despacho(jsonb,bigint,text,text,text)') is null
 union all select '20261228100000 picking: columna pedidos_bodega_items.cantidad_reservada', exists(select 1 from information_schema.columns where table_name='pedidos_bodega_items' and column_name='cantidad_reservada')
 union all select '20261229100000 proyecto de inventario: tablas y cerrar_inventario', to_regclass('public.inventario_proyectos') is not null and to_regclass('public.inventario_bitacora') is not null and to_regprocedure('public.cerrar_inventario(bigint)') is not null
 union all select '20261229100000 proyecto de inventario: siguiente_folio acepta INV', exists(select 1 from pg_proc where proname='siguiente_folio' and pronamespace='public'::regnamespace and prosrc like '%''INV''%')
 union all select '20261229100000 proyecto de inventario: cerrar_conteo con decisiones por ítem', exists(select 1 from pg_proc where proname='cerrar_conteo' and pronamespace='public'::regnamespace and prosrc like '%inventario_decisiones%')
 union all select '20261230100000 proyecto de inventario: inventario_actividad', to_regprocedure('public.inventario_actividad(bigint)') is not null
 union all select '20261231100000 ABC y conteo cíclico: tablas y funciones', to_regclass('public.material_abc') is not null and to_regclass('public.abc_config') is not null and to_regprocedure('public.conteo_ciclico_crear(bigint,bigint[],uuid[],text)') is not null
 union all select '20261231100000 ABC y conteo cíclico: conteo_sesiones.origen', exists(select 1 from information_schema.columns where table_schema='public' and table_name='conteo_sesiones' and column_name='origen')
 union all select '20270101100000 códigos de material: tabla y funciones', to_regclass('public.material_codigos') is not null and to_regprocedure('public.material_por_codigo(text)') is not null and to_regprocedure('public.inventario_vincular_codigo(bigint,bigint,text)') is not null
) t order by 1;

-- Datos que conviene mirar antes de usar la bodega de verdad:
-- select count(*) as materiales_con_stock_negativo from materiales where stock_actual < 0;
-- select prefijo, anio, ultimo from folio_contadores order by prefijo, anio;
-- Tras aplicar el stock por ubicación (debe salir 0 filas: la suma por ubicación = stock de cada material):
-- select * from v_stock_descuadre;
