# Cómo funciona el bot de PlanetaFiesta

Dec 15, 2026 · @Tobias Atahualpa Yapur Ali

El bot de PlanetaFiesta no es una sola app: es un conjunto de programas que corren en los servidores de Cloudflare las 24 horas, se conectan a Mercado Libre, Tiendanube, Telegram, Perfit, Google y la API de Claude, y no dependen de que ninguna compu esté prendida. Este documento describe cómo funciona al 15 de diciembre de 2026, qué hace solo, qué se puede hacer a mano y qué se armó para el depósito y para administración.

## Qué es el bot y cómo está armado

### Las piezas

| Pieza | Qué es | Para qué se usa |
| --- | --- | --- |
| **stock-alertas** | Worker de Cloudflare (programa en la nube), en https://stock-alertas.pfstock.workers.dev | El cerebro: Mercado Libre, Tiendanube minorista, promos, preguntas, mensajes, avisos, panel. Casi todo pasa por acá. |
| **bot-mayorista** | Otro worker de Cloudflare | Todo lo de la Tiendanube mayorista (títulos, descripciones, stock, fotos). stock-alertas le habla por una conexión interna ("service binding"), sin pasar por internet. |
| **D1 "stock-sync"** | Base de datos de Cloudflare | Guarda lo que el bot tiene que recordar: cola de promos, historial de cambios de stock, mensajes ya vistos, cobertura de promos, salud de cada módulo. |
| **KV** | Almacén rápido de Cloudflare | Estados chicos: tokens de Mercado Libre, umbrales de stock, avance de tareas largas, avisos ya mandados. |
| **Crons** | Relojes de Cloudflare | Despiertan al bot: uno corre cada minuto entre las 7 y las 23 (hora Argentina) y otro cada 10 minutos para tareas más pesadas. |
| **Telegram (Alibot)** | El bot de Telegram | Avisa y recibe comandos. Escribe en varios grupos según el tema (ver la sección de monitoreo). |
| **API de Claude** | La IA, llamada desde el bot | Lee y clasifica mensajes de compradores, arma borradores de respuestas a preguntas. Usa créditos de API aparte del plan de Claude. |
| **Panel PF** | Página web en https://gestionpf.com.ar | Las herramientas para el equipo: stock, precios, fotos, promos, Tiendanube. Protegida con login por mail. |
| **Planilla ENVÍOS X DIA** | Google Sheet con un Apps Script | El bot le escribe cada 15 minutos las ventas de Tiendanube minorista. |

*Diagram: stock-alertas está en el medio de todo (arquitectura del bot · 9 piezas)*

Todo pasa por stock-alertas: lee y escribe en Mercado Libre y Tiendanube (la mayorista a través de bot-mayorista), avisa por Telegram, atiende el panel y la planilla, y guarda su memoria en D1 y KV.

### Plan, código y publicación

- **Cloudflare:** plan pago de Workers (desde el 7/12/2026), porque el gratis cortaba en 50 pedidos externos por corrida y con tantos módulos no alcanzaba. Los dominios gestionpf.com.ar y los de PlanetaFiesta están en la misma cuenta.
- **El código** vive en la Mac de Tobi, en `~/Documents/stock-alertas` y `~/Documents/bot-mayorista`. Cada módulo es un archivo en `src/` (por ejemplo `src/promos.js`, `src/mensajes.js`, `src/panel.js`). La configuración que no es secreta está en `wrangler.toml`.
- **Copia en GitHub:** el repositorio privado `nachoyapur/alibot` guarda todo el historial. Cada cambio queda como un "commit" con su descripción.
- **Publicar un cambio (deploy):** Claude edita el código en la carpeta, lo prueba, y Tobi corre en la Terminal `cd ~/Documents/stock-alertas && npx wrangler deploy && git push`. Hasta que no se hace el deploy, el bot sigue con la versión anterior.
- **Claves y secretos** (tokens de Mercado Libre y Tiendanube, clave de Telegram, clave de la API de Claude, clave de Perfit) están guardados como "secrets" en Cloudflare, nunca en el código ni en el chat. Se cargan con `npx wrangler secret put NOMBRE`.

### Cómo trabaja Claude con el bot

