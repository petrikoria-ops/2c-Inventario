# Temas (fase T)

Estado: **T-1 y T-2 (a, b y c) hechas** (infraestructura, hex a variables, preferencia por usuario, colores de estado). El modo oscuro ya se puede elegir en Mi cuenta → Vista, rotulado «En pruebas».

## Cómo funciona
- `lib/temas/paleta.ts`: colores base = «Clásico 2C» (canales RGB). Única fuente de `brand-*`, `slate-*` y `white`.
- `lib/temas/estilos.ts`: «Oscuro» (solo lo que cambia, por rol).
- `npm run temas` genera `app/temas.css` (**no se edita a mano**). `npm run probar` falla si está desactualizado.
- `tailwind.config.ts` apunta `brand.*`, `slate.*` y `white` a variables `rgb(var(--<rol>-<color>) / <alpha-value>)`.
- Tres roles por color: `bg` (fondos), `tx` (texto, íconos), `bd` (bordes). En oscuro `bg-white` es una superficie oscura pero `text-white` sigue blanco.
- El tema oscuro se activa con `data-tema="oscuro"` en `<html>` (lo pone `app/layout.tsx` según la cookie, y `SelectorVista`/`TemaSync` en el navegador). `data-modo` guarda lo elegido (`claro|oscuro|auto`).

## Verificación de que «Clásico» no cambió (T-1)
Se compiló el CSS de Tailwind antes y después del cambio y se sustituyó cada variable por su valor Clásico: **idéntico línea por línea** (3451 líneas) salvo `accent-color`, que pasó de `#64748b` a `rgb(100 116 139 / 1)` (mismo color). Además `npm run probar` comprueba que la paleta coincide con los 30 hex originales. Capturas de pantalla reales: pendientes (requieren Playwright, que no está instalado).

## Fase T-2 (hecha)
- **Hex → variables** (`lib/temas/hex.ts`): cada hex de `style={{}}` y `globals.css` es `rgb(var(--<rol>-hXXXXXX))`; en Clásico vale su hex original.
- **Colores de estado** (`lib/temas/estado.ts`): red, amber, orange, yellow, green, emerald, teal, blue, indigo y violet (11 pasos) son variables. Claro = Tailwind 3.4 exacto (lo comprueba `npm run probar`); oscuro = regla: fondos pálidos 50-300 → 950-700, texto 600-900 → 400-100, bordes 50-300 → 950-700, rellenos 400-700 sin cambio. Verificado: el CSS compilado de Tailwind, con las variables sustituidas, es idéntico al de antes salvo la notación de `accent-color` (el `ring` sin color lleva `DEFAULT: '#3b82f6'` explícito para conservar su valor).
- **Preferencia por usuario**: tabla `preferencias_usuario` (RLS por `auth.uid()`), cookie `tema_modo`, `PUT /api/cuenta/vista`, selector en Mi cuenta → Vista. Sin elección, `claro`.
- **Siempre claro**: `/imprimir` (`.print-doc`), la impresión del navegador y cualquier bloque con `.tema-fijo-claro` (los dos modales de firma con canvas).
- **No cambian a propósito**: sidebar, botón primario (oro) y secundario (carbón), degradados, semáforos sólidos (#059669, #DC2626, #D97706), `public/terreno/*`, etiquetas imprimibles (`GeneradorEtiquetas`), splash de Capacitor.
- **Verificación visual sin Playwright**: captura con Edge headless de una muestra (panel, badges, alertas, botones, chips, tabla) en claro y oscuro con el CSS compilado real. No se probó página por página con sesión iniciada.
- Pendiente de bajo riesgo: barra de estado de Android (sigue sin seguir al tema) y una pasada visual con sesión por pantalla.

## Hallazgo previo (no es de este trabajo)
En el tema claro actual `text-brand-n500` sobre `bg-brand-bg` da 4,38:1 y sobre `bg-brand-n100` 4,07:1: no llegan a AA (4,5:1). `n500` solo cumple sobre blanco (4,74:1).
