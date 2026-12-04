import { handle } from './src/titulos_sueltos.js';
let ok = 0, n = 0; const t = (c, m) => { n++; if (c) ok++; console.log(c ? 'OK ' : 'MAL', m); };
const H = 'globo-orbz-animal-print-x6un-ey7v4', V = 'Globo Orbz Animal Print x6un 18"', N = 'Globo Orbz Animal Print x6 Un 18"';
const puts = []; let regenera = true;
const fake = async (env, m, p, b) => {
  if (m === 'GET') return p.includes('ey7v4') || p.includes('Orbz') ? [{ id: 7, name: V, handle: H }] : [];
  puts.push(b);
  if (b.name && regenera) return { name: b.name, handle: 'globo-otra-url' };   // simula que Tiendanube cambia la URL
  return { name: N, handle: b.handle.es };
};
const run = async (q, post) => (await handle(new Request('https://x/titulos/sueltos/api' + q, post ? { method: 'POST' } : {}), new URL('https://x/titulos/sueltos/api' + q), {}, fake)).json();
globalThis.setTimeout = (f) => f();
const s = await run('');
t(puts.length === 0 && s.filas.filter(f => f.estado === 'cambiaría').length === 1, 'simular: no escribe');
const a = await run('?modo=aplicar', true);
const f = a.filas.find(x => x.id === 7);
t(puts[0].name.es === N && puts[0].handle.es === H, 'manda título nuevo + URL de hoy');
t(puts[1] && puts[1].handle.es === H && f.url === H && f.estado.startsWith('ok'), 'si Tiendanube cambia la URL, la vuelve a poner');
t(a.filas.filter(x => x.estado.startsWith('no lo encontré')).length === 8, 'los otros 8 no se tocan si no los encuentra');
console.log(ok + '/' + n); if (ok !== n) process.exit(1);
