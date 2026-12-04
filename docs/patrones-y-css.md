# Patrones de código y CSS

_Movido desde CLAUDE.md. Leer al crear componentes, rutas API o estilos nuevos._

### Server Component con datos
```tsx
export const dynamic = 'force-dynamic'
export default async function Page() {
  const sb = getSupabaseServer()
  const { data } = await sb.from('tabla').select('*').eq('activo', true)
  return <ClientComponent initialData={data ?? []} />
}
```

### Correlativo NNN
```typescript
// Patrón compartido en: /api/salidas, /api/herramientas/entregar, /api/solicitudes, /api/verificacion-ric
const year = new Date().getFullYear()
const { count } = await sb.from('tabla').select('*', { count: 'exact', head: true })
  .gte('fecha', `${year}-01-01`)
const numero = `PREFIX-${year}-${String((count ?? 0) + 1).padStart(3, '0')}`
```
Prefijos en uso: `VD` (vales de despacho), `EH` (entregas de herramientas), `SC` (solicitudes de compra), `RIC` (verificaciones RIC N°18/19).

### Bulk API
```typescript
// DELETE soft
await sb.from('tabla').update({ activo: false }).in('id', ids)
// PATCH campos seguros (nunca stock_actual)
await sb.from('tabla').update(safeFields).in('id', ids)
```

### Selector con datos frescos en mount
```typescript
// Siempre usar para selectores cross-page (trabajadores en EntregarHerramientas, etc.)
const [items, setItems] = useState(initialItems)
useEffect(() => {
  fetch('/api/endpoint')
    .then(r => r.json())
    .then(json => { if (Array.isArray(json.data)) setItems(json.data) })
    .catch(() => {})
}, [])
```

---

## Clases CSS propias (globals.css)

```
.panel         → tarjeta blanca con borde y sombra sutil
.panel-search  → igual pero sin overflow-hidden (para dropdowns absolutos)
.panel-header  → barra de encabezado del panel con fondo #FAFBFC
.th / .td / .td-r  → celdas de tabla
.tr-hover      → fila con hover
.btn / .btn-primary / .btn-secondary / .btn-outline / .btn-ghost / .btn-sm / .btn-icon
.label / .input / .select / .textarea
.filters       → barra de filtros sobre tablas
.stat-card / .stat-icon
.alert / .alert-red / .alert-green / .alert-yellow / .alert-blue
.badge / .badge-green / .badge-red / .badge-yellow / .badge-blue / .badge-gray / .badge-brand
.code          → chip de código monoespaciado
.nav-link / .nav-link.active
```

Colores de marca:
- Carbon: `#2E333A` (sidebar, encabezados tabla, textos principales)
- Gold: `#F0C000` (acento, botón primario, nav activo)
- Fondo: `#F5F6F7`

---
