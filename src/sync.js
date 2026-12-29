// sync.js: un solo stock por grupo de publicaciones (Mercado Libre + Tiendanube).
//
// Cada grupo tiene un stock (tabla `grupo`) y sus miembros (tabla `miembro`):
// publicaciones o variantes de ML y variantes de Tiendanube que son el mismo producto.
// De cada miembro guardamos `visto`: el último stock que le vimos o le pusimos.
//
// Conciliar un grupo:
//   1. Lee el stock actual de cada miembro.
//   2. Lo que bajó contra `visto` se compara con las ventas reales de ese miembro (pedidos de ML o de Tiendanube
//      desde la última conciliación). Lo que coincide con ventas se resta del stock del grupo. Si bajó MÁS que lo
//      vendido, es una baja manual (alguien cargó el stock a mano): el grupo pasa a ese número y se avisa por
//      Telegram (28/12/2026: antes toda baja se tomaba como venta). Desde el 29/12 eso vale solo para ML: una baja
//      manual en Tiendanube no cambia el grupo, se avisa y Tiendanube vuelve al stock del grupo.
//      Lo que subió en ML es una reposición: se suma (ML es la referencia).
//      Lo que subió en Tiendanube se ignora y se pisa.
//   3. Escribe el stock nuevo en todos los miembros que estén distintos.
//
// Con SYNC_MODE distinto de "on" no escribe nada en ningún lado.
// SYNC_MAX (opcional) es el stock máximo que puede tener un grupo.

const GRACIA = 120000;  // después de escribir un miembro, 2 minutos sin leerle cambios (lecturas viejas)
const TOPE = 46;        // pedidos externos por ejecución (el plan gratis corta en 50)
const ESPERA_MANUAL = 12 * 60000; // una baja sin pedido se confirma como manual recién después de 12 min (el buscador de pedidos de ML tarda)

