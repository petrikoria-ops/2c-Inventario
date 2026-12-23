# Bodega: puesta en uso real (rama `bodega-uso-real`)

El jefe autorizó SOLO: inventario, stock, ingresos y salidas con picking. Todo lo demás queda «en desarrollo»
(los usuarios ven una sola línea «Próximamente»). Plan por fases; cada fase se entrega y se aprueba antes de la siguiente.

Decisiones del dueño (2026-12-23): lugares = Bodega, Oficina Central, Taller de tableros y vehículos · los estantes ya
están rotulados (la app permite ponerles nombre y rotularlos con QR) · se escanea con celular y con pistola, lo más simple
posible · los materiales NO tienen código de barras cargado (el QR/código lo genera la app) · en una salida se OBLIGA a
elegir la ubicación · aprueba el cierre de un conteo el Encargado de bodega (y Gerencia).

## Fase 1 — base y «Próximamente» (hecha en local)

- **Interruptor por módulo**: `lib/modulos/catalogo.ts` (catálogo y estado por defecto) + tabla `modulos_estado`
  (`20261225100000`). Solo `admin_software` lo cambia, en `/admin/modulos`. Se aplica en: menú (`Sidebar`), Inicio,
  páginas (`app/template.tsx`, con la cabecera `x-pathname` del middleware), permisos (`puedeVer/Crear/Modificar/Eliminar`
  devuelven false para lo apagado, incluida Gerencia) y API (`requireActivo()` en las rutas sin chequeo de permiso).
  Admin ve todo con etiqueta «En desarrollo». Sin la tabla, rige el `defecto` del catálogo (mismo estado inicial).
- **Activos por defecto**: materiales, importar, movimientos, ajustes, pedidos a bodega, despachos, etiquetas, ubicaciones y
  la lista de Obras. **En desarrollo**: conteo, ingresos, picking (se activan al terminar las fases 2-4), herramientas y su
  entrega, trabajadores, entrega por mano, compras, proveedores, detalle de obra y todo lo demás.
- **Lugares y ubicaciones** (`20261225110000`): `lugares` (3 sembrados + vehículos) y `ubicaciones` con código fijo
  (`^[A-Z0-9][A-Z0-9-]{0,29}$`, inmutable), nombre y zona editables, desactivar en vez de borrar. Escriben solo Encargado /
  Ayudante de encargado / Chofer-bodeguero (de Bodega y Taller), Gerencia y admin (`puede_gestionar_ubicaciones()`).
  Pantalla `/ubicaciones` (alta de a una o pegando una lista, nombre, rotular). Rótulos QR en `/etiquetas/qr`
  (el QR lleva solo `U:<código>` o `M:<código>`; la hoja sale siempre en claro).
- **Hallazgos corregidos**: `?bajo_minimo=1` ahora filtra `/materiales` · folios PB y SA con `siguiente_folio`
  (`20261225120000`) · el stock inicial al crear/importar materiales entra como movimiento (antes se escribía directo) y
  `POST /api/materiales` solo acepta columnas permitidas · saludo de Inicio en hora de Chile.
- **Pendientes de fases siguientes**: cámara en `Permissions-Policy` (fase 2, con el escáner) · «comprado» no ingresa stock
  (fase 3, ingresos) · `despachar_pedido_bodega` todo o nada (fase 4, picking/entrega parcial).

### Orden de despliegue (Fase 1)
1. Con `docs/verificar-migraciones.sql` comprobar qué falta. Aplicar por fecha: `130000` (stock y folios) primero si falta.
2. `20261225120000_folios_pb_sa.sql` ANTES del código (el código nuevo pide folios PB/SA).
3. `20261225100000_modulos_estado.sql` y `20261225110000_ubicaciones.sql`: antes o después (sin la tabla de módulos rige el
   catálogo; sin las tablas de ubicaciones, `/ubicaciones` muestra un aviso).
4. Desplegar el código.

### Límites conocidos
- «Entrega por mano» comparte API con Despachos (`/api/salidas`): se oculta la pantalla, no se bloquea esa API.
- Las API con permiso por rol (POST/PUT/DELETE) se bloquean solas al apagar el módulo; las GET sin permiso llevan `requireActivo`.
- Probado en PGlite (RLS, funciones, lógica pura) y con capturas de la hoja de rótulos; NO probado en navegador con sesión
  real (menú/Próximamente por rol, impresión desde celular).
