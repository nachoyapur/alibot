// publicidad_reporte.js: reporte diario de Mercado Ads por publicación madre (grupo de anuncio). SOLO LECTURA.
// Pedido de Tobias el 4/11/2026. Todos los días, cuando termina la corrida de promos (ventana del cron de 7 a 11),
// junta gasto, ingresos y ventas de los últimos 7 y 14 días (hasta ayer), arma un CSV y lo manda al grupo de
// Telegram con un resumen: ACOS mayor a 16% en 7 y en 14 días, y las que gastaron sin vender en 14 días.
// No pausa ni cambia nada en Mercado Ads.
//
// Páginas (con ?key=):
//   /publicidad/reporte        -> corre el reporte ahora (aunque ya se haya mandado hoy) y lo manda a Telegram
//   /publicidad/reporte/paso   -> un paso (lo usa la página)
//
// API ML (api-version 2), probadas el 30/10/2026:
//   GET /advertising/MLA/advertisers/{id}/product_ads/ads/search?limit=50&offset=&date_from=&date_to=&metrics=
//   GET /advertising/MLA/advertisers/{id}/product_ads/campaigns/search?limit=50
// Variables: REPORTE_CHAT_ID (si está vacía usa PROMOS_CHAT_ID), ADS_ADVERTISER_ID (opcional, si no lo pide a ML).

const LIMIT = 50;
const PAGINAS_POR_PASO = 30;   // el plan gratis corta en 50 pedidos por ejecución
const ACOS_MAX = 0.16;
const SIN_VENTAS_MIN = 2000;   // gasto mínimo en 14 días para contar "gastó y no vendió"
const KV_KEY = 'pubrep_estado';
const METRICS = 'clicks,prints,cost,units_quantity,total_amount';

