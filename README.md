# stock-alertas

Te avisa por Telegram, al instante, cuando una publicación de Mercado Libre baja del umbral que pusiste en una planilla.

Cómo funciona:

1. ML le avisa al servicio cada vez que cambia una publicación o entra una venta.
2. El servicio lee el stock de esa publicación y lo compara con tu planilla.
3. Si quedó en el umbral o por debajo, te manda un Telegram. Avisa una sola vez por bajada, y otra vez si llega a 0. Cuando reponés, se resetea.
4. Además, cada 30 minutos revisa todo por si ML se olvidó de mandar algún aviso.

Corre en Cloudflare Workers (plan gratis alcanza de sobra). No necesita tu compu prendida.

---

## 1. La planilla de umbrales

Creá un Google Sheets con estas columnas (hay un ejemplo en `umbrales_ejemplo.csv`):

| item_id | variacion_id | umbral | nombre |
|---|---|---|---|
| MLA1111111111 | | 10 | Vasos x 25 |
| MLA2222222222 | 180000000001 | 2 | Globos dorado |

- **item_id**: el MLA de la publicación.
- **variacion_id**: vacío = el umbral vale para la publicación entera (y para cada variación, si tiene). Si lo completás, esa variación usa su propio umbral.
- **umbral**: avisa cuando quedan esa cantidad o menos.
- **nombre**: solo para vos, el servicio no lo usa.

Publicala como CSV: *Archivo > Compartir > Publicar en la Web > elegí la hoja > Valores separados por comas (.csv) > Publicar*. Copiá el link.

Los cambios en la planilla se toman en unos 5 minutos.

## 2. El bot de Telegram

1. En Telegram, hablale a **@BotFather**, mandá `/newbot` y seguí los pasos. Te da un **token**.
2. Abrí el chat con tu bot nuevo y mandale cualquier mensaje (por ejemplo "hola"). Si querés que avise a un grupo, agregá el bot al grupo y escribí algo ahí.

## 3. Subir el servicio a Cloudflare

Necesitás una cuenta gratis en cloudflare.com y Node instalado en la Mac.

```bash
cd stock-alertas
npx wrangler login
npx wrangler kv namespace create KV
```

El último comando te devuelve un `id`. Pegalo en `wrangler.toml` donde dice `PEGAR_ACA_EL_ID_DEL_KV`, y pegá el link del CSV en `SHEET_CSV_URL`.

Cargá los secretos (te pide el valor de cada uno):

```bash
npx wrangler secret put ML_CLIENT_ID        # App ID de tu app de ML
npx wrangler secret put ML_CLIENT_SECRET    # Clave secreta de tu app de ML
npx wrangler secret put TELEGRAM_BOT_TOKEN  # el token de BotFather
npx wrangler secret put ADMIN_KEY           # inventá una clave larga, la usás en los links de abajo
npx wrangler deploy
```

Te devuelve la URL del servicio, algo como `https://stock-alertas.TU-USUARIO.workers.dev`. De acá en adelante la llamo `URL`.

Ahora buscá tu chat de Telegram entrando a:

```
URL/telegram/chats?key=TU_ADMIN_KEY
```

Copiá el número que aparece y cargalo:

```bash
npx wrangler secret put TELEGRAM_CHAT_ID
```

Probá que llegue un mensaje: `URL/test?key=TU_ADMIN_KEY`

## 4. Configurar la app de Mercado Libre

En el DevCenter de ML, editá tu app ("Mis aplicaciones"):

- **URI de redirect**: `URL/auth/callback`
- **URL de notificaciones (callback)**: `URL/ml/notifications`
- **Tópicos**: marcá **Items** y **Orders** (orders_v2).
- Permisos: lectura alcanza para esto.

Guardá y después entrá a:

```
URL/auth/start?key=TU_ADMIN_KEY
```

Te lleva al login de ML. Entrá con la cuenta PLANETA FIESTA y aceptá. El código se canjea solo en el momento, así que no se vence como antes. Tiene que aparecer "Listo, Mercado Libre quedó conectado".