Claude no corre adentro del bot: trabaja desde el chat. Cuando la Mac está vinculada al chat, Claude puede leer y editar la carpeta del código, correr pruebas, y consultar el bot en vivo con una clave de lectura (`.clave_lectura`). Con esa clave pide datos de Mercado Libre y Tiendanube a través del bot (`/leer/ml`, `/leer/tn`, `/leer/mayo`) sin poder cambiar nada. Con `/leer/gcc` (solo esa clave) lee el sistema de gestión: ventas y compras en cuenta corriente, cobranzas, pagos, cheques y libro mayor (para el IVA), por ejemplo `/leer/gcc?metodo=ventas&desde=01/12/2026&hasta=20/12/2026&resumen=1`. Necesita los secretos `GCC_DB` y `GCC_TOKEN`. Los cambios reales los hace el bot cuando corre, el panel cuando alguien toca un botón, o el navegador de Tobi cuando Claude lo maneja.

## Lo que el bot hace solo

Cada módulo es una tarea que el bot corre sola, a su horario, y queda vigilada (si falla, avisa en HQ BOT). Están ordenados por día: lo que corre todo el tiempo primero, después lo de la mañana.

| Módulo | Cuándo corre | Qué hace | Dónde avisa |
| --- | --- | --- | --- |
| Avisos de Mercado Libre | Al instante (ML le avisa al bot por "notificaciones") | Ventas nuevas, preguntas nuevas, mensajes nuevos, cambios en publicaciones | Grupo principal |
| Preguntas de ML | Al instante | Lee cada pregunta de un comprador, busca la publicación, arma un borrador de respuesta con Claude siguiendo las reglas de PlanetaFiesta (envíos, otras cantidades, factura A, personalizados, etc.) y lo manda para aprobar. Hoy está en modo borrador: no responde solo. También contesta los "gracias" y "ya lo compro" con "¡Gracias! Cualquier cosa estamos acá para ayudarte! Planeta Fiesta". | Grupo de preguntas |
| Mensajes de posventa (cambios) | Al instante, más un repaso cada pocos minutos de las compras sin entregar de los últimos 7 días | Lee los mensajes de compradores (leídos y no leídos), y con Claude detecta si piden un cambio o agregar algo al pedido. Un mensaje solo se marca como visto si Claude lo pudo leer, así nada se pierde si fallan los créditos. | Grupo depo + cuadradito del depósito |
| Alertas de stock | Cada pocos minutos | Compara el stock de cada publicación con su umbral (guardado en KV, `umbrales_csv`) y avisa lo que está sin stock o con poco, con botones para actuar. Como mucho 10 avisos sueltos por vuelta. | Grupo principal |
| Sincronización ML y Tiendanube | Programada, hoy **apagada** (`SYNC_MODE = off`) | Mantener el mismo stock en publicaciones vinculadas de ML y Tiendanube. Las vinculaciones están cargadas pero el bot no escribe stock real. | – |
| Hoja de envíos | Cada 15 minutos | Manda a la planilla ENVÍOS X DIA, hoja "envios claude 2026", las ventas de Tiendanube minorista de los últimos 3 días: número, impresa, nombre, pago y tipo de envío. Nunca toca empaquetado, enviado, fecha ni observación. | – |
| Carritos abandonados | Cada pocos minutos | Detecta carritos abandonados en Tiendanube y gestiona los cupones de recuperación. | – |
| Pop-up de cupones (Tiendanube) | Siempre, en la tienda | Muestra el cupón del día rotando (PF2026, 3K26, 6K26, FINDE26) y suma los mails a Perfit. | – |
| Promos de ML | Todas las mañanas a las 7, por tandas hasta terminar | Acepta campañas de ML y carga la promo propia con las reglas vigentes (ver la sección de promociones). Al final manda el resumen con el % de cobertura por campaña. | Grupo de promos |
| Repaso de promos | Cuando se cambian las reglas | Pasa a las reglas nuevas lo que ya estaba cargado, por tandas (saca la oferta, espera, la vuelve a poner con el precio nuevo). | Grupo de promos |
| Avisos de vencimiento | Una vez por día | Si una promo o un cupón propio vence en 5 días o menos, o si la promo propia dejó de estar activa, avisa. No avisa cuando sigue activa. | HQ BOT |
| Relámpagos propias | Todas las mañanas | Carga ofertas relámpago del día siguiente (franjas 0 a 12 y 12 a 24) con 30 unidades (o lo que tenga, mínimo 5; antes del 17/12 eran 5), en todas las publicaciones que ML acepte. | Grupo de promos |
| Reporte de publicidad | Todas las mañanas | Resumen de Mercado Ads: gasto, ventas, ACOS de 3, 7 y 14 días, presupuesto, campañas topeadas. | Grupo de publicidad |
| Perfit mayo | A las 7 (la primera vez, hasta terminar) | Pasa los clientes nuevos de la Tiendanube mayorista que aceptan mails a la lista "mayo" de Perfit, y avisa cuántos sumó. | Grupo principal |
| Salud | Todo el tiempo, más un parte diario | Vigila que cada módulo haya corrido bien. Si uno falla, avisa "Falló" con el error; cuando vuelve, "Volvió a andar". Una vez por día manda el parte con lo que hay para mirar. | HQ BOT |

