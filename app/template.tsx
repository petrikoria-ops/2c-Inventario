import { headers } from 'next/headers'
import { getContextoUsuario } from '@/lib/auth/verComo'
import { funcionDeRuta, estaApagada } from '@/lib/modulos/catalogo'
import Proximamente, { AvisoEnDesarrollo } from '@/components/modulos/Proximamente'

// Interruptor por módulo, a nivel de PÁGINA. Va en template.tsx (y no en layout.tsx) a propósito: el layout
// se conserva al navegar entre páginas y no se vuelve a ejecutar, mientras que el template se renderiza de
// nuevo en cada navegación — así también se bloquea un enlace interno a una pantalla «en desarrollo».
//   · Usuario: ve solo «Próximamente».
//   · Administrador de software: ve la pantalla con un aviso «En desarrollo».
// La ruta llega en la cabecera `x-pathname` que pone middleware.ts. Las API se validan aparte (requireActivo).
export default async function Template({ children }: { children: React.ReactNode }) {
  const { efectivo } = await getContextoUsuario()
  const clave = funcionDeRuta(headers().get('x-pathname') ?? '/')
  if (!efectivo || !clave) return <>{children}</>

  if (estaApagada(efectivo, clave)) return <Proximamente />
  if (efectivo.modulos_en_desarrollo?.includes(clave)) return <><AvisoEnDesarrollo />{children}</>
  return <>{children}</>
}
