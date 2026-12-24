/**
 * Detectors of moves that only make sense together with the rest of the board: threats that keep
 * sente, attacks from the right side, invasions before the gap closes, links along the edge and
 * neutral points. See detectors.js for the contract. Mover's colour, the move as `key`.
 */
import { skip, fact, memo, chain, chainsOf, neighbours, distance, ladderOf } from './util.js';
import { linked } from '../links.js';
import { strengthOf } from '../strength.js';

const line = (n, p) => Math.min(p % n, n - 1 - (p % n), Math.floor(p / n), n - 1 - Math.floor(p / n));
const near = (n, stones, p) => Math.min(...stones.map((s) => distance(n, s, p)));
const xy = (n, p) => [p % n, Math.floor(p / n)];
/** Positive when `a` and `b` lie on the same side of `c`, negative when on opposite sides. */
const side = (n, c, a, b) => {
  const [cx, cy] = xy(n, c);
  const [ax, ay] = xy(n, a);
  const [bx, by] = xy(n, b);
  return (ax - cx) * (bx - cx) + (ay - cy) * (by - cy);
};

/** Enemy chains of two or more that the mover could catch with another move now, and could not before. */
const threats = (ctx) => memo(ctx, 'plans:threats', () => {
  const free = (pos) => ({ ...pos, ko: -1, toPlay: ctx.color });
  return chainsOf(ctx.after, 3 - ctx.color, (c) => c.stones.length >= 2 && c.liberties.length <= 2).filter((c) => {
    const p = c.stones[0];
    if (near(ctx.after.size, c.stones, ctx.move) > 3) return false;
    const was = chain(ctx.before, p);
    if (was.liberties.length <= 1 || (was.liberties.length === 2 && ladderOf(free(ctx.before), p).verdict === 'yes')) return false;
    return c.liberties.length === 1 || ladderOf(free(ctx.after), p).verdict === 'yes';
  });
});

/** sente: the move threatens to catch two or more stones and is not in danger itself. Severity: the stones threatened. */
function sente(ctx) {
  if (skip(ctx) || ctx.captured.length || chain(ctx.after, ctx.move).liberties.length < 2) return [];
  const c = threats(ctx).sort((a, b) => b.stones.length - a.stones.length)[0];
  return c ? [fact(ctx.color, [...c.stones, ctx.move], ctx.move, c.stones.length)] : [];
}

/** double-threat-tesuji: the move threatens to catch either of two separate chains. */
function doubleThreat(ctx) {
  if (skip(ctx) || ctx.captured.length || chain(ctx.after, ctx.move).liberties.length < 2) return [];
  const t = threats(ctx).filter((c) => c.liberties.length === 2);
  return t.length >= 2 ? [fact(ctx.color, [...t[0].stones, ...t[1].stones, ctx.move], ctx.move, t[0].stones.length)] : [];
}

/** Own chains of three or more, or strong groups of stones in line, that can serve as a wall. */
const walls = (ctx) => chainsOf(ctx.before, ctx.color, (c) => c.stones.length >= 3 && c.liberties.length >= 4);

/** direction-of-attack: a weak enemy group stands between the move and an own wall, and the move weakens it. */
function direction(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const n = ctx.before.size;
  const foe = /** @type {1|2} */ (3 - ctx.color);
  const a = strengthOf(ctx.before, foe);
  const b = strengthOf(ctx.after, foe);
  for (const c of chainsOf(ctx.before, foe, (x) => x.stones.length <= 4 && x.liberties.length >= 3)) {
    const p = c.stones[0];
    const d = near(n, c.stones, ctx.move);
    if (d < 2 || d > 3 || a.life(p) > 0.93 || a.life(p) - b.life(p) < 0.03) continue;
    const w = walls(ctx).find((x) => near(n, x.stones, p) >= 2 && near(n, x.stones, p) <= 6
      && x.stones.every((s) => side(n, p, ctx.move, s) < 0));
    if (w) return [fact(ctx.color, [...c.stones, ...w.stones, ctx.move], ctx.move, c.stones.length)];
  }
  return [];
}

const alone = (ctx, d, color) => {
  for (let q = 0; q < ctx.before.board.length; q++) if (ctx.before.board[q] === color && distance(ctx.before.size, q, ctx.move) <= d) return false;
  return true;
};