El servicio renueva el acceso solo. Si alguna vez dejara de andar (por ejemplo, si cambiás la clave de la app), repetí este último paso.

## 5. Probar

Entrá a `URL/check?key=TU_ADMIN_KEY`. Revisa todo lo de la planilla y te dice cuántas publicaciones miró y cuántas alertas mandó.

---

## Ajustes

- **Vigilar todo el catálogo**: poné un número en `DEFAULT_THRESHOLD` en `wrangler.toml` (por ejemplo `"3"`) y hacé `npx wrangler deploy`. Las publicaciones que no estén en la planilla usan ese umbral. Vacío = solo las de la planilla.
- **Frecuencia de la revisión completa**: cambiá `crons` en `wrangler.toml`.
- **Ver qué está pasando**: `npx wrangler tail` muestra los registros en vivo.

## Límites a tener en cuenta

- Las alertas miran solo el stock de Mercado Libre.
- Si una publicación de ML tiene variaciones, el stock se mira por variación.
- En Full, `available_quantity` es lo que ML muestra como disponible para vender.
- ML a veces demora o repite avisos. Por eso existe la revisión cada 30 minutos y por eso el servicio no repite alertas.

---

## Sincronización de stock con Tiendanube

Además de avisar, el servicio puede mantener **un solo stock** entre Mercado Libre y Tiendanube.

Cómo funciona:

- Las publicaciones que son el mismo producto forman un **grupo** (varias de ML y una o más variantes de Tiendanube). La lista está en `data/grupos.sql`.
- Cada grupo tiene un stock. Cuando se vende en cualquiera de las dos plataformas, el servicio baja el stock en todas las demás publicaciones del grupo.
- Si subís el stock en ML (desde ML o desde Telegram), se copia a todo el grupo. **ML es la referencia**: si alguien sube el stock a mano en Tiendanube, se vuelve a pisar con el del grupo.
- Las publicaciones en Full no se tocan: ese stock lo maneja ML.
- Se entera por los avisos de ML y de Tiendanube, y cada 10 minutos revisa por si se perdió alguno.

Con `SYNC_MODE = "off"` en `wrangler.toml` no escribe nada. Para encenderlo: `SYNC_MODE = "on"` y `npx wrangler deploy`.

Puesta en marcha (una sola vez):

1. `bash preparar_sync.sh` crea la base de datos, carga los grupos y publica.
2. `URL/sync/simular?key=CLAVE` arma la lista de lo que cambiaría, sin modificar nada.
3. Encender (`SYNC_MODE = "on"` y deploy).
4. `URL/sync/probar?key=CLAVE&grupo=N` sincroniza un solo grupo, para ver que escribe bien. `URL/sync/buscar?key=CLAVE&q=texto` busca el número de grupo.
5. `URL/sync/tn-webhooks?key=CLAVE` le pide a Tiendanube que avise los pedidos.
6. `URL/sync/arrancar?key=CLAVE` pone el stock inicial: cada grupo arranca con el stock más alto que tenga en ML, y se copia a todas sus publicaciones.

Para apagarla: `SYNC_MODE = "off"` y `npx wrangler deploy`. Apagar no deshace lo ya escrito. Para eso está el respaldo:

- Al arrancar, el bot guarda el stock que tenía cada publicación antes de tocarla. `URL/sync/respaldo?key=CLAVE` lo baja como CSV.
- `URL/sync/restaurar?key=CLAVE` (con la sincronización apagada) le devuelve a cada publicación ese stock, incluidas las de Tiendanube que estaban sin control.

`SYNC_MAX` es el stock máximo que puede tener un grupo.

Para ver cómo viene: `URL/sync/estado?key=CLAVE`. Con `SYNC_AVISOS = "1"` manda un Telegram por cada cambio.

Pruebas: `node --no-warnings synctest.mjs`.

---

## Preguntas de compradores de Mercado Libre

El servicio también arma la respuesta a las preguntas que hacen los compradores en las publicaciones.

Cómo funciona:

