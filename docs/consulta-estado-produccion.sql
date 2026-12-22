-- SOLO LECTURA. Pegar entero en el SQL Editor de Supabase (producción) y ejecutar.
-- No crea, modifica ni borra nada: solo consulta catálogos y cuenta filas.
-- Devuelve una tabla (seccion, objeto, detalle). Exportar el resultado a CSV y
-- dejarlo en docs/estado-produccion-AAAA-MM-DD.csv (sin datos personales: solo estructura y conteos).

select * from (

  -- 1. Tablas de public y si tienen RLS activo
  select 'tabla' as seccion,
         c.relname::text as objeto,
         'RLS ' || case when c.relrowsecurity then 'activo' else 'APAGADO' end as detalle
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'

  union all
  -- 2. Políticas RLS
  select 'politica',
         tablename || ' / ' || policyname,
         cmd || ' roles=' || roles::text
           || ' using=' || coalesce(qual, '-')
           || ' check=' || coalesce(with_check, '-')
  from pg_policies
  where schemaname = 'public'

  union all
  -- 3. Restricciones CHECK y UNIQUE
  select 'restriccion',
         conrelid::regclass::text || ' / ' || conname,
         pg_get_constraintdef(oid)
  from pg_constraint
  where connamespace = 'public'::regnamespace and contype in ('c', 'u')

  union all
  -- 4. Funciones de public (definer/invoker y search_path)
  select 'funcion',
         p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         case when p.prosecdef then 'SECURITY DEFINER' else 'invoker' end
           || ' search_path=' || coalesce(array_to_string(p.proconfig, ','), '(sin fijar)')
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace

  union all
  -- 5. Triggers de usuario en public
  select 'trigger',
         tgrelid::regclass::text || ' / ' || tgname,
         pg_get_triggerdef(oid)
  from pg_trigger
  where not tgisinternal
    and tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)

  union all
  -- 6. Datos: filas con stock negativo (bloquearían un CHECK stock_actual >= 0)
  select 'dato',
         c.table_name || '.stock_actual < 0 (filas)',
         (xpath('/row/n/text()',
                query_to_xml(format('select count(*) n from public.%I where stock_actual < 0', c.table_name),
                             false, true, '')))[1]::text
  from information_schema.columns c
  where c.table_schema = 'public' and c.column_name = 'stock_actual'

  union all
  -- 7. Datos: folios EH-/VD-/SC- (filas, duplicados y el mayor) para sembrar los contadores
  select 'dato',
         c.table_name || '.numero EH/VD/SC (filas, duplicados, máximo)',
         array_to_string(
           xpath('/row/*/text()',
                 query_to_xml(format(
                   'select count(*) f, count(*) - count(distinct numero) d, max(numero::text) m '
                   || 'from public.%I where numero::text ~ ''^(EH|VD|SC)-''', c.table_name),
                   false, true, '')),
           ' | ')
  from information_schema.columns c
  where c.table_schema = 'public' and c.column_name = 'numero'

) t
order by seccion, objeto;
