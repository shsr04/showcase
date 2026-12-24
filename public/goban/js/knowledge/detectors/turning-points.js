/**
 * Detectors of moves that decide a group or catch stones without an atari, by the shape of the
 * move. The claim always rests on a reader: the group's status before and after the move, or a
 * chain that is lost whatever its owner plays. See detectors.js for the contract.
 */
import { skip, fact, memo, chain, chainsTouching, neighbours, caughtWithDefenderToMove, ladderOf } from './util.js';
import { buildModel, statusOf } from '../model.js';
import { after as play } from '../position.js';

/** Reader nodes per group: enough for a corner, small enough for every move of a game. */
const NODES = 1500;
/** Larger groups are not read: their eye space is rarely closed. */
const MAX_LIBS = 9;

const line = (n, p) => Math.min(p % n, n - 1 - (p % n), Math.floor(p / n), n - 1 - Math.floor(p / n));
const status = (pos, p) => {
  const m = buildModel({ ...pos, ko: -1 });
  const g = m.groups[m.groupAt[p]];
  return g.libs.length > MAX_LIBS ? { status: 'unknown' } : statusOf(m, g.id, { maxNodes: NODES });
};

/**
 * The groups near the move whose fate this point decided. The proof is the swap: the move kills a
 * group that lives when its owner plays the same point, or saves one that dies when the opponent does.
 * 'ko' is an enemy group whose life hangs on a ko after the move and that lives with the point itself.
 * @returns {{kind: 'kill'|'save'|'ko', stones: number[], space: number[]}[]}
 */
const turned = (ctx) => memo(ctx, 'turning-points:turned', () => {
  const around = new Set();
  for (const q of neighbours(ctx.before, ctx.move)) {
    around.add(q);
    for (const r of neighbours(ctx.before, q)) around.add(r);
  }
  const out = [];
  const done = new Set();
  let before = null;
  let swap;
  for (const q of around) {
    if (!ctx.before.board[q] || !ctx.after.board[q]) continue;
    before ??= buildModel({ ...ctx.before, ko: -1 });
    const g = before.groups[before.groupAt[q]];
    if (done.has(g.id)) continue;
    done.add(g.id);
    if (g.stones.length < 3 || g.libs.length > MAX_LIBS) continue;
    const own = g.color === ctx.color;
    const is = status(ctx.after, g.stones[0]).status;
    if (own ? is !== 'alive' : is !== 'dead' && is !== 'ko') continue;
    if (swap === undefined) swap = play({ ...ctx.before, ko: -1 }, ctx.move, /** @type {1|2} */ (3 - ctx.color));
    if (!swap || !swap.board[g.stones[0]]) continue;
    if (status(swap, g.stones[0]).status !== (own ? 'dead' : 'alive')) continue;
    out.push({ kind: own ? 'save' : is === 'ko' ? 'ko' : 'kill', stones: g.stones, space: g.eyeSpace.flat().concat(g.libs) });
  }
  return out.sort((x, y) => y.stones.length - x.stones.length);
});

/** A detector of moves of the given kinds that also pass `shape(ctx, n, turn)`. Mover's colour, severity the group's stones. */
const turn = (kinds, shape) => (ctx) => {
  if (skip(ctx) || ctx.captured.length) return [];
  const n = ctx.before.size;
  for (const t of turned(ctx)) {
    if (kinds.includes(t.kind) && shape(ctx, n, t)) return [fact(ctx.color, [...t.stones, ctx.move], ctx.move, t.stones.length)];
  }
  return [];
};

const touching = (ctx, color) => neighbours(ctx.before, ctx.move).filter((q) => ctx.before.board[q] === color);
const alone = (ctx) => !touching(ctx, ctx.color).length;
/** Distances to the two nearest edges, ascending. */
const corner = (n, p) => [Math.min(p % n, n - 1 - (p % n)), Math.min(Math.floor(p / n), n - 1 - Math.floor(p / n))].sort((a, b) => a - b);
const diagonalOwn = (ctx, n) => [-n - 1, -n + 1, n - 1, n + 1].some((d) => {
  const q = ctx.move + d;
  return q >= 0 && q < n * n && Math.abs((q % n) - (ctx.move % n)) === 1 && ctx.before.board[q] === ctx.color;
});
/** The point one step further from the edge than a first-line move. */
const above = (n, p) => (p < n ? p + n : p >= n * (n - 1) ? p - n : p % n === 0 ? p + 1 : p - 1);

