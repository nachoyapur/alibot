// Prueba del módulo de preguntas con ML, Claude y Telegram simulados.
import { DatabaseSync } from 'node:sqlite';
import worker, { _test } from './src/index.js';
const { preguntas } = _test;

const db = new DatabaseSync(':memory:');
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  first: async () => db.prepare(sql).get(...args) ?? null,
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
});
const DB = { prepare: sql => stmt(sql), batch: async list => { for (const x of list) await x.run(); } };

const VASOS = 'https://articulo.mercadolibre.com.ar/MLA-1128915699-vasos-doble-borde-stamping-dorado-200ml-x20u-_JM';
const items = {
  MLA1: { id: 'MLA1', title: 'Combo Kit Descartable X20', price: 15000, status: 'active', permalink: 'https://articulo.mercadolibre.com.ar/MLA-1', available_quantity: 30,
    variations: [{ id: 1, available_quantity: 12, attribute_combinations: [{ value_name: 'Rojo' }] }, { id: 2, available_quantity: 0, attribute_combinations: [{ value_name: 'Azul' }] }],
    attributes: [{ id: 'MATERIAL', name: 'Material', value_name: 'Polipapel' }, { id: 'SELLER_SKU', name: 'SKU', value_name: 'PF1' }] },
  MLA1128915699: { id: 'MLA1128915699', status: 'active', available_quantity: 40 },
  MLA1137045268: { id: 'MLA1137045268', status: 'paused', available_quantity: 0 },
  // Otras publicaciones propias, para el catálogo
  MLA50: { id: 'MLA50', title: 'Piñata Artesanal Personajes', status: 'active', available_quantity: 9, permalink: 'https://articulo.mercadolibre.com.ar/MLA-50-pinata-artesanal-_JM',
    variations: [{ id: 5, available_quantity: 4, attribute_combinations: [{ value_name: 'Toy Story' }] }, { id: 6, available_quantity: 0, attribute_combinations: [{ value_name: 'Frozen' }] }] },
  MLA51: { id: 'MLA51', title: 'Vasos Toy Story X10 Cumpleaños', status: 'active', available_quantity: 6, permalink: 'https://articulo.mercadolibre.com.ar/MLA-51-vasos-toy-story-_JM' },
  MLA52: { id: 'MLA52', title: 'Globo Toy Story Woody 18 Pulgadas', status: 'active', available_quantity: 3, permalink: 'https://articulo.mercadolibre.com.ar/MLA-52-globo-toy-story-_JM' },
  MLA53: { id: 'MLA53', title: 'Combo Descartable Cars X10', status: 'active', available_quantity: 5, permalink: 'https://articulo.mercadolibre.com.ar/MLA-53-cars-_JM' },
};
// Publicaciones del modelo nuevo: cada color es una publicación aparte de la misma familia
Object.assign(items, {
  MLA60: { id: 'MLA60', title: 'Kit Fiesta X20u Color Acanalado Champagne', family_name: 'Kit Fiesta X20u', price: 9000, status: 'active', available_quantity: 8, permalink: 'https://articulo.mercadolibre.com.ar/MLA-60-kit-champagne-_JM', attributes: [] },
  MLA61: { id: 'MLA61', title: 'Kit Fiesta X20u Color Doble Borde Dorado Lila', family_name: 'Kit Fiesta X20u', status: 'active', available_quantity: 7, permalink: 'https://articulo.mercadolibre.com.ar/MLA-61-kit-lila-_JM' },
  MLA62: { id: 'MLA62', title: 'Kit Fiesta X20u Color Doble Borde Dorado Negro', family_name: 'Kit Fiesta X20u', status: 'active', available_quantity: 2, permalink: 'https://articulo.mercadolibre.com.ar/MLA-62-kit-negro-_JM' },
});
// Publicaciones de catálogo: las opciones salen del producto de catálogo de ML
Object.assign(items, {
  MLA70: { id: 'MLA70', title: 'Combo X20 Acanalado Champagne', family_name: null, catalog_listing: true, catalog_product_id: 'P1', price: 9000, status: 'active', available_quantity: 5, permalink: 'https://articulo.mercadolibre.com.ar/MLA-70-champagne-_JM', attributes: [] },
  MLA71: { id: 'MLA71', title: 'Combo X20 Doble Borde Lila', catalog_listing: true, catalog_product_id: 'P2', status: 'active', available_quantity: 4, permalink: 'https://articulo.mercadolibre.com.ar/MLA-71-lila-_JM' },
});
const KIT_CAT_LILA = items.MLA71.permalink;
const PINATA = items.MLA50.permalink, VASOS_TS = items.MLA51.permalink, KIT_LILA = items.MLA61.permalink, KIT_NEGRO = items.MLA62.permalink;
const questions = {};
const q = (id, text, status = 'UNANSWERED', item = 'MLA1') => { questions[id] = { id, text, status, item_id: item, seller_id: 1, date_created: new Date().toISOString() }; return id; };
// Lo que "responde Claude" según el texto de la pregunta
const cerebro = [
  [/toy story/i, { tipo: 'tematica', respuesta: 'Por el momento no tenemos esa temática y no hacemos personalizados, solo los modelos publicados.', motivo: 'No está en esta publicación.', buscar: ['piñata toy story', 'toy story'] }],
  [/ositos/i, { tipo: 'tematica', respuesta: 'Por el momento no tenemos esa temática.', motivo: 'No está.', buscar: ['piñata ositos cariñosos', 'ositos cariñosos'] }],
  [/frozen/i, { tipo: 'tematica', respuesta: 'Por el momento no tenemos esa temática.', motivo: 'No está.', buscar: ['frozen'] }],
  [/kit lila de catalogo/i, { tipo: 'variantes', respuesta: `Sí, elegí el color Lila: ${KIT_CAT_LILA}`, motivo: 'Opción del catálogo.', buscar: [] }],
  [/plato lila/i, { tipo: 'variantes', respuesta: `El lila viene en el kit lila de esta misma publicación: ${KIT_LILA}`, motivo: 'Está en otra opción de la familia.', buscar: [] }],
  [/kit negro/i, { tipo: 'variantes', respuesta: `Sí, en negro: ${KIT_NEGRO}`, motivo: 'Familia.', buscar: [] }],
  [/rojo/i, { tipo: 'variantes', respuesta: 'Sí, en rojo tenemos stock.', motivo: 'La variante Rojo tiene 12.' }],
  [/saludo/i, { tipo: 'caracteristicas', respuesta: 'Hola! Son de polipapel. Saludos! Planeta Fiesta.', motivo: 'Material en características.' }],
  [/acanalados/i, { tipo: 'canales', respuesta: `Estos platos en Mercado Libre los tenemos únicamente en kit. Sueltos los conseguís en nuestros canales oficiales, en el buscador somos PLANETA FIESTA. Los vasos sí, te comparto el link: ${VASOS}`, motivo: 'Mezcla.' }],
  [/vasos/i, { tipo: 'link', respuesta: `Sí, te comparto el link: ${VASOS}`, motivo: 'Mapa de links.' }],
  [/postre/i, { tipo: 'link', respuesta: 'Sí: https://articulo.mercadolibre.com.ar/MLA-1137045268-plato-pastel-redondo-doble-borde-dorado-18cm-descartable-20u-_JM', motivo: 'Mapa.' }],
  [/otro link/i, { tipo: 'link', respuesta: 'Mirá https://articulo.mercadolibre.com.ar/MLA-999-otro-_JM', motivo: 'x' }],
  [/whatsapp/i, { tipo: 'variantes', respuesta: 'Escribinos al WhatsApp 11 5555 4444.', motivo: 'x' }],
  [/roto/i, { tipo: 'persona', respuesta: 'Lo sentimos mucho', motivo: 'Es un reclamo.' }],
  [/mayorista/i, { tipo: 'canales', respuesta: 'Para mayorista nos encontrás en nuestros canales oficiales, en el buscador somos PLANETA FIESTA.', motivo: 'Frase de canales.' }],
];
let tnQs = [], claudeN = 0, scans = 0, claudeFalla = false, claudeReq = null, respuestas = [], tgs = [], mlFalla = false;
const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); const method = opts.method || 'GET'; let m;
  if (url.includes('api.anthropic.com')) {
    if (claudeFalla) return J({ error: 'overloaded' }, 529);
    claudeReq = { headers: opts.headers, body: JSON.parse(opts.body) };
    const txt = claudeReq.body.messages[0].content;
    claudeN++;
    if (txt.includes('NO ESTÁ EN MERCADO LIBRE PERO SÍ')) {
      return J({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ tipo: 'canales', respuesta: 'Ese diseño no lo tenemos publicado. Podés consultarlo en nuestros canales oficiales, somos Planeta Fiesta.', motivo: 'Está en los canales oficiales.', buscar: [] }) }] });
    }
    if (txt.includes('OTRAS PUBLICACIONES PROPIAS ENCONTRADAS')) {
      const lista = txt.split('OTRAS PUBLICACIONES PROPIAS ENCONTRADAS')[1];
      const pin = (lista.match(/https:\S*MLA-50\S*variation=\d+/) || [PINATA])[0];
      return J({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ tipo: 'tematica', respuesta: `En esta no tenemos Toy Story, pero sí en la piñata artesanal: ${pin} También tenemos vasos: ${VASOS_TS}${/inventado/.test(txt) ? ' y https://articulo.mercadolibre.com.ar/MLA-999-inventado-_JM' : ''}`, motivo: lista.includes('Toy Story') ? 'Encontradas en el catálogo.' : 'x', buscar: [] }) }] });
    }
    const hit = cerebro.find(([re]) => re.test(txt.split('PUBLICACIÓN DONDE')[0]));
    return J({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(hit ? hit[1] : { tipo: 'persona', respuesta: '', motivo: 'No sé.' }) }] });
  }
  if (url.includes('api.tiendanube.com')) {
    tnQs.push(decodeURIComponent((url.match(/q=([^&]+)/) || [])[1] || ''));
    if (/ositos/i.test(decodeURIComponent(url))) return J([
      { id: 1, name: { es: 'Piñata Ositos Cariñosos Halloween' }, published: true, variants: [{ stock: 3, values: [] }] },
      { id: 2, name: { es: 'Piñata Ositos Cariñosos Oculta' }, published: false, variants: [{ stock: 9, values: [] }] },
      { id: 3, name: { es: 'Piñata Ositos Cariñosos Agotada' }, published: true, variants: [{ stock: 0, values: [] }] },
      { id: 4, name: { es: 'Vela Ositos' }, published: true, variants: [{ stock: null, values: [] }] },
    ]);
    return J({ code: 404, message: 'Not Found', description: 'Last page is 0' }, 404);
  }
  if (url.includes('api.telegram.org')) {
    const p = JSON.parse(opts.body); const metodo = url.split('/').pop();
    tgs.push({ metodo, ...p });
    return J({ ok: true, result: { message_id: 1000 + tgs.length } });
  }
  if (url.endsWith('/answers') && method === 'POST') {
    if (mlFalla) return J({ message: 'question already answered' }, 400);
    const b = JSON.parse(opts.body); respuestas.push(b); questions[b.question_id].status = 'ANSWERED'; return J({ id: b.question_id });
  }
  if (url.includes('/items/search?search_type=scan')) {
    scans++;
    return url.includes('scroll_id=') ? J({ results: [], paging: { total: 10 } }) : J({ results: ['MLA1', 'MLA50', 'MLA51', 'MLA52', 'MLA53', 'MLA60', 'MLA61', 'MLA62', 'MLA70', 'MLA71'], scroll_id: 'abc', paging: { total: 10 } });
  }
  if (url.includes('/questions/search')) return J({ questions: Object.values(questions).filter(x => x.status === 'UNANSWERED') });
  if ((m = url.match(/\/questions\/(\d+)/))) return questions[m[1]] ? J(questions[m[1]]) : J({}, 404);
  if ((url.includes('/items?ids=') || url.includes('/items/bulk?ids='))) return J(url.match(/ids=([^&]+)/)[1].split(',').map(i => items[i] ? { id: i, status_code: 200, body: items[i] } : { id: i, status_code: 404, body: {} }));
  if ((m = url.match(/\/products\/(P\d+)$/))) return m[1] === 'P1' ? J({ id: 'P1', pickers: [{ picker_id: 'COLOR', picker_name: 'Color', products: [{ product_id: 'P1', picker_label: 'Champagne' }, { product_id: 'P2', picker_label: 'Lila' }, { product_id: 'P3', picker_label: 'Negro' }] }] }) : J({}, 404);
  if ((m = url.match(/\/items\/(MLA\d+)\/description/))) return J({ plain_text: 'Platos y vasos de polipapel para tu fiesta.' });
  if ((m = url.match(/\/items\/(MLA\d+)\/prices/))) return J({ prices: [{ amount: 15000, conditions: {} }, { amount: 13000, conditions: { min_purchase_unit: 5 } }] });
  if ((m = url.match(/\/items\/(MLA\d+)/))) return items[m[1]] ? J(items[m[1]]) : J({ message: 'not found' }, 404);
  throw new Error('fetch no simulado: ' + method + ' ' + url);
};
const kv = new Map([['ml_access', 'AT']]);
const env = { DB, KV: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) },
  ML_SELLER_ID: '1', ML_CLIENT_ID: 'c', ADMIN_KEY: 'k', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '-100STOCK', COMMAND_CHAT_IDS: '77',
  ANTHROPIC_API_KEY: 'sk-test', TN_TOKEN: 'tn', TN_STORE_ID: '9', PREGUNTAS_CHAT_ID: '-100PREG', PREGUNTAS_MODE: 'off', PREGUNTAS_AUTO: '' };
