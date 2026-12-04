-- =====================================================================
--  Permisos del módulo "Checklists de terreno" (vista de solo lectura en
--  /checklists-terreno: fotos + estado de checklist/ruta de cada obra)
--  Ejecutar en: Supabase → SQL Editor → New query → Run
--
--  No crea tablas ni buckets: el módulo lee directo de los buckets de
--  Storage 'terreno' / 'terreno-datos' que ya existen (ver
--  lib/terreno/obras.ts) con la service_role, igual que
--  app/api/terreno/informe/route.ts. Esto solo siembra `permisos_puesto`
--  para el módulo nuevo 'checklists_terreno' — sin esta fila, nadie fuera
--  de Gerencia/Admin de software (bypass de código, NIVELES_TOTALES) ve el
--  enlace ni pasa el `puedeVer()` de app/api/checklists-terreno/[slug]/route.ts.
--
--  IDEMPOTENTE (ON CONFLICT DO NOTHING): se puede re-ejecutar sin romper
--  nada.
--
--  Puestos elegidos (confirmado con Benjamín, 2026-12-04): los mismos 3
--  que ya ven Avance de obra y Verificación RIC — hoy ningún otro puesto
--  tiene esos dos módulos, así que se mantiene la misma cobertura en vez
--  de inventar una lista nueva. Agregar otros puestos después se hace
--  desde /admin/permisos, sin tocar SQL.
-- =====================================================================

INSERT INTO permisos_puesto (departamento, puesto, modulo, ver, crear, modificar, eliminar) VALUES
('directiva', 'Jefe ejecutivo',       'checklists_terreno', true, false, false, false),
('directiva', 'Supervisor eléctrico', 'checklists_terreno', true, false, false, false),
('directiva', 'Ingeniero visitante',  'checklists_terreno', true, false, false, false)
ON CONFLICT (departamento, puesto, modulo) DO NOTHING;

-- =====================================================================
--  FIN.
-- =====================================================================
