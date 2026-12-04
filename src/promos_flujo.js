// promos_flujo.js: flujo de 3 pasos para reacomodar precios con promos (pedido de Tobias, 5/11/2026).
// Se pega una lista "MLA...;precio de lista esperado;precio final" (el precio final es opcional: si no va, 10% del de lista).
//   1. Sacar promos   -> saca la publicación de todas sus promos activas o programadas (menos cupones).
//   2. Precio         -> cambia el precio de lista al esperado (PUT /items/{id} {price} o {variations}).
//   3. Chequear       -> lee el precio de lista actual y lo compara con el esperado; muestra qué promos le quedan.
//   5. Relámpagos     -> (pedido de Tobias, 5/11/2026) las relámpago programadas o activas que quedaron con poco
//                        descuento (ej. 3% porque se armaron con el precio de lista viejo) las pasa al precio final
//                        (PUT /seller-promotions/items/{id} {promotion_type:"LIGHTNING", deal_price}). SIN PROBAR contra ML.
//   4. Aplicar        -> solo a las que tienen el precio de lista bien y ya no tienen promos: las suma a la promo propia
//                        (PROMOS_PROPIA) con el precio final. El resto de las promos las suma la corrida diaria
//                        (o /promos/correr a mano).
// API ML (app_version=v2):
//   GET    /seller-promotions/items/{id}
//   DELETE /seller-promotions/items/{id}?promotion_type=&promotion_id=[&offer_id=]   (SIN PROBAR contra ML)
//   POST   /seller-promotions/items/{id}  {promotion_id, promotion_type:"SELLER_CAMPAIGN", deal_price}
// Páginas (con ?key=): /promos/flujo   y   /promos/flujo/parte?paso=sacar|chequear|aplicar  (POST con la lista)

const MAX = 8;
const MAX_CREAR = 2;   // paso 'crear': con varios días cada publicación lleva hasta ~20 pedidos (plan gratis corta en 50)   // publicaciones por tramo (cada una puede llevar varios pedidos)
const NO_TOCAR = /COUPON/;

