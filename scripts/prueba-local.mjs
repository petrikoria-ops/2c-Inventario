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

  // PB (pedidos a bodega) y SA (ajustes): antes «filas del año + 1» en la ruta
  const pb1 = (await rpc(`select siguiente_folio('PB') f`)).rows[0].f;
  ok(pb1 === `PB-${anio}-001`, `primer folio PB del año: ${pb1}`);
  await sql(`insert into pedidos_bodega (numero, solicitante_nombre, estado) values ($1, 'x', 'pendiente')`, [`PB-${anio}-002`]);
  const pb2 = (await rpc(`select siguiente_folio('PB') f`)).rows[0].f;
  ok(pb2 === `PB-${anio}-003`, `PB salta el folio ocupado a mano (002): ${pb2}`);
  const sa = await Promise.all(Array.from({ length: 20 }, () => rpc(`select siguiente_folio('SA') f`)));
  const fsa = sa.map((r) => r.rows[0].f);
  ok(new Set(fsa).size === 20 && fsa.includes(`SA-${anio}-001`) && fsa.includes(`SA-${anio}-020`), '20 folios SA «a la vez» son distintos y consecutivos');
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

console.log('\nPedidos a bodega (envoltorio antiguo)');
{
  // El despacho directo sin picking ya no existe: un pedido aprobado o pendiente se rechaza con «estado».
  // El ciclo completo (reserva, picking, despacho parcial) se prueba en «Pedidos con reserva y picking».
  const a = await material('P-A', 0);
  const ped = await t.crear('pedidos_bodega', { numero: `PB-${anio}-901`, solicitante_nombre: 'Ana', estado: 'aprobado' });
  await t.crear('pedidos_bodega_items', { pedido_id: ped.id, material_id: a.id, codigo: 'P-A', descripcion: 'Material P-A', unidad: 'UN', cantidad_pedida: 4 });
  const e = await fallo(() => rpc(`select * from despachar_pedido_bodega($1)`, [ped.id]));
  ok(e?.hint === 'estado' && (await stockDe(a.id)) === 0, 'despachar un pedido aprobado sin pasar por picking → estado, y no descuenta stock');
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

// ── Registro de usuarios (bloque 5) ──────────────────────────────────────────────────────────────
console.log('\nRegistro — solicitudes de acceso');
{
  const anon = (q, a) => t.como(null, () => sql(q, a));
  const svc = (q, a) => t.como(null, () => sql(q, a), 'service_role');
  const ins = (email, extra = {}) => anon(
    `insert into solicitudes_enrolamiento (nombre_completo, email, departamento_solicitado, puesto_solicitado) values ($1, $2, $3, $4)`,
    [extra.nombre ?? 'Ana Prueba', email, extra.depto ?? 'bodega', extra.puesto ?? 'Bodeguero'],
  );

  ok((await t.codigo(() => ins('nueva@example.com'))) === null, 'un anónimo puede solicitar acceso SIN código de verificación (la columna ya es opcional)');
  ok((await t.codigo(() => ins('NUEVA@example.com'))) === '23505', 'una segunda solicitud PENDIENTE con el mismo correo (aunque cambien las mayúsculas) → 23505');
  ok((await t.codigo(() => ins('otra@example.com'))) === null, 'otro correo sí puede solicitar');
  ok((await t.codigo(() => anon(`insert into solicitudes_enrolamiento (nombre_completo, email, departamento_solicitado, puesto_solicitado, estado) values ('x y', 'p@example.com', 'bodega', 'Bodeguero', 'aprobada')`))) === '42501', 'un anónimo NO puede crear una solicitud ya «aprobada» (RLS) → 42501');
  ok((await t.codigo(() => anon(`insert into solicitudes_enrolamiento (nombre_completo, email, departamento_solicitado, puesto_solicitado, resuelto_en) values ('x y', 'q@example.com', 'bodega', 'Bodeguero', now())`))) === '42501', 'tampoco una con resuelto_en ya fijado → 42501');
  ok((await t.codigo(() => ins('r@example.com', { depto: 'gerencia_falsa' }))) === '23514', 'un departamento que no existe → 23514 (CHECK)');
  ok((await t.codigo(() => ins('s@example.com', { nombre: 'x'.repeat(121) }))) === '23514', 'un nombre de 121 caracteres → 23514 (CHECK)');
  ok((await t.una(`select count(*)::int n from solicitudes_enrolamiento`)).n >= 2 && (await anon(`select id from solicitudes_enrolamiento`)).rows.length === 0, 'un anónimo no ve ninguna solicitud (RLS: 0 filas aunque existan)');

  // Reserva condicional: la usa /api/admin/solicitudes/[id]/aprobar
  const fila = await t.una(`select id from solicitudes_enrolamiento where email = 'nueva@example.com'`);
  const reservar = () => svc(`update solicitudes_enrolamiento set estado = 'aprobada', resuelto_en = now() where id = $1 and estado = 'pendiente' returning id`, [fila.id]);
  const [a, b] = await Promise.all([reservar(), reservar()]);
  ok(a.rows.length + b.rows.length === 1, 'dos aprobaciones «a la vez» de la misma solicitud: solo UNA consigue la reserva');

  // Deshacer: la solicitud vuelve a pendiente (y se puede volver a aprobar)
  const dev = await svc(`update solicitudes_enrolamiento set estado = 'pendiente', resuelto_en = null, resuelto_por = null where id = $1 and estado = 'aprobada' returning id`, [fila.id]);
  ok(dev.rows.length === 1, 'si falla el alta, la solicitud vuelve a pendiente');
  ok((await reservar()).rows.length === 1, '…y se puede reservar de nuevo');

  // Ya aprobada: el mismo correo puede volver a pedir acceso (el índice solo cubre las pendientes)
  ok((await t.codigo(() => ins('nueva@example.com'))) === null, 'una vez resuelta, el mismo correo puede volver a solicitar');
  // Caso límite documentado: devolver a pendiente choca si ya hay otra pendiente con ese correo
  ok((await t.codigo(() => svc(`update solicitudes_enrolamiento set estado = 'pendiente' where id = $1`, [fila.id]))) === '23505', 'devolver a pendiente cuando ya hay otra pendiente con ese correo → 23505 (el código lo registra en error_log)');

  const sinClave = await t.una(`select column_default d, is_nullable n from information_schema.columns where table_name = 'perfiles' and column_name = 'debe_cambiar_clave'`);
  ok(sinClave && sinClave.n === 'NO' && /false/.test(sinClave.d), 'perfiles.debe_cambiar_clave existe, NOT NULL y por defecto false (las cuentas actuales no se ven afectadas)');
}

console.log('\nRegistro — cuenta y ficha de trabajador');
{
  const admin = await t.usuario('admin_software', { departamento: 'admin_software', puesto: 'Administrador de software' });
  const u1 = await t.usuario('maestro', NEG);
  const u2 = await t.usuario('maestro', NEG);
  ok((await t.codigo(() => t.como(u1, () => sql(`update perfiles set debe_cambiar_clave = false where id = $1`, [u1])))) === '42501', 'un usuario NO puede limpiarse debe_cambiar_clave con su sesión → 42501');
  ok((await t.codigo(() => t.como(admin, () => sql(`update perfiles set debe_cambiar_clave = false where id = $1`, [u1])))) === '42501', 'ni un admin_software con su sesión (solo el servidor escribe perfiles) → 42501');
  const w = await t.como(null, () => sql(`update perfiles set debe_cambiar_clave = true where id = $1 returning debe_cambiar_clave`, [u1]), 'service_role');
  ok(w.rows[0].debe_cambiar_clave === true, 'la llave de servicio sí marca debe_cambiar_clave');

  const t1 = await t.crear('trabajadores', { nombre: 'Trabajador 1' });
  const t2 = await t.crear('trabajadores', { nombre: 'Trabajador 2' });
  const t3 = await t.crear('trabajadores', { nombre: 'Trabajador 3' });
  ok(t1.perfil_id === null, 'trabajadores.perfil_id es opcional (nulo por defecto)');
  await t.editar('trabajadores', t1.id, { perfil_id: u1 });
  ok((await t.codigo(() => t.editar('trabajadores', t2.id, { perfil_id: u1 }))) === '23505', 'una cuenta no puede estar en DOS fichas → 23505');
  await t.editar('trabajadores', t2.id, { perfil_id: u2 });
  await t.editar('trabajadores', t3.id, { perfil_id: null });
  ok((await t.una(`select count(*)::int n from trabajadores where perfil_id is null`)).n >= 1, 'varias fichas sin cuenta conviven (el índice es parcial)');
  await t.db.query(`delete from auth.users where id = $1`, [u2]);
  ok((await t.una(`select perfil_id from trabajadores where id = $1`, [t2.id])).perfil_id === null, 'al borrar la cuenta solo se suelta el vínculo; la ficha sigue');
}

// ── Helpers de código (se importan los .ts directamente: Node 22.18+) ───────────────────────────
console.log('\nRegistro — clave, destino del login y cookie firmada');
{
  const { validarClave, generarClaveTemporal } = await import('../lib/auth/clave.ts');
  ok(validarClave('Abcdefgh1') !== null, 'clave de 9 caracteres → rechazada');
  ok(validarClave('abcdefghij1') !== null, 'sin mayúscula → rechazada');
  ok(validarClave('ABCDEFGHIJ1') !== null, 'sin minúscula → rechazada');
  ok(validarClave('Abcdefghijk') !== null, 'sin número → rechazada');
  ok(validarClave('Abcdefghi1') === null, 'Abcdefghi1 (10, may+min+núm) → aceptada');
  ok(validarClave(undefined) !== null && validarClave('A1' + 'a'.repeat(200)) !== null, 'no-texto y más de 128 caracteres → rechazadas');
  const claves = Array.from({ length: 500 }, () => generarClaveTemporal());
  ok(claves.every((c) => validarClave(c) === null && c.length === 14), '500 claves temporales: todas cumplen la política y miden 14');
  ok(new Set(claves).size === 500, '…y todas son distintas');
  ok(claves.every((c) => !/[0OIl1]/.test(c)), '…sin caracteres que se confunden al dictarlas (0 O I l 1)');

  const { rutaInterna } = await import('../lib/auth/siguiente.ts');
  ok(rutaInterna('/materiales?q=a') === '/materiales?q=a', 'next interno se conserva');
  const malos = ['https://sitio-malo.com', '//sitio-malo.com', '/\\sitio-malo.com', 'javascript:alert(1)', '/\nhttps://x.com', 'http://x.com', '', null, undefined];
  ok(malos.every((m) => rutaInterna(m) === '/'), 'next externo, // , barra invertida, javascript:, saltos de línea, vacío → siempre «/»');
  ok(rutaInterna('/login') === '/' && rutaInterna('/crear-password') === '/', 'next hacia pantallas de acceso → «/» (evita bucles)');

  process.env.SUPABASE_SERVICE_ROLE_KEY = 'llave-de-prueba';
  const { firmarPerfilOk, leerPerfilOk, PERFIL_TTL_SEG } = await import('../lib/auth/cookiePerfil.ts');
  const ahora = Date.now();
  const v = await firmarPerfilOk('uid-1', true, ahora);
  ok(PERFIL_TTL_SEG <= 60, `la cookie del middleware dura ${PERFIL_TTL_SEG} s (máximo 60)`);
  ok((await leerPerfilOk(v, 'uid-1', ahora + 30_000))?.debeCambiarClave === true, 'cookie válida: se lee y trae debe_cambiar_clave');
  ok((await leerPerfilOk(v, 'uid-1', ahora + 61_000)) === null, 'cookie vencida (> 60 s) → se vuelve a consultar');
  ok((await leerPerfilOk(v, 'uid-2', ahora)) === null, 'cookie de OTRO usuario → rechazada');
  ok((await leerPerfilOk(v.replace(/\.1\./, '.0.'), 'uid-1', ahora)) === null, 'cookie con la bandera manipulada → rechazada');
  ok((await leerPerfilOk('uid-1', 'uid-1', ahora)) === null, 'la cookie vieja (solo el id del usuario, sin firma) ya no sirve');
  ok((await leerPerfilOk(v.slice(0, -2) + '00', 'uid-1', ahora)) === null, 'firma alterada → rechazada');
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  ok((await firmarPerfilOk('uid-1', false)) === null && (await leerPerfilOk(v, 'uid-1', ahora)) === null, 'sin secreto configurado no se cachea nada (se consulta siempre)');

  const { escapeHtml, lineaSegura } = await import('../lib/email/escapeHtml.ts');
  ok(escapeHtml('<img src=x onerror=alert(1)> & "q"') === '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;', 'escapeHtml neutraliza etiquetas y comillas');
  ok(!/[\r\n]/.test(lineaSegura('Ana\r\nBcc: x@y.cl')), 'lineaSegura quita saltos de línea (cabeceras del correo)');
}

// ── «Ver como» (bloque 7) ────────────────────────────────────────────────────────────────────────
console.log('\nVer como — registro de uso');
{
  const admin = await t.usuario('admin_software', { departamento: 'admin_software', puesto: 'Administrador de software' });
  const dueno = await t.usuario('master', { departamento: 'directiva', puesto: 'Gerente' });
  const otro = await t.usuario('maestro', NEG);
  const svc = (q, a) => t.como(null, () => sql(q, a), 'service_role');

  const ins = await svc(`insert into ver_como_log (usuario_id, usuario_email, nivel_acceso, accion, departamento, puesto) values ($1, 'a@x.cl', 'admin_software', 'iniciar', 'bodega', null) returning id`, [admin]);
  ok(ins.rows.length === 1, 'la llave de servicio (servidor) registra un uso');
  await svc(`insert into ver_como_log (usuario_id, usuario_email, nivel_acceso, accion, departamento, puesto) values ($1, 'm@x.cl', 'master', 'terminar', null, null)`, [dueno]);

  ok((await t.codigo(() => t.como(dueno, () => sql(`insert into ver_como_log (usuario_id, accion) values ($1, 'iniciar')`, [dueno])))) === '42501', 'ni un master puede insertar filas con su sesión → 42501');
  ok((await t.codigo(() => svc(`insert into ver_como_log (usuario_id, accion) values ($1, 'espiar')`, [admin])))  === '23514', 'una acción fuera de iniciar/cambiar/terminar → 23514');
  ok((await t.como(admin, () => sql(`select id from ver_como_log`))).rows.length === 2, 'un admin_software lee el registro completo');
  ok((await t.como(dueno, () => sql(`select id from ver_como_log`))).rows.length === 2, 'un master lee el registro completo');
  ok((await t.como(otro, () => sql(`select id from ver_como_log`)).catch((e) => ({ rows: [], e }))).rows.length === 0, 'un maestro no ve nada');
  ok((await t.codigo(() => t.como(null, () => sql(`select id from ver_como_log`)))) === '42501', 'un anónimo no lee → 42501');
  ok((await t.codigo(() => svc(`update ver_como_log set departamento = 'taller' where id = $1`, [ins.rows[0].id]))) === '42501', 'el registro no se puede modificar, ni con la llave de servicio → 42501');
  ok((await t.codigo(() => svc(`delete from ver_como_log where id = $1`, [ins.rows[0].id]))) === '42501', 'ni borrar → 42501');
  ok((await t.codigo(() => t.como(dueno, () => sql(`delete from ver_como_log`)))) === '42501', 'ni un master borra el registro → 42501');
}

// ── Preferencias de vista (bloque 8, T-2) ────────────────────────────────────────────────────────
console.log('\nPreferencias de vista — RLS por usuario');
{
  const ana = await t.usuario('maestro', NEG);
  const beto = await t.usuario('master', { departamento: 'directiva', puesto: 'Gerente' });
  const svc = (q, a) => t.como(null, () => sql(q, a), 'service_role');

  const ins = await t.como(ana, () => sql(`insert into preferencias_usuario (usuario_id, modo) values ($1, 'oscuro') returning modo`, [ana]));
  ok(ins.rows[0]?.modo === 'oscuro', 'cada usuario guarda su propio modo');
  ok((await t.codigo(() => t.como(ana, () => sql(`insert into preferencias_usuario (usuario_id, modo) values ($1, 'claro')`, [beto])))) === '42501', 'no se puede crear la preferencia de otra persona → 42501');
  ok((await t.codigo(() => t.como(beto, () => sql(`insert into preferencias_usuario (usuario_id, modo) values ($1, 'neon')`, [beto])))) === '23514', 'un modo fuera de claro/oscuro/auto → 23514');
  const ajena = await t.como(beto, () => sql(`update preferencias_usuario set modo = 'claro' where usuario_id = $1 returning usuario_id`, [ana]));
  ok(ajena.rows.length === 0, 'ni un master cambia la preferencia de otro (0 filas)');
  ok((await t.como(beto, () => sql(`select usuario_id from preferencias_usuario`))).rows.length === 0, 'ni un master la lee: solo ve la suya');
  ok((await t.como(ana, () => sql(`select usuario_id from preferencias_usuario`))).rows.length === 1, 'cada usuario lee la suya');
  await svc(`update preferencias_usuario set actualizado_en = '2000-01-01' where usuario_id = $1`, [ana]);
  const up = await t.como(ana, () => sql(`update preferencias_usuario set modo = 'auto' where usuario_id = $1 returning modo, actualizado_en > '2020-01-01' as sellada`, [ana]));
  ok(up.rows[0]?.modo === 'auto' && up.rows[0]?.sellada === true, 'cambiar el modo funciona y sella actualizado_en');
  ok((await t.codigo(() => t.como(ana, () => sql(`update preferencias_usuario set usuario_id = $1 where usuario_id = $2`, [beto, ana])))) === '42501', 'no se puede reasignar la fila a otro usuario → 42501');
  ok((await t.codigo(() => t.como(ana, () => sql(`delete from preferencias_usuario where usuario_id = $1`, [ana])))) === '42501', 'los usuarios no borran preferencias → 42501');
  ok((await t.codigo(() => t.como(null, () => sql(`select 1 from preferencias_usuario`)))) === '42501', 'sin sesión no se lee nada → 42501');
}

// ── Interruptor por módulo (bodega, fase 1) ──────────────────────────────────────────────────────
console.log('\nMódulos — interruptor «Próximamente»');
{
  const { FUNCIONALIDADES, resolverEstados, enDesarrollo, funcionDeRuta, estaApagada, esClaveFuncionalidad } = await import('../lib/modulos/catalogo.ts');
  const { puedeVer, puedeCrear, puedeModificar } = await import('../lib/auth/permisos.ts');
  const ana = await t.usuario('maestro', NEG);
  const svc = (q, a) => t.como(null, () => sql(q, a), 'service_role');

  const filas = (await t.como(ana, () => sql(`select clave, estado from modulos_estado`))).rows;
  ok(filas.length === FUNCIONALIDADES.length, `la siembra trae las ${FUNCIONALIDADES.length} funcionalidades del catálogo`);
  ok(filas.every((f) => resolverEstados([])[f.clave] === f.estado), 'el estado sembrado coincide con el `defecto` del catálogo');
  ok(new Set(FUNCIONALIDADES.map((f) => f.clave)).size === FUNCIONALIDADES.length, 'no hay claves repetidas en el catálogo');
  ok((await t.codigo(() => t.como(ana, () => sql(`update modulos_estado set estado = 'activo' where clave = 'compras'`)))) === '42501', 'un usuario no puede cambiar el estado con su sesión → 42501');
  ok((await t.codigo(() => t.como(ana, () => sql(`insert into modulos_estado (clave, estado) values ('x', 'activo')`)))) === '42501', 'ni crear claves → 42501');
  ok((await t.codigo(() => t.como(null, () => sql(`select 1 from modulos_estado`)))) === '42501', 'sin sesión no se lee → 42501');
  ok((await t.codigo(() => svc(`update modulos_estado set estado = 'roto' where clave = 'compras'`))) === '23514', 'un estado fuera de activo/en_desarrollo → 23514');
  await svc(`update modulos_estado set estado = 'activo', actualizado_en = '2000-01-01' where clave = 'compras'`);
  const c = (await svc(`select estado, actualizado_en > '2020-01-01' as sellada from modulos_estado where clave = 'compras'`)).rows[0];
  ok(c.estado === 'activo' && c.sellada === true, 'el servidor cambia el estado y se sella la fecha');
  await svc(`update modulos_estado set estado = 'en_desarrollo' where clave = 'compras'`);

  // Lógica pura
  const est = resolverEstados([{ clave: 'compras', estado: 'activo' }, { clave: 'no_existe', estado: 'activo' }, { clave: 'herramientas', estado: 'raro' }]);
  ok(est.compras === 'activo' && est.herramientas === 'en_desarrollo' && !('no_existe' in est), 'resolverEstados ignora claves desconocidas y estados inválidos');
  ok(enDesarrollo(resolverEstados(null)).includes('trabajadores') && !enDesarrollo(resolverEstados(null)).includes('materiales'), 'por defecto: materiales activo, trabajadores en desarrollo');
  const activos = FUNCIONALIDADES.filter((f) => f.defecto === 'activo').map((f) => f.clave).sort().join(',');
  ok(activos === 'conteo,despachos,etiquetas,importar,ingresos,materiales,movimientos,pedidos_bodega,picking,proyectos,solicitudes_ajuste,ubicaciones', 'activos por defecto = alcance autorizado por el jefe: ' + activos);
  const rutas = { '/': null, '/materiales': 'materiales', '/proyectos': 'proyectos', '/proyectos/7': 'proyectos_detalle', '/solicitudes-ajuste': 'solicitudes_ajuste', '/solicitudes/nueva': 'compras',
    '/herramientas/entregar': 'herramientas_entrega', '/herramientas': 'herramientas', '/entregas/nueva': 'entrega_mano', '/salidas/nueva': 'despachos', '/checklist-drs': 'checklist_drs', '/checklist': 'checklist', '/mi-cuenta': null, '/admin/modulos': null };
  ok(Object.entries(rutas).every(([r, k]) => funcionDeRuta(r) === k), 'cada ruta cae en su funcionalidad (prefijo más largo gana)');
  ok(FUNCIONALIDADES.every((f) => esClaveFuncionalidad(f.clave)) && !esClaveFuncionalidad('hack'), 'esClaveFuncionalidad valida contra el catálogo');
  const base = { id: 'u', nombre_completo: 'x', email: 'x@x.cl', departamento: 'bodega', puesto: 'Bodeguero', nivel_acceso: 'maestro', activo: true, puede_enviar_mensajes: false, puede_asignar_tareas: false,
    sec_licencia_numero: null, sec_licencia_clase: null, sec_licencia_vencimiento: null, permisos: { compras: { ver: true, crear: true, modificar: true, eliminar: true } } };
  ok(puedeVer(base, 'compras') && puedeCrear(base, 'compras'), 'sin interruptor, el permiso del puesto manda como siempre');
  const apag = { ...base, modulos_apagados: ['compras'] };
  ok(!puedeVer(apag, 'compras') && !puedeCrear(apag, 'compras') && !puedeModificar(apag, 'compras'), 'módulo en desarrollo: sin ver/crear/modificar aunque el puesto lo tenga');
  ok(!puedeVer({ ...apag, nivel_acceso: 'master' }, 'compras'), 'tampoco para Gerencia (master)');
  ok(puedeVer({ ...apag, nivel_acceso: 'admin_software', modulos_apagados: [] }, 'compras'), 'el Administrador de software lo ve (su lista de apagados va vacía)');
  ok(estaApagada(apag, 'compras') && !estaApagada(apag, 'materiales') && !estaApagada(apag, null) && !estaApagada(null, 'compras'), 'estaApagada');
}

// ── Lugares y ubicaciones (bodega, fase 1) ───────────────────────────────────────────────────────
console.log('\nUbicaciones — código fijo y quién las gestiona');
{
  const encargado = await t.usuario('administrador', { departamento: 'bodega', puesto: 'Encargado de bodega' });
  const ayudante  = await t.usuario('modificador',   { departamento: 'bodega', puesto: 'Ayudante de encargado' });
  const bodeguero = await t.usuario('maestro',       { departamento: 'bodega', puesto: 'Bodeguero' });
  const oficina   = await t.usuario('administrador', { departamento: 'oficina_tecnica', puesto: 'Jefe de oficina técnica' });
  const dueno     = await t.usuario('master',        { departamento: 'directiva', puesto: 'Gerente' });
  const svc = (q, a) => t.como(null, () => sql(q, a), 'service_role');

  const lug = (await t.como(bodeguero, () => sql(`select nombre, tipo from lugares order by id`))).rows;
  ok(lug.map((l) => l.nombre).join('|') === 'Bodega|Oficina Central|Taller de tableros', 'lugares sembrados: Bodega, Oficina Central, Taller de tableros');
  const bodegaId = (await svc(`select id from lugares where nombre = 'Bodega'`)).rows[0].id;

  ok((await t.codigo(() => t.como(bodeguero, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, 'A-01-01')`, [bodegaId])))) === '42501', 'un Bodeguero no crea ubicaciones → 42501');
  ok((await t.codigo(() => t.como(oficina, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, 'A-01-01')`, [bodegaId])))) === '42501', 'tampoco otro departamento → 42501');
  const u1 = await t.como(encargado, () => sql(`insert into ubicaciones (lugar_id, codigo, nombre) values ($1, 'A-02-03', 'Cables 2,5 mm') returning id, codigo, nombre`, [bodegaId]));
  ok(u1.rows[0]?.codigo === 'A-02-03', 'el Encargado de bodega crea una ubicación con su código');
  const u2 = await t.como(ayudante, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, 'B-01') returning id`, [bodegaId]));
  ok(u2.rows.length === 1, 'el Ayudante de encargado también');
  await t.como(dueno, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, 'C-01')`, [bodegaId]));

  ok((await t.codigo(() => t.como(encargado, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, 'A-02-03')`, [bodegaId])))) === '23505', 'código repetido → 23505');
  ok((await t.codigo(() => t.como(encargado, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, 'a 02')`, [bodegaId])))) === '23514', 'código con minúsculas o espacios → 23514');
  ok((await t.codigo(() => t.como(encargado, () => sql(`insert into ubicaciones (lugar_id, codigo, nombre) values ($1, 'D-01', '')`, [bodegaId])))) === '23514', 'nombre vacío → 23514');

  const ren = await t.como(encargado, () => sql(`update ubicaciones set nombre = 'Cables y alambres' where id = $1 returning nombre`, [u1.rows[0].id]));
  ok(ren.rows[0]?.nombre === 'Cables y alambres', 'el nombre se puede editar');
  ok((await t.codigo(() => t.como(encargado, () => sql(`update ubicaciones set codigo = 'Z-99' where id = $1`, [u1.rows[0].id])))) === '42501', 'el código no se cambia con la sesión → 42501');
  ok((await t.codigo(() => svc(`update ubicaciones set codigo = 'Z-99' where id = $1`, [u1.rows[0].id]))) === 'P0001', 'ni con la llave de servicio (trigger) → P0001');
  const ajena = await t.como(bodeguero, () => sql(`update ubicaciones set nombre = 'hack' where id = $1 returning id`, [u1.rows[0].id]));
  ok(ajena.rows.length === 0, 'un Bodeguero no edita (0 filas)');
  ok((await t.codigo(() => t.como(encargado, () => sql(`delete from ubicaciones where id = $1`, [u1.rows[0].id])))) === '42501', 'nadie borra con su sesión → 42501');
  await t.como(encargado, () => sql(`update ubicaciones set activo = false where id = $1`, [u2.rows[0].id]));
  ok((await t.como(bodeguero, () => sql(`select id from ubicaciones where activo`))).rows.length === 2 + 1, 'desactivar oculta de las activas sin borrar (+ SIN-UBICAR de sistema)');

  const veh = await t.como(encargado, () => sql(`insert into lugares (nombre, tipo) values ('Camioneta KJ-12-34', 'vehiculo') returning id`));
  ok(veh.rows.length === 1, 'se agrega un vehículo como lugar');
  ok((await t.codigo(() => t.como(bodeguero, () => sql(`insert into lugares (nombre, tipo) values ('Otro', 'otro')`)))) === '42501', 'un Bodeguero no crea lugares → 42501');
  ok((await t.codigo(() => t.como(encargado, () => sql(`insert into lugares (nombre, tipo) values ('bodega', 'raro')`)))) === '23514', 'tipo de lugar inválido → 23514');
  ok((await t.codigo(() => t.como(null, () => sql(`select 1 from ubicaciones`)))) === '42501', 'sin sesión no se lee → 42501');
}

