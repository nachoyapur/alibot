// promos.js: suma las publicaciones a las promociones nuevas que ofrece Mercado Libre.
//
// Reglas (fijadas por Tobias):
//   1. Campañas donde el vendedor pone el precio (DEAL y la promo propia SELLER_CAMPAIGN): 10% sobre el
//      precio de lista, o 15% si el título de la publicación o de su familia dice "plato(s) de sitio".
//      Si ese precio queda fuera del rango que permite ML, no se hace nada.
//   2. Con aporte de Mercado Libre (SMART y MARKETPLACE_CAMPAIGN): se acepta tal como viene solo si la
//      parte a cargo del vendedor es 15% o menos.
//   3. Oferta relámpago (LIGHTNING): se usa el precio tope que permite ML y las unidades mínimas, solo si
//      ese descuento es 15% o menos. El tope es el `price` de la propuesta: es el mismo máximo que deja
//      poner la Central de promociones (verificado el 9/10/2026 con MLA1388937559).
//   4. Nunca más de 15% a cargo propio. La corrida diaria solo crea participaciones nuevas (POST): no
//      modifica ni borra ofertas, así que lo ya cargado no se toca.
//      La única excepción es el ajuste a mano (/promos/ajustar): baja el precio, solo dentro de la promo
//      propia y solo de las publicaciones de la lista de promos_ajustes.js, cuando Tobias toca "Aplicar".
//      Cyber Monday (2/11/2026): si el 10%/15% queda fuera del rango de ML, se usa el precio más cercano que
//      permite ML, solo si el descuento queda en 15% o menos.
//   5. Los demás tipos de promo (cupones, precios competitivos, por cantidad, etc.) no se tocan.
//
// PROMOS_MODE: "off" no hace nada, "simular" arma la lista y manda el resumen sin escribir en ML,
// "on" suma de verdad. No toca nada del stock ni de las preguntas.
// PROMOS_PRUEBA: con un número (por ejemplo "5"), en modo "on" suma como mucho esa cantidad por promo
// en cada corrida y el resto lo deja simulado. Vacío = sin límite.
//
// Relámpago con aporte de ML ("Relampago compartidas"): la API las lista sin fecha de inicio y rechaza el
// alta ("The start date cannot be null", prueba real del 9/10/2026). No se mandan: se hacen desde la página.
//
// Las propuestas con aporte cambian en el momento (ML las recalcula): antes de aceptar una se vuelve a
// leer, y después se compara el precio con el que ML la cargó contra el que se había leído.
//
// El plan gratis de Cloudflare corta en 50 pedidos externos por ejecución, así que la corrida se hace
// en pasos: cada paso guarda en la base por dónde va y el siguiente (cron o página) sigue desde ahí.

import { LISTAS } from './promos_ajustes.js';

const TOPE = 40;          // pedidos (ML + base) por paso
const BAJA_MAX = 12;      // ajustes de precio: % máximo que se puede bajar el precio de hoy
const RESERVA = 3;        // lo que se guarda para cerrar el paso
const MAX_PROPIO = 15;    // % máximo a cargo del vendedor (platos de sitio e individuales)
const MAX_PROPIO_RESTO = 10; // % máximo a cargo propio en el resto (simulador de costos, 14/12/2026)
export const PCT = 5;            // % en campañas de precio libre (antes 10; baja del 14/12/2026)
export const PCT_PLATO = 15;     // % si es plato de sitio: entre 15% y 18% (Tobias, 14/12/2026)
const PLATO_TOPE_REDONDO = 18;   // platos de sitio: el redondeo a 499/999 no pasa de 18%
const TOPE_REDONDO = 15;  // redondeo a 499/999: el descuento no pasa de esto (20 en platos de sitio)
const PLATO_MAX = 20;     // platos de sitio en promos de precio libre: pueden bajar hasta 20% para quedar en 499/999 (Tobias, 10/11/2026)
const HORA_UTC = 10 * 60;        // 7:00 de Buenos Aires (antes 8:10; cambio del 2/11/2026)
const ESPERA_MIN = 30;           // si ML falla seguido, espera esto y sigue (en vez de cortar)
const MAX_ESPERAS = 3;           // después de 3 esperas sin mejorar, recién ahí corta
const ORDEN = ['SELLER_CAMPAIGN', 'DEAL', 'MARKETPLACE_CAMPAIGN', 'SMART', 'LIGHTNING'];
const CON_APORTE = ['MARKETPLACE_CAMPAIGN', 'SMART'];

const TABLAS = [
  'CREATE TABLE IF NOT EXISTS promo_kv (k TEXT PRIMARY KEY, v TEXT)',
  `CREATE TABLE IF NOT EXISTS promo_cand (
    id INTEGER PRIMARY KEY AUTOINCREMENT, corrida TEXT NOT NULL, item TEXT NOT NULL, promo TEXT NOT NULL, tipo TEXT NOT NULL,
    nombre TEXT, ref TEXT NOT NULL DEFAULT '', datos TEXT, estado TEXT NOT NULL DEFAULT 'pend', clase TEXT, motivo TEXT,
    precio REAL, pct REAL, plato INTEGER NOT NULL DEFAULT 0, ts INTEGER)`,
  'CREATE UNIQUE INDEX IF NOT EXISTS promo_cand_u ON promo_cand (corrida, item, promo, ref)',
  'CREATE INDEX IF NOT EXISTS promo_cand_e ON promo_cand (corrida, estado)',
  'CREATE TABLE IF NOT EXISTS promo_ajuste (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, lista TEXT, item TEXT, antes REAL, despues REAL, accion TEXT, resultado TEXT)',
];

const num = v => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const r1 = x => Math.round(x * 10) / 10;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ');
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const coma = x => String(r1(x)).replace('.', ',');
const pausa = ms => new Promise(z => setTimeout(z, ms));
const fechaAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

// Pausa la corrida ESPERA_MIN minutos en vez de cortarla (pedido de Tobias, 2/11/2026). Devuelve false si ya
// se agotaron las esperas.
function esperar(st, porque) {
  st.esperas = (st.esperas || 0) + 1;
  if (st.esperas > MAX_ESPERAS) return false;
  st.esperaHasta = Date.now() + ESPERA_MIN * 60e3;
  st.errSeg = 0;
  st.avisos = st.avisos || [];
  st.avisos.push(`Pausa ${st.esperas} de ${MAX_ESPERAS}: ${porque}. Sigue sola a las ${horaAR(st.esperaHasta)}.`);
  return true;
}
const horaAR = ts => new Date(ts - 3 * 3600e3).toISOString().slice(11, 16);

// Precio "redondo" (pedido de Tobias, 10/11/2026): dentro de la banda de descuento permitida, preferir un precio
// final que termine en 499 o 999 (ej. 14.999, 9.499). Devuelve el más alto (el de menos descuento) que cumpla
// lo <= descuento <= hi y el rango de ML (mn/mx); si no hay ninguno, null y se usa el precio de siempre.
export function precioRedondo(orig, lo, hi, mn = null, mx = null) {
  if (!(orig > 0) || !(hi >= lo)) return null;
  const tope = Math.floor(orig * (100 - lo) / 100 + 1e-9);
  const piso = orig * (100 - hi) / 100 - 1e-9;
  if (tope < 499) return null;
  for (let c = Math.floor((tope - 499) / 500) * 500 + 499; c >= piso && c >= 499; c -= 500) {
    if (mx !== null && mx > 0 && c > mx) continue;
    if (mn !== null && mn > 0 && c < mn) break;
    return c;
  }
  return null;
}

// Escalones de ML (simulador de costos, 14/12/2026, montos con IVA): si el precio final cae en una de estas zonas
// ganamos menos que justo debajo del escalón, así que se baja al 999 de abajo. Dependen del peso que cobra ML.
// [peso hasta (g), fin de la zona, primer 499/999 de arriba que gana más]
const Z_ENVIO = [[300, 36620, 36999], [500, 37405, 37499], [1000, 38712, 38999], [2000, 39365, 39499], [3000, 40149, 40499], [5000, 42633, 42999], [10000, 45247, 45499]];
const Z_ENVIO2 = [[1000, 50652, 50999], [3000, 50913, 50999], [5000, 51436, 51499], [10000, 51828, 51999]];
// Cada zona: [desde, hasta, bajar a (999 de abajo), subir a (499/999 de arriba)].
export function zonasEvitar(pesoG, serv) {
  const w = pesoG > 0 ? pesoG : 2000; // sin peso cargado: 2 kg (lo típico en platos de sitio, individuales y vajilla)
  const de = arr => arr.find(x => w <= x[0]) || arr[arr.length - 1];
  const e1 = de(Z_ENVIO), e2 = de(Z_ENVIO2);
  return [[15000, serv ? 16813 : 16849, 14999, 16999], [24000, serv ? 24745 : 24760, 23999, 24999], [33000, e1[1], 32999, e1[2]], [50000, e2[1], 49999, e2[2]]];
}
// Peso que cobra ML (g): el mayor entre el real y el volumétrico (l×a×h / 4.000), de shipping.dimensions "LxAxH,peso".
export function pesoFacturable(it) {
  const m = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(String(it && it.shipping && it.shipping.dimensions || '').trim());
  if (!m) return null;
  return Math.max(Number(m[4]), Number(m[1]) * Number(m[2]) * Number(m[3]) / 4000 * 1000);
}
export const esServilleta = it => /^MLA413649$/.test(String(it && it.category_id || '')) || /\bservilletas?\b/.test(norm(it && it.title)) && !/\b(plato|individual|mantel|set)\b/.test(norm(it && it.title));
export const esIndividual = (...t) => t.some(x => /\bindividual(es)?\b/.test(norm(x)));
// Para Tobias los individuales también son platos de sitio (14/12/2026): mismas reglas de descuento.
export const esPDS = (...t) => esPlato(...t) || esIndividual(...t);

