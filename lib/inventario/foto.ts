// Reduce una foto del celular antes de subirla (las cámaras actuales sacan 4–8 MB; el bucket acepta 5 MB).
// Solo se usa en el navegador. Si no se puede reducir (aparato muy viejo), se devuelve el archivo tal cual.
export async function reducirFoto(archivo: File, ladoMax = 1280, calidad = 0.72): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(archivo)
    const escala = Math.min(1, ladoMax / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * escala)
    canvas.height = Math.round(bmp.height * escala)
    const ctx = canvas.getContext('2d')
    if (!ctx) return archivo
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close?.()
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', calidad))
    return blob ?? archivo
  } catch { return archivo }
}
