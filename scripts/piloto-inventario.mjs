// Piloto del Proyecto de inventario con DATOS DE PRUEBA, solo en la base local en memoria (PGlite).
// No toca Supabase ni producción: nada de lo que hace este script existe fuera de este proceso.
// Se corre con: npm run piloto:inventario
//
// Recorre el flujo como lo haría la bodega: plan → zonas → conteo en el celular de dos personas (una repite una línea,
// otra corrige) → ubicación vacía → avance en vivo → producto nuevo → revisión del jefe → cierre (y segundo clic rechazado).
// Imprime lo que verían en pantalla.
import { crearBase } from './pg-local.mjs';

const t = await crearBase();
const q = (uid, sql, args = []) => t.como(uid, () => t.db.query(sql, args));
const id = () => globalThis.crypto.randomUUID();

const jefe = await t.usuario('administrador', { departamento: 'bodega', puesto: 'Encargado de bodega' });
const ayudante = await t.usuario('modificador', { departamento: 'bodega', puesto: 'Ayudante de encargado' });
const ana = await t.usuario('maestro', { departamento: 'bodega', puesto: 'Bodeguero' });
const luis = await t.usuario('maestro', { departamento: 'bodega', puesto: 'Ayudante de bodega' });
const bodega = (await t.una(`select id from lugares where nombre = 'Bodega'`)).id;

const ub = {};
for (const c of ['A-01', 'A-02', 'B-01', 'B-02']) ub[c] = (await q(jefe, `insert into ubicaciones (lugar_id, codigo) values ($1, $2) returning id`, [bodega, c])).rows[0].id;
const mat = {};
for (const [c, d] of [['CAB-001', 'Cable 2,5 mm'], ['INT-010', 'Interruptor 10A'], ['TUB-020', 'Tubo PVC 20 mm'], ['LUM-030', 'Luminaria LED 18W']]) {
  mat[c] = (await t.crear('materiales', { codigo: c, descripcion: d, stock_actual: 0, precio_unitario: 100 })).id;
  await t.db.query(`select * from registrar_movimiento($1, 'entrada', 10, null, null, null, null, false, null, $2)`, [mat[c], ub['A-01']]);
}

const paso = (t_) => console.log(`\n▶ ${t_}`);
const linea = async (uid, ubic, codigo, cant, modo = 'nuevo', extra = {}) => {
  try {
    const r = await q(uid, `select inventario_guardar_linea($1, $2, $3, $4, $5, $6, $7) r`, [id(), p.id, ub[ubic], mat[codigo], cant, modo, extra.estado ?? 'bueno']);
    return r.rows[0].r;
  } catch (e) { return { error: e.message, hint: e.hint }; }
};
const avance = async () => {
  const z = (await q(jefe, `select * from inventario_zonas($1)`, [p.id])).rows;
  for (const x of z) console.log(`   ${x.o_nombre.padEnd(8)} ${String(x.o_estado).padEnd(10)} ${x.o_revisadas}/${x.o_total} ubicaciones revisadas · ${x.o_asignados.map((a) => a.nombre).join(', ')}`);
};

paso('1. Plan (borrador)');
var p = (await q(jefe, `select * from inventario_crear_proyecto($1, 'Piloto inventario general', $2, $3, '2027-01-05', '2027-01-20', 'Bodega completa (datos de prueba)', null, true, 5, 1)`, [id(), bodega, jefe])).rows[0];
console.log(`   ${p.folio} · ${p.estado} · tolerancia ${p.tolerancia_pct}% o ${p.tolerancia_abs} u.`);

paso('2. Zonas y personas');
await q(jefe, `select inventario_guardar_zona($1, null, 'Pasillo A', array[$2::bigint, $3::bigint], array[$4::uuid])`, [p.id, ub['A-01'], ub['A-02'], ana]);
await q(jefe, `select inventario_guardar_zona($1, null, 'Pasillo B', array[$2::bigint, $3::bigint], array[$4::uuid])`, [p.id, ub['B-01'], ub['B-02'], luis]);
await q(jefe, `select inventario_cambiar_estado($1, 'en_preparacion')`, [p.id]);
p = (await q(jefe, `select * from inventario_cambiar_estado($1, 'en_conteo')`, [p.id])).rows[0];
console.log(`   estado: ${p.estado} (conteo abierto)`);
await avance();

paso('3. Ana cuenta en su zona; Luis intenta contar en la de Ana (debe fallar)');
console.log('   Ana, CAB-001 en A-01 → total', (await linea(ana, 'A-01', 'CAB-001', 8, 'nuevo', { estado: 'danado' })).total);
await linea(ana, 'A-01', 'INT-010', 10);
const ajeno = await linea(luis, 'A-01', 'CAB-001', 3);
console.log('   Luis en A-01 →', ajeno.error ?? 'ACEPTADO (error del piloto)');
const repetido = await linea(ana, 'A-01', 'CAB-001', 9);
console.log(`   Ana repite CAB-001 como «nuevo» → ${repetido.hint ?? 'sin aviso (error del piloto)'} (no pisa en silencio)`);
const corregido = await linea(ana, 'A-01', 'CAB-001', 9, 'reemplazar');
console.log(`   Ana corrige a 9 → total ${corregido.total}, había ${corregido.anterior?.cantidad}`);
await avance();

