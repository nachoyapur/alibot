// stock-alertas: avisa por Telegram cuando una publicación de Mercado Libre
// baja del umbral de stock definido en una planilla de Google Sheets.
//
// Rutas:
//   POST /ml/notifications     -> webhook de ML (topics: items, orders_v2)
//   GET  /auth/start?key=...   -> inicia la autorización con ML
//   GET  /auth/callback        -> ML vuelve acá con el code y se canjea al toque
//   GET  /telegram/chats?key=  -> muestra el chat_id de quien le escribió al bot
//   GET  /test?key=...         -> manda un mensaje de prueba a Telegram
//   GET  /check?key=...        -> revisa todas las publicaciones de la planilla ahora
//   cron (wrangler.toml)       -> la misma revisión, como red de seguridad
//
// Sincronización de stock ML <-> Tiendanube (src/sync.js, solo escribe con SYNC_MODE = "on"):
//   POST /tn/webhook?k=...      -> avisos de Tiendanube (pedidos y productos)
//   GET  /sync/estado?key=      -> cómo está la sincronización
//   GET  /sync/simular?key=     -> arma la lista de lo que cambiaría, sin tocar nada
//   GET  /sync/arrancar?key=    -> pone el stock inicial de cada grupo
//   GET  /sync/respaldo?key=    -> baja el stock que tenía cada publicación antes del arranque
//   GET  /sync/restaurar?key=   -> vuelve todo a ese stock (con la sincronización apagada)
//   GET  /sync/probar?key=&grupo=N  -> sincroniza un solo grupo
//   GET  /sync/buscar?key=&q=texto  -> busca grupos por nombre
//   GET  /sync/tn-webhooks?key= -> le pide a Tiendanube que avise los pedidos
//
// Ventas de Tiendanube por producto (src/ventas.js, solo lee):
//   GET  /ventas/semana?key=&desde=AAAA-MM-DD&hasta=AAAA-MM-DD -> unidades y venta por variante en ese rango (hora de Buenos Aires)
//
// Preguntas de compradores de ML (src/preguntas.js, solo funciona con PREGUNTAS_MODE = "on"):
//   el aviso de ML llega por /ml/notifications (tema questions) y el borrador va al grupo PREGUNTAS_CHAT_ID
//   GET  /preguntas/estado?key=  -> cómo está el módulo y las últimas preguntas
//   GET  /preguntas/probar?key=&item=MLA...&texto=...  -> muestra qué respondería, sin publicar ni avisar
//   GET  /preguntas/probar?key=&id=N  -> lo mismo con una pregunta real de ML
//   GET  /preguntas/links?key=   -> chequea que los links del mapa estén activos y con stock
//   GET  /preguntas/revisar?key= -> busca ahora preguntas sin responder
//   GET  /preguntas/catalogo?key= -> arma ahora el catálogo propio que usa el bot para ofrecer otras publicaciones
//   GET  /preguntas/buscar?key=&q=toy story -> muestra qué encuentra el bot en ese catálogo
//   GET  /preguntas/ver?key=&item=MLA... -> qué familia y qué otras opciones ve el bot en una publicación
//
// Promociones de ML (src/promos.js, PROMOS_MODE = "off" | "simular" | "on"):
//   cron de cada minuto entre las 7 y las 11 (Buenos Aires): la corrida del día arranca 7:00 y avanza de a pasos
//   GET  /promos/estado?key=    -> cómo está el módulo y la última corrida
//   GET  /promos/simular?key=   -> arma ahora la lista de lo que sumaría, sin cargar nada
//   GET  /promos/correr?key=    -> suma ahora (solo con PROMOS_MODE = "on")
//   GET  /promos/detalle?key=&estado=error -> detalle de la última corrida (ok, sim, skip, error, pend)
//   GET  /promos/explorar?key=  -> qué promos y propuestas devuelve ML (solo lectura)
//   GET  /promos/ver?key=&item=MLA... -> las promos de una publicación (solo lectura)
//   GET  /promos/ajustar?key=   -> baja el precio en la promo propia de las publicaciones de src/promos_ajustes.js
//                                  (primero muestra qué cambiaría; cambia recién al tocar "Aplicar")

import * as titulos from './titulos.js';
import { makeSync } from './sync.js';
import { makePreguntas } from './preguntas.js';
import { makePromos } from './promos.js';
import { makePromosReprecio } from './promos_reprecio.js';
import { makePublicidad } from './publicidad.js';
import { makePublicidadMetricas } from './publicidad_metricas.js';
import { makePublicidadPausar } from './publicidad_pausar.js';
import { makePublicidadReporte } from './publicidad_reporte.js';
import { YA_AVISADAS_HOY } from './relev_excluir.js';
import { makePublicacionesCuotas } from './publicaciones_cuotas.js';
import { makePublicacionesExportar } from './publicaciones_exportar.js';
import { makePublicacionesFamilias } from './publicaciones_familias.js';
import { makePublicidadCampanas } from './publicidad_campanas.js';
import { makePublicidadExportar } from './publicidad_exportar.js';
import { makePublicacionesAcciones } from './publicaciones_acciones.js';
import { makePublicacionesVariantes } from './publicaciones_variantes.js';
import { makePublicacionesNueva } from './publicaciones_nueva.js';
import { makePublicacionesDejar } from './publicaciones_dejar.js';
import { makePromosApi } from './promos_api.js';
import { makePromosFlujo } from './promos_flujo.js';
import { makeLeer } from './leer.js';
import { makeRelampagoPrueba } from './relampago_prueba.js';
import { makeRelampagoPropias } from './relampago_propias.js';
import { makePromosAlinear } from './promos_alinear.js';
import { makeVentas } from './ventas.js';
import { makeSeoUrls } from './seo_urls.js';
import { makePopup } from './popup.js';
import { makeBanners } from './banners.js';
import { makePromosTn } from './promos_tn.js';
import { makeImagenes } from './imagenes.js';
import { makeCarritos } from './carritos.js';
import { makeDeposito } from './deposito.js';
import { makeDepositoPanel } from './deposito_panel.js';
import { makeMensajes } from './mensajes.js';
import { makeSalud } from './salud.js';
import { makeStockLote } from './stock_lote.js';
import { makePanel } from './panel.js';
import { pagina as bismPagina } from './bism_prueba.js';
import { icono } from './icono.js';
import { makeInfracciones } from './infracciones.js';
import { makePanelExtra } from './panel_extra.js';
import { makeEnviosHoja } from './envios_hoja.js';
import { makeMayoPerfit } from './mayo_perfit.js';

const ML = 'https://api.mercadolibre.com';
const AUTH = 'https://auth.mercadolibre.com.ar/authorization';

