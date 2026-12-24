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

## Proyecto de inventario (rama `inventario-proyecto`) — parte B: base de datos (hecha en local)

Capa de PLANIFICACIÓN sobre el motor de conteo de la Fase 2 (no es un motor paralelo). Migración `20261229100000_proyecto_inventario.sql`;
las pantallas (partes C a F) aún no existen. El módulo `inventario_general` nace **en desarrollo** (nadie lo ve).

- **1 proyecto INV = 1 sesión de conteo general** (se crea al pasar a «en conteo»; la UI mostrará solo el folio INV). Estados:
  borrador → en preparación → en conteo → en revisión → cerrado (o anulado con motivo). Zonas = grupos de ubicaciones + personas;
  su estado (pendiente / contando / contada / en reconteo / aprobada) se CALCULA de los datos reales. Aprobar una zona se revoca
  sola si se reabre una de sus ubicaciones.
- **Etapas**: 8 precargadas; la 4 a la 7 se calculan (ubicaciones revisadas, diferencias recontadas, productos nuevos resueltos,
  zonas aprobadas); 1, 2, 3 y 8 son manuales.
- **Contar**: `inventario_guardar_linea` (modo `nuevo` falla con `ya_contado` si ahí ya hay conteo: nunca duplica en silencio;
  `reemplazar` corrige; `sumar` suma). Idempotente por `client_id`. Estado bueno/dañado/obsoleto, nota y foto (bucket privado
  `inventario-fotos`). Cada persona cuenta SOLO en su zona (la base lo exige con un trigger, incluso llamando directo a
  `guardar_conteo_linea`); quien aprueba, en cualquiera. «Ubicación vacía» la deja revisada.
- **Productos nuevos**: se proponen aparte del catálogo (`inventario_propuestos`); se busca parecidos antes (sin mostrar stock);
  el jefe los crea (stock 0, sin precio: el stock entra con el ajuste del cierre), asocia a un material (queda marcado «referencia
  tomada al asociar») o descarta con motivo. Código sugerido `PREFIJO-NNN` con `categorias.prefijo_codigo` (**sin sembrar: los
  prefijos reales de producción están por verificar**). Lo contado de un producto nuevo no cuenta como «diferencia a recontar».
- **Movimientos durante el conteo**: se guarda el stock al contar y se compara al cerrar. Si cambió, el cierre se RECHAZA
  (`stock_movido`) y se pide reconteo de ese ítem; nunca se pisa un movimiento posterior. No se congelan zonas.
- **No contados** nunca pasan a 0 solos: el jefe decide por ítem (confirmar 0 / dejar igual / recontar); también lo «sin ubicar»
  que no apareció en ningún estante. Diferencias fuera de tolerancia (% y/o unidades configurables) exigen reconteo o que el jefe
  las acepte. `cerrar_conteo` se redefinió (misma firma) para respetar esas decisiones; para un conteo suelto (CT) no cambia.
- **Cierre** (`cerrar_inventario`, solo Encargado de bodega o Gerencia): una transacción, ajustes con `Ajuste por inventario INV-…`
  en el motivo; repetirlo no duplica (la segunda llamada recibe «ya está cerrado»). Un inventario cerrado no se edita.
- **Bitácora** `inventario_bitacora`: solo inserción (un trigger lo impide incluso al dueño de la base); la escriben las funciones en la
  misma transacción de cada acción. Las líneas de conteo ya son historial (las corregidas quedan anuladas, no se borran).

### Orden de despliegue (parte B)
1. `docs/verificar-migraciones.sql`: deben estar aplicadas las fases 1 a 4 (hasta `20261228100000`). **Por verificar si ya lo están en producción.**
2. Aplicar `20261229100000_proyecto_inventario.sql` **ANTES** del código (las pantallas llamarán funciones nuevas). Redefine
   `siguiente_folio` y `cerrar_conteo`: no pegar después una migración más antigua que las redefina.
3. Sin código nuevo todavía: aplicarla antes no cambia nada de lo que ve la gente.

### Límites conocidos (parte B)
- Probado en PGlite (567 pruebas): permisos por rol, zona obligatoria, ciego, doble clic, reintento sin señal, dos personas contando lo
  mismo, producto duplicado, stock movido, no contados, tolerancia, cierre todo o nada y bitácora inmutable. **NO probado**: bloqueos
  entre conexiones reales (PGlite es una sola), el bucket de Storage (solo un stub) ni nada de pantallas/celular.
- `esJefeDeBodegaOGerencia` (TypeScript) incluye a `admin_software`, pero `puede_aprobar_conteo()` (SQL) no: en la base solo aprueban
  el Encargado de bodega y Gerencia. La barrera real es la base.
- Si el stock se mueve entre contar y asociar un producto nuevo a un material existente, esa línea toma la referencia al asociar
  (no al contar) y no detecta el movimiento; queda marcada `base_tardia` para que el jefe lo vea.