Los módulos corren separados: si uno falla, los demás siguen. Las tareas largas (promos, repaso, relámpagos) guardan su avance en la base, así que si una corrida se corta, la siguiente sigue desde donde quedó.

## Reglas de promociones en Mercado Libre

Desde el 14/12/2026 el bot apunta siempre al **5% de descuento** (15% en platos de sitio e individuales), con precios terminados en 499 o 999, y **nunca deja un precio dentro de una zona de escalón** de Mercado Libre.

### Descuentos por tipo de promo

| Tipo de promo | General | Platos de sitio e individuales |
| --- | --- | --- |
| Promo propia ("promo general", C-MLA2060903, del 14/12 al 13/1) y campañas de ML de precio libre | Apunta al 5%; sube hasta 15% solo para llegar a 499/999 o si ML exige más para entrar | Apunta al 15%; hasta 18% |
| Campañas de ML con aporte de ML y relámpagos de ML | Se aceptan si nuestra parte es 10% o menos | 15% o menos |
| Relámpagos propias | 5% a 12% (prueba el mínimo; si ML lo rechaza, una vez el máximo) | 15% a 18% |

Mínimo absoluto: **5% siempre**. Un individual cuenta como plato de sitio si el título o la familia dicen "individual".

### Zonas de escalón

Mercado Libre cobra más a partir de ciertos precios (costo fijo y envío gratis). Si el precio con descuento cae justo arriba de uno de estos umbrales, en la franja donde se gana menos que vendiendo debajo, el bot **baja** el precio al 999 de abajo, aunque eso dé más descuento (hasta 20%). Nunca sube el precio para salir de una zona.

| Umbral | La zona llega hasta | Se baja a |
| --- | --- | --- |
| $15.000 | $16.849 ($16.813 en servilletas) | $14.999 |
| $24.000 | $24.760 | $23.999 |
| $33.000 (envío gratis) | Entre $36.620 y $45.247, según el peso del paquete (2 kg si no se sabe) | $32.999 |
| $50.000 | Entre $50.652 y $51.828, según el peso | $49.999 |

Ejemplo: un set de cubiertos con lista de $40.999 al 5% da $38.949, que cae en la zona del envío gratis; queda en **$32.999**. Uno de $45.999 queda en su 5% normal ($43.499) porque ya está arriba de la zona.

### Cómo se aplicaron las reglas nuevas (14 y 15/12)

1. Mercado Libre **no deja subir** el precio de una oferta ya cargada, solo bajarlo. Para subir, el bot saca la oferta, espera 5 minutos y la vuelve a poner con el precio nuevo, por tandas de 60 publicaciones con 15 minutos de descanso. Si ML no la acepta, la vuelve a poner con el precio de antes para que no quede afuera.
2. Primero se arreglaron las 50 publicaciones en zona de pérdida que marcó el simulador de costos, y se sacaron de las campañas con aporte de ML las que dejaban el precio en zona.
3. Primera vuelta: 1.162 ofertas subidas en 641 publicaciones, 230 bajadas, 727 sin cambios. Segunda vuelta (con VERANO 2027 y REYES MAGOS): 145 subidas, 116 bajadas, 2.348 sin cambios. **Ninguna quedó fuera de la promo.**
4. El 15/12 se sacaron desde el navegador **273 relámpagos programadas** del 15 al 18/12 que tenían 3 puntos o más de descuento que la promo general. La API de ML responde "ok" pero no las borra; la página de Central de promociones sí.

