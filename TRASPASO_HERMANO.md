# Traspaso: bot stock-alertas de PlanetaFiesta (actualizado al 17/12/2026)

Este documento es para el Claude del hermano de Tobias. Leelo entero antes de tocar algo.

## Dónde está el código (desde el 17/12/2026: GitHub)

- El código vive en GitHub: **https://github.com/nachoyapur/alibot** (repo privado). Esa es la copia que manda, siempre igual a lo que está publicado.
- No hace falta que Tobias te pase la carpeta. La primera vez: `git clone https://github.com/nachoyapur/alibot.git ~/Documents/stock-alertas`.
- **Antes de tocar algo:** `cd ~/Documents/stock-alertas && git pull`.
- **Después de cada deploy:** `git add -A && git commit -m "qué cambió" && git push`, así Tobias (y su Claude) tienen lo mismo. Si no se sube, el próximo deploy de Tobias pisa tus cambios, y al revés.
- Si `git pull` dice que hay cambios cruzados, no forzar nada: avisarle a Tobias. Después leé, en la misma carpeta, `README.md`, `traspaso_stock_alertas.md` (Mercado Libre: stock y preguntas) y `traspaso_sync_stock.md` (sincronización ML ↔ Tiendanube).

## Qué es

- Worker de Cloudflare `stock-alertas`: https://stock-alertas.pfstock.workers.dev
- Las tareas largas avanzan de a pasos (un poco por minuto, con los crons) y guardan por dónde van.
- Datos: base D1 `stock-sync` (binding `DB`) y un KV (binding `KV`).
- Toda la configuración está en `wrangler.toml` (variables y crons). Las rutas están en `src/index.js`.
- Es un solo worker para dos cosas:
  1. **Mercado Libre** (vendedor 277039120): alertas de stock por Telegram, bot de preguntas, promos diarias, relámpago propias, publicidad (Mercado Ads).
  2. **Tiendanube minorista** (planetafiesta.com.ar, app a medida "Bot STOCK"): títulos, URLs, precios promocionales, SEO, ventas y el pop-up de newsletter.

## Reglas de trabajo

- **Nunca pedir ni pegar claves en el chat** (client secret, tokens, ADMIN_KEY, HERMANO_KEY, API keys). Los secretos se cargan con `npx wrangler secret put NOMBRE` y la Terminal los pide.
- **Antes de cambiar un archivo:** dejar una copia `.bak-AAAAMMDD` al lado, después `node --check src/index.js` y correr las pruebas que correspondan (`pregtest.mjs`, `synctest.mjs`, `promotest.mjs`, `test_titulos.mjs`, `test_urls.mjs`, `test_sueltos.mjs`).
- **Deploy:** `cd ~/Documents/stock-alertas && git pull && npx wrangler deploy && git push` (después de hacer commit de lo tuyo).
- **No hacer deploy a la mañana (hasta ~11)**, porque corre la carga diaria de promos de ML, salvo que no haya cambios pendientes de otro lado.
- **Una sola copia manda: la de GitHub.** Siempre `git pull` antes y `git push` después (ver arriba).
- **No tocar lo que no se pidió:** alertas de stock, bot de preguntas y promos de ML están funcionando.
- **La sincronización de stock está APAGADA** (`SYNC_MODE = "off"`) y nunca escribió stock real. No prenderla sin que Tobias lo pida.
- Español simple y directo, sin guiones largos.

## Claves para entrar a las páginas

- `ADMIN_KEY`: abre todo. Es de Tobias.
- `LECTURA_KEY` (archivo `.clave_lectura`, no está en GitHub): solo lectura con el encabezado `x-clave`. Tobias te la pasa por fuera del chat si la necesitás.
- `HERMANO_KEY`: abre las páginas de Tiendanube (`/titulos`, `/titulos/...`, `/precios/...`, `/seo/...`, `/popup/estado`) y, desde el 26/11, las de Mercado Libre: `/promos/...`, `/publicaciones/...`, `/publicidad/...` y `/ventas/...`. **No** abre la sincronización de stock (`/sync/...`), el login de ML o Tiendanube (`/auth/...`, `/tn/start`), Telegram ni el diagnóstico.
- Se usan agregando `?key=CLAVE` al final del link.

## Mercado Libre: lo que hay (con HERMANO_KEY)

Todas las páginas que cambian algo tienen primero un botón que solo muestra (Ver / Simular) y otro que aplica. Ante la duda, Ver.

