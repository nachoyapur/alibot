// titulos_urls.js: vuelve a poner la URL (handle) que tenían los productos antes del cambio de títulos.
// Al cambiar el nombre por API, Tiendanube les generó una URL nueva. Esto la devuelve a la de antes.
//   GET  /titulos/urls?key=&page=1             -> SIMULA una página de 40: muestra qué cambiaría, no escribe
//   POST /titulos/urls?key=&page=1&modo=aplicar -> cambia solo el handle de los de esa página
//   GET  /titulos/urls/pagina?key=             -> página con los botones
import { URLS } from './titulos_urls_data.js';

const espera = ms => new Promise(r => setTimeout(r, ms));
// Tiendanube corta con 429 si se le pide muy rápido: pausa entre pedidos y, si igual corta, espera y reintenta
async function tn(tnFetch, env, m, p, b) {
  for (let i = 0; ; i++) {
    try { const d = await tnFetch(env, m, p, b); await espera(450); return d; }
    catch (e) { if (!/429/.test(e.message) || i >= 3) throw e; await espera(4000 * (i + 1)); }
  }
}
const tx = v => v == null ? '' : typeof v === 'string' ? v : (v.es ?? Object.values(v)[0] ?? '');
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

export function elegir(entrada, skusProducto) {
  if (typeof entrada === 'string') return entrada;
  const s = new Set(skusProducto.filter(Boolean));
  const ok = entrada.filter(([, sk]) => sk.length && sk.every(x => s.has(x)) && sk.length === s.size);
  return ok.length === 1 ? ok[0][0] : null;
}

// Más rápido: lee la tienda de a 40 productos por pedido y solo escribe en los que hay que cambiar.
const POR_PAGINA = 40;
const POR_ID = new Map(URLS.map(([id, e]) => [String(id), e]));

export async function handle(req, url, env, tnFetch) {
  if (url.pathname === '/titulos/urls/pagina') return new Response(pagina(url.searchParams.get('key') || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const aplicar = req.method === 'POST' && url.searchParams.get('modo') === 'aplicar';
  const prods = (await tn(tnFetch, env, 'GET', `/products?page=${page}&per_page=${POR_PAGINA}&fields=id,name,handle,variants`)) || [];
  const filas = [];
  for (const p of prods) {
    const entrada = POR_ID.get(String(p.id));
    if (!entrada) continue;                                   // no es del cambio de títulos
    const actual = tx(p.handle);
    const vieja = elegir(entrada, (p.variants || []).map(v => (v.sku || '').trim()));
    if (!vieja) { filas.push({ id: p.id, nombre: tx(p.name), actual, estado: 'revisar a mano (no se pudo elegir la URL)' }); continue; }
    if (actual === vieja) { filas.push({ id: p.id, nombre: tx(p.name), actual, estado: 'ya está bien' }); continue; }
    if (!aplicar) { filas.push({ id: p.id, nombre: tx(p.name), actual, vuelve_a: vieja, estado: 'cambiaría' }); continue; }
    try {
      const d = await tn(tnFetch, env, 'PUT', `/products/${p.id}`, { handle: { es: vieja } });
      const ahora = tx(d && d.handle);
      filas.push({ id: p.id, nombre: tx(p.name), antes: actual, ahora, estado: ahora === vieja ? 'restaurada' : 'revisar' });
    } catch (e) { filas.push({ id: p.id, nombre: tx(p.name), actual, estado: 'error: ' + e.message.slice(0, 200) }); }
  }
  return json({ total: URLS.length, page, leidos: prods.length, siguiente: prods.length === POR_PAGINA ? page + 1 : null, filas });
}

function pagina(key) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Volver URLs</title><style>body{font-family:system-ui;padding:20px;max-width:1000px;margin:auto}button{font-size:15px;padding:8px 14px;margin:4px 6px 4px 0}
table{border-collapse:collapse;font-size:13px;width:100%}td,th{border:1px solid #ddd;padding:4px 6px;text-align:left}#s{font-weight:600}</style>
<h2>Volver las URLs de antes · minorista</h2>
<p>Solo cambia la URL (handle) de los productos del cambio de títulos. No toca título, precio, stock ni descripción.</p>
<p><button id="sim">1. Simular (no cambia nada)</button><button id="apl">2. Aplicar</button><button id="csv">Bajar CSV</button></p>
<p id="s"></p><div id="t"></div>
<script>
const K=${JSON.stringify(key)};const $=id=>document.getElementById(id);let F=[];
const esc=s=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function tabla(){const c={};F.forEach(f=>c[f.estado]=(c[f.estado]||0)+1);$('s').textContent=F.length+' revisados · '+Object.entries(c).map(([k,v])=>k+': '+v).join(' · ');
$('t').innerHTML='<table><tr><th>ID</th><th>Producto</th><th>URL</th><th>Estado</th></tr>'+F.map(f=>'<tr><td>'+f.id+'</td><td>'+esc(f.nombre)+'</td><td>'+esc(f.actual||f.antes)+(f.vuelve_a?'<br>→ '+esc(f.vuelve_a):'')+(f.ahora?'<br>→ '+esc(f.ahora):'')+'</td><td>'+esc(f.estado)+'</td></tr>').join('')+'</table>';}
async function correr(apl){F=[];let p=1;while(p!==null){const r=await fetch('/titulos/urls?key='+encodeURIComponent(K)+'&page='+p+(apl?'&modo=aplicar':''),{method:apl?'POST':'GET'});const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);F=F.concat(j.filas);tabla();$('s').textContent+=' · página '+p;p=j.siguiente;}}
$('sim').onclick=()=>correr(false).catch(e=>alert(e.message));
$('apl').onclick=()=>{if(confirm('¿Volver las URLs de antes en la tienda?'))correr(true).then(()=>alert('Terminó')).catch(e=>alert(e.message));};
$('csv').onclick=()=>{const q=v=>{v=String(v??'');return /[",;\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};const cols=['id','nombre','actual','vuelve_a','antes','ahora','estado'];
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\\uFEFF'+[cols.join(';')].concat(F.map(f=>cols.map(c=>q(f[c])).join(';'))).join('\\n')],{type:'text/csv'}));a.download='urls.csv';a.click();};
</script>`;
}
