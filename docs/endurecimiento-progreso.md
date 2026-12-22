# Endurecimiento 2C — progreso (fase 1, 1B y T)

Rama: `endurecimiento-fase-1`. Este archivo permite retomar sin el chat. Se actualiza al cerrar cada bloque.
Contexto completo (fuera del repo): `C:\Users\Benja\Desktop\PERSONAL\IA-Skills\kit-auditoria-web-pro\registros\2026-12-comparativo-2c-chl\` archivos 03, 04 y 05. Referencia CHL (solo lectura): `C:\Users\Benja\Desktop\PERSONAL\02-Proyectos-Software\Proyectos-Web\CHL-Gestion`.

Cambios ajenos sin commitear que NO se mezclan: `tsconfig.tsbuildinfo`, `CLAUDE.md.bak`, `memory/`, `public/terreno/plot.log`.

## Decisiones del usuario (2026-12-22)

| Tema | Decisión |
|---|---|
| Solicitud pública `/solicitar-acceso` | Se mantiene. El código de verificación se **quita** (hoy se compara en el navegador y no protege). |
| Cuentas sin correo | **Sí hay**: clave temporal + `debe_cambiar_clave` + página «Mi cuenta» (cambio de clave verificando la actual; mín. 10 caracteres con mayúscula, minúscula y número) + `scripts/crear-master.mjs`. |
| Ficha de trabajador | `trabajadores.perfil_id` **opcional**, con índice único parcial y bloque «Permisos efectivos». No se obliga. |
| Ajuste de inventario aprobado | Se **rechaza (409)** si el stock cambió desde la solicitud. La función lleva `p_stock_esperado`. |
| Estilos | Solo «Clásico 2C» (predeterminado, idéntico a hoy) y «Oscuro». Más estilos después: son datos. |
| Alcance del estilo | **Por usuario**, más modo claro/oscuro/auto. |

## Línea base

- `npx tsc --noEmit` antes de tocar nada: **0 errores** (2026-12-22).
- `npm run build` y `npm run probar`: pendientes de medir (probar aún no existe).

## Plan (de `arquitecto`, ejecutado sin volver a llamarlo)

Orden de despliegue: **permisos = código y luego migración** (si no, se rompe el PATCH actual); **stock = migración y luego código**.

1. Preparación: tsc de referencia, consulta de solo lectura (`docs/consulta-estado-produccion.sql`). ← en curso
2. Con OK: PGlite como devDependency. Stubs: roles, `auth.users`/`auth.uid()`, `storage.*`, publicación `supabase_realtime`. `supabase/orden-local.txt` = `migration_00_ejecutar_todo.sql` + los 24 restantes según su «Requiere». Migraciones nuevas en `supabase/migrations/AAAAMMDDHHMMSS_*.sql`. Verificar que el catálogo local coincide con producción y que `npm run probar` **demuestra el hueco**.
3. Código primero: `/api/admin/permisos/*` y `admin/usuarios/[id]` escriben con `getSupabaseAdmin` (`import 'server-only'`).
4. Migración: `permisos_*` sin escritura para `authenticated` (la lectura de `permisos.server.ts` sigue); `perfiles` solo SELECT + trigger guardia; `search_path` en funciones DEFINER. Prueba: admin_software → master = 42501.
5. Folios: tabla de contadores sembrada con los máximos actuales + `siguiente_folio(prefijo)` que salta ocupados. CHECK `NOT VALID` y UNIQUE tolerantes.
6. Funciones SECURITY INVOKER llamadas con el cliente de sesión; `FOR UPDATE` ordenado por id; usuario desde `auth.uid()`.
7. Rutas a rpc: movimientos, salidas, salidas/[id], pedidos-bodega/[id]/despachar, **solicitudes-ajuste/[id]** (no estaba en la lista original), materiales/upsert; folios EH (herramientas/entregar), VD (salidas, despachar), SC (solicitudes, proyectos/[id]/solicitud). Prueba de concurrencia.
8. Registro 1B: aprobar reservando `estado='aprobada' where estado='pendiente'` y revertir si falla; «Reenviar acceso»; enrolamiento endurecido con índice único parcial por correo; `next` solo rutas internas; middleware revisa `activo` con TTL ≤ 60 s.
9. `lib/errors/respuestaError.ts` y reemplazo hasta que el grep de `error.message` en respuestas dé 0.
10. CSP primero en Report-Only. Probar cámara de `/terreno`, PUT firmado a Storage, PDF en iframe y APK.
11. Tabla de auditoría de «Ver como».
12. Temas: capturas de referencia (pide OK por Playwright). Variables en canales RGB mapeadas por separado en `backgroundColor`, `textColor` y `borderColor` (en oscuro `bg-white` ≠ `text-white`). `brand.border` `#D8D8D8` ≠ `--c-border` `#E2E4E7`. Diferencia de píxeles: 0.
13. Script de conversión hex→variable por lotes (≈497 estilos inline en 105 archivos y ≈183 clases red/amber/etc.). Excluir marca, semáforo e `/imprimir`.
14. Tabla `preferencias` con RLS por `auth.uid()`, cookie para primer render, contraste AA.
15. Cierre por bloque: tsc, build, probar, este archivo. Al final `AUDITORIA_PROGRESO.md` y `CLAUDE.md` (Pruebas, Migraciones, Temas).

**Costosas de revertir:** firmas de las rpc, valores iniciales de los folios, esquema de variables de color, cierre de escritura en `perfiles`.

**Riesgos:** producción se armó con SQL manual (sin comparar el catálogo, las pruebas validan otra base); `CHECK NOT VALID` deja sin poder editar filas que ya tienen stock negativo; Next 14 sin nonce exige `'unsafe-inline'` en la CSP; DRS, INSP, ALIM, RIC, PB y SA tienen el mismo defecto de folio (fuera de alcance).

## Estado real de producción (consulta corta de solo lectura, pegada por el usuario el 2026-12-22)

- `materiales.stock_actual < 0`: **0 filas** → el CHECK `stock_actual >= 0` entra sin dejar filas inválidas.
- Folios con prefijo EH-/VD-/SC- (filas | duplicados | máximo): `entregas_herramientas` 8 | 0 | **EH-2026-008**; `solicitudes_compra` 3 | 0 | **SC-2026-003**; `vales_despacho` 0 (aún no hay VD-); `pedidos_bodega`, `checklists_drs`, `pruebas_alimentadores`, `inspecciones_prevencion`, `solicitudes_ajuste_inventario`, `verificaciones_ric`: 0. → Sembrar contadores: EH-2026 = 8, SC-2026 = 3, VD-2026 = 0.
- **Confirmado el hueco en producción:** `permisos_puesto` y `permisos_usuario_overrides` tienen `authenticated_full_access ALL using=true`; `perfiles` tiene `admin_gestiona_perfiles ALL using=es_admin_o_master()`. Existen pedidos_bodega, solicitudes_ajuste_inventario, verificaciones_ric, checklists_drs, pruebas_alimentadores e inspecciones_prevencion (esas migraciones se aplicaron).
- **No se corrió la consulta completa** (`docs/consulta-estado-produccion.sql`): sigue pendiente la comparación del catálogo local con producción (constraints, funciones, triggers).

## Hallazgos durante la ejecución

- **`migration_00_ejecutar_todo.sql` no es idempotente de verdad.** Agrega `uq_entregas_herramientas_numero` dos veces (líneas 215 y 463). La segunda lanza `duplicate_table` (42P07), que el bloque `EXCEPTION WHEN duplicate_object` no captura, y el script se corta. En la base local se amplía la captura en memoria (`pg-local.mjs`); el archivo **no se editó** porque puede estar aplicado en producción.
- La `seed` y `roles_y_perfiles`/`error_log` no se aplican en local (subsumidos o con datos reales). El primer master con correo fijo (`migration_00` línea ~289) no afecta en local porque `auth.users` nace vacío.

## Sesiones sugeridas

A: bloques 1-2 · B: bloques 3-4 (permisos y perfiles) · C: folios y stock (5-7) · D: registro 1B (8) · E: errores y CSP (9-10) · F: «Ver como» y capturas (11-12) · G-H: temas (13-14) · cierre (15).

## Avance por bloque

| Bloque | Estado | Notas |
|---|---|---|
| 1 Preparación | en curso | tsc base 0 errores. Falta: el usuario corre `docs/consulta-estado-produccion.sql` y comparte el resultado. |
| 2 Base local PGlite | **hecho** (2026-12-22) | `@electric-sql/pglite` ^0.6.4 instalado (OK del usuario). `scripts/pg-local.mjs`, `scripts/prueba-local.mjs`, `supabase/orden-local.txt`, `npm run probar`. tsc 0 errores, build verde, probar 4/4. Las 25 migraciones legadas aplican en una base limpia **con un ajuste local** (ver hallazgo). Las pruebas demuestran dos huecos: (1) un `maestro` escribe `permisos_usuario_overrides`/`permisos_puesto` y modifica permisos de otro; (2) un `admin_software` se sube a `master` escribiendo `perfiles`. Esas pruebas están marcadas «HUECO» y se **invierten** en los bloques 3-4. Pendiente: comparar el catálogo local con producción cuando llegue el resultado de `docs/consulta-estado-produccion.sql`. |
| 3-4 Permisos y perfiles | **hecho en local** (2026-12-22); migración **NO aplicada en producción** | Código: `lib/supabase/admin.ts` con `import 'server-only'`; `/api/admin/permisos/{puesto,overrides,overrides/[id]}` y `/api/admin/usuarios/[id]` escriben con `getSupabaseAdmin`; esa última ahora también impide que un `admin_software` modifique la cuenta de un `master`. Migración: `supabase/migrations/20261222120000_cierre_permisos_perfiles.sql` (quita `authenticated_full_access` y `admin_gestiona_perfiles`; REVOKE de escritura a anon/authenticated; lectura acotada: cada usuario ve su puesto y sus excepciones; trigger `zz_perfiles_guardia`; `search_path` fijo en las SECURITY DEFINER sin él). Pruebas: `npm run probar` 27/27 (las 4 pruebas «HUECO» pasaron a exigir 42501). tsc 0, build verde. **Orden de despliegue: código primero, luego migración** (el código nuevo funciona con las políticas viejas). Pendiente: OK del usuario para aplicar en producción, y probar en la app real el PATCH de usuarios y la matriz de `/admin/permisos`. **Diferido:** «el nivel sale del puesto» (tabla `puestos`): cambia lo que hoy elige el formulario de usuarios; decidir con el usuario. |
| 5-7 Folios y stock | **hecho en local** (2026-12-22); migración **NO aplicada en producción** | Migración `supabase/migrations/20261222130000_stock_y_folios.sql`: `folio_contadores` + `siguiente_folio(prefijo)` (EH/VD/SC, año en hora de Chile, bloqueo de fila, salta ocupados; sembrada con el máximo actual: en producción EH=8, SC=3, VD=0); `usuario_actual()`; `registrar_movimiento` (FOR UPDATE, usuario de la sesión, `p_stock_esperado`); `crear_vale_despacho`, `eliminar_vale_despacho`, `despachar_pedido_bodega`, `resolver_ajuste_inventario` (todo-o-nada); columna `vales_despacho.creado_por`; CHECK tolerantes (stock/precio/cantidad ≥ 0 o > 0) y UNIQUE de folios. Todas con `search_path` fijo, EXECUTE solo a authenticated/service_role. Código: `lib/errors/respuestaError.ts` (mapeo por código; **es el archivo del bloque 9**, ya creado) y rutas `movimientos`, `salidas`, `salidas/[id]`, `pedidos-bodega/[id]/despachar`, `solicitudes-ajuste/[id]` (ahora **409** si el stock cambió), `herramientas/entregar`, `solicitudes`, `proyectos/[id]/solicitud` por `rpc`; `materiales/upsert` ya no pisa el stock de materiales existentes (avisa en `errors`); el formulario de movimientos muestra «Registrado por: tu cuenta». Pruebas: `npm run probar` **75/75**; tsc 0; build verde. **Orden de despliegue: migración PRIMERO, código DESPUÉS** (el código nuevo llama a las funciones). **Límite de las pruebas:** PGlite es una sola conexión, así que las «simultáneas» corren en fila: validan la lógica, no el bloqueo `FOR UPDATE` entre conexiones reales; eso solo se prueba contra un Postgres de verdad. Decisiones: en el vale, `usuario` sigue siendo «Solicitado por» (dato de negocio del formulario) y quién registra queda en `creado_por` y en `movimientos.usuario`; una cantidad 0 en entrada/salida/devolución ahora se rechaza (la UI ya lo hacía). Fuera de alcance, mismo defecto de folio pendiente: DRS, INSP, ALIM, RIC, PB, SA y `publico/[token]/crear`. Cualquier usuario con sesión puede llamar `rpc` directo (igual que hoy puede escribir directo): se cierra con el RLS por módulo (fase 2). |
| 8 Registro 1B (= bloque 5 del orden del prompt maestro) | **hecho en local** (2026-12-22); migración **NO aplicada en producción**; sin commitear | Migración `supabase/migrations/20261222140000_registro_usuarios.sql` (aditiva, idempotente): `perfiles.debe_cambiar_clave`; `solicitudes_enrolamiento.codigo_verificacion` pasa a opcional, índice único parcial `uq_solicitud_pendiente_email` (se omite con WARNING si ya hay pendientes duplicadas), CHECK NOT VALID de largos y departamento, INSERT público solo «pendiente» y sin resolver; `trabajadores.perfil_id` opcional con índice único parcial (`ON DELETE SET NULL`). Código: **aprobar** atómico (reserva `update … where estado='pendiente'`, crea la cuenta por invitación o por clave temporal, crea el perfil; si falla borra SOLO la cuenta creada en esa llamada por id y devuelve la solicitud a pendiente; el error va a `error_log`); **rechazar** exige que siga pendiente (409); **Reenviar acceso** `POST /api/admin/usuarios/[id]/acceso` (modo `correo`: re-invita si nunca confirmó, si no manda restablecer; modo `clave_temporal`) con botones en `PanelUsuarios`; `/api/solicitudes-enrolamiento` endurecida (tope 4 KB, valida departamento y puesto contra la lista oficial, escapa HTML y asunto del correo, 409 si ya hay pendiente, sin código); `next` del login filtrado (`lib/auth/siguiente.ts`); **middleware** revisa `activo` (si está inactiva cierra sesión y manda a /login) y `debe_cambiar_clave` (lleva a /crear-password) con cookie **firmada (HMAC con la llave de servicio) de 60 s** (antes: sin firma y 30 min; la cookie vieja ya no sirve; sin secreto no cachea; si falta la columna nueva usa un respaldo para no mandar a todos a /pendiente-aprobacion); **/crear-password** guarda por `/api/cuenta/clave-inicial` (solo si `debe_cambiar_clave`); **/mi-cuenta** + `/api/cuenta/clave` (verifica la actual con un cliente aparte; mín. 10 con mayúscula, minúscula y número, `lib/auth/clave.ts`); enlace «Mi cuenta» desde el bloque de usuario del Sidebar; `scripts/crear-master.mjs` (alta atómica, clave en un archivo `0600`, no sobrescribe); ficha de trabajador: `PUT /api/trabajadores/[id]/cuenta` (solo admin) y bloque «Cuenta de acceso» + «Permisos efectivos» (solo admin/master); `perfil_id` no se acepta ni se devuelve en las rutas abiertas de trabajadores. Pruebas: `npm run probar` **118/118**; tsc 0; build verde. **Orden de despliegue: MIGRACIÓN primero, código después** (el código viejo sigue funcionando con la migración). **No probado contra Supabase real** (PGlite no tiene Auth): invitación/re-invitación/restablecer, `createUser` con clave, `deleteUser`, ban y el cierre de sesión del middleware; hay que probarlos a mano con una cuenta de prueba tras desplegar. **Límites:** `debe_cambiar_clave` redirige páginas, no bloquea `/api/*`; las invitaciones ya enviadas antes de este cambio (perfil con `debe_cambiar_clave=false`) no pueden usar `/crear-password`: usa «Reenviar acceso». El `auth.admin.signOut(id,'global')` de CHL NO se copió (en 2C se usa el ban). Una solicitud pública sigue sin límite de frecuencia por IP (fuera de alcance). |
| 9-10 Errores y CSP | pendiente | |
| 11 «Ver como» | pendiente | |
| 12-14 Temas | pendiente | |
| 15 Cierre y docs | pendiente | |