1. ML avisa cada pregunta nueva (tema `questions`). Cada 15 minutos además busca las que hayan quedado sin responder.
2. El servicio trae la pregunta y la publicación: stock por variante, características, descripción y precios por cantidad.
3. Claude clasifica la pregunta y propone la respuesta, usando solo esos datos y las reglas de `src/preguntas_reglas.js`.
4. El borrador llega al grupo de Telegram de preguntas con dos botones: **Publicar** y **La contesto yo**. Recién se publica en ML cuando alguien toca Publicar.
5. Para corregir, se responde al mensaje del bot con el texto nuevo. El bot pregunta si lo publica y, al confirmar, sale ese texto tal cual.

Las preguntas que son para una persona (reclamos, temas sin definir, datos que no están en la publicación) llegan al grupo sin respuesta propuesta.

Catálogo propio: cuando piden algo que la publicación no tiene (otra temática, otro producto), el bot busca en una lista propia de todas las publicaciones activas (`src/preguntas_catalogo.js`) y, si encuentra algo, ofrece esas publicaciones con su link. Antes de ofrecerlas chequea en ML que sigan activas y con stock. Una respuesta con links del catálogo siempre pasa por aprobación. La lista se renueva sola una vez por día; para armarla en el momento se abre `URL/preguntas/catalogo?key=CLAVE`.

Configuración (en `wrangler.toml`, salvo la clave):

- `PREGUNTAS_MODE`: `"off"` no hace nada, `"on"` lo enciende.
- `PREGUNTAS_CHAT_ID`: id del grupo de Telegram de preguntas.
- `PREGUNTAS_AUTO`: tipos que se publican solos, separados por coma. Vacío = todo pasa por aprobación. Solo se pueden liberar `variantes`, `caracteristicas`, `cantidades` y `tematica`; el resto siempre pasa por una persona. Una respuesta con alguna advertencia nunca sale sola.
- `CLAUDE_MODEL`: modelo de Claude que arma las respuestas.
- Secreto `ANTHROPIC_API_KEY`: `npx wrangler secret put ANTHROPIC_API_KEY`.

En la app de ML hace falta el permiso de comunicaciones pre y post venta (lectura y escritura) y el tema Questions en las notificaciones. Después de cambiar permisos hay que volver a autorizar con `URL/auth/start?key=CLAVE`.

Para probar sin publicar ni avisar a nadie:

- `URL/preguntas/probar?key=CLAVE&item=MLA123&texto=tienen en rojo` muestra qué respondería a esa pregunta en esa publicación.
- `URL/preguntas/probar?key=CLAVE&id=NUMERO` hace lo mismo con una pregunta real, aunque ya esté respondida.
- `URL/preguntas/links?key=CLAVE` chequea que los links del mapa estén activos y con stock.
- `URL/preguntas/buscar?key=CLAVE&q=toy story` muestra qué encuentra el bot en el catálogo propio.
- `URL/preguntas/estado?key=CLAVE` muestra cómo viene.

Para cambiar lo que dice el bot (reglas, mapa de links, ejemplos, temas pendientes) se edita `src/preguntas_reglas.js` y se vuelve a publicar.

Pruebas: `node --no-warnings pregtest.mjs`.

---

## Promociones de Mercado Libre

El servicio también suma las publicaciones a las promociones nuevas que ofrece ML, una vez por día a las 8:10 (Buenos Aires), y manda un resumen por Telegram.

Reglas (están en `src/promos.js`):

- Campañas donde el vendedor pone el precio (la promo propia y las de ML como "Día de la Madre" o "Lo mejor de todos los días"): 10% sobre el precio de lista, o 15% si el título de la publicación o de su familia dice "plato de sitio". Si ese precio queda fuera del rango que permite ML, no hace nada.
- Con aporte de Mercado Libre: acepta la propuesta tal como viene solo si la parte propia es 15% o menos.
- Oferta relámpago: usa el precio tope que permite ML y las unidades mínimas, solo si ese descuento es 15% o menos.
- Nunca más de 15% a cargo propio. Solo crea participaciones nuevas: no modifica ni saca ofertas ya cargadas, y no suma nada a publicidad.
- Cupones, precios competitivos y los demás tipos no los toca. Si la promo propia deja de existir, avisa y no crea otra.

