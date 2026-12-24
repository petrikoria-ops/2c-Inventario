import { NextRequest } from 'next/server'
import { buscarMateriales } from '@/lib/conteo/buscarMateriales'

export const dynamic = 'force-dynamic'

export const GET = (req: NextRequest) => buscarMateriales(req, 'inventario_general', 'app/api/inventario/buscar/route.ts')
