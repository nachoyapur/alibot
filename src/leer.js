// leer.js: acceso de SOLO LECTURA para que Claude saque datos sin deploy (pedido de Tobias, 6/11/2026).
// Usa una clave aparte (secreto LECTURA_KEY), distinta de ADMIN_KEY: con ella solo se puede LEER, nunca cambiar nada.
// La clave va en el encabezado "x-clave" (no en la URL).
//   GET /leer/ml?path=/orders/search?seller=...     -> GET a la API de Mercado Libre
//   GET /leer/ads?path=/advertising/...&v=2         -> GET a la API de publicidad de ML
//   GET /leer/tn?path=/orders?...                   -> GET a la API de Tiendanube
//   GET /leer/mayo?path=/orders?...                 -> GET a la Tiendanube MAYORISTA, por el worker bot-mayorista (service binding MAYO)
// Bloquea rutas de credenciales (oauth, tokens).

const PROHIBIDO = /oauth|token|secret|password|auth/i;
// Rutas que acepta la clave del equipo: /products, /products/123, /products/123/variants, /products/123/images (con ?parámetros).
const SOLO_PRODUCTOS = /^\/products(\/\d+(\/(variants|images)(\/\d+)?)?)?(\?[^#]*)?$/;
// Rutas de Mercado Libre que acepta la clave del equipo (10/12/2026): publicaciones, descripciones, el listado de
// publicaciones de la cuenta y categorías. Nada de ventas, mensajes, preguntas, facturación ni publicidad.
const ML_EQUIPO = [
  /^\/items\/MLA\d+(\/description)?(\?[^#]*)?$/,
  /^\/items(\/bulk)?\?ids=[A-Z0-9,]+(&[^#]*)?$/,
  /^\/users\/277039120\/items\/search(\?[^#]*)?$/,
  /^\/categories\/MLA\d+(\?[^#]*)?$/,
];
// Rutas de Mercado Libre que acepta SOLO la clave del depósito (DEPOSITO_KEY), además de ML_EQUIPO
// (pedido de Tobias, 20/12/2026): ventas, canceladas y envíos, para no depender del Excel de ventas.
// Solo órdenes de la cuenta 277039120. La clave del equipo (LECTURA_KEY_EQUIPO) sigue sin ver ventas.
const ML_DEPOSITO = [
  /^\/orders\/search\?([^#]*&)?seller=277039120(&[^#]*)?$/,
  /^\/orders\/\d+(\?[^#]*)?$/,
  /^\/packs\/\d+(\?[^#]*)?$/,
  /^\/shipments\/\d+(\/(items|sla|lead_time|history))?(\?[^#]*)?$/,
];
// Al equipo no le mostramos costos.
function sinCostos(x) {
  if (Array.isArray(x)) return x.map(sinCostos);
  if (x && typeof x === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(x)) if (k !== 'cost') o[k] = sinCostos(v);
    return o;
  }
  return x;
}

export function makeLeer(d) {
  const { mlGet, adsFetch, tnFetch } = d;
  const limpio = s => String(s).replace(/access_token=[^&"\s\\]+/g, 'access_token=OCULTO');
  const resp = (obj, status = 200) => new Response(limpio(JSON.stringify(obj)), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

  async function handle(req, env, url) {
    // La clave puede ir en el encabezado x-clave o en ?k= (así la usa el Claude del depósito).
    const clave = (req.headers.get('x-clave') || url.searchParams.get('k') || '').trim();
    const esAdmin = !!env.LECTURA_KEY && clave === String(env.LECTURA_KEY).trim();
    // Clave del equipo (secreto LECTURA_KEY_EQUIPO, 10/12/2026): solo GET de productos en /leer/tn y /leer/mayo,
    // y de publicaciones de ML en /leer/ml (rutas de ML_EQUIPO).
    // Se revoca sola con "npx wrangler secret delete LECTURA_KEY_EQUIPO", sin tocar LECTURA_KEY.
    // Pedido de Tobias (10/12/2026): el Claude del equipo es el mismo que el del depósito, así que la clave del
    // depósito (DEPOSITO_KEY) también vale como clave del equipo.
    const esEquipo = !esAdmin && !!clave && [env.LECTURA_KEY_EQUIPO, env.DEPOSITO_KEY].some(k => k && clave === String(k).trim());
    const esDeposito = esEquipo && !!env.DEPOSITO_KEY && clave === String(env.DEPOSITO_KEY).trim();
    if (!esAdmin && !esEquipo) return resp({ error: 'no autorizado' }, 401);
    if (req.method !== 'GET') return resp({ error: 'solo lectura' }, 405);
    const path = url.searchParams.get('path') || '';
    if (!path.startsWith('/') || PROHIBIDO.test(path.split('?')[0])) return resp({ error: 'ruta no permitida' }, 400);
    if (esEquipo) {
      if (url.pathname === '/leer/ml') {
        const rutas = esDeposito ? ML_EQUIPO.concat(ML_DEPOSITO) : ML_EQUIPO;
        if (!rutas.some(r => r.test(path))) return resp({ error: esDeposito
          ? 'esta clave solo puede leer publicaciones, ventas y envíos de Mercado Libre: /items/MLA..., /items/bulk?ids=..., /users/277039120/items/search, /categories/MLA..., /orders/search?seller=277039120&..., /orders/123, /packs/123 y /shipments/123'
          : 'esta clave solo puede leer publicaciones de Mercado Libre: /items/MLA..., /items/MLA.../description, /items/bulk?ids=..., /users/277039120/items/search y /categories/MLA...' }, 403);
      } else if (url.pathname !== '/leer/tn' && url.pathname !== '/leer/mayo') return resp({ error: 'esta clave solo sirve para /leer/ml, /leer/tn y /leer/mayo' }, 403);
      else if (!SOLO_PRODUCTOS.test(path)) return resp({ error: 'esta clave solo puede leer /products' }, 403);
    }
    try {
      if (esEquipo) {
        let datos;
        if (url.pathname === '/leer/ml') datos = await mlGet(env, path);
        else if (url.pathname === '/leer/tn') datos = await tnFetch(env, 'GET', path);
        else {
          if (!env.MAYO) return resp({ error: 'falta el service binding MAYO' }, 500);
          const r = await env.MAYO.fetch('https://bot-mayorista/leer/tn?path=' + encodeURIComponent(path), { headers: { 'x-clave': String(env.LECTURA_KEY).trim() } });
          datos = await r.json().catch(() => ({ error: 'respuesta inválida' }));
          if (!r.ok) return resp(datos, r.status);
        }
        return resp(sinCostos(datos));
      }
      if (url.pathname === '/leer/ml') return resp(await mlGet(env, path));
      if (url.pathname === '/leer/ads') {
        const t = await adsFetch(env, 'GET', path, null, url.searchParams.get('v') || '2');
        return new Response(limpio(t.full ?? t.text ?? ''), { status: t.status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      }
      if (url.pathname === '/leer/tn') return resp(await tnFetch(env, 'GET', path));
      if (url.pathname === '/leer/mayo') {
        if (!env.MAYO) return resp({ error: 'falta el service binding MAYO' }, 500);
        const r = await env.MAYO.fetch('https://bot-mayorista/leer/tn?path=' + encodeURIComponent(path), { headers: { 'x-clave': clave } });
        return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      }
      return resp({ error: 'usá /leer/ml, /leer/ads, /leer/tn o /leer/mayo' }, 404);
    } catch (e) { return resp({ error: limpio(e.message || e).slice(0, 500) }, 502); }
  }
  return { handle };
}