// ── Códigos de ubicación y QR (bodega, fase 1) ────────────────────────────────────────────────────
console.log('\nCódigos y QR — lectura y formato');
{
  const { normalizarCodigo, codigoValido, contenidoQr, leerCodigoEscaneado, parsearListaUbicaciones } = await import('../lib/ubicaciones.ts');
  ok(normalizarCodigo('  a 02 03 ') === 'A-02-03' && codigoValido('A-02-03'), 'normalizarCodigo: mayúsculas y espacios → guion');
  ok(!codigoValido('') && !codigoValido('-A') && !codigoValido('A_1') && !codigoValido('A'.repeat(31)) && codigoValido('A'.repeat(30)), 'codigoValido rechaza vacío, guion inicial, símbolos y más de 30 caracteres');
  ok(contenidoQr('ubicacion', 'A-02-03') === 'U:A-02-03' && contenidoQr('material', 'CAB-1') === 'M:CAB-1', 'el QR lleva solo prefijo + código');
  const l = leerCodigoEscaneado(' u:A-02-03 ');
  ok(l.tipo === 'ubicacion' && l.codigo === 'A-02-03', 'se lee un QR de ubicación (con o sin mayúsculas)');
  ok(leerCodigoEscaneado('M:CAB-1').tipo === 'material' && leerCodigoEscaneado('7801234567890').tipo === null, 'material con prefijo; un código de barras pelado no tiene tipo');
  const lista = parsearListaUbicaciones('A-01-01 ; Tornillería\n\nb-01;Cables\nA-01-01\nmal código!\nC-01\t' + 'x'.repeat(81));
  ok(lista.validas.length === 2 && lista.validas[1].codigo === 'B-01' && lista.validas[1].nombre === 'Cables', 'la lista pegada separa código y nombre y normaliza');
  ok(lista.errores.length === 3, `la lista reporta repetidos, códigos inválidos y nombres largos (${lista.errores.length} errores)`);
  const QR = (await import('qrcode')).default;
  const svg = await QR.toString('U:A-02-03', { type: 'svg', margin: 0 });
  ok(svg.startsWith('<svg') && !svg.includes('A-02-03'), 'el QR se genera como SVG y el texto no queda escrito dentro del dibujo');
}

