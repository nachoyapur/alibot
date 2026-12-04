// publicidad_pausar.js: pausa los anuncios de Mercado Ads de una lista fija (pedido de Tobias el 30/10/2026).
// Son 12 publicaciones madre con ACOS alto o sin ventas en 2 semanas (análisis del 30/10). Se pausan todos los
// anuncios activos de cada grupo. No toca campañas, presupuestos ni otras publicaciones. Se reactivan desde Mercado Ads.
//
// Páginas (con ?key=):
//   /publicidad/pausar            -> página con "Ver cómo están" (solo lee) y "Pausarlas"
//   /publicidad/pausar/parte?modo=ver|pausar&desde=N
//
// API (api-version 2): GET/PUT /marketplace/advertising/MLA/product_ads/ad_groups/{id}  body {"status":"paused"}
// GET probado (30/10). PUT por ítem da 503; PUT por grupo da 401 'User does not have permission to write' hasta
// que la app tenga permiso de escritura en publicidad y se vuelva a autorizar (/auth/start).

// Pausa por grupo de anuncio (ad group = publicación madre). [ad_group_id, publicación de ejemplo, título]
export const LISTA = [
  ["2641578133", "MLA1758274671", "Kit Mesa Descartables + Deco Cumpleaños Tematicas Disney Multicolor Pl"],
  ["1709042071", "MLA2609368268", "Velas Golden Chic + Portavela X6un Colores Cumpletaños"],
  ["2435495833", "MLA3388442674", "Servilletas Premium Fiestas Eventos Metalizada X20un Plateado"],
  ["120523424", "MLA886798617", "Platos De Sitio + Portaservilleta X20 Un Oferta"],
  ["670792621", "MLA3556504160", "Plato Polipapel Kraft Ecologico X20 Kraft"],
  ["2868601551", "MLA3967184292", "Set Individual + Posa Vaso + Servilletas Tissue 1/6 X20un Con Serville"],
  ["110233522", "MLA1443441205", "Kit Mesa Descartable + Decoracion Cumpleaños Disney Original"],
  ["1250761353", "MLA1518987775", "Pack Servilletas Premium Alila Kraft X100un + Regalo Gratis"],
  ["1708812865", "MLA2608813080", "Velas Chic Glitter X10un Varios Colores Cumpleaños Fiestas"],
  ["2272331766", "MLA3434079442", "Lampara Bola Papel Guirnalda China X18 Un Colores 18 Crema"],
  ["2787347504", "MLA4130795244", "Pack Platos De Sitio 100u + Portaservilletas 100u De Papel Redondo Til"],
  ["1709102655", "MLA1595000855", "Velas Shiny Glitter Varios Colores X10un Cumpleaños Fiestas"]

];

const TRAMO = 6;
const rutaGrupo = id => `/marketplace/advertising/MLA/product_ads/ad_groups/${id}`;
const ruta = item => `/marketplace/advertising/MLA/product_ads/ads/${item}`;

