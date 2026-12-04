// Prueba de la sincronización con ML y Tiendanube simulados y una base SQLite en memoria.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker, { _test } from './src/index.js';
const { sync } = _test;

// --- D1 de mentira sobre node:sqlite
const db = new DatabaseSync(':memory:');
db.exec(fs.readFileSync('data/esquema.sql', 'utf8'));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  first: async () => db.prepare(sql).get(...args) ?? null,
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  _run: () => { const p = db.prepare(sql); if (/^\s*select/i.test(sql)) return { results: p.all(...args), meta: { changes: 0 } }; const r = p.run(...args); return { meta: { changes: Number(r.changes) } }; },
});
const DB = { prepare: sql => stmt(sql), batch: async sts => { db.exec('BEGIN'); try { const o = sts.map(s => s._run()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };

// --- ML y TN de mentira
const ml = {
  MLA1: { id: 'MLA1', status: 'active', available_quantity: 45, variations: [] },
  MLA2: { id: 'MLA2', status: 'active', available_quantity: 99, variations: [{ id: 21, available_quantity: 48 }, { id: 22, available_quantity: 7 }] },
  MLA3: { id: 'MLA3', status: 'active', available_quantity: 10, variations: [], user_product_id: 'UP1' },
  MLA4: { id: 'MLA4', status: 'active', available_quantity: 10, variations: [], user_product_id: 'UP1' },
  MLA5: { id: 'MLA5', status: 'active', available_quantity: 30, variations: [], shipping: { logistic_type: 'fulfillment' } },
  MLA6: { id: 'MLA6', status: 'active', available_quantity: 20, variations: [] },
};
const tn = {
  100: { id: 100, variants: [{ id: 1001, stock: null }, { id: 1002, stock: 4 }] },
  200: { id: 200, variants: [{ id: 2001, stock: 10 }] },
  300: { id: 300, variants: [{ id: 3001, stock: 5 }] },
};
let orders = {}, writes = [], failPut = null, staleFor = null;
const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); const method = opts.method || 'GET'; let m;
  if (url.includes('api.telegram.org')) return J({ ok: true });
  if ((url.includes('/items?ids=') || url.includes('/items/bulk?ids='))) {
    return J(url.match(/ids=([^&]+)/)[1].split(',').map(i => ml[i] ? { id: i, status_code: 200, body: structuredClone(staleFor && staleFor.id === i ? staleFor.body : ml[i]) } : { id: i, status_code: 404, body: {} }));
  }
  if (method === 'PUT' && (m = url.match(/\/items\/(MLA\d+)(?:\/variations\/(\d+))?$/))) {
    if (failPut === m[1]) return J({ message: 'item paused by ML' }, 400);
    const n = JSON.parse(opts.body).available_quantity; writes.push(`ML ${m[1]}${m[2] ? ' v' + m[2] : ''}=${n}`);
    if (m[2]) ml[m[1]].variations.find(v => String(v.id) === m[2]).available_quantity = n; else ml[m[1]].available_quantity = n;
    return J({});
  }
  if ((m = url.match(/\/products\/(\d+)\/variants\/(\d+)$/)) && method === 'PUT') {
    const n = JSON.parse(opts.body).stock; writes.push(`TN ${m[1]} v${m[2]}=${n}`);
    tn[m[1]].variants.find(v => String(v.id) === m[2]).stock = n; return J({});
  }
  if ((m = url.match(/\/products\/(\d+)\?/))) return tn[m[1]] ? J(structuredClone(tn[m[1]])) : J({}, 404);
  if (url.includes('/products?page=')) return /page=1&/.test(url) ? J(Object.values(tn).map(p => structuredClone(p))) : J({}, 404);
  if ((m = url.match(/\/orders\/(\d+)\?/))) return J(orders[m[1]]);
  if (url.includes('/orders?')) return J(Object.values(orders));
  throw new Error('fetch no simulado: ' + method + ' ' + url);
};
const kv = new Map([['ml_access', 'AT']]);
const env = { DB, KV: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) },
  ML_SELLER_ID: '1', ML_CLIENT_ID: 'c', ADMIN_KEY: 'k', TN_TOKEN: 't', TN_STORE_ID: '9', SYNC_MODE: 'on' };

