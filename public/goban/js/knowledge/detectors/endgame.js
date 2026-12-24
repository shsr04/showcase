/**
 * Detectors for the endgame concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Both detectors read edge shapes only and give the mover's colour.
 */
import { after as after1 } from '../position.js';
import { skip, fact, chain } from './util.js';
import { endgame as plans } from './plans.js';

/**
 * Edge frames of a first-line point: for each edge the point lies on, the
 * inward normal and the two directions along the edge, as index offsets.
 * @param {number} size
 * @param {number} idx
 * @returns {{n: number, ts: number[]}[]}
 */
function edgeFrames(size, idx) {
  const x = idx % size;
  const y = (idx - x) / size;
  const out = [];
  if (y === size - 1) out.push({ n: -size, ts: [1, -1] });
  if (y === 0) out.push({ n: size, ts: [1, -1] });
  if (x === 0) out.push({ n: 1, ts: [size, -size] });
  if (x === size - 1) out.push({ n: -1, ts: [size, -size] });
  return out;
}

/**
 * Point idx + k * t + j * n, or -1 when it leaves the board.
 * @param {number} size
 * @param {number} idx
 * @param {number} t along offset
 * @param {number} k steps along
 * @param {number} n inward offset
 * @param {number} j steps inward
 */
function step(size, idx, t, k, n, j) {
  const x = idx % size;
  const y = (idx - x) / size;
  const vx = (v) => (Math.abs(v) === 1 ? v : 0);
  const vy = (v) => (Math.abs(v) === size ? Math.sign(v) : 0);
  const nx = x + k * vx(t) + j * vx(n);
  const ny = y + k * vy(t) + j * vy(n);
  return nx >= 0 && ny >= 0 && nx < size && ny < size ? ny * size + nx : -1;
}

/**
 * hane-and-connect-endgame: a first-line hane under an enemy second-line stone,
 * diagonal to an own second-line stone, where an enemy cut at the connecting
 * point is illegal or leaves the cutting stone in atari without a capture.
 * The enemy stone above belongs to a chain of 2+ stones (a border, not a lone
 * stone in your area).
 * Mover's colour. Points: the move and the connecting point.
 * @param {import('./util.js').Ctx} ctx
 */
function haneAndConnect(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const { after, move, color } = ctx;
  const { size, board } = after;
  const enemy = 3 - color;
  const out = [];
  for (const { n, ts } of edgeFrames(size, move)) {
    const above = step(size, move, 0, 0, n, 1);
    if (above < 0 || board[above] !== enemy || chain(after, above).stones.length < 2) continue;
    for (const t of ts) {
      const cut = step(size, move, t, -1, n, 0);
      const own = step(size, move, t, -1, n, 1);
      const far = step(size, move, t, 1, n, 0);
      if (cut < 0 || own < 0 || far < 0) continue;
      if (board[cut] !== 0 || board[far] !== 0 || board[own] !== color) continue;
      if (!cutFails(after, cut, enemy)) continue;
      out.push(fact(color, [move, cut], move, 0));
    }
  }
  return out;
}

/**
 * True when an enemy stone at `cut` is illegal, or captures nothing and has one
 * liberty, so the mover takes it next.
 * @param {import('../position.js').Position} pos
 * @param {number} cut
 * @param {1|2} enemy
 */
function cutFails(pos, cut, enemy) {
  const next = after1({ ...pos, ko: -1 }, cut, enemy);
  if (!next) return true;
  const stones = (b) => b.reduce((s, v) => s + (v === 3 - enemy ? 1 : 0), 0);
  if (stones(next.board) !== stones(pos.board)) return false;
  const c = chain(next, cut);
  return c.liberties.length === 1;
}

/**
 * monkey-jump: a first-line move three points along the edge from an own
 * second-line stone, with the four points between and the point above the
 * move empty, the first-line point beyond empty, and an enemy stone just
 * beyond on the second or third line (no own stone there). The base stone and
 * that enemy stone each belong to a chain of 2+ stones. Mover's colour.
 * Points: the base stone and the move.
 * @param {import('./util.js').Ctx} ctx
 */
function monkeyJump(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const { after, move, color } = ctx;
  const { size, board } = after;
  const enemy = 3 - color;
  const out = [];
  for (const { n, ts } of edgeFrames(size, move)) {
    for (const t of ts) {
      const base = step(size, move, t, -3, n, 1);
      const far = step(size, move, t, 1, n, 0);
      if (base < 0 || far < 0 || board[base] !== color || board[far] !== 0) continue;
      if (chain(after, base).stones.length < 2) continue;
      const gap = [[-1, 0], [-2, 0], [-1, 1], [-2, 1], [0, 1]].map(([k, j]) => step(size, move, t, k, n, j));
      if (gap.some((p) => p < 0 || board[p] !== 0)) continue;
      const side = [[0, 2], [1, 1], [1, 2]].map(([k, j]) => step(size, move, t, k, n, j)).filter((p) => p >= 0);
      if (side.some((p) => board[p] === color)) continue;
      if (!side.some((p) => board[p] === enemy && chain(after, p).stones.length >= 2)) continue;
      out.push(fact(color, [base, move], move, 0));
    }
  }
  return out;
}

export default {
  ...plans,
  'hane-and-connect-endgame': haneAndConnect,
  'monkey-jump': monkeyJump,
};

/**
 * Edge proposer: empty first-line points within Chebyshev distance 2 of an
 * enemy stone on lines 1-3. Both detectors play on the first line beside such
 * a stone: the hane under it, the monkey jump in front of it (near a corner
 * that stone may stand on the first line of the other edge).
 * @param {import('../model.js').Model} model
 * @param {1|2} color
 * @returns {number[]}
 */
function proposeEdge(model, color) {
  const { size: n, board } = model.pos;
  const line = (v) => Math.min(v, n - 1 - v);
  const out = [];
  for (let q = 0; q < board.length; q++) {
    const x = q % n;
    const y = (q - x) / n;
    if (board[q] || Math.min(line(x), line(y)) !== 0) continue;
    let hit = false;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(n - 1, y + 2) && !hit; yy++) {
      for (let xx = Math.max(0, x - 2); xx <= Math.min(n - 1, x + 2); xx++) {
        const l = Math.min(line(xx), line(yy));
        if (board[yy * n + xx] === 3 - color && l <= 2) { hit = true; break; }
      }
    }
    if (hit) out.push(q);
  }
  return out;
}

/**
 * Proposers of this category, id to `(model, color, params) => number[]` (see proposers.js).
 * @type {Readonly<Record<string, (model: import('../model.js').Model, color: 1|2, params: object) => number[]>>}
 */
export const PROPOSERS = Object.freeze({
  'edge-near-enemy': proposeEdge,
});
