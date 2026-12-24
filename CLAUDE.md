# 2C Inventario — Contexto para Claude Code

Sistema de gestión interna para **2C Montajes y Proyectos Eléctricos**. Nació como inventario y se está ampliando a una app de toda la empresa (Bodega, Taller, Oficina Técnica, Prevención, RRHH, Directiva). Lee este archivo al inicio de cada sesión antes de tocar cualquier código.

**Si vas a trabajar en un departamento específico**, lee también su doc en `docs/departamentos/` (ver tabla en la sección "Roles y Departamentos" más abajo) — ahí está el detalle de roles, permisos y pendientes de esa área sin recargar este archivo con las 24 combinaciones de puesto que existen en la empresa.

---

## Stack

| Capa | Tecnología |
|---|---|
| Framework | Next.js 14 App Router (`^14.2.20`) |
| Base de datos | Supabase (PostgreSQL + PostgREST + Auth) |
| Lenguaje | TypeScript 5 |
| Estilos | Tailwind CSS + clases utilitarias propias en `globals.css` |
| Iconos | `lucide-react ^1.20.0` — **sin sufijo `Icon`** (ej. `Handshake`, no `HandshakeIcon`) |
| Email | `nodemailer` vía SMTP de la empresa (solo para notificar al Administrador de software) |
| Runtime | Node.js / Vercel-ready |

**Variables de entorno necesarias** (detalle y comentarios en `.env.example`):
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=    # server-only — invitar usuarios desde /admin/solicitudes
SMTP_HOST= / SMTP_PORT= / SMTP_USER= / SMTP_PASS=   # aviso de solicitudes al admin
ADMIN_SOFTWARE_EMAIL=         # a quién le llega el aviso de cada solicitud
NEXT_PUBLIC_SITE_URL=         # para armar links absolutos en los correos
GROQ_API_KEY=                 # opcional — el agente IA funciona sin él
```

---

## Roles y Departamentos

Antes cualquier usuario autenticado tenía acceso total. Desde la migración `supabase/migration_roles_y_perfiles.sql` existe la tabla `perfiles` (departamento + puesto + nivel_acceso por usuario) y `lib/auth/permisos.ts` (tipos, `getPerfil()`, `puedeVer()`/`puedeEditar()`, mapa de módulos por departamento).

**Niveles de acceso** (pirámide de roles cross-departamento, de menor a mayor): `maestro` (Maestro/Ayudante) → `modificador` (Supervisor) → `administrador` (Jefe de departamento / Visitador de obra) → `master` (Gerencia, acceso total) — más `admin_software`, aparte de la pirámide (gestiona usuarios). `administrador`/`modificador`/`maestro` NO son bypass de código, a diferencia de `master`/`admin_software` — su acceso real sigue viniendo de `permisos_puesto`/`permisos_usuario_overrides`. Ver `docs/departamentos/piramide.md`.

**Docs por departamento** (léelos solo si vas a trabajar ahí):

| Departamento | Doc | Roles |
|---|---|---|
| Bodega | `docs/departamentos/bodega.md` | Ayudante, Bodeguero, Chofer-bodeguero, Encargado, Ayudante de encargado |
| Taller | `docs/departamentos/taller.md` | Ayudante de maestro, Maestro 1/2, Maestro Mayor, Encargado, Ayudante de encargado |
| Oficina Técnica | `docs/departamentos/oficina-tecnica.md` | Jefe, Proyectista/ingeniero, Ayudante de jefe, Técnico junior |
| Prevención | `docs/departamentos/prevencion.md` | Prevencionista |
| Recursos Humanos | `docs/departamentos/rrhh.md` | Jefe, Asistente, Practicante |
| Directiva | `docs/departamentos/directiva.md` | Gerente, Jefe directivo, Jefe ejecutivo, Supervisor eléctrico, Visitador de obra |
| Administración de software | `docs/departamentos/admin-software.md` | Administrador de software (gestiona usuarios/roles, no es un departamento operativo) |

**Enrolamiento**: `/solicitar-acceso` (público) → genera código y avisa por correo al `ADMIN_SOFTWARE_EMAIL` → el Administrador de software lo aprueba en `/admin/solicitudes` (logueado + código correcto) → se crea el `perfil` y se invita al usuario por correo (Supabase Admin API, `lib/supabase/admin.ts`). Usuarios sin perfil quedan confinados a `/pendiente-aprobacion` por el middleware.

**Módulo de referencia con permisos ya aplicados**: Materiales (`TablaMateriales.tsx` + sus rutas API) — usa el mismo patrón (`requireEditable('materiales')` server-side, prop `editable` en el componente) al extender permisos a otros módulos.

## Log de errores

`supabase/migration_error_log.sql` (ejecutar manualmente) crea `error_log`. `lib/errors/logError.ts` inserta sin pedir la fila de vuelta (mismo motivo que `solicitudes_enrolamiento`: el que loguea el error rara vez es admin, y RLS solo deja ver/resolver a `admin_software`/`master`). Aplicado como referencia en `app/api/agente/route.ts` y `app/api/admin/solicitudes/[id]/aprobar/route.ts` — replicar el mismo `try/catch` + `logError()` en otras rutas según se necesite, no es necesario envolver las 30+ rutas de una sola vez. Panel en `/admin/errors`, badge de pendientes en el Sidebar (solo admin).

---

## Arquitectura

```
app/                   ← Server Components (fetch datos en servidor)
  [ruta]/page.tsx      ← force-dynamic + getSupabaseServer()
  api/[ruta]/route.ts  ← API Routes (POST/PUT/DELETE desde Client Components)

