// Pruebas de reglas y RLS contra la base local (PGlite). Se corre con: npm run probar
import { crearBase, ok, cerrar } from './pg-local.mjs';

const t = await crearBase();
console.log('Base local lista (migraciones aplicadas dos veces: idempotentes).\n');

const NEG = { departamento: 'bodega', puesto: 'Ayudante de bodega' };
const sql = (q, a) => t.db.query(q, a);

// ── Permisos (bloques 3-4): la escritura está cerrada para usuarios con sesión ───────────────────
console.log('Permisos — escritura cerrada, lectura acotada');
{
  const maestro = await t.usuario('maestro', NEG);
  const victima = await t.usuario('maestro', { departamento: 'taller', puesto: 'Maestro 1' });
  const admin = await t.usuario('admin_software', { departamento: 'admin_software', puesto: 'Administrador de software' });
  await sql(`insert into permisos_usuario_overrides (usuario_id, modulo, ver, crear, modificar) values ($1, 'materiales', true, true, true)`, [victima]);
  await sql(`insert into permisos_usuario_overrides (usuario_id, modulo, ver) values ($1, 'proyectos', true)`, [maestro]);

  ok(
    (await t.codigo(() => t.como(maestro, () => sql(`insert into permisos_usuario_overrides (usuario_id, modulo, ver, crear, modificar) values ($1, 'trabajadores', true, true, true)`, [maestro])))) === '42501',
    'un maestro NO puede otorgarse permisos (overrides) → 42501',
  );
  ok(
    (await t.codigo(() => t.como(maestro, () => sql(`insert into permisos_puesto (departamento, puesto, modulo, ver, crear, modificar) values ('bodega', 'Ayudante de bodega', 'finanzas', true, true, true)`)))) === '42501',
    'un maestro NO puede escribir permisos_puesto → 42501',
  );
  ok(
    (await t.codigo(() => t.como(maestro, () => sql(`update permisos_usuario_overrides set ver = false where usuario_id = $1`, [victima])))) === '42501',
    'un maestro NO puede quitarle permisos a otro usuario → 42501',
  );
  ok(
    (await t.codigo(() => t.como(admin, () => sql(`insert into permisos_puesto (departamento, puesto, modulo, ver) values ('bodega', 'Ayudante de bodega', 'finanzas', true)`)))) === '42501',
    'ni siquiera un admin_software escribe permisos con su sesión (va por la llave de servicio) → 42501',
  );
  const w = await t.como(null, () => sql(`insert into permisos_puesto (departamento, puesto, modulo, ver, crear, modificar) values ('bodega', 'Ayudante de bodega', 'modulo_prueba', true, false, false) returning id`), 'service_role');
  ok(w.rows.length === 1, 'la llave de servicio (getSupabaseAdmin) sí escribe permisos_puesto');
  const w2 = await t.como(null, () => sql(`update permisos_usuario_overrides set ver = false where usuario_id = $1 returning id`, [victima]), 'service_role');
  ok(w2.rows.length === 1, 'la llave de servicio sí escribe permisos_usuario_overrides');

  // Lectura acotada
  const propios = await t.como(maestro, () => sql(`select count(*)::int n from permisos_puesto`));
  const esperados = (await t.una(`select count(*)::int n from permisos_puesto where departamento = 'bodega' and puesto = 'Ayudante de bodega'`)).n;
  const totales = (await t.una(`select count(*)::int n from permisos_puesto`)).n;
  ok(esperados > 0 && propios.rows[0].n === esperados, `un maestro lee solo las filas de SU puesto (${propios.rows[0].n} de ${totales})`);
  const ov = await t.como(maestro, () => sql(`select usuario_id from permisos_usuario_overrides`));
  ok(ov.rows.length >= 1 && ov.rows.every((r) => r.usuario_id === maestro), 'un maestro lee solo SUS excepciones, no las de otros');
  const todo = await t.como(admin, () => sql(`select count(*)::int n from permisos_puesto`));
  ok(todo.rows[0].n === totales, 'un admin_software lee toda la matriz (lo que necesita /admin/permisos)');
  const anon = await t.codigo(() => t.como(null, () => sql(`select 1 from permisos_puesto limit 1`)));
  ok(anon === '42501', 'un anónimo no lee permisos_puesto → 42501');
}