export function makePromosFlujo(d) {
  const { mlGet, mlSend } = d;
  const txt = e => String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 200);
  const activas = arr => (Array.isArray(arr) ? arr : []).filter(p => p && ['started', 'pending'].includes(p.status) && !NO_TOCAR.test(String(p.type)));
  const nombre = p => p.name || (p.type === 'LIGHTNING' ? 'Relámpago' : p.type);

  async function parte(env, paso, lineas, hasta) {
    const propia = String(env.PROMOS_PROPIA || '').trim();
    const filas = [];
    for (const l of (lineas || []).slice(0, paso === 'crear' ? MAX_CREAR : MAX)) {
      const id = String(l[0] || '').trim().toUpperCase();
      const esperado = Number(String(l[1] || '').replace(/\./g, '').replace(',', '.'));
      const finalPedido = Number(String(l[2] || '').replace(/\./g, '').replace(',', '.'));
      const minimo = Number(String(l[3] || '').replace(/\./g, '').replace(',', '.'));   // opcional: precio mínimo (paso crear)
      const f = { id };
      if (!/^MLA\d+$/.test(id)) { f.error = 'publicación inválida'; filas.push(f); continue; }
      try {
        const promos = await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`);
        const act = activas(promos);
        if (paso === 'sacar') {
          const hechas = [];
          for (const p of act) {
            const ref = p.ref_id || p.offer_id || '';
            const q = `promotion_type=${p.type}${p.id ? '&promotion_id=' + p.id : ''}${ref ? '&offer_id=' + encodeURIComponent(ref) : ''}&app_version=v2`;
            try { await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?${q}`); hechas.push('saqué ' + nombre(p)); }
            catch (e) { hechas.push('ERROR en ' + nombre(p) + ': ' + txt(e)); }
          }
          f.hecho = hechas.length ? hechas.join(' · ') : 'no tenía promos activas';
        }
        let it = await mlGet(env, `/items/${id}?attributes=id,title,price,original_price,base_price,variations`);
        let lista = Number(it.original_price || it.base_price || it.price);
        if (paso === 'precio') {
          // Cambia el precio de lista al esperado (pedido de Tobias, 5/11/2026). Con variaciones, a todas.
          if (!(esperado > 0)) f.hecho = 'no cambié: falta el precio esperado';
          else if (Math.abs(lista - esperado) < 1) f.hecho = 'ya tenía ese precio';
          else {
            const vars = (it.variations || []).map(v => ({ id: v.id, price: esperado }));
            try {
              await mlSend(env, 'PUT', `/items/${id}`, vars.length ? { variations: vars } : { price: esperado });
              f.hecho = `precio de lista: $${Math.round(lista)} → $${esperado}`;
            } catch (e) { f.error = 'no pude cambiar el precio: ' + txt(e); }
            it = await mlGet(env, `/items/${id}?attributes=id,title,price,original_price,base_price`);
            lista = Number(it.original_price || it.base_price || it.price);
          }
        }
        f.titulo = it.title; f.lista = lista;
        const quedan = paso === 'sacar' ? activas(await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`)) : act;
        const pct = p => lista > 0 && p.price ? ' ' + Math.round((1 - p.price / lista) * 100) + '%' : '';
        f.promos = quedan.map(p => `${nombre(p)} (${p.status}, $${Math.round(p.price || 0)}${pct(p)})`).join(' · ') || 'ninguna';
        f.precioOk = esperado > 0 ? Math.abs(lista - esperado) < 1 : null;
        const final = finalPedido > 0 ? finalPedido : Math.ceil(lista * 90) / 100;
        if (paso === 'relampago') {
          const rel = act.filter(p => p.type === 'LIGHTNING');
          const hechas = [];
          if (!rel.length) hechas.push('no tiene relámpagos');
          for (const p of rel) {
            if (Number(p.price) <= final + 1) { hechas.push(`relámpago ${p.status} ya estaba en $${Math.round(p.price)}`); continue; }
            const body = { promotion_type: 'LIGHTNING', deal_price: final };
            if (p.id) body.promotion_id = p.id;
            const ref = p.ref_id || p.offer_id; if (ref) body.offer_id = ref;
            const st = p.stock && typeof p.stock === 'object' ? (p.stock.max || p.stock.min) : p.stock;
            if (st) body.stock = st;
            // ML no deja modificar relámpagos (PUT -> "Invalid promotion type", 5/11/2026): se borran solo las relámpago,
            // sin tocar la promo propia ni las demás.
            const q = `promotion_type=LIGHTNING${p.id ? '&promotion_id=' + p.id : ''}${ref ? '&offer_id=' + encodeURIComponent(ref) : ''}&app_version=v2`;
            try { await mlSend(env, 'DELETE', `/seller-promotions/items/${id}?${q}`); hechas.push(`saqué relámpago ${p.status} de $${Math.round(p.price)}`); }
            catch (e) { hechas.push(`ERROR al sacar relámpago ${p.status} $${Math.round(p.price)}: ` + txt(e)); }
          }
          f.hecho = hechas.join(' · ');
          const ahora = activas(await mlGet(env, `/seller-promotions/items/${id}?app_version=v2`));
          f.promos = ahora.map(p => `${nombre(p)} (${p.status}, $${Math.round(p.price || 0)}${pct(p)})`).join(' · ') || 'ninguna';
        }
        if (paso === 'crear') {
          // 6. Crear relámpagos propias (pedido de Tobias, 5/11/2026), mismas reglas que relampago_propias.js:
          // 5 unidades, 10% (si ML rechaza el precio, 15%; platos de sitio 15%/20%), sin bajar del mínimo (4ª columna).
          // Franjas: la de 12 a 24 de hoy (si todavía no empezó) y las dos de mañana. Saltea las franjas que ya tienen relámpago.
          const ar = n => new Date(Date.now() - 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
          const hoy = ar(0), man = ar(1), pas = ar(2), horaAR = new Date(Date.now() - 3 * 3600e3).getUTCHours();
          // Desde hoy 12-24 hasta la fecha "hasta" (Tobias, 5/11/2026: que revise todos los días ya cargados, ej. hasta el 9/11).
          const tope = /^\d{4}-\d{2}-\d{2}$/.test(String(hasta || '')) ? String(hasta) : man;
          const F = [];
          if (horaAR < 12) F.push([`${hoy}T12:00:00`, `${man}T00:00:00`]);
          for (let n = 1; n <= 10; n++) {
            const d1 = ar(n), d2 = ar(n + 1);
            if (d1 > tope) break;
            F.push([`${d1}T00:00:00`, `${d1}T12:00:00`], [`${d1}T12:00:00`, `${d2}T00:00:00`]);
          }
          const rel = act.filter(p => p.type === 'LIGHTNING').map(p => String(p.start_date || '').slice(0, 13));
          const plato = /\bplatos? de sitio\b/.test(String(it.title || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
          const [lo, hi] = plato ? [15, 20] : [10, 15];
          const hechas = [];
          for (const [ini, fin] of F) {
            const fr = `${ini.slice(8, 10)}/${ini.slice(5, 7)} ${ini.slice(11, 13) === '00' ? '0-12' : '12-24'}`;
            if (rel.includes(ini.slice(0, 13))) { hechas.push(`${fr}: ya tenía`); continue; }
            let res = '';
            for (const pct of [lo, hi]) {
              const precio = Math.ceil(lista * (100 - pct)) / 100;
              if (minimo > 0 && precio < minimo) { res = res || `no: ${pct}% queda debajo del mínimo $${minimo}`; break; }
              try {
                await new Promise(z => setTimeout(z, 250));
                await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, { promotion_type: 'LIGHTNING', deal_price: precio, stock: 5, start_date: ini, finish_date: fin });
                res = `ok ${pct}% ($${precio})`; break;
              } catch (e) {
                const m = txt(e); res = 'ERROR: ' + m;
                if (/already|exist|overlap|superpo/i.test(m)) { res = 'ya tenía'; break; }
                if (!/price|precio|discount|descuento/i.test(m)) break;
              }
            }
            hechas.push(`${fr}: ${res}`);
          }
          f.hecho = hechas.join(' · ');
        }
        if (paso === 'aplicar') {
          const yaPropia = quedan.find(p => String(p.id) === propia && Math.abs(Number(p.price) - final) < 1);
          const otras = quedan.filter(p => p !== yaPropia);
          if (!f.precioOk) f.hecho = 'no apliqué: el precio de lista no es el esperado';
          else if (yaPropia && !otras.length) f.hecho = `ya estaba en la promo propia en $${Math.round(yaPropia.price)} (OK)`;
          else if (otras.length) f.hecho = 'no apliqué: todavía tiene otras promos activas';
          else if (!propia) f.hecho = 'no apliqué: falta PROMOS_PROPIA';
          else if (!(final < lista)) f.hecho = 'no apliqué: el precio final no es menor al de lista';
          else {
            try {
              await mlSend(env, 'POST', `/seller-promotions/items/${id}?app_version=v2`, { promotion_id: propia, promotion_type: 'SELLER_CAMPAIGN', deal_price: final });
              f.hecho = `sumada a la promo propia en $${final}`;
            } catch (e) { f.error = txt(e); }
          }
        }
      } catch (e) { f.error = txt(e); }
      filas.push(f);
    }
    return { paso, filas };
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reacomodar promos</title><style>body{font:15px system-ui;margin:16px;max-width:1100px}textarea{width:100%;height:150px;font:13px monospace}button{font:inherit;padding:8px 14px;margin:8px 8px 12px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;font-size:13px}.err{color:#b00}.ok{color:#070}</style>
<h2>Reacomodar promos (3 pasos)</h2>
<p>Pegá una línea por publicación: <code>MLA123;precio de lista esperado;precio final</code> (el precio final es opcional: si no va, 10% menos que el de lista).<br>
1) <b>Sacar promos</b> la saca de todas sus promos (menos cupones). 2) <b>Cambiar precio de lista</b> le pone el precio esperado. 3) <b>Chequear</b> compara el precio de lista con el esperado. 4) <b>Aplicar</b> la suma a la promo propia, solo si el precio está bien y no le quedan promos. 6) <b>Crear relámpagos</b>: les arma relámpago propias (5 u., 10% o 15%) desde hoy de 12 a 24 hasta la fecha que elijas (si no elegís, mañana), y saltea las franjas que ya tienen; si ponés una 4ª columna con el precio mínimo, no baja de ahí. 5) <b>Ajustar relámpagos</b>: saca solo las relámpago que tienen menos descuento que el precio final (ej. 3%), sin tocar la promo propia.</p>
<textarea id="l"></textarea>
<button onclick="if(confirm('¿Sacar estas publicaciones de todas sus promos?'))correr('sacar')">1. Sacar promos</button>
<button onclick="if(confirm('¿Cambiar el precio de lista al esperado?'))correr('precio')">2. Cambiar precio de lista</button>
<button onclick="correr('chequear')">3. Chequear</button>
<button onclick="if(confirm('¿Sacar las relámpago con menos descuento que el precio final?'))correr('relampago')">5. Ajustar relámpagos</button>
<button onclick="if(confirm('¿Crear relámpagos propias desde hoy hasta el '+(document.getElementById('h').value||'mañana')+'?'))correr('crear')">6. Crear relámpagos</button> hasta el <input type="date" id="h">
<button onclick="if(confirm('¿Aplicar la promo propia a las que estén bien?'))correr('aplicar')">4. Aplicar promo</button><div id="m"></div>
<table><thead><tr><th>Publicación</th><th>Título</th><th>Lista hoy</th><th>¿Precio OK?</th><th>Promos que le quedan</th><th>Qué hice</th><th>Error</th></tr></thead><tbody id="t"></tbody></table>
<script>const key=${JSON.stringify(key || '')};
async function correr(paso){const m=document.getElementById('m'),t=document.getElementById('t');t.innerHTML='';
const L=document.getElementById('l').value.split('\\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(/[;\\t]+/));
let ok=0,mal=0;
const N=paso==='crear'?${MAX_CREAR}:${MAX};
for(let i=0;i<L.length;i+=N){m.textContent='Trabajando... '+i+' de '+L.length;
const r=await fetch('/promos/flujo/parte?key='+encodeURIComponent(key)+'&paso='+paso+'&hasta='+(document.getElementById('h').value||''),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(L.slice(i,i+N))});
const d=await r.json();if(d.error){m.textContent='Error: '+d.error;return}
for(const f of d.filas){if(f.precioOk)ok++;else mal++;const tr=document.createElement('tr');
tr.innerHTML='<td>'+f.id+'</td><td>'+(f.titulo||'')+'</td><td>'+(f.lista?'$'+Math.round(f.lista):'')+'</td><td class="'+(f.precioOk?'ok':'err')+'">'+(f.precioOk===null?'-':f.precioOk?'Sí':'No')+'</td><td>'+(f.promos||'')+'</td><td>'+(f.hecho||'')+'</td><td class="err">'+(f.error||'')+'</td>';t.appendChild(tr);}}
m.textContent='Listo. Precio OK: '+ok+' · No: '+mal+'.';}</script>`;
  }
  return { parte, page };
}
