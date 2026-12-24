/**
 * Pattern compiler and matcher. Symbols: X own stone, O enemy stone, . empty (on board),
 * ? anything (also off board), # off board, * the move just played (own stone).
 * Pure module, no DOM access.
 */

/** @typedef {{orientations: {dx: number, dy: number, sym: string}[][]}} Pattern */

const TRANSFORMS = [
  (x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y],
  (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x],
];

/**
 * Compiles ASCII rows into the distinct orientations (up to eight).
 * @param {string[]} rows rectangular, exactly one '*'
 * @param {boolean} [allowLast] accept L for the opponent's preceding move
 * @returns {Pattern}
 */
export function compile(rows, allowLast = false) {
  const width = rows[0]?.length ?? 0;
  if (!rows.length || !width || rows.some((r) => r.length !== width)) throw new Error('pattern rows must be rectangular');
  let hasLast = false;
  let sx = -1;
  let sy = -1;
  const cells = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      const ch = row[x];
      if (ch === 'L' && allowLast) {
        if (hasLast) throw new Error('only one preceding move is possible');
        hasLast = true;
      } else if (!'XO.?#*'.includes(ch)) throw new Error(`unknown pattern symbol '${ch}'`);
      if (ch === '*') {
        if (sx >= 0) throw new Error('pattern needs exactly one *');
        sx = x; sy = y;
      }
      cells.push({ x, y, ch });
    }
  });
  if (sx < 0) throw new Error('pattern needs exactly one *');
  const seen = new Set();
  const orientations = [];
  for (const t of TRANSFORMS) {
    const list = cells.map(({ x, y, ch }) => {
      const [dx, dy] = t(x - sx, y - sy);
      return { dx, dy, sym: ch === '*' ? 'X' : ch };
    });
    list.sort((a, b) => a.dy - b.dy || a.dx - b.dx);
    const key = list.map((c) => `${c.dx},${c.dy}${c.sym}`).join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    orientations.push(list);
  }
  return { orientations };
}

/**
 * Matches a pattern with its '*' at idx. Requires a stone of `color` there.
 * @param {Pattern} pattern
 * @param {import('./position.js').Position} pos
 * @param {number} idx where '*' sits
 * @param {number} color colour of "own"
 * @returns {number[]|null} on-board matched points of the first matching orientation, '?' cells excluded
 */
export function matchAt(pattern, pos, idx, color) {
  const { size, board } = pos;
  if (board[idx] !== color) return null;
  const x0 = idx % size;
  const y0 = (idx - x0) / size;
  const enemy = 3 - color;
  for (const cells of pattern.orientations) {
    let ok = true;
    for (let i = 0; i < cells.length && ok; i++) {
      const { dx, dy, sym } = cells[i];
      if (sym === '?') continue;
      const x = x0 + dx;
      const y = y0 + dy;
      const on = x >= 0 && y >= 0 && x < size && y < size;
      if (sym === '#') ok = !on;
      else if (!on) ok = false;
      else {
        const v = board[y * size + x];
        if (sym === 'L') ok = v === enemy && pos.last === y * size + x;
        else ok = sym === 'X' ? v === color : sym === 'O' ? v === enemy : v === 0;
      }
    }
    if (!ok) continue;
    const pts = [];
    for (const { dx, dy, sym } of cells) {
      if (sym === '?' || sym === '#') continue;
      pts.push((y0 + dy) * size + x0 + dx);
    }
    return pts;
  }
  return null;
}
