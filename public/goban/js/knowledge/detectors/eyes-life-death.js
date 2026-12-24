/**
 * Detectors for the eyes-life-death concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every claim rests on status.js (`eyesOf`, `groupStatus`, `eyeShape`) or on
 * Benson's test (status.js passAlive); 'unknown', 'unsure' and corner-sensitive shapes near a corner
 * give no fact. No ownership map is passed to groupStatus, so its verdicts come
 * from the board alone. Every fact has the mover's colour and the move as key.
 */
import { eyesOf, groupStatus, eyeShape, passAlive } from '../status.js';
import { skip, fact, memo, neighbours, chain, chainsTouching, ladderOf } from './util.js';
import { life as turningPoints } from './turning-points.js';

/** Largest eye space the shape detectors look at; eyeShape knows nothing bigger. */
const MAX_SPACE = 6;

/** Most liberties a chain may have for the status reads below. */
const MAX_LIBS = 6;

/** Unsettled shapes whose vital point has an entry of its own. */
const NAMED_UNSETTLED = ['straight-three', 'bent-three', 'pyramid-four', 'bulky-five', 'cross-five', 'rabbity-six'];

/** Shapes whose textbook status changes near a corner (as in status.js). */
const CORNER_SENSITIVE = new Set(['bent-four', 'rectangular-six', 'pyramid-four', 'bulky-five', 'cross-five', 'rabbity-six']);

/**
 * The position before the move without its ko ban (status reads ignore ko,
 * but the object is shared with other reads).
 * @param {import('./util.js').Ctx} ctx
 */
const beforeNoKo = (ctx) => (ctx.before.ko === -1 ? ctx.before
  : memo(ctx, 'eyes-life-death:beforeNoKo', () => ({ ...ctx.before, ko: -1 })));

/** True when some point lies within two lines of one edge and some within two of another (status.js nearCorner). */
function nearCorner(points, size) {
  const d = (v) => Math.min(v, size - 1 - v);
  return points.some((p) => d(p % size) <= 1) && points.some((p) => d(Math.floor(p / size)) <= 1);
}

/**
 * The empty region around `start`: empty points reached through empty points,
 * and the colours of the stones on its border. null when it has more than
 * `cap` points.
 * @param {import('../position.js').Position} pos
 * @param {number} start an empty point
 * @param {number} cap
 * @returns {{points: number[], colors: Set<number>, border: number[]}|null}
 */
function emptyRegion(pos, start, cap) {
  const points = [start];
  const seen = new Set(points);
  const colors = new Set();
  const border = [];
  for (let i = 0; i < points.length; i++) {
    for (const q of neighbours(pos, points[i])) {
      const v = pos.board[q];
      if (v) { colors.add(v); border.push(q); continue; }
      if (seen.has(q)) continue;
      if (points.length >= cap) return null;
      seen.add(q);
      points.push(q);
    }
  }
  return { points: points.sort((a, b) => a - b), colors, border };
}

/**
 * True when the move lies in an empty region of `before`, of at most
 * MAX_SPACE points, bordered only by the mover's stones.
 * @param {import('./util.js').Ctx} ctx
 */
const insideOwnSpace = (ctx) => memo(ctx, 'eyes-life-death:insideOwn', () => {
  const r = emptyRegion(beforeNoKo(ctx), ctx.move, MAX_SPACE);
  return !!r && r.colors.size === 1 && r.colors.has(ctx.color);
});

/**
 * Empty points next to the move that the mover's stones now close in on
 * every side: candidate one-point eyes.
 * @param {import('./util.js').Ctx} ctx
 * @returns {number[]}
 */
const closedPoints = (ctx) => memo(ctx, 'eyes-life-death:closed', () => neighbours(ctx.after, ctx.move)
  .filter((q) => !ctx.after.board[q] && neighbours(ctx.after, q).every((r) => ctx.after.board[r] === ctx.color)));

/**
 * The move was the vital point of an unsettled eye space: in `before` the move
 * lies in an enclosed space of at most MAX_SPACE points bordered by one colour,
 * groupStatus calls that group 'unsettled', and eyeShape names the move as the
 * vital point. The owner's move must also leave the group 'alive'. The
 * attacker's move is judged on `before` alone, since groupStatus answers
 * 'unknown' once a stone sits inside the space.
 * @param {import('./util.js').Ctx} ctx
 * @returns {{owner: 1|2, name: string, space: number[], stones: number[]}|null}
 */
const vitalMove = (ctx) => memo(ctx, 'eyes-life-death:vital', () => {
  const pos = beforeNoKo(ctx);
  const r = emptyRegion(pos, ctx.move, MAX_SPACE);
  if (!r || r.colors.size !== 1 || ctx.captured.length) return null;
  const shape = eyeShape(r.points, pos.size);
  if (!shape || shape.status !== 'unsettled' || shape.vital !== ctx.move) return null;
  const owner = /** @type {1|2} */ (pos.board[r.border[0]]);
  if (groupStatus(pos, r.border[0]) !== 'unsettled') return null;
  if (owner === ctx.color && groupStatus(ctx.after, ctx.move) !== 'alive') return null;
  return { owner, name: shape.name, space: r.points, stones: chain(pos, r.border[0]).stones };
});

