// panel.js: "Panel PF", acceso para otras personas del trabajo a algunas funciones del bot (pedido de Tobias, 9/12/2026).
// - Vive en su propio dominio (PANEL_HOST). En ese dominio no responde nada más del bot.
// - Cada persona entra con su mail por Cloudflare Access: el bot verifica la firma del login (ACCESS_TEAM, ACCESS_AUD)
//   y no usa claves. Sin login válido no se abre nada.
// - Cada persona tiene permisos (tabla D1 panel_usuarios). El dueño (PANEL_DUENO) lo ve todo y maneja usuarios e historial.
// - Todo cambio queda registrado (tabla D1 panel_log) con mail, IP, país, navegador, antes y después,
//   y los cambios avisan en el grupo HQ BOT (SALUD_CHAT_ID).

export const PERMISOS = {
  ml_stock: { nombre: 'Stock de Mercado Libre (en lote)', listo: true },
  ml_precios: { nombre: 'Precios de Mercado Libre', listo: false },
  ml_promos: { nombre: 'Promos de Mercado Libre', listo: false },
  ml_duplicar: { nombre: 'Duplicar publicaciones de Mercado Libre', listo: false },
  ml_imagenes: { nombre: 'Imágenes de publicaciones de Mercado Libre', listo: false },
  tn_stock: { nombre: 'Stock de Tiendanube minorista', listo: false },
  tn_precios: { nombre: 'Precios de Tiendanube minorista', listo: false },
  tn_titulos: { nombre: 'Títulos de Tiendanube minorista', listo: false },
  tnm_stock: { nombre: 'Stock de Tiendanube mayorista', listo: false },
  tnm_precios: { nombre: 'Precios de Tiendanube mayorista', listo: false },
};

