// Reconocimiento de un producto por foto con un modelo de visión (Grok de xAI o, si no hay clave de xAI, Groq),
// solo para SUGERIR candidatos del catálogo.
// · La foto es lo único que sale hacia xAI: el catálogo, el stock y los datos de la persona NO se envían.
// · La IA describe lo que ve; el calce contra el catálogo se hace aquí, con las palabras que devolvió.
// · Nunca decide: la persona elige entre las sugerencias (y puede equivocarse la IA con productos parecidos).
// · A xAI se le pide sin guardar el historial (store: false) y la foto no se guarda en esta app.
// · Proveedor: XAI_API_KEY (Grok) tiene prioridad; si no existe se usa GROQ_API_KEY (la misma del importador).
// · Los nombres de modelo con visión están POR VERIFICAR contra la documentación de cada proveedor y se cambian
//   con XAI_VISION_MODEL / GROQ_VISION_MODEL sin tocar código.

interface Proveedor { nombre: 'xai' | 'groq'; endpoint: string; clave: string; modelo: string }

function proveedor(): Proveedor | null {
  const xai = process.env.XAI_API_KEY
  if (xai) return { nombre: 'xai', endpoint: 'https://api.x.ai/v1/chat/completions', clave: xai, modelo: process.env.XAI_VISION_MODEL || 'grok-4.20-reasoning' }
  const groq = process.env.GROQ_API_KEY
  if (groq) return { nombre: 'groq', endpoint: 'https://api.groq.com/openai/v1/chat/completions', clave: groq, modelo: process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct' }
  return null
}

export interface DescripcionFoto {
  producto: string | null
  marca: string | null
  referencia: string | null
  medidas: string | null
  texto_visible: string | null
  palabras_clave: string[]
  codigo_barras: string | null
}

const PROMPT = `Eres un asistente de bodega de una empresa eléctrica en Chile. Mira la foto de un producto (material eléctrico, ferretería, herramienta o consumible) y descríbelo para buscarlo en un catálogo.
Responde SOLO un JSON, sin texto antes ni después, con esta forma exacta:
{"producto": string|null, "marca": string|null, "referencia": string|null, "medidas": string|null, "texto_visible": string|null, "palabras_clave": string[], "codigo_barras": string|null}
- producto: qué es, en español y en pocas palabras (ej. "interruptor termomagnético 2P", "cable THHN", "prensaestopa").
- referencia: el modelo o código impreso en el producto o su caja, si se lee.
- medidas: calibre, amperaje, diámetro, sección, largo, voltaje, si se leen.
- palabras_clave: de 3 a 8 palabras en español para buscar en un catálogo (tipo de producto, medidas, marca).
- codigo_barras: solo si los números del código de barras se leen con claridad.
No inventes: si algo no se ve, pon null. Si la foto no muestra un producto, deja producto en null y palabras_clave vacías.`

const limpia = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null

/** Saca el JSON de la respuesta aunque el modelo lo envuelva en texto o en un bloque de código. */
export function leerDescripcion(texto: string): DescripcionFoto | null {
  const ini = texto.indexOf('{'); const fin = texto.lastIndexOf('}')
  if (ini < 0 || fin <= ini) return null
  let j: Record<string, unknown>
  try { j = JSON.parse(texto.slice(ini, fin + 1)) } catch { return null }
  const claves = Array.isArray(j.palabras_clave) ? j.palabras_clave.filter((x): x is string => typeof x === 'string').map(x => x.trim().slice(0, 40)).filter(Boolean).slice(0, 8) : []
  return {
    producto: limpia(j.producto, 120), marca: limpia(j.marca, 60), referencia: limpia(j.referencia, 60), medidas: limpia(j.medidas, 80),
    texto_visible: limpia(j.texto_visible, 200), palabras_clave: claves, codigo_barras: limpia(j.codigo_barras, 60),
  }
}

export class ErrorReconocimiento extends Error {
  estado: number
  constructor(mensaje: string, estado: number) { super(mensaje); this.estado = estado }
}

export function reconocimientoConfigurado(): boolean { return proveedor() !== null }

/** Envía la foto (data URL) a Grok y devuelve lo que describe. Lanza ErrorReconocimiento con un mensaje para la persona. */
export async function describirFoto(dataUrl: string): Promise<DescripcionFoto> {
  const prov = proveedor()
  if (!prov) throw new ErrorReconocimiento('El reconocimiento por foto no está configurado todavía.', 503)
  const ctrl = new AbortController()
  const corte = setTimeout(() => ctrl.abort(), 30000)
  try {
    const r = await fetch(prov.endpoint, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prov.clave}` },
      body: JSON.stringify({
        model: prov.modelo,
        temperature: 0,
        ...(prov.nombre === 'xai' ? { store: false } : {}),
        messages: [
          { role: 'system', content: PROMPT },
          { role: 'user', content: [
            { type: 'text', text: 'Identifica el producto de la foto.' },
            { type: 'image_url', image_url: prov.nombre === 'xai' ? { url: dataUrl, detail: 'high' } : { url: dataUrl } },
          ] },
        ],
      }),
    })
    if (r.status === 401 || r.status === 403) throw new ErrorReconocimiento('La clave de reconocimiento por foto no es válida. Avisa al administrador.', 502)
    if (r.status === 429) throw new ErrorReconocimiento('El servicio de reconocimiento está ocupado o sin saldo. Busca el producto por nombre.', 503)
    if (!r.ok) throw new ErrorReconocimiento(`El servicio de reconocimiento respondió con error (${r.status}).`, 502)
    const j = await r.json().catch(() => null) as { choices?: { message?: { content?: unknown } }[] } | null
    const c = j?.choices?.[0]?.message?.content
    const texto = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('') : ''
    const d = leerDescripcion(texto)
    if (!d) throw new ErrorReconocimiento('No se pudo interpretar la respuesta de la foto. Inténtalo con otra foto o busca por nombre.', 502)
    return d
  } catch (e) {
    if (e instanceof ErrorReconocimiento) throw e
    if ((e as { name?: string })?.name === 'AbortError') throw new ErrorReconocimiento('El reconocimiento tardó demasiado. Inténtalo de nuevo.', 504)
    throw new ErrorReconocimiento('No se pudo contactar el servicio de reconocimiento.', 502)
  } finally { clearTimeout(corte) }
}
