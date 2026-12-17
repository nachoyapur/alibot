// promos_alinear.js: deja en el mismo precio todas las promos de una publicación (pedido de Tobias, 17/12/2026).
// ML muestra siempre la más barata, así que una promo más barata que la regla le gana a las demás.
// Lista fija revisada el 17/12/2026; corre sola en el cron (unas pocas por minuto) y avisa por Telegram al terminar.
//   - Si hay que BAJAR el precio: PUT (ML deja bajar).
//   - Si hay que SUBIR: ML no deja (PRICE_GT_CURRENT), se saca de esa promo y se vuelve a sumar con el precio nuevo;
//     si ML no la acepta, se intenta dejar como estaba.

const KV = 'alinear_20261217';
const KV2 = 'alinear_20261217_v2';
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

  // ML tarda en procesar la baja en publicaciones con variantes (OFFER_SIBLING_CREATION_IN_PROCESS, 17/12/2026):
  // si al volver a sumarla da ese error, queda en "reponer" y se reintenta en los próximos minutos.
  const espera = e => /SIBLING_CREATION_IN_PROCESS|in process/i.test(txt(e));

  async function sumar(env, st, r) {
    const [id, pid, tipo, nombre, precio, hoy] = r;
    r[6] = (r[6] || 0) + 1;
    const arr = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`);
    const p = (Array.isArray(arr) ? arr : []).find(x => x.id === pid && ['started', 'pending'].includes(x.status));
    if (p) {
      const ya = Number(p.price);
      if (Math.abs(ya - precio) < 1) { st.ok.push(`${id} ${nombre}: $${hoy} → $${precio}`); return true; }
      if (precio < ya) { await mlSend(env, 'PUT', `/seller-promotions/items/${id}?app_version=v2`, { promotion_id: pid, promotion_type: tipo, deal_price: precio }); st.ok.push(`${id} ${nombre}: $${ya} → $${precio}`); return true; }
      if (r[6] >= 15) { st.err.push(`${id} ${nombre}: no se pudo subir, quedó en $${ya}`); return true; }
      try { await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?promotion_type=${tipo}&promotion_id=${pid}&app_version=v2`); } catch (e) { /* se reintenta */ }
      return false;
    }
    try { await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, { promotion_id: pid, promotion_type: tipo, deal_price: precio }); st.ok.push(`${id} ${nombre}: $${hoy} → $${precio}`); return true; }
    catch (e) {
      if (espera(e) && r[6] < 15) return false;
      let vuelta;
      try { await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, { promotion_id: pid, promotion_type: tipo, deal_price: hoy }); vuelta = `quedó en $${hoy} como antes`; }
      catch (e3) { if (espera(e3) && r[6] < 15) return false; vuelta = 'OJO: quedó FUERA de la promo'; }
      st.err.push(`${id} ${nombre}: ML no aceptó $${precio} (${txt(e).slice(0, 90)}); ${vuelta}`);
      return true;
    }
  }

  async function uno(env, st, [id, [pid, tipo, nombre], precio]) {
    const arr = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`);
    const p = (Array.isArray(arr) ? arr : []).find(x => x.id === pid && ['started', 'pending'].includes(x.status));
    if (!p) { st.reponer.push([id, pid, tipo, nombre, precio, precio, 0]); return; }   // quedó afuera en la primera vuelta: se vuelve a sumar
    const hoy = Number(p.price);
    if (Math.abs(hoy - precio) < 1) { st.ok.push(`${id} ${nombre}: ya estaba en $${precio}`); return; }
    if (precio < hoy) {
      await mlSend(env, 'PUT', `/seller-promotions/items/${id}?app_version=v2`, { promotion_id: pid, promotion_type: tipo, deal_price: precio });
      st.ok.push(`${id} ${nombre}: $${hoy} → $${precio}`); return;
    }
    await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?promotion_type=${tipo}&promotion_id=${pid}&app_version=v2`);
    st.reponer.push([id, pid, tipo, nombre, precio, hoy, 0]);
  }

  async function tick(env) {
    let st; try { st = JSON.parse((await env.KV.get(KV2)) || 'null'); } catch { st = null; }
    if (!st) {
      // Primera vuelta (con error de variantes): las que quedaron afuera se vuelven a sumar.
      let v1 = null; try { v1 = JSON.parse((await env.KV.get(KV)) || 'null'); } catch { /* nada */ }
      st = { i: v1 ? v1.i : 0, ok: [], err: [], reponer: [], fin: false };
      if (v1) for (const [id, [pid, tipo, nombre], precio] of LISTA.slice(0, v1.i)) st.reponer.push([id, pid, tipo, nombre, precio, precio, 0]);
    }
    if (st.fin) return { nada: true };
    // 1. Volver a sumar las que se sacaron (de a 6 por minuto).
    const quedan = []; let n = 0;
    for (const r of st.reponer) {
      if (n >= 6) { quedan.push(r); continue; }
      n++;
      let listo = false;
      try { listo = await sumar(env, st, r); } catch (e) { listo = false; }
      if (!listo) quedan.push(r);
      await dormir(400);
    }
    st.reponer = quedan;
    // 2. Seguir con la lista.
    const fin = Math.min(LISTA.length, st.i + POR_PASO);
    for (; st.i < fin; st.i++) {
      try { await uno(env, st, LISTA[st.i]); } catch (e) { st.err.push(`${LISTA[st.i][0]} ${LISTA[st.i][1][2]}: ${txt(e)}`); }
      await dormir(400);
    }
    if (st.i >= LISTA.length && !st.reponer.length) {
      st.fin = true;
      const L = ['🔧 <b>Promos alineadas (mismo precio en todas las promos de cada publicación)</b>', '', ...st.ok.map(x => '• ' + x)];
      if (st.err.length) L.push('', `<b>No se pudo: ${st.err.length}</b>`, ...st.err.map(x => '• ' + x));
      const chat = String(env.PROMOS_CHAT_ID || '').trim() || null;
      try { await sendTelegram(env, L.join('\n').slice(0, 4000), {}, chat); } catch (e) { st.sinAviso = txt(e); }
    }
    await env.KV.put(KV2, JSON.stringify(st));
    return { nada: false, i: st.i, total: LISTA.length, reponer: st.reponer.length };
  }

  const estado = async env => { try { return JSON.parse((await env.KV.get(KV2)) || (await env.KV.get(KV)) || 'null'); } catch { return null; } };
  return { tick, estado };
}