const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function makePanel({ stockLote, sendTelegram }) {
  let certs = null, certsAt = 0;

  // Verifica el login de Cloudflare Access (JWT firmado). Devuelve el mail o null.
  async function emailDe(req, env) {
    const tok = req.headers.get('Cf-Access-Jwt-Assertion') || ((req.headers.get('Cookie') || '').match(/CF_Authorization=([^;]+)/) || [])[1];
    if (!tok || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
    try {
      const [h, p, s] = tok.split('.');
      const head = JSON.parse(new TextDecoder().decode(b64u(h)));
      const pay = JSON.parse(new TextDecoder().decode(b64u(p)));
      const team = String(env.ACCESS_TEAM).trim();
      if (!certs || Date.now() - certsAt > 3600e3) {
        certs = (await (await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`)).json()).keys || [];
        certsAt = Date.now();
      }
      const jwk = certs.find(k => k.kid === head.kid);
      if (!jwk) { certs = null; return null; }
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s), new TextEncoder().encode(`${h}.${p}`));
      const aud = Array.isArray(pay.aud) ? pay.aud : [pay.aud];
      if (!ok || !aud.includes(String(env.ACCESS_AUD).trim()) || pay.exp * 1000 < Date.now() || pay.iss !== `https://${team}.cloudflareaccess.com`) return null;
      return String(pay.email || '').toLowerCase() || null;
    } catch (e) { console.error('panel login', e); return null; }
  }

  async function tablas(env) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS panel_usuarios (email TEXT PRIMARY KEY, nombre TEXT, permisos TEXT, activo INTEGER DEFAULT 1, creado TEXT)').run();
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS panel_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, email TEXT, ip TEXT, pais TEXT, ciudad TEXT,
      navegador TEXT, accion TEXT, detalle TEXT, antes TEXT, despues TEXT)`).run();
  }
  const dueno = env => String(env.PANEL_DUENO || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);

  async function usuario(env, email) {
    if (!email) return null;
    if (dueno(env).includes(email)) return { email, nombre: 'Dueño', permisos: Object.keys(PERMISOS), dueno: true };
    const u = await env.DB.prepare('SELECT * FROM panel_usuarios WHERE email = ? AND activo = 1').bind(email).first();
    return u ? { email, nombre: u.nombre || email, permisos: JSON.parse(u.permisos || '[]'), dueno: false } : null;
  }

  async function registrar(env, req, u, accion, detalle, antes, despues) {
    const cf = req.cf || {};
    await env.DB.prepare('INSERT INTO panel_log (ts, email, ip, pais, ciudad, navegador, accion, detalle, antes, despues) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(new Date().toISOString(), u.email, req.headers.get('CF-Connecting-IP') || '', cf.country || '', cf.city || '',
        String(req.headers.get('User-Agent') || '').slice(0, 200), accion, String(detalle || '').slice(0, 4000),
        antes == null ? null : JSON.stringify(antes).slice(0, 20000), despues == null ? null : JSON.stringify(despues).slice(0, 20000)).run();
  }
  async function avisar(env, req, u, texto) {
    const ip = req.headers.get('CF-Connecting-IP') || '?', pais = (req.cf && req.cf.country) || '';
    await sendTelegram(env, `👤 <b>Panel PF</b> · ${esc(u.nombre)} (${esc(u.email)})\n${texto}\n<i>IP ${esc(ip)}${pais ? ' · ' + esc(pais) : ''}</i>`, {},
      String(env.SALUD_CHAT_ID || '').trim() || null).catch(e => console.error('panel aviso', e));
  }

  async function handle(req, env, url) {
    const email = await emailDe(req, env);
    if (!email) return new Response('No autorizado. Entrá con tu mail desde el link del panel.', { status: 401 });
    await tablas(env);
    const u = await usuario(env, email);
    if (!u) return new Response(`El mail ${email} no tiene acceso al panel. Pedile a Tobias que lo agregue.`, { status: 403 });
    const p = url.pathname, puede = k => u.permisos.includes(k);
    try {
      if (p === '/' || p === '/panel') return new Response(PAGINA, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      if (p === '/api/yo') return json({ email: u.email, nombre: u.nombre, dueno: u.dueno, permisos: u.permisos, catalogo: PERMISOS });

      // ---- Stock de ML en lote (src/stock_lote.js)
      if (p.startsWith('/api/stock/')) {
        if (!puede('ml_stock')) return json({ error: 'No tenés permiso para cambiar stock de Mercado Libre.' }, 403);
        if (req.method !== 'POST') return json({ error: 'usar POST' }, 405);
        if (p === '/api/stock/simular') { const b = await req.json().catch(() => ({})); return json(await stockLote.simular(env, b.lista)); }
        const lote = url.searchParams.get('lote') || '';
        const ir = p === '/api/stock/aplicar' ? ['pendiente', 'aplicada', 'despues'] : p === '/api/stock/deshacer' ? ['aplicada', 'deshecha', 'antes'] : null;
        if (!ir) return json({ error: 'no existe' }, 404);
        const antes = ((await env.DB.prepare('SELECT item, var FROM stock_lote WHERE lote = ? AND estado = ?').bind(lote, ir[0]).all()).results || []).map(x => x.item + '|' + x.var);
        const r = await stockLote.correr(env, lote, ...ir);
        const hechas = r.filas.filter(f => f.estado === ir[1] && antes.includes(f.item + '|' + f.var));
        if (hechas.length) {
          const accion = ir[1] === 'aplicada' ? 'stock_ml_aplicar' : 'stock_ml_deshacer';
          await registrar(env, req, u, accion, `Lote ${lote}: ${hechas.length} publicaciones o variantes`,
            hechas.map(f => ({ item: f.item, var: f.var, titulo: f.titulo, stock: ir[1] === 'aplicada' ? f.antes : f.despues })),
            hechas.map(f => ({ item: f.item, var: f.var, titulo: f.titulo, stock: ir[1] === 'aplicada' ? f.despues : f.antes })));
          await avisar(env, req, u, `${ir[1] === 'aplicada' ? '📦 Cambió el stock de' : '↩️ Deshizo el cambio de stock de'} ${hechas.length} publicaciones o variantes de ML:\n` +
            hechas.slice(0, 8).map(f => `• ${esc(String(f.titulo).slice(0, 60))}: ${ir[1] === 'aplicada' ? f.antes : f.despues} → <b>${ir[1] === 'aplicada' ? f.despues : f.antes}</b>`).join('\n') +
            (hechas.length > 8 ? `\n… y ${hechas.length - 8} más` : ''));
        }
        return json(r);
      }

      // ---- Solo el dueño: usuarios e historial
      if (p === '/api/usuarios' || p === '/api/log') {
        if (!u.dueno) return json({ error: 'Solo el dueño del panel.' }, 403);
        if (p === '/api/log') {
          const quien = url.searchParams.get('email') || '';
          const r = await env.DB.prepare(`SELECT * FROM panel_log ${quien ? 'WHERE email = ?' : ''} ORDER BY id DESC LIMIT 300`).bind(...(quien ? [quien] : [])).all();
          return json({ log: r.results || [] });
        }
        if (req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const em = String(b.email || '').trim().toLowerCase();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return json({ error: 'Mail no válido.' }, 400);
          const perms = (b.permisos || []).filter(k => PERMISOS[k]);
          const prev = await env.DB.prepare('SELECT * FROM panel_usuarios WHERE email = ?').bind(em).first();
          await env.DB.prepare('INSERT INTO panel_usuarios (email, nombre, permisos, activo, creado) VALUES (?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET nombre = excluded.nombre, permisos = excluded.permisos, activo = excluded.activo')
            .bind(em, String(b.nombre || '').slice(0, 60), JSON.stringify(perms), b.activo === false ? 0 : 1, new Date().toISOString()).run();
          await registrar(env, req, u, 'usuario', `${prev ? 'Cambió' : 'Agregó'} a ${em}`, prev ? { nombre: prev.nombre, permisos: JSON.parse(prev.permisos || '[]'), activo: !!prev.activo } : null, { nombre: b.nombre, permisos: perms, activo: b.activo !== false });
          return json({ ok: true });
        }
        const r = await env.DB.prepare('SELECT * FROM panel_usuarios ORDER BY creado').all();
        return json({ usuarios: (r.results || []).map(x => ({ ...x, permisos: JSON.parse(x.permisos || '[]') })), duenos: dueno(env) });
      }
      return json({ error: 'no existe' }, 404);
    } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }, 500); }
  }
  return { handle, emailDe };
}

const PAGINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Panel PF</title><style>
:root{--f:#f4f5f7;--c:#fff;--t:#1d1d1f;--g:#6b7280;--b:#e5e7eb;--a:#1a73e8}
*{box-sizing:border-box}body{margin:0;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;background:var(--f);color:var(--t)}
header{background:#1f2430;color:#fff;padding:12px 18px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header h1{margin:0;font-size:19px}nav{display:flex;gap:6px;flex-wrap:wrap}nav button{background:transparent;color:#cfd3dc;border:0;padding:7px 11px;border-radius:7px;cursor:pointer;font:inherit}
nav button.on{background:#3a4152;color:#fff}#yo{margin-left:auto;font-size:13px;color:#aab}
main{max-width:1000px;margin:18px auto;padding:0 16px}.card{background:var(--c);border:1px solid var(--b);border-radius:12px;padding:16px;margin-bottom:14px}
h2{font-size:17px;margin:0 0 10px}textarea,input,select{font:inherit;padding:8px;border:1px solid #cbd0d8;border-radius:7px;width:100%}textarea{height:150px;font-family:ui-monospace,Menlo,monospace;font-size:13px}
button.b{font:inherit;padding:9px 15px;border-radius:8px;border:1px solid #888;background:#fff;cursor:pointer;margin:8px 6px 0 0}button.p{background:var(--a);color:#fff;border-color:var(--a)}button:disabled{opacity:.45;cursor:default}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid var(--b);padding:6px;text-align:left;vertical-align:top}
.err{color:#c62828}.ok{color:#2e7d32}.g{color:var(--g);font-size:13px}.chip{display:inline-block;background:#eef2ff;border-radius:5px;padding:1px 6px;margin:1px;font-size:12px}
.sec{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}.sec div{border:1px solid var(--b);border-radius:10px;padding:12px;background:#fafbfc}.sec .no{opacity:.5}
label.ck{display:block;font-size:14px}label.ck input{width:auto;margin-right:6px}
</style></head><body>
<header><h1>Panel PF</h1><nav id="nav"></nav><span id="yo"></span></header><main id="m"></main>
<script>
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const api=(p,b)=>fetch(p,b===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
let yo=null,lote=null;const M=()=>document.getElementById('m');
async function ini(){yo=await api('/api/yo');document.getElementById('yo').textContent=yo.nombre+' · '+yo.email;
 const t=[['inicio','Inicio']];if(yo.permisos.includes('ml_stock'))t.push(['stock','Stock ML']);if(yo.dueno)t.push(['usuarios','Usuarios'],['historial','Historial']);
 document.getElementById('nav').innerHTML=t.map(x=>'<button data-t="'+x[0]+'" onclick="ir(this.dataset.t)">'+x[1]+'</button>').join('');ir('inicio')}
function ir(t){document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.t===t));({inicio,stock,usuarios,historial})[t]()}
function inicio(){M().innerHTML='<div class="card"><h2>Qué podés hacer</h2><div class="sec">'+Object.entries(yo.catalogo).filter(([k])=>yo.permisos.includes(k)).map(([k,v])=>'<div class="'+(v.listo?'':'no')+'"><b>'+esc(v.nombre)+'</b><br><span class="g">'+(v.listo?'Disponible':'Próximamente')+'</span></div>').join('')+'</div><p class="g">Todo lo que se cambia desde acá queda registrado con tu mail.</p></div>'}
function stock(){M().innerHTML='<div class="card"><h2>Stock de Mercado Libre en lote</h2><p class="g">Una línea por publicación o variante: <code>MLA123456;id_variante;stock</code>. Sin variantes: <code>MLA123456;;stock</code>. Primero se simula (no cambia nada), después se aplica, y se puede deshacer.</p><textarea id="l"></textarea><br><button class="b" onclick="sim()">1. Simular</button><button class="b p" id="ba" onclick="apl()" disabled>2. Aplicar</button><button class="b" id="bd" onclick="des()" disabled>Deshacer</button><p id="est"></p><div id="t"></div></div>'}
const tabla=f=>document.getElementById('t').innerHTML='<table><tr><th>Publicación</th><th>Antes</th><th>Después</th><th>Estado</th></tr>'+f.map(x=>'<tr><td>'+esc(x.titulo)+'<br><span class="g">'+esc(x.item)+(x.var?' v'+esc(x.var):'')+'</span></td><td>'+(x.antes??'')+'</td><td><b>'+x.despues+'</b></td><td class="'+(x.estado==='error'||x.detalle?'err':x.estado==='aplicada'?'ok':'')+'">'+esc(x.estado)+(x.detalle?' · '+esc(x.detalle):'')+'</td></tr>').join('')+'</table>';
const est=t=>document.getElementById('est').textContent=t;
async function sim(){est('Leyendo stock actual...');const r=await api('/api/stock/simular',{lista:document.getElementById('l').value});if(r.error){est(r.error);return}lote=r.lote;tabla(r.filas);const n=r.filas.filter(f=>f.estado==='pendiente').length;est('Simulado: '+n+' para cambiar. Revisá y tocá Aplicar.');document.getElementById('ba').disabled=!n}
async function correr(p){let r;do{r=await api(p+'?lote='+lote,{});if(r.error){est(r.error);return}tabla(r.filas)}while(r.hechas&&r.quedan)}
async function apl(){if(!confirm('¿Aplicar los cambios de stock en Mercado Libre?'))return;document.getElementById('ba').disabled=true;est('Aplicando...');await correr('/api/stock/aplicar');est('Listo.');document.getElementById('bd').disabled=false}
async function des(){if(!confirm('¿Volver al stock de antes?'))return;est('Volviendo atrás...');await correr('/api/stock/deshacer');est('Listo: volvió al stock de antes.')}
async function usuarios(){const r=await api('/api/usuarios');M().innerHTML='<div class="card"><h2>Personas con acceso</h2><table><tr><th>Nombre</th><th>Mail</th><th>Permisos</th><th></th></tr>'+r.usuarios.map(x=>'<tr><td>'+esc(x.nombre)+(x.activo?'':' <span class="err">(sin acceso)</span>')+'</td><td>'+esc(x.email)+'</td><td>'+x.permisos.map(k=>'<span class="chip">'+esc((yo.catalogo[k]||{}).nombre||k)+'</span>').join('')+'</td><td><button class="b" onclick=\\'editar('+JSON.stringify(x).replace(/'/g,"&#39;")+')\\'>Editar</button></td></tr>').join('')+'</table><p class="g">Dueños (ven todo): '+r.duenos.map(esc).join(', ')+'</p><button class="b p" onclick="editar({})">Agregar persona</button></div><div id="ed"></div>'}
function editar(x){document.getElementById('ed').innerHTML='<div class="card"><h2>'+(x.email?'Editar':'Agregar')+'</h2>Nombre<input id="en" value="'+esc(x.nombre||'')+'">Mail (el que usa para entrar)<input id="ee" value="'+esc(x.email||'')+'"'+(x.email?' readonly':'')+'><p><b>Puede:</b></p>'+Object.entries(yo.catalogo).map(([k,v])=>'<label class="ck"><input type="checkbox" value="'+k+'"'+((x.permisos||[]).includes(k)?' checked':'')+'>'+esc(v.nombre)+(v.listo?'':' <span class="g">(próximamente)</span>')+'</label>').join('')+'<label class="ck"><input type="checkbox" id="ea"'+(x.activo===0?'':' checked')+'>Tiene acceso</label><button class="b p" onclick="guardar()">Guardar</button></div>'}
async function guardar(){const r=await api('/api/usuarios',{nombre:document.getElementById('en').value,email:document.getElementById('ee').value,permisos:[...document.querySelectorAll('#ed input[value]:checked')].map(i=>i.value),activo:document.getElementById('ea').checked});if(r.error)alert(r.error);else usuarios()}
async function historial(){const r=await api('/api/log');M().innerHTML='<div class="card"><h2>Historial de cambios</h2><table><tr><th>Cuándo</th><th>Quién</th><th>Desde</th><th>Qué</th></tr>'+r.log.map(x=>'<tr><td>'+new Date(x.ts).toLocaleString('es-AR')+'</td><td>'+esc(x.email)+'</td><td>IP '+esc(x.ip)+'<br><span class="g">'+esc([x.ciudad,x.pais].filter(Boolean).join(', '))+'<br>'+esc(String(x.navegador).slice(0,70))+'</span></td><td><b>'+esc(x.accion)+'</b><br>'+esc(x.detalle)+'</td></tr>').join('')+'</table></div>'}
ini();
</script></body></html>`;