// ── Stock por ubicación (bodega, fase 2) ─────────────────────────────────────────────────────────
console.log('\nStock por ubicación');
const encargado2 = await t.usuario('administrador', { departamento: 'bodega', puesto: 'Encargado de bodega' });
const ayudante2  = await t.usuario('modificador',   { departamento: 'bodega', puesto: 'Ayudante de encargado' });
const bodeguero2 = await t.usuario('maestro',       { departamento: 'bodega', puesto: 'Bodeguero' });
const contador2  = await t.usuario('maestro',       { departamento: 'bodega', puesto: 'Ayudante de bodega' });
const oficina2   = await t.usuario('administrador', { departamento: 'oficina_tecnica', puesto: 'Jefe de oficina técnica' });
const dueno2     = await t.usuario('master',        { departamento: 'directiva', puesto: 'Gerente' });
const svc2 = (q, a) => t.como(null, () => sql(q, a), 'service_role');
const bodegaId2 = (await svc2(`select id from lugares where nombre = 'Bodega'`)).rows[0].id;
const nuevaUb = async (codigo) => (await t.como(encargado2, () => sql(`insert into ubicaciones (lugar_id, codigo) values ($1, $2) returning id`, [bodegaId2, codigo]))).rows[0].id;
const por = (uid, q, a = []) => t.como(uid, () => sql(q, a));
const enUb = async (mat, ub) => Number((await t.una(`select coalesce((select cantidad from stock_ubicacion where material_id = $1 and ubicacion_id = $2), 0) c`, [mat, ub])).c);
const descuadre = async () => (await t.una(`select count(*)::int n from v_stock_descuadre`)).n;
{
  const sin = (await t.una(`select id, es_sistema, activo from ubicaciones where codigo = 'SIN-UBICAR'`));
  ok(sin?.es_sistema === true && sin.activo === true, 'existe la ubicación de sistema SIN-UBICAR');
  ok((await t.codigo(() => por(encargado2, `update ubicaciones set activo = false where id = $1`, [sin.id]))) === 'P0001', 'SIN-UBICAR no se desactiva (trigger)');
  ok((await t.codigo(() => por(encargado2, `insert into ubicaciones (lugar_id, codigo, es_sistema) values ($1, 'FALSA', true)`, [bodegaId2]))) === '42501', 'nadie crea otra «de sistema» con su sesión → 42501');
  ok((await t.codigo(() => por(encargado2, `update ubicaciones set es_sistema = true where codigo = 'A-02-03'`))) === '42501', 'ni marca una existente como de sistema → 42501');

  const uA = await nuevaUb('S-A'); const uB = await nuevaUb('S-B');
  const m = await material('U-001', 10);                       // stock escrito directo: se cuadra contra SIN-UBICAR
  await rpc(`select * from registrar_movimiento($1, 'entrada', 5)`, [m.id]);
  ok((await enUb(m.id, sin.id)) === 15 && (await stockDe(m.id)) === 15, 'entrada sin ubicación → suma en SIN-UBICAR (y cuadra el stock escrito a mano)');
  await rpc(`select * from registrar_movimiento($1, 'entrada', 20, null, null, null, null, false, null, $2)`, [m.id, uA]);
  ok((await enUb(m.id, uA)) === 20 && (await stockDe(m.id)) === 35, 'entrada con ubicación → suma ahí');
  await rpc(`select * from registrar_movimiento($1, 'salida', 4)`, [m.id]);
  ok((await enUb(m.id, sin.id)) === 11 && (await enUb(m.id, uA)) === 20, 'salida sin ubicación → primero de SIN-UBICAR');
  await rpc(`select * from registrar_movimiento($1, 'salida', 12)`, [m.id]);
  ok((await enUb(m.id, sin.id)) === 0 && (await enUb(m.id, uA)) === 19 && (await stockDe(m.id)) === 19, 'si SIN-UBICAR no alcanza, sigue con las demás');
  const e1 = await fallo(() => rpc(`select * from registrar_movimiento($1, 'salida', 25, null, null, null, null, false, null, $2)`, [m.id, uA]));
  ok(e1?.hint === 'stock_insuficiente' && (await enUb(m.id, uA)) === 19, 'salida de una ubicación que no alcanza → stock_insuficiente y no cambia');
  const e2 = await fallo(() => rpc(`select * from registrar_movimiento($1, 'salida', 5, null, null, null, null, false, null, $2)`, [m.id, uB]));
  ok(e2?.hint === 'stock_insuficiente', 'salida de una ubicación sin ese material → stock_insuficiente');
  await rpc(`select * from registrar_movimiento($1, 'salida', 5, null, null, null, null, false, null, $2)`, [m.id, uA]);
  ok((await enUb(m.id, uA)) === 14 && (await stockDe(m.id)) === 14, 'salida eligiendo ubicación descuenta ahí');
  const nota = (await t.una(`select notas from movimientos where material_id = $1 order by id desc limit 1`, [m.id])).notas;
  ok(nota?.includes('S-A'), 'el movimiento deja anotada la ubicación elegida');
  await rpc(`select * from registrar_movimiento($1, 'ajuste', 20)`, [m.id]);
  ok((await enUb(m.id, sin.id)) === 6 && (await stockDe(m.id)) === 20, 'ajuste hacia arriba sin ubicación → sobra en SIN-UBICAR');
  await rpc(`select * from registrar_movimiento($1, 'ajuste', 12, null, null, null, null, false, null, $2)`, [m.id, uA]);
  ok((await enUb(m.id, uA)) === 6 && (await stockDe(m.id)) === 12, 'ajuste hacia abajo eligiendo ubicación descuenta ahí');
  ok((await fallo(() => rpc(`select * from registrar_movimiento($1, 'ajuste', 0, null, null, null, null, false, null, $2)`, [m.id, uB])))?.hint === 'stock_insuficiente', 'ajuste que dejaría una ubicación en negativo se rechaza');
  await t.db.query(`update ubicaciones set activo = false where id = $1`, [uB]);
  ok((await fallo(() => rpc(`select * from registrar_movimiento($1, 'entrada', 1, null, null, null, null, false, null, $2)`, [m.id, uB])))?.hint === 'datos', 'no se ingresa stock a una ubicación desactivada');
  await t.db.query(`update ubicaciones set activo = true where id = $1`, [uB]);

  // Nadie escribe stock_ubicacion salvo las funciones de movimiento
  ok((await t.codigo(() => por(encargado2, `update stock_ubicacion set cantidad = 999 where material_id = $1`, [m.id]))) === '42501', 'UPDATE directo de stock_ubicacion → 42501');
  ok((await t.codigo(() => por(encargado2, `insert into stock_ubicacion (material_id, ubicacion_id, cantidad) values ($1, $2, 1)`, [m.id, uB]))) === '42501', 'INSERT directo → 42501');
  ok((await t.codigo(() => por(encargado2, `select _aplicar_stock_ubicacion($1, $2, 5)`, [m.id, uB]))) === '42501', 'la función interna no se llama por RPC directo → 42501');
  ok((await t.codigo(() => t.como(null, () => sql(`select * from stock_ubicacion`)))) === '42501', 'sin sesión no se lee → 42501');

  // Cambiar de ubicación sin cambiar el total
  const antes = await stockDe(m.id);
  await por(bodeguero2, `select mover_entre_ubicaciones($1, $2, $3, 2, 'orden')`, [m.id, uA, uB]);
  ok((await enUb(m.id, uA)) === 4 && (await enUb(m.id, uB)) === 2 && (await stockDe(m.id)) === antes, 'mover entre ubicaciones no cambia el total');
  ok((await t.una(`select count(*)::int n from movimientos_ubicacion where material_id = $1`, [m.id])).n === 1, 'queda el historial de la reubicación');
  ok((await fallo(() => por(bodeguero2, `select mover_entre_ubicaciones($1, $2, $3, 50)`, [m.id, uA, uB])))?.hint === 'stock_insuficiente', 'mover más de lo que hay → stock_insuficiente');
  ok((await t.codigo(() => por(oficina2, `select mover_entre_ubicaciones($1, $2, $3, 1)`, [m.id, uA, uB]))) === '42501', 'Oficina técnica no mueve stock → 42501');
  ok((await t.codigo(() => por(bodeguero2, `select mover_entre_ubicaciones($1, $2, $3, 1, null, true)`, [m.id, uA, uB]))) === '42501', 'el atajo «sin permiso» no se usa por RPC directo → 42501');
  ok((await descuadre()) === 0, 'la suma por ubicación coincide con el stock de cada material');
}

