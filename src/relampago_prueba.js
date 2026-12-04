// relampago_prueba.js: PRUEBA de crear una oferta relámpago propia con fecha y franja elegidas (4/11/2026).
// ML no documenta si se puede elegir la fecha por API. Esta página prueba con UNA publicación y muestra la respuesta.
// Descuento máximo 15% (regla de Tobias). Se frena en el primer intento que ML acepte.
//
// /promos/relampago-prueba?key=&item=MLA...&fecha=AAAA-MM-DD&franja=am|pm&pct=15&stock=5&modo=ver|crear
//   ver   -> solo lee: propuestas relámpago de esa publicación y sus promos actuales
//   crear -> intenta crear la oferta

export function makeRelampagoPrueba(d) {
  const { mlGet, mlSend } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 400);
  const leer = async (env, path) => { try { return await mlGet(env, path); } catch (e) { return { error: txt(e) }; } };

  async function correr(env, q) {
    const item = String(q.item || '').toUpperCase();
    if (!/^MLA\d+$/.test(item)) return { error: 'item inválido' };
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(q.fecha || '') ? q.fecha : null;
    if (!fecha) return { error: 'fecha inválida (AAAA-MM-DD)' };
    const pm = q.franja === 'pm';
    const pct = Math.min(15, Math.max(1, Number(q.pct) || 15));
    const stock = Math.max(1, Math.min(50, parseInt(q.stock, 10) || 5));
    const out = { item, fecha, franja: pm ? '12 a 24' : '0 a 12', pct, stock };
    out.candidatas = await leer(env, `/seller-promotions/promotions/LGH-MLA1000/items?promotion_type=LIGHTNING&status=candidate&item_id=${item}&app_version=v2`);
    out.promos_actuales = await leer(env, `/seller-promotions/items/${item}?app_version=v2`);
    const it = await leer(env, `/items/${item}?attributes=id,price,original_price`);
    const lista = Number(it.original_price || it.price);
    out.precio_lista = lista;
    if (!(lista > 0)) return { ...out, error: 'no pude leer el precio de lista' };
    const precio = Math.ceil(lista * (100 - pct)) / 100;   // redondeo hacia arriba: nunca más de pct
    out.precio_oferta = precio;
    if (q.modo !== 'crear') return out;

    const d2 = new Date(fecha + 'T00:00:00Z'); d2.setUTCDate(d2.getUTCDate() + 1);
    const sig = d2.toISOString().slice(0, 10);
    const ini = pm ? `${fecha}T12:00:00` : `${fecha}T00:00:00`;
    const fin = pm ? `${sig}T00:00:00` : `${fecha}T12:00:00`;
    const base = { promotion_type: 'LIGHTNING', deal_price: precio, stock };
    const formas = [
      { ...base, start_date: ini, finish_date: fin },
      { ...base, promotion_id: 'LGH-MLA1000', start_date: ini, finish_date: fin },
      { ...base, promotion_id: 'LGH-MLA1000', start_date: ini + '-03:00', finish_date: fin + '-03:00' },
    ];
    out.intentos = [];
    for (const body of formas) {
      try {
        const r = await mlSend(env, 'POST', `/seller-promotions/items/${item}?app_version=v2`, body);
        out.intentos.push({ body, ok: true, respuesta: r });
        out.funciono = true;
        break;
      } catch (e) { out.intentos.push({ body, ok: false, error: txt(e) }); }
    }
    out.promos_despues = await leer(env, `/seller-promotions/items/${item}?app_version=v2`);
    return out;
  }
  return { correr };
}
