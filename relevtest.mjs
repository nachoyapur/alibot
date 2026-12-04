// Prueba simulada del relevamiento completo (13/11/2026). node relevtest.mjs
import { _test } from './src/index.js';
const kv = new Map(); const sent = [], docs = [];
const env = { KV: { get: async k => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async k => { kv.delete(k); } },
  TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '1', ML_CLIENT_ID: 'x', ML_CLIENT_SECRET: 'y', ML_SELLER_ID: '1' };
kv.set('ml_access', 'TOK'); kv.set('ml_refresh', 'R'); kv.set('ml_access_exp', String(Date.now() + 3600e3));
const N = 1500; let csv = 'item_id,variacion_id,umbral,nombre\n';
for (let i = 0; i < N; i++) csv += `MLA${1000 + i},,5,Prod ${i}\n`;
kv.set('umbrales_csv', csv);
kv.set('state', JSON.stringify({ MLA1000: 'zero' })); // un aviso viejo
let pedidos = 0;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); pedidos++;
  const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  if (url.includes('sendDocument')) { docs.push(opts.body); return J({ ok: true }); }
  if (url.includes('api.telegram.org')) { sent.push(JSON.parse(opts.body).text); return J({ ok: true }); }
  if (url.includes('/oauth/token')) return J({ access_token: 'TOK', refresh_token: 'R', expires_in: 21600 });
  if (url.includes('/items/bulk?ids=')) return J(url.match(/ids=([^&]+)/)[1].split(',').map(id => {
    const n = Number(id.slice(3)) - 1000; const q = n % 10 === 0 ? 0 : n % 10 === 1 ? 3 : 50;
    return { id, status_code: 200, body: { id, title: 'Prod ' + n, status: 'active', available_quantity: q, variations: [], shipping: { logistic_type: n % 20 === 0 ? 'fulfillment' : 'xd_drop_off' } } };
  }));
  return J({}, 404);
};
let ok = 0, bad = 0; const t = (n, c, x = '') => { if (c) { ok++; console.log('OK  ', n); } else { bad++; console.log('FALLA', n, x); } };
let d = 0, r, pasos = 0, maxPed = 0;
while (true) { pedidos = 0; r = await _test.relevamientoPaso(env, d); pasos++; maxPed = Math.max(maxPed, pedidos); if (r.fin) break; d = r.siguiente; }
t('termina en 3 pasos', pasos === 3, pasos);
t('cada paso entra en el plan gratis', maxPed <= 45, maxPed);
t('cuenta bien sin stock y poco stock (incluye el que ya se había avisado)', r.sin_stock === 150 && r.poco_stock === 150, JSON.stringify(r));
t('manda un resumen y un archivo', sent.length === 1 && /Relevamiento/.test(sent[0]) && docs.length === 1);
const st = JSON.parse(kv.get('state'));
t('el estado queda con lo relevado', Object.keys(st).length === 300 && st.MLA1000 === 'zero' && st.MLA1001 === 'low');
console.log(bad ? `${bad} pruebas fallaron` : 'Todo OK');

// Solo lo vendido hoy y no avisado antes
{
  const fetch0 = globalThis.fetch; sent.length = 0;
  globalThis.fetch = async (url, opts) => {
    url = String(url);
    if (url.includes('/orders/search')) return new Response(JSON.stringify({ paging: { total: 2 }, results: [
      { order_items: [{ item: { id: 'MLA1010' } }] }, { order_items: [{ item: { id: 'MLA1011' } }, { item: { id: 'MLA1020' } }] }] }), { status: 200 });
    return fetch0(url, opts);
  };
  const r2 = await _test.relevamientoHoy(env);
  // MLA1010 (sin stock) y MLA1011 (poco) se vendieron hoy; MLA1020 también pero está en la lista de ya avisadas si corresponde
  t('avisa solo lo vendido hoy', r2.avisadas_ahora >= 2 && r2.avisadas_ahora <= 3, JSON.stringify(r2));
  t('no avisa lo que no se vendió hoy', !sent.join('').includes('MLA1030'));
  console.log(bad ? `${bad} pruebas fallaron` : 'Todo OK');
}

// Avisos de a uno con botones, de a 10 por vez y el resto en cola
{
  sent.length = 0; kv.delete('alertas_pend');
  const botones = [];
  globalThis.fetch = async (url, opts) => { const b = JSON.parse(opts.body); sent.push(b.text); botones.push(!!b.reply_markup); return new Response(JSON.stringify({ ok: true })); };
  const al = Array.from({ length: 25 }, (_, i) => ({ id: 'MLA' + (5000 + i), varId: null, title: 'P' + i, qty: 0, thr: 5, level: 'zero' }));
  await _test.sendAlerts(env, al);
  t('manda 10 de a uno, con botones', sent.length === 10 && botones.every(Boolean) && sent.every(x => (x.match(/MLA\d+/g) || []).length === 1));
  t('deja 15 en cola', JSON.parse(kv.get('alertas_pend')).length === 15);
  await _test.sendAlerts(env, []);
  t('en la próxima vuelta manda los de la cola primero', sent.length === 20 && sent[10].includes('MLA5010'));
  await _test.sendAlerts(env, []);
  t('vacía la cola', sent.length === 25 && !kv.has('alertas_pend'));
  console.log(bad ? `${bad} pruebas fallaron` : 'Todo OK');
}