// ── Perfiles ─────────────────────────────────────────────────────────────────────────────────────
console.log('\nPerfiles — escalada cerrada');
{
  const admin = await t.usuario('admin_software', { departamento: 'admin_software', puesto: 'Administrador de software' });
  const otro = await t.usuario('maestro', NEG);
  const dueno = await t.usuario('master', { departamento: 'directiva', puesto: 'Dueño' });
  const dueno2 = await t.usuario('master', { departamento: 'directiva', puesto: 'Jefe directivo' });

  // Barrera 1: privilegios
  ok(
    (await t.codigo(() => t.como(admin, () => sql(`update perfiles set nivel_acceso = 'master' where id = $1`, [admin])))) === '42501',
    'un admin_software que intenta subirse a master con su sesión → 42501',
  );
  ok(
    (await t.codigo(() => t.como(otro, () => sql(`update perfiles set activo = false where id = $1`, [dueno])))) === '42501',
    'un maestro que intenta desactivar al dueño → 42501',
  );
  ok(
    (await t.codigo(() => t.como(admin, () => sql(`insert into perfiles (id, nombre_completo, email, departamento, puesto, nivel_acceso) values (gen_random_uuid(), 'x', 'x@x.cl', 'bodega', 'Bodeguero', 'master')`)))) === '42501',
    'un admin_software que inserta un perfil master directo → 42501',
  );
  const lee = await t.como(otro, () => sql(`select id from perfiles`));
  ok(lee.rows.length === 1 && lee.rows[0].id === otro, 'un maestro sigue leyendo solo su propio perfil');

  // Barrera 2: el trigger, aislado de los privilegios (sesión del usuario pero como dueño de la base)
  const g = (uid, q, a) => t.codigo(() => t.conSesion(uid, () => sql(q, a)));
  ok((await g(admin, `update perfiles set nivel_acceso = 'master' where id = $1`, [admin])) === '42501', 'trigger: admin_software no se sube a master → 42501');
  ok((await g(admin, `update perfiles set nivel_acceso = 'master' where id = $1`, [otro])) === '42501', 'trigger: admin_software no asciende a otro a master → 42501');
  ok((await g(admin, `update perfiles set activo = false where id = $1`, [dueno])) === '42501', 'trigger: admin_software no desactiva a un master → 42501');
  ok((await g(admin, `update perfiles set nivel_acceso = 'maestro' where id = $1`, [dueno])) === '42501', 'trigger: admin_software no degrada a un master → 42501');
  ok((await g(admin, `update perfiles set activo = false where id = $1`, [admin])) === '42501', 'trigger: nadie desactiva su propia cuenta → 42501');
  ok((await g(dueno, `update perfiles set nivel_acceso = 'administrador' where id = $1`, [dueno])) === '42501', 'trigger: ni un master cambia su propio nivel → 42501');
  ok((await g(otro, `update perfiles set puesto = 'Chofer-bodeguero' where id = $1`, [otro])) === '42501', 'trigger: un maestro no edita ni su propio perfil → 42501');
  ok((await g(admin, `delete from perfiles where id = $1`, [otro])) === '42501', 'trigger: un admin_software no elimina perfiles → 42501');
  ok((await g(dueno, `update perfiles set nivel_acceso = 'master' where id = $1`, [otro])) === null, 'trigger: un master SÍ puede otorgar master');
  ok((await g(dueno, `update perfiles set puesto = 'Maestro 1', departamento = 'taller' where id = $1`, [dueno2])) === null, 'trigger: un master edita la cuenta de otro master');
  ok((await g(admin, `update perfiles set puesto = 'Chofer-bodeguero', nivel_acceso = 'modificador' where id = $1`, [(await t.usuario('maestro', NEG))])) === null, 'trigger: un admin_software SÍ gestiona perfiles normales');

  // Sin sesión de usuario (llave de servicio): la guardia no estorba
  const s = await t.como(null, () => sql(`update perfiles set puesto = 'Gerente' where id = $1 returning id`, [dueno2]), 'service_role');
  ok(s.rows.length === 1, 'la llave de servicio sí escribe perfiles (el código del servidor ya validó quién pide)');

  // Cuenta inactiva: no puede usar el trigger aunque fuera admin
  const inactivo = await t.usuario('admin_software', { departamento: 'admin_software', puesto: 'Administrador de software', activo: false });
  ok((await g(inactivo, `update perfiles set puesto = 'x' where id = $1`, [otro])) === '42501', 'trigger: un admin_software INACTIVO no gestiona perfiles → 42501');
}

