// salud.js: vigila que cada parte del bot ande (pedido de Tobias, 4/12/2026).
//   - Si una parte falla, avisa por Telegram al toque (como mucho una vez cada 2 horas por parte) y avisa cuando vuelve a andar.
//   - Todos los días a las 8:30, 12:30, 16:30 y 20:30 (hora argentina) manda un parte con lo que hizo cada parte en las últimas 24 horas
//     y marca las que hace mucho que no corren aunque no hayan dado error.
//   - GET /salud/estado (con la clave de solo lectura en x-clave, o ?key=ADMIN_KEY): el mismo resumen en JSON.
// Guarda todo en D1 (tablas salud y salud_dia). El chat de los avisos es SALUD_CHAT_ID (o el de órdenes de Tobias).

// Cada cuánto debería correr cada parte (minutos). Si pasa más de esto sin un OK, el parte la marca.
const PARTES = {
  alertas_stock: { nombre: 'Alertas de stock', cada: 90 },
  sync: { nombre: 'Sincronización ML ↔ Tiendanube', cada: 30 },
  preguntas: { nombre: 'Preguntas de ML', cada: 45 },
  envios_hoja: { nombre: 'Hoja de envíos', cada: 45 },
  carritos: { nombre: 'Carritos por WhatsApp', cada: 30 },
  mensajes: { nombre: 'Mensajes de posventa (cambios)', cada: 30 },
  promos: { nombre: 'Promos de ML', cada: 0 },          // 0: solo de día, no se marca por demora
  publicidad_reporte: { nombre: 'Reporte de publicidad', cada: 0 },
  relampago: { nombre: 'Relámpago propias', cada: 0 },
  avisos_ml: { nombre: 'Avisos de Mercado Libre (ventas, preguntas, mensajes)', cada: 240 },
  telegram: { nombre: 'Órdenes por Telegram', cada: 0 },
  tn_webhook: { nombre: 'Avisos de Tiendanube', cada: 0 },
};
const AVISO_CADA = 2 * 3600e3;
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const diaAR = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const hora = iso => iso ? new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(11, 16) : '-';
function hace(iso) {
  if (!iso) return 'nunca';
  const m = Math.round((Date.now() - new Date(iso)) / 60e3);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `hace ${h} h` : `hace ${Math.round(h / 24)} días`;
}

