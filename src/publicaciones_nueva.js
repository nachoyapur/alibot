// publicaciones_nueva.js: crea una publicación NUEVA en ML copiando otra (categoría, precio, tipo, envío, atributos,
// descripción) y le pone UNA sola variante, con las fotos de una variante de la publicación de origen
// (pedido de Tobias, 30/11/2026: "Platos de Sitio porta servilletas posa vasos eventos x20u" con Celebremos Plateado).
// No toca la publicación de origen. No es de catálogo (no se manda catalog_product_id).
//
// API ML: GET /items/{id}, GET /items/{id}/description, POST /items, POST /items/{id}/description.
// Páginas (con ?key=): /publicaciones/nueva   y   /publicaciones/nueva/parte (POST, la usa la página)

export function makePublicacionesNueva(d) {
  const { mlGet, mlSend } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 600);
  // Acepta "MLA123", "MLA-123", "123" o el link completo de la publicación, con espacios o caracteres invisibles (20/12/2026).
  const limpiarId = s => { const t = String(s || '').toUpperCase().replace(/[^A-Z0-9-]/g, ' '); const m = t.match(/MLA-?(\d{6,})/) || t.match(/\b(\d{8,})\b/); return m ? 'MLA' + m[1] : ''; };

  async function armar(env, p) {
    const origen = limpiarId(p.origen);
    const titulo = String(p.titulo || '').trim();
    const nombre = String(p.nombre || '').trim();
    const stock = Math.max(0, parseInt(p.stock, 10) || 0);
    if (!String(p.origen || '').trim()) throw new Error('falta la publicación de origen (si pegaste los datos arriba, tocá "Cargar en el formulario" antes de Revisar)');
    if (!/^MLA\d+$/.test(origen)) throw new Error('publicación de origen inválida: ' + String(p.origen).slice(0, 60));
    if (!titulo || titulo.length > 60) throw new Error('el título tiene que tener entre 1 y 60 caracteres');
    const it = await mlGet(env, `/items/${origen}?include_attributes=all`);
    // Origen sin variantes (17/12/2026): se copian las fotos de la publicación y no se arma variante.
    const sinVar = !(it.variations || []).length;
    const sv = sinVar ? { attributes: [], picture_ids: (it.pictures || []).map(x => x.id) } : (it.variations || []).find(v => String(v.id) === String(p.variante).trim());
    if (!sv) throw new Error(`no encontré la variante ${p.variante} en ${origen}`);
    if (!sinVar && !nombre) throw new Error('falta el nombre de la variante');
    const attrId = sinVar ? null : ((sv.attribute_combinations || [])[0] || {}).id;
    // Fotos propias subidas desde la página (20/12/2026): si vienen, reemplazan a las del origen, en ese orden.
    const propias = (Array.isArray(p.fotos) ? p.fotos : []).map(x => String(x).trim()).filter(x => /^[\w-]{6,80}$/.test(x)).slice(0, 12);
    const fotos = propias.length ? propias : (sv.picture_ids || []);
    if (!fotos.length) throw new Error('la variante de origen no tiene fotos');
    let desc = '';
    try { desc = (await mlGet(env, `/items/${origen}/description`)).plain_text || ''; } catch (e) { desc = ''; }
    // Descripción y precio propios (20/12/2026): para productos que no son iguales al origen (ej. set sin porta).
    const descNueva = String(p.descripcion || '').trim();
    if (descNueva) desc = descNueva;
    // "18.999" o "18999" o "18999,50": el punto con 3 cifras después es separador de miles.
    const pTxt = String(p.precio || '').trim().replace(/^\$\s*/, '');
    const precioNuevo = parseFloat(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(pTxt) ? pTxt.replace(/\./g, '').replace(',', '.') : pTxt.replace(',', '.'));
    if (String(p.precio || '').trim() && !(precioNuevo > 0)) throw new Error('precio inválido');
    // Se manda el texto (value_name): los value_id propios (MATERIAL, MODEL) ML no los resuelve en publicaciones nuevas.
    // PRODUCT_FEATURES y SHIPMENT_PACKING ML los ignora (no modificables), así que no se mandan.
    const NO = ['PRODUCT_FEATURES', 'SHIPMENT_PACKING', 'SALE_FORMAT', 'SELLER_PACKAGE_LENGTH', 'SELLER_PACKAGE_WIDTH', 'SELLER_PACKAGE_HEIGHT', 'SELLER_PACKAGE_WEIGHT',
      // Medidas que pone ML (no modificables) (17/12/2026).
      'PACKAGE_DATA_SOURCE', 'PACKAGE_HEIGHT', 'PACKAGE_LENGTH', 'PACKAGE_WEIGHT', 'PACKAGE_WIDTH'];
    // Condiciones de venta que ML no deja cargar en una publicación nueva (17/12/2026).
    const NO_TERMS = ['PURCHASE_MAX_QUANTITY', 'ALL_METHODS_REBATE_PRICE'];
    const attributes = (it.attributes || [])
      .filter(a => !NO.includes(a.id) && (a.value_name || a.value_id))
      .map(a => (a.value_name ? { id: a.id, value_name: a.value_name } : { id: a.id, value_id: a.value_id }));
    // Código de barras y SKU de la variante de origen (ML pide GTIN en esta categoría).
    for (const a of (sv.attributes || [])) {
      if (['GTIN', 'SELLER_SKU', 'EMPTY_GTIN_REASON'].includes(a.id) && a.value_name && !attributes.some(x => x.id === a.id)) attributes.push({ id: a.id, value_name: a.value_name });
    }
    // Código de barras cargado a mano en la página: reemplaza al de la variante de origen.
    const gtin = String(p.gtin || '').replace(/\D/g, '');
    if (gtin) { const g = attributes.find(x => x.id === 'GTIN'); if (g) g.value_name = gtin; else attributes.push({ id: 'GTIN', value_name: gtin }); }
    // SKU nuevo y "sin código de barras" (17/12/2026): para que la publicación nueva sea un producto distinto
    // (stock propio, sin catálogo) y no herede marcas del original, como Supermercado.
    const sku = String(p.sku || '').trim();
    if (sku) { const s = attributes.find(x => x.id === 'SELLER_SKU'); if (s) s.value_name = sku; else attributes.push({ id: 'SELLER_SKU', value_name: sku }); }
    if (p.singtin === true || p.singtin === 'si') {
      for (let i = attributes.length - 1; i >= 0; i--) if (['GTIN', 'EMPTY_GTIN_REASON'].includes(attributes[i].id)) attributes.splice(i, 1);
      attributes.push({ id: 'EMPTY_GTIN_REASON', value_name: 'Otra razón' });
    }
    const categoria = String(p.categoria || '').trim().toUpperCase();
    if (categoria && !/^MLA\d+$/.test(categoria)) throw new Error('categoría inválida (tiene que ser MLA seguido de números)');
    // Medidas del paquete (obligatorias en el modelo nuevo). Se cargan en la página.
    const num = (x, def) => { const n = parseFloat(String(x || '').replace(',', '.')); return n > 0 ? n : def; };
    attributes.push({ id: 'SELLER_PACKAGE_LENGTH', value_name: num(p.largo, 35) + ' cm' }, { id: 'SELLER_PACKAGE_WIDTH', value_name: num(p.ancho, 35) + ' cm' },
      { id: 'SELLER_PACKAGE_HEIGHT', value_name: num(p.alto, 3) + ' cm' }, { id: 'SELLER_PACKAGE_WEIGHT', value_name: num(p.peso, 300) + ' g' });
    const body = {
      title: titulo,
      category_id: categoria || it.category_id,
      price: precioNuevo > 0 ? precioNuevo : it.price,
      currency_id: it.currency_id,
      buying_mode: it.buying_mode,
      listing_type_id: it.listing_type_id,
      condition: it.condition,
      sale_terms: (it.sale_terms || []).filter(s => !NO_TERMS.includes(s.id)).map(s => (s.value_id ? { id: s.id, value_id: s.value_id } : { id: s.id, value_name: s.value_name })),
      shipping: { mode: (it.shipping || {}).mode || 'me2', local_pick_up: false, free_shipping: !!(it.shipping || {}).free_shipping },
      attributes,
      pictures: fotos.map(id => ({ id })),
      variations: sinVar ? [] : [{ attribute_combinations: [{ id: attrId, value_name: nombre }], price: precioNuevo > 0 ? precioNuevo : it.price, available_quantity: stock, picture_ids: fotos }],
    };
    if (sinVar) { delete body.variations; body.available_quantity = stock; }
    if (it.official_store_id) body.official_store_id = it.official_store_id;
    return { body, desc, origenTitulo: it.title, envioOrigen: it.shipping || null };
  }

  async function parte(env, modo, p) {
    const r = { modo };
    try {
      const a = await armar(env, p || {});
      r.origen = a.origenTitulo;
      const v0r = (a.body.variations || [])[0];
      r.resumen = `Título: ${a.body.title} · $${a.body.price} · ${a.body.listing_type_id} · categoría ${a.body.category_id} · ` +
        (v0r ? `variante "${v0r.attribute_combinations[0].value_name}" con stock ${v0r.available_quantity}` : `sin variantes, stock ${a.body.available_quantity}`) + ` y ${a.body.pictures.length} fotos · ` +
        `${a.body.attributes.length} atributos (${a.body.attributes.filter(x => /GTIN|SELLER_/.test(x.id)).map(x => x.id + ' ' + x.value_name).join(', ')}) · descripción ${a.desc ? (String(p.descripcion || '').trim() ? 'nueva' : 'copiada') : 'sin descripción'}`;
      if (modo === 'ver') {
        // Prueba en ML sin publicar (POST /items/validate): avisa si la categoría o algún dato no sirve.
        // Se valida igual que se publica: modelo "productos de usuario" (sin variantes; el diseño va como atributo y el
        // stock en la publicación). Antes se validaba con variantes y ML marcaba "variations is invalid with family" (20/12/2026).
        const v0 = (a.body.variations || [])[0];
        const b = v0 ? { ...a.body, family_name: a.body.title, available_quantity: v0.available_quantity,
          attributes: [...a.body.attributes.filter(x => x.id !== v0.attribute_combinations[0].id), { id: v0.attribute_combinations[0].id, value_name: v0.attribute_combinations[0].value_name }] }
          : { ...a.body, family_name: a.body.title };
        delete b.variations;
        // Se prueban las mismas formas que al publicar (sin título / con título; envío de la cuenta / me2). Con que una
        // pase alcanza: al publicar se usa la primera que ML acepte (20/12/2026, "User has not mode me1").
        const sinT = { ...b }; delete sinT.title;
        const sinE = x => { const c = { ...x }; delete c.shipping; return c; };
        const me2 = x => ({ ...x, shipping: { mode: 'me2' } });
        const errs = [];
        for (const x of [sinE(sinT), me2(sinT), sinE(b), me2(b)]) {
          try { await mlSend(env, 'POST', '/items/validate', x); r.validacion = 'ML lo acepta'; break; }
          catch (e) { errs.push(txt(e)); }
        }
        if (!r.validacion) r.validacion = 'ML marca: ' + [...new Set(errs)].join(' | ');
        // Diagnóstico (20/12/2026): si ninguna forma pasa, se prueba sacando una cosa por vez para encontrar el campo que
        // ML no acepta ("body.invalid_fields" no dice cuál). Solo valida, no publica nada.
        if (!r.validacion.startsWith('ML lo acepta')) {
          const base = me2(sinT);
          const pkg = /^SELLER_PACKAGE_/;
          const pruebas = [
            ['me2 completo', { mode: 'me2', local_pick_up: false, free_shipping: false }],
            ['sin condiciones de venta', null, x => { delete x.sale_terms; }],
            ['sin medidas del paquete', null, x => { x.attributes = x.attributes.filter(a => !pkg.test(a.id)); }],
            ['sin el atributo del diseño', null, x => { if (v0) x.attributes = x.attributes.filter(a => a.id !== v0.attribute_combinations[0].id); }],
            ['sin tienda oficial', null, x => { delete x.official_store_id; }],
            ['sin fotos', null, x => { delete x.pictures; }],
            ['solo marca, modelo, código y medidas', null, x => { x.attributes = x.attributes.filter(a => ['BRAND', 'MODEL', 'GTIN', 'SELLER_SKU', 'EMPTY_GTIN_REASON'].includes(a.id) || pkg.test(a.id)); }],
            ['clásica (gold_special → free)', null, x => { x.listing_type_id = 'gold_special'; delete x.sale_terms; x.attributes = x.attributes.filter(a => ['BRAND', 'MODEL', 'GTIN', 'SELLER_SKU'].includes(a.id) || pkg.test(a.id)); }],
          ];
          r.diagnostico = [];
          for (const [nom, envio, cambio] of pruebas) {
            const x = JSON.parse(JSON.stringify(base));
            if (envio) x.shipping = envio;
            if (cambio) cambio(x);
            try { await mlSend(env, 'POST', '/items/validate', x); r.diagnostico.push(nom + ': ACEPTA'); }
            catch (e) { r.diagnostico.push(nom + ': ' + txt(e).slice(0, 160)); }
          }
          r.atributos = base.attributes.map(a => a.id + '=' + (a.value_name || a.value_id)).join(', ');
          r.envioOrigen = JSON.stringify(a.envioOrigen);
        }
      }
      if (modo === 'publicar') {
        // ML pasó algunas categorías al modelo "productos de usuario": no acepta variantes, pide family_name y stock
        // en la publicación. Se prueba primero ese modelo (el diseño va como atributo) y después el viejo con variantes.
        const v0 = (a.body.variations || [])[0];
        const up = v0 ? { ...a.body, family_name: a.body.title, available_quantity: v0.available_quantity,
          attributes: [...a.body.attributes.filter(x => x.id !== v0.attribute_combinations[0].id), { id: v0.attribute_combinations[0].id, value_name: v0.attribute_combinations[0].value_name }] }
          : { ...a.body, family_name: a.body.title };
        delete up.variations;
        const upSinTitulo = { ...up }; delete upSinTitulo.title;
        const sinEnvio = b => { const c = { ...b }; delete c.shipping; return c; };
        const soloMe2 = b => ({ ...b, shipping: { mode: 'me2' } });
        // "User has not mode me1": se prueba sin datos de envío (ML pone el de la cuenta) y con solo me2.
        const intentos = [['sin título, envío de la cuenta', sinEnvio(upSinTitulo)], ['sin título, me2', soloMe2(upSinTitulo)],
          ['con título, envío de la cuenta', sinEnvio(up)]];
        let nueva = null; const errores = [];
        for (const [nom, b] of intentos) {
          try { nueva = await mlSend(env, 'POST', '/items', b); r.modelo = nom; break; }
          catch (e) {
            errores.push(nom + ': ' + txt(e));
            // Si ML rechaza alguna condición de venta, se saca y se reintenta una vez.
            const malos = [...String(e.message || e).matchAll(/modify sale term ([A-Z_]+)/g)].map(x => x[1]);
            if (malos.length) {
              const b2 = { ...b, sale_terms: (b.sale_terms || []).filter(s => !malos.includes(s.id)) };
              try { nueva = await mlSend(env, 'POST', '/items', b2); r.modelo = nom + ', sin ' + malos.join(', '); break; }
              catch (e2) { errores.push(nom + ' sin ' + malos.join(', ') + ': ' + txt(e2)); }
            }
          }
        }
        // Si ML rechaza el código de barras por estar usado en otra categoría, se reintenta sin GTIN,
        // con EMPTY_GTIN_REASON "Otra razón" (el mismo valor que ya usa la cuenta en otras publicaciones).
        if (!nueva && errores.some(e => /c[oó]digo universal|GTIN/i.test(e))) {
          const sinGtin = b => ({ ...b, attributes: [...b.attributes.filter(x => x.id !== 'GTIN'), { id: 'EMPTY_GTIN_REASON', value_name: 'Otra razón' }] });
          for (const [nom, b] of intentos.slice(0, 2)) {
            try { nueva = await mlSend(env, 'POST', '/items', sinGtin(b)); r.modelo = nom + ', sin código de barras'; break; }
            catch (e) { errores.push(nom + ' sin GTIN: ' + txt(e)); }
          }
        }
        if (!nueva) throw new Error(errores.join(' | '));
        r.id = nueva.id; r.link = nueva.permalink; r.estado = nueva.status; r.tituloFinal = nueva.title;
        if (a.desc) {
          try { await mlSend(env, 'POST', `/items/${nueva.id}/description`, { plain_text: a.desc }); r.descripcion = 'cargada'; }
          catch (e) { r.descripcion = 'no se pudo cargar: ' + txt(e); }
        }
      }
    } catch (e) { r.error = txt(e); }
    return r;
  }

  function page(key, q) {
    const v = n => String(q.get(n) || '').replace(/[<&"]/g, '');
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Publicación nueva</title><style>body{font:15px system-ui;margin:16px;max-width:900px}label{display:block;margin:8px 0 2px}input{width:100%;font:inherit;padding:6px}button{font:inherit;padding:8px 14px;margin:12px 8px 12px 0}.err{color:#b00}.ok{color:#070}</style>
<h2>Publicación nueva copiando otra</h2>
<p>Copia categoría, precio, tipo, envío, atributos y descripción de la publicación de origen, y le pone una sola variante con las fotos de la variante elegida (o las que subas vos). No toca la publicación de origen.</p>
<details open style="margin:8px 0;padding:8px;border:1px solid #ccc;border-radius:6px"><summary><b>Pegar datos</b> (opcional): pegá el bloque y tocá Cargar</summary>
<textarea id="pegar" rows="8" style="width:100%;font:13px monospace" placeholder="origen: MLA...&#10;titulo: ...&#10;sku: ...&#10;categoria: MLA...&#10;sin codigo de barras: si&#10;stock: 10"></textarea>
<button type="button" onclick="cargar()">Cargar en el formulario</button><span id="pm"></span></details>
<label>Publicación de origen</label><input id="origen" value="${v('origen')}">
<label>Variante de origen (id) · vacío si la publicación no tiene variantes</label><input id="variante" value="${v('variante')}">
<label>Título nuevo (máx. 60)</label><input id="titulo" maxlength="60" value="${v('titulo')}">
<label>Nombre de la variante · vacío si no tiene variantes</label><input id="nombre" value="${v('nombre')}">
<label>Código de barras (GTIN), vacío = el de la variante de origen</label><input id="gtin" value="${v('gtin')}">
<label><input type="checkbox" id="singtin" style="width:auto"> Publicar sin código de barras (producto nuevo, sin catálogo)</label>
<label>SKU nuevo (vacío = el del origen)</label><input id="sku" value="${v('sku')}">
<label>Categoría (vacío = la del origen; ej. MLA413649 = Cotillón > Descartables para Fiestas > Servilletas)</label><input id="categoria" value="${v('categoria')}">
<label>Precio (vacío = el del origen)</label><input id="precio" value="${v('precio')}">
<label>Descripción nueva (vacío = se copia la del origen)</label><textarea id="descripcion" rows="8" style="width:100%;font:13px system-ui"></textarea>
<label>Fotos propias (opcional; si subís, se usan estas en vez de las del origen, en este orden; la primera es la principal)</label>
<input type="file" id="archivos" accept="image/*" multiple onchange="subirFotos(this.files)"><div id="fotos" style="display:flex;flex-wrap:wrap;gap:6px;margin:6px 0"></div><span id="fm"></span>
<label>Stock inicial</label><input id="stock" value="${v('stock') || '0'}">
<label>Paquete: largo (cm)</label><input id="largo" value="${v('largo') || '35'}">
<label>Paquete: ancho (cm)</label><input id="ancho" value="${v('ancho') || '35'}">
<label>Paquete: alto (cm)</label><input id="alto" value="${v('alto') || '3'}">
<label>Paquete: peso (g)</label><input id="peso" value="${v('peso') || '300'}">
<button onclick="correr('ver')">1. Revisar</button><button onclick="if(confirm('¿Publicar en Mercado Libre?'))correr('publicar')">2. Publicar</button>
<div id="m"></div>
<script>const key=${JSON.stringify(key || '')};
// Pegar datos (17/12/2026): líneas "campo: valor" (o "campo = valor") que llenan el formulario.
function cargar(){const alias={'origen':'origen','publicacion de origen':'origen','variante':'variante','variante de origen':'variante','titulo':'titulo','titulo nuevo':'titulo','nombre':'nombre','nombre de la variante':'nombre','gtin':'gtin','codigo de barras':'gtin','sku':'sku','sku nuevo':'sku','categoria':'categoria','stock':'stock','stock inicial':'stock','precio':'precio','precio nuevo':'precio','largo':'largo','ancho':'ancho','alto':'alto','peso':'peso','sin codigo de barras':'singtin','singtin':'singtin'};
const norm=s=>s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[()]/g,'').replace(/\\s+/g,' ').trim();let n=0;
const LS=document.getElementById('pegar').value.split(/\\n/);for(let i=0;i<LS.length;i++){const l=LS[i];const m=l.match(/^\\s*([^:=]+?)\\s*[:=]\\s*(.*)$/);if(!m)continue;const kd=norm(m[1]);
if(kd==='descripcion'||kd==='descripcion nueva'){document.getElementById('descripcion').value=[m[2]].concat(LS.slice(i+1)).join('\\n').trim();n++;break;}
const k=alias[kd];if(!k)continue;const val=m[2].trim();
if(k==='singtin'){document.getElementById('singtin').checked=/^(si|sí|s|true|1|x|tildado)$/i.test(val);}else{document.getElementById(k).value=val.replace(/\\s*(cm|g)$/i,'');}n++;}
document.getElementById('pm').textContent=' '+n+' campos cargados. Revisá y tocá Revisar.';}
// Fotos propias (20/12/2026): se suben a ML apenas se eligen y se guardan los ids en orden.
let FOTOS=[];function pintarFotos(){document.getElementById('fotos').innerHTML=FOTOS.map((f,i)=>'<div style="text-align:center;font:12px system-ui"><img src="'+f.url+'" style="width:90px;height:90px;object-fit:cover;border:1px solid #ccc"><br>'+(i+1)+' <a href="#" onclick="FOTOS.splice('+i+',1);pintarFotos();return false">quitar</a>'+(i?' <a href="#" onclick="const x=FOTOS.splice('+i+',1)[0];FOTOS.splice('+(i-1)+',0,x);pintarFotos();return false">◀</a>':'')+'</div>').join('')}
async function subirFotos(fs){const fm=document.getElementById('fm');for(const f of fs){fm.textContent='Subiendo '+f.name+'...';const fd=new FormData();fd.append('file',f);
const d=await fetch('/publicaciones/nueva/foto?key='+encodeURIComponent(key),{method:'POST',body:fd}).then(r=>r.json()).catch(e=>({error:String(e)}));
if(d.error){fm.textContent='Error con '+f.name+': '+d.error;return}FOTOS.push(d);pintarFotos()}fm.textContent=FOTOS.length+' fotos listas.';document.getElementById('archivos').value=''}
async function correr(modo){const m=document.getElementById('m');m.textContent='Trabajando...';
const p={};for(const n of ['origen','variante','titulo','nombre','gtin','sku','categoria','precio','descripcion','stock','largo','ancho','alto','peso'])p[n]=document.getElementById(n).value;p.singtin=document.getElementById('singtin').checked;p.fotos=FOTOS.map(f=>f.id);
const r=await fetch('/publicaciones/nueva/parte?key='+encodeURIComponent(key)+'&modo='+modo,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
const d=await r.json();let h='';
if(d.origen)h+='<p>Origen: '+d.origen+'</p>';if(d.resumen)h+='<p>'+d.resumen+'</p>';if(d.validacion)h+='<p class="'+(/acepta/.test(d.validacion)?'ok':'err')+'">'+d.validacion+'</p>';if(d.diagnostico)h+='<p><b>Diagnóstico (copiáselo a Claude):</b></p><pre style="white-space:pre-wrap;font:12px monospace;background:#f4f4f4;padding:8px">'+d.diagnostico.join('\\n')+'\\n\\natributos: '+(d.atributos||'')+'\\nenvío origen: '+(d.envioOrigen||'')+'</pre>';
if(d.id)h+='<p class="ok">Publicada: <b>'+d.id+'</b> ('+d.estado+', '+(d.modelo||'')+') · título: '+(d.tituloFinal||'')+' · <a href="'+d.link+'" target="_blank">abrir</a> · descripción: '+(d.descripcion||'-')+'</p>';
if(d.error)h+='<p class="err">Error: '+d.error+'</p>';m.innerHTML=h||'Listo.';}</script>`;
  }
  return { parte, page };
}