const diaAR = (offsetDias = 0) => new Date(Date.now() - 3 * 3600e3 + offsetDias * 864e5).toISOString().slice(0, 10);
const num = x => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
const pesos = x => '$' + Math.round(x).toLocaleString('es-AR');
const pct = x => (Math.round(x * 1000) / 10).toString().replace('.', ',') + '%';
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function makePublicidadReporte(d) {
  const { adsFetch, tgDoc, sendTelegram } = d;

  async function advertiserId(env) {
    if (env.ADS_ADVERTISER_ID) return env.ADS_ADVERTISER_ID;
    const r = await adsFetch(env, 'GET', '/advertising/advertisers?product_id=PADS', null, '1');
    const a = (r.data?.advertisers || []).find(x => x.site_id === 'MLA') || (r.data?.advertisers || [])[0];
    if (!a) throw new Error(`No pude leer el anunciante (ML ${r.status})`);
    return a.advertiser_id;
  }

  function nuevo() {
    const hasta = diaAR(-1);
    return { dia: diaAR(), hasta, desde14: diaAR(-14), desde7: diaAR(-7), fase: 'v14', offset: 0, total: null,
      adv: null, campanas: null, grupos: {}, inicio: Date.now() };
  }

  async function leer(env) { try { return JSON.parse((await env.KV.get(KV_KEY)) || 'null'); } catch { return null; } }
  async function guardar(env, st) { await env.KV.put(KV_KEY, JSON.stringify(st)); }

  // Un paso: lee hasta PAGINAS_POR_PASO páginas de la ventana que toca y, al final, manda el reporte.
  async function paso(env, forzar = false) {
    let st = await leer(env);
    if (forzar || !st || st.dia !== diaAR()) st = nuevo();
    if (st.fase === 'listo') return { fase: 'listo', dia: st.dia };
    if (!st.adv) st.adv = await advertiserId(env);
    if (!st.campanas) {
      const r = await adsFetch(env, 'GET', `/advertising/MLA/advertisers/${st.adv}/product_ads/campaigns/search?limit=50`);
      st.campanas = {};
      for (const c of (r.data?.results || [])) st.campanas[c.id] = (c.name || '').trim();
    }
    let paginas = 0;
    while (paginas < PAGINAS_POR_PASO && (st.fase === 'v14' || st.fase === 'v7' || st.fase === 'v1')) {
      const desde = st.fase === 'v14' ? st.desde14 : st.fase === 'v7' ? st.desde7 : st.hasta;
      const q = `limit=${LIMIT}&offset=${st.offset}&date_from=${desde}&date_to=${st.hasta}&metrics=${METRICS}`;
      const r = await adsFetch(env, 'GET', `/advertising/MLA/advertisers/${st.adv}/product_ads/ads/search?${q}`);
      paginas++;
      if (!r.ok) throw new Error(`ML ${r.status} leyendo anuncios`);
      const res = r.data?.results || [];
      for (const a of res) {
        const m = a.metrics || {};
        const cost = num(m.cost);
        const g = String(a.ad_group_id || a.item_id);
        if (st.fase === 'v14') {
          if (cost <= 0) continue;
          const x = st.grupos[g] || (st.grupos[g] = { item: a.item_id, t: a.title || '', camp: a.campaign_id, est: a.status, n: 0, c14: 0, i14: 0, v14: 0, k14: 0, c7: 0, i7: 0, v7: 0 });
          x.n++; x.c14 += cost; x.i14 += num(m.total_amount); x.v14 += num(m.units_quantity); x.k14 += num(m.clicks);
          if ((a.title || '').length && (a.title.length < x.t.length || !x.t)) x.t = a.title;
          if (a.status === 'active') x.est = 'active';
        } else if (st.fase === 'v7') {
          const x = st.grupos[g];
          if (!x) continue;
          x.c7 += cost; x.i7 += num(m.total_amount); x.v7 += num(m.units_quantity);
        } else {
          const x = st.grupos[g];
          if (!x) continue;
          x.c1 = (x.c1 || 0) + cost;
        }
      }
      const total = r.data?.paging?.total ?? null;
      st.offset += LIMIT;
      if ((total != null && st.offset >= total) || res.length < LIMIT) {
        st.fase = st.fase === 'v14' ? 'v7' : st.fase === 'v7' ? 'v1' : 'enviar';
        st.offset = 0;
      }
    }
    if (st.fase === 'enviar') {
      await enviar(env, st);
      st.fase = 'listo'; st.fin = Date.now();
    }
    await guardar(env, st);
    return { fase: st.fase, offset: st.offset, grupos: Object.keys(st.grupos).length };
  }

  async function enviar(env, st) {
    const G = Object.values(st.grupos);
    const acos = (c, i) => (i > 0 ? c / i : null);
    for (const g of G) {
      g.a14 = acos(g.c14, g.i14); g.a7 = acos(g.c7, g.i7);
      g.nuevo = Math.abs(g.c14 - g.c7) < 1;
      g.c1 = g.c1 || 0;
      g.ayer = g.c1 > 0;   // gastó ayer: sigue activo en publicidad
      g.f7 = g.c7 > 0 && g.a7 !== null && g.a7 > ACOS_MAX;
      g.f14 = g.a14 !== null && g.a14 > ACOS_MAX;
      g.sv = g.i14 === 0 && g.c14 >= SIN_VENTAS_MIN;
    }
    const nombre = g => st.campanas?.[g.camp] || String(g.camp || '');
    // CSV con ; para que Excel en castellano lo abra en columnas.
    const f = x => (x === null ? 'Sin ventas' : pct(x));
    const n = x => String(Math.round(x));
    const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
    const filas = [['Publicación (ej.)', 'Título', 'Campaña', 'Estado', 'Pubs en el grupo', 'Inversión 7d', 'Ingresos 7d', 'Ventas 7d', 'ACOS 7d',
      'Inversión 14d', 'Ingresos 14d', 'Ventas 14d', 'Clics 14d', 'ACOS 14d', 'Gasto ayer', 'Marca'].join(';')];
    G.sort((a, b) => b.c14 - a.c14);
    // Pedido de Tobias (6/11/2026): el archivo trae TODAS las publicaciones con publicidad, no solo las de alerta.
    // La columna Marca dice cuáles tienen ACOS alto o gasto sin ventas. El mensaje de Telegram sigue mostrando solo las alertas.
    for (const g of G) {
      const marca = [g.f7 && g.f14 ? 'ACOS >16% en 7 y 14 días' : g.f7 ? 'ACOS >16% en 7 días' : g.f14 ? 'ACOS >16% en 14 días' : '',
        g.sv ? 'gastó y no vendió en 14 días' : '', g.nuevo ? 'gasta solo en la última semana (poca data)' : ''].filter(Boolean).join(' · ');
      filas.push([q(g.item), q(g.t), q(nombre(g)), q(g.est), g.n, n(g.c7), n(g.i7), n(g.v7), g.c7 > 0 ? f(g.a7) : '-',
        n(g.c14), n(g.i14), n(g.v14), n(g.k14), f(g.a14), n(g.c1), q(marca)].join(';'));
    }
    const csv = '﻿' + `Reporte de publicidad por publicación madre;7d = ${st.desde7} a ${st.hasta};14d = ${st.desde14} a ${st.hasta}\n` + filas.join('\n');

    const tot = (k) => G.reduce((s, g) => s + g[k], 0);
    const c7 = tot('c7'), i7 = tot('i7'), c14 = tot('c14'), i14 = tot('i14');
    // En la alerta solo van las que gastaron ayer (las que no gastaron ya están pausadas o frenadas).
    const ambos = G.filter(g => g.ayer && g.f7 && g.f14 && !g.nuevo);
    const solo7 = G.filter(g => g.ayer && g.f7 && !g.f14 && !g.nuevo);
    const sv = G.filter(g => g.ayer && g.sv && !g.nuevo);
    const nuevosMal = G.filter(g => g.ayer && g.nuevo && (g.f7 || g.sv));
    // Formato pensado para leer rápido en el celular (pedido de Tobias, 5/11/2026).
    const corto = t => { t = String(t || ''); if (t.length <= 34) return t; const c = t.slice(0, 34); return c.slice(0, c.lastIndexOf(' ') > 20 ? c.lastIndexOf(' ') : 34); };
    const plata = x => (x >= 1e6 ? '$' + (Math.round(x / 1e5) / 10).toString().replace('.', ',') + ' M' : x >= 1000 ? '$' + Math.round(x / 1000) + ' mil' : '$' + Math.round(x));
    const ac = a => (a === null ? 'sin ventas' : Math.round(a * 100) + '%');
    const camp = g => { const n = nombre(g); return /^\d+$/.test(n) ? '' : ` · <i>${esc(n)}</i>`; };
    const linea = g => `<b>${esc(corto(g.t))}</b>\n   ${ac(g.a7)} → ${ac(g.a14)}${camp(g)}`;
    const L = [`📊 <b>Publicidad al ${st.hasta.slice(8, 10)}/${st.hasta.slice(5, 7)}</b>`,
      `ACOS total: <b>${i7 ? pct(c7 / i7) : '-'}</b> semana · ${i14 ? pct(c14 / i14) : '-'} 2 semanas`,
      `Inversión semana: ${plata(c7)} → ingresos ${plata(i7)}`,
      '', '<i>Cada línea: ACOS 7 días → 14 días · campaña</i>'];
    const bloque = (titulo, lst) => {
      if (!lst.length) return;
      lst.sort((a, b) => (b.a7 ?? 9) - (a.a7 ?? 9));
      L.push('', `${titulo} (${lst.length})`, '');
      lst.slice(0, 12).forEach(g => L.push(linea(g)));
      if (lst.length > 12) L.push(`… y ${lst.length - 12} más en el archivo`);
    };
    bloque('🔴 <b>Para pausar: ACOS alto 7 y 14 días</b>', ambos);
    bloque('🟡 <b>Para mirar: ACOS alto solo esta semana</b>', solo7);
    bloque('⚫ <b>Gastan y no venden (14 días)</b>', sv);
    bloque('🆕 <b>Nuevas que arrancan mal</b>', nuevosMal);
    if (!ambos.length && !solo7.length && !sv.length && !nuevosMal.length) L.push('', '✅ Ninguna publicación que esté gastando tiene ACOS alto ni gasto sin ventas.');
    L.push('', '<i>Solo las que gastaron ayer. No pausé ni cambié nada.</i>');
    const chat = String(env.REPORTE_CHAT_ID || env.PROMOS_CHAT_ID || '').trim() || null;
    await sendTelegram(env, L.join('\n').slice(0, 4000), {}, chat);
    await tgDoc(env, chat, `publicidad_${st.hasta}.csv`, csv, `Todas las publicaciones con publicidad (${G.length}). La columna Marca indica las de ACOS mayor a 16% o gasto sin ventas.`);
  }

  // Cron: una vez por día, después de que terminó la corrida de promos.
  async function tick(env) {
    const st = await leer(env);
    const ahora = new Date(Date.now() - 3 * 3600e3);
    if (ahora.getUTCHours() < 7) return { nada: true };
    if (st && st.dia === diaAR() && st.fase === 'listo') return { nada: true };
    return paso(env, false);
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reporte de publicidad</title><style>body{font:15px system-ui;margin:16px;max-width:800px}button{font:inherit;padding:8px 14px}</style>
<h2>Reporte de publicidad (solo lectura)</h2>
<p>Arma el reporte de 7 y 14 días hasta ayer y lo manda al grupo de Telegram. Se corre solo todos los días después de las promos.</p>
<button onclick="go()">Armar y mandar ahora</button><p id="m"></p>
<script>const key=${JSON.stringify(key || '')};
async function go(){const m=document.getElementById('m');let f=1;
for(let i=0;i<20;i++){m.textContent='Trabajando... paso '+(i+1);
const r=await fetch('/publicidad/reporte/paso?key='+encodeURIComponent(key)+(f?'&nuevo=1':''));f=0;const d=await r.json();
if(d.error){m.textContent='Error: '+d.error;return}if(d.fase==='listo'){m.textContent='Listo: mandado a Telegram ('+d.grupos+' publicaciones con gasto).';return}}
m.textContent='Tardó más de lo esperado, tocá de nuevo.'}</script>`;
  }

  return { paso, tick, page };
}
