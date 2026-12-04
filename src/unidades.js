// unidades.js: unifica cómo se escriben las unidades.
//   Títulos y variantes: "10 U", "x20un", "6 unidades" -> "10 Un", "x20 Un", "6 Un"
//   Descripciones: "10 u", "x8 Un", "20 und." -> "10 unidades", "x8 unidades", "20 unidades." (1 -> "1 unidad")
// Solo toca la palabra de unidad cuando viene pegada o justo después de un número.
// No agrega unidades donde no hay.

// (si después viene otro número no toca: "7 u 8 años")
// número (1, 10, 1.000, 22,5) + espacio opcional (también &nbsp;) + palabra de unidad
const UNI = '(?:unidades|unidad|unids?|unds?|uds?|un|u)';
const RE = new RegExp('(\\d+(?:[.,]\\d+)*)((?:\\s|&nbsp;|\\u00a0)*)(' + UNI + ')(\\.?)(?![\\p{L}\\d])(?!\\s*\\d)', 'giu');

// El punto de abreviatura ("und.") se saca si sigue texto en minúscula; si termina la frase, queda.
function puntoFinal(punto, str, fin) {
  if (!punto) return '';
  return /^\s*\p{Ll}/u.test(str.slice(fin)) ? '' : punto;
}

function esUnoSolo(num) { return /^0*1$/.test(num); }

// Títulos y variantes
export function unidadesTitulo(s) {
  if (typeof s !== 'string' || !s) return s;
  return s.replace(RE, (m, num, esp, uni, punto, off, str) => `${num} Un` + puntoFinal(punto, str, off + m.length));
}

// Descripciones (HTML): solo el texto, nunca dentro de etiquetas
export function unidadesDescripcion(html) {
  if (typeof html !== 'string' || !html) return html;
  return html.split(/(<[^>]*>)/).map(part => {
    if (part.startsWith('<')) return part;
    return part.replace(RE, (m, num, esp, uni, punto, off, str) => {
      // Si ya dice "unidad/unidades" bien escrito (en cualquier mayúscula), no se toca.
      const l = uni.toLowerCase();
      if (l === 'unidades' || (l === 'unidad' && esUnoSolo(num))) return m;
      const w = esUnoSolo(num) ? 'unidad' : 'unidades';
      return `${num} ${w}` + puntoFinal(punto, str, off + m.length);
    });
  }).join('');
}
