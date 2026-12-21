// Pruebas de src/gcc_core.js y /leer/gcc (sin red: fetch simulado).
import { crearApiCloudCore, armarSobre, resumirCtaCte, resumirMayor } from './src/gcc_core.js';
import assert from 'node:assert';
const resp = (m, lista, item, filas) => `<?xml version="1.0"?><soap12:Envelope xmlns:soap12="x"><soap12:Body><${m}Response xmlns="y"><${m}Result><Estado>OK</Estado><ErrMsn /><${lista}>${filas.map(f=>`<${item}>${f}</${item}>`).join('')}</${lista}></${m}Result></${m}Response></soap12:Body></soap12:Envelope>`;
let ultimo;
const fake = (txt) => async (u, o) => { ultimo = o; return { text: async () => txt }; };
// cta cte
let api = crearApiCloudCore({ dbName: 'db', token: 't&k', fetchFn: fake(resp('GetCtaCteClientes','CtasCtes','APICloudCore_CtaCte',[
 '<Cuenta>C1</Cuenta><Razon_Social>A &amp; B</Razon_Social><TC>FCA</TC><IdComprobante>0001-1</IdComprobante><Fecha>01/12/2026</Fecha><Vencimiento/><Importe>1210.5</Importe><Saldo>0</Saldo>',
 '<Cuenta>C2</Cuenta><Razon_Social>Z</Razon_Social><TC>FCB</TC><IdComprobante>2</IdComprobante><Fecha>02/12/2026</Fecha><Vencimiento>10/12/2026</Vencimiento><Importe>100</Importe><Saldo>100</Saldo>'])) });
const f = await api.ctaCteClientes('01/12/2026', '20/12/2026');
assert.equal(f.length, 2); assert.equal(f[0].Razon_Social, 'A & B'); assert.equal(f[0].Importe, 1210.5);
assert.ok(ultimo.body.includes('<token>t&amp;k</token>')); assert.ok(ultimo.body.includes('<IdCliente></IdCliente>'));
const r = resumirCtaCte(f); assert.equal(r.total, 1310.5); assert.equal(r.saldo, 100);
// cobranzas con listas anidadas
api = crearApiCloudCore({ dbName: 'db', token: 't', fetchFn: fake(resp('GetCobranzas','CzasPagos','APICloudCore_CzaPago',[
 '<TC>RC</TC><IdComprobante>9</IdComprobante><Fecha>x</Fecha><Cuenta>C1</Cuenta><Razon_Social>A</Razon_Social><Importe>50</Importe><MPagos><APICloudCore_MPago><Cuenta>MP</Cuenta><Descripcion>Transf</Descripcion><Importe>50</Importe><Referencia>Transferencia</Referencia></APICloudCore_MPago></MPagos><Aplics xsi:nil="true" />'])) });
const c = await api.cobranzas('a','b'); assert.equal(c[0].MPagos[0].Importe, 50); assert.equal(c[0].Aplics, null);
// error
api = crearApiCloudCore({ dbName: 'db', token: 't', fetchFn: fake('<x><GetLibroMayorResult><Estado>FAIL</Estado><ErrMsn>Token invalido</ErrMsn></GetLibroMayorResult></x>') });
await assert.rejects(api.libroMayor('a','b'), /Token invalido/);
assert.deepEqual(resumirMayor([{Cuenta:'2.1', Descripcion:'IVA DF', Debe:0, Haber:21},{Cuenta:'2.1', Descripcion:'IVA DF', Debe:1, Haber:0}]), {'2.1 IVA DF':{debe:1,haber:21,movimientos:2}});

// /leer/gcc en leer.js
import { makeLeer } from './src/leer.js';
const { handle } = makeLeer({});
const env = { LECTURA_KEY: 'adm', DEPOSITO_KEY: 'dep', GCC_DB: 'db', GCC_TOKEN: 'tok' };
globalThis.fetch = fake(resp('GetCtaCteProveedores','CtasCtes','APICloudCore_CtaCte',['<Cuenta>P1</Cuenta><TC>FC</TC><Importe>10</Importe><Saldo>4</Saldo>']));
const pedir = (q, k) => handle(new Request('https://x/leer/gcc?' + q, { headers: { 'x-clave': k } }), env, new URL('https://x/leer/gcc?' + q));
let rr = await pedir('metodo=compras&desde=01/12/2026&hasta=20/12/2026&id=P1&resumen=1', 'adm');
let j = await rr.json(); assert.equal(rr.status, 200); assert.equal(j.cantidad, 1); assert.equal(j.resumen.saldo, 4);
assert.ok(ultimo.body.includes('<IdProveedor>P1</IdProveedor>'));
assert.equal((await pedir('metodo=compras&desde=a&hasta=b', 'dep')).status, 403);
assert.equal((await pedir('metodo=nada&desde=a&hasta=b', 'adm')).status, 400);
assert.equal((await pedir('metodo=ventas', 'adm')).status, 400);
console.log('ok');