// Precio final de la promo propia y de las campañas de precio libre (reglas del 14/12/2026, Tobias):
//   - Apunta siempre al % de la regla (5%; 15% en platos de sitio) y redondea hacia abajo al 499/999.
//   - Puede ir hasta el tope (15%; 18% en platos de sitio) solo para: llegar al 499/999, salir de una zona de escalón
//     de ML, o entrar en el rango de precio que exige ML ("mejor 15% que nada").
//   - Si para salir de la zona habría que pasar el tope, sube al primer 499/999 de arriba de la zona (gana más).
export function precioPromo(orig, pct, { pesoG = null, serv = false, plato = false, mn = null, mx = null } = {}) {
  if (!(orig > 0)) return null;
  const tope = plato ? PLATO_TOPE_REDONDO : TOPE_REDONDO;
  const desc = p => (orig - p) / orig * 100;
  let t = orig * (100 - pct) / 100, nota = '';
  if (mx !== null && mx > 0 && t > mx) { t = mx; nota = 'ML pide más descuento'; }
  if (desc(t) > tope + 1e-9) return { precio: null, nota: `ML pide más de ${tope}% de descuento` };
  let c = Math.floor((t - 499) / 500) * 500 + 499;
  if (c < 499 || desc(c) > tope + 1e-9) { c = Math.floor(t); nota = [nota, 'sin redondear'].filter(Boolean).join(' · '); }
  for (const [a, b, dn, up] of zonasEvitar(pesoG, serv)) {
    if (c < a || c > b) continue;
    const dnOk = lim => desc(dn) <= lim + 1e-9 && !(mn !== null && mn > 0 && dn < mn);
    // Subir solo si sigue teniendo el % mínimo de la regla (la promo propia exige 5%: probado el 14/12/2026).
    const upOk = desc(up) >= pct - 1e-9 && up < orig && !(mx !== null && mx > 0 && up > mx);
    if (dnOk(tope)) { c = dn; nota = `bajado a ${dn} para no pasar ${a}`; }
    else if (upOk) { c = up; nota = `subido a ${up} para salir de la zona de ${a}`; }
    // Si no hay otra forma de salir de la zona, se baja igual hasta 20% (simulador de costos: gana más que en la zona).
    else if (dnOk(PLATO_MAX)) { c = dn; nota = `bajado a ${dn} para no pasar ${a} (más del tope: es la única forma de salir de la zona)`; }
    else return { precio: null, nota: `queda en la zona del escalón de ${a}` };
    break;
  }
  if (mx !== null && mx > 0 && c > mx) return { precio: null, nota: 'fuera del rango de ML' };
  if (mn !== null && mn > 0 && c < mn) return { precio: null, nota: 'fuera del rango de ML' };
  return { precio: c, pct: r2(desc(c)), nota };
}

export const esPlato = (...textos) => textos.some(t => /\bplatos? de sitio\b/.test(norm(t)));

// Tope de la parte propia en campañas con aporte y relámpago (14/12/2026): 15% en platos de sitio e individuales,
// 10% en el resto. Sin datos de la publicación, el tope más bajo.
const topePropio = info => (info && (esPlato(info.title, info.family_name) || esIndividual(info.title, info.family_name)) ? MAX_PROPIO : MAX_PROPIO_RESTO);
const claseAporte = (c, promo) => (c.stock || /relampago/.test(norm(promo && promo.name)) ? 'relampago' : 'aporte');
const refDe = c => String(c.offer_id || c.ref_id || c.start_date || '');
const saltar = (clase, motivo, extra = {}) => ({ sumar: false, clase, motivo, ...extra });

// Parte a cargo del vendedor (%) en una propuesta u oferta con aporte de ML.
// Toma lo que informa ML y, como control, lo que sale de los precios: se queda con el mayor.
function parteAporte(c, promo) {
  const b = (promo && promo.benefits) || {};
  const sp = num(c.seller_percentage) ?? num(b.seller_percent);
  if (sp === null) return null;
  const mp = num(c.meli_percentage) ?? num(b.meli_percent) ?? 0;
  const orig = num(c.original_price), precio = num(c.price);
  // ML informa los porcentajes sobre el descuento total redondeado a entero (9,408 + 4,592 = 14), pero el
  // descuento real sale de los precios (14,37%). La parte propia real es esa proporción del descuento real.
  let parte = sp;
  if (orig > 0 && precio > 0 && precio < orig) {
    const total = (orig - precio) / orig * 100;
    if (c.boosted_offer) {
      const calc = total - mp - (num(c.discount_meli_boosted_percentage) || 0);
      if (calc > parte + 0.5) parte = calc;
    } else if (sp + mp > 0) {
      const calc = total * sp / (sp + mp);
      if (calc > parte) parte = calc;
    }
  }
  return { parte, porPrecio: sp <= MAX_PROPIO && parte > MAX_PROPIO + 1e-9 };
}

// Decide qué hacer con una propuesta. `info` trae el título y la familia de la publicación.
export function decidir(tipo, c, promo, info) {
  const orig = num(c.original_price);
  if (tipo === 'DEAL' || tipo === 'SELLER_CAMPAIGN') {
    if (!(orig > 0)) return saltar('precio', 'sin precio de lista');
    if (c.sub_type && c.sub_type !== 'FLEXIBLE_PERCENTAGE') return saltar('precio', `precio no editable (${c.sub_type})`);
    if (num(c.meli_percentage) > 0) return saltar('precio', 'campaña de precio libre con aporte de ML: revisar a mano');
    if (!info || !info.title) return saltar('precio', 'no pude leer el título de la publicación', { error: true });
    const plato = esPDS(info.title, info.family_name);
    const pct0 = plato ? PCT_PLATO : PCT;
    const mn = num(c.min_discounted_price), mx = num(c.max_discounted_price);
    // Reglas del 14/12/2026: 5% (10% platos de sitio), 499/999 hacia abajo y sin caer en zonas de escalón de ML.
    const pp = precioPromo(orig, pct0, { pesoG: pesoFacturable(info), serv: esServilleta(info), plato, mn, mx });
    if (pp && pp.precio) {
      return { sumar: true, clase: 'precio', pct: pp.pct, plato, precio: pp.precio, redondo: !pp.nota, body: { promotion_id: promo.id, promotion_type: tipo, deal_price: pp.precio } };
    }
    // Sin precio posible dentro de 5–15% (15–18% en platos de sitio) o fuera de zona: no se suma.
    if (pp) return saltar('precio', /rango|descuento/.test(pp.nota) ? 'fuera del rango de ML' : pp.nota, { plato });
    const pct = pct0;
    const precio = r2(orig * (100 - pct) / 100);
    if ((mn !== null && mn > 0 && precio < mn) || (mx !== null && mx > 0 && precio > mx)) {
      // Cyber Monday (pedido de Tobias, 2/11/2026): si el 10% no entra en el rango de ML, usar el precio más
      // cercano que ML permite, siempre que el descuento quede en 15% o menos.
      // Black Friday también (Tobias, 26/11/2026). Dentro del 15%, se prefiere un precio terminado en 499/999.
      if (/\b(cyber|black)\b/.test(norm(promo && promo.name))) {
        const alt0 = mx !== null && mx > 0 && precio > mx ? mx : mn;
        const p0 = alt0 > 0 ? (orig - alt0) / orig * 100 : null;
        const red2 = p0 !== null && p0 > 0 ? precioRedondo(orig, p0, MAX_PROPIO, mn, mx) : null;
        const alt = red2 || alt0;
        const pAlt = alt > 0 ? (orig - alt) / orig * 100 : null;
        if (pAlt !== null && pAlt > 0 && pAlt <= MAX_PROPIO + 1e-9) {
          return { sumar: true, clase: 'precio', pct: r2(pAlt), plato, precio: r2(alt), body: { promotion_id: promo.id, promotion_type: tipo, deal_price: r2(alt) } };
        }
        return saltar('precio', 'fuera del rango de ML', { pct: pAlt !== null ? r2(pAlt) : pct, precio, plato });
      }
      return saltar('precio', 'fuera del rango de ML', { pct, precio, plato });
    }
    return { sumar: true, clase: 'precio', pct, plato, precio, body: { promotion_id: promo.id, promotion_type: tipo, deal_price: precio } };
  }
  if (CON_APORTE.includes(tipo)) {
    const clase = claseAporte(c, promo);
    if ('start_date' in c && !c.start_date) return saltar(clase, 'relámpago con aporte: ML no deja aceptarla por API, se hace desde la página');
    const p = parteAporte(c, promo);
    if (!p) return saltar(clase, 'ML no informa la parte a cargo del vendedor');
    const cap = topePropio(info);
    if (p.parte > cap + 1e-9) return saltar(clase, p.porPrecio ? `supera ${cap}% propio (calculado con los precios)` : `supera ${cap}% propio`, { pct: r2(p.parte) });
    const body = { promotion_id: promo.id, promotion_type: tipo };
    const ref = String(c.offer_id || c.ref_id || '');
    if (ref) body.offer_id = ref;
    const st = c.stock && num(c.stock.min);
    if (st > 0) body.stock = st;
    return { sumar: true, clase, pct: r2(p.parte), precio: num(c.price), plato: false, body, faltaRef: tipo === 'SMART' && !ref };
  }
  if (tipo === 'LIGHTNING') {
    if (!(orig > 0)) return saltar('relampago', 'sin precio de lista');
    const pr = num(c.price), tope = num(c.max_discounted_price);
    const mx = pr > 0 ? (tope > 0 ? Math.min(pr, tope) : pr) : tope;
    if (!(mx > 0)) return saltar('relampago', 'ML no informa el precio tope');
    if (mx > orig) return saltar('relampago', 'el precio tope es mayor al de lista');
    let parte = (orig - mx) / orig * 100;
    const cap = topePropio(info);
    if (parte > cap + 1e-9) return saltar('relampago', `supera ${cap}% propio`, { pct: r2(parte), precio: mx });
    const st = c.stock && num(c.stock.min);
    if (!(st > 0)) return saltar('relampago', 'ML no informa las unidades mínimas', { pct: r2(parte), precio: mx });
    // Precio terminado en 499/999 por debajo del tope de ML, sin pasar el 15% propio (Tobias, 10/11/2026).
    const red = precioRedondo(orig, Math.max(parte, 0), cap, num(c.min_discounted_price), mx);
    const precioR = red || mx;
    if (red) parte = (orig - red) / orig * 100;
    const body = { promotion_id: promo.id, promotion_type: tipo, deal_price: precioR, stock: st };
    const ref = String(c.offer_id || c.ref_id || '');
    if (ref) body.offer_id = ref;
    return { sumar: true, clase: 'relampago', pct: r2(parte), precio: precioR, redondo: !!red, plato: false, body };
  }
  return saltar('otro', 'tipo de promo no cubierto por las reglas');
}

