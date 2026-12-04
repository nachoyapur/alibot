# Traspaso: bot stock-alertas de PlanetaFiesta (al 8/10/2026)

Pegá esto (o adjuntá este archivo) al empezar el chat nuevo. Es la continuación de un chat largo. Retomá desde acá sin volver a preguntar lo que ya está decidido.

## Cómo trabajar conmigo

- Soy Tobias Yapur Ali (PlanetaFiesta, vendedor de Mercado Libre 277039120). Llamame rotando Tobias, Atahualpa, Yapur, Ali, Tobi, Tobita, Yapu, Yapa, y a veces todo junto.
- Saludá con "Salam" solo al empezar la conversación y al despedirte al final. Nada de otra terminología islámica en el medio.
- Español rioplatense simple, directo, sin guiones largos (—).
- No afirmes como seguro lo que no verificaste. Si algo está probado solo en simulación, decilo.
- Respuestas cortas. Cuando cambies código, decime qué cambió y qué tengo que hacer yo.

## El proyecto

- Worker de Cloudflare `stock-alertas`: https://stock-alertas.pfstock.workers.dev (plan gratis: 50 pedidos externos por ejecución, base D1 `stock-sync` como `DB`, KV).
- Código en mi Mac: `/Users/tobiasyapurali/Documents/stock-alertas/` (carpeta conectada). Archivos: `src/index.js`, `src/sync.js`, `src/preguntas.js`, `src/preguntas_reglas.js`, `src/preguntas_catalogo.js`, `wrangler.toml`, `README.md`, pruebas `pregtest.mjs` (72 OK) y `synctest.mjs` (35 OK).
- Entregá los archivos escribiéndolos en esa carpeta de la Mac. No me los mandes como descarga en el chat (los .js no me bajan).
- Yo hago los deploys: `cd ~/Documents/stock-alertas && npx wrangler deploy`. Vos no podés abrir los links del Worker; los abro yo con mi admin key (`?key=CLAVE`), que vos no tenés.
- El mismo bot de Telegram maneja todo. Mi chat de órdenes es 6620570367.
- **Regla fija: no cambiar nada del funcionamiento del stock** salvo que lo pida.

## Variables actuales (wrangler.toml)

`SYNC_MODE = "off"`, `SYNC_MAX = "100"`, `SYNC_AVISOS = "0"`, `PREGUNTAS_MODE = "on"`, `PREGUNTAS_CHAT_ID = "-5534081109"`, `PREGUNTAS_AUTO = ""`, `CLAUDE_MODEL = "claude-sonnet-5-5"`. Crons: `*/30` alertas, `*/10` sincronización, `*/15` preguntas y catálogo. Secretos: ML_CLIENT_ID, ML_CLIENT_SECRET, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ADMIN_KEY, ANTHROPIC_API_KEY, TN_TOKEN, TN_STORE_ID.

## 1. Stock (alertas y sincronización ML ↔ Tiendanube)

- Alertas de stock bajo y comandos de stock por Telegram: funcionando.
- Sincronización ML ↔ Tiendanube: programada, cargada en D1 (1456 grupos por código) y probada en simulación. **Sigue apagada.** Nunca escribió stock real.
- Reglas: ML manda; se agrupa por código; mismo código = mismo producto (vender uno baja todos); cantidades distintas no se unen; tope de 100 por grupo; respaldo automático del stock anterior y opción de restaurar.
- Pasos pendientes para prenderla: `SYNC_MODE = "on"` y deploy, probar un grupo (`/sync/probar?key=CLAVE&grupo=122`), `/sync/tn-webhooks`, simular de nuevo como respaldo, y recién ahí `/sync/arrancar`.
- Quedan abiertas las 38 filas "Para decidir".

## 2. Bot de preguntas de Mercado Libre

Prendido en **modo borrador**: cada pregunta llega al grupo de Telegram "Preguntas" con la respuesta propuesta y solo se publica en ML si alguien la aprueba. Ya se publicaron respuestas reales desde el grupo.

La especificación completa (tono, tipos, reglas del negocio, mapa de 16 links, ejemplos) está en el doc del proyecto `claude/bot-preguntas-ml-spec.md`. Leelo antes de tocar reglas. Las reglas que lee Claude están en `src/preguntas_reglas.js`.

