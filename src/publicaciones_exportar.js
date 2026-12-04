// publicaciones_exportar.js: exporta TODAS las publicaciones con todos sus datos. SOLO LECTURA.
// Pedido de Tobias el 4/11/2026: tener un único lugar de donde sacar cualquier dato de las publicaciones
// (tipo, cuotas, precio, stock, familia, catálogo, envío, SKU, atributos...) sin programar algo nuevo cada vez.
//
// Páginas (con ?key=):
//   /publicaciones/exportar          -> página: elegís estados, "Exportar", y bajás CSV (Excel) y JSON (todo)
//   /publicaciones/exportar/parte    -> un tramo de 100 publicaciones (lo usa la página)
//
// API ML: GET /users/{seller}/items/search?status=&search_type=scan&limit=100&scroll_id=
//         GET /items?ids=...(hasta 20)  -> el cuerpo completo de cada publicación

export function makePublicacionesExportar(d) {
  const { mlGet } = d;

  async function parte(env, estado, scroll) {
    const st = ['active', 'paused', 'closed', 'under_review', 'inactive'].includes(estado) ? estado : 'active';
    const s = await mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?status=${st}&search_type=scan&limit=100${scroll ? '&scroll_id=' + encodeURIComponent(scroll) : ''}`);
    const ids = s.results || [];
    const items = [];
    for (let i = 0; i < ids.length; i += 20) {
      const r = await mlGet(env, `/items?ids=${ids.slice(i, i + 20).join(',')}`);
      for (const x of r || []) {
        const b = x.body;
        if (!b || !b.id) continue;
        delete b.pictures; delete b.descriptions;   // pesan mucho y no sirven para analizar
        items.push(b);
      }
    }
    return { items, scroll: ids.length ? s.scroll_id : null, total: s.paging?.total ?? null };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Exportar publicaciones</title><style>body{font:15px system-ui;margin:16px;max-width:820px}button{font:inherit;padding:8px 14px;margin:6px 8px 6px 0}label{margin-right:14px}</style>
<h2>Exportar publicaciones (solo lectura)</h2>
<p>Baja todas las publicaciones con todos sus datos. El CSV se abre en Excel (una fila por publicación); el JSON trae absolutamente todo lo que devuelve Mercado Libre, para pasárselo a Claude.</p>
<div><label><input type="checkbox" id="e_active" checked> Activas</label><label><input type="checkbox" id="e_paused"> Pausadas</label><label><input type="checkbox" id="e_closed"> Finalizadas</label></div>
<button onclick="go()">Exportar</button><button id="b1" disabled onclick="bajar('csv')">Descargar CSV (Excel)</button><button id="b2" disabled onclick="bajar('json')">Descargar JSON (todo)</button><p id="m"></p>
<script>const key=${JSON.stringify(key || '')};let todas=[],csv='';
const val=(it,id)=>{const a=(it.attributes||[]).find(a=>a.id===id);return a?(a.value_name||''):''};
async function go(){const m=document.getElementById('m');todas=[];
for(const e of ['active','paused','closed']){if(!document.getElementById('e_'+e).checked)continue;let scroll='',v=0;
while(v++<60){m.textContent='Leyendo '+e+'... '+todas.length+' publicaciones';
const r=await fetch('/publicaciones/exportar/parte?key='+encodeURIComponent(key)+'&estado='+e+(scroll?'&scroll='+encodeURIComponent(scroll):''));
const d=await r.json();if(d.error){m.textContent='Error: '+d.error;return}
todas.push(...d.items);if(!d.scroll||!d.items.length)break;scroll=d.scroll;}}
const q=s=>'"'+String(s??'').replace(/"/g,'""').replace(/\\n/g,' ')+'"';
const H=['Publicación','Título','Estado','Tipo','Cuotas sin interés','Precio','Precio original','Stock','Vendidas','Publicación madre (familia)','User product','Catálogo','Producto de catálogo','Categoría','Dominio','Logística','Envío gratis','Condición','Salud','SKU','Código universal','Marca','Variaciones','Creada','Actualizada','Tags','Link','Atributos'];
const rows=[H.join(';')];
for(const it of todas){const sh=it.shipping||{};
rows.push([q(it.id),q(it.title),q(it.status),it.listing_type_id==='gold_pro'?'Premium':it.listing_type_id==='gold_special'?'Clásica':q(it.listing_type_id),it.listing_type_id==='gold_pro'?'Sí':'No',
Math.round(it.price||0),Math.round(it.original_price||0)||'',it.available_quantity??'',it.sold_quantity??'',q(it.family_name),q(it.user_product_id),it.catalog_listing?'Sí':'No',q(it.catalog_product_id),q(it.category_id),q(it.domain_id),
q(sh.logistic_type),sh.free_shipping?'Sí':'No',q(it.condition),it.health??'',q(val(it,'SELLER_SKU')||it.seller_custom_field),q(val(it,'GTIN')),q(val(it,'BRAND')),(it.variations||[]).length,
q((it.date_created||'').slice(0,10)),q((it.last_updated||'').slice(0,10)),q((it.tags||[]).join(' ')),q(it.permalink),
q((it.attributes||[]).filter(a=>a.value_name).map(a=>a.name+': '+a.value_name).join(' | '))].join(';'));}
csv='\\ufeff'+rows.join('\\n');document.getElementById('b1').disabled=false;document.getElementById('b2').disabled=false;
const prem=todas.filter(x=>x.listing_type_id==='gold_pro').length;
m.textContent='Listo: '+todas.length+' publicaciones ('+prem+' Premium con cuotas sin interés). Bajá el CSV o el JSON.';}
function bajar(t){const data=t==='csv'?csv:JSON.stringify(todas);const b=new Blob([data],{type:t==='csv'?'text/csv':'application/json'});
const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='publicaciones_'+new Date().toISOString().slice(0,10)+'.'+t;a.click()}
</script>`;
  }
  return { parte, page };
}