// ── Stock y folios (bloque 5) ────────────────────────────────────────────────────────────────────
// Nota honesta: PGlite es UNA sola conexión; las llamadas «simultáneas» (Promise.all) se ejecutan en fila.
// Estas pruebas validan la lógica (sin duplicados, sin stock negativo, todo-o-nada); el comportamiento real
// del bloqueo FOR UPDATE entre conexiones distintas solo se puede probar contra un Postgres de verdad.
console.log('\nFolios');
const fallo = async (fn) => {
  try { await fn(); return null; } catch (e) { return e; }
};
const anio = (await t.una(`select extract(year from (now() at time zone 'America/Santiago'))::int a`)).a;
const operador = await t.usuario('modificador', { departamento: 'bodega', puesto: 'Chofer-bodeguero' });
const nombreOperador = (await t.una(`select nombre_completo n from perfiles where id = $1`, [operador])).n;
const rpc = (q, a = [], uid = operador) => t.como(uid, () => sql(q, a));
{
  const f1 = (await rpc(`select siguiente_folio('EH') f`)).rows[0].f;
  ok(f1 === `EH-${anio}-001`, `primer folio EH del año: ${f1}`);
  const lote = await Promise.all(Array.from({ length: 20 }, () => rpc(`select siguiente_folio('VD') f`)));
  const folios = lote.map((r) => r.rows[0].f);
  ok(new Set(folios).size === 20, '20 folios VD pedidos «a la vez» son todos distintos');
  ok(folios.includes(`VD-${anio}-020`) && folios.includes(`VD-${anio}-001`), 'son consecutivos, sin saltos (001 a 020)');

  // Salta los ocupados a mano
  await sql(`insert into entregas_herramientas (numero, trabajador_nombre) values ($1, 'x'), ($2, 'y')`, [`EH-${anio}-002`, `EH-${anio}-003`]);
  const f2 = (await rpc(`select siguiente_folio('EH') f`)).rows[0].f;
  ok(f2 === `EH-${anio}-004`, `salta los folios ocupados (002 y 003): ${f2}`);

  const e = await fallo(() => rpc(`select siguiente_folio('XX')`));
  ok(e?.code === '22023', 'un prefijo desconocido se rechaza (22023)');
  const e2 = await fallo(() => t.como(null, () => sql(`select siguiente_folio('EH')`)));
  ok(e2?.code === '42501', 'un anónimo no puede pedir folios (42501)');
  const e3 = await fallo(() => rpc(`select * from folio_contadores`));
  ok(e3?.code === '42501', 'la tabla de contadores no se lee con sesión de usuario (42501)');
}

