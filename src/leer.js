// leer.js: acceso de SOLO LECTURA para que Claude saque datos sin deploy (pedido de Tobias, 6/11/2026).
// Usa una clave aparte (secreto LECTURA_KEY), distinta de ADMIN_KEY: con ella solo se puede LEER, nunca cambiar nada.
// La clave va en el encabezado "x-clave" (no en la URL).
//   GET /leer/ml?path=/orders/search?seller=...     -> GET a la API de Mercado Libre
//   GET /leer/ads?path=/advertising/...&v=2         -> GET a la API de publicidad de ML
//   GET /leer/tn?path=/orders?...                   -> GET a la API de Tiendanube
//   GET /leer/mayo?path=/orders?...                 -> GET a la Tiendanube MAYORISTA, por el worker bot-mayorista (service binding MAYO)
// Bloquea rutas de credenciales (oauth, tokens).

const PROHIBIDO = /oauth|token|secret|password|auth/i;

export function makeLeer(d) {
  const { mlGet, adsFetch, tnFetch } = d;
  const limpio = s => String(s).replace(/access_token=[^&"\s\\]+/g, 'access_token=OCULTO');
  const resp = (obj, status = 200) => new Response(limpio(JSON.stringify(obj)), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

  async function handle(req, env, url) {
    const clave = req.headers.get('x-clave') || '';
    if (!env.LECTURA_KEY || clave !== env.LECTURA_KEY) return resp({ error: 'no autorizado' }, 401);
    if (req.method !== 'GET') return resp({ error: 'solo lectura' }, 405);
    const path = url.searchParams.get('path') || '';
    if (!path.startsWith('/') || PROHIBIDO.test(path.split('?')[0])) return resp({ error: 'ruta no permitida' }, 400);
    try {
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
