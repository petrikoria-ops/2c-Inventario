import { NextRequest } from 'next/server'
import { buscarMateriales } from '@/lib/conteo/buscarMateriales'

export const dynamic = 'force-dynamic'

export const GET = (req: NextRequest) => buscarMateriales(req, 'conteo', 'app/api/conteo/buscar/route.ts')