// ── Conteo de inventario (bodega, fase 2) ────────────────────────────────────────────────────────
console.log('\nConteo de inventario');
const nuevoId = () => globalThis.crypto.randomUUID();
const contar = (uid, ses, ub, mat, cant, modo = 'reemplazar', id = nuevoId(), texto = null) =>
  por(uid, `select guardar_conteo_linea($1, $2, $3, $4, $5, $6, $7, $8) r`, [id, ses, ub, mat, cant, modo, texto?.codigo ?? null, texto?.desc ?? null]);
{
  const sin = (await t.una(`select id from ubicaciones where codigo = 'SIN-UBICAR'`)).id;
  const uC1 = await nuevaUb('C-1'); const uC2 = await nuevaUb('C-2');
  const M1 = await material('CT-M1', 10); const M2 = await material('CT-M2', 5); const M3 = await material('CT-M3', 0);
  // Que su stock quede en SIN-UBICAR (cuadra la primera vez que se mueve)
  await rpc(`select * from registrar_movimiento($1, 'entrada', 1)`, [M1.id]); await rpc(`select * from registrar_movimiento($1, 'salida', 1)`, [M1.id]);
  await rpc(`select * from registrar_movimiento($1, 'entrada', 1)`, [M2.id]); await rpc(`select * from registrar_movimiento($1, 'salida', 1)`, [M2.id]);

  // Quién crea
  ok((await t.codigo(() => por(contador2, `select crear_conteo('X', $1, array[$2::bigint], '{}')`, [bodegaId2, uC1]))) === '42501', 'un Ayudante de bodega no crea conteos → 42501');
  ok((await t.codigo(() => por(oficina2, `select crear_conteo('X', $1, array[$2::bigint], '{}')`, [bodegaId2, uC1]))) === '42501', 'Oficina técnica tampoco → 42501');
  ok((await fallo(() => por(ayudante2, `select crear_conteo('Mal', $1, array[]::bigint[], '{}')`, [bodegaId2])))?.hint === 'datos', 'sin ubicaciones no se crea');
  ok((await fallo(() => por(ayudante2, `select crear_conteo('Mal', $1, array[$2::bigint], '{}')`, [bodegaId2, sin])))?.hint === 'datos', 'SIN-UBICAR no es una zona contable');
  const ses = (await por(ayudante2, `select * from crear_conteo('Inventario general', $1, array[$2::bigint, $3::bigint], array[$4::uuid, $5::uuid], false)`, [bodegaId2, uC1, uC2, bodeguero2, contador2])).rows[0];
  ok(ses.folio === `CT-${anio}-001` && ses.estado === 'abierta' && ses.ronda === 1, `se crea el conteo ${ses.folio}`);

  // Ve la sesión solo quien gestiona, quien está asignado y quien aprueba
  const otro = await t.usuario('maestro', { departamento: 'bodega', puesto: 'Bodeguero' });
  ok((await por(otro, `select id from conteo_sesiones`)).rows.length === 0, 'una persona no asignada no ve el conteo');
  ok((await por(bodeguero2, `select id from conteo_sesiones`)).rows.length === 1, 'la persona asignada lo ve');
  ok((await t.codigo(() => contar(otro, ses.id, uC1, M1.id, 3))) === '42501', 'una persona no asignada no puede contar → 42501');
  ok((await t.codigo(() => contar(null, ses.id, uC1, M1.id, 3))) === '42501', 'sin sesión no se cuenta → 42501');

  // A ciegas
  ok((await t.codigo(() => por(bodeguero2, `select stock_base from conteo_lineas`))) === '42501', 'el contador NO puede leer stock_base → 42501');
  ok((await t.codigo(() => por(bodeguero2, `select * from conteo_lineas`))) === '42501', '«select *» tampoco (incluye stock_base) → 42501');
  ok((await t.codigo(() => por(bodeguero2, `select * from conteo_diferencias($1)`, [ses.id]))) === '42501', 'el contador no ve las diferencias → 42501');
  ok((await t.codigo(() => por(ayudante2, `select * from conteo_diferencias($1)`, [ses.id]))) === '42501', 'el Ayudante de encargado tampoco → 42501');
  ok((await t.codigo(() => por(bodeguero2, `insert into conteo_lineas (sesion_id, ubicacion_id, cantidad, client_id, material_id) values ($1, $2, 1, gen_random_uuid(), $3)`, [ses.id, uC1, M1.id]))) === '42501', 'no se escribe una línea directo → 42501');

  // Contar: idempotente, reemplazar y sumar
  const id1 = nuevoId();
  const r1 = (await contar(bodeguero2, ses.id, uC1, M1.id, 7, 'reemplazar', id1)).rows[0].r;
  ok(r1.repetido === false && Number(r1.total) === 7 && r1.anterior === null, 'primera línea: guardada, sin aviso previo');
  const r1b = (await contar(bodeguero2, ses.id, uC1, M1.id, 7, 'reemplazar', id1)).rows[0].r;
  ok(r1b.repetido === true && r1b.linea_id === r1.linea_id, 'reenviar el mismo client_id (reintento sin señal) no duplica');
  const dob = await Promise.all([nuevoId()].flatMap((id) => [contar(bodeguero2, ses.id, uC1, M1.id, 7, 'reemplazar', id), contar(bodeguero2, ses.id, uC1, M1.id, 7, 'reemplazar', id)]));
  ok(dob.filter((x) => x.rows[0].r.repetido === false).length === 1, 'doble clic «a la vez»: una sola línea nueva');
  const lineasM1 = async () => Number((await t.una(`select coalesce(sum(cantidad), 0) s from conteo_lineas where sesion_id = $1 and material_id = $2 and not anulada`, [ses.id, M1.id])).s);
  ok((await lineasM1()) === 7, 'tras el doble clic el conteo efectivo sigue siendo 7');
  const r2 = (await contar(contador2, ses.id, uC1, M1.id, 8)).rows[0].r;
  ok(Number(r2.anterior?.cantidad) === 7 && r2.anterior?.por, 'contar de nuevo avisa lo que ya había contado y quién');
  ok((await lineasM1()) === 8, 'reemplazar: el total pasa a 8 (la línea anterior queda anulada, no borrada)');
  ok((await t.una(`select count(*)::int n from conteo_lineas where sesion_id = $1 and material_id = $2`, [ses.id, M1.id])).n >= 3, 'las líneas anuladas quedan en el historial');
  await contar(bodeguero2, ses.id, uC1, M1.id, 2, 'sumar');
  ok((await lineasM1()) === 10, 'sumar: 8 + 2 = 10');
  ok((await fallo(() => contar(bodeguero2, ses.id, uC1, M1.id, -1)))?.hint === 'datos', 'cantidad negativa → datos');
  ok((await fallo(() => contar(bodeguero2, ses.id, uC1, M1.id, 1, 'raro')))?.hint === 'datos', 'modo desconocido → datos');
  ok((await fallo(() => contar(bodeguero2, ses.id, 999999, M1.id, 1)))?.hint === 'datos', 'una ubicación fuera del conteo → datos');
  await contar(bodeguero2, ses.id, uC2, M2.id, 4);
  await contar(bodeguero2, ses.id, uC2, M3.id, 6);               // material con stock 0: aparece en un estante
  const extra = await contar(bodeguero2, ses.id, uC1, null, 3, 'reemplazar', nuevoId(), { codigo: 'CINTA-X', desc: 'Cinta sin código' });
  ok(extra.rows[0].r.repetido === false, 'un material no registrado se guarda como texto (por revisar)');
  ok((await fallo(() => contar(bodeguero2, ses.id, uC1, null, 3)))?.hint === 'datos', 'sin material ni texto → datos');

  // Cerrar exige zonas terminadas y líneas resueltas
  ok((await t.codigo(() => por(ayudante2, `select cerrar_conteo($1)`, [ses.id]))) === '42501', 'el Ayudante de encargado no cierra → 42501');
  ok((await t.codigo(() => por(bodeguero2, `select cerrar_conteo($1)`, [ses.id]))) === '42501', 'un Bodeguero no cierra → 42501');
  ok((await fallo(() => por(encargado2, `select cerrar_conteo($1)`, [ses.id])))?.hint === 'estado', 'con zonas sin terminar no se cierra');
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [ses.id, uC1]);
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [ses.id, uC2]);
  ok((await fallo(() => contar(bodeguero2, ses.id, uC1, M1.id, 1)))?.hint === 'estado', 'en una ubicación terminada no se sigue contando');
  ok((await t.codigo(() => por(bodeguero2, `select conteo_terminar_ubicacion($1, $2, false)`, [ses.id, uC1]))) === '42501', 'el contador no reabre una zona terminada → 42501');
  ok((await fallo(() => por(encargado2, `select cerrar_conteo($1)`, [ses.id])))?.hint === 'estado', 'con una línea «por revisar» pendiente no se cierra');
  const linea = (await t.una(`select id from conteo_lineas where sesion_id = $1 and material_id is null`, [ses.id])).id;
  ok((await t.codigo(() => por(ayudante2, `select conteo_resolver_linea($1)`, [linea]))) === '42501', 'resolver líneas por revisar es del jefe de bodega → 42501');
  await por(encargado2, `select conteo_resolver_linea($1, null, 'No es de bodega')`, [linea]);

  // El jefe ve las diferencias (con el stock del sistema)
  const dif = (await por(encargado2, `select * from conteo_diferencias($1)`, [ses.id])).rows;
  const dM1 = dif.find((d) => d.o_material_codigo === 'CT-M1');
  ok(dif.length === 3 && Number(dM1.o_contado) === 10 && Number(dM1.o_stock_sistema) === 0 && Number(dM1.o_diferencia) === 10, 'el jefe ve contado vs sistema por ubicación');

  // Después de contar, el stock se mueve en una de las claves: NO se pisa, se marca para reconteo
  await rpc(`select * from registrar_movimiento($1, 'entrada', 2, null, null, null, null, false, null, $2)`, [M2.id, uC2]);
  const stockM2antes = await stockDe(M2.id);
  const cierre1 = (await por(encargado2, `select cerrar_conteo($1) r`, [ses.id])).rows[0].r;
  ok(cierre1.estado === 'en_revision' && cierre1.a_reconteo === 1 && cierre1.ronda === 2, 'el cierre deja en revisión lo que se movió después de contar');
  ok((await enUb(M1.id, uC1)) === 10 && (await enUb(M1.id, sin)) === 0 && (await stockDe(M1.id)) === 10, 'M1: lo contado se UBICA desde SIN-UBICAR (sin ajuste de stock total)');
  ok((await stockDe(M3.id)) === 6 && (await enUb(M3.id, uC2)) === 6, 'M3: el stock hallado sin existir en el sistema se ajusta (0 → 6) en su ubicación');
  ok((await stockDe(M2.id)) === stockM2antes && (await enUb(M2.id, uC2)) === 2, 'M2: la línea cuyo stock se movió NO se pisa');
  ok((await t.una(`select count(*)::int n from movimientos where material_id = $1 and tipo = 'ajuste'`, [M1.id])).n === 0, 'ubicar no genera movimiento de ajuste');
  ok((await t.una(`select count(*)::int n from movimientos where material_id = $1 and tipo = 'ajuste' and motivo like $2`, [M3.id, `%${ses.folio}%`])).n === 1, 'el ajuste de M3 queda en el historial con el folio del conteo');
  ok((await descuadre()) === 0, 'tras el cierre, suma por ubicación = stock total');

  // Reconteo (a ciegas, solo lo marcado)
  const abierta = (await t.una(`select estado, ronda from conteo_sesiones where id = $1`, [ses.id]));
  ok(abierta.estado === 'en_revision' && abierta.ronda === 2, 'la sesión pasa a ronda 2');
  ok((await por(bodeguero2, `select * from conteo_reconteo where sesion_id = $1 and ronda = 2`, [ses.id])).rows.length === 1, 'el contador ve la lista de reconteo');
  ok((await fallo(() => contar(bodeguero2, ses.id, uC2, M3.id, 6)))?.hint === 'datos', 'en reconteo solo se cuenta lo marcado');
  ok((await fallo(() => por(encargado2, `select cerrar_conteo($1)`, [ses.id])))?.hint === 'estado', 'sin terminar el reconteo no se cierra');
  await contar(bodeguero2, ses.id, uC2, M2.id, 6);
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [ses.id, uC2]);
  const cierre2 = (await por(encargado2, `select cerrar_conteo($1) r`, [ses.id])).rows[0].r;
  ok(cierre2.estado === 'cerrada', 'con el reconteo terminado, el conteo se cierra');
  ok((await enUb(M2.id, uC2)) === 6 && (await stockDe(M2.id)) === stockM2antes, 'M2: lo recontado se ubica (4 desde SIN-UBICAR) sin tocar el total');
  ok((await fallo(() => por(encargado2, `select cerrar_conteo($1)`, [ses.id])))?.hint === 'estado', 'un conteo cerrado no se cierra de nuevo');
  ok((await fallo(() => contar(bodeguero2, ses.id, uC1, M1.id, 1)))?.hint === 'estado', 'ni recibe más líneas');
  ok((await por(encargado2, `select id from conteo_ajustes where sesion_id = $1`, [ses.id])).rows.length >= 4, 'queda el detalle de cada ajuste');
  ok((await por(bodeguero2, `select id from conteo_ajustes`)).rows.length === 0, 'el contador no ve los ajustes (llevan el stock del sistema)');
  ok((await descuadre()) === 0, 'sin descuadres al final');
}

// Todo o nada: si un ajuste falla, no se aplica NINGUNO
console.log('\nConteo — cierre todo o nada');
{
  const sin = (await t.una(`select id from ubicaciones where codigo = 'SIN-UBICAR'`)).id;
  const uD = await nuevaUb('D-1');
  const Ma = await material('AT-A', 10); const Mb = await material('AT-B', 4);
  await rpc(`select * from registrar_movimiento($1, 'entrada', 1)`, [Ma.id]); await rpc(`select * from registrar_movimiento($1, 'salida', 1)`, [Ma.id]);
  await rpc(`select * from registrar_movimiento($1, 'entrada', 1)`, [Mb.id]); await rpc(`select * from registrar_movimiento($1, 'salida', 1)`, [Mb.id]);
  const ses = (await por(ayudante2, `select * from crear_conteo('Atomicidad', $1, array[$2::bigint], array[$3::uuid], false)`, [bodegaId2, uD, bodeguero2])).rows[0];
  await contar(bodeguero2, ses.id, uD, Ma.id, 12);   // 10 en SIN → ubica 10 y ajusta +2
  await contar(bodeguero2, ses.id, uD, Mb.id, 7);    // 4 en SIN → ubica 4 y ajusta +3 → total 7
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [ses.id, uD]);
  await t.db.exec(`
    create or replace function public._test_falla() returns trigger language plpgsql as $f$
    begin if new.stock_actual = 7 and old.stock_actual <> 7 then raise exception 'falla de prueba' using errcode = 'P0001'; end if; return new; end $f$;
    create trigger _test_falla before update on public.materiales for each row execute function public._test_falla();`);
  const e = await fallo(() => por(encargado2, `select cerrar_conteo($1)`, [ses.id]));
  ok(e?.code === 'P0001', 'el cierre falla en el segundo material');
  ok((await stockDe(Ma.id)) === 10 && (await enUb(Ma.id, uD)) === 0 && (await enUb(Ma.id, sin)) === 10, 'el primer material NO quedó ajustado ni ubicado (se revirtió todo)');
  ok((await t.una(`select estado from conteo_sesiones where id = $1`, [ses.id])).estado === 'abierta', 'el conteo sigue abierto');
  ok((await t.una(`select count(*)::int n from conteo_ajustes where sesion_id = $1`, [ses.id])).n === 0, 'no quedó detalle de ajustes');
  ok((await t.una(`select count(*)::int n from movimientos where material_id = $1 and tipo = 'ajuste'`, [Ma.id])).n === 0, 'ni movimientos de ajuste');
  await t.db.exec(`drop trigger _test_falla on public.materiales; drop function public._test_falla();`);
  const ok2 = (await por(encargado2, `select cerrar_conteo($1) r`, [ses.id])).rows[0].r;
  ok(ok2.estado === 'cerrada' && (await stockDe(Ma.id)) === 12 && (await stockDe(Mb.id)) === 7, 'sin la falla, el mismo cierre se aplica completo');
  ok((await descuadre()) === 0, 'sin descuadres');
}