Configuración (en `wrangler.toml`):

- `PROMOS_MODE`: `"off"` no hace nada, `"simular"` arma la lista y manda el resumen sin cargar nada, `"on"` suma de verdad.
- `PROMOS_CHAT_ID`: id del grupo de Telegram de promos, donde llega el resumen. Es un grupo aparte del de stock y del de preguntas, con el mismo bot. En ese grupo, cualquier comando (por ejemplo `/promos`) muestra el último resumen; no acepta órdenes de stock.
- `PROMOS_PROPIA`: id de la promo propia.
- `PROMOS_PRUEBA`: con un número (por ejemplo `"5"`), en modo `"on"` suma como mucho esa cantidad por promo en cada corrida y el resto lo deja simulado. Vacío = sin límite.

Como el plan gratis corta en 50 pedidos por ejecución, la corrida avanza de a pasos: un cron de cada minuto entre las 8 y las 11 la va empujando y guarda en la base por dónde va.

Páginas de control:

- `URL/promos/simular?key=CLAVE` arma ahora la lista de lo que sumaría, sin cargar nada.
- `URL/promos/correr?key=CLAVE` suma ahora (solo con `PROMOS_MODE = "on"`).
- `URL/promos/estado?key=CLAVE` muestra cómo está y el último resumen.
- `URL/promos/detalle?key=CLAVE&estado=error` lista las de la última corrida por estado (`ok`, `sim`, `skip`, `error`).
- `URL/promos/explorar?key=CLAVE` muestra qué promos y propuestas devuelve ML, sin tocar nada.
- `URL/promos/ajustar?key=CLAVE` baja el precio, dentro de la promo propia, de las publicaciones de la lista `src/promos_ajustes.js` (publicación y precio final). Primero se toca "Ver qué cambiaría" y recién después "Aplicar los cambios". Solo baja precios: si hoy ya está más barata, o la baja es de más de 12%, no la toca y lo avisa. Si la publicación todavía no estaba en la promo propia, la suma con ese precio. Cada cambio queda registrado en la base (tabla `promo_ajuste`). Para otra lista se reemplaza ese archivo y se vuelve a publicar.
- `URL/promos/ver?key=CLAVE&item=MLA123` muestra las promos de una publicación.

En la app de ML puede hacer falta el permiso de promociones. Si el resumen dice que ML rechazó la consulta (403), hay que activarlo en el DevCenter y volver a autorizar con `URL/auth/start?key=CLAVE`.

Pruebas: `node --no-warnings promotest.mjs`.

## Agregar variantes (30/11/2026)
`/publicaciones/variantes?key=...` (src/publicaciones_variantes.js): una línea por variante `MLA_destino;Nombre;MLA_origen;id_variante_origen`. Crea la variante con stock 0, mismo precio y las fotos de la variante de origen. Manda todas las variantes existentes con su id para que ML no borre ninguna. Primero "Revisar", después "Crear variantes".

## Publicación nueva copiando otra (30/11/2026)
`/publicaciones/nueva?key=...` (src/publicaciones_nueva.js): copia categoría, precio, tipo, envío, atributos y descripción de una publicación y crea una NUEVA (no de catálogo) con una sola variante, usando las fotos de una variante de origen. Campos: origen, variante, título, nombre de variante y stock inicial.

## Dejar una sola variante (30/11/2026)
`/publicaciones/dejar?key=...` (src/publicaciones_dejar.js): línea `MLA;id_variante_que_queda`. Pone en 0 el stock de las demás variantes (no las borra), guarda el stock anterior en KV (`dejar_respaldo_MLA...`) y tiene botón Restaurar.

## /img/ml (9/12/2026)
GET /img/ml/D_xxx-I.jpg devuelve una foto pública de Mercado Libre (http2.mlstatic.com). Sin clave, solo nombres de archivo de fotos de ML. La usa Claude para armar miniaturas en los dashboards.
