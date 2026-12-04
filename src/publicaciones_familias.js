// publicaciones_familias.js: trae la familia de cada publicación de ML (modelo User Products). SOLO LECTURA.
// Pedido de Tobias el 6/11/2026: saber qué MLA son variantes de una misma publicación madre.
//
// Páginas (con ?key=):
//   /publicaciones/familias               -> página con botón Seguir (avanza solo tanda por tanda) y Descargar CSV
//   /publicaciones/familias/paso[&nuevo=1] -> una tanda (máx. ~45 pedidos a ML, el plan gratis corta en 50)
//   /publicaciones/familias/datos         -> todas las filas juntadas (para el CSV)
//
// Fases (avance guardado en KV):
//   1. buscar: GET /users/{seller}/items/search?search_type=scan&status=active|paused&limit=100 (scroll_id)
//   2. items:  GET /items?ids=...(20)&attributes=id,title,status,price,family_name,user_product_id,catalog_listing,variations
//   3. up:     GET /user-products/{id} -> family_id (una vez por user_product_id distinto)

const KV_KEY = 'familias_estado';
const PRESUPUESTO = 45;
const ESTADOS = ['active', 'paused'];

export function makePublicacionesFamilias(d) {
  const { mlGet } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 200);
  const nuevo = () => ({ fase: 'buscar', iEstado: 0, scroll: null, ids: [], i: 0, filas: [], ups: [], iUp: 0, fam: {}, errores: [], inicio: Date.now() });
  const leer = async env => { try { return JSON.parse((await env.KV.get(KV_KEY)) || 'null'); } catch { return null; } };
  const guardar = (env, st) => env.KV.put(KV_KEY, JSON.stringify(st));
  const pausa = ms => new Promise(z => setTimeout(z, ms));

  async function paso(env, forzar) {
    let st = await leer(env);
    if (forzar || !st) st = nuevo();
    let pedidos = 0;
    try {
      // 1. Lista de ids (activas y pausadas)
      while (st.fase === 'buscar' && pedidos < PRESUPUESTO) {
        const estado = ESTADOS[st.iEstado];
        const s = await mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?search_type=scan&status=${estado}&limit=100${st.scroll ? '&scroll_id=' + encodeURIComponent(st.scroll) : ''}`);
        pedidos++;
        const r = s.results || [];
        st.ids.push(...r);
        if (r.length && s.scroll_id) st.scroll = s.scroll_id;
        else { st.scroll = null; st.iEstado++; if (st.iEstado >= ESTADOS.length) { st.ids = [...new Set(st.ids)]; st.fase = 'items'; } }
      }
      // 2. Datos de cada publicación, de a 20
      while (st.fase === 'items' && pedidos < PRESUPUESTO) {
        if (st.i >= st.ids.length) {
          st.ups = [...new Set(st.filas.map(f => f.user_product_id).filter(Boolean))];
          st.fase = st.ups.length ? 'up' : 'listo';
          break;
        }
        const lote = st.ids.slice(st.i, st.i + 20);
        if (pedidos) await pausa(300);
        const r = await mlGet(env, `/items?ids=${lote.join(',')}&attributes=id,title,status,price,family_name,user_product_id,catalog_listing,variations`);
        pedidos++;
        const vistos = new Set();
        for (const x of r || []) {
          const b = x.body || {};
          if (!b.id) continue;
          vistos.add(b.id);
          st.filas.push({ item_id: b.id, titulo: b.title || '', estado: b.status || '', precio: b.price ?? '', family_name: b.family_name || '',
            user_product_id: b.user_product_id || '', catalog_listing: b.catalog_listing ? 'sí' : 'no', cant_variaciones: (b.variations || []).length });
        }
        for (const id of lote) if (!vistos.has(id)) st.errores.push(`${id}: ML no devolvió datos`);
        st.i += 20;
      }
      // 3. family_id de cada user_product_id
      while (st.fase === 'up' && pedidos < PRESUPUESTO) {
        if (st.iUp >= st.ups.length) { st.fase = 'listo'; break; }
        const up = st.ups[st.iUp];
        if (pedidos) await pausa(200);
        try { const u = await mlGet(env, `/user-products/${up}`); st.fam[up] = u.family_id ?? ''; }
        catch (e) {
          if (/ML (403|429)/.test(String(e.message))) throw e;
          st.fam[up] = ''; st.errores.push(`${up}: ${txt(e)}`);
        }
        pedidos++; st.iUp++;
      }
    } catch (e) {
      // ML corta con 403/429 si se le pide mucho seguido: se guarda por dónde va y se sigue en la próxima tanda.
      await guardar(env, st);
      if (/ML (403|429)/.test(String(e.message || e))) return { ...vista(st), espera: true, nota: 'ML pidió frenar un momento: sigue sola en unos segundos.' };
      return { ...vista(st), error: txt(e) };
    }
    await guardar(env, st);
    return vista(st);
  }

  const vista = st => ({
    fase: st.fase,
    ids: st.ids.length,
    publicaciones_leidas: st.filas.length,
    user_products: st.ups.length,
    familias_leidas: st.iUp,
    falta: st.fase === 'buscar' ? 'juntando la lista de publicaciones' :
      st.fase === 'items' ? `${Math.max(st.ids.length - st.i, 0)} publicaciones por leer` :
      st.fase === 'up' ? `${st.ups.length - st.iUp} familias por leer` : 'nada',
    errores: st.errores.length,
  });

  async function datos(env) {
    const st = await leer(env);
    if (!st) return { filas: [], errores: [] };
    return { fase: st.fase, filas: st.filas.map(f => ({ ...f, family_id: st.fam[f.user_product_id] ?? '' })), errores: st.errores.slice(0, 200) };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Familias de publicaciones</title><style>body{font:15px system-ui;margin:16px;max-width:820px}button{font:inherit;padding:8px 14px;margin:6px 8px 6px 0}pre{background:#f4f4f4;padding:8px;white-space:pre-wrap}</style>
<h2>Familias de publicaciones (solo lectura)</h2>
<p>Trae todas las publicaciones activas y pausadas con su user_product_id y family_id, para ver qué MLA son variantes de una misma publicación madre. No cambia nada en Mercado Libre.</p>
<button onclick="seguir(false)">Seguir</button><button onclick="if(confirm('¿Empezar de cero?'))seguir(true)">Empezar de cero</button><button id="b" disabled onclick="bajar()">Descargar CSV</button>
<pre id="m">Tocá Seguir. Avanza solo, tanda por tanda, hasta terminar.</pre>
<script>const key=${JSON.stringify(key || '')};let corriendo=false;
async function seguir(nuevo){if(corriendo)return;corriendo=true;const m=document.getElementById('m');
for(let i=0;i<500;i++){let d;try{const r=await fetch('/publicaciones/familias/paso?key='+encodeURIComponent(key)+(nuevo&&i===0?'&nuevo=1':''));d=await r.json();}catch(e){m.textContent='Error: '+e;break}
m.textContent=JSON.stringify(d,null,2);if(d.error)break;if(d.fase==='listo'){document.getElementById('b').disabled=false;m.textContent+='\\n\\nListo. Ya podés descargar el CSV.';break}
await new Promise(z=>setTimeout(z,d.espera?15000:500));}corriendo=false;}
async function bajar(){const r=await fetch('/publicaciones/familias/datos?key='+encodeURIComponent(key));const d=await r.json();
const C=['item_id','titulo','estado','precio','family_name','user_product_id','family_id','catalog_listing','cant_variaciones'];
const q=v=>{v=String(v??'');return /[",;\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
const csv='\\ufeff'+C.join(',')+'\\n'+d.filas.map(f=>C.map(c=>q(f[c])).join(',')).join('\\n');
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='familias_publicaciones.csv';a.click();}
fetch('/publicaciones/familias/datos?key='+encodeURIComponent(key)).then(r=>r.json()).then(d=>{if(d.fase==='listo')document.getElementById('b').disabled=false});</script>`;
  }
  return { paso, datos, page };
}
