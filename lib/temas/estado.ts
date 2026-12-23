// Colores de ESTADO (alertas, chips, badges: red, amber, green…). Los valores claros son
// EXACTAMENTE los de Tailwind 3.4 (la prueba de `npm run probar` lo comprueba contra
// tailwindcss/colors), así que «Clásico 2C» se ve idéntico. Para el oscuro no se
// listan a mano: se derivan con una regla (ver oscuroEstado) — fondos pálidos pasan a
// tonos profundos, texto oscuro pasa a tonos claros y los rellenos fuertes (500-700
// con texto blanco) no cambian.
import type { Rol } from './paleta'

export const FAMILIAS_ESTADO = ["red","amber","orange","yellow","green","emerald","teal","blue","indigo","violet"] as const
export const PASOS_ESTADO = [50,100,200,300,400,500,600,700,800,900,950] as const

/** «red-50» → canales RGB «254 242 242» (Tailwind 3.4). */
export const PALETA_ESTADO: Record<string, string> = {
  'red-50': '254 242 242', 'red-100': '254 226 226', 'red-200': '254 202 202', 'red-300': '252 165 165', 'red-400': '248 113 113', 'red-500': '239 68 68', 'red-600': '220 38 38', 'red-700': '185 28 28', 'red-800': '153 27 27', 'red-900': '127 29 29', 'red-950': '69 10 10',
  'amber-50': '255 251 235', 'amber-100': '254 243 199', 'amber-200': '253 230 138', 'amber-300': '252 211 77', 'amber-400': '251 191 36', 'amber-500': '245 158 11', 'amber-600': '217 119 6', 'amber-700': '180 83 9', 'amber-800': '146 64 14', 'amber-900': '120 53 15', 'amber-950': '69 26 3',
  'orange-50': '255 247 237', 'orange-100': '255 237 213', 'orange-200': '254 215 170', 'orange-300': '253 186 116', 'orange-400': '251 146 60', 'orange-500': '249 115 22', 'orange-600': '234 88 12', 'orange-700': '194 65 12', 'orange-800': '154 52 18', 'orange-900': '124 45 18', 'orange-950': '67 20 7',
  'yellow-50': '254 252 232', 'yellow-100': '254 249 195', 'yellow-200': '254 240 138', 'yellow-300': '253 224 71', 'yellow-400': '250 204 21', 'yellow-500': '234 179 8', 'yellow-600': '202 138 4', 'yellow-700': '161 98 7', 'yellow-800': '133 77 14', 'yellow-900': '113 63 18', 'yellow-950': '66 32 6',
  'green-50': '240 253 244', 'green-100': '220 252 231', 'green-200': '187 247 208', 'green-300': '134 239 172', 'green-400': '74 222 128', 'green-500': '34 197 94', 'green-600': '22 163 74', 'green-700': '21 128 61', 'green-800': '22 101 52', 'green-900': '20 83 45', 'green-950': '5 46 22',
  'emerald-50': '236 253 245', 'emerald-100': '209 250 229', 'emerald-200': '167 243 208', 'emerald-300': '110 231 183', 'emerald-400': '52 211 153', 'emerald-500': '16 185 129', 'emerald-600': '5 150 105', 'emerald-700': '4 120 87', 'emerald-800': '6 95 70', 'emerald-900': '6 78 59', 'emerald-950': '2 44 34',
  'teal-50': '240 253 250', 'teal-100': '204 251 241', 'teal-200': '153 246 228', 'teal-300': '94 234 212', 'teal-400': '45 212 191', 'teal-500': '20 184 166', 'teal-600': '13 148 136', 'teal-700': '15 118 110', 'teal-800': '17 94 89', 'teal-900': '19 78 74', 'teal-950': '4 47 46',
  'blue-50': '239 246 255', 'blue-100': '219 234 254', 'blue-200': '191 219 254', 'blue-300': '147 197 253', 'blue-400': '96 165 250', 'blue-500': '59 130 246', 'blue-600': '37 99 235', 'blue-700': '29 78 216', 'blue-800': '30 64 175', 'blue-900': '30 58 138', 'blue-950': '23 37 84',
  'indigo-50': '238 242 255', 'indigo-100': '224 231 255', 'indigo-200': '199 210 254', 'indigo-300': '165 180 252', 'indigo-400': '129 140 248', 'indigo-500': '99 102 241', 'indigo-600': '79 70 229', 'indigo-700': '67 56 202', 'indigo-800': '55 48 163', 'indigo-900': '49 46 129', 'indigo-950': '30 27 75',
  'violet-50': '245 243 255', 'violet-100': '237 233 254', 'violet-200': '221 214 254', 'violet-300': '196 181 253', 'violet-400': '167 139 250', 'violet-500': '139 92 246', 'violet-600': '124 58 237', 'violet-700': '109 40 217', 'violet-800': '91 33 182', 'violet-900': '76 29 149', 'violet-950': '46 16 101',
}

const ESPEJO: Record<number, number> = { 50: 950, 100: 900, 200: 800, 300: 700, 600: 400, 700: 300, 800: 200, 900: 100 }

/** Clave del color claro que se usa en oscuro para (rol, familia, paso). */
export function pasoOscuro(rol: Rol, paso: number): number {
  if (rol === 'tx') return paso >= 600 && paso <= 900 ? ESPEJO[paso] : paso   // texto: oscuros → claros
  return paso <= 300 ? ESPEJO[paso] : paso                                    // fondos y bordes: pálidos → profundos
}

/** Overrides del tema oscuro para los colores de estado, por rol. */
export function oscuroEstado(rol: Rol): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of FAMILIAS_ESTADO) for (const p of PASOS_ESTADO) {
    const q = pasoOscuro(rol, p)
    if (q !== p) out[`${f}-${p}`] = PALETA_ESTADO[`${f}-${q}`]
  }
  return out
}
