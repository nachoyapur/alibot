// Prueba del módulo de promos con Mercado Libre y Telegram simulados y una base SQLite en memoria.
import { DatabaseSync } from 'node:sqlite';
import { _test } from './src/index.js';
import { decidir, esPlato, parteOferta, decidirAjuste } from './src/promos.js';
import { AJUSTES, LISTAS } from './src/promos_ajustes.js';
const { promos } = _test;

// --- D1 de mentira sobre node:sqlite
const db = new DatabaseSync(':memory:');
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  first: async () => db.prepare(sql).get(...args) ?? null,
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  _run: () => { const p = db.prepare(sql); if (/^\s*select/i.test(sql)) return { results: p.all(...args), meta: { changes: 0 } }; const r = p.run(...args); return { meta: { changes: Number(r.changes) } }; },
});
const DB = { prepare: sql => stmt(sql), batch: async sts => { db.exec('BEGIN'); try { const o = sts.map(s => s._run()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };

let fails = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'OK  ' : 'FALLA'} ${name}${extra ? '  → ' + extra : ''}`); };

// ------------------------------------------------------------ reglas sueltas
const P = { id: 'P-1', name: 'Día de la Madre' };
const PDS = { title: 'Plato de sitio x20' }; // tope 15% en aportes y relámpago (14/12/2026)
let x = decidir('DEAL', { original_price: 65999, min_discounted_price: 13199.8, max_discounted_price: 62699.05 }, P, { title: 'Modelo Ondas', family_name: 'Platos De Sitio + Porta Servilletas X100' });
ok('plato de sitio por familia va al 15–18% (desde 14/12), redondeado a 499/999', x.sumar && x.redondo && x.precio === 55999 && x.plato, JSON.stringify(x.body));
x = decidir('DEAL', { original_price: 99000, min_discounted_price: 19800, max_discounted_price: 94050 }, P, { title: 'Caja Servilletas Kraft' });
ok('el resto va al 5% (desde 14/12), redondeado a 499/999', x.sumar && x.redondo && x.precio === 93999 && x.body.deal_price === 93999 && x.body.promotion_type === 'DEAL');
ok('detecta "plato de sitio" con mayúsculas, plural y acentos', esPlato('PLATO DE SITIO x20') && esPlato('Set Platos  de  Sitio') && esPlato('', 'pláto de sitio') && !esPlato('Plato pastel sitio web') && !esPlato('Platos doble borde'));
x = decidir('DEAL', { original_price: 10000, min_discounted_price: 2000, max_discounted_price: 8000 }, P, { title: 'Vasos' });
ok('fuera de rango no se suma', !x.sumar && x.motivo === 'fuera del rango de ML');
x = decidir('DEAL', { original_price: 10000, sub_type: 'FIXED_AMOUNT' }, P, { title: 'Vasos' });
ok('precio no editable no se suma', !x.sumar);
x = decidir('SELLER_CAMPAIGN', { original_price: 10000 }, P, null);
ok('sin título no adivina el porcentaje', !x.sumar && x.error);
const S = { id: 'P-S', name: 'Con aporte de Mercado Libre' };
x = decidir('SMART', { original_price: 65999, price: 55239.32, seller_percentage: 12.5, meli_percentage: 3.8, offer_id: 'CANDIDATE-1' }, S, PDS);
ok('aporte con 12,5% propio se acepta', x.sumar && x.clase === 'aporte' && x.body.offer_id === 'CANDIDATE-1' && !('deal_price' in x.body));
ok('aporte con 15% justo se acepta', decidir('SMART', { original_price: 1000, seller_percentage: 15, meli_percentage: 3, offer_id: 'C' }, S, PDS).sumar);
ok('aporte con 15,1% no', !decidir('SMART', { original_price: 1000, seller_percentage: 15.1, meli_percentage: 3, offer_id: 'C' }, S, PDS).sumar);
x = decidir('SMART', { original_price: 1000, price: 770, seller_percentage: 14, meli_percentage: 3, offer_id: 'C' }, S, PDS);
ok('si los precios dicen más de 15% propio, tampoco', !x.sumar && /precios/.test(x.motivo), `parte ${x.pct}`);
x = decidir('SMART', { original_price: 65999, price: 58805.01, offer_id: 'CANDIDATE-MLA3967797416-71667434612', meli_percentage: 4.048, seller_percentage: 6.952, start_date: '', end_date: '' }, { id: 'P-MLA18055092', name: 'Relampago compartidas' });
ok('relámpago con aporte (sin fecha de inicio) no se manda: ML la rechaza por API', !x.sumar && /desde la página/.test(x.motivo) && x.clase === 'relampago');
ok('aporte con fecha de inicio sigue entrando', decidir('SMART', { original_price: 65999, price: 56512.94, offer_id: 'C', meli_percentage: 4.592, seller_percentage: 9.408, start_date: '2026-10-05T03:00:00Z', end_date: '2026-10-19T02:59:00Z' }, S, PDS).sumar);
ok('aporte sin dato del vendedor no se acepta', !decidir('SMART', { original_price: 1000, price: 900 }, S, PDS).sumar);
ok('co-fondeada toma el % de la promo', decidir('MARKETPLACE_CAMPAIGN', { original_price: 1000 }, { id: 'P', benefits: { seller_percent: 25, meli_percent: 5 } }, PDS).sumar === false
  && decidir('MARKETPLACE_CAMPAIGN', { original_price: 1000 }, { id: 'P', benefits: { seller_percent: 8, meli_percent: 5 } }, PDS).sumar === true);
const L = { id: 'LGH-1', name: 'Oferta relámpago' };
x = decidir('LIGHTNING', { ref_id: 'CANDIDATE-MLA1388937559-71669121493', price: 6648.83, original_price: 7863.79, min_discounted_price: 1572.76, stock: { min: 5, max: 10475 } }, L, PDS);
ok('relámpago real de 15,45% (MLA1388937559) no se acepta', !x.sumar && x.pct > 15 && x.pct < 15.5, `parte ${x.pct}`);
x = decidir('LIGHTNING', { ref_id: 'CANDIDATE-1', original_price: 10000, price: 8600, min_discounted_price: 3500, stock: { min: 5, max: 100 } }, L, PDS);
ok('relámpago usa el precio tope de la propuesta y las unidades mínimas', x.sumar && x.body.deal_price === 8600 && x.body.stock === 5 && x.pct === 14 && x.body.offer_id === 'CANDIDATE-1');
ok('si ML da un tope más bajo que el de la propuesta, usa el más bajo', decidir('LIGHTNING', { original_price: 10000, price: 9000, max_discounted_price: 8800, stock: { min: 5 } }, L, PDS).body.deal_price === 8800);
ok('relámpago sin precio tope no se acepta', !decidir('LIGHTNING', { original_price: 10000, min_discounted_price: 3000, stock: { min: 5 } }, L, PDS).sumar);
ok('relámpago sin unidades mínimas no se acepta', !decidir('LIGHTNING', { original_price: 10000, price: 9000 }, L, PDS).sumar);
x = decidir('SMART', { original_price: 65999, price: 56512.94, seller_percentage: 9.408, meli_percentage: 4.592, offer_id: 'C' }, S, PDS);
ok('aporte real (MLA1917313697): parte propia con los montos reales', x.sumar && x.pct > 9.6 && x.pct < 9.7, `parte ${x.pct}`);
x = decidir('SMART', { original_price: 65999, price: 46559.22, seller_percentage: 25.172, meli_percentage: 3.828, offer_id: 'C' }, S, PDS);
ok('aporte real de 25,6% (MLA3188372096) no se acepta', !x.sumar && Math.abs(x.pct - 25.57) < 0.02, `parte ${x.pct}`);
x = decidir('SMART', { original_price: 1000, price: 826, seller_percentage: 14.9, meli_percentage: 2.1, offer_id: 'C' }, S, PDS);
ok('aporte que ML informa en 14,9% pero con los montos da 15,25% no se acepta', !x.sumar && /precios/.test(x.motivo), `parte ${x.pct}`);
ok('otros tipos no se tocan', !decidir('PRICE_MATCHING', { original_price: 1000, seller_percentage: 1 }, P).sumar && !decidir('VOLUME', {}, P).sumar);
ok('parte propia de una relámpago cargada', Math.abs(parteOferta('LIGHTNING', { original_price: 1000, price: 853 }, L).pct - 14.7) < 1e-9);

// ------------------------------------------------------------ ML de mentira
const promosML = [
  { id: 'P-X', type: 'PRICE_MATCHING', status: 'started', name: 'Precios competitivos' },
  { id: 'LGH-1', type: 'LIGHTNING', status: 'started' },
  { id: 'P-S1', type: 'SMART', status: 'started', name: 'Con aporte de Mercado Libre' },
  { id: 'P-D1', type: 'DEAL', status: 'started', name: 'Día de la Madre', deadline_date: '2026-10-18T23:00:00-03:00' },
  { id: 'P-OLD', type: 'DEAL', status: 'finished', name: 'Vieja' },
  { id: 'P-DL', type: 'DEAL', status: 'started', name: 'Con plazo vencido', deadline_date: '2026-10-01T23:00:00-03:00' },
  { id: 'C-MLA1663641', type: 'SELLER_CAMPAIGN', status: 'started', name: '10% sin promo' },
];
const deal = [];
for (let i = 0; i < 60; i++) deal.push({ id: 'MLA' + (1000 + i), status: 'candidate', price: 0, original_price: 10000, min_discounted_price: 2000, max_discounted_price: 9500, sub_type: 'FLEXIBLE_PERCENTAGE' });
deal[2].max_discounted_price = 8000;
deal[3].sub_type = 'FIXED_AMOUNT';
const cand = {
  'P-D1': deal,
  'C-MLA1663641': [{ id: 'MLA2000', status: 'candidate', price: 0, original_price: 99000, sub_type: 'FLEXIBLE_PERCENTAGE' }],
  'P-S1': [
    { id: 'MLA3000', status: 'candidate', price: 55239.32, original_price: 65999, seller_percentage: 12.5, meli_percentage: 3.8, offer_id: 'CANDIDATE-MLA3000-1' },
    { id: 'MLA3001', status: 'candidate', price: 46559.22, original_price: 65999, seller_percentage: 25.6, meli_percentage: 3.9, offer_id: 'CANDIDATE-MLA3001-1' },
    { id: 'MLA3003', status: 'candidate', price: 870, original_price: 1000, seller_percentage: 10, meli_percentage: 3 },
    { id: 'MLA3004', status: 'candidate', price: 820, original_price: 1000, seller_percentage: 15, meli_percentage: 3, offer_id: 'CANDIDATE-MLA3004-1' },
    { id: 'MLA3005', status: 'candidate', price: 870, original_price: 1000, seller_percentage: 10, meli_percentage: 3, offer_id: 'CANDIDATE-MLA3005-1' },
    { id: 'MLA3006', status: 'candidate', price: 880, original_price: 1000, seller_percentage: 9, meli_percentage: 3, offer_id: 'CANDIDATE-MLA3006-1' },
  ],
  'LGH-1': [
    { id: 'MLA4000', ref_id: 'CANDIDATE-MLA4000-1', status: 'candidate', price: 6648.83, original_price: 7863.79, min_discounted_price: 3500, stock: { min: 5, max: 90 } },
    { id: 'MLA4001', ref_id: 'CANDIDATE-MLA4001-1', status: 'candidate', price: 8600, original_price: 10000, min_discounted_price: 3500, stock: { min: 5, max: 90 } },
    { id: 'MLA4002', ref_id: 'CANDIDATE-MLA4002-1', status: 'candidate', price: 8700, original_price: 10000, min_discounted_price: 3500, stock: { min: 5, max: 90 } },
    { id: 'MLA4002', ref_id: 'CANDIDATE-MLA4002-2', status: 'candidate', price: 8700, original_price: 10000, min_discounted_price: 3500, stock: { min: 5, max: 90 } },
    { id: 'MLA4003', ref_id: 'CANDIDATE-MLA4003-1', status: 'candidate', price: 9000, original_price: 10000, min_discounted_price: 3500, stock: { min: 6, max: 90 } },
  ],
};
const propiaTodas = [];
for (let i = 0; i < 120; i++) propiaTodas.push(i === 110 ? cand['C-MLA1663641'][0] : { id: 'MLA' + (7000 + i), status: 'started', price: 900, original_price: 1000 });
const ofertas = {
  'P-S1:started': [{ id: 'MLA5000', status: 'started', price: 818, original_price: 1000, seller_percentage: 14.1, meli_percentage: 4.1, offer_id: 'OFFER-1' }],
  'P-S1:pending': [],
  'LGH-1:pending': [{ id: 'MLA5002', status: 'pending', price: 853, original_price: 1000 }],
};
const titulos = { MLA1000: { title: 'Plato De Sitio + Portaservilleta X 20un' }, MLA1001: { title: 'Modelo Ondas Oliva', family_name: 'Platos de sitio + Porta servilletas x100' } };
// Aportes y relámpago: individuales, así el tope sigue siendo 15% (14/12/2026).
for (const i of ['MLA3000','MLA3001','MLA3003','MLA3004','MLA3005','MLA3006','MLA4000','MLA4001','MLA4002','MLA4003','MLA5001']) titulos[i] = { title: 'Manteles Individuales x20' };
const PROPIA = 'C-MLA1663641';
const promosItem = {
  MLA8001: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'started', price: 15075, original_price: 16750, name: '10% sin promo' }, { id: 'C-CUP', type: 'SELLER_COUPON_CAMPAIGN', status: 'started', price: 0, original_price: 16750 }],
  MLA8002: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'candidate', price: 0, original_price: 16750 }, { id: 'P-D1', type: 'DEAL', status: 'started', price: 15075, original_price: 16750, name: 'DIA DE LA MADRE OCTUBRE' }],
  MLA8003: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'pending', price: 15999, original_price: 17776 }],
  MLA8004: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'started', price: 14500, original_price: 16750 }],
  MLA8005: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'started', price: 14999, original_price: 16750 }],
  MLA8006: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'started', price: 19000, original_price: 21000 }],
  MLA8007: [{ id: 'P-D1', type: 'DEAL', status: 'started', price: 15075, original_price: 16750 }],
  MLA8008: [{ id: PROPIA, type: 'SELLER_CAMPAIGN', status: 'started', price: 15075, original_price: 16750 }, { id: 'LGH-1', type: 'LIGHTNING', status: 'pending', price: 14300, original_price: 16750 }],
};
let puts = [], ajustando = false;
let posts = [], otros = [], tgs = [], pedidos = 0, dobles = new Set(), ocupado = 1, sinPropia = false, falla403 = false;
const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); const method = opts.method || 'GET'; let m;
  if (url.includes('api.telegram.org')) { tgs.push(JSON.parse(opts.body)); return J({ ok: true }); }
  pedidos++;
  if (method === 'PUT' && (m = url.match(/\/seller-promotions\/items\/(MLA\d+)\?app_version=v2$/)) && ajustando) {
    const body = JSON.parse(opts.body);
    if (m[1] === 'MLA8003') return J({ message: 'New deal_price must be lower than current deal_price' }, 400);
    puts.push({ item: m[1], ...body });
    return J({ price: body.deal_price, original_price: 16750 });
  }
  if (method !== 'GET' && method !== 'POST') { otros.push(method + ' ' + url); return J({}); }
  if (method === 'GET' && url.includes('/seller-promotions/users/')) {
    if (falla403) return J({ message: 'forbidden' }, 403);
    return J({ results: promosML.filter(p => !(sinPropia && p.type === 'SELLER_CAMPAIGN')), paging: { total: promosML.length } });
  }
  if (method === 'GET' && (m = url.match(/\/seller-promotions\/promotions\/([^/]+)\/items\?(.*)$/))) {
    const qs = new URLSearchParams(m[2]); const est = qs.get('status');
    const propia = m[1] === 'C-MLA1663641';
    const todo = propia ? propiaTodas : (est === 'candidate' ? (cand[m[1]] || []) : (ofertas[`${m[1]}:${est}`] || []));
    const desde = parseInt(qs.get('search_after') || '0', 10);
    if (qs.get('item_id')) {
      // relectura de una sola propuesta: MLA3005 cambió y ahora pide 20% propio
      const uno = todo.filter(x => x.id === qs.get('item_id')).map(x => x.id === 'MLA3005' ? { ...x, price: 770, seller_percentage: 20 } : x);
      return J({ results: uno, paging: { limit: 50 } });
    }
    const pag = todo.slice(desde, desde + 50).filter(x => !propia || x.status === est);
    return J({ results: pag, paging: desde + 50 < todo.length ? { search_after: String(desde + 50), limit: 50 } : { limit: 50 } });
  }
  if (method === 'GET' && (url.includes('/items?ids=') || url.includes('/items/bulk?ids='))) {
    return J(url.match(/ids=([^&]+)/)[1].split(',').map(i => ({ code: 200, body: { id: i, title: 'Vasos de polipapel x20', ...(titulos[i] || {}) } })));
  }
  if (method === 'GET' && (m = url.match(/\/seller-promotions\/items\/(MLA\d+)\?/)) && promosItem[m[1]]) return J(promosItem[m[1]]);
  if (method === 'GET' && (m = url.match(/\/seller-promotions\/items\/(MLA\d+)\?/))) {
    return J(m[1] === 'MLA3003' ? [{ id: 'P-OTRA', type: 'DEAL', status: 'candidate' }, { id: 'P-S1', type: 'SMART', status: 'candidate', ref_id: 'CANDIDATE-MLA3003-9' }] : []);
  }
  if (method === 'POST' && (m = url.match(/\/seller-promotions\/items\/(MLA\d+)\?app_version=v2$/))) {
    const body = JSON.parse(opts.body);
    if (m[1] === 'MLA4003' && ocupado-- > 0) return J({ message: 'Too many requests', status: 429 }, 429);
    if (m[1] === 'MLA1010') return J({ message: 'Errors: ERROR_CREDIBILITY_DISCOUNTED_PRICE - The discounted price is not credible.' }, 400);
    if (m[1] === 'MLA4002') { if (dobles.has(m[1])) return J({ message: 'The item already has a lightning offer' }, 400); dobles.add(m[1]); }
    posts.push({ item: m[1], ...body });
    const cd = Object.values(cand).flat().find(x => x.id === m[1]) || {};
    // MLA3006: ML la carga más barata que lo leído (700 en vez de 880)
    return J({ price: m[1] === 'MLA3006' ? 700 : (body.deal_price || cd.price || 1), original_price: cd.original_price || 2 });
  }
  throw new Error('fetch no simulado: ' + method + ' ' + url);
};
const kv = new Map([['ml_access', 'AT']]);
const env = { DB, KV: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) },
  ML_SELLER_ID: '1', ML_CLIENT_ID: 'c', ADMIN_KEY: 'k', TELEGRAM_CHAT_ID: '-1', PROMOS_CHAT_ID: '77', PROMOS_PROPIA: 'C-MLA1663641', PROMOS_MODE: 'off' };

let clock = Date.parse('2026-10-10T09:55:00Z');   // 6:55 de Buenos Aires: la corrida arranca a las 7:00 desde el 2/11/2026
Date.now = () => clock;
const later = min => { clock += min * 60000; };
const cuenta = () => Object.fromEntries(db.prepare("SELECT estado, COUNT(*) AS n FROM promo_cand WHERE corrida = (SELECT corrida FROM promo_cand ORDER BY id DESC LIMIT 1) GROUP BY estado").all().map(r => [r.estado, r.n]));
async function correrCron(max = 60) {
  let pasos = 0, maxPed = 0, r;
  for (; pasos < max; pasos++) {
    const antes = pedidos;
    r = await promos.tick(env);
    maxPed = Math.max(maxPed, pedidos - antes);
    later(1);
    if (r.fin || r.nada) break;
  }
  return { pasos, maxPed, r };
}

// 1. Apagado
let r = await promos.tick(env);
ok('apagado no hace nada', r.modo === 'apagado' && pedidos === 0);

// 2. Simulación por cron
env.PROMOS_MODE = 'simular';
r = await promos.tick(env);
ok('antes de las 7:00 no arranca', r.nada === true && pedidos === 0);
later(5);
let c = await correrCron();
let n = cuenta();
ok('la simulación termina y no escribe en ML', c.r.fin === true && posts.length === 0 && otros.length === 0, `${c.pasos + 1} pasos`);
ok('cada paso entra en el límite del plan gratis', c.maxPed <= 44, `máximo ${c.maxPed} pedidos a ML en un paso`);
ok('lee las dos páginas de propuestas y deja afuera promos vencidas', (n.sim || 0) + (n.skip || 0) + (n.error || 0) === 72 && !n.pend, JSON.stringify(n));
ok('simula 68 y deja 4 afuera', n.sim === 68 && n.skip === 4, JSON.stringify(n));
ok('manda el resumen al chat de promos, marcado como simulación', tgs.length === 1 && tgs[0].chat_id === '77' && /SIMULACIÓN/.test(tgs[0].text) && /Se sumarían: 68/.test(tgs[0].text));
ok('el resumen cuenta los platos de sitio', /Día de la Madre: 58 \(2 al 15–18% por plato de sitio\)/.test(tgs[0].text));
ok('el resumen nombra los tipos que no toca', /Precios competitivos \(PRICE_MATCHING\)/.test(tgs[0].text));
console.log('\n' + tgs[0].text + '\n');
r = await promos.tick(env);
ok('no repite la corrida el mismo día', r.nada === true);

// 3. Corrida real a mano con el modo en simular: se niega
r = await promos.paso(env, { nuevo: true, modo: 'on' });
ok('con el modo en simular no deja sumar de verdad', !!r.error && posts.length === 0);

// 4. Corrida real por cron al día siguiente
env.PROMOS_MODE = 'on';
ofertas['P-S1:pending'] = [{ id: 'MLA5001', status: 'pending', price: 740, original_price: 1000, seller_percentage: 22, meli_percentage: 4, offer_id: 'OFFER-2' }];
clock = Date.parse('2026-10-11T11:10:00Z'); tgs = [];
c = await correrCron();
n = cuenta();
ok('la corrida real termina', c.r.fin === true, `${c.pasos + 1} pasos, máximo ${c.maxPed} pedidos por paso`);
ok('cada paso real entra en el límite', c.maxPed <= 44);
ok('solo crea participaciones: ningún PUT ni DELETE', otros.length === 0);
ok('suma 65, 2 errores de ML, 5 afuera', n.ok === 65 && n.error === 2 && n.skip === 5, JSON.stringify(n));
ok('aporte que cambió a 20% justo antes de aceptarlo: no se manda', !posts.some(p => p.item === 'MLA3005') && /cambió desde que se leyó/.test(db.prepare("SELECT motivo FROM promo_cand WHERE item = 'MLA3005' ORDER BY id DESC").get().motivo));
ok('si ML la carga más barata que lo leído, avisa', /OJO: ML cargó MLA3006/.test(tgs[0].text) && /Cargadas con un precio distinto al leído: 1/.test(tgs[0].text));
const de = id => posts.filter(p => p.item === id);
ok('5% en campaña de ML (redondeado a 9.499)', de('MLA1005')[0].deal_price === 9499 && de('MLA1005')[0].promotion_id === 'P-D1' && de('MLA1005')[0].promotion_type === 'DEAL');
ok('15% en plato de sitio (título y familia)', de('MLA1000')[0].deal_price === 8499 && de('MLA1001')[0].deal_price === 8499);
ok('promo propia al 5% (redondeado a 93.999)', de('MLA2000')[0].deal_price === 93999 && de('MLA2000')[0].promotion_type === 'SELLER_CAMPAIGN' && de('MLA2000')[0].promotion_id === 'C-MLA1663641');
ok('fuera de rango y precio fijo no se mandan', !de('MLA1002').length && !de('MLA1003').length);
ok('aporte: acepta con el identificador de la propuesta', de('MLA3000')[0].offer_id === 'CANDIDATE-MLA3000-1' && de('MLA3000')[0].promotion_type === 'SMART' && de('MLA3004').length === 1);
ok('aporte de 25,6% no se manda', !de('MLA3001').length);
ok('aporte sin identificador: lo busca en la publicación', de('MLA3003')[0].offer_id === 'CANDIDATE-MLA3003-9');
ok('relámpago: tope y mínimo de unidades', de('MLA4001')[0].deal_price === 8600 && de('MLA4001')[0].stock === 5 && de('MLA4001')[0].promotion_type === 'LIGHTNING' && de('MLA4001')[0].offer_id === 'CANDIDATE-MLA4001-1');
ok('encuentra la propuesta de la promo propia aunque las primeras páginas vengan vacías', de('MLA2000').length === 1);
ok('relámpago de 15,45% no se manda', !de('MLA4000').length);
ok('reintenta una sola vez si ML está ocupado', de('MLA4003').length === 1 && de('MLA4003')[0].stock === 6);
ok('nunca manda más de 15% propio (20% en platos de sitio de precio libre)', db.prepare("SELECT COUNT(*) AS n FROM promo_cand WHERE estado = 'ok' AND motivo IS NULL AND ((plato = 0 AND pct > 15) OR pct > 20)").get().n === 0);
ok('el error de ML queda anotado', db.prepare("SELECT motivo FROM promo_cand WHERE item = 'MLA1010' AND estado = 'error'").get().motivo.includes('not credible'));
ok('resumen real', tgs.length === 1 && /Sumadas: 65/.test(tgs[0].text) && !/SIMULACIÓN/.test(tgs[0].text) && /Errores de ML: 2/.test(tgs[0].text));
ok('la verificación avisa la oferta cargada con 22% propio', /Verificación: 1 ofertas.*MLA5001/.test(tgs[0].text));
console.log('\n' + tgs[0].text + '\n');

// 4b. Modo prueba: como mucho 2 por tipo
env.PROMOS_PRUEBA = '2'; clock = Date.parse('2026-10-12T11:10:00Z'); tgs = []; posts = []; dobles = new Set();
c = await correrCron();
n = cuenta();
const tipos = t => posts.filter(p => p.promotion_type === t).length;
ok('en prueba suma como mucho 2 por promo', c.r.fin && tipos('SELLER_CAMPAIGN') === 1 && tipos('DEAL') === 2 && tipos('SMART') === 2 && tipos('LIGHTNING') === 2, `${posts.length} altas, ${JSON.stringify(n)}`);
ok('el resumen dice que es una prueba y cuántas quedaron sin cargar', /PRUEBA, hasta 2 por promo/.test(tgs[0].text) && /No se cargaron por el límite de prueba: \d+/.test(tgs[0].text));
env.PROMOS_PRUEBA = '';

// 5. Promo propia vencida y permiso faltante
sinPropia = true; clock = Date.parse('2026-10-29T11:10:00Z'); tgs = []; posts = [];
c = await correrCron();
ok('si la promo propia ya no está, avisa y no crea otra', c.r.fin && tgs.some(x => /promo propia \(C-MLA1663641\) ya no figura/.test(x.text)) && tgs.some(x => /ya no está activa/.test(x.text)) && !posts.some(p => p.promotion_type === 'SELLER_CAMPAIGN') && otros.length === 0);
falla403 = true; clock = Date.parse('2026-10-30T11:10:00Z'); tgs = []; posts = [];
c = await correrCron();
ok('si ML rechaza la consulta, avisa y no hace nada', c.r.fin && posts.length === 0 && /rechazó la consulta/.test(tgs[0].text));
falla403 = false; sinPropia = false;

// 6. Estado y páginas
const e = await promos.estado(env);
ok('estado', e.modo === 'on' && !!e.corrida && e.corrida.fin === true);
ok('el estado muestra el último aviso del cron', /2026-10-30 08:1\d \(hora de Buenos Aires\)/.test(e.ultimo_aviso_del_cron), e.ultimo_aviso_del_cron);
let llamado = 0; const p0 = _test.promos.tick;
const w = (await import('./src/index.js')).default;
const esperas = []; const antesTick = db.prepare("SELECT v FROM promo_kv WHERE k = 'tick'").get().v;
clock += 60000;
await w.scheduled({ cron: '* 0-2,10-23 * * *' }, env, { waitUntil: p => esperas.push(p) }); await Promise.all(esperas);
ok('el cron de promos llega al módulo', db.prepare("SELECT v FROM promo_kv WHERE k = 'tick'").get().v !== antesTick && db.prepare("SELECT v FROM promo_kv WHERE k = 'tick'").get().v.endsWith('|* 0-2,10-23 * * *'));
ok('la página de simular no carga nada por sí sola', promos.page('k', 'simular').includes('/promos/paso') && promos.page('k', 'on').includes('Esto sí carga promos'));

// 7. Grupo de Telegram de promos
tgs = [];
await _test.handleTelegram({ message: { message_id: 5, chat: { id: 77, title: 'PF Promos' }, text: '/promos' } }, env);
ok('en el grupo de promos, un comando muestra el último resumen', tgs.length === 1 && tgs[0].chat_id === '77' && /Promos ML/.test(tgs[0].text) && /resumen diario de promos/.test(tgs[0].text));
tgs = [];
await _test.handleTelegram({ message: { message_id: 6, chat: { id: 77, title: 'PF Promos' }, text: 'hola' } }, env);
ok('un mensaje común en el grupo de promos no hace nada', tgs.length === 0);
env.COMMAND_CHAT_IDS = '77'; tgs = [];
await _test.handleTelegram({ message: { message_id: 7, chat: { id: 77 }, text: '/ayuda' } }, env);
ok('si ese chat da órdenes de stock, las sigue aceptando', tgs.length === 1 && !/resumen diario de promos/.test(tgs[0].text));
env.COMMAND_CHAT_IDS = '';

// 8. Ajuste de precios a mano dentro de la promo propia
ok('la lista del Excel trae 113 publicaciones, 80 a 14999 y 33 a 23999', AJUSTES.items.length === 113 && AJUSTES.items.filter(i => i[1] === 14999).length === 80 && AJUSTES.items.filter(i => i[1] === 23999).length === 33 && new Set(AJUSTES.items.map(i => i[0])).size === 113);
const PL = LISTAS.find(l => l.id === 'platos');
ok('hay tres listas (escalones, platos y $14.999) y la de platos de sitio trae 50 sin repetir', LISTAS.length === 3 && LISTAS.some(l => l.id === '14999') && LISTAS[0] === AJUSTES && PL.items.length === 50 && new Set(PL.items.map(i => i[0])).size === 50 && PL.items.every(i => [17499, 19999, 23999, 29999].includes(i[1]) && /^MLA\d+$/.test(i[0])));
ok('ajuste: el tope de baja se puede cambiar por lista', decidirAjuste(PROPIA, 14999, promosItem.MLA8006, 25).accion === 'cambiar' && decidirAjuste(PROPIA, 14999, promosItem.MLA8006).accion === 'nada');
x = decidirAjuste(PROPIA, 14999, promosItem.MLA8001);
ok('ajuste: baja el precio de una que está en la promo', x.accion === 'cambiar' && x.hoy === 15075 && x.lista === 16750 && !x.nota);
ok('ajuste: si es candidata, se suma', decidirAjuste(PROPIA, 14999, promosItem.MLA8002).accion === 'sumar');
ok('ajuste: nunca sube un precio', decidirAjuste(PROPIA, 14999, promosItem.MLA8004).accion === 'nada');
ok('ajuste: si ya tiene el precio, no hace nada', decidirAjuste(PROPIA, 14999, promosItem.MLA8005).ya === true);
ok('ajuste: frena una baja de más de 12%', decidirAjuste(PROPIA, 14999, promosItem.MLA8006).accion === 'nada' && /más de 12%/.test(decidirAjuste(PROPIA, 14999, promosItem.MLA8006).nota));
ok('ajuste: si no está en la promo propia, no hace nada', decidirAjuste(PROPIA, 14999, promosItem.MLA8007).accion === 'nada');
ok('ajuste: avisa si otra promo la deja más barata', /otra promo \(Oferta relámpago\) la deja en 14300/.test(decidirAjuste(PROPIA, 14999, promosItem.MLA8008).nota));
ok('ajuste: no acepta un precio mayor al de lista ni menor a la mitad', decidirAjuste(PROPIA, 17000, promosItem.MLA8001).accion === 'nada' && decidirAjuste(PROPIA, 8000, promosItem.MLA8001).accion === 'nada');
AJUSTES.items.splice(0, AJUSTES.items.length, ...['MLA8001', 'MLA8002', 'MLA8003', 'MLA8004', 'MLA8005', 'MLA8006', 'MLA8007', 'MLA8008'].map(i => [i, 14999, 15075, 'Título ' + i]));
ajustando = true; posts = []; puts = []; otros = [];
let pedAntes = pedidos;
r = await promos.ajusteParte(env, 0, 'simular');
ok('ajuste en simulación: lee todo y no escribe nada', r.fin && r.filas.length === 8 && posts.length === 0 && puts.length === 0 && otros.length === 0 && r.filas.filter(f => f.resultado === 'se haría').length === 4);
r = await promos.ajusteParte(env, 0, 'aplicar');
ok('ajuste aplicado: cambia 3 por PUT y suma 1 por POST, solo en la promo propia', r.fin && puts.length === 2 && posts.length === 1 && [...puts, ...posts].every(p => p.promotion_id === PROPIA && p.promotion_type === 'SELLER_CAMPAIGN' && p.deal_price === 14999), JSON.stringify(r.filas.map(f => f.item + ':' + f.resultado)));
ok('ajuste aplicado: el error de ML queda en la fila y lo demás sigue', r.filas.find(f => f.item === 'MLA8003').resultado === 'error' && r.filas.find(f => f.item === 'MLA8008').resultado === 'hecho');
ok('ajuste aplicado: queda registrado en la base', db.prepare('SELECT COUNT(*) AS n FROM promo_ajuste').get().n === 4 && db.prepare("SELECT antes, despues FROM promo_ajuste WHERE item = 'MLA8001'").get().antes === 15075);
ok('ajuste: no toca las que no corresponde', !puts.some(p => ['MLA8004', 'MLA8005', 'MLA8006', 'MLA8007'].includes(p.item)) && otros.length === 0);
AJUSTES.items.splice(0, AJUSTES.items.length, ...Array.from({ length: 60 }, (_, i) => ['MLA8001', 14999, 15075, 't']));
pedAntes = pedidos; r = await promos.ajusteParte(env, 0, 'aplicar');
ok('ajuste: cada tanda entra en el límite de pedidos y avisa por dónde seguir', pedidos - pedAntes <= 40 && !r.fin && r.ultimo > 10 && r.ultimo < 60, `${pedidos - pedAntes} pedidos, llegó a ${r.ultimo}`);
ajustando = false;
r = await promos.ajusteParte(env, 0, 'simular', 'platos');
ok('ajuste: la tanda usa la lista que se pide', r.lista === PL.lista && r.total === 50);
ok('la página ofrece las dos listas', promos.pageAjuste('k', 'platos').includes('lista="platos"') && promos.pageAjuste('k', 'platos').includes('&lista=escalones') && promos.pageAjuste('k').includes('&lista=platos'));
const html = promos.pageAjuste('k');
const fs2 = await import('node:fs'); const cp = await import('node:child_process');
fs2.writeFileSync('/tmp/pagina_ajuste.js', html.split('<script>')[1].split('</script>')[0]);
let sintaxis = true; try { cp.execSync('node --check /tmp/pagina_ajuste.js', { stdio: 'pipe' }); } catch (e) { sintaxis = false; }
ok('la página de ajuste tiene el script bien armado y pide simular antes de aplicar', sintaxis && /id="a"[^>]*disabled/.test(html));

console.log(fails ? `\n${fails} FALLARON` : '\nTodo OK');
process.exit(fails ? 1 : 0);
