import { reglaTitulos, pedidos } from './src/lote.js';
import * as T from './src/titulos.js';
const casos = [
  ['Plato Stamping Cereza x10 un', 'Plato Stamping Cereza x10 Un'],
  ['Vaso Polipapel Liso Rosa Pastel 10 U', 'Vaso Polipapel Liso Rosa Pastel 10 Un'],
  ['Servilleta Tissue Copetin Gris 25x25cm 20u', 'Servilleta Tissue Copetin Gris 25x25cm 20 Un'],
  ['Servilleta Felpita 70 unidades', 'Servilleta Felpita 70 Un'],
  ['Plato Carton 18 Cm x8 Un Abejita', null],
];
let ok = 0;
for (const [a, b] of casos) {
  const f = { name: a, description: 'x10 un', variants: [{ id: 1, values: ['20 unidades'] }] };
  const d = reglaTitulos(f); const got = d ? d.name : null; const p = d ? pedidos(f, d) : null;
  const bien = got === b && (!d || (p.vars === null && Object.keys(p.prod).join() === 'name'));
  console.log(bien ? 'OK ' : 'MAL', a, '->', got); if (bien) ok++;
}
// lote sin prefijo min- se rechaza, sin tocar nada
const r = await T.handle(new Request('https://x/titulos/estado?lote=prueba'), new URL('https://x/titulos/estado?lote=prueba'), {}, async () => { throw new Error('no debería llamar a Tiendanube'); });
const bien = r.status === 400; console.log(bien ? 'OK ' : 'MAL', 'lote sin min- rechazado'); if (bien) ok++;
console.log(ok + '/6'); if (ok !== 6) process.exit(1);