console.log('\nStock');
const material = async (codigo, stock) => t.crear('materiales', { codigo, descripcion: `Material ${codigo}`, stock_actual: stock, precio_unitario: 100 });
const stockDe = async (id) => Number((await t.una(`select stock_actual s from materiales where id = $1`, [id])).s);
{
  const m = await material('T-001', 10);
  const r1 = await rpc(`select * from registrar_movimiento($1, 'salida', 4)`, [m.id]);
  ok(Number(r1.rows[0].o_stock_antes) === 10 && Number(r1.rows[0].o_stock_despues) === 6 && (await stockDe(m.id)) === 6, 'salida de 4 sobre 10 → stock 6');
  const mov = await t.una(`select * from movimientos where id = $1`, [r1.rows[0].o_movimiento_id]);
  ok(mov.usuario === nombreOperador, `el usuario del movimiento sale de la sesión («${mov.usuario}»), no de un parámetro`);
  ok(Number(mov.stock_antes) === 10 && Number(mov.stock_despues) === 6 && Number(mov.precio_unit) === 100, 'el movimiento guarda stock antes/después y precio');

  const e = await fallo(() => rpc(`select * from registrar_movimiento($1, 'salida', 7)`, [m.id]));
  ok(e?.code === 'P0001' && e?.hint === 'stock_insuficiente' && (await stockDe(m.id)) === 6, 'salida de 7 con stock 6 → stock_insuficiente y el stock no cambia');
  const cant = (await t.una(`select count(*)::int n from movimientos where material_id = $1`, [m.id])).n;
  ok(cant === 1, 'la salida rechazada NO dejó un movimiento huérfano');

  await rpc(`select * from registrar_movimiento($1, 'entrada', 5)`, [m.id]);
  await rpc(`select * from registrar_movimiento($1, 'devolucion', 1)`, [m.id]);
  ok((await stockDe(m.id)) === 12, 'entrada 5 + devolución 1 → 12');
  const aj = await rpc(`select * from registrar_movimiento($1, 'ajuste', 20)`, [m.id]);
  const movAj = await t.una(`select cantidad from movimientos where id = $1`, [aj.rows[0].o_movimiento_id]);
  ok((await stockDe(m.id)) === 20 && Number(movAj.cantidad) === 8, 'ajuste: la cantidad es el NUEVO total (20) y el movimiento guarda la diferencia (8)');
  ok((await fallo(() => rpc(`select * from registrar_movimiento($1, 'ajuste', -1)`, [m.id])))?.hint === 'datos', 'un ajuste negativo se rechaza');
  ok((await fallo(() => rpc(`select * from registrar_movimiento($1, 'robo', 1)`, [m.id])))?.hint === 'datos', 'un tipo inválido se rechaza');
  ok((await fallo(() => rpc(`select * from registrar_movimiento(999999, 'entrada', 1)`)))?.hint === 'no_encontrado', 'material inexistente → no_encontrado');
  const ec = await fallo(() => t.db.query(`update materiales set stock_actual = -1 where id = $1`, [m.id]));
  ok(ec?.code === '23514', 'el CHECK de la base impide stock negativo aun escribiendo directo (23514)');

  // «Simultáneas»: 10 salidas de 3 sobre stock 10 → solo 3 pasan
  const m2 = await material('T-002', 10);
  const res = await Promise.all(Array.from({ length: 10 }, () => fallo(() => rpc(`select * from registrar_movimiento($1, 'salida', 3)`, [m2.id]))));
  const pasaron = res.filter((x) => x === null).length;
  ok(pasaron === 3 && (await stockDe(m2.id)) === 1, `10 salidas de 3 sobre stock 10: pasan ${pasaron} (esperado 3) y queda 1, nunca negativo`);
  const sumaMov = (await t.una(`select coalesce(sum(cantidad),0)::int n from movimientos where material_id = $1 and tipo = 'salida'`, [m2.id])).n;
  ok(sumaMov === 9, 'los movimientos suman exactamente lo descontado (9)');
}

