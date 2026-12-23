// Genera app/temas.css (NO se edita a mano) desde lib/temas/paleta.ts y lib/temas/estilos.ts.
//   npm run temas            → escribe app/temas.css
//   npm run temas -- --check → falla (código 1) si el archivo no está al día (lo usa npm run probar)
// Importa los .ts directamente (Node 22.18+ / 24 los ejecuta sin compilar).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PALETA_CLARA, ROLES } from '../lib/temas/paleta.ts';
import { OSCURO } from '../lib/temas/estilos.ts';

const SALIDA = fileURLToPath(new URL('../app/temas.css', import.meta.url));

export function generarCss() {
  const linea = (rol, clave, valor) => `  --${rol}-${clave}: ${valor};`;
  const claro = ROLES.flatMap((rol) => Object.entries(PALETA_CLARA).map(([k, v]) => linea(rol, k, v)));
  const oscuro = ROLES.flatMap((rol) => Object.entries(OSCURO[rol]).map(([k, v]) => linea(rol, k, v)));
  const claves = new Set(Object.keys(PALETA_CLARA));
  for (const rol of ROLES) for (const k of Object.keys(OSCURO[rol])) if (!claves.has(k)) throw new Error(`OSCURO.${rol}: «${k}» no existe en la paleta base`);

  return `/* GENERADO por scripts/generar-temas.mjs (npm run temas) — NO editar a mano.
   Fuentes: lib/temas/paleta.ts (Clásico 2C) y lib/temas/estilos.ts (Oscuro).
   --bg-* fondos · --tx-* texto/íconos · --bd-* bordes. Valores = canales RGB (opacidades de Tailwind). */

:root {
${claro.join('\n')}
}

/* Se activa con data-tema="oscuro" en <html> (ver docs/temas.md). */
html[data-tema='oscuro'] {
  color-scheme: dark;
${oscuro.join('\n')}
}
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const css = generarCss();
  if (process.argv.includes('--check')) {
    const actual = existsSync(SALIDA) ? readFileSync(SALIDA, 'utf8').replace(/\r\n/g, '\n') : '';
    if (actual !== css) {
      console.error('app/temas.css no está al día: ejecuta `npm run temas`.');
      process.exit(1);
    }
    console.log('app/temas.css está al día.');
  } else {
    writeFileSync(SALIDA, css);
    console.log(`Escrito ${SALIDA}`);
  }
}
