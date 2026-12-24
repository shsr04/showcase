/**
 * The parts of the playout policy that read the board only: the local 3x3 answer to the last move, the capture that saves a
 * chain in atari, the vital point of a small eye, and the mask of unconditional territory. The playout itself runs on the
 * incremental chains (chains.js).
 */
import { createTopology } from '../rules.js';
import { createBenson } from '../knowledge/status.js';

// Note: the slots run clockwise from the north, two bits each: 0 empty, 1 own, 2 other, 3 edge.
const SLOT_CELL = [1, 2, 5, 8, 7, 6, 3, 0];
const ALLOWED = { '.': 1, X: 2, O: 4, '#': 8, '?': 15, x: 13, o: 11 };

/** `DEST[s][i]`: where symmetry `s` (bit 0: mirror, bits 1 and 2: quarter turns) moves slot `i`. */
const DEST = Array.from({ length: 8 }, (_, s) => Array.from({ length: 8 }, (_, i) => {
  const m = s & 1 ? (8 - i) % 8 : i;
  return (m + 2 * (s >> 1)) % 8;
}));

/** Sets `table` for every code the allowed sets admit. */
function fillCodes(table, allowed, i, code, weight) {
  if (i === 8) {
    table[code] = weight;
    return;
  }
  for (let v = 0; v < 4; v++) if (allowed[i] & (1 << v)) fillCodes(table, allowed, i + 1, code | (v << (2 * i)), weight);
}

/**
 * The local shapes, the classic 3x3 set of the Monte Carlo engines before neural networks (hane, cut, side), written by us (no
 * GNU Go data). Each `shape` is 9 characters, row by row from the north: `X` own stone, `O` other stone, `.` empty, `#` edge,
 * `?` any, `x` not an own stone, `o` not an other stone. The centre is the move. A shape stands for its 8 symmetries and, unless
 * `mover` is set, for the same shape with the colours swapped.
 * @type {ReadonlyArray<{name: string, shape: string, mover?: boolean}>}
 */
export const LOCAL_SHAPES = Object.freeze([
  { name: 'hane 1', shape: 'XOX...???' },
  { name: 'hane 2', shape: 'XO....?.?' },
  { name: 'hane 3', shape: 'XO?X..x.?' },
  { name: 'hane 4', shape: 'XOO...?.?', mover: true },
  { name: 'attach', shape: '.O.X.....' },
  { name: 'cut 1a', shape: 'XO?O.o?o?' },
  { name: 'cut 1b', shape: 'XO?O.X???' },
  { name: 'cut 2', shape: '?X?O.Oooo' },
  { name: 'cut keima', shape: 'OX?o.O???' },
  { name: 'side 1', shape: 'X.?O.?##?' },
  { name: 'side 2', shape: 'OX?X.O###' },
  { name: 'side 3', shape: '?X?x.O###' },
  { name: 'side 4', shape: '?XOx.x###' },
  { name: 'side 5', shape: '?OXX.O###' },
]);

const SWAP = { X: 'O', O: 'X', x: 'o', o: 'x' };

/** 1 for every 3x3 code that matches a local shape. @type {Uint8Array} */
export const LOCAL = (() => {
  const table = new Uint8Array(65536);
  for (const { shape, mover } of LOCAL_SHAPES) {
    const forms = mover ? [shape] : [shape, [...shape].map((ch) => SWAP[ch] ?? ch).join('')];
    for (const form of forms) {
      const base = SLOT_CELL.map((at) => ALLOWED[form[at]]);
      for (let s = 0; s < 8; s++) {
        const allowed = new Array(8);
        for (let i = 0; i < 8; i++) allowed[DEST[s][i]] = base[i];
        fillCodes(table, allowed, 0, 0, 1);
      }
    }
  }
  return table;
})();

// Note: Board value to 2-bit cell for Black and for White to move: 0 empty, 1 own, 2 other.
const CELLS = [null, Uint8Array.of(0, 1, 2), Uint8Array.of(0, 2, 1)];

/** The 8 neighbours of every point in slot order (N, NE, E, SE, S, SW, W, NW), -1 off the board; built once per context. */
export function around(ctx) {
  if (ctx.n8) return ctx.n8;
  const { n, nbr, diag } = ctx, n8 = new Int32Array(n * 8);
  for (let p = 0, k = 0; p < n; p++, k += 4) n8.set([nbr[k], diag[k + 1], nbr[k + 2], diag[k + 3], nbr[k + 3], diag[k + 2], nbr[k + 1], diag[k]], p * 8);
  return (ctx.n8 = n8);
}