console.log('\nVales de despacho');
{
  const a = await material('V-A', 10);
  const b = await material('V-B', 5);
  const items = [{ material_id: a.id, cantidad_entregada: 3 }, { material_id: b.id, cantidad_entregada: 2 }];
  const r = await rpc(`select * from crear_vale_despacho($1::jsonb, null, 'Juan Pérez (maestro)', 'Obra X', null)`, [JSON.stringify(items)]);
  const vale = r.rows[0];
  ok(/^VD-\d{4}-\d{3}$/.test(vale.o_numero), `vale creado con folio ${vale.o_numero}`);
  ok((await stockDe(a.id)) === 7 && (await stockDe(b.id)) === 3, 'el stock se descontó en los dos materiales');
  const v = await t.una(`select * from vales_despacho where id = $1`, [vale.o_vale_id]);
  ok(v.usuario === 'Juan Pérez (maestro)' && v.creado_por === operador, 'el vale conserva «Solicitado por» y guarda quién lo registró (creado_por)');
  const movs = await t.filas(`select usuario, notas from movimientos where notas like $1`, [`%${vale.o_numero}`]);
  ok(movs.length === 2 && movs.every((x) => x.usuario === nombreOperador), 'cada ítem dejó su movimiento, a nombre del usuario de la sesión');

  // Todo o nada: el 2.º ítem no alcanza → no se escribe NADA, y el folio no se consume
  const antesVales = (await t.una(`select count(*)::int n from vales_despacho`)).n;
  const antesFolio = (await t.una(`select ultimo from folio_contadores where prefijo = 'VD' and anio = $1`, [anio])).ultimo;
  const mala = [{ material_id: a.id, cantidad_entregada: 1 }, { material_id: b.id, cantidad_entregada: 99 }];
  const e = await fallo(() => rpc(`select * from crear_vale_despacho($1::jsonb)`, [JSON.stringify(mala)]));
  ok(e?.hint === 'stock_insuficiente' && /V-B: disponible 3, solicitado 99/.test(e?.detail ?? ''), 'un ítem sin stock rechaza el vale y lista el detalle («V-B: disponible 3, solicitado 99»)');
  ok((await stockDe(a.id)) === 7 && (await stockDe(b.id)) === 3, 'el stock del ítem que sí alcanzaba NO se tocó');
  ok((await t.una(`select count(*)::int n from vales_despacho`)).n === antesVales, 'no quedó un vale a medias');
  ok((await t.una(`select ultimo from folio_contadores where prefijo = 'VD' and anio = $1`, [anio])).ultimo === antesFolio, 'el folio no se consumió en el vale fallido');

  // Ítems repetidos del mismo material se suman
  const rep = [{ material_id: a.id, cantidad_entregada: 5 }, { material_id: a.id, cantidad_entregada: 5 }];
  ok((await fallo(() => rpc(`select * from crear_vale_despacho($1::jsonb)`, [JSON.stringify(rep)])))?.hint === 'stock_insuficiente', 'dos ítems de 5 del mismo material con stock 7 → rechazado (se suman)');
  ok((await fallo(() => rpc(`select * from crear_vale_despacho($1::jsonb)`, [JSON.stringify([{ material_id: a.id, cantidad_entregada: 0 }])])))?.hint === 'datos', 'cantidad 0 en un ítem → rechazado');
  ok((await fallo(() => rpc(`select * from crear_vale_despacho('[]'::jsonb)`)))?.hint === 'datos', 'vale sin ítems → rechazado');

  // Eliminar: devuelve el stock
  const n = (await rpc(`select eliminar_vale_despacho($1) n`, [vale.o_vale_id])).rows[0].n;
  ok(n === 2 && (await stockDe(a.id)) === 10 && (await stockDe(b.id)) === 5, 'eliminar el vale devuelve el stock (10 y 5)');
  ok((await t.una(`select count(*)::int n from vales_despacho where id = $1`, [vale.o_vale_id])).n === 0, 'y el vale desaparece');
  const rev = await t.una(`select tipo, usuario from movimientos where motivo like $1 limit 1`, [`Reversión%${vale.o_numero}`]);
  ok(rev?.tipo === 'devolucion' && rev?.usuario === nombreOperador, 'la reversión queda como «devolucion» a nombre del usuario de la sesión');
  ok((await fallo(() => rpc(`select eliminar_vale_despacho(999999)`)))?.hint === 'no_encontrado', 'eliminar un vale inexistente → no_encontrado');

  // Material dado de baja después del vale: la reversión igual restituye
  const c = await material('V-C', 4);
  const r2 = await rpc(`select * from crear_vale_despacho($1::jsonb)`, [JSON.stringify([{ material_id: c.id, cantidad_entregada: 4 }])]);
  await sql(`update materiales set activo = false where id = $1`, [c.id]);
  await rpc(`select eliminar_vale_despacho($1)`, [r2.rows[0].o_vale_id]);
  ok((await stockDe(c.id)) === 4, 'revertir un vale de un material ya dado de baja restituye su stock igual');
}

