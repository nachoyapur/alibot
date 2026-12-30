// promos_reprecio.js: aplica las reglas nuevas de descuento (14/12/2026) a lo que YA está cargado.
// La corrida diaria solo suma publicaciones nuevas; esta página recorre lo que ya tiene precio en la promo propia
// y en las campañas de ML de precio libre (DEAL), y corrige el precio final:
//   - si con la regla nueva queda con MENOS descuento (10% general, 15–20% platos de sitio), lo sube;
//   - si hoy está en una zona de escalón de ML (pierde plata por costo fijo o envío gratis), lo baja al 999 de abajo;
//   - si hoy ya tiene menos descuento que la regla nueva, no lo toca.
// /promos/reprecio (página) -> /promos/reprecio/paso?modo=simular|aplicar&nuevo=1
// Guarda cada cambio en D1 (tabla promo_reprecio) con el precio de antes, para poder volver atrás.
import { precioPromo, pesoFacturable, esServilleta, esPDS, zonasEvitar, PCT, PCT_PLATO } from './promos.js';

const POR_PASO = 50;
// Subidas en tandas (pedido de Tobias, 14/12/2026): ML no deja subir el precio de una oferta cargada, así que se saca
// de la promo y se vuelve a poner con el precio nuevo. Se hace por tandas de publicaciones, a lo largo del día:
// saca las ofertas de la tanda, espera, las vuelve a poner con el precio nuevo y descansa antes de la próxima.
const TANDA = 60;          // publicaciones por tanda (cada una puede estar en varias promos)
const ESPERA_MIN = 5;      // entre sacar y volver a poner
const PAUSA_MIN = 15;      // entre una tanda y la siguiente
const OPS_TICK = 40;       // pedidos a ML por minuto como máximo
// Publicaciones en zona de pérdida según el simulador de costos (hoja 7, 14/12/2026): van primero.
const PRIORIDAD = 'MLA1875392954,MLA1144986429,MLA1966651972,MLA2141107612,MLA2141068614,MLA2324932359,MLA4244658470,MLA2324932361,MLA2324957535,MLA2324957537,MLA4244658476,MLA4244658474,MLA4244658472,MLA4244658478,MLA4244658480,MLA1997685444,MLA1120922164,MLA1965961062,MLA2324908337,MLA2324908335,MLA4257730454,MLA2324908339,MLA2324908343,MLA2324908341,MLA2324932357,MLA1971316102,MLA2250402972,MLA1968811238,MLA1965884066,MLA1971355728,MLA1971277670,MLA1971251422,MLA3507887332,MLA1572232574,MLA2328308415,MLA4248768164,MLA2328930443,MLA2328930439,MLA4248862930,MLA4073077276,MLA4073077274,MLA4249572182,MLA1997619880,MLA3507567894,MLA3566782448,MLA3566782446,MLA3566237310,MLA1882565685,MLA1882565679,MLA1882426073'.split(',');

