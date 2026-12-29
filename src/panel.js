// panel.js: "Panel PF", acceso para otras personas del trabajo a algunas funciones del bot (pedido de Tobias, 9/12/2026).
// - Vive en su propio dominio (PANEL_HOST). En ese dominio no responde nada más del bot.
// - Cada persona entra con su mail por Cloudflare Access: el bot verifica la firma del login (ACCESS_TEAM, ACCESS_AUD)
//   y no usa claves. Sin login válido no se abre nada.
// - Cada persona tiene permisos (tabla D1 panel_usuarios). El dueño (PANEL_DUENO) lo ve todo y maneja usuarios e historial.
// - Todo cambio queda registrado (tabla D1 panel_log) con mail, IP, país, navegador, antes y después,
//   y los cambios avisan en el grupo HQ BOT (SALUD_CHAT_ID).

// Herramientas del panel. Las que tienen "pagina" reusan las páginas que ya existen en el bot: el panel las abre
// en su dominio, les pone la clave por dentro (el usuario nunca la ve) y deja pasar SOLO las rutas de "rutas".
// clave: 'hermano' usa HERMANO_KEY (ya limitada a estas páginas); 'admin' usa ADMIN_KEY.
import { ICONO_HEAD } from './icono.js';

export const PERMISOS = {
  ml_stock: { grupo: 'ml', nombre: 'Cambios de stock ML', desc: 'Cambiar el stock de muchas publicaciones o variantes de una vez, con simular y deshacer.', listo: true, propio: 'stock' },
  ml_precios: { grupo: 'ml', nombre: 'Precios ML con promos', desc: 'Sacar promos, cambiar el precio de lista y chequear (lista "MLA;precio de lista;precio final").', listo: true, pagina: '/promos/flujo', rutas: ['/promos/flujo'], clave: 'hermano' },
  ml_promos_reglas: { grupo: 'ml', nombre: 'Reglas nuevas de descuento', desc: 'Pasa lo ya cargado en la promo propia y en las campañas de precio libre a 5% (15–18% platos de sitio), 499/999 y sin escalones de ML.', listo: true, pagina: '/promos/reprecio', rutas: ['/promos/reprecio', '/promos/reprecio/paso'], clave: 'hermano' },
  ml_promos_correr: { grupo: 'ml', nombre: 'Cargar promos ahora', desc: 'Larga ya la carga diaria de promos (la misma de las 7 de la mañana). Sirve si se creó una promo nueva.', listo: true, pagina: '/promos/correr', rutas: ['/promos/correr', '/promos/paso'], clave: 'hermano' },
  ml_publicaciones: { grupo: 'ml', nombre: 'Pausar, activar y tipo de publicación', desc: 'Pausar, activar, pasar a Clásica o Premium, sacar cuotas.', listo: true, pagina: '/publicaciones/acciones', rutas: ['/publicaciones/acciones'], clave: 'hermano' },
  ml_duplicar: { grupo: 'ml', nombre: 'Duplicar publicaciones ML', desc: 'Crear una publicación nueva copiando otra, con una variante y sus fotos.', listo: true, pagina: '/publicaciones/nueva', rutas: ['/publicaciones/nueva'], clave: 'hermano' },
  ml_variantes: { grupo: 'ml', nombre: 'Agregar variantes con fotos', desc: 'Sumar variantes a publicaciones copiando las fotos de otra.', listo: true, pagina: '/publicaciones/variantes', rutas: ['/publicaciones/variantes'], clave: 'hermano' },
  ml_exportar: { grupo: 'ml', nombre: 'Exportar publicaciones (solo ver)', desc: 'Descargar todas las publicaciones con sus datos. No cambia nada.', listo: true, pagina: '/publicaciones/exportar', rutas: ['/publicaciones/exportar'], clave: 'hermano' },
  ml_borrar_var: { grupo: 'ml', nombre: 'Borrar variantes', desc: 'Eliminar variantes de publicaciones (lista "MLA;id_variante"), con revisión antes. No se puede deshacer.', listo: true, pagina: '/x/ml-borrar-var', extra: 'mlBorrar' },
  ml_principal: { grupo: 'ml', nombre: 'Variante principal', desc: 'Elegir qué variante queda primera (la que se ve al entrar), en muchas publicaciones a la vez (lista "MLA;id_variante").', listo: true, pagina: '/x/ml-principal', extra: 'mlPrincipal' },
  ml_sku: { grupo: 'ml', nombre: 'Códigos de variantes', desc: 'Cargar el código (SKU) a variantes de ML (lista "MLA;id_variante;codigo").', listo: true, pagina: '/x/ml-sku', extra: 'mlSku' },
  sync_simular: { grupo: 'ml', nombre: 'Sincronización ML ↔ TN (simular)', desc: 'Muestra qué stock quedaría en cada publicación de los grupos cargados (hoy: platos de sitio). No cambia nada.', listo: true, pagina: '/sync/simular', rutas: ['/sync/simular', '/sync/parte'], clave: 'admin' },
  ml_imagenes: { grupo: 'ml', nombre: 'Fotos ML', desc: 'Una publicación: ver, ordenar y subir fotos. Muchas publicaciones: una foto a cada una. Por diseño: subís la carpeta y cada foto va a las variantes con ese diseño.', listo: true, pagina: '/x/ml-fotos', extras: ['/x/ml-fotos-lote', '/x/ml-fotos-diseno'], extra: 'mlFotos' },
  tn_stock: { grupo: 'tn', nombre: 'Stock', desc: 'Buscar productos y cambiar el stock de cada variante.', listo: true, pagina: '/x/tn/stock', extra: 'tienda' },
  tn_precio: { grupo: 'tn', nombre: 'Precios', desc: 'Buscar productos y cambiar precio y precio promocional de cada variante.', listo: true, pagina: '/x/tn/precios', extra: 'tienda' },
  tn_nombre: { grupo: 'tn', nombre: 'Títulos', desc: 'Buscar productos y cambiarles el título (la URL no cambia).', listo: true, pagina: '/x/tn/titulos', extra: 'tienda' },
  tn_fotos: { grupo: 'tn', nombre: 'Fotos', desc: 'Un producto: ver, ordenar, borrar y subir fotos. Muchos productos: una foto a cada uno. Por diseño: subís la carpeta y cada foto va a los productos con ese diseño.', listo: true, pagina: '/x/tn/fotos', extra: 'tnFotos' },
  tnm_stock: { grupo: 'tnm', nombre: 'Stock', desc: 'Buscar productos y cambiar el stock de cada variante.', listo: true, pagina: '/x/tnm/stock', extra: 'tienda' },
  tnm_precio: { grupo: 'tnm', nombre: 'Precios', desc: 'Buscar productos y cambiar precio y precio promocional de cada variante.', listo: true, pagina: '/x/tnm/precios', extra: 'tienda' },
  tnm_nombre: { grupo: 'tnm', nombre: 'Títulos', desc: 'Buscar productos y cambiarles el título (la URL no cambia).', listo: true, pagina: '/x/tnm/titulos', extra: 'tienda' },
  tnm_fotos: { grupo: 'tnm', nombre: 'Fotos', desc: 'Un producto: ver, ordenar, borrar y subir fotos. Muchos productos: una foto a cada uno. Por diseño: subís la carpeta y cada foto va a los productos con ese diseño.', listo: true, pagina: '/x/tnm/fotos', extra: 'tnFotos' },
};
// Ruidito al terminar una acción (pedido de Tobias, 10/12/2026). Se agrega a todas las páginas de herramientas:
// mira los textos nuevos que aparecen y suena "ding" si dicen que terminó bien, o un tono grave si hubo error.
const RUIDITO = `<script>(()=>{let ctx,ult=0;const tono=(fs,d)=>{try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();let t=ctx.currentTime;
for(const f of fs){const o=ctx.createOscillator(),g=ctx.createGain();o.type='sine';o.frequency.value=f;g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.25,t+.02);
g.gain.exponentialRampToValueAtTime(.0001,t+d);o.connect(g).connect(ctx.destination);o.start(t);o.stop(t+d);t+=d*.6}}catch(e){}};
const ok=/(^|\\s)(Listo|Guardad[oa]s?|Orden guardado|Borrada|Subidas|Aplicad[oa]|Publicada|✓)/i,mal=/(^|\\s)(Error|con error|no válid|No encontré|No tenés permiso)/i;
addEventListener('pointerdown',()=>{try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();ctx.resume()}catch(e){}},{once:true});
new MutationObserver(ms=>{let txt='';for(const m of ms){for(const n of m.addedNodes)txt+=' '+(n.textContent||'');if(m.type==='characterData')txt+=' '+m.target.textContent}
const ahora=Date.now();if(ahora-ult<1500||!txt.trim())return;if(/Guardando|Subiendo|Buscando|Cargando|Leyendo|Trabajando|Aplicando|Borrando/i.test(txt)&&!ok.test(txt))return;
if(mal.test(txt)){ult=ahora;tono([330,220],.28)}else if(ok.test(txt)){ult=ahora;tono([880,1320],.22)}}).observe(document.documentElement,{childList:true,subtree:true,characterData:true})})()</script>`;
const conRuidito = s => String(s).includes('</body>') ? String(s).replace(/<\/body>(?![\s\S]*<\/body>)/, RUIDITO + '</body>') : String(s);
const enRuta = (p, r) => p === r || p.startsWith(r + '/');

