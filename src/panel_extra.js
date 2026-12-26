// panel_extra.js: herramientas nuevas del Panel PF (10/12/2026), además de las páginas que ya tenía el bot.
//   /x/tn-stock   -> buscar productos de la Tiendanube minorista y cambiar el stock de cada variante.
//   /x/ml-fotos   -> ver, ordenar, sacar y subir fotos de una publicación de ML (o de una variante).
// Cada cambio se registra en el historial del panel con quién, IP, antes y después (función log que pasa panel.js).

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const html = h => new Response(h, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
const txt = e => String((e && e.message) || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300);
const tnNom = v => (v == null ? '' : typeof v === 'string' ? v : v.es || Object.values(v)[0] || '');
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
// Fotos por diseño (10/12/2026): el nombre del archivo es el nombre del diseño. Se compara sin mayúsculas, acentos,
// signos ni extensión. "exacto" = igual al nombre de la variante; "parecido" = el nombre del archivo aparece entero
// dentro del de la variante (o del título, para publicaciones sin variantes). Siempre gana el archivo más largo.
const normD = s => ' ' + String(s || '').replace(/\.[a-z0-9]{2,5}$/i, '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
function emparejar(nombres, objetivos) {
  // objetivos: [{ ..., nombre, conVariante }] ; devuelve [{ ...objetivo, archivo, tipo }]
  const F = nombres.map(n => ({ n, k: normD(n) })).filter(f => f.k.trim()).sort((a, b) => b.k.length - a.k.length);
  const out = [];
  for (const o of objetivos) {
    const k = normD(o.nombre);
    let f = F.find(f => f.k === k), tipo = 'exacto';
    if (!f) { f = F.find(f => k.includes(f.k)); tipo = o.conVariante ? 'parecido' : 'título'; }
    if (f) out.push({ ...o, archivo: f.n, tipo });
  }
  return out;
}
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

  async function guardarFotos(env, b, log, itYa) {
    const id = normId(b.id);
    const fotos = [...new Set((b.fotos || []).map(String).filter(Boolean))];
    if (!id) throw new Error('MLA no válido.');
    if (!fotos.length) throw new Error('Tiene que quedar al menos una foto.');
    if (fotos.length > 12) throw new Error('Mercado Libre acepta hasta 12 fotos por publicación o variante.');
    const it = itYa || await leerItem(env, id);
        const antes = resumen(it);
        let body, que;
        if (b.variante) {
          const vid = Number(b.variante);
          const va = (it.variations || []).find(v => v.id === vid);
          if (!va) throw new Error('No encontré la variante.');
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
        return { ok: true, ...despues };
  }

  async function mlFotos(req, env, url, log) {
    // "Fotos en lote" usa las mismas funciones bajo /x/ml-fotos-lote/... (tiene su propio permiso).
    const lote = url.pathname.startsWith('/x/ml-fotos-lote'), diseno = url.pathname.startsWith('/x/ml-fotos-diseno');
    const p = lote ? url.pathname.replace('/x/ml-fotos-lote', '/x/ml-fotos') : diseno ? url.pathname.replace('/x/ml-fotos-diseno', '/x/ml-fotos') : url.pathname;
    if (p === '/x/ml-fotos') return html(lote ? PAG_LOTE : diseno ? pagDiseno('ml') : PAG_FOTOS);
    if (p === '/x/ml-fotos/plan' && req.method === 'POST') {
      // body: { ids: [MLA...], nombres: [archivos], sinVar: bool } -> qué foto va a qué publicación/variante
      const b = await req.json().catch(() => ({}));
      const ids = [...new Set((b.ids || []).map(normId).filter(Boolean))].slice(0, 300);
      if (!ids.length) return json({ error: 'Pegá al menos una publicación (MLA).' }, 400);
      const obj = [], errores = [];
      for (let i = 0; i < ids.length; i += 10) {
        await Promise.all(ids.slice(i, i + 10).map(async id => {
          try {
            const it = await leerItem(env, id);
            if ((it.variations || []).length) for (const v of it.variations) obj.push({ id, variante: v.id, nombre: varNom(v), titulo: it.title, estado: it.status, conVariante: true });
            else if (b.sinVar) obj.push({ id, variante: '', nombre: it.title, titulo: it.title, estado: it.status, conVariante: false });
          } catch (e) { errores.push(id + ': ' + txt(e)); }
        }));
      }
      const filas = emparejar(b.nombres || [], obj);
      const usados = new Set(filas.map(f => f.archivo));
      return json({ filas, sinFoto: obj.filter(o => !filas.some(f => f.id === o.id && f.variante === o.variante)).map(o => ({ id: o.id, variante: o.variante, nombre: o.nombre })),
        sinUsar: (b.nombres || []).filter(n => !usados.has(n)), errores });
    }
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
      try { return json(await guardarFotos(env, b, log)); } catch (e) { return json({ error: txt(e) }, 400); }
    }
    if (p === '/x/ml-fotos/fin' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      const ok = (b.ok || []).slice(0, 200).map(normId).filter(Boolean);
      if (ok.length) await log('ml_imagenes', `Fotos en lote: ${ok.length} publicaciones`, null, ok,
        `Fotos en lote (${esc(b.modo || '')}): ${ok.length} publicaciones\n` + ok.slice(0, 10).map(x => '• ' + x).join('\n') + (ok.length > 10 ? `\n… y ${ok.length - 10} más` : '') + (b.errores ? `\n⚠️ ${b.errores} con error` : ''));
      return json({ ok: true });
    }
    if (p === '/x/ml-fotos/insertar' && req.method === 'POST') {
      // body: { id, variante (opcional), foto: id de la foto ya subida, modo: 'insertar' | 'reemplazar' | 'final', pos: 1.. }
      const b = await req.json().catch(() => ({}));
      try {
        const id = normId(b.id);
        if (!id) throw new Error('MLA no válido.');
        if (!b.foto) throw new Error('Falta la foto.');
        const it = await leerItem(env, id);
        let act;
        if (b.variante) {
          const va = (it.variations || []).find(v => v.id === Number(b.variante));
          if (!va) throw new Error('No encontré la variante ' + b.variante + ' en ' + id + '.');
          act = [...(va.picture_ids || [])];
        } else if ((it.variations || []).length && !b.todas) {
          throw new Error('Tiene variantes: poné MLA;id_variante (están en la hoja Variantes del catálogo).');
        } else act = (it.pictures || []).map(f => f.id);
        const pos = Math.max(1, Math.min(Number(b.pos) || 2, act.length + 1)) - 1;
        if (b.modo === 'reemplazar' && act.length) act[Math.min(pos, act.length - 1)] = String(b.foto);
        else if (b.modo === 'final') act.push(String(b.foto));
        else act.splice(pos, 0, String(b.foto));
        // En lote no avisa por cada una: la página avisa una sola vez al final (/fin).
        return json(await guardarFotos(env, { id, variante: b.variante, fotos: act.slice(0, 12) }, (a, d, x, y) => log(a, d, x, y), it));
      } catch (e) { return json({ error: txt(e) }, 400); }
    }
    return json({ error: 'no existe' }, 404);
  }

  // ---------------- Fotos de Tiendanube (minorista directo, mayorista por bot-mayorista /panel/tn/img)
  const tnCall = (env, td) => td === 'tn'
    ? (m, ruta, cuerpo) => tnFetch(env, m, ruta, cuerpo)
    : async (m, ruta, cuerpo) => (await mayo(env, '/panel/tn/img', { method: 'POST', body: JSON.stringify({ metodo: m, ruta, cuerpo }) })).data;
  const vistaProd = p => ({ id: p.id, nombre: tnNom(p.name),
    fotos: (p.images || []).sort((a, b) => a.position - b.position).map(i => ({ id: i.id, src: i.src, pos: i.position })),
    variantes: (p.variants || []).map(v => ({ id: v.id, nombre: (v.values || []).map(tnNom).join(' / '), foto: v.image_id || null })) });
  async function tnFotos(req, env, url, log) {
    const [, , td, , accion] = url.pathname.split('/');   // /x/<td>/fotos[/accion]
    if (!TIENDAS[td]) return json({ error: 'no existe' }, 404);
    const lote = url.searchParams.get('lote') === '1';
    if (!accion) return url.searchParams.get('diseno') === '1' ? html(pagDiseno(td)) : html(pagTnFotos(td, lote));
    const C = tnCall(env, td), T = td === 'tn' ? minorista(env) : mayorista(env);
    if (accion === 'plan' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      const ids = [...new Set((b.ids || []).map(x => String(x).replace(/\D/g, '')).filter(x => x.length >= 5))].slice(0, 300);
      if (!ids.length) return json({ error: 'Pegá al menos un id de producto.' }, 400);
      const obj = [], errores = [];
      for (let i = 0; i < ids.length; i += 5) {
        await Promise.all(ids.slice(i, i + 5).map(async id => {
          try {
            const pr = await C('GET', `/products/${Number(id)}?fields=id,name,variants`);
            const vs = (pr.variants || []).filter(v => (v.values || []).length);
            if (vs.length) for (const v of vs) obj.push({ id, variante: v.id, nombre: (v.values || []).map(tnNom).join(' / '), titulo: tnNom(pr.name), conVariante: true });
            else if (b.sinVar) obj.push({ id, variante: '', nombre: tnNom(pr.name), titulo: tnNom(pr.name), conVariante: false });
          } catch (e) { errores.push(id + ': ' + txt(e)); }
        }));
      }
      const filas = emparejar(b.nombres || [], obj);
      const usados = new Set(filas.map(f => f.archivo));
      return json({ filas, sinFoto: obj.filter(o => !filas.some(f => f.id === o.id && f.variante === o.variante)).map(o => ({ id: o.id, variante: o.variante, nombre: o.nombre })),
        sinUsar: (b.nombres || []).filter(n => !usados.has(n)), errores });
    }
    const leerP = async pid => { const p = await C('GET', `/products/${Number(pid)}?fields=id,name,images,variants`); if (!p || !p.id) throw new Error('No encontré el producto ' + pid); return p; };
    try {
      if (accion === 'buscar') return json(await T.buscar((url.searchParams.get('q') || '').trim()));
      if (accion === 'ver') return json(vistaProd(await leerP(url.searchParams.get('id'))));
      if (req.method !== 'POST') return json({ error: 'usar POST' }, 405);
      const b = await req.json().catch(() => ({}));
      const pid = Number(b.producto);
      if (!pid) throw new Error('Falta el producto.');
      if (accion === 'subir') {
        // b.data = imagen en base64 (sin el "data:...;base64,"), b.nombre, b.pos (opcional, 1 = la principal)
        if (!b.data || String(b.data).length > 14e6) throw new Error('Imagen vacía o de más de 10 MB.');
        const antes = await leerP(pid);
        if ((antes.images || []).length >= 250) throw new Error('El producto ya tiene demasiadas fotos.');
        const cuerpo = { attachment: String(b.data), filename: String(b.nombre || 'foto.jpg').slice(0, 100) };
        if (b.pos) cuerpo.position = Math.max(1, Number(b.pos) || 1);
        await C('POST', `/products/${pid}/images`, cuerpo);
        const p = vistaProd(await leerP(pid));
        const viejas = new Set((antes.images || []).map(i => i.id));
        p.nueva = (p.fotos.find(f => !viejas.has(f.id)) || {}).id || null;
        await log(td + '_fotos', `Foto nueva en ${TIENDAS[td]}: ${p.nombre} (producto ${pid})${b.pos ? ', posición ' + b.pos : ''}`, (antes.images || []).length + ' fotos', p.fotos.length + ' fotos', b.silencio ? null : `• ${esc(p.nombre)}: foto nueva${b.pos ? ' en la posición ' + b.pos : ''}`);
        return json(p);
      }
      if (accion === 'orden') {
        const ids = (b.fotos || []).map(Number).filter(Boolean);
        const antes = vistaProd(await leerP(pid));
        for (let i = 0; i < ids.length; i++) {
          // Se mandan todas en orden: Tiendanube corre las demás cada vez, así que al final quedan como se pidió.
          if (antes.fotos.some(f => f.id === ids[i])) await C('PUT', `/products/${pid}/images/${ids[i]}`, { position: i + 1 });
        }
        const p = vistaProd(await leerP(pid));
        await log(td + '_fotos', `Orden de fotos en ${TIENDAS[td]}: ${p.nombre}`, antes.fotos.map(f => f.id), p.fotos.map(f => f.id));
        return json(p);
      }
      if (accion === 'borrar') {
        const iid = Number(b.foto);
        await C('DELETE', `/products/${pid}/images/${iid}`);
        const p = vistaProd(await leerP(pid));
        await log(td + '_fotos', `Foto borrada en ${TIENDAS[td]}: ${p.nombre} (foto ${iid})`, iid, null, `• ${esc(p.nombre)}: se borró una foto`);
        return json(p);
      }
      if (accion === 'variante') {
        await C('PUT', `/products/${pid}/variants/${Number(b.variante)}`, { image_id: Number(b.foto) || null });
        const p = vistaProd(await leerP(pid));
        await log(td + '_fotos', `Foto de variante en ${TIENDAS[td]}: ${p.nombre} (variante ${b.variante})`, null, b.foto);
        return json(p);
      }
      if (accion === 'fin') {
        const ok = (b.ok || []).slice(0, 300);
        if (ok.length) await log(td + '_fotos', `Fotos en lote ${TIENDAS[td]}: ${ok.length} productos`, null, ok, `Fotos en lote (${TIENDAS[td]}): ${ok.length} productos` + (b.errores ? `\n⚠️ ${b.errores} con error` : ''));
        return json({ ok: true });
      }
    } catch (e) { return json({ error: txt(e) }, 400); }
    return json({ error: 'no existe' }, 404);
  }

  // Borrar variantes de publicaciones de ML (pedido de Tobias, 14/12/2026). Lista "MLA;id_variante" (o solo el nombre del
  // diseño con ?buscar=). Simular muestra cada una con su nombre y stock; Borrar la elimina de la publicación.
  // No borra la última variante de una publicación (ML no lo permite: para eso se pausa o finaliza la publicación).
  async function mlBorrar(req, env, url, log) {
    const p = url.pathname;
    if (p === '/x/ml-borrar-var') return html(PAG_BORRAR);
    const b = await req.json().catch(() => ({}));
    const filas = String(b.lista || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[;,\t]/).map(x => x.trim()))
      .map(([item, v]) => ({ item: String(item || '').toUpperCase().replace(/^MLA-?/, 'MLA'), var: String(v || '').replace(/\D/g, '') }))
      .filter(f => /^MLA\d+$/.test(f.item) && f.var);
    if (!filas.length) return json({ error: 'Formato: MLA123;id_variante (una por línea).' });
    if (filas.length > 200) return json({ error: 'Máximo 200 por vez.' });
    const cache = new Map(), out = [], borrar = p === '/x/ml-borrar-var/aplicar';
    for (const f of filas) {
      try {
        if (!cache.has(f.item)) cache.set(f.item, await mlGet(env, `/items/${f.item}`));
        const it = cache.get(f.item), vs = it.variations || [];
        const v = vs.find(x => String(x.id) === f.var);
        if (!v) { out.push({ ...f, titulo: it.title, estado: 'no existe esa variante (ya borrada?)' }); continue; }
        const nombre = (v.attribute_combinations || []).map(a => a.value_name).join(' / ');
        const fila = { ...f, titulo: it.title, nombre, stock: v.available_quantity, vendidas: v.sold_quantity || 0 };
        if (vs.length <= 1) { out.push({ ...fila, estado: 'es la única variante: no se puede borrar' }); continue; }
        if (!borrar) { out.push({ ...fila, estado: 'se borraría' }); continue; }
        await mlSend(env, 'DELETE', `/items/${f.item}/variations/${f.var}`);
        cache.set(f.item, { ...it, variations: vs.filter(x => String(x.id) !== f.var) });
        out.push({ ...fila, estado: 'borrada' });
        await new Promise(z => setTimeout(z, 250));
      } catch (e) { out.push({ ...f, estado: 'error: ' + String(e.message || e).slice(0, 140) }); }
    }
    const ok = out.filter(x => x.estado === 'borrada');
    if (borrar && ok.length) await log('ml_borrar_var', `Borró ${ok.length} variantes`, ok.map(x => ({ item: x.item, var: x.var, nombre: x.nombre, stock: x.stock })), null, true);
    return json({ filas: out });
  }

  // ---------------- Variante principal (pedido de Tobias, 23/12/2026): la principal es la primera de la lista de variantes.
  // Se manda a ML la misma lista de variantes (todas, solo con su id, para no borrar ninguna) con la elegida primero,
  // y después se vuelve a leer la publicación para confirmar que ML respetó el orden.
  // Portada (24/12... pedido de Tobias, 26/12/2026): Mercado Ads y los listados muestran la PRIMERA foto de la publicación,
  // no la de la variante principal. Pone primero las fotos de la variante principal y deja el resto en el mismo orden.
  async function ponerPortada(env, id) {
    const it = await mlGet(env, `/items/${id}`);
    const vs = (it && it.variations) || [];
    if (!vs.length) return { estado: 'no tiene variantes' };
    const pri = (vs[0].picture_ids || []).filter(Boolean);
    if (!pri.length) return { estado: 'la principal no tiene fotos' };
    const todas = (it.pictures || []).map(f => f.id);
    if (todas[0] === pri[0]) return { estado: 'portada ya es de la principal' };
    const orden = [...pri, ...todas.filter(x => !pri.includes(x))];
    await mlSend(env, 'PUT', `/items/${id}`, { pictures: orden.map(x => ({ id: x })) });
    await new Promise(z => setTimeout(z, 800));
    const it2 = await mlGet(env, `/items/${id}`);
    const ok = ((it2 && it2.pictures) || [])[0] && it2.pictures[0].id === pri[0];
    return { estado: ok ? 'portada cambiada' : 'error: ML no cambió la portada', antes: todas[0], despues: ok ? pri[0] : ((it2.pictures || [])[0] || {}).id };
  }

  async function mlPrincipal(req, env, url, log) {
    const p = url.pathname;
    if (p === '/x/ml-principal') return html(PAG_PRINCIPAL);
    if (p === '/x/ml-principal/portada') {
      const b = await req.json().catch(() => ({}));
      const ids = [...new Set(String(b.lista || '').split(/\r?\n/).map(l => normId(l.split(/[;,\t]/)[0])).filter(Boolean))].slice(0, 60);
      if (!ids.length) return json({ error: 'Pegá una publicación por línea (MLA123...).' });
      const out = [];
      for (const id of ids) {
        try { const it = await mlGet(env, `/items/${id}`); const r = await ponerPortada(env, id); out.push({ item: id, var: '', titulo: it.title, nombre: (it.variations && it.variations[0]) ? varNom(it.variations[0]) : '', antes: '', estado: r.estado }); }
        catch (e) { out.push({ item: id, estado: 'error: ' + txt(e).slice(0, 140) }); }
      }
      if (out.some(x => x.estado === 'portada cambiada')) await log('ml_principal', `Portada = foto de la principal: ${out.filter(x => x.estado === 'portada cambiada').length} de ${out.length}`, null, out.map(x => ({ item: x.item, estado: x.estado })), true);
      return json({ filas: out });
    }
    const b = await req.json().catch(() => ({}));
    const filas = String(b.lista || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[;,\t]/).map(x => x.trim()))
      .map(([item, v]) => ({ item: normId(item), var: String(v || '').replace(/\D/g, '') }))
      .filter(f => f.item && f.var);
    if (!filas.length) return json({ error: 'Formato: MLA123;id_variante (una por línea).' });
    if (filas.length > 60) return json({ error: 'Máximo 60 por vez.' });
    const aplicar = p === '/x/ml-principal/aplicar', out = [];
    for (const f of filas) {
      try {
        const it = await mlGet(env, `/items/${f.item}`);
        const vs = (it && it.variations) || [];
        const v = vs.find(x => String(x.id) === f.var);
        const fila = { ...f, titulo: it.title, nombre: v ? varNom(v) : '', stock: v ? v.available_quantity : '', antes: vs[0] ? varNom(vs[0]) : '' };
        if (!vs.length) { out.push({ ...fila, estado: 'no tiene variantes' }); continue; }
        if (!v) { out.push({ ...fila, estado: 'no existe esa variante' }); continue; }
        if (String(vs[0].id) === f.var) { out.push({ ...fila, estado: 'ya es la principal' }); continue; }
        if (!aplicar) { out.push({ ...fila, estado: 'se cambiaría' }); continue; }
        const orden = [v, ...vs.filter(x => x !== v)].map(x => ({ id: x.id }));
        await mlSend(env, 'PUT', `/items/${f.item}`, { variations: orden });
        await new Promise(z => setTimeout(z, 1500));
        const it2 = await mlGet(env, `/items/${f.item}`);
        const vs2 = (it2 && it2.variations) || [];
        if (vs2.length !== vs.length) out.push({ ...fila, estado: `error: cambió la cantidad de variantes (${vs.length} → ${vs2.length})` });
        else if (vs2[0] && String(vs2[0].id) === f.var) { let pt = ''; try { pt = (await ponerPortada(env, f.item)).estado; } catch (e) { pt = 'portada: ' + txt(e).slice(0, 60); } out.push({ ...fila, estado: 'cambiada' + (pt === 'portada cambiada' ? ' (y portada)' : '') }); }
        else out.push({ ...fila, estado: 'ML no respetó el orden (sigue ' + (vs2[0] ? varNom(vs2[0]) : '?') + ')' });
        await new Promise(z => setTimeout(z, 300));
      } catch (e) { out.push({ ...f, estado: 'error: ' + txt(e).slice(0, 140) }); }
    }
    const ok = out.filter(x => /^cambiada/.test(x.estado));
    if (aplicar && out.some(x => x.estado !== 'ya es la principal')) await log('ml_principal', `Variante principal: ${ok.length} cambiadas de ${out.length}`, out.map(x => ({ item: x.item, var: x.var, antes: x.antes })), out.map(x => ({ item: x.item, var: x.var, nombre: x.nombre, estado: x.estado })), true);
    return json({ filas: out });
  }

  // ---------------- Código (SKU) de variantes ML (pedido de Tobias, 24/12/2026): carga SELLER_SKU en variantes que no lo tienen.
  // Lista "MLA;id_variante;codigo". Revisar muestra el código actual; Cargar hace PUT de la variante y vuelve a leerla para confirmar.
  async function mlSku(req, env, url, log) {
    const p = url.pathname;
    if (p === '/x/ml-sku') return html(PAG_SKU);
    const b = await req.json().catch(() => ({}));
    const filas = String(b.lista || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[;,\t]/).map(x => x.trim()))
      .map(([item, v, c]) => ({ item: normId(item), var: String(v || '').replace(/\D/g, ''), codigo: String(c || '').trim().toUpperCase() }))
      .filter(f => f.item && f.var && /^[A-Z0-9]{6,20}$/.test(f.codigo));
    if (!filas.length) return json({ error: 'Formato: MLA123;id_variante;codigo (una por línea).' });
    if (filas.length > 100) return json({ error: 'Máximo 100 por vez.' });
    const aplicar = p === '/x/ml-sku/aplicar', out = [], cache = new Map();
    const skuDe = v => ((v.attributes || []).find(a => a.id === 'SELLER_SKU') || {}).value_name || '';
    for (const f of filas) {
      try {
        if (!cache.has(f.item)) cache.set(f.item, await mlGet(env, `/items/${f.item}?include_attributes=all`));
        const it = cache.get(f.item), v = ((it && it.variations) || []).find(x => String(x.id) === f.var);
        if (!v) { out.push({ ...f, titulo: it && it.title, estado: 'no existe esa variante' }); continue; }
        const fila = { ...f, titulo: it.title, nombre: varNom(v), antes: skuDe(v) };
        if (fila.antes === f.codigo) { out.push({ ...fila, estado: 'ya tiene ese código' }); continue; }
        if (!aplicar) { out.push({ ...fila, estado: fila.antes ? 'se reemplazaría' : 'se cargaría' }); continue; }
        await mlSend(env, 'PUT', `/items/${f.item}/variations/${f.var}`, { attributes: [{ id: 'SELLER_SKU', value_name: f.codigo }] });
        await new Promise(z => setTimeout(z, 800));
        const it2 = await mlGet(env, `/items/${f.item}?include_attributes=all`);
        const v2 = ((it2 && it2.variations) || []).find(x => String(x.id) === f.var);
        out.push({ ...fila, estado: v2 && skuDe(v2) === f.codigo ? 'cargado' : 'error: ML no lo guardó (' + (v2 ? skuDe(v2) || 'vacío' : '?') + ')' });
        cache.delete(f.item);
      } catch (e) { out.push({ ...f, estado: 'error: ' + txt(e).slice(0, 140) }); }
    }
    if (aplicar && out.some(x => x.estado === 'cargado' || /^error/.test(x.estado))) await log('ml_sku', `Códigos de variantes: ${out.filter(x => x.estado === 'cargado').length} cargados de ${out.length}`, out.map(x => ({ item: x.item, var: x.var, sku: x.antes })), out.map(x => ({ item: x.item, var: x.var, nombre: x.nombre, sku: x.codigo, estado: x.estado })), true);
    return json({ filas: out });
  }

  return { tienda, mlFotos, tnFotos, mlBorrar, mlPrincipal, mlSku };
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

