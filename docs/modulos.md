# Módulos implementados

_Movido desde CLAUDE.md. Detalle de cada módulo, sus APIs, tablas y SQL pendiente._

### Inventario de Materiales `/materiales`
- CRUD completo con modal
- Filtros: búsqueda, categoría, proveedor, ubicación, stock, precio
- Ordenamiento por columna (click en cabecera)
- Selección múltiple: bulk delete + bulk edit (categoría, proveedor, ubicación, stock mínimo, precio)
- Registro de movimientos inline (entrada/salida/ajuste/devolución) → actualiza `stock_actual` en DB
- Historial de movimientos por material
- Export CSV
- **API**: `/api/materiales`, `/api/materiales/[id]`, `/api/materiales/bulk`

### Inventario de Herramientas `/herramientas`
- CRUD completo con estados: `operativa | en_reparacion | extraviada | dada_de_baja`
- Selección múltiple: bulk delete + bulk edit (estado, responsable, ubicación, frecuencia mantenimiento)
- Indicador de próxima mantención (días restantes, color según urgencia)
- **API**: `/api/herramientas`, `/api/herramientas/[id]`, `/api/herramientas/bulk`

### Trabajadores `/trabajadores`
- CRUD: nombre, RUT, cargo, teléfono
- Soft-delete (`activo: false`)
- Botón directo "Entregar herramientas →"
- **API**: `/api/trabajadores`, `/api/trabajadores/[id]`
- **SQL pendiente** (ejecutar en Supabase):
```sql
CREATE TABLE trabajadores (
  id          BIGSERIAL PRIMARY KEY,
  nombre      TEXT NOT NULL,
  rut         TEXT,
  cargo       TEXT,
  telefono    TEXT,
  activo      BOOLEAN DEFAULT true,
  creado_en   TIMESTAMPTZ DEFAULT now()
);
```

### Entrega de Herramientas `/herramientas/entregar`
- Selector de trabajador (fetch fresco en cada montaje desde `/api/trabajadores`)
- Buscador de herramientas operativas con typeahead
- Notas por herramienta
- Al guardar: genera comprobante `EH-YYYY-NNN`, actualiza campo `responsable` en cada herramienta
- Imprime comprobante con 3 firmas
- **API**: `/api/herramientas/entregar`
- **SQL pendiente** (ejecutar en Supabase):
```sql
CREATE TABLE entregas_herramientas (
  id                BIGSERIAL PRIMARY KEY,
  numero            TEXT NOT NULL,
  trabajador_id     BIGINT REFERENCES trabajadores(id),
  trabajador_nombre TEXT NOT NULL,
  usuario           TEXT,
  observaciones     TEXT,
  fecha             TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE entregas_herramientas_items (
  id             BIGSERIAL PRIMARY KEY,
  entrega_id     BIGINT REFERENCES entregas_herramientas(id) ON DELETE CASCADE,
  herramienta_id BIGINT REFERENCES herramientas(id),
  codigo         TEXT,
  descripcion    TEXT,
  notas          TEXT
);
```

### Entrega de Materiales sin Proyecto `/entregas/nueva`
- Igual que nueva salida pero `proyecto_id: null`
- Usa `/api/salidas` existente — no rompe lógica de stock
- Genera vale de despacho `VD-YYYY-NNN` e imprime comprobante
- Campos: persona que retira, destino/motivo, observaciones

### Despachos (Vales de Despacho) `/salidas`
- Lista de vales con estado y número correlativo `VD-YYYY-NNN`
- Nueva salida vincula a proyecto OT + descuenta stock via `/api/movimientos`
- Comprobante imprimible: **sin precios** (decisión de negocio — guía de despacho interna)
- **API**: `/api/salidas`, `/api/salidas/[id]`

### Proyectos / OT `/proyectos`
- Estados: `presupuesto | en_proceso | terminado | entregado | cancelado`
- Factibilidad por proyecto: lista de materiales requeridos vs stock disponible
- **API**: `/api/proyectos`, `/api/proyectos/[id]`

### Solicitudes de Compra `/solicitudes`
- Correlativo `SC-YYYY-NNN`, estados `pendiente | comprado`
- Comprobante imprimible
- **API**: `/api/solicitudes`, `/api/solicitudes/[id]`

### Movimientos `/movimientos`
- Historial global de entradas/salidas/ajustes/devoluciones
- **API**: `/api/movimientos`

