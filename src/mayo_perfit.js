// mayo_perfit.js (14/12/2026, pedido de Tobias): pasa los clientes de la Tiendanube MAYORISTA a la lista "mayo" de Perfit.
// La primera carga corre apenas se hace el deploy. Después, una vez por día a las 7 (hora Argentina): durante esa hora va de a tandas cada minuto hasta ponerse al día
// y después no hace nada más ese día (mayo_perfit:dia en KV). Lee los clientes por el worker bot-mayorista (service binding MAYO, solo lectura)
// y carga en Perfit solo a los que aceptan recibir mails (accepts_marketing). Avanza de a MAYO_PERFIT_POR_VEZ clientes
// por corrida, ordenados por id, y guarda en KV el último id cargado (mayo_perfit:cursor). La primera vez recorre a
// todos los clientes (los que ya estaban en la lista quedan igual); después solo toma los nuevos.
// Variables (wrangler.toml): MAYO_PERFIT_LISTA (nombre exacto de la lista, vacío = apagado), PERFIT_CUENTA.
// Secretos que ya existen: PERFIT_API_KEY, LECTURA_KEY.

const PERFIT = 'https://api.myperfit.com/v2';

export function makeMayoPerfit({ sendTelegram } = {}) {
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

  async function listaId(env, nombreLista, forzar) {
    const nombre = String(nombreLista || '').trim().toLowerCase();
    const kvKey = `perfit_lista:${nombre}`;
    if (!forzar) { const c = await env.KV.get(kvKey); if (c) return c; }
    for (let page = 1; page <= 10; page++) {
      const d = await perfitFetch(env, 'GET', `/lists?limit=100&offset=${(page - 1) * 100}`);
      const arr = Array.isArray(d.data) ? d.data : [];
      for (const l of arr) {
        if (String(l.name || '').trim().toLowerCase() === nombre) {
          await env.KV.put(kvKey, String(l.id), { expirationTtl: 7 * 86400 });
          return String(l.id);
        }
      }
      if (arr.length < 100) break;
    }
    throw new Error(`no encontré la lista de Perfit "${nombreLista}"`);
  }

  async function clientesMayo(env, desdeId) {
    if (!env.MAYO) throw new Error('falta el service binding MAYO');
    const path = `/customers?since_id=${desdeId}&per_page=200&fields=id,email,accepts_marketing`;
    const r = await env.MAYO.fetch('https://bot-mayorista/leer/tn?path=' + encodeURIComponent(path), { headers: { 'x-clave': String(env.LECTURA_KEY || '').trim() } });
    const txt = await r.text();
    if (r.status === 404 && /Last page|no results|\[\]/i.test(txt)) return [];
    if (!r.ok) throw new Error(`mayorista ${r.status}: ${txt.slice(0, 200)}`);
    let d; try { d = JSON.parse(txt); } catch (e) { throw new Error('respuesta rara de la mayorista: ' + txt.slice(0, 120)); }
    if (d && !Array.isArray(d) && Array.isArray(d.data)) d = d.data;
    if (!Array.isArray(d)) throw new Error('respuesta rara de la mayorista: ' + txt.slice(0, 120));
    // since_id de Tiendanube incluye al propio id: lo sacamos.
    return d.filter(c => Number(c.id) > Number(desdeId)).sort((a, b) => a.id - b.id);
  }

  async function tick(env) {
    const lista = String(env.MAYO_PERFIT_LISTA || '').trim();
    if (!lista) return { nada: true };
    const porVez = Number(env.MAYO_PERFIT_POR_VEZ) || 80;
    const hoy = new Date().toISOString().slice(0, 10);
    if ((await env.KV.get('mayo_perfit:dia')) === hoy) return { nada: true };
    let cursor = Number(await env.KV.get('mayo_perfit:cursor')) || 0;
    const clientes = await clientesMayo(env, cursor);
    if (!clientes.length) {
      // Terminó la carga del día: avisa por Telegram al grupo HQ BOT (SALUD_CHAT_ID) cuántos sumó (pedido de Tobias, 14-15/12/2026).
      const r = JSON.parse((await env.KV.get('mayo_perfit:ronda')) || '{"c":0,"s":0}');
      if (sendTelegram) {
        await sendTelegram(env, `📧 <b>Perfit mayo</b>: hoy se cargaron <b>${r.c}</b> clientes nuevos de la mayorista a la lista "${lista}"` +
          (r.s ? ` (${r.s} no aceptan mails y no se cargaron)` : '') + '.', {}, String(env.SALUD_CHAT_ID || '').trim() || null).catch(e => console.error('aviso mayo_perfit', e));
      }
      await env.KV.delete('mayo_perfit:ronda');
      await env.KV.put('mayo_perfit:dia', hoy, { expirationTtl: 3 * 86400 });
      await env.KV.put('mayo_perfit:inicial', new Date().toISOString());
      return { nada: true };
    }
    let id = await listaId(env, lista, false);
    let cargados = 0, salteados = 0;
    // El cursor se guarda UNA vez al final de la tanda (KV no deja escribir la misma clave más de 1 vez por segundo).
    try {
    for (const c of clientes.slice(0, porVez)) {
      const email = String(c.email || '').trim().toLowerCase();
      if (c.accepts_marketing && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
        try {
          await perfitFetch(env, 'POST', `/lists/${id}/contacts`, { email });
        } catch (e) {
          if (!/Perfit 404/.test(String(e.message))) throw e;
          id = await listaId(env, lista, true);
          await perfitFetch(env, 'POST', `/lists/${id}/contacts`, { email });
        }
        cargados++;
      } else salteados++;
      cursor = c.id;
    }
    } finally {
      await env.KV.put('mayo_perfit:cursor', String(cursor));
    }
    const rd = JSON.parse((await env.KV.get('mayo_perfit:ronda')) || '{"c":0,"s":0}');
    await env.KV.put('mayo_perfit:ronda', JSON.stringify({ c: rd.c + cargados, s: rd.s + salteados }), { expirationTtl: 3 * 86400 });
    const prev = JSON.parse((await env.KV.get('mayo_perfit:total')) || '{"cargados":0,"salteados":0}');
    await env.KV.put('mayo_perfit:total', JSON.stringify({ cargados: prev.cargados + cargados, salteados: prev.salteados + salteados, ultimo: new Date().toISOString(), cursor }));
    return { cargados, salteados, cursor };
  }

  return { tick };
}
