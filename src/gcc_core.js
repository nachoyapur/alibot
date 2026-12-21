// gcc_core.js: API Cloud Core de Gestion Center Cloud (GCC, sistema de gestión), solo lectura (pedido de Nacho, 20/12/2026).
// Se usa desde /leer/gcc (src/leer.js) con LECTURA_KEY. Secretos: GCC_DB (nombre de base) y GCC_TOKEN.
// Manual: MNL-APIC-001-1 rev. 2 (30/10/2026). SOAP 1.2 en
// https://www.gestioncentercloud.com.ar/webexternas/api/apicloudcore.asmx
//
// Métodos (todos piden dbName, token, FechaDesde, FechaHasta):
//   GetCtaCteClientes    (IdCliente opcional)    -> comprobantes de venta con saldo
//   GetCtaCteProveedores (IdProveedor opcional)  -> comprobantes de compra con saldo
//   GetCobranzas                                 -> recibos, medios de pago y aplicaciones
//   GetPagos                                     -> órdenes de pago, medios y aplicaciones
//   GetCheques  (Tipo Tercero|Propio, Estado En Cartera|Endosado|Depositado, opcionales)
//   GetLibroMayor (Cuenta contable opcional)     -> asientos (Debe/Haber) por cuenta
//
// No hay método de libro de IVA en el manual: el IVA sale del mayor filtrando
// las cuentas de IVA Débito / IVA Crédito.
// Uso: const api = crearApiCloudCore({ dbName, token }); await api.ctaCteClientes('01/12/2026','20/12/2026')
// Fechas: el manual no dice el formato; se mandan como vienen (probar dd/mm/aaaa).

const URL_API = 'https://www.gestioncentercloud.com.ar/webexternas/api/apicloudcore.asmx';
const NS = 'https://www.gestioncentercloud.com.ar/';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function desc(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

export function armarSobre(metodo, params) {
  // Los opcionales van siempre, vacíos si no se usan: si falta la etiqueta, GCC da error (visto el 20/12/2026).
  const campos = Object.entries(params)
    .map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('');
  return '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">' +
    `<soap12:Body><${metodo} xmlns="${NS}">${campos}</${metodo}></soap12:Body></soap12:Envelope>`;
}

// Parser mínimo: devuelve los hijos directos de un bloque como lista de {tag, inner}.
function hijos(xml) {
  const out = [];
  const re = /<([A-Za-z_][\w.-]*)(\s[^>]*)?(\/>|>)/g;
  let m;
  while ((m = re.exec(xml))) {
    const tag = m[1];
    if (m[0].endsWith('/>')) { out.push({ tag, inner: null }); continue; }
    // buscar el cierre que corresponde, contando anidados del mismo nombre
    let prof = 1, i = re.lastIndex;
    const reTag = new RegExp(`<(/?)${tag}(\\s[^>]*)?\\s*(/?)>`, 'g');
    reTag.lastIndex = i;
    let t;
    while ((t = reTag.exec(xml))) {
      if (t[0].endsWith("/>")) continue;
      prof += t[1] ? -1 : 1;
      if (prof === 0) break;
    }
    if (!t) break;
    out.push({ tag, inner: xml.slice(i, t.index) });
    re.lastIndex = reTag.lastIndex;
  }
  return out;
}

const NUM = new Set(['Importe', 'Saldo', 'Debe', 'Haber']);

function aObjeto(inner) {
  const o = {};
  for (const h of hijos(inner)) {
    if (h.inner === null) { o[h.tag] = null; continue; }
    if (/<[A-Za-z_]/.test(h.inner)) {
      o[h.tag] = hijos(h.inner).map(x => (x.inner === null ? {} : aObjeto(x.inner)));
    } else {
      const v = desc(h.inner.trim());
      o[h.tag] = NUM.has(h.tag) ? Number(v) : v;
    }
  }
  return o;
}

// Devuelve { estado, error, filas } a partir de la respuesta SOAP.
export function leerRespuesta(xml, metodo, lista) {
  const ini = xml.indexOf(`<${metodo}Result`);
  if (ini < 0) {
    const f = /<(?:soap12?:)?Text[^>]*>([\s\S]*?)<\//.exec(xml) || /<faultstring>([\s\S]*?)</.exec(xml);
    throw new Error(`GCC ${metodo}: respuesta inesperada${f ? ': ' + desc(f[1]) : ''}`);
  }
  const res = hijos(xml.slice(ini))[0];
  const obj = aObjeto(res.inner || '');
  const filas = Array.isArray(obj[lista]) ? obj[lista] : [];
  return { estado: obj.Estado, error: obj.ErrMsn || '', filas };
}

export function crearApiCloudCore({ dbName, token, fetchFn = fetch, url = URL_API }) {
  if (!dbName || !token) throw new Error('Faltan dbName o token de GCC');
  async function llamar(metodo, lista, extra) {
    const body = armarSobre(metodo, { dbName, token, ...extra });
    const r = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': `application/soap+xml; charset=utf-8; action="${NS}${metodo}"` },
      body,
    });
    const txt = await r.text();
    const out = leerRespuesta(txt, metodo, lista);
    if (out.estado && out.estado !== 'OK') throw new Error(`GCC ${metodo}: ${out.error || out.estado}`);
    return out.filas;
  }
  const rango = (d, h) => ({ FechaDesde: d, FechaHasta: h });
  return {
    ctaCteClientes: (d, h, idCliente) => llamar('GetCtaCteClientes', 'CtasCtes', { ...rango(d, h), IdCliente: idCliente }),
    ctaCteProveedores: (d, h, idProveedor) => llamar('GetCtaCteProveedores', 'CtasCtes', { ...rango(d, h), IdProveedor: idProveedor }),
    cobranzas: (d, h) => llamar('GetCobranzas', 'CzasPagos', rango(d, h)),
    pagos: (d, h) => llamar('GetPagos', 'CzasPagos', rango(d, h)),
    cheques: (d, h, tipo, estado) => llamar('GetCheques', 'Cheques', { ...rango(d, h), Tipo: tipo, Estado: estado }),
    libroMayor: (d, h, cuenta) => llamar('GetLibroMayor', 'LibroMayor', { ...rango(d, h), Cuenta: cuenta }),
  };
}

// Resumen rápido de cuenta corriente: total, saldo pendiente y cantidad por tipo de comprobante.
export function resumirCtaCte(filas) {
  const porTC = {};
  let total = 0, saldo = 0;
  for (const f of filas) {
    const k = f.TC || '?';
    porTC[k] ??= { cantidad: 0, importe: 0, saldo: 0 };
    porTC[k].cantidad++; porTC[k].importe += f.Importe || 0; porTC[k].saldo += f.Saldo || 0;
    total += f.Importe || 0; saldo += f.Saldo || 0;
  }
  return { comprobantes: filas.length, total, saldo, porTC };
}

// IVA desde el mayor: suma Debe/Haber por cuenta (pasar las cuentas de IVA del plan de cuentas).
export function resumirMayor(filas) {
  const porCuenta = {};
  for (const f of filas) {
    const k = `${f.Cuenta} ${f.Descripcion || ''}`.trim();
    porCuenta[k] ??= { debe: 0, haber: 0, movimientos: 0 };
    porCuenta[k].debe += f.Debe || 0; porCuenta[k].haber += f.Haber || 0; porCuenta[k].movimientos++;
  }
  return porCuenta;
}