console.log('\nPedidos a bodega');
{
  const a = await material('P-A', 10);
  const ped = await t.crear('pedidos_bodega', { numero: `PB-${anio}-901`, solicitante_nombre: 'Ana', estado: 'aprobado' });
  await t.crear('pedidos_bodega_items', { pedido_id: ped.id, material_id: a.id, codigo: 'P-A', descripcion: 'Material P-A', unidad: 'UN', cantidad_pedida: 4 });
  const r = await rpc(`select * from despachar_pedido_bodega($1)`, [ped.id]);
  const p2 = await t.una(`select estado, vale_despacho_id from pedidos_bodega where id = $1`, [ped.id]);
  ok(p2.estado === 'despachado' && p2.vale_despacho_id === r.rows[0].o_vale_id && (await stockDe(a.id)) === 6, 'despachar: pedido «despachado», vale enlazado y stock 10 → 6');
  const v = await t.una(`select motivo from vales_despacho where id = $1`, [r.rows[0].o_vale_id]);
  ok(v.motivo === `Pedido a bodega PB-${anio}-901`, 'el vale lleva el motivo del pedido');
  const e = await fallo(() => rpc(`select * from despachar_pedido_bodega($1)`, [ped.id]));
  ok(e?.hint === 'estado' && (await stockDe(a.id)) === 6, 'despachar dos veces el mismo pedido → rechazado (estado) y el stock no se vuelve a descontar');

  const ped2 = await t.crear('pedidos_bodega', { numero: `PB-${anio}-902`, solicitante_nombre: 'Ana', estado: 'aprobado' });
  await t.crear('pedidos_bodega_items', { pedido_id: ped2.id, material_id: a.id, codigo: 'P-A', descripcion: 'x', cantidad_pedida: 50 });
  const e2 = await fallo(() => rpc(`select * from despachar_pedido_bodega($1)`, [ped2.id]));
  const p3 = await t.una(`select estado from pedidos_bodega where id = $1`, [ped2.id]);
  ok(e2?.hint === 'stock_insuficiente' && p3.estado === 'aprobado' && (await stockDe(a.id)) === 6, 'sin stock: el pedido sigue «aprobado» y nada se descontó');
  const ped3 = await t.crear('pedidos_bodega', { numero: `PB-${anio}-903`, solicitante_nombre: 'Ana', estado: 'pendiente' });
  ok((await fallo(() => rpc(`select * from despachar_pedido_bodega($1)`, [ped3.id])))?.hint === 'estado', 'un pedido pendiente no se despacha');
}

console.log('\nAjustes de inventario');
{
  const sol = async (m, reportada, sistema, numero) => t.crear('solicitudes_ajuste_inventario', {
    numero, material_id: m.id, codigo: m.codigo, descripcion: m.descripcion,
    stock_actual_sistema: sistema, cantidad_reportada: reportada, motivo: 'conteo_fisico', solicitante_nombre: 'Ana',
  });
  const m = await material('A-1', 10);
  const s1 = await sol(m, 7, 10, `SA-${anio}-901`);
  const r = await rpc(`select * from resolver_ajuste_inventario($1, 'aprobado')`, [s1.id]);
  ok(r.rows[0].estado === 'aprobado' && (await stockDe(m.id)) === 7 && r.rows[0].movimiento_id, 'aprobar con el stock sin cambios → stock 7 y movimiento enlazado');
  ok(r.rows[0].aprobado_por === operador && r.rows[0].aprobado_por_nombre === nombreOperador, 'quién aprobó sale de la sesión');
  ok((await fallo(() => rpc(`select * from resolver_ajuste_inventario($1, 'aprobado')`, [s1.id])))?.hint === 'estado', 'aprobar dos veces → rechazado (estado); no hay doble movimiento');
  ok((await t.una(`select count(*)::int n from movimientos where motivo like $1`, [`%${s1.numero}%`])).n === 1, 'hay un único movimiento del ajuste');

  // El stock cambió entre el pedido y la aprobación → 409 (hint stock_cambio) y la solicitud sigue pendiente
  const s2 = await sol(m, 0, 7, `SA-${anio}-902`);
  await rpc(`select * from registrar_movimiento($1, 'salida', 2)`, [m.id]);   // alguien retira 2: ahora hay 5
  const e = await fallo(() => rpc(`select * from resolver_ajuste_inventario($1, 'aprobado')`, [s2.id]));
  const estado = (await t.una(`select estado from solicitudes_ajuste_inventario where id = $1`, [s2.id])).estado;
  ok(e?.hint === 'stock_cambio' && estado === 'pendiente' && (await stockDe(m.id)) === 5, 'si el stock cambió desde la solicitud → stock_cambio, sigue pendiente y no se pisa el stock real');

  const rech = await rpc(`select * from resolver_ajuste_inventario($1, 'rechazado')`, [s2.id]);
  ok(rech.rows[0].estado === 'rechazado' && rech.rows[0].movimiento_id === null && (await stockDe(m.id)) === 5, 'rechazar no mueve stock');
  ok((await fallo(() => rpc(`select * from resolver_ajuste_inventario($1, 'otro')`, [s2.id])))?.hint === 'datos', 'un estado distinto de aprobado/rechazado se rechaza');
}

cerrar();
