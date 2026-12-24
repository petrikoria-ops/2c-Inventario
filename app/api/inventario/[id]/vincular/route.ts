import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabase/server'
import { entrada, idDe, respuestaInventario, texto } from '@/lib/inventario/api'
import { leerCodigoEscaneado } from '@/lib/ubicaciones'

export const dynamic = 'force-dynamic'
const ARCHIVO = 'app/api/inventario/[id]/vincular/route.ts'

// Agrega un código desconocido (código de barras / etiqueta) a un material que ya existe: { material_id, codigo }.
// La próxima vez que se lea ese código, se reconoce solo. Quién puede lo decide la base (solo quien cuenta en este
// inventario, en conteo); un código que ya es de otro material no se pisa (hint «existe»). Queda en la bitácora.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ent = await entrada('inventario_general')
  if (ent.error) return ent.error
  const proyecto = idDe(params.id)
  const b = await req.json().catch(() => null)
  const material = idDe(String(b?.material_id))
  const bruto = texto(b?.codigo, 80)
  const codigo = bruto ? leerCodigoEscaneado(bruto).codigo : null
  if (!proyecto || !material || !codigo) return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  const { data, error } = await getSupabaseServer().rpc('inventario_vincular_codigo', { p_proyecto: proyecto, p_material: material, p_codigo: codigo })
  if (error) return await respuestaInventario(error, ARCHIVO)
  return NextResponse.json(data)
}
