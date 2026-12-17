# stock-alertas (bot de PlanetaFiesta): leer antes de hacer cualquier cosa

Worker de Cloudflare `stock-alertas` (https://stock-alertas.pfstock.workers.dev) para Mercado Libre (vendedor 277039120) y la Tiendanube minorista de PlanetaFiesta. Lo usan Tobias y su hermano (GitHub: nachoyapur), cada uno con su Claude.

## Qué leer y en qué orden
1. `TRASPASO_HERMANO.md`: reglas de trabajo, claves, cómo trabajar con GitHub, reglas de promos vigentes y páginas de cada función.
2. `docs/COMO_FUNCIONA.md`: explicación larga de todo el bot (qué hace solo, promos, Panel PF, depósito, administración, Telegram, seguridad y qué hacer si algo falla).
3. `README.md`, `traspaso_stock_alertas.md` (stock y preguntas de ML) y `traspaso_sync_stock.md` (sincronización ML ↔ Tiendanube, APAGADA).
4. Para una función puntual: el comentario del principio de cada archivo de `src/` explica qué hace, sus rutas y sus reglas. Las rutas están todas en `src/index.js`; la configuración y los crons en `wrangler.toml`.

## Reglas que no se rompen
- `git pull` antes de tocar algo; después de cada deploy, commit y `git push`. GitHub (nachoyapur/alibot) es la copia que manda.
- Nunca pedir ni pegar claves en el chat. Los secretos se cargan con `npx wrangler secret put NOMBRE`.
- Antes de cambiar un archivo: copia `.bak-AAAAMMDD` al lado, `node --check` y las pruebas (`*test*.mjs`).
- Nada que escriba en ML o Tiendanube sin ver antes la lista (las páginas tienen Ver/Simular y después Aplicar).
- No tocar lo que no se pidió. La sincronización de stock está apagada.
- Español simple y directo, sin guiones largos. Los problemas, al principio de la respuesta.

## Mapa de archivos (src/)
Mercado Libre
- `promos.js`: carga diaria de promos (7:00). `promos_reprecio.js`: aplica reglas nuevas a lo ya cargado. `promos_alinear.js`: mismo precio en todas las promos de una publicación. `promos_flujo.js`, `promos_ajustes*.js`: reacomodar precios por listas. `promos_api.js`: lectura de promos.
- `relampago_propias.js`: relámpagos propias diarias (30 u.). `relampago_prueba.js`: prueba de una relámpago.
- `preguntas.js` (cómo), `preguntas_reglas.js` (qué dice), `preguntas_catalogo.js` (catálogo para ofrecer otras publicaciones): bot de preguntas.
- `mensajes.js`: avisa cambios que piden los compradores en posventa.
- `publicaciones_*.js`: acciones puntuales, exportar, familias, cuotas, duplicar publicación (`nueva`), agregar variantes, dejar una sola variante con stock.
- `publicidad*.js`: Mercado Ads (reporte diario, exportar, métricas, campañas, pausar).
- `stock_lote.js`: cambiar stock de muchas publicaciones. `sync.js`: sincronización ML ↔ TN (apagada).
- `deposito.js`, `deposito_panel.js`: herramientas del depósito (tipo de envío de cada pedido, tablero de cambios).
Tiendanube
- `titulos*.js`, `lote.js`, `unidades.js`, `seo_urls.js`: cambios masivos de títulos, URLs y unidades.
- `promos_tn.js`: precios promocionales. `ventas.js`: ventas por semana.
- `popup.js`, `popup_fondo.js`, `banners.js`: pop-up de newsletter con cupón del día y banners con productos marcados.
- `carritos.js`: recordatorio de carrito abandonado por WhatsApp. `envios_hoja.js`: llena la planilla ENVÍOS X DIA.
- `mayo_perfit.js`: clientes de la mayorista a Perfit. `imagenes.js`: imágenes para mails de Perfit.
General
- `index.js`: rutas, crons y Telegram. `panel.js`, `panel_extra.js`: Panel PF (gestionpf.com.ar) para el equipo. `salud.js`: monitoreo y parte diario. `leer.js`: lectura con LECTURA_KEY.

## Otro worker
`bot-mayorista` (Tiendanube mayorista) está en otro repo/carpeta. No mezclarlos.
