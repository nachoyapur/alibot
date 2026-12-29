// carritos.js: recordatorio de carrito abandonado por WhatsApp (Tiendanube minorista), pedido de Tobias el 2/12/2026.
//
// Cada 30 minutos (cron de alertas) revisa los carritos abandonados de Tiendanube (GET /checkouts) y, a los que
// tienen entre CARRITOS_DESDE_H y CARRITOS_HASTA_H horas sin movimiento, les manda UNA plantilla de WhatsApp
// (WhatsApp Cloud API, el mismo número de Lali). Reglas:
//   - un solo mensaje por carrito y como mucho uno por teléfono cada CARRITOS_DIAS_ENTRE días;
//   - no escribe si esa persona (mail o teléfono) ya compró después;
//   - saltea carritos marcados como bot, sin productos o sin teléfono válido;
//   - como mucho CARRITOS_MAX envíos por corrida y CARRITOS_MAX_DIA por día;
//   - entre un mensaje y otro espera entre CARRITOS_PAUSA_MIN y CARRITOS_PAUSA_MAX segundos (al azar);
//   - solo manda entre CARRITOS_HORA_DESDE y CARRITOS_HORA_HASTA (hora de Buenos Aires).
// CARRITOS_MODE: "off" no hace nada; "simular" arma la lista y avisa por Telegram sin mandar nada; "on" manda.
// Secretos: WA_TOKEN (token permanente de la app de Meta) y WA_PHONE_ID (id del número en WhatsApp Cloud API).
// Plantilla: CARRITOS_PLANTILLA (nombre) e idioma CARRITOS_IDIOMA (ej. es_AR). Cuerpo con 3 variables:
//   {{1}} = nombre, {{2}} = productos del carrito (separados por coma), {{3}} = link para retomar la compra.
// Página (con ?key=): /carritos (estado, últimos casos y botón para revisar ahora).

const KV_ULTIMA = 'carritos_ultima';
const KV_PAUSA = 'carritos_pausa';
const H = 3600e3;