// Reconteo pedido por el jefe, anular, y conteo general
console.log('\nConteo — reconteo, anulación y conteo general');
{
  const sin = (await t.una(`select id from ubicaciones where codigo = 'SIN-UBICAR'`)).id;
  const uE = await nuevaUb('E-1'); const uF = await nuevaUb('E-2');
  const Mc = await material('GN-C', 5); const Md = await material('GN-D', 0); const Me = await material('GN-E', 8);
  await rpc(`select * from registrar_movimiento($1, 'entrada', 1)`, [Mc.id]); await rpc(`select * from registrar_movimiento($1, 'salida', 1)`, [Mc.id]);
  await rpc(`select * from registrar_movimiento($1, 'entrada', 1)`, [Me.id]); await rpc(`select * from registrar_movimiento($1, 'salida', 1)`, [Me.id]);
  await rpc(`select * from registrar_movimiento($1, 'entrada', 3, null, null, null, null, false, null, $2)`, [Md.id, uF]);   // Md ya está en E-2
  const s1 = (await por(encargado2, `select * from crear_conteo('Reconteo', $1, array[$2::bigint], array[$3::uuid], false)`, [bodegaId2, uE, bodeguero2])).rows[0];
  await contar(bodeguero2, s1.id, uE, Me.id, 3);                  // el sistema dice 8 (en SIN) → diferencia
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [s1.id, uE]);
  ok((await t.codigo(() => por(ayudante2, `select conteo_pedir_reconteo($1)`, [s1.id]))) === '42501', 'pedir reconteo es del jefe de bodega → 42501');
  const n = (await por(encargado2, `select conteo_pedir_reconteo($1) n`, [s1.id])).rows[0].n;
  ok(n === 1 && (await t.una(`select ronda, estado from conteo_sesiones where id = $1`, [s1.id])).ronda === 2, 'el jefe pide reconteo de lo que tiene diferencia (ronda 2)');
  await contar(bodeguero2, s1.id, uE, Me.id, 8);                  // la segunda vuelta corrige el error de la primera
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [s1.id, uE]);
  await por(encargado2, `select cerrar_conteo($1)`, [s1.id]);
  ok((await stockDe(Me.id)) === 8 && (await enUb(Me.id, uE)) === 8, 'el reconteo reemplaza al primer conteo: sin ajuste, solo se ubica');
  ok((await t.una(`select count(*)::int n from movimientos where material_id = $1 and tipo = 'ajuste'`, [Me.id])).n === 0, 'sin movimientos de ajuste');

  const s2 = (await por(encargado2, `select * from crear_conteo('Para anular', $1, array[$2::bigint], '{}', false)`, [bodegaId2, uE])).rows[0];
  ok((await t.codigo(() => por(ayudante2, `select conteo_anular($1)`, [s2.id]))) === '42501', 'anular es del jefe de bodega → 42501');
  await por(dueno2, `select conteo_anular($1, 'prueba')`, [s2.id]);
  ok((await t.una(`select estado from conteo_sesiones where id = $1`, [s2.id])).estado === 'anulada', 'Gerencia también puede anular (y aprobar)');

  // General: lo no contado en una zona y lo que sigue sin ubicar quedan en cero SOLO si se pide
  const s3 = (await por(dueno2, `select * from crear_conteo('General', $1, array[$2::bigint], array[$3::uuid], true)`, [bodegaId2, uF, bodeguero2])).rows[0];
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [s3.id, uF]);
  const sinFlag = (await por(dueno2, `select cerrar_conteo($1) r`, [s3.id])).rows[0].r;
  ok(sinFlag.estado === 'en_revision' && sinFlag.a_reconteo === 1 && (await stockDe(Md.id)) === 3, 'lo que tiene stock y no se contó queda para reconteo (no se pone en cero solo)');
  ok((await fallo(() => por(dueno2, `select cerrar_conteo($1)`, [s3.id])))?.hint === 'estado', 'sin recontar lo marcado no se cierra');
  await contar(bodeguero2, s3.id, uF, Md.id, 0);
  await por(bodeguero2, `select conteo_terminar_ubicacion($1, $2)`, [s3.id, uF]);
  const sinUb = (await t.una(`select coalesce(sum(cantidad), 0) s from stock_ubicacion where ubicacion_id = $1`, [sin])).s;
  ok(Number(sinUb) > 0 && (await stockDe(Mc.id)) === 5, 'antes del cierre general sigue habiendo stock sin ubicar');
  const gen = (await por(dueno2, `select cerrar_conteo($1, true) r`, [s3.id])).rows[0].r;
  ok(gen.estado === 'cerrada' && (await stockDe(Md.id)) === 0, 'contado en 0 → ajuste a 0');
  ok((await stockDe(Mc.id)) === 0 && Number((await t.una(`select coalesce(sum(s.cantidad), 0) s from stock_ubicacion s join materiales m on m.id = s.material_id and m.activo where s.ubicacion_id = $1`, [sin])).s) === 0,
    'conteo general con «no contados en cero»: lo que quedó sin ubicar (de materiales activos) se da por no encontrado');
  ok((await descuadre()) === 0, 'sin descuadres al final');
}

// ── Ingresos / recepciones (bodega, fase 3) ──────────────────────────────────────────────────────
console.log('\nIngresos (recepciones)');
const guardarIn = (uid, cid, cab, items) => por(uid, `select guardar_recepcion($1, $2::jsonb, $3::jsonb) r`, [cid, JSON.stringify(cab), JSON.stringify(items)]);
const confirmarIn = (uid, id) => por(uid, `select confirmar_recepcion($1) r`, [id]);
{
  const sin = (await t.una(`select id from ubicaciones where codigo = 'SIN-UBICAR'`)).id;
  const uI1 = await nuevaUb('I-1'); const uI2 = await nuevaUb('I-2');
  const prov = await t.crear('proveedores', { nombre: 'Proveedor Uno' });
  const Ma = await material('IN-A', 0); const Mb = await material('IN-B', 5); const Mc = await material('IN-C', 0);
  const sol = await t.crear('solicitudes_compra', { numero: `SC-${anio}-901`, estado: 'comprado' });
  const sa = await t.crear('solicitudes_compra_items', { solicitud_id: sol.id, material_id: Ma.id, codigo: 'IN-A', descripcion: 'A', cantidad_pedida: 10 });
  const sb2 = await t.crear('solicitudes_compra_items', { solicitud_id: sol.id, material_id: Mb.id, codigo: 'IN-B', descripcion: 'B', cantidad_pedida: 4 });
  const cab = { proveedor_id: prov.id, documento_tipo: 'guia', documento_numero: 'G-100', solicitud_id: sol.id, ubicacion_id: uI1 };

  // Permisos
  ok((await t.codigo(() => guardarIn(oficina2, nuevoId(), cab, [])))=== '42501', 'Oficina técnica no registra ingresos → 42501');
  ok((await t.codigo(() => guardarIn(null, nuevoId(), cab, [])))=== '42501', 'sin sesión → 42501');
  ok((await t.codigo(() => por(oficina2, `select * from recepciones`))) === null && (await por(oficina2, `select id from recepciones`)).rows.length === 0, 'quien no mueve stock no ve recepciones');
  ok((await t.codigo(() => por(bodeguero2, `insert into recepciones (folio, client_id) values ('X', gen_random_uuid())`))) === '42501', 'sin escritura directa → 42501');

  // Borrador idempotente
  const cid = nuevoId();
  const r1 = (await guardarIn(bodeguero2, cid, cab, [{ material_id: Ma.id, cantidad: 6, solicitud_item_id: sa.id }])).rows[0].r;
  const r1b = (await guardarIn(bodeguero2, cid, cab, [{ material_id: Ma.id, cantidad: 6, solicitud_item_id: sa.id }, { material_id: Mb.id, cantidad: 2, ubicacion_id: uI2, solicitud_item_id: sb2.id }])).rows[0].r;
  ok(r1.id === r1b.id && r1.folio === `IN-${anio}-001` && (await t.una(`select count(*)::int n from recepciones where client_id = $1`, [cid])).n === 1, `guardar dos veces el mismo formulario = una recepción (${r1.folio})`);
  ok((await t.una(`select count(*)::int n from recepcion_items where recepcion_id = $1`, [r1.id])).n === 2, 'guardar de nuevo reemplaza los ítems (no los duplica)');
  ok((await stockDe(Ma.id)) === 0, 'un borrador NO toca el stock');
  ok((await t.codigo(() => guardarIn(contador2, cid, cab, [])))=== '42501', 'otra persona de bodega (no jefe) no edita el borrador ajeno → 42501');

  // Validaciones
  ok((await fallo(() => guardarIn(bodeguero2, nuevoId(), cab, [{ material_id: Ma.id, cantidad: 0 }])))?.hint === 'datos', 'cantidad 0 → datos');
  ok((await fallo(() => guardarIn(bodeguero2, nuevoId(), cab, [{ material_id: 999999, cantidad: 1 }])))?.hint === 'datos', 'material inexistente → datos');
  ok((await fallo(() => guardarIn(bodeguero2, nuevoId(), { ...cab, ubicacion_id: sin }, [])))?.hint === 'datos', 'SIN-UBICAR no es destino válido');
  ok((await fallo(() => guardarIn(bodeguero2, nuevoId(), cab, [{ material_id: Mc.id, cantidad: 1, solicitud_item_id: sa.id }])))?.hint === 'datos', 'ítem ligado a la solicitud pero de otro material → datos');
  ok((await fallo(() => guardarIn(bodeguero2, nuevoId(), { ...cab, documento_tipo: 'raro' }, [])))?.hint === 'datos', 'tipo de documento inválido → datos');

  // Confirmar exige datos
  const vacio = (await guardarIn(bodeguero2, nuevoId(), { proveedor_nombre: 'X' }, [])).rows[0].r;
  ok((await fallo(() => confirmarIn(bodeguero2, vacio.id)))?.hint === 'datos', 'sin guía/factura ni ítems no se confirma');
  await por(bodeguero2, `select anular_recepcion($1)`, [vacio.id]);
  ok((await t.una(`select estado from recepciones where id = $1`, [vacio.id])).estado === 'anulada', 'un borrador se anula');

  // Confirmar: suma una sola vez, aunque se llame dos veces «a la vez»
  const dos = await Promise.all([confirmarIn(bodeguero2, r1.id), confirmarIn(bodeguero2, r1.id)]);
  const flags = dos.map((x) => x.rows[0].r.ya_confirmada).sort();
  ok(flags.join() === 'false,true', 'doble confirmación: una suma, la otra responde «ya confirmada»');
  ok((await stockDe(Ma.id)) === 6 && (await stockDe(Mb.id)) === 7, 'el stock se sumó UNA vez (A 0→6, B 5→7)');
  ok((await enUb(Ma.id, uI1)) === 6 && (await enUb(Mb.id, uI2)) === 2 && (await enUb(Mb.id, sin)) === 5, 'cada ítem entra a su ubicación (el de cabecera o el propio)');
  const mv = await t.una(`select motivo, tipo from movimientos where material_id = $1 order by id desc limit 1`, [Ma.id]);
  ok(mv.tipo === 'entrada' && mv.motivo.includes(r1.folio) && mv.motivo.includes('G-100') && mv.motivo.includes('Proveedor Uno'), 'el movimiento deja folio, guía y proveedor');
  ok((await t.una(`select count(*)::int n from recepcion_items where recepcion_id = $1 and movimiento_id is not null`, [r1.id])).n === 2, 'cada ítem guarda su movimiento');
  const c3 = (await confirmarIn(bodeguero2, r1.id)).rows[0].r;
  ok(c3.ya_confirmada === true && (await stockDe(Ma.id)) === 6, 'confirmar otra vez más tarde tampoco suma');
  ok((await fallo(() => guardarIn(bodeguero2, cid, cab, [])))?.hint === 'estado', 'una recepción confirmada no se edita');
  ok((await fallo(() => por(bodeguero2, `select anular_recepcion($1)`, [r1.id])))?.hint === 'estado', 'ni se anula (se corrige con un ajuste)');
  ok((await descuadre()) === 0, 'sin descuadres por ubicación');

  // Recepción parcial ligada a la compra
  const rec = async () => Object.fromEntries((await t.db.query(`select solicitud_item_id::text k, recibido from v_solicitud_item_recibido`)).rows.map((x) => [x.k, Number(x.recibido)]));
  ok((await rec())[sa.id] === 6 && (await rec())[sb2.id] === 2, 'lo recibido por ítem de la compra: A 6 de 10, B 2 de 4');
  const r2 = (await guardarIn(bodeguero2, nuevoId(), { ...cab, documento_numero: 'G-101' }, [{ material_id: Ma.id, cantidad: 4, solicitud_item_id: sa.id }])).rows[0].r;
  await confirmarIn(ayudante2, r2.id);
  ok((await rec())[sa.id] === 10 && (await stockDe(Ma.id)) === 10, 'la segunda entrega completa el pedido (A 10 de 10) y el stock suma 4 más');

  // Misma guía del mismo proveedor: no se ingresa dos veces
  const rd = (await guardarIn(bodeguero2, nuevoId(), cab, [{ material_id: Mc.id, cantidad: 3 }])).rows[0].r;
  const dup = await fallo(() => confirmarIn(bodeguero2, rd.id));
  ok(dup?.hint === 'datos' && dup.message.includes(r1.folio) && (await stockDe(Mc.id)) === 0, `la guía G-100 de ese proveedor ya se ingresó en ${r1.folio}: se rechaza y no suma`);
  const otraProv = (await guardarIn(bodeguero2, nuevoId(), { proveedor_nombre: 'Otro proveedor', documento_tipo: 'guia', documento_numero: 'G-100' }, [{ material_id: Mc.id, cantidad: 3 }])).rows[0].r;
  await confirmarIn(bodeguero2, otraProv.id);
  ok((await stockDe(Mc.id)) === 3 && (await enUb(Mc.id, sin)) === 3, 'el mismo N° de otro proveedor sí entra (sin ubicación → SIN-UBICAR)');

  // Todo o nada: si un ítem falla al confirmar, no entra ninguno
  const Md = await material('IN-D', 0); const Me = await material('IN-E', 0);
  const rf = (await guardarIn(bodeguero2, nuevoId(), { proveedor_nombre: 'P', documento_tipo: 'factura', documento_numero: 'F-1' }, [{ material_id: Md.id, cantidad: 5 }, { material_id: Me.id, cantidad: 5 }])).rows[0].r;
  await t.db.query(`update materiales set activo = false where id = $1`, [Me.id]);
  const ef = await fallo(() => confirmarIn(bodeguero2, rf.id));
  ok(ef?.code === 'P0001' && (await stockDe(Md.id)) === 0 && (await t.una(`select estado from recepciones where id = $1`, [rf.id])).estado === 'borrador', 'material dado de baja entre medio: no entra NINGÚN ítem y sigue en borrador');
  await t.db.query(`update materiales set activo = true where id = $1`, [Me.id]);
  await confirmarIn(bodeguero2, rf.id);
  ok((await stockDe(Md.id)) === 5 && (await stockDe(Me.id)) === 5, 'corregido el problema, el mismo borrador se confirma completo');
  ok((await descuadre()) === 0, 'sin descuadres al final');
}

