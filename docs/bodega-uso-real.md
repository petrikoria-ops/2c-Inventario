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
  la lista de Obras; desde las fases 2, 3 y 4 también **conteo**, **ingresos** y **picking**. **En desarrollo**, herramientas y su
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
  (resuelto en la fase 3: el stock entra por recepción) · `despachar_pedido_bodega` todo o nada (resuelto en la fase 4: picking y entrega parcial).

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

## Fase 2 — inventariado general (hecha en local)

**Qué hace**: un conteo por zona, a ciegas, desde el celular, que al cerrarse deja el stock y la ubicación de cada material
en orden. Se entra por «Conteo de inventario» (menú Inventario y Inicio de Bodega).

- **Stock por ubicación** (`20261226100000`): nueva tabla `stock_ubicacion` (la suma por material = `stock_actual`, vista
  `v_stock_descuadre` para vigilarlo) y la ubicación de sistema **SIN-UBICAR** (en Bodega, no se desactiva ni se rotula): todo
  el stock que ya existe parte ahí y se va ubicando al contar. `registrar_movimiento` gana `p_ubicacion_id` (opcional): entrada →
  suma ahí (o en SIN-UBICAR); salida → descuenta de la elegida (debe alcanzar) o, sin elegir, primero de SIN-UBICAR y luego de las
  otras (así vales, despachos y entregas actuales siguen igual); ajuste → la diferencia cae en la ubicación elegida (o SIN-UBICAR).
  Nadie escribe `stock_ubicacion` directo. `mover_entre_ubicaciones()` cambia de estante sin alterar el total (queda en
  `movimientos_ubicacion`). **La elección OBLIGADA de ubicación en las salidas va en la fase 4 (picking)**; hoy las salidas
  antiguas descuentan sin pedirla.
- **Conteo** (`20261226110000`, folio `CT-AAAA-NNN`): sesiones por zona (conjunto de ubicaciones), personas asignadas, líneas
  `(ubicación, material, cantidad)`. Todo pasa por funciones que revisan el puesto; las tablas no tienen escritura directa.
  - **A ciegas**: `conteo_lineas.stock_base` (stock del sistema al contar) no es legible; el buscador del conteo no devuelve stock;
    las diferencias (`conteo_diferencias`) y los ajustes solo los ve quien aprueba.
  - **Líneas idempotentes** (`client_id`): el celular guarda cada línea primero en su memoria, la envía, y reintenta sola sin
    señal; reenviar no duplica. «Reemplazar» (el total aquí es X) o «sumar» (hay X más); si ya se contó ahí, avisa quién y cuánto.
  - **Material sin código / no registrado**: se anota como texto y queda «por revisar»; el jefe lo vincula a un material o lo
    descarta; mientras queden, no se cierra.
  - **Reconteo**: el jefe lo pide (seleccionados o todas las diferencias); nueva ronda, también a ciegas y solo de lo marcado.
  - **Cierre** (`cerrar_conteo`): solo Encargado de bodega (depto. bodega, nivel administrador) o Gerencia (master), con todas las
    zonas terminadas. Todo o nada (una transacción). Si el stock de una ubicación se movió después de contar, esa línea NO se pisa:
    queda para reconteo. Lo que se cuenta de más y existía «sin ubicar» se **reubica** (no es ajuste); el resto es un ajuste con el
    folio del conteo. Lo que tiene stock y no se contó queda para reconteo, salvo que el jefe marque «dar por inexistente» (en un
    conteo general también lo que siga en SIN-UBICAR).
  - **Excel** (`/api/conteo/<id>/exportar`): hoja Conteo (todos) y, para el jefe, Diferencias y Ajustes.
  - Preparado para herramientas como unidades (`herramienta_id`), pero hoy solo se cuentan materiales.
- **Cámara**: `@zxing/browser` (funciona en Safari de iPhone y Chrome de Android; no depende de BarcodeDetector) y la pistola como
  teclado en el mismo campo. `Permissions-Policy: camera=(self)` solo en `/conteo/*`.
- El módulo `conteo` queda **activo** por defecto; la migración también lo pasa a «activo» en `modulos_estado` si nadie lo tocó.
  Se puede apagar en `/admin/modulos`.

### Orden de despliegue (Fase 2)
1. Correr `docs/verificar-migraciones.sql`. Deben estar aplicadas, por fecha, hasta `20261225120000` (`…110000` ubicaciones es requisito).
2. Aplicar `20261226100000_stock_por_ubicacion.sql` y luego `20261226110000_conteo_inventario.sql` **ANTES del código**
   (el código nuevo llama funciones que antes no existían). El código viejo sigue funcionando con las migraciones puestas
   (la firma nueva de `registrar_movimiento` solo agrega un parámetro opcional).
