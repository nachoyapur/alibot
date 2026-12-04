#!/bin/bash
# Activa el depósito de imágenes de los mails (27/11/2026). Antes hay que activar R2 en el panel de Cloudflare.
cd "$(dirname "$0")"
echo "1/4 Creando el depósito pf-mails..."
npx wrangler r2 bucket create pf-mails 2>&1 | grep -v "^$" | tail -3
echo "2/4 Haciéndolo público..."
npx wrangler r2 bucket dev-url enable pf-mails -y >/dev/null 2>&1
URL=$(npx wrangler r2 bucket dev-url get pf-mails 2>&1 | grep -o 'https://pub-[a-zA-Z0-9]*\.r2\.dev' | head -1)
if [ -z "$URL" ]; then
  echo "No pude activar el depósito. ¿Activaste R2 en el panel de Cloudflare? Mandale captura a Claude."
  exit 1
fi
cp wrangler.toml wrangler.toml.bak-imagenes
sed -i '' -e 's/^# \[\[r2_buckets\]\]/[[r2_buckets]]/' -e 's/^# binding = "IMG"/binding = "IMG"/' -e 's/^# bucket_name = "pf-mails"/bucket_name = "pf-mails"/' -e "s#^IMG_PUBLICA = \".*\"#IMG_PUBLICA = \"$URL\"#" wrangler.toml
echo "   URL: $URL"
echo "3/4 Subiendo el worker..."
npx wrangler deploy >/dev/null 2>&1 || { echo "Falló el deploy. Mandale captura a Claude."; exit 1; }
echo "4/4 Guardando la clave de imágenes..."
npx wrangler secret put IMG_KEY < .clave_imagenes >/dev/null 2>&1 && echo "LISTO, todo activado."
