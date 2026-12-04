// publicaciones_variantes.js: agrega variantes nuevas a publicaciones de ML copiando las fotos de una variante de otra
// publicación (pedido de Tobias, 30/11/2026, para armar las publicaciones de Full de platos de sitio navideños).
//
// Cada línea: MLA_destino;Nombre de la variante;MLA_origen;id_variante_origen
//   - La variante nueva se crea con STOCK 0 y el mismo precio de la publicación.
//   - Usa el mismo atributo que ya tienen las variantes de la publicación (COLOR o PATTERN_NAME).
//   - Las fotos se toman de la variante de origen y se suman a las fotos de la publicación.
//   - NO borra ni cambia las variantes que ya existen: se mandan todas con su id para que ML las conserve.
//   - Si ya hay una variante con ese nombre, no hace nada.
//
// API ML: GET /items/{id}; PUT /items/{id} { pictures, variations }.
// Páginas (con ?key=): /publicaciones/variantes   y   /publicaciones/variantes/parte (POST, la usa la página)

const MAX = 5;

export function makePublicacionesVariantes(d) {
  const { mlGet, mlSend } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 400);
  const norm = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const limpiarId = s => String(s || '').trim().toUpperCase().replace(/^MLA-?/, 'MLA');

  async function preparar(env, destino, nombre, origen, varOrigen) {
    const it = await mlGet(env, `/items/${destino}`);
    const vars = it.variations || [];
    if (!vars.length) throw new Error('la publicación destino no tiene variantes');
    if (it.catalog_listing) throw new Error('la publicación destino es de catálogo');
    const attrId = ((vars[0].attribute_combinations || [])[0] || {}).id;
    if (!attrId) throw new Error('no encontré el atributo de las variantes');
    if ((vars[0].attribute_combinations || []).length > 1) throw new Error('las variantes tienen más de un atributo, no lo armo automático');
    const existe = vars.find(v => norm(((v.attribute_combinations || [])[0] || {}).value_name) === norm(nombre));
    const src = await mlGet(env, `/items/${origen}`);
    const sv = (src.variations || []).find(v => String(v.id) === String(varOrigen));
    if (!sv) throw new Error(`no encontré la variante ${varOrigen} en ${origen}`);
    const fotos = sv.picture_ids || [];
    if (!fotos.length) throw new Error('la variante de origen no tiene fotos');
    return { it, vars, attrId, existe, fotos, srcNombre: (sv.attribute_combinations || []).map(a => a.value_name).join(' / ') };
  }

  async function aplicar(env, p, nombre) {
    const tenia = new Set((p.it.pictures || []).map(x => x.id));
    const pictures = [...(p.it.pictures || []).map(x => ({ id: x.id })), ...p.fotos.filter(id => !tenia.has(id)).map(id => ({ id }))];
    const variations = [
      ...p.vars.map(v => ({ id: v.id })),
      { attribute_combinations: [{ id: p.attrId, value_name: nombre }], price: p.it.price, available_quantity: 0, picture_ids: p.fotos },
    ];
    await mlSend(env, 'PUT', `/items/${p.it.id}`, { pictures, variations });
  }

  async function parte(env, modo, lineas) {
    const filas = [];
    for (const l of (lineas || []).slice(0, MAX)) {
      const [d0, n0, o0, v0] = l;
      const destino = limpiarId(d0), origen = limpiarId(o0), nombre = String(n0 || '').trim(), varOrigen = String(v0 || '').trim();
      const f = { destino, nombre, origen, varOrigen };
      try {
        if (!/^MLA\d+$/.test(destino) || !/^MLA\d+$/.test(origen) || !nombre || !/^\d+$/.test(varOrigen)) throw new Error('línea incompleta (destino;nombre;origen;variante_origen)');
        const p = await preparar(env, destino, nombre, origen, varOrigen);
        f.titulo = p.it.title; f.antes = `${p.vars.length} variantes · atributo ${p.attrId} · $${p.it.price}`;
        f.fotos = `${p.fotos.length} fotos de "${p.srcNombre}"`;
        if (p.existe) { f.hecho = 'ya existe una variante con ese nombre, no hice nada'; filas.push(f); continue; }
        if (modo === 'aplicar') {
          try {
            await aplicar(env, p, nombre);
            const it2 = await mlGet(env, `/items/${destino}`);
            const nueva = (it2.variations || []).find(v => norm(((v.attribute_combinations || [])[0] || {}).value_name) === norm(nombre));
            f.hecho = nueva ? `creada (variante ${nueva.id}, stock ${nueva.available_quantity})` : 'ML aceptó el cambio pero no veo la variante nueva';
            f.despues = `${(it2.variations || []).length} variantes`;
          } catch (e) { f.error = txt(e); }
        } else f.hecho = 'se crearía con stock 0';
      } catch (e) { f.error = txt(e); }
      filas.push(f);
    }
    return { modo, filas };
  }

  function page(key, prefill) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agregar variantes</title><style>body{font:15px system-ui;margin:16px;max-width:1100px}textarea{width:100%;height:120px;font:13px monospace}button{font:inherit;padding:8px 14px;margin:8px 8px 12px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px}.err{color:#b00}.ok{color:#070}</style>
<h2>Agregar variantes a publicaciones</h2>
<p>Una línea por variante: <code>MLA_destino;Nombre;MLA_origen;id_variante_origen</code>. Se crean con <b>stock 0</b> y las fotos de la variante de origen. No toca las variantes que ya existen.</p>
<textarea id="l">${String(prefill || '').replace(/[<&]/g, '')}</textarea>
<button onclick="correr('ver')">1. Revisar</button><button onclick="if(confirm('¿Crear estas variantes?'))correr('aplicar')">2. Crear variantes</button><div id="m"></div>
<table><thead><tr><th>Destino</th><th>Título</th><th>Variante nueva</th><th>Antes</th><th>Fotos</th><th>Qué hice</th><th>Después</th><th>Error</th></tr></thead><tbody id="t"></tbody></table>
<script>const key=${JSON.stringify(key || '')};
async function correr(modo){const m=document.getElementById('m');const t=document.getElementById('t');t.innerHTML='';
const L=document.getElementById('l').value.split('\\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(';').map(x=>x.trim()));
for(let i=0;i<L.length;i+=${MAX}){m.textContent='Trabajando... '+i+' de '+L.length;
const r=await fetch('/publicaciones/variantes/parte?key='+encodeURIComponent(key)+'&modo='+modo,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(L.slice(i,i+${MAX}))});
const d=await r.json();if(d.error){m.textContent='Error: '+d.error;return}
for(const f of d.filas){const tr=document.createElement('tr');tr.innerHTML='<td>'+f.destino+'</td><td>'+(f.titulo||'')+'</td><td>'+f.nombre+'</td><td>'+(f.antes||'')+'</td><td>'+(f.fotos||'')+'</td><td class="ok">'+(f.hecho||'')+'</td><td>'+(f.despues||'')+'</td><td class="err">'+(f.error||'')+'</td>';t.appendChild(tr);}}
m.textContent='Listo.';}</script>`;
  }
  return { parte, page };
}