### Promos (`src/promos*.js`, `relampago_propias.js`)
- La carga diaria corre sola desde las 7:00 y manda el resumen al grupo de Promos de Telegram. Promo propia: `PROMOS_PROPIA` en `wrangler.toml` ("promo general", C-MLA2060903).
- Reglas desde el 14/12/2026: en campañas de precio libre (promo propia, NAVIDAD, VERANO, etc.) siempre se intenta **5%**; puede ir hasta 15% solo para quedar en 499/999 o entrar en el rango que pide ML. Platos de sitio e individuales: 15% a 18%. Nunca menos de 5%. Con aporte de ML: parte propia hasta 15% en platos de sitio e individuales, 10% en el resto.
- Escalones de envío de ML (`zonasEvitar` en `promos.js`): si el precio cae justo arriba de un escalón ($15.000, $24.000, $33.000, $50.000), se baja al 999 de abajo, aunque pase el tope (hasta 20%). Tobias lo aprobó: gana más que pagando el envío.
- **Todas las promos de una publicación tienen que tener el mismo precio:** ML muestra la más barata, así que una promo más barata le gana a las demás (17/12/2026).
- ML no deja SUBIR el precio de una oferta ya cargada: hay que sacarla de la promo y volver a sumarla. En publicaciones con variantes, ML tarda unos minutos en procesar la baja (error OFFER_SIBLING_CREATION_IN_PROCESS): esperar y reintentar.
- `/promos/correr`: la misma corrida a mano (carga de verdad). `/promos/simular`: igual pero sin cargar nada.
- `/promos/relampagos`: relámpago propias: **30 unidades** (o lo que tenga, mínimo 5), 5% a 12% (platos de sitio e individuales 15% a 18%). Corre sola cada día para el día siguiente; desde la página se puede cargar o volver a correr una fecha. ML rechaza muchas con "No candidates found": es normal.
- **Las relámpago NO se pueden borrar por la API:** ML responde OK pero no las borra (probado el 17/12/2026). Se borran desde la Central de promociones de ML ("Dejar de participar"); en publicaciones con variantes, borrar una saca todas las de la familia.
- `/promos/flujo`: pegar `MLA;precio de lista esperado;precio final[;mínimo]`. Pasos: 1 sacar promos, 2 cambiar precio de lista, 3 chequear, 4 aplicar promo propia, 5 sacar relámpagos con poco descuento, 6 crear relámpagos hasta una fecha. ML no deja modificar relámpagos, solo borrarlas.
- `/promos/ajustar`: baja el precio dentro de la promo propia para las listas de `promos_ajustes*.js`.
- `/promos/cuotas`: listado de cuotas.

### Publicaciones
- `/publicaciones/acciones`: pegar `MLA;acción` con `clasica`, `premium`, `sacar_cuotas`, `pausar`, `activar`. Ver y después Aplicar.
- `/publicaciones/exportar`: baja todas las publicaciones (CSV y JSON).
- `/publicaciones/familias`: qué MLA son variantes de la misma publicación madre (family_id).

### Publicidad (Mercado Ads)
- `/publicidad/reporte`: el reporte diario (también llega solo a Telegram).
- `/publicidad/exportar`: campanas.csv, anuncios.csv y anuncios_catalogo.csv (solo lectura).
- `/publicidad/campanas`: tabla de campañas con ROAS/ACOS y métricas de 7 y 14 días. **La escritura no anda:** ML responde 401 "User does not have permission to write" porque la app no está habilitada para escribir en Ads. Los cambios de campañas se hacen a mano en Mercado Ads.
- La "campaña" 301168945 no es una campaña: ahí ML deja los anuncios que no están en ninguna.

### Ventas
- `/ventas/semana?desde=AAAA-MM-DD&hasta=AAAA-MM-DD`: ventas de Tiendanube por variante.

### Telegram (mismo bot para todo)
- Grupo **Preguntas**: llegan los borradores de respuesta a preguntas de ML con botones Publicar / La contesto yo / Armar de nuevo. Responder al mensaje con otro texto lo corrige. Tobias tiene que sumarlo al grupo.
- Grupo **Promos**: resúmenes diarios de promos, relámpagos y publicidad. Tobias tiene que sumarlo.
- Comandos de stock (`/stock MLA... +N`, `/ayuda`): solo desde chats autorizados. Para habilitar al hermano: que le escriba `/start` al bot, el bot le contesta "Este chat no está autorizado. Su id es: NÚMERO", y ese número se agrega en `COMMAND_CHAT_IDS` de `wrangler.toml` separado por coma (ej. `"6620570367,NÚMERO"`) y deploy. Puede dar órdenes pero no recibe las alertas.

## Tiendanube minorista: lo que hay

### Títulos (`src/titulos.js`, `titulos_sueltos.js`, `titulos_urls.js`, `lote.js`)
- `/titulos?key=...&lote=min-...` cambia títulos en masa por lote. Primero simula, después aplica con un botón y guarda respaldo para restaurar.
- `/titulos/sueltos` cambia títulos sueltos dejando la URL igual.
- `/titulos/urls` restaura URLs viejas.
- **Cuidado:** si se cambia el nombre de un producto por la API, Tiendanube regenera la URL. Hay que mandar `{name, handle}` juntos, o volver a poner el handle después. Ya pasó una vez y se rompieron cientos de links.

