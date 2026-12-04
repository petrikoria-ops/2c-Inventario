# Pendiente / Próximas funciones

_Movido desde CLAUDE.md. Incluye SQL de Supabase que se ejecuta manualmente._

- [ ] **SQL Supabase** (ejecutar manualmente): crear tablas `trabajadores`, `entregas_herramientas`, `entregas_herramientas_items` — scripts arriba en la sección de cada módulo
- [ ] **SQL Supabase** (ejecutar manualmente): `supabase/migration_roles_y_perfiles.sql` — roles/perfiles, ver sección "Roles y Departamentos"
- [ ] **SQL Supabase** (ejecutar manualmente): `supabase/migration_avance_obra_y_verificacion_ric.sql` — Trabajadores por obra, Avance de obra, Verificación RIC N°18/19 + bucket de Storage. Sin esto, `/avance-obra`, `/verificacion-ric` y la sección de trabajadores del hub de proyecto (`/proyectos/[id]`) fallan al consultar tablas que todavía no existen — el resto de la app no se ve afectado
- [ ] **SQL Supabase** (ejecutar manualmente): `supabase/migration_verificacion_ric_sat.sql` y `supabase/migration_verificacion_ric_sat_items.sql` — Anexo SAT por tablero (checklist itemizado) + vínculo a Test de Alimentadores
- [ ] **SQL Supabase** (ejecutar manualmente): `supabase/migration_checklists_terreno.sql` — permisos del módulo nuevo `checklists_terreno` (vista `/checklists-terreno`). Sin esto nadie fuera de Gerencia/Admin de software ve el enlace ni pasa el `puedeVer()` de la API, aunque el código ya esté en producción
- [ ] Configurar `SUPABASE_SERVICE_ROLE_KEY` y `SMTP_*`/`ADMIN_SOFTWARE_EMAIL` en Vercel — sin esto el enrolamiento no invita usuarios ni avisa por correo
- [ ] Aplicar permisos por departamento al resto de los módulos (hoy solo Materiales tiene el patrón completo) — uno por sesión, ver docs/departamentos/
- [ ] Notificaciones push cuando stock cae bajo mínimo
- [ ] Asignación de materiales a proyecto con seguimiento de consumo real vs planificado
- [ ] Histórico de entregas de herramientas por trabajador
- [ ] Multi-empresa / multi-bodega
- [ ] App móvil o PWA para escaneo de códigos de barra