// Fotos de Tiendanube: un producto (ver, ordenar, borrar, subir, foto por variante) o muchos (una foto a cada uno).
const pagTnFotos = (td, lote) => {
  const tienda = td === 'tn' ? 'minorista' : 'mayorista';
  const tabs = `<style>.tabs{display:flex;gap:6px;margin:-4px 0 12px}.tabs a{padding:7px 14px;border-radius:8px;border:1px solid #cbd0d8;color:#1d1d1f;text-decoration:none;font-size:14px}.tabs a.on{background:#1f2430;color:#fff;border-color:#1f2430}
.fotos{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0}.f{width:130px;border:1px solid #e5e7eb;border-radius:10px;padding:6px;text-align:center;background:#fafbfc}.f img{width:118px;height:118px;object-fit:contain;background:#fff;border-radius:6px}.f button{padding:2px 8px;font-size:13px;margin:2px}
.drop{border:2px dashed #cbd0d8;border-radius:10px;padding:14px;text-align:center;color:#6b7280;cursor:pointer;margin:10px 0}.drop.on{border-color:#1a73e8;background:#f3f7ff}select{font:inherit;padding:6px;border-radius:7px}td img{width:54px;height:54px;object-fit:contain}
textarea{width:100%;height:110px;font:13px ui-monospace,Menlo,Consolas,monospace;padding:8px;border:1px solid #cbd0d8;border-radius:7px}.prod{cursor:pointer;color:#1a73e8}</style>
<div class="tabs"><a href="/x/${td}/fotos"${lote ? '' : ' class="on"'}>Un producto</a><a href="/x/${td}/fotos?lote=1"${lote ? ' class="on"' : ''}>Muchos productos</a><a href="/x/${td}/fotos?diseno=1">Por diseño</a></div>`;
  const comun = `const B='/x/${td}/fotos';const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const est=t=>document.getElementById('est').innerHTML=t;const post=(a,b)=>fetch(B+'/'+a,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
const b64=f=>new Promise((ok,mal)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=mal;r.readAsDataURL(f)});`;
  if (!lote) return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fotos Tiendanube</title>${ESTILO}</head><body>${tabs}
<p class="g">Tiendanube <b>${tienda}</b>. Buscá el producto, tocá su nombre y manejá sus fotos. Subir y borrar se guarda al instante; el orden se guarda con "Guardar orden".</p>
<form onsubmit="buscar();return false"><input id="q" placeholder="Ej: platos de sitio celebremos" style="width:60%"> <button>Buscar</button></form><div id="r"></div><div id="p"></div><p id="est"></p>
<script>${comun}
let P=null,F=[];
async function buscar(){est('Buscando...');const d=await fetch(B+'/buscar?q='+encodeURIComponent(document.getElementById('q').value)).then(r=>r.json());const L=d.productos||[];
 document.getElementById('r').innerHTML=L.length?'<table><tr><th>Producto</th><th>Id</th><th>Variantes</th></tr>'+L.map(p=>'<tr><td class="prod" onclick="ver('+p.id+')">'+esc(p.nombre)+(p.publicado?'':' <span class="g">(oculto)</span>')+'</td><td class="g">'+p.id+'</td><td class="g">'+p.variantes.length+'</td></tr>').join('')+'</table>':'<p class="g">'+(d.error?'<span class="err">'+esc(d.error)+'</span>':'No encontré productos.')+'</p>';est('')}
async function ver(id){est('Cargando...');const d=await fetch(B+'/ver?id='+id).then(r=>r.json());if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}mostrar(d);est('')}
function mostrar(d){P=d;F=d.fotos.map(f=>f.id);document.getElementById('r').innerHTML='';pintar()}
function pintar(){const src=id=>(P.fotos.find(f=>f.id===id)||{}).src||'';
 document.getElementById('p').innerHTML='<h3>'+esc(P.nombre)+' <span class="g">(id '+P.id+')</span></h3><div class="fotos">'+F.map((id,i)=>'<div class="f"><img src="'+esc(src(id))+'"><div><b>'+(i+1)+'</b> '+(i?'<button onclick="mov('+i+',-1)">◀</button>':'')+(i<F.length-1?'<button onclick="mov('+i+',1)">▶</button>':'')+'<button onclick="borrar('+id+')">✕</button></div></div>').join('')+'</div>'
 +'<button class="p" onclick="orden()">Guardar orden</button><div class="drop" id="dr" onclick="document.getElementById(\\'file\\').click()">Arrastrá fotos acá o tocá para elegirlas (se agregan al final)</div><input type="file" id="file" accept="image/*" multiple hidden onchange="subir(this.files)">'
 +(P.variantes.length>1?'<h4>Foto de cada variante</h4><table>'+P.variantes.map(v=>'<tr><td>'+esc(v.nombre)+'</td><td><select onchange="variante('+v.id+',this.value)"><option value="">(ninguna)</option>'+P.fotos.map((f,i)=>'<option value="'+f.id+'"'+(v.foto===f.id?' selected':'')+'>Foto '+(i+1)+'</option>').join('')+'</select></td></tr>').join('')+'</table>':'');
 const dr=document.getElementById('dr');dr.ondragover=e=>{e.preventDefault();dr.classList.add('on')};dr.ondragleave=()=>dr.classList.remove('on');dr.ondrop=e=>{e.preventDefault();dr.classList.remove('on');subir(e.dataTransfer.files)}}