paso('4. Terminar A-01; A-02 está vacía; Luis cuenta en B-01');
await q(ana, `select inventario_terminar_ubicacion($1, $2)`, [p.id, ub['A-01']]);
await q(ana, `select inventario_marcar_vacia($1, $2)`, [p.id, ub['A-02']]);
await linea(luis, 'B-01', 'TUB-020', 25);
await avance();

paso('5. Avance en vivo (etapas)');
for (const e of (await q(jefe, `select * from inventario_etapas($1)`, [p.id])).rows) console.log(`   ${e.o_orden}. ${e.o_nombre.padEnd(34)} ${String(Math.round(e.o_pct)).padStart(3)}%${e.o_modo === 'calculada' ? ' (automática)' : ''}`);

paso('6. Producto nuevo desde el celular (Luis) y conteo de lo que encontró');
const buscado = (await q(luis, `select * from inventario_buscar_parecidos($1, 'prensaestopa pg21')`, [p.id])).rows;
console.log(`   parecidos encontrados: ${buscado.length}`);
const prop = (await q(luis, `select inventario_proponer($1, $2, 'Prensaestopa PG21 negro', 'un', null, 'Marca X', null, null) r`, [id(), p.id])).rows[0].r;
console.log(`   propuesto #${prop.propuesto_id} (duplicado: ${prop.duplicado})`);
const lp = (await q(luis, `select inventario_guardar_linea($1, $2, $3, null, 12, 'nuevo', 'bueno', null, null, $4) r`, [id(), p.id, ub['B-01'], prop.propuesto_id])).rows[0].r;
console.log(`   contó 12 del producto nuevo (total ${lp.total}); NO entra al catálogo todavía`);
await q(luis, `select inventario_marcar_vacia($1, $2)`, [p.id, ub['B-02']]);
await q(luis, `select inventario_terminar_ubicacion($1, $2)`, [p.id, ub['B-01']]);
await avance();

paso('7. Revisión del jefe: aprobar zonas, resolver el producto nuevo, decidir no contados');
for (const z of (await q(jefe, `select * from inventario_zonas($1)`, [p.id])).rows) await q(jefe, `select inventario_aprobar_zona($1)`, [z.o_zona_id]);
await q(jefe, `select inventario_cambiar_estado($1, 'en_revision')`, [p.id]);
const cierraYa = await q(jefe, `select cerrar_inventario($1)`, [p.id]).then(() => 'CERRÓ (error del piloto)', (e) => e.message);
console.log(`   intento de cerrar con pendientes → ${cierraYa}`);
const creado = (await q(jefe, `select inventario_resolver_propuesto($1, 'crear', null, 'PRE-001') r`, [prop.propuesto_id])).rows[0].r;
console.log(`   producto nuevo creado como material #${creado.material_id} (stock 0 hasta el cierre)`);
for (const r of (await q(jefe, `select * from inventario_revision($1)`, [p.id])).rows) console.log(`   ${r.o_ubicacion} ${r.o_codigo}: contado ${r.o_contado}, sistema ${r.o_sistema}, dif ${r.o_diferencia}${r.o_fuera ? ' · FUERA de tolerancia' : ''}`);
const items = [];
for (const n of (await q(jefe, `select * from inventario_no_contados($1)`, [p.id])).rows) items.push({ ubicacion_id: n.o_ubicacion_id, material_id: n.o_material_id, decision: 'dejar' });
for (const r of (await q(jefe, `select * from inventario_revision($1)`, [p.id])).rows) if (r.o_fuera) items.push({ ubicacion_id: r.o_ubicacion_id, material_id: r.o_material_id, decision: 'aceptar' });
if (items.length) await q(jefe, `select inventario_decidir($1, $2::jsonb)`, [p.id, JSON.stringify(items)]);
console.log(`   ${items.length} decisión(es) guardada(s)`);

paso('8. Cierre (todo o nada)');
const cierre = (await q(jefe, `select cerrar_inventario($1) r`, [p.id])).rows[0].r;
console.log(`   ${cierre.estado}: ${cierre.ajustados} ajustado(s), ${cierre.reubicados} reubicado(s), ${cierre.sin_diferencia} sin diferencia`);
const segundo = await q(jefe, `select cerrar_inventario($1)`, [p.id]).then(() => 'CERRÓ OTRA VEZ (error del piloto)', (e) => e.message);
console.log(`   segundo clic en «cerrar» → ${segundo}`);
console.log(`   bitácora: ${(await t.una(`select count(*)::int n from inventario_bitacora where proyecto_id = $1`, [p.id])).n} registros inmutables`);

console.log('\nPiloto terminado: todo ocurrió en memoria, no se tocó ninguna base real.');
process.exit(0);