- Dos propuestas iguales a la vez desde distintos teléfonos: la segunda puede recibir un error de unicidad en vez del aviso «duplicado».

### Parte C — plan, zonas y conteo en el celular (rama `inventario-proyecto`)

- **Pantallas:** `/inventario` (lista + «Nuevo inventario»), `/inventario/[id]` (avance, plan, 8 etapas, zonas y personas; el avance se relee solo cada 20 s mientras se cuenta) y `/inventario/[id]/contar` (celular). Menú «Proyecto de inventario» e Inicio de Bodega, ambos tras el interruptor `inventario_general` (nace apagado).
- **APIs:** `/api/inventario` (crear), `[id]` (editar plan), `[id]/estado`, `[id]/etapas`, `[id]/zonas` (crear/editar/eliminar), `[id]/lineas`, `[id]/ubicacion` (terminar/reabrir/vacía), `[id]/consultar`, `[id]/foto`, `catalogo`, `buscar`. Todas llaman a las funciones `inventario_*`; quién puede lo decide la base. `respuestaInventario` conserva el `hint` (p. ej. `ya_contado`) para que el celular ofrezca Sumar/Corregir.
- **Celular:** reutiliza la cola local con reintentos (`lib/conteo/cola.ts`, ampliada con modo `nuevo`, estado/nota/foto, `hint` y `reenviarConModo`), el catálogo local y la cámara/pistola. La cola del proyecto se guarda con prefijo `inventario:` para no mezclarse con la de un conteo suelto del mismo número. Una línea «nueva» nunca pisa en silencio: si ya hay conteo se elige Sumar o Corregir. Foto opcional: se reduce en el celular (~1280 px) y se sube al guardar; sin señal se guarda sin foto. Aviso al salir con líneas sin enviar.
- **Piloto local:** `npm run piloto:inventario` recorre plan → zonas → dos personas contando → vacía → avance, con datos de prueba en memoria (no toca ninguna base real).
- **Lo que quedaba para la parte D** (productos nuevos, revisión por zona, reconteo y cierre) está en la sección siguiente. **Parte E:** panel en vivo completo, Excel y acta.
- **Límites conocidos:** editar el plan no permite *borrar* una fecha/responsable ya puesto (la función SQL conserva el valor si llega vacío); quien cuente sin el módulo `inventario_general` en su puesto ve la pantalla por enlace directo pero no el menú; no se probó en un celular real ni con cámara.

### Parte D — productos nuevos, revisión y cierre (rama `inventario-proyecto`)

- **Producto nuevo (celular):** «No está en el catálogo / producto nuevo» (o escanear un código desconocido) → descripción, unidad, categoría, marca, código de barras y foto opcionales → **buscar parecidos** (catálogo y propuestos del inventario, sin stock) → «Es este» o «Registrar como nuevo». No entra al catálogo: queda *propuesto* (con `client_id`, un reintento no lo duplica) y se cuenta con su propio id. Si ya existe en el catálogo, la base lo rechaza (`existe`). Dar de alta **necesita señal** (contar, no).
- **Reconteo (celular):** tras «Pedir reconteo» el proyecto vuelve a «en conteo» en la ronda siguiente; el celular muestra solo las ubicaciones y productos de la lista, avisa «RECONTEO» y no deja contar lo que no está en ella. Una línea de una ronda anterior guardada en el celular no se confunde con la nueva (`ronda` en la cola).
- **Revisión y cierre (jefe de bodega / Gerencia):** en `/inventario/[id]`: aprobar zonas contadas; **Pasar a revisión**; productos nuevos (*crear* con código `PREFIJO-NNN` o manual, stock 0 y precio 0; *asociar* a uno existente; *descartar* con motivo; foto por URL firmada); diferencias contra el sistema (fuera de tolerancia → *aceptar* o *recontar*; stock movido → *recontar*; marcas «base tardía», «mismo contador» y estado dañado/obsoleto); no contados (*dejar igual*, *confirmar 0* o *recontar*, uno a uno o todos); lista de lo que falta para cerrar; **Cerrar** (todo o nada; un segundo clic recibe «ya está cerrado») y **Anular** con motivo. Todo queda en la bitácora.
- **APIs nuevas:** `[id]/propuestos` (+ `[pid]`), `[id]/parecidos`, `[id]/codigo`, `[id]/zonas/[zid]/aprobar`, `[id]/decidir`, `[id]/reconteo`, `[id]/cerrar`, `[id]/anular`, `[id]/foto` (GET: URL firmada).
- **Sin cambios de base:** la parte D solo usa funciones de la migración de la parte B; no hay migración nueva. El orden de despliegue sigue siendo: migración B → código.
- **Límites conocidos:** el alta de un producto nuevo no funciona sin señal; la revisión envía a la pantalla solo las filas con algo que mirar (diferencia, movido o decisión) y muestra hasta 300 (el resto va en el resumen); si Gerencia (`admin_software`) abre la pantalla ve los botones del jefe pero la base solo deja actuar a Encargado de bodega y Gerencia; los ajustes de cierre se registran como movimientos «ajuste» con el folio INV en el motivo; no se probó en celular real, con cámara ni subiendo fotos al almacenamiento real.

