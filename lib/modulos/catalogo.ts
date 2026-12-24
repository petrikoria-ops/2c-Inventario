// Interruptor por módulo: qué partes de la app están ACTIVAS para la gente y cuáles «en desarrollo».
// Solo datos + funciones puras (sin Supabase ni next/headers): lo importan Server y Client Components.
//
// · El estado real vive en la tabla `modulos_estado` (la cambia solo el Administrador de software, en
//   /admin/modulos). Si la tabla no existe o una clave falta, se usa `defecto` de aquí: así el código
//   puede desplegarse antes que la migración sin abrir ni cerrar nada por sorpresa.
// · Una «funcionalidad» es una pantalla o grupo de pantallas. Si su clave coincide con un `Modulo` de
//   permisos (materiales, movimientos…), apagarla también anula los permisos de ese módulo (páginas y API
//   que usan puedeVer/requireX lo respetan solas). Las claves extra (importar, despachos, conteo…) se
//   validan por ruta en el layout y con requireActivo() en las API.
// · «en_desarrollo»: los usuarios ven solo una línea «Próximamente», sin detalle. El Administrador de
//   software ve todo, con la etiqueta «En desarrollo».

export type EstadoModulo = 'activo' | 'en_desarrollo'

export interface Funcionalidad {
  clave: string
  nombre: string
  grupo: 'Bodega' | 'Obras' | 'Compras' | 'Herramientas y personas' | 'Terreno y calidad' | 'Comunicación' | 'Otros'
  defecto: EstadoModulo
  /** Rutas (prefijos) que pertenecen a esta funcionalidad. */
  rutas: string[]
}

export const FUNCIONALIDADES: Funcionalidad[] = [
  // ── Activas para el primer uso real (bodega) ─────────────────────────────────────────────
  { clave: 'materiales',         nombre: 'Materiales',            grupo: 'Bodega', defecto: 'activo', rutas: ['/materiales'] },
  { clave: 'importar',           nombre: 'Importar',              grupo: 'Bodega', defecto: 'activo', rutas: ['/importar'] },
  { clave: 'movimientos',        nombre: 'Movimientos',           grupo: 'Bodega', defecto: 'activo', rutas: ['/movimientos'] },
  { clave: 'solicitudes_ajuste', nombre: 'Ajustes de inventario', grupo: 'Bodega', defecto: 'activo', rutas: ['/solicitudes-ajuste'] },
  { clave: 'pedidos_bodega',     nombre: 'Pedidos a bodega',      grupo: 'Bodega', defecto: 'activo', rutas: ['/pedidos-bodega'] },
  { clave: 'despachos',          nombre: 'Despachos',             grupo: 'Bodega', defecto: 'activo', rutas: ['/salidas'] },
  { clave: 'etiquetas',          nombre: 'Etiquetas',             grupo: 'Bodega', defecto: 'activo', rutas: ['/etiquetas'] },
  { clave: 'ubicaciones',        nombre: 'Ubicaciones',           grupo: 'Bodega', defecto: 'activo', rutas: ['/ubicaciones'] },
  { clave: 'proyectos',          nombre: 'Obras (lista como destino)', grupo: 'Obras', defecto: 'activo', rutas: ['/proyectos'] },
  // ── Conteo (fase 2) e ingresos (fase 3) ya activos; picking (fase 4) también activo ──────────────────────────────────────────────
  { clave: 'conteo',   nombre: 'Conteo de inventario',  grupo: 'Bodega', defecto: 'activo',        rutas: ['/conteo'] },
  { clave: 'ingresos', nombre: 'Ingresos (recepciones)', grupo: 'Bodega', defecto: 'activo',        rutas: ['/ingresos'] },
  { clave: 'picking',  nombre: 'Picking',                grupo: 'Bodega', defecto: 'activo', rutas: ['/picking'] },
  // Proyecto de inventario (planificar, contar y cerrar el inventariado general): en desarrollo hasta el OK del jefe.
  { clave: 'inventario_general', nombre: 'Proyecto de inventario', grupo: 'Bodega', defecto: 'en_desarrollo', rutas: ['/inventario'] },
  // ── Pendientes de decisión del jefe ──────────────────────────────────────────────────────
  { clave: 'herramientas',         nombre: 'Herramientas',          grupo: 'Herramientas y personas', defecto: 'en_desarrollo', rutas: ['/herramientas'] },
  { clave: 'herramientas_entrega', nombre: 'Entrega de herramientas', grupo: 'Herramientas y personas', defecto: 'en_desarrollo', rutas: ['/herramientas/entregar'] },
  { clave: 'trabajadores',         nombre: 'Trabajadores',          grupo: 'Herramientas y personas', defecto: 'en_desarrollo', rutas: ['/trabajadores'] },
  { clave: 'entrega_mano',         nombre: 'Entrega por mano',      grupo: 'Bodega', defecto: 'en_desarrollo', rutas: ['/entregas'] },
  { clave: 'compras',              nombre: 'Compras',               grupo: 'Compras', defecto: 'en_desarrollo', rutas: ['/solicitudes'] },
  { clave: 'proveedores',          nombre: 'Proveedores',           grupo: 'Compras', defecto: 'en_desarrollo', rutas: ['/proveedores'] },
  // ── Todo lo demás ────────────────────────────────────────────────────────────────────────
  { clave: 'proyectos_detalle',     nombre: 'Detalle de obra',        grupo: 'Obras', defecto: 'en_desarrollo', rutas: ['/proyectos/'] },
  { clave: 'avance_obra',           nombre: 'Avance de obra',         grupo: 'Obras', defecto: 'en_desarrollo', rutas: ['/avance-obra'] },
  { clave: 'checklists_terreno',    nombre: 'Checklists de terreno',  grupo: 'Terreno y calidad', defecto: 'en_desarrollo', rutas: ['/checklists-terreno'] },
  { clave: 'verificacion_ric',      nombre: 'Verificación RIC',       grupo: 'Terreno y calidad', defecto: 'en_desarrollo', rutas: ['/verificacion-ric'] },
  { clave: 'checklist_drs',         nombre: 'Checklist DRS',          grupo: 'Terreno y calidad', defecto: 'en_desarrollo', rutas: ['/checklist-drs'] },
  { clave: 'pruebas_alimentadores', nombre: 'Test de alimentadores',  grupo: 'Terreno y calidad', defecto: 'en_desarrollo', rutas: ['/pruebas-alimentadores'] },
  { clave: 'prevencion_riesgos',    nombre: 'Inspección de riesgos',  grupo: 'Terreno y calidad', defecto: 'en_desarrollo', rutas: ['/prevencion-riesgos'] },
  { clave: 'tableros',              nombre: 'Tableros',               grupo: 'Terreno y calidad', defecto: 'en_desarrollo', rutas: ['/tableros'] },
  { clave: 'recursos_tecnicos',     nombre: 'Recursos técnicos',      grupo: 'Otros', defecto: 'en_desarrollo', rutas: ['/recursos'] },
  { clave: 'checklist',             nombre: 'Checklist tablero',      grupo: 'Otros', defecto: 'en_desarrollo', rutas: ['/checklist'] },
  { clave: 'agente',                nombre: 'Agente IA',              grupo: 'Otros', defecto: 'en_desarrollo', rutas: ['/agente'] },
  { clave: 'metricas',              nombre: 'Métricas y resumen del día', grupo: 'Otros', defecto: 'en_desarrollo', rutas: ['/dashboard'] },
  { clave: 'mensajes',              nombre: 'Mensajes y conectados',  grupo: 'Comunicación', defecto: 'en_desarrollo', rutas: ['/mensajes'] },
  { clave: 'itinerario',            nombre: 'Itinerario y tareas',    grupo: 'Comunicación', defecto: 'en_desarrollo', rutas: ['/itinerario'] },
]