function mov(i,d){[F[i],F[i+d]]=[F[i+d],F[i]];pintar()}
async function orden(){est('Guardando orden...');const d=await post('orden',{producto:P.id,fotos:F});if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}mostrar(d);est('<span class="ok">Orden guardado.</span>')}
async function borrar(id){if(!confirm('¿Borrar esta foto del producto?'))return;est('Borrando...');const d=await post('borrar',{producto:P.id,foto:id});if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}mostrar(d);est('<span class="ok">Borrada.</span>')}
async function variante(v,f){est('Guardando...');const d=await post('variante',{producto:P.id,variante:v,foto:f});if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}mostrar(d);est('<span class="ok">Listo.</span>')}
async function subir(fs){for(const f of fs){est('Subiendo '+esc(f.name)+'...');const d=await post('subir',{producto:P.id,nombre:f.name,data:await b64(f)});if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}mostrar(d)}est('<span class="ok">Subidas.</span>')}
</script></body></html>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fotos Tiendanube en lote</title>${ESTILO}</head><body>${tabs}
<p class="g">Tiendanube <b>${tienda}</b>. <b>1.</b> Pegá los productos, uno por línea, con su <b>id de producto</b> (el Claude de administración te los arma).</p>
<textarea id="l" placeholder="123456789&#10;987654321"></textarea>
<p class="g"><b>2.</b> Arrastrá las fotos. Si el nombre del archivo tiene el id del producto se asigna sola; si no, en el orden de la lista.</p>
<div class="drop" id="dr" onclick="document.getElementById('file').click()">Arrastrá las fotos acá o tocá para elegirlas</div><input type="file" id="file" accept="image/*" multiple hidden>
<label><input type="checkbox" id="misma"> Usar la primera foto para todos</label>
<p class="g"><b>3.</b> Posición: <input type="number" id="pos" value="2" min="1" style="width:70px"> <span class="g">(1 = la principal)</span></p>
<p><button onclick="armar()">Revisar</button> <button class="p" id="go" onclick="correr()" disabled>Subir y guardar</button> <span id="est"></span></p><div id="t"></div>
<script>${comun}
let F=[],R=[];const dr=document.getElementById('dr');dr.ondragover=e=>{e.preventDefault();dr.classList.add('on')};dr.ondragleave=()=>dr.classList.remove('on');
dr.ondrop=e=>{e.preventDefault();dr.classList.remove('on');F=F.concat([...e.dataTransfer.files]);armar()};document.getElementById('file').onchange=e=>{F=F.concat([...e.target.files]);armar()};
function armar(){R=document.getElementById('l').value.split(/\\n/).map(x=>x.trim()).filter(Boolean).map(x=>{const m=x.match(/\\d{5,}/);return{linea:x,id:m?m[0]:'',file:null,est:m?'':'id no válido'}});
 const misma=document.getElementById('misma').checked,usadas=new Set();
 if(misma)R.forEach(r=>r.file=F[0]||null);else{R.forEach(r=>{if(!r.id)return;const f=F.find(f=>!usadas.has(f)&&f.name.replace(/\\D+/g,' ').split(' ').includes(r.id));if(f){r.file=f;usadas.add(f)}});const libres=F.filter(f=>!usadas.has(f));R.filter(r=>r.id&&!r.file).forEach(r=>r.file=libres.shift()||null)}
 document.getElementById('t').innerHTML=R.length?'<table><tr><th>Producto</th><th>Foto</th><th>Estado</th></tr>'+R.map((r,i)=>'<tr><td>'+esc(r.id||r.linea)+'</td><td>'+(r.file?'<img id="im'+i+'"> <span class="g">'+esc(r.file.name)+'</span>':'<span class="err">sin foto</span>')+'</td><td id="e'+i+'" class="'+(r.ok?'ok':r.est?'err':'')+'">'+esc(r.ok?'✓ Guardada':r.est)+'</td></tr>').join('')+'</table>':'';
 R.forEach((r,i)=>{if(r.file){const im=document.getElementById('im'+i);if(im)im.src=URL.createObjectURL(r.file)}});const ok=R.filter(r=>r.id&&r.file).length;document.getElementById('go').disabled=!ok;est(R.length?ok+' de '+R.length+' listas.':'')}
