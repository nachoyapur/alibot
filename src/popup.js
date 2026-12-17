// Pop-up de newsletter propio de la tienda minorista (13/11/2026).
// Reemplaza al formulario de Perfit / Marketing Nube, que obliga a doble confirmación.
//
// Rutas:
//   GET  /popup.js                 -> el script del pop-up (se carga en la tienda desde Google Tag Manager)
//   GET  /popup/fondo.jpg          -> la imagen de fondo
//   POST /popup/suscribir          -> recibe el email y lo carga en la lista de Perfit (sin confirmación)
//   GET  /popup/estado?key=        -> chequea la API key de Perfit, la lista y los últimos errores
//
// Configuración (wrangler.toml, [vars]):
//   POPUP_MODE      "on" muestra el pop-up, "off" no lo muestra
//   POPUP_CUPON     código del cupón de Tiendanube que se muestra al suscribirse (vacío = no se muestra el pop-up)
//   POPUP_TITULO    título grande (ej. "$4.000 OFF en tu compra")
//   POPUP_CONDICION condición del cupón (ej. "Válido en compras desde $39.999.")
//   PERFIT_CUENTA   nombre de la cuenta de Perfit (planetafiesta2)
//   PERFIT_LISTA    nombre exacto de la lista de Perfit
//   FINDE_MODE      "on" activa el pop-up del domingo (solo domingos, hora de Buenos Aires)
//   FINDE_CUPON     código del cupón del finde (vacío = el finde sale el pop-up de siempre)
//   FINDE_TITULO    título del finde (ej. "$5.000 OFF en tu compra")
//   FINDE_CONDICION condición del cupón del finde
//   FINDE_LISTA     lista de Perfit para el finde (vacío = la misma PERFIT_LISTA)
// Secreto: PERFIT_API_KEY (npx wrangler secret put PERFIT_API_KEY)

import { FONDO_JPG } from './popup_fondo.js';

const ORIGENES = ['https://www.planetafiesta.com.ar', 'https://planetafiesta.com.ar'];
const PERFIT = 'https://api.myperfit.com/v2';

