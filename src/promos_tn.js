// promos_tn.js: carga precios promocionales en la Tiendanube minorista (25/11/2026).
//   GET  /precios/promo?key=            -> página con la lista, Ver, Aplicar y Restaurar
//   GET  /precios/promo/ver?key=        -> cómo están ahora y qué cambiaría (no escribe)
//   POST /precios/promo/aplicar?key=    -> guarda respaldo y carga los precios promocionales
//   POST /precios/promo/restaurar?key=  -> vuelve cada variante al precio promocional que tenía antes
// Seguridad: solo toca una variante si su precio normal es el que esperamos (base).

const LOTE = [
  { handle: 'set-x4-adornos-colgantes-arbolitos-navidad-1fv9h', nombre: 'Set x4 Adornos Colgantes Arbolitos', base: 5999, promo: 5399, nota: '10% OFF' },
  { handle: 'bola-navidena-con-luz-sorpresa-x1-personajes-de-hello-kitty-1toyi', nombre: 'Bola Navideña con Luz Hello Kitty', base: 22499, promo: 19999, nota: '11% OFF' },
  { handle: 'globo-arbol-de-navidad-125cm-x1-un-6ta92', nombre: 'Globo Árbol de Navidad 125 cm', base: 12999, promo: 9999, nota: '23% OFF' },
  { handle: 'set-x4-adornos-colgantes-casitas-navidad-d07ht', nombre: 'Set x4 Adornos Colgantes Casitas', base: 5499, promo: 4949, nota: '10% OFF' },
  { handle: 'inflable-perro-noel-12-mtrs-l53oz', nombre: 'Inflable Perro Noel 1,2 m', base: 119999, promo: 101999, nota: '15% OFF' },
];

const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
const num = v => (v === null || v === undefined || v === '') ? null : Number(v);
const txt = v => (v == null ? '' : typeof v === 'string' ? v : (v.es || Object.values(v)[0] || ''));