/** True when the move is inside the group's closed eye space and no enemy stone of another group helps it. */
const inside = (ctx, n, t) => alone(ctx) && !diagonalOwn(ctx, n) && neighbours(ctx.before, ctx.move).every((q) => ctx.before.board[q] || t.space.includes(q));

/** Chains lost whatever they play, although the move gave no atari: two liberties left and more stones than `min`. */
const quietly = (ctx) => memo(ctx, 'turning-points:quiet', () => {
  const foe = 3 - ctx.color;
  const own = chain(ctx.after, ctx.move);
  const near = new Map();
  for (const c of chainsTouching(ctx.after, [ctx.move, ...own.liberties], foe)) near.set(c.stones[0], c);
  return [...near.values()].filter((c) => c.liberties.length === 2).map((c) => {
    const p = c.stones[0];
    const before = chain(ctx.before, p);
    const r = caughtWithDefenderToMove(ctx.after, p, ctx.color);
    return { c, before, moves: r.verdict === 'yes' ? r.moves : null };
  }).filter((x) => x.moves?.length);
});

const catchFact = (ctx, x) => fact(ctx.color, [...x.c.stones, ctx.move], ctx.move, x.c.stones.length, x.moves);

/** loose-ladder: the move takes a chain of two or more from three liberties to two, and it is lost. Mover's colour. */
function looseLadder(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const x = quietly(ctx).find((y) => y.c.stones.length >= 2 && y.before.liberties.length === 3 && y.before.liberties.includes(ctx.move));
  return x ? [catchFact(ctx, x)] : [];
}

/** ignore-the-atari: both ataris on a two-liberty chain would let it out; the move gives none and catches it. Mover's colour. */
function ignoreTheAtari(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const x = quietly(ctx).find((y) => y.before.liberties.length === 2 && !y.before.liberties.includes(ctx.move)
    && ladderOf({ ...ctx.before, ko: -1 }, y.c.stones[0]).verdict === 'no');
  return x ? [catchFact(ctx, x)] : [];
}

export const tesuji = {
  placement: turn(['kill'], inside),
  'undercut-eye': turn(['kill'], (ctx, n) => line(n, ctx.move) === 0 && alone(ctx) && !ctx.before.board[above(n, ctx.move)]),
  'eye-stealing-tesuji': turn(['kill'], (ctx, n) => line(n, ctx.move) === 0 && alone(ctx) && ctx.before.board[above(n, ctx.move)] === 3 - ctx.color),
  'eye-protecting-tesuji': turn(['save'], (ctx, n) => corner(n, ctx.move)[1] <= 2 && line(n, ctx.move) === 1),
  'diagonal-connection-for-eye': turn(['save'], (ctx, n) => line(n, ctx.move) === 0 && alone(ctx) && diagonalOwn(ctx, n)),
  'hane-for-ko': turn(['ko'], (ctx, n) => line(n, ctx.move) === 0 && diagonalOwn(ctx, n)),
  'loose-ladder': looseLadder,
  'ignore-the-atari': ignoreTheAtari,
};

export const life = {
  'death-in-the-hane': turn(['kill'], (ctx, n) => line(n, ctx.move) <= 1 && alone(ctx) && diagonalOwn(ctx, n) && touching(ctx, 3 - ctx.color).length > 0),
  'widen-eye-space': turn(['save'], (ctx, n) => line(n, ctx.move) === 0 && touching(ctx, ctx.color).length > 0),
  'two-two-point': turn(['kill', 'save', 'ko'], (ctx, n) => corner(n, ctx.move).join() === '1,1'),
  'one-two-point': turn(['kill', 'save', 'ko'], (ctx, n) => corner(n, ctx.move).join() === '0,1'),
  'ko-for-life': turn(['ko'], () => true),
};
