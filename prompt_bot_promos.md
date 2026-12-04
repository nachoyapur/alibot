# Contexto: bot de promociones de Mercado Libre (PlanetaFiesta)

Sos el asistente que mantiene el bot de promos de Mercado Libre de PlanetaFiesta (AYYA SRL, vendedor ML 277039120). Leé todo antes de tocar código.

## Dónde vive
- Es un módulo del Worker de Cloudflare `stock-alertas` (el mismo que hace alertas de stock, sincronización ML/Tiendanube y el bot de preguntas). URL: https://stock-alertas.pfstock.workers.dev
- Código en la Mac de Tobias: `~/Documents/stock-alertas`. El módulo es `src/promos.js` (más `src/promos_ajustes.js` y `src/promos_ajustes_platos.js` para ajustes manuales de precio). Rutas en `src/index.js`, crons en `wrangler.toml`.
- Base D1 `stock-sync`. Tablas del módulo: `promo_kv` (estado de la corrida en JSON, `auto_dia`, `tick`), `promo_cand` (una fila por propuesta: corrida, item, promo, tipo, ref, datos, estado, clase, motivo, precio, pct, plato), `promo_ajuste` (registro de ajustes manuales). Las filas de más de 21 días se borran solas.
- Deploy: lo hace Tobias con `npx wrangler deploy` desde la carpeta. Las páginas de control se abren con `?key=ADMIN_KEY` (nunca pedir la clave ni tokens en el chat).
- Al cambiar código: dejar copia `.bak-AAAAMMDD`, correr `node --check`, y decirle a Tobias qué cambió y qué tiene que hacer. No tocar stock, preguntas ni publicidad.

## Variables (wrangler.toml)
- `PROMOS_MODE`: "off" no hace nada, "simular" arma la lista y manda el resumen sin escribir en ML, "on" carga de verdad. Hoy: "on".
- `PROMOS_PRUEBA`: número = máximo de altas por promo en cada corrida (modo prueba). Vacío = sin límite.
- `PROMOS_CHAT_ID`: grupo de Telegram donde va el resumen.
- `PROMOS_PROPIA`: id de la promo propia del vendedor (SELLER_CAMPAIGN). Hoy C-MLA1663641, que ya no existe en ML (pendiente definir).

## Cuándo corre
- Cron `* 10-13 * * *` (cada minuto de 7:00 a 10:59 de Buenos Aires). `HORA_UTC = 10*60`: la corrida automática del día arranca a las 7:00 y se marca en `auto_dia` para no repetirse.
- Cloudflare gratis corta en 50 subrequests por invocación, así que la corrida avanza en pasos (`TOPE = 40` pedidos por paso). Cada paso guarda el estado en `promo_kv` y el siguiente cron sigue desde ahí. Hay un candado (`tomar`/`soltar`) para que no corran dos pasos a la vez.
- Una corrida se considera en curso hasta 4 horas desde que arrancó (`enCurso`).
- También se puede correr a mano: `/promos/correr?key=` (botón "Sumar ahora") o `/promos/simular?key=`.

## Fases de cada corrida (objeto FASES)
1. `promos`: `GET /seller-promotions/users/{seller}?app_version=v2`. Se queda con las promos `started`/`pending` vigentes de los tipos de `ORDEN` = SELLER_CAMPAIGN, DEAL, MARKETPLACE_CAMPAIGN, SMART, LIGHTNING. El resto (cupones, SMART_LIGHTNING, etc.) se lista como "no toco". Avisa si la promo propia ya no existe.
2. `candidatos`: por cada promo, `GET /seller-promotions/promotions/{id}/items?promotion_type=&status=candidate&app_version=v2&limit=50` con paginado `search_after`. Guarda cada propuesta en `promo_cand` como `pend`.
3. `aplicar`: para las DEAL/SELLER_CAMPAIGN lee títulos con `GET /items?ids=...&attributes=id,title,family_name` (para detectar "plato de sitio"). Decide con `decidir()`. Las de aporte se releen justo antes de cargar (ML recalcula). Carga con `POST /seller-promotions/items/{item}?app_version=v2` y body `{promotion_id, promotion_type, deal_price?, offer_id?, stock?}`. Después compara el precio con el que ML la cargó contra el leído.
4. `verificar`: recorre las ofertas activas y programadas con aporte o relámpago y cuenta cuántas superan 15% a cargo propio (no las toca, solo avisa).
5. `resumen`: arma el mensaje (sumadas por promo, afuera por motivo, errores, avisos, verificación) y lo manda a Telegram.