export function makePromosTn({ tnFetch }) {
  async function producto(env, handle) {
    const list = await tnFetch(env, 'GET', `/products?handle=${encodeURIComponent(handle)}&fields=id,name,handle,variants`);
    let p = Array.isArray(list) ? list.find(x => txt(x.handle) === handle) : null;
    if (!p) {
      // Por si la API no filtra por handle: busca por palabras del handle y compara exacto.
      const q = handle.split('-').slice(0, 4).join(' ');
      for (let page = 1; page <= 5 && !p; page++) {
        const l2 = await tnFetch(env, 'GET', `/products?q=${encodeURIComponent(q)}&per_page=50&page=${page}&fields=id,name,handle,variants`);
        if (!Array.isArray(l2) || !l2.length) break;
        p = l2.find(x => txt(x.handle) === handle);
      }
    }
    return p || null;
  }

  async function ver(env) {
    const out = [];
    for (const it of LOTE) {
      const p = await producto(env, it.handle);
      if (!p) { out.push({ ...it, error: 'no encontré el producto' }); continue; }
      out.push({ ...it, id: p.id, nombreTn: txt(p.name), variantes: (p.variants || []).map(v => ({
        id: v.id, valores: (v.values || []).map(txt).join(' / '), precio: num(v.price), promoActual: num(v.promotional_price),
        ok: num(v.price) === it.base,
      })) });
    }
    return out;
  }

  async function aplicar(env) {
    const estado = await ver(env);
    const res = [];
    for (const it of estado) {
      if (it.error) { res.push({ nombre: it.nombre, error: it.error }); continue; }
      for (const v of it.variantes) {
        const k = `promo_tn_resp:${it.id}:${v.id}`;
        if (!v.ok) { res.push({ nombre: it.nombre, variante: v.valores, salteada: `el precio normal es ${v.precio}, esperaba ${it.base}` }); continue; }
        if (!(await env.KV.get(k))) await env.KV.put(k, JSON.stringify({ promo: v.promoActual }), { expirationTtl: 120 * 86400 });
        await tnFetch(env, 'PUT', `/products/${it.id}/variants/${v.id}`, { promotional_price: it.promo });
        res.push({ nombre: it.nombre, variante: v.valores, antes: v.promoActual, ahora: it.promo });
      }
    }
    return res;
  }

  async function restaurar(env) {
    const estado = await ver(env);
    const res = [];
    for (const it of estado) {
      if (it.error) continue;
      for (const v of it.variantes) {
        const k = `promo_tn_resp:${it.id}:${v.id}`;
        const r = await env.KV.get(k);
        if (!r) continue;
        const { promo } = JSON.parse(r);
        await tnFetch(env, 'PUT', `/products/${it.id}/variants/${v.id}`, { promotional_price: promo });
        await env.KV.delete(k);
        res.push({ nombre: it.nombre, variante: v.valores, vuelveA: promo });
      }
    }
    return res;
  }

  async function handle(req, env, url) {
    const path = url.pathname;
    try {
      if (path === '/precios/promo') return new Response(pagina(url.searchParams.get('key') || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (path === '/precios/promo/ver') return json(await ver(env));
      if (path === '/precios/promo/aplicar' && req.method === 'POST') return json(await aplicar(env));
      if (path === '/precios/promo/restaurar' && req.method === 'POST') return json(await restaurar(env));
      return json({ error: 'ruta no encontrada' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 300) }, 500);
    }
  }
  return { handle };
}

function pagina(key) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Precios promocionales</title>
<style>body{font-family:system-ui,Arial;margin:20px;max-width:900px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #ddd;padding:6px;font-size:14px;text-align:left}th{background:#f4f4f4}button{padding:10px 16px;margin-right:8px;font-size:15px;border-radius:6px;border:0;cursor:pointer}#ap{background:#1F7A3E;color:#fff}#re{background:#eee}.mal{color:#c00}.bien{color:#1F7A3E}pre{background:#f7f7f7;padding:10px;white-space:pre-wrap}</style></head><body>
<h2>Precios promocionales (Tiendanube minorista)</h2>
<p>Primero mirá la tabla. "Aplicar" carga el precio promocional y guarda cómo estaba antes. "Restaurar" lo deja como estaba.</p>
<div id="t">Cargando...</div>
<button id="ap">Aplicar</button><button id="re">Restaurar</button>
<pre id="r"></pre>
<script>
const key=${JSON.stringify(key)};const $=id=>document.getElementById(id);
const f=n=>n==null?'(vacío)':'$'+Number(n).toLocaleString('es-AR');
async function ver(){const d=await fetch('/precios/promo/ver?key='+encodeURIComponent(key)).then(r=>r.json());
 if(d.error){$('t').textContent=d.error;return;}
 let h='<table><tr><th>Producto</th><th>Variante</th><th>Precio</th><th>Promo actual</th><th>Promo nueva</th><th></th></tr>';
 for(const it of d){ if(it.error){h+='<tr><td>'+it.nombre+'</td><td colspan=5 class=mal>'+it.error+'</td></tr>';continue;}
  for(const v of it.variantes){h+='<tr><td>'+it.nombre+'</td><td>'+(v.valores||'-')+'</td><td>'+f(v.precio)+'</td><td>'+f(v.promoActual)+'</td><td><b>'+f(it.promo)+'</b> ('+it.nota+')</td><td class='+(v.ok?'bien>ok':'mal>no coincide el precio, se saltea')+'</td></tr>';}}
 $('t').innerHTML=h+'</table>';}
async function post(p){$('r').textContent='Trabajando...';const d=await fetch(p+'?key='+encodeURIComponent(key),{method:'POST'}).then(r=>r.json());$('r').textContent=JSON.stringify(d,null,2);ver();}
$('ap').onclick=()=>{if(confirm('¿Cargar los precios promocionales?'))post('/precios/promo/aplicar');};
$('re').onclick=()=>{if(confirm('¿Volver a como estaba antes?'))post('/precios/promo/restaurar');};
ver();
</script></body></html>`;
}
