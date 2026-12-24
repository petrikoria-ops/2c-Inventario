// Llamada común de las pantallas del Proyecto de inventario a sus APIs: nunca lanza; devuelve ok + cuerpo.
export async function llamar(url: string, metodo: string, cuerpo?: unknown): Promise<{ ok: boolean; json: any }> {
  try {
    const r = await fetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })
    return { ok: r.ok, json: await r.json().catch(() => ({})) }
  } catch { return { ok: false, json: { error: 'Sin conexión. Inténtalo de nuevo.' } } }
}