export function makePromosReprecio({ mlGet, mlSend, sendTelegram }) {
  const json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  const num = v => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  async function tablas(env) {
    await env.DB.batch([
      env.DB.prepare('CREATE TABLE IF NOT EXISTS promo_kv (k TEXT PRIMARY KEY, v TEXT)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS promo_reprecio (corrida TEXT, promo TEXT, item TEXT, titulo TEXT, lista REAL, antes REAL,
        despues REAL, accion TEXT, resultado TEXT, nota TEXT, ts INTEGER, PRIMARY KEY (corrida, promo, item))`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS promo_cola (corrida TEXT, promo_id TEXT, tipo TEXT, promo TEXT, item TEXT, antes REAL, nuevo REAL,
        estado TEXT, intentos INTEGER DEFAULT 0, nota TEXT, ts INTEGER, PRIMARY KEY (corrida, promo_id, item))`),
    ]);
  }
  const leer = async env => { const r = await env.DB.prepare("SELECT v FROM promo_kv WHERE k = 'reprecio'").first(); return r ? JSON.parse(r.v) : null; };
  const guardar = (env, st) => env.DB.prepare("INSERT OR REPLACE INTO promo_kv (k, v) VALUES ('reprecio', ?)").bind(JSON.stringify(st)).run();

  // Qué hacer con una publicación ya cargada.
  function decidir(it, info) {
    const orig = num(it.original_price), hoy = num(it.price);
    if (!(orig > 0) || !(hoy > 0)) return { accion: 'nada', nota: 'ML no informa los precios' };
    const plato = esPDS(info && info.title, info && info.family_name);
    const pesoG = pesoFacturable(info), serv = esServilleta(info);
    const pp = precioPromo(orig, plato ? PCT_PLATO : PCT, { pesoG, serv, plato, mn: num(it.min_discounted_price), mx: num(it.max_discounted_price) });
    if (!pp || !pp.precio) return { accion: 'nada', nota: (pp && pp.nota) || 'sin precio nuevo' };
    const enZona = zonasEvitar(pesoG, serv).find(([a, b]) => hoy >= a && hoy <= b);
    if (Math.abs(pp.precio - hoy) < 1) return { accion: 'nada', nota: 'ya tiene el precio nuevo', nuevo: pp.precio };
    // Nunca menos del 5% de descuento (regla de Tobias): si hoy tiene menos, se baja (ML deja bajar).
    if (pp.precio < hoy && (orig - hoy) / orig * 100 < PCT - 1e-9) return { accion: 'bajar', nuevo: pp.precio, nota: `tenía menos de ${PCT}% · ${pp.pct}%${pp.nota ? ' · ' + pp.nota : ''}` };
    if (pp.precio > hoy) return { accion: 'subir', nuevo: pp.precio, nota: `${pp.pct}% de descuento${pp.nota ? ' · ' + pp.nota : ''}` };
    if (enZona) return { accion: 'bajar', nuevo: pp.precio, nota: `hoy está en la zona del escalón de $${enZona[0]}${pp.nota ? ' · ' + pp.nota : ''}` };
    // Platos de sitio e individuales tienen que quedar entre 15% y 18%: si hoy tienen menos, se baja (ML deja bajar).
    if (plato) return { accion: 'bajar', nuevo: pp.precio, nota: `platos de sitio e individuales al ${pp.pct}%${pp.nota ? ' · ' + pp.nota : ''}` };
    return { accion: 'nada', nota: 'hoy ya tiene menos descuento que la regla nueva', nuevo: pp.precio };
  }

  // ML no deja SUBIR el precio de una oferta ya cargada (PRICE_GT_CURRENT, probado el 14/12/2026): hay que sacarla
  // de la promo y volver a sumarla con el precio nuevo. Si al volver a sumarla ML la rechaza, se intenta dejarla
  // como estaba (con el precio de antes) para que no quede afuera de la promo.
  async function subir(env, p, it, nuevo) {
    await mlSend(env, 'DELETE', `/seller-promotions/items/${it.id}?promotion_type=${p.type}&promotion_id=${p.id}&app_version=v2`);
    await new Promise(z => setTimeout(z, 600));
    const body = { promotion_id: p.id, promotion_type: p.type, deal_price: nuevo };
    try { return await mlSend(env, 'POST', `/seller-promotions/items/${it.id}?app_version=v2`, body); }
    catch (e1) {
      await new Promise(z => setTimeout(z, 1500));
      try { return await mlSend(env, 'POST', `/seller-promotions/items/${it.id}?app_version=v2`, body); }
      catch (e2) {
        let vuelta = '';
        try { await mlSend(env, 'POST', `/seller-promotions/items/${it.id}?app_version=v2`, { ...body, deal_price: num(it.price) }); vuelta = 'quedó con el precio de antes'; }
        catch (e3) { vuelta = 'OJO: quedó FUERA de la promo'; }
        throw new Error(`no la pude volver a sumar con el precio nuevo (${String(e2.message || e2).slice(0, 90)}); ${vuelta}`);
      }
    }
  }

  async function paso(env, modo, nuevo, auto = null) {
    await tablas(env);
    let st = await leer(env);
    if (nuevo || !st || st.fin) {
      const propia = String(env.PROMOS_PROPIA || '').trim();
      const r = await mlGet(env, `/seller-promotions/users/${env.ML_SELLER_ID}?app_version=v2`);
      const vivas = ((r && r.results) || []).filter(p => ['started', 'pending'].includes(String(p.status)));
      // Las campañas que todavía no empezaron (pending) tienen sus ofertas en estado pending, no started (14/12/2026).
      const promos = vivas.filter(p => p.id === propia || p.type === 'DEAL').map(p => ({ id: p.id, type: p.type, name: p.name || p.id, est: String(p.status) === 'pending' ? 'pending' : 'started' }));
      // Campañas que ML no deja editar (aporte y relámpago): solo se cuentan para el resumen.
      const otras = vivas.filter(p => ['SMART', 'MARKETPLACE_CAMPAIGN', 'LIGHTNING'].includes(p.type)).map(p => ({ id: p.id, type: p.type, name: p.name || (p.type === 'LIGHTNING' ? 'Oferta relámpago' : p.id) }));
      st = { corrida: new Date().toISOString().replace(/\D/g, '').slice(0, 14), modo, promos, i: 0, sa: null, n: { subir: 0, bajar: 0, nada: 0, error: 0 }, fin: false, auto, otras, errs: [] };
    }
    if (st.modo !== modo) return { error: `Hay una corrida en modo ${st.modo} sin terminar. Tocá "Empezar de nuevo".` };
    const p = st.promos[st.i];
    if (!p) {
      if (st.auto && st.modo === 'aplicar' && !st.tandasFin) { st.fase = 'tandas'; st.t = { fase: 'elegir' }; await guardar(env, st); return { tandas: true }; }
      st.fin = true; await guardar(env, st); return await cierre(env, st);
    }
    const r = await mlGet(env, `/seller-promotions/promotions/${p.id}/items?promotion_type=${p.type}&status=${p.est || 'started'}&app_version=v2&limit=${POR_PASO}${st.sa ? '&search_after=' + encodeURIComponent(st.sa) : ''}`);
    const its = ((r && r.results) || []).filter(x => x && x.id);
    const info = new Map();
    for (let k = 0; k < its.length; k += 20) {
      const b = await mlGet(env, `/items?ids=${its.slice(k, k + 20).map(x => x.id).join(',')}&attributes=id,title,family_name,shipping,category_id`).catch(() => []);
      for (const x of b || []) if (x && x.code === 200 && x.body) info.set(x.body.id, x.body);
    }
    const filas = [], cola = [];
    for (const it of its) {
      const inf = info.get(it.id);
      const x = decidir(it, inf);
      let resultado = x.accion === 'nada' ? 'sin cambios' : (modo === 'aplicar' ? '' : 'se haría');
      if (modo === 'aplicar' && x.accion === 'subir' && st.auto) {
        resultado = 'en cola';
        cola.push(env.DB.prepare('INSERT OR REPLACE INTO promo_cola (corrida, promo_id, tipo, promo, item, antes, nuevo, estado, intentos, nota, ts) VALUES (?,?,?,?,?,?,?,?,0,?,?)')
          .bind(st.corrida, p.id, p.type, p.name, it.id, num(it.price), x.nuevo, 'pend', x.nota || '', Date.now()));
      } else if (modo === 'aplicar' && x.accion !== 'nada') {
        try {
          let rr;
          if (x.accion === 'bajar') rr = await mlSend(env, 'PUT', `/seller-promotions/items/${it.id}?app_version=v2`, { promotion_id: p.id, promotion_type: p.type, deal_price: x.nuevo });
          else rr = await subir(env, p, it, x.nuevo);
          resultado = 'hecho';
          const rp = num(rr && rr.price); if (rp > 0 && Math.abs(rp - x.nuevo) > 1) x.nota = `ML lo dejó en ${rp} · ${x.nota}`;
          await new Promise(z => setTimeout(z, 200));
        } catch (e) { resultado = 'error'; x.nota = String(e.message || e).slice(0, 150) + ' · ' + (x.nota || ''); }
      }
      st.n[resultado === 'error' ? 'error' : x.accion]++;
      if (resultado === 'error' && (st.errs || (st.errs = [])).length < 10) st.errs.push(`${it.id} (${p.name}): ${String(x.nota).split(' · ')[0].slice(0, 90)}`);
      filas.push({ promo: p.name, item: it.id, titulo: (inf && inf.title) || '', lista: num(it.original_price), antes: num(it.price), despues: x.nuevo ?? null, accion: x.accion, resultado, nota: x.nota || '' });
    }
    if (cola.length) await env.DB.batch(cola);
    if (filas.length) await env.DB.batch(filas.map(f => env.DB.prepare(`INSERT OR REPLACE INTO promo_reprecio (corrida, promo, item, titulo, lista, antes, despues, accion, resultado, nota, ts)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(st.corrida, f.promo, f.item, f.titulo, f.lista, f.antes, f.despues, f.accion, f.resultado, f.nota, Date.now())));
    const sa = r && r.paging && (r.paging.search_after || r.paging.searchAfter);
    if (its.length && sa && sa !== st.sa) st.sa = sa; else { st.i++; st.sa = null; }
    await guardar(env, st);
    return { corrida: st.corrida, modo, promo: p.name, avance: `promo ${Math.min(st.i + 1, st.promos.length)} de ${st.promos.length}`, n: st.n, filas: filas.filter(f => f.accion !== 'nada') };
  }

  // Limpieza de las publicaciones prioritarias (Tobias, 14/12/2026): saca las ofertas que ML no deja editar
  // (campañas con aporte de ML y relámpagos) cuando su precio cae en una zona de escalón. Así manda el precio de la
  // promo propia o de la campaña de precio libre, que el repaso deja fuera de la zona. Las relámpagos propias se
  // vuelven a cargar solas con las reglas nuevas.
  async function limpiar(env, st) {
    if (!st.limpieza || st.limpieza.v !== 2) st.limpieza = { v: 2, i: 0, sacadas: [], bajadas: [], errores: [] }; // v2: relámpagos sin promotion_id, verificado
    const L = st.limpieza;
    const enZona = pr => zonasEvitar(null, false).find(([a, b]) => pr >= a && pr <= b);
    const fin = Math.min(PRIORIDAD.length, L.i + 4);
    for (; L.i < fin; L.i++) {
      const id = PRIORIDAD[L.i];
      let arr;
      try { arr = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`); } catch (e) { L.errores.push(`${id}: no pude leer sus promos`); continue; }
      for (const p of Array.isArray(arr) ? arr : []) {
        if (!['started', 'pending'].includes(p.status)) continue;
        const pr = num(p.price), z = pr > 0 && enZona(pr);
        if (!z) continue;
        const nom = p.name || (p.type === 'LIGHTNING' ? 'relámpago' : p.type);
        const ref = p.ref_id || p.offer_id || '';
        try {
          if (['DEAL', 'SELLER_CAMPAIGN'].includes(p.type)) {
            // Precio libre: se baja al 999 de abajo del escalón (ML deja bajar), si no pasa el 20%.
            const orig = num(p.original_price), dn = z[2];
            // Si ya está en la cola de tandas (se va a poner con el precio nuevo, fuera de la zona), no se toca acá.
            const enCola = await env.DB.prepare("SELECT 1 FROM promo_cola WHERE corrida = ? AND item = ? AND promo_id = ? AND estado IN ('pend','sacada')").bind(st.corrida, id, p.id).first();
            if (enCola) continue;
            if (!(orig > 0) || (orig - dn) / orig * 100 > 20 + 1e-9) { L.errores.push(`${id} ${nom} $${Math.round(pr)}: bajar a ${dn} pasaría el 20%`); continue; }
            await mlSend(env, 'PUT', `/seller-promotions/items/${id}?app_version=v2`, { promotion_id: p.id, promotion_type: p.type, deal_price: dn });
            L.bajadas.push(`${id} ${nom} $${Math.round(pr)} → $${dn}`);
          } else if (['SMART', 'MARKETPLACE_CAMPAIGN', 'LIGHTNING'].includes(p.type)) {
            const q = p.type === 'LIGHTNING'
              ? `promotion_type=LIGHTNING${ref ? '&offer_id=' + encodeURIComponent(ref) : ''}&app_version=v2`
              : `promotion_type=${p.type}${p.id ? '&promotion_id=' + p.id : ''}${ref ? '&offer_id=' + encodeURIComponent(ref) : ''}&app_version=v2`;
            await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?${q}`);
            L.sacadas.push(`${id} ${nom} ${p.status} $${Math.round(pr)}`);
          }
        } catch (e) { L.errores.push(`${id} ${nom} $${Math.round(pr)}: ${String(e.message || e).slice(0, 80)}`); }
        await new Promise(z2 => setTimeout(z2, 200));
      }
      // Control: si después de esto sigue habiendo ofertas en zona, se anota.
      try {
        const de = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`);
        const quedan = (Array.isArray(de) ? de : []).filter(p => ['started', 'pending'].includes(p.status) && num(p.price) > 0 && enZona(num(p.price)));
        if (quedan.length) L.errores.push(`${id}: siguen ${quedan.length} ofertas en zona (${[...new Set(quedan.map(p => p.name || p.type))].join(', ')})`);
      } catch (e) { /* sin control */ }
    }
    if (L.i >= PRIORIDAD.length) L.fin = true;
    await guardar(env, st);
    return { limpieza: `${L.i} de ${PRIORIDAD.length}`, sacadas: L.sacadas.length, bajadas: L.bajadas.length, errores: L.errores.length };
  }

  // Una vuelta de la máquina de tandas (un minuto de cron).
  async function tandas(env, st) {
    // La limpieza va entre tandas, nunca con ofertas sacadas esperando volver a ponerse.
    if (!(st.limpieza && st.limpieza.v === 2 && st.limpieza.fin) && !['sacar', 'espera', 'poner'].includes((st.t || {}).fase)) return limpiar(env, st);
    const T = st.t || (st.t = { fase: 'elegir' });
    const now = Date.now(), DB = env.DB, pausa = ms => new Promise(z => setTimeout(z, ms));
    const filas = async (estado, lim) => (await DB.prepare(`SELECT * FROM promo_cola WHERE corrida = ? AND estado = ? AND item IN (SELECT value FROM json_each(?)) LIMIT ?`)
      .bind(st.corrida, estado, JSON.stringify(T.items || []), lim).all()).results || [];
    const marcar = (f, estado, nota) => DB.prepare('UPDATE promo_cola SET estado = ?, intentos = ?, nota = ?, ts = ? WHERE corrida = ? AND promo_id = ? AND item = ?')
      .bind(estado, f.intentos || 0, String(nota || f.nota || '').slice(0, 200), Date.now(), st.corrida, f.promo_id, f.item).run();
    // Si quedan publicaciones prioritarias sin hacer, no se espera la pausa entre tandas.
    if (T.fase === 'pausa' && now < T.hasta) {
      const pr = await DB.prepare("SELECT COUNT(*) n FROM promo_cola WHERE corrida = ? AND estado = 'pend' AND item IN (SELECT value FROM json_each(?))").bind(st.corrida, JSON.stringify(PRIORIDAD)).first();
      if (pr && pr.n) T.hasta = now;
    }
    if (T.fase === 'pausa' || T.fase === 'espera') {
      if (now < T.hasta) return { tanda: T.n, fase: T.fase, sigue: new Date(T.hasta - 3 * 3600e3).toISOString().slice(11, 16) };
      T.fase = T.fase === 'pausa' ? 'elegir' : 'poner';
    }
    if (T.fase === 'elegir') {
      // Ofertas que una versión anterior quería "subir por arriba" de la zona de escalón (con menos de 5%): ya no van.
      await DB.prepare("UPDATE promo_cola SET estado = 'omitida', nota = 'regla vieja (subir por arriba de la zona con menos de 5%): no se aplica' WHERE corrida = ? AND estado = 'pend' AND nota LIKE '%subido a%' AND CAST(substr(nota, 1, instr(nota, '%') - 1) AS REAL) < 5").bind(st.corrida).run();
      // Primero las publicaciones en zona de pérdida del simulador de costos (prioridad de Tobias, 14/12/2026).
      const its = ((await DB.prepare("SELECT item, MAX(CASE WHEN item IN (SELECT value FROM json_each(?)) THEN 1 ELSE 0 END) p FROM promo_cola WHERE corrida = ? AND estado = 'pend' GROUP BY item ORDER BY p DESC LIMIT ?")
        .bind(JSON.stringify(PRIORIDAD), st.corrida, TANDA).all()).results || []).map(r => r.item);
      if (!its.length) { st.tandasFin = true; st.fin = true; await guardar(env, st); return await cierre(env, st); }
      T.items = its; T.n = (T.n || 0) + 1; T.fase = 'sacar';
    }
    let ops = 0;
    if (T.fase === 'sacar') {
      for (const f of await filas('pend', OPS_TICK)) {
        ops++;
        try { await mlSend(env, 'DELETE', `/seller-promotions/items/${f.item}?promotion_type=${f.tipo}&promotion_id=${f.promo_id}&app_version=v2`); await marcar(f, 'sacada'); }
        catch (e) { await marcar(f, 'no_sacada', 'no la pude sacar: ' + String(e.message || e).slice(0, 120) + ' (quedó con el precio de antes)'); }
        await pausa(150);
      }
      if (!(await filas('pend', 1)).length) { T.fase = 'espera'; T.hasta = Date.now() + ESPERA_MIN * 60e3; }
    } else if (T.fase === 'poner') {
      for (const f of await filas('sacada', OPS_TICK)) {
        ops++;
        const body = { promotion_id: f.promo_id, promotion_type: f.tipo, deal_price: f.nuevo };
        try { await mlSend(env, 'POST', `/seller-promotions/items/${f.item}?app_version=v2`, body); await marcar(f, 'puesta'); }
        catch (e) {
          f.intentos = (f.intentos || 0) + 1;
          if (f.intentos < 3) await marcar(f, 'sacada', 'reintento: ' + String(e.message || e).slice(0, 120));
          else {
            try { await mlSend(env, 'POST', `/seller-promotions/items/${f.item}?app_version=v2`, { ...body, deal_price: f.antes }); await marcar(f, 'vuelta', 'ML no aceptó el precio nuevo (' + String(e.message || e).slice(0, 100) + '): quedó con el de antes'); }
            catch (e2) { await marcar(f, 'afuera', 'quedó FUERA de la promo: ' + String(e2.message || e2).slice(0, 120)); }
          }
        }
        await pausa(150);
      }
      if (!(await filas('sacada', 1)).length) { T.fase = 'pausa'; T.hasta = Date.now() + PAUSA_MIN * 60e3; }
    }
    await guardar(env, st);
    const quedan = (await DB.prepare("SELECT COUNT(DISTINCT item) n FROM promo_cola WHERE corrida = ? AND estado = 'pend'").bind(st.corrida).first()).n;
    return { tanda: T.n, fase: T.fase, ops, publicaciones_que_faltan: quedan };
  }

  async function cierre(env, st) {
    const sim = st.modo !== 'aplicar';
    // Cuántas hay en campañas que ML no deja editar (aporte y relámpago): quedan con el precio que tenían.
    if (!st.noEditables) {
      st.noEditables = [];
      for (const p of st.otras || []) {
        try {
          const r = await mlGet(env, `/seller-promotions/promotions/${p.id}/items?promotion_type=${p.type}&status=started&app_version=v2&limit=1`);
          const n = (r && r.paging && Number(r.paging.total)) || 0;
          if (n) st.noEditables.push({ name: p.name, n });
        } catch (e) { st.noEditables.push({ name: p.name, n: null }); }
      }
      await guardar(env, st);
    }
    const noEd = st.noEditables.reduce((a, x) => a + (x.n || 0), 0);
    const cc = Object.fromEntries(((await env.DB.prepare('SELECT estado, COUNT(*) n FROM promo_cola WHERE corrida = ? GROUP BY estado').bind(st.corrida).all()).results || []).map(r => [r.estado, r.n]));
    const afuera = ((await env.DB.prepare("SELECT item, promo FROM promo_cola WHERE corrida = ? AND estado = 'afuera' LIMIT 15").bind(st.corrida).all()).results || []);
    if (st.t) { st.n.subir = cc.puesta || 0; st.n.error = (cc.vuelta || 0) + (cc.no_sacada || 0) + (cc.afuera || 0); }
    const L = [`💲 <b>Reglas nuevas de descuento ${sim ? '(SIMULACIÓN, no se cambió nada)' : 'aplicadas'}</b>`,
      '10% general, 15–20% platos de sitio, 499/999 y sin caer en escalones de ML.', ''];
    L.push(`⚠️ <b>No se ${sim ? 'podrían' : 'pudieron'} editar: ${st.n.error + noEd}</b>`);
    if (afuera.length) L.push(`🚨 <b>Quedaron FUERA de la promo: ${cc.afuera}</b> (${afuera.map(x => `${x.item} en ${x.promo}`).join(', ')}). Hay que volver a sumarlas a mano.`);
    if (st.n.error) {
      L.push(`• ML rechazó el precio nuevo: ${st.n.error - (cc.afuera || 0)} (quedan con el precio de antes)`);
      for (const x of st.errs || []) L.push(`   – ${x}`);
    }
    if (noEd) L.push(`• En campañas con aporte o relámpago, que ML no deja editar: ${noEd} (${st.noEditables.filter(x => x.n).map(x => `${x.name}: ${x.n}`).join(', ')}). Siguen como estaban hasta que terminen.`);
    if (!st.n.error && !noEd) L.push('• Ninguna: se pudieron editar todas.');
    if (st.limpieza && (st.limpieza.sacadas.length || (st.limpieza.bajadas || []).length)) L.push('', `🧹 Zona de escalón en las publicaciones prioritarias: ${st.limpieza.sacadas.length} ofertas con aporte o relámpago sacadas, ${(st.limpieza.bajadas || []).length} precios bajados${st.limpieza.errores.length ? `. Problemas: ${st.limpieza.errores.slice(0, 5).join('; ')}` : ''}`);
    L.push('', `${sim ? 'Se subirían' : 'Subidas'} (menos descuento): ${st.n.subir}`, `${sim ? 'Se bajarían' : 'Bajadas'} (estaban en zona de escalón): ${st.n.bajar}`,
      `Sin cambios (ya estaban bien): ${st.n.nada}`, `Promos revisadas: ${st.promos.map(p => p.name).join(', ')}`);
    const t = L.join('\n');
    if (!st.avisado) { st.avisado = true; await guardar(env, st); await sendTelegram(env, t, {}, String(env.PROMOS_CHAT_ID || '').trim() || null).catch(() => {}); }
    return { fin: true, corrida: st.corrida, modo: st.modo, n: st.n, resumen: t.replace(/<[^>]+>/g, '') };
  }

  async function handle(req, env, url) {
    const p = url.pathname;
    if (p === '/promos/reprecio') return new Response(PAGINA, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    try {
      if (p === '/promos/reprecio/estado') {
        await tablas(env);
        const st = await leer(env);
        const tot = (await env.DB.prepare('SELECT accion, resultado, COUNT(*) n FROM promo_reprecio WHERE corrida = ? GROUP BY accion, resultado').bind(st ? st.corrida : '').all()).results;
        const err = (await env.DB.prepare("SELECT promo, item, antes, despues, nota FROM promo_reprecio WHERE corrida = ? AND resultado = 'error' LIMIT 15").bind(st ? st.corrida : '').all()).results;
        const hecho = await env.DB.prepare("SELECT v FROM promo_kv WHERE k = 'reprecio_auto'").first();
        const est = await env.DB.prepare("SELECT v FROM promo_kv WHERE k = 'estado'").first();
        let carga = null; try { const e = JSON.parse(est.v); carga = { fase: e.fase, dia: e.dia, inicio: e.inicio, esperaHasta: e.esperaHasta || null }; } catch (e) {}
        const cola = (await env.DB.prepare('SELECT estado, COUNT(*) n, COUNT(DISTINCT item) pubs FROM promo_cola WHERE corrida = ? GROUP BY estado').bind(st ? st.corrida : '').all()).results;
        const it = (url.searchParams.get('item') || '').toUpperCase();
        if (it) return json({ cola: (await env.DB.prepare('SELECT * FROM promo_cola WHERE item = ? ORDER BY ts DESC LIMIT 20').bind(it).all()).results,
          reprecio: (await env.DB.prepare('SELECT * FROM promo_reprecio WHERE item = ? ORDER BY ts DESC LIMIT 20').bind(it).all()).results });
        const problemas = (await env.DB.prepare("SELECT promo, item, antes, nuevo, estado, nota FROM promo_cola WHERE corrida = ? AND estado NOT IN ('pend','puesta','sacada') LIMIT 30").bind(st ? st.corrida : '').all()).results;
        return json({ cola, problemas, fecha: env.REPRECIO_FECHA || null, auto_hecho: hecho ? hecho.v : null, carga_de_promos: carga, estado: st && { ...st, errs: undefined }, totales: tot, errores: err });
      }
      if (p === '/promos/reprecio/paso') return json(await paso(env, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'simular', url.searchParams.get('nuevo') === '1'));
      return json({ error: 'ruta desconocida' });
    } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
  }
  // Automático (14/12/2026): el día REPRECIO_FECHA (AAAA-MM-DD), después de la corrida de promos de la mañana,
  // pasa sola todo lo ya cargado a las reglas nuevas (una vez). Un paso por minuto, en el cron.
  async function tick(env) {
    const f0 = String(env.REPRECIO_FECHA || '').trim();
    const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f0) || hoy < f0) return { nada: true };
    const f = f0 + (String(env.REPRECIO_VUELTA || '').trim() ? '#' + String(env.REPRECIO_VUELTA).trim() : ''); // otra vuelta el mismo día
    await tablas(env);
    const hecho = await env.DB.prepare("SELECT v FROM promo_kv WHERE k = 'reprecio_auto'").first();
    if (hecho && hecho.v === f) return { nada: true };
    const st = await leer(env);
    if (st && st.auto === f && st.fin) {
      await env.DB.prepare("INSERT OR REPLACE INTO promo_kv (k, v) VALUES ('reprecio_auto', ?)").bind(f).run();
      return { nada: true };
    }
    // Un paso por vez: si el anterior sigue corriendo (cada uno tarda), este minuto no hace nada.
    const now = Date.now();
    const lk = await env.DB.prepare("INSERT INTO promo_kv (k, v) VALUES ('reprecio_lock', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(promo_kv.v AS INTEGER) < ?").bind(String(now), now - 180000).run();
    if (!lk.meta || !lk.meta.changes) return { nada: false, ocupado: true };
    try {
      if (st && st.auto === f && st.fase === 'tandas') return { nada: false, ...(await tandas(env, st)) };
      // Una vuelta anterior con tandas a medias se termina antes de arrancar la nueva (nunca dejar ofertas sacadas).
      if (st && st.auto && st.auto !== f && st.fase === 'tandas' && !st.fin) return { nada: false, anterior: true, ...(await tandas(env, st)) };
      const r = await paso(env, 'aplicar', !(st && st.auto === f), f);
      return { nada: false, ...r };
    } finally { await env.DB.prepare("DELETE FROM promo_kv WHERE k = 'reprecio_lock'").run(); }
  }
  return { handle, decidir, tick };
}

const PAGINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reglas nuevas de descuento</title><style>
body{font-family:system-ui;max-width:980px;margin:24px auto;padding:0 16px;line-height:1.45;color:#222;background:#fff}
button{font-size:15px;padding:8px 14px;margin:4px 6px 4px 0;border-radius:6px;border:1px solid #999;background:#f4f4f4;cursor:pointer}
button.ap{background:#1f7a3e;color:#fff;border-color:#1f7a3e}table{border-collapse:collapse;width:100%;font-size:13px;margin-top:10px}
td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left}#est{margin:10px 0;font-weight:600}.sub{color:#1f7a3e}.baj{color:#b8860b}.err{color:#c0392b}
</style></head><body>
<h2>Reglas nuevas de descuento (promo propia y campañas de precio libre)</h2>
<p>Recorre lo que ya está cargado y lo pasa a la regla nueva: <b>10% general, 15–20% platos de sitio</b>, precio terminado en 499/999 y sin quedar en una zona de escalón de ML (costo fijo de $15.000 y $24.000, envío gratis de $33.000 y $50.000). Si hoy una publicación ya tiene menos descuento, no se toca.</p>
<p>1. <b>Simular</b> primero (no cambia nada) y revisar. 2. <b>Aplicar</b> cambia los precios en ML. Dejá la pestaña abierta hasta que termine.</p>
<button onclick="correr('simular')">1. Simular</button><button class="ap" onclick="correr('aplicar')">2. Aplicar</button>
<div id="est"></div><table id="t"><tr><th>Promo</th><th>Publicación</th><th>Lista</th><th>Hoy</th><th>Nuevo</th><th>Qué</th><th>Nota</th></tr></table>
<script>
const K=new URLSearchParams(location.search).get('key')||'';
const esc=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const est=t=>document.getElementById('est').textContent=t;
const fmt=n=>n==null?'':'$'+Math.round(n).toLocaleString('es-AR');
async function correr(m){
  if(m==='aplicar'&&!confirm('¿Cambiar los precios en Mercado Libre con las reglas nuevas?'))return;
  document.querySelectorAll('button').forEach(b=>b.disabled=true);
  const t=document.getElementById('t');t.innerHTML=t.rows[0].outerHTML;
  let nuevo=1,fallos=0;
  for(;;){
    let r;
    try{const res=await fetch('/promos/reprecio/paso?modo='+m+(nuevo?'&nuevo=1':'')+'&key='+encodeURIComponent(K));r=await res.json();nuevo=0;fallos=0}
    catch(e){if(++fallos>5){est('Se cortó: '+e.message+'. Tocá de nuevo el botón para seguir.');break}await new Promise(z=>setTimeout(z,3000));continue}
    if(r.error){est(r.error);break}
    if(r.fin){est(r.resumen);break}
    est((m==='aplicar'?'Aplicando':'Simulando')+' · '+r.promo+' · '+r.avance+' · subir '+r.n.subir+', bajar '+r.n.bajar+', sin cambios '+r.n.nada+(r.n.error?', errores '+r.n.error:''));
    for(const f of r.filas){const tr=t.insertRow();tr.innerHTML='<td>'+esc(f.promo)+'</td><td><a target="_blank" href="https://articulo.mercadolibre.com.ar/'+esc(f.item.replace('MLA','MLA-'))+'">'+esc(f.item)+'</a><br><small>'+esc(f.titulo.slice(0,60))+'</small></td><td>'+fmt(f.lista)+'</td><td>'+fmt(f.antes)+'</td><td><b>'+fmt(f.despues)+'</b></td><td class="'+(f.resultado==='error'?'err':f.accion==='subir'?'sub':'baj')+'">'+esc(f.accion)+' · '+esc(f.resultado)+'</td><td><small>'+esc(f.nota)+'</small></td>'}
    await new Promise(z=>setTimeout(z,500));
  }
  document.querySelectorAll('button').forEach(b=>b.disabled=false);
}
</script></body></html>`;