db.exec(`INSERT INTO grupo (id, nombre) VALUES (1,'Plato A'),(2,'Globo UP'),(3,'Con Full');
INSERT INTO miembro (grupo_id, plat, item, var, nombre) VALUES
 (1,'ML','MLA1','','pub 1'),(1,'ML','MLA2','21','pub 2 v21'),(1,'TN','100','1001','tn sin control'),(1,'TN','100','1002','tn con 4'),
 (2,'ML','MLA3','','up a'),(2,'ML','MLA4','','up b'),(2,'TN','200','2001','tn globo'),
 (3,'ML','MLA5','','full'),(3,'ML','MLA6','','normal'),(3,'TN','300','3001','tn');`);

let fails = 0, clock = Date.now();
const realNow = Date.now; Date.now = () => clock;
const later = min => { clock += min * 60000; };
const g = id => db.prepare('SELECT stock FROM grupo WHERE id = ?').get(id).stock;
const stocks = () => `A=${ml.MLA1.available_quantity} B=${ml.MLA2.variations[0].available_quantity} X=${tn[100].variants[0].stock} Y=${tn[100].variants[1].stock}`;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'OK  ' : 'FALLA'} ${name}${extra ? '  → ' + extra : ''}`); };
const take = () => { const w = writes; writes = []; return w.sort().join(', '); };

// 1. Simulación: no escribe nada
let r = await sync.parte(env, 0, 'simular');
ok('simular no escribe', take() === '' && g(1) === null, `${r.filas.length} filas`);
ok('simular propone el stock más alto de ML', r.filas.find(f => f[0] === 1)[2] === 48);

// 2. Apagado: arrancar se niega y los avisos no hacen nada
env.SYNC_MODE = 'off';
let err = null; try { await sync.parte(env, 0, 'arrancar'); } catch (e) { err = e; }
await sync.onMlItems(env, ['MLA1']);
ok('apagado no arranca ni escribe', !!err && take() === '' && g(1) === null);
env.SYNC_MODE = 'on';

// 3. Antes del arranque, un aviso no toca nada
await sync.onMlItems(env, ['MLA1']);
ok('grupo sin arrancar no se toca', take() === '' && g(1) === null);

// 4. Arranque
r = await sync.parte(env, 0, 'arrancar');
ok('arranque grupo 1 con el más alto', g(1) === 48 && stocks() === 'A=48 B=48 X=48 Y=48', stocks());
ok('arranque grupo 2', g(2) === 10 && take().includes('ML MLA1=48'));
ok('Full se omite y el resto arranca', g(3) === 20 && ml.MLA5.available_quantity === 30 && tn[300].variants[0].stock === 20);
ok('arranque termina', r.fin === true || (await sync.parte(env, r.ultimo, 'arrancar')).fin === true);
later(5);

// 5. Venta en ML (publicación A baja 1)
ml.MLA1.available_quantity = 47;
await sync.onMlItems(env, ['MLA1']);
ok('venta en ML se copia al resto', g(1) === 47 && stocks() === 'A=47 B=47 X=47 Y=47', take());
later(5);

// 6. El aviso que genera nuestra propia escritura no cambia nada
await sync.onMlItems(env, ['MLA2']);
ok('aviso propio no hace nada', g(1) === 47 && take() === '');

// 7. Venta en Tiendanube (pedido de 2 unidades)
tn[100].variants[1].stock = 45; orders[1] = { id: 1, products: [{ variant_id: 1002, product_id: 100, quantity: 2 }] };
await sync.onTn(env, { event: 'order/created', id: 1 });
ok('venta en TN se copia a ML', g(1) === 45 && stocks() === 'A=45 B=45 X=45 Y=45', take());
later(5);

// 8. Ventas a la vez en ML y en TN: se suman
ml.MLA2.variations[0].available_quantity = 44; tn[100].variants[0].stock = 43;
await sync.onMlItems(env, ['MLA2']);
ok('ventas simultáneas se suman', g(1) === 42 && stocks() === 'A=42 B=42 X=42 Y=42', take());
later(5);

// 9. Reposición en ML
ml.MLA1.available_quantity = 100;
await sync.onMlItems(env, ['MLA1']);
ok('reposición en ML sube todo', g(1) === 100 && stocks() === 'A=100 B=100 X=100 Y=100', take());
later(5);

// 10. Subir el stock en Tiendanube se ignora y se pisa
tn[100].variants[0].stock = 500;
await sync.onTn(env, { event: 'product/updated', id: 100 });
ok('subida en TN se pisa', g(1) === 100 && tn[100].variants[0].stock === 100, take());
later(5);

// 11. Publicaciones de ML que comparten stock (mismo user_product_id): la venta cuenta una vez
ml.MLA3.available_quantity = 8; ml.MLA4.available_quantity = 8;
await sync.onMlItems(env, ['MLA3']);
ok('stock compartido en ML no se cuenta doble', g(2) === 8 && tn[200].variants[0].stock === 8, take());
later(5);

// 12. Si ML rechaza una escritura, queda pendiente y se reintenta sin contar de nuevo
failPut = 'MLA1'; tn[100].variants[1].stock = 99;
await sync.onTn(env, { event: 'product/updated', id: 100 });
ok('escritura fallida queda pendiente', g(1) === 99 && ml.MLA1.available_quantity === 100 && db.prepare("SELECT pend FROM miembro WHERE item='MLA1'").get().pend === 1, take());
failPut = null; later(15);
r = await sync.tick(env);
ok('el cron reintenta y no descuenta de más', g(1) === 99 && stocks() === 'A=99 B=99 X=99 Y=99', `${take()} | ${JSON.stringify(r)}`);
later(5);

// 13. Lectura vieja justo después de escribir: no se toma como reposición
ml.MLA1.available_quantity = 98;                       // venta real
await sync.onMlItems(env, ['MLA1']);                   // todo queda en 98
take();
staleFor = { id: 'MLA2', body: { ...ml.MLA2, variations: [{ id: 21, available_quantity: 99 }, { id: 22, available_quantity: 7 }] } };
later(0.5);
await sync.onMlItems(env, ['MLA2']);                   // ML devuelve el valor viejo (99)
ok('lectura vieja dentro de los 2 minutos no revierte la venta', g(1) === 98 && take() === '');
staleFor = null; later(5);
await sync.tick(env);
ok('después sigue todo igual', g(1) === 98 && stocks() === 'A=98 B=98 X=98 Y=98', take());

// 14. Stock no baja de cero
tn[100].variants[1].stock = 0; ml.MLA1.available_quantity = 0; later(5);
await sync.onMlItems(env, ['MLA1']);
ok('nunca queda negativo', g(1) === 0 && stocks() === 'A=0 B=0 X=0 Y=0', take());

// 14b. Tope de stock: arranque y reposición no pasan de SYNC_MAX
env.SYNC_MAX = '100';
db.exec(`INSERT INTO grupo (id, nombre) VALUES (4,'Con tope'); INSERT INTO miembro (grupo_id, plat, item, var, nombre) VALUES (4,'ML','MLA7','','alta'),(4,'ML','MLA8','','baja'),(4,'TN','400','4001','tn');`);
ml.MLA7 = { id: 'MLA7', status: 'active', available_quantity: 989, variations: [] };
ml.MLA8 = { id: 'MLA8', status: 'active', available_quantity: 10, variations: [] };
tn[400] = { id: 400, variants: [{ id: 4001, stock: null }] };
await sync.probar(env, 4);
ok('arranque con tope', g(4) === 100 && ml.MLA7.available_quantity === 100 && ml.MLA8.available_quantity === 100 && tn[400].variants[0].stock === 100, take());
later(5); ml.MLA8.available_quantity = 97;
await sync.onMlItems(env, ['MLA8']);
ok('venta debajo del tope', g(4) === 97 && ml.MLA7.available_quantity === 97, take());
later(5); ml.MLA7.available_quantity = 500;
await sync.onMlItems(env, ['MLA7']);
ok('reposición por encima del tope queda en el tope', g(4) === 100 && ml.MLA7.available_quantity === 100 && ml.MLA8.available_quantity === 100 && tn[400].variants[0].stock === 100, take());
later(5); ml.MLA7.available_quantity = 400;
await sync.onMlItems(env, ['MLA7']);
ok('estando en el tope, subir de nuevo se vuelve a bajar', g(4) === 100 && ml.MLA7.available_quantity === 100, take());
delete env.SYNC_MAX;

// 15. Rutas
const ctx = { waitUntil: p => (ctx.p = p) };
let res = await worker.fetch(new Request('https://x/sync/estado?key=k'), env, ctx);
const est = await res.json();
ok('/sync/estado', est.grupos === 4 && est.grupos_arrancados === 4 && est.ultimos_cambios.length > 3, `${est.modo}, errores ${est.con_error}`);
res = await worker.fetch(new Request('https://x/sync/estado'), env, ctx);
ok('/sync sin clave', res.status === 401);
res = await worker.fetch(new Request('https://x/sync/simular?key=k'), env, ctx);
ok('/sync/simular devuelve la página', (await res.text()).includes('Simulación del arranque'));
res = await worker.fetch(new Request('https://x/tn/webhook?k=mal', { method: 'POST', body: '{}' }), env, ctx);
ok('/tn/webhook con clave mala no procesa', (await res.text()) === 'ok');
later(5); tn[300].variants[0].stock = 18; orders[2] = { id: 2, products: [{ variant_id: 3001 }] };
res = await worker.fetch(new Request(`https://x/tn/webhook?k=${await sync.tnKey(env)}`, { method: 'POST', body: JSON.stringify({ store_id: 9, event: 'order/created', id: 2 }) }), env, ctx);
await ctx.p;
ok('/tn/webhook procesa el pedido', g(3) === 18 && ml.MLA6.available_quantity === 18 && ml.MLA5.available_quantity === 30, take());

