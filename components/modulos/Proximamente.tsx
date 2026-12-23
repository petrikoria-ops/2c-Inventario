import { Clock } from 'lucide-react'

// Lo que ve un usuario al entrar (por enlace directo) a una pantalla «en desarrollo»: una sola línea.
export default function Proximamente() {
  return (
    <div className="p-5 w-full flex items-center justify-center min-h-[50vh]">
      <div className="text-center">
        <div className="w-12 h-12 rounded-2xl bg-brand-n100 flex items-center justify-center mx-auto mb-3">
          <Clock size={22} className="text-brand-n500" />
        </div>
        <p className="text-base font-semibold text-slate-800">Próximamente</p>
      </div>
    </div>
  )
}

// Aviso para el Administrador de software sobre una pantalla que los usuarios no ven todavía.
export function AvisoEnDesarrollo() {
  return (
    <div className="px-5 pt-3">
      <div className="alert alert-yellow text-xs">
        <Clock size={13} /> <span><strong>En desarrollo</strong> — los usuarios todavía no ven esta pantalla; tú sí, como Administrador de software.</span>
      </div>
    </div>
  )
}