export function makeSalud({ sendTelegram }) {
  // Avisos de fallas y de "volvió a andar": al grupo BOT GENERAL (GENERAL_CHAT, pedido de Tobias 29/12/2026); el parte diario sigue en HQ.
  const chatFallas = env => String(env.GENERAL_CHAT || '').trim() || chat(env);
  const chat = env => String(env.SALUD_CHAT_ID || String(env.COMMAND_CHAT_IDS || '').split(',')[0] || '').trim() || null;
  let listo = false;
  async function tablas(env) {
    if (listo) return;
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS salud (modulo TEXT PRIMARY KEY, ultimo_ok TEXT, ultimo_error TEXT, error TEXT, avisado TEXT, caido INTEGER DEFAULT 0)').run();
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS salud_dia (dia TEXT, modulo TEXT, ok INTEGER DEFAULT 0, err INTEGER DEFAULT 0, PRIMARY KEY (dia, modulo))').run();
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS salud_flag (k TEXT PRIMARY KEY, v TEXT)').run();
    // abierto = 1 mientras hay un aviso de falla mandado sin su "volvió a andar" (para mandar uno solo por falla).
    await env.DB.prepare('ALTER TABLE salud ADD COLUMN abierto INTEGER DEFAULT 0').run().catch(() => {});
    // Desde cuándo se vigila: una parte que nunca corrió recién se marca si pasó su tiempo desde acá.
    await env.DB.prepare('INSERT OR IGNORE INTO salud_flag (k, v) VALUES (?, ?)').bind('inicio', new Date().toISOString()).run();
    listo = true;
  }

  async function ok(env, modulo) {
    try {
      await tablas(env);
      const ahora = new Date().toISOString();
      await env.DB.prepare('INSERT INTO salud (modulo, ultimo_ok, caido) VALUES (?, ?, 0) ON CONFLICT(modulo) DO UPDATE SET ultimo_ok = excluded.ultimo_ok, caido = 0').bind(modulo, ahora).run();
      await env.DB.prepare('INSERT INTO salud_dia (dia, modulo, ok) VALUES (?, ?, 1) ON CONFLICT(dia, modulo) DO UPDATE SET ok = ok + 1').bind(diaAR(), modulo).run();
      // Un solo "volvió a andar" por cada aviso de falla (el UPDATE es atómico: si corren dos a la vez, solo uno lo manda).
      const r = await env.DB.prepare('UPDATE salud SET abierto = 0 WHERE modulo = ? AND abierto = 1').bind(modulo).run();
      if (r && r.meta && r.meta.changes) await sendTelegram(env, `✅ <b>Volvió a andar:</b> ${esc((PARTES[modulo] || {}).nombre || modulo)}`, {}, chatFallas(env)).catch(() => {});
    } catch (e) { console.error('salud ok', e); }
  }

  async function fallo(env, modulo, err) {
    try {
      await tablas(env);
      const ahora = new Date().toISOString(), msg = String((err && (err.stack || err.message)) || err).slice(0, 600);
      const r = await env.DB.prepare('SELECT avisado FROM salud WHERE modulo = ?').bind(modulo).first();
      const avisar = !r || !r.avisado || Date.now() - new Date(r.avisado) > AVISO_CADA;
      await env.DB.prepare(`INSERT INTO salud (modulo, ultimo_error, error, caido, avisado) VALUES (?, ?, ?, 1, ?)
        ON CONFLICT(modulo) DO UPDATE SET ultimo_error = excluded.ultimo_error, error = excluded.error, caido = 1, avisado = COALESCE(?, salud.avisado)`)
        .bind(modulo, ahora, msg, avisar ? ahora : null, avisar ? ahora : null).run();
      if (avisar) await env.DB.prepare('UPDATE salud SET abierto = 1 WHERE modulo = ?').bind(modulo).run();
      await env.DB.prepare('INSERT INTO salud_dia (dia, modulo, err) VALUES (?, ?, 1) ON CONFLICT(dia, modulo) DO UPDATE SET err = err + 1').bind(diaAR(), modulo).run();
      if (avisar) await sendTelegram(env, `⚠️ <b>Falló: ${esc((PARTES[modulo] || {}).nombre || modulo)}</b>\n<code>${esc(msg.split('\n').slice(0, 3).join('\n'))}</code>\n\nSi se repite, pasale este mensaje a Claude.`, {}, chatFallas(env)).catch(() => {});
    } catch (e) { console.error('salud fallo', e); }
  }

  // Corre una parte y anota si anduvo. Devuelve lo que devuelve la parte (o null si falló), nunca tira error.
  async function vigilar(env, modulo, fn) {
    try { const r = await fn(); await ok(env, modulo); return r; }
    catch (e) { console.error(modulo, e && (e.stack || e)); await fallo(env, modulo, e); return null; }
  }

  async function estado(env) {
    await tablas(env);
    const filas = (await env.DB.prepare('SELECT * FROM salud').all()).results || [];
    const hoy = diaAR(), ayer = diaAR(Date.now() - 864e5);
    const dias = (await env.DB.prepare('SELECT modulo, SUM(ok) ok, SUM(err) err FROM salud_dia WHERE dia IN (?, ?) GROUP BY modulo').bind(hoy, ayer).all()).results || [];
    const por = Object.fromEntries(filas.map(f => [f.modulo, f]));
    const ini = ((await env.DB.prepare('SELECT v FROM salud_flag WHERE k = ?').bind('inicio').first()) || {}).v || new Date().toISOString();
    const cnt = Object.fromEntries(dias.map(d => [d.modulo, d]));
    return Object.keys({ ...PARTES, ...por }).map(m => {
      const p = PARTES[m] || { nombre: m, cada: 0 }, f = por[m] || {}, c = cnt[m] || {};
      const desde = f.ultimo_ok || ini;  // si nunca anduvo, se cuenta desde que empezó la vigilancia
      const demorada = p.cada && Date.now() - new Date(desde) > p.cada * 60e3 * 1.5;
      return { modulo: m, nombre: p.nombre, ultimo_ok: f.ultimo_ok || null, ultimo_error: f.ultimo_error || null, error: f.error || null,
        caido: !!f.caido, demorada: !!demorada, ok_2dias: c.ok || 0, errores_2dias: c.err || 0 };
    });
  }

  // Parte cada 4 horas (pedido de Tobias, 7/12/2026): 8:30, 12:30, 16:30 y 20:30 (hora argentina). Antes era una vez por
  // día a las 8:30. extra(env) suma líneas propias (por ejemplo, cambios en pedidos).
  async function parteDiario(env, extra) {
    await tablas(env);
    const ahoraAR = new Date(Date.now() - 3 * 3600e3);
    const min = ahoraAR.getUTCHours() * 60 + ahoraAR.getUTCMinutes();
    if (min < 8 * 60 + 30) return;
    const turno = Math.floor((min - (8 * 60 + 30)) / 240);   // 0: 8:30, 1: 12:30, 2: 16:30, 3: 20:30
    if (turno > 3) return;
    const k = 'parte:' + diaAR() + ':' + turno;
    if (await env.DB.prepare('SELECT v FROM salud_flag WHERE k = ?').bind(k).first()) return;
    await env.DB.prepare('INSERT OR REPLACE INTO salud_flag (k, v) VALUES (?, ?)').bind(k, new Date().toISOString()).run();
    const est = await estado(env);
    const mal = est.filter(e => e.caido || e.demorada);
    const L = [mal.length ? `🩺 <b>Parte del bot: ${mal.length} cosa${mal.length > 1 ? 's' : ''} para mirar</b>` : '🩺 <b>Parte del bot: todo anda</b>', ''];
    for (const e of est) {
      if (!e.ultimo_ok && !e.ultimo_error && !e.demorada) continue;
      const ic = e.caido ? '🔴' : e.demorada ? '🟡' : '🟢';
      L.push(`${ic} ${esc(e.nombre)}: ${e.caido ? 'con error ' + hace(e.ultimo_error) : e.demorada ? (e.ultimo_ok ? 'no corre desde ' + hace(e.ultimo_ok) : 'todavía no corrió nunca') : 'último OK ' + hace(e.ultimo_ok)}${e.errores_2dias ? ` · ${e.errores_2dias} error${e.errores_2dias > 1 ? 'es' : ''} en 2 días` : ''}`);
    }
    if (extra) { try { const x = await extra(env); if (x && x.length) L.push('', ...x); } catch (e) { console.error('parte extra', e); } }
    await sendTelegram(env, L.join('\n'), {}, chat(env));
  }

  // Latido para el vigilante externo (Healthchecks.io, 5/12/2026): cada 10 minutos el bot avisa "estoy vivo".
  // Si deja de llegar, Healthchecks avisa por su cuenta (sirve aunque el bot esté caído entero).
  // Si alguna parte está con error, manda /fail para que también lo marque. URL en el secreto HEALTHCHECK_URL.
  async function latido(env) {
    if (!env.HEALTHCHECK_URL) return;
    let mal = [];
    try { mal = (await estado(env)).filter(e => e.caido).map(e => e.nombre); } catch (e) { mal = ['no pude leer el estado: ' + (e.message || e)]; }
    const url = String(env.HEALTHCHECK_URL).replace(/\/+$/, '') + (mal.length ? '/fail' : '');
    await fetch(url, { method: 'POST', body: mal.length ? 'Con error: ' + mal.join(', ') : 'Todo OK' }).catch(e => console.error('latido', e));
  }

  async function handle(req, env, url) {
    return new Response(JSON.stringify(await estado(env), null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }

  return { vigilar, ok, fallo, estado, parteDiario, latido, handle };
}
