/**
 * Shared helpers for detectors: the move context, neighbourhood and chain
 * queries on top of position.js, pattern lookups on top of patterns.js
 * (`shapeFact` for pattern detectors), the ladder's principal line, and two
 * reading helpers for positions where the defender is to move.
 * See detectors.js for the contract, including the meaning of `Fact.color`.
 * Pure module, no DOM access.
 */
import { PASS, createTopology } from '../../rules.js';
import { after as play, chainAt } from '../position.js';
import { compile, matchAt } from '../patterns.js';
import { readLadder } from '../reading.js';

/**
 * @typedef {import('../position.js').Position} Position
 * @typedef {{color: number, stones: number[], liberties: number[]}} Chain
 * @typedef {{before: Position, after: Position|null, move: number, color: 1|2,
 *   captured: number[], ownership?: Float32Array}} Ctx
 * @typedef {{color: 1|2, points: number[], key: number, severity: number, moves?: number[]}} RawFact
 */

/**
 * Builds the detector context for `color` playing `move` in `before`.
 * `after` is null when the move is illegal; `captured` lists the enemy stones
 * the move removed (empty for a pass or an illegal move).
 * @param {Position} before
 * @param {number} move point or PASS
 * @param {1|2} color
 * @param {Float32Array} [ownership]
 * @returns {Ctx}
 */
export function makeCtx(before, move, color, ownership) {
  const next = play(before, move, color);
  const captured = [];
  if (next && move !== PASS) {
    const seen = new Set();
    for (const q of neighbours(before, move)) {
      if (before.board[q] !== 3 - color || next.board[q] || seen.has(q)) continue;
      for (const s of chainAt(before, q).stones) { seen.add(s); captured.push(s); }
    }
  }
  const ctx = { before, after: next, move, color, captured };
  if (ownership) ctx.ownership = ownership;
  return ctx;
}

/**
 * True when a detector must report nothing: a pass or an illegal move.
 * @param {Ctx} ctx
 */
export const skip = (ctx) => ctx.move === PASS || ctx.move < 0 || !ctx.after;

/**
 * Builds a fact (without `concept`). Points are deduplicated; `moves` is
 * dropped when empty.
 *
 * `color` is the side the concept's `effect` judges:
 * - `color === ctx.color`: the move applied the concept. A `bonus` concept is
 *   good for the mover, a `penalty` concept is the mover's mistake.
 * - `color === 3 - ctx.color`: the move handed the concept to the opponent. Use
 *   it only for `bonus` concepts that now work for the opponent because of this
 *   move; running out of a working ladder gives a `ladder` fact of the chaser's
 *   colour. A consumer reads it as bad for the mover.
 * Never set `color` to the owner of the stones in `points` for that reason alone.
 * @param {1|2} color the side the concept's effect judges (see above)
 * @param {number[]} points stones or points that show it
 * @param {number} key the most important point
 * @param {number} severity stones at stake, 0 for pure shape
 * @param {number[]} [moves] follow-up line, first move first
 * @returns {RawFact}
 */
export function fact(color, points, key, severity, moves) {
  const f = { color, points: [...new Set(points)], key, severity };
  if (moves && moves.length) f.moves = moves;
  return f;
}

/**
 * Caches a value on the context, so detectors that share work compute it once.
 * Names are global per ctx: prefix them with the category, as in
 * `memo(ctx, 'liberties-capture:netted', fn)`.
 * @template T
 * @param {Ctx} ctx
 * @param {string} name `<category>:<name>`
 * @param {() => T} fn
 * @returns {T}
 */
export function memo(ctx, name, fn) {
  const cache = ctx._memo || (ctx._memo = new Map());
  if (!cache.has(name)) cache.set(name, fn());
  return cache.get(name);
}

/**
 * On-board orthogonal neighbours of a point.
 * @param {Position} pos
 * @param {number} idx
 * @returns {number[]}
 */
export function neighbours(pos, idx) {
  const { nbr } = createTopology(pos.size);
  const out = [];
  for (let k = idx * 4; k < idx * 4 + 4; k++) if (nbr[k] >= 0) out.push(nbr[k]);
  return out;
}

/**
 * Manhattan distance between two points.
 * @param {number} size
 * @param {number} a
 * @param {number} b
 */
export const distance = (size, a, b) =>
  Math.abs((a % size) - (b % size)) + Math.abs(Math.floor(a / size) - Math.floor(b / size));

/**
 * Points within Manhattan distance `d` of any of `points` (the points included).
 * @param {Position} pos
 * @param {number[]} points
 * @param {number} d
 * @returns {number[]}
 */
