// publicaciones_acciones.js: página genérica para hacer cambios puntuales en publicaciones SIN programar ni hacer
// deploy cada vez (pedido de Tobias, 4/11/2026). Se pega una lista "publicación;acción" (Claude la arma), primero se
// ve cómo está cada una y recién al confirmar se aplica.
//
// Acciones permitidas (nada más):
//   clasica        -> pasa la publicación a Clásica (gold_special). Saca las cuotas sin interés de Premium.
//   premium        -> pasa la publicación a Premium (gold_pro).
//   sacar_cuotas   -> pasa a Clásica si es Premium y saca la campaña de cuotas (sale_term INSTALLMENTS_CAMPAIGN).
//   pausar         -> pausa la publicación (status paused).
//   activar        -> reactiva una publicación pausada (status active).
// No toca precio ni stock.
//
// API ML: GET /items/{id}; POST /items/{id}/listing_type {"id":...}; PUT /items/{id} {status} o {sale_terms}.
// Sacar la campaña de cuotas con sale_terms no está probado contra ML.
//
// Páginas (con ?key=): /publicaciones/acciones   y   /publicaciones/acciones/parte (POST, la usa la página)

const ACCIONES = ['clasica', 'premium', 'sacar_cuotas', 'pausar', 'activar'];
const MAX = 15;   // publicaciones por tramo (el plan gratis corta en 50 pedidos)

export function makePublicacionesAcciones(d) {
  const { mlGet, mlSend } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300);
  const tipoTxt = t => (t === 'gold_pro' ? 'Premium' : t === 'gold_special' ? 'Clásica' : t);

  async function estado(env, id) {
    const it = await mlGet(env, `/items/${id}?attributes=id,title,listing_type_id,sale_terms,catalog_listing,status`);
    const camp = (it.sale_terms || []).find(s => s.id === 'INSTALLMENTS_CAMPAIGN');
    return { titulo: it.title, tipo: it.listing_type_id, campana: camp ? (camp.value_name || '') : '', catalogo: !!it.catalog_listing, status: it.status };
  }
  const resumen = a => `${a.status} · ${tipoTxt(a.tipo)}${a.campana ? ' · campaña cuotas ' + a.campana : ''}${a.catalogo ? ' · catálogo' : ''}`;

  async function aplicar(env, id, acc, a) {
    const hechas = [];
    const tipo = async t => { if (a.tipo !== t) { await mlSend(env, 'POST', `/items/${id}/listing_type`, { id: t }); hechas.push('tipo → ' + tipoTxt(t)); } };
    if (acc === 'clasica') await tipo('gold_special');
    if (acc === 'premium') await tipo('gold_pro');
    if (acc === 'sacar_cuotas') {
      if (a.tipo === 'gold_pro') await tipo('gold_special');
      if (a.campana) { await mlSend(env, 'PUT', `/items/${id}`, { sale_terms: [{ id: 'INSTALLMENTS_CAMPAIGN', value_name: null }] }); hechas.push('saqué campaña de cuotas'); }
    }
    if (acc === 'pausar' && a.status !== 'paused') { await mlSend(env, 'PUT', `/items/${id}`, { status: 'paused' }); hechas.push('pausada'); }
    if (acc === 'activar' && a.status === 'paused') { await mlSend(env, 'PUT', `/items/${id}`, { status: 'active' }); hechas.push('activada'); }
    return hechas.length ? hechas : ['no hacía falta cambiar nada'];
  }

  // lineas: [[id, accion], ...]
  async function parte(env, modo, lineas) {
    const filas = [];
    for (const [rawId, rawAcc] of (lineas || []).slice(0, MAX)) {
      const id = String(rawId || '').trim().toUpperCase().replace(/^MLA-?/, 'MLA');
      const acc = String(rawAcc || '').trim().toLowerCase();
      const f = { id, accion: acc };
      if (!/^MLA\d+$/.test(id)) { f.error = 'número de publicación inválido'; filas.push(f); continue; }
      if (!ACCIONES.includes(acc)) { f.error = 'acción no permitida (' + ACCIONES.join(', ') + ')'; filas.push(f); continue; }
      try {
        const a = await estado(env, id);
        f.titulo = a.titulo; f.antes = resumen(a);
        if (modo === 'aplicar') {
          try { f.hecho = (await aplicar(env, id, acc, a)).join(' · '); } catch (e) { f.error = txt(e); }
          f.despues = resumen(await estado(env, id));
        }
      } catch (e) { f.error = txt(e); }
      filas.push(f);
    }
    return { modo, filas };
  }

  function page(key, prefill) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Acciones en publicaciones</title><style>body{font:15px system-ui;margin:16px;max-width:1000px}textarea{width:100%;height:150px;font:13px monospace}button{font:inherit;padding:8px 14px;margin:8px 8px 12px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px}.err{color:#b00}.ok{color:#070}</style>
<h2>Acciones en publicaciones</h2>
<p>Pegá una línea por publicación: <code>MLA123456789;acción</code>. Acciones: <b>${ACCIONES.join(', ')}</b>. No toca precio ni stock.</p>
<textarea id="l">${String(prefill || '').replace(/[<&]/g, '')}</textarea>
<button onclick="correr('ver')">1. Ver cómo están</button><button onclick="if(confirm('¿Aplicar estos cambios?'))correr('aplicar')">2. Aplicar</button><div id="m"></div>
<table><thead><tr><th>Publicación</th><th>Título</th><th>Acción</th><th>Antes</th><th>Qué hice</th><th>Después</th><th>Error</th></tr></thead><tbody id="t"></tbody></table>
<script>const key=${JSON.stringify(key || '')};
async function correr(modo){const m=document.getElementById('m');const t=document.getElementById('t');t.innerHTML='';
const L=document.getElementById('l').value.split('\\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(/[;,\\t ]+/));
for(let i=0;i<L.length;i+=${MAX}){m.textContent='Trabajando... '+i+' de '+L.length;
const r=await fetch('/publicaciones/acciones/parte?key='+encodeURIComponent(key)+'&modo='+modo,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(L.slice(i,i+${MAX}))});
const d=await r.json();if(d.error){m.textContent='Error: '+d.error;return}
for(const f of d.filas){const tr=document.createElement('tr');tr.innerHTML='<td>'+f.id+'</td><td>'+(f.titulo||'')+'</td><td>'+f.accion+'</td><td>'+(f.antes||'')+'</td><td class="ok">'+(f.hecho||'')+'</td><td>'+(f.despues||'')+'</td><td class="err">'+(f.error||'')+'</td>';t.appendChild(tr);}}
m.textContent='Listo.';}</script>`;
  }
  return { parte, page };
}