export function makeSync(d) {
  const on = env => !!env.DB && String(env.SYNC_MODE || '').trim().toLowerCase() === 'on';
  // SYNC_TN = "off" (29/12/2026, pedido de Tobias): el sync es solo entre publicaciones de ML; Tiendanube no se lee ni se escribe.
  const tnOn = env => String(env.SYNC_TN || 'on').trim().toLowerCase() !== 'off';
  const ctxOf = env => ({ env, n: 0, cache: new Map() });
  const q = (c, sql, ...a) => { c.n++; return c.env.DB.prepare(sql).bind(...a); };
  const rows = async st => (await st.all()).results || [];

  async function kvGet(c, k) { const r = await q(c, 'SELECT v FROM kv WHERE k = ?', k).first(); return r ? r.v : null; }
  const kvSet = (c, k, v) => c.env.DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').bind(k, String(v));

  // ------------------------------------------------------------ lecturas

  async function readMl(c, ids) {
    const need = ids.filter(id => !c.cache.has(id));
    for (let i = 0; i < need.length; i += 20) {
      const chunk = need.slice(i, i + 20);
      c.n++;
      const res = await d.mlGet(c.env, `/items?ids=${chunk.join(',')}&attributes=id,status,available_quantity,variations,shipping,user_product_id`);
      for (const id of chunk) c.cache.set(id, null);
      for (const r of res || []) if (r && r.code === 200 && r.body) c.cache.set(r.body.id, r.body);
    }
  }

  async function readTn(c, pids) {
    if (!tnOn(c.env)) return;
    for (const pid of pids) {
      if (c.cache.has('TN' + pid)) continue;
      c.n++;
      c.cache.set('TN' + pid, await d.tnFetch(c.env, 'GET', `/products/${pid}?fields=id,variants`));
    }
  }

  // Stock actual de un miembro: { cur } (null = Tiendanube sin control de stock) o { skip: motivo }
  function curOf(c, m) {
    if (m.plat === 'ML') {
      const it = c.cache.get(m.item);
      if (!it) return { skip: 'no existe en ML' };
      if (it.status === 'closed') return { skip: 'publicación finalizada' };
      if (it.shipping && it.shipping.logistic_type === 'fulfillment') return { skip: 'está en Full' };
      const vars = Array.isArray(it.variations) ? it.variations : [];
      if (m.var) {
        const v = vars.find(x => String(x.id) === String(m.var));
        if (!v) return { skip: 'esa variante ya no existe en ML' };
        return { cur: v.available_quantity ?? 0, up: v.user_product_id || null };
      }
      if (vars.length) return { skip: 'ahora tiene variantes en ML' };
      return { cur: it.available_quantity ?? 0, up: it.user_product_id || null };
    }
    if (!tnOn(c.env)) return { skip: 'Tiendanube apagado en el sync (SYNC_TN=off)' };
    const p = c.cache.get('TN' + m.item);
    if (!p) return { skip: 'no existe en Tiendanube' };
    const v = (p.variants || []).find(x => String(x.id) === String(m.var));
    if (!v) return { skip: 'esa variante ya no existe en Tiendanube' };
    const s = v.stock;
    return { cur: s === null || s === undefined || s === '' ? null : Number(s) };
  }

  async function write(c, m, n) {
    c.n++;
    if (m.plat === 'ML') {
      if (m.var) await d.mlPut(c.env, `/items/${m.item}/variations/${m.var}`, { available_quantity: n });
      else await d.mlPut(c.env, `/items/${m.item}`, { available_quantity: n });
    } else {
      await d.tnFetch(c.env, 'PUT', `/products/${m.item}/variants/${m.var}`, { stock: n }); // null = sin control de stock
    }
  }

  // Unidades vendidas de un miembro desde `desde` (ms). null = no se pudo saber (entonces todo se toma como venta).
  async function vendidas(c, m, desde) {
    if (c.n >= TOPE - 6) return null;
    const iso = new Date(desde).toISOString();
    try {
      let n = 0;
      if (m.plat === 'ML') {
        const seller = String(c.env.ML_SELLER_ID || '277039120');
        for (let off = 0; off < 150; off += 50) {
          c.n++;
          const r = await d.mlGet(c.env, `/orders/search?seller=${seller}&item=${m.item}&order.date_created.from=${encodeURIComponent(iso.replace('Z', '-00:00'))}&sort=date_asc&limit=50&offset=${off}`);
          for (const o of (r && r.results) || []) {
            if (o.status === 'cancelled') continue;
            for (const oi of o.order_items || []) {
              if (oi.item && oi.item.id === m.item && (!m.var || String(oi.item.variation_id) === String(m.var))) n += oi.quantity || 0;
            }
          }
          if (!r || !r.paging || off + 50 >= r.paging.total) break;
        }
      } else {
        c.n++;
        const os = await d.tnFetch(c.env, 'GET', `/orders?created_at_min=${encodeURIComponent(iso)}&per_page=200&fields=id,status,products`);
        for (const o of Array.isArray(os) ? os : []) {
          if (o.status === 'cancelled') continue;
          for (const p of o.products || []) if (String(p.variant_id) === String(m.var)) n += Number(p.quantity) || 0;
        }
      }
      return n;
    } catch (e) { console.error('sync vendidas', m.plat, m.item, e.message || e); return null; }
  }

  // ---------------------------------------------------------- conciliar

  // opts.dry: solo calcula. opts.init: permite ponerle stock a un grupo que todavía no arrancó.
  async function reconcile(c, gid, opts = {}) {
    const rs = await rows(q(c, `SELECT g.stock AS s, g.ver AS ver, g.nombre AS gn, g.ts AS gts, m.plat, m.item, m.var, m.nombre, m.visto, m.pend, m.ts
      FROM grupo g JOIN miembro m ON m.grupo_id = g.id WHERE g.id = ?`, gid));
    if (!rs.length) return null;
    const S = rs[0].s, ver = rs[0].ver, nombre = rs[0].gn, gts = rs[0].gts || 0;
    const nuevo = S === null || S === undefined;
    if (nuevo && !opts.init) return { gid, nombre, omitido: 'el grupo todavía no arrancó' };

    await readMl(c, [...new Set(rs.filter(m => m.plat === 'ML').map(m => m.item))]);
    await readTn(c, [...new Set(rs.filter(m => m.plat === 'TN').map(m => m.item))]);
    const t = Date.now();
    const ms = rs.map(m => ({ ...m, ...curOf(c, m) }));
    const live = ms.filter(m => !m.skip);
    const gracia = m => !nuevo && t - (m.ts || 0) < GRACIA;

    let newS, ventas = 0, repo = 0;
    const manuales = [], retener = [], kvPend = [], ignoradosTN = [];
    if (nuevo) {
      const mlv = live.filter(m => m.plat === 'ML').map(m => m.cur);
      if (!mlv.length) {
        const porque = [...new Set(ms.filter(m => m.plat === 'ML').map(m => m.skip).filter(Boolean))].join(', ');
        return { gid, nombre, omitido: `ninguna publicación de ML se puede usar (${porque || 'sin motivo'})`, miembros: ms };
      }
      newS = Math.max(...mlv); // arranca con el stock más alto de ML
    } else {
      const ups = new Map(); // publicaciones de ML que comparten stock entre sí: su venta cuenta una sola vez
      const desde = Math.max(0, gts - 5 * 60000);
      for (const m of live) {
        if (m.pend || m.visto === null || m.visto === undefined || m.cur === null || gracia(m)) continue;
        let dif = m.visto - m.cur;
        if (dif > 0) {
          // ¿Venta o baja manual? Se cuentan las unidades vendidas de ese miembro desde la última conciliación.
          // Si comparte stock con otra publicación (mismo user_product), ML le baja sin pedido propio: se toma como venta.
          const compartido = m.up && live.filter(x => x.up === m.up).length > 1;
          const vend = compartido ? null : await vendidas(c, m, desde);
          if (vend !== null && dif > vend) {
            // Puede ser una venta que el buscador de pedidos todavía no muestra: se espera y se vuelve a mirar.
            const k = `man:${m.plat}:${m.item}:${m.var}`;
            const [t0, c0] = String((await kvGet(c, k)) || '').split('|');
            const desdeCuando = Number(t0) || 0;
            const mismo = String(c0) === String(m.cur) && t - desdeCuando < 2 * 3600000;
            if (!mismo) { kvPend.push(kvSet(c, k, `${t}|${m.cur}`)); retener.push(m); continue; }
            if (t - desdeCuando < ESPERA_MANUAL) { retener.push(m); continue; }
            kvPend.push(kvSet(c, k, `0|x`));
            // 29/12/2026 (pedido de Tobias): el stock lo manda ML. Una baja manual en Tiendanube NO cambia el grupo:
            // solo se avisa, y Tiendanube vuelve a quedar con el stock del grupo.
            if (m.plat === 'TN') ignoradosTN.push({ m, dif, vend });
            else manuales.push({ m, dif, vend });
            dif = vend;
          }
          if (dif > 0) { if (m.up) ups.set(m.up, Math.max(ups.get(m.up) || 0, dif)); else ventas += dif; }
        }
        else if (dif < 0 && m.plat === 'ML') repo = Math.max(repo, -dif);
      }
      for (const v of ups.values()) ventas += v;
      newS = Math.max(0, S - ventas + repo);
      // Baja manual: el grupo toma el número que cargaron (el más bajo si hubo varias), menos lo que se vendió en los demás.
      if (manuales.length) {
        const base = Math.min(...manuales.map(x => x.m.cur));
        const otras = Math.max(0, ventas - Math.max(...manuales.map(x => x.vend)));
        newS = Math.max(0, base - otras + repo);
      }
    }

    // Tope opcional: ningún grupo queda con más de SYNC_MAX unidades publicadas.
    const max = parseInt(c.env.SYNC_MAX ?? '', 10);
    if (max > 0 && newS > max) newS = max;

    const cambio = nuevo || newS !== S;
    // Un miembro recién escrito puede leerse viejo: si nada más cambió, no lo tocamos y volvemos a mirar después.
    const esperar = live.filter(m => m.cur !== newS && !cambio && gracia(m) && !m.pend && !retener.includes(m));
    const toWrite = live.filter(m => m.cur !== newS && !esperar.includes(m) && !retener.includes(m));
    const limpiar = live.filter(m => m.pend && m.cur === newS && !retener.includes(m));
    const res = { gid, nombre, antes: nuevo ? null : S, stock: newS, ventas, repo, manuales: manuales.map(x => ({ plat: x.m.plat, item: x.m.item, var: x.m.var, antes: x.m.visto, ahora: x.m.cur, vendidas: x.vend })), miembros: ms, escribir: toWrite, errores: [] };
    if (opts.dry) return res;

    if (!cambio && !toWrite.length && !limpiar.length && !esperar.length) {
      c.n++;
      await c.env.DB.batch([c.env.DB.prepare('DELETE FROM cola WHERE grupo_id = ? AND ts <= ?').bind(gid, t), ...kvPend,
        ...(retener.length ? [c.env.DB.prepare('INSERT OR REPLACE INTO cola (grupo_id, ts) VALUES (?, ?)').bind(gid, t + 150000)] : [])]);
      return res;
    }

    // Todo o nada: si otro proceso tocó el grupo mientras tanto (cambió `ver`), no se aplica nada.
    const DB = c.env.DB;
    const st = [];
    for (const m of live) {
      if (retener.includes(m)) continue; // queda con su `visto` viejo hasta confirmar si fue venta o baja manual
      st.push(DB.prepare(`UPDATE miembro SET visto = ?, pend = ?, err = NULL WHERE plat = ? AND item = ? AND var = ?
        AND (SELECT ver FROM grupo WHERE id = ?) = ?`).bind(newS, toWrite.includes(m) ? 1 : 0, m.plat, m.item, m.var, gid, ver));
    }
    for (const m of ms.filter(x => x.skip)) {
      st.push(DB.prepare('UPDATE miembro SET err = ? WHERE plat = ? AND item = ? AND var = ?').bind(m.skip, m.plat, m.item, m.var));
    }
    st.push(DB.prepare('DELETE FROM cola WHERE grupo_id = ? AND ts <= ?').bind(gid, t));
    if (esperar.length) st.push(DB.prepare('INSERT OR REPLACE INTO cola (grupo_id, ts) VALUES (?, ?)').bind(gid, t + GRACIA));
    if (retener.length) st.push(DB.prepare('INSERT OR REPLACE INTO cola (grupo_id, ts) VALUES (?, ?)').bind(gid, t + 150000));
    st.push(...kvPend);
    if (cambio) {
      const txt = nuevo ? `arranque en ${newS}` : `${S} → ${newS}` + (ventas ? ` (ventas ${ventas})` : '') + (repo ? ` (reposición ${repo})` : '')
        + (ignoradosTN.length ? ` (cambio manual en TN ignorado: ${ignoradosTN.map(x => `${x.m.item} ${x.m.visto}→${x.m.cur}`).join('; ')})` : '')
        + (manuales.length ? ` (baja manual: ${manuales.map(x => `${x.m.plat} ${x.m.item} ${x.m.visto}→${x.m.cur}, vendidas ${x.vend}`).join('; ')})` : '');
      st.push(DB.prepare('INSERT INTO log (ts, grupo_id, txt) SELECT ?, ?, ? WHERE (SELECT ver FROM grupo WHERE id = ?) = ?').bind(t, gid, txt, gid, ver));
    }
    if (nuevo) {
      // Respaldo: el stock que tenía cada publicación antes de que el bot la tocara (NULL = Tiendanube sin control).
      for (const m of live) {
        st.push(DB.prepare(`INSERT OR REPLACE INTO respaldo (plat, item, var, stock, ts) SELECT ?, ?, ?, ?, ?
          WHERE (SELECT ver FROM grupo WHERE id = ?) = ?`).bind(m.plat, m.item, m.var, m.cur, t, gid, ver));
      }
    }
    st.push(DB.prepare('UPDATE grupo SET stock = ?, ver = ver + 1, ts = ? WHERE id = ? AND ver = ?').bind(newS, t, gid, ver));
    c.n++;
    const out = await DB.batch(st);
    if (!out[out.length - 1].meta.changes) return { ...res, carrera: true, escribir: [] };

    const done = [];
    for (const m of toWrite) {
      if (c.n >= TOPE) { res.errores.push({ m, e: 'queda para la próxima corrida' }); continue; }
      try { await write(c, m, newS); done.push(m); }
      catch (e) { res.errores.push({ m, e: String(e.message || e).slice(0, 200) }); }
    }
    const fin = done.map(m => DB.prepare('UPDATE miembro SET pend = 0, ts = ? WHERE plat = ? AND item = ? AND var = ?').bind(Date.now(), m.plat, m.item, m.var));
    for (const x of res.errores) {
      fin.push(DB.prepare('UPDATE miembro SET err = ? WHERE plat = ? AND item = ? AND var = ?').bind(x.e, x.m.plat, x.m.item, x.m.var));
    }
    if (res.errores.length) fin.push(DB.prepare('INSERT OR REPLACE INTO cola (grupo_id, ts) VALUES (?, ?)').bind(gid, Date.now() + 10 * 60000));
    if (fin.length) { c.n++; await DB.batch(fin); }

    if (ignoradosTN.length && d.sendTelegram) {
      c.n++;
      const det = ignoradosTN.map(x => `• ${esc(x.m.nombre || x.m.item)}: ${x.m.visto} → <b>${x.m.cur}</b> (vendidas ${x.vend})`).join('\n');
      await d.sendTelegram(c.env, `⚠️ <b>Cambio manual en Tiendanube</b> · ${esc(nombre)}\n${det}\nNo lo copié a Mercado Libre: el stock lo manda ML. Tiendanube vuelve a quedar en <b>${newS}</b>. Si había que bajarlo, hacelo en ML (panel → Cambios de stock ML).`, {}, String(c.env.GENERAL_CHAT || '').trim() || null).catch(() => {});
    }
    if (manuales.length && d.sendTelegram) {
      c.n++;
      const det = manuales.map(x => `• ${x.m.plat} ${esc(x.m.nombre || x.m.item)}: ${x.m.visto} → <b>${x.m.cur}</b> (vendidas ${x.vend})`).join('\n');
      await d.sendTelegram(c.env, `✋ <b>Baja manual de stock</b> · ${esc(nombre)}\n${det}\nEl grupo pasó de ${S} a <b>${newS}</b> y lo copié a todas las publicaciones.`, {}, String(c.env.GENERAL_CHAT || '').trim() || null).catch(() => {});
    }
    if (cambio && !nuevo && String(c.env.SYNC_AVISOS || '') === '1' && d.sendTelegram) {
      c.n++;
      await d.sendTelegram(c.env, `🔄 <b>${esc(nombre)}</b>\nStock ${S} → <b>${newS}</b>. Actualicé ${done.length} publicaciones.`).catch(() => {});
    }
    return res;
  }

  // Concilia los grupos que entren en el cupo de esta ejecución; el resto queda en la cola.
  async function runGroups(c, gids, opts = {}, lim = 26) {
    const out = [];
    const later = [];
    for (const gid of gids) {
      if (c.n > lim) { later.push(gid); continue; }
      try { out.push(await reconcile(c, gid, opts)); }
      catch (e) { console.error('sync grupo', gid, e.stack || e); later.push(gid); }
    }
    if (later.length) {
      c.n++;
      await c.env.DB.batch(later.map(g => c.env.DB.prepare('INSERT OR IGNORE INTO cola (grupo_id, ts) VALUES (?, ?)').bind(g, Date.now())));
    }
    return out;
  }

  // Grupos donde algún miembro de esta lista tiene un stock distinto al que le vimos.
  function changed(c, members) {
    const g = new Set();
    for (const m of members) {
      if (m.visto === null || m.visto === undefined) continue; // grupo sin arrancar
      const r = curOf(c, m);
      if (r.skip) continue;
      if (m.pend || (r.cur !== null && r.cur !== m.visto)) g.add(m.grupo_id);
    }
    return [...g];
  }

  // ---------------------------------------------------------- disparadores

  // Aviso de ML sobre una o más publicaciones
  async function onMlItems(env, ids) {
    if (!on(env)) return;
    const c = ctxOf(env);
    for (const id of ids.slice(0, 5)) {
      const ms = await rows(q(c, `SELECT grupo_id, plat, item, var, visto, pend FROM miembro WHERE plat = 'ML' AND item = ?`, id));
      if (!ms.length) continue;
      await readMl(c, [id]);
      await runGroups(c, changed(c, ms));
    }
  }

  // Aviso de Tiendanube: { event, id }
  async function onTn(env, body) {
    if (!on(env) || !tnOn(env) || !body || !body.id) return;
    const c = ctxOf(env);
    const ev = String(body.event || '');
    let ms = [];
    if (ev.startsWith('order/')) {
      c.n++;
      const o = await d.tnFetch(env, 'GET', `/orders/${body.id}?fields=id,products`);
      const vids = [...new Set(((o && o.products) || []).map(p => String(p.variant_id)).filter(Boolean))].slice(0, 90);
      if (!vids.length) return;
      ms = await rows(q(c, `SELECT grupo_id, plat, item, var, visto, pend FROM miembro WHERE plat = 'TN' AND var IN (${vids.map(() => '?').join(',')})`, ...vids));
    } else if (ev.startsWith('product/')) {
      ms = await rows(q(c, `SELECT grupo_id, plat, item, var, visto, pend FROM miembro WHERE plat = 'TN' AND item = ?`, String(body.id)));
    }
    if (!ms.length) return;
    await readTn(c, [...new Set(ms.map(m => m.item))].slice(0, 10));
    await runGroups(c, changed(c, ms.filter(m => c.cache.has('TN' + m.item))));
  }

  // Cron: vacía la cola y revisa una tanda de publicaciones por si se perdió algún aviso.
  async function tick(env) {
    if (!on(env)) return { modo: 'apagado' };
    const c = ctxOf(env);
    const DB = env.DB;
    const t = Date.now();
    const cola = await rows(q(c, 'SELECT grupo_id FROM cola WHERE ts <= ? ORDER BY ts LIMIT 3', t));
    const hechos = cola.length ? await runGroups(c, cola.map(x => x.grupo_id), {}, 16) : [];
    const enq = new Set();
    const room = k => c.n + k <= TOPE - 2; // deja lugar para el guardado final

    // Pedidos nuevos o modificados en Tiendanube desde la última vez
    if (tnOn(env) && room(4)) try {
      const since = (await kvGet(c, 'tn_desde')) || new Date(t - 30 * 60000).toISOString();
      c.n++;
      const os = await d.tnFetch(env, 'GET', `/orders?updated_at_min=${encodeURIComponent(since)}&per_page=50&fields=id,products`);
      const vids = [...new Set((Array.isArray(os) ? os : []).flatMap(o => (o.products || []).map(p => String(p.variant_id))))].filter(Boolean).slice(0, 90);
      if (vids.length) {
        const ms = await rows(q(c, `SELECT DISTINCT grupo_id FROM miembro WHERE plat = 'TN' AND visto IS NOT NULL AND var IN (${vids.map(() => '?').join(',')})`, ...vids));
        ms.forEach(m => enq.add(m.grupo_id));
      }
      c.n++; await kvSet(c, 'tn_desde', new Date(t - 2 * 60000).toISOString()).run();
    } catch (e) { console.error('sync tn pedidos', e.message || e); }

    // Tanda de publicaciones de ML
    const st = [];
    if (room(11)) {
      const off = parseInt((await kvGet(c, 'ml_off')) || '0', 10) || 0;
      const items = (await rows(q(c, `SELECT DISTINCT item FROM miembro WHERE plat = 'ML' ORDER BY item LIMIT 160 OFFSET ?`, off))).map(x => x.item);
      if (items.length) {
        await readMl(c, items);
        const ms = await rows(q(c, `SELECT grupo_id, plat, item, var, visto, pend FROM miembro WHERE plat = 'ML' AND item >= ? AND item <= ?`, items[0], items[items.length - 1]));
        changed(c, ms).forEach(g => enq.add(g));
      }
      st.push(kvSet(c, 'ml_off', items.length < 160 ? 0 : off + 160));
    }

    // Una página de productos de Tiendanube
    if (tnOn(env) && room(3)) {
      const pg = parseInt((await kvGet(c, 'tn_page')) || '1', 10) || 1;
      c.n++;
      const ps = await d.tnFetch(env, 'GET', `/products?page=${pg}&per_page=200&fields=id,variants`);
      const lista = Array.isArray(ps) ? ps : [];
      if (lista.length) {
        const cc = { cache: new Map(lista.map(p => ['TN' + p.id, p])) };
        const ms = await rows(q(c, `SELECT grupo_id, plat, item, var, visto, pend FROM miembro WHERE plat = 'TN'`));
        changed(cc, ms.filter(m => cc.cache.has('TN' + m.item))).forEach(g => enq.add(g));
      }
      st.push(kvSet(c, 'tn_page', lista.length < 200 ? 1 : pg + 1));
    }

    for (const g of enq) st.push(DB.prepare('INSERT OR IGNORE INTO cola (grupo_id, ts) VALUES (?, ?)').bind(g, t));
    if (st.length) { c.n++; await DB.batch(st); }
    return { conciliados: hechos.filter(Boolean).length, encolados: enq.size, pedidos: c.n };
  }

  // ------------------------------------------------------------- páginas

  const fila = (r, m) => [r.gid, r.nombre, r.stock ?? '', m.plat, m.nombre || '', m.item, m.var || '',
    m.skip ? '' : (m.cur === null ? 'sin control' : m.cur),
    m.skip ? `se omite: ${m.skip}` : (r.escribir || []).includes(m) ? `cambia a ${r.stock}` : 'queda igual'];

  // Una tanda del arranque (modo "arrancar") o de la simulación (modo "simular", no escribe nada).
  const RESPALDO = `CREATE TABLE IF NOT EXISTS respaldo (plat TEXT NOT NULL, item TEXT NOT NULL, var TEXT NOT NULL DEFAULT '', stock INTEGER, ts INTEGER, PRIMARY KEY (plat, item, var))`;
  const ensureRespaldo = c => q(c, RESPALDO).run();

  // Una tanda de la vuelta atrás: le devuelve a cada publicación el stock del respaldo.
  async function restaurarParte(env, desde) {
    if (!env.DB) throw new Error('Falta la base de datos (DB) en wrangler.toml');
    if (on(env)) throw new Error('Primero apagá la sincronización (SYNC_MODE = "off" y publicar), si no el bot vuelve a pisar el stock.');
    const c = ctxOf(env);
    await ensureRespaldo(c);
    const rs = await rows(q(c, `SELECT r.rowid AS rid, r.plat, r.item, r.var, r.stock, m.nombre, m.grupo_id, g.nombre AS gn
      FROM respaldo r LEFT JOIN miembro m ON m.plat = r.plat AND m.item = r.item AND m.var = r.var LEFT JOIN grupo g ON g.id = m.grupo_id
      WHERE r.rowid > ? ORDER BY r.rowid LIMIT 36`, desde));
    const filas = [], errores = [];
    let ultimo = desde;
    for (const m of rs) {
      let que;
      try { await write(c, m, m.stock); que = `cambia a ${m.stock === null ? 'sin control' : m.stock}`; }
      catch (e) { que = 'error'; errores.push(`${m.plat} ${m.item}${m.var ? ' v' + m.var : ''}: ${String(e.message || e).slice(0, 160)}`); }
      filas.push([m.grupo_id ?? '', m.gn || '', '', m.plat, m.nombre || '', m.item, m.var || '', m.stock === null ? 'sin control' : m.stock, que]);
      ultimo = m.rid;
    }
    const fin = rs.length < 36;
    if (fin) {
      // Todo vuelve a "sin arrancar". El respaldo queda guardado y se renueva en el próximo arranque.
      c.n++;
      await env.DB.batch([
        env.DB.prepare('UPDATE grupo SET stock = NULL, ver = ver + 1'),
        env.DB.prepare('UPDATE miembro SET visto = NULL, pend = 0, ts = NULL, err = NULL'),
        env.DB.prepare('DELETE FROM cola'),
        env.DB.prepare('INSERT INTO log (ts, grupo_id, txt) VALUES (?, 0, ?)').bind(Date.now(), 'se restauró el stock del respaldo'),
      ]);
    }
    return { filas, errores, ultimo, fin };
  }

  // El respaldo como CSV, para guardarlo
  async function respaldoCsv(env) {
    const c = ctxOf(env);
    await ensureRespaldo(c);
    const rs = await rows(q(c, `SELECT g.id AS gid, g.nombre AS gn, r.plat, m.nombre, r.item, r.var, r.stock, r.ts
      FROM respaldo r LEFT JOIN miembro m ON m.plat = r.plat AND m.item = r.item AND m.var = r.var LEFT JOIN grupo g ON g.id = m.grupo_id ORDER BY g.id, r.plat`));
    const esc2 = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const out = [['grupo', 'producto', 'plataforma', 'publicacion', 'id', 'variante', 'stock_antes', 'guardado_el']];
    for (const r of rs) out.push([r.gid, r.gn, r.plat, r.nombre, r.item, r.var, r.stock === null ? 'sin control' : r.stock, new Date(r.ts).toISOString().slice(0, 16).replace('T', ' ') + ' UTC']);
    return '\ufeff' + out.map(f => f.map(esc2).join(',')).join('\n');
  }

  async function parte(env, desde, modo) {
    if (modo === 'restaurar') return restaurarParte(env, desde);
    const sim = modo !== 'arrancar';
    if (!env.DB) throw new Error('Falta la base de datos (DB) en wrangler.toml');
    if (!sim && !on(env)) throw new Error('La sincronización está apagada. Poné SYNC_MODE = "on" en wrangler.toml y volvé a publicar.');
    const c = ctxOf(env);
    if (!sim) await ensureRespaldo(c);
    const lim = sim ? 8 : 3;
    const ids = (await rows(q(c, `SELECT id FROM grupo WHERE id > ? ${sim ? '' : 'AND stock IS NULL'} ORDER BY id LIMIT ?`, desde, lim))).map(x => x.id);
    const filas = [], errores = [];
    let ultimo = desde, hechos = 0;
    for (const gid of ids) {
      if (c.n > (sim ? 38 : 22)) break;
      const r = await reconcile(c, gid, { dry: sim, init: true });
      ultimo = gid; hechos++;
      if (!r) continue;
      if (r.omitido) { filas.push([gid, r.nombre, '', '', '', '', '', '', `grupo omitido: ${r.omitido}`]); continue; }
      for (const m of r.miembros) filas.push(fila(r, m));
      for (const x of r.errores || []) errores.push(`${r.nombre} · ${x.m.plat} ${x.m.item}${x.m.var ? ' v' + x.m.var : ''}: ${x.e}`);
    }
    return { filas, errores, ultimo, fin: hechos === ids.length && ids.length < lim };
  }

  async function estado(env) {
    if (!env.DB) return { modo: 'sin base de datos' };
    const c = ctxOf(env);
    const one = async (sql, ...a) => (await q(c, sql, ...a).first()) || {};
    const g = await one('SELECT COUNT(*) AS total, SUM(stock IS NOT NULL) AS arrancados FROM grupo');
    const m = await one('SELECT COUNT(*) AS total, SUM(pend) AS pendientes, SUM(err IS NOT NULL) AS con_error FROM miembro');
    const col = await one('SELECT COUNT(*) AS n FROM cola');
    const log = await rows(q(c, `SELECT l.ts, g.nombre, l.txt FROM log l JOIN grupo g ON g.id = l.grupo_id ORDER BY l.id DESC LIMIT 30`));
    const err = await rows(q(c, `SELECT g.nombre AS grupo, m.plat, m.item, m.var, m.err FROM miembro m JOIN grupo g ON g.id = m.grupo_id WHERE m.err IS NOT NULL LIMIT 40`));
    return {
      modo: on(env) ? 'encendido' : 'apagado (no escribe nada)',
      grupos: g.total || 0, grupos_arrancados: g.arrancados || 0,
      publicaciones: m.total || 0, escrituras_pendientes: m.pendientes || 0, con_error: m.con_error || 0, en_cola: col.n || 0,
      ultimos_cambios: log.map(l => `${new Date(l.ts).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${l.nombre}: ${l.txt}`),
      errores: err.map(e => `${e.grupo} · ${e.plat} ${e.item}${e.var ? ' v' + e.var : ''}: ${e.err}`),
    };
  }

  async function probar(env, gid) {
    if (!on(env)) throw new Error('La sincronización está apagada (SYNC_MODE).');
    const c = ctxOf(env);
    await ensureRespaldo(c);
    const r = await reconcile(c, gid, { init: true });
    if (!r) return { error: 'No existe ese grupo' };
    if (r.omitido) return r;
    return {
      grupo: r.nombre, stock_antes: r.antes, stock_ahora: r.stock, carrera: !!r.carrera,
      publicaciones: r.miembros.map(m => `${m.plat} · ${m.nombre || m.item}: ${m.skip ? 'se omite (' + m.skip + ')' : (m.cur === null ? 'sin control' : m.cur) + (r.escribir.includes(m) ? ' → ' + r.stock : ' (igual)')}`),
      errores: r.errores.map(x => `${x.m.plat} ${x.m.item}: ${x.e}`),
    };
  }

  async function buscar(env, texto) {
    const c = ctxOf(env);
    return rows(q(c, 'SELECT id, nombre, stock FROM grupo WHERE nombre LIKE ? ORDER BY id LIMIT 30', `%${texto}%`));
  }

  // Le pide a Tiendanube que avise al bot cuando entra o se cancela un pedido
  async function tnWebhooks(env, origin) {
    const url = `${origin}/tn/webhook?k=${await tnKey(env)}`;
    const have = (await d.tnFetch(env, 'GET', '/webhooks')) || [];
    const out = [];
    for (const event of ['order/created', 'order/cancelled', 'product/updated']) {
      const old = have.find(w => w.event === event && String(w.url || '').startsWith(`${origin}/tn/webhook`));
      if (old) { out.push(`${event}: ya estaba`); continue; }
      try { await d.tnFetch(env, 'POST', '/webhooks', { event, url }); out.push(`${event}: creado`); }
      catch (e) { out.push(`${event}: error (${e.message})`); }
    }
    return out;
  }

  async function tnKey(env) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.ADMIN_KEY}:tn`));
    return [...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  return { on, reconcile, onMlItems, onTn, tick, parte, estado, probar, buscar, tnWebhooks, tnKey, ctxOf, page, respaldoCsv };
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Página que recorre todos los grupos por tandas: simula (y baja un CSV) o arranca.
function page(key, modo) {
  const T = {
    simular: ['Simulación del arranque', 'Lee el stock de hoy en Mercado Libre y Tiendanube y arma la lista de lo que cambiaría. <b>No modifica nada.</b>', 'Empezar simulación'],
    arrancar: ['Arranque de la sincronización', 'Guarda el stock que tiene hoy cada publicación (el respaldo), le pone a cada grupo el stock más alto que tenga en Mercado Libre y lo copia a todas sus publicaciones de ML y Tiendanube. <b>Esto sí modifica el stock.</b> Dejá esta pestaña abierta hasta que termine.', 'Arrancar'],
    restaurar: ['Volver atrás', 'Le devuelve a cada publicación el stock que tenía antes del arranque, según el respaldo. <b>Esto sí modifica el stock.</b> La sincronización tiene que estar apagada. Dejá esta pestaña abierta hasta que termine.', 'Restaurar el stock anterior'],
  };
  if (!T[modo]) modo = 'simular';
  const [titulo, texto, boton] = T[modo];
  return `<!doctype html><meta charset="utf-8"><title>${titulo}</title>
