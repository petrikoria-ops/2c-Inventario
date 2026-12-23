// Paleta base de la app = el aspecto «Clásico 2C» (el de siempre). ÚNICA fuente de
// los colores que Tailwind usa para `brand-*`, `slate-*` y `white`:
//   · tailwind.config.ts toma de aquí las CLAVES y las apunta a variables CSS;
//   · scripts/generar-temas.mjs toma de aquí los VALORES y escribe app/temas.css.
// Valores como canales RGB («46 51 58») para que sigan funcionando las opacidades
// (`bg-brand-gold/20` → rgb(var(--bg-brand-gold) / 0.2)).
//
// Cada color existe en TRES roles, porque en un tema oscuro no significan lo mismo:
//   bg → fondos (bg-*, degradados, sombras)       --bg-<clave>
//   tx → texto, íconos, relleno/trazo SVG         --tx-<clave>
//   bd → bordes, divide, ring, outline            --bd-<clave>
// (p. ej. en oscuro `bg-white` es una superficie oscura pero `text-white` sigue
// siendo blanco; y brand.border #D8D8D8 no es lo mismo que --c-border #E2E4E7.)
// Sin este archivo en «Clásico» los tres roles valen igual y la app se ve idéntica.
//
// Los pasos exactos de la escala slate son los de Tailwind 3.4 (los que la app ya usaba).

export const PALETA_CLARA: Record<string, string> = {
  white: '255 255 255',

  'brand-carbon': '46 51 58',     // #2E333A
  'brand-carbon-lt': '61 68 80',  // #3D4450
  'brand-gold': '240 192 0',      // #F0C000
  'brand-gold-dk': '201 160 0',   // #C9A000
  'brand-black': '24 24 24',      // #181818
  'brand-border': '216 216 216',  // #D8D8D8
  'brand-muted': '144 144 144',   // #909090
  'brand-bg': '245 246 247',      // #F5F6F7
  'brand-n50': '245 246 247',     // #F5F6F7
  'brand-n100': '236 238 241',    // #ECEEF1
  'brand-n200': '226 228 231',    // #E2E4E7
  'brand-n300': '216 216 216',    // #D8D8D8
  'brand-n400': '174 178 184',    // #AEB2B8
  'brand-n500': '107 116 128',    // #6B7480
  'brand-n600': '75 85 99',       // #4B5563
  'brand-n700': '55 65 81',       // #374151
  'brand-n800': '46 51 58',       // #2E333A
  'brand-n900': '24 24 24',       // #181818

  'slate-50': '248 250 252',
  'slate-100': '241 245 249',
  'slate-200': '226 232 240',
  'slate-300': '203 213 225',
  'slate-400': '148 163 184',
  'slate-500': '100 116 139',
  'slate-600': '71 85 105',
  'slate-700': '51 65 85',
  'slate-800': '30 41 59',
  'slate-900': '15 23 42',
  'slate-950': '2 6 23',
}

export const ROLES = ['bg', 'tx', 'bd'] as const
export type Rol = (typeof ROLES)[number]