export function makeCarritos(d) {
  const { tnFetch, sendTelegram } = d;
  const cfg = env => ({
    modo: String(env.CARRITOS_MODE || 'off').trim(),
    desde: Number(env.CARRITOS_DESDE_H || 2),
    hasta: Number(env.CARRITOS_HASTA_H || 24),
    max: Number(env.CARRITOS_MAX || 10),
    maxDia: Number(env.CARRITOS_MAX_DIA || 100),
    pausaMin: Number(env.CARRITOS_PAUSA_MIN || 5),
    pausaMax: Number(env.CARRITOS_PAUSA_MAX || 12),
    horaDesde: Number(env.CARRITOS_HORA_DESDE || 9),
    horaHasta: Number(env.CARRITOS_HORA_HASTA || 21),
    minEntre: Number(env.CARRITOS_MIN_ENTRE || 10),
    diasEntre: Number(env.CARRITOS_DIAS_ENTRE || 2),
    manana: Number(env.CARRITOS_MANANA_H || 3),
    plantilla: String(env.CARRITOS_PLANTILLA || 'carrito_abandonado').trim(),
    idioma: String(env.CARRITOS_IDIOMA || 'es_AR').trim(),
    api: String(env.WA_API_VERSION || 'v21.0').trim(),
  });
  // Avisos al grupo de Telegram de carritos (CARRITOS_CHAT_ID); si no está, van al chat de siempre.
  const avisar = (env, t) => sendTelegram(env, t, {}, String(env.CARRITOS_CHAT_ID || '').trim() || null);
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Teléfono de Argentina al formato que pide WhatsApp: 549 + código de área + número (13 dígitos).
  function telWA(t) {
    let x = String(t || '').replace(/\D/g, '');
    if (!x) return null;
    if (x.startsWith('00')) x = x.slice(2);
    if (x.startsWith('549')) x = x.slice(3);
    else if (x.startsWith('54')) x = x.slice(2);
    if (x.startsWith('0')) x = x.slice(1);
    // Queda código de área + número; si trae el 15 después del código de área (12 dígitos), se saca.
    if (x.length === 12) {
      for (const a of [2, 3, 4]) if (x.slice(a, a + 2) === '15') { x = x.slice(0, a) + x.slice(a + 2); break; }
    }
    if (x.startsWith('15')) return null; // sin código de área
    return /^\d{10}$/.test(x) ? '549' + x : null;
  }
  const primerNombre = n => (String(n || '').trim().split(/\s+/)[0] || '').replace(/^./, c => c.toUpperCase()).slice(0, 30) || 'hola';

  // Lista de productos para la plantilla: nombres separados por coma, sin saltos de línea y cortada a ~180 caracteres.
  function listaProductos(prods) {
    const n = [...new Set((prods || []).map(p => String(p.name || '').replace(/\s+/g, ' ').replace(/\s*\(.*?\)\s*$/, '').trim()).filter(Boolean))];
    let out = '';
    for (let i = 0; i < n.length; i++) {
      const sig = out ? out + ', ' + n[i] : n[i];
      if (sig.length > 180) { out += ` y ${n.length - i} más`; break; }
      out = sig;
    }
    return out || 'tus productos';
  }

  // Token e id del número sin espacios, saltos de línea ni comillas (pasa al pegarlos en la Terminal).
  const limpio = v => String(v ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  const tokenWA = env => limpio(env.WA_TOKEN);
  const idWA = env => limpio(env.WA_PHONE_ID);

  async function enviarWA(env, c, to, nombre, productos, link) {
    const url = `https://graph.facebook.com/${c.api}/${idWA(env)}/messages`;
    const body = { messaging_product: 'whatsapp', to, type: 'template',
      template: { name: c.plantilla, language: { code: c.idioma }, components: [{ type: 'body', parameters: [{ type: 'text', text: nombre }, { type: 'text', text: productos }, { type: 'text', text: link }] }] } };
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${tokenWA(env)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const t = await r.text();
    if (!r.ok) {
      let code = null; try { code = JSON.parse(t).error.code; } catch {}
      const e = new Error(`WhatsApp ${r.status} (${code}): ${t.slice(0, 250)}`); e.code = code; e.status = r.status; throw e;
    }
    return t;
  }

  // ---------- Resultados (2/12/2026, pedido de Tobias): ¿cuántos compraron después del recordatorio? ----------
  // Cada envío queda en KV "carritoenv:<id del carrito>" (35 días) con los datos en la metadata, así se listan
  // sin leer uno por uno. Cuenta como recuperado si esa persona (mismo mail o teléfono) hizo un pedido no cancelado
  // en Tiendanube después del recordatorio y dentro de las HORAS_COMPRA horas siguientes.
  const HORAS_COMPRA = 72;   // pedido de Tobias: cuenta la compra hasta 72 h después del mensaje
  async function registrarEnvio(env, k, tel, mail, t, soloSiFalta = false) {
    const key = `carritoenv:${k.id}`;
    if (soloSiFalta && (await env.KV.get(key)) !== null) return;
    const meta = { tel, mail, nombre: primerNombre(k.contact_name || k.billing_name), total: Number(k.total) || 0, t };
    await env.KV.put(key, '1', { expirationTtl: 35 * 86400, metadata: meta });
  }

  async function resultados(env, dias = 7) {
    const ahora = Date.now(), desde = ahora - dias * 86400e3;
    const envios = [];
    let cursor;
    do {
      const r = await env.KV.list({ prefix: 'carritoenv:', cursor });
      for (const x of r.keys) if (x.metadata && x.metadata.t >= desde) envios.push({ id: x.name.slice(11), ...x.metadata });
      cursor = r.list_complete ? null : r.cursor;
    } while (cursor);
    if (!envios.length) return { dias, enviados: 0, compraron: 0, tasa: 0, recuperado: 0, enviadoTotal: 0, lista: [] };
    const minT = Math.min(...envios.map(e => e.t));
    const pedidos = [];
    for (let p = 1; p <= 10; p++) {
      const o = await tnFetch(env, 'GET', `/orders?per_page=200&page=${p}&created_at_min=${encodeURIComponent(new Date(minT).toISOString())}&fields=id,number,total,created_at,status,contact_email,contact_phone,customer`);
      if (!Array.isArray(o) || !o.length) break;
      for (const x of o) {
        if (x.status === 'cancelled') continue;
        pedidos.push({ numero: x.number, total: Number(x.total) || 0, t: Date.parse(x.created_at),
          mail: String(x.contact_email || '').toLowerCase(), tel: telWA(x.contact_phone || (x.customer && x.customer.phone)) });
      }
      if (o.length < 200) break;
    }
    const lista = envios.sort((a, b) => b.t - a.t).map(e => {
      const p = pedidos.filter(x => x.t >= e.t && x.t <= e.t + HORAS_COMPRA * H && ((e.mail && x.mail === e.mail) || (e.tel && x.tel === e.tel)))
        .sort((a, b) => a.t - b.t)[0];
      return { ...e, compro: !!p, pedido: p ? p.numero : null, totalPedido: p ? p.total : 0, horasHastaCompra: p ? Math.round((p.t - e.t) / H * 10) / 10 : null };
    });
    const ok = lista.filter(e => e.compro);
    return { dias, enviados: lista.length, compraron: ok.length, tasa: Math.round(ok.length / lista.length * 1000) / 10,
      recuperado: ok.reduce((a, e) => a + e.totalPedido, 0), enviadoTotal: lista.reduce((a, e) => a + e.total, 0), lista: lista.slice(0, 200) };
  }

  // ¿El cliente habló con nosotros (Lali o el equipo) en las últimas 24 h? Ahí no se le manda el recordatorio
  // (pedido de Tobias, 28/12/26: le llegó a uno que ya estaba hablando con el equipo). Si no se puede saber, se manda.
  async function chatActivo(env, to) {
    if (!env.CARRITOS_BAJA_KEY) return false;
    const base = String(env.LALI_URL || 'https://bot-whatsapp-pf-production.up.railway.app').replace(/\/$/, '');
    try {
      const r = await fetch(`${base}/api/chat-activo`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clave': String(env.CARRITOS_BAJA_KEY).trim() }, body: JSON.stringify({ tel: to }), signal: AbortSignal.timeout(8000) });
      if (!r.ok) return false;
      return Boolean((await r.json()).activo);
    } catch (e) { console.log('[carritos] no se pudo consultar a Lali si hay chat activo:', e.message); return false; }
  }

  // Le avisa a Lali (bot de WhatsApp) cada recordatorio que salió, así aparece en su panel con los tildes
  // y el bot sabe de qué le hablan si el cliente contesta. Si falla no corta nada: el mensaje ya salió.
  async function alPanel(env, to, nombre, productos, link, resp) {
    if (!env.CARRITOS_BAJA_KEY) return 'sin clave';
    let wamid = null; try { wamid = JSON.parse(resp).messages[0].id; } catch {}
    // Mismo texto que la plantilla aprobada (carrito_abandonado), así en el panel se ve lo que le llegó al cliente.
    const texto = `Hola ${nombre || ''} 😊\n\nVimos que dejaste algunos productos en tu carrito de Planeta Fiesta y te los guardamos para que puedas retomar la compra cuando quieras 💕\n\n📦 ${productos}\n\n👉 Terminá tu compra acá: ${link}\n\nSi tenés alguna duda, respondé este mensaje y te ayudamos 🎉\n\nRespondé BAJA si no querés recibir estos mensajes`;
    const base = String(env.LALI_URL || 'https://bot-whatsapp-pf-production.up.railway.app').replace(/\/$/, '');
    try {
      const r = await fetch(`${base}/api/carrito-enviado`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clave': String(env.CARRITOS_BAJA_KEY).trim() }, body: JSON.stringify({ tel: to, texto, wamid }), signal: AbortSignal.timeout(8000) });
      if (!r.ok) console.log('[carritos] el panel de Lali respondió', r.status);
      return r.ok ? 'OK' : 'error ' + r.status;
    } catch (e) { console.log('[carritos] no se pudo avisar al panel de Lali:', e.message); return 'error: ' + String(e.message || e).slice(0, 60); }
  }

  // Calidad del número: si no está en verde (GREEN) no se manda nada.
  async function calidad(env, c) {
    const r = await fetch(`https://graph.facebook.com/${c.api}/${idWA(env)}?fields=quality_rating,messaging_limit_tier,display_phone_number`, { headers: { Authorization: `Bearer ${tokenWA(env)}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('no pude leer la calidad del número: ' + JSON.stringify(j).slice(0, 200));
    return j;
  }

  // Pausa automática: queda guardada hasta que se reanude a mano desde la página.
  async function pausar(env, motivo) {
    await env.KV.put(KV_PAUSA, JSON.stringify({ motivo, fecha: new Date().toISOString() }));
    try { await avisar(env, `⛔ <b>Carritos por WhatsApp PAUSADO</b>\n${esc(motivo)}\nSe reanuda desde la página /carritos.`); } catch {}
  }

  async function tickInterno(env, forzarModo = null) {
    const c = cfg(env);
    const modo = forzarModo || c.modo;
    if (modo === 'off') return { nada: true, modo };
    // Pausas por la falsa alarma de calidad UNKNOWN/NA (3/12/26): se levantan solas en cualquier revisión.
    { const pv = await env.KV.get(KV_PAUSA); if (pv && /UNKNOWN|\bNA\b/.test(pv)) await env.KV.delete(KV_PAUSA); }
    if (modo === 'on' && (!env.WA_TOKEN || !env.WA_PHONE_ID)) return { error: 'faltan los secretos WA_TOKEN y WA_PHONE_ID' };
    const ahora = Date.now();
    // Horario permitido y tope diario (hora de Buenos Aires, UTC-3)
    const ba = new Date(ahora - 3 * H);
    const horaBA = ba.getUTCHours(), diaBA = ba.toISOString().slice(0, 10);
    const fueraDeHora = horaBA < c.horaDesde || horaBA >= c.horaHasta;
    if (modo === 'on' && fueraDeHora) return { modo, nada: true, motivo: `fuera de horario (${horaBA} h; manda de ${c.horaDesde} a ${c.horaHasta})` };
    const kDia = `carritos_dia:${diaBA}`;
    let enviadosHoy = Number((await env.KV.get(kDia)) || 0);
    // Espacio mínimo entre un mensaje y el siguiente, aunque sean de corridas distintas.
    const ultimoEnvio = Number((await env.KV.get('carritos_ultimo_envio')) || 0);
    if (modo === 'on' && ahora - ultimoEnvio < c.minEntre * 60e3 - 30e3) return { modo, nada: true, motivo: `el último mensaje salió hace menos de ${c.minEntre} min` };
    if (modo === 'on' && enviadosHoy >= c.maxDia) return { modo, nada: true, motivo: `ya se mandaron ${enviadosHoy} hoy (tope ${c.maxDia})` };
    if (modo === 'on') {
      const pz = await env.KV.get(KV_PAUSA);
      if (pz) return { modo, nada: true, motivo: 'pausado: ' + (JSON.parse(pz).motivo || '') };
      try {
        const q = await calidad(env, c);
        // Solo frena del todo si Meta dice amarilla o roja. Otros valores (UNKNOWN, NA: Meta todavía no la calculó,
        // pasa a veces por un rato) no pausan: se saltea esta vuelta y se prueba en la próxima (3/12/26, falsa alarma).
        const qr = String(q.quality_rating || '').toUpperCase();
        if (['YELLOW', 'RED', 'FLAGGED'].includes(qr)) { await pausar(env, `la calidad del número bajó a ${qr === 'YELLOW' ? 'amarilla' : 'roja'} (${qr})`); return { modo, nada: true, motivo: 'calidad ' + qr }; }
        if (qr && qr !== 'GREEN') return { modo, nada: true, motivo: `Meta todavía no informa la calidad (${qr}); se prueba en la próxima vuelta` };
      } catch (e) { return { modo, error: String(e.message || e) }; }
    }
    const pausa = () => new Promise(r => setTimeout(r, 1000 * (c.pausaMin + Math.random() * Math.max(0, c.pausaMax - c.pausaMin))));
    // Hasta cuándo se puede mandar un carrito. Normal: entre DESDE y HASTA horas después de abandonarlo.
    // Si ese rango cae (aunque sea en parte) fuera de horario, el carrito pasa a la mañana siguiente:
    // se manda desde que abre (HORA_DESDE) y hasta CARRITOS_MANANA_H horas después.
    const hBA = ms => new Date(ms - 3 * H).getUTCHours();
    const abierto = ms => { const h = hBA(ms); return h >= c.horaDesde && h < c.horaHasta; };
    const vence = (t) => {
      const ini = t + c.desde * H, fin = t + c.hasta * H;
      if (abierto(ini) && abierto(fin)) return fin;
      // próxima apertura después de "ini"
      let x = ini; for (let i = 0; i < 48 && abierto(x); i++) x += H / 2;   // si ini está abierto, avanzar hasta el cierre
      for (let i = 0; i < 96 && !abierto(x); i++) x += 15 * 60e3;           // y después hasta la apertura
      return Math.max(fin, x + c.manana * H);
    };
    const desdeISO = new Date(ahora - Math.max(c.hasta, 18) * H - 2 * H).toISOString();
    // Carritos de la ventana (hasta 3 páginas de 200)
    const carritos = [];
    for (let p = 1; p <= 3; p++) {
      const l = await tnFetch(env, 'GET', `/checkouts?per_page=200&page=${p}&updated_at_min=${encodeURIComponent(desdeISO)}`);
      if (!Array.isArray(l) || !l.length) break;
      carritos.push(...l);
      if (l.length < 200) break;
    }
    // Compras hechas en la ventana: si la persona compró, no se le escribe
    const compraron = new Set();
    for (let p = 1; p <= 2; p++) {
      const o = await tnFetch(env, 'GET', `/orders?per_page=200&page=${p}&created_at_min=${encodeURIComponent(desdeISO)}&fields=id,contact_email,contact_phone,customer`);
      if (!Array.isArray(o) || !o.length) break;
      for (const x of o) {
        if (x.contact_email) compraron.add(String(x.contact_email).toLowerCase());
        const tw = telWA(x.contact_phone || (x.customer && x.customer.phone)); if (tw) compraron.add(tw);
      }
      if (o.length < 200) break;
    }
    const filas = []; let enviados = 0, intentos = 0;
    // Primero los más viejos: son los que antes se quedan sin tiempo.
    carritos.sort((a, b) => Date.parse(a.updated_at || a.created_at) - Date.parse(b.updated_at || b.created_at));
    for (const k of carritos) {
      const t = Date.parse(k.updated_at || k.created_at);
      const horas = (ahora - t) / H;
      if (k.completed_at || horas < c.desde) continue;
      // Si se pasó de la ventana pero quedó en cola esperando turno (un mensaje cada 10 min), tiene 1 h más
      // para que no se pierda cuando hay muchos carritos juntos (pedido de Tobias, 3/12/26).
      if (ahora > vence(t) && !(ahora <= vence(t) + H && (await env.KV.get(`carritocola:${k.id}`)))) continue;
      const f = { id: k.id, nombre: primerNombre(k.contact_name || k.billing_name), total: Number(k.total) || 0, horas: Math.round(horas * 10) / 10, productos: listaProductos(k.products) };
      const to = telWA(k.contact_phone || k.billing_phone || k.shipping_phone);
      const mail = String(k.contact_email || '').toLowerCase();
      const yaVisto = await env.KV.get(`carrito:${k.id}`);
      if (yaVisto) {                                                 // ya se procesó
        // Recordatorios mandados antes de que existiera el registro de resultados: se suman con la hora aproximada.
        if (modo === 'on' && /^enviado/.test(yaVisto) && to) await registrarEnvio(env, k, to, mail, t + (c.desde + 0.5) * H, true);
        continue;
      }
      if (k.checkout_bot_suspect) f.estado = 'saltado: posible bot';
      else if (!(k.products || []).length) f.estado = 'saltado: sin productos';
      else if (!to) f.estado = 'saltado: teléfono no válido';
      else if (compraron.has(mail) || compraron.has(to)) f.estado = 'saltado: ya compró';
      else if (await env.KV.get(`carritobaja:${to}`)) f.estado = 'saltado: pidió la baja';
      else if (await env.KV.get(`carritotel:${to}`)) f.estado = `saltado: ya le escribimos en los últimos ${c.diasEntre} días`;
      else if (modo === 'on' && await chatActivo(env, to)) f.estado = 'saltado: está hablando con nosotros (chat de las últimas 24 h)';
      else if (intentos >= c.max || (modo === 'on' && enviadosHoy >= c.maxDia)) { f.estado = 'queda para la próxima corrida'; if (modo === 'on') await env.KV.put(`carritocola:${k.id}`, '1', { expirationTtl: 6 * 3600 }); filas.push(f); continue; }
      else if (modo === 'simular') { f.estado = 'se mandaría'; enviados++; intentos++; }
      else {
        if (intentos > 0) await pausa(); // espacio entre mensajes
        intentos++;
        try { const prods = listaProductos(k.products); const resp = await enviarWA(env, c, to, f.nombre, prods, k.abandoned_checkout_url); f.estado = 'enviado'; await registrarEnvio(env, k, to, mail, Date.now()); f.estado += ' · panel ' + await alPanel(env, to, f.nombre, prods, k.abandoned_checkout_url, resp); enviados++; enviadosHoy++; await env.KV.put(kDia, String(enviadosHoy), { expirationTtl: 3 * 86400 }); await env.KV.put('carritos_ultimo_envio', String(Date.now()), { expirationTtl: 86400 }); await env.KV.put(`carritotel:${to}`, '1', { expirationTtl: Math.max(1, c.diasEntre) * 86400 }); }
        catch (e) {
          f.estado = 'error: ' + String(e.message || e).slice(0, 200);
          const code = Number(e.code);
          if (code === 131050) { f.estado = 'saltado: no quiere recibir ofertas (lo marcó en WhatsApp)'; await env.KV.put(`carritobaja:${to}`, 'whatsapp'); }
          else if (code === 131049) f.estado = 'no entregado: Meta lo frenó para cuidar al usuario (no se reintenta)';
          else if ([131048, 130429, 131056, 368, 190, 10, 200].includes(code) || e.status === 401 || e.status === 403) {
            await pausar(env, `WhatsApp devolvió el error ${code || e.status}: ${String(e.message).slice(0, 160)}`);
            filas.push(f); break;
          }
        }
      }
      // En "on" se marca el carrito como procesado (enviado o saltado) para no repetir; en simulación no.
      if (modo === 'on') await env.KV.put(`carrito:${k.id}`, f.estado, { expirationTtl: 30 * 86400 });
      filas.push(f);
    }
    const res = { modo, fecha: new Date().toISOString(), revisados: carritos.length, en_ventana: filas.length, enviados, filas: filas.slice(0, 100) };
    await env.KV.put(KV_ULTIMA, JSON.stringify(res));
    // Ya no se avisa en Telegram cada carrito enviado (pedido de Tobias, 16/12/2026): solo el resumen diario de
    // resultados, el estado del número de WhatsApp y el aviso si los envíos se pausan. El detalle queda en /carritos.
    return res;
  }

  // Envoltorio de cada vuelta (2/12/2026): antes, si la vuelta automática se cortaba al principio (envío apagado,
  // faltan los secretos, error con WhatsApp) no quedaba rastro y parecía que "no hacía nada". Ahora guarda cómo
  // terminó la última vuelta automática (se ve en /carritos) y avisa por Telegram los errores, una vez por error.
  // Reporte de la calidad del número por Telegram dos veces por día (10 y 18 h de Buenos Aires), pedido de
  // Tobias el 2/12/2026, así no tiene que entrar a WhatsApp Manager. Corre en la primera vuelta de esa hora.
  async function reporteCalidad(env) {
    if (!env.WA_TOKEN || !env.WA_PHONE_ID) return;
    const ba = new Date(Date.now() - 3 * H), hora = ba.getUTCHours();
    if (hora !== 10 && hora !== 18) return;
    const k = `carritos_calidad:${ba.toISOString().slice(0, 10)}:${hora}`;
    if (await env.KV.get(k)) return;
    await env.KV.put(k, '1', { expirationTtl: 2 * 86400 });
    let txt;
    try {
      const q = await calidad(env, cfg(env));
      const color = { GREEN: '🟢 verde (todo bien)', YELLOW: '🟡 amarilla (cuidado: se frenaron los envíos)', RED: '🔴 roja (se frenaron los envíos)' }[q.quality_rating] || (q.quality_rating || 'sin dato');
      const hoy = Number((await env.KV.get(`carritos_dia:${ba.toISOString().slice(0, 10)}`)) || 0);
      const pz = await env.KV.get(KV_PAUSA);
      txt = `📊 <b>Calidad del número de WhatsApp</b>: ${color}\nLímite: ${esc(q.messaging_limit_tier || 'sin dato')} · recordatorios hoy: ${hoy}${pz ? '\n⏸ Envíos PAUSADOS: ' + esc(JSON.parse(pz).motivo || '') : ''}`;
    } catch (e) { txt = '📊 No pude leer la calidad del número: ' + esc(String(e.message || e)).slice(0, 300); }
    try { await avisar(env, txt); } catch {}
  }

  // Resultados por Telegram todos los días a las 8 (hora de Buenos Aires; antes 12, cambio de Tobias 3/12/26): último día y últimos 7 días.
  async function reporteResultados(env) {
    const ba = new Date(Date.now() - 3 * H);
    if (ba.getUTCHours() !== 8) return;
    const k = `carritos_resultados:${ba.toISOString().slice(0, 10)}`;
    if (await env.KV.get(k)) return;
    await env.KV.put(k, '1', { expirationTtl: 2 * 86400 });
    const $ = n => '$' + Math.round(n).toLocaleString('es-AR');
    let txt;
    try {
      const d = await resultados(env, 1), s7 = await resultados(env, 7);
      const quien = d.lista.filter(e => e.compro).map(e => `• ${esc(e.nombre)} · pedido #${e.pedido} · ${$(e.totalPedido)} · a las ${e.horasHastaCompra} h`);
      txt = [`🛒 <b>Resultados de los recordatorios de carrito</b>`,
        `Ayer (últimas 24 h): ${d.enviados} enviados · compraron ${d.compraron} (${d.tasa}%) · ${$(d.recuperado)}`,
        ...quien.slice(0, 15),
        `Últimos 7 días: ${s7.enviados} enviados · compraron ${s7.compraron} (${s7.tasa}%) · ${$(s7.recuperado)}`,
        `<i>Cuenta como compra un pedido del mismo mail o teléfono hasta 72 h después del mensaje (los de ayer todavía pueden comprar).</i>`].join('\n');
    } catch (e) { txt = '🛒 No pude calcular los resultados de carritos: ' + esc(String(e.message || e)).slice(0, 300); }
    try { await avisar(env, txt); } catch {}
  }

  async function tick(env, forzarModo = null) {
    if (!forzarModo) { try { await reporteCalidad(env); } catch {} try { await reporteResultados(env); } catch {} }
    let r;
    try { r = await tickInterno(env, forzarModo); } catch (e) { r = { error: String(e.message || e) }; }
    if (!forzarModo) {
      const vuelta = { fecha: new Date().toISOString(), modo: r.modo || cfg(env).modo, error: r.error || null,
        motivo: r.motivo || (r.nada ? 'envío apagado (CARRITOS_MODE = off)' : null), enviados: r.enviados ?? null };
      try { await env.KV.put('carritos_vuelta', JSON.stringify(vuelta), { expirationTtl: 7 * 86400 }); } catch {}
      if (r.error && (await env.KV.get('carritos_ult_error')) !== r.error) {
        try { await env.KV.put('carritos_ult_error', r.error, { expirationTtl: 86400 }); await avisar(env, '⚠️ Carritos: no se pudo mandar. ' + esc(r.error).slice(0, 500)); } catch {}
      }
    }
    return r;
  }

  async function estado(env) {
    let u = null; try { u = JSON.parse((await env.KV.get(KV_ULTIMA)) || 'null'); } catch {}
    let pz = null; try { pz = JSON.parse((await env.KV.get(KV_PAUSA)) || 'null'); } catch {}
    let v = null; try { v = JSON.parse((await env.KV.get('carritos_vuelta')) || 'null'); } catch {}
    // Calidad real del número según Meta, para mostrarla en la página (pedido de Tobias 3/12/26).
    let q = null;
    if (env.WA_TOKEN && env.WA_PHONE_ID) { try { const r = await calidad(env, cfg(env)); q = { rating: r.quality_rating || null, limite: r.messaging_limit_tier || null }; } catch (e) { q = { error: String(e.message || e).slice(0, 200) }; } }
    return { ...(u || {}), pausa: pz, vuelta: v, calidad: q };
  }
  async function baja(env, tel) { const to = telWA(tel); if (!to) return { error: 'teléfono no válido' }; await env.KV.put(`carritobaja:${to}`, 'manual'); return { ok: true, tel: to }; }
  async function quitarBaja(env, tel) { const to = telWA(tel); if (!to) return { error: 'teléfono no válido' }; await env.KV.delete(`carritobaja:${to}`); await env.KV.delete(`carritotel:${to}`); return { ok: true, tel: to }; }
  async function reanudar(env) { await env.KV.delete(KV_PAUSA); return { ok: true }; }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Carritos abandonados</title><style>body{font:15px system-ui;margin:16px;max-width:900px}button{font:inherit;padding:8px 14px;margin:6px 8px 6px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px}</style>
<h2>Carritos abandonados por WhatsApp</h2><p id="m">Cargando...</p>
<button onclick="go('simular')">🔍 Revisar (no manda nada)</button><button onclick="if(confirm('¿Mandar los WhatsApp de verdad?'))go('on')">📤 Mandar ahora</button>
<h3>Resultados</h3><p><button onclick="res(1)">Último día</button><button onclick="res(7)">Últimos 7 días</button><button onclick="res(30)">Últimos 30 días</button></p><p id="rs">Tocá un botón para ver cuántos compraron después del recordatorio.</p><table id="rt" style="display:none"><thead><tr><th>Enviado</th><th>Nombre</th><th>Carrito</th><th>¿Compró?</th><th>Pedido</th><th>Total pedido</th><th>Horas hasta comprar</th></tr></thead><tbody></tbody></table><h3>Última revisión</h3><p id="ca" style="font-weight:600">Calidad del número: consultando a Meta...</p><p id="vu" style="color:#555"></p><p id="pz" style="color:#b00;font-weight:600"></p><button id="rb" style="display:none" onclick="post('/carritos/reanudar').then(()=>location.reload())">Reanudar envíos</button>
<p>Dar de baja un número (no le escribe nunca más): <input id="tb" placeholder="11 2345 6789"> <button onclick="post('/carritos/baja','&tel='+encodeURIComponent(document.getElementById('tb').value)).then(r=>alert(r.ok?'Listo: '+r.tel:r.error))">Dar de baja</button> <button onclick="post('/carritos/quitar-baja','&tel='+encodeURIComponent(document.getElementById('tb').value)).then(r=>alert(r.ok?'Vuelve a recibir: '+r.tel:r.error))">Quitar la baja</button></p>
<table><thead><tr><th>Carrito</th><th>Nombre</th><th>Total</th><th>Horas</th><th>Productos</th><th>Estado</th></tr></thead><tbody id="t"></tbody></table>
<script>const key=${JSON.stringify(key || '')};const K='key='+encodeURIComponent(key);
async function post(u,x=''){return (await fetch(u+'?'+K+x,{method:'POST'})).json()}
function pintaCalidad(d){const el=document.getElementById('ca');const q=d&&d.calidad;if(!q){el.textContent='Calidad del número: no se pudo consultar (faltan los datos del número)';return}if(q.error){el.textContent='Calidad del número: no se pudo consultar a Meta ('+q.error+')';return}const t={GREEN:'🟢 verde (todo bien)',YELLOW:'🟡 amarilla (cuidado)',RED:'🔴 roja'}[q.rating]||('⚪ '+(q.rating||'sin dato')+' (Meta todavía no la informa)');el.textContent='Calidad del número según Meta: '+t+(q.limite?' · límite: '+q.limite:'')}
function estadoPausa(d){pintaCalidad(d);const pz=document.getElementById('pz'),rb=document.getElementById('rb');if(d&&d.pausa){pz.textContent='PAUSADO: '+d.pausa.motivo;rb.style.display='inline-block'}else{pz.textContent='';rb.style.display='none'}}
function pinta(d){if(d&&d.vuelta){const v=d.vuelta;document.getElementById('vu').textContent='Última vuelta automática: '+new Date(v.fecha).toLocaleString('es-AR',{hour12:false})+' · '+(v.error?'ERROR: '+v.error:v.motivo?v.motivo:'enviados: '+v.enviados)}if(d&&d.pausa){document.getElementById('pz').textContent='PAUSADO: '+d.pausa.motivo;document.getElementById('rb').style.display='inline-block'}const m=document.getElementById('m');if(!d||!d.modo){m.textContent='Todavía no corrió.';return}if(d.error){m.textContent='Error: '+d.error;return}if(!d.fecha){m.textContent='Modo '+d.modo+' · no se mandó nada'+(d.motivo?': '+d.motivo:'');return}
m.textContent='Modo '+d.modo+' · '+new Date(d.fecha).toLocaleString('es-AR',{hour12:false})+' · carritos revisados: '+d.revisados+' · en la ventana: '+d.en_ventana+' · '+(d.modo==='on'?'enviados':'se mandarían')+': '+d.enviados;
document.getElementById('t').innerHTML=(d.filas||[]).map(f=>'<tr><td>'+f.id+'</td><td>'+f.nombre+'</td><td>$'+Math.round(f.total).toLocaleString('es-AR')+'</td><td>'+f.horas+'</td><td>'+(f.productos||'')+'</td><td>'+f.estado+'</td></tr>').join('')}
const $$=n=>'$'+Math.round(n).toLocaleString('es-AR');
async function res(d){document.getElementById('rs').textContent='Calculando...';const r=await (await fetch('/carritos/resultados?'+K+'&dias='+d)).json();if(r.error){document.getElementById('rs').textContent='Error: '+r.error;return}
document.getElementById('rs').innerHTML='<b>'+r.enviados+'</b> recordatorios · <b>'+r.compraron+'</b> compraron (<b>'+r.tasa+'%</b>) · <b>'+$$(r.recuperado)+'</b> en pedidos · carritos recordados: '+$$(r.enviadoTotal)+'<br><small>Cuenta como compra un pedido no cancelado del mismo mail o teléfono hasta 72 h después del recordatorio.</small>';
const t=document.getElementById('rt');t.style.display='';t.querySelector('tbody').innerHTML=r.lista.map(e=>'<tr><td>'+new Date(e.t).toLocaleString('es-AR',{hour12:false})+'</td><td>'+(e.nombre||'')+'</td><td>'+$$(e.total)+'</td><td>'+(e.compro?'✅ Sí':'—')+'</td><td>'+(e.pedido?'#'+e.pedido:'')+'</td><td>'+(e.compro?$$(e.totalPedido):'')+'</td><td>'+(e.horasHastaCompra??'')+'</td></tr>').join('')}
async function go(modo){document.getElementById('m').textContent='Revisando...';pinta(await (await fetch('/carritos/correr?'+K+'&modo='+modo,{method:'POST'})).json());estadoPausa(await (await fetch('/carritos/estado?'+K)).json())}
fetch('/carritos/estado?'+K).then(r=>r.json()).then(d=>{pinta(d);pintaCalidad(d)});</script>`;
  }
  return { tick, estado, page, telWA, listaProductos, baja, quitarBaja, reanudar, avisar, resultados, calidadWA: env => calidad(env, cfg(env)) };
}
