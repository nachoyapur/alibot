// relampago_propias.js: crea todos los días ofertas relámpago propias (pedido de Tobias, 4/11/2026).
//
// Reglas de Tobias:
//   - A todas las publicaciones activas que ML acepte, con 30 unidades (o lo que tengan, mínimo 5) (17/12/2026).
//   - Descuento entre 10% y 15%; si el título o la familia dicen "plato(s) de sitio" o individuales, entre 15% y 20% (30/12/2026).
//     Se prueba primero con el mínimo (10% o 15%); si ML rechaza el precio, se prueba una vez con el máximo (15% o 20%).
//   - Cada día carga las dos franjas (0 a 12 y 12 a 24) del día siguiente. A mano se puede cargar otra fecha (?fecha=).
// Probado el 4/11/2026: POST /seller-promotions/items/{id}?app_version=v2 con
//   {promotion_type:"LIGHTNING", deal_price, stock, start_date:"AAAA-MM-DDT12:00:00", finish_date:"AAAA-MM-DDT00:00:00"}
//   ML la acepta (OFFER-MLA1388937559-11728023208).
//
// Corre en el cron de la mañana después de las promos y del reporte de publicidad. RELAMPAGO_MODE = "on" | "off".
// Páginas (con ?key=): /promos/relampagos (estado y botón para avanzar a mano), /promos/relampagos/paso

import { precioRedondo, zonasEvitar } from './promos.js';

