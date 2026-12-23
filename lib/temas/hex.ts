// Colores hex que antes estaban escritos a mano en style={{…}} y en app/globals.css y que
// ahora son variables CSS por ROL: --tx-hXXXXXX (texto), --bg-hXXXXXX (fondos), --bd-hXXXXXX (bordes).
// El valor en «Clásico 2C» es el propio hex (idéntico a siempre); aquí se declara solo el valor
// OSCURO (canales RGB). Un color que no está aquí no se tematiza (marca: oro #F0C000 y carbón
// #2E333A como FONDO, semáforo, sidebar, /imprimir, PDF, public/terreno).
//
// Agregar un color nuevo: ponlo aquí, `npm run temas` y revisa el contraste (npm run probar).
import type { Rol } from './paleta'

export const HEX_OSCURO: Record<Rol, Record<string, string>> = {
  tx: {
    '2E333A': '229 232 236', '181818': '240 242 245', '4A5260': '185 192 201',
    '475569': '170 178 189', '6B7280': '154 163 174', '6B7480': '154 163 174',
    '9AA3AE': '140 149 161', '9BA3AE': '140 149 161',
    '8A6400': '232 190 60',
    'C0C4CC': '110 118 130', 'BBBBBB': '110 118 130', 'D8D8D8': '90 98 110',
  },
  bd: {
    'EDEFF2': '45 51 59', 'ECEEF1': '45 51 59', 'E8EAED': '45 51 59', 'EEF0F2': '45 51 59', 'F1F2F4': '45 51 59',
    'E2E4E7': '58 64 73', 'D8DBE0': '58 64 73', 'D8DBDF': '58 64 73', 'E5E7EB': '58 64 73',
    'D8D8D8': '74 81 92', 'C0C4CC': '74 81 92', '2E333A': '154 163 174', 'F0F1F3': '45 51 59',
  },
  bg: {
    'FFFFFF': '27 31 36',
    'F5F6F7': '35 40 47', 'FAFBFC': '35 40 47', 'F8F9FA': '35 40 47', 'F8F9FB': '35 40 47', 'F4F6F8': '35 40 47', 'FAFAFA': '35 40 47',
    'F3F4F6': '40 46 54', 'F1F2F4': '40 46 54', 'EEF0F2': '40 46 54', 'ECEEF1': '40 46 54', 'F1F3F5': '40 46 54',
    'F7F8FA': '35 40 47', 'E2E4E7': '50 56 65',
  },
}

export const hexACanales = (hex: string) =>
  [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ')