async function correr(){const pos=document.getElementById('pos').value;const todo=R.filter(r=>r.id&&r.file&&!r.ok);if(!confirm('¿Subir la foto a '+todo.length+' productos de Tiendanube ${tienda}?'))return;
 document.getElementById('go').disabled=true;let n=0,mal=0;const cache=new Map();
 for(const r of todo){n++;est('Guardando '+n+' de '+todo.length+'...');const ce=document.getElementById('e'+R.indexOf(r));
  try{let data=cache.get(r.file);if(!data){data=await b64(r.file);cache.set(r.file,data)}const d=await post('subir',{producto:r.id,nombre:r.file.name,data,pos,silencio:1});if(d.error)throw new Error(d.error);r.ok=true;ce.className='ok';ce.textContent='✓ Guardada'}catch(e){mal++;r.est=e.message;ce.className='err';ce.textContent=e.message}}
 await post('fin',{producto:1,ok:R.filter(r=>r.ok).map(r=>r.id),errores:mal});est('<span class="ok">Listo: '+R.filter(r=>r.ok).length+' guardadas.</span>'+(mal?' <span class="err">'+mal+' con error.</span>':''))}
</script></body></html>`;
};

// Fotos por diseño: se sube una carpeta, cada archivo se llama como el diseño, y cada foto va a las variantes con ese
// nombre en las publicaciones (ML) o productos (Tiendanube) de la lista. ML: la foto se sube una vez y se usa en todas.
const pagDiseno = td => {
  const ml = td === 'ml';
  const tienda = ml ? 'Mercado Libre' : td === 'tn' ? 'Tiendanube minorista' : 'Tiendanube mayorista';
  const tabs = ml
    ? '<a href="/x/ml-fotos">Una publicación</a><a href="/x/ml-fotos-lote">Muchas publicaciones</a><a href="/x/ml-fotos-diseno" class="on">Por diseño</a>'
    : `<a href="/x/${td}/fotos">Un producto</a><a href="/x/${td}/fotos?lote=1">Muchos productos</a><a href="/x/${td}/fotos?diseno=1" class="on">Por diseño</a>`;
  const B = ml ? '/x/ml-fotos-diseno' : `/x/${td}/fotos`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fotos por diseño</title>${ESTILO}
<style>.tabs{display:flex;gap:6px;margin:-4px 0 12px}.tabs a{padding:7px 14px;border-radius:8px;border:1px solid #cbd0d8;color:#1d1d1f;text-decoration:none;font-size:14px}.tabs a.on{background:#1f2430;color:#fff;border-color:#1f2430}
.drop{border:2px dashed #cbd0d8;border-radius:10px;padding:16px;text-align:center;color:#6b7280;margin:10px 0}.drop.on{border-color:#1a73e8;background:#f3f7ff}
textarea{width:100%;height:110px;font:13px ui-monospace,Menlo,Consolas,monospace;padding:8px;border:1px solid #cbd0d8;border-radius:7px}select{font:inherit;padding:7px;border-radius:7px}
td img{width:54px;height:54px;object-fit:contain;background:#fafbfc;border-radius:6px}.tipo{font-size:12px;padding:1px 6px;border-radius:5px;background:#eef2ff}.tipo.p{background:#fff3cd}</style></head><body>
<div class="tabs">${tabs}</div>
<p class="g">${tienda}. Cada foto se llama como el diseño (por ejemplo <code>Gold Trees.jpg</code>) y va a las variantes que se llaman igual.</p>
<p class="g"><b>1.</b> Pegá ${ml ? 'las publicaciones (MLA), una por línea' : 'los productos (id de producto), uno por línea'}. Así la foto va solo a esos productos y no a otros que tengan el mismo diseño.</p>
<textarea id="l" placeholder="${ml ? 'MLA1997685444&#10;MLA1471780365' : '123456789&#10;987654321'}"></textarea>
<label><input type="checkbox" id="sinvar" checked> ${ml ? 'Publicaciones' : 'Productos'} sin variantes: buscar el diseño en el título</label>
<p class="g"><b>2.</b> Elegí la carpeta con las fotos (o arrastrala acá).</p>
<div class="drop" id="dr"><button onclick="document.getElementById('dir').click()">Elegir carpeta</button> <button onclick="document.getElementById('fs').click()">Elegir fotos</button><br><span id="nf" class="g">o arrastrá la carpeta acá</span></div>
<input type="file" id="dir" webkitdirectory multiple hidden><input type="file" id="fs" accept="image/*" multiple hidden>
<p class="g"><b>3.</b> Dónde va: ${ml ? '<select id="modo"><option value="insertar">Agregar en la posición</option><option value="reemplazar">Reemplazar la foto de la posición</option><option value="final">Agregar al final</option></select> ' : 'en la posición '}<input type="number" id="pos" value="2" min="1" max="12" style="width:70px"> <span class="g">(1 = la principal)</span>
${ml ? '' : '<br><label><input type="checkbox" id="asig"> Además ponerla como foto de la variante (en Tiendanube cada variante muestra UNA foto: reemplaza la que tiene)</label>'}</p>
<p><button onclick="revisar()">Revisar</button> <button class="p" id="go" onclick="correr()" disabled>Subir y guardar</button> <span id="est"></span></p><div id="t"></div>
<script>
const B='${B}',ML=${ml};const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const est=t=>document.getElementById('est').innerHTML=t;const post=(a,b)=>fetch(B+'/'+a,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
const b64=f=>new Promise((ok,mal)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=mal;r.readAsDataURL(f)});
let F=new Map(),PL=null;const esImg=f=>/\\.(jpe?g|png|webp)$/i.test(f.name);
function sumar(fs){for(const f of fs)if(esImg(f))F.set(f.name,f);document.getElementById('nf').textContent=F.size+' fotos cargadas';PL=null;document.getElementById('go').disabled=true}
document.getElementById('dir').onchange=e=>sumar(e.target.files);document.getElementById('fs').onchange=e=>sumar(e.target.files);
const dr=document.getElementById('dr');dr.ondragover=e=>{e.preventDefault();dr.classList.add('on')};dr.ondragleave=()=>dr.classList.remove('on');
async function leerEntrada(en,out){if(en.isFile)await new Promise(ok=>en.file(f=>{out.push(f);ok()},ok));else if(en.isDirectory){const rd=en.createReader();let lote;do{lote=await new Promise(ok=>rd.readEntries(ok,()=>ok([])));for(const e of lote)await leerEntrada(e,out)}while(lote.length)}}
dr.ondrop=async e=>{e.preventDefault();dr.classList.remove('on');const out=[];for(const it of [...e.dataTransfer.items]){const en=it.webkitGetAsEntry&&it.webkitGetAsEntry();if(en)await leerEntrada(en,out);else if(it.getAsFile())out.push(it.getAsFile())}sumar(out)};
async function revisar(){const ids=document.getElementById('l').value.split(/\\n/).map(x=>x.trim()).filter(Boolean);if(!ids.length){est('<span class="err">Pegá la lista.</span>');return}if(!F.size){est('<span class="err">Elegí las fotos.</span>');return}
 est('Leyendo '+ids.length+' y comparando nombres...');const d=await post('plan',{ids,nombres:[...F.keys()],sinVar:document.getElementById('sinvar').checked});if(d.error){est('<span class="err">'+esc(d.error)+'</span>');return}PL=d;pintar()}
function pintar(){const d=PL;let h='<table><tr><th></th><th>Foto</th><th>'+(ML?'Publicación':'Producto')+'</th><th>Variante</th><th>Coincidencia</th><th>Estado</th></tr>'+d.filas.map((r,i)=>'<tr><td><input type="checkbox" data-i="'+i+'"'+(r.no?'':' checked')+' onchange="PL.filas['+i+'].no=!this.checked"></td><td><img id="im'+i+'"> <span class="g">'+esc(r.archivo)+'</span></td><td>'+esc(r.id)+'<br><span class="g">'+esc(String(r.titulo).slice(0,60))+(r.estado&&r.estado!=='active'?' · '+esc(r.estado):'')+'</span></td><td>'+esc(r.variante?r.nombre:'(sin variantes)')+'</td><td><span class="tipo'+(r.tipo==='exacto'?'':' p')+'">'+esc(r.tipo)+'</span></td><td id="e'+i+'" class="'+(r.ok?'ok':r.err?'err':'')+'">'+esc(r.ok?'✓ Guardada':r.err||'')+'</td></tr>').join('')+'</table>';
 if(d.sinUsar.length)h+='<p class="err">Fotos que no coinciden con ningún diseño ('+d.sinUsar.length+'): '+esc(d.sinUsar.join(', '))+'</p>';
 if(d.sinFoto.length)h+='<p class="g">Variantes sin foto en la carpeta ('+d.sinFoto.length+'): '+esc(d.sinFoto.slice(0,40).map(x=>x.nombre).join(', '))+(d.sinFoto.length>40?'…':'')+'</p>';
 if(d.errores.length)h+='<p class="err">'+esc(d.errores.join(' | '))+'</p>';
 document.getElementById('t').innerHTML=h;d.filas.forEach((r,i)=>{const im=document.getElementById('im'+i),f=F.get(r.archivo);if(im&&f)im.src=URL.createObjectURL(f)});
 const n=d.filas.length;document.getElementById('go').disabled=!n;est(n+' fotos para poner. Revisá las "parecido" o "título" (en amarillo) y destildá las que no van.')}
async function correr(){const pos=document.getElementById('pos').value,modo=ML?document.getElementById('modo').value:'insertar',asig=!ML&&document.getElementById('asig').checked;
 const todo=PL.filas.filter(r=>!r.no&&!r.ok);if(!todo.length||!confirm('¿Poner '+todo.length+' fotos en ${tienda}?'))return;document.getElementById('go').disabled=true;
 const subidas=new Map(),porProd=new Map();let n=0,mal=0;
 for(const r of todo){n++;est('Guardando '+n+' de '+todo.length+'...');const ce=document.getElementById('e'+PL.filas.indexOf(r));
  try{if(ML){let fid=subidas.get(r.archivo);if(!fid){const fd=new FormData();fd.append('file',F.get(r.archivo));const s=await fetch(B+'/subir',{method:'POST',body:fd}).then(x=>x.json());if(s.error)throw new Error(s.error);fid=s.id;subidas.set(r.archivo,fid)}
    const d=await post('insertar',{id:r.id,variante:r.variante,foto:fid,modo,pos});if(d.error)throw new Error(d.error)}
   else{const k=r.id+'|'+r.archivo;let img=porProd.get(k);if(!img){const d=await post('subir',{producto:r.id,nombre:r.archivo,data:await b64(F.get(r.archivo)),pos,silencio:1});if(d.error)throw new Error(d.error);img=d.nueva;porProd.set(k,img)}
    if(asig&&r.variante&&img){const d=await post('variante',{producto:r.id,variante:r.variante,foto:img});if(d.error)throw new Error(d.error)}}
   r.ok=true;ce.className='ok';ce.textContent='✓ Guardada'}catch(e){mal++;r.err=e.message;ce.className='err';ce.textContent=e.message}}
 await post('fin',{producto:1,ok:[...new Set(PL.filas.filter(r=>r.ok).map(r=>r.id))],errores:mal,modo:'por diseño'});
 est('<span class="ok">Listo: '+PL.filas.filter(r=>r.ok).length+' fotos puestas.</span>'+(mal?' <span class="err">'+mal+' con error (ver la tabla).</span>':''))}
</script></body></html>`;
};

