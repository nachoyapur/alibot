// lote.js (copiado de bot-mayorista): cambios masivos con simulación, respaldo y restauración.
//
// Un "lote" es una lista cerrada de productos con su valor de antes y el de después.
//   1. Simular: arma el lote leyendo la tienda. No escribe nada en Tiendanube.
//   2. Aplicar (de a tramos): por cada producto lee lo que tiene hoy; si cambió desde la
//      simulación, no lo toca. Si no, guarda el respaldo en D1 y escribe el cambio.
//   3. Restaurar (de a tramos): vuelve a poner el respaldo en los que se aplicaron.
// Solo toca los productos del lote. Un reintento por error; con 5 errores seguidos frena.

import { unidadesTitulo, unidadesDescripcion } from './unidades.js';
import { sinEmojis } from './emojis.js';

// Productos por vuelta. El plan gratis de Cloudflare da 10 ms de CPU por pedido: con 10 a veces se pasaba (error 1102).
export const TRAMO = 4;
const ERRORES_SEGUIDOS = 5;

const tx = v => v == null ? '' : typeof v === 'string' ? v : (v.es ?? Object.values(v)[0] ?? '');

export async function esquema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS lote (id TEXT PRIMARY KEY, nombre TEXT, creado TEXT,
      estado TEXT, errores_seguidos INTEGER DEFAULT 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS item (lote TEXT, pid INTEGER, titulo TEXT, antes TEXT, despues TEXT,
      estado TEXT, detalle TEXT, respaldo TEXT, actualizado TEXT, PRIMARY KEY (lote, pid))`),
  ]);
}

// Lo que se compara y se cambia de un producto: título, descripción y valores de variantes
export function foto(p) {
  return {
    name: tx(p.name),
    description: tx(p.description),
    variants: (p.variants || []).map(v => ({ id: v.id, values: (v.values || []).map(tx) })),
  };
}

// Regla "unidades": devuelve el después, o null si no cambia nada
export function reglaUnidades(f) {
  const d = { name: unidadesTitulo(f.name), description: unidadesDescripcion(f.description),
    variants: f.variants.map(v => ({ id: v.id, values: v.values.map(unidadesTitulo) })) };
  return JSON.stringify(d) === JSON.stringify(f) ? null : d;
}
// Regla "emojis": solo la descripción
export function reglaEmojis(f) {
  const d = sinEmojis(f.description);
  return d === f.description ? null : { ...f, description: d };
}
// Regla "titulos": unidades solo en el título (no toca descripción ni variantes)
export function reglaTitulos(f) {
  const n = unidadesTitulo(f.name);
  return n === f.name ? null : { ...f, name: n };
}
export const REGLAS = { unidades: reglaUnidades, emojis: reglaEmojis, titulos: reglaTitulos };

// Qué pedidos hacen falta para pasar de "a" a "b"
export function pedidos(a, b) {
  const prod = {};
  if (a.name !== b.name) prod.name = { es: b.name };
  if (a.description !== b.description) prod.description = { es: b.description };
  const vars = b.variants.filter(v => {
    const o = a.variants.find(x => String(x.id) === String(v.id));
    return o && JSON.stringify(o.values) !== JSON.stringify(v.values);
  }).map(v => ({ id: v.id, values: v.values.map(x => ({ es: x })) }));
  return { prod: Object.keys(prod).length ? prod : null, vars: vars.length ? vars : null };
}

const ahora = () => new Date().toISOString();

// ------------------------------------------------------------ simular
export async function simularParte(env, tn, regla, loteId, page) {
  const fn = REGLAS[regla];
  if (!fn) throw new Error('regla desconocida: ' + regla);
  const db = env.DB;
  await esquema(db);
  if (page === 1) {
    const ya = await db.prepare('SELECT estado FROM lote WHERE id = ?').bind(loteId).first();
    if (ya) throw new Error('Ese lote ya existe. Usá otro nombre.');
    await db.prepare('INSERT INTO lote (id, nombre, creado, estado) VALUES (?, ?, ?, ?)').bind(loteId, regla, ahora(), 'simulando').run();
  }
  const { data } = await tn(env, 'GET', `/products?page=${page}&per_page=100&fields=id,name,description,variants`);
  const prods = Array.isArray(data) ? data : [];
  const st = [];
  for (const p of prods) {
    const a = foto(p), b = fn(a);
    if (b) st.push(db.prepare('INSERT OR REPLACE INTO item (lote, pid, titulo, antes, despues, estado, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(loteId, p.id, a.name, JSON.stringify(a), JSON.stringify(b), 'pendiente', ahora()));
  }
  if (st.length) await db.batch(st);
  const siguiente = prods.length === 100 ? page + 1 : null;
  if (!siguiente) await db.prepare("UPDATE lote SET estado = 'simulado' WHERE id = ?").bind(loteId).run();
  return { leidos: prods.length, con_cambios: st.length, siguiente };
}

// ------------------------------------------------------------ aplicar / restaurar
async function conReintento(fn) {
  try { return await fn(); }
  catch (e) {
    if (e.status && e.status < 500 && e.status !== 429) throw e;   // error de datos: no reintenta
    await new Promise(r => setTimeout(r, e.status === 429 ? 3000 : 1500));
    return await fn();
  }
}

async function escribir(env, tn, pid, a, b) {
  const { prod, vars } = pedidos(a, b);
  if (prod) await conReintento(() => tn(env, 'PUT', `/products/${pid}`, prod));
  if (vars) await conReintento(() => tn(env, 'PATCH', `/products/${pid}/variants`, vars));
}

export async function aplicarParte(env, tn, loteId, n = TRAMO) {
  n = Math.max(1, Math.min(10, n | 0 || TRAMO));
  const db = env.DB;
  const lote = await db.prepare('SELECT * FROM lote WHERE id = ?').bind(loteId).first();
  if (!lote) throw new Error('No existe el lote ' + loteId);
  if (!['simulado', 'aplicando'].includes(lote.estado)) return { estado: lote.estado, procesados: 0, quedan: 0 };
  if (lote.estado === 'simulado') await db.prepare("UPDATE lote SET estado = 'aplicando' WHERE id = ?").bind(loteId).run();
  const { results } = await db.prepare("SELECT pid, antes, despues FROM item WHERE lote = ? AND estado = 'pendiente' ORDER BY pid LIMIT ?").bind(loteId, n).all();
  let seguidos = lote.errores_seguidos || 0, hechos = 0;
  for (const it of results) {
    const antes = JSON.parse(it.antes), despues = JSON.parse(it.despues);
    let estado, detalle = '', respaldo = null;
    try {
      const { data } = await conReintento(() => tn(env, 'GET', `/products/${it.pid}?fields=id,name,description,variants`));
      const hoy = JSON.stringify(foto(data));
      if (hoy === it.despues) {
        // Ya estaba aplicado (por ejemplo, se cortó justo después de escribir): el respaldo es lo de la simulación
        await db.prepare('UPDATE item SET respaldo = ? WHERE lote = ? AND pid = ?').bind(it.antes, loteId, it.pid).run();
        estado = 'ok'; detalle = '';
      } else if (hoy !== JSON.stringify(antes)) { estado = 'omitido'; detalle = 'cambió desde la simulación, no se tocó'; }
      else {
        // Respaldo de lo que tiene hoy, antes de escribir
        await db.prepare('UPDATE item SET respaldo = ? WHERE lote = ? AND pid = ?').bind(hoy, loteId, it.pid).run();
        await escribir(env, tn, it.pid, antes, despues); estado = 'ok';
      }
      seguidos = 0;
    } catch (e) {
      estado = e.status === 404 ? 'omitido' : 'error'; detalle = e.status === 404 ? 'ya no existe' : e.message.slice(0, 300);
      if (estado === 'error') seguidos++;
    }
    await db.prepare('UPDATE item SET estado = ?, detalle = ?, actualizado = ? WHERE lote = ? AND pid = ?').bind(estado, detalle, ahora(), loteId, it.pid).run();
    hechos++;
    if (seguidos >= ERRORES_SEGUIDOS) break;
  }
  const quedan = (await db.prepare("SELECT COUNT(*) n FROM item WHERE lote = ? AND estado = 'pendiente'").bind(loteId).first()).n;
  const nuevo = seguidos >= ERRORES_SEGUIDOS ? 'frenado' : quedan ? 'aplicando' : 'aplicado';
  await db.prepare('UPDATE lote SET estado = ?, errores_seguidos = ? WHERE id = ?').bind(nuevo, seguidos, loteId).run();
  return { estado: nuevo, procesados: hechos, quedan };
}

// Corrección puntual de un producto todavía pendiente: reemplaza un texto exacto (una sola vez) en el "después"
export async function ajustar(env, loteId, pid, campo, buscar, reemplazar) {
  if (!['name', 'description'].includes(campo)) throw new Error('campo inválido');
  const it = await env.DB.prepare('SELECT estado, despues FROM item WHERE lote = ? AND pid = ?').bind(loteId, pid).first();
  if (!it) throw new Error('ese producto no está en el lote');
  if (it.estado !== 'pendiente') throw new Error('solo se ajustan productos pendientes');
  const d = JSON.parse(it.despues);
  const veces = d[campo].split(buscar).length - 1;
  if (veces !== 1) throw new Error(`el texto aparece ${veces} veces, tiene que aparecer 1`);
  d[campo] = d[campo].replace(buscar, () => reemplazar);
  await env.DB.prepare('UPDATE item SET despues = ? WHERE lote = ? AND pid = ?').bind(JSON.stringify(d), loteId, pid).run();
  return { ok: true, [campo]: d[campo] };
}

// Vuelve a poner en la cola los omitidos (por ejemplo, después de un corte)
export async function reabrir(env, loteId) {
  await env.DB.prepare("UPDATE item SET estado = 'pendiente', detalle = '' WHERE lote = ? AND estado = 'omitido' AND detalle LIKE 'cambió%'").bind(loteId).run();
  await env.DB.prepare("UPDATE lote SET estado = 'aplicando' WHERE id = ? AND estado IN ('aplicado','frenado')").bind(loteId).run();
}

// Sigue un lote frenado (después de revisar los errores)
export async function reanudar(env, loteId) {
  await env.DB.prepare("UPDATE lote SET estado = 'aplicando', errores_seguidos = 0 WHERE id = ? AND estado = 'frenado'").bind(loteId).run();
}

export async function restaurarParte(env, tn, loteId) {
  const db = env.DB;
  const { results } = await db.prepare("SELECT pid, respaldo, despues FROM item WHERE lote = ? AND estado = 'ok' AND (detalle IS NULL OR detalle = '') ORDER BY pid LIMIT ?").bind(loteId, TRAMO).all();
  let hechos = 0, errores = 0;
  for (const it of results) {
    const resp = JSON.parse(it.respaldo), despues = JSON.parse(it.despues);
    let estado = 'restaurado', detalle = '';
    try {
      const { data } = await conReintento(() => tn(env, 'GET', `/products/${it.pid}?fields=id,name,description,variants`));
      const hoy = foto(data);
      // Solo vuelve atrás lo que el bot cambió; si alguien lo editó después, lo respeta
      const objetivo = {
        name: hoy.name === despues.name ? resp.name : hoy.name,
        description: hoy.description === despues.description ? resp.description : hoy.description,
        variants: hoy.variants.map(v => {
          const d = despues.variants.find(x => String(x.id) === String(v.id));
          const r = resp.variants.find(x => String(x.id) === String(v.id));
          return d && r && JSON.stringify(d.values) === JSON.stringify(v.values) ? { id: v.id, values: r.values } : v;
        }),
      };
      await escribir(env, tn, it.pid, hoy, objetivo);
    } catch (e) { estado = 'ok'; detalle = 'no se pudo restaurar: ' + e.message.slice(0, 250); errores++; }
    await db.prepare('UPDATE item SET estado = ?, detalle = ?, actualizado = ? WHERE lote = ? AND pid = ?').bind(estado, detalle, ahora(), loteId, it.pid).run();
    hechos++;
    if (errores >= ERRORES_SEGUIDOS) break;
  }
  const quedan = (await db.prepare("SELECT COUNT(*) n FROM item WHERE lote = ? AND estado = 'ok' AND (detalle IS NULL OR detalle = '')").bind(loteId).first()).n;
  if (!quedan) await db.prepare("UPDATE lote SET estado = 'restaurado' WHERE id = ?").bind(loteId).run();
  return { procesados: hechos, errores, quedan: errores >= ERRORES_SEGUIDOS ? 0 : quedan };
}

// ------------------------------------------------------------ consultas
export async function estado(env, loteId) {
  const db = env.DB;
  await esquema(db);
  const lote = await db.prepare('SELECT * FROM lote WHERE id = ?').bind(loteId).first();
  const { results } = await db.prepare('SELECT estado, COUNT(*) n FROM item WHERE lote = ? GROUP BY estado').bind(loteId).all();
  return { lote, conteo: Object.fromEntries(results.map(r => [r.estado, r.n])) };
}

export async function lotes(env) {
  await esquema(env.DB);
  return (await env.DB.prepare('SELECT * FROM lote ORDER BY creado DESC LIMIT 30').all()).results;
}

// Detalle por producto: qué cambia en cada campo
export async function filas(env, loteId) {
  const { results } = await env.DB.prepare('SELECT pid, estado, detalle, antes, despues FROM item WHERE lote = ? ORDER BY pid').bind(loteId).all();
  return results.map(it => {
    const a = JSON.parse(it.antes), b = JSON.parse(it.despues);
    const va = a.variants.map(v => v.values.join(' / ')), vb = b.variants.map(v => v.values.join(' / '));
    const vc = va.map((x, i) => x !== vb[i] ? `${x} → ${vb[i]}` : null).filter(Boolean);
    return {
      pid: it.pid, estado: it.estado, detalle: it.detalle || '',
      titulo_antes: a.name, titulo_despues: a.name !== b.name ? b.name : '',
      descripcion_cambia: a.description !== b.description ? 'SI' : '',
      descripcion_antes: a.description !== b.description ? a.description : '',
      descripcion_despues: a.description !== b.description ? b.description : '',
      variantes: vc.join(' | '),
    };
  });
}