/**
 * Builds the vital-point fact for a shape name, or for any shape when `name`
 * is null; `side` limits it to the owner's or the attacker's move.
 * @param {import('./util.js').Ctx} ctx
 * @param {string|null} name
 * @param {'owner'|'attacker'|'both'} side
 * @param {boolean} groupPoints points are the group's stones, else the vital point
 */
function vitalFact(ctx, name, side, groupPoints) {
  if (skip(ctx)) return [];
  const v = vitalMove(ctx);
  if (!v || (name && v.name !== name)) return [];
  const own = v.owner === ctx.color;
  if ((side === 'owner' && !own) || (side === 'attacker' && own)) return [];
  return [fact(ctx.color, groupPoints ? v.stones : [ctx.move], ctx.move, v.stones.length, [ctx.move])];
}

/**
 * vital-point: the move took the vital point of an unsettled eye space, either
 * side (see `vitalMove`). Points and moves: the vital point, as in the
 * `vital-point` threat of facts.js; the tutor maps it to the chains beside it.
 * @param {import('./util.js').Ctx} ctx
 */
const vitalPoint = (ctx) => vitalFact(ctx, null, 'both', false);

/**
 * alive-or-dead: the move settled an unsettled group, either side, by its
 * vital point. Points: the group's stones; moves: the vital point.
 * @param {import('./util.js').Ctx} ctx
 */
const aliveOrDead = (ctx) => vitalFact(ctx, null, 'both', true);

/**
 * nakade: the attacker played the vital point inside an unsettled eye space,
 * so the space left makes one eye. Points: the group's stones; moves: the
 * vital point.
 * @param {import('./util.js').Ctx} ctx
 */
const nakade = (ctx) => vitalFact(ctx, null, 'attacker', true);

/**
 * Detector for one named unsettled shape: the move took its vital point,
 * either side. Points: the group's stones; moves: the vital point.
 * @param {string} name
 */
const namedVital = (name) => (ctx) => vitalFact(ctx, name, 'both', true);

/**
 * eye: the move closed in an empty point on every side, and eyesOf counts it
 * as the group's only real eye. No fact for a move inside the mover's own
 * enclosed space (that shrinks an eye space) or one that leaves the chain
 * with fewer than two liberties. Points: the eye.
 * @param {import('./util.js').Ctx} ctx
 */
function eye(ctx) {
  if (skip(ctx) || chain(ctx.after, ctx.move).liberties.length < 2 || insideOwnSpace(ctx)) return [];
  const out = [];
  for (const q of closedPoints(ctx)) {
    const e = eyesOf(ctx.after, ctx.move);
    if (e.real.length !== 1 || e.real[0].length !== 1 || e.real[0][0] !== q) continue;
    out.push(fact(ctx.color, [q], ctx.move, chain(ctx.after, ctx.move).stones.length));
  }
  return out;
}

/**
 * two-eyes: the move closed in an empty point on every side, and the chain at
 * the move is pass-alive (Benson) while some of its stones were not before.
 * No fact when a chain the move joins was already 'alive' (groupStatus), such
 * as a move that splits its own straight four.
 * Points: the chain's stones; no moves (a static verdict, no line of play).
 * @param {import('./util.js').Ctx} ctx
 */
function twoEyes(ctx) {
  if (skip(ctx) || !closedPoints(ctx).length) return [];
  if (!passAlive(ctx.after, ctx.color)[ctx.move]) return [];
  const c = chain(ctx.after, ctx.move);
  const was = passAlive(beforeNoKo(ctx), ctx.color);
  if (c.stones.every((s) => s === ctx.move || was[s])) return [];
  if (chainsTouching(ctx.before, ctx.move, ctx.color).some((w) => groupStatus(beforeNoKo(ctx), w.stones[0]) === 'alive')) return [];
  return [fact(ctx.color, c.stones, ctx.move, c.stones.length)];
}

/**
 * false-eye: the move took a diagonal point of an enemy one-point eye space
 * that eyesOf did not call false before and calls false now. The move must
 * keep two liberties, and with exactly two no ladder may catch it (ladderOf
 * 'no'), so it cannot simply be taken back. Points: the eye.
 * @param {import('./util.js').Ctx} ctx
 */
