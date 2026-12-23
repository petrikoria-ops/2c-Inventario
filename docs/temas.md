# Temas (fase T)

Estado: **fase T-1 hecha** (infraestructura; «Clásico 2C» idéntico a hoy). Falta T-2 (ver abajo).

## Cómo funciona
- `lib/temas/paleta.ts`: colores base = «Clásico 2C» (canales RGB). Única fuente de `brand-*`, `slate-*` y `white`.
- `lib/temas/estilos.ts`: «Oscuro» (solo lo que cambia, por rol).
- `npm run temas` genera `app/temas.css` (**no se edita a mano**). `npm run probar` falla si está desactualizado.
- `tailwind.config.ts` apunta `brand.*`, `slate.*` y `white` a variables `rgb(var(--<rol>-<color>) / <alpha-value>)`.
- Tres roles por color: `bg` (fondos), `tx` (texto, íconos), `bd` (bordes). En oscuro `bg-white` es una superficie oscura pero `text-white` sigue blanco.
- El tema oscuro se activaría con `data-tema="oscuro"` en `<html>`. **Hoy nada lo pone**: no hay selector para el usuario.

## Verificación de que «Clásico» no cambió (T-1)
Se compiló el CSS de Tailwind antes y después del cambio y se sustituyó cada variable por su valor Clásico: **idéntico línea por línea** (3451 líneas) salvo `accent-color`, que pasó de `#64748b` a `rgb(100 116 139 / 1)` (mismo color). Además `npm run probar` comprueba que la paleta coincide con los 30 hex originales. Capturas de pantalla reales: pendientes (requieren Playwright, que no está instalado).

## Qué NO cubre todavía (fase T-2)
- ~500 colores hex en `style={{…}}` de 105 archivos y el CSS de `app/globals.css` (paneles, botones, inputs, badges, tablas, `--c-*`, `--n-*`, `--sem-*`). Hay que pasarlos a variables con un script que distinga el uso (`color` vs `background` vs `border`): p. ej. `#2E333A` es texto sobre blanco (debe aclararse en oscuro) y también fondo del sidebar (debe quedarse).
- ~258 clases de color de estado de Tailwind (`red-50`, `amber-800`, `emerald-…`): hay que decidir sus equivalentes oscuros.
- Excepciones que NO cambian: `/imprimir` y PDF, `public/terreno/*`, el logo, el splash de Capacitor (`#2E333A`) y la barra de estado de Android sigue al tema.
- Tabla `preferencias` (RLS por `auth.uid()`), cookie para pintar sin parpadeo, pantalla «Ajustes → Vista» y modo claro/oscuro/auto.

## Hallazgo previo (no es de este trabajo)
En el tema claro actual `text-brand-n500` sobre `bg-brand-bg` da 4,38:1 y sobre `bg-brand-n100` 4,07:1: no llegan a AA (4,5:1). `n500` solo cumple sobre blanco (4,74:1).
