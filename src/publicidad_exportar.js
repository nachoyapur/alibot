// publicidad_exportar.js: exportación SOLO LECTURA de Mercado Ads (Product Ads, MLA, advertiser 17876).
// Pedido de Tobias el 10/11/2026. No modifica nada: solo GET.
//
// Página (con ?key=): /publicidad/exportar  -> botón Seguir (avanza solo por tandas) y "Descargar CSV" (campanas.csv y anuncios.csv, separador ;)
//   /publicidad/exportar/paso[&nuevo=1]   -> una tanda (máx. ~45 pedidos; el plan gratis corta en 50)
//   /publicidad/exportar/datos            -> lo juntado
//
// Fases (avance en KV "ads_export"):
//   1. campanas: GET /advertising/MLA/advertisers/17876/product_ads/campaigns/search?limit=50&offset=  (api-version 2)
//   2. anuncios: GET /advertising/MLA/advertisers/17876/product_ads/ads/search?limit=50&offset=&date_from=&date_to=&metrics=  (14 días hasta ayer)
//   3. items:    GET /items?ids=(20)&attributes=id,status,catalog_listing,user_product_id
//   4. familias: family_id de cada user_product_id: primero lo que juntó /publicaciones/familias (KV), si falta GET /user-products/{id}

const ADV = 17876;
const KV_KEY = 'ads_export';
const PRESUPUESTO = 45;
const LIMIT = 50;
const METRICS = 'clicks,prints,cost,total_amount,units_quantity';
// Pasadas (Tobias, 10/11/2026: todos los anuncios, en cualquier estado, y la campaña 301168945 que no aparecía).
// Si ML no acepta un filtro, se anota y se sigue con la próxima pasada. Los repetidos se descartan.
const EXTRA_CAMP = '301168945';
const PASADAS_CAMP = ['', '&filters[status]=paused', '&filters[status]=idle', `&filters[campaign_id]=${EXTRA_CAMP}`];
const PASADAS_ADS = ['', '&filters[status]=paused', '&filters[status]=idle', '&filters[status]=hold', `&filters[campaign_id]=${EXTRA_CAMP}`];
const diaAR = (n = 0) => new Date(Date.now() - 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const r2 = x => Math.round(x * 100) / 100;

export function makePublicidadExportar(d) {
  const { adsFetch, mlGet } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300);
  const leer = async env => { try { return JSON.parse((await env.KV.get(KV_KEY)) || 'null'); } catch { return null; } };
  const guardar = (env, st) => env.KV.put(KV_KEY, JSON.stringify(st));
  const pausa = ms => new Promise(z => setTimeout(z, ms));
  const nuevo = () => ({ fase: 'campanas', pasada: 0, offset: 0, notas: [], desde: diaAR(-14), hasta: diaAR(-1), camps: [], ads: [], iItem: 0, items: {}, ups: [], iUp: 0, fam: null, errores: [], inicio: Date.now() });

  async function paso(env, forzar) {
    let st = await leer(env);
    if (forzar || !st) st = nuevo();
    // catalog_product_id (Tobias, 10/11/2026): si la exportación ya estaba terminada sin ese dato, se vuelven a leer solo las publicaciones.
    if (!st.conCatalogo) { st.conCatalogo = true; if (st.fase === 'listo' || st.fase === 'familias') { st.fase = 'items'; st.iItem = 0; st.itemIds = st.itemIds || [...new Set(st.ads.map(a => a.item_id).filter(Boolean))]; } }
    let n = 0;
    const ads = async path => { n++; const r = await adsFetch(env, 'GET', path); if (!r.ok) { const e = new Error(`ML ${r.status} en ${path.split('?')[0]}: ${r.text}`); e.status = r.status; throw e; } return r.data || {}; };
    try {
      while (st.fase === 'campanas' && n < PRESUPUESTO) {
        const extra = PASADAS_CAMP[st.pasada];
        let dta;
        try { dta = await ads(`/advertising/MLA/advertisers/${ADV}/product_ads/campaigns/search?limit=${LIMIT}&offset=${st.offset}${extra}`); }
        catch (e) { if (!extra || /\b(403|429)\b/.test(String(e.status))) throw e; st.notas.push(`campañas ${extra}: ${txt(e)}`); dta = { results: [] }; }
        const res = dta.results || [];
        const ya = new Set(st.camps.map(c => String(c.campaign_id)));
        for (const c of res) {
          if (ya.has(String(c.id))) continue;
          const b = c.budget;
          st.camps.push({ campaign_id: c.id, nombre: c.name ?? '', estado: c.status ?? '', presupuesto_diario: (b && typeof b === 'object') ? (b.amount ?? b.value ?? '') : (b ?? ''),
            estrategia: c.strategy ?? c.bidding_strategy ?? '', roas_target: c.roas_target ?? '', acos_target: c.acos_target ?? '', fecha_creacion: c.date_created ?? c.created_at ?? c.creation_date ?? '' });
        }
        st.offset += LIMIT;
        const total = dta.paging?.total;
        if (!res.length || res.length < LIMIT || (total != null && st.offset >= total)) {
          st.offset = 0; st.pasada++;
          if (st.pasada >= PASADAS_CAMP.length) { st.fase = 'anuncios'; st.pasada = 0; }
        }
      }
      while (st.fase === 'anuncios' && n < PRESUPUESTO) {
        const extra = PASADAS_ADS[st.pasada];
        let dta;
        try { dta = await ads(`/advertising/MLA/advertisers/${ADV}/product_ads/ads/search?limit=${LIMIT}&offset=${st.offset}&date_from=${st.desde}&date_to=${st.hasta}&metrics=${METRICS}${extra}`); }
        catch (e) { if (!extra || /\b(403|429)\b/.test(String(e.status))) throw e; st.notas.push(`anuncios ${extra}: ${txt(e)}`); dta = { results: [] }; }
        const res = dta.results || [];
        const ya = new Set(st.ads.map(a => String(a.item_id)));
        for (const a of res) {
          if (ya.has(String(a.item_id ?? a.id))) continue;
          const m = a.metrics || {};
          st.ads.push({ item_id: a.item_id ?? a.id ?? '', campaign_id: a.campaign_id ?? '', estado_anuncio: a.status ?? '', titulo: a.title ?? '',
            clics: Number(m.clicks) || 0, impresiones: Number(m.prints) || 0, inversion: r2(Number(m.cost) || 0), ingresos: r2(Number(m.total_amount) || 0) });
        }
        st.offset += LIMIT;
        const total = dta.paging?.total;
        if (!res.length || res.length < LIMIT || (total != null && st.offset >= total)) {
          st.offset = 0; st.pasada++;
          if (st.pasada >= PASADAS_ADS.length) { st.fase = 'items'; st.itemIds = [...new Set(st.ads.map(a => a.item_id).filter(Boolean))]; }
        }
      }
      while (st.fase === 'items' && n < PRESUPUESTO) {
        if (st.iItem >= st.itemIds.length) {
          // familias ya juntadas por /publicaciones/familias
          let fx = null; try { fx = JSON.parse((await env.KV.get('familias_estado')) || 'null'); } catch {}
          st.fam = (fx && fx.fam) ? { ...fx.fam } : {};
          st.ups = [...new Set(Object.values(st.items).map(i => i.up).filter(u => u && !(u in st.fam)))];
          st.fase = st.ups.length ? 'familias' : 'listo';
          break;
        }
        const lote = st.itemIds.slice(st.iItem, st.iItem + 20);
        if (n) await pausa(300);
        n++;
        const r = await mlGet(env, `/items?ids=${lote.join(',')}&attributes=id,status,catalog_listing,user_product_id,catalog_product_id,variations`);
        for (const x of r || []) {
          const b = x.body || {};
          if (!b.id) continue;
          const vars = (b.variations || []).map(v => ({ id: v.id, cp: v.catalog_product_id || '' }));
          st.items[b.id] = { est: b.status || '', cat: !!b.catalog_listing, up: b.user_product_id || '', cp: b.catalog_product_id || '', vars };
        }
        st.iItem += 20;
      }
      while (st.fase === 'familias' && n < PRESUPUESTO) {
        if (st.iUp >= st.ups.length) { st.fase = 'listo'; break; }
        const up = st.ups[st.iUp];
        if (n) await pausa(200);
        n++;
        try { const u = await mlGet(env, `/user-products/${up}`); st.fam[up] = u.family_id ?? ''; }
        catch (e) { if (/ML (403|429)/.test(String(e.message))) throw e; st.fam[up] = ''; st.errores.push(`${up}: ${txt(e)}`); }
        st.iUp++;
      }
    } catch (e) {
      await guardar(env, st);
      if (/\b(403|429)\b/.test(String(e.status || e.message))) return { ...vista(st), espera: true, nota: 'ML pidió frenar un momento: sigue sola en unos segundos.' };
      return { ...vista(st), error: txt(e) };
    }
    await guardar(env, st);
    return vista(st);
  }

  const vista = st => ({ fase: st.fase, campanas: st.camps.length, anuncios: st.ads.length,
    falta: st.fase === 'campanas' ? 'leyendo campañas' : st.fase === 'anuncios' ? `leyendo anuncios (van ${st.ads.length})` :
      st.fase === 'items' ? `${Math.max((st.itemIds || []).length - st.iItem, 0)} publicaciones por leer` :
      st.fase === 'familias' ? `${st.ups.length - st.iUp} familias por leer` : 'nada',
    periodo: `${st.desde} a ${st.hasta}`, errores: st.errores.length, notas: st.notas || [] });

  async function datos(env) {
    const st = await leer(env);
    if (!st) return { fase: null };
    const nom = Object.fromEntries(st.camps.map(c => [String(c.campaign_id), c.nombre]));
    const estTxt = s => s === 'active' ? 'activa' : s === 'paused' ? 'pausada' : s ? (s === 'closed' || s === 'inactive' ? 'inactiva' : s) : '';
    const anuncios = st.ads.map(a => {
      const it = st.items[a.item_id] || {};
      return { item_id: a.item_id, campaign_id: a.campaign_id, nombre_campana: nom[String(a.campaign_id)] ?? '', estado_anuncio: a.estado_anuncio, titulo: a.titulo,
        family_id: it.up && st.fam ? (st.fam[it.up] ?? '') : '', estado_publicacion: estTxt(it.est), es_catalogo: !it.est ? '' : (it.cat ? 'sí' : 'no'),
        clics_14d: a.clics, impresiones_14d: a.impresiones, inversion_14d: a.inversion, ingresos_14d: a.ingresos,
        acos_14d: a.ingresos > 0 ? r2(a.inversion / a.ingresos * 100) : '' };
    });
    // Una fila por variante si las variantes tienen catalog_product_id distintos; si no, una fila con el del item.
    const anunciosCatalogo = [];
    for (const a of anuncios) {
      const it = st.items[a.item_id] || {};
      const vars = it.vars || [];
      const distintos = new Set(vars.map(v => v.cp).filter(Boolean));
      if (distintos.size > 1) for (const v of vars) anunciosCatalogo.push({ ...a, catalog_product_id: v.cp, variation_id: v.id });
      else anunciosCatalogo.push({ ...a, catalog_product_id: it.cp || [...distintos][0] || '', variation_id: '' });
    }
    return { fase: st.fase, periodo: `${st.desde} a ${st.hasta}`, campanas: st.camps, anuncios, anunciosCatalogo, errores: st.errores.slice(0, 100), notas: st.notas || [] };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Exportar Mercado Ads</title><style>body{font:15px system-ui;margin:16px;max-width:820px}button{font:inherit;padding:8px 14px;margin:6px 8px 6px 0}pre{background:#f4f4f4;padding:8px;white-space:pre-wrap}</style>
<h2>Exportar Mercado Ads (solo lectura)</h2>
<p>Trae todas las campañas y todos los anuncios con métricas de los últimos 14 días, el estado de la publicación, si es catálogo y su family_id. No cambia nada.</p>
<button onclick="seguir(false)">Seguir</button><button onclick="if(confirm('¿Empezar de cero?'))seguir(true)">Empezar de cero</button><button id="b" disabled onclick="bajar('anuncios')">Descargar CSV (anuncios.csv)</button><button id="b2" disabled onclick="bajar('campanas')">Descargar campanas.csv</button><button id="b3" disabled onclick="bajar('catalogo')">Descargar CSV (anuncios_catalogo.csv)</button>
<pre id="m">Tocá Seguir. Avanza solo, tanda por tanda, hasta terminar.</pre>
<script>const key=${JSON.stringify(key || '')};const K='key='+encodeURIComponent(key);let corriendo=false;
async function seguir(nuevo){if(corriendo)return;corriendo=true;const m=document.getElementById('m');
for(let i=0;i<500;i++){let d;try{d=await (await fetch('/publicidad/exportar/paso?'+K+(nuevo&&i===0?'&nuevo=1':''))).json()}catch(e){m.textContent='Error: '+e;break}
m.textContent=JSON.stringify(d,null,2);if(d.error)break;if(d.fase==='listo'){document.getElementById('b').disabled=false;document.getElementById('b2').disabled=false;document.getElementById('b3').disabled=false;m.textContent+='\\n\\nListo. Ya podés descargar los CSV.';break}
await new Promise(z=>setTimeout(z,d.espera?15000:500));}corriendo=false;}
const q=v=>{v=String(v??'');return /[";\\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
const num=v=>typeof v==='number'?String(v).replace('.',','):v;
function csv(filas,cols){return '\\ufeff'+cols.join(';')+'\\n'+filas.map(f=>cols.map(c=>q(num(f[c]))).join(';')).join('\\n')}
function baja(nombre,txt){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'text/csv;charset=utf-8'}));a.download=nombre;document.body.appendChild(a);a.click();a.remove();}
async function bajar(cual){const d=await (await fetch('/publicidad/exportar/datos?'+K)).json();
if(cual==='catalogo')baja('anuncios_catalogo.csv',csv(d.anunciosCatalogo,['item_id','campaign_id','nombre_campana','estado_anuncio','titulo','family_id','estado_publicacion','es_catalogo','clics_14d','impresiones_14d','inversion_14d','ingresos_14d','acos_14d','catalog_product_id','variation_id']));
else if(cual==='campanas')baja('campanas.csv',csv(d.campanas,['campaign_id','nombre','estado','presupuesto_diario','estrategia','roas_target','acos_target','fecha_creacion']));
else baja('anuncios.csv',csv(d.anuncios,['item_id','campaign_id','nombre_campana','estado_anuncio','titulo','family_id','estado_publicacion','es_catalogo','clics_14d','impresiones_14d','inversion_14d','ingresos_14d','acos_14d']));}
fetch('/publicidad/exportar/datos?'+K).then(r=>r.json()).then(d=>{if(d.fase==='listo'){document.getElementById('b').disabled=false;document.getElementById('b2').disabled=false;document.getElementById('b3').disabled=false}});</script>`;
  }
  return { paso, datos, page };
}
