// emojis.js: saca los emojis de las descripciones sin dejar el texto roto.
//  - Emoji al principio de un renglón o entre palabras: se saca.
//  - Emoji que separaba dos frases ("MUERDAGO 🌟 Ahora podés", "x4 🦇🎃 ¡Un detalle"): queda un punto.
//  - Si un párrafo o renglón tenía solo emojis, se borra ese párrafo vacío.
//  - Nunca toca lo que está dentro de etiquetas HTML.

const EM = '(?:\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u2642|\\u2640)(?:\\uFE0F|\\u200D(?:\\p{Extended_Pictographic}|\\u2642|\\u2640)|\\p{Emoji_Modifier})*';
const RUN = new RegExp('[ \\u00a0]*(?:&nbsp;)*(?:' + EM + ')(?:(?:[ \\u00a0]|&nbsp;)*(?:' + EM + '))*(?:[ \\u00a0]|&nbsp;)*', 'gu');
const UNO = new RegExp(EM, 'u');
const VACIO = '\u0000';

export function tieneEmojis(s) { return typeof s === 'string' && UNO.test(s); }

export function sinEmojis(html) {
  if (typeof html !== 'string' || !UNO.test(html)) return html;
  const partes = html.split(/(<[^>]*>)/).map(seg => {
    if (seg.startsWith('<') || !UNO.test(seg)) return seg;
    const nuevo = seg.replace(RUN, (m, off, str) => {
      const antes = str.slice(0, off).replace(/&nbsp;/g, ' ').trimEnd();
      const despues = str.slice(off + m.length).replace(/&nbsp;/g, ' ').trimStart();
      if (!antes || !despues) return '';                       // principio o final del renglón
      if (/[\p{L}\d"'%)]$/u.test(antes) && /^[\p{Lu}¡¿]/u.test(despues)) return '. ';   // separaba dos frases
      if (/^[.,;:!?)]/.test(despues)) return '';                 // antes de un signo, sin espacio
      return ' ';
    });
    return nuevo.replace(/&nbsp;| /g, ' ').trim() === '' ? VACIO : nuevo;
  });
  let out = partes.join('');
  // Párrafos o renglones que quedaron vacíos por sacar los emojis
  for (let i = 0; i < 3; i++) out = out.replace(/<(p|li|span|strong|b|em|h[1-6])\b[^>]*>(?:\u0000|\s)*<\/\1>/g, VACIO);
  out = out.replace(/(?:<br\s*\/?>\s*)?\u0000(?:\s*<br\s*\/?>)?/g, m => /<br/.test(m) ? '<br>' : '');
  return out.replace(/\u0000/g, '');
}
