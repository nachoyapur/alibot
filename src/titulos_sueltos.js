// titulos_sueltos.js: cambia el título de 9 productos de la minorista SIN cambiarles la URL.
// (El bot de títulos los salteó a propósito porque después de la unidad viene otro número.)
// Manda el título nuevo junto con la URL (handle) actual, y después comprueba que la URL siga igual;
// si Tiendanube la cambió igual, la vuelve a poner.
//   GET  /titulos/sueltos?key=               -> página con Simular / Aplicar
//   GET  /titulos/sueltos/api?key=           -> SIMULA: no escribe
//   POST /titulos/sueltos/api?key=&modo=aplicar
const LISTA = [ // [URL, título de hoy, título nuevo]
  ["deco-cascanuez-chico-x1-un-3-modelos-disponibles-114s3", "Deco Cascanuez Chico x1 un 4 Modelos Disponibles", "Deco Cascanuez Chico x1 Un 4 Modelos Disponibles"],
  ["deco-cascanuez-alto-surtidos-x1-mdf-7-5x30-cm-cuzll", "Deco Cascanuez Alto Surtidos x1 un 7.5x30 cm", "Deco Cascanuez Alto Surtidos x1 Un 7.5x30 cm"],
  ["globo-orbz-animal-print-x6un-ey7v4", "Globo Orbz Animal Print x6un 18\"", "Globo Orbz Animal Print x6 Un 18\""],
  ["flynn-paff-sabor-tutti-frtti-x70un-560-grs-7m5s1", "Flynn Paff Sabor Tutti - Frtti x70un 560 grs", "Flynn Paff Sabor Tutti - Frtti x70 Un 560 grs"],
  ["flynn-paff-pinta-lengua-x70-unidades", "Flynn Paff Pinta Lengua x70un 560 grs", "Flynn Paff Pinta Lengua x70 Un 560 grs"],
  ["flynn-paff-sabor-uva-x70-unidades", "Flynn Paff Sabor Uva x70un 560 grs", "Flynn Paff Sabor Uva x70 Un 560 grs"],
  ["bolsa-de-organza-blanca-x25-un-7x10-cm", "Bolsa de organza Blanca x25 un 7x10 cm", "Bolsa de organza Blanca x25 Un 7x10 cm"],
  ["bolsa-de-organza-amarilla-x25-un-7x10-cm", "Bolsa de organza Amarilla x25 un 7x10 cm", "Bolsa de organza Amarilla x25 Un 7x10 cm"],
  ["porta-estrellitas-x10-unidades", "Porta estrellitas x10 unidades 4 diseños exclusivos de edicion limitada", "Porta estrellitas x10 Un 4 diseños exclusivos de edicion limitada"],
];
const tx = v => v == null ? '' : typeof v === 'string' ? v : (v.es ?? Object.values(v)[0] ?? '');
const espera = ms => new Promise(r => setTimeout(r, ms));
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

async function buscar(tnFetch, env, handle, titulo) {
  // Primero por URL; si la API no filtra por URL, por texto, y siempre se confirma que la URL coincida
  for (const q of [`handle=${encodeURIComponent(handle)}`, `q=${encodeURIComponent(titulo)}`]) {
    const r = await tnFetch(env, 'GET', `/products?${q}&per_page=50&fields=id,name,handle`);
    await espera(500);
    const p = (r || []).find(x => tx(x.handle) === handle);
    if (p) return p;
  }
  return null;
}

export async function handle(req, url, env, tnFetch) {
  if (url.pathname === '/titulos/sueltos') return new Response(pagina(url.searchParams.get('key') || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const aplicar = req.method === 'POST' && url.searchParams.get('modo') === 'aplicar';
  const filas = [];
  for (const [h, viejo, nuevo] of LISTA) {
    try {
      const p = await buscar(tnFetch, env, h, viejo);
      if (!p) { filas.push({ url: h, estado: 'no lo encontré con esa URL, no se toca' }); continue; }
      const hoy = tx(p.name);
      if (hoy === nuevo) { filas.push({ id: p.id, url: h, titulo: hoy, estado: 'ya está bien' }); continue; }
      if (hoy !== viejo) { filas.push({ id: p.id, url: h, titulo: hoy, estado: 'el título cambió desde la exportación, no se toca' }); continue; }
      if (!aplicar) { filas.push({ id: p.id, url: h, titulo: hoy, nuevo, estado: 'cambiaría' }); continue; }
      let d = await tnFetch(env, 'PUT', `/products/${p.id}`, { name: { es: nuevo }, handle: { es: h } });
      await espera(500);
      let estado = 'ok';
      if (tx(d && d.handle) !== h) {
        d = await tnFetch(env, 'PUT', `/products/${p.id}`, { handle: { es: h } });
        await espera(500);
        estado = tx(d && d.handle) === h ? 'ok (la URL se volvió a poner)' : 'REVISAR: la URL quedó ' + tx(d && d.handle);
      }
      filas.push({ id: p.id, url: tx(d && d.handle), titulo: tx(d && d.name), estado });
    } catch (e) { filas.push({ url: h, estado: 'error: ' + e.message.slice(0, 200) }); }
  }
  return json({ filas });
}

function pagina(key) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>9 títulos</title><style>body{font-family:system-ui;padding:20px;max-width:1000px;margin:auto}button{font-size:15px;padding:8px 14px;margin:4px 6px 4px 0}
table{border-collapse:collapse;font-size:13px;width:100%}td,th{border:1px solid #ddd;padding:4px 6px;text-align:left}</style>
<h2>9 títulos sueltos · minorista</h2><p>Cambia solo el título y deja la URL como está.</p>
<p><button id="sim">1. Simular (no cambia nada)</button><button id="apl">2. Aplicar</button></p><p id="s"></p><div id="t"></div>
<script>
const K=${JSON.stringify(key)};const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function correr(apl){$('s').textContent='Trabajando…';const r=await fetch('/titulos/sueltos/api?key='+encodeURIComponent(K)+(apl?'&modo=aplicar':''),{method:apl?'POST':'GET'});const j=await r.json();
$('s').textContent=r.ok?'Listo':'Error';$('t').innerHTML='<table><tr><th>Producto</th><th>URL</th><th>Estado</th></tr>'+(j.filas||[]).map(f=>'<tr><td>'+esc(f.titulo||'')+(f.nuevo?'<br>→ '+esc(f.nuevo):'')+'</td><td>'+esc(f.url)+'</td><td>'+esc(f.estado)+'</td></tr>').join('')+'</table>';}
$('sim').onclick=()=>correr(false);
$('apl').onclick=()=>{if(confirm('¿Cambiar estos 9 títulos?'))correr(true);};
</script>`;
}
