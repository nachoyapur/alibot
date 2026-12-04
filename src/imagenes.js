// imagenes.js: depósito de imágenes para los mails de Perfit (pedido de Tobias, 27/11/2026).
// Las imágenes se guardan en el bucket R2 "pf-mails" (binding IMG) y los mails las toman de la URL pública
// del bucket (r2.dev), así no pasan por el worker ni gastan pedidos del plan gratis.
// Subir y listar piden la clave IMG_KEY (aparte de ADMIN_KEY y LECTURA_KEY) en el encabezado "x-clave".
//   PUT  /img/subir?nombre=pf-kt1-01.jpg   (cuerpo = la imagen)  -> { ok, nombre, url }
//   GET  /img/lista?prefijo=pf-kt1          -> lista de imágenes
//   POST /img/ticket                       -> { ticket } válido 2 horas, solo para SUBIR (encabezado x-ticket),
//                                            así el navegador sube sin conocer la clave
//   GET  /img/ver/<nombre>                  -> muestra la imagen (para vistas previas; los mails usan la URL pública)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'x-clave, x-ticket, content-type',
};
const NOMBRE_OK = /^[a-z0-9][a-z0-9._\-\/]{0,150}\.(jpg|jpeg|png|gif|webp)$/i;
const TIPOS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

export function makeImagenes() {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
  const publica = (env, nombre) => env.IMG_PUBLICA ? `${String(env.IMG_PUBLICA).replace(/\/$/, '')}/${nombre}` : null;

  async function handle(req, env, url) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (!env.IMG) return json({ error: 'falta el bucket R2 (binding IMG)' }, 500);
    const p = url.pathname;

    if (p.startsWith('/img/ver/') && req.method === 'GET') {
      const nombre = decodeURIComponent(p.slice('/img/ver/'.length));
      const obj = await env.IMG.get(nombre);
      if (!obj) return new Response('no existe', { status: 404, headers: CORS });
      return new Response(obj.body, { headers: { ...CORS, 'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' } });
    }

    const conClave = !!env.IMG_KEY && (req.headers.get('x-clave') || '') === env.IMG_KEY;
    const ticket = req.headers.get('x-ticket') || '';
    const conTicket = p === '/img/subir' && /^[a-f0-9]{32}$/.test(ticket) && env.KV && (await env.KV.get('imgticket:' + ticket)) === '1';
    if (!conClave && !conTicket) return json({ error: 'no autorizado' }, 401);

    if (p === '/img/ticket' && req.method === 'POST') {
      const t = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
      await env.KV.put('imgticket:' + t, '1', { expirationTtl: 7200 });
      return json({ ticket: t, vence: 'en 2 horas' });
    }

    if (p === '/img/subir' && (req.method === 'PUT' || req.method === 'POST')) {
      const nombre = url.searchParams.get('nombre') || '';
      if (!NOMBRE_OK.test(nombre) || nombre.includes('..')) return json({ error: 'nombre no válido (letras, números, - _ . / y extensión de imagen)' }, 400);
      const datos = await req.arrayBuffer();
      if (!datos.byteLength) return json({ error: 'imagen vacía' }, 400);
      if (datos.byteLength > 10 * 1024 * 1024) return json({ error: 'más de 10 MB' }, 400);
      const ext = nombre.split('.').pop().toLowerCase();
      await env.IMG.put(nombre, datos, { httpMetadata: { contentType: TIPOS[ext], cacheControl: 'public, max-age=31536000' } });
      return json({ ok: true, nombre, bytes: datos.byteLength, url: publica(env, nombre), ver: `${url.origin}/img/ver/${nombre}` });
    }

    if (p === '/img/lista' && req.method === 'GET') {
      const r = await env.IMG.list({ prefix: url.searchParams.get('prefijo') || undefined, limit: 1000 });
      return json({ imagenes: r.objects.map(o => ({ nombre: o.key, bytes: o.size, subida: o.uploaded, url: publica(env, o.key) })), truncado: r.truncated });
    }

    return json({ error: 'usá /img/subir, /img/lista o /img/ver/<nombre>' }, 404);
  }
  return { handle };
}