// 16. Respaldo y vuelta atrás
const resp = Object.fromEntries(db.prepare('SELECT plat, item, var, stock FROM respaldo').all().map(r => [`${r.plat} ${r.item} ${r.var}`, r.stock]));
ok('el arranque guardó el stock original', resp['ML MLA1 '] === 45 && resp['ML MLA2 21'] === 48 && resp['TN 100 1001'] === null && resp['TN 100 1002'] === 4 && resp['ML MLA7 '] === 989 && !('ML MLA5 ' in resp), `${Object.keys(resp).length} publicaciones`);
res = await worker.fetch(new Request('https://x/sync/respaldo?key=k'), env, ctx);
const csvTxt = await res.text();
ok('/sync/respaldo baja el CSV', csvTxt.includes('stock_antes') && csvTxt.includes('sin control') && csvTxt.split('\n').length === Object.keys(resp).length + 1);
err = null; try { await sync.parte(env, 0, 'restaurar'); } catch (e) { err = e; }
ok('no restaura con la sincronización encendida', !!err);
env.SYNC_MODE = 'off'; take();
let desde = 0, vueltas = 0, rr;
do { rr = await sync.parte(env, desde, 'restaurar'); desde = rr.ultimo; vueltas++; } while (!rr.fin && vueltas < 20);
ok('restaurar devuelve todo al stock original', ml.MLA1.available_quantity === 45 && ml.MLA2.variations[0].available_quantity === 48 && tn[100].variants[0].stock === null && tn[100].variants[1].stock === 4
  && ml.MLA3.available_quantity === 10 && ml.MLA6.available_quantity === 20 && tn[300].variants[0].stock === 5 && ml.MLA7.available_quantity === 989 && ml.MLA8.available_quantity === 10 && tn[400].variants[0].stock === null && rr.errores.length === 0, `${take().split(', ').length} escrituras`);
ok('después de restaurar los grupos quedan sin arrancar', g(1) === null && g(4) === null && db.prepare('SELECT COUNT(*) n FROM miembro WHERE visto IS NOT NULL').get().n === 0);
env.SYNC_MODE = 'on';
await sync.onMlItems(env, ['MLA1']);
ok('y un aviso no toca nada hasta volver a arrancar', take() === '' && g(1) === null);

Date.now = realNow;
console.log(fails ? `\n${fails} pruebas fallaron` : '\nTodo OK');
process.exit(fails ? 1 : 0);
