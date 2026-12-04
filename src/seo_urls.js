// seo_urls.js: cambia la URL (handle) de productos de Tiendanube según una lista fija.
// Pedido de Tobias el 21/10/2026 (posicionamiento en Google e IAs): URLs que nombraban otro producto o decían "copia".
//
// Ruta (con ?key=):
//   GET /seo/urls?key=            -> SIMULA: muestra qué haría, no cambia nada.
//   GET /seo/urls?key=&modo=aplicar -> cambia las URLs en Tiendanube.
// Solo toca el campo handle de los productos de la lista. No toca nombre, precio, stock ni descripción.
// Las redirecciones 301 de la URL vieja a la nueva se cargan a mano en Tiendanube (Configuración > Redireccionamientos 301).

export function makeSeoUrls(deps) {
  const { tnFetch } = deps;

  // [URL vieja, URL nueva]
  const LISTA = [
    ["guirnalda-de-lamparas-de-papel-argentina-18-un-ocd9p", "guirnalda-de-lamparas-de-papel-18-un-rosa-rosa-claro-lila"], // Guirnalda de Lamparas de Papel 18 un Rosa - Rosa Claro - Lila,
    ["kit-cumpleanos-fucsia-lila", "kit-cumpleanos-violeta"], // Kit Cumpleaños Violeta,
    ["plato-de-sitio-pink-party-copia-1y3hx", "plato-de-sitio-ondas-rosa-mono-coquette"], // Plato De Sitio Ondas Rosa Moño Coquette,
    ["plato-metalizado-con-borde-23-cm-dorado-plateado-rojo-x10-un-efirr", "plato-metalizado-con-borde-23-cm-plateado"], // Plato Metalizado con borde 23 CM Plateado,
    ["servilleta-tissue-negro-x20", "servilleta-tissue-coral-x20"], // Servilleta Tissue Coral X20,
    ["cuchara-bio-descartable-sustentable-x25-unidades-copia", "cuchillo-biodegradable-sustentable-x25-unidades"], // cuchillo Biodegradable sustentable x25 unidades,
    ["anteojo-corazon-x1-copia", "anteojo-corazon-surtido-x10"], // Anteojo Corazon Surtido x10,
    ["anteojo-luz-led-corazon-verde", "anteojo-luz-led-corazon"], // Anteojo Luz Led Corazón,
    ["anteojo-raya-verde", "anteojos-rayas-varias-formas-x12"], // Anteojos Rayas Varias Formas x12,
    ["antifaz-gibre-calado-turquesa", "antifaz-gibre-calado-varios-colores-x1-un"], // Antifaz Gibre Calado Varios colores x1 un,
    ["antifaz-holografico-mariposa-doble-fucsia", "antifaz-holografico-mariposa-doble-varios-colores-x1-un"], // Antifaz Holografico Mariposa Doble Varios Colores x1 un,
    ["cucharas-rosa-con-glitter-x12-un-15xp4", "cucharas-18-cm-con-glitter-x12-un-varios-colores"], // Cucharas 18 cm con Glitter x12 un Varios Colores,
    ["galera-baja-verde-fluo-con-estrella", "galera-baja-colores-fluo-con-estrella-x1-un"], // Galera Baja Colores Fluo Con Estrella x1 un,
    ["globo-estrella-metalizado-10-x1-un-rosa", "globo-estrella-metalizado-10-pulgadas-x1-un"], // Globo Estrella Metalizado 10" x1 Un,
    ["gorro-tanguero-fucsia", "gorro-tanguero-colores-x1-un"], // Gorro Tanguero Colores x1 un,
    ["guirnalda-colgante-rojo-20-cm", "guirnalda-esfera-colgante-25-cm"], // Guirnalda Esfera Colgante 25 Cm,
    ["guirnalda-esfera-rojo-grande-23-cm", "guirnalda-esfera-grande-22-5-cm"], // Guirnalda Esfera Grande 22,5 Cm,
    ["mantel-plastico-cuadrille-rojo-x1-un-copia-11typ", "mantel-plastico-cuadrille-rojo-x1-un"], // Mantel Plastico Cuadrille Rojo x1 un,
    ["mascara-plastica-purga-god-verde", "mascaras-de-la-purga-varios-modelos"], // Mascaras de "La Purga" Varios Modelos,
    ["mascara-el-guason-halloween-copia", "mascaras-halloween-varios-disenos-x1-un"], // Máscaras Halloween Varios Diseños x1 un,
    ["pinata-dinosaurio-copia", "pinata-dinosaurio-bebe"], // Piñata Dinosaurio Bebé,
    ["pinata-sirenita-copia", "pinata-sirenita-nina"], // Piñata Sirenita Niña,
    ["porra-naranja-x2-u", "porras-de-colores-x2-un"], // Porras de Colores x2 un,
    ["servilleta-airlad-simil-tela-1-8-premium-blanca-x-20un-copia", "servilleta-airlaid-similar-tela-1-8-premium-estampado-navidad-ano-nuevo-20-un"], // Servilleta Airlaid Similar Tela 1/8 Premium Estampado Navidad Año Nuevo 20 Un,
    ["sombrero-bruja-halloween-fucsia", "sombrero-bruja-estrellas-halloween-x1-un"], // Sombrero Bruja Estrellas Halloween x1 un
  ];

  function texto(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    return v.es || Object.values(v)[0] || '';
  }

  async function todosLosHandles(env) {
    const mapa = new Map();
    for (let page = 1; page <= 30; page++) {
      const list = await tnFetch(env, 'GET', `/products?page=${page}&per_page=200&fields=id,name,handle`);
      const prods = Array.isArray(list) ? list : [];
      for (const p of prods) mapa.set(texto(p.handle), { id: p.id, nombre: texto(p.name) });
      if (prods.length < 200) break;
    }
    return mapa;
  }

  async function urls(env, modo) {
    const aplicar = modo === 'aplicar';
    const mapa = await todosLosHandles(env);
    const filas = [];
    for (const [vieja, nueva] of LISTA) {
      const p = mapa.get(vieja);
      if (!p) {
        filas.push({ vieja, nueva, resultado: mapa.has(nueva) ? 'ya estaba cambiada' : 'no encontré el producto con esa URL' });
        continue;
      }
      if (mapa.has(nueva)) {
        filas.push({ vieja, nueva, producto: p.nombre, resultado: 'NO se cambia: la URL nueva ya la usa otro producto' });
        continue;
      }
      if (!aplicar) {
        filas.push({ vieja, nueva, producto: p.nombre, resultado: 'se cambiaría' });
        continue;
      }
      try {
        const r = await tnFetch(env, 'PUT', `/products/${p.id}`, { handle: { es: nueva } });
        const quedo = texto(r && r.handle);
        filas.push({ vieja, nueva, producto: p.nombre, resultado: quedo === nueva ? 'cambiada' : `Tiendanube la dejó como: ${quedo}` });
      } catch (e) {
        filas.push({ vieja, nueva, producto: p.nombre, resultado: 'error: ' + (e.message || e) });
      }
    }
    return { modo: aplicar ? 'aplicar' : 'simular', total: filas.length, filas };
  }

  return { urls };
}
