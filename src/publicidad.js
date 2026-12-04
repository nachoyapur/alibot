// publicidad.js: saca de la publicidad de Mercado Ads (Product Ads) una lista fija de publicaciones.
// Pedido de Tobias el 16/10/2026. No toca nada más: ni campañas, ni presupuestos, ni otras publicaciones.
// "Sacar" = pausar el anuncio de esa publicación (status paused). Se puede volver a activar desde Mercado Ads.
//
// Páginas (con ?key=):
//   /publicidad/sacar          -> página con dos botones: "Ver cómo están" (solo lee) y "Sacarlas de la publicidad"
//   /publicidad/parte?modo=ver|sacar&desde=N -> hace un tramo (lo usa la página)
//
// API: GET  /advertising/product_ads/items/{item}  (api-version: 2) -> status y campaign_id. Documentado por ML.
//      PUT  /advertising/product_ads/items/{item}  (api-version: 2) body {"status":"paused"}. Sin probar contra ML real.

export const LISTA = [
  ['MLA1137064586', 'Plato Redondo Pastel Surtido 18cm Fiesta Descartable X20'],
  ['MLA1999702498', 'Set Cubiertos Plástico Descartables 30 Piezas Negro Planeta Fiesta'],
  ['MLA2387058538', 'Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Simil Fibras Naturales'],
  ['MLA1753501233', 'Lampara Bola Papel Guirnalda China X18 Un Colores'],
  ['MLA2035892851', 'Servilletas Premium Fiestas Eventos Metalizada X20un Dorado'],
  ['MLA1383716253', 'Pack Set Combo Plato Vaso Kraft Ecologico Kit Cumple X20 Un'],
  ['MLA2765831778', 'Eventos Manteles Individuales Fiesta X 100u Portaservilleta Enamorados De La Vida'],
  ['MLA1144986429', 'Cubiertos Set Dorado Premium Descartables Fiesta Eventos'],
  ['MLA1854206355', 'Combo Kit Eventos Plato + Vaso + Plato Postre P/ 10 Personas'],
  ['MLA3860744770', 'Servilletas Premium Fiestas Eventos Metalizada X20un Liberty Negra Borde Dorado'],
  ['MLA1519037311', 'Servilletas Simil Tela Alila Blanca X40un + Regalo Gratis'],
  ['MLA3433938986', 'Guirnalda Abanico Roseta Colores Decoracion Eventos Kit X6u Color Negro'],
  ['MLA1474866971', 'Set 36 Cubiertos, Cuchillo, Tenedor Y Cuchara Con Glitter Color Rojo'],
  ['MLA3388481358', 'Servilletas Premium Fiestas Eventos Metalizada X20un'],
  ['MLA3566234820', 'Plato De Sitio Cuadrado Sueños De Verano Portaservilleta 20u La Vida Es Bella'],
  ['MLA1917252165', 'Platos De Sitio + Porta Servilletas X100 Un Eventos Fiesta'],
  ['MLA3388442674', 'Servilletas Premium Fiestas Eventos Metalizada X20un'],
  ['MLA1965884066', 'Planeta Fiesta Plato Mantel Individual'],
  ['MLA1971355728', 'Planeta Fiesta Plato Mantel Individual'],
  ['MLA1141806529', 'Oferta Platos De Sitio Papel Porta Servilletas X 20u'],
  ['MLA1758179293', 'Kit Mesa Descartable Plato - Vaso Cumpleaños Disney Oficial'],
  ['MLA2076788141', 'Servilleta Premium Kraft Alila Texturada 1/8 40x40 50un Kraft'],
  ['MLA3844711532', 'Combo Kit Vaso Plato Descartable Color Cumpleaños Fiesta X30 Color Verde Lisa'],
  ['MLA3519109192', 'Plato Redondo Confetti 18cm Fiestas Descartable X20un Color Negro'],
  ['MLA3558743640', 'Kit Combo Evento Plato Vaso Plato Postre Cubierto Servilleta'],
  ['MLA3566234822', 'Plato De Sitio Cuadrado Sueños De Verano Portaservilleta 20u Flores De Ensueño'],
  ['MLA1699402912', 'Plato De Sitio + Porta Servilleta Mantel Individual Eventos'],
];