### Parte E — panel en vivo, bitácora, Excel y acta (rama `inventario-proyecto`)

- **Migración nueva:** `20261230100000_inventario_actividad.sql` (función `inventario_actividad`, solo lectura, agregados: líneas, materiales, ritmo de la última hora, dañados/obsoletos y detalle por persona; **nunca devuelve stock**; solo `inventario_ve_gestion()`). Orden: migración B → migración E → código.
- **Panel en vivo** (`/inventario/[id]`, quien gestiona o aprueba): ubicaciones revisadas, zonas aprobadas, líneas registradas, ritmo de la última hora, dañados/obsoletos, productos nuevos por resolver, plan contra fecha prevista y tabla por persona. Se relee solo cada 20 s mientras se cuenta. Si la migración E aún no está aplicada, el panel avisa y el resto funciona.
- **Bitácora** (`/inventario/[id]/bitacora`): quién hizo qué y cuándo, con filtro por acción y texto, en lenguaje claro (los 500 más recientes; el Excel trae todos).
- **Excel** (`/api/inventario/[id]/exportar`): hojas Resumen, Etapas, Zonas, Conteo, Productos nuevos y Bitácora para quien gestiona; **solo quien aprueba** además Diferencias, No contados, Decisiones y Ajustes del cierre (traen el stock del sistema).
- **Acta** (`/inventario/[id]/imprimir`, solo quien aprueba): A4 con datos del inventario, zonas y personas, etapas, resultado por material, productos nuevos, decisiones del jefe, hitos de la bitácora y firmas. Sin cerrar sale con la marca «BORRADOR».
- **Corrección de un defecto de C/D:** PostgREST entrega como máximo 1.000 filas por consulta (también en funciones); en un inventario grande la revisión, los no contados y las líneas se habrían cortado en silencio. Ahora todo se lee paginado (`lib/inventario/paginar.ts`).
- **Límites conocidos:** el Excel y el acta no se probaron abriéndolos en Excel/impresora real; el acta lleva solo los hitos de la bitácora y el resultado por material; el detalle línea por línea va en el Excel; el panel en vivo es de la persona que gestiona (no de quien solo cuenta); sin pruebas contra una base real de Supabase.

### Parte F — clasificación ABC y conteo cíclico (rama `inventario-proyecto`)

- **Migración nueva:** `20261231100000_abc_conteo_ciclico.sql` (tablas `abc_config` y `material_abc`, columna `conteo_sesiones.origen`, funciones `abc_calcular`, `abc_fijar`, `abc_guardar_config`, `abc_lista`, `conteo_ciclico_pendiente`, `conteo_ciclico_resumen`, `conteo_ciclico_crear`). No toca stock ni materiales, y no redefine `cerrar_conteo`. Orden: migración B → E → F → código. Las pantallas viven bajo el interruptor `inventario_general` (apagado de fábrica).
- **Clase A/B/C** (`/inventario/abc`): se *propone* por consumo valorizado (salidas − devoluciones de la ventana × precio actual) con un Pareto: A hasta cubrir el 80 % del valor, B hasta el 95 %, el resto C; sin consumo → C. «Ver propuesta» no escribe; «Aplicar» escribe solo las clases automáticas. Lo **fijado a mano** (por material, con nota) nunca lo pisa un recálculo y se puede devolver al cálculo. Un material con consumo pero **sin precio no se clasifica** (no se inventa): se informa y se cuenta como C hasta que tenga precio o se fije a mano. Cortes, ventana, plazos (A 30 d, B 90 d, C 365 d) y ubicaciones por día (10) son configurables, solo por el jefe de bodega o Gerencia; quien gestiona ubicaciones clasifica.
- **Conteo cíclico** (`/inventario/ciclico`): la *lista del día* son las ubicaciones con stock cuyo material ya pasó el plazo de su clase desde su última verificación (último ajuste de un conteo cerrado que no quedó a reconteo; nunca contado = vencido). Orden: clase más exigente, nunca contados, mayor atraso. Se excluyen las ubicaciones que ya están en un conteo abierto. «Crear conteo» usa el **mismo motor** (`crear_conteo`, a ciegas, reconteo, cierre todo o nada, `/conteo`) y solo lo marca `origen = 'ciclico'`. Solo hay **un conteo cíclico abierto por lugar** (un doble clic o dos jefes a la vez no crean dos). Cualquier cierre de conteo (también el del inventario general) cuenta como verificación.
- **Picking:** no hay nada que enlazar. El cierre de cada conteo ajusta `stock_ubicacion`, que es de donde `iniciar_picking` arma la lista por ubicación. Probado: tras el cierre, la ubicación y el total cuadran (sin descuadres).
- **Probado en local (72 pruebas nuevas, 661 en total):** permisos por rol (contador, Oficina técnica, anónimo, jefe), tablas cerradas a escritura directa, vista previa sin escribir, Pareto A/B/C, sin precio, consumo fuera de ventana, lo manual sobrevive al recálculo, configuración inválida, lista del día (orden, límite, sin cantidades de stock), doble clic en crear, dos personas contando lo mismo, reintento sin señal (mismo `client_id`), a ciegas, stock movido a mitad del conteo (queda a reconteo), doble clic en cerrar, plazos por clase y que un recálculo de plazos cambie lo vencido.
- **Límites conocidos:** un material solo entra al ciclo si tiene stock *ubicado* (lo que está en «SIN-UBICAR» no se cuenta por ubicación); una ubicación vacía no se cuenta; el cambio de clase o de reglas no deja bitácora propia (solo quién y cuándo fue lo último); no hay recordatorio automático diario (la lista del día se calcula al abrir la pantalla); no se probó el celular real ni la cámara; PGlite es una sola conexión, así que el bloqueo contra dos jefes a la vez desde conexiones distintas solo está respaldado por el índice único, no probado en un Postgres real; la etapa 8 del proyecto sigue siendo manual (no se calcula sola).

