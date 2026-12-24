/**
 * Detectors that read strength and influence (knowledge/strength.js): attacking and settling
 * groups, frameworks, walls and big points. See detectors.js for the contract.
 * Their claims are "stronger", "weaker", "open area" and "leans to", which an estimate can
 * carry; none says a group lives or dies. All facts have the mover's colour and the move as `key`.
 */
import { skip, fact, memo, chain, chainsOf, neighbours, distance } from './util.js';
import { cutPoints } from '../links.js';
import { strengthOf } from '../strength.js';
import { after as play } from '../position.js';

/** Thresholds, in chance to live (0 to 1), owner share (0 to 1), stones, or points. */
export const WHOLE = Object.freeze({
  weaker: 0.06, stronger: 0.1, shaky: 0.93, weak: 0.8,
  lean: 0.25, sure: 0.92, moyoShare: 0.13, moyoGrowth: 0.6, dent: 0.35, posts: 3, settled: 5,
  wall: 4, wallSpan: 3, bigShare: 0.93,
});

const line = (n, p) => Math.min(p % n, n - 1 - (p % n), Math.floor(p / n), n - 1 - Math.floor(p / n));
const large = (ctx) => ctx.before.size >= 13;

/** Strength before and after the move with the opponent to play in both, and the mover's sign. */
const view = (ctx) => memo(ctx, 'whole-board:view', () => ({
  a: strengthOf(ctx.before, /** @type {1|2} */ (3 - ctx.color)),
  b: strengthOf(ctx.after, /** @type {1|2} */ (3 - ctx.color)),
  s: ctx.color === 1 ? 1 : -1,
}));

const near = (n, stones, p) => Math.min(...stones.map((s) => distance(n, s, p)));
const stonesWithin = (pos, p, d, color) => {
  const out = [];
  for (let q = 0; q < pos.board.length; q++) if (pos.board[q] === color && distance(pos.size, p, q) <= d) out.push(q);
  return out;
};

/** Enemy chains, shaky before the move and weaker after it, that the move presses from `min` to `max` steps away. */
function pressed(ctx, min, max) {
  const { a, b } = view(ctx);
  const n = ctx.before.size;
  return chainsOf(ctx.before, 3 - ctx.color, (c) => c.liberties.length >= 3).filter((c) => {
    const p = c.stones[0];
    const d = near(n, c.stones, ctx.move);
    return d >= min && d <= max && ctx.after.board[p] && a.life(p) <= WHOLE.shaky && a.life(p) - b.life(p) >= WHOLE.weaker;
  });
}

/** attack-weak-groups: from a distance, the move weakens an enemy group of two or more stones off the edge. Mover's colour. */
function attackWeakGroups(ctx) {
  if (skip(ctx) || view(ctx).b.life(ctx.move) < 0.5) return [];
  const n = ctx.before.size;
  const c = pressed(ctx, 2, 3).filter((x) => x.stones.length >= 2 && Math.max(...x.stones.map((s) => line(n, s))) >= 3)
    .sort((x, y) => y.stones.length - x.stones.length)[0];
  return c ? [fact(ctx.color, [...c.stones, ctx.move], ctx.move, c.stones.length)] : [];
}

/**
 * surround-the-opponent: the move caps a low enemy group from two or three lines above while
 * own stones stand on both sides of it. Mover's colour.
 */
function surround(ctx) {
  if (skip(ctx)) return [];
  const n = ctx.before.size;
  for (const c of pressed(ctx, 2, 3)) {
    const top = Math.max(...c.stones.map((s) => line(n, s)));
    if (top > 2 || line(n, ctx.move) < top + 2) continue;
    const guards = stonesWithin(ctx.before, c.stones[0], 6, ctx.color).filter((s) => line(n, s) <= 4);
    for (const axis of [(p) => p % n, (p) => Math.floor(p / n)]) {
      const lo = Math.min(...c.stones.map(axis));
      const hi = Math.max(...c.stones.map(axis));
      const left = guards.filter((g) => axis(g) < lo);
      const right = guards.filter((g) => axis(g) > hi);
      const over = axis(ctx.move) >= lo - 1 && axis(ctx.move) <= hi + 1;
      if (over && left.length && right.length) return [fact(ctx.color, [...c.stones, ctx.move], ctx.move, c.stones.length)];
    }
  }
  return [];
}

