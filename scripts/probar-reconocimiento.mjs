// Prueba REAL (una sola llamada) del reconocimiento por foto con TU clave: npm run probar:foto
// Lee XAI_API_KEY o GROQ_API_KEY de .env.local (nunca las imprime), manda una imagen sintética de 64x64 (un cuadrado
// rojo, sin ningún dato tuyo) y muestra qué proveedor y modelo respondió. Sirve para comprobar clave, saldo y nombre del
// modelo antes de usarlo en bodega. Cuesta una consulta mínima.
import { readFileSync, existsSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

if (existsSync('.env.local')) {
  for (const l of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const { describirFoto, ErrorReconocimiento, reconocimientoConfigurado } = await import('../lib/inventario/reconocer.ts');
if (!reconocimientoConfigurado()) { console.error('Falta XAI_API_KEY (o GROQ_API_KEY) en .env.local.'); process.exit(1); }

// PNG rojo de 64x64 armado a mano (sin dependencias)
const crc = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
const trozo = (tipo, datos) => { const l = Buffer.alloc(4); l.writeUInt32BE(datos.length); const td = Buffer.concat([Buffer.from(tipo), datos]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2;
const fila = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3).map((_, i) => (i % 3 === 0 ? 220 : 20))]);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo('IHDR', ihdr), trozo('IDAT', deflateSync(Buffer.concat(Array(64).fill(fila)))), trozo('IEND', Buffer.alloc(0))]);

try {
  const v = await describirFoto('data:image/png;base64,' + png.toString('base64'));
  console.log('Respondió bien. Lo que "vio":', JSON.stringify(v));
  console.log('(Con un cuadrado rojo lo normal es producto = null o algo genérico: lo que importa es que respondió.)');
} catch (e) {
  console.error('No funcionó:', e instanceof ErrorReconocimiento ? `${e.message} [${e.estado}]` : e);
  console.error('Revisa la clave, el saldo y el nombre del modelo (XAI_VISION_MODEL / GROQ_VISION_MODEL).');
  process.exit(1);
}