/**
 * The local answer: one of the 8 neighbours of `last` whose 3x3 shape is in `LOCAL_SHAPES`, each with the same chance
 * among those that are no own eye and acceptable; -1 without one. The shapes are looked up first, and only a drawn point is
 * checked, so a point that fails costs one more draw.
 * @param {object} x the playout context
 * @param {Uint8Array} b
 * @param {number} last the last move
 * @param {1|2} c the side to move
 * @param {number} ko
 * @param {Uint8Array|null} masked
 * @param {Int32Array} respP scratch of eight entries
 * @param {Function} isOwnEye
 * @param {Function} acceptable the board's own check
 * @returns {number}
 */
export function localAnswer(x, b, last, c, ko, masked, respP, isOwnEye, acceptable) {
  const n8 = around(x), map = CELLS[c];
  let found = 0;
  for (let k = last * 8, end = k + 8; k < end; k++) {
    const q = n8[k];
    if (q < 0 || b[q] !== 0 || q === ko || (masked && masked[q])) continue;
    let code = 0;
    for (let i = 0, j = q * 8; i < 8; i++, j++) {
      const r = n8[j];
      code |= (r < 0 ? 3 : map[b[r]]) << (2 * i);
    }
    if (LOCAL[code] === 1) respP[found++] = q;
  }
  while (found > 0) {
    const i = (x.rng() * found) | 0, q = respP[i];
    if (!isOwnEye(x, b, q, c) && acceptable(x, b, q, c)) return q;
    respP[i] = respP[--found];
  }
  return -1;
}

/**
 * Scratch of `counterCapture` for a board of `n` points.
 * @param {number} n
 */
export const counterScratch = (n) => ({ mark: new Uint32Array(n), seen: new Uint32Array(n), gen: 0, own: new Int32Array(n), opp: new Int32Array(n) });

/**
 * The move that saves the chain at `q` by capturing: the single liberty of an opponent chain next to it. Among several the
 * lowest point wins, so both boards pick the same; -1 without one. It reads the board only, no chain state.
 * @param {Int32Array} nbr
 * @param {Uint8Array} b
 * @param {number} q a stone of the chain to save
 * @param {number} ko
 * @param {ReturnType<typeof counterScratch>} s
 * @returns {number}
 */
export function counterCapture(nbr, b, q, ko, s) {
  if (s.gen >= 0xffff0000) {
    s.mark.fill(0);
    s.seen.fill(0);
    s.gen = 0;
  }
  const { mark, seen, own, opp } = s, c = b[q], g = ++s.gen;
  let best = -1, size = 1;
  own[0] = q;
  mark[q] = g;
  for (let i = 0; i < size; i++) {
    for (let k = own[i] * 4, end = k + 4; k < end; k++) {
      const r = nbr[k];
      if (r < 0 || b[r] === 0) continue;
      if (b[r] === c) {
        if (mark[r] !== g) {
          mark[r] = g;
          own[size++] = r;
        }
        continue;
      }
      // Note: An opponent chain; it is in atari when all its liberties are one point. Every walk has its own mark, so a walk cut short hides no stone from the next.
      const g2 = ++s.gen;
      let lib = -1, two = false, n2 = 1;
      opp[0] = r;
      seen[r] = g2;
      for (let j = 0; j < n2 && !two; j++) {
        for (let k2 = opp[j] * 4, end2 = k2 + 4; k2 < end2; k2++) {
          const t = nbr[k2];
          if (t < 0) continue;
          if (b[t] === 0) {
            if (lib === -1) lib = t;
            else if (t !== lib) {
              two = true;
              break;
            }
          } else if (b[t] !== c && seen[t] !== g2) {
            seen[t] = g2;
            opp[n2++] = t;
          }
        }
      }
      if (!two && lib >= 0 && lib !== ko && (best === -1 || lib < best)) best = lib;
    }
  }
  return best;
}

/**
 * True when an eye space of these points is one eye only, even if its owner plays first after the points became empty or an
 * attack on the vital point has to be answered: 1 to 3 points, the square and the pyramid of 4, the bulky and the crossed
 * five, the rabbity six.
 * @param {Int32Array} nbr
 * @param {Int32Array} pts
 * @param {number} size how many of `pts` count
 */
