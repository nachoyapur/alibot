// titulos.js: cambios masivos de títulos en la Tiendanube minorista, con simulación, respaldo y restauración.
// Usa lote.js (el mismo de bot-mayorista). Solo escribe en la tienda con "Aplicar" y por POST.
//   GET  /titulos?key=&lote=min-...          -> página con Simular / Ver / Aplicar / CSV / Restaurar
//   POST /titulos/simular?key=&lote=&regla=&page=
//   GET  /titulos/estado | /titulos/filas ?key=&lote=
//   POST /titulos/aplicar | /titulos/restaurar ?key=&lote=
import * as L from './lote.js';
import * as U from './titulos_urls.js';
import * as S from './titulos_sueltos.js';

// Adapta el tnFetch de stock-alertas (devuelve el JSON o null si 404) al formato que usa lote.js
function adaptar(tnFetch) {
  return async (env, method, path, body) => {
    const d = await tnFetch(env, method, path, body);
    if (d === null) { const e = new Error('Tiendanube 404'); e.status = 404; throw e; }
    return { data: d };
  };
}

const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

export async function handle(req, url, env, tnFetch) {
  const path = url.pathname;
  const lid = (url.searchParams.get('lote') || '').trim();
  const key = url.searchParams.get('key') || '';
  if (path === '/titulos') return new Response(pagina(lid, key), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  if (path === '/titulos/urls' || path === '/titulos/urls/pagina') return U.handle(req, url, env, tnFetch);
  if (path === '/titulos/sueltos' || path === '/titulos/sueltos/api') return S.handle(req, url, env, tnFetch);
  if (!/^min-[a-z0-9-]{1,56}$/.test(lid)) return json({ error: 'el lote tiene que empezar con min- (minúsculas, números y guiones)' }, 400);
  const tn = adaptar(tnFetch);
  if (path === '/titulos/estado') return json(await L.estado(env, lid));
  if (path === '/titulos/filas') return json(await L.filas(env, lid));
  if (req.method === 'POST') {
    if (path === '/titulos/simular') {
      const regla = url.searchParams.get('regla') || 'titulos';
      if (regla !== 'titulos') return json({ error: 'por ahora solo la regla titulos' }, 400);
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
      return json(await L.simularParte(env, tn, regla, lid, page));
    }
    if (path === '/titulos/aplicar') return json(await L.aplicarParte(env, tn, lid, parseInt(url.searchParams.get('n') || '0', 10)));
    if (path === '/titulos/restaurar') return json(await L.restaurarParte(env, tn, lid));
  }
  return json({ error: 'no existe' }, 404);
}

function pagina(lote, key) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Títulos minorista</title>
<style>body{font-family:system-ui;padding:20px;max-width:1100px;margin:auto}button{font-size:15px;padding:8px 14px;margin:4px 6px 4px 0}
table{border-collapse:collapse;font-size:13px;width:100%}td,th{border:1px solid #ddd;padding:4px 6px;vertical-align:top;text-align:left}
.a{color:#a33;text-decoration:line-through}.b{color:#185}#s{font-weight:600}</style>
<h2>Títulos · Tiendanube minorista</h2>
<p>Lote: <b id="l"></b> · <span id="s">cargando…</span></p>
<p><button id="sim">1. Simular (no cambia nada)</button><button id="ver">2. Ver qué cambiaría</button><button id="apl">3. Aplicar</button><button id="csv">Bajar CSV</button><button id="res">Restaurar</button></p>
<div id="t"></div>
<script>
const lote=${JSON.stringify(lote)},K=${JSON.stringify(key)};const $=id=>document.getElementById(id);$('l').textContent=lote||'(falta &lote=min-...)';
const u=(r,x='')=>'/titulos/'+r+'?key='+encodeURIComponent(K)+'&lote='+encodeURIComponent(lote)+x;
const esc=s=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function est(){const r=await (await fetch(u('estado'))).json();const c=r.conteo||{};$('s').textContent=(r.lote?r.lote.estado:'sin simular')+' · '+Object.entries(c).map(([k,v])=>k+': '+v).join(' · ');return r;}
async function filas(){return (await fetch(u('filas'))).json();}
$('sim').onclick=async()=>{try{let page=1,n=0,c=0;while(page){const r=await fetch(u('simular','&regla=titulos&page='+page),{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.error);n+=d.leidos;c+=d.con_cambios;$('s').textContent='Leídos '+n+' · con cambios '+c;page=d.siguiente;}await est();}catch(e){alert(e.message)}};
$('ver').onclick=async()=>{const f=await filas();$('t').innerHTML='<p>'+f.length+' productos</p><table><tr><th>ID</th><th>Estado</th><th>Título</th></tr>'+f.map(x=>'<tr><td>'+x.pid+'</td><td>'+esc(x.estado)+' '+esc(x.detalle)+'</td><td><span class=a>'+esc(x.titulo_antes)+'</span><br><span class=b>'+esc(x.titulo_despues)+'</span></td></tr>').join('')+'</table>';};
async function vuelta(r){while(true){const x=await fetch(u(r),{method:'POST'});const d=await x.json();if(!x.ok)throw new Error(d.error);await est();if(d.estado==='frenado'){alert('Se frenó por errores seguidos.');return;}if(!d.quedan)return;await new Promise(z=>setTimeout(z,3000));}}
$('apl').onclick=async()=>{if(!confirm('¿Aplicar los títulos del lote '+lote+' en la tienda?'))return;try{await vuelta('aplicar');alert('Terminó.');}catch(e){alert(e.message)}};
$('res').onclick=async()=>{if(!confirm('¿Volver atrás los títulos del lote '+lote+'?'))return;try{await vuelta('restaurar');alert('Restauración terminada.');}catch(e){alert(e.message)}};
$('csv').onclick=async()=>{const f=await filas();const q=v=>{v=String(v??'');return /[",;\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
const cols=['pid','estado','detalle','titulo_antes','titulo_despues'];const lines=[cols.join(';')].concat(f.map(x=>cols.map(c=>q(x[c])).join(';')));
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\\uFEFF'+lines.join('\\n')],{type:'text/csv'}));a.download='lote_'+lote+'.csv';a.click();};
est();
</script>`;
}