export function makePopup() {
  async function handle(req, env, url) {
    const path = url.pathname;
    if (path === '/popup.js') return script(env, url);
    if (path === '/popup/fondo.jpg') return fondo();
    if (path === '/popup/suscribir') return suscribir(req, env);
    // Cupón que muestra hoy el pop-up, para el bot de WhatsApp (Lali). Es público: lo ve cualquiera en la tienda.
    if (path === '/popup/hoy') {
      const of = oferta(env);
      const datos = activo(env) ? { activo: true, cupon: of.cupon, titulo: of.titulo, condicion: of.condicion, vence: of.cdt || '' } : { activo: false };
      return new Response(JSON.stringify(datos), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
    }
    if (path === '/popup/estado') {
      const k = url.searchParams.get('key');
      if (!((env.ADMIN_KEY && k === env.ADMIN_KEY) || (env.HERMANO_KEY && k === env.HERMANO_KEY))) return new Response('no autorizado', { status: 401 });
      return estado(env);
    }
    return new Response('no encontrado', { status: 404 });
  }

  function cors(req) {
    const o = req.headers.get('Origin') || '';
    return {
      'Access-Control-Allow-Origin': ORIGENES.includes(o) ? o : ORIGENES[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
  }

  function fondo() {
    const bin = Uint8Array.from(atob(FONDO_JPG), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
  }

  // Oferta vigente según el día en Buenos Aires: los domingos va la del finde
  // (si FINDE_CUPON está cargado), el resto de la semana la de siempre.
  function oferta(env, ahora = Date.now()) {
    const ba = new Date(ahora - 3 * 3600000); // Buenos Aires es UTC-3 todo el año
    const dia = ba.getUTCDay(); // 0 domingo, 5 viernes, 6 sábado
    // Cuenta regresiva hasta las 23:59 de hoy.
    const finCercano = Date.UTC(ba.getUTCFullYear(), ba.getUTCMonth(), ba.getUTCDate(), 23, 59, 59) + 3 * 3600000;
    const hoy = ba.toISOString().slice(0, 10);
    const findeOn = String(env.FINDE_MODE || '').trim() === 'on' && String(env.FINDE_CUPON || '').trim() !== '';
    if (findeOn && dia === 0) { // solo los domingos
      return {
        finde: true, hoy, fin: finCercano, tag: 'SOLO HOY DOMINGO', cdt: 'TERMINA HOY A LAS 23:59',
        color: String(env.FINDE_COLOR || ''), colorTag: String(env.FINDE_COLOR_TAG || ''),
        cupon: String(env.FINDE_CUPON).trim(),
        titulo: String(env.FINDE_TITULO || 'Oferta del finde'),
        condicion: String(env.FINDE_CONDICION || ''),
        lista: String(env.FINDE_LISTA || env.PERFIT_LISTA || ''),
      };
    }
    // Cupones programados (POPUP_TANDAS): cada uno con fecha desde/hasta y cuenta regresiva hasta el último día a las 23:59.
    let tandas = [];
    try { tandas = JSON.parse(env.POPUP_TANDAS || '[]'); } catch (e) { tandas = []; }
    const DIAS = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
    // Cupón fijo por día de la semana (POPUP_SEMANA): {"lunes": {...}, "martes": {...}, ...}. Countdown hasta las 23:59 de hoy.
    let semana = {};
    try { semana = JSON.parse(env.POPUP_SEMANA || '{}'); } catch (e) { semana = {}; }
    const nombreDia = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'][dia];
    const hoyTanda = tandas.find(t => t && t.cupon && t.desde && t.hasta && hoy >= t.desde && hoy <= t.hasta);
    const sd = semana[nombreDia];
    if (!hoyTanda && sd && sd.cupon) {
      return {
        finde: true, hoy, fin: finCercano,
        tag: 'SOLO HOY ' + DIAS[dia], cdt: 'TERMINA HOY A LAS 23:59',
        color: String(sd.color || ''), colorTag: String(sd.colorTag || ''), colorTitulo: String(sd.colorTitulo || ''),
        cupon: String(sd.cupon).trim(),
        titulo: String(sd.titulo || 'Descuento en tu compra'),
        condicion: String(sd.condicion || ''),
        lista: String(sd.lista || env.PERFIT_LISTA || ''),
      };
    }
    for (const t of tandas) {
      if (!t || !t.cupon || !t.desde || !t.hasta || hoy < t.desde || hoy > t.hasta) continue;
      const [y, m, d] = t.hasta.split('-').map(Number);
      const fin = Date.UTC(y, m - 1, d, 23, 59, 59) + 3 * 3600000;
      const diaFin = DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
      const ultimo = t.hasta === hoy;
      return {
        finde: true, hoy, fin,
        tag: ultimo ? (t.desde === t.hasta ? 'SOLO HOY ' + diaFin : 'ÚLTIMO DÍA') : 'SOLO HASTA EL ' + diaFin,
        cdt: ultimo ? 'TERMINA HOY A LAS 23:59' : 'TERMINA EL ' + diaFin + ' A LAS 23:59',
        color: String(t.color || ''), colorTag: String(t.colorTag || ''), colorTitulo: String(t.colorTitulo || ''),
        cupon: String(t.cupon).trim(),
        titulo: String(t.titulo || 'Descuento en tu compra'),
        condicion: String(t.condicion || ''),
        lista: String(t.lista || env.PERFIT_LISTA || ''),
      };
    }
    return {
      finde: false, hoy, fin: 0,
      cupon: String(env.POPUP_CUPON || '').trim(),
      titulo: String(env.POPUP_TITULO || 'Descuento en tu compra'),
      condicion: String(env.POPUP_CONDICION || ''),
      lista: String(env.PERFIT_LISTA || ''),
    };
  }

  function activo(env) {
    return String(env.POPUP_MODE || '').trim() === 'on' && oferta(env).cupon !== '';
  }

  async function perfitFetch(env, method, path, body) {
    const key = String(env.PERFIT_API_KEY || '').trim();
    if (!key) throw new Error('falta PERFIT_API_KEY');
    const r = await fetch(`${PERFIT}/${env.PERFIT_CUENTA}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Perfit ${r.status}: ${JSON.stringify(d).slice(0, 200)}`);
    return d;
  }

  // Busca el id de la lista por su nombre y lo guarda una semana.
  async function listaId(env, forzar, nombreLista) {
    const nombre = String(nombreLista || '').trim().toLowerCase();
    if (!nombre) throw new Error('falta el nombre de la lista (PERFIT_LISTA / FINDE_LISTA)');
    const kvKey = `perfit_lista:${nombre}`;
    if (!forzar) {
      const c = await env.KV.get(kvKey);
      if (c) return c;
    }
    const encontradas = [];
    for (let page = 1; page <= 10; page++) {
      const d = await perfitFetch(env, 'GET', `/lists?limit=100&offset=${(page - 1) * 100}`);
      const arr = Array.isArray(d.data) ? d.data : [];
      for (const l of arr) {
        encontradas.push(l.name);
        if (String(l.name || '').trim().toLowerCase() === nombre) {
          await env.KV.put(kvKey, String(l.id), { expirationTtl: 7 * 86400 });
          return String(l.id);
        }
      }
      if (arr.length < 100) break;
    }
    throw new Error(`no encontré la lista "${nombreLista}". Listas: ${encontradas.join(' | ').slice(0, 300)}`);
  }

  async function suscribir(req, env) {
    const h = cors(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const resp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...h, 'Content-Type': 'application/json' } });
    if (req.method !== 'POST') return resp({ ok: false }, 405);
    if (!activo(env)) return resp({ ok: false, error: 'El pop-up está apagado.' }, 403);
    const of = oferta(env);

    const b = await req.json().catch(() => null);
    if (!b) return resp({ ok: false, error: 'Datos inválidos.' }, 400);
    // Campo trampa: los humanos no lo ven, los robots lo completan.
    if (b.web) return resp({ ok: true, cupon: of.cupon });

    const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return resp({ ok: false, error: 'Revisá el email, parece que no está bien escrito.' }, 400);

    // Límite: 6 suscripciones por hora desde la misma conexión.
    const ip = req.headers.get('CF-Connecting-IP') || 'x';
    const ipKey = `popup_ip:${ip}`;
    const n = Number(await env.KV.get(ipKey)) || 0;
    if (n >= 6) return resp({ ok: false, error: 'Demasiados intentos. Probá de nuevo en un rato.' }, 429);
    await env.KV.put(ipKey, String(n + 1), { expirationTtl: 3600 });

    // Si tildó "no quiero recibir promos", le damos el código pero no lo cargamos en la lista.
    if (!b.noPromos) {
      try {
        let id = await listaId(env, false, of.lista);
        try {
          await perfitFetch(env, 'POST', `/lists/${id}/contacts`, { email });
        } catch (e) {
          // Si la lista cambió de id, la busca de nuevo una vez.
          if (!/Perfit 404/.test(String(e.message))) throw e;
          id = await listaId(env, true, of.lista);
          await perfitFetch(env, 'POST', `/lists/${id}/contacts`, { email });
        }
      } catch (e) {
        // No le cortamos el cupón a la persona: guardamos el error para reintentarlo después.
        await env.KV.put(`popup_error:${Date.now()}`, JSON.stringify({ email, lista: of.lista, error: String(e.message || e).slice(0, 300) }), { expirationTtl: 30 * 86400 });
      }
    }
    return resp({ ok: true, cupon: of.cupon });
  }

  async function estado(env) {
    const of = oferta(env);
    const out = { modo: env.POPUP_MODE || 'off', ahoraSale: of.finde ? 'pop-up del finde' : 'pop-up de siempre', cupon: env.POPUP_CUPON || '(vacío)', lista: env.PERFIT_LISTA, findeModo: env.FINDE_MODE || 'off', findeCupon: env.FINDE_CUPON || '(vacío)', findeLista: env.FINDE_LISTA || env.PERFIT_LISTA, cuenta: env.PERFIT_CUENTA, apiKeyCargada: !!String(env.PERFIT_API_KEY || '').trim() };
    try { out.listaId = await listaId(env, true, env.PERFIT_LISTA); } catch (e) { out.errorLista = String(e.message || e); }
    if (env.FINDE_LISTA && env.FINDE_LISTA !== env.PERFIT_LISTA) {
      try { out.findeListaId = await listaId(env, true, env.FINDE_LISTA); } catch (e) { out.errorFindeLista = String(e.message || e); }
    }
    const errs = await env.KV.list({ prefix: 'popup_error:', limit: 20 });
    out.erroresRecientes = [];
    for (const k of errs.keys) out.erroresRecientes.push(JSON.parse((await env.KV.get(k.name)) || '{}'));
    return new Response(JSON.stringify(out, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }

  function script(env, url) {
    const base = `${url.protocol}//${url.host}`;
    // Carga también los banners con productos marcados (src/banners.js), así no hay que tocar Google Tag Manager.
    const cargaBanners = `(function(){try{var s=document.createElement('script');s.src=${JSON.stringify(base + '/banners.js')};s.async=true;document.head.appendChild(s)}catch(e){}})();`;
    if (!activo(env)) return new Response(cargaBanners + '/* pop-up apagado */', { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
    const of = oferta(env);
    const cfg = {
      api: `${base}/popup/suscribir`,
      fondo: `${base}/popup/fondo.jpg`,
      titulo: of.titulo,
      condicion: of.condicion,
      cupon: of.cupon,
      finde: of.finde,
      fin: of.fin,
      hoy: of.hoy,
      tag: of.tag || '',
      color: of.color || '',
      colorTag: of.colorTag || '',
      colorTitulo: of.colorTitulo || '',
      cdt: of.cdt || '',
    };
    // wrangler envuelve las funciones con __name(); en el navegador no existe, así que lo definimos.
    const js = cargaBanners + `(function(){var __name=function(f){return f};(${cliente.toString()})(${JSON.stringify(cfg)});})();`;
    return new Response(js, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=120' } });
  }

  return { handle };
}

// ------------------------------------------------------------ lo que corre en la tienda
// (Esta función se manda tal cual al navegador; no usa nada del Worker.)
function cliente(cfg) {
  try {
    if (window.__pfPopup) return;
    window.__pfPopup = true;
    var p = location.pathname.toLowerCase();
    if (/checkout|carrito|cart|account|cuenta|login|registro|order|pedido/.test(p)) return;
    var ls = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
    // Finde: se puede ver una vez por día aunque ya se haya suscripto en la semana (es otra oferta).
    if (cfg.finde) {
      if (ls.get('pf_pop_finde_ok') === cfg.cupon) return;
      if (ls.get('pf_pop_finde_cerrado') === cfg.hoy) return;
      if (cfg.fin && Date.now() > cfg.fin) return;
    } else {
      if (ls.get('pf_pop_ok')) return;
      var cerrado = Number(ls.get('pf_pop_cerrado') || 0);
      if (cerrado && Date.now() - cerrado < 7 * 86400000) return;
    }

    var css = '' +
      '#pfpop-bg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .25s}' +
      '#pfpop-bg.pfpop-in{opacity:1}' +
      '#pfpop{position:relative;width:100%;max-width:640px;min-height:427px;padding:62px 0;background:#fff url(' + cfg.fondo + ') center/100% 100% no-repeat;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font-family:inherit;color:#2b2b2b;box-sizing:border-box}' +
      '#pfpop *{box-sizing:border-box}' +
      '#pfpop-in{width:72%;text-align:center;padding:8px 0}' +
      '#pfpop-x{position:absolute;top:10px;right:10px;width:34px;height:34px;border-radius:50%;border:0;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.2);font-size:20px;line-height:34px;cursor:pointer;color:#333;padding:0}' +
      '#pfpop h2{margin:0 0 6px;font-size:32px;line-height:1.1;font-weight:800;color:var(--pfh,var(--pfc,#E52421));letter-spacing:-.5px}' +
      '#pfpop p{margin:0 0 14px;font-size:15px;line-height:1.35}' +
      // Mínimo de compra destacado (14/12/2026).
      '#pfpop .pfpop-cond{display:block;margin-top:8px;font-size:21px;line-height:1.25;font-weight:800;color:#222}' +
      '#pfpop .pfpop-cond-sub{display:block;font-size:21px;font-weight:800;color:#222;margin-top:0}' +
      '#pfpop input[type=email]{width:100%;height:46px;border:1px solid #cfcfcf;border-radius:8px;padding:0 14px;font-size:16px;background:#fff;margin:0 0 10px}' +
      '#pfpop button.pfpop-btn{width:100%;height:48px;border:0;border-radius:8px;background:var(--pfc,#E52421);color:#fff;font-size:16px;font-weight:700;letter-spacing:.3px;cursor:pointer}' +
      '#pfpop button.pfpop-btn:disabled{opacity:.6;cursor:default}' +
      '#pfpop label{display:flex;gap:8px;align-items:flex-start;justify-content:center;text-align:left;font-size:12px;color:#555;margin:10px 0 0;cursor:pointer}' +
      '#pfpop label input{margin-top:2px}' +
      '#pfpop .pfpop-legal{font-size:11px;color:#777;margin:8px 0 0}' +
      '#pfpop .pfpop-err{color:#c00;font-size:13px;margin:6px 0 0;min-height:16px}' +
      '#pfpop .pfpop-code{display:inline-block;border:2px dashed var(--pfc,#E52421);border-radius:8px;padding:10px 18px;font-size:24px;font-weight:800;letter-spacing:1px;color:var(--pfc,#E52421);background:#fff;margin:4px 0 12px}' +
      '#pfpop .pfpop-skip{background:none;border:0;color:#666;font-size:13px;text-decoration:underline;cursor:pointer;margin-top:10px}' +
      '#pfpop .pfpop-hp{position:absolute;left:-9999px;opacity:0;height:0;width:0}' +
      '#pfpop .pfpop-tag{display:inline-block;background:var(--pft,#1F7A3E);color:#fff;font-size:12px;font-weight:700;letter-spacing:1.5px;border-radius:20px;padding:4px 12px;margin:0 0 8px}' +
      '#pfpop .pfpop-cd{display:flex;gap:8px;justify-content:center;align-items:center;margin:2px 0 14px}' +
      '#pfpop .pfpop-cd span{display:inline-block;min-width:96px;background:#2b2b2b;color:#fff;border-radius:12px;padding:12px 8px 10px;font-size:54px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1}' +
      '#pfpop .pfpop-cd span small{display:block;font-size:12px;font-weight:600;letter-spacing:2px;opacity:.75;margin-top:6px}' +
      '#pfpop .pfpop-cd b{font-size:46px;color:#2b2b2b}' +
      '#pfpop .pfpop-cdt{font-size:15px;font-weight:700;color:var(--pfc,#E52421);margin:4px 0 8px;letter-spacing:1px}' +
      '@media (max-width:560px){#pfpop{min-height:440px;background-size:cover;padding:56px 0}#pfpop-in{width:80%}#pfpop h2{font-size:26px}#pfpop .pfpop-cd span{min-width:78px;font-size:44px}#pfpop .pfpop-cd b{font-size:36px}#pfpop .pfpop-cdt{font-size:12px;letter-spacing:.5px}}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

    function cerrar() {
      if (cfg.finde) ls.set('pf_pop_finde_cerrado', cfg.hoy); else ls.set('pf_pop_cerrado', String(Date.now()));
      var bg = document.getElementById('pfpop-bg');
      if (bg) { bg.classList.remove('pfpop-in'); setTimeout(function () { bg.remove(); }, 250); }
    }

    function mostrar() {
      if (document.getElementById('pfpop-bg')) return;
      var bg = document.createElement('div'); bg.id = 'pfpop-bg';
      bg.innerHTML = '<div id="pfpop" role="dialog" aria-modal="true" aria-label="Descuento">' +
        '<button id="pfpop-x" type="button" aria-label="Cerrar">&times;</button>' +
        '<div id="pfpop-in"><form id="pfpop-f" novalidate>' +
        (cfg.finde ? '<div class="pfpop-tag"></div>' : '') +
        '<h2></h2>' +
        (cfg.finde ? '<div class="pfpop-cdt"></div><div class="pfpop-cd"><span class="h">00<small>HS</small></span><b>:</b><span class="m">00<small>MIN</small></span><b>:</b><span class="s">00<small>SEG</small></span></div>' : '') +
        '<p>Dejanos tu email y te damos tu código de descuento al instante.<span class="pfpop-cond"></span></p>' +
        '<input type="email" name="email" placeholder="tu@email.com" autocomplete="email" required>' +
        '<input class="pfpop-hp" type="text" name="web" tabindex="-1" autocomplete="off">' +
        '<button class="pfpop-btn" type="submit">QUIERO MI DESCUENTO</button>' +
        '<div class="pfpop-err"></div>' +
        '<label><input type="checkbox" name="noPromos"> No quiero recibir mensajes promocionales y descuentos</label>' +
        '<div class="pfpop-legal">Al suscribirte aceptás recibir novedades y promos de Planeta Fiesta. Podés darte de baja cuando quieras.</div>' +
        '<button class="pfpop-skip" type="button">Seguir sin descuento</button>' +
        '</form></div></div>';
      document.body.appendChild(bg);
      bg.querySelector('h2').textContent = cfg.titulo;
      var box = bg.querySelector('#pfpop');
      if (/^#[0-9a-f]{6}$/i.test(cfg.color)) box.style.setProperty('--pfc', cfg.color);
      if (/^#[0-9a-f]{6}$/i.test(cfg.colorTag)) box.style.setProperty('--pft', cfg.colorTag);
      if (/^#[0-9a-f]{6}$/i.test(cfg.colorTitulo)) box.style.setProperty('--pfh', cfg.colorTitulo);
      if (cfg.finde) { bg.querySelector('.pfpop-tag').textContent = cfg.tag; bg.querySelector('.pfpop-cdt').textContent = cfg.cdt; }
      if (cfg.finde && cfg.fin) {
        var dos = function (n) { return (n < 10 ? '0' : '') + n; };
        var tick = function () {
          var cd = document.querySelector('#pfpop .pfpop-cd');
          if (!cd) return;
          var r = Math.max(0, Math.floor((cfg.fin - Date.now()) / 1000));
          cd.querySelector('.h').firstChild.nodeValue = dos(Math.floor(r / 3600));
          cd.querySelector('.m').firstChild.nodeValue = dos(Math.floor(r % 3600 / 60));
          cd.querySelector('.s').firstChild.nodeValue = dos(r % 60);
          if (r > 0) setTimeout(tick, 1000);
        };
        tick();
      }
      if (cfg.condicion) {
        var pc = bg.querySelector('.pfpop-cond');
        pc.textContent = String(cfg.condicion).replace(/\.\s*$/, '');
        var sub = document.createElement('span'); sub.className = 'pfpop-cond-sub'; sub.textContent = 'No incluye envío'; pc.appendChild(sub);
      }
      requestAnimationFrame(function () { bg.classList.add('pfpop-in'); });
      bg.addEventListener('click', function (e) { if (e.target === bg) cerrar(); });
      bg.querySelector('#pfpop-x').onclick = cerrar;
      bg.querySelector('.pfpop-skip').onclick = cerrar;
      document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { cerrar(); document.removeEventListener('keydown', esc); } });

      var f = bg.querySelector('#pfpop-f');
      f.onsubmit = function (e) {
        e.preventDefault();
        var btn = f.querySelector('.pfpop-btn'), err = f.querySelector('.pfpop-err');
        var email = f.email.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) { err.textContent = 'Revisá el email, parece que no está bien escrito.'; return; }
        err.textContent = ''; btn.disabled = true; btn.textContent = 'UN SEGUNDO...';
        fetch(cfg.api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email, noPromos: f.noPromos.checked, web: f.web.value }) })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (!d || !d.ok) { err.textContent = (d && d.error) || 'No pudimos procesarlo. Probá de nuevo.'; btn.disabled = false; btn.textContent = 'QUIERO MI DESCUENTO'; return; }
            if (cfg.finde) ls.set('pf_pop_finde_ok', cfg.cupon); else ls.set('pf_pop_ok', '1');
            var inn = bg.querySelector('#pfpop-in');
            inn.innerHTML = '<h2>¡Listo!</h2><p>Tu código de descuento es:</p><div class="pfpop-code"></div>' +
              '<button class="pfpop-btn" type="button">COPIAR CÓDIGO</button>' +
              '<p class="pfpop-legal pfpop-cond2" style="margin-top:10px"></p>' +
              '<button class="pfpop-skip" type="button">Aplicar el descuento y seguir comprando</button>';
            inn.querySelector('.pfpop-code').textContent = d.cupon;
            inn.querySelector('.pfpop-cond2').textContent = 'Ingresalo al finalizar tu compra.' + (cfg.condicion ? ' ' + String(cfg.condicion).replace(/\.\s*$/, '') + ' (no incluye envío).' : '');
            var cb = inn.querySelector('.pfpop-btn');
            cb.onclick = function () {
              try { navigator.clipboard.writeText(d.cupon); } catch (x) {}
              cb.textContent = '¡COPIADO!';
            };
            inn.querySelector('.pfpop-skip').onclick = function () {
              location.href = '/discount/' + encodeURIComponent(d.cupon);
            };
          })
          .catch(function () { err.textContent = 'No pudimos procesarlo. Probá de nuevo.'; btn.disabled = false; btn.textContent = 'QUIERO MI DESCUENTO'; });
      };
    }

    // Aparece a los 2 segundos, o antes si la persona va a cerrar la pestaña (en compu).
    var t = setTimeout(mostrar, 2000);
    document.addEventListener('mouseout', function sal(e) {
      if (!e.relatedTarget && e.clientY <= 0) { clearTimeout(t); mostrar(); document.removeEventListener('mouseout', sal); }
    });
  } catch (e) {}
}
