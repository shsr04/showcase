/**
 * Kyu/dan ranks and handicap rules for goban. Pure module, no storage or DOM.
 *
 * Rating scale (EGF-like): 100 points per rank, 1d = 2100, 1k = 2000, 20k = 100, 30k = -900.
 * Handicap per board size (see docs/superpowers/specs/2026-12-17-goban-ranks-design.md):
 * - rank gap d = round(rating difference / 100), the weaker side takes Black;
 * - stones: 19x19 min(d, 9), 13x13 min(floor(d / 1.5), 9), 9x9 min(floor(d / 3), 5);
 * - the gap the stones leave lowers komi (points per rank 7 / 4 / 2.5); komi ends in .5, in [-20.5, 6.5].
 *
 * Deviation: one "stone" is no placed stone. Fixed placement starts at 2 stones, so a
 * one-stone handicap is Black moving first with komi 0.5, as in Japanese practice.
 */

export const RANK_POINTS = 100;
/** Rating of 1k; 1d is one rank above. */
export const ONE_KYU = 2000;
export const MIN_RATING = -900;
export const MAX_RATING = 2900;
export const EVEN_KOMI = 6.5;
export const HANDICAP_KOMI = 0.5;
export const MIN_KOMI = -20.5;

/** Board-size constants: ranks one stone is worth, stone cap, komi points per rank. */
export const BOARD_HANDICAP = Object.freeze({
  9: Object.freeze({ ranksPerStone: 3, maxStones: 5, pointsPerRank: 2.5 }),
  13: Object.freeze({ ranksPerStone: 1.5, maxStones: 9, pointsPerRank: 4 }),
  19: Object.freeze({ ranksPerStone: 1, maxStones: 9, pointsPerRank: 7 }),
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const boardInfo = (size) => BOARD_HANDICAP[size] ?? BOARD_HANDICAP[19];

/**
 * Nearest rank to a rating as a signed step: 1 = 1d, 0 = 1k, -29 = 30k.
 * @param {number} rating
 * @returns {number} clamped to 30k..9d
 */
function rankStep(rating) {
  return clamp(Math.round((rating - ONE_KYU) / RANK_POINTS), -29, 9);
}

/**
 * @param {number} rating
 * @returns {{kind: 'kyu'|'dan', n: number}} nearest rank, 30k..9d
 */
export function rankOf(rating) {
  const s = rankStep(rating);
  return s >= 1 ? { kind: 'dan', n: s } : { kind: 'kyu', n: 1 - s };
}

/**
 * @param {number} rating
 * @returns {string} e.g. '12k' or '3d'
 */
export function formatRank(rating) {
  const r = rankOf(rating);
  return `${r.n}${r.kind === 'dan' ? 'd' : 'k'}`;
}

/**
 * Parses '12k', '3d', '12 kyu' or '3 dan'.
 * @param {string} text
 * @returns {number|null} the rating at the centre of that rank, or null when invalid
 */
export function ratingOfRank(text) {
  const m = /^\s*(\d{1,2})\s*(k|kyu|d|dan)\s*$/i.exec(String(text));
  if (!m) return null;
  const n = Number(m[1]);
  const dan = m[2][0].toLowerCase() === 'd';
  if (n < 1 || (dan ? n > 9 : n > 30)) return null;
  return dan ? ONE_KYU + n * RANK_POINTS : ONE_KYU - (n - 1) * RANK_POINTS;
}

/**
 * Position inside the current rank band, for the progress bar.
 * A rating at the centre of its rank gives 0.5; the next rank starts at 1.
 * @param {number} rating
 * @returns {number} in [0, 1]
 */
export function rankProgress(rating) {
  const s = rankStep(rating);
  const low = ONE_KYU + s * RANK_POINTS - RANK_POINTS / 2;
  return clamp((rating - low) / RANK_POINTS, 0, 1);
}

/**
 * Rounds to the nearest number ending in .5 (ties go up).
 * @param {number} x
 * @returns {number}
 */
export function halfKomi(x) {
  return Math.round(x - 0.5) + 0.5;
}

/**
 * Handicap for a rank gap on one board size.
 * `stones` is the nominal count (1 = no placed stone, komi 0.5); `placed` is what goes on the board.
 * `compensation` is the rank gap the stones and komi make up, used by the rating update.
 * @param {number} size 9, 13 or 19
 * @param {number} gap rank difference, >= 0 (rounded)
 * @returns {{stones: number, placed: number, komi: number, compensation: number}}
 */
export function handicapFor(size, gap) {
  const d = Math.max(0, Math.round(gap));
  const { ranksPerStone, maxStones, pointsPerRank } = boardInfo(size);
  const stones = Math.min(Math.floor(d / ranksPerStone + 1e-9), maxStones);
  const base = stones >= 1 ? HANDICAP_KOMI : EVEN_KOMI;
  const left = d - stones * ranksPerStone;
  const komi = clamp(halfKomi(base - left * pointsPerRank), MIN_KOMI, EVEN_KOMI);
  return { stones, placed: stones >= 2 ? stones : 0, komi, compensation: compensationRanks(size, stones, komi) };
}

/**
 * Ranks of advantage Black gets from stones and komi, measured against an even game (komi 6.5).
 * @param {number} size
 * @param {number} stones nominal stones (0 for even, 1 for komi only)
 * @param {number} komi
 * @returns {number} >= 0 for any handicap game
 */
export function compensationRanks(size, stones, komi) {
  const { ranksPerStone, pointsPerRank } = boardInfo(size);
  const base = stones >= 1 ? HANDICAP_KOMI : EVEN_KOMI;
  return stones * ranksPerStone + (base - komi) / pointsPerRank;
}

/**
 * Japanese fixed handicap points, as point indices (y * size + x, row 0 at the top).
 * 2: upper right + lower left; 3: + lower right; 4: + upper left; 5: 4 + centre;
 * 6: 4 + left and right sides; 7: 6 + centre; 8: 6 + top and bottom sides; 9: 8 + centre.
 * 9x9 uses the 3-3 points and the centre, up to 5.
 * @param {number} size
 * @param {number} stones
 * @returns {number[]} empty below 2 stones
 */
export function handicapPoints(size, stones) {
  const { maxStones } = boardInfo(size);
  const n = Math.min(Math.floor(stones), maxStones);
  if (n < 2) return [];
  const lo = size === 9 ? 2 : 3;
  const hi = size - 1 - lo;
  const mid = (size - 1) / 2;
  const at = (x, y) => y * size + x;
  const tr = at(hi, lo), bl = at(lo, hi), br = at(hi, hi), tl = at(lo, lo), c = at(mid, mid);
  const l = at(lo, mid), r = at(hi, mid), t = at(mid, lo), b = at(mid, hi);
  const corners = [tr, bl, br, tl].slice(0, Math.min(n, 4));
  if (n <= 4) return corners;
  if (n === 5) return [...corners, c];
  if (n === 6) return [...corners, l, r];
  if (n === 7) return [...corners, l, r, c];
  if (n === 8) return [...corners, l, r, t, b];
  return [...corners, l, r, t, b, c];
}

/**
 * Sets up a game against the CPU.
 * Auto: the weaker side takes Black and gets stones and komi for the rank gap.
 * Even: komi 6.5, no stones, the colour setting picks the side.
 * @param {{size: number, player: number, cpu: number, mode: 'auto'|'even', color?: 'black'|'white'|'nigiri', random?: () => number}} o
 *   `player` and `cpu` are ratings
 * @returns {{humanBlack: boolean, stones: number, placed: number, komi: number, compensation: number, gap: number, nigiri: boolean}}
 */
export function matchSetup(o) {
  const random = o.random ?? Math.random;
  const gap = Math.round(Math.abs(o.player - o.cpu) / RANK_POINTS);
  if (o.mode === 'even') {
    const color = o.color ?? 'nigiri';
    const humanBlack = color === 'black' ? true : color === 'white' ? false : random() < 0.5;
    return { humanBlack, stones: 0, placed: 0, komi: EVEN_KOMI, compensation: 0, gap, nigiri: color !== 'black' && color !== 'white' };
  }
  const equal = o.player === o.cpu;
  const humanBlack = equal ? random() < 0.5 : o.player < o.cpu;
  return { humanBlack, ...handicapFor(o.size, gap), gap, nigiri: equal };
}

/**
 * One-line description of a setup from the player's side.
 * @param {{humanBlack: boolean, stones: number, placed: number, komi: number}} s
 * @returns {string} e.g. 'You take Black with 3 stones, komi 0.5'
 */
export function describeSetup(s) {
  const komi = `komi ${s.komi}`;
  if (s.placed >= 2) {
    return s.humanBlack ? `You take Black with ${s.placed} stones, ${komi}` : `You take White, the CPU has ${s.placed} stones, ${komi}`;
  }
  return `You take ${s.humanBlack ? 'Black' : 'White'}, ${komi}`;
}
