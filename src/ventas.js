// ventas.js: productos vendidos en Tiendanube por semana (para cruzarlos con el catálogo de Meta).
// Pedido de Tobias el 20/10/2026. Solo LEE pedidos de Tiendanube: no cambia nada en la tienda.
//
// Ruta (con ?key=):
//   GET /ventas/semana?key=&desde=2026-10-12&hasta=2026-10-18
//     -> una fila por variante vendida en ese rango (días en hora de Buenos Aires, de lunes a domingo):
//        variant_id, product_id, sku, nombre, variante, cantidad, venta, pedidos
//     Solo cuenta pedidos pagados y no cancelados.
//     Opcional: &pagos=todos para incluir pedidos no pagados (no cancelados).
//
// El id de variante (variant_id) es el mismo que usa el catálogo de Meta como ID de producto.

export function makeVentas(deps) {
  const { tnFetch } = deps;
  const POR_PAGINA = 200;
  const MAX_PAGINAS = 10; // tope de seguridad: 2000 pedidos por consulta

  // Fecha 'YYYY-MM-DD' en hora de Buenos Aires (UTC-3) -> ISO en UTC
  function limite(dia, fin) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia || '');
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3], fin ? 23 + 3 : 3, fin ? 59 : 0, fin ? 59 : 0);
    return new Date(t).toISOString().replace('.000Z', '+0000');
  }

  function texto(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    return v.es || Object.values(v)[0] || '';
  }

  async function semana(env, desde, hasta, pagos) {
    const min = limite(desde, false);
    const max = limite(hasta, true);
    if (!min || !max) throw new Error('Usá ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD');
    const soloPagados = pagos !== 'todos';
    const porVariante = new Map();
    let pedidos = 0, cancelados = 0, sinPago = 0, paginas = 0, completo = true;

    for (let page = 1; page <= MAX_PAGINAS; page++) {
      const q = `/orders?created_at_min=${encodeURIComponent(min)}&created_at_max=${encodeURIComponent(max)}&per_page=${POR_PAGINA}&page=${page}&fields=id,number,created_at,status,payment_status,products`;
      const lista = await tnFetch(env, 'GET', q);
      const os = Array.isArray(lista) ? lista : [];
      paginas++;
      for (const o of os) {
        if (o.status === 'cancelled') { cancelados++; continue; }
        if (soloPagados && o.payment_status !== 'paid') { sinPago++; continue; }
        pedidos++;
        const vistos = new Set();
        for (const p of o.products || []) {
          const vid = String(p.variant_id || p.product_id || '');
          if (!vid) continue;
          const qty = Number(p.quantity) || 0;
          const precio = Number(p.price) || 0;
          let f = porVariante.get(vid);
          if (!f) {
            f = {
              variant_id: String(p.variant_id || ''),
              product_id: String(p.product_id || ''),
              sku: (p.sku || '').trim(),
              nombre: texto(p.name),
              variante: Array.isArray(p.variant_values) ? p.variant_values.map(texto).filter(Boolean).join(' / ') : '',
              cantidad: 0,
              venta: 0,
              pedidos: 0,
            };
            porVariante.set(vid, f);
          }
          f.cantidad += qty;
          f.venta += precio * qty;
          if (!vistos.has(vid)) { f.pedidos += 1; vistos.add(vid); }
        }
      }
      if (os.length < POR_PAGINA) break;
      if (page === MAX_PAGINAS) completo = false;
    }

    const filas = [...porVariante.values()].map(f => ({ ...f, venta: Math.round(f.venta * 100) / 100 }))
      .sort((a, b) => b.venta - a.venta);
    return { desde, hasta, pedidos, cancelados, sin_pago: soloPagados ? sinPago : 0, paginas, completo, filas };
  }

  return { semana };
}