### Agente IA `/agente`
- Detección de intención por regex (sin LLM para la clasificación)
- 9 tipos de intent: stock_bajo, stock_cero, valor_inventario, herramientas_reparacion, herramienta_responsable, buscar_material, buscar_herramienta, historial_movimientos, proyectos_activos
- Queries Supabase read-only según intent
- **Con `GROQ_API_KEY`**: genera respuesta en lenguaje natural vía `llama-3.1-8b-instant` (max_tokens: 300)
- **Sin `GROQ_API_KEY`**: respuesta template + tabla de datos — funciona igual
- Chat con sugerencias predefinidas (10 preguntas con emoji), chips rápidos, tabla inline
- **API**: `/api/agente` (POST `{ pregunta: string }` → `{ respuesta, intent, rows, columnas, titulo }`)

### Etiquetas de Obra `/etiquetas`
- 4 plantillas: Pallet/Obra (full-page), Rack/Estante (95×45mm), Organizador/Cajón (63×38mm), Genérica (mm libres)
- 5 tamaños de hoja: A4 apaisado, A5 apaisado, Carta apaisado (279×216mm), Carta vertical, A4 vertical
- 7 fuentes tipográficas (selector con preview)
- Editor WYSIWYG con drag (pallet) y sliders de tamaño
- Grilla CSS print con `@page { size: letter portrait }` para etiquetas pequeñas
- Preview escalado (620px pallet, 380px small labels)
- Print CSS dinámico según plantilla y hoja

### Dashboard `/dashboard`
- KPIs: valor inventario, alertas stock, herramientas en reparación/extraviadas
- Gráficos (server-rendered)

### Recursos Técnicos `/recursos`
- Calculadoras eléctricas: carga, caída de tensión, corriente, potencia
- Sin base de datos — todo client-side

### Checklist Tablero `/checklist`
- Lista de verificación eléctrica imprimible
- Estado de ítems en sesión (no persiste)

### Importar Materiales `/importar`
- Upload CSV/Excel, análisis con IA (OpenAI opcional), mapeo de columnas, ejecución
- **API**: `/api/importar/analyze`, `/api/importar/classify`, `/api/importar/execute`

### Proveedores `/proveedores`
- CRUD completo
- **API**: `/api/proveedores`, `/api/proveedores/[id]`

### Hub de proyecto `/proyectos/[id]`
- Vista de detalle de una obra: cabecera + Trabajadores asignados + tarjeta de Plan de avance + tarjeta de Verificaciones RIC
- **Trabajadores por obra**: asignar/quitar trabajadores a una obra (buscador debounced, soft-delete). Gateado con el permiso de `proyectos` (no un módulo nuevo)
- **API**: `/api/proyectos/[id]/trabajadores`, `/api/proyectos/[id]/trabajadores/[trabajadorId]`
- **Tabla**: `proyectos_trabajadores` (puente)

### Avance de obra `/avance-obra`, `/proyectos/[id]/avance`
- Plan de etapas por obra (no un Gantt de fechas arrastrables) con barra de progreso segmentada tipo línea de tiempo
- Lo crea el **Visitador de obra** ("Ingeniero visitante"), lo marca como completado el **Supervisor de obra** ("Supervisor eléctrico") — ambos puestos de `directiva`, ver `docs/departamentos/directiva.md`
- **API**: `/api/proyectos/[id]/avance`, `/api/proyectos/[id]/avance/items`, `/api/avance-obra/items/[itemId]`
- **Tablas**: `avances_obra` (1:1 con `proyectos`), `avances_obra_items`

