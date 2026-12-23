import type { Config } from 'tailwindcss'
import { PALETA_CLARA, type Rol } from './lib/temas/paleta'
import { PALETA_ESTADO } from './lib/temas/estado'

// `brand.*`, `slate.*` y `white` ya no son hex fijos: apuntan a variables CSS con
// canales RGB (definidas en app/temas.css, generado por `npm run temas` desde
// lib/temas/paleta.ts y lib/temas/estilos.ts). Con el estilo «Clásico 2C» los
// valores son los de siempre, así que la app se ve igual. Ver docs/temas.md.
//
// Cada utilidad usa el rol que le corresponde (en oscuro no es lo mismo el fondo
// que el texto o el borde del «mismo» color):
//   bg → backgroundColor y `colors` general (degradados, sombras)
//   tx → textColor, placeholder, fill, stroke, caret, accent, decoration
//   bd → borderColor, divideColor, ringColor, outlineColor
const variable = (rol: Rol, clave: string) => `rgb(var(--${rol}-${clave}) / <alpha-value>)`

function paleta(rol: Rol) {
  const out: Record<string, any> = { white: variable(rol, 'white') }
  for (const clave of Object.keys(PALETA_CLARA)) {
    if (clave === 'white') continue
    const i = clave.indexOf('-')
    const grupo = clave.slice(0, i)       // 'brand' | 'slate'
    const paso = clave.slice(i + 1)       // 'carbon-lt', '500'…
    ;(out[grupo] ??= {})[paso] = variable(rol, clave)
  }
  // Colores de estado (red, amber, green…): mismas claves de Tailwind, valores por variable.
  for (const clave of Object.keys(PALETA_ESTADO)) {
    const i = clave.indexOf('-')
    ;(out[clave.slice(0, i)] ??= {})[clave.slice(i + 1)] = variable(rol, clave)
  }
  return out
}

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './contexts/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: paleta('bg'),
      textColor: paleta('tx'),
      placeholderColor: paleta('tx'),
      fill: paleta('tx'),
      stroke: paleta('tx'),
      caretColor: paleta('tx'),
      accentColor: paleta('tx'),
      textDecorationColor: paleta('tx'),
      borderColor: paleta('bd'),
      divideColor: paleta('bd'),
      // DEFAULT explícito: el `ring` sin color era blue-500 al 50 %; con variables Tailwind lo calculaba mal.
      ringColor: { ...paleta('bd'), DEFAULT: '#3b82f6' },
      outlineColor: paleta('bd'),
      fontFamily: {
        sans: ['var(--font-inter)', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
export default config