export function around(pos, points, d) {
  const { size } = pos;
  const out = new Set();
  for (const p of points) {
    const px = p % size;
    const py = (p - px) / size;
    for (let dy = -d; dy <= d; dy++) {
      const y = py + dy;
      if (y < 0 || y >= size) continue;
      const r = d - Math.abs(dy);
      for (let dx = -r; dx <= r; dx++) {
        const x = px + dx;
        if (x >= 0 && x < size) out.add(y * size + x);
      }
    }
  }
  return [...out];
}

/**
 * The chain at a point, or null on an empty point (chainAt of position.js).
 * @param {Position} pos
 * @param {number} idx
 * @returns {Chain|null}
 */
export const chain = (pos, idx) => chainAt(pos, idx);

/**
 * Distinct chains of `color` that touch any of `points` (or contain them).
 * @param {Position} pos
 * @param {number|number[]} points
 * @param {number} color
 * @returns {Chain[]}
 */
export function chainsTouching(pos, points, color) {
  const list = Array.isArray(points) ? points : [points];
  const seen = new Set();
  const out = [];
  const take = (q) => {
    if (pos.board[q] !== color || seen.has(q)) return;
    const c = chainAt(pos, q);
    c.stones.forEach((s) => seen.add(s));
    out.push(c);
  };
  for (const p of list) {
    take(p);
    for (const q of neighbours(pos, p)) take(q);
  }
  return out;
}

/**
 * Every chain of `color` on the board, optionally filtered.
 * @param {Position} pos
 * @param {number} color
 * @param {(c: Chain) => boolean} [keep]
 * @returns {Chain[]}
 */
export function chainsOf(pos, color, keep) {
  const seen = new Uint8Array(pos.board.length);
  const out = [];
  for (let i = 0; i < pos.board.length; i++) {
    if (pos.board[i] !== color || seen[i]) continue;
    const c = chainAt(pos, i);
    c.stones.forEach((s) => { seen[s] = 1; });
    if (!keep || keep(c)) out.push(c);
  }
  return out;
}

/**
 * True when `idx` touches a stone of the chain orthogonally.
 * @param {Position} pos
 * @param {Chain} c
 * @param {number} idx
 */
export const touches = (pos, c, idx) => neighbours(pos, idx).some((q) => c.stones.includes(q));

/**
 * True when `idx` may lie on or beside the ladder path of a two-liberty chain:
 * some stone of the chain has | |dx| - |dy| | <= width to it, and `idx` is not
 * more than one line behind that stone against the ladder's heading. The
 * heading is the sum of the directions from the chain to its liberties (a
 * ladder runs diagonally between them); a zero component means no limit.
 * A cheap filter before reading.
 * @param {Position} pos
 * @param {Chain} c
 * @param {number} idx
 * @param {number} [width]
 */
export function onLadderPath(pos, c, idx, width = 3) {
  const { size } = pos;
  let vx = 0;
  let vy = 0;
  for (const l of c.liberties) {
    for (const s of neighbours(pos, l)) {
      if (!c.stones.includes(s)) continue;
      vx += (l % size) - (s % size);
      vy += Math.floor(l / size) - Math.floor(s / size);
    }
  }
  const mx = idx % size;
  const my = Math.floor(idx / size);
  return c.stones.some((s) => {
    const dx = mx - (s % size);
    const dy = my - Math.floor(s / size);
    return Math.abs(Math.abs(dx) - Math.abs(dy)) <= width && dx * Math.sign(vx) >= -1 && dy * Math.sign(vy) >= -1;
  });
}

const compiled = new Map();

/**
 * Compiles a pattern once and caches it by its rows (compile of patterns.js).
 * @param {string[]} rows
 */
export function pattern(rows) {
  const k = rows.join('\n');
  let p = compiled.get(k);
  if (!p) compiled.set(k, (p = compile(rows)));
  return p;
}

/**
 * Matches pattern rows with '*' on `idx` for `color` (matchAt of patterns.js).
 * @param {string[]} rows
 * @param {Position} pos
 * @param {number} idx
 * @param {number} color
 * @returns {number[]|null} matched on-board points, or null
 */
export const matches = (rows, pos, idx, color) => matchAt(pattern(rows), pos, idx, color);

/**
 * Body of a pattern detector: the catalogue entry holds the shape as
 * `detector: {id, params: {rows}}` and the detector is
 * `(ctx, params) => shapeFact(ctx, params)`. Matches `params.rows` with '*' on
 * the move in `ctx.after`, for the mover. No fact on a pass, an illegal move
 * or a move that captured (the shape is judged without captures).
 * @param {Ctx} ctx
 * @param {{rows: string[]}} params
 * @returns {RawFact[]} one fact of the mover's colour, points the matched points, severity 0
 */