### Importaciones por CSV (las hace Tobias a mano en Tiendanube)
- Siempre armarlas desde un **export nuevo**: la importación empareja por "Identificador de URL", y si la URL no existe **crea un producto nuevo**. Así se duplicaron 89 productos una vez.
- Mandar solo las columnas necesarias: `Identificador de URL`, `Nombre`, las propiedades de variantes (`Nombre/Valor de propiedad 1-3`) si hay variantes, y la columna que se cambia.
- Formato: latin-1, separador `;`, una fila por variante, y los datos del producto solo en la primera fila.
- Las categorías van separadas por coma, con este formato exacto: `Comprar por Celebración  > Navidad > Todos los productos`, con **dos espacios** después de "Celebración". Al importar, la columna Categorías **reemplaza** las que tenía el producto.

### Reglas de títulos ya aplicadas (17/11/2026)
- Kits de vajilla: "p/ X Personas" al final, según la cantidad de **platos**.
- "Papá Noel | Santa" siempre así.
- "Kit de Mesa Navidad" y "Navidad" siempre con mayúscula.
- El título SEO usa "p/ X Personas", máximo 70 caracteres.
- Tildes, unidades y medidas **todavía no** se cambiaron: Tobias quiere ir de a poco.

### Precios promocionales (`src/promos_tn.js`)
- `/precios/promo?key=...` muestra una tabla con los productos de la lista `LOTE` (en el mismo archivo) y dos botones: **Aplicar** y **Restaurar**.
- Solo carga la promo si el precio normal coincide con el esperado (`base`). Guarda en el KV cómo estaba antes, para poder restaurar.
- Para una tanda nueva: cambiar `LOTE` (handle, nombre, base, promo, nota), hacer deploy y abrir la página.
- Las promos se cargan a **precio redondo sin centavos** (por ejemplo $4.949, no $4.949,10).

### Pop-up de newsletter (`src/popup.js`, `popup_fondo.js`)
- Se carga en la tienda desde Google Tag Manager (GTM-TQPCLPGG) con `<script src="https://stock-alertas.pfstock.workers.dev/popup.js" async></script>`.
- Carga los mails directo en la lista de Perfit `PERFIT_LISTA` por API, **sin doble confirmación**. La casilla "No quiero recibir mensajes promocionales" no carga el mail en la lista, pero igual muestra el código.
- El cupón cambia según el día. Todo se configura en `wrangler.toml`:
  - `POPUP_SEMANA`: cupón de cada día, de lunes a sábado. Actualmente: lunes y viernes 3K26, martes y jueves PF2026, miércoles y sábado 6K26.
  - `FINDE_*`: el domingo, FINDE26 ($5.000).
  - `POPUP_TANDAS`: fechas puntuales, que le ganan al día de la semana.
  - Cada cupón lleva `cupon`, `titulo`, `condicion` y, si se quiere, `color`, `colorTag` y `colorTitulo`.
- Todos muestran "SOLO HOY [DÍA]" y una cuenta regresiva hasta las 23:59 de Buenos Aires.
- **El texto tiene que ser verdad:** el mínimo y el monto que dice el pop-up tienen que coincidir con el cupón real de Tiendanube. Nada de urgencia falsa.
- Los cupones de Tiendanube **no tienen fecha de vencimiento**, porque se repiten cada semana.
- `/popup/estado?key=...` muestra si la API key de Perfit anda, si encuentra la lista y los errores recientes.
- Wrangler envuelve las funciones con `__name()`. Por eso el script del navegador define `var __name=function(f){return f}` antes del código. No sacarlo.

### Otros
- `/seo/urls`, `/ventas/semana?desde=&hasta=` (ventas por variante) y `/relevamiento`.
- Lectura sin deploy: `src/leer.js` (`/leer/ml`, `/leer/ads`, `/leer/tn`) con la clave `LECTURA_KEY` en el encabezado `x-clave`. Solo lee, no cambia nada.

## Secretos que existen (no están en ningún archivo)

ML_CLIENT_ID, ML_CLIENT_SECRET, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ADMIN_KEY, ANTHROPIC_API_KEY, PERFIT_API_KEY, TN_TOKEN, TN_STORE_ID, LECTURA_KEY, HERMANO_KEY.

## Hay otro worker

`bot-mayorista` (https://bot-mayorista.pfstock.workers.dev) es para la **Tiendanube mayorista**: cambios masivos de títulos, descripciones y URLs. Está en otra carpeta y usa sesión con cookie. No mezclarlo con este.