### Verificación RIC N°18/19 `/verificacion-ric`
- Ficha técnica de terreno para verificación inicial y puesta en marcha de instalaciones eléctricas (RIC N°18/19) — algunas obras la requieren (ampliaciones/remodelaciones)
- Sección A (12 bloques A.0–A.11: ítems Pasa/No pasa/N/A + registro fotográfico + notas por bloque, más portada y cierre/firma). Contenido real transcrito en `lib/verificacionRic/plantilla.ts`
- Anexo Opcional SAT por tablero (repetible, `incluye_anexo_sat`): identificación de 6 columnas + checklist **itemizado** (1 fila por punto de verificación en 4 categorías — ensayos con instrumento, inspección, requisitos de terreno, puntos específicos según tipo de tablero — igual de guiado que Test de Alimentadores) + 1 ítem consolidado de registro fotográfico + notas + foto general. Librería de 9 tipos de tablero y textos en `lib/verificacionRic/anexoSat.ts`
- **Informe de Medición N°1 — Alimentadores**: no duplica una tabla propia — se vincula a informes ya existentes del módulo Test de Alimentadores (`pruebas_alimentadores.verificacion_ric_id`). El detalle completo (por alimentador, por medición) se embebe en el informe impreso de la Verificación RIC, no solo una referencia
- Guardado por fila (sin botón "Guardar" global) — cada cambio dispara un `PATCH` inmediato, igual que el patrón de tablas editables inline
- Evidencia fotográfica real: Supabase Storage, bucket privado `verificaciones-ric`, helper en `lib/supabase/storage.ts`. `capture="environment"` en el input de foto abre la cámara trasera en celular
- Impresión multi-página con control de paginación (`break-inside`/`break-before`/`break-after`) — primer documento del repo que necesita esto, el resto de `/imprimir` son de 1 página. Título del informe: "VERIFICACIONES PLIEGO RIC N°18 Y 19"
- **API**: `/api/verificacion-ric`, `/api/verificacion-ric/[id]`, `/api/verificacion-ric/[id]/items/[itemId]`, `/api/verificacion-ric/[id]/tableros`, `/api/verificacion-ric/[id]/tableros/[tableroEntryId]`, `/api/verificacion-ric/[id]/tableros/[tableroEntryId]/items/[itemId]`
- **Tablas**: `verificaciones_ric` (correlativo `RIC-YYYY-NNN`), `verificaciones_ric_items`, `verificaciones_ric_tableros`, `verificaciones_ric_tableros_items`
- **SQL pendiente** (ejecutar manualmente): `supabase/migration_avance_obra_y_verificacion_ric.sql` (tablas base), `supabase/migration_verificacion_ric_sat.sql` (Anexo SAT + vínculo a alimentadores), `supabase/migration_verificacion_ric_sat_items.sql` (checklist SAT itemizado)

### Checklists de terreno `/checklists-terreno`, `/checklists-terreno/[slug]`
- Vista de **solo lectura, dentro de la app** (autenticada) de las herramientas de terreno públicas y sin login de `public/terreno/<slug>/{fotos,ruta}.html` — ver la skill `herramientas-terreno-2c` para cómo se generan esas páginas por obra. Antes solo se veían con el link `#c=<código>` en el teléfono; esto es el "informe en vivo" que el comentario de `app/api/terreno/informe/route.ts` mencionaba pero que nunca se había construido (no existe `public/terreno/informe.html`)
- `/checklists-terreno` lista las obras de `OBRAS_TERRENO` (`lib/terreno/obras.ts`); cada una entra a su detalle
- Detalle por obra: una tarjeta por teléfono conectado (checklist y/o ruta) con su % de avance y hace cuánto actualizó, más las fotos agrupadas por sección → ítem (excluye las marcadas `borradas` en el teléfono). El avance de los teléfonos se refresca solo cada 60 s (`?solo=estados`); las fotos requieren el botón "Actualizar fotos" porque cada carga firma TODAS las URLs de Storage (1 hora de vigencia)
- Sin código de obra: el acceso lo da el permiso del módulo, no el hash — por eso es una ruta nueva (`/checklists-terreno`) y no algo bajo `/terreno/`, que el matcher de `middleware.ts` excluye a propósito por ser público
- **Módulo de permisos**: `checklists_terreno` (solo acción `ver`, sin crear/modificar/eliminar — es un visor). Mismos 3 puestos que Avance de obra/Verificación RIC (Jefe ejecutivo, Supervisor eléctrico, Ingeniero visitante), más Gerencia/Admin de software por bypass de código
- **API**: `GET /api/checklists-terreno/[slug]` (`?solo=estados` opcional) — exige sesión + `puedeVer('checklists_terreno')`, 404 si el slug no está en `OBRAS_TERRENO`
- **Código compartido**: `lib/terreno/informe.ts` (`leerInformeObra`) — mismo helper que usa `app/api/terreno/informe/route.ts` (el flujo público por código+hash); no hay tablas ni buckets nuevos, lee los mismos `terreno`/`terreno-datos` de Storage
- **SQL pendiente** (ejecutar manualmente): `supabase/migration_checklists_terreno.sql` — siembra `permisos_puesto` para el módulo nuevo