/** attack-thin-spots: the move enters the wide gap between two enemy stones on a side that an own wall faces. */
function thinSpots(ctx) {
  if (skip(ctx) || line(ctx.before.size, ctx.move) < 1 || line(ctx.before.size, ctx.move) > 3 || !alone(ctx, 2, 1) || !alone(ctx, 2, 2)) return [];
  const n = ctx.before.size;
  const foes = chainsOf(ctx.before, 3 - ctx.color, (c) => c.stones.length <= 3 && near(n, c.stones, ctx.move) <= 5);
  for (const u of foes) for (const v of foes) {
    if (u === v || side(n, ctx.move, u.stones[0], v.stones[0]) >= 0 || distance(n, u.stones[0], v.stones[0]) < 5) continue;
    const w = walls(ctx).find((x) => x.stones.length >= 4 && near(n, x.stones, ctx.move) >= 4 && near(n, x.stones, ctx.move) <= 10);
    if (w) return [fact(ctx.color, [...u.stones, ...v.stones, ...w.stones, ctx.move], ctx.move, 0)];
  }
  return [];
}

/** invade-before-enclosure-complete: a third-line move at the open end of an enemy row on the fourth line. */
function openGap(ctx) {
  if (skip(ctx) || line(ctx.before.size, ctx.move) !== 2 || !alone(ctx, 3, ctx.color) || !alone(ctx, 1, 3 - ctx.color)) return [];
  const n = ctx.before.size;
  const row = [];
  for (let q = 0; q < ctx.before.board.length; q++) {
    if (ctx.before.board[q] === 3 - ctx.color && line(n, q) === 3 && distance(n, q, ctx.move) <= 7) row.push(q);
  }
  for (const axis of [0, 1]) {
    const m = xy(n, ctx.move);
    const high = row.filter((q) => Math.abs(xy(n, q)[1 - axis] - m[1 - axis]) === 1);
    if (high.length < 2) continue;
    const d = high.map((q) => xy(n, q)[axis] - m[axis]);
    if (d.every((x) => x < 0) || d.every((x) => x > 0)) return [fact(ctx.color, [...high, ctx.move], ctx.move, 0)];
  }
  return [];
}

/** Own chains near the move that it links although they were apart, when no single stone of the mover touched both before. */
const links = (ctx) => memo(ctx, 'plans:links', () => {
  const n = ctx.after.size;
  const own = chainsOf(ctx.before, ctx.color, (c) => near(n, c.stones, ctx.move) <= 3);
  for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) {
    const [a, b] = [own[i].stones[0], own[j].stones[0]];
    if (!linked(ctx.before, a, b) && linked(ctx.after, a, ctx.move) && linked(ctx.after, b, ctx.move)) return { a: own[i], b: own[j] };
  }
  return null;
});
const linkFact = (ctx, l) => [fact(ctx.color, [...l.a.stones, ...l.b.stones, ctx.move], ctx.move, 0)];

/** hane-to-link-up: a first-line move under enemy stones links two own chains. */
function haneLink(ctx) {
  if (skip(ctx) || line(ctx.after.size, ctx.move) !== 0 || !neighbours(ctx.after, ctx.move).some((q) => ctx.after.board[q] === 3 - ctx.color)) return [];
  const l = links(ctx);
  return l ? linkFact(ctx, l) : [];
}

/** dame: late in the game, the move takes a point between two settled sides and changes the score by nothing. */
function dame(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const touch = new Set(neighbours(ctx.before, ctx.move).map((q) => ctx.before.board[q]));
  if (!touch.has(1) || !touch.has(2)) return [];
  const foe = /** @type {1|2} */ (3 - ctx.color);
  const a = strengthOf(ctx.before, foe);
  const b = strengthOf(ctx.after, foe);
  const settled = neighbours(ctx.before, ctx.move).every((q) => !ctx.before.board[q] || (a.life(q) >= 0.8 && b.life(q) >= 0.8));
  let empty = 0;
  for (let q = 0; q < ctx.before.board.length; q++) if (!ctx.before.board[q]) empty++;
  if (!settled || empty > ctx.before.board.length * 0.6 || Math.abs(a.own[ctx.move]) > 0.5 || Math.abs(b.score - a.score) > 1) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

export const endgame = { sente };
export const tesuji = { 'double-threat-tesuji': doubleThreat };
export const opening = { 'direction-of-attack': direction, 'attack-thin-spots': thinSpots, 'invade-before-enclosure-complete': openGap };
export const connection = { 'hane-to-link-up': haneLink };
export const rules = { dame };
