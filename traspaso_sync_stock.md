# Traspaso: vinculación de stock Mercado Libre ↔ Tiendanube (PlanetaFiesta), al 8/10/2026

Este chat es solo para la sincronización de stock entre ML y Tiendanube. El bot de preguntas de ML se sigue en otro chat: acá no se toca nada de preguntas (`src/preguntas*.js`). Retomá desde acá sin volver a preguntar lo que ya está decidido.

## Cómo trabajar conmigo

- Soy Tobias Yapur Ali (PlanetaFiesta, vendedor de ML 277039120). Llamame rotando Tobias, Atahualpa, Yapur, Ali, Tobi, Tobita, Yapu, Yapa.
- Saludá con "Salam" solo al empezar y al despedirte. Nada de otra terminología islámica en el medio.
- Español rioplatense simple, directo, cortito, sin guiones largos.
- No afirmes como seguro lo que no verificaste. Si algo está probado solo en simulación, decilo.
- No me manejo con la Terminal: comandos para copiar y pegar de a uno, y nada de editar archivos a mano.
- Nunca me pidas claves, tokens ni la admin key en el chat.

## Dónde está todo

- Worker de Cloudflare `stock-alertas` (https://stock-alertas.pfstock.workers.dev), base D1 `stock-sync`. El mismo Worker maneja alertas de stock, sincronización y preguntas.
- Código en mi Mac: `/Users/tobiasyapurali/Documents/stock-alertas/`. Pedime acceso a esa carpeta al empezar y escribí los archivos ahí directo (no me los mandes como descarga).
- La sincronización vive en `src/sync.js`, con rutas en `src/index.js`. Tablas en `data/esquema.sql`, grupos en `data/grupos.sql`. Pruebas: `node --no-warnings synctest.mjs`. Explicación completa en `README.md`, sección "Sincronización de stock con Tiendanube".
- Los deploys los hago yo (`cd ~/Documents/stock-alertas && npx wrangler deploy`). Las páginas de control las abro yo con mi clave; vos no podés abrirlas.

## Estado

- Alertas de stock y comandos por Telegram: funcionando. No cambiarles nada salvo que lo pida.
- Sincronización: programada, grupos cargados en D1 y probada solo en simulación. **Sigue apagada** (`SYNC_MODE = "off"`, `SYNC_MAX = "100"`, `SYNC_AVISOS = "0"`). Nunca escribió stock real.
- Vinculadas: 1.456 grupos, 3.944 filas (2.451 publicaciones de ML y 1.493 variantes de TN).
- Sin sincronizar: 4.010 filas repartidas por motivo.

## Reglas que ya fijé

1. El stock que manda es el de ML. Si alguien sube stock a mano en TN, se pisa con el del grupo.
2. Se empareja por código. Si el código coincide, la pareja vale aunque el título de ML diga otra cosa.
3. Un código repetido en varias publicaciones es el mismo producto: cuando se vende una, baja el stock de todas.
4. Si dos publicaciones son el mismo producto, se vinculan aunque no tengan el mismo código. Los que se pueden unificar se unifican.
5. No se vinculan: lo que no tiene stock, lo pausado, los ocultos de TN (salvo que el código matchee con ML), los packs de distinta cantidad en ML y TN, y lo que se vende en una sola plataforma.
6. Tope: ninguna publicación queda con más de 100 de stock, aunque el real sea mayor.
7. Cuando varias publicaciones de ML del mismo grupo tienen stocks distintos, el grupo arranca con el más alto.
8. A las variantes de TN sin control de stock, el bot les activa el control y les carga el stock de ML.
9. Las publicaciones en Full no se tocan.
10. Lo que queda afuera va en un Excel aparte, una hoja por motivo. Ya lo revisé y lo di por bueno.
11. No quiero sugerencias de publicaciones que no existen en la página.

## Archivos (en la carpeta, generados el 2/10 con stock al 1/10)

- `vinculadas_y_sin_sincronizar.xlsx`: el más completo. Hoja Resumen, hoja Vinculadas (los 1.456 grupos) y una hoja por motivo de exclusión: Para decidir 62, Otra cantidad 133, Código compartido 8, Otro código en TN 17, Solo en ML 374, Solo en TN 2.060, Sin stock en ML 252, Sin stock en TN 430, Ocultos en TN 674.
- `grupos_sincronizar.xlsx` y `sin_sincronizar.xlsx`: los originales de esas hojas.
- `data/grupos.sql`: lo que está cargado en la base.
- El resto de los Excel de la carpeta son pasos intermedios del emparejamiento.

Los stocks de esos archivos son de esa fecha. Antes de prender conviene regenerarlos.

## Pasos pendientes para prenderla

1. `SYNC_MODE = "on"` en `wrangler.toml` y deploy.
2. Probar un solo grupo: `/sync/probar?key=CLAVE&grupo=N` (para buscar el número: `/sync/buscar?key=CLAVE&q=texto`).
3. `/sync/tn-webhooks?key=CLAVE` para que Tiendanube avise los pedidos.
4. `/sync/simular?key=CLAVE` de nuevo, como control.
5. Recién ahí `/sync/arrancar?key=CLAVE`, que pone el stock inicial.

Para apagar: `SYNC_MODE = "off"` y deploy. Apagar no deshace lo escrito: para eso están `/sync/respaldo` (baja el stock anterior en CSV) y `/sync/restaurar` (lo devuelve, con la sincronización apagada). Estado: `/sync/estado`.

## Cosas abiertas

1. Las filas de "Para decidir" siguen excluidas. El Excel tiene 62; el traspaso anterior decía 38. Falta confirmar cuál es el número vigente.
2. Hay una variante de TN en los dos lados: "COMBO KIT DESCARTABLE CUMPLE INFANTIL PLATO Y VASO · 30 / Doble Borde Dorado NEGRO Liso" (código PFML5520416) está vinculada en el grupo 213 y también figura en "Solo en TN". Falta decidir si se saca de "Solo en TN".
3. En las hojas de exclusión, la columna Tiendanube a veces muestra un producto de TN que ya está vinculado con otra publicación de ML. Es solo referencia, no un error.
4. Ojo con que GCC u otra herramienta no pise el stock una vez prendida la sincronización.