export const CLAVES_FUNCIONALIDAD = FUNCIONALIDADES.map(f => f.clave)

export function esClaveFuncionalidad(v: unknown): v is string {
  return typeof v === 'string' && CLAVES_FUNCIONALIDAD.includes(v)
}

export function esEstadoModulo(v: unknown): v is EstadoModulo {
  return v === 'activo' || v === 'en_desarrollo'
}

/** Estado efectivo de cada funcionalidad: lo guardado en la base, o el `defecto` del catálogo. */
export function resolverEstados(guardado: { clave: string; estado: string }[] | null | undefined): Record<string, EstadoModulo> {
  const out: Record<string, EstadoModulo> = {}
  for (const f of FUNCIONALIDADES) out[f.clave] = f.defecto
  for (const g of guardado ?? []) if (g.clave in out && esEstadoModulo(g.estado)) out[g.clave] = g.estado
  return out
}

export function enDesarrollo(estados: Record<string, EstadoModulo>): string[] {
  return Object.keys(estados).filter(k => estados[k] === 'en_desarrollo')
}

// Índice ruta → clave, del prefijo más largo al más corto.
const INDICE_RUTAS: { prefijo: string; clave: string; exacta: boolean }[] = FUNCIONALIDADES
  .flatMap(f => f.rutas.map(r => ({ prefijo: r.replace(/\/$/, ''), clave: f.clave, exacta: false, hijos: r.endsWith('/') })))
  .map(({ prefijo, clave, hijos }) => hijos
    ? { prefijo: prefijo + '/', clave, exacta: false }   // '/proyectos/' → solo sus hijos
    : { prefijo, clave, exacta: false })
  .sort((a, b) => b.prefijo.length - a.prefijo.length)

/** Funcionalidad a la que pertenece una ruta de página (o null: Inicio, Mi cuenta, admin…). */
export function funcionDeRuta(path: string): string | null {
  const p = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  for (const e of INDICE_RUTAS) {
    if (e.prefijo.endsWith('/')) { if (p.startsWith(e.prefijo)) return e.clave; continue }
    if (p === e.prefijo || p.startsWith(e.prefijo + '/')) return e.clave
  }
  return null
}

/** ¿Está apagada para este perfil? (`modulos_apagados` ya viene vacío para el Administrador de software.) */
export function estaApagada(perfil: { modulos_apagados?: string[] } | null | undefined, clave: string | null): boolean {
  return !!clave && !!perfil?.modulos_apagados?.includes(clave)
}