components/            ← Client Components ('use client')
  [módulo]/Tabla*.tsx  ← listas con CRUD, selección múltiple
  [módulo]/Nueva*.tsx  ← formularios de creación
hooks/
  useSyncedState.ts    ← useState que sincroniza con props del servidor (NO usar en tablas con delete optimista)
types/index.ts         ← todos los tipos TypeScript (Supabase schema)
```

**Patrón de datos:**
- Server Component fetch → pasa `initialData` como prop → Client Component guarda en `useState`
- Mutaciones: `fetch('/api/...')` → actualización optimista local → `router.refresh()` para refrescar Server Component
- **NO** usar `useEffect(() => setItems(initialData), [initialData])` en tablas con delete — causa que los ítems reaparezcan por race condition entre escritura en Supabase y re-lectura del server component

**Números de serie correlativos:**
- Vales de despacho: `VD-YYYY-NNN`
- Entregas de herramientas: `EH-YYYY-NNN`
- Solicitudes de compra: `SC-YYYY-NNN`

---

## Layout

```
Sidebar: w-56 (224px) fijo a la izquierda — solo desktop
Main:    flex-1 md:ml-56
  └─ div: max-w-[1440px] mx-auto flex flex-col flex-1  ← wrapper centrado en layout.tsx
```

- Páginas de **tabla/inventario**: `<div className="p-5 w-full">` — la tabla w-full llena el espacio
- Páginas de **formulario**: `<div className="p-5 w-full max-w-3xl">` — legibilidad de form
- Páginas de **impresión** (`/imprimir`): `max-w-3xl mx-auto` — documento A4
- Agente IA: `flex flex-col flex-1 min-h-0` — no usar `h-screen` (rompe el flex del layout)
- Grilla home: `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5`

---

## Pruebas

`npm run probar` levanta una base Postgres **local en memoria** (PGlite, `scripts/pg-local.mjs`), aplica las migraciones y ejecuta `scripts/prueba-local.mjs` (RLS, triggers, funciones SQL, helpers de login/clave/cookie y temas). Debe terminar en verde antes de dar por listo un bloque, junto con `npx tsc --noEmit` y `npm run build`. Toda migración nueva lleva sus pruebas ahí. **Límite:** PGlite es una sola conexión (no prueba bloqueos entre conexiones reales) y no tiene Supabase Auth. Valida lo que dicen los archivos, no lo que hay en producción (estado real: `docs/consulta-estado-produccion.sql`).

## Migraciones

- **Nuevas:** `supabase/migrations/AAAAMMDDHHMMSS_nombre.sql`, idempotentes, con `search_path` fijo y `REVOKE EXECUTE` donde corresponda. Nunca se edita una ya aplicada ni las legadas (`supabase/migration_*.sql`). Se pegan a mano en el SQL Editor de Supabase.
- **Legadas:** su orden de aplicación en la base local está en `supabase/orden-local.txt`. `migration_00` no es idempotente de verdad (agrega `uq_entregas_herramientas_numero` dos veces).
- **Orden de despliegue:** cada migración dice en su cabecera si va antes o después del código (permisos: código primero; stock/folios y registro: migración primero).
- Estado y decisiones por bloque: `docs/endurecimiento-progreso.md`.

## Temas

La paleta de Tailwind (`brand.*`, `slate.*`, `white`) son variables CSS en tres roles (`--bg-*`, `--tx-*`, `--bd-*`) generadas por `npm run temas` en `app/temas.css` (**no se edita a mano**) desde `lib/temas/paleta.ts` («Clásico 2C», idéntico a siempre) y `lib/temas/estilos.ts` («Oscuro»). Cada persona elige claro/oscuro/auto en Mi cuenta → Vista (tabla `preferencias_usuario` + cookie `tema_modo`); el oscuro va rotulado «En pruebas» (colores de estado ya migrados; falta pasada visual con sesión). Ver `docs/temas.md`. No cambiar a mano colores de `app/temas.css`.

## Interruptor por módulo («Próximamente»)

Cada funcionalidad está `activo` o `en_desarrollo` (`lib/modulos/catalogo.ts` + tabla `modulos_estado`, la cambia solo `admin_software` en `/admin/modulos`). Lo apagado desaparece del menú, del Inicio, de las páginas (`app/template.tsx`) y de las API (`requireActivo`, y `puedeVer/Crear/…` dan false); los usuarios ven solo «Próximamente». Al agregar un módulo o pantalla nueva: sumarlo al catálogo (con su `defecto`), no solo a `permisos.ts`. Estado y plan de la puesta en uso de bodega: `docs/bodega-uso-real.md`. Verificar migraciones aplicadas: `docs/verificar-migraciones.sql`.

## Stock por ubicación y conteo

El stock se reparte por ubicación en `stock_ubicacion` (la suma por material = `stock_actual`; el stock que no está ubicado vive en la ubicación de sistema `SIN-UBICAR`). Se escribe SOLO con `registrar_movimiento(..., p_ubicacion_id)` y `mover_entre_ubicaciones()`, nunca directo. El inventariado es un **conteo por zona, a ciegas** (`/conteo`, tablas `conteo_*`, folio CT): lo cuentan personas asignadas desde el celular (cámara con `@zxing/browser` o pistola; cola local con reintentos, líneas idempotentes por `client_id`) y lo cierra, todo o nada, solo el Encargado de bodega o Gerencia (`cerrar_conteo`). Detalle y límites: `docs/bodega-uso-real.md` (Fase 2).

## Ingresos (recepciones)

`/ingresos`: recepción de varios ítems con proveedor, N° de guía/factura, ubicación y quién recibió, ligable a una compra (`solicitudes_compra`, con recepción parcial). Borrador (`guardar_recepcion`, idempotente por `client_id`) → `confirmar_recepcion` (una sola vez, todo o nada, stock solo vía `registrar_movimiento`); folio `IN`. Permiso = `puede_mover_stock()` / `puedeMoverStock()`. Una recepción confirmada se corrige con ajuste, no se edita. Detalle: `docs/bodega-uso-real.md` (Fase 3).

## Pedidos con picking (salidas)

Pedido a bodega: `pendiente → aprobado (reserva stock) → en_picking → preparado → despachado`; rechazar/cancelar liberan la reserva. Disponible = stock − reservado (`v_stock_disponible`). Todo cambio de estado/reserva va por funciones SQL (`aprobar_pedido_bodega`, `iniciar_picking`, `picking_confirmar_linea`, `terminar_picking`, `despachar_pedido_picking`…), no por UPDATE directo (lo cierra un trigger). El picking (`/picking`) lista por ubicación y valida escaneo; una sola persona prepara cada pedido; el despacho crea el vale y descuenta de cada ubicación en una transacción, total o parcial (saldo pendiente o cierre con faltante). Las salidas manuales (`/salidas/nueva`) exigen elegir la ubicación (`crear_vale_despacho(..., p_exigir_ubicacion)`). Detalle: `docs/bodega-uso-real.md` (Fase 4).

## Cuentas y acceso

Alta por `/solicitar-acceso` → aprobación atómica en `/admin/solicitudes` (invitación por correo o clave temporal). `perfiles.debe_cambiar_clave` lleva a `/crear-password`; `/mi-cuenta` cambia la clave. El middleware revisa que la cuenta siga activa (cookie firmada de 60 s). Sin correo/primer master: `scripts/crear-master.mjs`. Cada uso de «Ver como» queda en `ver_como_log`.

## Documentación bajo demanda (léela solo si vas a trabajar ahí)

| Tema | Doc |
|---|---|
| Módulos implementados (materiales, herramientas, trabajadores, entregas, despachos, proyectos/OT, solicitudes de compra, movimientos, agente IA, etiquetas, dashboard, recursos, checklist, importar, proveedores, hub de proyecto, avance de obra, verificación RIC N°18/19), sus APIs, tablas y SQL | `docs/modulos.md` |
| Home cockpit por departamento, "Ver como", listas con carga progresiva | `docs/home-cockpit.md` |
| Patrones de código recurrentes, clases CSS propias, colores de marca | `docs/patrones-y-css.md` |
| Backlog y migraciones SQL manuales pendientes | `docs/pendientes.md` |

**Hay migraciones SQL manuales pendientes en Supabase**; si algo falla al consultar tablas de avance de obra, verificación RIC o trabajadores, revisa `docs/pendientes.md` primero.

---

## Decisiones importantes

| Decisión | Motivo |
|---|---|
| **Sin precios en guía de despacho** | Documento interno de entrega, no factura |
| **Groq opcional** | El agente IA funciona sin API key — no bloquear el deploy |
| **Soft delete** (`activo: false`) | Nunca se borran filas — preservar historial de movimientos |
| **Delete optimista sin re-sync** | `setItems(prev => prev.filter(...))` es suficiente; `router.refresh()` posterior causa race condition y reaparición del ítem |
| **`force-dynamic` en páginas de formulario** | Garantiza datos frescos (proyectos, trabajadores) en cada visita |
| **Fetch en mount para selectores** | `EntregarHerramientas` y `NuevaSalida` hacen fetch propio al montar para no depender de SSR obsoleto |
| **`Array.from(Set)` en lugar de `[...Set]`** | El target TypeScript no soporta spread de Set — usar siempre `Array.from(selectedIds)` |
| **Lucide-react sin sufijo `Icon`** | v1.20.0 exporta `Handshake`, no `HandshakeIcon` |
| **Stock: solo `/api/movimientos`** | Nunca modificar `stock_actual` directamente — siempre vía endpoint de movimientos para mantener historial |

---

## Comandos útiles

```bash
npm run dev      # desarrollo local
npm run build    # verificar compilación (siempre antes de dar por listo)
npm run lint     # linting
```
