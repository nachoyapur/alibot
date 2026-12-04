// deposito.js: para la página de control de pedidos del depósito (Control_pedidos.html, 3/12/2026).
// Dice si cada pedido es Flex, Colecta, etc. a partir del número de envío o del Pack ID de la hoja de control.
//   GET /deposito/tipos?k=DEPOSITO_KEY&refs=e48714395531,p2000016422749293
//   -> { "e48714395531": "Flex", "p2000016422749293": "Colecta", ... }
//   GET /deposito/cambios?k=DEPOSITO_KEY&refs=e48714395531,p2000016422749293   (hasta 100)
//   -> { "e48714395531": [ { fecha, tipo, resumen, mensajes, comprador, venta } ], ... }  solo las que tienen cambios
//   Los cambios los detecta src/mensajes.js en los mensajes de posventa y los guarda 20 días.
// Solo lee el tipo de envío y los cambios pedidos; con esta clave no se puede ver ni cambiar nada más.
// Plan gratis de Cloudflare: máximo 50 consultas por llamada, así que se aceptan hasta 20 referencias
// (un Pack ID usa 2 consultas: el pack y el envío). La página las manda de a 20.

const NOMBRES = { self_service: 'Flex', cross_docking: 'Colecta', xd_drop_off: 'Colecta', drop_off: 'Correo', fulfillment: 'Full' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Content-Type': 'application/json; charset=utf-8' };

export function makeDeposito({ mlGet }) {
  const resp = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: CORS });
  async function handle(req, env, url) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (!env.DEPOSITO_KEY || url.searchParams.get('k') !== env.DEPOSITO_KEY) return resp({ error: 'no autorizado' }, 401);
    if (url.pathname === '/deposito/cambios') {
      const refs = (url.searchParams.get('refs') || '').split(',').filter(r => /^[ep]\d{6,20}$/.test(r)).slice(0, 100);
      const out = {};
      for (const r of refs) {
        const pack = r[0] === 'p' ? r.slice(1) : await env.KV.get(`cambio_env:${r.slice(1)}`);
        if (!pack) continue;
        const c = await env.KV.get(`cambio:${pack}`);
        if (c) out[r] = JSON.parse(c);
      }
      return resp(out);
    }
    const refs = (url.searchParams.get('refs') || '').split(',').filter(r => /^[ep]\d{6,20}$/.test(r)).slice(0, 20);
    const out = {};
    for (const r of refs) {
      try {
        let envio = r.slice(1);
        if (r[0] === 'p') { const pk = await mlGet(env, `/packs/${envio}`); envio = pk && pk.shipment && pk.shipment.id; }
        if (!envio) { out[r] = '?'; continue; }
        const s = await mlGet(env, `/shipments/${envio}`);
        out[r] = NOMBRES[s.logistic_type] || s.logistic_type || '?';
      } catch (e) { out[r] = '?'; }
    }
    return resp(out);
  }
  return { handle };
}