// Parte propia (%) de una oferta ya cargada, para la verificación final.
export function parteOferta(tipo, it, promo) {
  if (CON_APORTE.includes(tipo)) {
    const p = parteAporte(it, promo);
    return p ? { clase: claseAporte(it, promo), pct: p.parte } : null;
  }
  if (tipo === 'LIGHTNING') {
    const orig = num(it.original_price), precio = num(it.price);
    if (!(orig > 0) || !(precio > 0)) return null;
    const boost = it.boosted_offer ? (num(it.discount_meli_boosted_percentage) || 0) : 0;
    return { clase: 'relampago', pct: (orig - precio) / orig * 100 - boost };
  }
  return null;
}

// Ajuste de precio pedido a mano (lista de promos_ajustes.js): qué hacer con una publicación para que
// en la promo propia quede con el precio `destino`. `arr` son las promos de la publicación según ML.
// Solo baja precios: nunca sube, y frena si la baja es de más de BAJA_MAX % sobre el precio de hoy.
export function decidirAjuste(promoId, destino, arr, bajaMax = BAJA_MAX) {
  const lista0 = Array.isArray(arr) ? arr : [];
  const e = lista0.find(x => x && x.id === promoId);
  if (!e) return { accion: 'nada', nota: 'no figura en la promo propia' };
  const orig = num(e.original_price), hoy = num(e.price) > 0 ? num(e.price) : null;
  const base = { estado: e.status, lista: orig, hoy: e.status === 'candidate' ? null : hoy };
  if (!(orig > 0)) return { ...base, accion: 'nada', nota: 'ML no informa el precio de lista' };
  if (!(destino > 0) || destino >= orig) return { ...base, accion: 'nada', nota: 'el precio pedido no es menor al de lista' };
  if (destino < orig * 0.5) return { ...base, accion: 'nada', nota: 'el precio pedido es menos de la mitad del de lista: revisar' };
  const barata = lista0.filter(x => x && x.id !== promoId && ['started', 'pending'].includes(x.status) && num(x.price) > 0 && num(x.price) < destino - 0.01 && !/COUPON/.test(String(x.type)))
    .sort((a, b) => a.price - b.price)[0];
  const ojo = barata ? `ojo: otra promo (${barata.name || (barata.type === 'LIGHTNING' ? 'Oferta relámpago' : barata.type)}) la deja en ${barata.price}` : '';
  const con = t => [t, ojo].filter(Boolean).join('. ');
  if (e.status === 'candidate') return { ...base, accion: 'sumar', nota: con('hoy no está en la promo propia: se suma con ese precio') };
  if (!['started', 'pending'].includes(e.status)) return { ...base, accion: 'nada', nota: `estado en la promo: ${e.status}` };
  if (!hoy) return { ...base, accion: 'nada', nota: 'ML no informa el precio de hoy en la promo' };
  if (Math.abs(hoy - destino) < 0.01) return { ...base, accion: 'nada', ya: true, nota: con('ya tiene ese precio') };
  if (destino > hoy) return { ...base, accion: 'nada', nota: con('hoy en la promo ya está más barata que el precio pedido') };
  if ((hoy - destino) / hoy * 100 > bajaMax) return { ...base, accion: 'nada', nota: `es una baja de más de ${bajaMax}% sobre el precio de hoy: revisar` };
  return { ...base, accion: 'cambiar', nota: ojo };
}

// Arma el texto del resumen (HTML de Telegram) con las filas agrupadas de la corrida.
export function armarResumen(st, filas) {
  const sim = st.modo !== 'on';
  const [, mes, dia] = st.dia.split('-');
  const L = [`🏷 <b>Promos ML ${Number(dia)}/${Number(mes)}</b>${sim ? ' · SIMULACIÓN, no se cargó nada' : (st.prueba ? ` · PRUEBA, hasta ${st.prueba} por promo` : '')}`];
  const hechas = filas.filter(f => f.estado === (sim ? 'sim' : 'ok'));
  const total = hechas.reduce((a, f) => a + f.n, 0);
  L.push('', `<b>${sim ? 'Se sumarían' : 'Sumadas'}: ${total}</b>`);
  const porPromo = new Map();
  for (const f of hechas) {
    const k = f.nombre || f.clase;
    const o = porPromo.get(k) || { n: 0, pl: 0 };
    o.n += f.n; o.pl += f.pl || 0; porPromo.set(k, o);
  }
  for (const [k, o] of porPromo) L.push(`• ${esc(k)}: ${o.n}${o.pl ? ` (${o.pl} al 15–18% por plato de sitio)` : ''}`);
  const mx = cl => Math.max(0, ...hechas.filter(f => f.clase === cl).map(f => f.mx || 0));
  if (hechas.some(f => f.clase === 'aporte' || f.clase === 'relampago')) {
    L.push(`Parte propia máxima: aportes ${coma(mx('aporte'))}%, relámpago ${coma(mx('relampago'))}%`);
  }
  const fuera = filas.filter(f => f.estado === 'skip');
  if (fuera.length) {
    const g = new Map();
    for (const f of fuera) {
      const k = /^supera 15%/.test(f.motivo || '') ? 'Superan 15% a cargo propio' : (f.motivo === 'fuera del rango de ML' ? 'Fuera del rango de precio de ML' : (f.motivo || 'sin motivo'));
      g.set(k, (g.get(k) || 0) + f.n);
    }
    L.push('', `<b>Quedaron afuera: ${fuera.reduce((a, f) => a + f.n, 0)}</b>`);
    for (const [k, n] of [...g].sort((a, b) => b[1] - a[1]).slice(0, 8)) L.push(`• ${esc(k)}: ${n}`);
  }
  const err = filas.filter(f => f.estado === 'error');
  if (err.length) {
    L.push('', `<b>Errores de ML: ${err.reduce((a, f) => a + f.n, 0)}</b>`);
    for (const f of err.sort((a, b) => b.n - a.n).slice(0, 5)) L.push(`• ${esc(String(f.motivo || '').slice(0, 140))}: ${f.n}`);
  }
  if (!sim) {
    const prueba = filas.filter(f => f.estado === 'sim').reduce((a, f) => a + f.n, 0);
    if (prueba) L.push('', `No se cargaron por el límite de prueba: ${prueba} (cumplen las reglas y quedan para la próxima corrida)`);
    const raras = filas.filter(f => f.estado === 'ok' && f.motivo).reduce((a, f) => a + f.n, 0);
    if (raras) L.push('', `Cargadas con un precio distinto al leído: ${raras} (ver /promos/detalle?estado=ok)`);
  }
  const pend = filas.filter(f => f.estado === 'pend').reduce((a, f) => a + f.n, 0);
  if (pend) L.push('', `Sin procesar: ${pend}`);
  const v = st.ver;
  if (v && v.n) {
    L.push('', v.over.length
      ? `⚠️ Verificación: ${v.nOver} ofertas con aporte o relámpago superan 15% propio (por ejemplo ${v.over.slice(0, 5).map(esc).join(', ')}). Este bot no las cargó ni las toca.`
      : `Verificación: ${v.n} ofertas con aporte o relámpago revisadas, ninguna supera 15% propio (máximo aportes ${coma(v.maxA)}%, relámpago ${coma(v.maxR)}%).`);
  }
  const cb = st.cob;
  if (cb && cb.filas && cb.filas.length) {
    const tot = cb.total || 0, pc = n => tot ? ` (${coma(100 * n / tot)}%)` : '';
    L.push('', `📊 <b>Publicaciones con la promo activa</b>${tot ? ` (de ${tot} activas)` : ''}`);
    L.push('<i>Elegibles = con la promo + propuestas sin sumar. Entre las sin sumar están también las que las reglas dejan afuera (parte propia de más de 15% en platos de sitio e individuales, o de más de 10% en el resto).</i>');
    for (const f of [...cb.filas].sort((a, b) => (b.activas || 0) - (a.activas || 0))) {
      if (f.error) { L.push(`• ${esc(f.nombre)}: no pude contar`); continue; }
      const eleg = (f.activas || 0) + (f.propuestas || 0);
      const pe = eleg ? ` · <b>${coma(100 * f.activas / eleg)}% de ${eleg} elegibles</b>` : '';
      const antes = f.pctAntes !== undefined && f.pctAntes !== null ? ` (antes ${coma(f.pctAntes)}%)` : '';
      L.push(`${f.cayo ? '⚠️' : '•'} ${esc(f.nombre)}: ${f.activas}${pc(f.activas)}${pe}${f.cayo ? antes : ''}${f.propuestas ? ` · ${f.propuestas} sin sumar` : ''}`);
    }
    const cay = cb.filas.filter(f => f.cayo);
    if (cay.length) L.push(`⚠️ <b>Bajó 10 puntos o más contra la corrida anterior:</b> ${cay.map(f => esc(f.nombre)).join(', ')}. Puede ser que algo no se esté cargando.`);
  }
  if (st.otros && st.otros.length) L.push('', `Promos de otros tipos que no toco: ${st.otros.slice(0, 6).map(esc).join(', ')}`);
  for (const a of (st.avisos || []).slice(0, 8)) L.push('', `⚠️ ${esc(a)}`);
  let t = L.join('\n');
  if (t.length > 3800) t = t.slice(0, 3800) + '…';
  return t;
}

