// panel_extra.js: herramientas nuevas del Panel PF (10/12/2026), además de las páginas que ya tenía el bot.
//   /x/tn-stock   -> buscar productos de la Tiendanube minorista y cambiar el stock de cada variante.
//   /x/ml-fotos   -> ver, ordenar, sacar y subir fotos de una publicación de ML (o de una variante).
// Cada cambio se registra en el historial del panel con quién, IP, antes y después (función log que pasa panel.js).

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const html = h => new Response(h, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
const txt = e => String((e && e.message) || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300);
const tnNom = v => (v == null ? '' : typeof v === 'string' ? v : v.es || Object.values(v)[0] || '');
const normId = s => { const m = String(s || '').toUpperCase().match(/MLA-?(\d{6,})/); return m ? 'MLA' + m[1] : ''; };

export function makePanelExtra({ mlGet, mlSend, getAccessToken, tnFetch, ML }) {

  // ---------------- Tiendanube (minorista directo, mayorista por el bot-mayorista): stock, precios y títulos
  // Las dos tiendas tienen las mismas tres herramientas. "nucleo" hace lo mismo que src/panel_api.js del bot-mayorista.
  const vista = v => ({ id: v.id, sku: v.sku || '', stock: v.stock, precio: v.price, promo: v.promotional_price, nombre: (v.values || []).map(tnNom).join(' / ') });
  const num = x => (x === '' || x == null ? null : Number(x));
  function nucleo(get, put) {
    return {
      async buscar(q) {
        if (q.length < 2) return { productos: [] };
        const r = await get(`/products?q=${encodeURIComponent(q)}&per_page=25&fields=id,name,handle,variants,published`);
        return { productos: (r || []).map(x => ({ id: x.id, nombre: tnNom(x.name), publicado: x.published, variantes: (x.variants || []).map(vista) })) };
      },
      async variante(b) {
        const pid = Number(b.producto), vid = Number(b.variante);
        if (!pid || !vid) throw new Error('datos no válidos');
        const prod = await get(`/products/${pid}?fields=id,name,variants`);
        const v = (prod && prod.variants || []).find(x => x.id === vid);
        if (!v) throw new Error('no encontré la variante');
        const cambio = {};
        if ('stock' in b) { const n = num(b.stock); if (n !== null && (!Number.isFinite(n) || n < 0)) throw new Error('stock no válido'); cambio.stock = n === null ? null : Math.round(n); }
        if ('precio' in b) { const n = num(b.precio); if (!Number.isFinite(n) || n <= 0) throw new Error('precio no válido'); cambio.price = String(n); }
        if ('promo' in b) { const n = num(b.promo); if (n !== null && (!Number.isFinite(n) || n <= 0)) throw new Error('precio promocional no válido'); cambio.promotional_price = n === null ? null : String(n); }
        if (!Object.keys(cambio).length) throw new Error('nada para cambiar');
        await put(`/products/${pid}/variants/${vid}`, cambio);
        const p2 = await get(`/products/${pid}?fields=id,name,variants`);
        const v2 = (p2.variants || []).find(x => x.id === vid) || v;
        return { ok: true, producto: pid, variante: vid, nombre: tnNom(prod.name) + ((v.values || []).length ? ' · ' + v.values.map(tnNom).join(' / ') : ''), antes: vista(v), despues: vista(v2) };
      },
      async producto(b) {
        // Cambia el título SIN cambiar la URL: Tiendanube genera una URL nueva si no se le manda la de antes.
        const pid = Number(b.producto), nombre = String(b.nombre || '').trim();
        if (!pid || nombre.length < 3) throw new Error('título no válido');
        const prod = await get(`/products/${pid}?fields=id,name,handle`);
        if (!prod) throw new Error('no encontré el producto');
        const name = typeof prod.name === 'object' && prod.name ? { ...prod.name, es: nombre } : { es: nombre };
        await put(`/products/${pid}`, { name, handle: prod.handle });
        const p2 = await get(`/products/${pid}?fields=id,name,handle`);
        return { ok: true, producto: pid, antes: { nombre: tnNom(prod.name) }, despues: { nombre: tnNom(p2.name) }, nombre: tnNom(p2.name) };
      },
    };
  }
  const minorista = env => nucleo(path => tnFetch(env, 'GET', path), (path, body) => tnFetch(env, 'PUT', path, body));
  async function mayo(env, path, init = {}) {
    if (!env.MAYO || !env.PANEL_MAYO_KEY) throw new Error('Falta conectar la mayorista (clave PANEL_MAYO_KEY).');
    const r = await env.MAYO.fetch('https://bot-mayorista' + path, { ...init, headers: { 'x-panel': env.PANEL_MAYO_KEY, 'Content-Type': 'application/json' } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'bot-mayorista ' + r.status);
    return d;
  }
  const mayorista = env => ({
    buscar: q => mayo(env, '/panel/tn/buscar?q=' + encodeURIComponent(q)),
    variante: b => mayo(env, '/panel/tn/variante', { method: 'POST', body: JSON.stringify(b) }),
    producto: b => mayo(env, '/panel/tn/producto', { method: 'POST', body: JSON.stringify(b) }),
  });
  const TIENDAS = { tn: 'Tiendanube minorista', tnm: 'Tiendanube mayorista' };
  const CAMPOS = { stock: 'stock', precios: 'precios', titulos: 'títulos' };
  const f = (campo, v) => campo === 'stock' ? `${v.stock ?? 'sin control'}` : campo === 'precios' ? `$${v.precio}${v.promo ? ' (promo $' + v.promo + ')' : ''}` : v.nombre;

  // /x/<tienda>/<campo>, /x/<tienda>/<campo>/buscar, /x/<tienda>/<campo>/guardar
  async function tienda(req, env, url, log) {
    const [, , td, campo, accion] = url.pathname.split('/');
    if (!TIENDAS[td] || !CAMPOS[campo]) return json({ error: 'no existe' }, 404);
    if (!accion) return html(pagTn(td, campo));
    const T = td === 'tn' ? minorista(env) : mayorista(env);
    try {
      if (accion === 'buscar') return json(await T.buscar((url.searchParams.get('q') || '').trim()));
      if (accion === 'guardar' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        const out = [];
        for (const c of (b.cambios || []).slice(0, 40)) {
          // Cada herramienta solo puede tocar su campo.
          const solo = campo === 'stock' ? { producto: c.producto, variante: c.variante, stock: c.stock }
            : campo === 'precios' ? Object.fromEntries(Object.entries({ producto: c.producto, variante: c.variante, precio: c.precio, promo: c.promo }).filter(([k, v]) => v !== undefined))
            : { producto: c.producto, nombre: c.nombre };
          try { out.push(campo === 'titulos' ? await T.producto(solo) : await T.variante(solo)); } catch (e) { out.push({ ...c, error: txt(e) }); }
        }
        const ok = out.filter(x => x.ok);
        if (ok.length) await log(td + ({ stock: '_stock', precios: '_precio', titulos: '_nombre' })[campo], `${TIENDAS[td]}, ${CAMPOS[campo]}: ${ok.length} cambios`,
          ok.map(x => ({ producto: x.producto, variante: x.variante, nombre: x.nombre, ...x.antes })),
          ok.map(x => ({ producto: x.producto, variante: x.variante, nombre: x.nombre, ...x.despues })),
          ok.slice(0, 8).map(x => campo === 'titulos' ? `• ${x.antes.nombre} → <b>${x.despues.nombre}</b>` : `• ${String(x.nombre).slice(0, 55)}: ${f(campo, x.antes)} → <b>${f(campo, x.despues)}</b>`).join('\n') + (ok.length > 8 ? `\n… y ${ok.length - 8} más` : ''));
        return json({ resultados: out });
      }
    } catch (e) { return json({ error: txt(e) }, 400); }
    return json({ error: 'no existe' }, 404);
  }

  // ---------------- Fotos de publicaciones ML
  async function leerItem(env, id) {
    const it = await mlGet(env, `/items/${id}?include_attributes=all`);
    if (!it || !it.id) throw new Error('No encontré la publicación ' + id);
    return it;
  }
  const varNom = v => (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ') || String(v.id);
  const resumen = it => ({
    id: it.id, titulo: it.title, estado: it.status, link: it.permalink,
    fotos: (it.pictures || []).map(f => ({ id: f.id, url: f.secure_url || f.url })),
    variantes: (it.variations || []).map(v => ({ id: v.id, nombre: varNom(v), stock: v.available_quantity, fotos: v.picture_ids || [] })),
  });

  async function mlFotos(req, env, url, log) {
    const p = url.pathname;
    if (p === '/x/ml-fotos') return html(PAG_FOTOS);
    if (p === '/x/ml-fotos/ver') {
      const id = normId(url.searchParams.get('id'));
      if (!id) return json({ error: 'Poné un MLA válido (por ejemplo MLA1134761331 o el link de la publicación).' }, 400);
      try { return json(resumen(await leerItem(env, id))); } catch (e) { return json({ error: txt(e) }, 400); }
    }
    if (p === '/x/ml-fotos/subir' && req.method === 'POST') {
      // Sube UNA imagen a ML y devuelve su id (todavía no la pone en ninguna publicación).
      const fd = await req.formData();
      const f = fd.get('file');
      if (!f || typeof f === 'string') return json({ error: 'Falta la imagen.' }, 400);
      if (f.size > 10 * 1024 * 1024) return json({ error: 'La imagen pesa más de 10 MB.' }, 400);
      for (let intento = 0; intento < 2; intento++) {
        const token = await getAccessToken(env, intento > 0);
        const up = new FormData(); up.append('file', f, f.name || 'foto.jpg');
        const r = await fetch(`${ML}/pictures/items/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: up });
        if (r.status === 401 && intento === 0) continue;
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.id) return json({ error: 'Mercado Libre no aceptó la imagen: ' + (d.message || r.status) }, 400);
        const v = (d.variations || []).sort((a, b) => (b.size || '').localeCompare(a.size || ''))[0] || {};
        return json({ id: d.id, url: v.secure_url || v.url || '' });
      }
    }
    if (p === '/x/ml-fotos/guardar' && req.method === 'POST') {
      // body: { id, variante (opcional), fotos: [ids en orden] }
      const b = await req.json().catch(() => ({}));
      const id = normId(b.id);
      const fotos = [...new Set((b.fotos || []).map(String).filter(Boolean))];
      if (!id) return json({ error: 'MLA no válido.' }, 400);
      if (!fotos.length) return json({ error: 'Tiene que quedar al menos una foto.' }, 400);
      if (fotos.length > 12) return json({ error: 'Mercado Libre acepta hasta 12 fotos por publicación o variante.' }, 400);
      try {
        const it = await leerItem(env, id);
        const antes = resumen(it);
        let body, que;
        if (b.variante) {
          const vid = Number(b.variante);
          const va = (it.variations || []).find(v => v.id === vid);
          if (!va) return json({ error: 'No encontré la variante.' }, 400);
          const variations = it.variations.map(v => ({ id: v.id, picture_ids: v.id === vid ? fotos : (v.picture_ids || []) }));
          const usadas = new Set(variations.flatMap(v => v.picture_ids));
          const orden = [...(it.pictures || []).map(f => f.id).filter(x => usadas.has(x)), ...fotos.filter(x => !(it.pictures || []).some(f => f.id === x))];
          body = { pictures: orden.map(x => ({ id: x })), variations };
          que = `variante ${varNom(va)}`;
        } else {
          // Si tiene variantes, las fotos que usan las variantes tienen que seguir en la publicación.
          const deVar = (it.variations || []).flatMap(v => v.picture_ids || []).filter(x => !fotos.includes(x));
          body = { pictures: [...fotos, ...new Set(deVar)].map(x => ({ id: x })) };
          que = 'publicación';
        }
        await mlSend(env, 'PUT', `/items/${id}`, body);
        const despues = resumen(await leerItem(env, id));
        await log('ml_imagenes', `Fotos de ${id} (${que}): ${fotos.length} fotos`,
          b.variante ? (antes.variantes.find(v => v.id === Number(b.variante)) || {}).fotos : antes.fotos.map(f => f.id),
          b.variante ? (despues.variantes.find(v => v.id === Number(b.variante)) || {}).fotos : despues.fotos.map(f => f.id),
          `• ${String(it.title).slice(0, 70)} (${que}): ${fotos.length} fotos\nhttps://articulo.mercadolibre.com.ar/${id.replace('MLA', 'MLA-')}`);
        return json({ ok: true, ...despues });
      } catch (e) { return json({ error: txt(e) }, 400); }
    }
    return json({ error: 'no existe' }, 404);
  }

  return { tienda, mlFotos };
}

const ESTILO = `<style>
body{margin:0;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;color:#1d1d1f;background:#fff;padding:16px}
input{font:inherit;padding:8px;border:1px solid #cbd0d8;border-radius:7px}button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #888;background:#fff;cursor:pointer}
button.p{background:#1a73e8;color:#fff;border-color:#1a73e8}button:disabled{opacity:.45;cursor:default}
table{border-collapse:collapse;width:100%;font-size:14px;margin-top:10px}td,th{border-bottom:1px solid #e5e7eb;padding:6px;text-align:left;vertical-align:middle}
.g{color:#6b7280;font-size:13px}.err{color:#c62828}.ok{color:#2e7d32}.cam{background:#fff8e1}
</style>`;

// Página de una herramienta de Tiendanube: buscar y editar en la tabla. Solo se manda lo que se cambió.
const pagTn = (td, campo) => {
  const tienda = td === 'tn' ? 'minorista' : 'mayorista';
  const ayuda = campo === 'stock' ? 'cambiá el stock (vacío = sin control de stock)'
    : campo === 'precios' ? 'cambiá el precio o el precio promocional (promo vacía = sin precio promocional)'
    : 'cambiá el título del producto (la URL del producto no cambia)';
  const cols = campo === 'stock' ? [['stock', 'Stock', 90]] : campo === 'precios' ? [['precio', 'Precio', 110], ['promo', 'Promo', 110]] : [];
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tiendanube ${tienda}</title>${ESTILO}</head><body>
<p class="g">Tiendanube <b>${tienda}</b>. Buscá por nombre o SKU, ${ayuda} y tocá Guardar. Lo que cambiás se marca en amarillo.</p>
<form onsubmit="buscar();return false"><input id="q" placeholder="Ej: platos de sitio celebremos" style="width:60%"> <button>Buscar</button></form>
<div id="r"></div><p><button class="p" id="g" onclick="guardar()" disabled>Guardar cambios</button> <span id="est"></span></p>
<script>
const B='/x/${td}/${campo}',CAMPO='${campo}',COLS=${JSON.stringify(cols)};
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const est=t=>document.getElementById('est').innerHTML=t;
const inp=(c,v,w,tipo)=>'<input '+(tipo==='t'?'type="text"':'type="number" min="0" step="any"')+' style="width:'+w+'" data-c="'+c+'" data-a="'+esc(v??'')+'" value="'+esc(v??'')+'" oninput="marcar(this)">';
async function buscar(){est('Buscando...');const d=await fetch(B+'/buscar?q='+encodeURIComponent(document.getElementById('q').value)).then(r=>r.json());const P=d.productos||[];let h='';
 if(CAMPO==='titulos')h=P.length?'<table><tr><th>Título</th><th>Variantes</th></tr>'+P.map(p=>'<tr data-p="'+p.id+'"><td>'+inp('nombre',p.nombre,'95%','t')+(p.publicado?'':' <span class="g">(oculto)</span>')+'</td><td class="g">'+p.variantes.length+'</td></tr>').join('')+'</table>':'';
 else h=P.length?'<table><tr><th>Producto</th><th>Variante</th><th>SKU</th>'+COLS.map(c=>'<th>'+c[1]+'</th>').join('')+'</tr>'+P.flatMap(p=>p.variantes.map(v=>'<tr data-p="'+p.id+'" data-v="'+v.id+'"><td>'+esc(p.nombre)+(p.publicado?'':' <span class="g">(oculto)</span>')+'</td><td>'+esc(v.nombre)+'</td><td class="g">'+esc(v.sku)+'</td>'+COLS.map(c=>'<td>'+inp(c[0],v[c[0]],c[2]+'px')+'</td>').join('')+'</tr>')).join('')+'</table>':'';
 document.getElementById('r').innerHTML=h||'<p class="g">'+(d.error?'<span class="err">'+esc(d.error)+'</span>':'No encontré productos.')+'</p>';est('');document.getElementById('g').disabled=true}
function marcar(i){i.classList.toggle('cam',i.value!==i.dataset.a);const tr=i.closest('tr');tr.classList.toggle('cam',!!tr.querySelector('input.cam'));document.getElementById('g').disabled=!document.querySelector('tr.cam')}
async function guardar(){const c=[...document.querySelectorAll('tr.cam')].map(tr=>{const o={producto:tr.dataset.p,variante:tr.dataset.v};tr.querySelectorAll('input.cam').forEach(i=>o[i.dataset.c]=i.value);return o});
 if(!c.length||!confirm('¿Guardar '+c.length+' cambios en la Tiendanube ${tienda}?'))return;document.getElementById('g').disabled=true;est('Guardando...');
 const d=await fetch(B+'/guardar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cambios:c})}).then(r=>r.json());
 const R=d.resultados||[],ok=R.filter(x=>x.ok).length,mal=R.filter(x=>x.error);est(d.error?'<span class="err">'+esc(d.error)+'</span>':'<span class="ok">Listo: '+ok+' guardados.</span>'+(mal.length?' <span class="err">'+mal.length+' con error: '+esc(mal.map(x=>x.error).join('; '))+'</span>':''));buscar()}
</script></body></html>`;
};

const PAG_FOTOS = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fotos ML</title>${ESTILO}
<style>.fotos{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0}.f{width:130px;border:1px solid #e5e7eb;border-radius:10px;padding:6px;text-align:center;background:#fafbfc}
.f img{width:118px;height:118px;object-fit:contain;background:#fff;border-radius:6px}.f button{padding:2px 8px;font-size:13px;margin:2px}.n{font-weight:700}
select{font:inherit;padding:7px;border-radius:7px}.drop{border:2px dashed #cbd0d8;border-radius:10px;padding:14px;text-align:center;color:#6b7280;cursor:pointer}.drop.on{border-color:#1a73e8;background:#f3f7ff}</style></head><body>
<p class="g">Poné el MLA o el link de la publicación. Podés ordenar, sacar y subir fotos; nada cambia en Mercado Libre hasta que tocás Guardar.</p>
<form onsubmit="ver();return false"><input id="id" placeholder="MLA1134761331 o link" style="width:60%"> <button>Ver</button></form>
<div id="pub"></div>
<script>
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let I=null,F=[],U={};
async function ver(){const d=await fetch('/x/ml-fotos/ver?id='+encodeURIComponent(document.getElementById('id').value)).then(r=>r.json());if(d.error){document.getElementById('pub').innerHTML='<p class="err">'+esc(d.error)+'</p>';return}I=d;U={};d.fotos.forEach(f=>U[f.id]=f.url);
 document.getElementById('pub').innerHTML='<h3>'+esc(d.titulo)+' <a class="g" href="'+esc(d.link)+'" target="_blank">ver en ML ↗</a></h3>'+(d.variantes.length?'<p>Fotos de: <select id="va" onchange="elegir()"><option value="">Toda la publicación</option>'+d.variantes.map(v=>'<option value="'+v.id+'">'+esc(v.nombre)+' (stock '+v.stock+')</option>').join('')+'</select></p>':'')+'<div class="fotos" id="fs"></div><div class="drop" id="dr" onclick="document.getElementById(\\'file\\').click()">Arrastrá fotos acá o tocá para elegirlas (JPG o PNG, mínimo 500 px)</div><input type="file" id="file" accept="image/*" multiple hidden onchange="subir(this.files)"><p><button class="p" onclick="guardar()">Guardar en Mercado Libre</button> <span id="est"></span></p>';
 const dr=document.getElementById('dr');dr.ondragover=e=>{e.preventDefault();dr.classList.add('on')};dr.ondragleave=()=>dr.classList.remove('on');dr.ondrop=e=>{e.preventDefault();dr.classList.remove('on');subir(e.dataTransfer.files)};elegir()}
function elegir(){const s=document.getElementById('va');const v=s&&s.value?I.variantes.find(x=>x.id==s.value):null;F=v?[...v.fotos]:I.fotos.map(f=>f.id);pintar()}
function pintar(){document.getElementById('fs').innerHTML=F.map((id,i)=>'<div class="f"><img src="'+esc(U[id]||'')+'" alt=""><div><span class="n">'+(i+1)+'</span> '+(i?'<button onclick="mov('+i+',-1)">◀</button>':'')+(i<F.length-1?'<button onclick="mov('+i+',1)">▶</button>':'')+'<button onclick="sacar('+i+')">✕</button></div></div>').join('')||'<p class="g">Sin fotos.</p>'}
function mov(i,d){[F[i],F[i+d]]=[F[i+d],F[i]];pintar()}function sacar(i){F.splice(i,1);pintar()}
const est=t=>document.getElementById('est').innerHTML=t;
async function subir(fs){for(const f of fs){est('Subiendo '+esc(f.name)+'...');const fd=new FormData();fd.append('file',f);const d=await fetch('/x/ml-fotos/subir',{method:'POST',body:fd}).then(r=>r.json());if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}U[d.id]=d.url;F.push(d.id);pintar()}est('Subidas. Tocá Guardar para ponerlas en la publicación.')}
async function guardar(){const s=document.getElementById('va');if(!confirm('¿Guardar estas '+F.length+' fotos en Mercado Libre?'))return;est('Guardando...');
 const d=await fetch('/x/ml-fotos/guardar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:I.id,variante:s?s.value:'',fotos:F})}).then(r=>r.json());
 if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}const sel=s?s.value:'';I=d;d.fotos.forEach(f=>U[f.id]=f.url);if(s)s.value=sel;elegir();est('<span class="ok">Listo, guardado en Mercado Libre.</span>')}
</script></body></html>`;
