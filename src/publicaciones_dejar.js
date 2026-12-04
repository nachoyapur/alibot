// publicaciones_dejar.js: deja UNA sola variante con stock en una publicación y pone en 0 el stock de todas las demás
// (pedido de Tobias, 30/11/2026, para preparar publicaciones de un solo diseño para Full). No borra variantes:
// guarda el stock que tenía cada una en KV para poder volverlo atrás con el botón "Restaurar".
//
// Cada línea: MLA;id_variante_que_queda
// API ML: GET /items/{id}; PUT /items/{id} { variations: [{ id, available_quantity }] } (se mandan TODAS las variantes
// con su id para que ML no borre ninguna; la que queda va sin cambios).
// Páginas (con ?key=): /publicaciones/dejar   y   /publicaciones/dejar/parte (POST, la usa la página)

const MAX = 5;

export function makePublicacionesDejar(d) {
  const { mlGet, mlSend } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 400);
  const limpiarId = s => String(s || '').trim().toUpperCase().replace(/^MLA-?/, 'MLA');
  const nom = v => (v.attribute_combinations || []).map(a => a.value_name).join(' / ');

  async function parte(env, modo, lineas) {
    const filas = [];
    for (const l of (lineas || []).slice(0, MAX)) {
      const id = limpiarId(l[0]), queda = String(l[1] || '').trim();
      const f = { id, queda };
      try {
        if (!/^MLA\d+$/.test(id) || !/^\d+$/.test(queda)) throw new Error('línea incompleta (MLA;id_variante)');
        const it = await mlGet(env, `/items/${id}`);
        const vars = it.variations || [];
        const v0 = vars.find(v => String(v.id) === queda);
        if (!v0) throw new Error(`la publicación no tiene la variante ${queda}`);
        f.titulo = it.title; f.nombre = nom(v0) + ` (stock ${v0.available_quantity})`;
        const bajar = vars.filter(v => String(v.id) !== queda && v.available_quantity > 0);
        f.antes = `${vars.length} variantes · ${bajar.length} con stock (${bajar.reduce((s, v) => s + v.available_quantity, 0)} u.)`;
        const clave = `dejar_respaldo_${id}`;
        if (modo === 'restaurar') {
          const resp = JSON.parse((await env.KV.get(clave)) || 'null');
          if (!resp) throw new Error('no hay respaldo guardado para esta publicación');
          const vivos = new Set(vars.map(v => String(v.id)));
          const variations = vars.map(v => (resp.stock[String(v.id)] !== undefined ? { id: v.id, available_quantity: resp.stock[String(v.id)] } : { id: v.id }));
          await mlSend(env, 'PUT', `/items/${id}`, { variations });
          f.hecho = `restauré el stock de ${Object.keys(resp.stock).filter(k => vivos.has(k)).length} variantes (respaldo del ${resp.fecha})`;
        } else if (modo === 'aplicar') {
          if (!bajar.length) { f.hecho = 'las demás variantes ya estaban en 0'; filas.push(f); continue; }
          const previo = JSON.parse((await env.KV.get(clave)) || 'null');
          const stock = Object.assign({}, previo ? previo.stock : {});
          for (const v of bajar) stock[String(v.id)] = v.available_quantity;   // no pisa un respaldo anterior con ceros
          await env.KV.put(clave, JSON.stringify({ fecha: new Date().toISOString(), queda, stock }));
          const variations = vars.map(v => (String(v.id) !== queda && v.available_quantity > 0 ? { id: v.id, available_quantity: 0 } : { id: v.id }));
          try {
            await mlSend(env, 'PUT', `/items/${id}`, { variations });
            const it2 = await mlGet(env, `/items/${id}`);
            const quedan = (it2.variations || []).filter(v => v.available_quantity > 0);
            f.hecho = `puse en 0 ${bajar.length} variantes (respaldo guardado)`;
            f.despues = `con stock: ${quedan.map(v => nom(v) + ' ' + v.available_quantity).join(', ') || 'ninguna'}`;
          } catch (e) { f.error = txt(e); }
        } else f.hecho = `pondría en 0: ${bajar.map(v => nom(v) + ' (' + v.available_quantity + ')').join(', ')}`;
      } catch (e) { f.error = txt(e); }
      filas.push(f);
    }
    return { modo, filas };
  }

  function page(key, prefill) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dejar una sola variante</title><style>body{font:15px system-ui;margin:16px;max-width:1100px}textarea{width:100%;height:120px;font:13px monospace}button{font:inherit;padding:8px 14px;margin:8px 8px 12px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px;vertical-align:top}.err{color:#b00}.ok{color:#070}</style>
<h2>Dejar una sola variante con stock</h2>
<p>Una línea por publicación: <code>MLA;id_variante_que_queda</code>. Pone en 0 el stock de las demás variantes (no las borra) y guarda cuánto tenía cada una para poder restaurarlo.</p>
<textarea id="l">${String(prefill || '').replace(/[<&]/g, '')}</textarea>
<button onclick="correr('ver')">1. Revisar</button><button onclick="if(confirm('¿Poner en 0 las demás variantes?'))correr('aplicar')">2. Aplicar</button><button onclick="if(confirm('¿Volver a poner el stock que tenían?'))correr('restaurar')">Restaurar</button><div id="m"></div>
<table><thead><tr><th>Publicación</th><th>Título</th><th>Queda</th><th>Antes</th><th>Qué hice</th><th>Después</th><th>Error</th></tr></thead><tbody id="t"></tbody></table>
<script>const key=${JSON.stringify(key || '')};
async function correr(modo){const m=document.getElementById('m');const t=document.getElementById('t');t.innerHTML='';
const L=document.getElementById('l').value.split('\\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(/[;,\\t ]+/));
for(let i=0;i<L.length;i+=${MAX}){m.textContent='Trabajando... '+i+' de '+L.length;
const r=await fetch('/publicaciones/dejar/parte?key='+encodeURIComponent(key)+'&modo='+modo,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(L.slice(i,i+${MAX}))});
const d=await r.json();if(d.error){m.textContent='Error: '+d.error;return}
for(const f of d.filas){const tr=document.createElement('tr');tr.innerHTML='<td>'+f.id+'</td><td>'+(f.titulo||'')+'</td><td>'+(f.nombre||f.queda)+'</td><td>'+(f.antes||'')+'</td><td class="ok">'+(f.hecho||'')+'</td><td>'+(f.despues||'')+'</td><td class="err">'+(f.error||'')+'</td>';t.appendChild(tr);}}
m.textContent='Listo.';}</script>`;
  }
  return { parte, page };
}