function falseEye(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const { size, board } = ctx.after;
  const opp = 3 - ctx.color;
  const libs = chain(ctx.after, ctx.move).liberties.length;
  if (libs < 2 || (libs === 2 && ladderOf(ctx.after, ctx.move).verdict !== 'no')) return [];
  const x = ctx.move % size;
  const y = (ctx.move - x) / size;
  const out = [];
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
    const q = ny * size + nx;
    if (board[q]) continue;
    const around = neighbours(ctx.after, q);
    if (!around.every((r) => board[r] === opp)) continue;
    const isFalse = (pos) => eyesOf(pos, around[0]).false.some((s) => s.length === 1 && s[0] === q);
    if (!isFalse(ctx.after) || isFalse(beforeNoKo(ctx))) continue;
    out.push(fact(ctx.color, [q], ctx.move, chainsTouching(ctx.after, q, opp).reduce((a, c) => a + c.stones.length, 0)));
  }
  return out;
}

/**
 * filling-liberties-to-kill: the move filled a liberty outside the eye space
 * of an enemy chain, and groupStatus now calls that group 'dead' where it did
 * not before. Points: the chain; moves: an eye point to fill or capture at,
 * the one touching most of the space (an order of play, not a read line).
 * @param {import('./util.js').Ctx} ctx
 */
function fillingLibertiesToKill(ctx) {
  if (skip(ctx)) return [];
  const opp = 3 - ctx.color;
  const inside = emptyRegion(ctx.before, ctx.move, MAX_SPACE);
  if (inside && inside.colors.size === 1 && inside.colors.has(opp)) return [];
  const out = [];
  for (const c of chainsTouching(ctx.after, ctx.move, opp)) {
    if (c.liberties.length > MAX_LIBS) continue;
    const libs = new Set(c.liberties);
    // Note: groupStatus gives 'dead' only when every liberty lies in one closed space.
    if (!c.liberties.every((l) => neighbours(ctx.after, l).every((q) => ctx.after.board[q] === opp || libs.has(q)))) continue;
    if (groupStatus(ctx.after, c.stones[0]) !== 'dead') continue;
    if (groupStatus(beforeNoKo(ctx), c.stones[0]) === 'dead') continue;
    const degree = (q) => neighbours(ctx.after, q).filter((n) => libs.has(n)).length;
    const next = [...c.liberties].sort((a, b) => degree(b) - degree(a) || a - b)[0];
    out.push(fact(ctx.color, c.stones, ctx.move, c.stones.length, [next]));
  }
  return out;
}

/**
 * Penalty for a move that leaves the mover's own group 'dead' (groupStatus)
 * with its only eye space of the named shape, where it was not 'dead' before.
 * Points: the chain's stones; severity: the chain.
 * @param {string} name eyeShape name
 */
const ownDeadShape = (name) => (ctx) => {
  if (skip(ctx)) return [];
  const c = chain(ctx.after, ctx.move);
  if (c.liberties.length > 4) return [];
  const shape = eyeShape(c.liberties, ctx.after.size);
  if (!shape || shape.name !== name) return [];
  if (groupStatus(ctx.after, ctx.move) !== 'dead') return [];
  const was = chainsTouching(ctx.before, ctx.move, ctx.color);
  if (!was.length || was.some((w) => groupStatus(beforeNoKo(ctx), w.stones[0]) === 'dead')) return [];
  return [fact(ctx.color, c.stones, ctx.move, c.stones.length)];
};

/**
 * Penalty for a move inside the mover's own enclosed eye space of the named
 * living shape, while groupStatus calls the group 'alive': the move was not
 * needed. Corner-sensitive shapes near a corner give no fact.
 * Points: the group's stones; severity 0 (no stones at stake).
 * @param {string} name eyeShape name
 */
const insideOwnLiving = (name) => (ctx) => {
  if (skip(ctx) || ctx.captured.length) return [];
  const pos = beforeNoKo(ctx);
  const r = emptyRegion(pos, ctx.move, MAX_SPACE);
  if (!r || r.colors.size !== 1 || !r.colors.has(ctx.color)) return [];
  const shape = eyeShape(r.points, pos.size);
  if (!shape || shape.name !== name || shape.status !== 'alive') return [];
  if (CORNER_SENSITIVE.has(name) && nearCorner(r.points, pos.size)) return [];
  if (groupStatus(pos, r.border[0]) !== 'alive') return [];
  return [fact(ctx.color, chain(pos, r.border[0]).stones, ctx.move, 0)];
};

export default {
  ...turningPoints,
  eye,
  'two-eyes': twoEyes,
  'false-eye': falseEye,
  'filling-liberties-to-kill': fillingLibertiesToKill,
  'two-space-eye': ownDeadShape('two-point'),
  'square-four': ownDeadShape('square-four'),
  'straight-four': insideOwnLiving('straight-four'),
  'bent-four': insideOwnLiving('bent-four'),
  'rectangular-six': insideOwnLiving('rectangular-six'),
  'vital-point': vitalPoint,
  'alive-or-dead': aliveOrDead,
  nakade,
  ...Object.fromEntries(NAMED_UNSETTLED.map((n) => [n, namedVital(n)])),
};