export default {
  async fetch(req, env, ctx) {
    // Panel PF: en su propio dominio solo responde el panel (login con mail por Cloudflare Access).
    if (env.PANEL_HOST && new URL(req.url).hostname === String(env.PANEL_HOST).trim()) { const ic = icono(new URL(req.url).pathname); if (ic) return ic; }
    if (env.PANEL_HOST && new URL(req.url).hostname === String(env.PANEL_HOST).trim()) return panel.handle(req, env, new URL(req.url), r => this.fetch(r, env, ctx));
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (path === '/ml/notifications') {
        // ML exige respuesta rápida: contestamos ya y procesamos en segundo plano.
        if (req.method !== 'POST') return new Response('ok');
        const body = await req.json().catch(() => null);
        if (body && String(body.user_id) === String(env.ML_SELLER_ID)
            && String(body.application_id) === String(env.ML_CLIENT_ID)) {
          ctx.waitUntil(salud.vigilar(env, 'avisos_ml', () => handleNotification(body, env)));
        }
        return new Response('ok');
      }

      if (path === '/tn/webhook') {
        if (req.method !== 'POST' || url.searchParams.get('k') !== (await sync.tnKey(env))) return new Response('ok');
        const body = await req.json().catch(() => null);
        if (body) ctx.waitUntil(salud.vigilar(env, 'tn_webhook', () => sync.onTn(env, body)));
        return new Response('ok');
      }

      if (path === '/auth/callback') return authCallback(url, env);
      if (path === '/tn/callback') return tnAuthCallback(url, env);

      if (path === '/telegram/webhook') {
        // Telegram firma cada pedido con el secret_token que le dimos en /telegram/setup.
        if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.ADMIN_KEY) return new Response('no', { status: 401 });
        const update = await req.json().catch(() => null);
        if (update) ctx.waitUntil(salud.vigilar(env, 'telegram', () => handleTelegram(update, env)));
        return new Response('ok');
      }

      // Pop-up de newsletter de la tienda (src/popup.js, 13/11/2026).
      if (path === '/popup.js' || path.startsWith('/popup/')) return popup.handle(req, env, url);
      // Banners con productos marcados en la página de inicio (src/banners.js, 16/12/2026).
      if (path === '/banners.js' || path.startsWith('/banners/')) return banners.handle(req, env, url, ctx);

      // /img/ml/D_xxx-I.jpg: devuelve una foto pública de Mercado Libre (para las miniaturas de los dashboards). Solo fotos de mlstatic, sin clave.
      if (path.startsWith('/img/ml/')) {
        const f = path.slice(8);
        if (!/^D_[A-Za-z0-9_-]+\.(jpg|jpeg|webp|png)$/.test(f)) return new Response('no', { status: 400 });
        const r = await fetch('https://http2.mlstatic.com/' + f, { cf: { cacheTtl: 86400 } });
        return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') || 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
      }
      // Página para elegir el audio del Bismillah (pública, sin datos).
      if (path === '/bismillah/prueba') return new Response(bismPagina(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      // Imágenes de los mails de Perfit (src/imagenes.js, 27/11/2026).
      if (path.startsWith('/img/')) return imagenes.handle(req, env, url);

      // Solo lectura para Claude, con su propia clave (src/leer.js, 6/11/2026).
      // Diagnóstico de solo lectura para Claude (28/12/2026): log del sync, alertas en cola y estado de avisos de stock.
      // /leer/diag?keys=MLA123:456,MLA789:012&grupo=Celebremos
      if (path === '/leer/diag') {
        const clave = String(req.headers.get('x-clave') || '');
        if (!env.LECTURA_KEY || clave !== String(env.LECTURA_KEY).trim()) return json({ error: 'no autorizado' }, 401);
        const keys = String(url.searchParams.get('keys') || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 60);
        const grupo = String(url.searchParams.get('grupo') || '');
        const th = await loadThresholds(env);
        const st = JSON.parse((await env.KV.get('state')) || '{}');
        let pend = []; try { pend = JSON.parse((await env.KV.get('alertas_pend')) || '[]'); } catch {}
        const log = env.DB ? ((await env.DB.prepare(`SELECT l.ts, g.nombre, l.txt FROM log l JOIN grupo g ON g.id = l.grupo_id
          WHERE g.nombre LIKE ? ORDER BY l.id DESC LIMIT 300`).bind('%' + grupo + '%').all()).results || []) : [];
        const grupos = env.DB ? ((await env.DB.prepare('SELECT id, nombre, stock, ts FROM grupo WHERE nombre LIKE ?').bind('%' + grupo + '%').all()).results || []) : [];
        return json({
          init_done: !!(await env.KV.get('init_done')), umbrales: th.size, estado_avisos: Object.keys(st).length,
          alertas_en_cola: pend.length, cola_primeras: pend.slice(0, 15).map(a => `${a.id}:${a.varId} ${a.variation} ${a.qty}/${a.thr} ${a.level}`),
          claves: keys.map(k => ({ k, umbral: th.get(k) ?? th.get(k.split(':')[0]) ?? null, estado: st[k] || null })),
          chats: JSON.parse((await env.KV.get('chats_seen')) || '{}'),
          grupos, log: log.map(l => `${new Date(l.ts).toISOString().slice(0, 16)} ${l.nombre}: ${l.txt}`),
        });
      }
      if (path.startsWith('/leer/')) return leer.handle(req, env, url);
      // Estado de cada parte del bot (src/salud.js): con la clave de solo lectura o la de administrador.
      if (path === '/salud/estado' && ((env.LECTURA_KEY && req.headers.get('x-clave') === env.LECTURA_KEY) || (env.ADMIN_KEY && url.searchParams.get('key') === env.ADMIN_KEY))) return salud.handle(req, env, url);
      // Prueba de los avisos de mensajes de posventa con la clave de solo lectura: no manda ni guarda nada.
      if (path === '/mensajes/probar' && env.LECTURA_KEY && req.headers.get('x-clave') === env.LECTURA_KEY) return mensajes.handle(req, env, url);

      // Tipo de envío (Flex/Colecta) para la página de control de pedidos del depósito (src/deposito.js, 3/12/2026).
      if (path === '/deposito/tipos' || path === '/deposito/cambios') return deposito.handle(req, env, url);
      // Tablero de notitas con los cambios pendientes para la compu del depósito (src/deposito_panel.js, 4/12/2026).
      if (path === '/deposito/panel' || path.startsWith('/deposito/panel/')) {
        if (!env.DEPOSITO_KEY || url.searchParams.get('k') !== env.DEPOSITO_KEY) return new Response('no autorizado', { status: 401 });
        return depositoPanel.handle(req, env, url);
      }

      // Baja automática de carritos por WhatsApp (2/12/2026): la llama el bot de Lali cuando alguien responde "BAJA".
      // Usa su propia clave (secreto CARRITOS_BAJA_KEY en el encabezado x-clave), no la de administrador.
      if (path === '/api/carritos-baja' && req.method === 'POST') {
        if (!env.CARRITOS_BAJA_KEY || req.headers.get('x-clave') !== env.CARRITOS_BAJA_KEY) return new Response('no autorizado', { status: 401 });
        const b = await req.json().catch(() => ({}));
        const r = await carritos.baja(env, b.tel || url.searchParams.get('tel'));
        if (r.ok) { try { await carritos.avisar(env, `🚫 Baja de carritos por WhatsApp: ${r.tel}`); } catch {} }
        return Response.json(r, { status: r.ok ? 200 : 400 });
      }

      // Prueba de la API de clips de ML (10/12/2026): manda un archivo VACÍO (no es un video) para ver si ML deja usar
      // la subida de clips con esta app. No puede subir nada real: ML lo rechaza por archivo inválido si la API está habilitada.
      if (path === '/ml/clips/probar' && env.LECTURA_KEY && req.headers.get('x-clave') === env.LECTURA_KEY) {
        const item = (url.searchParams.get('item') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const res = {};
        for (const [n, u] of [['marketplace', `/marketplace/items/${item}/clips/upload`], ['items', `/items/${item}/clips/upload`], ['items_clips', `/items/${item}/clips`]]) {
          const token = await getAccessToken(env, false);
          const fd = new FormData(); fd.append('file', new Blob([new Uint8Array(16)], { type: 'video/mp4' }), 'prueba.mp4');
          const r = await fetch(`${ML}${u}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
          res[n] = { status: r.status, body: (await r.text()).slice(0, 400) };
        }
        return Response.json(res);
      }

      // Todo lo demás requiere la clave de administrador.
      if (['/auth/start', '/telegram/chats', '/telegram/setup', '/test', '/check', '/debug/bulk', '/relevamiento', '/relevamiento/paso', '/relevamiento/hoy', '/catalogo', '/catalogo/parte', '/tn/start', '/tn/parte', '/tn/test', '/tn/detalle', '/tn/detalles', '/emparejar'].includes(path) || path.startsWith('/sync/') || path.startsWith('/preguntas/') || path.startsWith('/promos/') || path.startsWith('/publicidad/') || path.startsWith('/publicaciones/') || path.startsWith('/ventas/') || path.startsWith('/seo/') || path === '/titulos' || path.startsWith('/titulos/') || path.startsWith('/precios/') || path === '/carritos' || path.startsWith('/carritos/') || path.startsWith('/mensajes/') || path === '/stock/lote' || path.startsWith('/stock/lote/')) {
        const k = url.searchParams.get('key');
        // Clave del hermano (secreto HERMANO_KEY, 26/11/2026): páginas de la Tiendanube minorista (títulos, precios
        // promocionales y SEO) y, desde el 26/11 por pedido de Tobias, las de Mercado Libre: promos, publicaciones,
        // publicidad y ventas. No abre sync de stock, login de ML/Tiendanube, Telegram ni diagnóstico.
        const hermanoOk = !!env.HERMANO_KEY && k === env.HERMANO_KEY
          && (path === '/titulos' || path.startsWith('/titulos/') || path.startsWith('/precios/') || path.startsWith('/seo/')
            || path.startsWith('/promos/') || path.startsWith('/publicaciones/') || path.startsWith('/publicidad/') || path.startsWith('/ventas/'));
        // Solo lectura para Claude (5/12/2026): ver el estado del bot de preguntas y probar respuestas sin publicar nada.
        const lecturaOk = !!env.LECTURA_KEY && req.headers.get('x-clave') === env.LECTURA_KEY
          && ['/preguntas/estado', '/preguntas/faltantes', '/preguntas/probar', '/promos/reprecio/estado', '/promos/relampagos/estado', '/promos/alinear/estado'].includes(path);
        if (!hermanoOk && !lecturaOk && (!env.ADMIN_KEY || k !== env.ADMIN_KEY)) {
          return new Response('no autorizado', { status: 401 });
        }
      }

      if (path === '/auth/start') {
        const state = crypto.randomUUID();
        await env.KV.put(`oauth_state:${state}`, '1', { expirationTtl: 900 });
        const u = new URL(AUTH);
        u.searchParams.set('response_type', 'code');
        u.searchParams.set('client_id', env.ML_CLIENT_ID);
        u.searchParams.set('redirect_uri', redirectUri(url));
        u.searchParams.set('state', state);
        return Response.redirect(u.toString(), 302);
      }

      if (path === '/telegram/chats') {
        // Con el webhook activo, Telegram no deja usar getUpdates: los chats quedan guardados al escribirle al bot.
        const chats = JSON.parse((await env.KV.get('chats_seen')) || '{}');
        try {
          const r = await tg(env, 'getUpdates', {});
          for (const up of r.result || []) {
            const c = (up.message || up.channel_post || {}).chat;
            if (c) chats[c.id] = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username;
          }
        } catch (e) { /* webhook activo */ }
        return json({ chats, ayuda: 'Los grupos tienen número negativo. Copialo con el signo menos y guardalo como TELEGRAM_CHAT_ID' });
      }

      if (path === '/telegram/setup') {
        await tg(env, 'setWebhook', {
          url: `${url.origin}/telegram/webhook`,
          secret_token: env.ADMIN_KEY,
          allowed_updates: ['message', 'callback_query'],
        });
        await tg(env, 'setMyCommands', { commands: [
          { command: 'stock', description: 'Ver o cambiar stock: /stock MLA123 +50' },
          { command: 'ayuda', description: 'Cómo usar el bot' },
        ] });
        return new Response('Listo: el bot ya recibe órdenes. Probá mandarle /ayuda');
      }

      if (path === '/test') {
        await sendTelegram(env, '✅ stock-alertas está funcionando.');
        return new Response('Mensaje de prueba enviado');
      }

      if (path === '/tn/start') {
        if (!env.TN_CLIENT_ID) return new Response('Falta cargar TN_CLIENT_ID y TN_CLIENT_SECRET', { status: 400 });
        const state = crypto.randomUUID();
        await env.KV.put(`tn_state:${state}`, '1', { expirationTtl: 900 });
        return Response.redirect(`https://www.tiendanube.com/apps/${env.TN_CLIENT_ID}/authorize?state=${state}`, 302);
      }

      if (path === '/tn/test') {
        const st = await tnFetch(env, 'GET', '/store');
        const one = await tnFetch(env, 'GET', '/products?page=1&per_page=1&fields=id,name');
        return json({ ok: true, tienda: st ? tnText(st.name) : null, primer_producto: one && one[0] ? tnText(one[0].name) : null });
      }

      if (path === '/tn/detalle') {
        return json(await tnDetailPart(env, Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1)));
      }

      if (path === '/tn/detalles') {
        return new Response(detailPage(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (path === '/tn/parte') {
        return json(await tnPart(env, Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1)));
      }

      if (path === '/emparejar') {
        return new Response(matchPage(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (path === '/catalogo') {
        return new Response(catalogPage(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (path === '/catalogo/parte') {
        return json(await catalogPart(env, url.searchParams.get('scroll') || ''));
      }

      // Diagnóstico (13/11/2026): lo que devuelve ML en /items/bulk, sin tocar nada.
      if (path === '/debug/bulk') {
        const ids = (url.searchParams.get('ids') || 'MLA2342911860').split(',').slice(0, 3).join(',');
        const ver = async q => { try { const d = await mlGetUno(env, q); const x = Array.isArray(d) ? d[0] : d; const b = x && x.body ? x.body : x;
          return { claves: Object.keys(x || {}).slice(0, 15), claves_item: b ? Object.keys(b).slice(0, 40) : null, stock: b && b.available_quantity, variantes: b && Array.isArray(b.variations) ? b.variations.length : null }; }
          catch (e) { return String(e.message || e).slice(0, 300); } };
        return json({
          con_atributos: await ver(`/items/bulk?ids=${ids}&attributes=id,title,status,available_quantity,variations`),
          sin_atributos: await ver(`/items/bulk?ids=${ids}`),
          de_a_uno: await ver(`/items/${ids.split(',')[0]}?attributes=id,title,status,available_quantity,variations`),
        });
      }
      if (path === '/relevamiento') return new Response(relevamientoPage(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/relevamiento/hoy') return json(await relevamientoHoy(env));
      if (path === '/relevamiento/paso') return json(await relevamientoPaso(env, parseInt(url.searchParams.get('desde') || '0', 10) || 0));
      if (path === '/check') {
        const res = await sweep(env);
        return json(res);
      }

      if (path === '/sync/estado') return json(await sync.estado(env));
      if (path === '/sync/respaldo') {
        return new Response(await sync.respaldoCsv(env), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="respaldo_stock.csv"' } });
      }
      if (path === '/sync/simular' || path === '/sync/arrancar' || path === '/sync/restaurar') {
        return new Response(sync.page(url.searchParams.get('key'), path.slice(6)), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (path === '/sync/parte') {
        return json(await sync.parte(env, parseInt(url.searchParams.get('desde') || '0', 10) || 0, url.searchParams.get('modo')));
      }
      if (path === '/sync/probar') return json(await sync.probar(env, parseInt(url.searchParams.get('grupo') || '0', 10)));
      if (path === '/sync/buscar') return json(await sync.buscar(env, url.searchParams.get('q') || ''));
      if (path === '/sync/tick') return json(await sync.tick(env));
      if (path === '/sync/tn-webhooks') return json(await sync.tnWebhooks(env, url.origin));

      if (path === '/seo/urls') return json(await seoUrls.urls(env, url.searchParams.get('modo')));
      if (path === '/preguntas/estado') return json(await preguntas.estado(env));
      if (path === '/preguntas/links') return json(await preguntas.links(env));
      if (path === '/preguntas/revisar') return json(await preguntas.revisar(env));
      if (path === '/preguntas/faltantes') return json(await preguntas.faltantes(env, Number(url.searchParams.get('dias') || 3)));
      if (path === '/preguntas/catalogo') {
        return new Response(preguntas.catalogo.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (path === '/preguntas/catalogo/paso') return json(await preguntas.catalogo.paso(env, { nuevo: url.searchParams.get('nuevo') === '1' }));
      if (path === '/preguntas/ver') return json(await preguntas.ver(env, normId(url.searchParams.get('item'))));
      if (path === '/preguntas/buscar') return json(await preguntas.catalogo.buscar(env, (url.searchParams.get('q') || '').split(',')));
      if (path === '/preguntas/probar') {
        const sp = url.searchParams;
        if (!sp.get('id') && !(sp.get('item') && sp.get('texto'))) return new Response('Usá ?id=NUMERO_DE_PREGUNTA, o ?item=MLA...&texto=la pregunta', { status: 400 });
        return json(await preguntas.probar(env, { id: sp.get('id'), item: normId(sp.get('item')), texto: sp.get('texto') }));
      }

      // Productos vendidos en Tiendanube por semana (src/ventas.js). Solo lee pedidos.
      if (path === '/ventas/semana') {
        try {
          return json(await ventas.semana(env, url.searchParams.get('desde'), url.searchParams.get('hasta'), url.searchParams.get('pagos')));
        } catch (e) {
          return json({ error: String(e.message || e) }, 400);
        }
      }

      // Exportación solo lectura de Mercado Ads: campanas.csv y anuncios.csv (src/publicidad_exportar.js, 10/11/2026).
      if (path === '/publicidad/exportar') return new Response(adsExport.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicidad/exportar/paso') { try { return json(await adsExport.paso(env, url.searchParams.get('nuevo') === '1')); } catch (e) { return json({ error: String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300) }); } }
      if (path === '/publicidad/exportar/datos') return json(await adsExport.datos(env));

      // Campañas de Mercado Ads: lista, acciones con Ver/Aplicar y registro (src/publicidad_campanas.js, 10/11/2026).
      if (path === '/publicidad/campanas') return new Response(campanasAds.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicidad/campanas/lista') { try { return json(await campanasAds.lista(env)); } catch (e) { return json({ error: String(e.message || e).slice(0, 300), ml: e.ml || null }); } }
      if (path === '/publicidad/campanas/expandir') { try { return json(await campanasAds.expandir(env, await req.json().catch(() => []))); } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); } }
      if (path === '/publicidad/campanas/accion') {
        if (req.method !== 'POST') return json({ error: 'usar POST' });
        return json(await campanasAds.operar(env, await req.json().catch(() => ({})), url.searchParams.get('aplicar') === '1'));
      }
      if (path === '/publicidad/campanas/registro') return json(await campanasAds.registro(env));

      // Sacar de la publicidad una lista fija de publicaciones (src/publicidad.js).
      if (path === '/publicidad/sacar') return new Response(publicidad.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      // Reporte diario de publicidad por publicación madre (src/publicidad_reporte.js, 4/11/2026). Solo lectura.
      if (path === '/publicidad/reporte') return new Response(publicidadReporte.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicidad/reporte/paso') {
        try { return json(await publicidadReporte.paso(env, url.searchParams.get('nuevo') === '1')); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Pausar anuncios de una lista fija (src/publicidad_pausar.js, 30/10/2026).
      if (path === '/publicidad/pausar') return new Response(publicidadPausar.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicidad/pausar/prueba') return json(await publicidadPausar.prueba(env, url.searchParams.get('item') || 'MLA2609368268'));
      if (path === '/publicidad/pausar/parte') return json(await publicidadPausar.parte(env, url.searchParams.get('modo') === 'pausar' ? 'pausar' : 'ver', parseInt(url.searchParams.get('desde') || '0', 10) || 0));
      // Métricas de publicidad, solo lectura (src/publicidad_metricas.js).
      if (path === '/publicidad/metricas') return new Response(publicidadMetricas.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicidad/metricas/prueba') return json(await publicidadMetricas.prueba(env));
      if (path === '/publicidad/metricas/parte') {
        try {
          return json(await publicidadMetricas.parte(env, url.searchParams.get('desde'), url.searchParams.get('hasta'), parseInt(url.searchParams.get('offset') || '0', 10) || 0));
        } catch (e) {
          return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
        }
      }
      if (path === '/publicidad/parte') return json(await publicidad.parte(env, url.searchParams.get('modo') === 'sacar' ? 'sacar' : 'ver', parseInt(url.searchParams.get('desde') || '0', 10) || 0));
      // Dejar una sola variante con stock, con respaldo para restaurar (src/publicaciones_dejar.js, 30/11/2026).
      if (path === '/publicaciones/dejar') return new Response(dejar.page(url.searchParams.get('key'), url.searchParams.get('lista') || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicaciones/dejar/parte') {
        const mo = url.searchParams.get('modo');
        try { return json(await dejar.parte(env, mo === 'aplicar' || mo === 'restaurar' ? mo : 'ver', await req.json().catch(() => []))); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Publicación nueva copiando otra, con una sola variante (src/publicaciones_nueva.js, 30/11/2026).
      if (path === '/publicaciones/nueva') return new Response(nueva.page(url.searchParams.get('key'), url.searchParams), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      // Sube UNA foto a ML para la publicación nueva (20/12/2026); devuelve su id y una vista previa.
      if (path === '/publicaciones/nueva/foto' && req.method === 'POST') {
        try {
          const f = (await req.formData()).get('file');
          if (!f || typeof f === 'string') return json({ error: 'Falta la imagen.' });
          if (f.size > 10 * 1024 * 1024) return json({ error: 'La imagen pesa más de 10 MB.' });
          for (let intento = 0; intento < 2; intento++) {
            const token = await getAccessToken(env, intento > 0);
            const up = new FormData(); up.append('file', f, f.name || 'foto.jpg');
            const r = await fetch(`${ML}/pictures/items/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: up });
            if (r.status === 401 && intento === 0) continue;
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.id) return json({ error: 'Mercado Libre no aceptó la imagen: ' + (d.message || r.status) });
            const v = (d.variations || []).sort((x, y) => (y.size || '').localeCompare(x.size || ''))[0] || {};
            return json({ id: d.id, url: v.secure_url || v.url || '' });
          }
        } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      if (path === '/publicaciones/nueva/parte') {
        try { return json(await nueva.parte(env, url.searchParams.get('modo') === 'publicar' ? 'publicar' : 'ver', await req.json().catch(() => ({})))); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Agregar variantes con stock 0 copiando fotos de otra publicación (src/publicaciones_variantes.js, 30/11/2026).
      if (path === '/publicaciones/variantes') return new Response(variantes.page(url.searchParams.get('key'), url.searchParams.get('lista') || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicaciones/variantes/parte') {
        try { return json(await variantes.parte(env, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'ver', await req.json().catch(() => []))); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Acciones puntuales en publicaciones, sin deploy (src/publicaciones_acciones.js, 4/11/2026).
      if (path === '/publicaciones/acciones') return new Response(acciones.page(url.searchParams.get('key'), url.searchParams.get('lista') || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicaciones/acciones/parte') {
        try { return json(await acciones.parte(env, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'ver', await req.json().catch(() => []))); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Exportar todas las publicaciones con todos sus datos (src/publicaciones_exportar.js, 4/11/2026). Solo lectura.
      // Familia de cada publicación (user_product_id / family_id) (src/publicaciones_familias.js, 6/11/2026). Solo lectura.
      if (path === '/publicaciones/familias') return new Response(familias.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicaciones/familias/paso') {
        try { return json(await familias.paso(env, url.searchParams.get('nuevo') === '1')); } catch (e) { return json({ error: String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300) }); }
      }
      if (path === '/publicaciones/familias/datos') return json(await familias.datos(env));
      if (path === '/publicaciones/exportar') return new Response(exportar.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/publicaciones/exportar/parte') {
        try { return json(await exportar.parte(env, url.searchParams.get('estado') || 'active', url.searchParams.get('scroll') || '')); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Listado de publicaciones con cuotas sin interés (src/publicaciones_cuotas.js, 4/11/2026). Solo lectura.
      if (path === '/promos/cuotas') return new Response(cuotas.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/promos/cuotas/parte') {
        try { return json(await cuotas.parte(env, url.searchParams.get('scroll') || '')); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      // Lectura genérica de promos, solo GET (src/promos_api.js, 4/11/2026).
      if (path === '/promos/api') return json(await promosApi.api(env, url.searchParams.get('path') || ''));
      if (path === '/promos/relampagos') return new Response(relampagoPropias.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/promos/alinear/estado') return json(await promosAlinear.estado(env));
      if (path === '/promos/relampagos/estado') return json(await relampagoPropias.estado(env));
      if (path === '/promos/relampagos/paso') {
        try { return json(await relampagoPropias.paso(env, url.searchParams.get('nuevo') === '1', url.searchParams.get('fecha') || null)); } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      if (path === '/promos/relampago-prueba') return json(await relampagoPrueba.correr(env, Object.fromEntries(url.searchParams)));
      if (path === '/promos/flujo') return new Response(promosFlujo.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/promos/flujo/parte') {
        try { return json(await promosFlujo.parte(env, url.searchParams.get('paso') || 'chequear', await req.json().catch(() => []), url.searchParams.get('hasta'))); }
        catch (e) { return json({ error: String(e.message || e).slice(0, 300) }); }
      }
      if (path === '/promos/campana') return json(await promosApi.campana(env, url.searchParams.get('id') || ''));
      if (path === '/promos/reprecio' || path.startsWith('/promos/reprecio/')) return promosReprecio.handle(req, env, url);
      if (path === '/promos/estado') return json(await promos.estado(env));
      if (path === '/promos/simular' || path === '/promos/correr') {
        return new Response(promos.page(url.searchParams.get('key'), path === '/promos/correr' ? 'on' : 'simular'), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (path === '/promos/paso') {
        return json(await promos.paso(env, { nuevo: url.searchParams.get('nuevo') === '1', modo: url.searchParams.get('modo') }));
      }
      if (path === '/promos/ajustar') {
        return new Response(promos.pageAjuste(url.searchParams.get('key'), url.searchParams.get('lista')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (path === '/promos/ajustar/parte') {
        return json(await promos.ajusteParte(env, parseInt(url.searchParams.get('desde') || '0', 10) || 0, url.searchParams.get('modo'), url.searchParams.get('lista')));
      }
      if (path === '/promos/detalle') return json(await promos.detalle(env, url.searchParams.get('estado') || 'error'));
      if (path === '/promos/explorar') return json(await promos.explorar(env));
      if (path === '/promos/ver') return json(await promos.ver(env, normId(url.searchParams.get('item'))));

      if (path === '/titulos' || path.startsWith('/titulos/')) return titulos.handle(req, url, env, tnFetch);
      if (path.startsWith('/precios/promo')) return promosTn.handle(req, env, url);
      // Carrito abandonado por WhatsApp (src/carritos.js, 2/12/2026).
      if (path.startsWith('/mensajes/')) return mensajes.handle(req, env, url);
      // Cambiar stock en lote con simulación y deshacer (src/stock_lote.js, 7/12/2026).
      if (path === '/stock/lote' || path.startsWith('/stock/lote/')) return stockLote.handle(req, env, url);
      if (path === '/carritos') return new Response(carritos.page(url.searchParams.get('key')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/carritos/estado') return Response.json(await carritos.estado(env));
      if (path === '/carritos/resultados') { try { return Response.json(await carritos.resultados(env, Math.min(35, Number(url.searchParams.get('dias')) || 7))); } catch (e) { return Response.json({ error: String(e.message || e) }); } }
      if (path === '/carritos/correr' && req.method === 'POST') {
        const m = url.searchParams.get('modo') === 'on' ? 'on' : 'simular';
        return Response.json(await carritos.tick(env, m));
      }
      if (path === '/carritos/baja' && req.method === 'POST') return Response.json(await carritos.baja(env, url.searchParams.get('tel')));
      if (path === '/carritos/reanudar' && req.method === 'POST') return Response.json(await carritos.reanudar(env));
      if (path === '/carritos/quitar-baja' && req.method === 'POST') return Response.json(await carritos.quitarBaja(env, url.searchParams.get('tel')));

      return new Response('stock-alertas ok');
    } catch (e) {
      console.error(e.stack || e);
      return new Response('error: ' + e.message, { status: 500 });
    }
  },

  async scheduled(event, env, ctx) {
    // Cada parte corre dentro de salud.vigilar (src/salud.js, 4/12/2026): si falla avisa por Telegram y queda anotado
    // para el parte diario. vigilar nunca tira error: si la parte falla devuelve null.
    const V = (m, fn) => salud.vigilar(env, m, fn);
    // Clientes de la mayorista a la lista "mayo" de Perfit: una vez por día, de 7 a 8 de la mañana (10 UTC),
    // de a tandas por minuto hasta terminar (src/mayo_perfit.js, 14/12/2026). Corre aparte para no frenar lo demás.
    // La primera carga arranca apenas se hace el deploy (hasta que mayo_perfit:inicial queda marcada); después solo a las 7.
    if (String(event.cron) === '* 0-2,10-23 * * *') ctx.waitUntil((async () => {
      if (new Date().getUTCHours() === 10 || !(await env.KV.get('mayo_perfit:inicial'))) await V('mayo_perfit', () => mayoPerfit.tick(env));
    })());
    // Cada 10 minutos: sincronización y el latido para el vigilante externo (salud.latido).
    if (event.cron === '*/10 * * * *') ctx.waitUntil(Promise.allSettled([V('sync', () => sync.tick(env)), salud.latido(env)]));
    else if (event.cron === '*/15 * * * *') ctx.waitUntil((async () => {
      await V('preguntas', () => preguntas.cron(env));
      // Hoja de envíos (src/envios_hoja.js, 4/12/2026).
      await V('envios_hoja', () => enviosHoja.tick(env));
      // Publicaciones moderadas o pausadas por ML (src/infracciones.js, 28/12/2026).
      await V('infracciones', () => infracciones.tick(env));
    })());
    else if (event.cron === '3,13,23,33,43,53 * * * *') ctx.waitUntil((async () => {
      // Carritos y mensajes de posventa (src/mensajes.js, 4/12/2026) en paralelo: uno no frena al otro.
      await Promise.allSettled([
        V('carritos', () => carritos.tick(env)),
        V('mensajes', () => mensajes.tick(env, false, 150, 'cron10')),
      ]);
    })());
    else if (String(event.cron) === '* 0-2,10-23 * * *') ctx.waitUntil((async () => {
      // Parte del bot cada 4 horas desde las 8:30 (src/salud.js).
      await salud.parteDiario(env, parteExtra).catch(e => console.error('parte diario', e.stack || e));
      // Primero las promos; cuando la corrida de promos del día ya terminó, avanza el reporte de publicidad.
      const r = await V('promos', () => promos.tick(env, event.cron));
      // Reglas nuevas de descuento sobre lo ya cargado (una vez, el día REPRECIO_FECHA, src/promos_reprecio.js).
      const rp = (r && r.nada) ? await V('promos', () => promosReprecio.tick(env)) : null;
      // Mismo precio en todas las promos de cada publicación (una vez, 17/12/2026, src/promos_alinear.js).
      if (r && r.nada && rp && rp.nada) await V('promos', () => promosAlinear.tick(env));
      if (r && r.nada && rp && rp.nada) {
        const rep = await V('publicidad_reporte', () => publicidadReporte.tick(env));
        // Después del reporte, las relámpago propias del día (src/relampago_propias.js).
        const rel = (rep && rep.nada) ? await V('relampago', () => relampagoPropias.tick(env)) : null;
        // Con promos, reporte y relámpago sin nada que hacer, revisa mensajes de posventa (cambios en pedidos, src/mensajes.js).
        if (rel && rel.nada && new Date().getUTCMinutes() % 10 !== 3) await V('mensajes', () => mensajes.tick(env, false, undefined, 'cron1'));
      }
    })());
    else ctx.waitUntil(V('alertas_stock', () => sweep(env)));
  },
};

// Líneas propias para el parte diario: cambios en pedidos de las últimas 24 horas.
async function parteExtra(env) {
  const L = [];
  // Calidad del número de WhatsApp de carritos (pedido de Tobias, 29/12/2026).
  if (env.WA_TOKEN && env.WA_PHONE_ID) {
    try {
      const q = await carritos.calidadWA(env);
      const r = String(q.quality_rating || '?').toUpperCase();
      const ic = r === 'GREEN' ? '🟢' : r === 'YELLOW' ? '🟡' : r === 'RED' ? '🔴' : '⚪';
      const nom = { GREEN: 'alta', YELLOW: 'media', RED: 'baja' }[r] || r.toLowerCase();
      L.push(`${ic} WhatsApp ${esc(q.display_phone_number || '')}: calidad ${nom}${q.messaging_limit_tier ? ' · límite ' + esc(String(q.messaging_limit_tier).replace('TIER_', '')) + ' por día' : ''}`);
    } catch (e) { L.push(`⚪ WhatsApp: no pude leer la calidad del número (${esc(String(e.message || e).slice(0, 80))})`); }
  }
  try {
    const desde = new Date(Date.now() - 864e5).toISOString();
    const r = await env.DB.prepare('SELECT COUNT(*) n, SUM(CASE WHEN hecho = 0 THEN 1 ELSE 0 END) pend FROM msj_cambios WHERE creado >= ?').bind(desde).first();
    if (r && r.n) L.push(`✏️ Cambios en pedidos (24 h): ${r.n} detectados, ${r.pend || 0} sin marcar como hechos en el tablero del depo.`);
  } catch (e) { /* la tabla todavía no existe */ }
  return L;
}

// ---------------------------------------------------------------- OAuth ML

function redirectUri(url) {
  return `${url.origin}/auth/callback`;
}

async function authCallback(url, env) {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !(await env.KV.get(`oauth_state:${state}`))) {
    return new Response('Autorización inválida o vencida. Volvé a entrar a /auth/start', { status: 400 });
  }
  await env.KV.delete(`oauth_state:${state}`);
  const tok = await tokenRequest(env, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(url),
  });
  if (String(tok.user_id) !== String(env.ML_SELLER_ID)) {
    return new Response(`Te logueaste con otra cuenta (${tok.user_id}). Tiene que ser ${env.ML_SELLER_ID}.`, { status: 400 });
  }
  await saveTokens(env, tok);
  return new Response('Listo, Mercado Libre quedó conectado. Ya podés cerrar esta pestaña.');
}

async function tokenRequest(env, params) {
  const body = new URLSearchParams({
    client_id: env.ML_CLIENT_ID,
    client_secret: env.ML_CLIENT_SECRET,
    ...params,
  });
  const r = await fetch(`${ML}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`OAuth ML ${r.status}: ${JSON.stringify(d)}`);
  return d;
}

async function saveTokens(env, tok) {
  await env.KV.put('ml_refresh', tok.refresh_token);
  const ttl = Math.max(60, (tok.expires_in || 21600) - 600);
  await env.KV.put('ml_access', tok.access_token, { expirationTtl: ttl });
}

let tokenMem = null; // token en memoria para no leer KV en cada pedido

async function getAccessToken(env, force = false) {
  if (!force) {
    if (tokenMem && tokenMem.exp > Date.now()) return tokenMem.t;
    const t = await env.KV.get('ml_access');
    if (t) { tokenMem = { t, exp: Date.now() + 10 * 60 * 1000 }; return t; }
  }
  const refresh = await env.KV.get('ml_refresh');
  if (!refresh) throw new Error('ML no está autorizado. Entrá a /auth/start?key=...');
  try {
    const tok = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: refresh });
    await saveTokens(env, tok);
    tokenMem = { t: tok.access_token, exp: Date.now() + 10 * 60 * 1000 };
    return tok.access_token;
  } catch (e) {
    // El refresh token se usa una sola vez: si otro proceso lo renovó justo antes, usamos el suyo.
    const t = await env.KV.get('ml_access');
    if (t && !force) return t;
    throw e;
  }
}

// ML dio de baja la consulta de varias publicaciones juntas /items?ids= (403 "ResourceDeprecated", noviembre 2026;
// el aviso decía migrar antes del 25/10/2026). El reemplazo es /items/bulk?ids=. Todos los módulos piden por mlGet,
// así que se cambia acá: se prueba /items/bulk y, si ML no lo acepta, se piden de a una con /items/{id}.
// Siempre devuelve el formato viejo: [{ code, body }].
async function mlGet(env, path) {
  const m = /^\/items\?ids=([^&]*)(.*)$/.exec(path);
  if (m) return mlItemsVarios(env, m[1].split(',').filter(Boolean), m[2]);
  return mlGetUno(env, path);
}

async function mlItemsVarios(env, ids, resto) {
  const attrs = (/[?&]attributes=([^&]*)/.exec(resto) || [])[1] || '';
  try {
    // /items/bulk con "attributes" devuelve solo el id (probado el 13/11/2026), así que se pide sin filtrar campos.
    // Responde [{ id, status_code, body }].
    const sinAttrs = resto.replace(/&attributes=[^&]*/g, '');
    const d = await mlGetUno(env, `/items/bulk?ids=${ids.join(',')}${sinAttrs}`);
    const lista = Array.isArray(d) ? d : Array.isArray(d && d.results) ? d.results : null;
    if (lista) {
      const norm = lista.map(x => (x && 'body' in x && ('code' in x || 'status_code' in x)) ? { code: x.code ?? x.status_code, body: x.body } : { code: 200, body: x });
      // Control: si se pidió stock o variantes, cada publicación tiene que traerlos. Si no, no se confía en /items/bulk
      // (un stock vacío se leería como 0 y mandaría alertas falsas).
      const pide = a => !attrs || attrs.split(',').includes(a);
      const ok = norm.every(x => x.code !== 200 || (x.body && x.body.id &&
        (!pide('available_quantity') || typeof x.body.available_quantity === 'number') &&
        (!pide('variations') || Array.isArray(x.body.variations))));
      if (ok) return norm;
      throw new Error('/items/bulk no trajo stock o variantes: ' + JSON.stringify(lista[0]).slice(0, 200));
    }
    throw new Error('formato desconocido de /items/bulk');
  } catch (e) {
    console.error('items bulk', String(e.message || e).slice(0, 200));
    const out = [];
    for (const id of ids) {
      try { out.push({ code: 200, body: await mlGetUno(env, `/items/${id}${attrs ? `?attributes=${attrs}` : ''}`) }); }
      catch (e2) { const c = /ML (\d+)/.exec(String(e2.message || '')); out.push({ code: c ? Number(c[1]) : 500, body: { id } }); }
    }
    return out;
  }
}

async function mlGetUno(env, path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken(env, attempt > 0);
    const r = await fetch(`${ML}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (r.status === 401 && attempt === 0) continue;
    if (!r.ok) throw new Error(`ML ${r.status} en ${path}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
}

// ------------------------------------------------------------- Umbrales

let thresholdsCache = null;
let thresholdsAt = 0;

// Planilla publicada como CSV con columnas: item_id, variacion_id, umbral, nombre
// - item_id: MLA123456789 (o solo el número)
// - variacion_id: vacío = aplica a la publicación (y a cada variación si tiene)
// - umbral: avisa cuando el stock es MENOR O IGUAL a este número
// Desde el 13/11/2026 los umbrales se guardan en KV (clave "umbrales_csv"), porque la planilla de Google
// publicada se borró y el bot quedó sin alertas sin que nadie se enterara. Si la clave está, se usa esa;
// si no, se lee la planilla de SHEET_CSV_URL como antes. Para cargar o cambiar los umbrales:
//   npx wrangler kv key put umbrales_csv --binding KV --path umbrales_planetafiesta_AAAA-MM-DD.csv --remote
async function loadThresholds(env) {
  if (thresholdsCache && Date.now() - thresholdsAt < 5 * 60 * 1000) return thresholdsCache;
  let texto = await env.KV.get('umbrales_csv');
  if (!texto) {
    try {
      if (!env.SHEET_CSV_URL) throw new Error('Falta SHEET_CSV_URL');
      const r = await fetch(env.SHEET_CSV_URL, { redirect: 'follow' });
      if (!r.ok) throw new Error(`No pude leer la planilla (${r.status})`);
      texto = await r.text();
    } catch (e) {
      // Avisa por Telegram como mucho una vez cada 6 horas, para que no se corte sin que nadie se entere.
      try {
        if (!(await env.KV.get('umbrales_aviso'))) {
          await env.KV.put('umbrales_aviso', '1', { expirationTtl: 6 * 3600 });
          await sendTelegram(env, `⚠️ <b>Las alertas de stock no están andando</b>: no pude leer los umbrales (${esc(String(e.message || e))}).`);
        }
      } catch (e2) { console.error('aviso umbrales', e2.message || e2); }
      throw e;
    }
  }
  const rows = parseCSV(texto.replace(/^\uFEFF/, ''));
  const header = (rows.shift() || []).map(h => h.trim().toLowerCase());
  const col = name => header.indexOf(name);
  const iItem = col('item_id'), iVar = col('variacion_id'), iThr = col('umbral');
  if (iItem < 0 || iThr < 0) throw new Error('La planilla tiene que tener las columnas item_id y umbral');
  const map = new Map();
  for (const row of rows) {
    const id = normId(row[iItem]);
    const thr = parseInt(String(row[iThr] || '').trim(), 10);
    if (!id || Number.isNaN(thr)) continue;
    const v = iVar >= 0 ? String(row[iVar] || '').trim() : '';
    map.set(v ? `${id}:${v}` : id, thr);
  }
  thresholdsCache = map;
  thresholdsAt = Date.now();
  return map;
}

function normId(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return '';
  return /^\d+$/.test(s) ? `MLA${s}` : s;
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

function defaultThreshold(env) {
  const n = parseInt(env.DEFAULT_THRESHOLD ?? '', 10);
  return Number.isNaN(n) ? null : n;
}

// ------------------------------------------------------------ Lógica

async function handleNotification(body, env) {
  // Preguntas de compradores: las atiende su propio módulo y no tienen nada que ver con el stock.
  if (body.topic === 'questions') return preguntas.onNotification(env, body);
  // Mensajes de posventa: cambios en pedidos (src/mensajes.js, 4/12/2026).
  if (body.topic === 'messages') return mensajes.onNotification(env, body);
  let itemIds = [];
  if (body.topic === 'items') {
    const m = String(body.resource || '').match(/MLA\d+/i);
    if (m) itemIds = [m[0].toUpperCase()];
  } else if (body.topic === 'orders_v2') {
    const order = await mlGet(env, body.resource);
    itemIds = [...new Set((order.order_items || []).map(oi => oi.item && oi.item.id).filter(Boolean))];
  }
  if (!itemIds.length) return;
  try {
    const th = await loadThresholds(env);
    const silent = !(await env.KV.get('init_done'));
    const st = await loadState(env);
    const alerts = [];
    for (const id of itemIds) {
      if (!isWatched(id, th, env)) continue;
      const item = await mlGet(env, `/items/${id}?include_attributes=all`);
      alerts.push(...(await evaluate(item, th, env, silent, st)));
    }
    await saveState(env, st);
    await sendAlerts(env, alerts);
  } finally {
    // Sincronización con Tiendanube: copia la venta al resto del grupo (no hace nada si está apagada).
    await sync.onMlItems(env, itemIds).catch(e => console.error('sync', e.stack || e));
  }
}

function isWatched(id, th, env) {
  if (defaultThreshold(env) !== null) return true;
  if (th.has(id)) return true;
  for (const k of th.keys()) if (k.startsWith(`${id}:`)) return true;
  return false;
}

// Todo el estado (qué ya se avisó) vive en UNA sola clave de KV,
// para no gastar el cupo diario de escrituras del plan gratis.
async function loadState(env) {
  return { data: JSON.parse((await env.KV.get('state')) || '{}'), dirty: false };
}
async function saveState(env, st) {
  if (st.dirty) await env.KV.put('state', JSON.stringify(st.data));
}

// Devuelve las alertas nuevas (solo cuando cambia el estado, para no repetir).
async function evaluate(item, th, env, silent, st) {
  const id = item.id;
  const def = defaultThreshold(env);
  const units = [];
  if (Array.isArray(item.variations) && item.variations.length) {
    for (const v of item.variations) {
      const thr = th.get(`${id}:${v.id}`) ?? th.get(id) ?? def;
      if (thr === null || thr === undefined) continue;
      const name = (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ');
      units.push({ key: `${id}:${v.id}`, varId: v.id, qty: v.available_quantity ?? 0, thr, variation: name || String(v.id) });
    }
  } else {
    const thr = th.get(id) ?? def;
    if (thr !== null && thr !== undefined) units.push({ key: id, varId: null, qty: item.available_quantity ?? 0, thr, variation: null });
  }

  const out = [];
  for (const u of units) {
    const level = u.qty <= 0 ? 'zero' : u.qty <= u.thr ? 'low' : null;
    const prev = st.data[u.key] || null;
    if (!level) {
      if (prev) { delete st.data[u.key]; st.dirty = true; } // se repuso
      continue;
    }
    if (prev === level) continue;
    st.data[u.key] = level; st.dirty = true;
    if (silent) continue; // primera pasada: solo registra cómo está todo
    // Avisamos si es nuevo, o si pasó de "poco" a "sin stock". De "sin" a "poco" (repuso algo) no molestamos.
    if (!prev || (prev === 'low' && level === 'zero')) {
      out.push({ id, title: item.title, permalink: item.permalink, status: item.status, ...u, level });
    }
  }
  return out;
}

// Relevamiento completo (13/11/2026): revisa TODAS las publicaciones de los umbrales sin mirar qué se avisó antes,
// manda al Telegram un resumen y un CSV con todo lo que está en o debajo del umbral, y deja guardado ese estado,
// así desde ahí solo avisa cambios nuevos. Va de a tramos de 700 publicaciones (límite del plan gratis).
const RELEV_TRAMO = 700;
async function relevamientoPaso(env, desde) {
  const th = await loadThresholds(env);
  const ids = [...new Set([...th.keys()].map(k => k.split(':')[0]))];
  if (desde === 0) { await env.KV.put('relev_state', '{}'); await env.KV.put('relev_rows', '[]'); }
  const st = { data: JSON.parse((await env.KV.get('relev_state')) || '{}'), dirty: false };
  const rows = JSON.parse((await env.KV.get('relev_rows')) || '[]');
  const end = Math.min(ids.length, desde + RELEV_TRAMO);
  let errores = 0;
  for (let i = desde; i < end; i += 20) {
    const res = await mlGet(env, `/items?ids=${ids.slice(i, Math.min(i + 20, end)).join(',')}&attributes=id,title,permalink,status,available_quantity,variations,shipping`);
    for (const r of res) {
      if (r.code !== 200) { errores++; continue; }
      const full = !!(r.body.shipping && r.body.shipping.logistic_type === 'fulfillment');
      for (const a of await evaluate(r.body, th, env, false, st)) rows.push([a.id, a.varId || '', a.title, a.variation || '', a.qty, a.thr, a.level, a.status || '', full ? 'sí' : 'no']);
    }
  }
  await env.KV.put('relev_state', JSON.stringify(st.data));
  await env.KV.put('relev_rows', JSON.stringify(rows));
  if (end < ids.length) return { fin: false, siguiente: end, total: ids.length, encontradas: rows.length, errores };
  // Terminó: el estado del relevamiento pasa a ser el estado de las alertas.
  await env.KV.put('state', JSON.stringify(st.data));
  await env.KV.delete('sweep_cursor');
  const sin = rows.filter(r => r[6] === 'zero'), poco = rows.filter(r => r[6] === 'low');
  const q = x => '"' + String(x ?? '').replace(/"/g, '""') + '"';
  rows.sort((a, b) => (a[6] === b[6] ? 0 : a[6] === 'zero' ? -1 : 1) || String(a[2]).localeCompare(String(b[2])));
  const csv = '﻿' + ['Publicación;Variante ID;Título;Variante;Stock;Umbral;Estado stock;Estado en ML;Full']
    .concat(rows.map(r => [q(r[0]), q(r[1]), q(r[2]), q(r[3]), r[4], r[5], r[6] === 'zero' ? 'SIN STOCK' : 'Poco stock', q(r[7]), r[8]].join(';'))).join('\n');
  const fecha = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  await sendTelegram(env, `📋 <b>Relevamiento de stock completo</b>\n${ids.length} publicaciones revisadas.\n⛔ Sin stock: <b>${sin.length}</b>\n⚠️ Poco stock: <b>${poco.length}</b>\n\nEl detalle va en el archivo. Desde ahora solo aviso los cambios nuevos.`);
  await tgDoc(env, null, `relevamiento_stock_${fecha}.csv`, csv, `Todo lo que está en o debajo del umbral (${rows.length})`);
  return { fin: true, total: ids.length, sin_stock: sin.length, poco_stock: poco.length, errores };
}

// De lo relevado, avisa solo lo que se vendió HOY (bajó hoy) y no se avisó ya hoy (pedido de Tobias, 13/11/2026).
// "Hoy" = tuvo una venta en Mercado Libre desde las 0 h de Buenos Aires. Solo lee y manda avisos.
async function relevamientoHoy(env) {
  const rows = JSON.parse((await env.KV.get('relev_rows')) || '[]');
  if (!rows.length) return { error: 'Primero corré el relevamiento completo (/relevamiento).' };
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const desde = encodeURIComponent(`${hoy}T00:00:00.000-03:00`);
  const vendidos = new Set();
  let offset = 0, total = 0, paginas = 0;
  do {
    const d = await mlGet(env, `/orders/search?seller=${env.ML_SELLER_ID}&order.date_created.from=${desde}&sort=date_desc&limit=50&offset=${offset}`);
    total = (d.paging && d.paging.total) || 0;
    for (const o of d.results || []) for (const oi of o.order_items || []) {
      const it = oi.item || {};
      if (it.id) { vendidos.add(it.id); if (it.variation_id) vendidos.add(`${it.id}:${it.variation_id}`); }
    }
    offset += 50; paginas++;
  } while (offset < total && paginas < 35);
  const ya = new Set(YA_AVISADAS_HOY);
  const avisar = rows.filter(r => {
    const key = r[1] ? `${r[0]}:${r[1]}` : r[0];
    const vendio = r[1] ? vendidos.has(key) : vendidos.has(r[0]);
    return vendio && !ya.has(key);
  }).map(r => ({ id: r[0], varId: r[1] || null, title: r[2], variation: r[3] || null, qty: r[4], thr: r[5], level: r[6], status: r[7] }));
  await sendAlerts(env, avisar);
  return { ventas_de_hoy: total, publicaciones_vendidas_hoy: vendidos.size, avisadas_ahora: avisar.length, ya_avisadas_antes_hoy: ya.size };
}

function relevamientoPage(key) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relevamiento de stock</title>
<style>body{font:16px system-ui;margin:16px;max-width:700px}button{font:inherit;padding:10px 16px}</style>
<h2>Relevamiento de stock completo</h2>
<p>Revisa todas las publicaciones con umbral, sin importar qué se avisó antes, y manda al Telegram un resumen y un archivo con todo lo que hay que reponer. Solo lee: no cambia nada en Mercado Libre.</p>
<button id="b">Empezar</button><p id="m"></p>
<script>
const key=${JSON.stringify(key || '')};
document.getElementById('b').onclick=async()=>{const m=document.getElementById('m');document.getElementById('b').disabled=true;let d=0;
while(true){m.textContent='Revisando... '+d;const r=await fetch('/relevamiento/paso?key='+encodeURIComponent(key)+'&desde='+d);if(!r.ok){m.textContent='Error: '+await r.text();return}
const j=await r.json();if(j.fin){m.textContent='Listo: '+j.sin_stock+' sin stock y '+j.poco_stock+' con poco stock. Te lo mandé al Telegram.';return}d=j.siguiente}};
</script>`;
}

// Cloudflare (plan gratis) permite ~50 pedidos externos por ejecución.
// Por eso la revisión va por tandas y guarda por dónde quedó.
async function sweep(env) {
  const th = await loadThresholds(env);
  let ids, budget;
  if (defaultThreshold(env) !== null) {
    ids = await listSellerItems(env);
    budget = 25;
  } else {
    ids = [...new Set([...th.keys()].map(k => k.split(':')[0]))];
    budget = 35;
  }
  const silent = !(await env.KV.get('init_done'));
  const st = await loadState(env);
  let start = parseInt((await env.KV.get('sweep_cursor')) || '0', 10);
  if (!(start < ids.length)) start = 0;
  const end = Math.min(ids.length, start + budget * 20);
  const alerts = [];
  let checked = 0, errors = 0;
  for (let i = start; i < end; i += 20) {
    const chunk = ids.slice(i, Math.min(i + 20, end));
    const res = await mlGet(env, `/items?ids=${chunk.join(',')}&attributes=id,title,permalink,status,available_quantity,variations`);
    for (const r of res) {
      if (r.code !== 200) { errors++; continue; }
      checked++;
      alerts.push(...(await evaluate(r.body, th, env, silent, st)));
    }
  }
  await saveState(env, st);
  if (silent && end >= ids.length) await env.KV.put('init_done', '1');
  if (end < ids.length) await env.KV.put('sweep_cursor', String(end));
  else if (start > 0) await env.KV.delete('sweep_cursor');
  await sendAlerts(env, alerts);
  return {
    revisadas: checked, errores: errors, alertas_nuevas: alerts.length,
    total_a_vigilar: ids.length,
    pendientes: ids.length - end,
    modo: silent ? (end >= ids.length ? 'primera pasada terminada: desde ahora avisa' : 'primera pasada silenciosa en curso') : 'normal',
    nota: end < ids.length ? 'El resto se revisa en la próxima corrida (o volvé a abrir /check).' : 'Revisión completa.',
  };
}

function mlSku(o) {
  if (!o) return '';
  if (o.seller_custom_field) return String(o.seller_custom_field).trim();
  const a = (o.attributes || []).find(x => x.id === 'SELLER_SKU');
  return a && a.value_name ? String(a.value_name).trim() : '';
}

// Una tanda del catálogo: 100 publicaciones. Usa "scan" porque ML no deja pasar de 1000 con offset.
async function catalogPart(env, scroll) {
  const sc = scroll ? `&scroll_id=${encodeURIComponent(scroll)}` : '';
  const d = await mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?search_type=scan&status=active&limit=100${sc}`);
  const ids = d.results || [];
  const total = (d.paging && d.paging.total) || 0;
  const rows = [];
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    const res = await mlGet(env, `/items?ids=${chunk.join(',')}&attributes=id,title,available_quantity,variations,seller_custom_field,attributes&include_attributes=all`);
    for (const r of res) {
      if (r.code !== 200) continue;
      const it = r.body;
      if (Array.isArray(it.variations) && it.variations.length) {
        for (const v of it.variations) {
          const name = (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ');
          rows.push([it.id, v.id, '', it.title, name, v.available_quantity ?? 0, mlSku(v) || mlSku(it)]);
        }
      } else {
        rows.push([it.id, '', '', it.title, '', it.available_quantity ?? 0, mlSku(it)]);
      }
    }
  }
  return { rows, total, leidas: ids.length, siguiente: ids.length && d.scroll_id ? d.scroll_id : null };
}

function catalogPage(key) {
  return `<!doctype html><meta charset="utf-8"><title>Catálogo ML</title>
<body style="font-family:system-ui;padding:24px;max-width:560px">
<h2>Armando el catálogo…</h2><p id="s">Empezando</p>
<script>
const key=${JSON.stringify(key)};
const q=v=>{v=String(v??'');return /[",\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
(async()=>{
  const lines=[['item_id','variacion_id','umbral','nombre','variacion','stock_actual','sku'].join(',')];
  let scroll='',leidas=0;
  try{
    while(scroll!==null){
      const r=await fetch('/catalogo/parte?key='+encodeURIComponent(key)+'&scroll='+encodeURIComponent(scroll));
      if(!r.ok) throw new Error(await r.text());
      const d=await r.json();
      d.rows.forEach(x=>lines.push(x.map(q).join(',')));
      leidas+=d.leidas;
      document.getElementById('s').textContent='Publicaciones leídas: '+leidas+' de '+d.total;
      scroll=d.siguiente;
    }
    const b=new Blob(['\\uFEFF'+lines.join('\\n')],{type:'text/csv'});
    const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='catalogo_ml.csv';a.click();
    document.querySelector('h2').textContent='Listo, se descargó catalogo_ml.csv';
  }catch(e){document.querySelector('h2').textContent='Hubo un error';document.getElementById('s').textContent=e.message}
})();
</script>`;
}

async function listSellerItems(env) {
  const ids = [];
  let scroll = null;
  for (let guard = 0; guard < 100; guard++) {
    const q = scroll ? `&scroll_id=${encodeURIComponent(scroll)}` : '';
    const d = await mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?search_type=scan&status=active&limit=100${q}`);
    if (!d.results || !d.results.length) break;
    ids.push(...d.results);
    scroll = d.scroll_id;
    if (!scroll) break;
  }
  return ids;
}


// ------------------------------------------------------------ Tiendanube

const TN_UA = 'PF stock-alertas (https://stock-alertas.pfstock.workers.dev)';

async function tnAuthCallback(url, env) {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !(await env.KV.get(`tn_state:${state}`))) {
    return new Response('Autorización inválida o vencida. Volvé a entrar a /tn/start', { status: 400 });
  }
  await env.KV.delete(`tn_state:${state}`);
  const r = await fetch('https://www.tiendanube.com/apps/authorize/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': TN_UA },
    body: JSON.stringify({ client_id: env.TN_CLIENT_ID, client_secret: env.TN_CLIENT_SECRET, grant_type: 'authorization_code', code }),
  });
  const d = await r.json().catch(() => ({}));
  if (!d.access_token || !d.user_id) return new Response('Tiendanube no devolvió el acceso: ' + JSON.stringify(d), { status: 400 });
  await env.KV.put('tn_token', d.access_token);
  await env.KV.put('tn_store', String(d.user_id));
  return new Response(`Listo, Tiendanube quedó conectado (tienda ${d.user_id}). Ya podés cerrar esta pestaña.`);
}

async function tnFetch(env, method, path, body) {
  // Aplicación a medida de Tiendanube: token y id de tienda cargados como secretos.
  // (Si no están, usa los que haya guardado la conexión por /tn/start.)
  const token = (env.TN_TOKEN || '').trim() || (await env.KV.get('tn_token'));
  const store = (env.TN_STORE_ID || '').trim() || (await env.KV.get('tn_store'));
  if (!token || !store) throw new Error('Tiendanube no está conectado: faltan TN_TOKEN y TN_STORE_ID');
  const r = await fetch(`https://api.tiendanube.com/v1/${store}${path}`, {
    method,
    headers: { Authentication: `bearer ${token}`, 'User-Agent': TN_UA, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 404 && method === 'GET') return null;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Tiendanube ${r.status}: ${d.description || d.message || JSON.stringify(d).slice(0, 200)}`);
  return d;
}

function tnText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  return v.es || Object.values(v)[0] || '';
}

// Una página de productos de Tiendanube, una fila por variante
async function tnPart(env, page) {
  const list = await tnFetch(env, 'GET', `/products?page=${page}&per_page=200&fields=id,name,variants`);
  const prods = Array.isArray(list) ? list : [];
  const rows = [];
  for (const p of prods) {
    for (const v of p.variants || []) {
      const vname = (v.values || []).map(tnText).filter(Boolean).join(' / ');
      rows.push([p.id, v.id, (v.sku || '').trim(), tnText(p.name), vname, v.stock == null ? 'sin control' : v.stock]);
    }
  }
  return { rows, productos: prods.length, siguiente: prods.length === 200 ? page + 1 : null };
}

// Detalles extra de Tiendanube (medidas y forma suelen estar en la descripción, no en el título)
async function tnDetailPart(env, page) {
  const list = await tnFetch(env, 'GET', `/products?page=${page}&per_page=50&fields=id,name,handle,description,variants,published`);
  const prods = Array.isArray(list) ? list : [];
  const rows = prods.map(p => {
    const txt = tnText(p.description).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
    const low = txt.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const med = [...new Set((low.match(/\d+(?:[.,]\d+)?\s*(?:x\s*\d+(?:[.,]\d+)?\s*)?(?:cm|cc|ml|mm|pulgadas|pulg|mts|metros?|lts?)\b/g) || []).map(x => x.replace(/\s+/g, ' ')))].slice(0, 8).join(' | ');
    const forma = ['cuadrad', 'redond', 'rectang', 'oval', 'hexagon'].filter(k => low.includes(k)).join(' | ');
    const dims = [...new Set((p.variants || []).map(v => [v.width, v.height, v.depth].filter(x => x && Number(x) > 0).join('x')).filter(Boolean))].slice(0, 4).join(' | ');
    return [p.id, tnText(p.name), tnText(p.handle), med, forma, dims, txt.slice(0, 300), p.published === false ? 'NO' : 'SI'];
  });
  return { rows, siguiente: prods.length === 50 ? page + 1 : null };
}

function detailPage(key) {
  return `<!doctype html><meta charset="utf-8"><title>Detalles Tiendanube</title>
<body style="font-family:system-ui;padding:24px;max-width:620px">
<h2>Leyendo detalles de Tiendanube…</h2><p id="s">Empezando</p>
<script>
const key=${JSON.stringify(key)};
const q=v=>{v=String(v??'');return /[",\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
(async()=>{try{
  const lines=[['tn_producto_id','nombre','handle','medidas_en_descripcion','forma_en_descripcion','dimensiones_variantes','descripcion','publicado'].join(',')];
  let page=1,n=0;
  while(page!==null){const r=await fetch('/tn/detalle?key='+encodeURIComponent(key)+'&page='+page);if(!r.ok)throw new Error(await r.text());const d=await r.json();d.rows.forEach(x=>lines.push(x.map(q).join(',')));n+=d.rows.length;document.getElementById('s').textContent='Productos leídos: '+n;page=d.siguiente;}
  const b=new Blob(['\\uFEFF'+lines.join('\\n')],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='tn_detalles.csv';a.click();
  document.querySelector('h2').textContent='Listo, se descargó tn_detalles.csv';
}catch(e){document.querySelector('h2').textContent='Hubo un error';document.getElementById('s').textContent=e.message}})();
</script>`;
}

function matchPage(key) {
  return `<!doctype html><meta charset="utf-8"><title>Emparejar ML y Tiendanube</title>
<body style="font-family:system-ui;padding:24px;max-width:620px">
<h2>Emparejando Mercado Libre con Tiendanube…</h2><p id="s">Empezando</p><pre id="r"></pre>
<script>
const key=${JSON.stringify(key)};
const st=t=>document.getElementById('s').textContent=t;
const q=v=>{v=String(v??'');return /[",\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
const norm=s=>String(s||'').trim().toUpperCase();
(async()=>{try{
  const ml=[];let scroll='',n=0;
  while(scroll!==null){const r=await fetch('/catalogo/parte?key='+encodeURIComponent(key)+'&scroll='+encodeURIComponent(scroll));if(!r.ok)throw new Error(await r.text());const d=await r.json();ml.push(...d.rows);n+=d.leidas;st('Mercado Libre: '+n+' de '+d.total+' publicaciones');scroll=d.siguiente;}
  const tn=[];let page=1;
  while(page!==null){const r=await fetch('/tn/parte?key='+encodeURIComponent(key)+'&page='+page);if(!r.ok)throw new Error(await r.text());const d=await r.json();tn.push(...d.rows);st('Tiendanube: '+tn.length+' variantes leídas');page=d.siguiente;}
  const bySku={};tn.forEach(t=>{const k=norm(t[2]);if(!k)return;(bySku[k]=bySku[k]||[]).push(t);});
  const used=new Set();let ok=0,rep=0;
  const lines=[['item_id','variacion_id','umbral','nombre','variacion','stock_ml','sku','tn_producto_id','tn_variante_id','tn_nombre','tn_variacion','stock_tn','emparejado'].join(',')];
  for(const m of ml){const k=norm(m[6]);const c=k?bySku[k]:null;let t=null,how='';
    if(c&&c.length===1){t=c[0];how='sku';ok++;used.add(t[1]);}else if(c&&c.length>1){how='sku repetido en TN';rep++;}
    lines.push([m[0],m[1],'',m[3],m[4],m[5],m[6],t?t[0]:'',t?t[1]:'',t?t[3]:'',t?t[4]:'',t?t[5]:'',how].map(q).join(','));}
  let solo=0;for(const t of tn){if(used.has(t[1]))continue;solo++;lines.push(['','','','','','',t[2],t[0],t[1],t[3],t[4],t[5],'solo en TN'].map(q).join(','));}
  const b=new Blob(['\\uFEFF'+lines.join('\\n')],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='emparejamiento_ml_tn.csv';a.click();
  document.querySelector('h2').textContent='Listo, se descargó emparejamiento_ml_tn.csv';
  st('');document.getElementById('r').textContent='Filas de ML: '+ml.length+'\\nEmparejadas por SKU: '+ok+'\\nSKU repetido en TN (revisar): '+rep+'\\nSin pareja en ML: '+(ml.length-ok-rep)+'\\nVariantes solo en Tiendanube: '+solo;
}catch(e){document.querySelector('h2').textContent='Hubo un error';st(e.message)}})();
</script>`;
}

// ----------------------------------------------------------- Telegram

// TELEGRAM_CHAT_ID puede tener varios ids separados por coma (ej: el grupo).
// COMMAND_CHAT_IDS (opcional, en wrangler.toml) suma chats que pueden dar órdenes sin recibir avisos.
function alertChats(env) {
  return String(env.TELEGRAM_CHAT_ID || '').split(',').map(x => x.trim()).filter(Boolean);
}
function commandChats(env) {
  return [...alertChats(env), ...String(env.COMMAND_CHAT_IDS || '').split(',').map(x => x.trim()).filter(Boolean)];
}

async function tg(env, method, payload) {
  // Telegram limita cuántos mensajes se mandan por minuto a un mismo grupo (error 429 "Too Many Requests").
  // Si pasa, espera lo que pide Telegram (hasta 30 segundos) y reintenta, hasta 3 veces (7/12/2026).
  for (let intento = 0; ; intento++) {
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json().catch(() => ({}));
    if (d.ok) return d;
    const espera = d.error_code === 429 ? Number((d.parameters && d.parameters.retry_after) || 5) : 0;
    if (espera && espera <= 30 && intento < 3) { await new Promise(res => setTimeout(res, (espera + 1) * 1000)); continue; }
    throw new Error(`Telegram ${method}: ${JSON.stringify(d)}`);
  }
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatAlert(a) {
  const head = a.level === 'zero' ? '⛔ <b>SIN STOCK</b>' : '⚠️ <b>Poco stock</b>';
  const title = a.permalink ? `<a href="${esc(a.permalink)}">${esc(a.title)}</a>` : esc(a.title);
  const lines = [head, title];
  if (a.variation) lines.push(`Variación: ${esc(a.variation)}`);
  lines.push(`Quedan <b>${a.qty}</b> (umbral ${a.thr})`);
  if (a.status && a.status !== 'active') lines.push(`Estado en ML: ${esc(a.status)}`);
  // Esta línea la usa el bot para saber qué modificar cuando le responden al aviso.
  lines.push(`<code>${esc(a.id)}${a.varId ? ' v' + esc(a.varId) : ''}</code>`);
  return lines.join('\n');
}

function stockButtons(id, varId) {
  const v = varId || '0';
  return { inline_keyboard: [[1, 10, 20].map(n => ({ text: `+${n}`, callback_data: `a|${id}|${v}|${n}` }))] };
}

async function sendTelegram(env, text, extra = {}, chatId = null) {
  const chats = chatId ? [chatId] : alertChats(env);
  for (const c of chats) {
    await tg(env, 'sendMessage', { chat_id: c, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }
}

// Cada aviso va como mensaje individual con los botones para sumar stock (pedido de Tobias, 13/11/2026).
// Como el plan gratis corta en 50 pedidos por ejecución, se mandan hasta 10 por vez; el resto queda en cola
// (KV "alertas_pend") y sale en la próxima revisión, antes que los nuevos.
const ALERTAS_POR_VEZ = 10;
async function sendAlerts(env, alerts) {
  let pend = [];
  try { pend = JSON.parse((await env.KV.get('alertas_pend')) || '[]'); } catch { pend = []; }
  const cola = [...pend, ...(alerts || [])];
  if (!cola.length) return;
  const ahora = cola.slice(0, ALERTAS_POR_VEZ), resto = cola.slice(ALERTAS_POR_VEZ);
  if (resto.length) await env.KV.put('alertas_pend', JSON.stringify(resto)); else if (pend.length) await env.KV.delete('alertas_pend');
  for (const a of ahora) {
    await sendTelegram(env, formatAlert(a) + '\n<i>Respondé +N o =N, o tocá un botón</i>', { reply_markup: stockButtons(a.id, a.varId) });
  }
}

// ---------------------------------------------------- Modificar stock en ML

async function mlSend(env, method, path, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken(env, attempt > 0);
    const r = await fetch(`${ML}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (r.status === 401 && attempt === 0) continue;
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const cause = (d.cause || []).map(c => c.message || c.code).filter(Boolean).join('; ');
      throw new Error(`${d.message || r.status}${cause ? ' (' + cause + ')' : ''}`);
    }
    return d;
  }
}

const mlPut = (env, path, body) => mlSend(env, 'PUT', path, body);

function varName(v) {
  return (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ') || String(v.id);
}

// op: '+' suma, '-' resta, '=' fija. Devuelve texto para responder.
async function changeStock(env, id, varId, op, n) {
  const item = await mlGet(env, `/items/${id}`);
  if (item.seller_id && String(item.seller_id) !== String(env.ML_SELLER_ID)) return '❌ Esa publicación no es de tu cuenta.';
  if (item.shipping && item.shipping.logistic_type === 'fulfillment') {
    return `❌ <b>${esc(item.title)}</b> está en Full: el stock lo maneja Mercado Libre y no se puede cambiar desde acá.`;
  }
  const hasVars = Array.isArray(item.variations) && item.variations.length;
  let current, label = esc(item.title);
  if (hasVars) {
    const v = item.variations.find(x => String(x.id) === String(varId));
    if (!v) return null; // falta elegir variación
    current = v.available_quantity ?? 0;
    label += ` · ${esc(varName(v))}`;
  } else {
    current = item.available_quantity ?? 0;
  }
  const next = op === '=' ? n : op === '+' ? current + n : current - n;
  if (!(next >= 0) || next > 99999) return `❌ El resultado (${next}) no es válido.`;
  if (hasVars) await mlPut(env, `/items/${id}/variations/${varId}`, { available_quantity: next });
  else await mlPut(env, `/items/${id}`, { available_quantity: next });
  return `✅ ${label}\nStock: ${current} → <b>${next}</b>`;
}

function parseAmount(t) {
  const m = String(t || '').trim().match(/^([+=\-]?)\s*(\d{1,5})$/);
  if (!m) return null;
  return { op: m[1] || '=', n: parseInt(m[2], 10) };
}

const AYUDA = [
  '<b>Cómo cambiar stock</b>',
  '• Respondé a un aviso con <code>+50</code> (suma), <code>-5</code> (resta) o <code>=80</code> (fija), o tocá un botón.',
  '• <code>/stock MLA123456 +50</code> para cualquier publicación. Si tiene variantes, te muestro botones para elegir.',
  '• <code>/stock MLA123456</code> muestra el stock actual.',
].join('\n');

async function handleTelegram(update, env) {
  // Botones
  if (update.callback_query) {
    const cq = update.callback_query;
    if (String(cq.data || '').startsWith('q|')) return preguntas.onCallback(env, cq); // grupo de preguntas
    const chatId = cq.message && cq.message.chat && cq.message.chat.id;
    if (!commandChats(env).includes(String(chatId))) {
      return tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'No autorizado' });
    }
    const [kind, id, v, num] = String(cq.data || '').split('|');
    const op = kind === 'a' ? '+' : kind === 's' ? '=' : kind === 'p' ? '+' : kind === 'm' ? '-' : null;
    await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Procesando…' });
    if (!op) return;
    let msg;
    try { msg = await changeStock(env, id, v === '0' ? null : v, op, parseInt(num, 10)); }
    catch (e) { msg = `❌ ML rechazó el cambio: ${esc(e.message)}`; }
    return sendTelegram(env, msg || '❌ No encontré esa variación.', { reply_to_message_id: cq.message.message_id }, chatId);
  }

  const m = update.message || update.edited_message;
  if (!m || !m.chat) { console.log('telegram: update sin mensaje', Object.keys(update).join(',')); return; }
  const chatId = String(m.chat.id);
  const text = String(m.text || '').trim();

  // Registra chats nuevos para poder sacar su id con /telegram/chats
  const seen = JSON.parse((await env.KV.get('chats_seen')) || '{}');
  if (!seen[chatId]) {
    seen[chatId] = m.chat.title || [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || m.chat.username || '';
    await env.KV.put('chats_seen', JSON.stringify(seen));
  }

  // El grupo de preguntas tiene su propia lógica y no acepta órdenes de stock.
  if (preguntas.esGrupo(env, chatId)) return preguntas.onMessage(env, m);
  // El grupo de promos solo muestra el resumen (si ese chat además da órdenes de stock, sigue de largo).
  if (promos.esGrupo(env, chatId) && !commandChats(env).includes(chatId)) return promos.onMessage(env, m);

  const ok = commandChats(env).includes(chatId);
  console.log('telegram', JSON.stringify({ chatId, ok, text: text.slice(0, 40), permitidos: commandChats(env) }));
  if (!ok) {
    // Solo le dice su propio id, para poder autorizarlo. No muestra nada del negocio.
    if (text.startsWith('/')) await sendTelegram(env, `Este chat no está autorizado.\nSu id es: <code>${esc(chatId)}</code>`, {}, chatId);
    return;
  }
  const reply = (t, extra = {}) => sendTelegram(env, t, { reply_to_message_id: m.message_id, ...extra }, chatId);

  // Respuesta a un aviso: "+50", "=80", "-3"
  const amt = parseAmount(text);
  if (amt && m.reply_to_message) {
    const ref = String(m.reply_to_message.text || '').match(/(MLA\d+)(?: v(\d+))?\s*$/m);
    if (!ref) return reply('No encuentro qué publicación es. Respondé directo al aviso, o usá /stock MLA... +N');
    try { return reply((await changeStock(env, ref[1], ref[2] || null, amt.op, amt.n)) || '❌ No encontré esa variación.'); }
    catch (e) { return reply(`❌ ML rechazó el cambio: ${esc(e.message)}`); }
  }

  // Acepta con o sin barra: "/stock", "stock", "/ayuda", "ayuda"
  const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase().replace(/^\//, '');
  if (cmd === 'start' || cmd === 'ayuda' || cmd === 'help') return reply(AYUDA);

  if (cmd === 'stock') {
    const parts = text.split(/\s+/).slice(1);
    const id = normId(parts[0]);
    if (!id) return reply(AYUDA);
    const amount = parts.length > 1 ? parseAmount(parts.slice(1).join('')) : null;
    if (parts.length > 1 && !amount) return reply('No entendí la cantidad. Ejemplos: <code>+50</code>, <code>-5</code>, <code>=80</code>');
    let item;
    try { item = await mlGet(env, `/items/${id}`); } catch (e) { return reply(`❌ No encontré ${esc(id)}.`); }
    const vars = Array.isArray(item.variations) ? item.variations : [];
    if (!amount) {
      const lines = [`<b>${esc(item.title)}</b>`];
      if (vars.length) vars.forEach(v => lines.push(`• ${esc(varName(v))}: ${v.available_quantity ?? 0}`));
      else lines.push(`Stock: ${item.available_quantity ?? 0}`);
      return reply(lines.join('\n'));
    }
    if (!vars.length) {
      try { return reply(await changeStock(env, id, null, amount.op, amount.n)); }
      catch (e) { return reply(`❌ ML rechazó el cambio: ${esc(e.message)}`); }
    }
    // Con variantes: botones para elegir cuál
    const kind = amount.op === '=' ? 's' : amount.op === '+' ? 'p' : 'm';
    const rows = vars.slice(0, 40).map(v => [{
      text: `${varName(v).slice(0, 40)} (${v.available_quantity ?? 0})`,
      callback_data: `${kind}|${id}|${v.id}|${amount.n}`,
    }]);
    const what = amount.op === '=' ? `dejar en ${amount.n}` : `${amount.op === '+' ? 'sumar' : 'restar'} ${amount.n}`;
    return reply(`<b>${esc(item.title)}</b>\n¿A qué variante le querés ${what}?`, { reply_markup: { inline_keyboard: rows } });
  }

  // Cualquier otra cosa: muestra la ayuda en vez de quedarse callado
  if (text) return reply(AYUDA);
}

const sync = makeSync({ mlGet, mlPut, tnFetch, sendTelegram });
const stockLote = makeStockLote({ mlGet, mlPut, getAccessToken, ML });
const panel = makePanel({ stockLote, sendTelegram, extra: makePanelExtra({ mlGet, mlSend, getAccessToken, tnFetch, ML }) });
const preguntas = makePreguntas({ mlGet, mlSend, tg, tnFetch });
const promos = makePromos({ mlGet, mlSend, sendTelegram });
const promosReprecio = makePromosReprecio({ mlGet, mlSend, sendTelegram });
const cuotas = makePublicacionesCuotas({ mlGet });
const exportar = makePublicacionesExportar({ mlGet });
const familias = makePublicacionesFamilias({ mlGet });
const acciones = makePublicacionesAcciones({ mlGet, mlSend });
const variantes = makePublicacionesVariantes({ mlGet, mlSend });
const nueva = makePublicacionesNueva({ mlGet, mlSend });
const dejar = makePublicacionesDejar({ mlGet, mlSend });
const promosApi = makePromosApi({ mlGet });
const leer = makeLeer({ mlGet, adsFetch, tnFetch });
const deposito = makeDeposito({ mlGet });
const depositoPanel = makeDepositoPanel({ mlGet });
const mensajes = makeMensajes({ mlGet, sendTelegram });
const infracciones = makeInfracciones({ mlGet, sendTelegram });
const salud = makeSalud({ sendTelegram });
const imagenes = makeImagenes();
const promosFlujo = makePromosFlujo({ mlGet, mlSend });
const relampagoPrueba = makeRelampagoPrueba({ mlGet, mlSend });
const relampagoPropias = makeRelampagoPropias({ mlGet, mlSend, sendTelegram });
const promosAlinear = makePromosAlinear({ mlGet, mlSend, sendTelegram });

// Pedidos a la API de Mercado Ads: llevan api-version 2 y no cortan en error (devuelven el status).
async function adsFetch(env, method, path, body, apiVersion = '2') {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken(env, attempt > 0);
    const r = await fetch(`${ML}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'api-version': apiVersion },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401 && attempt === 0) continue;
    const text = await r.text().catch(() => '');
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { ok: r.ok, status: r.status, data, text: text.slice(0, 500), full: text.slice(0, 20000) };
  }
}
const publicidad = makePublicidad({ adsFetch });
const publicidadMetricas = makePublicidadMetricas({ adsFetch });
const publicidadPausar = makePublicidadPausar({ adsFetch });
const publicidadReporte = makePublicidadReporte({ adsFetch, tgDoc, sendTelegram });
const campanasAds = makePublicidadCampanas({ adsFetch });
const adsExport = makePublicidadExportar({ adsFetch, mlGet });

// Manda un archivo de texto (CSV) a un chat de Telegram.
async function tgDoc(env, chatId, filename, content, caption = '') {
  const fd = new FormData();
  fd.append('chat_id', String(chatId || alertChats(env)[0]));
  if (caption) fd.append('caption', caption);
  fd.append('document', new Blob([content], { type: 'text/csv' }), filename);
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendDocument`, { method: 'POST', body: fd });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw new Error(`Telegram sendDocument: ${JSON.stringify(d).slice(0, 200)}`);
  return d;
}
const ventas = makeVentas({ tnFetch });
const seoUrls = makeSeoUrls({ tnFetch });
const popup = makePopup();
const banners = makeBanners({ tnFetch });
const promosTn = makePromosTn({ tnFetch });
const carritos = makeCarritos({ tnFetch, sendTelegram });
const enviosHoja = makeEnviosHoja({ tnFetch });
// Clientes de la mayorista a la lista "mayo" de Perfit (src/mayo_perfit.js, 14/12/2026).
const mayoPerfit = makeMayoPerfit({ sendTelegram });

function json(obj) {
  return new Response(JSON.stringify(obj, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

// Exportado para pruebas
export const _test = { sendAlerts, relevamientoPaso, relevamientoHoy, parseCSV, normId, evaluate, loadThresholds, formatAlert, handleNotification, sweep, catalogPart, handleTelegram, parseAmount, sync, preguntas, promos };