export function deadShape(nbr, pts, size) {
  if (size <= 3) return true;
  if (size > 6) return false;
  let links = 0;
  let top = 0;
  for (let i = 0; i < size; i++) {
    const d = linksOf(nbr, pts, size, pts[i]);
    links += d;
    if (d > top) top = d;
  }
  links /= 2;
  if (size === 4) return top === 3 || links === 4;
  return size === 5 ? top === 4 || links === 5 : top === 4 && links === 6;
}

/** The points `vitalPoint` has seen, by the number of the call; enough for 19x19. */
const seen = new Uint32Array(361);
let seenGen = 0;

/** The number of neighbours of `p` among the first `size` of `pts`. */
function linksOf(nbr, pts, size, p) {
  let d = 0;
  for (let k = p * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q < 0) continue;
    for (let j = 0; j < size; j++) if (pts[j] === q) d++;
  }
  return d;
}

/**
 * The point both sides want in the eye of `owner` around `q`, else -1. The eye is the region of empty points and stones of the
 * other colour that only `owner` borders, of 3 to 6 points.
 * 1. An empty eye has one when the shape can be killed: the point with the most neighbours in the eye. The square of four has
 *    none, since no single move decides it.
 * 2. With a stone inside it is the empty point with the most neighbours in the eye, at least two.
 * @param {Int32Array} nbr the neighbour table
 * @param {Uint8Array} b
 * @param {number} q a point of the eye
 * @param {1|2} owner
 * @param {Int32Array} reg scratch of six entries
 * @param {boolean} [mine] the owner is about to play in the eye: an empty eye that lives gives its best point too
 * @returns {number}
 */
export function vitalPoint(nbr, b, q, owner, reg, mine = false) {
  let size = 1;
  let stones = 0;
  if (seenGen === 0xffffffff) {
    seen.fill(0);
    seenGen = 0;
  }
  const gen = ++seenGen;
  reg[0] = q;
  seen[q] = gen;
  for (let i = 0; i < size; i++) {
    const at = reg[i] * 4;
    if (b[reg[i]] !== 0) stones++;
    for (let k = at; k < at + 4; k++) {
      const x = nbr[k];
      if (x < 0 || seen[x] === gen || b[x] === owner) continue;
      if (size === 6) return -1;
      seen[x] = gen;
      reg[size++] = x;
    }
  }
  if (size < 3) return -1;
  let best = -1;
  let most = 1;
  let links = 0;
  for (let i = 0; i < size; i++) {
    const d = linksOf(nbr, reg, size, reg[i]);
    links += d;
    if (b[reg[i]] === 0 && d > most) {
      most = d;
      best = reg[i];
    }
  }
  if (stones > 0 || mine) return best;
  // Note: four links in four points are the square.
  return deadShape(nbr, reg, size) && !(size === 4 && links === 8) ? best : -1;
}

/** @type {Map<number, {solve: Function, chainOf: Int16Array, chainColor: Uint8Array, queue: Int32Array}>} */
const BENSONS = new Map();

/**
 * The empty points of either colour's unconditional territory (Benson's algorithm), for the playouts to leave alone.
 * @param {{size: number, board: Uint8Array}} game
 * @returns {Uint8Array} length `size ** 2`, 1 on a masked point
 */
export function bensonMask(game) {
  const { size, board } = game;
  const n = size * size;
  let w = BENSONS.get(size);
  if (!w) {
    w = { solve: createBenson(size), chainOf: new Int16Array(n), chainColor: new Uint8Array(n), queue: new Int32Array(n) };
    BENSONS.set(size, w);
  }
  const { solve, chainOf, chainColor, queue } = w;
  const { nbr } = createTopology(size);
  chainOf.fill(-1);
  let chains = 0;
  for (let p0 = 0; p0 < n; p0++) {
    if (board[p0] === 0 || chainOf[p0] >= 0) continue;
    const color = board[p0];
    let end = 1;
    queue[0] = p0;
    chainOf[p0] = chains;
    for (let i = 0; i < end; i++) {
      const p = queue[i];
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && board[q] === color && chainOf[q] < 0) {
          chainOf[q] = chains;
          queue[end++] = q;
        }
      }
    }
    chainColor[chains++] = color;
  }
  const { territory } = solve(board, chainOf, chainColor, chains);
  const mask = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (board[p] === 0 && territory[p] !== 0) mask[p] = 1;
  return mask;
}
