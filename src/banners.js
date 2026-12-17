// Banners con productos marcados (hotspots) en la página de inicio de la tienda minorista (16/12/2026).
// Rutas:
//   GET /banners.js        -> script que agrega los puntos sobre los banners (lo carga /popup.js)
//   GET /banners/datos     -> precio, stock y foto de los productos marcados (público, cache 10 min)
// Para agregar otro banner: sumar una entrada en BANNERS (link del banner, archivo de cada imagen y los puntos en %).

const BASE_IMG = 'https://acdn-us.mitiendanube.com/stores/002/288/817/themes/brasilia/';

// p: id de producto de Tiendanube; x, y: posición del punto en % de la imagen.
const NAC = {
  rojo: 300343104, pastel: 300343171, fuerte: 300343210, palido: 300343133, vintage: 300343199,
  dorado: 300343144, blancodor: 300343252, oliva: 300343240, cerceta: 300343114, menta: 300343162,
  celpal: 300343180, celeste: 300343223, blanco: 300343191, plateado: 300343153,
};

const BANNERS = [
  {
    link: '/nacaradas',
    // El botón "VER MÁS" dibujado en la foto lleva a la sección de servilletas (el resto del banner sigue yendo al link del banner)
    boton: '/comprar-por-producto/servilletas/',
    imagenes: [
      {
        // Compu (7 x 2)
        archivo: '2-slide-1794493104372-8306908962',
        // Servilleta 6: en la foto es beige, se pinta del tono Símil Dorado
        retoque: { src: BASE_IMG + '2-slide-1794493104372-8306908962-c489fe883459a23c0e8200b9cd008b161794493108-1920-1920.webp', rect: [72.81, 0, 87.19, 49.73] },
        zonaBoton: [43, 85, 57, 99],
        puntos: [
          ['rojo', 7.14, 17], ['pastel', 21.43, 17], ['fuerte', 35.71, 17], ['palido', 50, 17], ['vintage', 64.29, 17], ['dorado', 78.57, 17], ['blancodor', 92.86, 17],
          ['oliva', 7.14, 71], ['cerceta', 21.43, 71], ['menta', 35.71, 71], ['celpal', 50, 71], ['celeste', 64.29, 71], ['blanco', 78.57, 71], ['plateado', 92.86, 71],
        ],
      },
      {
        // Celular (3 x 4)
        archivo: '2-slide-1794492885916-4743230833',
        retoque: { src: BASE_IMG + '2-slide-1794492885916-4743230833-74b5bd0cd0a151d67090a778dc038fc81794492892-1024-1024.webp', rect: [65.37, 25.6, 100, 52.5] },
        zonaBoton: [30, 83, 70, 96],
        puntos: [
          ['rojo', 16.67, 9], ['pastel', 50, 9], ['fuerte', 83.33, 9],
          ['palido', 16.67, 34], ['vintage', 50, 34], ['dorado', 83.33, 34],
          ['blancodor', 16.67, 60], ['oliva', 50, 60], ['cerceta', 83.33, 60],
          ['menta', 16.67, 79], ['celeste', 50, 79], ['blanco', 83.33, 79],
        ],
      },
    ],
  },
];

// Nombre corto para la tarjeta: "Servilleta Premium Texturada Papel Relieve Nacarado Rojo 33x33 20u" -> "Servilleta Nacarada Rojo"
function corto(n) {
  return n.replace(/Premium Texturada Papel Relieve Nacarado/i, 'Nacarada').replace(/\bSimil\b/g, 'Símil').replace(/\bPalido\b/g, 'Pálido').replace(/\s+\d+\s*x\s*\d+.*$/i, '').replace(/\s+/g, ' ').trim();
}

function idsTodos() {
  const s = new Set();
  for (const b of BANNERS) for (const im of b.imagenes) for (const p of im.puntos) s.add(NAC[p[0]] || p[0]);
  return [...s];
}