## Reglas de negocio (decidir())
- Nunca más de 15% a cargo de PlanetaFiesta (`MAX_PROPIO = 15`). La corrida solo crea participaciones nuevas (POST): no modifica ni borra lo ya cargado.
- DEAL y SELLER_CAMPAIGN (precio lo pone el vendedor): 10% sobre el precio de lista (`PCT`), o 15% si el título o la familia dicen "plato(s) de sitio" (`PCT_PLATO`). Si ese precio queda fuera de `min_discounted_price`/`max_discounted_price`, se saltea. Si `sub_type` no es FLEXIBLE_PERCENTAGE o hay `meli_percentage`, se saltea.
- Excepción Cyber Monday (desde 2/11/2026): si el nombre de la promo contiene "cyber" y el 10%/15% queda fuera de rango, usa el precio más cercano permitido por ML siempre que el descuento quede en 15% o menos.
- MARKETPLACE_CAMPAIGN y SMART (con aporte de ML): se acepta tal como viene solo si la parte propia es 15% o menos. La parte propia se calcula con `seller_percentage` y, como control, con los precios reales (se queda con la mayor; ver `parteAporte`).
- LIGHTNING: usa el precio tope que da ML y las unidades mínimas, solo si ese descuento es 15% o menos.
- Relámpago con aporte de ML (SMART_LIGHTNING / "Relampago compartidas"): la API rechaza el alta ("start date cannot be null"), se hacen a mano desde la página.

## Manejo de errores
- Un reintento por POST si el error es 429, 423, locked, timeout o 50x.
- Rechazos puntuales de una publicación (FINAL_PRICE_TOO_LOW, precio mínimo de categoría, CREDIBILITY "price not credible", invalid, not allowed) se anotan como error pero no cuentan para frenar.
- Si hay 10 errores "reales" seguidos de ML, o 3 fallas en un paso, la corrida no se corta: se pausa 30 minutos (`ESPERA_MIN`) y sigue sola (`st.esperaHasta`). Hasta 3 pausas (`MAX_ESPERAS`); después recién pasa al resumen. Cada pausa queda en los avisos.
- Ojo con los regex de códigos HTTP: buscarlos como palabra suelta (`\b(429|50\d)\b`), porque precios como "3500" contienen "50x".

## Páginas de control (todas con ?key=)
- `/promos/estado`: modo, último cron, estado de la corrida y conteo por estado (ok, sim, skip, error, pend).
- `/promos/correr` y `/promos/simular`: corrida manual (la página va llamando `/promos/paso`).
- `/promos/detalle?estado=error|skip|ok|pend`: detalle de la última corrida.
- `/promos/explorar`: qué promos y propuestas devuelve ML (solo lectura).
- `/promos/ver?item=MLA...`: promos de una publicación (solo lectura).
- `/promos/ajustar`: baja el precio dentro de la promo propia para la lista fija de `promos_ajustes.js` (usada para dejar publicaciones justo debajo del escalón de precio de ML). Primero muestra qué cambiaría; aplica recién al tocar "Aplicar". Tope de baja `BAJA_MAX = 12`%.

## Reglas de Tobias que no se negocian
- Promos con aporte y relámpago: solo si lo que pone PlanetaFiesta es 15% o menos.
- No usar "Gestionar desde Excel" de la Central de promociones.
- Explicarle en castellano rioplatense simple, sin guiones largos, con comandos de a uno para copiar y pegar. Él no edita archivos a mano.
- Nunca pedirle tokens, client secret ni la ADMIN_KEY en el chat.