/** reinforce-before-attacking: the move joins two own chains at their cutting point while a weak enemy group stands near. Mover's colour. */
function reinforce(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const { a } = view(ctx);
  const own = [];
  for (const q of neighbours(ctx.before, ctx.move)) {
    if (ctx.before.board[q] === ctx.color && !own.some((c) => c.stones.includes(q))) own.push(chain(ctx.before, q));
  }
  if (own.length < 2 || own[0].stones.length + own[1].stones.length < 3) return [];
  if (!cutPoints(ctx.before, own[0].stones[0], own[1].stones[0]).includes(ctx.move)) return [];
  const target = chainsOf(ctx.before, 3 - ctx.color, (c) => !own.some((o) => o.liberties.some((l) => c.liberties.includes(l))))
    .find((c) => near(ctx.before.size, c.stones, ctx.move) <= 6 && a.life(c.stones[0]) <= WHOLE.weak);
  return target ? [fact(ctx.color, [...own[0].stones, ...own[1].stones, ctx.move], ctx.move, 0)] : [];
}

/** connect-out-to-center: a jump of two or three steps from a weak own chain to a higher line, with enemies on two sides. Mover's colour. */
function leadOut(ctx) {
  if (skip(ctx) || ctx.captured.length || neighbours(ctx.before, ctx.move).some((q) => ctx.before.board[q])) return [];
  const { a, b } = view(ctx);
  const n = ctx.before.size;
  const foes = chainsOf(ctx.before, 3 - ctx.color, (c) => near(n, c.stones, ctx.move) <= 5);
  if (foes.length < 2) return [];
  for (const c of chainsOf(ctx.before, ctx.color)) {
    const d = near(n, c.stones, ctx.move);
    const p = c.stones[0];
    if (d < 2 || d > 3 || a.life(p) > WHOLE.weak || b.life(p) - a.life(p) < WHOLE.stronger) continue;
    // Note: toward the centre means farther from both nearest edges together.
    const inner = (q) => Math.min(q % n, n - 1 - (q % n)) + Math.min(Math.floor(q / n), n - 1 - Math.floor(q / n));
    if (inner(ctx.move) <= Math.max(...c.stones.map(inner)) || line(n, ctx.move) < 3) continue;
    if (foes.filter((f) => near(n, f.stones, p) <= 4).length < 2) continue;
    return [fact(ctx.color, [...c.stones, ctx.move], ctx.move, 0)];
  }
  return [];
}

/**
 * break-out-of-encirclement: a chain of three or more with at least five enemy stones close around it
 * moves out through a gap between two of them, where an enemy stone would have shut it in. Mover's colour.
 */
function breakOut(ctx) {
  if (skip(ctx)) return [];
  const { a, b } = view(ctx);
  const foe = /** @type {1|2} */ (3 - ctx.color);
  const gate = stonesWithin(ctx.before, ctx.move, 2, foe);
  if (gate.length < 2) return [];
  for (const q of neighbours(ctx.before, ctx.move)) {
    if (ctx.before.board[q] !== ctx.color) continue;
    const c = chain(ctx.before, q);
    if (c.stones.length < 3 || a.life(q) > 0.8) continue;
    const ring = new Set(c.stones.flatMap((s) => stonesWithin(ctx.before, s, 2, foe)));
    if (ring.size < 5) continue;
    const shut = play({ ...ctx.before, ko: -1 }, ctx.move, foe);
    if (!shut || !shut.board[q] || b.life(q) - strengthOf(shut, ctx.color).life(q) < WHOLE.weaker) continue;
    // Note: out means the new stone has an open point no enemy stone touches.
    const out = neighbours(ctx.after, ctx.move).some((p) => !ctx.after.board[p] && !neighbours(ctx.after, p).some((r) => ctx.after.board[r] === foe));
    if (out) return [fact(ctx.color, [...c.stones, ctx.move], ctx.move, c.stones.length)];
  }
  return [];
}

