import worker, { _test } from './src/index.js';
const kv = new Map();
const KV = { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) };
const sent = [];
let items = {
  MLA1111111111: { id: 'MLA1111111111', title: 'Vasos <x25>', permalink: 'https://x/1', status: 'active', available_quantity: 30,
    variations: [{ id: 1, available_quantity: 12, attribute_combinations: [{ value_name: 'Rojo' }] },
                 { id: 2, available_quantity: 3, attribute_combinations: [{ value_name: 'Azul' }] }] },
  MLA2222222222: { id: 'MLA2222222222', title: 'Globos', permalink: 'https://x/2', status: 'active', available_quantity: 9,
    variations: [{ id: 180000000001, available_quantity: 2, attribute_combinations: [{ value_name: 'Dorado' }] },
                 { id: 180000000002, available_quantity: 7, attribute_combinations: [{ value_name: 'Plata' }] }] },
};
const csv = (await import('fs')).readFileSync('umbrales_ejemplo.csv', 'utf8');
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  const J = o => new Response(JSON.stringify(o), { status: 200 });
  if (url.includes('sheet')) return new Response(csv);
  if (url.endsWith('/oauth/token')) return J({ access_token: 'AT', refresh_token: 'RT2', expires_in: 21600, user_id: 277039120, application_id: 'c' });
  if (url.includes('api.telegram.org')) { sent.push(JSON.parse(opts.body).text); return J({ ok: true }); }
  let m;
  if ((m = url.match(/\/items\/(MLA\d+)/))) return J(items[m[1]]);
  if (url.includes('/items?ids=')) { const ids = url.match(/ids=([^&]+)/)[1].split(','); return J(ids.map(i => ({ code: 200, body: items[i] }))); }
  if (url.includes('/orders/')) return J({ order_items: [{ item: { id: 'MLA2222222222' } }] });
  throw new Error('fetch no mockeado ' + url);
};
const env = { KV, ML_SELLER_ID: '277039120', ML_CLIENT_ID: 'c', ML_CLIENT_SECRET: 's', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1',
  ADMIN_KEY: 'k', SHEET_CSV_URL: 'https://sheet', DEFAULT_THRESHOLD: '' };
kv.set('ml_refresh', 'RT1');
const ctx = { waitUntil: p => (ctx.p = p) };

// 1) webhook de item
let r = await worker.fetch(new Request('https://w/ml/notifications', { method: 'POST', body: JSON.stringify({ topic: 'items', resource: '/items/MLA1111111111', user_id: 277039120, application_id: 'c' }) }), env, ctx);
await ctx.p; console.log('webhook', await r.text(), '| mensajes:', sent.length); console.log(sent.at(-1));
// 2) mismo aviso otra vez: no repite
await worker.fetch(new Request('https://w/ml/notifications', { method: 'POST', body: JSON.stringify({ topic: 'items', resource: '/items/MLA1111111111', user_id: 277039120, application_id: 'c' }) }), env, ctx);
await ctx.p; console.log('repetido -> mensajes:', sent.length);
// 3) Azul llega a 0: avisa sin stock
items.MLA1111111111.variations[1].available_quantity = 0;
await worker.fetch(new Request('https://w/ml/notifications', { method: 'POST', body: JSON.stringify({ topic: 'items', resource: '/items/MLA1111111111', user_id: 277039120, application_id: 'c' }) }), env, ctx);
await ctx.p; console.log('cero -> mensajes:', sent.length); console.log(sent.at(-1));
// 4) venta (orders_v2) de globos
await worker.fetch(new Request('https://w/ml/notifications', { method: 'POST', body: JSON.stringify({ topic: 'orders_v2', resource: '/orders/123', user_id: 277039120, application_id: 'c' }) }), env, ctx);
await ctx.p; console.log('orden -> mensajes:', sent.length); console.log(sent.at(-1));
// 5) otro vendedor: se ignora
ctx.p = null;
await worker.fetch(new Request('https://w/ml/notifications', { method: 'POST', body: JSON.stringify({ topic: 'items', resource: '/items/MLA1111111111', user_id: 1 }) }), env, ctx);
console.log('otro seller procesado?', !!ctx.p);
// 6) reposición y /check
items.MLA1111111111.variations[1].available_quantity = 50;
r = await worker.fetch(new Request('https://w/check?key=k'), env, ctx); console.log('check', await r.text());
console.log('estado Azul tras reponer:', kv.get('st:MLA1111111111:2') ?? '(limpio)');
// 7) sin clave
r = await worker.fetch(new Request('https://w/check'), env, ctx); console.log('sin clave', r.status);
console.log('refresh guardado:', kv.get('ml_refresh'));
