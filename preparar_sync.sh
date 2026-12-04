#!/bin/bash
# Prepara la sincronización de stock ML <-> Tiendanube. Se puede correr más de una vez sin romper nada.
# Uso:  cd ~/Documents/stock-alertas && bash preparar_sync.sh
set -e
cd "$(dirname "$0")"

echo ""
echo "1/4  Creando la base de datos (si ya existe, sigue de largo)..."
npx wrangler d1 create stock-sync > /dev/null 2>&1 || true

ID=$(npx wrangler d1 list --json 2>/dev/null | node -e '
let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
  try { const d = JSON.parse(s.slice(s.indexOf("["))).find(x => x.name === "stock-sync"); process.stdout.write(d ? (d.uuid || d.database_id || "") : ""); }
  catch (e) { process.stdout.write(""); }
});')
if [ -z "$ID" ]; then
  echo "No pude encontrar la base stock-sync. Copiá todo lo que salió en la Terminal y mandáselo a Claude."
  npx wrangler d1 list || true
  exit 1
fi
echo "     Base lista: $ID"

if ! grep -q "d1_databases" wrangler.toml; then
  printf '\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "stock-sync"\ndatabase_id = "%s"\n' "$ID" >> wrangler.toml
  echo "     Agregada a wrangler.toml"
fi

echo ""
echo "2/4  Creando las tablas..."
npx wrangler d1 execute stock-sync --remote --yes --file=data/esquema.sql > /dev/null
echo "     Tablas listas"

echo ""
echo "3/4  Cargando los grupos de publicaciones (tarda un poco)..."
npx wrangler d1 execute stock-sync --remote --yes --file=data/grupos.sql > /dev/null
npx wrangler d1 execute stock-sync --remote --yes --command "SELECT (SELECT COUNT(*) FROM grupo) AS grupos, (SELECT COUNT(*) FROM miembro) AS publicaciones"

echo ""
echo "4/4  Publicando el bot..."
npx wrangler deploy

echo ""
echo "LISTO. La sincronización quedó cargada y APAGADA (no escribe nada todavía)."
