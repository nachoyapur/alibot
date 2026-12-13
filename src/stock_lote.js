// stock_lote.js: cambiar el stock de muchas publicaciones o variantes de una vez (pedido de Tobias, 7/12/2026).
// Página /stock/lote?key=ADMIN_KEY: se pega una lista "MLA...;id_variante;stock" (id_variante vacío si no tiene),
// se simula (muestra antes → después), se aplica y se puede deshacer (vuelve cada una a lo que tenía).
// Guarda cada lote en D1 (tabla stock_lote) con el stock de antes.
//   POST /stock/lote/simular   body: { lista }        -> { lote, filas: [{ item, var, titulo, antes, despues }] }
//   POST /stock/lote/aplicar   ?lote=ID               -> aplica las pendientes de ese lote (de a 40)
//   POST /stock/lote/deshacer  ?lote=ID               -> vuelve al stock de antes las aplicadas

export function makeStockLote({ mlGet, mlPut, getAccessToken, ML = 'https://api.mercadolibre.com' }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  async function tabla(env) {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS stock_lote (lote TEXT, item TEXT, var TEXT, titulo TEXT, antes INTEGER, despues INTEGER,
      estado TEXT, detalle TEXT, ts INTEGER, PRIMARY KEY (lote, item, var))`).run();
  }
  const varNom = v => (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ');

  async function simular(env, lista) {
    await tabla(env);
    const filas = String(lista || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[;,\t]/).map(x => x.trim()))
      .map(([item, v, s]) => ({ item: String(item || '').toUpperCase().replace(/^MLA-?/, 'MLA'), var: String(v || ''), despues: Number(s) }))
      .filter(f => /^MLA\d+$/.test(f.item) && Number.isInteger(f.despues) && f.despues >= 0);
    if (!filas.length) return { error: 'No encontré filas válidas. Formato: MLA123;id_variante;stock (una por línea).' };
    if (filas.length > 300) return { error: 'Máximo 300 filas por lote.' };
    const lote = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    const cache = new Map();
    for (const f of filas) {
      try {
        if (!cache.has(f.item)) cache.set(f.item, await mlGet(env, `/items/${f.item}`));
        const it = cache.get(f.item);
        const vs = it.variations || [];
        if (f.var) {
          const v = vs.find(x => String(x.id) === f.var);
          if (!v) throw new Error('no existe esa variante');
          f.antes = v.available_quantity ?? 0; f.titulo = `${it.title} · ${varNom(v)}`;
        } else {
          if (vs.length) throw new Error('tiene variantes: falta el id de la variante');
          f.antes = it.available_quantity ?? 0; f.titulo = it.title;
        }
        if (it.shipping && it.shipping.logistic_type === 'fulfillment') {
          // Full con stock también en nuestro depósito (Full + Flex): se cambia solo esa parte, por el producto de usuario.
          const x = f.var ? vs.find(y => String(y.id) === f.var) : it;
          const up = x && (x.user_product_id || it.user_product_id);
          const s = up && getAccessToken ? await upStock(env, up).catch(() => null) : null;
          if (!s || s.qty === null) throw new Error('está en Full');
          f.antes = s.qty; f.detalle = 'en Full: cambia solo el stock de tu depósito';
        }
        f.estado = 'pendiente';
      } catch (e) { f.estado = 'error'; f.detalle = String(e.message || e).slice(0, 150); f.titulo = f.titulo || f.item; }
      await env.DB.prepare('INSERT OR REPLACE INTO stock_lote (lote, item, var, titulo, antes, despues, estado, detalle, ts) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(lote, f.item, f.var, f.titulo, f.antes ?? null, f.despues, f.estado, f.detalle || '', Date.now()).run();
    }
    return { lote, filas };
  }

  // Stock del "producto de usuario" (user product) en nuestro depósito. Desde diciembre 2026 en algunas publicaciones
  // ML acepta el cambio por /items pero no lo aplica (pasó el 12/12 con MLA1134761331 y MLA1229490351): ahí hay que
  // cambiarlo por /user-products/{id}/stock/type/selling_address con el número de versión (x-version).
  async function upStock(env, up) {
    const token = await getAccessToken(env);
    const r = await fetch(`${ML}/user-products/${up}/stock`, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('ML stock ' + r.status);
    const loc = (d.locations || []).find(l => l.type === 'selling_address');
    return { qty: loc ? loc.quantity : null, version: r.headers.get('x-version'), token };
  }
  async function verificar(env, item, v, n) {
    if (!getAccessToken) return;
    const it = await mlGet(env, `/items/${item}`);
    const x = v ? (it.variations || []).find(y => String(y.id) === String(v)) : it;
    const up = x && (x.user_product_id || it.user_product_id);
    if (!up) return;
    let s = await upStock(env, up);
    if (s.qty === n || s.qty === null) return;
    const r = await fetch(`${ML}/user-products/${up}/stock/type/selling_address`, {
      method: 'PUT', headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json', ...(s.version ? { 'x-version': s.version } : {}) },
      body: JSON.stringify({ quantity: n }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(`ML no tomó el cambio (${e.message || r.status})`); }
    s = await upStock(env, up);
    if (s.qty !== n) throw new Error(`ML no tomó el cambio: sigue en ${s.qty}`);
  }

  async function poner(env, item, v, n) {
    const it0 = await mlGet(env, `/items/${item}`);
    if (it0.shipping && it0.shipping.logistic_type === 'fulfillment') return verificar(env, item, v, n);
    await ponerItem(env, item, v, n);
    await new Promise(r => setTimeout(r, 400));
    await verificar(env, item, v, n);
  }

  async function ponerItem(env, item, v, n) {
    // Si ML frena por exceso de pedidos (local_rate_limited / 429), espera y reintenta hasta 3 veces.
    for (let i = 0; ; i++) {
      try {
        if (v) return await mlPut(env, `/items/${item}/variations/${v}`, { available_quantity: n });
        return await mlPut(env, `/items/${item}`, { available_quantity: n });
      } catch (e) {
        if (i >= 3 || !/rate_limited|429|too many/i.test(String(e.message || e))) throw e;
        await new Promise(r => setTimeout(r, 1500 * (i + 1)));
      }
    }
  }

  async function correr(env, lote, desde, hacia, campo) {
    await tabla(env);
    const r = (await env.DB.prepare('SELECT * FROM stock_lote WHERE lote = ? AND estado = ? LIMIT 40').bind(lote, desde).all()).results || [];
    for (const f of r) {
      if (f !== r[0]) await new Promise(res => setTimeout(res, 250)); // un respiro entre publicaciones
      try { await poner(env, f.item, f.var, f[campo]); await env.DB.prepare('UPDATE stock_lote SET estado = ?, detalle = ? WHERE lote = ? AND item = ? AND var = ?').bind(hacia, '', lote, f.item, f.var).run(); }
      catch (e) { await env.DB.prepare('UPDATE stock_lote SET detalle = ? WHERE lote = ? AND item = ? AND var = ?').bind(String(e.message || e).slice(0, 150), lote, f.item, f.var).run(); }
    }
    const t = (await env.DB.prepare('SELECT estado, detalle, item, var, titulo, antes, despues FROM stock_lote WHERE lote = ?').bind(lote).all()).results || [];
    const nota = d => !d || /^(en Full|comparte)/.test(d);
    return { hechas: r.length, quedan: t.filter(x => x.estado === desde && nota(x.detalle)).length, filas: t };
  }

  async function handle(req, env, url) {
    const p = url.pathname;
    if (p === '/stock/lote') return new Response(PAGINA, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (req.method !== 'POST') return json({ error: 'usar POST' }, 405);
    try {
      if (p === '/stock/lote/simular') { const b = await req.json().catch(() => ({})); return json(await simular(env, b.lista)); }
      const lote = url.searchParams.get('lote') || '';
      if (p === '/stock/lote/aplicar') return json(await correr(env, lote, 'pendiente', 'aplicada', 'despues'));
      if (p === '/stock/lote/deshacer') return json(await correr(env, lote, 'aplicada', 'deshecha', 'antes'));
    } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }, 500); }
    return json({ error: 'no existe' }, 404);
  }
  return { handle, simular, correr };
}

const PAGINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cambios de stock ML</title><style>
body{font:15px Arial,sans-serif;max-width:980px;margin:0 auto;padding:16px;background:#f5f5f5}
textarea{width:100%;height:160px;font:13px monospace}button{font:inherit;padding:9px 16px;margin:6px 6px 6px 0;border-radius:6px;border:1px solid #888;cursor:pointer;background:#fff}
.ap{background:#1a73e8;color:#fff;border-color:#1a73e8}.de{background:#fff3e0}
table{border-collapse:collapse;width:100%;background:#fff;font-size:13px}td,th{border-bottom:1px solid #ddd;padding:5px;text-align:left}
.err{color:#c62828}.ok{color:#2e7d32}#est{font-weight:bold;margin:8px 0}
</style></head><body>
<h2>Cambios de stock ML</h2>
<p>Pegá una línea por publicación o variante: <code>MLA123456;id_variante;stock_nuevo</code> (si no tiene variantes, dejá vacío el medio: <code>MLA123456;;0</code>).</p>
<textarea id="l"></textarea><br>
<button onclick="sim()">1. Simular (no cambia nada)</button>
<button class="ap" id="ba" onclick="aplicar()" disabled>2. Aplicar</button>
<button class="de" id="bd" onclick="deshacer()" disabled>Deshacer (volver al stock de antes)</button>
<div id="est"></div><div id="t"></div>
<script>
const K=new URLSearchParams(location.search).get('key');let lote=null;
const esc=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const q=(p,b)=>fetch(p+(p.includes('?')?'&':'?')+'key='+encodeURIComponent(K),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(r=>r.json());
function tabla(f){document.getElementById('t').innerHTML='<table><tr><th>Publicación</th><th>Antes</th><th>Después</th><th>Estado</th></tr>'+f.map(x=>'<tr><td>'+esc(x.titulo)+'<br><small>'+esc(x.item)+(x.var?' v'+esc(x.var):'')+'</small></td><td>'+(x.antes??'')+'</td><td><b>'+x.despues+'</b></td><td class="'+(x.estado==='error'||(x.detalle&&!/^(en Full|comparte)/.test(x.detalle))?'err':x.estado==='aplicada'?'ok':'')+'">'+esc(x.estado)+(x.detalle?' · '+esc(x.detalle):'')+'</td></tr>').join('')+'</table>'}
const est=t=>document.getElementById('est').textContent=t;
async function sim(){est('Leyendo stock actual...');const r=await q('/stock/lote/simular',{lista:document.getElementById('l').value});
 if(r.error){est(r.error);return}lote=r.lote;tabla(r.filas);const ok=r.filas.filter(f=>f.estado==='pendiente').length;
 est('Simulado: '+ok+' para cambiar'+(r.filas.length-ok?', '+(r.filas.length-ok)+' con error (no se tocan)':'')+'. Revisá y tocá Aplicar.');document.getElementById('ba').disabled=!ok}
async function correr(p,txt){document.getElementById('ba').disabled=true;let r;do{est(txt+'...');r=await q(p+'?lote='+lote);if(r.error){est(r.error);return}tabla(r.filas)}while(r.hechas&&r.quedan);return r}
async function aplicar(){if(!confirm('¿Aplicar los cambios de stock en Mercado Libre?'))return;await correr('/stock/lote/aplicar','Aplicando');est('Listo. Si algo salió mal, tocá Deshacer.');document.getElementById('bd').disabled=false}
async function deshacer(){if(!confirm('¿Volver todo al stock que tenía antes?'))return;await correr('/stock/lote/deshacer','Volviendo atrás');est('Listo: volvió al stock de antes.')}
</script></body></html>`;