### Cosas a saber

- Si una publicación está en la promo general y en NAVIDAD con el mismo precio, ML le anota la venta a NAVIDAD. Por eso la promo general puede mostrar 0 ventas aunque esté funcionando.
- ML muestra siempre el precio más bajo entre todas las promos activas de una publicación.
- El resumen diario de promos muestra el **% de publicaciones elegibles que tienen la promo** por campaña, con el historial; si cae 10 puntos o más, lo marca con ⚠️.

## El Panel PF (gestionpf.com.ar)

El panel es la página donde el equipo hace cambios en Mercado Libre y Tiendanube sin tocar el bot ni ver ninguna clave. Cada cambio queda registrado con quién lo hizo, desde qué IP y cuándo.

### Acceso

- Se entra en https://gestionpf.com.ar con el mail. Cloudflare manda un código al correo y la sesión dura **1 mes** en esa compu y ese navegador (en incógnito o borrando cookies lo vuelve a pedir).
- **Usuarios:** en la pestaña Usuarios, Tobi agrega o saca personas con mail, nombre y la casilla "Tiene acceso". Todos los que tienen acceso usan todas las herramientas, incluidas las que se agreguen después.
- Hoy tienen acceso: nachoyapur@gmail.com (dueño) y ayyagestion@gmail.com (administración).
- Al terminar una acción suena un "ding" (o un tono grave si falló). La caligrafía de arriba abre el Bismillah con su audio.

### Pestaña Mercado Libre

| Herramienta | Qué hace | Formato de la lista | Pasos |
| --- | --- | --- | --- |
| Cambios de stock ML | Cambia el stock de muchas publicaciones o variantes. Verifica en ML que el cambio haya quedado; si no, lo aplica por el producto (user product). En Full con stock en tu depósito, cambia solo esa parte. | `MLA;variante;stock` o `MLA;;stock` sin variante | Simular, Aplicar, Deshacer |
| Precios ML con promos | Cambia precios de lista. Si la publicación tiene promos, las saca, cambia el precio y las vuelve a poner. | `MLA;precio` | Simular, Aplicar |
| Pausar, activar y tipo de publicación | Pausa, activa o cambia Clásica/Premium. | Un MLA por línea | Elegir acción, Aplicar |
| Duplicar o publicar nuevas | Crea publicaciones nuevas copiando una existente, con título, precio y stock nuevos. | `MLA_origen;título;precio;stock` | Revisar, Publicar |
| Variantes | Agrega o cambia variantes de una publicación. | Según la pantalla | Revisar, Guardar |
| Borrar variantes | Borra variantes (no deja borrar la última). | `MLA;variante` | Revisar, Borrar |
| Exportar publicaciones | Descarga todas las publicaciones con sus datos en Excel/CSV. Solo lee. | – | Descargar |
| Fotos ML: una publicación | Ver, ordenar, sacar y subir fotos de una publicación o variante. Máximo 12. | MLA o link | Guardar |
| Fotos ML: muchas publicaciones | Sube una foto a cada publicación de una lista (por ejemplo la foto contexto). Si el nombre del archivo tiene el MLA, se asigna sola. | `MLA` o `MLA;variante` | Revisar, Subir y guardar |
| Fotos ML: por diseño | Se elige una carpeta de fotos (por ejemplo bajada de Canva) donde cada archivo se llama como el diseño, y el panel pone cada foto en las variantes con ese diseño, solo en las publicaciones de la lista. Marca exacto, parecido o por título, y avisa las fotos sin pareja. | Lista de MLA | Elegir carpeta, Revisar, Subir y guardar |
| Reglas nuevas de descuento | Muestra publicación por publicación cómo quedaría la promo con las reglas vigentes. | – | Simular, Aplicar |
| Cargar promos ahora | Larga la carga diaria de promos sin esperar a las 7. | – | Dejar abierta hasta que termine |

### Pestañas Tiendanube minorista y Tiendanube mayorista

Las dos tienen las mismas herramientas. Lo modificado se marca en amarillo y solo se guarda eso.

