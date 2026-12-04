// publicidad_metricas.js: SOLO LECTURA. Trae gasto, ingresos, ventas y clics de cada anuncio de Mercado Ads
// (Product Ads) para dos ventanas de fechas y arma un CSV para descargar. No cambia nada en Mercado Ads.
// Pedido de Tobias el 30/10/2026.
//
// Páginas (con ?key=):
//   /publicidad/metricas                 -> página: elegís fechas, toca "Traer datos", baja el CSV
//   /publicidad/metricas/parte?desde=&hasta=&offset=N  -> una página de resultados (la usa la página)
//   /publicidad/metricas/prueba          -> muestra la respuesta cruda de ML (para revisar si algo falla)
//
// API ML (api-version 2):
//   GET /advertising/advertisers?product_id=PADS  (api-version 1) -> advertiser_id
//   GET /marketplace/advertising/MLA/advertisers/{id}/product_ads/ads?limit=&offset=&date_from=&date_to=&metrics=...
//   (si da 404 prueba las otras rutas de RUTAS)
// Sin probar contra ML real todavía.

const METRICS = 'clicks,prints,cost,acos,roas,units_quantity,total_amount,direct_amount,indirect_amount';
const LIMIT = 50;
const RUTAS = [
  adv => `/advertising/MLA/advertisers/${adv}/product_ads/ads/search`,
  adv => `/marketplace/advertising/MLA/advertisers/${adv}/product_ads/ads/search`,
  adv => `/advertising/advertisers/${adv}/product_ads/ads/search`,
  adv => `/marketplace/advertising/MLA/advertisers/${adv}/product_ads/ads`,
  adv => `/advertising/advertisers/${adv}/product_ads/items`,
];
// Solo para /prueba: otras rutas para ver cuál existe (campañas y un anuncio suelto).
const RUTAS_EXTRA = [
  adv => `/advertising/MLA/advertisers/${adv}/product_ads/campaigns/search`,
  adv => `/marketplace/advertising/MLA/advertisers/${adv}/product_ads/campaigns`,
  adv => `/advertising/advertisers/${adv}/product_ads/campaigns`,
  adv => `/advertising/product_ads/items/MLA910982252`,
  adv => `/marketplace/advertising/MLA/product_ads/ads/MLA910982252`,
];

