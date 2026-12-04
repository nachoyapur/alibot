// promos_api.js: lectura genérica de la API de promociones de ML, SOLO GET (pedido de Tobias, 4/11/2026).
// Sirve para averiguar cómo guarda ML una promo sin tener que programar ni hacer deploy cada vez.
//
// Páginas (con ?key=):
//   /promos/api?path=/seller-promotions/...   -> devuelve lo que responde ML a ese GET (solo /seller-promotions/ e /items/)
//   /promos/campana?id=MLA1848039             -> prueba las formas posibles de leer una campaña propia y sus publicaciones

const PERMITIDO = /^\/(seller-promotions|items)\//;

export function makePromosApi(d) {
  const { mlGet } = d;
  const limpio = x => JSON.parse(JSON.stringify(x ?? null).replace(/access_token=[^&"\\]+/g, 'access_token=OCULTO'));
  const intento = async (env, path) => {
    try { return { path, ok: true, data: limpio(await mlGet(env, path)) }; }
    catch (e) { return { path, ok: false, error: String(e.message || e).replace(/access_token=[^&"\s]+/g, 'access_token=OCULTO').slice(0, 300) }; }
  };

  async function api(env, path) {
    if (!path || !PERMITIDO.test(path)) return { error: 'Solo se permiten GET a /seller-promotions/ o /items/' };
    return intento(env, path.includes('app_version') ? path : path + (path.includes('?') ? '&' : '?') + 'app_version=v2');
  }

  async function campana(env, id) {
    const base = String(id || '').trim().toUpperCase().replace(/^(C-|P-|LGH-)/, '');
    const ids = [base, 'C-' + base, 'P-' + base, 'LGH-' + base];
    const tipos = ['LIGHTNING', 'SELLER_CAMPAIGN', 'PRICE_DISCOUNT'];
    const out = [];
    for (const x of ids) for (const t of tipos) {
      const r = await intento(env, `/seller-promotions/promotions/${x}?promotion_type=${t}&app_version=v2`);
      out.push(r);
      if (r.ok) {
        out.push(await intento(env, `/seller-promotions/promotions/${x}/items?promotion_type=${t}&app_version=v2&limit=5`));
        return { encontrada: x + ' (' + t + ')', intentos: out };
      }
      if (out.length >= 14) break;
    }
    return { encontrada: null, intentos: out };
  }
  return { api, campana };
}