| Herramienta | Qué hace |
| --- | --- |
| Stock | Buscar por nombre o SKU y cambiar el stock de cada variante (vacío = sin control de stock). |
| Precios | Cambiar precio y precio promocional (promo vacía = sin promo). |
| Títulos | Cambiar el título sin que cambie la URL del producto. |
| Fotos | Ver, ordenar, subir y borrar fotos, y asignar una foto a una variante. Incluye "Por diseño" igual que en ML (la foto se agrega al producto; ponerla como foto de la variante es opcional porque cada variante muestra una sola). |

### Lo que el panel no hace

- **Clips y videos de ML:** la API de Mercado Libre no permite subirlos. Se hace en Mercado Libre, sección Videos: se sube el video una vez y después "Elegir publicaciones", de a 10. Se le pidió acceso a la API al ejecutivo de cuentas.
- **Campañas de publicidad y ofertas relámpago:** se sacaron del panel a pedido de Tobi.

## Lo armado para el depósito

El depósito tiene tres ayudas: las hojas de control de pedidos marcadas con Flex o Colecta, los avisos de cambios pedidos por los compradores, y el cuadradito de Cambios en la compu de abajo.

### Hojas de control de pedidos (Flex o Colecta)

Cuando imprimen las hojas de control de Mercado Libre (el PDF "Despachá tus productos cuanto antes"), el Claude del depósito usa la habilidad **control-pedidos-ml**:

1. Numera cada hoja (Hoja 1 de N) y pone la hora de impresión arriba.
2. Pone una sola vez, arriba de todo y en letras negras grandes, si la hoja es **FLEX** o **COLECTA**. Los chicos imprimen las hojas enteras de cada tipo.
3. Para saber el tipo, le pregunta al bot (`/deposito/tipos`) con el número de cada envío.
4. Avisa si hay pedidos repetidos entre hojas.
5. Guarda un historial en la compu del depósito para detectar repetidos entre impresiones.
6. Reconoce también códigos con formato raro (por ejemplo HC585891613AR).

### Cambios que piden los compradores

1. El bot lee todos los mensajes de posventa (ver "Mensajes de posventa" en la tabla de módulos) y, con Claude, separa los que piden un cambio o agregar algo de los que no ("gracias", "cuándo llega", etc.).
2. Cuando detecta un cambio, avisa **al instante** en el grupo de Telegram **depo**, con el resumen del cambio, el comprador y el número de venta.
3. El cambio queda guardado hasta que alguien lo marca como hecho.
4. Cuando imprimen una hoja de pedidos, el Claude del depósito le pregunta al bot (`/deposito/cambios`) si algún pedido de esa hoja tiene cambios, comparando número de venta y nombre del cliente. Si hay, arma un archivo aparte que se llama **cambios** para imprimir junto.

### El cuadradito de Cambios (compu del depósito, Windows)

- Es una ventanita fija en el escritorio, chica como un widget de recordatorios, que arranca sola al prender la compu. Se instala con el archivo `Cambios_PlanetaFiesta.bat`.
- Muestra cuántos cambios hay pendientes. Al tocarla se agranda y muestra cada cambio con: el comprador, qué pidió, el link directo a la conversación en Mercado Libre, y el botón **"Ver códigos"** (número de venta, pack id, id de envío y código general).
- Cada cambio se marca como **hecho** desde ahí; el parte diario de HQ BOT cuenta los que quedan sin marcar.
- Lleva la caligrafía (sello de calidad) que al tocarla muestra el Bismillah con su audio.
- Para actualizarlo después de un cambio en el bot: en la ventanita, F5.

### Claves del depósito

El depósito usa una clave propia (la "clave del depósito") que solo abre: los tipos de envío, los cambios, y la lectura del catálogo. No puede cambiar nada ni ver ventas, mensajes o publicidad.

## Lo armado para administración

Las chicas de administración trabajan con dos cosas: el Panel PF para hacer los cambios y su propio Claude para encontrar los códigos y armar las listas que el panel pide.

### El Claude de administración

