// mensajes.js: avisa por Telegram cuando un comprador pide un CAMBIO o quiere AGREGAR algo a su pedido
// en los mensajes de posventa de Mercado Libre (pedido de Tobias, 4/12/2026).
// Cómo se entera:
//   - Al instante: notificación "messages" de Mercado Libre (hay que tener tildado el tópico Messages en la app de ML).
//   - De respaldo: recorre las conversaciones de las compras de los últimos 7 días sin entregar, leídas o no (las sin leer
//     primero): 20 cada 10 minutos (con los carritos) y 12 por minuto cuando el cron de promos no tiene nada que hacer.
//     La posición va guardada en D1 (tabla msj_estado).
//     La primera vuelta es la "lectura general" de todo lo que hay.
// No marca nada como leído en ML (mark_as_read=false). Cada mensaje se revisa una sola vez.
// Los cambios quedan guardados 20 días (KV "cambio:<pack>" y "cambio_env:<envío>") para la hoja de control del
// depósito: /deposito/cambios (src/deposito.js) dice qué pedidos de la hoja tienen cambios. Claude decide si el mensaje es un cambio/agregado; si no lo es, no avisa.
// Páginas (con ?key=ADMIN_KEY):
//   /mensajes/probar           -> hace una vuelta de revisión y muestra qué avisaría, sin mandar ni guardar nada
//   /mensajes/probar?pack=ID   -> lo mismo con una compra puntual (aunque ya esté leída)
//   /mensajes/revisar          -> corre la revisión ahora (manda los avisos que correspondan)

const MAX_POR_VEZ = 15;            // avisos por vuelta (cada uno usa ~6 consultas; el plan gratis corta en 50)
const CONV_POR_VEZ = 60;          // conversaciones por vuelta en el cron de cada minuto (plan pago desde 4/12/2026: 1000 consultas por vez)
const DIAS = 7;                   // compras de los últimos 7 días
const CAMBIO_TTL = 20 * 24 * 3600; // cuánto se guarda cada cambio para las hojas de control
const RONDA_MIN = 60;             // la lista de compras se rearma al terminar cada vuelta (como mínimo cada 60 minutos)
const VISTO_TTL = 60 * 24 * 3600; // recuerda hasta 60 días qué mensajes ya revisó
const ESTADOS = { pending: 'pendiente', handling: 'preparando', ready_to_ship: 'listo para despachar', shipped: 'YA DESPACHADO', delivered: 'YA ENTREGADO', not_delivered: 'no entregado', cancelled: 'cancelado' };
const LOGIST = { self_service: 'Flex', cross_docking: 'Colecta', xd_drop_off: 'Colecta', drop_off: 'Correo', fulfillment: 'Full' };
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

import { guardarCambio } from './deposito_panel.js';

