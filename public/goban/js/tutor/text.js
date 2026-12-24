/**
 * Turns a comment template into text segments. Pure: no DOM, so the page can
 * add the segments with `textContent` and `<em>` elements only.
 */
import { coord } from '../rules.js';

/** Sort key of a point: column first, then row number from the bottom. */
function pointOrder(size) {
  return (a, b) => (a % size) - (b % size) || (size - (a - (a % size)) / size) - (size - (b - (b % size)) / size);
}

function joinPoints(points, size, board) {
  const list = [...new Set(points)].sort(pointOrder(size));
  if (list.length > 3) {
    const stones = list.every((p) => board?.[p] > 0);
    return `the ${list.length} marked ${stones ? 'stones' : 'points'}`;
  }
  const names = list.map((p) => coord(p, size));
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Renders a template. `*name*` becomes an italic segment, `{move}` the key move
 * and `{points}` the highlighted points; the first letter is upper case.
 * @param {string} template
 * @param {{key: number, points: number[], size: number, board: ArrayLike<number>}} ctx
 *   `key < 0` means no key move
 * @returns {{segments: {text: string, em: boolean}[], plain: string}}
 */
export function renderComment(template, { key, points, size, board }) {
  const move = key >= 0 ? coord(key, size) : 'that move';
  const text = String(template)
    .replaceAll('{move}', move)
    .replaceAll('{points}', () => joinPoints(points ?? [], size, board));
  const segments = [];
  const re = /\*(?=\S)([^*]*\S)\*/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) segments.push({ text: text.slice(last, m.index), em: false });
    segments.push({ text: m[1], em: true });
    last = re.lastIndex;
  }
  if (last < text.length) segments.push({ text: text.slice(last), em: false });
  if (segments.length) segments[0].text = segments[0].text[0].toUpperCase() + segments[0].text.slice(1);
  return { segments, plain: segments.map((s) => s.text).join('') };
}

/**
 * How long a bubble stays before it fades.
 * @param {string} plain
 * @returns {number} milliseconds, 4000 to 6000
 */
export function fadeMs(plain) {
  return Math.min(6000, Math.max(4000, 2500 + 35 * plain.length));
}
