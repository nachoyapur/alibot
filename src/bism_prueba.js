// bism_prueba.js: página para elegir el audio del Bismillah del panel (10/12/2026). Pública y sin datos: solo reproduce
// recitaciones de Wikimedia Commons (licencias libres) recortadas a la basmala.
export const AUDIOS = [
  { n: 1, quien: 'Aaqib Azeez, mujawwad (melódico, largo)', lic: 'CC BY-SA 4.0', url: 'https://upload.wikimedia.org/wikipedia/commons/f/f6/Chapter_1%2C_Al-Fatiha_%28Mujawwad%29_-_Recitation_of_the_Holy_Qur%27an.mp3', desde: 0.2, hasta: 17.3 },
  { n: 2, quien: 'Aaqib Azeez, murattal', lic: 'CC0', url: 'https://upload.wikimedia.org/wikipedia/commons/5/5f/Chapter_1%2C_Al-Fatiha_%28Murattal%29_-_Recitation_of_the_Holy_Qur%27an.mp3', desde: 0.5, hasta: 6.2 },
  { n: 3, quien: 'Recitación Al-Fatiha (kuran*sunnet*islam)', lic: 'CC0', url: 'https://upload.wikimedia.org/wikipedia/commons/8/85/001Fatiha.ogg', desde: 4.65, hasta: 7.6 },
  { n: 4, quien: 'Estilo Hamzah al-Kufi', lic: 'CC0', url: 'https://upload.wikimedia.org/wikipedia/commons/8/82/Al_Fatiha_in_Hamzah_al-Kufi_qiraat_style_or_harf.ogg', desde: 0.7, hasta: 4.8 },
  { n: 5, quien: 'Ibrahim Musa', lic: 'CC0', url: 'https://upload.wikimedia.org/wikipedia/commons/6/6d/AlF%C4%81tihatulKit%C4%81b.ogg', desde: 1.0, hasta: 5.7 },
  { n: 6, quien: 'Adeel Shaikh', lic: 'CC BY-SA 4.0', url: 'https://upload.wikimedia.org/wikipedia/commons/e/ea/Surah-Fathia.flac', desde: 0.2, hasta: 6.9 },
  { n: 7, quien: 'Anasskoko (basmala sola)', lic: 'CC BY-SA 4.0', url: 'https://upload.wikimedia.org/wikipedia/commons/9/9f/%D8%A8%D8%B3%D9%85%D9%84%D8%A9_%D9%88_%D8%A3%D8%BA%D8%B0%D9%8A%D8%A9.ogg', desde: 8.2, hasta: 14.6 },
  { n: 8, quien: 'Sheikh Sultan Al-Eid', lic: 'CC BY 3.0', url: 'https://upload.wikimedia.org/wikipedia/commons/d/d3/Surat_Alfateha.ogg', desde: 0, hasta: 6.5 },
  { n: 9, quien: 'Maher al-Muaiqly', lic: 'CC BY 3.0', url: 'https://upload.wikimedia.org/wikipedia/commons/9/9e/Surat_al-Fatiha_Recited_by_Maher_al-Muaiqaly.ogg', desde: 0, hasta: 7 },
];
export const pagina = () => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Elegir Bismillah</title>
<style>body{margin:0;background:#1f2430;color:#fff;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;padding:24px}h1{font-size:20px}
.a{display:flex;align-items:center;gap:12px;background:#2a3040;border-radius:12px;padding:12px 14px;margin:8px 0;max-width:640px}.a b{font-size:22px;width:30px}.a span{flex:1}.a small{color:#9aa3b2;display:block}
button{font:inherit;border:0;border-radius:9px;padding:8px 14px;background:#30d158;color:#06230f;font-weight:700;cursor:pointer}button.s{background:#3a4152;color:#fff;font-weight:400}label{color:#cfd3dc;font-size:14px}</style></head><body>
<h1>Elegí el Bismillah</h1><p style="color:#cfd3dc">Tocá ▶ en cada uno y decime el número que más te guste. <label><input type="checkbox" id="gr"> Un poco más grave</label></p>
${AUDIOS.map(a => `<div class="a"><b>${a.n}</b><span>${a.quien}<small>${a.lic} · Wikimedia Commons</small></span><button onclick="tocar(${a.n})">▶</button><button class="s" onclick="parar()">■</button></div>`).join('')}
<script>const A=${JSON.stringify(AUDIOS)};let au=null,tm=null;
function parar(){if(au){au.pause();au=null}clearTimeout(tm)}
function tocar(n){parar();const a=A.find(x=>x.n===n);au=new Audio(a.url);const g=document.getElementById('gr').checked;au.preservesPitch=false;au.webkitPreservesPitch=false;au.playbackRate=g?.88:1;
au.addEventListener('loadedmetadata',()=>{au.currentTime=a.desde;au.play();tm=setTimeout(parar,(a.hasta-a.desde)/(g?.88:1)*1000)},{once:true});au.load()}</script></body></html>`;