export function makeBanners({ tnFetch }) {
  async function handle(req, env, url, ctx) {
    if (url.pathname === '/banners.js') return script(url);
    if (url.pathname === '/banners/datos') return datos(req, env, ctx);
    return new Response('no encontrado', { status: 404 });
  }

  async function datos(req, env, ctx) {
    // Se guarda 10 minutos en KV (en workers.dev el cache de Cloudflare no funciona) para no consultar Tiendanube en cada visita.
    const hit = env.KV ? await env.KV.get('banners_datos_v1') : null;
    if (hit) return cors(new Response(hit, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600' } }));
    const out = {};
    await Promise.all(idsTodos().map(async (id) => {
      try {
        const p = await tnFetch(env, 'GET', `/products/${id}?fields=id,name,variants,images,canonical_url,published`);
        if (!p) return;
        const vs = p.variants || [];
        const v = vs[0] || {};
        const precio = Number(v.price) || 0;
        const promo = Number(v.promotional_price) || 0;
        const stock = vs.some((x) => x.stock == null || Number(x.stock) > 0);
        const img = (p.images && p.images[0] && p.images[0].src) || '';
        out[id] = {
          n: corto((p.name && (p.name.es || Object.values(p.name)[0])) || ''),
          u: p.canonical_url || '',
          p: precio, pp: promo && promo < precio ? promo : 0,
          s: stock && p.published !== false,
          i: img.replace(/-1024-1024\.(\w+)$/, '-240-0.$1'),
        };
      } catch (e) { /* si falla uno, sigue con el resto */ }
    }));
    const txt = JSON.stringify(out);
    if (env.KV && Object.keys(out).length) ctx.waitUntil(env.KV.put('banners_datos_v1', txt, { expirationTtl: 600 }));
    return cors(new Response(txt, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600' } }));
  }

  function cors(res) {
    const r = new Response(res.body, res);
    r.headers.set('Access-Control-Allow-Origin', '*');
    return r;
  }

  function script(url) {
    const cfg = {
      datos: `${url.protocol}//${url.host}/banners/datos`,
      banners: BANNERS.map((b) => ({ link: b.link, boton: b.boton || '', imagenes: b.imagenes.map((im) => ({ archivo: im.archivo, retoque: im.retoque || null, zonaBoton: im.zonaBoton || null, puntos: im.puntos.map(([k, x, y]) => [NAC[k] || k, x, y]) })) })),
    };
    const js = `(function(){var __name=function(f){return f};(${cliente.toString()})(${JSON.stringify(cfg)});})();`;
    return new Response(js, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' } });
  }

  return { handle };
}

// ---------- Lo que corre en la tienda ----------
function cliente(cfg) {
  if (location.pathname !== '/' && location.pathname !== '') return;
  if (window.__pfBanners) return; window.__pfBanners = 1;

  var css = '.pfhs{position:absolute;z-index:3;pointer-events:none}' +
    '.pfhs canvas{position:absolute;display:block;pointer-events:none}' +
    '.pfhs-pt{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#fff;border:0;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer;padding:0;pointer-events:auto}' +
    '.pfhs-pt::after{content:"";position:absolute;inset:8px;border-radius:50%;background:#2e7d6b}' +
    '.pfhs-pt::before{content:"";position:absolute;inset:-6px;border-radius:50%;border:2px solid #fff;opacity:.8;animation:pfhsp 1.8s infinite}' +
    '@keyframes pfhsp{0%{transform:scale(.7);opacity:.9}100%{transform:scale(1.5);opacity:0}}' +
    '.pfhs-card{position:absolute;z-index:4;width:250px;background:#fff;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:12px;display:none;color:#1d1d1f;text-align:left;pointer-events:auto;font:14px/1.35 inherit}' +
    '.pfhs-card.on{display:block}' +
    '.pfhs-row{display:flex;gap:10px;align-items:center;margin-bottom:8px}' +
    '.pfhs-card img.pfhs-ph{width:72px!important;height:72px!important;flex:none;object-fit:contain;border-radius:8px;background:#fafafa;margin:0}' +
    '.pfhs-nm{font-weight:600;font-size:14px;margin-bottom:4px}' +
    '.pfhs-old{color:#888;text-decoration:line-through;font-size:12px}.pfhs-pr{font-size:16px;font-weight:700}.pfhs-tr{color:#2e7d6b;font-size:13px}' +
    '.pfhs-btn{display:block;text-align:center;margin-top:4px;background:#2e7d6b;color:#fff!important;text-decoration:none!important;border-radius:8px;padding:8px;font-weight:600}' +
    '.pfhs-sin{color:#b00;font-size:13px;font-weight:600}' +
    '.pfhs-zona{position:absolute;pointer-events:auto;display:block;border-radius:24px;z-index:2}' +
    '.pfhs-tap{position:absolute;inset:0;pointer-events:auto;-webkit-tap-highlight-color:transparent}' +
    '.pfhs.cerca .pfhs-pt{opacity:0;transform:scale(.6);transition:opacity .18s,transform .18s}' +
    '.pfhs.cerca .pfhs-pt.ver{opacity:1;transform:none}' +
    '@media (max-width:767px){.pfhs-pt{width:20px;height:20px;margin:-10px 0 0 -10px}.pfhs-pt::after{inset:6px}.pfhs-card{width:220px}.pfhs-card img.pfhs-ph{width:56px!important;height:56px!important}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var datos = null, esperando = [];
  fetch(cfg.datos).then(function (r) { return r.json(); }).then(function (d) { datos = d; esperando.forEach(function (f) { f(); }); }).catch(function () { datos = {}; });
  function conDatos(f) { if (datos) f(); else esperando.push(f); }

  function plata(n) { return '$' + n.toLocaleString('es-AR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // --- retoque de color (servilleta 6 -> Símil Dorado), se calcula una vez por imagen ---
  var retoques = {};
  function s2l(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function l2s(c) { c = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(c * 255))); }
  function f(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
  function fi(t) { var t3 = t * t * t; return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787; }
  function rgb2lab(r, g, b) { r = s2l(r); g = s2l(g); b = s2l(b); var X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883; var fx = f(X), fy = f(Y), fz = f(Z); return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]; }
  function lab2rgb(L, a, b) { var fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200; var X = fi(fx) * 0.95047, Y = fi(fy), Z = fi(fz) * 1.08883; return [l2s(3.2406 * X - 1.5372 * Y - 0.4986 * Z), l2s(-0.9689 * X + 1.8758 * Y + 0.0415 * Z), l2s(0.0557 * X - 0.2040 * Y + 1.0570 * Z)]; }
  function retoque(rt) {
    if (retoques[rt.src]) return retoques[rt.src];
    retoques[rt.src] = fetch(rt.src).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (b) { return createImageBitmap(b); }).then(function (bm) {
      var x0 = Math.round(rt.rect[0] / 100 * bm.width), y0 = Math.round(rt.rect[1] / 100 * bm.height), x1 = Math.round(rt.rect[2] / 100 * bm.width), y1 = Math.round(rt.rect[3] / 100 * bm.height), w = x1 - x0, h = y1 - y0;
      var c = document.createElement('canvas'); c.width = w; c.height = h; var cx = c.getContext('2d'); cx.drawImage(bm, x0, y0, w, h, 0, 0, w, h);
      var im = cx.getImageData(0, 0, w, h), d = im.data, n = w * h, lab = new Float32Array(n * 3), wt = new Float32Array(n), sL = 0, sa = 0, sb = 0, k = 0, i;
      for (i = 0; i < n; i++) { var l = rgb2lab(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); lab[i * 3] = l[0]; lab[i * 3 + 1] = l[1]; lab[i * 3 + 2] = l[2]; var ch = Math.hypot(l[1], l[2]), hu = Math.atan2(l[2], l[1]) * 180 / Math.PI; var v = Math.min(1, Math.max(0, (ch - 6) / 6)); if (!(hu > 15 && hu < 95 && l[0] > 30)) v = 0; wt[i] = v; if (v > 0.9) { sL += l[0]; sa += l[1]; sb += l[2]; k++; } }
      if (!k) return null; sL /= k; sa /= k; sb /= k;
      var dL = 53 - sL, da = 1.5 - sa, db = 25 - sb;
      for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < w; xx++) {
        var s = 0, q = 0; for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var X2 = xx + dx, Y2 = yy + dy; if (X2 >= 0 && Y2 >= 0 && X2 < w && Y2 < h) { s += wt[Y2 * w + X2]; q++; } }
        var vv = s / q; if (vv <= 0) continue; i = yy * w + xx;
        var p = lab2rgb(lab[i * 3] + dL * vv, lab[i * 3 + 1] + da * vv, lab[i * 3 + 2] + db * vv); d[i * 4] = p[0]; d[i * 4 + 1] = p[1]; d[i * 4 + 2] = p[2];
      }
      cx.putImageData(im, 0, 0); return c;
    }).catch(function () { return null; });
    return retoques[rt.src];
  }

  var card = null, hide = null, swipers = [];
  function pausar(on) { swipers.forEach(function (sw) { try { if (sw && sw.autoplay) { on ? sw.autoplay.stop() : sw.autoplay.start(); } } catch (e) { } }); }
  function cerrar() { if (card) card.classList.remove('on'); if (activo) { activo.classList.remove('ver'); activo = null; } pausar(false); }

  function mostrar(cap, pt, id, x, y) {
    clearTimeout(hide);
    var dd = (datos || {})[id];
    if (!dd) return;
    if (card && card.parentNode !== cap) card.parentNode && card.parentNode.removeChild(card);
    if (!card) { card = document.createElement('div'); card.className = 'pfhs-card'; card.addEventListener('mouseenter', function () { clearTimeout(hide); }); card.addEventListener('mouseleave', cerrar); card.addEventListener('click', function (e) { e.stopPropagation(); }); }
    if (card.parentNode !== cap) cap.appendChild(card);
    var precio = dd.pp || dd.p, h = '<div class="pfhs-row"><img class="pfhs-ph" src="' + esc(dd.i) + '" alt=""><div><div class="pfhs-nm">' + esc(dd.n) + '</div>';
    if (!dd.s) h += '<div class="pfhs-sin">Sin stock</div>';
    else { if (dd.pp) h += '<div class="pfhs-old">' + plata(dd.p) + '</div>'; h += '<div class="pfhs-pr">' + plata(precio) + '</div><div class="pfhs-tr">' + plata(Math.round(precio * 0.9)) + ' con transferencia</div>'; }
    h += '</div></div><a class="pfhs-btn" href="' + esc(dd.u) + '">Ver producto</a>';
    card.innerHTML = h; card.classList.add('on'); pausar(true);
    var W = cap.clientWidth, H = cap.clientHeight, px = x / 100 * W, py = y / 100 * H, l = px + 18, t = py - 20;
    if (l + card.offsetWidth > W) l = px - 18 - card.offsetWidth; if (l < 4) l = 4;
    if (t + card.offsetHeight > H) t = H - card.offsetHeight - 4; if (t < 4) t = 4;
    card.style.left = l + 'px'; card.style.top = t + 'px';
  }

  var conMouse = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches, activo = null;
  function montar(a, img, conf, boton) {
    if (img.__pfhs) return; img.__pfhs = 1;
    var slide = a.parentNode; if (getComputedStyle(slide).position === 'static') slide.style.position = 'relative';
    var cap = document.createElement('div'); cap.className = 'pfhs'; slide.appendChild(cap);
    function ubicar() { cap.style.left = img.offsetLeft + 'px'; cap.style.top = img.offsetTop + 'px'; cap.style.width = img.offsetWidth + 'px'; cap.style.height = img.offsetHeight + 'px'; }
    ubicar(); if (window.ResizeObserver) new ResizeObserver(ubicar).observe(img); window.addEventListener('resize', ubicar);
    if (conf.retoque) retoque(conf.retoque).then(function (c) {
      if (!c) return; var cv = document.createElement('canvas'); cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0);
      var r = conf.retoque.rect; cv.style.left = r[0] + '%'; cv.style.top = r[1] + '%'; cv.style.width = (r[2] - r[0]) + '%'; cv.style.height = (r[3] - r[1]) + '%';
      cap.insertBefore(cv, cap.firstChild);
    });
    if (conf.zonaBoton && boton) {
      var z = document.createElement('a'); z.className = 'pfhs-zona'; z.href = boton; z.setAttribute('aria-label', 'Ver más');
      var zr = conf.zonaBoton; z.style.left = zr[0] + '%'; z.style.top = zr[1] + '%'; z.style.width = (zr[2] - zr[0]) + '%'; z.style.height = (zr[3] - zr[1]) + '%';
      z.addEventListener('click', function (e) { e.stopPropagation(); });
      cap.appendChild(z);
    }
    // En el celu (sin mouse) los puntos tampoco se ven: al tocar una servilleta se abre su tarjeta.
    if (!conMouse) {
      cap.classList.add('cerca');
      var tap = document.createElement('div'); tap.className = 'pfhs-tap'; cap.appendChild(tap);
      tap.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var r = cap.getBoundingClientRect(), pts = cap.querySelectorAll('.pfhs-pt'), mejor = null, dm = 1e9;
        for (var i = 0; i < pts.length; i++) {
          var b = pts[i], x = r.left + parseFloat(b.style.left) / 100 * r.width, y = r.top + parseFloat(b.style.top) / 100 * r.height, dd = Math.hypot(e.clientX - x, e.clientY - y);
          if (dd < dm) { dm = dd; mejor = b; }
        }
        if (mejor) mejor.click();
      });
    }
    // Con mouse: los puntos aparecen solo cuando el mouse se acerca.
    if (conMouse) {
      cap.classList.add('cerca');
      slide.addEventListener('mousemove', function (e) {
        var r = cap.getBoundingClientRect(), pts = cap.querySelectorAll('.pfhs-pt');
        for (var i = 0; i < pts.length; i++) {
          var b = pts[i], x = r.left + parseFloat(b.style.left) / 100 * r.width, y = r.top + parseFloat(b.style.top) / 100 * r.height;
          var cerca = Math.hypot(e.clientX - x, e.clientY - y) < 110 || b === activo;
          b.classList.toggle('ver', cerca);
        }
      });
      slide.addEventListener('mouseleave', function () { var pts = cap.querySelectorAll('.pfhs-pt'); for (var i = 0; i < pts.length; i++) if (pts[i] !== activo) pts[i].classList.remove('ver'); });
    }
    conDatos(function () {
      conf.puntos.forEach(function (p) {
        if (!datos[p[0]]) return;
        var b = document.createElement('button'); b.type = 'button'; b.className = 'pfhs-pt'; b.setAttribute('aria-label', datos[p[0]].n);
        b.style.left = p[1] + '%'; b.style.top = p[2] + '%';
        b.addEventListener('mouseenter', function () { activo = b; b.classList.add('ver'); mostrar(cap, b, p[0], p[1], p[2]); });
        b.addEventListener('mouseleave', function () { hide = setTimeout(cerrar, 300); });
        b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (activo && activo !== b) activo.classList.remove('ver'); activo = b; b.classList.add('ver'); mostrar(cap, b, p[0], p[1], p[2]); });
        cap.appendChild(b);
      });
    });
  }

  function buscar() {
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var src = (img.getAttribute('data-srcset') || '') + ' ' + (img.getAttribute('srcset') || '') + ' ' + (img.getAttribute('src') || '') + ' ' + (img.getAttribute('data-src') || '');
      cfg.banners.forEach(function (bn) {
        for (var j = 0; j < bn.imagenes.length; j++) if (src.indexOf(bn.imagenes[j].archivo) >= 0) {
          var a = img.closest('a') || img;
          montar(a, img, bn.imagenes[j], bn.boton);
          var sc = img.closest('.swiper-container'); if (sc && sc.swiper && swipers.indexOf(sc.swiper) < 0) swipers.push(sc.swiper);
          break;
        }
      });
    }
  }
  document.addEventListener('click', function () { cerrar(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buscar); else buscar();
  setTimeout(buscar, 1500); setTimeout(buscar, 4000);
}