const KV_KEY = 'relp_estado';
const POR_PASO = 30;          // pedidos a ML por paso (el plan gratis corta en 50)
const STOCK = 30;        // unidades por relámpago (antes 5; Tobias, 17/12/2026). Si la publicación tiene menos, se usa lo que tenga.
const STOCK_MIN = 5;     // con menos de esto no se carga relámpago
const RANGO = { normal: [10, 15], plato: [15, 20] }; // vuelve a 10–15 y 15–20 el 30/12/2026 (del 14 al 30/12 fue 5–12 y 15–18)
const DIAS_ADELANTE = 1;   // cada día arma las de mañana (Tobias, 4/11/2026)
// Rehacer las ya programadas con el stock nuevo (Tobias, 17/12/2026): el cron solo borra las relámpago pendientes
// con menos unidades que las de ahora y vuelve a cargar estas fechas, una por una. La primera fecha hace el borrado.
const REHACER = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'];
// La API de ML responde OK al DELETE de relámpagos pero no las borra (probado 17/12/2026): las viejas se borran desde el
// navegador de Tobias y el bot solo recarga. RECARGA_DESDE: hora AR desde la que arranca la recarga (ISO), para dar
// tiempo al borrado.
const RECARGA_DESDE = '2026-12-17T14:50:00-03:00';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ');
const esPlato = (...t) => t.some(x => /\bplatos? de sitio\b|\bindividual(es)?\b/.test(norm(x))); // individuales cuentan como platos de sitio (14/12/2026)
const diaAR = (n = 0) => new Date(Date.now() - 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function makeRelampagoPropias(d) {
  const { mlGet, mlSend, sendTelegram } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 200);
  const clave = st => (st && st.rehacer ? `${KV_KEY}_r2_${st.fecha}` : st && st.manual ? `${KV_KEY}_${st.fecha}` : KV_KEY);
  const leer = async (env, fecha, rehacer = false) => { try { return JSON.parse((await env.KV.get(fecha ? `${KV_KEY}_${rehacer ? 'r2_' : ''}${fecha}` : KV_KEY)) || 'null'); } catch { return null; } };
  const dormir = ms => new Promise(z => setTimeout(z, ms));
  const esFreno = t => /\b(403|429)\b|too many|rate limit|forbidden/i.test(t);
  const guardar = (env, st) => env.KV.put(clave(st), JSON.stringify(st));

  function nuevo(fechaManual, rehacer = false, borrar = false) {
    const fecha = fechaManual || diaAR(DIAS_ADELANTE);
    return { dia: diaAR(), fecha, manual: !!fechaManual, rehacer, b: borrar ? { i: 0, cola: null, ok: 0, nErr: 0, err: {} } : null, fase: 'lista', scroll: null, ids: [], items: [], i: 0, franja: 0, inicio: Date.now(),
      ok: [0, 0], subio: 0, ya: 0, saltadas: 0, errores: {}, nErr: 0 };
  }

  function franjas(fecha) {
    const d2 = new Date(fecha + 'T00:00:00Z'); d2.setUTCDate(d2.getUTCDate() + 1);
    const sig = d2.toISOString().slice(0, 10);
    return [[`${fecha}T00:00:00`, `${fecha}T12:00:00`], [`${fecha}T12:00:00`, `${sig}T00:00:00`]];
  }

  // fechaManual (AAAA-MM-DD): corrida aparte para esa fecha, con su propio estado.
  async function paso(env, forzar = false, fechaManual = null, rehacer = false, borrar = false) {
    if (fechaManual && !/^\d{4}-\d{2}-\d{2}$/.test(fechaManual)) return { error: 'fecha inválida' };
    let st = await leer(env, fechaManual, rehacer);
    if (forzar || !st || (!fechaManual && st.dia !== diaAR())) st = nuevo(fechaManual, rehacer, borrar);
    if (st.fase === 'listo') return vista(st);
    let pedidos = 0;
    // 1. Lista de publicaciones activas (con título, familia, precio y stock).
    while (st.fase === 'lista' && pedidos < POR_PASO) {
      if (!st.ids.length || st.scroll) {
        const s = await mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?status=active&search_type=scan&limit=100${st.scroll ? '&scroll_id=' + encodeURIComponent(st.scroll) : ''}`);
        pedidos++;
        const r = s.results || [];
        st.ids.push(...r);
        st.scroll = r.length ? s.scroll_id : null;
        if (r.length) continue;
      }
      // detalle de a 20
      const hechos = st.items.length + st.saltadas;
      if (hechos >= st.ids.length) { st.fase = st.b ? 'borrar' : 'cargar'; break; }
      const lote = st.ids.slice(hechos, hechos + 20);
      let r;
      try {
        if (pedidos) await new Promise(z => setTimeout(z, 400));
        r = await mlGet(env, `/items?ids=${lote.join(',')}`);
      } catch (e) {
        // ML corta con 403/429 si se le pide mucho seguido (4/11/2026): se guarda por dónde va y se sigue en el próximo paso.
        if (/ML (403|429)/.test(String(e.message))) { await guardar(env, st); return { ...vista(st), espera: true, nota: 'ML pidió frenar un momento; sigue sola en el próximo paso' }; }
        throw e;
      }
      pedidos++;
      for (const x of r || []) {
        const b = x.body || {};
        const lista = Number(b.original_price || b.price);
        if (!b.id || b.status !== 'active' || !(lista > 0) || !(b.available_quantity >= STOCK_MIN)) { st.saltadas++; continue; }
        st.items.push([b.id, lista, esPlato(b.title, b.family_name) ? 1 : 0, Math.min(STOCK, b.available_quantity)]);
      }
      // ids que ML no devolvió
      const vistos = new Set((r || []).map(x => x.body && x.body.id));
      st.saltadas += lote.filter(i => !vistos.has(i)).length;
    }
    // 1b. Rehacer (17/12/2026): borrar las relámpago pendientes (de cualquier fecha) con menos unidades que las de ahora.
    while (st.fase === 'borrar' && pedidos < POR_PASO - 1) {
      const B = st.b;
      // v2 (17/12): el primer intento devolvía OK pero ML no las borraba; se arranca de nuevo con promotion_id y control.
      if (!B.v2) { Object.assign(B, { v2: true, i: 0, cola: null, ok: 0, nErr: 0, err: {}, revisadas: 0, quedaron: 0 }); }
      if (B.revisadas >= 5 && B.quedaron >= B.revisadas) { B.corte = true; B.nota = 'ML responde OK pero no las borra'; st.fase = 'resumen'; break; }
      if (B.i >= st.items.length) { st.fase = 'cargar'; break; }
      if (B.ok === 0 && B.nErr >= 20) { B.corte = true; st.fase = 'cargar'; break; }   // ML no deja borrar: no insistir
      const [id, , , cant] = st.items[B.i];
      if (!B.cola) {
        let arr;
        try { if (pedidos) await dormir(250); pedidos++; arr = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`); }
        catch (e) { const t = txt(e); if (esFreno(t)) { await guardar(env, st); return { ...vista(st), espera: true }; } B.i++; continue; }
        B.cola = (Array.isArray(arr) ? arr : []).filter(p => p.type === 'LIGHTNING' && p.status === 'pending' && (p.ref_id || p.offer_id)
          && !(Number(p.stock && p.stock.remaining_stock) >= (cant || STOCK_MIN))).map(p => [p.ref_id || p.offer_id, p.id || '']);
        B.borrando = B.cola.map(c => c[0]); B.actual = id;
      }
      while (B.cola.length && pedidos < POR_PASO - 1) {
        try {
          await dormir(250); pedidos++;
          const [ref, pid] = B.cola[0];
          await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?promotion_type=LIGHTNING${pid ? '&promotion_id=' + encodeURIComponent(pid) : ''}&offer_id=${encodeURIComponent(ref)}&app_version=v2`);
          B.ok++;
        } catch (e) {
          const t = txt(e);
          if (esFreno(t)) { await guardar(env, st); return { ...vista(st), espera: true }; }
          B.nErr++; const k = t.slice(0, 120) || 'error'; B.err[k] = (B.err[k] || 0) + 1;
        }
        B.cola.shift();
      }
      if (!B.cola.length) {
        // Control en las primeras publicaciones: que de verdad no estén más.
        if (B.borrando && B.borrando.length && B.revisadas < 5 && pedidos < POR_PASO - 1) {
          try {
            await dormir(1500); pedidos++;
            const de = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`);
            const siguen = (Array.isArray(de) ? de : []).filter(p => B.borrando.includes(p.ref_id || p.offer_id) && p.status === 'pending').length;
            B.revisadas++; if (siguen) B.quedaron++;
            B.control = (B.control || []).concat(`${id}: borré ${B.borrando.length}, siguen ${siguen}`).slice(-10);
          } catch (e) { /* sin control */ }
        }
        B.cola = null; B.borrando = null; B.i++;
      }
    }
    // 2. Cargar las dos franjas.
    const F = franjas(st.fecha);
    while (st.fase === 'cargar' && pedidos < POR_PASO - 1) {
      if (st.i >= st.items.length) { st.franja++; st.i = 0; if (st.franja >= 2) { st.fase = 'resumen'; break; } continue; }
      const [id, lista, plato, cant] = st.items[st.i];
      const [lo, hi] = plato ? RANGO.plato : RANGO.normal;
      let hecho = false, ultimo = '';
      // Primero un precio terminado en 499/999 dentro de la banda (Tobias, 10/11/2026); si no hay o ML lo
      // rechaza por precio, el de siempre: lo y después hi.
      const red = precioRedondo(lista, lo, hi);
      // Zonas de escalón de ML (14/12/2026): si el precio cae en una, se usa el 999 justo debajo del escalón,
      // siempre que no pase el descuento máximo; si lo pasa, ese precio no se prueba.
      const fueraZona = ([pct, precio]) => {
        const z = zonasEvitar(null, false).find(([a, b]) => precio >= a && precio <= b);
        if (!z) return [pct, precio];
        return (lista - z[2]) / lista * 100 <= hi + 1e-9 ? [pct, z[2]] : null;
      };
      const intentos = (red ? [['r', red]] : []).concat([[lo, Math.ceil(lista * (100 - lo)) / 100], [hi, Math.ceil(lista * (100 - hi)) / 100]])
        .map(fueraZona).filter(Boolean);
      for (const [pct, precio] of intentos) {
        try {
          if (pedidos) await new Promise(z => setTimeout(z, 250));
          pedidos++;
          await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`,
            { promotion_type: 'LIGHTNING', deal_price: precio, stock: cant || STOCK_MIN, start_date: F[st.franja][0], finish_date: F[st.franja][1] });
          st.ok[st.franja]++; if (pct === hi) st.subio++; if (pct === 'r') st.redondo = (st.redondo || 0) + 1;
          hecho = true; break;
        } catch (e) {
          ultimo = txt(e);
          if (/\b(403|429)\b|too many|rate limit|forbidden/i.test(ultimo)) { await guardar(env, st); return { ...vista(st), espera: true, nota: 'ML pidió frenar un momento; sigue sola en el próximo paso' }; }
          if (/already|ya existe|exist|overlap|superpo/i.test(ultimo)) { st.ya++; hecho = true; break; }
          if (!/price|precio|discount|descuento/i.test(ultimo) || pct === hi) break;   // solo reintenta si es por el precio
        }
      }
      if (!hecho) { st.nErr++; const k = ultimo.slice(0, 120) || 'error'; st.errores[k] = (st.errores[k] || 0) + 1; }
      st.i++;
    }
    if (st.fase === 'resumen') {
      const L = [`⚡ <b>Relámpago propias ${st.fecha.slice(8, 10)}/${st.fecha.slice(5, 7)}</b>`, '',
        `0 a 12: ${st.ok[0]} · 12 a 24: ${st.ok[1]}`,
        `Con el descuento más alto (15%, o 20% en platos de sitio): ${st.subio}`,
        `Con precio terminado en 499/999: ${st.redondo || 0}`,
        st.ya ? `Ya tenían relámpago en esa franja: ${st.ya}` : '',
        `Publicaciones activas revisadas: ${st.items.length} (salteadas por stock menor a ${STOCK_MIN} u otro motivo: ${st.saltadas})`].filter(Boolean);
      if (st.b) {
        L.push('', `🗑 Relámpagos viejas borradas (para recargarlas con ${STOCK} unidades): ${st.b.ok}` + (st.b.nErr ? ` · no se pudieron borrar: ${st.b.nErr}` : ''));
        if (st.b.corte) L.push('⚠️ ML no dejó borrar las relámpago viejas: se frenó el borrado' + (st.b.nota ? ` (${st.b.nota})` : '') + '. No se recargó nada.');
        Object.entries(st.b.err).sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([k, n]) => L.push(`• ${esc(k)}: ${n}`));
      }
      const er = Object.entries(st.errores).sort((a, b) => b[1] - a[1]);
      if (er.length) { L.push('', `<b>Rechazadas por ML: ${st.nErr}</b>`); er.slice(0, 6).forEach(([k, n]) => L.push(`• ${esc(k)}: ${n}`)); }
      const chat = String(env.PROMOS_CHAT_ID || '').trim() || null;
      try { await sendTelegram(env, L.join('\n').slice(0, 4000), {}, chat); } catch (e) { st.sinAviso = txt(e); }
      st.fase = 'listo'; st.fin = Date.now();
    }
    await guardar(env, st);
    return vista(st);
  }

  const vista = st => ({ dia: st.dia, fecha: st.fecha, fase: st.fase, publicaciones: (st.items || []).length, franja: st.franja, avance: st.i,
    ok: st.ok, subio: st.subio, ya: st.ya, errores: st.nErr, rehacer: !!st.rehacer,
    borrado: st.b ? { avance: st.b.i, borradas: st.b.ok, errores: st.b.nErr, corte: !!st.b.corte, nota: st.b.nota || null, actual: st.b.actual || null,
      revisadas: st.b.revisadas || 0, quedaron: st.b.quedaron || 0, control: st.b.control || [] } : null });

  async function tick(env) {
    if (String(env.RELAMPAGO_MODE || 'off').trim() !== 'on') return { nada: true };
    const st = await leer(env);
    if (!(st && st.dia === diaAR() && st.fase === 'listo')) return paso(env, false);
    // Si hay una carga a mano sin terminar para hoy o mañana, el cron la sigue sola (no hace falta dejar la página abierta).
    for (const f of [diaAR(0), diaAR(1), diaAR(2)]) {
      const m = await leer(env, f);
      if (m && m.manual && m.fase !== 'listo') return paso(env, false, f);
    }
    // Rehacer las fechas ya cargadas con el stock nuevo (17/12/2026), de a una; la primera que queda borra las viejas.
    const pend = Date.now() >= Date.parse(RECARGA_DESDE) ? REHACER.filter(f => f > diaAR(0)) : [];
    for (const f of pend) {
      const m = await leer(env, f, true);
      if (!m) return paso(env, true, f, true, false);   // solo recarga (sin borrar por API)
      if (m.fase !== 'listo') return paso(env, false, f, true);
    }
    return { nada: true };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Relámpago propias</title><style>body{font:15px system-ui;margin:16px;max-width:800px}button{font:inherit;padding:8px 14px}pre{background:#f4f4f4;padding:8px}</style>
<h2>Relámpago propias</h2>
<p>Todos los días, después de las promos, carga relámpago de 5 unidades en las dos franjas de mañana: 10% (si ML no lo acepta, 15%) y en platos de sitio 15% (o 20%).</p>
<button onclick="go('')">Correr / seguir la automática de hoy</button>
<p>Cargar a mano otra fecha: <input type="date" id="f"> <button onclick="go(document.getElementById('f').value)">Cargar esa fecha</button>
<button onclick="if(confirm('¿Volver a correr esa fecha desde cero? Las que ya tienen relámpago se saltean.'))go(document.getElementById('f').value,1)">Volver a correr esa fecha</button></p><pre id="m"></pre>
<script>const key=${JSON.stringify(key || '')};
async function go(f,nuevo){if(nuevo&&!f){alert('Elegí la fecha');return}const m=document.getElementById('m');for(let i=0;i<300;i++){
const r=await fetch('/promos/relampagos/paso?key='+encodeURIComponent(key)+(f?'&fecha='+f:'')+(nuevo&&i===0?'&nuevo=1':''));const d=await r.json();m.textContent=JSON.stringify(d,null,2);
if(d.error||d.fase==='listo')return;if(d.espera)await new Promise(z=>setTimeout(z,15000));}}</script>`;
  }
  // Solo lectura (17/12/2026): estado del día y del rehacer, para que Claude lo pueda mirar con la clave de lectura.
  async function estado(env) {
    const out = { diario: vista((await leer(env)) || {}), rehacer: {} };
    for (const f of REHACER) { const m = await leer(env, f, true); out.rehacer[f] = m ? { ...vista(m), errores_carga: m.errores, errores_borrado: m.b ? m.b.err : null } : null; }
    for (const f of [diaAR(0), diaAR(1), diaAR(2)]) { const m = await leer(env, f); if (m) out['manual_' + f] = vista(m); }
    return out;
  }

  return { paso, tick, page, estado };
}