export function makePublicidadPausar(d) {
  const { adsFetch } = d;

  async function leer(env, item) {
    const r = await adsFetch(env, 'GET', ruta(item));
    if (r.status === 404) return { estado: 'sin anuncio' };
    if (!r.ok) return { error: `ML ${r.status}: ${msg(r.data)}` };
    return { estado: r.data?.status || '?', campana: r.data?.campaign_id || null };
  }

  async function leerGrupo(env, id) {
    const r = await adsFetch(env, 'GET', rutaGrupo(id));
    if (r.status === 404) return { estado: 'sin anuncio' };
    if (!r.ok) return { error: `ML ${r.status}: ${msg(r.data)}` };
    return { estado: String(r.data?.status || '?').toLowerCase(), campana: r.data?.campaign_id || null };
  }

  async function parte(env, modo, desde) {
    const filas = [];
    for (const [grupo, item, titulo] of LISTA.slice(desde, desde + TRAMO)) {
      const f = { item: item + ' (grupo ' + grupo + ')', titulo };
      const a = await leerGrupo(env, grupo);
      Object.assign(f, { antes: a.estado || null, campana: a.campana ?? null });
      if (a.error) f.error = a.error;
      else if (modo === 'pausar') {
        if (a.estado === 'active') {
          const r = await adsFetch(env, 'PUT', rutaGrupo(grupo), { status: 'paused' });
          if (r.ok) f.despues = String(r.data?.status || 'paused').toLowerCase();
          else f.error = `No la pude pausar. ML ${r.status}: ${msg(r.data) || r.text}`;
        } else f.despues = a.estado;
      }
      filas.push(f);
    }
    const sig = desde + TRAMO;
    return { modo, filas, siguiente: sig < LISTA.length ? sig : null, total: LISTA.length };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pausar anuncios</title>
<style>body{font:15px system-ui;margin:16px;max-width:950px}button{font:inherit;padding:8px 14px;margin:4px 8px 12px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px}.err{color:#b00}.ok{color:#070}</style>
<h2>Pausar anuncios (${LISTA.length} publicaciones madre)</h2>
<p>Primero <b>Ver cómo están</b> (solo lee). Después <b>Pausarlas</b>: pausa cada anuncio que esté activo. No toca campañas.</p>
<button onclick="correr('ver')">Ver cómo están</button>
<button onclick="if(confirm('¿Pausar ${LISTA.length} publicaciones?'))correr('pausar')">Pausarlas</button>
<div id="msg"></div>
<table><thead><tr><th>Publicación</th><th>Título</th><th>Antes</th><th>Después</th><th>Error</th></tr></thead><tbody id="t"></tbody></table>
<script>
const key=${JSON.stringify(key || '')};
async function correr(modo){
  document.getElementById('t').innerHTML='';const m=document.getElementById('msg');let desde=0,err=0,ok=0;
  while(desde!==null){
    m.textContent='Trabajando... '+desde;
    const r=await fetch('/publicidad/pausar/parte?key='+encodeURIComponent(key)+'&modo='+modo+'&desde='+desde);
    if(!r.ok){m.textContent='Error: '+await r.text();return}
    const d=await r.json();
    for(const f of d.filas){ if(f.error)err++; if(modo==='pausar'&&f.antes==='active'&&!f.error)ok++;
      const tr=document.createElement('tr');
      tr.innerHTML='<td>'+f.item+'</td><td>'+f.titulo+'</td><td>'+(f.antes||'')+'</td><td class="ok">'+(f.despues||'')+'</td><td class="err">'+(f.error||'')+'</td>';
      document.getElementById('t').appendChild(tr);}
    desde=d.siguiente;
  }
  m.textContent='Listo.'+(modo==='pausar'?' Pausados ahora: '+ok+'.':'')+' Con error: '+err+'.';
}
</script>`;
  }
  // Prueba de formas de pausar UN anuncio (por defecto Velas Golden Chic, que igual va a pausarse).
  // Se detiene en la primera que funcione, así no repite el cambio.
  async function prueba(env, item) {
    const adv = 17876;
    const antes = await leer(env, item);
    const out = { item, antes, intentos: [] };
    if (antes.estado !== 'active') { out.nota = 'El anuncio no está activo; no se prueba nada.'; return out; }
    const B = { status: 'paused' };
    // Ronda 2 (30/10): por ítem da 503 vacío. Probamos por grupo de anuncio (ad group), que es lo que usa el panel de ML.
    const g = await adsFetch(env, 'GET', `/marketplace/advertising/MLA/product_ads/ads/${item}`);
    const gid = g.data?.ad_group_id;
    out.ad_group_id = gid;
    const formas = [
      ['GET', `/marketplace/advertising/MLA/product_ads/ad_groups/${gid}`, null, '2'],
      ['GET', `/advertising/MLA/advertisers/${adv}/product_ads/ad_groups/search?limit=1`, null, '2'],
      ['PUT', `/marketplace/advertising/MLA/product_ads/ad_groups/${gid}`, B, '2'],
      ['PUT', `/advertising/MLA/product_ads/ad_groups/${gid}`, B, '2'],
      ['PUT', `/advertising/MLA/advertisers/${adv}/product_ads/ad_groups/${gid}`, B, '2'],
      ['PUT', `/marketplace/advertising/MLA/advertisers/${adv}/product_ads/ad_groups/${gid}`, B, '2'],
      ['PUT', `/advertising/MLA/advertisers/${adv}/product_ads/ads`, { ads: [{ item_id: item, status: 'paused' }] }, '2'],
      ['PATCH', `/marketplace/advertising/MLA/product_ads/ads/${item}`, B, '2'],
    ];
    for (const [m, ruta, body, ver] of formas) {
      const r = await adsFetch(env, m, ruta, body, ver);
      out.intentos.push({ metodo: m, ruta, body, version: ver, status: r.status, respuesta: limpio(r.text) });
      if (r.ok && m !== 'GET') { out.funciono = m + ' ' + ruta + ' (api-version ' + ver + ')'; break; }
    }
    out.despues = await leer(env, item);
    return out;
  }

  return { parte, page, prueba };
}

function msg(d) {
  if (!d) return '';
  const s = `${d.message || d.error || JSON.stringify(d).slice(0, 200)}`;
  return s.replace(/access_token=[^&"\\\s]+/g, 'access_token=OCULTO').slice(0, 300);
}

function limpio(t) { return String(t || '').replace(/access_token=[^&"\\\s]+/g, 'access_token=OCULTO').slice(0, 400); }
