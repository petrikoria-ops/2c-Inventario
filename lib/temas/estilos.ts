// Definición de los temas. «Clásico 2C» NO tiene overrides: son los valores base de
// lib/temas/paleta.ts (la app como siempre ha sido). «Oscuro» sobrescribe, rol por rol
// (bg / tx / bd — ver paleta.ts), solo lo que cambia. Los canales son RGB «r g b».
//
// BORRADOR de la fase T-1: cubre los colores de Tailwind (brand-*, slate-*, white).
// Los ~500 colores hex escritos en style={{…}} y el CSS de globals.css se pasan a
// variables en la fase T-2; hasta entonces «Oscuro» no se ofrece al usuario.
// Cada cambio de color aquí: `npm run temas` y revisar contraste (AA: texto 4,5:1).

import type { Rol } from './paleta'

export const TEMAS = ['claro', 'oscuro'] as const
export type Tema = (typeof TEMAS)[number]

export const NOMBRE_TEMA: Record<Tema, string> = { claro: 'Clásico 2C', oscuro: 'Oscuro' }

// Superficies y líneas del tema oscuro
const PAGINA = '17 20 24'     // #111418
const SUPERFICIE = '27 31 36' // #1B1F24  (donde en claro hay blanco)
const SUP_2 = '35 40 47'
const SUP_3 = '40 46 54'
const SUP_4 = '50 56 65'
const LINEA = '58 64 73'
const LINEA_FUERTE = '74 81 92'

export const OSCURO: Record<Rol, Record<string, string>> = {
  bg: {
    white: SUPERFICIE,
    'brand-carbon': '46 51 58', 'brand-carbon-lt': '61 68 80', 'brand-black': '24 24 24',
    'brand-border': LINEA, 'brand-muted': '110 118 130', 'brand-bg': PAGINA,
    'brand-n50': SUP_2, 'brand-n100': SUP_3, 'brand-n200': SUP_4, 'brand-n300': LINEA,
    'brand-n400': '110 118 130', 'brand-n500': '154 163 174', 'brand-n600': '185 192 201',
    'brand-n700': '208 213 220', 'brand-n800': '229 232 236', 'brand-n900': '240 242 245',
    'slate-50': SUP_2, 'slate-100': SUP_3, 'slate-200': SUP_4, 'slate-300': LINEA,
    'slate-400': '90 98 110', 'slate-500': '110 118 130', 'slate-600': '130 139 151',
    'slate-700': '154 163 174', 'slate-800': '185 192 201', 'slate-900': '208 213 220', 'slate-950': '229 232 236',
  },
  tx: {
    white: '255 255 255',   // el texto blanco sigue blanco (botones, sidebar)
    'brand-carbon': '229 232 236', 'brand-carbon-lt': '200 206 214', 'brand-black': '240 242 245',
    'brand-border': '154 163 174', 'brand-muted': '154 163 174', 'brand-bg': '229 232 236',
    'brand-n50': SUP_2, 'brand-n100': SUP_3, 'brand-n200': LINEA, 'brand-n300': LINEA_FUERTE,
    'brand-n400': '110 118 130', 'brand-n500': '154 163 174', 'brand-n600': '185 192 201',
    'brand-n700': '208 213 220', 'brand-n800': '229 232 236', 'brand-n900': '240 242 245',
    'slate-50': SUP_2, 'slate-100': SUP_3, 'slate-200': LINEA, 'slate-300': '90 98 110',
    'slate-400': '110 118 130', 'slate-500': '140 149 161', 'slate-600': '170 178 189',
    'slate-700': '200 206 214', 'slate-800': '229 232 236', 'slate-900': '240 242 245', 'slate-950': '248 250 252',
  },
  bd: {
    white: LINEA,
    'brand-carbon': LINEA, 'brand-carbon-lt': LINEA_FUERTE, 'brand-black': PAGINA,
    'brand-border': LINEA, 'brand-muted': '90 98 110', 'brand-bg': PAGINA,
    'brand-n50': SUP_2, 'brand-n100': SUP_3, 'brand-n200': SUP_4, 'brand-n300': LINEA,
    'brand-n400': '90 98 110', 'brand-n500': '110 118 130', 'brand-n600': '130 139 151',
    'brand-n700': '154 163 174', 'brand-n800': '185 192 201', 'brand-n900': '208 213 220',
    'slate-50': SUP_3, 'slate-100': SUP_3, 'slate-200': SUP_4, 'slate-300': LINEA,
    'slate-400': LINEA_FUERTE, 'slate-500': '110 118 130', 'slate-600': '130 139 151',
    'slate-700': '154 163 174', 'slate-800': '185 192 201', 'slate-900': '208 213 220', 'slate-950': '229 232 236',
  },
}