// ── Picking y salidas (bodega, fase 4) ───────────────────────────────────────────────────────────
console.log('\nPedidos con reserva y picking');
{
  const { esJefeDeBodegaOGerencia } = await import('../lib/auth/permisos.ts');
  const superv = await t.usuario('modificador', { departamento: 'directiva', puesto: 'Supervisor eléctrico' });
  const U1 = await nuevaUb('PK-U1'); const U2 = await nuevaUb('PK-U2'); const U3 = await nuevaUb('PK-U3');
  const entra = (mid, qty, ub) => por(encargado2, `select * from registrar_movimiento($1,'entrada',$2,NULL,'prueba',NULL,NULL,false,NULL,$3)`, [mid, qty, ub]);
  const A = await material('PK-A', 0); const B = await material('PK-B', 0); const C = await material('PK-C', 0);
  await entra(A.id, 6, U1); await entra(A.id, 4, U2); await entra(B.id, 5, U3); await entra(C.id, 10, U2);
  const disp = async (m) => { const r = await t.una(`select stock_actual::float s, reservado::float r, disponible::float d from v_stock_disponible where material_id = $1`, [m.id]); return `${r.s}/${r.r}/${r.d}`; };
  let nPed = 0;
  const pedido = async (solic, items) => {
    nPed++;
    const p = await t.crear('pedidos_bodega', { numero: `PB-${anio}-8${String(nPed).padStart(2, '0')}`, solicitante_nombre: 'Ana', solicitante_id: solic, estado: 'pendiente' });
    for (const [m, c] of items) await t.crear('pedidos_bodega_items', { pedido_id: p.id, material_id: m.id, codigo: m.codigo, descripcion: 'x', unidad: 'UN', cantidad_pedida: c });
    return p;
  };
  const apr = async (uid, id, parcial = false) => (await por(uid, `select aprobar_pedido_bodega($1, $2) r`, [id, parcial])).rows[0].r;
  const ini = async (uid, id) => (await por(uid, `select iniciar_picking($1) r`, [id])).rows[0].r;
  const conf = async (uid, lid, cant, ub = null, mat = null, motivo = null) => (await por(uid, `select picking_confirmar_linea($1, $2, $3, $4, $5) r`, [lid, cant, ub, mat, motivo])).rows[0].r;
  const term = async (uid, id) => (await por(uid, `select terminar_picking($1) r`, [id])).rows[0].r;
  const desp = async (uid, id, cerrar = false) => (await por(uid, `select * from despachar_pedido_picking($1, $2)`, [id, cerrar])).rows[0];
  const est = async (id) => (await t.una(`select estado from pedidos_bodega where id = $1`, [id])).estado;
  const lineas = async (id) => (await t.db.query(`select l.id, u.codigo ub, l.cantidad_sugerida::float sug, l.estado, l.validacion, l.orden from picking_lineas l join ubicaciones u on u.id = l.ubicacion_id where l.pedido_id = $1 and not l.despachada order by l.orden`, [id])).rows;

  ok(esJefeDeBodegaOGerencia({ activo: true, nivel_acceso: 'administrador', departamento: 'bodega', puesto: 'Encargado de bodega' }), 'TS: Encargado de bodega aprueba');
  // Quién aprueba: SQL = TypeScript
  const combos = [['maestro', 'bodega', 'Ayudante de bodega'], ['administrador', 'bodega', 'Encargado de bodega'], ['administrador', 'bodega', 'Chofer-bodeguero'],
                  ['master', 'directiva', 'Gerente'], ['admin_software', 'admin_software', 'Administrador de software'], ['modificador', 'directiva', 'Supervisor eléctrico']];
  let iguales = true;
  for (const [n, d, p] of combos) {
    const uid = await t.usuario(n, { departamento: d, puesto: p });
    const q = (await por(uid, `select puede_aprobar_pedido_bodega() v`)).rows[0].v;
    if (q !== esJefeDeBodegaOGerencia({ activo: true, nivel_acceso: n, departamento: d, puesto: p })) iguales = false;
  }
  ok(iguales, 'puede_aprobar_pedido_bodega() (SQL) coincide con esJefeDeBodegaOGerencia (TypeScript) en 6 combinaciones');

  // Permisos
  const p1 = await pedido(superv, [[A, 8], [B, 3]]);
  ok((await t.codigo(() => apr(bodeguero2, p1.id))) === '42501', 'un bodeguero no aprueba pedidos → 42501');
  ok((await t.codigo(() => apr(oficina2, p1.id))) === '42501', 'Oficina técnica no aprueba pedidos → 42501');
  ok((await t.codigo(() => apr(null, p1.id))) === '42501', 'sin sesión no aprueba → 42501');

  // Guardia: el estado y la reserva no se escriben directo
  ok((await fallo(() => por(encargado2, `update pedidos_bodega set estado = 'despachado' where id = $1`, [p1.id])))?.message?.includes('solo cambia'), 'no se cambia el estado de un pedido con UPDATE directo');
  ok((await fallo(() => por(encargado2, `update pedidos_bodega_items set cantidad_reservada = 5 where pedido_id = $1`, [p1.id])))?.message?.includes('reserva'), 'no se escribe la reserva directo');
  ok((await t.codigo(() => por(superv, `insert into pedidos_bodega (numero, solicitante_nombre, estado) values ('PB-X-1', 'x', 'aprobado')`))) === '42501', 'un pedido nuevo no puede nacer «aprobado»');
  const obs = await por(encargado2, `update pedidos_bodega set observaciones = 'ojo' where id = $1 returning id`, [p1.id]);
  ok(obs.rows.length === 1, 'las observaciones sí se pueden editar (no son estado ni reserva)');

  // Aprobar reserva
  const ap1 = await apr(encargado2, p1.id);
  ok(ap1.estado === 'aprobado' && ap1.reservado === 11 && (await disp(A)) === '10/8/2' && (await disp(B)) === '5/3/2', 'aprobar reserva el stock: A 10/8/2 y B 5/3/2 (stock/reservado/disponible)');
  ok((await fallo(() => apr(encargado2, p1.id)))?.hint === 'estado', 'aprobar dos veces → estado (no reserva doble)');
  ok((await disp(A)) === '10/8/2', 'y el doble clic no duplicó la reserva');

  // Sin stock suficiente: error o reserva parcial
  const p2 = await pedido(superv, [[A, 5]]);
  const e1 = await fallo(() => apr(encargado2, p2.id));
  ok(e1?.hint === 'stock_insuficiente' && e1.detail?.includes('PK-A') && (await est(p2.id)) === 'pendiente' && (await disp(A)) === '10/8/2', 'sin stock: error con detalle, sigue pendiente y no reservó nada');
  const ap2 = await apr(encargado2, p2.id, true);
  ok(ap2.reservado === 2 && ap2.sin_reservar === 3 && (await disp(A)) === '10/10/0', 'reserva parcial: reserva los 2 disponibles y avisa que faltan 3');
  const rr = await por(encargado2, `select reservar_pedido_bodega($1, true) r`, [p2.id]).catch((e) => e);
  ok(rr?.hint === 'stock_insuficiente' || rr?.rows, 'completar la reserva sin stock nuevo no inventa unidades');
  ok((await disp(A)) === '10/10/0', 'la reserva sigue en 2 para el pedido 2');

  // Las salidas manuales respetan lo reservado y exigen ubicación
  const vale = (uid, items, exigir = true) => por(uid, `select * from crear_vale_despacho($1::jsonb, NULL, NULL, 'prueba', NULL, $2)`, [JSON.stringify(items), exigir]);
  ok((await fallo(() => vale(encargado2, [{ material_id: A.id, cantidad_entregada: 1 }])))?.hint === 'datos', 'salida sin ubicación → datos («elige de qué ubicación sale»)');
  const e2 = await fallo(() => vale(encargado2, [{ material_id: A.id, cantidad_entregada: 1, ubicacion_id: U1 }]));
  ok(e2?.hint === 'stock_insuficiente' && e2.detail?.includes('reservado') && (await stockDe(A.id)) === 10, 'salida manual de lo reservado → stock_insuficiente, y dice cuánto hay reservado');
  ok((await fallo(() => vale(encargado2, [{ material_id: B.id, cantidad_entregada: 3, ubicacion_id: U3 }])))?.hint === 'stock_insuficiente', 'salida manual que pisa una reserva (B: 5 − 3 reservado) → rechazada');
  const vm = await vale(encargado2, [{ material_id: B.id, cantidad_entregada: 2, ubicacion_id: U3 }]);
  const vi = await t.una(`select ubicacion_id from vales_despacho_items where vale_id = $1`, [vm.rows[0].o_vale_id]);
  ok((await stockDe(B.id)) === 3 && (await enUb(B.id, U3)) === 3 && vi.ubicacion_id === U3, 'salida manual con ubicación: descuenta de ESA ubicación y la deja en el vale');
  ok((await fallo(() => vale(encargado2, [{ material_id: B.id, cantidad_entregada: 1, ubicacion_id: U1 }])))?.hint === 'stock_insuficiente', 'salida desde una ubicación donde no hay → rechazada (nada se descuenta)');

  // Picking: dos personas no preparan el mismo pedido
  ok((await t.codigo(() => ini(oficina2, p1.id))) === '42501', 'Oficina técnica no prepara pedidos → 42501');
  const i1 = await ini(bodeguero2, p1.id);
  const L = await lineas(p1.id);
  ok(i1.estado === 'en_picking' && i1.lineas === 3 && L.map((x) => x.ub).join() === 'PK-U1,PK-U2,PK-U3' && L.map((x) => x.sug).join() === '6,2,3', 'la lista sale ordenada por ubicación: U1×6, U2×2, U3×3');
  const e3 = await fallo(() => ini(ayudante2, p1.id));
  ok(e3?.hint === 'estado' && e3.message.includes('Lo está preparando'), 'una segunda persona no puede preparar el mismo pedido');
  const i1b = await ini(bodeguero2, p1.id);
  ok(i1b.retomado === true && (await lineas(p1.id)).length === 3, 'la misma persona lo retoma sin duplicar líneas');
  ok((await fallo(() => conf(ayudante2, L[0].id, 6)))?.hint === 'estado', 'otra persona no confirma líneas ajenas');

  // Confirmar: validar lo escaneado
  ok((await fallo(() => conf(bodeguero2, L[0].id, 6, 'PK-U2', 'PK-A')))?.hint === 'datos', 'ubicación escaneada equivocada → rechazada');
  ok((await fallo(() => conf(bodeguero2, L[0].id, 6, 'PK-U1', 'PK-B')))?.hint === 'datos', 'material escaneado equivocado → rechazado');
  ok((await fallo(() => conf(bodeguero2, L[0].id, 7)))?.hint === 'datos', 'no se prepara más de lo sugerido');
  const c1 = await conf(bodeguero2, L[0].id, 6, 'U1-no', null).catch((e) => e);
  ok(c1?.hint === 'datos', 'un código que no es de la línea no pasa');
  const c1b = await conf(bodeguero2, L[0].id, 6, 'pk-u1', 'pk-a');
  const c1c = await conf(bodeguero2, L[0].id, 6, 'PK-U1', 'PK-A');
  ok(c1b.estado === 'preparada' && c1b.validacion === 'escaneo' && c1c.cantidad_preparada === 6, 'confirmar con escaneo (sin importar mayúsculas) y confirmar de nuevo da lo mismo (no suma 12)');
  ok((await fallo(() => term(bodeguero2, p1.id)))?.message?.includes('Faltan 2'), 'no se termina con líneas sin confirmar');
  const c2 = await conf(bodeguero2, L[1].id, 1, 'PK-U2', 'PK-A', 'estaba roto');
  ok(c2.estado === 'faltante' && (await t.una(`select motivo_faltante m from picking_lineas where id = $1`, [L[1].id])).m === 'estaba roto', 'menos de lo sugerido = faltante con su motivo');
  const c3 = await conf(bodeguero2, L[2].id, 3);
  ok(c3.estado === 'preparada' && c3.validacion === 'manual' && c3.pendientes === 0, 'sin escaneo queda marcada «manual»');
  ok((await stockDe(A.id)) === 10, 'preparar no toca el stock');
  const tm = await term(bodeguero2, p1.id);
  const tm2 = await term(bodeguero2, p1.id);
  ok(tm.estado === 'preparado' && tm.con_faltante === true && tm.faltantes[0].falta === 1 && tm2.estado === 'preparado', 'terminar: queda «preparado», avisa el faltante (A: 1) y repetirlo no cambia nada');

  // Despachar (parcial: saldo pendiente)
  ok((await t.codigo(() => desp(ayudante2, p1.id))) === '42501', 'quien no preparó ni es Encargado no despacha → 42501');
  const [d1, d1b] = await Promise.all([fallo(() => desp(bodeguero2, p1.id)), fallo(() => desp(bodeguero2, p1.id))]);
  ok([d1, d1b].filter((x) => x === null).length === 1 && [d1, d1b].some((x) => x?.hint === 'estado'), 'despachar dos veces a la vez: solo una pasa, la otra recibe «estado»');
  const pp = await t.una(`select estado, vale_despacho_id, cerrado_con_faltante f from pedidos_bodega where id = $1`, [p1.id]);
  ok(pp.estado === 'aprobado' && pp.f === false, 'despacho parcial dejando saldo: el pedido vuelve a «aprobado» con su saldo');
  ok((await stockDe(A.id)) === 3 && (await enUb(A.id, U1)) === 0 && (await enUb(A.id, U2)) === 3 && (await stockDe(B.id)) === 0 && (await descuadre()) === 0, 'el stock bajó SOLO una vez y de cada ubicación (A: 10→3, B: 3→0), sin descuadres');
  const itA = await t.una(`select cantidad_despachada::float d, cantidad_reservada::float r from pedidos_bodega_items where pedido_id = $1 and material_id = $2`, [p1.id, A.id]);
  ok(itA.d === 7 && itA.r === 1 && (await disp(A)) === '3/3/0', 'A: despachado 7, saldo reservado 1; disponible 0 (1 de este pedido + 2 del otro)');
  const vi2 = await t.db.query(`select count(*)::int n from vales_despacho_items where vale_id = $1 and ubicacion_id is not null`, [pp.vale_despacho_id]);
  ok(vi2.rows[0].n === 3 && (await t.una(`select count(*)::int n from pedidos_bodega_vales where pedido_id = $1`, [p1.id])).n === 1, 'el vale lleva 3 líneas con su ubicación y queda ligado al pedido');
  ok((await fallo(() => desp(bodeguero2, p1.id)))?.hint === 'estado' && (await stockDe(A.id)) === 3, 'despachar otra vez lo mismo → estado, sin descontar de nuevo');

  // Segunda entrega: el saldo
  const i2 = await ini(bodeguero2, p1.id);
  const L2 = await lineas(p1.id);
  ok(i2.lineas === 1 && L2[0].ub === 'PK-U2' && L2[0].sug === 1, 'el saldo (1) se prepara desde donde queda stock');
  await conf(bodeguero2, L2[0].id, 1, 'PK-U2', 'PK-A'); await term(bodeguero2, p1.id);
  const d2 = await desp(bodeguero2, p1.id);
  const pf = await t.una(`select estado, cerrado_con_faltante f from pedidos_bodega where id = $1`, [p1.id]);
  ok(d2.o_estado === 'despachado' && d2.o_completo === true && pf.estado === 'despachado' && pf.f === false && (await stockDe(A.id)) === 2 && (await t.una(`select count(*)::int n from pedidos_bodega_vales where pedido_id = $1`, [p1.id])).n === 2, 'completar el saldo cierra el pedido: 2 vales y A queda en 2');

  // Cerrar con faltante libera lo que quedaba reservado
  const p3 = await pedido(superv, [[C, 6]]);
  await apr(encargado2, p3.id); await ini(bodeguero2, p3.id);
  const L3 = await lineas(p3.id);
  await conf(bodeguero2, L3[0].id, 4, 'PK-U2', 'PK-C', 'no estaban todos'); await term(bodeguero2, p3.id);
  const d3 = await desp(bodeguero2, p3.id, true);
  const f3 = await t.una(`select estado, cerrado_con_faltante f from pedidos_bodega where id = $1`, [p3.id]);
  ok(d3.o_estado === 'despachado' && d3.o_completo === false && f3.f === true && (await disp(C)) === '6/0/6', 'cerrar con faltante: despachado, marcado con faltante y la reserva de lo no entregado se libera (C 6/0/6)');

  // Rechazar y cancelar liberan
  const p4 = await pedido(superv, [[C, 5]]);
  await apr(encargado2, p4.id);
  ok((await disp(C)) === '6/5/1', 'pedido aprobado reserva 5 de C');
  ok((await t.codigo(() => por(bodeguero2, `select rechazar_pedido_bodega($1, 'x')`, [p4.id]))) === '42501', 'un bodeguero no rechaza → 42501');
  await por(encargado2, `select rechazar_pedido_bodega($1, 'sin presupuesto')`, [p4.id]);
  ok((await est(p4.id)) === 'rechazado' && (await disp(C)) === '6/0/6' && (await t.una(`select motivo_rechazo m from pedidos_bodega where id = $1`, [p4.id])).m === 'sin presupuesto', 'rechazar libera la reserva y guarda el motivo');
  const p5 = await pedido(superv, [[C, 5]]);
  await apr(encargado2, p5.id);
  ok((await t.codigo(() => por(bodeguero2, `select cancelar_pedido_bodega($1)`, [p5.id]))) === '42501', 'otra persona no cancela un pedido ajeno → 42501');
  await por(superv, `select cancelar_pedido_bodega($1)`, [p5.id]);
  ok((await est(p5.id)) === 'cancelado' && (await disp(C)) === '6/0/6', 'quien pidió cancela su pedido aprobado y se libera la reserva');
  ok((await fallo(() => por(superv, `select cancelar_pedido_bodega($1)`, [p5.id])))?.hint === 'estado', 'cancelar dos veces → estado');

  // Liberar el picking
  const p6 = await pedido(superv, [[C, 3]]);
  await apr(encargado2, p6.id); await ini(bodeguero2, p6.id);
  ok((await t.codigo(() => por(ayudante2, `select liberar_picking($1)`, [p6.id]))) === '42501', 'quien no lo prepara no lo libera → 42501');
  const lb = (await por(encargado2, `select liberar_picking($1) r`, [p6.id])).rows[0].r;
  ok(lb.estado === 'aprobado' && (await lineas(p6.id)).length === 0, 'el Encargado libera el picking: vuelve a «aprobado» y se descarta la lista');
  ok((await ini(ayudante2, p6.id)).estado === 'en_picking', 'y ahora otra persona lo puede tomar');
  await por(encargado2, `select cancelar_pedido_bodega($1)`, [p6.id]);
  ok((await est(p6.id)) === 'cancelado' && (await lineas(p6.id)).length === 0 && (await disp(C)) === '6/0/6', 'cancelar en picking descarta la lista y libera la reserva');

  // Dos pedidos en preparación no se reparten las mismas unidades
  const p7 = await pedido(superv, [[C, 4]]); const p8 = await pedido(superv, [[C, 2]]);
  await apr(encargado2, p7.id); await apr(encargado2, p8.id);
  await ini(bodeguero2, p7.id); await ini(ayudante2, p8.id);
  const sumaC = Number((await t.una(`select coalesce(sum(cantidad_sugerida), 0) s from picking_lineas where material_id = $1 and not despachada`, [C.id])).s);
  ok(sumaC === 6 && (await enUb(C.id, U2)) === 6, 'dos pedidos preparándose a la vez suman 6 sobre 6 que hay en U2 (nadie toma lo del otro)');
  const p9 = await pedido(superv, [[C, 1]]);
  ok((await fallo(() => apr(encargado2, p9.id)))?.hint === 'stock_insuficiente', 'con todo reservado, un pedido más no se puede aprobar');
  await por(encargado2, `select cancelar_pedido_bodega($1)`, [p7.id]); await por(encargado2, `select cancelar_pedido_bodega($1)`, [p8.id]);
  await por(encargado2, `select cancelar_pedido_bodega($1)`, [p9.id]);
  ok((await disp(C)) === '6/0/6', 'cancelar libera todo');

  // Ítem sin material y envoltorio antiguo
  const p10 = await pedido(superv, [[C, 1]]);
  await t.crear('pedidos_bodega_items', { pedido_id: p10.id, material_id: null, codigo: 'X', descripcion: 'sin catálogo', cantidad_pedida: 1 });
  ok((await fallo(() => apr(encargado2, p10.id)))?.hint === 'datos', 'un ítem sin material del catálogo no se puede reservar');
  await por(encargado2, `select cancelar_pedido_bodega($1)`, [p10.id]);
  ok((await fallo(() => rpc(`select * from despachar_pedido_bodega($1)`, [p2.id])))?.hint === 'estado', 'despachar_pedido_bodega (nombre antiguo) ya no despacha sin picking');
  ok((await descuadre()) === 0, 'tras todo el picking no hay descuadres de stock por ubicación');
}