3. Revisar `select * from v_stock_descuadre;` → debe dar 0 filas.
4. Desplegar el código.
Ojo: cada migración que redefine `siguiente_folio` pisa a la anterior; no volver a pegar una más antigua después de `…110000`.

### Límites conocidos (Fase 2)
- Probado en PGlite: RLS, permisos por puesto, líneas idempotentes (doble clic), reemplazar/sumar, ciego, cierre todo o nada
  (con una falla forzada), stock movido, reubicación, reconteo, conteo general y la cola del celular (sin señal / 5xx / rechazos).
- **NO probado**: la cámara real en iPhone/Android, la pistola física, las pantallas con sesión real y datos reales, ni el bloqueo
  entre conexiones simultáneas (PGlite es una sola conexión: el `FOR UPDATE` y los candados de línea se validan por lógica).
- «A ciegas» se cumple en pantallas y API del conteo (el buscador y el catálogo del celular no traen stock; `stock_base` y las diferencias están cerrados por permisos). Una persona con conocimientos técnicos aún podría leer el stock con consultas directas, porque `materiales` y `stock_ubicacion` son legibles para cualquier usuario con sesión (así funciona toda la app).
- El celular guarda una copia del catálogo (código, descripción, unidad; se renueva cada 6 h) para reconocer códigos sin señal; un material creado después de esa copia se consulta al servidor y, sin señal, no se reconoce.
- Quien cuenta ve su propia cola solo en ese celular (localStorage): si cambia de aparato con líneas sin enviar, esas líneas
  quedan en el primero hasta que vuelva a abrir el conteo ahí.
- Un conteo de varias personas sobre la MISMA ubicación y material se resuelve con «reemplazar/sumar» y el aviso; no hay fusión automática.

## Fase 3 — ingresos (hecha en local)
- **Qué hace** (`/ingresos`): recepción de varios ítems con proveedor, tipo y N° de guía/factura, ubicación (general y por ítem) y quién
  recibió (queda el usuario que crea y el que confirma). Se escanea (cámara o pistola) o se busca el material; si el ingreso
  viene de una compra (`solicitudes_compra`) se ve «pedido / ya recibido / falta» y el botón «Agregar lo pendiente».
- **Recepción parcial**: lo recibido de cada ítem de la compra se calcula de las recepciones confirmadas (vista `v_solicitud_item_recibido`);
  se pueden hacer varias recepciones contra la misma compra hasta completar. No se toca la tabla `solicitudes_compra` (su estado no cambia).
- **Confirmar = una sola vez**: la recepción nace en borrador (`guardar_recepcion`, idempotente por `client_id`). `confirmar_recepcion`
  bloquea la fila: apretarlo dos veces (o refrescar y reintentar) devuelve `ya_confirmada` y NO vuelve a sumar. Todo o nada:
  si un ítem falla (p. ej. material desactivado) no entra ninguno. El stock entra solo vía `registrar_movimiento` (historial + `stock_ubicacion`).
- **Documento único**: no se puede confirmar dos veces la misma guía/factura del mismo proveedor (el error nombra el folio). Folio `IN-AAAA-NNN`.
- **Permisos**: ver y crear = `puede_mover_stock()` (Bodega o Taller de cualquier nivel, Gerencia, admin software), en SQL y en
  `puedeMoverStock()` (TypeScript, comprobado igual en pruebas). Sin escritura directa a las tablas: todo por funciones.
- Módulo `ingresos` **activo** por defecto (la migración también lo activa en `modulos_estado` si nadie lo tocó). Cámara permitida en `/ingresos/*`.

### Orden de despliegue (Fase 3)
1. `docs/verificar-migraciones.sql`: deben estar aplicadas `20261226100000` y `20261226110000` (la nueva redefine `siguiente_folio` con todos los prefijos).
2. Aplicar `20261227100000_ingresos.sql` **ANTES del código** (el código llama funciones nuevas).
3. Desplegar el código.

### Límites conocidos (Fase 3)
- Probado en PGlite: permisos, borrador idempotente, doble confirmación simultánea, suma única, ubicación por ítem, parcial contra compra,
  guía duplicada, todo o nada, sin descuadres, y la lógica del formulario. **NO probado**: cámara/pistola reales, pantallas con sesión real, bloqueo entre conexiones reales.
- Sin cola sin señal (a diferencia del conteo): si falla la red, la pantalla conserva lo escrito y reintentar es seguro (mismo `client_id`).
- Una recepción confirmada no se edita ni se anula: se corrige con un ajuste de inventario.
- «Comprado» en Compras sigue sin ingresar stock; el stock entra solo por una recepción. El módulo de compras sigue en desarrollo.