### Parte G — código desconocido: crear el producto o agregarlo a uno existente (rama `inventario-proyecto`)

- **Qué pasa ahora:** en la pantalla de conteo del inventario, si se lee (cámara, pistola o a mano) un código que ningún material reconoce, se abre un panel «Código no registrado» con dos caminos: **Es un producto nuevo** (abre el formulario de siempre con el código ya puesto y busca parecidos) o **Ya existe: agregar código** (se busca el producto, «Es este», y ese código queda guardado en ese material; se sigue contando ese producto).
- **Cómo se reconoce un código:** por código del material, por su código de barras (`materiales.codigo_barras`) o por un código vinculado (tabla nueva `material_codigos`, un material puede tener varios; un código es de un solo material). Antes solo se buscaba por código: un código de barras guardado en el material no se reconocía.
- **Migración nueva:** `20270101100000_material_codigos.sql` (`material_codigos`, `material_por_codigo`, `inventario_vincular_codigo`). Orden: migraciones B, E, F, G → código. Si falta la migración, la búsqueda cae a «solo por código» y el botón de agregar avisa que no se pudo.
- **Reglas:** vincula quien cuenta en ese inventario (zona asignada, jefe o gerencia) y con el inventario en conteo; un código que ya es de otro material **no se pisa**; vincular dos veces lo mismo no duplica; queda en la bitácora (quién, código, material). `material_por_codigo` no devuelve stock.
- **Límites conocidos:** agregar un código **necesita señal** (como crear un producto nuevo); el catálogo guardado en el celular no trae los códigos vinculados, así que sin señal un código recién vinculado no se reconoce hasta volver a tener conexión; el panel está solo en el conteo del inventario general (no en `/conteo`, Ingresos ni Picking); no hay pantalla para ver o quitar códigos vinculados (se ven en la bitácora; quitarlos hoy es por SQL); un vínculo equivocado lo puede hacer quien cuenta, por eso queda en la bitácora; no se probó con cámara ni celular reales.

- **Reconocer con foto (sugerencia):** en el conteo del inventario, el botón «Reconocer con foto» (en el panel de código no registrado y en la búsqueda) saca una foto, la reduce (~1024 px) y la manda a un modelo de visión; este describe el producto (tipo, marca, referencia, medidas) y la app lo **calza contra el catálogo aquí mismo** y muestra hasta 6 candidatos para elegir. La IA solo sugiere: nunca elige ni cuenta. Del servidor sale **solo la foto** (no el catálogo, ni el stock, ni datos de la persona); la foto no se guarda en esta app. Proveedor: `XAI_API_KEY` (Grok) si existe, si no `GROQ_API_KEY` (la del importador); nombres de modelo configurables con `XAI_VISION_MODEL` / `GROQ_VISION_MODEL` (los nombres por defecto están **por verificar**). Límites: una persona puede pedir 10 fotos por minuto (freno en memoria, mejor esfuerzo); necesita señal y saldo; productos casi iguales (mismo cable en otro calibre) se confunden, por eso siempre se elige a mano; las pruebas locales simulan la respuesta del proveedor, **la llamada real se prueba con `npm run probar:foto`** (una consulta mínima con una imagen sintética).
