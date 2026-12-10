// deposito_panel.js: tablero de "notitas" para la compu del depósito con los cambios que piden los compradores
// por mensaje (pedido de Tobias, 4/12/2026). Se abre en Chrome y se actualiza solo cada minuto.
//   GET  /deposito/panel?k=DEPOSITO_KEY         -> la página
//   GET  /deposito/panel/datos?k=DEPOSITO_KEY   -> pendientes y hechos de hoy (JSON)
//   POST /deposito/panel/hecho?k=DEPOSITO_KEY&id=N&v=1|0  -> marcar hecho / deshacer
// Los cambios los guarda src/mensajes.js en la tabla D1 msj_cambios (además de KV para las hojas de control).

export const TABLA_CAMBIOS = `CREATE TABLE IF NOT EXISTS msj_cambios (id INTEGER PRIMARY KEY AUTOINCREMENT, pack TEXT, fecha TEXT,
  comprador TEXT, envio TEXT, estado TEXT, tipo TEXT, resumen TEXT, mensajes TEXT, items TEXT, venta TEXT,
  hecho INTEGER DEFAULT 0, hecho_en TEXT, creado TEXT, envio_id TEXT, codigo TEXT)`;

// Columnas sumadas después (4/12/2026): número de envío y código de 26 letras (el de la hoja de control).
async function tabla(env) {
  await env.DB.prepare(TABLA_CAMBIOS).run();
  for (const c of ['envio_id', 'codigo']) await env.DB.prepare(`ALTER TABLE msj_cambios ADD COLUMN ${c} TEXT`).run().catch(() => {});
}

export async function guardarCambio(env, pack, c, ped, nuevos) {
  await tabla(env);
  await env.DB.prepare('INSERT INTO msj_cambios (pack, fecha, comprador, envio, estado, tipo, resumen, mensajes, items, venta, creado, envio_id, codigo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(String(pack), nuevos[nuevos.length - 1].fecha, ped.comprador || '', ped.envio || '', ped.estado || '', c.tipo, c.resumen,
      JSON.stringify(nuevos.map(m => m.texto.slice(0, 600))), JSON.stringify(ped.items || []), String(ped.venta || ''), new Date().toISOString(),
      String(ped.envio_id || ''), String(ped.codigo || '')).run();
}

