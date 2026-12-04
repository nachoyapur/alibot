// publicidad_campanas.js: manejar campañas de Mercado Ads (Product Ads) desde el bot (pedido de Tobias, 10/11/2026).
// La app tiene el permiso "Publicidad de un producto" en lectura y escritura (re-autorizada el 10/11/2026).
//
// Página (con ?key=): /publicidad/campanas
//   1. Lista de campañas: id, nombre, estado, presupuesto diario, ROAS objetivo y ACOS equivalente (100 / ROAS),
//      y métricas de 7 y 14 días (costo, ventas, ACOS real, unidades).
//   2. Cuadro de acciones (una por línea). "Ver" solo lee y muestra valor actual y nuevo; "Aplicar" escribe.
//        probar;ID                      -> PUT con el MISMO presupuesto (no mueve plata). Muestra código y respuesta.
//        crear;Nombre;presupuesto;acos  -> crea campaña con roas_target = 100 / acos
//        presupuesto;ID;monto
//        acos;ID;valor                  -> cambia roas_target = 100 / valor
//        mover;MLA...;ID_DESTINO        -> mueve todas las MLA de la misma familia
//        pausar;MLA... / activar;MLA... -> por familia entera
//        pausar_campana;ID / activar_campana;ID
//   La familia sale de lo que juntó /publicaciones/familias (KV "familias_estado"). Si no está, se usa solo esa MLA y avisa.
//   Cada acción aplicada queda registrada en KV ("ads_registro"): fecha, acción, antes, después, respuesta de ML.
//
// API (doc Product Ads, headers api-version: 2 y Content-Type: application/json):
//   GET  /advertising/MLA/advertisers/{adv}/product_ads/campaigns/search?limit=50[&date_from&date_to&metrics]
//   POST /marketplace/advertising/MLA/advertisers/{adv}/product_ads/campaigns
//   PUT  /marketplace/advertising/MLA/product_ads/campaigns/{id}      {name, budget, status, roas_target}
//   GET/PUT /marketplace/advertising/MLA/product_ads/ads/{item}        {status, campaign_id}
// Si ML responde distinto a lo esperado, se muestra la respuesta completa y no se reintenta.

const ADV = 17876;
const REG = 'ads_registro';
const METRICS = 'cost,total_amount,units_quantity,clicks,prints';
const CAMP_ACC = ['probar', 'crear', 'presupuesto', 'acos', 'pausar_campana', 'activar_campana'];
const ITEM_ACC = ['mover', 'pausar', 'activar'];