Cómo funciona hoy:

- Claude `claude-sonnet-5-5` con salida JSON (`output_config`); ese modelo no acepta forzar una herramienta.
- Tono: arranca "Hola!", cierra "Saludos! Planeta Fiesta.", corto. Nunca teléfonos, mails, redes ni links fuera de ML.
- **Catálogo propio** en D1 (1065 publicaciones activas, se renueva solo una vez por día). Si piden algo que la publicación no tiene, busca ahí y ofrece hasta 3 links: primero exactamente lo que pidió, después kits que lo incluyan, al final otros productos. El producto suelto tiene que ser de la misma línea (doble borde dorado, acanalado, liso). Corrige errores de tipeo antes de buscar.
- **Opciones de la misma publicación:** en publicaciones de familia (family_name, 478) y de catálogo de ML (766, opciones sacadas de `/products/{id}` pickers), lo que el comprador ve para elegir son otras publicaciones. El bot las ve con stock al momento. Verificado con MLA3575673396: 22 opciones, 13 propias con stock.
- **Pedido de algo suelto en un kit:** "En esta publicación no tenemos el plato lila solo, viene en kit." Nunca "no hay plato lila".
- **Links a variante** con `?variation=ID`: anduvo en la piñata (Toy Story) y en el plato de 18 cm abrió otra variante (Amarillo). Por eso la respuesta siempre nombra la variante. Sospecha sin comprobar: envío Full.
- **Tiendanube:** si no está en ML pero sí en Tiendanube (publicado y con stock), responde "Ese diseño no lo tenemos publicado. Podés consultarlo en nuestros canales oficiales, somos Planeta Fiesta." Nunca "en Mercado Libre no lo tenemos" ni "buscalo" (si aparece, el borrador llega con advertencia).
- Frase de canales para mayorista y sueltos de kit: "en nuestros canales oficiales, en el buscador somos PLANETA FIESTA".
- Reglas agregadas: los platos soportan cuchillo (carne) y los vasos aguantan calor; los platos de sitio no se venden sueltos en ningún lado (sin frase de canales).
- Pendientes de definir por mí (van a una persona): platos de sitio x50; si las servilletas Alila se personalizan. El link de platos de sitio x50 está fuera del mapa.

En el grupo de Telegram:

- Botones: Publicar / La contesto yo / Armar de nuevo. Responder al mensaje con un texto pide confirmar antes de publicar. Responder `rehacer` lo arma de nuevo. Una pregunta cerrada con "La contesto yo" que sigue sin responder en ML se reabre con `rehacer`.
- El motivo de cada borrador dice qué buscó, cuántas opciones de la publicación vio y qué encontró en Tiendanube.
- Un miembro nuevo no ve los botones en mensajes viejos (sospecha: los grupos comunes de Telegram le muestran copias sin botones); en los nuevos debería verlos.
- Si el grupo pasa a supergrupo, cambia el id y hay que cargarlo de nuevo.

Páginas de control (con `?key=CLAVE`): `/preguntas/estado`, `/preguntas/probar?item=MLA...&texto=...`, `/preguntas/ver?item=MLA...`, `/preguntas/buscar?q=...`, `/preguntas/catalogo` (rearmar), `/preguntas/links`.

## Pendientes y preguntas abiertas

1. Ver en una pregunta real que use bien las opciones de las publicaciones de catálogo (ej. "tenés en lila?" en MLA3575673396).
2. Te pregunté si la frase de canales de mayorista y sueltos también va sin "buscador", como la de Tiendanube. Sin respuesta todavía.
3. Te ofrecí un aviso en el grupo cuando alguien toca "La contesto yo" y a las 2 horas sigue sin responder en ML. Sin respuesta todavía.
4. Después de una o dos semanas de borrador, decidir qué tipos pasan a `PREGUNTAS_AUTO` (solo se pueden: variantes, caracteristicas, cantidades, tematica).
5. Sin verificar contra ML real: lectura de precios por cantidad.
6. Prender la sincronización de stock (pasos arriba).