export function shapeFact(ctx, params) {
  if (skip(ctx) || ctx.captured.length) return [];
  const pts = matches(params.rows, ctx.after, ctx.move, ctx.color);
  return pts ? [fact(ctx.color, pts, ctx.move, 0)] : [];
}

const ladderCache = new WeakMap();

/**
 * readLadder with the default node limit, cached per Position object and chain.
 * In a game the `after` of one move is the `before` of the next, so a verdict
 * read for one move is reused by the next. Positions must not be mutated.
 * @param {Position} pos
 * @param {number} idx a stone of the chain
 * @returns {{verdict: 'yes'|'no'|'unknown', first: number, depth: number}}
 */
export function ladderOf(pos, idx) {
  let m = ladderCache.get(pos);
  if (!m) ladderCache.set(pos, (m = new Map()));
  const c = chainAt(pos, idx);
  if (!c) return readLadder(pos, idx);
  const k = Math.min(...c.stones);
  let r = m.get(k);
  if (!r) m.set(k, (r = readLadder(pos, idx)));
  return r;
}

/** The attacker fills the last liberty: 'yes' when it captures without a ko. */
function captureNow(pos, t, attacker) {
  const c = chainAt(pos, t);
  if (!c || c.liberties.length !== 1) return 'unknown';
  const q = play(pos, c.liberties[0], attacker);
  if (!q || q.ko !== -1) return 'unknown';
  return q.board[t] ? 'unknown' : 'yes';
}

/**
 * After a defender reply: one liberty is caught at once, two by ladder, three
 * escape. `depth` is the attacker's plies to the capture on the ladder line.
 */
function caughtAfterReply(q, t, attacker) {
  const c = chainAt(q, t);
  if (c.liberties.length >= 3) return { verdict: 'no', depth: 0 };
  if (c.liberties.length === 2) {
    const r = readLadder(q, t);
    return { verdict: r.verdict, depth: r.depth };
  }
  return { verdict: captureNow(q, t, attacker), depth: 1 };
}

/**
 * The principal line of a working ladder: the attacker's atari (readLadder's
 * `first`), the defender's extension, and so on until the capture, or until
 * the last atari when the defender has no legal extension. Every move in the
 * line is legal.
 * @param {Position} pos the chain at `t` has two liberties, attacker to move
 * @param {number} t a stone of the chain
 * @param {1|2} attacker
 * @returns {number[]} the line, first move first; empty when the ladder is not 'yes'
 */
export function ladderLine(pos, t, attacker) {
  const defender = 3 - attacker;
  const line = [];
  let p = pos;
  for (let step = 0; step < 2 * pos.size; step++) {
    const c = chainAt(p, t);
    if (!c) break;
    if (c.liberties.length === 1) { line.push(c.liberties[0]); break; }
    const r = readLadder(p, t);
    if (r.verdict !== 'yes') break;
    const q = play(p, r.first, attacker);
    if (!q) break;
    line.push(r.first);
    const lib = chainAt(q, t)?.liberties[0];
    if (lib === undefined) break;
    const ext = play(q, lib, defender);
    if (!ext) break;
    line.push(lib);
    p = ext;
  }
  return line;
}

/**
 * The chain at `t` is in atari with its owner to move: does every reply lose it
 * by ladder? Replies read, as in readLadder: extend on the liberty, capture any
 * touching attacker chain in atari, and for a lone stone also a pass and the
 * points beside the liberty (those can turn the capture into a ko).
 * A ko on any reply gives 'unknown'.
 * @param {Position} pos defender to move
 * @param {number} t a stone of the chain
 * @param {1|2} attacker
 * @returns {{verdict: 'yes'|'no'|'unknown', moves: number[]}} moves (on 'yes'):
 *   the extension, then the ladder's principal line up to the capture
 */