export function makePublicidadMetricas(d) {
  const { adsFetch } = d; // adsFetch(env, method, path, body, apiVersion?)

  async function advertiserId(env) {
    if (env.ADS_ADVERTISER_ID) return env.ADS_ADVERTISER_ID;
    const r = await adsFetch(env, 'GET', '/advertising/advertisers?product_id=PADS', null, '1');
    if (!r.ok) throw new Error(`No pude leer el anunciante. ML ${r.status}: ${msg(r.data)}`);
    const list = r.data?.advertisers || r.data?.results || (Array.isArray(r.data) ? r.data : []);
    const a = list.find(x => (x.site_id || 'MLA') === 'MLA') || list[0];
    if (!a) throw new Error('ML no devolvió ningún anunciante: ' + JSON.stringify(r.data).slice(0, 300));
    return a.advertiser_id || a.id;
  }

  // Rutas posibles según la documentación de ML; se usa la primera que no dé 404.
  async function adsGet(env, adv, q) {
    let r;
    for (const ruta of RUTAS) {
      r = await adsFetch(env, 'GET', `${ruta(adv)}?${q}`);
      r.ruta = ruta(adv);
      if (r.status !== 404) return r;
    }
    return r;
  }

  async function parte(env, desde, hasta, offset) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde || '') || !/^\d{4}-\d{2}-\d{2}$/.test(hasta || '')) throw new Error('Fechas inválidas (AAAA-MM-DD)');
    const adv = await advertiserId(env);
    const q = `limit=${LIMIT}&offset=${offset}&date_from=${desde}&date_to=${hasta}&metrics=${METRICS}`;
    const r = await adsGet(env, adv, q);
    if (!r.ok) throw new Error(`ML ${r.status} (${r.ruta}): ${msg(r.data)}`);
    const res = r.data?.results || [];
    const filas = res.map(a => {
      const m = a.metrics || a;
      return {
        item: a.item_id || a.id, titulo: a.title || '', estado: a.status || '', campana: a.campaign_id || '', grupo: a.ad_group_id || '',
        costo: num(m.cost), ingresos: num(m.total_amount), ventas: num(m.units_quantity),
        clics: num(m.clicks), impresiones: num(m.prints),
      };
    });
    const total = r.data?.paging?.total ?? null;
    const sig = offset + LIMIT;
    return { filas, total, siguiente: (total != null ? sig < total : res.length === LIMIT) ? sig : null };
  }

  async function prueba(env) {
    const out = {};
    const a = await adsFetch(env, 'GET', '/advertising/advertisers?product_id=PADS', null, '1');
    out.anunciantes = { status: a.status, data: limpiar(a.data) };
    try {
      const adv = await advertiserId(env);
      const hoy = new Date().toISOString().slice(0, 10);
      out.advertiser_id = adv;
      out.anuncios = [];
      for (const ruta of [...RUTAS, ...RUTAS_EXTRA]) {
        const r = await adsFetch(env, 'GET', ruta(adv) + `?limit=2&offset=0&date_from=${hoy}&date_to=${hoy}&metrics=${METRICS}`);
        out.anuncios.push({ ruta: ruta(adv), status: r.status, data: r.ok ? JSON.stringify(r.data).slice(0, 600) : limpiar(r.data) });
      }
    } catch (e) { out.error = String(e.message || e); }
    return out;
  }

  function page(key) {
    const hoy = new Date(Date.now() - 3 * 3600e3);
    const f = n => new Date(hoy.getTime() - n * 864e5).toISOString().slice(0, 10);
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Métricas de publicidad</title>
<style>body{font:15px system-ui;margin:16px;max-width:900px}button,input{font:inherit;padding:6px 10px;margin:4px 6px 10px 0}.err{color:#b00}</style>
<h2>Métricas de publicidad (solo lectura)</h2>
<p>Trae gasto, ingresos, ventas y clics de cada anuncio para dos ventanas de fechas y arma un CSV. No cambia nada en Mercado Ads.</p>
<div>Ventana 1: <input id="d1" type="date" value="${f(7)}"> a <input id="h1" type="date" value="${f(1)}"></div>
<div>Ventana 2: <input id="d2" type="date" value="${f(14)}"> a <input id="h2" type="date" value="${f(1)}"></div>
<button onclick="correr()">Traer datos</button> <button id="bajar" disabled onclick="bajar()">Descargar CSV</button>
<div id="msg"></div>
<script>
const key=${JSON.stringify(key || '')};let csv='';
async function ventana(desde,hasta,et){
  const m=document.getElementById('msg');const out={};let off=0;
  while(off!==null){
    m.textContent='Trayendo '+et+'... '+off;
    const r=await fetch('/publicidad/metricas/parte?key='+encodeURIComponent(key)+'&desde='+desde+'&hasta='+hasta+'&offset='+off);
    const d=await r.json();
    if(!r.ok||d.error){throw new Error(d.error||r.status)}
    for(const f of d.filas)out[f.item]=f;
    off=d.siguiente;
  }
  return out;
}
async function correr(){
  const m=document.getElementById('msg');
  try{
    const v={d1:d1.value,h1:h1.value,d2:d2.value,h2:h2.value};
    const a=await ventana(v.d1,v.h1,'ventana 1');const b=await ventana(v.d2,v.h2,'ventana 2');
    const ids=[...new Set([...Object.keys(a),...Object.keys(b)])];
    const q=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
    const cols=['costo','ingresos','ventas','clics','impresiones'];
    const rows=[['item','titulo','estado','campana','grupo',...cols.map(c=>c+'_v1'),...cols.map(c=>c+'_v2')].join(',')];
    for(const id of ids){const x=a[id]||{},y=b[id]||{},z=b[id]||a[id];
      rows.push([q(id),q(z.titulo),q(z.estado),q(z.campana),q(z.grupo),...cols.map(c=>x[c]??0),...cols.map(c=>y[c]??0)].join(','));}
    csv='\\ufeffventana1,'+v.d1+','+v.h1+',ventana2,'+v.d2+','+v.h2+'\\n'+rows.join('\\n');
    document.getElementById('bajar').disabled=false;
    m.textContent='Listo: '+ids.length+' anuncios. Tocá "Descargar CSV".';
  }catch(e){m.innerHTML='<span class="err">Error: '+e.message+'</span> (abrí /publicidad/metricas/prueba?key=... y pasale el resultado a Claude)'}
}
function bajar(){const b=new Blob([csv],{type:'text/csv'});const u=URL.createObjectURL(b);const l=document.createElement('a');l.href=u;l.download='metricas_publicidad.csv';l.click()}
</script>`;
  }

  return { parte, prueba, page };
}

function num(x) { const n = Number(x); return Number.isFinite(n) ? n : 0; }
function msg(d) {
  if (!d) return '';
  const c = (d.cause || []).map(x => x.message || x.code).filter(Boolean).join('; ');
  return `${d.message || d.error || JSON.stringify(d).slice(0, 200)}${c ? ' (' + c + ')' : ''}`;
}

// Saca tokens de los mensajes de error de ML antes de mostrarlos.
function limpiar(d) {
  return JSON.parse(JSON.stringify(d ?? null).replace(/access_token=[^&"\\]+/g, 'access_token=OCULTO'));
}