export function makeDepositoPanel({ mlGet } = {}) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

  // Una sola vez: pasa a la tabla los cambios que ya estaban guardados en KV.
  async function migrar(env) {
    if (await env.KV.get('cambios_migrados')) return;
    const l = await env.KV.list({ prefix: 'cambio:' });
    for (const k of l.keys) {
      const pack = k.name.slice(7);
      for (const c of JSON.parse((await env.KV.get(k.name)) || '[]')) {
        await env.DB.prepare('INSERT INTO msj_cambios (pack, fecha, comprador, envio, estado, tipo, resumen, mensajes, items, venta, creado) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .bind(pack, c.fecha || '', c.comprador || '', c.envio || '', '', c.tipo || '', c.resumen || '', JSON.stringify(c.mensajes || []), JSON.stringify(c.items || []), String(c.venta || ''), new Date().toISOString()).run();
      }
    }
    await env.KV.put('cambios_migrados', '1');
  }

  async function handle(req, env, url) {
    if (url.pathname === '/deposito/panel') return new Response(PAGINA, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    await tabla(env);
    if (url.pathname === '/deposito/panel/hecho' && req.method === 'POST') {
      const id = parseInt(url.searchParams.get('id'), 10), v = url.searchParams.get('v') === '0' ? 0 : 1;
      await env.DB.prepare('UPDATE msj_cambios SET hecho = ?, hecho_en = ? WHERE id = ?').bind(v, v ? new Date().toISOString() : null, id).run();
      return json({ ok: true });
    }
    if (url.pathname === '/deposito/panel/datos') {
      await migrar(env).catch(e => console.error('migrar cambios', e));
      const desde = new Date(Date.now() - 10 * 864e5).toISOString();
      const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // día de Argentina
      const r = await env.DB.prepare('SELECT * FROM msj_cambios WHERE (hecho = 0 AND fecha >= ?) OR (hecho = 1 AND hecho_en >= ?) ORDER BY fecha DESC LIMIT 200')
        .bind(desde, hoy + 'T03:00:00').all();
      // Completa envío y código de los cambios guardados antes de que existieran esas columnas (hasta 6 por vez).
      if (mlGet) {
        for (const x of (r.results || []).filter(x => !x.hecho && !x.codigo).slice(0, 6)) {
          try {
            let envio = x.envio_id;
            if (!envio) { try { const pk = await mlGet(env, `/packs/${x.pack}`); envio = pk.shipment && pk.shipment.id; } catch (e) { const o = await mlGet(env, `/orders/${x.pack}`); envio = o.shipping && o.shipping.id; } }
            if (!envio) continue;
            const s = await mlGet(env, `/shipments/${envio}`);
            x.envio_id = String(envio); x.codigo = s.tracking_number || '';
            await env.DB.prepare('UPDATE msj_cambios SET envio_id = ?, codigo = ? WHERE id = ?').bind(x.envio_id, x.codigo, x.id).run();
          } catch (e) { console.error('completar códigos', e); }
        }
      }
      const filas = (r.results || []).map(x => ({ ...x, mensajes: JSON.parse(x.mensajes || '[]'), items: JSON.parse(x.items || '[]') }));
      return json({ pendientes: filas.filter(x => !x.hecho), hechos: filas.filter(x => x.hecho), ahora: new Date().toISOString() });
    }
    return json({ error: 'no existe' }, 404);
  }
  return { handle };
}

const PAGINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cambios</title>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font:14px/1.3 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;background:#1f2430;color:#f2f2f2;display:flex;justify-content:center;align-items:flex-start;padding:10px}
.w{width:100%;max-width:420px;background:#2c3240;border-radius:22px;padding:16px 16px 12px;box-shadow:0 6px 24px rgba(0,0,0,.35);min-height:150px}
.top{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:8px}
.top h1{font-size:19px;margin:0;font-weight:700}.sello{height:15px;opacity:.6;margin-left:9px;vertical-align:1px}.sello{cursor:pointer}#bism{position:fixed;inset:0;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center;z-index:99}#bism div{background:#1f2430;color:#fff;border-radius:16px;padding:26px 30px;text-align:center;max-width:420px;margin:16px;box-shadow:0 10px 40px rgba(0,0,0,.4)}#bism b{display:block;font-size:20px;margin-bottom:10px;letter-spacing:.3px}#bism span{color:#cfd3dc;font-size:15px}.n{font-size:30px;font-weight:700;color:#ff9f0a}.n.cero{color:#8e8e93}
.fila{display:flex;gap:10px;align-items:flex-start;padding:7px 2px;border-radius:10px;cursor:pointer}
.fila:hover{background:rgba(255,255,255,.06)}
.circ{flex:none;width:20px;height:20px;border-radius:50%;border:2px solid #8e8e93;margin-top:1px;cursor:pointer}
.circ:hover{border-color:#30d158;background:rgba(48,209,88,.25)}
.txt{flex:1;min-width:0}.t1{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.t2{font-size:12px;color:#a1a1aa;margin-top:2px}.flex{color:#ff9f0a;font-weight:700}.salio{color:#ff453a;font-weight:700}
.nueva .t1{color:#ffd60a}
.vacio{color:#8e8e93;padding:14px 0}
.pie{font-size:11px;color:#6b7280;margin-top:8px;display:flex;justify-content:space-between}
.pie a{color:#8e8e93;cursor:pointer;text-decoration:underline}
/* Detalle */
#det{display:none}.abierto #lista,.abierto .top{display:none}.abierto #det{display:block}
.volver{background:none;border:0;color:#0a84ff;font:inherit;font-size:15px;cursor:pointer;padding:0 0 10px}
.d-quien{font-size:17px;font-weight:700}.d-que{font-size:18px;font-weight:700;color:#ffd60a;margin:8px 0}
.chip{display:inline-block;border-radius:5px;padding:1px 7px;font-size:12px;font-weight:700;background:#ff9f0a;color:#111;margin-right:6px}.chip.col{background:#e5e5ea}
.msj{background:#3a4152;border-radius:10px;padding:8px 10px;margin:6px 0;font-style:italic}
.items{font-size:13px;color:#d1d5db;margin:8px 0}.ref{font-size:12px;color:#8e8e93}
.btn2{display:block;width:100%;margin-top:8px;padding:9px;border:0;border-radius:12px;background:#3a4152;color:#f2f2f2;font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
.btn2:hover{background:#465066}.cods{display:none;margin-top:6px}.cods.ver{display:block}
.cod{display:flex;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:8px;cursor:pointer;font-size:13px}.cod:hover{background:#3a4152}
.cod span{color:#a1a1aa}.cod b{font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:600;word-break:break-all;text-align:right}.cod.ok b{color:#30d158}
.hecho{width:100%;margin-top:12px;padding:11px;border:0;border-radius:12px;background:#30d158;color:#06230f;font:inherit;font-weight:700;font-size:15px;cursor:pointer}
.h-fila{display:flex;gap:8px;font-size:12px;color:#a1a1aa;padding:4px 0}.h-fila span{flex:1;text-decoration:line-through}.h-fila a{color:#0a84ff;cursor:pointer}
</style></head><body><div class="w" id="w">
<div class="top"><h1>✏️ Cambios<img class="sello" title="Bismillah" onclick="bismillah()" alt="" src="data:image/png;base64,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"></h1><span class="n" id="n">…</span></div>
<div id="lista"></div>
<div id="det"></div>
<div class="pie"><span id="act"></span><a id="verh" onclick="verHechos()"></a></div>
<div id="hechos" style="display:none"></div>
</div>
<script>
const K=new URLSearchParams(location.search).get('k');
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let datos={pendientes:[],hechos:[]},vistos=null,abierto=null,nuevosIds=new Set();
function hace(iso){const m=Math.round((Date.now()-new Date(iso))/60000);if(m<60)return 'hace '+m+' min';const h=Math.round(m/60);if(h<24)return 'hace '+h+' h';return new Date(iso).toLocaleString('es-AR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}
function pitido(){try{const a=new AudioContext(),o=a.createOscillator();o.frequency.value=880;o.connect(a.destination);o.start();setTimeout(()=>{o.stop();a.close()},250)}catch(e){}}
const salio=x=>/DESPACHADO|ENTREGADO/.test(x.estado||'');
function pintar(){
  const p=datos.pendientes||[];
  document.title=(p.length?'('+p.length+') ':'')+'Cambios';
  const n=document.getElementById('n');n.textContent=p.length;n.className='n'+(p.length?'':' cero');
  document.getElementById('lista').innerHTML=p.length?p.map(x=>'<div class="fila'+(nuevosIds.has(x.id)?' nueva':'')+'" onclick="abrir('+x.id+')">'
    +'<div class="circ" title="Marcar hecho" onclick="event.stopPropagation();marcar('+x.id+',1)"></div>'
    +'<div class="txt"><div class="t1"><b>'+esc(x.comprador||'Comprador')+'</b>: '+esc(x.resumen)+'</div>'
    +'<div class="t2">'+(x.envio==='Flex'?'<span class="flex">FLEX</span>':esc((x.envio||'').toUpperCase()))+' · '+hace(x.fecha)+(salio(x)?' · <span class="salio">ya salió</span>':'')+'</div></div></div>').join('')
    :'<div class="vacio">✅ Nada pendiente</div>';
  const h=datos.hechos||[];
  document.getElementById('verh').textContent=h.length?'Hechos hoy ('+h.length+')':'';
  document.getElementById('hechos').innerHTML=h.map(x=>'<div class="h-fila"><span>'+esc(x.comprador)+': '+esc(x.resumen)+'</span><a onclick="marcar('+x.id+',0)">deshacer</a></div>').join('');
  if(abierto){const x=p.find(y=>y.id===abierto);x?detalle(x):cerrar()}
}
function detalle(x){
  document.getElementById('det').innerHTML='<button class="volver" onclick="cerrar()">‹ Volver</button>'
    +'<div><span class="chip'+(x.envio==='Flex'?'':' col')+'">'+esc((x.envio||'?').toUpperCase())+'</span><span class="ref">'+hace(x.fecha)+'</span></div>'
    +'<div class="d-quien" style="margin-top:8px">'+esc(x.comprador||'Comprador')+'</div>'
    +'<div class="d-que">👉 '+esc(x.resumen)+'</div>'
    +(salio(x)?'<div class="salio">⚠️ El envío ya salió</div>':'')
    +(x.mensajes||[]).map(m=>'<div class="msj">“'+esc(m)+'”</div>').join('')
    +'<div class="items">📦 '+(x.items||[]).map(esc).join('<br>📦 ')+'</div>'
    +'<a class="btn2" target="_blank" rel="noopener" href="https://vendedores.mercadolibre.com.ar/ventas/'+encodeURIComponent(x.venta)+'/detalle">💬 Abrir venta y mensajes</a>'
    +'<button class="btn2" onclick="verCod(this)">🔢 Ver códigos</button>'
    +'<div class="cods">'+[['Venta',x.venta],['Pack ID',x.pack!==x.venta?x.pack:''],['Envío',x.envio_id],['Código',x.codigo]].filter(c=>c[1]).map(c=>'<div class="cod" title="Tocá para copiar" data-v="'+esc(c[1])+'" onclick="copiar(this)"><span>'+c[0]+'</span><b>'+esc(c[1])+'</b></div>').join('')+'</div>'
    +'<button class="hecho" onclick="marcar('+x.id+',1)">✓ Hecho</button>';
}
function abrir(id){abierto=id;document.getElementById('w').classList.add('abierto');pintar()}
function cerrar(){abierto=null;document.getElementById('w').classList.remove('abierto')}
function verCod(b){b.nextElementSibling.classList.toggle('ver')}
function copiar(el){const v=el.dataset.v;try{navigator.clipboard.writeText(v)}catch(e){}el.classList.add('ok');setTimeout(()=>el.classList.remove('ok'),900)}
function verHechos(){const e=document.getElementById('hechos');e.style.display=e.style.display==='none'?'block':'none'}
async function cargar(){
  try{
    const r=await fetch('/deposito/panel/datos?k='+encodeURIComponent(K),{cache:'no-store'});const d=await r.json();
    if(d.error)throw new Error(d.error);
    const ids=new Set((d.pendientes||[]).map(x=>x.id));
    if(vistos){const nv=[...ids].filter(i=>!vistos.has(i));if(nv.length){pitido();nv.forEach(i=>nuevosIds.add(i))}}
    vistos=ids;datos=d;pintar();
    document.getElementById('act').textContent='Actualizado '+new Date().toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'});
  }catch(e){document.getElementById('act').textContent='⚠️ Sin conexión, reintentando…'}
}
async function marcar(id,v){if(v)cerrar();await fetch('/deposito/panel/hecho?k='+encodeURIComponent(K)+'&id='+id+'&v='+v,{method:'POST'});nuevosIds.delete(id);cargar()}
cargar();setInterval(cargar,60000);
</script><script>// Audio elegido por Tobias (10/12/2026): recitación de Al-Fatiha "001Fatiha.ogg", Wikimedia Commons, CC0 (dominio público),
// recortada a la basmala (4,65 s a 7,6 s; antes de eso dice el A'udhu billah). https://commons.wikimedia.org/wiki/File:001Fatiha.ogg
let bismAu=null,bismTm=null;
function bismillah(){const im=document.getElementById('bismimg'),se=document.querySelector('.sello');if(im&&se)im.src=se.src;document.getElementById('bism').style.display='flex';
try{if(bismAu)bismAu.pause();clearTimeout(bismTm);const a=new Audio('https://upload.wikimedia.org/wikipedia/commons/transcoded/8/85/001Fatiha.ogg/001Fatiha.ogg.mp3');bismAu=a;
a.addEventListener('loadedmetadata',()=>{a.currentTime=4.65;a.play().catch(voz);bismTm=setTimeout(()=>a.pause(),2950)},{once:true});a.addEventListener('error',voz,{once:true});a.load()}catch(e){voz()}}
function voz(){try{const s=speechSynthesis;s.cancel();const vs=s.getVoices(),ar=vs.find(v=>/^ar/i.test(v.lang));const u=new SpeechSynthesisUtterance(ar?'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ':'Bismillah ir Rahman ir Rahim');if(ar){u.voice=ar;u.lang=ar.lang}u.rate=.8;u.pitch=.8;s.speak(u)}catch(e){}}</script><div id="bism" onclick="this.style.display='none'"><div><img id="bismimg" alt="" style="height:72px;max-width:260px;display:block;margin:0 auto 16px;opacity:.95"><b>Bismillah Hir Rahman Nir Raheem</b><span>En el nombre de Dios, el más Clemente, el más Misericordioso</span></div></div></body></html>
`;