- Es un proyecto de Claude con instrucciones propias, en la compu de administración, el mismo Claude que usa el depósito.
- **Lee en vivo** publicaciones, variantes, códigos y fotos de Mercado Libre y Tiendanube a través del bot, con la clave del depósito (`/leer/ml`, `/leer/tn`). No puede cambiar nada, ni ver ventas, mensajes o publicidad.
- Tiene cargado el **catálogo** (Excel `Catalogo_publicaciones_ML.xlsx`, del 10/12) con todas las publicaciones y un **glosario** de cómo llama el equipo a cada cosa: PDS = plato de sitio, platos de 18, 21 y 23 cm, servilletas AlilA, burbujeros, combos, etc. Sirve para entender lo que le piden aunque no coincida con el título.
- Tiene la **guía del panel** en sus instrucciones: cada herramienta, el formato exacto de la lista y los pasos.

### Cómo se usa, por ejemplo

1. Una de las chicas le pide: "armame las líneas para poner en 0 el stock de los combos de 18 Navidad".
2. Su Claude busca en vivo las publicaciones y variantes, y le devuelve la lista con el formato de **Cambios de stock ML** (`MLA;variante;0`).
3. Ella la pega en el panel, toca Simular, revisa y Aplicar.

Lo mismo para subir la foto contexto a todos los PDS x100 (lista de MLA para **Fotos ML**), cambiar precios o buscar en qué publicaciones está un diseño.

### Fotos contexto por diseño

El flujo pensado para subir fotos contexto en masa:

1. En Canva, cada hoja tiene la foto de un diseño y se llama como la variante en ML (por ejemplo "Gold Trees").
2. Se descarga todo como JPG o PNG; queda una carpeta con un archivo por diseño.
3. En el panel, **Fotos ML > Por diseño**: se pega la lista de publicaciones (por ejemplo los combos de vaso y plato de 18), se elige la carpeta, Revisar y Subir y guardar.
4. Cada foto va a todas las variantes con ese diseño, solo en las publicaciones de la lista.

Lo mismo existe para Tiendanube minorista y mayorista.

### Catálogo y listados que Claude armó

Además del Excel del catálogo, desde este chat se armaron listados puntuales, siempre con link y con las pausadas incluidas: publicaciones de PDS con su variante principal, PDS x100 con modelos y ventas de 30 días, todas las publicaciones de un diseño (Tiempo de Amor, Celebremos Juntos Bordó, Acuarela, Jardín de Navidad, Enamorados de la vida) para dejar en 0 el stock que se terminó.

## Lo que Claude puede hacer desde el chat y cómo

Desde el chat de bots, Claude tiene cuatro caminos para trabajar, y elige el más directo para cada pedido.

| Camino | Qué permite | Ejemplos |
| --- | --- | --- |
| **Lectura a través del bot** (clave de lectura) | Consultar en vivo Mercado Libre, Tiendanube minorista y mayorista: publicaciones, variantes, stock, precios, promos de cada publicación, ventas, mensajes, preguntas, estado de cada módulo | Listados por diseño, variante principal de los PDS, revisar que un cambio haya quedado, controles del repaso de promos, facturación del mes |
| **Carpeta del código en la Mac** | Leer y cambiar el código del bot, probarlo con datos simulados, dejar el commit listo. Tobi solo hace el deploy. | Reglas nuevas de promos, herramientas nuevas del panel, arreglos cuando algo falla |
| **Navegador** (Chrome de Tobi o el navegador interno) | Hacer en las páginas de Mercado Libre, Tiendanube o Cloudflare lo que la API no deja | Borrar relámpagos, configurar Cloudflare (dominio, plan, sesión de 1 mes), revisar pantallas |
| **Conectores** (Google Drive y Sheets, Canva, Meta Ads, Perfit según el chat) | Leer planillas, diseños y datos de otras plataformas | Encontrar la planilla ENVÍOS X DIA y sus columnas |

### Cómo trabaja en un cambio del bot

1. Lee el código que ya existe antes de tocar nada.
2. Guarda una copia de respaldo del archivo (`.bak-fecha`).
3. Hace el cambio y corre las pruebas del bot (`promotest.mjs`, `synctest.mjs`, `pregtest.mjs` y otras) con datos simulados.
4. Deja el cambio guardado en git con su descripción.
5. Le pasa a Tobi un solo comando para publicar.
6. Después del deploy, controla en vivo que haya quedado bien.

### Límites conocidos