const diaAR = (n = 0) => new Date(Date.now() - 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const num = v => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const r2 = x => Math.round(x * 100) / 100;

export function makePublicidadCampanas(d) {
  const { adsFetch } = d;
  const limpio = s => String(s ?? '').replace(/access_token=[^&"\s\\]+/g, 'access_token=OCULTO');
  const resp = r => ({ status: r.status, ok: r.ok, respuesta: limpio(r.full ?? r.text) });

  const budgetDe = c => { const b = c.budget; return typeof b === 'object' && b ? (b.amount ?? b.value ?? null) : (b ?? c.daily_budget ?? null); };
  const roasDe = c => c.roas_target ?? c.target_roas ?? (c.acos_target ? r2(100 / c.acos_target) : null);
  const vistaCamp = c => {
    const roas = roasDe(c);
    return { id: c.id, nombre: c.name, estado: c.status, presupuesto: budgetDe(c), roas_objetivo: roas, acos_equivalente: roas ? r2(100 / roas) : null };
  };

  async function campanas(env, extra = '') {
    const r = await adsFetch(env, 'GET', `/advertising/MLA/advertisers/${ADV}/product_ads/campaigns/search?limit=50${extra}`);
    if (!r.ok) throw Object.assign(new Error(`ML ${r.status} leyendo campañas`), { ml: resp(r) });
    return r.data?.results || [];
  }
  async function campana(env, id) {
    const c = (await campanas(env)).find(x => String(x.id) === String(id));
    return c || null;
  }

  // 1. Lista con métricas de 7 y 14 días (3 pedidos).
  async function lista(env) {
    const hasta = diaAR(-1);
    const base = await campanas(env);
    const met = {};
    for (const [k, desde] of [['d7', diaAR(-7)], ['d14', diaAR(-14)]]) {
      try {
        for (const c of await campanas(env, `&date_from=${desde}&date_to=${hasta}&metrics=${METRICS}`)) {
          const m = c.metrics || {};
          const costo = Number(m.cost) || 0, ventas = Number(m.total_amount) || 0;
          (met[c.id] = met[c.id] || {})[k] = { costo: r2(costo), ventas: r2(ventas), acos: ventas > 0 ? r2(costo / ventas * 100) : null, unidades: Number(m.units_quantity) || 0, sinMetricas: !c.metrics };
        }
      } catch (e) { met._error = (met._error || '') + ` ${k}: ${limpio(e.message)}`; }
    }
    return { hasta, campanas: base.map(c => ({ ...vistaCamp(c), m7: met[c.id]?.d7 || null, m14: met[c.id]?.d14 || null })), error: met._error || null };
  }

  // Familia de una MLA según /publicaciones/familias.
  async function familia(env, item) {
    let st = null;
    try { st = JSON.parse((await env.KV.get('familias_estado')) || 'null'); } catch {}
    if (!st || !st.filas) return { items: [item], nota: 'no hay datos de familias: corré /publicaciones/familias; uso solo esta MLA' };
    const f = st.filas.find(x => x.item_id === item);
    const fam = f && st.fam ? st.fam[f.user_product_id] : '';
    if (!fam) return { items: [item], nota: f ? 'sin family_id: uso solo esta MLA' : 'esa MLA no está en los datos de familias: uso solo esta MLA' };
    const items = st.filas.filter(x => x.user_product_id && st.fam[x.user_product_id] === fam).map(x => x.item_id);
    return { items: items.length ? items : [item], familia: fam };
  }

  // Convierte las líneas pegadas en operaciones (las de MLA se abren por familia). Solo lee KV.
  async function expandir(env, lineas) {
    const ops = [];
    for (const l of lineas || []) {
      const p = l.map(x => String(x || '').trim());
      const acc = (p[0] || '').toLowerCase();
      if (CAMP_ACC.includes(acc)) { ops.push({ acc, args: p.slice(1), linea: p.join(';') }); continue; }
      if (ITEM_ACC.includes(acc)) {
        const item = (p[1] || '').toUpperCase().replace(/^MLA-?/, 'MLA');
        if (!/^MLA\d+$/.test(item)) { ops.push({ acc, linea: p.join(';'), error: 'MLA inválida' }); continue; }
        if (acc === 'mover' && !/^\d+$/.test(p[2] || '')) { ops.push({ acc, linea: p.join(';'), error: 'falta el ID de campaña destino' }); continue; }
        const f = await familia(env, item);
        for (const it of f.items) ops.push({ acc, item: it, destino: p[2] || null, linea: p.join(';'), familia: f.familia || null, nota: f.nota || null });
        continue;
      }
      ops.push({ linea: p.join(';'), error: 'acción desconocida' });
    }
    return { ops };
  }

  async function registrar(env, e) {
    let arr = [];
    try { arr = JSON.parse((await env.KV.get(REG)) || '[]'); } catch {}
    arr.unshift({ fecha: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 19).replace('T', ' '), ...e });
    await env.KV.put(REG, JSON.stringify(arr.slice(0, 500)));
  }
  async function registro(env) { try { return JSON.parse((await env.KV.get(REG)) || '[]'); } catch { return []; } }

  const CAMP = id => `/marketplace/advertising/MLA/product_ads/campaigns/${id}`;
  const AD = it => `/marketplace/advertising/MLA/product_ads/ads/${it}`;

  // Una operación. aplicar=false: solo lee (máx. 2 pedidos). aplicar=true: lee y escribe (máx. 3 pedidos).
  async function operar(env, op, aplicar) {
    const out = { linea: op.linea, acc: op.acc };
    if (op.error) return { ...out, error: op.error };
    try {
      if (CAMP_ACC.includes(op.acc)) {
        const [a1, a2, a3] = op.args || [];
        if (op.acc === 'crear') {
          const nombre = a1, presu = num(a2), acos = num(a3);
          if (!nombre || !(presu > 0) || !(acos > 0)) return { ...out, error: 'usá crear;Nombre;presupuesto;acos' };
          const body = { name: nombre, budget: presu, roas_target: r2(100 / acos), status: 'active' };
          out.antes = '(no existe)'; out.despues = `${nombre} · presupuesto ${presu} · ROAS ${body.roas_target} (ACOS ${acos}%)`;
          if (!aplicar) return out;
          const r = await adsFetch(env, 'POST', `/marketplace/advertising/MLA/advertisers/${ADV}/product_ads/campaigns`, body);
          Object.assign(out, resp(r));
          await registrar(env, { accion: op.linea, antes: out.antes, despues: out.despues, enviado: body, ...resp(r) });
          return out;
        }
        if (!/^\d+$/.test(a1 || '')) return { ...out, error: 'falta el ID de campaña' };
        const c = await campana(env, a1);
        if (!c) return { ...out, error: `no encontré la campaña ${a1}` };
        const v = vistaCamp(c);
        let body;
        if (op.acc === 'probar') { body = { budget: v.presupuesto }; out.antes = `presupuesto ${v.presupuesto}`; out.despues = `presupuesto ${v.presupuesto} (igual, es una prueba)`; }
        if (op.acc === 'presupuesto') { const m = num(a2); if (!(m > 0)) return { ...out, error: 'monto inválido' }; body = { budget: m }; out.antes = `presupuesto ${v.presupuesto}`; out.despues = `presupuesto ${m}`; }
        if (op.acc === 'acos') { const a = num(a2); if (!(a > 0)) return { ...out, error: 'ACOS inválido' }; body = { roas_target: r2(100 / a) }; out.antes = `ROAS ${v.roas_objetivo ?? '-'} (ACOS ${v.acos_equivalente ?? '-'}%)`; out.despues = `ROAS ${body.roas_target} (ACOS ${a}%)`; }
        if (op.acc === 'pausar_campana' || op.acc === 'activar_campana') { const s = op.acc === 'pausar_campana' ? 'paused' : 'active'; body = { status: s }; out.antes = v.estado; out.despues = s; }
        out.campana = `${v.id} ${v.nombre}`;
        if (body.budget == null && op.acc === 'probar') return { ...out, error: 'ML no informa el presupuesto de esa campaña: no pruebo' };
        if (!aplicar) return out;
        const r = await adsFetch(env, 'PUT', CAMP(a1), body);
        Object.assign(out, resp(r));
        await registrar(env, { accion: op.linea, campana: out.campana, antes: out.antes, despues: out.despues, enviado: body, ...resp(r) });
        return out;
      }
      // Operaciones por MLA
      out.item = op.item; if (op.nota) out.nota = op.nota; if (op.familia) out.familia = op.familia;
      const g = await adsFetch(env, 'GET', AD(op.item));
      if (!g.ok) return { ...out, error: `no pude leer el anuncio`, ...resp(g) };
      const ad = g.data || {};
      out.antes = `${ad.status ?? '-'} · campaña ${ad.campaign_id ?? '-'}`;
      let body;
      if (op.acc === 'mover') { body = { campaign_id: Number(op.destino) }; out.despues = `${ad.status ?? '-'} · campaña ${op.destino}`; if (String(ad.campaign_id) === String(op.destino)) return { ...out, sinCambios: true }; }
      else { const s = op.acc === 'pausar' ? 'paused' : 'active'; body = { status: s }; out.despues = `${s} · campaña ${ad.campaign_id ?? '-'}`; if (ad.status === s) return { ...out, sinCambios: true }; }
      if (!aplicar) return out;
      const r = await adsFetch(env, 'PUT', AD(op.item), body);
      Object.assign(out, resp(r));
      await registrar(env, { accion: op.linea, item: op.item, antes: out.antes, despues: out.despues, enviado: body, ...resp(r) });
      return out;
    } catch (e) { return { ...out, error: limpio(e.message || e), ...(e.ml || {}) }; }
  }

  function page(key) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Campañas Mercado Ads</title><style>body{font:14px system-ui;margin:16px;max-width:1200px}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f4f4f4}.n{text-align:right}textarea{width:100%;height:140px;font:13px monospace}button{font:inherit;padding:8px 14px;margin:6px 8px 6px 0}.err{color:#b00}.ok{color:#070}pre{white-space:pre-wrap;word-break:break-all;margin:0;font-size:12px;max-height:160px;overflow:auto;background:#f8f8f8}</style>
<h2>Campañas Mercado Ads</h2><div id="c">Cargando campañas...</div>
<h3>Acciones</h3>
<p>Una por línea: <code>probar;ID</code> · <code>crear;Nombre;presupuesto;acos</code> · <code>presupuesto;ID;monto</code> · <code>acos;ID;valor</code> · <code>mover;MLA...;ID_DESTINO</code> · <code>pausar;MLA...</code> · <code>activar;MLA...</code> · <code>pausar_campana;ID</code> · <code>activar_campana;ID</code>.<br>Las de MLA se aplican a toda la familia. <b>Ver</b> no cambia nada; <b>Aplicar</b> sí.</p>
<textarea id="l"></textarea><br>
<button onclick="correr(false)">Ver</button><button onclick="if(confirm('¿Aplicar estos cambios en Mercado Ads? Mueve plata.'))correr(true)">Aplicar</button><button onclick="verReg()">Ver registro</button>
<div id="m"></div><table><thead><tr><th>Línea</th><th>Objetivo</th><th>Antes</th><th>Después</th><th>Resultado</th></tr></thead><tbody id="t"></tbody></table>
<script>const key=${JSON.stringify(key || '')};const K='key='+encodeURIComponent(key);
const esc=s=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const $m=n=>n==null?'-':Number(n).toLocaleString('es-AR',{maximumFractionDigits:2});
async function cargar(){const r=await fetch('/publicidad/campanas/lista?'+K);const d=await r.json();const c=document.getElementById('c');
if(d.error&&!d.campanas){c.innerHTML='<p class="err">'+esc(d.error)+'</p><pre>'+esc(JSON.stringify(d.ml||'',null,1))+'</pre>';return}
const mt=x=>x?'$'+$m(x.costo)+'</td><td class="n">$'+$m(x.ventas)+'</td><td class="n">'+(x.acos==null?'-':$m(x.acos)+'%')+'</td><td class="n">'+$m(x.unidades):'-</td><td>-</td><td>-</td><td>-';
c.innerHTML=(d.error?'<p class="err">Métricas: '+esc(d.error)+'</p>':'')+'<p>Métricas hasta '+d.hasta+' (ayer).</p><table><thead><tr><th>ID</th><th>Nombre</th><th>Estado</th><th class="n">Presupuesto</th><th class="n">ROAS obj.</th><th class="n">ACOS eq.</th><th class="n">Costo 7d</th><th class="n">Ventas 7d</th><th class="n">ACOS 7d</th><th class="n">Unid. 7d</th><th class="n">Costo 14d</th><th class="n">Ventas 14d</th><th class="n">ACOS 14d</th><th class="n">Unid. 14d</th></tr></thead><tbody>'+
d.campanas.map(x=>'<tr><td>'+x.id+'</td><td>'+esc(x.nombre)+'</td><td>'+esc(x.estado)+'</td><td class="n">$'+$m(x.presupuesto)+'</td><td class="n">'+$m(x.roas_objetivo)+'</td><td class="n">'+(x.acos_equivalente==null?'-':$m(x.acos_equivalente)+'%')+'</td><td class="n">'+mt(x.m7)+'</td><td class="n">'+mt(x.m14)+'</td></tr>').join('')+'</tbody></table>';}
async function correr(aplicar){const t=document.getElementById('t'),m=document.getElementById('m');t.innerHTML='';
const L=document.getElementById('l').value.split('\\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(/[;\\t]+/));
const e=await (await fetch('/publicidad/campanas/expandir?'+K,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(L)})).json();
if(e.error){m.textContent='Error: '+e.error;return}let i=0,ok=0,mal=0;
for(const op of e.ops){i++;m.textContent=(aplicar?'Aplicando ':'Leyendo ')+i+' de '+e.ops.length+'...';
let r;try{r=await (await fetch('/publicidad/campanas/accion?'+K+'&aplicar='+(aplicar?1:0),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(op)})).json()}catch(x){r={linea:op.linea,error:String(x)}}
const res=r.error?'<span class="err">'+esc(r.error)+'</span>':r.sinCambios?'ya estaba así':aplicar?(r.ok?'<span class="ok">HTTP '+r.status+' OK</span>':'<span class="err">HTTP '+r.status+'</span>'):'(sin aplicar)';
if(r.error||(aplicar&&r.status&&!r.ok))mal++;else ok++;
const tr=document.createElement('tr');tr.innerHTML='<td>'+esc(r.linea)+'</td><td>'+esc(r.campana||r.item||'')+(r.nota?'<br><small>'+esc(r.nota)+'</small>':'')+'</td><td>'+esc(r.antes)+'</td><td>'+esc(r.despues)+'</td><td>'+res+(r.respuesta!=null?'<pre>'+esc(r.respuesta)+'</pre>':'')+'</td>';t.appendChild(tr);
if(aplicar&&r.status&&!r.ok&&!confirm('ML respondió HTTP '+r.status+'. ¿Seguir con las demás?'))break;}
m.textContent='Listo: '+ok+' bien, '+mal+' con error.'+(aplicar?' Recargá para ver las campañas actualizadas.':'');if(aplicar)cargar();}
async function verReg(){const d=await (await fetch('/publicidad/campanas/registro?'+K)).json();const t=document.getElementById('t');
t.innerHTML=d.map(r=>'<tr><td>'+esc(r.fecha)+'<br>'+esc(r.accion)+'</td><td>'+esc(r.campana||r.item||'')+'</td><td>'+esc(r.antes)+'</td><td>'+esc(r.despues)+'</td><td>HTTP '+esc(r.status)+'<pre>'+esc(r.respuesta)+'</pre></td></tr>').join('')||'<tr><td>Sin acciones registradas.</td></tr>';}
cargar();</script>`;
  }
  return { lista, expandir, operar, registro, page };
}