export function makeMensajes({ mlGet, sendTelegram }) {
  const seller = env => String(env.ML_SELLER_ID);
  // Grupo de Telegram de los avisos: MENSAJES_CHAT en wrangler.toml, con el número del chat o su nombre ("depo").
  // Con el nombre, lo busca entre los chats donde está el bot. Si no lo encuentra, va al chat de las alertas de stock.
  async function chatAvisos(env) {
    const c = String(env.MENSAJES_CHAT || '').trim();
    if (!c) return null;
    if (/^-?\d+$/.test(c)) return c;
    const seen = JSON.parse((await env.KV.get('chats_seen')) || '{}');
    const id = Object.keys(seen).filter(k => String(seen[k]).trim().toLowerCase() === c.toLowerCase()).sort((a, b) => b.length - a.length)[0];
    if (!id) console.error(`mensajes: no encuentro el grupo "${c}" (escribile algo al bot en ese grupo)`);
    return id || null;
  }

  async function conversacion(env, pack) {
    const d = await mlGet(env, `/messages/packs/${pack}/sellers/${seller(env)}?tag=post_sale&mark_as_read=false&limit=20`);
    return (d.messages || []).map(m => ({
      id: m.id, fecha: (m.message_date && (m.message_date.created || m.message_date.received)) || '',
      comprador: String(m.from && m.from.user_id) !== seller(env), texto: String(m.text || '').trim(),
    })).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  async function pedido(env, pack) {
    let ordenes = [], envio = null;
    try { const p = await mlGet(env, `/packs/${pack}`); ordenes = (p.orders || []).map(o => o.id); envio = p.shipment && p.shipment.id; }
    catch (e) { ordenes = [pack]; } // compra sola: el "pack" es el número de la venta
    const out = { venta: ordenes[0] || pack, comprador: '', items: [], envio: '', estado: '', envio_id: '', codigo: '' };
    for (const id of ordenes.slice(0, 2)) {
      try {
        const o = await mlGet(env, `/orders/${id}`);
        if (!out.comprador && o.buyer) out.comprador = [o.buyer.first_name, o.buyer.last_name].filter(Boolean).join(' ') || o.buyer.nickname || '';
        if (!envio && o.shipping && o.shipping.id) envio = o.shipping.id;
        for (const oi of o.order_items || []) {
          const v = (oi.item.variation_attributes || []).map(a => a.value_name).filter(Boolean).join(' / ');
          out.items.push(`${oi.quantity} x ${oi.item.title}${v ? ` (${v})` : ''}`);
        }
      } catch (e) { /* sigue con lo que haya */ }
    }
    if (ordenes.length > 2) out.items.push(`… y ${ordenes.length - 2} producto(s) más`);
    if (envio) {
      out.envio_id = String(envio);
      try { const s = await mlGet(env, `/shipments/${envio}`); out.envio = LOGIST[s.logistic_type] || s.logistic_type || ''; out.estado = ESTADOS[s.status] || s.status || ''; out.codigo = s.tracking_number || ''; }
      catch (e) { /* sin datos de envío */ }
    }
    return out;
  }

  async function clasificar(env, textos, ped) {
    if (!env.ANTHROPIC_API_KEY) throw new Error('Falta ANTHROPIC_API_KEY');
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: (env.CLAUDE_MODEL || '').trim() || 'claude-sonnet-5-5',
        max_tokens: 600,
        system: 'Sos parte del equipo de PlanetaFiesta (cotillón, venta por Mercado Libre). Leés los mensajes nuevos que un comprador mandó después de comprar y decidís si pide un CAMBIO o quiere AGREGAR algo a su pedido, porque el depósito tiene que enterarse antes de armarlo o despacharlo. '
          + 'Es cambio: otro diseño, color, modelo o variante; otra cantidad; agregar o sacar productos; cambiar la dirección o la forma de envío; pedir que no lo manden todavía o que lo cancelen; un pedido especial para el armado (separar, envolver, una nota). '
          + 'NO es cambio: preguntar dónde está el envío o cuándo llega, reclamos de productos ya recibidos, reembolsos, agradecimientos, saludos, facturas. '
          + 'En "resumen" escribí en una línea, en castellano rioplatense simple, qué hay que cambiar (por ejemplo: "Quiere cambiar el diseño a Felices Fiestas Acuarela").',
        messages: [{ role: 'user', content: `PEDIDO\n${ped.items.join('\n') || '(sin detalle)'}\nEnvío: ${ped.envio || '?'} · ${ped.estado || '?'}\n\nMENSAJES NUEVOS DEL COMPRADOR\n${textos.map(t => '- ' + t).join('\n')}` }],
        output_config: { format: { type: 'json_schema', schema: {
          type: 'object',
          properties: {
            cambio: { type: 'boolean' },
            tipo: { type: 'string', enum: ['diseño o variante', 'cantidad', 'agregar productos', 'sacar productos', 'dirección o envío', 'frenar o cancelar', 'pedido especial de armado', 'otro', 'no es cambio'] },
            resumen: { type: 'string' },
          },
          required: ['cambio', 'tipo', 'resumen'], additionalProperties: false,
        } } },
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error('Claude ' + r.status + ': ' + JSON.stringify(j).slice(0, 200));
    const t = (j.content || []).find(c => c.type === 'text');
    return JSON.parse(t.text);
  }

  function aviso(pack, ped, c, nuevos) {
    const alerta = /DESPACHADO|ENTREGADO/.test(ped.estado) ? '\n⚠️ <b>Ojo: el envío ya salió</b>' : '';
    return `✏️ <b>Cambio en un pedido: ${esc(c.tipo)}</b>${alerta}\n`
      + `👤 ${esc(ped.comprador || 'Comprador')} · ${esc(ped.envio || '?')} · ${esc(ped.estado || '?')}\n`
      + `📦 ${ped.items.map(esc).join('\n📦 ') || '(sin detalle)'}\n\n`
      + `👉 <b>${esc(c.resumen)}</b>\n\n`
      + nuevos.map(m => `💬 "${esc(m.texto.slice(0, 600))}"`).join('\n') + '\n\n'
      + `Venta: https://www.mercadolibre.com.ar/ventas/${ped.venta}/detalle\nPack: ${pack}`;
  }

  // Revisa una conversación. dry=true: no manda ni guarda nada.
  async function revisar(env, pack, dry, forzar) {
    const msgs = await conversacion(env, pack);
    const visto = forzar ? null : await env.KV.get(`msj_visto:${pack}`);
    const nuevos = msgs.filter(m => m.comprador && m.texto && (!visto || m.fecha > visto));
    if (!nuevos.length) return { pack, nada: 'sin mensajes nuevos del comprador' };
    const ped = await pedido(env, pack);
    const c = await clasificar(env, nuevos.map(m => m.texto), ped);
    const texto = c.cambio ? aviso(pack, ped, c, nuevos) : null;
    if (!dry) {
      if (texto) {
        await sendTelegram(env, texto, {}, await chatAvisos(env));
        // Guardar el cambio para la hoja de control del depósito.
        const previo = JSON.parse((await env.KV.get(`cambio:${pack}`)) || '[]');
        previo.push({ fecha: nuevos[nuevos.length - 1].fecha, tipo: c.tipo, resumen: c.resumen, mensajes: nuevos.map(m => m.texto.slice(0, 600)),
          comprador: ped.comprador, venta: ped.venta, envio: ped.envio, items: ped.items });
        await env.KV.put(`cambio:${pack}`, JSON.stringify(previo.slice(-5)), { expirationTtl: CAMBIO_TTL });
        if (ped.envio_id) await env.KV.put(`cambio_env:${ped.envio_id}`, String(pack), { expirationTtl: CAMBIO_TTL });
        // Y en el tablero de notitas del depósito (/deposito/panel).
        await guardarCambio(env, pack, c, ped, nuevos).catch(e => console.error('guardar cambio panel', e));
      }
      await env.KV.put(`msj_visto:${pack}`, msgs[msgs.length - 1].fecha, { expirationTtl: VISTO_TTL });
    }
    return { pack, cambio: c.cambio, tipo: c.tipo, resumen: c.resumen, mensajes: nuevos.map(m => m.texto), pedido: ped, aviso: texto };
  }

  // Lista de compras de los últimos 7 días, armada de a partes (pueden ser más de 2000 y cada consulta trae 50).
  // Devuelve la ronda; mientras se arma, ronda.armando = true.
  // Estado de la vuelta (lista de compras y posición) en la base D1: no gasta escrituras de KV (el plan gratis da 1000 por día).
  async function est(env, k, v) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS msj_estado (k TEXT PRIMARY KEY, v TEXT)').run();
    if (v === undefined) { const r = await env.DB.prepare('SELECT v FROM msj_estado WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; }
    await env.DB.prepare('INSERT OR REPLACE INTO msj_estado (k, v) VALUES (?, ?)').bind(k, JSON.stringify(v)).run();
  }

  // Lista de compras de los últimos 7 días que todavía no se entregaron, armada de a partes (cada consulta trae 50).
  async function armarRonda(env, ronda, dry) {
    if (!ronda || !ronda.armando) ronda = { packs: [], off: 0, i: 0, armando: true, desde: new Date(Date.now() - DIAS * 864e5).toISOString().replace('Z', '-00:00') };
    for (let n = 0; n < (dry ? 2 : 60) && ronda.armando; n++) {
      const d = await mlGet(env, `/orders/search?seller=${seller(env)}&order.date_created.from=${encodeURIComponent(ronda.desde)}&sort=date_desc&limit=50&offset=${ronda.off}`);
      for (const o of d.results || []) {
        if ((o.tags || []).includes('delivered') || o.status === 'cancelled') continue; // ya entregadas o canceladas: no hay nada que cambiar
        const k = String(o.pack_id || o.id); if (!ronda.packs.includes(k)) ronda.packs.push(k);
      }
      ronda.off += 50;
      if (ronda.off >= ((d.paging && d.paging.total) || 0) || !(d.results || []).length || ronda.off >= 9950) { ronda.armando = false; ronda.t = Date.now(); }
    }
    return ronda;
  }

  // max: cuántas conversaciones revisa en esta vuelta (cada una es 1 consulta si no hay nada nuevo).
  // Envoltorio: deja anotado en D1 cuándo corrió la última vuelta y si falló (se ve en /mensajes/probar).
  async function tick(env, dry = false, max = CONV_POR_VEZ, origen = '') {
    if (dry) return vuelta(env, dry, max);
    const ini = new Date().toISOString();
    try {
      const r = await vuelta(env, dry, max);
      await est(env, 'ultimo_tick', { ini, fin: new Date().toISOString(), origen, revisadas: r.revisadas_ahora, vuelta: r.vuelta, armando: r.armando_lista }).catch(() => {});
      return r;
    } catch (e) {
      await est(env, 'ultimo_tick', { ini, fin: new Date().toISOString(), origen, error: String(e.stack || e).slice(0, 500) }).catch(() => {});
      throw e;
    }
  }

  async function vuelta(env, dry = false, max = CONV_POR_VEZ) {
    if (String(env.MENSAJES_MODE || 'on').trim().toLowerCase() === 'off') return { apagado: true };
    // 1) Las sin leer van primero.
    const u = await mlGet(env, `/messages/unread?role=seller&tag=post_sale`);
    const sinLeer = (u.results || []).map(r => (String(r.resource).match(/\/packs\/(\d+)/) || [])[1]).filter(Boolean);
    // 2) Después, de a poco, todas las compras de los últimos 7 días sin entregar (leídas o no). Al terminar la vuelta, se rearma.
    let ronda = await est(env, 'ronda'), tanda = [];
    if (!ronda || ronda.armando || (ronda.i >= ronda.packs.length && Date.now() - ronda.t > 5 * 60e3)) {
      ronda = await armarRonda(env, ronda && ronda.armando ? ronda : null, dry); // en esta vuelta solo las sin leer
      if (dry) tanda = ronda.packs.slice(0, 6);
    } else tanda = ronda.packs.slice(ronda.i, ronda.i + max);
    const out = [], hechas = new Set();
    for (const pack of [...new Set([...sinLeer, ...tanda])]) {
      if (out.filter(r => r.cambio !== undefined).length >= MAX_POR_VEZ) break;
      hechas.add(pack);
      try { out.push(await revisar(env, pack, dry, false)); }
      catch (e) { out.push({ pack, error: String(e.message || e).slice(0, 300) }); }
    }
    if (!dry) {
      if (!ronda.armando && tanda.length) { let a = 0; while (a < tanda.length && hechas.has(tanda[a])) a++; ronda.i += a; }
      await est(env, 'ronda', ronda);
    }
    return { grupo_avisos: (await chatAvisos(env)) || 'no encontrado: van al chat de alertas de stock', sin_leer: sinLeer.length,
      compras_sin_entregar_7_dias: ronda.packs.length, armando_lista: !!ronda.armando, vuelta: `${ronda.i || 0} de ${ronda.packs.length}`,
      ultima_notificacion_ml: await est(env, 'ultima_notif').catch(() => null), ultima_vuelta_cron: await est(env, 'ultimo_tick').catch(() => null), revisadas_ahora: out.length,
      avisos: out.filter(r => r.cambio),
      detalle: out.map(r => ({ pack: r.pack, resultado: r.error ? 'error: ' + r.error : r.nada ? r.nada : r.cambio ? 'CAMBIO: ' + r.resumen : 'no es cambio: ' + r.resumen })) };
  }

  // Notificación "messages" de ML: revisa al toque la conversación del mensaje.
  async function onNotification(env, body) {
    const id = String(body.resource || '').split('/').filter(Boolean).pop();
    if (!id) return;
    await est(env, 'ultima_notif', new Date().toISOString()).catch(() => {});
    const d = await mlGet(env, `/messages/${id}?tag=post_sale`);
    const txt = JSON.stringify(d);
    const m = txt.match(/"id":"?(\d+)"?,"name":"packs"/) || txt.match(/"name":"packs","id":"?(\d+)/)
      || txt.match(/"id":"?(\d+)"?,"name":"orders"/) || txt.match(/"name":"orders","id":"?(\d+)/) || txt.match(/\/packs\/(\d+)/);
    if (!m) { console.error('mensaje sin pack', txt.slice(0, 300)); return; }
    // Conversaciones que no son ventas nuestras (por ejemplo, compras que hizo la cuenta como compradora): ML responde
    // 403 o 404. No es una falla del bot, se ignoran.
    try { return await revisar(env, m[1], false, false); }
    catch (e) { if (/ML (403|404)\b/.test(String(e.message || e))) return { omitida: 'no es una venta de esta cuenta' }; throw e; }
  }

  async function handle(req, env, url) {
    const json = o => new Response(JSON.stringify(o, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    try {
      if (url.pathname === '/mensajes/probar') {
        const pack = url.searchParams.get('pack');
        return json(pack ? await revisar(env, pack.replace(/\D/g, ''), true, true) : await tick(env, true));
      }
      if (url.pathname === '/mensajes/revisar') return json(await tick(env, false));
      return json({ error: 'usá /mensajes/probar o /mensajes/revisar' });
    } catch (e) { return json({ error: String(e.message || e).slice(0, 500) }); }
  }
  return { tick, handle, onNotification };
}