/** True when a chain is a wall: long, strong, off the edge, with open points two to four steps away that lean to its owner. */
function isWall(pos, c, st, s) {
  const n = pos.size;
  if (c.stones.length < WHOLE.wall || st.life(c.stones[0]) < 0.8) return false;
  const xs = c.stones.map((p) => p % n);
  const ys = c.stones.map((p) => Math.floor(p / n));
  if (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < WHOLE.wallSpan) return false;
  if (c.stones.filter((p) => line(n, p) >= 2).length < WHOLE.wall) return false;
  let open = 0;
  for (let p = 0; p < pos.board.length; p++) {
    if (pos.board[p] || line(n, p) < 3 || s * st.own[p] < 0.15 || s * st.own[p] > WHOLE.sure) continue;
    const d = near(n, c.stones, p);
    if (d >= 2 && d <= 4) open++;
  }
  return open >= 3 * WHOLE.wall;
}

/** thickness: the move completes a strong wall that faces open space. Mover's colour. */
function thickness(ctx) {
  if (skip(ctx)) return [];
  const { a, b, s } = view(ctx);
  const c = chain(ctx.after, ctx.move);
  if (!isWall(ctx.after, c, b, s)) return [];
  const before = chainsOf(ctx.before, ctx.color, (x) => x.stones.every((p) => c.stones.includes(p)));
  if (before.some((x) => isWall(ctx.before, x, a, s))) return [];
  return [fact(ctx.color, c.stones, ctx.move, 0)];
}

/** The largest connected area of empty points that lean to `sign` without being sure. */
function framework(pos, st, sign) {
  const seen = new Uint8Array(pos.board.length);
  let best = [];
  const leans = (p) => !pos.board[p] && sign * st.own[p] >= WHOLE.lean && sign * st.own[p] <= WHOLE.sure;
  for (let p0 = 0; p0 < seen.length; p0++) {
    if (seen[p0] || !leans(p0)) continue;
    const area = [p0];
    seen[p0] = 1;
    for (let i = 0; i < area.length; i++) {
      for (const q of neighbours(pos, area[i])) if (!seen[q] && leans(q)) { seen[q] = 1; area.push(q); }
    }
    if (area.length > best.length) best = area;
  }
  return best;
}

/** Stones of `color` that stand at most two steps from the area: the posts that hold it up. */
const posts = (pos, area, color) => {
  const n = pos.size;
  let count = 0;
  for (let p = 0; p < pos.board.length; p++) if (pos.board[p] === color && area.some((q) => distance(n, p, q) <= 2)) count++;
  return count;
};
const stones = (pos) => pos.board.reduce((k, v) => k + (v ? 1 : 0), 0);

const frames = (ctx) => memo(ctx, 'whole-board:frames', () => {
  const { a, b, s } = view(ctx);
  return { mine: [framework(ctx.before, a, s), framework(ctx.after, b, s)], theirs: [framework(ctx.before, a, -s), framework(ctx.after, b, -s)] };
});