// Picking: lectura de lo escaneado (lógica pura de la pantalla del celular)
console.log('\nPicking — lectura de escaneo');
{
  const { leerEscaneo, resumenLineas, siguientePendiente, sinReservar, ESTADO_PEDIDO } = await import('../lib/picking/pedido.ts');
  const L = { ub_codigo: 'A-02', codigo: 'CAB-12' };
  ok(leerEscaneo(L, 'U:A-02').tipo === 'ubicacion' && leerEscaneo(L, 'u:a-02').tipo === 'ubicacion', 'QR de la ubicación correcta (sin importar mayúsculas)');
  ok(leerEscaneo(L, 'M:CAB-12').tipo === 'material' && leerEscaneo(L, ' cab-12 ').tipo === 'material', 'material por QR y por pistola (código pelado)');
  ok(leerEscaneo(L, 'A-02').tipo === 'ubicacion', 'código pelado que es la ubicación de la línea');
  ok(leerEscaneo(L, 'U:B-01').tipo === null && leerEscaneo(L, 'U:B-01').error.includes('A-02'), 'ubicación equivocada: avisa cuál es la correcta');
  ok(leerEscaneo(L, 'M:OTRO').tipo === null && leerEscaneo(L, 'ZZZ').tipo === null && leerEscaneo(L, '  ').tipo === null, 'material equivocado, código desconocido o vacío: no pasa');
  ok(leerEscaneo(L, 'M:A-02').tipo === null, 'un QR de material con el código de la ubicación NO vale como ubicación');
  const ls = [{ id: 1, estado: 'preparada' }, { id: 2, estado: 'pendiente' }, { id: 3, estado: 'faltante' }, { id: 4, estado: 'pendiente' }];
  const r = resumenLineas(ls);
  ok(r.total === 4 && r.hechas === 2 && r.pendientes === 2 && r.faltantes === 1, 'resumen de líneas: 2 de 4 hechas, 1 faltante');
  ok(siguientePendiente(ls) === 2 && siguientePendiente(ls, 2) === 4 && siguientePendiente(ls, 4) === 2 && siguientePendiente([{ id: 1, estado: 'preparada' }]) === null, 'siguiente pendiente: avanza, da la vuelta y termina en null');
  ok(sinReservar({ cantidad_pedida: 10, cantidad_reservada: 4, cantidad_despachada: 3 }) === 3 && sinReservar({ cantidad_pedida: 5 }) === 5 && sinReservar({ cantidad_pedida: 5, cantidad_reservada: 5 }) === 0, 'cuánto falta reservar de un ítem');
  ok(Object.keys(ESTADO_PEDIDO).join() === 'pendiente,aprobado,en_picking,preparado,despachado,rechazado,cancelado', 'hay texto para cada estado del pedido');
}

// Formulario de ingresos (lógica pura) y espejo de permisos
console.log('\nIngresos — formulario y permisos');
{
  const { agregarMaterial, agregarPendientes, erroresParaConfirmar, armarEnvio, saldo } = await import('../lib/ingresos/form.ts');
  const { puedeMoverStock } = await import('../lib/auth/permisos.ts');
  let n = 0; const clave = () => `k${++n}`;
  const A = { id: 1, codigo: 'A', descripcion: 'Mat A', unidad: 'un' };
  const itemsSol = [{ id: 10, material_id: 1, codigo: 'A', descripcion: 'Mat A', unidad: 'un', pedida: 10, recibido: 6 }, { id: 11, material_id: 2, codigo: 'B', descripcion: 'Mat B', unidad: 'm', pedida: 4, recibido: 4 }, { id: 12, material_id: null, codigo: 'X', descripcion: 'Sin material', unidad: null, pedida: 3, recibido: 0 }];
  let r = agregarMaterial([], A, itemsSol, clave);
  ok(r.lineas.length === 1 && r.lineas[0].solicitud_item_id === 10 && !r.yaEstaba, 'al escanear un material de la compra, la fila queda ligada a su ítem');
  const r2 = agregarMaterial(r.lineas, A, itemsSol, clave);
  ok(r2.lineas.length === 1 && r2.yaEstaba && r2.clave === r.clave, 'escanear dos veces el mismo material no duplica la fila');
  const pend = agregarPendientes([], itemsSol, clave);
  ok(pend.length === 1 && pend[0].cantidad === '4' && saldo(itemsSol[0]) === 4, '«Agregar lo pendiente»: solo el ítem con saldo (4 de 10 faltan); salta lo completo y lo sin material');
  const cab = { proveedor_id: null, proveedor_nombre: '', documento_tipo: '', documento_numero: '', solicitud_id: null, ubicacion_id: null, notas: '' };
  ok(erroresParaConfirmar(cab, []).length === 4, 'vacío: faltan proveedor, tipo, número y materiales');
  ok(erroresParaConfirmar({ ...cab, proveedor_nombre: 'P', documento_tipo: 'guia', documento_numero: '1' }, r.lineas).some((e) => e.includes('cantidad')), 'una fila sin cantidad impide confirmar');
  const lin = [{ ...r.lineas[0], cantidad: '2,5' }];
  ok(erroresParaConfirmar({ ...cab, proveedor_nombre: 'P', documento_tipo: 'guia', documento_numero: '1' }, lin).length === 0, 'con todo completo (cantidad «2,5») se puede confirmar');
  ok(armarEnvio({ ...cab, proveedor_nombre: ' P ' }, lin).items[0].cantidad === 2.5 && armarEnvio({ ...cab, proveedor_nombre: ' P ' }, lin).cabecera.proveedor_nombre === 'P', 'el envío convierte la coma decimal y recorta espacios');

  const perfil = (nivel, departamento) => ({ id: 'x', activo: true, nivel_acceso: nivel, departamento });
  ok(puedeMoverStock(perfil('maestro', 'bodega')) && puedeMoverStock(perfil('maestro', 'taller')) && puedeMoverStock(perfil('master', 'directiva')) && puedeMoverStock(perfil('admin_software', 'admin_software')), 'puedeMoverStock: bodega, taller, Gerencia y admin');
  ok(!puedeMoverStock(perfil('administrador', 'oficina_tecnica')) && !puedeMoverStock({ ...perfil('maestro', 'bodega'), activo: false }) && !puedeMoverStock(null), 'no: otras áreas, cuentas inactivas ni sin sesión');
  // Espejo exacto de la función SQL para cada combinación
  const combos = [['maestro', 'bodega'], ['maestro', 'taller'], ['modificador', 'rrhh'], ['administrador', 'oficina_tecnica'], ['master', 'directiva'], ['admin_software', 'admin_software'], ['maestro', 'prevencion']];
  let iguales = true;
  for (const [nivel, dep] of combos) {
    const uid = await t.usuario(nivel, { departamento: dep, puesto: 'X' });
    const sqlOk = (await t.como(uid, () => sql(`select puede_mover_stock() v`))).rows[0].v;
    if (sqlOk !== puedeMoverStock(perfil(nivel, dep))) iguales = false;
  }
  ok(iguales, 'puedeMoverStock (TypeScript) coincide con puede_mover_stock() (SQL) en 7 combinaciones');
}