export function ladderAfterAtari(pos, t, attacker) {
  const c = chainAt(pos, t);
  if (!c || c.liberties.length !== 1) return { verdict: 'no', moves: [] };
  const defender = 3 - attacker;
  const lib = c.liberties[0];
  const replies = new Set([lib]);
  for (const g of chainsTouching(pos, c.stones, attacker)) if (g.liberties.length === 1) replies.add(g.liberties[0]);
  if (c.stones.length === 1) {
    replies.add(PASS);
    for (const q of neighbours(pos, lib)) if (!pos.board[q]) replies.add(q);
  }
  let unknown = false;
  let extended = null;
  for (const r of replies) {
    const q = play(pos, r, defender);
    if (!q) continue;
    if (q.ko !== -1) { unknown = true; continue; }
    const v = caughtAfterReply(q, t, attacker).verdict;
    if (v === 'no') return { verdict: 'no', moves: [] };
    if (v === 'unknown') unknown = true;
    if (r === lib) extended = q;
  }
  if (unknown) return { verdict: 'unknown', moves: [] };
  return { verdict: 'yes', moves: extended ? [lib, ...ladderLine(extended, t, attacker)] : [] };
}

/**
 * The chain at `t` has two liberties with its owner to move: does every reply
 * lose it, at once or by ladder? Replies read, as in readNet: every empty point
 * within distance 2 of the chain and its liberties, every liberty of a touching
 * attacker chain, and a pass for any move elsewhere. A distant ladder breaker
 * is not read. A ko on any reply gives 'unknown'. With one liberty it is
 * ladderAfterAtari; with three or more it answers 'no'.
 *
 * Only 'yes' is a proof. 'no' means one reply escapes the ladder or the
 * immediate capture, not that the chain escapes: a net may still catch it.
 * Use 'no' to drop a fact, never to make one.
 * @param {Position} pos defender to move
 * @param {number} t a stone of the chain
 * @param {1|2} attacker
 * @returns {{verdict: 'yes'|'no'|'unknown', moves: number[]}} moves (on 'yes'):
 *   the refuted defender reply with the longest line, then the attacker's
 *   answer and the line to the capture
 */
export function caughtWithDefenderToMove(pos, t, attacker) {
  const none = { verdict: 'no', moves: [] };
  const c = chainAt(pos, t);
  if (!c || c.liberties.length >= 3) return none;
  if (c.liberties.length === 1) return ladderAfterAtari(pos, t, attacker);
  const defender = 3 - attacker;
  const replies = new Set(c.liberties);
  for (const g of chainsTouching(pos, c.stones, attacker)) g.liberties.forEach((l) => replies.add(l));
  for (const q of around(pos, c.stones.concat(c.liberties), 2)) if (!pos.board[q]) replies.add(q);
  replies.add(PASS);
  let unknown = false;
  let best = null;
  for (const r of replies) {
    const q = play(pos, r, defender);
    if (!q) continue;
    if (q.ko !== -1) { unknown = true; continue; }
    const v = caughtAfterReply(q, t, attacker);
    if (v.verdict === 'no') return none;
    if (v.verdict === 'unknown') unknown = true;
    else if (r !== PASS && (!best || v.depth > best.depth)) best = { r, q, depth: v.depth };
  }
  if (unknown) return { verdict: 'unknown', moves: [] };
  if (!best) return { verdict: 'yes', moves: [] };
  return { verdict: 'yes', moves: [best.r, ...ladderLine(best.q, t, attacker)] };
}

const TRANSFORMS = [
  (x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y],
  (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x],
];

/**
 * Every orientation in which `rows` (symbols as in patterns.js) match with '*'
 * on `idx` for `color`. Each match is a function from a cell of `rows`
 * (row, column) to its board point, -1 when off the board, so a detector can
 * read the cells it names.
 * @param {string[]} rows
 * @param {import('../position.js').Position} pos
 * @param {number} idx
 * @param {number} color
 * @returns {((r: number, c: number) => number)[]}
 */
export function matchCells(rows, pos, idx, color) {
  const { size, board } = pos;
  if (board[idx] !== color) return [];
  let sr = -1;
  let sc = -1;
  rows.forEach((row, r) => { const c = row.indexOf('*'); if (c >= 0) { sr = r; sc = c; } });
  const x0 = idx % size;
  const y0 = (idx - x0) / size;
  const out = [];
  for (const t of TRANSFORMS) {
    const at = (r, c) => {
      const [dx, dy] = t(c - sc, r - sr);
      const x = x0 + dx;
      const y = y0 + dy;
      return x >= 0 && y >= 0 && x < size && y < size ? y * size + x : -1;
    };
    let ok = true;
    for (let r = 0; r < rows.length && ok; r++) {
      for (let c = 0; c < rows[r].length && ok; c++) {
        const s = rows[r][c];
        if (s === '?' || s === '*') continue;
        const p = at(r, c);
        if (s === '#') ok = p < 0;
        else if (p < 0) ok = false;
        else ok = board[p] === (s === 'X' ? color : s === 'O' ? 3 - color : 0);
      }
    }
    if (ok) out.push(at);
  }
  return out;
}