const PAG_LOTE = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fotos en lote</title>${ESTILO}
<style>.drop{border:2px dashed #cbd0d8;border-radius:10px;padding:16px;text-align:center;color:#6b7280;cursor:pointer;margin:10px 0}.drop.on{border-color:#1a73e8;background:#f3f7ff}
td img{width:54px;height:54px;object-fit:contain;background:#fafbfc;border-radius:6px}select{font:inherit;padding:7px;border-radius:7px}textarea{width:100%;height:120px;font:13px ui-monospace,Menlo,Consolas,monospace;padding:8px;border:1px solid #cbd0d8;border-radius:7px}</style></head><body><style>.tabs{display:flex;gap:6px;margin:-4px 0 12px}.tabs a{padding:7px 14px;border-radius:8px;border:1px solid #cbd0d8;color:#1d1d1f;text-decoration:none;font-size:14px}.tabs a.on{background:#1f2430;color:#fff;border-color:#1f2430}</style><div class="tabs"><a href="/x/ml-fotos">Una publicación</a><a href="/x/ml-fotos-lote" class="on">Muchas publicaciones</a><a href="/x/ml-fotos-diseno">Por diseño</a></div>
<p class="g"><b>1.</b> Pegá las publicaciones, una por línea: <code>MLA123456</code> o, si tiene variantes, <code>MLA123456;id_variante</code> (el Claude de administración te las arma con el catálogo).</p>
<textarea id="l" placeholder="MLA1854252427&#10;MLA1134761331;206667850095"></textarea>
<p class="g"><b>2.</b> Arrastrá las fotos. Si el nombre del archivo tiene el número de la publicación (ej. <code>MLA1854252427.jpg</code>) se asigna sola; si no, se asignan en el orden de la lista. También podés usar <b>una misma foto para todas</b>.</p>
<div class="drop" id="dr" onclick="document.getElementById('file').click()">Arrastrá las fotos acá o tocá para elegirlas</div><input type="file" id="file" accept="image/*" multiple hidden>
<label><input type="checkbox" id="misma"> Usar la primera foto para todas las publicaciones</label>
<p class="g"><b>3.</b> Dónde va la foto: <select id="modo"><option value="insertar">Agregar en la posición</option><option value="reemplazar">Reemplazar la foto de la posición</option><option value="final">Agregar al final</option></select>
 <input type="number" id="pos" value="2" min="1" max="12" style="width:70px"> <span class="g">(1 = la principal)</span></p>
<p><button onclick="armar()">Revisar</button> <button class="p" id="go" onclick="correr()" disabled>Subir y guardar en Mercado Libre</button> <span id="est"></span></p>
<div id="t"></div>
<script>
const B='/x/ml-fotos-lote';const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let F=[],R=[];const est=t=>document.getElementById('est').innerHTML=t;
const dr=document.getElementById('dr');dr.ondragover=e=>{e.preventDefault();dr.classList.add('on')};dr.ondragleave=()=>dr.classList.remove('on');
dr.ondrop=e=>{e.preventDefault();dr.classList.remove('on');F=F.concat([...e.dataTransfer.files]);armar()};document.getElementById('file').onchange=e=>{F=F.concat([...e.target.files]);armar()};
function armar(){const L=document.getElementById('l').value.split(/\\n/).map(x=>x.trim()).filter(Boolean);
 R=L.map(x=>{const m=x.toUpperCase().match(/MLA-?(\\d{6,})/);const v=(x.split(/[;,\\t]/)[1]||'').replace(/\\D/g,'');return{linea:x,id:m?'MLA'+m[1]:'',v,file:null,est:m?'':'MLA no válido'}});
 const misma=document.getElementById('misma').checked,usadas=new Set();
 R.forEach(r=>{if(!r.id)return;const num=r.id.slice(3);const f=F.find(f=>!usadas.has(f)&&f.name.replace(/\\D+/g,' ').split(' ').includes(num)&&(!r.v||f.name.includes(r.v)))||F.find(f=>!usadas.has(f)&&f.name.replace(/\\D+/g,' ').split(' ').includes(num));if(f&&!misma){r.file=f;usadas.add(f)}});
 if(misma)R.forEach(r=>r.file=F[0]||null);else{const libres=F.filter(f=>!usadas.has(f));R.filter(r=>r.id&&!r.file).forEach(r=>r.file=libres.shift()||null)}
 pintar();const ok=R.filter(r=>r.id&&r.file).length;document.getElementById('go').disabled=!ok;est(R.length?ok+' de '+R.length+' listas para subir.':'')}
function pintar(){document.getElementById('t').innerHTML=R.length?'<table><tr><th>Publicación</th><th>Variante</th><th>Foto</th><th>Estado</th></tr>'+R.map((r,i)=>'<tr><td>'+esc(r.id||r.linea)+'</td><td class="g">'+esc(r.v)+'</td><td>'+(r.file?'<img id="im'+i+'"> <span class="g">'+esc(r.file.name)+'</span>':'<span class="err">sin foto</span>')+'</td><td id="e'+i+'" class="'+(r.ok?'ok':r.est?'err':'')+'">'+esc(r.ok?'✓ Guardada':r.est)+'</td></tr>').join('')+'</table>':'';
 R.forEach((r,i)=>{if(r.file){const im=document.getElementById('im'+i);if(im)im.src=URL.createObjectURL(r.file)}})}
async function correr(){const modo=document.getElementById('modo').value,pos=document.getElementById('pos').value;const todo=R.filter(r=>r.id&&r.file&&!r.ok);
 if(!confirm('¿Subir y guardar la foto en '+todo.length+' publicaciones de Mercado Libre?'))return;document.getElementById('go').disabled=true;const subidas=new Map();let n=0,mal=0;
 for(const r of todo){n++;est('Guardando '+n+' de '+todo.length+'...');const i=R.indexOf(r),ce=document.getElementById('e'+i);
  try{let fid=subidas.get(r.file);if(!fid){const fd=new FormData();fd.append('file',r.file);const s=await fetch(B+'/subir',{method:'POST',body:fd}).then(x=>x.json());if(s.error)throw new Error(s.error);fid=s.id;subidas.set(r.file,fid)}
   const d=await fetch(B+'/insertar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:r.id,variante:r.v,foto:fid,modo,pos})}).then(x=>x.json());if(d.error)throw new Error(d.error);
   r.ok=true;ce.className='ok';ce.textContent='✓ Guardada'}catch(e){mal++;r.est=e.message;ce.className='err';ce.textContent=e.message}}
 await fetch(B+'/fin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ok:R.filter(r=>r.ok).map(r=>r.id),errores:mal,modo:modo+' '+pos})});
 est('<span class="ok">Listo: '+R.filter(r=>r.ok).length+' guardadas.</span>'+(mal?' <span class="err">'+mal+' con error (ver la tabla).</span>':''))}
</script></body></html>`;

const PAG_FOTOS = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fotos ML</title>${ESTILO}
<style>.fotos{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0}.f{width:130px;border:1px solid #e5e7eb;border-radius:10px;padding:6px;text-align:center;background:#fafbfc}
.f img{width:118px;height:118px;object-fit:contain;background:#fff;border-radius:6px}.f button{padding:2px 8px;font-size:13px;margin:2px}.n{font-weight:700}
select{font:inherit;padding:7px;border-radius:7px}.drop{border:2px dashed #cbd0d8;border-radius:10px;padding:14px;text-align:center;color:#6b7280;cursor:pointer}.drop.on{border-color:#1a73e8;background:#f3f7ff}</style></head><body><style>.tabs{display:flex;gap:6px;margin:-4px 0 12px}.tabs a{padding:7px 14px;border-radius:8px;border:1px solid #cbd0d8;color:#1d1d1f;text-decoration:none;font-size:14px}.tabs a.on{background:#1f2430;color:#fff;border-color:#1f2430}</style><div class="tabs"><a href="/x/ml-fotos" class="on">Una publicación</a><a href="/x/ml-fotos-lote">Muchas publicaciones</a><a href="/x/ml-fotos-diseno">Por diseño</a></div>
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

const PAG_BORRAR = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Borrar variantes ML</title><style>
body{font-family:system-ui;max-width:900px;margin:20px auto;padding:0 16px;color:#222;background:#fff;line-height:1.45}
textarea{width:100%;height:160px;font-family:monospace;font-size:14px}button{font-size:15px;padding:8px 14px;margin:6px 6px 6px 0;border-radius:6px;border:1px solid #999;background:#f4f4f4;cursor:pointer}
button.del{background:#c0392b;color:#fff;border-color:#c0392b}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left}
.ok{color:#1f7a3e}.err{color:#c0392b}#est{font-weight:600;margin:8px 0}
</style></head><body>
<h2>Borrar variantes de Mercado Libre</h2>
<p>Una línea por variante: <code>MLA123456;id_variante</code>. Primero <b>Revisar</b> (no borra nada). <b>Borrar</b> las elimina de la publicación y no se puede deshacer. La única variante de una publicación no se borra.</p>
<textarea id="l"></textarea><br>
<button onclick="ir('/x/ml-borrar-var/revisar')">1. Revisar</button><button class="del" id="bb" disabled onclick="if(confirm('¿Borrar estas variantes de Mercado Libre? No se puede deshacer.'))ir('/x/ml-borrar-var/aplicar')">2. Borrar</button>
<div id="est"></div><table id="t"></table>
<script>
const esc=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function ir(u){document.getElementById('est').textContent='Trabajando...';
 const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lista:document.getElementById('l').value})}).then(r=>r.json());
 if(r.error){document.getElementById('est').textContent=r.error;return}
 document.getElementById('t').innerHTML='<tr><th>Publicación</th><th>Variante</th><th>Stock</th><th>Estado</th></tr>'+r.filas.map(f=>'<tr><td><a target="_blank" href="https://articulo.mercadolibre.com.ar/'+esc(f.item.replace('MLA','MLA-'))+'">'+esc(f.item)+'</a><br><small>'+esc(f.titulo||'')+'</small></td><td>'+esc(f.nombre||f.var)+'</td><td>'+esc(f.stock??'')+'</td><td class="'+(f.estado==='borrada'?'ok':/error|no /.test(f.estado)?'err':'')+'">'+esc(f.estado)+'</td></tr>').join('');
 const n=r.filas.filter(f=>f.estado==='se borraría').length, b=r.filas.filter(f=>f.estado==='borrada').length;
 document.getElementById('est').textContent=b?('Listo: '+b+' borradas.'):(n+' para borrar. Revisá y tocá Borrar.');document.getElementById('bb').disabled=!n}
</script></body></html>`;

const PAG_PRINCIPAL = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Variante principal ML</title><style>
body{font-family:system-ui;max-width:900px;margin:20px auto;padding:0 16px;color:#222;background:#fff;line-height:1.45}
textarea{width:100%;height:160px;font-family:monospace;font-size:14px}button{font-size:15px;padding:8px 14px;margin:6px 6px 6px 0;border-radius:6px;border:1px solid #999;background:#f4f4f4;cursor:pointer}
button.go{background:#1f6feb;color:#fff;border-color:#1f6feb}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left}
.ok{color:#1f7a3e}.err{color:#c0392b}#est{font-weight:600;margin:8px 0}
</style></head><body>
<h2>Cambiar la variante principal (ML)</h2>
<p>Una línea por publicación: <code>MLA123456;id_variante</code> (la variante que tiene que quedar primera). Primero <b>Revisar</b> (no cambia nada), después <b>Cambiar</b>. <b>Solo portada</b>: con una lista de MLA, pone primero la foto de la variante principal (la que muestran Ads y los listados). No borra ni toca stock, precio ni fotos: solo el orden de las variantes.</p>
<textarea id="l"></textarea><br>
<button onclick="ir('/x/ml-principal/revisar')">1. Revisar</button><button onclick="if(confirm('¿Poner de portada la foto de la variante principal en estas publicaciones?'))ir('/x/ml-principal/portada')">Solo portada</button><button class="go" id="bb" disabled onclick="if(confirm('¿Cambiar la variante principal de estas publicaciones?'))ir('/x/ml-principal/aplicar')">2. Cambiar</button>
<div id="est"></div><table id="t"></table>
<script>
const esc=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function ir(u){document.getElementById('est').textContent='Trabajando...';document.getElementById('bb').disabled=true;
 const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lista:document.getElementById('l').value})}).then(r=>r.json());
 if(r.error){document.getElementById('est').textContent=r.error;return}
 document.getElementById('t').innerHTML='<tr><th>Publicación</th><th>Principal hoy</th><th>Nueva principal</th><th>Stock</th><th>Estado</th></tr>'+r.filas.map(f=>'<tr><td><a target="_blank" href="https://articulo.mercadolibre.com.ar/'+esc(f.item.replace('MLA','MLA-'))+'">'+esc(f.item)+'</a><br><small>'+esc(f.titulo||'')+'</small></td><td>'+esc(f.antes||'')+'</td><td>'+esc(f.nombre||f.var)+'</td><td>'+esc(f.stock??'')+'</td><td class="'+(/^(cambiada|portada cambiada)/.test(f.estado)?'ok':/error|no /.test(f.estado)?'err':'')+'">'+esc(f.estado)+'</td></tr>').join('');
 const n=r.filas.filter(f=>f.estado==='se cambiaría').length, c=r.filas.filter(f=>/^(cambiada|portada cambiada)/.test(f.estado)).length;
 document.getElementById('est').textContent=(u.endsWith('aplicar')||u.endsWith('portada'))?('Listo: '+c+' cambiadas de '+r.filas.length+'.'):(n+' para cambiar. Revisá y tocá Cambiar.');document.getElementById('bb').disabled=u.endsWith('aplicar')||u.endsWith('portada')||!n}
</script></body></html>`;
const PAG_SKU = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Códigos de variantes ML</title><style>
body{font-family:system-ui;max-width:900px;margin:20px auto;padding:0 16px;color:#222;background:#fff;line-height:1.45}
textarea{width:100%;height:160px;font-family:monospace;font-size:14px}button{font-size:15px;padding:8px 14px;margin:6px 6px 6px 0;border-radius:6px;border:1px solid #999;background:#f4f4f4;cursor:pointer}
button.go{background:#1f6feb;color:#fff;border-color:#1f6feb}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left}
.ok{color:#1f7a3e}.err{color:#c0392b}#est{font-weight:600;margin:8px 0}
</style></head><body>
<h2>Cargar código (SKU) de variantes (ML)</h2>
<p>Una línea por publicación: <code>MLA123456;id_variante;codigo</code>. Primero <b>Revisar</b> (no cambia nada), después <b>Cambiar</b>. Solo carga el código de la variante (SKU), no toca stock, precio ni fotos.</p>
<textarea id="l"></textarea><br>
<button onclick="ir('/x/ml-sku/revisar')">1. Revisar</button><button class="go" id="bb" disabled onclick="if(confirm('¿Cargar estos códigos en Mercado Libre?'))ir('/x/ml-sku/aplicar')">2. Cargar</button>
<div id="est"></div><table id="t"></table>
<script>
const esc=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function ir(u){document.getElementById('est').textContent='Trabajando...';document.getElementById('bb').disabled=true;
 const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lista:document.getElementById('l').value})}).then(r=>r.json());
 if(r.error){document.getElementById('est').textContent=r.error;return}
 document.getElementById('t').innerHTML='<tr><th>Publicación</th><th>Variante</th><th>Código hoy</th><th>Código nuevo</th><th>Estado</th></tr>'+r.filas.map(f=>'<tr><td><a target="_blank" href="https://articulo.mercadolibre.com.ar/'+esc(f.item.replace('MLA','MLA-'))+'">'+esc(f.item)+'</a><br><small>'+esc(f.titulo||'')+'</small></td><td>'+esc(f.nombre||f.var)+'</td><td>'+esc(f.antes||'')+'</td><td>'+esc(f.codigo||'')+'</td><td class="'+(f.estado==='cargado'?'ok':/error|no /.test(f.estado)?'err':'')+'">'+esc(f.estado)+'</td></tr>').join('');
 const n=r.filas.filter(f=>/^se /.test(f.estado)).length, c=r.filas.filter(f=>f.estado==='cargado').length;
 document.getElementById('est').textContent=u.endsWith('aplicar')?('Listo: '+c+' cargados de '+r.filas.length+'.'):(n+' para cargar. Revisá y tocá Cargar.');document.getElementById('bb').disabled=u.endsWith('aplicar')||!n}
</script></body></html>`;