<body style="font-family:system-ui;max-width:680px;margin:40px auto;padding:0 16px;line-height:1.5">
<h2>${titulo}</h2>
<p>${texto}</p>
<p><button id="b" style="font-size:16px;padding:8px 16px">${boton}</button></p>
<p id="s"></p><pre id="e" style="white-space:pre-wrap;color:#a00"></pre>
<script>
const key=${JSON.stringify(key)}, modo=${JSON.stringify(modo)};
const st=t=>document.getElementById('s').textContent=t;
const q=v=>{v=String(v??'');return /[",\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
document.getElementById('b').onclick=async()=>{
  document.getElementById('b').disabled=true;
  const filas=[['grupo','producto','stock_del_grupo','plataforma','publicacion','id','variante','stock_hoy','que_pasa']];
  let desde=0, grupos=new Set(), cambios=0, errores=[], fallos=0;
  for(;;){
    let r;
    try{
      const res=await fetch('/sync/parte?key='+encodeURIComponent(key)+'&modo='+modo+'&desde='+desde);
      if(!res.ok) throw new Error(await res.text());
      r=await res.json(); fallos=0;
    }catch(e){
      if(++fallos>5){ st('Se cortó: '+e.message+'. Volvé a cargar la página para seguir desde donde quedó.'); return; }
      await new Promise(z=>setTimeout(z,3000)); continue;
    }
    for(const f of r.filas){ filas.push(f); grupos.add(f[0]); if(String(f[8]).startsWith('cambia')) cambios++; }
    errores.push(...r.errores);
    document.getElementById('e').textContent=errores.slice(-20).join('\\n');
    desde=r.ultimo;
    st('Grupos revisados: '+grupos.size+' · publicaciones que cambian: '+cambios+(errores.length?' · errores: '+errores.length:''));
    if(r.fin) break;
  }
  const blob=new Blob(['\\ufeff'+filas.map(f=>f.map(q).join(',')).join('\\n')],{type:'text/csv'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=({simular:'simulacion_arranque',arrancar:'arranque',restaurar:'restauracion'})[modo]+'.csv'; a.click();
  st('Listo. Grupos: '+grupos.size+' · publicaciones que '+(modo==='simular'?'cambiarían':'cambiaron')+': '+cambios+(errores.length?' · errores: '+errores.length:'')+'. Se descargó el detalle en CSV.');
  if(modo==='arrancar') location.href='/sync/respaldo?key='+encodeURIComponent(key);
};
</script>`;
}
