import { getSupabaseServer } from '@/lib/supabase/server'
import { notFound, redirect } from 'next/navigation'
import { getPerfil, puedeVer, puedeCrear, puedeEliminar, puedeModificar, resolverPermisos, MODULOS, type Departamento, type Perfil } from '@/lib/auth/permisos.server'
import { GRUPOS_DOCUMENTOS, type CategoriaDocumentoTrabajador } from '@/lib/departamentos/documentosTrabajador'
import TrabajadorDetalle from '@/components/trabajadores/TrabajadorDetalle'
import type { DocumentoTrabajador } from '@/types'

export const dynamic = 'force-dynamic'

export default async function TrabajadorPage({ params }: { params: { id: string } }) {
  const sb = getSupabaseServer()

  const [{ data: trabajador }, { data: proyectos }, documentosRes, perfil] = await Promise.all([
    sb.from('trabajadores').select('*').eq('id', params.id).single(),
    sb.from('proyectos').select('id,ot,nombre').in('estado', ['en_proceso', 'presupuesto']).order('creado_en', { ascending: false }),
    sb.from('documentos_trabajador').select('*, proyectos(id,ot,nombre)').eq('trabajador_id', params.id).order('creado_en', { ascending: false }),
    getPerfil(),
  ])

  // Acceso a la ficha si puede ver CUALQUIERA de los dos grupos de
  // documentos (trabajadores para RRHH, prevencion_riesgos para
  // Prevención) — no solo 'trabajadores', porque Prevención llega acá
  // únicamente para gestionar sus propios documentos.
  const puedeEntrar = !perfil || GRUPOS_DOCUMENTOS.some(g => puedeVer(perfil, g.modulo))
  if (!puedeEntrar) redirect('/')
  if (!trabajador) notFound()

  // Si migration_documentos_trabajador.sql todavía no corrió, la tabla no
  // existe y esto vuelve con error — se trata como "sin documentos" en
  // vez de romper la ficha del trabajador.
  const documentos = (documentosRes.error ? [] : (documentosRes.data ?? [])) as DocumentoTrabajador[]

  const grupos = GRUPOS_DOCUMENTOS
    .filter(g => !perfil || puedeVer(perfil, g.modulo))
    .map(grupo => ({
      grupo,
      data: documentos.filter(d => grupo.categorias.some(c => c.value === (d.categoria as CategoriaDocumentoTrabajador))),
      editable: !perfil || puedeCrear(perfil, grupo.modulo),
    }))

  // Vínculo ficha ↔ cuenta y «Permisos efectivos»: solo para admin_software / master
  // (son los únicos que pueden leer los perfiles y excepciones de otras personas).
  let cuenta: React.ComponentProps<typeof TrabajadorDetalle>['cuenta'] = null
  if (perfil && (perfil.nivel_acceso === 'admin_software' || perfil.nivel_acceso === 'master')) {
    const [{ data: cuentasDb }, { data: vinculos }] = await Promise.all([
      sb.from('perfiles').select('id,nombre_completo,email,departamento,puesto,nivel_acceso').eq('activo', true).order('nombre_completo'),
      sb.from('trabajadores').select('id,perfil_id').not('perfil_id', 'is', null),
    ])
    const vinculada = new Map<string, number>((vinculos ?? []).map(v => [v.perfil_id as string, v.id as number]))
    const perfilId = (trabajador.perfil_id as string | null | undefined) ?? null
    const objetivo = perfilId ? (cuentasDb ?? []).find(c => c.id === perfilId) : null

    let efectivos = null
    if (objetivo) {
      const permisos = await resolverPermisos(sb, objetivo.departamento as Departamento, objetivo.puesto, objetivo.id)
      const simulado = { nivel_acceso: objetivo.nivel_acceso, permisos } as Perfil
      efectivos = {
        nivel: objetivo.nivel_acceso as string,
        accesoTotal: objetivo.nivel_acceso === 'master' || objetivo.nivel_acceso === 'admin_software',
        filas: MODULOS.map(modulo => ({
          modulo,
          ver: puedeVer(simulado, modulo),
          crear: puedeCrear(simulado, modulo),
          modificar: puedeModificar(simulado, modulo),
          eliminar: puedeEliminar(simulado, modulo),
        })),
      }
    }
    cuenta = {
      perfilId,
      cuentas: (cuentasDb ?? []).map(c => ({
        id: c.id, nombre_completo: c.nombre_completo, email: c.email, puesto: c.puesto,
        vinculadaA: vinculada.get(c.id) ?? null,
      })),
      efectivos,
    }
  }

  return <TrabajadorDetalle trabajador={trabajador} proyectos={proyectos ?? []} grupos={grupos} cuenta={cuenta} />
}
