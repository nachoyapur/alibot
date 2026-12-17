// promos_alinear.js: deja en el mismo precio todas las promos de una publicación (pedido de Tobias, 17/12/2026).
// ML muestra siempre la más barata, así que una promo más barata que la regla le gana a las demás.
// Lista fija revisada el 17/12/2026; corre sola en el cron (unas pocas por minuto) y avisa por Telegram al terminar.
//   - Si hay que BAJAR el precio: PUT (ML deja bajar).
//   - Si hay que SUBIR: ML no deja (PRICE_GT_CURRENT), se saca de esa promo y se vuelve a sumar con el precio nuevo;
//     si ML no la acepta, se intenta dejar como estaba.

const KV = 'alinear_20261217';
const PG = ['C-MLA2060903', 'SELLER_CAMPAIGN', 'promo general'];
const NAV = ['P-MLA18325002', 'DEAL', 'NAVIDAD'];
const VER = ['P-MLA18431008', 'DEAL', 'VERANO 2027'];
const LISTA = [
  ...['MLA1124572908', 'MLA2600757178', 'MLA3559019484', 'MLA3557546010'].map(i => [i, VER, 14999]),
  ...['MLA1965884066', 'MLA1968811238', 'MLA1971355728', 'MLA1971316102', 'MLA1971277670', 'MLA1971251422'].map(i => [i, VER, 16999]),
  ['MLA1517465105', PG, 12499], ['MLA1517465105', VER, 12499], ['MLA2070401939', PG, 12499], ['MLA2070401939', VER, 12499],
  ['MLA1854206353', NAV, 14999],
  ['MLA3566782338', PG, 25499],
  ...['MLA2216800505', 'MLA2278747973', 'MLA4326870378', 'MLA4326859546', 'MLA2392100191'].map(i => [i, NAV, 30999]),
  ...['MLA4326870382', 'MLA4326870374', 'MLA2392041709'].map(i => [i, PG, 30999]),
];
const POR_PASO = 3;

export function makePromosAlinear({ mlGet, mlSend, sendTelegram }) {
  const dormir = ms => new Promise(z => setTimeout(z, ms));
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 160);

  async function uno(env, [id, [pid, tipo, nombre], precio]) {
    const arr = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`);
    const p = (Array.isArray(arr) ? arr : []).find(x => x.id === pid && ['started', 'pending'].includes(x.status));
    if (!p) return `${id} ${nombre}: no está en la promo`;
    const hoy = Number(p.price);
    if (Math.abs(hoy - precio) < 1) return `${id} ${nombre}: ya estaba en $${precio}`;
    const body = { promotion_id: pid, promotion_type: tipo, deal_price: precio };
    if (precio < hoy) {
      await mlSend(env, 'PUT', `/seller-promotions/items/${id}?app_version=v2`, body);
      return `${id} ${nombre}: $${hoy} → $${precio}`;
    }
    await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?promotion_type=${tipo}&promotion_id=${pid}&app_version=v2`);
    await dormir(800);
    try { await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, body); return `${id} ${nombre}: $${hoy} → $${precio}`; }
    catch (e1) {
      await dormir(1500);
      try { await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, body); return `${id} ${nombre}: $${hoy} → $${precio}`; }
      catch (e2) {
        let vuelta;
        try { await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, { ...body, deal_price: hoy }); vuelta = `quedó en $${hoy} como antes`; }
        catch (e3) { vuelta = 'OJO: quedó FUERA de la promo'; }
        throw new Error(`ML no aceptó $${precio} (${txt(e2).slice(0, 90)}); ${vuelta}`);
      }
    }
  }

  async function tick(env) {
    let st; try { st = JSON.parse((await env.KV.get(KV)) || 'null'); } catch { st = null; }
    if (!st) st = { i: 0, ok: [], err: [], fin: false };
    if (st.fin) return { nada: true };
    const fin = Math.min(LISTA.length, st.i + POR_PASO);
    for (; st.i < fin; st.i++) {
      try { st.ok.push(await uno(env, LISTA[st.i])); } catch (e) { st.err.push(`${LISTA[st.i][0]} ${LISTA[st.i][1][2]}: ${txt(e)}`); }
      await dormir(400);
    }
    if (st.i >= LISTA.length) {
      st.fin = true;
      const L = ['🔧 <b>Promos alineadas (mismo precio en todas las promos de cada publicación)</b>', '', ...st.ok.map(x => '• ' + x)];
      if (st.err.length) L.push('', `<b>No se pudo: ${st.err.length}</b>`, ...st.err.map(x => '• ' + x));
      const chat = String(env.PROMOS_CHAT_ID || '').trim() || null;
      try { await sendTelegram(env, L.join('\n').slice(0, 4000), {}, chat); } catch (e) { st.sinAviso = txt(e); }
    }
    await env.KV.put(KV, JSON.stringify(st));
    return { nada: false, i: st.i, total: LISTA.length };
  }

  const estado = async env => { try { return JSON.parse((await env.KV.get(KV)) || 'null'); } catch { return null; } };
  return { tick, estado };
}