- **No puede publicar el bot solo:** el deploy lo hace Tobi desde su Terminal.
- **No puede ver ni escribir claves** (tokens, client secret). Nunca se piden en el chat.
- **Necesita la Mac vinculada y prendida** para leer con la clave de lectura y tocar el código. Si la Mac se duerme o la app de Claude se cierra, se corta la conexión y los controles quedan en pausa, pero el bot sigue corriendo solo.
- **API de Mercado Libre:** no deja subir clips, no deja borrar relámpagos (responde "ok" sin borrar) y no deja subir el precio de una oferta ya cargada. Para cada caso hay una vía alternativa (Mercado Libre a mano, el navegador, o sacar y volver a poner).
- **Mercado Libre bloquea el navegador interno** en Central de vendedores: para eso usa el Chrome de Tobi con la extensión.
- **Los chats no se ven entre sí:** lo armado en el chat de Tiendanube (BOT TN), en el del escáner de etiquetas o en el del bot de preguntas, Claude lo conoce solo por el código de la carpeta, por la memoria o si Tobi lo pega.

## Seguridad, monitoreo y qué hacer si algo falla

### Grupos de Telegram

| Grupo | Qué llega |
| --- | --- |
| Principal | Alertas de stock, ventas, avisos de ML, Perfit mayo |
| Preguntas | Borradores de respuestas a preguntas de compradores |
| Promos | Resumen diario de promos con cobertura, relámpagos, repasos |
| Publicidad | Reporte de Mercado Ads |
| depo | Cambios pedidos por los compradores |
| HQ BOT | Fallas y vueltas a andar de cada módulo, parte diario, promos y cupones por vencer |

### Claves y accesos

Cada uso tiene su propia llave, y cada una abre solo lo suyo. Si una se filtra, se cambia esa sola.

| Llave | Quién la usa | Qué abre |
| --- | --- | --- |
| Clave de administrador | Tobi | Todo, incluidas las páginas de control del bot |
| Clave de lectura | Claude (desde la Mac) | Leer ML y Tiendanube, estado de módulos y promos. No cambia nada. |
| Clave del depósito | Claude del depósito y de administración | Tipos de envío, cambios y lectura del catálogo |
| Login por mail del panel | El equipo | Las herramientas del Panel PF, con registro de cada cambio |

### Monitoreo

- **Salud dentro del bot:** cada módulo anota cuándo corrió bien. Si falla, avisa en HQ BOT con el error; si se repite el mismo error no insiste.
- **Vigilancia externa:** un servicio de chequeo independiente recibe una señal del bot cada pocos minutos. Si el bot se cae entero y deja de mandarla, avisa igual ("The check stock-alertas is DOWN"). Así se cubre el caso de que el bot no pueda avisar de sí mismo.
- **Registros de Cloudflare** (observability) prendidos, para ver errores en detalle.

### Qué hacer si algo falla

1. Si llega un "Falló" en HQ BOT y después un "Volvió a andar", fue algo pasajero (por ejemplo Mercado Libre frenando por muchos pedidos). No hace falta hacer nada.
2. Si el mismo error se repite, pasarle el mensaje a Claude en el chat de bots. Claude revisa el código, lo arregla y pasa el comando de deploy.
3. Si la vigilancia externa avisa DOWN con el nombre de un módulo (por ejemplo "Con error: mayo\_perfit"), es ese módulo solo; el resto sigue.
4. Si se quedan sin créditos de la API de Claude, las preguntas y los mensajes no se pierden: quedan pendientes y se procesan cuando vuelvan los créditos.

### Pendientes al 15/12/2026

- [ ] Revisar por qué algunos platos de sitio tienen la promo general al 10% en vez de 15–18% (por ejemplo MLA1124572908).
- [ ] Sincronización de stock ML y Tiendanube: vinculaciones cargadas, sigue apagada hasta que Tobi decida prenderla.
- [ ] Bot de preguntas en modo borrador: decidir cuándo pasa a responder solo.
- [ ] Acceso a la API de clips de Mercado Libre: pedido al ejecutivo de cuentas.
- [ ] Tildar empaquetado y enviado en ENVÍOS X DIA desde el escáner de etiquetas (Sinlog minoristas): se arma en el chat del escáner.
- [ ] Actualizar el catálogo Excel del Claude de administración (es del 10/12).