/** moyo: on 13x13 and larger, the move enlarges a connected open area of the mover to framework size. Mover's colour. */
function moyo(ctx) {
  if (skip(ctx) || !large(ctx)) return [];
  const n = ctx.before.size;
  const [was, is] = frames(ctx).mine;
  if (is.length < WHOLE.moyoShare * n * n || is.length - was.length < WHOLE.moyoGrowth * n) return [];
  if (line(n, ctx.move) < 2 || near(n, is, ctx.move) > 1) return [];
  if (posts(ctx.before, is, ctx.color) < WHOLE.posts || stonesWithin(ctx.before, ctx.move, 2, 3 - ctx.color).length) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

/** Depth of the move in the opponent's framework, 0 outside: the opponent's share of the point before the move. */
const depth = (ctx) => -view(ctx).s * view(ctx).a.own[ctx.move];
const alone = (ctx, d) => !stonesWithin(ctx.before, ctx.move, d, ctx.color).length;

/** reduction: from outside, at the mouth of the opponent's framework, a high move shrinks it. Mover's colour. */
function reduction(ctx) {
  if (skip(ctx) || !large(ctx)) return [];
  const n = ctx.before.size;
  const [was, is] = frames(ctx).theirs;
  if (was.length < WHOLE.moyoShare * n * n || was.length - is.length < WHOLE.dent * n) return [];
  if (stones(ctx.before) < WHOLE.settled + 1 || posts(ctx.before, was, 3 - ctx.color) < WHOLE.posts) return [];
  if (line(n, ctx.move) < 3 || depth(ctx) > 0.55 || depth(ctx) < 0 || near(n, was, ctx.move) > 1) return [];
  if (stonesWithin(ctx.before, ctx.move, 1, 3 - ctx.color).length) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

/** invasion: a lone stone on line 3 or 4 deep in an area the opponent leads but has not closed. Mover's colour. */
function invasion(ctx) {
  if (skip(ctx) || !large(ctx) || !alone(ctx, 4)) return [];
  const n = ctx.before.size;
  const l = line(n, ctx.move);
  if (stones(ctx.before) < WHOLE.settled || l < 2 || l > 3 || depth(ctx) < 0.35 || depth(ctx) > WHOLE.sure) return [];
  if (stonesWithin(ctx.before, ctx.move, 1, 3 - ctx.color).length) return [];
  // Note: an area is the opponent's when its stones stand on two sides of the move.
  const foes = stonesWithin(ctx.before, ctx.move, 7, 3 - ctx.color);
  if (!foes.some((u) => foes.some((v) => distance(n, u, v) >= 5 && distance(n, u, v) >= Math.max(distance(n, u, ctx.move), distance(n, v, ctx.move)) + 1))) return [];
  if (view(ctx).b.life(ctx.move) < 0.2) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

const gains = new WeakMap();
/** Best score gain of any move on lines 3 and 4 away from stones, once per position. */
function bestGain(pos, color) {
  let m = gains.get(pos);
  if (!m) gains.set(pos, (m = {}));
  if (m[color] !== undefined) return m[color];
  const base = strengthOf(pos, /** @type {1|2} */ (3 - color)).score;
  const s = color === 1 ? 1 : -1;
  let best = 0;
  for (let p = 0; p < pos.board.length; p++) {
    const l = line(pos.size, p);
    if (pos.board[p] || l < 2 || l > 3) continue;
    const q = play(pos, p, color);
    if (q) best = Math.max(best, s * (strengthOf(q, /** @type {1|2} */ (3 - color)).score - base));
  }
  return (m[color] = best);
}

/** big-point: in an open position, the move on line 3 or 4 is among the largest on the board and answers no fight. Mover's colour. */
function bigPoint(ctx) {
  if (skip(ctx) || !large(ctx)) return [];
  const n = ctx.before.size;
  const l = line(n, ctx.move);
  if (l < 2 || l > 3 || stonesWithin(ctx.before, ctx.move, 3, 1).length || stonesWithin(ctx.before, ctx.move, 3, 2).length) return [];
  let stones = 0;
  for (const v of ctx.before.board) if (v) stones++;
  if (stones < 4 || stones > (n * n) / 6) return [];
  const { a, b, s } = view(ctx);
  if (s * (b.score - a.score) < WHOLE.bigShare * bestGain(ctx.before, ctx.color)) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

/** Directions from a point toward its nearest edge (two on a diagonal), each with the direction along that edge. */
function edgeFrames(n, p) {
  const x = p % n;
  const y = Math.floor(p / n);
  const l = line(n, p);
  return [[y, -n], [n - 1 - y, n], [x, -1], [n - 1 - x, 1]].filter((d) => d[0] === l)
    .map(([, down]) => ({ down, side: Math.abs(down) === n ? 1 : n }));
}

/** The run of `color` stones through `p` along `step`, on the board's row or column. */
function run(pos, p, step, color) {
  const n = pos.size;
  const out = [p];
  for (const dir of [step, -step]) {
    for (let q = p + dir; q >= 0 && q < n * n && (Math.abs(step) === n || Math.floor(q / n) === Math.floor(p / n)) && pos.board[q] === color; q += dir) out.push(q);
  }
  return out;
}

/** outside-influence: the move makes a row of three or more on line 4 or higher, pressing down on two or more low enemy stones. Mover's colour. */
function outsideInfluence(ctx) {
  if (skip(ctx)) return [];
  const n = ctx.before.size;
  if (line(n, ctx.move) < 3) return [];
  for (const f of edgeFrames(n, ctx.move)) {
    const row = run(ctx.after, ctx.move, f.side, ctx.color);
    const under = row.map((p) => p + f.down).filter((p) => ctx.after.board[p] === 3 - ctx.color && line(n, p) <= 2);
    if (row.length >= 3 && under.length >= 2 && under.includes(ctx.move + f.down)) return [fact(ctx.color, [...row, ...under], ctx.move, 0)];
  }
  return [];
}

/** low-position-pressing: the move takes the point one step ahead of a low enemy row of three or more, from above. Mover's colour. */
function pressLow(ctx) {
  if (skip(ctx)) return [];
  const n = ctx.before.size;
  if (line(n, ctx.move) < 2) return [];
  for (const f of edgeFrames(n, ctx.move)) for (const dir of [f.side, -f.side]) {
    if (ctx.after.board[ctx.move + f.down]) break;
    const head = ctx.move + f.down + dir;
    if (ctx.after.board[ctx.move + dir] !== ctx.color || ctx.after.board[head] !== 3 - ctx.color || line(n, head) > 2) continue;
    const low = run(ctx.after, head, f.side, 3 - ctx.color);
    const high = run(ctx.after, ctx.move, f.side, ctx.color);
    if (low.length >= 3 && high.length >= 3) return [fact(ctx.color, [...high, ...low], ctx.move, 0)];
  }
  return [];
}

/** fourth-line-extension: the move is the third or later stone of a line of one-space steps on the fourth line with nothing below it. Mover's colour. */
function fourthLine(ctx) {
  if (skip(ctx) || !large(ctx)) return [];
  const n = ctx.before.size;
  if (line(n, ctx.move) !== 3) return [];
  for (const f of edgeFrames(n, ctx.move)) for (const dir of [f.side, -f.side]) {
    const row = [ctx.move];
    for (let q = ctx.move + 2 * dir; q >= 0 && q < n * n && line(n, q) === 3 && ctx.after.board[q] === ctx.color && !ctx.after.board[q - dir]; q += 2 * dir) row.push(q);
    if (row.length < 3) continue;
    const clear = row.every((p) => [1, 2, 3].every((k) => !ctx.after.board[p + k * f.down]));
    if (clear) return [fact(ctx.color, row, ctx.move, 0)];
  }
  return [];
}

export default {
  'attack-weak-groups': attackWeakGroups,
  'surround-the-opponent': surround,
  'reinforce-before-attacking': reinforce,
  'connect-out-to-center': leadOut,
  'break-out-of-encirclement': breakOut,
  thickness,
  moyo,
  reduction,
  invasion,
  'big-point': bigPoint,
  'outside-influence': outsideInfluence,
  'low-position-pressing': pressLow,
  'fourth-line-extension': fourthLine,
};