const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function makePanel({ stockLote, sendTelegram, extra }) {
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
    // Pedido de Tobias (10/12/2026): todos los que tienen acceso usan todas las herramientas, también las nuevas.
    return u ? { email, nombre: u.nombre || email, permisos: Object.keys(PERMISOS), dueno: false } : null;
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

  async function handle(req, env, url, interno) {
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
      // ---- Herramientas nuevas del panel (src/panel_extra.js)
      const nueva = Object.entries(PERMISOS).find(([, v]) => v.extra && [v.pagina, ...(v.extras || [])].some(r => enRuta(p, r)));
      if (nueva) {
        const [k, v] = nueva;
        if (!puede(k)) return new Response('No tenés permiso para esta herramienta.', { status: 403 });
        const log = async (accion, detalle, antes, despues, aviso) => {
          await registrar(env, req, u, accion, detalle, antes, despues);
          if (aviso) await avisar(env, req, u, `🛠 <b>${esc(v.nombre)}</b>\n${aviso}`);
        };
        const rx = await extra[v.extra](req, env, url, log);
        if (!/text\/html/.test(rx.headers.get('content-type') || '')) return rx;
        return new Response(conRuidito(await rx.text()), { status: rx.status, headers: rx.headers });
      }

      // ---- Páginas existentes del bot, a través del panel
      const herr = Object.entries(PERMISOS).find(([, v]) => v.rutas && v.rutas.some(r => enRuta(p, r)));
      if (herr) {
        const [k, v] = herr;
        if (!puede(k)) return new Response('No tenés permiso para esta herramienta.', { status: 403 });
        const clave = v.clave === 'admin' ? env.ADMIN_KEY : env.HERMANO_KEY;
        if (!clave) return new Response('Falta configurar la clave interna del panel.', { status: 500 });
        const iu = new URL(url.toString()); iu.hostname = 'interno.panel'; iu.searchParams.set('key', clave);
        const cuerpo = ['GET', 'HEAD'].includes(req.method) ? null : await req.arrayBuffer();
        const h = new Headers();
        for (const n of ['content-type', 'accept', 'user-agent']) if (req.headers.get(n)) h.set(n, req.headers.get(n));
        const r = await interno(new Request(iu.toString(), { method: req.method, headers: h, body: cuerpo }));
        const tipo = r.headers.get('content-type') || '';
        let out = r.body, txt = null;
        if (/text|json|javascript|csv/.test(tipo)) { txt = (await r.text()).split(clave).join(''); out = /html/.test(tipo) ? conRuidito(txt) : txt; }
        if (cuerpo) {
          const sin = s => String(s || '').split(clave).join('');
          iu.searchParams.delete('key');
          const prev = await env.DB.prepare('SELECT COUNT(*) n FROM panel_log WHERE email = ? AND accion = ? AND ts > ?').bind(u.email, k, new Date(Date.now() - 15 * 60e3).toISOString()).first();
          await registrar(env, req, u, k, `${req.method} ${iu.pathname}${iu.search} → ${r.status}`, (/multipart/i.test(req.headers.get('content-type') || '') ? '[archivo subido]' : sin(new TextDecoder().decode(cuerpo)).slice(0, 20000)), sin(txt).slice(0, 20000));
          if (!prev || !prev.n) await avisar(env, req, u, `🛠 Está usando <b>${esc(v.nombre)}</b> (${esc(iu.pathname)}).\nEl detalle de cada cambio queda en el historial del panel.`);
        }
        const rh = new Headers({ 'Content-Type': tipo || 'text/plain', 'Cache-Control': 'no-store' });
        if (r.headers.get('content-disposition')) rh.set('Content-Disposition', r.headers.get('content-disposition'));
        return new Response(out, { status: r.status, headers: rh });
      }
      return json({ error: 'no existe' }, 404);
    } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }, 500); }
  }
  return { handle, emailDe };
}

const PAGINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${ICONO_HEAD}<title>Panel PF</title><style>
:root{--f:#f4f5f7;--c:#fff;--t:#1d1d1f;--g:#6b7280;--b:#e5e7eb;--a:#1a73e8}
*{box-sizing:border-box}body{margin:0;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;background:var(--f);color:var(--t)}
header{background:linear-gradient(100deg,#1b1a35,#4b4b85);color:#fff;padding:12px 18px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header h1{margin:0;font-size:19px}nav{display:flex;gap:6px;flex-wrap:wrap}nav button{background:transparent;color:#cfd3dc;border:0;padding:7px 11px;border-radius:7px;cursor:pointer;font:inherit}
nav button.on{background:rgba(255,255,255,.16);color:#fff}#yo{margin-left:auto;font-size:13px;color:#c9c8f0}
main{max-width:1000px;margin:18px auto;padding:0 16px}.card{background:var(--c);border:1px solid var(--b);border-radius:12px;padding:16px;margin-bottom:14px}
h2{font-size:17px;margin:0 0 10px}textarea,input,select{font:inherit;padding:8px;border:1px solid #cbd0d8;border-radius:7px;width:100%}textarea{height:150px;font-family:ui-monospace,Menlo,monospace;font-size:13px}
button.b{font:inherit;padding:9px 15px;border-radius:8px;border:1px solid #888;background:#fff;cursor:pointer;margin:8px 6px 0 0}button.p{background:var(--a);color:#fff;border-color:var(--a)}button:disabled{opacity:.45;cursor:default}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid var(--b);padding:6px;text-align:left;vertical-align:top}
.err{color:#c62828}.ok{color:#2e7d32}.g{color:var(--g);font-size:13px}.chip{display:inline-block;background:#eef2ff;border-radius:5px;padding:1px 6px;margin:1px;font-size:12px}
.sec{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}.sec div{border:1px solid var(--b);border-radius:10px;padding:12px;background:#fafbfc}.sec .no{opacity:.5}.sec .t{cursor:pointer}.sec .t:hover{border-color:var(--a);background:#f3f7ff}
body.full main{max-width:none;margin:0;padding:0}.barra{display:flex;gap:12px;align-items:center;padding:6px 14px;background:#fff;border-bottom:1px solid var(--b)}.barra .b{margin:0}.barra a{margin-left:auto;font-size:13px;color:var(--a)}
iframe{border:0;width:100%;height:calc(100vh - 106px);background:#fff}.sello{height:22px;opacity:.85;margin-left:4px}.sello{cursor:pointer}#bism{position:fixed;inset:0;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center;z-index:99}#bism div{background:linear-gradient(135deg,#1b1a35,#4b4b85);color:#fff;border-radius:16px;padding:26px 30px;text-align:center;max-width:420px;margin:16px;box-shadow:0 10px 40px rgba(0,0,0,.4)}#bism b{display:block;font-size:20px;margin-bottom:10px;letter-spacing:.3px}#bism span{color:#cfd3dc;font-size:15px}
label.ck{display:block;font-size:14px}label.ck input{width:auto;margin-right:6px}
</style></head><body>
<header><h1>Panel PF</h1><img class="sello" title="Bismillah" onclick="bismillah()" alt="" src="data:image/png;base64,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"><nav id="nav"></nav><span id="yo"></span></header><main id="m"></main>
<script>
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const api=(p,b)=>fetch(p,b===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
let yo=null,lote=null;const M=()=>document.getElementById('m');
async function ini(){yo=await api('/api/yo');/* 29/12/2026: Tobias pidió sacar el nombre y el mail de la barra */
 const G=[['ml','Mercado Libre'],['tn','Tiendanube minorista'],['tnm','Tiendanube mayorista']];const t=G.filter(g=>Object.entries(yo.catalogo).some(([k,v])=>v.grupo===g[0]&&yo.permisos.includes(k)));if(yo.dueno)t.push(['usuarios','Usuarios'],['historial','Historial']);
 document.getElementById('nav').innerHTML=t.map(x=>'<button data-t="'+x[0]+'" onclick="ir(this.dataset.t)">'+x[1]+'</button>').join('');ir(t.length?t[0][0]:'nada')}
function ir(t){document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.t===t));document.body.classList.remove('full');if(['ml','tn','tnm'].includes(t)){grupo=t;inicio()}else if(t==='nada')M().innerHTML='<div class="card">Todavía no tenés herramientas habilitadas.</div>';else({stock,usuarios,historial})[t]()}let grupo='ml';
function abrir(k){const v=yo.catalogo[k];if(v.propio==='stock'){stock();return}document.body.classList.add('full');M().innerHTML='<div class="barra"><button class="b" onclick="ir(\\''+v.grupo+'\\')">‹ Volver</button><b>'+esc(v.nombre)+'</b><a href="'+v.pagina+'" target="_blank">Abrir en otra pestaña ↗</a></div><iframe src="'+v.pagina+'"></iframe>'}
function inicio(){const L=Object.entries(yo.catalogo).filter(([k,v])=>v.grupo===grupo&&yo.permisos.includes(k));M().innerHTML='<div class="card"><h2>'+({ml:'Mercado Libre',tn:'Tiendanube minorista',tnm:'Tiendanube mayorista'})[grupo]+'</h2><div class="sec">'+L.map(([k,v])=>v.listo?'<div class="t" onclick="abrir(\\''+k+'\\')"><b>'+esc(v.nombre)+'</b><br><span class="g">'+esc(v.desc)+'</span></div>':'<div class="no"><b>'+esc(v.nombre)+'</b><br><span class="g">Próximamente</span></div>').join('')+'</div><p class="g">Todo lo que se cambia desde acá queda registrado con tu mail y tu IP.</p></div>'}
function stock(){M().innerHTML='<div class="card"><h2>Stock de Mercado Libre en lote</h2><p class="g">Una línea por publicación o variante: <code>MLA123456;id_variante;stock</code>. Sin variantes: <code>MLA123456;;stock</code>. Primero se simula (no cambia nada), después se aplica, y se puede deshacer.</p><textarea id="l"></textarea><br><button class="b" onclick="sim()">1. Simular</button><button class="b p" id="ba" onclick="apl()" disabled>2. Aplicar</button><button class="b" id="bd" onclick="des()" disabled>Deshacer</button><p id="est"></p><div id="t"></div></div>'}
const tabla=f=>document.getElementById('t').innerHTML='<table><tr><th>Publicación</th><th>Antes</th><th>Después</th><th>Estado</th></tr>'+f.map(x=>'<tr><td>'+esc(x.titulo)+'<br><span class="g">'+esc(x.item)+(x.var?' v'+esc(x.var):'')+'</span></td><td>'+(x.antes??'')+'</td><td><b>'+x.despues+'</b></td><td class="'+(x.estado==='error'||x.detalle?'err':x.estado==='aplicada'?'ok':'')+'">'+esc(x.estado)+(x.detalle?' · '+esc(x.detalle):'')+'</td></tr>').join('')+'</table>';
const est=t=>document.getElementById('est').textContent=t;
async function sim(){est('Leyendo stock actual...');const r=await api('/api/stock/simular',{lista:document.getElementById('l').value});if(r.error){est(r.error);return}lote=r.lote;tabla(r.filas);const n=r.filas.filter(f=>f.estado==='pendiente').length;est('Simulado: '+n+' para cambiar. Revisá y tocá Aplicar.');document.getElementById('ba').disabled=!n}
async function correr(p){let r;do{r=await api(p+'?lote='+lote,{});if(r.error){est(r.error);return}tabla(r.filas)}while(r.hechas&&r.quedan)}
async function apl(){if(!confirm('¿Aplicar los cambios de stock en Mercado Libre?'))return;document.getElementById('ba').disabled=true;est('Aplicando...');await correr('/api/stock/aplicar');est('Listo.');document.getElementById('bd').disabled=false}
async function des(){if(!confirm('¿Volver al stock de antes?'))return;est('Volviendo atrás...');await correr('/api/stock/deshacer');est('Listo: volvió al stock de antes.')}
async function usuarios(){const r=await api('/api/usuarios');M().innerHTML='<div class="card"><h2>Personas con acceso</h2><table><tr><th>Nombre</th><th>Mail</th><th>Permisos</th><th></th></tr>'+r.usuarios.map(x=>'<tr><td>'+esc(x.nombre)+(x.activo?'':' <span class="err">(sin acceso)</span>')+'</td><td>'+esc(x.email)+'</td><td>Todas</td><td><button class="b" onclick=\\'editar('+JSON.stringify(x).replace(/'/g,"&#39;")+')\\'>Editar</button></td></tr>').join('')+'</table><p class="g">Dueños (ven todo): '+r.duenos.map(esc).join(', ')+'</p><button class="b p" onclick="editar({})">Agregar persona</button></div><div id="ed"></div>'}
function editar(x){document.getElementById('ed').innerHTML='<div class="card"><h2>'+(x.email?'Editar':'Agregar')+'</h2>Nombre<input id="en" value="'+esc(x.nombre||'')+'">Mail (el que usa para entrar)<input id="ee" value="'+esc(x.email||'')+'"'+(x.email?' readonly':'')+'><p class="g">Puede usar todas las herramientas del panel.</p><label class="ck"><input type="checkbox" id="ea"'+(x.activo===0?'':' checked')+'>Tiene acceso</label><button class="b p" onclick="guardar()">Guardar</button></div>'}
async function guardar(){const r=await api('/api/usuarios',{nombre:document.getElementById('en').value,email:document.getElementById('ee').value,permisos:Object.keys(yo.catalogo),activo:document.getElementById('ea').checked});if(r.error)alert(r.error);else usuarios()}
async function historial(){const r=await api('/api/log');M().innerHTML='<div class="card"><h2>Historial de cambios</h2><table><tr><th>Cuándo</th><th>Quién</th><th>Desde</th><th>Qué</th></tr>'+r.log.map(x=>'<tr><td>'+new Date(x.ts).toLocaleString('es-AR')+'</td><td>'+esc(x.email)+'</td><td>IP '+esc(x.ip)+'<br><span class="g">'+esc([x.ciudad,x.pais].filter(Boolean).join(', '))+'<br>'+esc(String(x.navegador).slice(0,70))+'</span></td><td><b>'+esc((yo.catalogo[x.accion]||{}).nombre||x.accion)+'</b><br>'+esc(x.detalle)+'</td></tr>').join('')+'</table></div>'}
ini();
</script><script>// Audio elegido por Tobias (10/12/2026): recitación de Al-Fatiha "001Fatiha.ogg", Wikimedia Commons, CC0 (dominio público),
// recortada a la basmala (4,65 s a 7,6 s; antes de eso dice el A'udhu billah). https://commons.wikimedia.org/wiki/File:001Fatiha.ogg
let bismAu=null,bismTm=null;
function bismillah(){const im=document.getElementById('bismimg'),se=document.querySelector('.sello');if(im&&se)im.src=se.src;document.getElementById('bism').style.display='flex';
try{if(bismAu)bismAu.pause();clearTimeout(bismTm);const a=new Audio('https://upload.wikimedia.org/wikipedia/commons/transcoded/8/85/001Fatiha.ogg/001Fatiha.ogg.mp3');bismAu=a;
a.addEventListener('loadedmetadata',()=>{a.currentTime=4.65;a.play().catch(voz);bismTm=setTimeout(()=>a.pause(),2950)},{once:true});a.addEventListener('error',voz,{once:true});a.load()}catch(e){voz()}}
function voz(){try{const s=speechSynthesis;s.cancel();const vs=s.getVoices(),ar=vs.find(v=>/^ar/i.test(v.lang));const u=new SpeechSynthesisUtterance(ar?'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ':'Bismillah ir Rahman ir Rahim');if(ar){u.voice=ar;u.lang=ar.lang}u.rate=.8;u.pitch=.8;s.speak(u)}catch(e){}}</script><div id="bism" onclick="this.style.display='none'"><div><img id="bismimg" alt="" style="height:72px;max-width:260px;display:block;margin:0 auto 16px;opacity:.95"><b>Bismillah Hir Rahman Nir Raheem</b><span>En el nombre de Dios, el más Clemente, el más Misericordioso</span></div></div>${RUIDITO}</body></html>`;