const TRAMO = 15; // hasta 30 pedidos por tramo (leer + pausar), debajo del límite de 50 del plan gratis

export function makePublicidad(d) {
  const { adsFetch } = d; // adsFetch(env, method, path, body) -> { ok, status, data }

  async function leer(env, item) {
    const r = await adsFetch(env, 'GET', `/advertising/product_ads/items/${item}`);
    if (r.status === 404) return { estado: 'sin anuncio' };
    if (!r.ok) return { error: `ML ${r.status}: ${msg(r.data)}` };
    return { estado: r.data.status || '?', campana: r.data.campaign_id || null };
  }

  async function parte(env, modo, desde) {
    const filas = [];
    const tramo = LISTA.slice(desde, desde + TRAMO);
    for (const [item, titulo] of tramo) {
      const f = { item, titulo };
      const antes = await leer(env, item);
      Object.assign(f, { antes: antes.estado || null, campana: antes.campana ?? null });
      if (antes.error) f.error = antes.error;
      else if (modo === 'sacar') {
        if (antes.estado === 'active') {
          const r = await adsFetch(env, 'PUT', `/advertising/product_ads/items/${item}`, { status: 'paused' });
          if (r.ok) f.despues = r.data?.status || 'paused';
          else f.error = `No la pude pausar. ML ${r.status}: ${msg(r.data)}`;
        } else f.despues = antes.estado; // ya estaba pausada o sin anuncio: no se toca
      }
      filas.push(f);
    }
    const sig = desde + TRAMO;
    return { modo, filas, siguiente: sig < LISTA.length ? sig : null, total: LISTA.length };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sacar publicidad</title>
<style>body{font:15px system-ui;margin:16px;max-width:900px}button{font:inherit;padding:8px 14px;margin:4px 8px 12px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px}.err{color:#b00}.ok{color:#070}</style>
<h2>Sacar de la publicidad (${LISTA.length} publicaciones)</h2>
<p>Primero tocá <b>Ver cómo están</b> (solo lee). Después <b>Sacarlas de la publicidad</b>: pausa el anuncio de cada una que esté activa. No toca campañas ni otras publicaciones.</p>
<button onclick="correr('ver')">Ver cómo están</button>
<button onclick="if(confirm('¿Pausar el anuncio de estas ${LISTA.length} publicaciones?'))correr('sacar')">Sacarlas de la publicidad</button>
<div id="msg"></div>
<table><thead><tr><th>Publicación</th><th>Título</th><th>Estado antes</th><th>Campaña</th><th>Después</th><th>Error</th></tr></thead><tbody id="t"></tbody></table>
<script>
const key=${JSON.stringify(key || '')};
async function correr(modo){
  document.getElementById('t').innerHTML='';const m=document.getElementById('msg');let desde=0,errores=0,pausadas=0;
  while(desde!==null){
    m.textContent='Trabajando... '+desde;
    const r=await fetch('/publicidad/parte?key='+encodeURIComponent(key)+'&modo='+modo+'&desde='+desde);
    if(!r.ok){m.textContent='Error: '+await r.text();return}
    const d=await r.json();
    for(const f of d.filas){
      if(f.error)errores++; if(modo==='sacar'&&f.antes==='active'&&!f.error)pausadas++;
      const tr=document.createElement('tr');
      tr.innerHTML='<td>'+f.item+'</td><td>'+f.titulo+'</td><td>'+(f.antes||'')+'</td><td>'+(f.campana||'')+'</td><td class="ok">'+(f.despues||'')+'</td><td class="err">'+(f.error||'')+'</td>';
      document.getElementById('t').appendChild(tr);
    }
    desde=d.siguiente;
  }
  m.textContent='Listo.'+(modo==='sacar'?' Pausadas ahora: '+pausadas+'.':'')+' Con error: '+errores+'.';
}
</script>`;
  }

  return { parte, page, LISTA };
}

function msg(d) {
  if (!d) return '';
  const c = (d.cause || []).map(x => x.message || x.code).filter(Boolean).join('; ');
  return `${d.message || d.error || JSON.stringify(d).slice(0, 200)}${c ? ' (' + c + ')' : ''}`;
}
