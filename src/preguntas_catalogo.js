// preguntas_catalogo.js: lista propia de las publicaciones activas de Mercado Libre.
//
// Sirve para que el bot de preguntas pueda ofrecer OTRAS publicaciones (otra temática, otro producto)
// con su link. Se arma leyendo ML de a tandas, se guarda en la base y se renueva una vez por día.
// Antes de ofrecer una publicación se vuelve a chequear en ML que esté activa y con stock.
// Solo lee de ML: no cambia nada de las publicaciones ni del stock.

const TABLAS = [
  `CREATE TABLE IF NOT EXISTS catalogo (item TEXT PRIMARY KEY, titulo TEXT, norm TEXT, link TEXT, stock INTEGER, vars TEXT, pasada INTEGER, fam TEXT, cpid TEXT)`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)`,
];
const DIA = 24 * 3600000;
const POR_PASO = 20;   // pedidos a ML por paso (20 publicaciones cada uno)
const MAX_SCAN = 44;   // pedidos para leer la lista de publicaciones (100 cada uno)

// Texto en minúsculas, sin acentos ni signos.
export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const VACIAS = new Set(['para', 'con', 'sin', 'por', 'los', 'las', 'una', 'uno', 'unos', 'unas', 'del', 'que', 'hay', 'tenes', 'tienen', 'tiene', 'algo', 'algun', 'alguna',
  'mas', 'otro', 'otra', 'otros', 'otras', 'suelto', 'sueltos', 'suelta', 'sueltas', 'solo', 'sola', 'hola', 'the']);

// Palabras de una búsqueda, sin las vacías y en singular (hasta 4).
export function tokens(s) {
  const out = norm(s).split(' ').filter(t => t.length >= 3 && !VACIAS.has(t))
    .map(t => (t.length >= 6 && /[lrnd]es$/.test(t)) ? t.slice(0, -2) : (t.length >= 5 && t.endsWith('s')) ? t.slice(0, -1) : t);
  return [...new Set(out)].slice(0, 4);
}

const varNombre = v => (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ');
const variantes = it => (Array.isArray(it.variations) ? it.variations : []).map(v => [varNombre(v).slice(0, 60), v.available_quantity ?? 0, v.id, v.attribute_combinations || []]).filter(v => v[0]);
// Link que abre la publicación con una variante ya elegida. Solo para links comunes de publicación (terminan en _JM).
// Formato "?variation=ID". En las pruebas reales anduvo en una publicación (piñata, variante Toy Story) y en otra
// abrió la primera variante (plato 18 cm, Lila pastel). Cuando no anda igual abre la publicación correcta,
// por eso la respuesta siempre nombra la variante además de llevar el link.
export const LINK_A_VARIANTE = true;
// Desde el 3/11/2026 se usa el formato del selector de ML (el que Tobias copió de la página y abrió bien la variante Blanco):
//   ?attributes=COLOR_SECONDARY_COLOR%3AQmxhbmNv&picker=true   (el valor va en base64: "Blanco" -> "QmxhbmNv")
// Si la variante no trae atributos con id, queda el formato viejo "?variation=ID".
const b64 = t => btoa(String.fromCharCode(...new TextEncoder().encode(String(t))));
export function linkVariante(link, varId, combos) {
  if (!LINK_A_VARIANTE) return null;
  const base = String(link || '').split('#')[0];
  if (!varId || !/_JM$/.test(base.split('?')[0])) return null;
  const sep = base.includes('?') ? '&' : '?';
  const attrs = (combos || []).filter(a => a && a.id && a.value_name);
  // En la página, el selector de color usa COLOR_SECONDARY_COLOR aunque la variante diga COLOR (visto el 17/11/2026
  // con la piñata artesanal, variante Cars: el link con COLOR abría la primera variante).
  const idPicker = id => (id === 'COLOR' ? 'COLOR_SECONDARY_COLOR' : id);
  if (attrs.length) return `${base}${sep}attributes=${encodeURIComponent(attrs.map(a => `${idPicker(a.id)}:${b64(a.value_name)}`).join(','))}&picker=true`;
  return `${base}${sep}variation=${varId}`;
}
// Título más las variantes con stock, listo para buscar por comienzo de palabra.
const textoBuscable = (titulo, vars) => (' ' + norm([titulo, ...vars.filter(v => v[1] > 0).map(v => v[0])].join(' ')) + ' ').slice(0, 2500);
// Nombre de familia de una publicación (las del modelo nuevo de ML comparten familia entre sus opciones).
export const familia = it => (it && typeof it.family_name === 'string' && it.family_name.trim()) ? it.family_name.trim() : null;
// Lo que distingue a una opción dentro de la familia: el título sin el nombre de la familia.
export const opcionDe = (titulo, fam) => { const t = String(titulo || ''); return (fam && t.toLowerCase().startsWith(fam.toLowerCase()) && t.length > fam.length + 1) ? t.slice(fam.length).trim() : t; };
const coincide = (texto, tk) => tk.every(t => texto.includes(' ' + t));

export function makeCatalogo(d) {
  let lista = false;
  async function db(env) {
    if (!env.DB) throw new Error('Falta la base de datos (DB) en wrangler.toml');
    if (!lista) {
      for (const t of TABLAS) await env.DB.prepare(t).run();
      // `fam` se agregó después: en una base ya creada hay que sumar la columna (si ya está, da error y se ignora).
      try { await env.DB.prepare('ALTER TABLE catalogo ADD COLUMN fam TEXT').run(); } catch (e) { /* ya existe */ }
      try { await env.DB.prepare('ALTER TABLE catalogo ADD COLUMN cpid TEXT').run(); } catch (e) { /* ya existe */ }
      await env.DB.prepare('CREATE INDEX IF NOT EXISTS catalogo_fam ON catalogo (fam)').run();
      await env.DB.prepare('CREATE INDEX IF NOT EXISTS catalogo_cpid ON catalogo (cpid)').run();
      lista = true;
    }
    return env.DB;
  }
  const kvGet = async (DB, k) => { const r = await DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first(); return r ? r.v : null; };
  const kvPut = (DB, k, v) => DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').bind(k, v).run();
  const leerEstado = async DB => { try { return JSON.parse((await kvGet(DB, 'cat_estado')) || '{}') || {}; } catch { return {}; } };

  async function resumen(DB, st) {
    const n = (await DB.prepare('SELECT COUNT(*) AS n, COUNT(fam) AS f, COUNT(cpid) AS c FROM catalogo').first()) || { n: 0, f: 0, c: 0 };
    const fecha = t => t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null;
    if (st.fase === 'items') return { estado: 'armándose', leidas: st.pos, total: st.total, publicaciones_guardadas: n.n, listo: false };
    if (st.fase === 'listo') return { estado: 'listo', publicaciones_guardadas: n.n, con_familia: n.f, de_catalogo: n.c, actualizado: fecha(st.fin), listo: true, ...(st.completo ? {} : { nota: 'Hay más publicaciones de las que se pueden leer de una vez; quedaron algunas afuera.' }) };
    return { estado: 'sin armar', publicaciones_guardadas: n.n, listo: false };
  }

  const estado = async env => { const DB = await db(env); return resumen(DB, await leerEstado(DB)); };

  // Un paso del armado. Si ya está al día (menos de 24 horas) no hace nada, salvo que se pida `nuevo`.
  async function paso(env, opts = {}) {
    const DB = await db(env);
    const now = Date.now();
    let st = await leerEstado(DB);
    if (opts.nuevo) st = {};
    if (st.fase === 'items' && now - st.inicio > 6 * 3600000) st = {}; // quedó a medias: se empieza de nuevo
    if (st.fase === 'listo' && now - st.inicio < DIA) return resumen(DB, st);

    if (st.fase !== 'items') {
      // Primero la lista completa de publicaciones activas, de una (ML vence la búsqueda a los pocos minutos).
      const ids = [];
      let scroll = null, total = 0, completo = false;
      for (let i = 0; i < MAX_SCAN; i++) {
        const r = await d.mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?search_type=scan&status=active&limit=100${scroll ? `&scroll_id=${encodeURIComponent(scroll)}` : ''}`);
        total = (r.paging && r.paging.total) || total;
        const res = r.results || [];
        ids.push(...res);
        scroll = r.scroll_id;
        if (!res.length || !scroll || (total && ids.length >= total)) { completo = true; break; }
      }
      const unicos = [...new Set(ids)];
      st = { fase: 'items', inicio: now, pasada: now, pos: 0, total: unicos.length, completo };
      await kvPut(DB, 'cat_ids', unicos.join(','));
      await kvPut(DB, 'cat_estado', JSON.stringify(st));
      return resumen(DB, st);
    }

    const ids = String((await kvGet(DB, 'cat_ids')) || '').split(',').filter(Boolean);
    const fin = Math.min(ids.length, st.pos + POR_PASO * 20);
    const stmts = [];
    for (let i = st.pos; i < fin; i += 20) {
      const res = await d.mlGet(env, `/items?ids=${ids.slice(i, Math.min(i + 20, fin)).join(',')}&attributes=id,title,permalink,status,available_quantity,variations,family_name,catalog_product_id`);
      const filas = [];
      for (const r of res || []) {
        if (r.code !== 200 || !r.body || r.body.status !== 'active' || !r.body.permalink) continue;
        const vars = variantes(r.body).slice(0, 80);
        filas.push([r.body.id, r.body.title || '', textoBuscable(r.body.title, vars), r.body.permalink, r.body.available_quantity ?? 0, JSON.stringify(vars), familia(r.body), r.body.catalog_product_id || null]);
      }
      // 12 filas por sentencia: la base acepta hasta 100 valores por consulta.
      for (let j = 0; j < filas.length; j += 12) {
        const g = filas.slice(j, j + 12);
        stmts.push(DB.prepare(`INSERT OR REPLACE INTO catalogo (item, titulo, norm, link, stock, vars, fam, cpid, pasada) VALUES ${g.map(() => `(?, ?, ?, ?, ?, ?, ?, ?, ${Number(st.pasada)})`).join(', ')}`).bind(...g.flat()));
      }
    }
    if (stmts.length) await DB.batch(stmts);
    st.pos = fin;
    if (fin >= ids.length) {
      // Terminó la pasada: salen las publicaciones que ya no están activas.
      if (st.completo) await DB.prepare('DELETE FROM catalogo WHERE pasada <> ?').bind(st.pasada).run();
      st.fase = 'listo'; st.fin = now;
      await kvPut(DB, 'cat_ids', '');
    }
    await kvPut(DB, 'cat_estado', JSON.stringify(st));
    return resumen(DB, st);
  }

  // Busca publicaciones propias para cada término y devuelve solo las que ahora mismo están activas y con stock.
  async function buscar(env, terminos, excluir) {
    const DB = await db(env);
    const cand = new Map();
    for (const t of (terminos || []).slice(0, 3)) {
      const tk = tokens(t);
      if (!tk.length) continue;
      const q = async ks => (await DB.prepare(`SELECT item, titulo, link FROM catalogo WHERE stock > 0 AND ${ks.map(() => 'norm LIKE ?').join(' AND ')} ORDER BY stock DESC LIMIT 10`)
        .bind(...ks.map(x => `% ${x}%`)).all()).results || [];
      let rows = await q(tk), usadas = tk;
      // Si con todas las palabras no sale nada (por ejemplo "kit mesa navidad" y el título no dice "mesa"),
      // se prueba sacando de a una palabra.
      if (!rows.length && tk.length >= 3) {
        for (let i = 0; i < tk.length && !rows.length; i++) { usadas = tk.filter((_, j) => j !== i); rows = await q(usadas); }
      }
      for (const r of rows) if (r.item !== excluir && !cand.has(r.item) && cand.size < 12) cand.set(r.item, { ...r, tk: usadas });
    }
    if (!cand.size) return [];
    const res = await d.mlGet(env, `/items?ids=${[...cand.keys()].join(',')}&attributes=id,title,permalink,status,available_quantity,variations`);
    const out = [];
    for (const r of res || []) {
      if (r.code !== 200 || !r.body || r.body.status !== 'active' || !((r.body.available_quantity || 0) > 0)) continue;
      const c = cand.get(r.body.id);
      if (!c) continue;
      const vars = variantes(r.body);
      if (!coincide(textoBuscable(r.body.title || c.titulo, vars), c.tk)) continue; // la variante que coincidía se quedó sin stock
      const conStock = vars.filter(v => v[1] > 0);
      // Variantes que coinciden con lo que se buscó. Pesan las palabras que no están en el título (por ejemplo "blanco"
      // en "plato doble borde dorado blanco"): así no se elige "Doble Borde Dorado Rosa" solo porque dice "dorado".
      const enTitulo = t => (' ' + norm(r.body.title || c.titulo)).includes(' ' + t);
      const propias = c.tk.filter(t => !enTitulo(t));
      const tiene = (v, t) => (' ' + norm(v[0])).includes(' ' + t);
      const puntaje = v => propias.filter(t => tiene(v, t)).length;
      const mejor = Math.max(0, ...conStock.map(puntaje));
      const afines = (propias.length
        ? (mejor > 0 ? conStock.filter(v => puntaje(v) === mejor) : [])
        : conStock.filter(v => c.tk.some(t => tiene(v, t)))).slice(0, 6);
      const link = r.body.permalink || c.link;
      // Hasta 3 variantes con su propio link, para mandar al comprador directo a la que pidió.
      const links_variantes = afines.slice(0, 3).map(v => ({ nombre: v[0], link: linkVariante(link, v[2], v[3]) })).filter(v => v.link);
      out.push({ item: r.body.id, titulo: r.body.title || c.titulo, link, variantes: afines.map(v => v[0]), links_variantes, tiene_variantes: vars.length > 0 });
    }
    return out.slice(0, 8);
  }

  // Las otras opciones de la misma familia: en la página de ML el comprador las ve como variantes para elegir,
  // pero para ML cada una es una publicación aparte (con su link y su stock).
  async function hermanas(env, fam, excluir) {
    if (!fam) return [];
    const DB = await db(env);
    const rows = (await DB.prepare('SELECT item, titulo, link, stock FROM catalogo WHERE fam = ? AND item <> ? ORDER BY titulo LIMIT 40').bind(fam, excluir).all()).results || [];
    return enVivo(env, rows, r => opcionDe(r.titulo, fam));
  }

  // Publicaciones de catálogo de ML: lo que el comprador ve para elegir (color, modelo) son otros productos del catálogo.
  // Se leen del producto de ML y se buscan las publicaciones propias de cada uno.
  async function opcionesCatalogo(env, cpid, excluir) {
    if (!cpid) return { opciones: [], etiquetas: [] };
    const prod = await d.mlGet(env, `/products/${encodeURIComponent(cpid)}`);
    const etiqueta = new Map();
    for (const pk of (prod && prod.pickers) || []) {
      for (const p of pk.products || []) if (p && p.product_id) etiqueta.set(p.product_id, [pk.picker_name, p.picker_label].filter(Boolean).join(': '));
    }
    for (const c of (prod && prod.children_ids) || []) if (!etiqueta.has(c)) etiqueta.set(c, '');
    etiqueta.delete(cpid);
    const ids = [...etiqueta.keys()].slice(0, 60);
    if (!ids.length) return { opciones: [], etiquetas: [] };
    const DB = await db(env);
    const rows = (await DB.prepare(`SELECT item, titulo, link, stock, cpid FROM catalogo WHERE cpid IN (${ids.map(() => '?').join(',')}) AND item <> ? LIMIT 40`).bind(...ids, excluir).all()).results || [];
    const opciones = await enVivo(env, rows, r => [etiqueta.get(r.cpid), r.titulo].filter(Boolean).join(' | '));
    return { opciones, etiquetas: ids.map(i => etiqueta.get(i) || i) };
  }

  // Stock y estado al momento: el catálogo puede tener hasta un día de atraso.
  async function enVivo(env, rows, nombre) {
    const vivo = new Map();
    for (let i = 0; i < rows.length; i += 20) {
      const res = await d.mlGet(env, `/items?ids=${rows.slice(i, i + 20).map(r => r.item).join(',')}&attributes=id,status,available_quantity`);
      for (const r of res || []) if (r.code === 200 && r.body) vivo.set(r.body.id, r.body);
    }
    return rows.filter(r => vivo.has(r.item) && vivo.get(r.item).status === 'active')
      .map(r => ({ item: r.item, titulo: r.titulo, link: r.link, stock: vivo.get(r.item).available_quantity ?? 0, opcion: nombre(r) }));
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><title>Catálogo para preguntas</title>
<body style="font-family:system-ui;padding:24px;max-width:560px">
<h2>Armando el catálogo para el bot de preguntas…</h2><p id="s">Empezando</p>
<p style="color:#666">Solo lee tus publicaciones de Mercado Libre. No cambia nada.</p>
<script>
const key=${JSON.stringify(key)};
(async()=>{
  try{
    let nuevo='&nuevo=1';
    for(let i=0;i<400;i++){
      const r=await fetch('/preguntas/catalogo/paso?key='+encodeURIComponent(key)+nuevo);
      if(!r.ok) throw new Error(await r.text());
      const d=await r.json(); nuevo='';
      if(d.listo){document.querySelector('h2').textContent='Listo: '+d.publicaciones_guardadas+' publicaciones guardadas ('+(d.con_familia||0)+' con familia, '+(d.de_catalogo||0)+' de catálogo)';document.getElementById('s').textContent=d.nota||'El bot ya puede buscar en el catálogo. Se actualiza solo una vez por día.';return}
      document.getElementById('s').textContent='Publicaciones leídas: '+(d.leidas||0)+' de '+(d.total||'?');
    }
    throw new Error('Tardó demasiado. Volvé a abrir la página.');
  }catch(e){document.querySelector('h2').textContent='Hubo un error';document.getElementById('s').textContent=e.message}
})();
</script>`;
  }

  return { paso, buscar, hermanas, opcionesCatalogo, estado, page };
}