const ctx = { waitUntil: p => (ctx.p = p) };
const notif = async id => { await worker.fetch(new Request('https://x/ml/notifications', { method: 'POST', body: JSON.stringify({ topic: 'questions', resource: `/questions/${id}`, user_id: 1, application_id: 'c' }) }), env, ctx); await ctx.p; };
const tgUpdate = async up => { await worker.fetch(new Request('https://x/telegram/webhook', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'k' }, body: JSON.stringify(up) }), env, ctx); await ctx.p; };
const boton = (data, chat = '-100PREG', mid = 1) => tgUpdate({ callback_query: { id: 'cb', data, from: { first_name: 'Tobi' }, message: { message_id: mid, chat: { id: chat } } } });
const fila = id => db.prepare('SELECT * FROM pregunta WHERE id = ?').get(id);
const take = () => { const t = tgs; tgs = []; return t; };
let fails = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'OK  ' : 'FALLA'} ${name}${extra ? '  → ' + String(extra).replace(/\n/g, ' ⏎ ').slice(0, 150) : ''}`); };

// 1. Apagado: no hace nada
await notif(q(101, 'Tenés en rojo?'));
ok('apagado no hace nada', take().length === 0 && respuestas.length === 0 && !claudeReq);

// 2. Encendido en borrador: manda a Telegram y no publica
env.PREGUNTAS_MODE = 'on';
await notif(101);
let t = take();
ok('manda el borrador al grupo de preguntas', t.length === 1 && t[0].chat_id === '-100PREG' && t[0].text.includes('Tenés en rojo?') && t[0].text.includes('Hola! Sí, en rojo tenemos stock.\nSaludos! Planeta Fiesta.') && t[0].text.includes('P101'), t[0] && t[0].text);
ok('con botones y sin publicar en ML', t[0].reply_markup.inline_keyboard[0].length === 2 && respuestas.length === 0 && fila(101).estado === 'pendiente');
ok('a Claude le llegan las reglas, la pregunta y la publicación', claudeReq.headers['x-api-key'] === 'sk-test' && claudeReq.body.model === 'claude-sonnet-5-5' && claudeReq.body.output_config.format.type === 'json_schema' && !claudeReq.body.tool_choice && !claudeReq.body.tools
  && claudeReq.body.system.includes('PLANETA FIESTA') && claudeReq.body.system.includes('Sí puede ir junto con links del mapa') && claudeReq.body.system.includes(VASOS) && /Rojo: 12/.test(claudeReq.body.messages[0].content) && /Azul: 0/.test(claudeReq.body.messages[0].content)
  && /Material: Polipapel/.test(claudeReq.body.messages[0].content) && !/SKU/.test(claudeReq.body.messages[0].content) && /desde 5 unidades/.test(claudeReq.body.messages[0].content));

// 3. Aviso repetido de ML: no duplica
await notif(101);
ok('aviso repetido no duplica', take().length === 0);

// 4. Aprobar publica el texto tal cual
await boton('q|ok|101');
t = take();
ok('aprobar publica en ML', respuestas.length === 1 && respuestas[0].question_id === 101 && respuestas[0].text === 'Hola! Sí, en rojo tenemos stock.\nSaludos! Planeta Fiesta.' && fila(101).estado === 'publicada' && fila(101).quien === 'Tobi');
ok('y marca el mensaje como publicado', t.some(x => x.metodo === 'editMessageText' && x.text.includes('Publicada</b> por Tobi')));
await boton('q|ok|101');
ok('doble clic no publica dos veces', respuestas.length === 1);

// 5. Si Claude pone el saludo y el cierre, no se duplican
await notif(q(102, 'con saludo: de qué material son?'));
ok('saludo y cierre no se duplican', fila(102).respuesta === 'Hola! Son de polipapel.\nSaludos! Planeta Fiesta.', fila(102).respuesta); take();

// 6. Links
await notif(q(103, 'venden solo los vasos?'));
ok('link del mapa, activo y con stock: sin advertencias', fila(103).avisos === '' && fila(103).respuesta.includes(VASOS)); take();
await notif(q(1031, 'solo platos acanalados y algo para tomar'));
ok('frase de canales junto con un link del mapa: sin advertencias y va a aprobar', fila(1031).avisos === '' && fila(1031).tipo === 'canales' && fila(1031).estado === 'pendiente' && fila(1031).respuesta.includes(VASOS) && fila(1031).respuesta.includes('PLANETA FIESTA'), fila(1031).avisos); take();
// 6b. Link general de una publicación con variantes: se cambia por el de la variante que nombra la respuesta o la pregunta
const P23 = 'https://articulo.mercadolibre.com.ar/MLA-1373362669-platos-doble-borde-dorado-23cm-x20u-fiestas-y-eventos-_JM';
items.MLA1373362669 = { id: 'MLA1373362669', title: 'Platos Doble Borde Dorado 23cm X20u', status: 'active', available_quantity: 30, permalink: P23,
  variations: [{ id: 81, available_quantity: 10, attribute_combinations: [{ id: 'COLOR_SECONDARY_COLOR', value_name: 'Rosa' }] },
               { id: 82, available_quantity: 10, attribute_combinations: [{ id: 'COLOR_SECONDARY_COLOR', value_name: 'Blanco' }] },
               { id: 83, available_quantity: 10, attribute_combinations: [{ id: 'COLOR_SECONDARY_COLOR', value_name: 'Negro' }] }] };
cerebro.unshift([/23 en blanco/i, { tipo: 'link', respuesta: `Sí, el de 23 cm en la variante Blanco: ${P23}`, motivo: 'Mapa.', buscar: [] }]);
cerebro.unshift([/23 negro/i, { tipo: 'link', respuesta: `Sí, te comparto el link: ${P23}`, motivo: 'Mapa.', buscar: [] }]);
cerebro.unshift([/23 cualquiera/i, { tipo: 'link', respuesta: `Sí, te comparto el link: ${P23}`, motivo: 'Mapa.', buscar: [] }]);
const BLANCO = P23 + '?attributes=COLOR_SECONDARY_COLOR%3AQmxhbmNv&picker=true';
await notif(q(1041, 'plato de 23 en blanco?'));
ok('link general con variante nombrada en la respuesta: va el link de esa variante', fila(1041).respuesta.includes(BLANCO) && fila(1041).avisos === '' && /variante Blanco/.test(fila(1041).motivo), fila(1041).respuesta + ' | ' + fila(1041).avisos); take();
await notif(q(1042, 'tenés el plato 23 negro?'));
ok('si la respuesta no nombra el color, lo toma de la pregunta', fila(1042).respuesta.includes('?attributes=COLOR_SECONDARY_COLOR%3ATmVncm8') , fila(1042).respuesta); take();
await notif(q(1043, 'plato 23 cualquiera'));
ok('si no sabe qué variante, deja el link y avisa', /abre en la primera variante/.test(fila(1043).avisos) && !fila(1043).respuesta.includes('attributes='), fila(1043).avisos); take();
await notif(q(104, 'tenés platos de postre sueltos?'));
ok('link a una publicación pausada: avisa', /no está activo o no tiene stock/.test(fila(104).avisos), fila(104).avisos); take();
await notif(q(105, 'pasame otro link'));
ok('link fuera del mapa: avisa', /no está en el mapa/.test(fila(105).avisos)); take();

// 7. Contactos
await notif(q(106, 'tienen whatsapp?'));
t = take();
ok('respuesta con contacto: avisa', /contacto/.test(fila(106).avisos) && t[0].text.includes('⚠️'));

// 8. Para una persona: sin respuesta propuesta, y se contesta respondiendo al mensaje
await notif(q(107, 'me llegó roto'));
t = take();
ok('reclamo va a una persona sin respuesta', fila(107).estado === 'persona' && !fila(107).respuesta && !t[0].text.includes('Lo sentimos') && t[0].reply_markup.inline_keyboard[0].length === 1);
await tgUpdate({ message: { message_id: 50, chat: { id: '-100PREG' }, from: { first_name: 'Ana' }, text: 'Hola! Escribinos por el chat de la compra y lo resolvemos.\nSaludos! Planeta Fiesta.', reply_to_message: { text: t[0].text.replace(/<[^>]+>/g, '') } } });
t = take();
ok('responder al mensaje pide confirmación antes de publicar', t.length === 1 && t[0].text.startsWith('¿Publico esto') && respuestas.length === 1 && t[0].reply_markup.inline_keyboard[0][0].callback_data === 'q|ed|107');
await boton('q|ed|107', '-100PREG', 51);
ok('confirmar publica el texto escrito a mano', respuestas.length === 2 && respuestas[1].text.startsWith('Hola! Escribinos por el chat') && fila(107).estado === 'publicada'); take();

// 9. Corregir un borrador y cancelar
await notif(q(108, 'hay en rojo todavía?'));
t = take();
await tgUpdate({ message: { message_id: 60, chat: { id: '-100PREG' }, from: { first_name: 'Ana' }, text: 'che esta respuesta está mal', reply_to_message: { text: t[0].text.replace(/<[^>]+>/g, '') } } });
await boton('q|xe|108', '-100PREG', 61);
ok('cancelar no publica el comentario', respuestas.length === 2 && fila(108).estado === 'pendiente' && fila(108).editado === null); take();
await tgUpdate({ message: { message_id: 62, chat: { id: '-100PREG' }, from: { first_name: 'Ana' }, text: 'hola a todos, cómo va' } });
ok('charla suelta en el grupo se ignora', take().length === 0);
await boton('q|no|108');
ok('"La contesto yo" cierra sin publicar', respuestas.length === 2 && fila(108).estado === 'descartada'); take();

// 10. Tipos que salen solos
env.PREGUNTAS_AUTO = 'variantes, link';
await notif(q(109, 'queda en rojo?'));
t = take();
ok('tipo habilitado sale solo y avisa al grupo', respuestas.length === 3 && fila(109).estado === 'publicada' && t.length === 1 && t[0].text.includes('Publicada sola') && !t[0].reply_markup);
await notif(q(110, 'venden los vasos sueltos?'));
ok('un tipo de borrador nunca sale solo aunque esté en la lista', respuestas.length === 3 && fila(110).estado === 'pendiente'); take();
await notif(q(111, 'tienen whatsapp para consultar?'));
ok('con advertencia tampoco sale solo', respuestas.length === 3 && fila(111).estado === 'pendiente'); take();
env.PREGUNTAS_AUTO = '';

// 11. Si Claude falla, la pregunta igual llega al grupo
claudeFalla = true;
await notif(q(112, 'hola?'));
t = take();
ok('si Claude falla va a una persona', fila(112).estado === 'persona' && t.length === 1 && /No pude armar la respuesta/.test(t[0].text));
claudeFalla = false;

// 12. Si ya la respondieron en ML, aprobar no publica
await notif(q(113, 'tenés rojo?')); take();
questions[113].status = 'ANSWERED';
await boton('q|ok|113');
ok('si ya estaba respondida en ML no publica', respuestas.length === 3 && fila(113).estado === 'descartada'); take();

// 13. Botón desde otro chat
await notif(q(114, 'rojo hay?')); take();
await boton('q|ok|114', '77');
ok('botón desde otro chat no publica', respuestas.length === 3 && fila(114).estado === 'pendiente'); take();

// 14. El cron encuentra las que no llegaron por aviso
q(115, 'venden mayorista?');
let r = await preguntas.revisar(env);
t = take();
ok('el cron levanta una pregunta perdida', r.procesadas === 1 && fila(115).tipo === 'canales' && fila(115).estado === 'pendiente' && t[0].text.includes('PLANETA FIESTA'), JSON.stringify(r));

// 15. Rutas
let res = await worker.fetch(new Request('https://x/preguntas/estado?key=k'), env, ctx);
const est = await res.json();
ok('/preguntas/estado', est.modo === 'encendido' && est.preguntas.publicada === 3 && est.ultimas.length > 5, JSON.stringify(est.preguntas));
res = await worker.fetch(new Request('https://x/preguntas/probar?key=k&item=MLA1&texto=' + encodeURIComponent('tenés en rojo?')), env, ctx);
const pr = await res.json();
ok('/preguntas/probar no avisa ni publica', pr.respuesta.startsWith('Hola! Sí, en rojo') && pr.que_haria.includes('Telegram') && take().length === 0 && respuestas.length === 3, JSON.stringify(pr));
res = await worker.fetch(new Request('https://x/preguntas/probar?item=MLA1&texto=x'), env, ctx);
ok('/preguntas sin clave', res.status === 401);
res = await worker.fetch(new Request('https://x/preguntas/links?key=k'), env, ctx);
const lk = await res.json();
ok('/preguntas/links', lk.length === 19 && lk.find(l => l.si_piden === 'Vasos sueltos').estado.startsWith('activa') && lk.find(l => l.si_piden.startsWith('Platos de postre')).estado.startsWith('NO'));

// 15b. Catálogo propio: se arma, busca, y la respuesta ofrece otras publicaciones
const cat = preguntas.catalogo;
await notif(q(120, 'tenés algo de toy story?'));
ok('sin catálogo armado usa la respuesta de siempre', fila(120).tipo === 'tematica' && !fila(120).respuesta.includes('MLA-50') && /Buscó en el catálogo.*nada/.test(fila(120).motivo), fila(120).motivo); take();
let c1 = await cat.paso(env, { nuevo: true });
ok('catálogo: primer paso lee la lista', c1.estado === 'armándose' && c1.total === 10 && scans === 1, JSON.stringify(c1));
c1 = await cat.paso(env);
ok('catálogo: segundo paso guarda las publicaciones', c1.listo && c1.publicaciones_guardadas === 10 && c1.con_familia === 3 && c1.de_catalogo === 2, JSON.stringify(c1));
const nScans = scans; c1 = await cat.paso(env);
ok('catálogo al día: no vuelve a leer ML', c1.listo && scans === nScans);
let enc = await cat.buscar(env, ['piñata toy story', 'toy story'], 'MLA1');
ok('buscar encuentra por título y por variante con stock', enc.length === 3 && enc[0].item === 'MLA50' && enc[0].variantes.join() === 'Toy Story' && enc.some(e => e.item === 'MLA51'), JSON.stringify(enc.map(e => e.item)));
ok('buscar no trae variantes sin stock ni palabras parecidas', (await cat.buscar(env, ['frozen'], 'MLA1')).length === 0 && (await cat.buscar(env, ['car'], 'MLA1')).every(e => e.item === 'MLA53') && (await cat.buscar(env, ['descartables cars'], 'MLA1')).length === 1);
items.MLA51.available_quantity = 0;
ok('buscar descarta lo que se quedó sin stock', (await cat.buscar(env, ['toy story'], 'MLA1')).every(e => e.item !== 'MLA51'));
items.MLA51.available_quantity = 6;
let nC = claudeN;
await notif(q(121, 'tenés algo de toy story? gracias'));
t = take();
ok('con catálogo ofrece las otras publicaciones, en dos vueltas de Claude', claudeN === nC + 2 && fila(121).respuesta.includes(PINATA) && fila(121).respuesta.includes(VASOS_TS) && fila(121).avisos === '', fila(121).avisos);
ok('y el link va directo a la variante que pidió', fila(121).respuesta.includes(`${PINATA}?variation=5 `) && enc[0].links_variantes[0].link === `${PINATA}?variation=5` && enc.find(e => e.item === 'MLA51').links_variantes.length === 0, fila(121).respuesta);
ok('y siempre pasa por aprobación (tipo link)', fila(121).tipo === 'link' && fila(121).estado === 'pendiente' && /Buscó en el catálogo.*3 publicaciones/.test(fila(121).motivo), fila(121).tipo + ' ' + fila(121).motivo);
ok('a Claude le llega la lista con las variantes', claudeReq.body.messages[0].content.includes(`- Piñata Artesanal Personajes | variantes con stock que coinciden: Toy Story | link general: ${PINATA}\n  link de la variante "Toy Story": ${PINATA}?variation=5`), claudeReq.body.messages[0].content.split('ENCONTRADAS')[1]);
env.PREGUNTAS_AUTO = 'tematica, variantes';
await notif(q(122, 'hay de toy story?'));
ok('con links del catálogo nunca sale sola', respuestas.length === 3 && fila(122).estado === 'pendiente'); take();
env.PREGUNTAS_AUTO = '';
await notif(q(123, 'toy story inventado?'));
ok('un link que no salió de la búsqueda se avisa', /no está en el mapa, en la familia de la publicación ni en lo que encontró/.test(fila(123).avisos), fila(123).avisos); take();
nC = claudeN;
await notif(q(124, 'tenés de frozen?'));
ok('si la búsqueda no encuentra nada no hay segunda vuelta', claudeN === nC + 1 && fila(124).tipo === 'tematica'); take();
res = await worker.fetch(new Request('https://x/preguntas/buscar?key=k&q=' + encodeURIComponent('toy story')), env, ctx);
ok('/preguntas/buscar', (await res.json()).length === 3);
res = await worker.fetch(new Request('https://x/preguntas/catalogo?key=k'), env, ctx);
ok('/preguntas/catalogo', res.status === 200 && (await res.text()).includes('catalogo/paso'));
q(125, 'otra de rojo?'); r = await preguntas.cron(env); take();
ok('el cron con preguntas no toca el catálogo', r.procesadas === 1 && !r.catalogo);
r = await preguntas.cron(env);
ok('el cron sin preguntas avanza el catálogo', r.procesadas === 0 && r.catalogo && r.catalogo.listo, JSON.stringify(r));

// 15c. Familias: las otras opciones de la publicación son publicaciones aparte
await notif(q(130, 'necesito el plato lila solo', 'UNANSWERED', 'MLA60'));
let cont = claudeReq.body.messages[0].content;
ok('a Claude le llegan las otras opciones de la familia', cont.includes('opción de la familia "Kit Fiesta X20u"') && cont.includes('es: Color Acanalado Champagne | link de esta opción: ') && cont.includes(`- Color Doble Borde Dorado Lila | stock 7 | ${KIT_LILA}`) && cont.includes('Color Doble Borde Dorado Negro | stock 2'), cont.split('Esta publicación es')[1]);
ok('el motivo dice cuántas opciones de la familia vio', /Otras opciones de esta publicación que vio: 2\./.test(fila(130).motivo), fila(130).motivo);
ok('el link de otra opción de la familia se acepta y pasa por aprobación', fila(130).avisos === '' && fila(130).respuesta.includes(KIT_LILA) && fila(130).tipo === 'link' && fila(130).estado === 'pendiente', fila(130).avisos + ' ' + fila(130).tipo); take();
items.MLA62.available_quantity = 0;
await notif(q(131, 'tienen el kit negro?', 'UNANSWERED', 'MLA60'));
ok('una opción de la familia sin stock: se avisa con el stock al momento', claudeReq.body.messages[0].content.includes('Color Doble Borde Dorado Negro | stock 0') && /no está en el mapa, en la familia/.test(fila(131).avisos), fila(131).avisos); take();
items.MLA62.available_quantity = 2;
await notif(q(132, 'hay en rojo?'));
ok('una publicación sin familia no cambia', !claudeReq.body.messages[0].content.includes('familia')); take();

// 15d. Armar de nuevo un borrador abierto
let nR = claudeN, nResp = respuestas.length;
await tgUpdate({ message: { message_id: 80, chat: { id: '-100PREG' }, from: { first_name: 'Ana' }, text: 'Rehacer', reply_to_message: { text: 'algo\nP130' } } });
t = take();
ok('responder "rehacer" arma de nuevo y edita el mensaje, sin publicar', claudeN === nR + 1 && respuestas.length === nResp && fila(130).estado === 'pendiente'
  && t.some(x => x.metodo === 'editMessageText' && x.text.includes(KIT_LILA) && x.reply_markup.inline_keyboard.length === 2) && t.some(x => x.metodo === 'sendMessage' && x.text.includes('Armada de nuevo')), JSON.stringify(t.map(x => x.metodo)));
nR = claudeN;
await boton('q|re|130');
t = take();
ok('el botón "Armar de nuevo" hace lo mismo', claudeN === nR + 1 && respuestas.length === nResp && t.some(x => x.metodo === 'editMessageText' && x.reply_markup.inline_keyboard[1][0].callback_data === 'q|re|130'));
nR = claudeN;
await boton('q|re|101');
ok('no rearma una pregunta ya publicada', claudeN === nR && fila(101).estado === 'publicada'); take();
await notif(q(133, 'hay rojo o no?')); t = take();
ok('los borradores nuevos traen el botón de armar de nuevo', t[0].reply_markup.inline_keyboard.length === 2 && t[0].reply_markup.inline_keyboard[0].length === 2 && t[0].reply_markup.inline_keyboard[1][0].text.includes('Armar de nuevo'));

// 15e. Reabrir una pregunta que alguien cerró con "La contesto yo" y sigue sin responder en ML
nR = claudeN; nResp = respuestas.length;
await tgUpdate({ message: { message_id: 90, chat: { id: '-100PREG' }, from: { first_name: 'Tobi' }, text: 'rehacer', reply_to_message: { text: 'x\nP108' } } });
t = take();
ok('"rehacer" reabre una cerrada a mano que sigue sin responder', claudeN === nR + 1 && fila(108).estado === 'pendiente' && fila(108).quien === null && respuestas.length === nResp && t.some(x => x.metodo === 'editMessageText' && x.reply_markup), fila(108).estado);
await tgUpdate({ message: { message_id: 91, chat: { id: '-100PREG' }, from: { first_name: 'Tobi' }, text: 'rehacer', reply_to_message: { text: 'x\nP113' } } });
t = take();
ok('si en ML ya está respondida no se reabre', fila(113).estado === 'descartada' && t.length === 1 && t[0].text.includes('ya está respondida en Mercado Libre'));
await boton('q|no|108'); take();
await tgUpdate({ message: { message_id: 92, chat: { id: '-100PREG' }, from: { first_name: 'Tobi' }, text: 'Hola! Sí, hay.\nSaludos! Planeta Fiesta.', reply_to_message: { text: 'x\nP108' } } });
t = take();
ok('a una cerrada a mano también se le puede mandar el texto', t.length === 1 && t[0].text.startsWith('¿Publico esto') && fila(108).estado === 'persona' && respuestas.length === nResp);
await boton('q|xe|108', '-100PREG', 93); take();

res = await worker.fetch(new Request('https://x/preguntas/ver?key=k&item=MLA60'), env, ctx);
const vr = await res.json();
ok('/preguntas/ver muestra la familia y las otras opciones', vr.familia_que_usa_el_bot === 'Kit Fiesta X20u' && vr.otras_opciones.length === 2 && vr.campos_de_ml.family_name === 'Kit Fiesta X20u', JSON.stringify(vr));

// 15f. Lo que no está en ML pero sí en Tiendanube: frase de canales, sin link
nR = claudeN;
await notif(q(140, 'tenés piñata de ositos cariñosos?'));
t = take();
ok('si no está en ML busca en Tiendanube y responde con la frase de canales', claudeN === nR + 2 && fila(140).tipo === 'canales' && fila(140).estado === 'pendiente' && fila(140).respuesta.includes('canales oficiales, somos Planeta Fiesta.') && !fila(140).respuesta.includes('buscador') && !/https?:/.test(fila(140).respuesta) && fila(140).avisos === '', fila(140).respuesta);
ok('con la frase suave, sin "en Mercado Libre no"', fila(140).respuesta.includes('no lo tenemos publicado. Podés consultarlo') && !/mercado libre no/i.test(fila(140).respuesta), fila(140).respuesta);
ok('solo cuenta lo publicado, con stock y que coincide', /En Tiendanube: Piñata Ositos Cariñosos Halloween\./.test(fila(140).motivo) && tnQs.includes('piñata ositos cariñosos'), fila(140).motivo);
nR = claudeN;
await notif(q(141, 'tenés de frozen?'));
ok('si tampoco está en Tiendanube, la respuesta de siempre', claudeN === nR + 1 && fila(141).tipo === 'tematica' && /En Tiendanube: nada\./.test(fila(141).motivo), fila(141).motivo); take();

cerebro.unshift([/desvio/i, { tipo: 'canales', respuesta: 'En Mercado Libre no lo tenemos, buscalo en nuestros canales oficiales, en el buscador somos PLANETA FIESTA.', motivo: 'x', buscar: [] }]);
await notif(q(142, 'desvio?'));
ok('si dice "en Mercado Libre no" o "buscalo" avisa', /desviar la venta/.test(fila(142).avisos), fila(142).avisos); take();

// 15g. Publicación de catálogo: ve las otras opciones del producto
await notif(q(150, 'tenés el kit lila de catalogo?', 'UNANSWERED', 'MLA70'));
cont = claudeReq.body.messages[0].content;
ok('publicación de catálogo: a Claude le llegan las otras opciones', cont.includes('Esta publicación es de catálogo') && cont.includes(`- Color: Lila | Combo X20 Doble Borde Lila | stock 4 | ${KIT_CAT_LILA}`) && !cont.includes('Negro'), cont.split('catálogo de Mercado Libre.')[1]);
ok('y su link se acepta', fila(150).avisos === '' && fila(150).respuesta.includes(KIT_CAT_LILA) && /Otras opciones de esta publicación que vio: 1\./.test(fila(150).motivo), fila(150).avisos + ' ' + fila(150).motivo); take();
res = await worker.fetch(new Request('https://x/preguntas/ver?key=k&item=MLA70'), env, ctx);
const vc = await res.json();
ok('/preguntas/ver en una de catálogo', vc.opciones_del_producto_de_catalogo.join() === 'Color: Lila,Color: Negro' && vc.otras_opciones.length === 1, JSON.stringify(vc));

// 16. El stock no cambió: órdenes de stock siguen andando en su chat y no en el de preguntas
await tgUpdate({ message: { message_id: 70, chat: { id: '77' }, text: '/stock MLA1' } });
t = take();
ok('el chat de stock sigue respondiendo /stock', t.length === 1 && t[0].chat_id === '77' && t[0].text.includes('Rojo: 12'));
await tgUpdate({ message: { message_id: 71, chat: { id: '-100PREG' }, text: '/stock MLA1 =5' } });
ok('el grupo de preguntas no acepta órdenes de stock', take().length === 0);

// 20/11/2026: si armar la respuesta falló dos veces, a la tercera la pregunta llega igual, para una persona
kv.set('preg_int:9001', '2');
await notif(q(9001, 'venden solo los vasos?'));
ok('tras dos fallas llega al grupo para una persona', fila(9001) && fila(9001).estado === 'persona' && /falló 2 veces/.test(fila(9001).motivo || ''), JSON.stringify(fila(9001))); take();
console.log(fails ? `\n${fails} pruebas fallaron` : '\nTodo OK');
process.exit(fails ? 1 : 0);