export function makePromos(d) {
  const modo = env => { const m = String(env.PROMOS_MODE || '').trim().toLowerCase(); return m === 'on' ? 'on' : (m === 'simular' ? 'simular' : 'off'); };
  const ctxOf = env => ({ env, n: 0 });
  const libre = c => c.n < TOPE - RESERVA;
  const get = (c, path) => { c.n++; return d.mlGet(c.env, path); };

  let lista = false;
  async function db(c) {
    if (!c.env.DB) throw new Error('Falta la base de datos (DB) en wrangler.toml');
    if (!lista) { c.n++; await c.env.DB.batch(TABLAS.map(s => c.env.DB.prepare(s))); lista = true; }
    return c.env.DB;
  }
  const q = (c, sql, ...a) => { c.n++; return c.env.DB.prepare(sql).bind(...a); };
  const filasDe = async st => (await st.all()).results || [];
  const kvSet = (c, k, v) => q(c, 'INSERT OR REPLACE INTO promo_kv (k, v) VALUES (?, ?)', k, String(v)).run();

  async function leer(c) {
    const r = await filasDe(q(c, "SELECT k, v FROM promo_kv WHERE k IN ('estado', 'auto_dia', 'tick')"));
    const m = Object.fromEntries(r.map(x => [x.k, x.v]));
    let st = null;
    try { st = m.estado ? JSON.parse(m.estado) : null; } catch (e) { st = null; }
    return { st, autoDia: m.auto_dia || '', tick: m.tick || '' };
  }
  const enCurso = st => !!st && st.fase !== 'listo' && Date.now() - st.inicio < 4 * 3600e3;   // 7:00 a 11:00

  async function tomar(c) {
    const now = Date.now();
    const r = await q(c, "INSERT INTO promo_kv (k, v) VALUES ('lock', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(promo_kv.v AS INTEGER) < ?", String(now), now - 120000).run();
    return !!(r && r.meta && r.meta.changes);
  }
  const soltar = c => c.env.DB.prepare("UPDATE promo_kv SET v = '0' WHERE k = 'lock'").run().catch(() => {});

  function nuevo(m, manual) {
    const dia = fechaAR();
    return { corrida: manual ? `${dia} m${Date.now().toString(36)}` : dia, dia, manual: !!manual, modo: m, fase: 'promos',
      promos: [], otros: [], i: 0, sa: null, pg: 0, reint: 0, nCand: 0, hechas: 0, avisos: [], errSeg: 0, fallas: 0, inicio: Date.now() };
  }
  const aviso = (st, t) => { if (st.avisos.length < 12 && !st.avisos.includes(t)) st.avisos.push(t); };

  // Avisos directos al grupo HQ BOT (pedido de Tobias, 14/12/2026): la promo propia venció el 3/12 y solo figuraba
  // en el resumen. Ahora avisa aparte, una vez por día: si la promo propia ya no está, y si alguna promo o cupón
  // propio (SELLER_CAMPAIGN / SELLER_COUPON_CAMPAIGN) vence en los próximos 5 días.
  async function avisarVencimientos(c, todas, propia) {
    const env = c.env, hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const chat = String(env.SALUD_CHAT_ID || '').trim() || String(env.PROMOS_CHAT_ID || '').trim() || null;
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)').run();
    const unaVez = async k => (await env.DB.prepare('INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)').bind(`aviso_venc:${k}:${hoy}`, '1').run()).meta.changes > 0;
    const fecha = s => { const d = new Date(Date.parse(s) - 3 * 3600e3); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`; };
    const L = [];
    const viva = p => ['started', 'pending'].includes(String(p.status));
    if (propia && !todas.some(p => p.id === propia && viva(p)) && await unaVez(propia)) {
      L.push(`⚠️ <b>La promo propia (${esc(propia)}) ya no está activa.</b> Las publicaciones que no entran en campañas de ML quedan sin el 10%/15%. Hay que crear una nueva y pasarle el número a Claude.`);
    }
    for (const p of todas) {
      if (!viva(p) || !/^SELLER_(CAMPAIGN|COUPON_CAMPAIGN)$/.test(p.type) || !p.finish_date) continue;
      const dias = (Date.parse(p.finish_date) - Date.now()) / 86400e3;
      if (dias < 0 || dias > 5) continue;
      if (!(await unaVez(p.id))) continue;
      const que = p.type === 'SELLER_CAMPAIGN' ? 'La promo propia' : 'El cupón';
      L.push(`⏰ ${que} <b>${esc(p.name || p.id)}</b> (${esc(p.id)}) vence el <b>${fecha(p.finish_date)}</b>${p.id === propia ? '. Es la que llena el bot todos los días: hay que crear la que la reemplaza.' : '.'}`);
    }
    if (L.length && d.sendTelegram) { c.n++; await d.sendTelegram(env, '📣 <b>Promos y cupones</b>\n\n' + L.join('\n\n'), {}, chat); }
  }

  // Historial de cobertura (pedido de Tobias, 14/12/2026): por día y por campaña, cuántas publicaciones son elegibles
  // (con la promo activa + propuestas sin sumar) y cuántas tienen la promo. Compara con la última corrida anterior
  // y marca las campañas donde el % cayó 10 puntos o más, para detectar si algo dejó de cargarse.
  async function guardarCobertura(c, st) {
    const cb = st.cob; if (!cb || !cb.filas || !cb.filas.length) return;
    const DB = c.env.DB, dia = fechaAR();
    await DB.prepare(`CREATE TABLE IF NOT EXISTS promo_cobertura (dia TEXT, promo TEXT, nombre TEXT, activas INTEGER, propuestas INTEGER,
      PRIMARY KEY (dia, promo))`).run();
    const st2 = [];
    for (const f of cb.filas) {
      if (f.error || !f.id) continue;
      const prev = await DB.prepare('SELECT activas, propuestas, dia FROM promo_cobertura WHERE promo = ? AND dia < ? ORDER BY dia DESC LIMIT 1').bind(f.id, dia).first();
      const eleg = (f.activas || 0) + (f.propuestas || 0);
      f.elegibles = eleg; f.pct = eleg ? 100 * (f.activas || 0) / eleg : null;
      if (prev) {
        const e0 = (prev.activas || 0) + (prev.propuestas || 0);
        f.pctAntes = e0 ? 100 * (prev.activas || 0) / e0 : null;
        if (f.pct !== null && f.pctAntes !== null && f.pctAntes - f.pct >= 10) f.cayo = true;
      }
      st2.push(DB.prepare('INSERT OR REPLACE INTO promo_cobertura (dia, promo, nombre, activas, propuestas) VALUES (?,?,?,?,?)').bind(dia, f.id, f.nombre || '', f.activas || 0, f.propuestas || 0));
    }
    if (st2.length) { c.n++; await DB.batch(st2); }
  }

  // ------------------------------------------------------------ fases

  const FASES = {
    // 1. Qué promos hay para la cuenta.
    async promos(c, st) {
      let r;
      try { r = await get(c, `/seller-promotions/users/${c.env.ML_SELLER_ID}?app_version=v2`); }
      catch (e) {
        aviso(st, `ML rechazó la consulta de promociones: ${String(e.message).slice(0, 200)}. Si dice 403, puede faltar el permiso de promociones en la app de ML (activarlo en el DevCenter y volver a autorizar con /auth/start).`);
        st.fase = 'resumen'; return;
      }
      const todas = (r && r.results) || [];
      const vivas = todas.filter(p => ['started', 'pending'].includes(String(p.status)) && !(p.deadline_date && Date.parse(p.deadline_date) < Date.now()));
      st.promos = vivas.filter(p => ORDEN.includes(p.type))
        .sort((a, b) => ORDEN.indexOf(a.type) - ORDEN.indexOf(b.type))
        .map(p => ({ id: p.id, type: p.type, name: p.name || (p.type === 'LIGHTNING' ? 'Oferta relámpago' : p.type), benefits: p.benefits || null }));
      st.otros = [...new Set(vivas.filter(p => !ORDEN.includes(p.type)).map(p => `${p.name || p.id} (${p.type})`))];
      // Para la cobertura del resumen (5/12/2026): todas las campañas vivas, también las de tipos que no toca.
      st.todas = vivas.map(p => ({ id: p.id, type: p.type, name: p.name || (p.type === 'LIGHTNING' ? 'Oferta relámpago' : p.type) }));
      if (r && r.paging && r.paging.total > todas.length) aviso(st, `ML informa ${r.paging.total} promos y solo leí ${todas.length}.`);
      const propia = String(c.env.PROMOS_PROPIA || '').trim();
      if (propia && !todas.some(p => p.id === propia && ['started', 'pending'].includes(String(p.status)))) {
        aviso(st, `La promo propia (${propia}) ya no figura en ML. No creé una nueva: hay que definir cómo seguir.`);
      }
      await avisarVencimientos(c, todas, propia).catch(e => console.error('avisos vencimiento', e));
      await q(c, 'DELETE FROM promo_cand WHERE ts < ?', Date.now() - 21 * 86400e3).run();
      st.fase = 'candidatos'; st.i = 0; st.sa = null; st.pg = 0;
    },

    // 2. Propuestas (ítems candidatos) de cada promo. Se guardan en la base como pendientes.
    async candidatos(c, st) {
      const p = st.promos[st.i];
      if (!p) { st.fase = 'aplicar'; return; }
      const sig = () => { st.i++; st.sa = null; st.pg = 0; st.reint = 0; };
      let r;
      try {
        r = await get(c, `/seller-promotions/promotions/${p.id}/items?promotion_type=${p.type}&status=candidate&app_version=v2&limit=50${st.sa ? '&search_after=' + encodeURIComponent(st.sa) : ''}`);
      } catch (e) {
        // Un error 500 de ML suele ser pasajero: se reintenta la MISMA página hasta 2 veces (en la vuelta siguiente,
        // el cursor dura 5 minutos) antes de empezar de nuevo (14/12/2026: se cortaba "NAVIDAD" a mitad de camino).
        const es5xx = /\b5\d\d\b/.test(String(e.message));
        if (es5xx && st.sa && (st.r5 || 0) < 2) { st.r5 = (st.r5 || 0) + 1; return; }
        st.r5 = 0;
        // El cursor de ML vence a los 5 minutos: se reintenta una vez desde el principio de esa promo.
        if (!st.reint) { st.reint = 1; st.sa = null; st.pg = 0; return; }
        aviso(st, `No pude leer todas las propuestas de "${p.name}" (las que ya había leído se usan igual): ${String(e.message).slice(0, 160)}`);
        sig(); return;
      }
      st.r5 = 0;
      const res = ((r && r.results) || []).filter(x => x && x.id && (!x.status || x.status === 'candidate'));
      if (res.length) {
        const now = Date.now();
        c.n++;
        await c.env.DB.batch(res.map(x => c.env.DB.prepare(
          'INSERT OR IGNORE INTO promo_cand (corrida, item, promo, tipo, nombre, ref, datos, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(st.corrida, String(x.id), p.id, p.type, p.name, refDe(x), JSON.stringify(x), now)));
        st.nCand += res.length;
      }
      const sa = r && r.paging && (r.paging.search_after || r.paging.searchAfter);
      st.pg++;
      // ML filtra por estado después de paginar: una página puede venir vacía y haber propuestas más adelante.
      if (!sa || st.pg >= 80) { if (sa) aviso(st, `"${p.name}" tiene más de 4000 publicaciones: leí las primeras.`); sig(); }
      else st.sa = String(sa);
    },

    // 3. Decide cada propuesta y, con el modo en "on", la suma en ML.
    async aplicar(c, st) {
      const filas = await filasDe(q(c, "SELECT id, item, promo, tipo, ref, datos FROM promo_cand WHERE corrida = ? AND estado = 'pend' ORDER BY id LIMIT 40", st.corrida));
      if (!filas.length) { st.fase = 'verificar'; st.ver = { i: 0, s: 0, sa: null, pg: 0, n: 0, maxA: 0, maxR: 0, nOver: 0, over: [] }; return; }
      const real = st.modo === 'on' && modo(c.env) === 'on';

      // Títulos (y familia) de las publicaciones de campañas de precio libre.
      const info = new Map();
      const ids = [...new Set(filas.map(f => f.item))]; // todas: el tope de aporte/relámpago depende de la familia (14/12/2026)
      for (let i = 0; i < ids.length; i += 20) {
        try {
          const r = await get(c, `/items?ids=${ids.slice(i, i + 20).join(',')}&attributes=id,title,family_name`);
          for (const x of r || []) if (x && x.code === 200 && x.body) info.set(x.body.id, x.body);
        } catch (e) { /* quedan sin título: se anotan como error */ }
      }

      const upd = [];
      const anotar = (f, estado, dcs, motivo) => upd.push(c.env.DB.prepare(
        'UPDATE promo_cand SET estado = ?, clase = ?, motivo = ?, precio = ?, pct = ?, plato = ?, ts = ? WHERE id = ?')
        .bind(estado, dcs.clase || null, motivo ?? dcs.motivo ?? null, dcs.precio ?? null, dcs.pct ?? null, dcs.plato ? 1 : 0, Date.now(), f.id));
      const volcar = async () => { if (upd.length) { c.n++; await c.env.DB.batch(upd.splice(0)); } };

      const tope = real ? (parseInt(String(c.env.PROMOS_PRUEBA || '').trim(), 10) || 0) : 0;
      st.cuenta = st.cuenta || {};
      st.prueba = tope;
      let posts = 0;
      for (const f of filas) {
        const promo = st.promos.find(p => p.id === f.promo) || { id: f.promo, name: '' };
        let cand; try { cand = JSON.parse(f.datos); } catch (e) { cand = {}; }
        let dcs = decidir(f.tipo, cand, promo, info.get(f.item));
        if (!dcs.sumar) { anotar(f, dcs.error ? 'error' : 'skip', dcs); st.hechas++; continue; }
        if (!libre(c)) break;   // sin margen: lo que falta queda pendiente para el paso siguiente

        if (dcs.faltaRef) {
          // La propuesta con aporte se acepta con su identificador: si no vino en la lista, se busca en la publicación.
          try {
            const pr = await get(c, `/seller-promotions/items/${f.item}?app_version=v2`);
            const e = (Array.isArray(pr) ? pr : []).find(x => x && x.id === f.promo && x.status === 'candidate');
            const ref = e && (e.ref_id || e.offer_id);
            if (ref) dcs.body.offer_id = String(ref);
          } catch (e) { /* se anota abajo */ }
          if (!dcs.body.offer_id) { anotar(f, 'error', dcs, 'ML no informa el identificador de la propuesta'); st.hechas++; continue; }
        }

        if (!real) { anotar(f, 'sim', dcs, null); st.hechas++; continue; }
        if (tope && (st.cuenta[f.promo] || 0) >= tope) { anotar(f, 'sim', dcs, 'fuera de la prueba'); st.hechas++; continue; }

        if (CON_APORTE.includes(f.tipo)) {
          // ML recalcula estas propuestas en el momento: se vuelve a leer justo antes de aceptarla.
          let fresca = null;
          try {
            const r = await get(c, `/seller-promotions/promotions/${f.promo}/items?promotion_type=${f.tipo}&status=candidate&item_id=${f.item}&app_version=v2`);
            const ref = dcs.body.offer_id;
            fresca = ((r && r.results) || []).find(x => x && x.id === f.item && (!x.status || x.status === 'candidate') && (!ref || !(x.offer_id || x.ref_id) || (x.offer_id || x.ref_id) === ref)) || null;
          } catch (e) { fresca = null; }
          if (!fresca) { anotar(f, 'skip', dcs, 'la propuesta ya no está o cambió'); st.hechas++; continue; }
          const d2 = decidir(f.tipo, fresca, promo, info.get(f.item));
          if (!d2.sumar) { anotar(f, 'skip', d2, `${d2.motivo} (cambió desde que se leyó)`); st.hechas++; continue; }
          if (!d2.body.offer_id) d2.body.offer_id = dcs.body.offer_id;
          d2.total = (num(fresca.seller_percentage) || 0) + (num(fresca.meli_percentage) || 0);
          d2.propio = num(fresca.seller_percentage) || 0;
          dcs = d2;
        }

        // Último control antes de escribir: nunca más de 15% a cargo propio (20% en platos de sitio de precio libre, 10/11/2026).
        if (!(dcs.pct <= (dcs.clase === 'precio' ? PLATO_MAX : MAX_PROPIO) + 1e-9)) { anotar(f, 'skip', dcs, `supera ${dcs.clase === 'precio' ? PLATO_MAX : MAX_PROPIO}% propio`); st.hechas++; continue; }
        if (posts) await pausa(300);
        posts++;
        let err = null, resp = null;
        st.cuenta[f.promo] = (st.cuenta[f.promo] || 0) + 1;
        for (let intento = 0; intento < 2; intento++) {
          try { c.n++; resp = await d.mlSend(c.env, 'POST', `/seller-promotions/items/${f.item}?app_version=v2`, dcs.body); err = null; break; }
          catch (e) {
            err = String(e.message || e);
            // Un solo reintento, y solo si ML está ocupado o bloqueó la publicación un momento.
            if (intento === 0 && /429|423|locked|too many|timeout|temporar|50\d/i.test(err) && libre(c)) { await pausa(1200); continue; }
            break;
          }
        }
        st.hechas++;
        if (err === null) {
          // Control después de cargar: que ML la haya tomado con el precio que se leyó.
          let nota = null;
          const rp = num(resp && resp.price), ro = num(resp && resp.original_price) || num(cand.original_price);
          if (rp > 0 && dcs.precio > 0 && Math.abs(rp - dcs.precio) > 1) {
            nota = `ML la cargó a ${rp} y se esperaba ${dcs.precio}`;
            if (ro > 0 && rp < dcs.precio) {
              const real2 = (ro - rp) / ro * 100 * (dcs.total > 0 ? dcs.propio / dcs.total : 1);
              dcs.pct = r2(real2); dcs.precio = rp;
              if (real2 > MAX_PROPIO + 1e-9) aviso(st, `OJO: ML cargó ${f.item} en "${promo.name}" a ${rp}, más barato que lo leído. La parte propia quedaría en ${coma(real2)}%. Revisala en la Central de promociones.`);
            }
          }
          anotar(f, 'ok', dcs, nota); st.errSeg = 0;
        } else {
          anotar(f, 'error', dcs, err.slice(0, 160));
          // Rechazos de una publicación puntual (precio mínimo de la categoría, etc.) no son una falla de ML:
          // no cuentan para frenar la corrida (2/11/2026: 10 FINAL_PRICE_TOO_LOW seguidos la frenaron con 680 sin procesar).
          // Ojo: el código de estado se busca como palabra suelta, porque "3500" (precio) contiene "50x" (2/11/2026).
          const puntual = /FINAL_PRICE_TOO_LOW|PRICE_TOO_HIGH|CREDIBILITY|not credible|requires a minimum of price|not allowed|invalid/i.test(err) && !/\b(429|50\d)\b|timeout|temporar/i.test(err);
          if (!puntual && ++st.errSeg >= 10) {
            await volcar();
            if (esperar(st, `10 errores seguidos de ML. El último: ${err.slice(0, 160)}`)) return;
            aviso(st, `Frené la corrida: 10 errores seguidos de ML después de ${MAX_ESPERAS} esperas. El último: ${err.slice(0, 160)}`);
            st.fase = 'resumen'; return;
          }
        }
        if (posts % 8 === 0) await volcar();
      }
      await volcar();
    },

    // 4. Verificación: ninguna oferta con aporte o relámpago (activa o programada) supera 15% propio.
    async verificar(c, st) {
      const v = st.ver;
      const lista = st.promos.filter(p => CON_APORTE.includes(p.type) || p.type === 'LIGHTNING');
      const p = lista[v.i];
      if (!p) { st.fase = 'cobertura'; return; }
      const estados = ['started', 'pending'];
      const sig = () => { v.sa = null; v.pg = 0; if (++v.s >= estados.length) { v.s = 0; v.i++; } };
      let r;
      try {
        r = await get(c, `/seller-promotions/promotions/${p.id}/items?promotion_type=${p.type}&status=${estados[v.s]}&app_version=v2&limit=50${v.sa ? '&search_after=' + encodeURIComponent(v.sa) : ''}`);
      } catch (e) { aviso(st, `No pude verificar las ofertas de "${p.name}": ${String(e.message).slice(0, 120)}`); sig(); return; }
      const res = (r && r.results) || [];
      for (const it of res) {
        if (it.status && !estados.includes(it.status)) continue;
        const o = parteOferta(p.type, it, p);
        if (!o) continue;
        v.n++;
        if (o.clase === 'relampago') v.maxR = Math.max(v.maxR, r1(o.pct)); else v.maxA = Math.max(v.maxA, r1(o.pct));
        if (o.pct > MAX_PROPIO + 0.05) { v.nOver++; if (v.over.length < 15) v.over.push(`${it.id} ${coma(o.pct)}%`); }
      }
      const sa = r && r.paging && (r.paging.search_after || r.paging.searchAfter);
      v.pg++;
      if (!sa || v.pg >= 80) sig(); else v.sa = String(sa);
    },

    // 5. Cobertura (pedido de Tobias, 5/12/2026): cuántas publicaciones activas tienen la promo activa, por campaña.
    //    Una consulta por campaña (ML informa el total) y una para el total de publicaciones activas.
    async cobertura(c, st) {
      const cb = st.cob || (st.cob = { i: 0, filas: [], total: null });
      if (cb.total === null) {
        try { const r = await get(c, `/users/${c.env.ML_SELLER_ID}/items/search?status=active&limit=1`); cb.total = (r && r.paging && r.paging.total) || 0; }
        catch (e) { cb.total = 0; aviso(st, `No pude contar las publicaciones activas: ${String(e.message).slice(0, 120)}`); }
        return;
      }
      // Los cupones se aplican en el carrito y no se suman por publicación: no entran en la cuenta.
      const lista = (st.todas || st.promos || []).filter(p => !/COUPON/.test(p.type));
      const p = lista[cb.i];
      if (!p) { st.fase = 'resumen'; return; }
      cb.i++;
      const cuantos = async est => {
        const r = await get(c, `/seller-promotions/promotions/${p.id}/items?promotion_type=${p.type}&status=${est}&app_version=v2&limit=1`);
        return (r && r.paging && Number(r.paging.total)) || ((r && r.results) || []).length;
      };
      try { cb.filas.push({ id: p.id, nombre: p.name, tipo: p.type, activas: await cuantos('started'), propuestas: await cuantos('candidate').catch(() => null) }); }
      catch (e) { cb.filas.push({ nombre: p.name, tipo: p.type, error: String(e.message).slice(0, 80) }); }
    },

    // 6. Resumen por Telegram.
    async resumen(c, st) {
      const filas = await filasDe(q(c, 'SELECT nombre, clase, estado, motivo, COUNT(*) AS n, SUM(plato) AS pl, MAX(pct) AS mx FROM promo_cand WHERE corrida = ? GROUP BY nombre, clase, estado, motivo', st.corrida));
      await guardarCobertura(c, st).catch(e => console.error('historial cobertura', e));
      st.resumen = armarResumen(st, filas);
      st.fase = 'listo'; st.fin = Date.now();
      try { c.n++; await d.sendTelegram(c.env, st.resumen, {}, String(c.env.PROMOS_CHAT_ID || '').trim() || null); }
      catch (e) { st.sinAviso = String(e.message || e).slice(0, 200); }
    },
  };

  // ------------------------------------------------------------ pasos

  function vista(st, c, nota) {
    const av = { promos: 'leyendo las promos', candidatos: `leyendo propuestas (${st.i} de ${st.promos.length} promos, ${st.nCand} propuestas)`,
      aplicar: `${st.modo === 'on' ? 'sumando' : 'simulando'} (${st.hechas} de ${st.nCand})`, verificar: 'verificando lo cargado', cobertura: 'contando publicaciones por promo', resumen: 'armando el resumen', listo: 'terminó' };
    return { corrida: st.corrida, modo: st.modo, fase: st.fase, avance: av[st.fase] || st.fase, fin: st.fase === 'listo', pedidos: c.n,
      nota: nota || undefined, avisos: st.avisos, resumen: st.fase === 'listo' ? st.resumen : undefined, sinAviso: st.sinAviso };
  }

  // Avanza la corrida todo lo que entra en un paso. opts: { nuevo, modo, auto }
  async function paso(env, o = {}, c = ctxOf(env)) {
    await db(c);
    if (!(await tomar(c))) return { ocupado: true, nota: 'Hay otro paso corriendo. Se sigue solo en un momento.' };
    try {
      let { st } = await leer(c), nota = '';
      if (o.nuevo) {
        if (enCurso(st)) nota = 'Ya había una corrida en curso: sigo con esa.';
        else {
          const m = o.modo === 'on' ? 'on' : 'simular';
          if (m === 'on' && modo(env) !== 'on') return { fin: true, error: 'PROMOS_MODE no está en "on": por ahora solo se puede simular (/promos/simular).' };
          st = nuevo(m, !o.auto);
          if (o.auto) await kvSet(c, 'auto_dia', st.dia);
        }
      }
      if (!st) return { fase: 'sin corridas', fin: true };
      let vueltas = 0;
      if (st.esperaHasta && Date.now() < st.esperaHasta) {
        return vista(st, c, `En pausa por errores de ML: sigue sola a las ${horaAR(st.esperaHasta)}.`);
      }
      while (st.fase !== 'listo' && libre(c) && vueltas++ < 80 && !(st.esperaHasta > Date.now())) {
        try { await FASES[st.fase](c, st); }
        catch (e) {
          aviso(st, `Error en el paso "${st.fase}": ${String(e.message || e).slice(0, 160)}`);
          if (++st.fallas >= 3) {
            if (st.fase !== 'resumen' && esperar(st, `3 errores en el paso "${st.fase}"`)) { st.fallas = 0; break; }
            st.fase = st.fase === 'resumen' ? 'listo' : 'resumen';
          }
          break;
        }
      }
      await kvSet(c, 'estado', JSON.stringify(st));
      return vista(st, c, nota);
    } finally { await soltar(c); }
  }

  // Cron: arranca la corrida del día a las 7:00 (Buenos Aires) y la va avanzando.
  async function tick(env, cron) {
    const m = modo(env);
    if (m === 'off') return { modo: 'apagado' };
    const c = ctxOf(env);
    await db(c);
    await kvSet(c, 'tick', `${Date.now()}|${cron || ''}`);   // para ver en /promos/estado que el cron está llegando
    const { st, autoDia } = await leer(c);
    if (enCurso(st)) return paso(env, {}, c);
    const ahora = new Date(Date.now());
    // Una sola vez (5/12/2026): si la corrida de hoy terminó antes de que existiera la cobertura, la cuenta ahora y la manda aparte.
    if (st && st.fase === 'listo' && st.dia === fechaAR() && !st.cob && !st.cobAparte) {
      st.cobAparte = true; st.fase = 'cobertura';
      while (st.fase === 'cobertura' && libre(c)) await FASES.cobertura(c, st);
      const solo = armarResumen({ ...st, ver: null, avisos: [], otros: [] }, []).split('📊');
      const txt = solo.length > 1 ? '📊' + solo[1] : null;
      st.fase = 'listo';
      if (txt) { try { c.n++; await d.sendTelegram(c.env, txt, {}, String(c.env.PROMOS_CHAT_ID || '').trim() || null); } catch (e) { console.error('cobertura aparte', e); } }
      await kvSet(c, 'estado', JSON.stringify(st));
      return { modo: m, nada: true };
    }
    if (autoDia === fechaAR() || ahora.getUTCHours() * 60 + ahora.getUTCMinutes() < HORA_UTC) return { modo: m, nada: true };
    return paso(env, { nuevo: true, modo: m, auto: true }, c);
  }

  async function estado(env) {
    if (!env.DB) return { modo: 'sin base de datos' };
    const c = ctxOf(env); await db(c);
    const { st, autoDia, tick: tk } = await leer(c);
    const [tkTs, tkCron] = String(tk).split('|');
    const cuenta = st ? await filasDe(q(c, 'SELECT estado, COUNT(*) AS n FROM promo_cand WHERE corrida = ? GROUP BY estado', st.corrida)) : [];
    return { modo: modo(env), ultima_corrida_automatica: autoDia || null,
      ultimo_aviso_del_cron: tkTs ? `${new Date(Number(tkTs) - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')} (hora de Buenos Aires)${tkCron ? ' · ' + tkCron : ''}` : 'todavía no llegó ninguno (corre cada minuto de 8 a 11)',
      corrida: st ? { ...vista(st, c), promos: st.promos.map(p => `${p.name} (${p.type})`), otros: st.otros, verificacion: st.ver || null, resumen: st.resumen } : null,
      propuestas: Object.fromEntries(cuenta.map(x => [x.estado, x.n])),
      ayuda: 'ok = sumada, sim = se sumaría, skip = quedó afuera por las reglas, error = ML la rechazó, pend = falta procesar' };
  }

  // Detalle de la última corrida, para revisar: /promos/detalle?estado=error (o skip, ok, sim)
  async function detalle(env, est) {
    const c = ctxOf(env); await db(c);
    const { st } = await leer(c);
    if (!st) return { filas: [] };
    const e = ['ok', 'sim', 'skip', 'error', 'pend'].includes(est) ? est : 'error';
    const filas = await filasDe(q(c, 'SELECT item, nombre, tipo, clase, motivo, precio, pct, plato FROM promo_cand WHERE corrida = ? AND estado = ? ORDER BY nombre, item LIMIT 500', st.corrida, e));
    return { corrida: st.corrida, estado: e, cantidad: filas.length, filas };
  }

  // Solo lectura: qué devuelve ML para la cuenta (promos y una muestra de propuestas de cada una).
  async function explorar(env) {
    const c = ctxOf(env);
    const r = await get(c, `/seller-promotions/users/${env.ML_SELLER_ID}?app_version=v2`);
    const out = [];
    for (const p of (r && r.results) || []) {
      const o = { id: p.id, tipo: p.type, estado: p.status, nombre: p.name, hasta: p.finish_date, beneficios: p.benefits };
      if (libre(c) && ['started', 'pending'].includes(String(p.status))) {
        try {
          const it = await get(c, `/seller-promotions/promotions/${p.id}/items?promotion_type=${p.type}&status=candidate&app_version=v2&limit=50`);
          o.propuestas_en_la_primera_pagina = ((it && it.results) || []).length;
          o.paginado = it && it.paging;
          o.muestra = ((it && it.results) || []).slice(0, 2);
        } catch (e) { o.error = String(e.message).slice(0, 200); }
      }
      out.push(o);
    }
    return { promos: out, paginado: r && r.paging };
  }

  // Ajuste de precios a mano: recorre la lista de promos_ajustes.js de a tandas (por el límite de pedidos).
  // modo "simular" solo lee; "aplicar" cambia el precio en la promo propia (o suma la publicación si no estaba).
  async function ajusteParte(env, desde, m, listaId) {
    const AJUSTES = listaDe(listaId);
    const c = ctxOf(env); await db(c);
    const aplicar = m === 'aplicar';
    const promo = String(env.PROMOS_PROPIA || '').trim();
    if (!promo) throw new Error('Falta PROMOS_PROPIA en wrangler.toml');
    const items = AJUSTES.items, filas = [], log = [];
    let i = Math.max(0, desde | 0), escritos = 0;
    for (; i < items.length && c.n < TOPE - 4; i++) {
      const [item, destino, , titulo] = items[i];
      const fila = { item, titulo, destino };
      let arr;
      try { arr = await get(c, `/seller-promotions/items/${item}?app_version=v2`); }
      catch (e) { filas.push({ ...fila, accion: 'nada', resultado: 'error', nota: `no pude leerla: ${String(e.message).slice(0, 140)}` }); continue; }
      const x = decidirAjuste(promo, destino, arr, AJUSTES.bajaMax || BAJA_MAX);
      Object.assign(fila, { estado: x.estado || '', lista: x.lista || null, hoy: x.hoy || null, accion: x.accion, nota: x.nota || '' });
      fila.resultado = x.accion === 'nada' ? (x.ya ? 'ya estaba' : 'sin cambios') : 'se haría';
      if (aplicar && x.accion !== 'nada') {
        if (escritos++) await pausa(300);
        try {
          c.n++;
          const r = await d.mlSend(env, x.accion === 'sumar' ? 'POST' : 'PUT', `/seller-promotions/items/${item}?app_version=v2`,
            { promotion_id: promo, promotion_type: 'SELLER_CAMPAIGN', deal_price: destino });
          fila.resultado = 'hecho';
          const rp = num(r && r.price);
          if (rp > 0 && Math.abs(rp - destino) > 0.01) fila.nota = [`ML lo dejó en ${rp}`, fila.nota].filter(Boolean).join('. ');
        } catch (e) { fila.resultado = 'error'; fila.nota = [String(e.message || e).slice(0, 160), fila.nota].filter(Boolean).join('. '); }
        log.push(c.env.DB.prepare('INSERT INTO promo_ajuste (ts, lista, item, antes, despues, accion, resultado) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(Date.now(), AJUSTES.lista, item, x.hoy ?? null, destino, x.accion, `${fila.resultado}${fila.resultado === 'error' ? ': ' + fila.nota : ''}`.slice(0, 200)));
      }
      filas.push(fila);
    }
    if (log.length) { c.n++; await c.env.DB.batch(log); }
    return { lista: AJUSTES.lista, total: items.length, ultimo: i, fin: i >= items.length, filas };
  }
  const listaDe = id => LISTAS.find(l => l.id === id) || LISTAS[0];

  // Grupo de Telegram de promos: solo recibe el resumen. Con cualquier comando muestra el último.
  const esGrupo = (env, chatId) => { const g = String(env.PROMOS_CHAT_ID || '').trim(); return !!g && String(chatId) === g; };
  async function onMessage(env, m) {
    if (!String(m.text || '').trim().startsWith('/')) return;
    const c = ctxOf(env); await db(c);
    const { st } = await leer(c);
    const t = !st ? 'Todavía no hubo ninguna corrida de promos.' : (st.resumen || `Hay una corrida en curso: ${vista(st, c).avance}.`);
    return d.sendTelegram(env, `${t}\n\n<i>Este grupo recibe el resumen diario de promos. Modo: ${modo(env)}.</i>`, { reply_to_message_id: m.message_id }, String(m.chat.id));
  }

  // Solo lectura: las promos de una publicación tal como las devuelve ML.
  const ver = (env, item) => get(ctxOf(env), `/seller-promotions/items/${item}?app_version=v2`);

  return { modo, tick, paso, estado, detalle, explorar, ver, page, esGrupo, onMessage, ajusteParte, pageAjuste };
}

function page(key, m) {
  const real = m === 'on';
  const titulo = real ? 'Sumar las promos ahora' : 'Simulación de promos';
  const texto = real
    ? 'Lee las propuestas de promoción de Mercado Libre y suma las que cumplen las reglas. <b>Esto sí carga promos en ML.</b> Dejá esta pestaña abierta hasta que termine.'
    : 'Lee las propuestas de promoción de Mercado Libre y arma la lista de lo que sumaría con las reglas. <b>No carga nada.</b> Al terminar manda el resumen por Telegram.';
  return `<!doctype html><meta charset="utf-8"><title>${titulo}</title>
<body style="font-family:system-ui;max-width:680px;margin:40px auto;padding:0 16px;line-height:1.5">
<h2>${titulo}</h2>
<p>${texto}</p>
<p><button id="b" style="font-size:16px;padding:8px 16px">${real ? 'Sumar ahora' : 'Empezar simulación'}</button></p>
<p id="s"></p><div id="r" style="white-space:pre-wrap;background:#f4f4f4;padding:12px;border-radius:8px;display:none"></div>
<script>
const key=${JSON.stringify(key)}, modo=${JSON.stringify(real ? 'on' : 'simular')};
const st=t=>document.getElementById('s').textContent=t;
document.getElementById('b').onclick=async()=>{
  document.getElementById('b').disabled=true;
  let nuevo=1, fallos=0;
  for(;;){
    let r;
    try{
      const res=await fetch('/promos/paso?key='+encodeURIComponent(key)+'&modo='+modo+(nuevo?'&nuevo=1':''));
      if(!res.ok) throw new Error(await res.text());
      r=await res.json(); fallos=0; nuevo=0;
    }catch(e){
      if(++fallos>5){ st('Se cortó: '+e.message+'. Volvé a cargar la página para seguir desde donde quedó.'); return; }
      await new Promise(z=>setTimeout(z,3000)); continue;
    }
    if(r.error){ st(r.error); return; }
    if(r.ocupado){ st(r.nota); await new Promise(z=>setTimeout(z,4000)); continue; }
    st((r.nota?r.nota+' ':'')+'Corrida '+(r.corrida||'')+' · '+(r.avance||r.fase));
    if(r.fin){
      const d=document.getElementById('r'); d.style.display='block'; d.innerHTML=r.resumen||'Sin resumen.';
      st('Listo.'+(r.sinAviso?' No pude mandar el Telegram: '+r.sinAviso:' El resumen también se mandó por Telegram.'));
      return;
    }
    await new Promise(z=>setTimeout(z,1500));
  }
};
</script>`;
}

function pageAjuste(key, listaId) {
  const AJUSTES = LISTAS.find(l => l.id === listaId) || LISTAS[0];
  const bajaMax = AJUSTES.bajaMax || BAJA_MAX;
  const otras = LISTAS.map(l => l.id === AJUSTES.id ? `<b>${l.lista}</b>` : `<a href="/promos/ajustar?key=${encodeURIComponent(key || '')}&lista=${l.id}">${l.lista}</a>`).join(' · ');
  return `<!doctype html><meta charset="utf-8"><title>Ajuste de precios en la promo propia</title>
<body style="font-family:system-ui;max-width:1100px;margin:40px auto;padding:0 16px;line-height:1.5">
<h2>Ajuste de precios en la promo propia</h2>
<p>Listas: ${otras}</p>
<p>Esta lista tiene ${AJUSTES.items.length} publicaciones. A cada una le deja, dentro de la promo propia, el precio final de la lista.
Solo baja precios: si hoy ya está más barata, o la baja es de más de ${bajaMax}%, no la toca y lo avisa. No toca ninguna otra promo.</p>
<p><button id="s" style="font-size:16px;padding:8px 16px">1. Ver qué cambiaría</button>
<button id="a" style="font-size:16px;padding:8px 16px;margin-left:8px" disabled>2. Aplicar los cambios</button>
<button id="c" style="font-size:14px;padding:6px 12px;margin-left:8px" disabled>Bajar detalle (CSV)</button></p>
<p id="e" style="font-weight:600"></p><div id="r"></div>
<script>
const key=${JSON.stringify(key)}, lista=${JSON.stringify(AJUSTES.id)};
const $=id=>document.getElementById(id), st=t=>$('e').textContent=t;
const esc=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;');
const plata=v=>v==null||v===''?'':'$ '+Number(v).toLocaleString('es-AR',{maximumFractionDigits:2});
let filas=[];
async function correr(modo){
  $('s').disabled=$('a').disabled=true; filas=[]; let desde=0, fallos=0;
  for(;;){
    let r;
    try{
      const res=await fetch('/promos/ajustar/parte?key='+encodeURIComponent(key)+'&lista='+lista+'&modo='+modo+'&desde='+desde);
      if(!res.ok) throw new Error(await res.text());
      r=await res.json(); fallos=0;
    }catch(e){
      if(++fallos>5){ st('Se cortó en la publicación '+desde+': '+e.message+'. Lo ya '+(modo==='aplicar'?'cambiado queda cambiado':'leído no cambia nada')+'. Volvé a tocar el botón para repetir.'); $('s').disabled=false; return; }
      await new Promise(z=>setTimeout(z,3000)); continue;
    }
    filas.push(...r.filas); desde=r.ultimo;
    st((modo==='aplicar'?'Aplicando':'Leyendo')+'… '+desde+' de '+r.total);
    if(r.fin) break;
    await new Promise(z=>setTimeout(z,800));
  }
  const n=f=>filas.filter(f).length;
  const cambian=n(x=>x.accion==='cambiar'), suman=n(x=>x.accion==='sumar'), ya=n(x=>x.resultado==='ya estaba'), err=n(x=>x.resultado==='error');
  const nada=filas.length-cambian-suman-ya-n(x=>x.resultado==='error'&&x.accion==='nada');
  st(modo==='aplicar'
    ? 'Listo. Cambiadas: '+n(x=>x.resultado==='hecho'&&x.accion==='cambiar')+' · sumadas a la promo: '+n(x=>x.resultado==='hecho'&&x.accion==='sumar')+' · ya estaban: '+ya+' · sin tocar: '+nada+' · errores: '+err
    : 'Simulación (no cambió nada). Cambiarían de precio: '+cambian+' · se sumarían a la promo: '+suman+' · ya tienen ese precio: '+ya+' · no se tocarían: '+nada+(err?' · no pude leer: '+err:''));
  const orden={error:0,'sin cambios':1,'se haría':2,hecho:2,'ya estaba':3};
  filas.sort((x,y)=>(orden[x.resultado]??9)-(orden[y.resultado]??9));
  $('r').innerHTML='<table style="border-collapse:collapse;font-size:13px;width:100%"><tr style="text-align:left;border-bottom:2px solid #999"><th>Publicación</th><th>Título</th><th>Lista</th><th>Hoy en la promo</th><th>Tiene que quedar</th><th>Qué pasa</th><th>Nota</th></tr>'
    +filas.map(x=>'<tr style="border-bottom:1px solid #ddd;vertical-align:top'+(x.resultado==='error'?';background:#fdd':x.resultado==='sin cambios'?';background:#ffe':'')+'"><td>'+esc(x.item)+'</td><td>'+esc(x.titulo)+'</td><td>'+plata(x.lista)+'</td><td>'+plata(x.hoy)+'</td><td>'+plata(x.destino)+'</td><td>'+esc(x.resultado)+(x.accion==='sumar'?' (sumar)':'')+'</td><td>'+esc(x.nota)+'</td></tr>').join('')+'</table>';
  $('s').disabled=false; $('c').disabled=false;
  $('a').disabled=!(cambian+suman) || modo==='aplicar';
}
$('s').onclick=()=>correr('simular');
$('a').onclick=()=>correr('aplicar');
$('c').onclick=()=>{
  const q=v=>{v=String(v??'');return /[",\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
  const rows=[['publicacion','titulo','precio_lista','hoy_en_la_promo','tiene_que_quedar','accion','resultado','nota']].concat(filas.map(x=>[x.item,x.titulo,x.lista,x.hoy,x.destino,x.accion,x.resultado,x.nota]));
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob(['\\ufeff'+rows.map(f=>f.map(q).join(',')).join('\\n')],{type:'text/csv'})); a.download='ajuste_precios_promo.csv'; a.click();
};
</script>`;
}
