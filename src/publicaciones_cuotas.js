// publicaciones_cuotas.js: listado de las publicaciones activas que ofrecen cuotas sin interés. SOLO LECTURA.
// Pedido de Tobias el 4/11/2026.
// En Mercado Libre Argentina, las publicaciones Premium (listing_type_id = gold_pro) son las que ofrecen cuotas
// sin interés; las Clásicas (gold_special) no. Además se marcan las que traen alguna etiqueta (tags) de cuotas.
//
// Páginas (con ?key=):
//   /promos/cuotas         -> página: "Armar listado" y "Descargar CSV"
//   /promos/cuotas/parte   -> un tramo (lo usa la página)
//
// API ML: GET /users/{seller}/items/search?status=active&search_type=scan&limit=100&scroll_id=
//         GET /items?ids=...(hasta 20)&attributes=...

const ATTRS = 'id,title,listing_type_id,price,family_name,tags,catalog_listing,status';

export function makePublicacionesCuotas(d) {
  const { mlGet } = d;

  async function parte(env, scroll) {
    const s = await mlGet(env, `/users/${env.ML_SELLER_ID}/items/search?status=active&search_type=scan&limit=100${scroll ? '&scroll_id=' + encodeURIComponent(scroll) : ''}`);
    const ids = s.results || [];
    const filas = [];
    for (let i = 0; i < ids.length; i += 20) {
      const r = await mlGet(env, `/items?ids=${ids.slice(i, i + 20).join(',')}&attributes=${ATTRS}`);
      for (const x of r || []) {
        const b = x.body || {};
        if (!b.id) continue;
        const tags = (b.tags || []).filter(t => /install|cuota|interes|interest/i.test(t));
        filas.push({ id: b.id, t: b.title || '', tipo: b.listing_type_id || '', precio: b.price, fam: b.family_name || '',
          cat: !!b.catalog_listing, sinInteres: b.listing_type_id === 'gold_pro', tags: tags.join(' ') });
      }
    }
    return { filas, scroll: ids.length ? s.scroll_id : null, total: s.paging?.total ?? null };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cuotas sin interés</title><style>body{font:15px system-ui;margin:16px;max-width:800px}button{font:inherit;padding:8px 14px;margin-right:8px}</style>
<h2>Publicaciones con cuotas sin interés (solo lectura)</h2>
<p>Recorre todas las publicaciones activas y cuenta como "con cuotas sin interés" las Premium. El CSV trae primero una fila por publicación madre (familia) y abajo el detalle de cada publicación.</p>
<button onclick="go()">Armar listado</button><button id="b" disabled onclick="bajar()">Descargar CSV</button><p id="m"></p>
<script>const key=${JSON.stringify(key || '')};let csv='';
async function go(){const m=document.getElementById('m');let scroll='',todas=[],vueltas=0;
while(vueltas++<40){m.textContent='Leyendo... '+todas.length+' publicaciones';
const r=await fetch('/promos/cuotas/parte?key='+encodeURIComponent(key)+(scroll?'&scroll='+encodeURIComponent(scroll):''));
const d=await r.json();if(d.error){m.textContent='Error: '+d.error;return}
todas.push(...d.filas);if(!d.scroll||!d.filas.length)break;scroll=d.scroll;}
const si=todas.filter(x=>x.sinInteres);
const G={};for(const x of si){const k=x.fam||x.id;const g=G[k]||(G[k]={id:x.id,t:x.fam||x.t,n:0,min:x.precio,max:x.precio,cat:0,tags:new Set()});g.n++;g.min=Math.min(g.min,x.precio);g.max=Math.max(g.max,x.precio);if(x.cat)g.cat++;if(x.tags)g.tags.add(x.tags);}
const q=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
const rows=['Publicación (ej.);Publicación madre;Pubs con cuotas sin interés;Precio mínimo;Precio máximo;De catálogo;Etiquetas de cuotas'];
for(const g of Object.values(G).sort((a,b)=>b.n-a.n))rows.push([q(g.id),q(g.t),g.n,Math.round(g.min),Math.round(g.max),g.cat,q([...g.tags].join(' '))].join(';'));
rows.push('');rows.push('Detalle por publicación');rows.push('Publicación;Título;Tipo;Precio;Familia;Catálogo;Etiquetas de cuotas');
for(const x of si)rows.push([q(x.id),q(x.t),'Premium',Math.round(x.precio),q(x.fam),x.cat?'Sí':'No',q(x.tags)].join(';'));
csv='\\ufeff'+rows.join('\\n');document.getElementById('b').disabled=false;
m.textContent='Listo: '+todas.length+' publicaciones activas, '+si.length+' con cuotas sin interés ('+Object.keys(G).length+' publicaciones madre). Tocá "Descargar CSV".';}
function bajar(){const b=new Blob([csv],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='cuotas_sin_interes.csv';a.click()}
</script>`;
  }
  return { parte, page };
}
