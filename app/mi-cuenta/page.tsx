import { redirect } from 'next/navigation'
import { UserCircle } from 'lucide-react'
import type { Metadata } from 'next'
import { getPerfil } from '@/lib/auth/permisos.server'
import { getDeptConfig } from '@/lib/departamentos/config'
import FormCambiarClave from '@/components/cuenta/FormCambiarClave'
import SelectorVista from '@/components/cuenta/SelectorVista'
import { cookies } from 'next/headers'
import { getSupabaseServer } from '@/lib/supabase/server'
import { MODO_COOKIE, esModo, normalizarModo } from '@/lib/temas/modo'

export const metadata: Metadata = { title: 'Mi cuenta — 2C Inventario' }
export const dynamic = 'force-dynamic'

const NIVEL: Record<string, string> = {
  maestro: 'Maestro', modificador: 'Modificador', administrador: 'Administrador',
  admin_software: 'Administrador de software', master: 'Master',
}

export default async function MiCuentaPage() {
  const perfil = await getPerfil()
  if (!perfil) redirect('/login')
  const cfg = getDeptConfig(perfil.departamento, perfil.puesto)
  const cookieModo = cookies().get(MODO_COOKIE)?.value
  const modo = esModo(cookieModo)
    ? cookieModo
    : normalizarModo((await getSupabaseServer().from('preferencias_usuario').select('modo').eq('usuario_id', perfil.id).maybeSingle()).data?.modo)

  return (
    <div className="p-5 w-full max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white border" style={{ borderColor: 'rgb(var(--bd-hE8EAED))' }}>
          <UserCircle size={18} style={{ color: 'rgb(var(--tx-h2E333A))' }} />
        </div>
        <div>
          <h1 className="text-lg font-bold text-slate-800 leading-tight">Mi cuenta</h1>
          <p className="text-sm text-brand-n500">Tus datos y tu contraseña</p>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header"><h2>Datos</h2></div>
        <dl className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
          <div><dt className="text-xs text-brand-n500">Nombre</dt><dd className="font-medium text-slate-800">{perfil.nombre_completo}</dd></div>
          <div><dt className="text-xs text-brand-n500">Correo de acceso</dt><dd className="font-medium text-slate-800 break-all">{perfil.email}</dd></div>
          <div><dt className="text-xs text-brand-n500">Departamento</dt><dd className="font-medium text-slate-800">{cfg.nombre}</dd></div>
          <div><dt className="text-xs text-brand-n500">Puesto</dt><dd className="font-medium text-slate-800">{perfil.puesto}</dd></div>
          <div><dt className="text-xs text-brand-n500">Nivel de acceso</dt><dd className="font-medium text-slate-800">{NIVEL[perfil.nivel_acceso] ?? perfil.nivel_acceso}</dd></div>
        </dl>
        <p className="px-4 pb-4 text-xs text-brand-n500">
          Para cambiar tu departamento, puesto o nivel, pídeselo al Administrador de software.
        </p>
      </div>

      <SelectorVista inicial={modo} />

      <FormCambiarClave />
    </div>
  )
}
