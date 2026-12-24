import type { Almacen } from '@/lib/conteo/cola'

// La cola del celular (lib/conteo/cola.ts) guarda por «sesión» con la clave conteo:cola:v1:<n>. El Proyecto de
// inventario la reutiliza con el ID DEL PROYECTO, que puede coincidir en número con el de un conteo suelto:
// este envoltorio antepone un prefijo para que nunca se mezclen en el aparato.
export function almacenDeInventario(a: Almacen): Almacen {
  return {
    getItem: k => a.getItem(`inventario:${k}`),
    setItem: (k, v) => a.setItem(`inventario:${k}`, v),
  }
}