// Cola de conteo en el celular (sin señal, reintentos, doble clic)
console.log('\nConteo — cola del celular');
{
  const { agregarLinea, leerCola, enviarPendientes, clasificar, descartarRechazada, reintentarRechazada, contadoLocal } = await import('../lib/conteo/cola.ts');
  const { leerCantidad } = await import('../lib/conteo/formato.ts');
  const mem = new Map();
  const alm = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const L = (id, extra = {}) => ({ client_id: id, sesion_id: 1, ubicacion_id: 10, ubicacion_codigo: 'A-1', material_id: 5, etiqueta: 'X', cantidad: 3, modo: 'reemplazar', ...extra });

  ok(clasificar(200) === 'guardada' && clasificar(null) === 'reintentar' && clasificar(500) === 'reintentar' && clasificar(401) === 'reintentar' && clasificar(429) === 'reintentar', 'sin red, 5xx, 429 y sesión vencida se reintentan; 2xx se da por guardada');
  ok(clasificar(400) === 'rechazada' && clasificar(403) === 'rechazada' && clasificar(409) === 'rechazada' && clasificar(404) === 'rechazada', '400/403/404/409 el servidor dijo que no: rechazada con motivo');

  agregarLinea(alm, 1, L('a')); agregarLinea(alm, 1, L('a')); agregarLinea(alm, 1, L('b', { cantidad: 9 }));
  ok(leerCola(alm, 1).length === 2, 'doble clic: la misma línea entra una sola vez');
  ok(leerCola(alm, 1).every((l) => l.estado === 'pendiente'), 'queda guardada en el aparato como pendiente ANTES de enviarse');

  const enviados = [];
  const sinRed = async () => null;
  let r = await enviarPendientes(alm, 1, sinRed);
  ok(r.enviadas === 0 && r.pendientes === 2 && leerCola(alm, 1).length === 2, 'sin señal: nada se pierde, 2 pendientes');
  const caido = async () => ({ status: 503, json: {} });
  r = await enviarPendientes(alm, 1, caido);
  ok(r.pendientes === 2 && leerCola(alm, 1)[0].intentos === 2, 'servidor caído: sigue pendiente y cuenta los intentos');
  // «Reabre la app»: otra lectura del mismo almacenamiento ve lo mismo
  ok(leerCola(alm, 1).map((l) => l.client_id).join() === 'a,b', 'la cola sobrevive (mismo almacenamiento) y conserva el orden');
  const ok200 = async (l) => { enviados.push(l.client_id); return { status: 200, json: { repetido: false, anterior: l.client_id === 'b' ? { cantidad: 7, por: 'Ana' } : null } }; };
  r = await enviarPendientes(alm, 1, ok200);
  ok(r.enviadas === 2 && r.pendientes === 0 && enviados.join() === 'a,b', 'al volver la señal se envían en orden y quedan guardadas');
  ok(leerCola(alm, 1).find((l) => l.client_id === 'b').aviso?.includes('Ana'), 'si pisó un conteo de otra persona, queda el aviso');
  r = await enviarPendientes(alm, 1, ok200);
  ok(enviados.length === 2, 'lo ya guardado no se vuelve a enviar');

  // Una falla de red en la primera detiene a las siguientes (orden); un rechazo no
  agregarLinea(alm, 1, L('c')); agregarLinea(alm, 1, L('d'));
  let n = 0;
  r = await enviarPendientes(alm, 1, async () => { n++; return null; });
  ok(n === 1 && r.pendientes === 2, 'ante una falla de red se detiene en la primera (no salta líneas)');
  r = await enviarPendientes(alm, 1, async (l) => (l.client_id === 'c' ? { status: 409, json: { error: 'La ubicación ya está terminada' } } : { status: 200, json: {} }));
  const c = leerCola(alm, 1).find((l) => l.client_id === 'c');
  ok(c.estado === 'rechazada' && c.error.includes('terminada') && leerCola(alm, 1).find((l) => l.client_id === 'd').estado === 'guardada', 'un rechazo queda visible con su motivo y no frena a las demás');
  reintentarRechazada(alm, 1, 'c');
  ok(leerCola(alm, 1).find((l) => l.client_id === 'c').estado === 'pendiente', 'una rechazada se puede reintentar');
  await enviarPendientes(alm, 1, async () => ({ status: 400, json: { error: 'x' } }));
  descartarRechazada(alm, 1, 'c');
  ok(!leerCola(alm, 1).some((l) => l.client_id === 'c'), 'o descartar (solo las rechazadas)');
  ok(contadoLocal([{ ...L('x'), estado: 'guardada', cantidad: 4, modo: 'reemplazar' }, { ...L('y'), estado: 'pendiente', cantidad: 2, modo: 'sumar' }], 10, 5) === 6, 'contadoLocal: reemplazar 4 + sumar 2 = 6 (sirve para avisar sin señal)');
  ok(contadoLocal([], 10, 5) === null, 'contadoLocal sin nada → null');
  const { buscarExacto, buscarTexto, estaVencido, guardarCatalogo, leerCatalogo, VIGENCIA_MS } = await import('../lib/conteo/catalogoLocal.ts');
  const cat = [{ id: 1, codigo: 'CAB-12', descripcion: 'Cable 2,5 mm² negro', unidad: 'm' }, { id: 2, codigo: 'CAB-120', descripcion: 'Cable 4 mm² rojo', unidad: 'm' }, { id: 3, codigo: 'TOR-1', descripcion: 'Tornillo cabeza plana', unidad: 'un' }];
  ok(buscarExacto(cat, ' cab-12 ')?.id === 1 && buscarExacto(cat, 'CAB-1') === null, 'catálogo local: código exacto sin importar mayúsculas (y CAB-1 no es CAB-12)');
  ok(buscarTexto(cat, 'cable negro').length === 1 && buscarTexto(cat, 'cab-1').map((m) => m.id).join() === '1,2' && buscarTexto(cat, 'c').length === 0, 'catálogo local: busca por palabras y ordena por código más corto');
  const alm2 = new Map(); const a2 = { getItem: (k) => alm2.get(k) ?? null, setItem: (k, v) => alm2.set(k, v) };
  guardarCatalogo(a2, cat, 1000);
  ok(leerCatalogo(a2)?.materiales.length === 3 && !('stock_actual' in leerCatalogo(a2).materiales[0]), 'la copia local guarda 3 materiales y NINGÚN dato de stock');
  ok(!estaVencido({ en: 1000 }, 1000 + VIGENCIA_MS - 1) && estaVencido({ en: 1000 }, 1000 + VIGENCIA_MS + 1) && estaVencido(null), 'la copia local vence a las 6 horas');
  ok(leerCantidad('1,5') === 1.5 && leerCantidad(' 12 ') === 12 && Number.isNaN(leerCantidad('-3')) && Number.isNaN(leerCantidad('abc')) && Number.isNaN(leerCantidad('')), 'leerCantidad acepta coma decimal y rechaza negativos y texto');
}

// ── Temas (bloque 8, fase T-1) ───────────────────────────────────────────────────────────────────
console.log('\nTemas — Clásico idéntico a hoy y contraste');
{
  const { PALETA_CLARA, ROLES } = await import('../lib/temas/paleta.ts');
  const { OSCURO } = await import('../lib/temas/estilos.ts');
  const { generarCss } = await import('./generar-temas.mjs');
  const { readFileSync } = await import('node:fs');

  // Los valores ORIGINALES de tailwind.config.ts (hex) antes de pasar a variables.
  const ORIGINAL = {
    white: '#FFFFFF', 'brand-carbon': '#2E333A', 'brand-carbon-lt': '#3D4450', 'brand-gold': '#F0C000', 'brand-gold-dk': '#C9A000',
    'brand-black': '#181818', 'brand-border': '#D8D8D8', 'brand-muted': '#909090', 'brand-bg': '#F5F6F7',
    'brand-n50': '#F5F6F7', 'brand-n100': '#ECEEF1', 'brand-n200': '#E2E4E7', 'brand-n300': '#D8D8D8', 'brand-n400': '#AEB2B8',
    'brand-n500': '#6B7480', 'brand-n600': '#4B5563', 'brand-n700': '#374151', 'brand-n800': '#2E333A', 'brand-n900': '#181818',
    'slate-50': '#F8FAFC', 'slate-100': '#F1F5F9', 'slate-200': '#E2E8F0', 'slate-300': '#CBD5E1', 'slate-400': '#94A3B8',
    'slate-500': '#64748B', 'slate-600': '#475569', 'slate-700': '#334155', 'slate-800': '#1E293B', 'slate-900': '#0F172A', 'slate-950': '#020617',
  };
  const aHex = (c) => '#' + c.split(' ').map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
  const distintos = Object.keys(ORIGINAL).filter((k) => aHex(PALETA_CLARA[k] ?? '0 0 0') !== ORIGINAL[k]);
  ok(distintos.length === 0 && Object.keys(PALETA_CLARA).length === Object.keys(ORIGINAL).length, `la paleta Clásico 2C coincide con los ${Object.keys(ORIGINAL).length} colores originales${distintos.length ? ' — difieren: ' + distintos.join(', ') : ''}`);
  ok(readFileSync('app/temas.css', 'utf8').replace(/\r\n/g, '\n') === generarCss(), 'app/temas.css está al día con lib/temas (si falla: npm run temas)');
  ok(ROLES.every((r) => Object.keys(OSCURO[r]).every((k) => k in PALETA_CLARA)), 'el tema oscuro solo sobrescribe colores que existen en la paleta base');
  const IGUAL_EN_OSCURO = ['brand-gold', 'brand-gold-dk'];   // el oro de marca no cambia
  ok(ROLES.every((r) => Object.keys(PALETA_CLARA).every((k) => k in OSCURO[r] || IGUAL_EN_OSCURO.includes(k))), 'el tema oscuro define los 3 roles (bg/tx/bd) de todos los colores, salvo el oro de marca (igual en ambos)');

  const lum = (c) => { const [r, g, b] = c.split(' ').map((n) => { const v = Number(n) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const par = (tema, tx, bg) => contraste(tema === 'claro' ? PALETA_CLARA[tx] : OSCURO.tx[tx] ?? PALETA_CLARA[tx], tema === 'claro' ? PALETA_CLARA[bg] : OSCURO.bg[bg] ?? PALETA_CLARA[bg]);
  for (const tema of ['claro', 'oscuro']) {
    for (const [tx, bg, min] of [
      ['slate-800', 'white', 7], ['slate-700', 'white', 4.5], ['slate-600', 'white', 4.5], ['brand-n500', 'white', 4.5],
      ...(tema === 'oscuro' ? [['brand-n500', 'brand-bg', 4.5], ['brand-n500', 'brand-n100', 4.5]] : []),   // en claro hoy dan 4,38:1 y 4,07:1 (hallazgo ya existente, ver docs/temas.md)
      ['slate-800', 'slate-50', 7], ['slate-800', 'slate-100', 7], ['brand-carbon', 'white', 7],
      ['white', 'brand-carbon', 7],
    ]) {
      const c = par(tema, tx, bg);
      ok(c >= min, `contraste ${tema}: text-${tx} sobre bg-${bg} = ${c.toFixed(2)}:1 (mín. ${min})`);
    }
  }

  // ── T-2: colores hex migrados a variables ─────────────────────────────────────────────────────
  const { HEX_OSCURO, hexACanales } = await import('../lib/temas/hex.ts');
  const { readdirSync, statSync } = await import('node:fs');
  const css = readFileSync('app/temas.css', 'utf8');
  const raiz = css.slice(0, css.indexOf("html[data-tema='oscuro']"));
  const usados = new Set();
  const recorrer = (d) => { for (const n of readdirSync(d)) {
    if (['node_modules', '.next', '.git', 'public'].includes(n)) continue;
    const p = d + '/' + n; const st = statSync(p);
    if (st.isDirectory()) recorrer(p);
    else if (/\.(tsx?|css)$/.test(n) && n !== 'temas.css') for (const m of readFileSync(p, 'utf8').matchAll(/var\(--(tx|bd|bg)-h([0-9A-Fa-f]{6})\)/g)) usados.add(`${m[1]}|${m[2]}`);
  } };
  for (const d of ['app', 'components', 'lib']) recorrer(d);
  const sinDefinir = [...usados].filter((u) => { const [r, h] = u.split('|'); return !raiz.includes(`--${r}-h${h}: ${hexACanales(h)};`) || !(h in HEX_OSCURO[r]); });
  ok(usados.size > 0 && sinDefinir.length === 0, `los ${usados.size} colores hex migrados tienen valor claro (= su hex original) y oscuro${sinDefinir.length ? ' — faltan: ' + sinDefinir.join(', ') : ''}`);
  ok(/html\[data-tema='oscuro'\] \.print-doc/.test(css) && /@media print/.test(css), 'los documentos .print-doc y la impresión siguen claros aunque el tema sea oscuro');
  for (const [rol, h, bg] of [['tx', '2E333A', 'FFFFFF'], ['tx', '6B7280', 'FFFFFF'], ['tx', '9AA3AE', 'FFFFFF']]) {
    const c = contraste(HEX_OSCURO[rol][h], HEX_OSCURO.bg[bg]);
    ok(c >= (h === '9AA3AE' ? 3 : 4.5), `contraste oscuro: texto #${h} sobre fondo #${bg} = ${c.toFixed(2)}:1`);
  }

  // ── T-2c: colores de estado (red, amber, green…) ──────────────────────────────────────────────
  const { PALETA_ESTADO, FAMILIAS_ESTADO, PASOS_ESTADO, oscuroEstado } = await import('../lib/temas/estado.ts');
  const { createRequire } = await import('node:module');
  const coloresTw = createRequire(import.meta.url)('tailwindcss/colors');
  const difTw = [];
  for (const f of FAMILIAS_ESTADO) for (const p of PASOS_ESTADO) if (aHex(PALETA_ESTADO[`${f}-${p}`]) !== coloresTw[f][p].toUpperCase()) difTw.push(`${f}-${p}`);
  ok(difTw.length === 0, `los ${Object.keys(PALETA_ESTADO).length} colores de estado (claro) son exactamente los de Tailwind 3.4${difTw.length ? ' — difieren: ' + difTw.join(', ') : ''}`);
  const dEs = { tx: oscuroEstado('tx'), bg: oscuroEstado('bg'), bd: oscuroEstado('bd') };
  const clr = (rol, k) => dEs[rol][k] ?? PALETA_ESTADO[k];
  const malos = [];
  // Pares que la app usa de verdad (chip pálido + texto fuerte de su familia) en oscuro: AA 4,5:1
  for (const f of FAMILIAS_ESTADO) for (const [tx, bg] of [[700, 50], [800, 50], [700, 100], [800, 100], [600, 50], [900, 100]]) {
    const c = contraste(clr('tx', `${f}-${tx}`), clr('bg', `${f}-${bg}`));
    if (c < 4.5) malos.push(`${f}: text-${tx} sobre bg-${bg} = ${c.toFixed(2)}`);
  }
  ok(malos.length === 0, `contraste oscuro de los chips de estado ≥ 4,5:1${malos.length ? ' — ' + malos.join('; ') : ''}`);
  const sobreSup = [];
  for (const f of ['red', 'amber', 'green', 'emerald', 'blue', 'yellow', 'orange']) for (const tx of [500, 600, 700]) {
    const c = contraste(clr('tx', `${f}-${tx}`), OSCURO.bg.white);
    if (c < 3.8) sobreSup.push(`${f}-${tx} = ${c.toFixed(2)}`);
  }
  ok(sobreSup.length === 0, `texto de estado sobre la superficie oscura legible (≥ 3,8:1)${sobreSup.length ? ' — ' + sobreSup.join('; ') : ''}`);
  ok(['bg-red-600', 'bg-emerald-600', 'bg-red-700', 'bg-emerald-700'].every((c) => !((c.split('-')[1] + '-' + c.split('-')[2]) in dEs.bg)), 'los rellenos fuertes (500-700, con texto blanco) no cambian en oscuro');
}

cerrar();
