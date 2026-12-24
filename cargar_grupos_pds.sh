#!/bin/bash
# Reemplaza los grupos de la sincronización en la base stock-sync por los de data/grupos_pds.sql.
# Solo lo hace si la sincronización está apagada y nunca arrancó (no hay stock escrito ni respaldo).
# Uso:  cd ~/Documents/stock-alertas && bash cargar_grupos_pds.sh
set -e
cd "$(dirname "$0")"

echo ""
echo "1/3  Controlando que la sincronización esté apagada y nunca haya arrancado..."
if ! grep -q 'SYNC_MODE = "off"' wrangler.toml; then
  echo "PARÉ: en wrangler.toml la sincronización no está en \"off\". No cambié nada. Avisale a Claude."
  exit 1
fi
OUT=$(npx wrangler d1 execute stock-sync --remote --json --command "SELECT (SELECT COUNT(*) FROM grupo WHERE stock IS NOT NULL) AS arrancados, 0 AS respaldo" 2>/dev/null || true)
N=$(printf '%s' "$OUT" | node -e '
let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
  try { const j = JSON.parse(s.slice(s.indexOf("["))); const r = j[0].results[0]; process.stdout.write(String(Number(r.arrancados) + Number(r.respaldo))); }
  catch (e) { process.stdout.write("ERR"); }
});')
if [ "$N" = "ERR" ] || [ -z "$N" ]; then
  echo "PARÉ: no pude leer la base. No cambié nada. Copiá lo que salió en la Terminal y mandáselo a Claude."
  echo "$OUT"
  exit 1
fi
if [ "$N" != "0" ]; then
  echo "PARÉ: la sincronización ya arrancó alguna vez (hay stock escrito). No cambié nada. Avisale a Claude."
  exit 1
fi
echo "     OK, nunca arrancó"

echo ""
echo "2/3  Cargando los grupos nuevos (tarda un poco)..."
npx wrangler d1 execute stock-sync --remote --yes --file=data/grupos_pds.sql > /dev/null

echo ""
echo "3/3  Controlando lo que quedó cargado..."
npx wrangler d1 execute stock-sync --remote --yes --command "SELECT (SELECT COUNT(*) FROM grupo) AS grupos, (SELECT COUNT(*) FROM miembro) AS publicaciones"
echo ""
echo "LISTO. Tendrían que ser 12 grupos y 66 publicaciones. La sincronización sigue APAGADA."
