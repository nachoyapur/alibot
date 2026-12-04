-- Tablas de la sincronización de stock (base D1 "stock-sync").
CREATE TABLE IF NOT EXISTS grupo (
  id INTEGER PRIMARY KEY,
  nombre TEXT,
  stock INTEGER,                      -- NULL = todavía no arrancó
  ver INTEGER NOT NULL DEFAULT 0,
  ts INTEGER
);
CREATE TABLE IF NOT EXISTS miembro (
  grupo_id INTEGER NOT NULL,
  plat TEXT NOT NULL,                 -- 'ML' o 'TN'
  item TEXT NOT NULL,                 -- MLA... o id de producto de Tiendanube
  var TEXT NOT NULL DEFAULT '',       -- id de variación (ML) o de variante (TN)
  nombre TEXT,
  visto INTEGER,                      -- último stock que le vimos o le pusimos
  pend INTEGER NOT NULL DEFAULT 0,    -- 1 = falta escribirle el stock del grupo
  ts INTEGER,                         -- cuándo le escribimos por última vez
  err TEXT,
  PRIMARY KEY (plat, item, var)
);
CREATE INDEX IF NOT EXISTS miembro_grupo ON miembro (grupo_id);
CREATE TABLE IF NOT EXISTS cola (grupo_id INTEGER PRIMARY KEY, ts INTEGER);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, grupo_id INTEGER, txt TEXT);
CREATE TABLE IF NOT EXISTS respaldo (plat TEXT NOT NULL, item TEXT NOT NULL, var TEXT NOT NULL DEFAULT '', stock INTEGER, ts INTEGER, PRIMARY KEY (plat, item, var));