## Fase 4 — salidas con picking (hecha en local)
- **Ciclo del pedido a bodega**: pendiente → **aprobado** (reserva stock) → **en picking** (una persona) → **preparado** → **despachado**. `rechazado` y `cancelado` liberan la reserva. Todo por funciones SQL (`aprobar_pedido_bodega`, `iniciar_picking`, `picking_confirmar_linea`, `terminar_picking`, `liberar_picking`, `despachar_pedido_picking`, `rechazar_/cancelar_/reservar_pedido_bodega`); un trigger impide cambiar estado o reserva con UPDATE directo desde una sesión.
- **Reserva**: `disponible = stock − reservado` (vistas `v_stock_reservado` / `v_stock_disponible`). Aprobar reserva todo o falla con el detalle por material; el Encargado puede aceptar reservar solo lo disponible, y «Reservar lo que falta» completa después (también sirve para pedidos aprobados antes de esta fase, que no tenían reserva). Los vales de salida (`crear_vale_despacho`) respetan lo reservado.
- **Picking** (`/picking`, `/picking/[id]`): la lista sale ordenada por lugar / zona / ubicación (lo «sin ubicar» al final) y no toma unidades ya asignadas a otro pedido en preparación. Cada línea: ir a la ubicación, escanear ubicación y material (cámara o pistola) o confirmar «sin escanear» (queda marcada `manual`), confirmar cantidad o marcar faltante con motivo. Confirmar es un SET: apretar dos veces no suma. Dos personas no pueden preparar el mismo pedido (la segunda recibe quién lo tiene); quien lo prepara o el Encargado/Gerencia lo libera.
- **Despacho** (entrega total o parcial): `despachar_pedido_picking` crea el vale (VD), descuenta cada línea **de su ubicación**, mueve la reserva y cierra o deja saldo, en una transacción. Con faltante: «dejar saldo pendiente» (vuelve a aprobado, con su reserva, y se prepara el saldo en otra pasada) o «cerrar con faltante» (libera lo no entregado). Un pedido puede tener varios vales (`pedidos_bodega_vales`). `despachar_pedido_bodega(bigint)` queda como envoltorio y ya no despacha sin picking.
- **Salida manual (`/salidas/nueva`)**: ahora la persona DEBE elegir de qué ubicación sale cada material (lista con lo que hay en cada una); el servidor lo exige (`p_exigir_ubicacion`) y no deja sacar lo reservado. La ubicación queda en el vale (`vales_despacho_items.ubicacion_id`).
- **Permisos**: aprobar / rechazar / reservar = Encargado de bodega o Gerencia (`puede_aprobar_pedido_bodega()` = `esJefeDeBodegaOGerencia`, comprobado igual en pruebas); preparar y despachar = `puede_mover_stock()` (y, para despachar, quien lo preparó o el Encargado); cancelar = quien pidió (pendiente/aprobado) o el Encargado.
- Módulo `picking` **activo** por defecto (la migración también lo activa en `modulos_estado` si nadie lo tocó).

### Orden de despliegue (Fase 4)
1. `docs/verificar-migraciones.sql`: deben estar aplicadas hasta `20261227100000`.
2. Aplicar `20261228100000_picking.sql` **ANTES del código** (el código nuevo llama funciones nuevas; el código viejo sigue andando, salvo que aprobar/rechazar con el código viejo falla hasta desplegar, porque el UPDATE directo del estado ahora está cerrado).
3. Desplegar el código. Los pedidos que ya estaban «aprobados» no tienen reserva: el Encargado usa «Reservar lo que falta» antes de prepararlos.

### Límites conocidos (Fase 4)
- Probado en PGlite: permisos por rol, guardia contra UPDATE directo, reserva (completa / parcial / doble clic), disponible, salidas que respetan la reserva, ubicación obligatoria, picking con escaneo correcto/equivocado/manual, bloqueo de la segunda persona, retomar, faltantes, terminar, despacho parcial con saldo, segunda entrega, cierre con faltante, doble despacho a la vez, rechazo/cancelación que liberan, liberar picking, dos pedidos sin repartirse las mismas unidades, y la lógica de lectura del escáner. **NO probado**: cámara y pistola reales, pantallas con sesión y datos reales, ni los bloqueos entre conexiones reales (PGlite es una sola).
- La reserva la respetan los vales de salida y los pedidos; un movimiento manual (`/api/movimientos`) o un ajuste no la consulta.
- Sin cola sin señal en picking (a diferencia del conteo): si no hay señal la línea NO queda guardada y la pantalla lo avisa para reintentar; confirmar la misma línea de nuevo es seguro.
- Eliminar un vale (`eliminar_vale_despacho`) devuelve el stock pero no reabre el pedido.
- Un ítem de pedido sin material del catálogo no se puede aprobar (no hay qué reservar).
