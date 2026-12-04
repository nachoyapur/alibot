// Prueba local de src/carritos.js con datos simulados (no manda nada real).
import { makeCarritos } from './src/carritos.js';
import fs from 'fs';
const ck = JSON.parse(fs.readFileSync('/tmp/ck.json','utf8'));
const now = Date.now(); ck.forEach((k,i)=>{ k.updated_at = new Date(now - (3+i%5)*3600e3).toISOString(); });
const mkKV=()=>{const m=new Map();return{get:async k=>m.get(k)??null,put:async(k,v)=>m.set(k,v),delete:async k=>m.delete(k),m}};
const tg=[]; const c = makeCarritos({ tnFetch: async (env,_,path)=> path.startsWith('/checkouts') ? (path.includes('page=1')?ck:[]) : [], sendTelegram: async (e,t)=>tg.push(t) });
async function run(label, waResp, quality='GREEN') {
  const env = { KV: mkKV(), CARRITOS_MODE:'on', WA_TOKEN:'x', WA_PHONE_ID:'1', CARRITOS_PAUSA_MIN:'0', CARRITOS_PAUSA_MAX:'0', CARRITOS_HORA_DESDE:'0', CARRITOS_HORA_HASTA:'24', CARRITOS_MAX:'10', CARRITOS_MIN_ENTRE:'0' };
  let n=0; globalThis.fetch = async (u,o)=>{ if(!o||o.method!=='POST') return new Response(JSON.stringify({quality_rating:quality}),{status:200}); n++; return waResp(n); };
  const r = await c.tick(env);
  const est = {}; (r.filas||[]).forEach(f=>est[f.estado.slice(0,40)]=(est[f.estado.slice(0,40)]||0)+1);
  console.log(label, '| enviados', r.enviados, '| llamadas WA', n, '|', JSON.stringify(est), r.motivo||'', '| pausa', !!(await env.KV.get('carritos_pausa')));
  return env;
}
await run('ok', ()=>new Response('{}',{status:200}));
await run('baja 131050', ()=>new Response(JSON.stringify({error:{code:131050}}),{status:400}));
await run('spam 131048', n=> n<3? new Response('{}',{status:200}) : new Response(JSON.stringify({error:{code:131048}}),{status:400}));
await run('calidad amarilla', ()=>new Response('{}',{status:200}), 'YELLOW');
console.log('telegram msgs', tg.length);
