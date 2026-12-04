// Hoja de envíos (4/12/2026): cada 15 minutos manda a la planilla ENV_OS_X_DIA, hoja "envios claude 2026",
// los pedidos de Tiendanube actualizados en los últimos 3 días. La planilla tiene un Apps Script (doPost) que
// escribe B IMPRESA, C NOMBRE, D PAGO y E ENVIO. Las columnas F a I no se tocan nunca.
// ENVIOS_HOJA_URL (en wrangler.toml) es la dirección del Apps Script; si está vacía, no hace nada.

function pago(o) {
  if (o.status === 'cancelled') return 'CANCELADA';
  const g = o.gateway || '';
  const pm = (o.payment_details || {}).method || '';
  const ps = o.payment_status || '';
  if (g === 'offline' && /efectivo/i.test(o.gateway_name || '')) return 'Efectivo';
  if (pm === 'wire_transfer' || g === 'wire-transfer' || g === 'offline')
    return ps === 'paid' ? 'Transferencia (abonada)' : 'Transferencia (pendiente)';
  if (ps !== 'paid' && ps !== 'partially_refunded') return 'Pago pendiente';
  if (g === 'pago-nube') return 'Pago Nube';
  if (g === 'mercado-pago') return 'Mercado Pago';
  return 'Otro';
}

function envio(o) {
  if (o.status === 'cancelled') return 'CANCELADA';
  const s = String(o.shipping_option || '').toLowerCase();
  if (s.includes('andreani')) return 'ANDREANI';
  if (s.includes('deposito') || s.includes('depósito') || s.includes('pilar')) return 'DEPOSITO';
  if (s.includes('express') || s.includes('flex') || s.includes('moto')) return 'FLEX';
  if (s.includes('correo') || s.includes('punto de retiro') || s.includes('sucursal')) return 'CORREO';
  return '';
}

// Impresa = la venta está "en preparación" o más adelante (despachada, entregada...).
function impresa(o) {
  return (o.fulfillments || []).some(f => f.status && f.status !== 'UNPACKED');
}

export function makeEnviosHoja({ tnFetch }) {
  async function tick(env) {
    const url = (env.ENVIOS_HOJA_URL || '').trim();
    if (!url) return { nada: true };
    const desde = new Date(Date.now() - 3 * 86400000).toISOString();
    const filas = [];
    for (let page = 1; page <= 5; page++) {
      const d = await tnFetch(env, 'GET', `/orders?per_page=100&page=${page}&updated_at_min=${encodeURIComponent(desde)}`).catch(e => {
        if (/404|Last page/i.test(String(e.message))) return [];
        throw e;
      });
      const lista = Array.isArray(d) ? d : [];
      for (const o of lista) {
        if (!o.number) continue;
        filas.push([o.number, impresa(o), o.contact_name || (o.customer || {}).name || '', pago(o), envio(o)]);
      }
      if (lista.length < 100) break;
    }
    if (!filas.length) return { filas: 0 };
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filas }), redirect: 'follow' });
    const txt = await r.text();
    return { filas: filas.length, status: r.status, resp: txt.slice(0, 300) };
  }
  return { tick };
}
