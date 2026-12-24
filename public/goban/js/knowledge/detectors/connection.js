/**
 * Detectors for the connection concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every fact has the mover's colour and the move as `key`. A link is claimed
 * only when it is proven on the board: the stones touch after the move, or an
 * enemy stone on the cutting point would be captured at once (its chain has
 * one liberty and the capture is legal, leaves no ko and no capturing stone in
 * atari).
 */
import { cutAt, cutDies } from '../links.js';
import { eyesOf } from '../status.js';
import { skip, fact, memo, neighbours, chain, chainsTouching, shapeFact, ladderOf } from './util.js';
import { connection as shapes } from './shapes.js';
import { connection as plans } from './plans.js';

/** Distinct chains of `color` orthogonally next to the empty point `p`. */
const chainsAround = (pos, p, color) => chainsTouching(pos, neighbours(pos, p).filter((n) => pos.board[n] === color), color);

/**
 * The connection the move makes, or null: the own chains it joins (two or more
 * before the move) when the cut was threatened (`threatened`) and an enemy
 * stone on the move point was a real cut there:
 * legal, not captured at once (two or more liberties), and leaving two of the
 * chains without a shared liberty.
 * @param {import('./util.js').Ctx} ctx
 * @returns {{parts: import('./util.js').Chain[]}|null}
 */
function joined(ctx) {
  return memo(ctx, 'connection:joined', () => {
    const parts = chainsTouching(ctx.before, ctx.move, ctx.color);
    if (parts.length < 2 || !threatened(ctx, parts)) return null;
    const cut = cutAt(ctx.before, ctx.move, 3 - ctx.color);
    if (!cut || cut.c.liberties.length < 2) return null;
    const libs = parts.map((c) => chain(cut.pos, c.stones[0])).map((c) => (c ? new Set(c.liberties) : null));
    let apart = false;
    for (let i = 0; i < libs.length && !apart; i++) {
      for (let j = i + 1; j < libs.length && !apart; j++) {
        if (!libs[i] || !libs[j] || ![...libs[i]].some((l) => libs[j].has(l))) apart = true;
      }
    }
    return apart ? { parts } : null;
  });
}

/**
 * True when the cut on the move point was a live threat: an enemy stone
 * already touches the point, or the point is one of the two shared points of a
 * diagonal pair from different parts whose other shared point holds an enemy stone.
 * @param {import('./util.js').Ctx} ctx
 * @param {import('./util.js').Chain[]} parts
 */
function threatened(ctx, parts) {
  const { before, move, color } = ctx;
  const nb = neighbours(before, move);
  if (nb.some((n) => before.board[n] === 3 - color)) return true;
  const { size } = before;
  const own = nb.filter((n) => before.board[n] === color);
  const part = (q) => parts.findIndex((c) => c.stones.includes(q));
  for (let i = 0; i < own.length; i++) {
    for (let k = i + 1; k < own.length; k++) {
      const [a, b] = [own[i], own[k]];
      if (Math.abs((a % size) - (b % size)) !== 1 || part(a) === part(b)) continue;
      // Note: the other shared point of the diagonal pair a, b.
      const other = a + b - move;
      if (before.board[other] === 3 - color) return true;
    }
  }
  return false;
}

/** Stones at stake when chains are joined: all but the largest part. */
const atStake = (parts) => {
  const n = parts.map((c) => c.stones.length);
  return n.reduce((a, b) => a + b, 0) - Math.max(...n);
};

/**
 * connect: the move joins two or more own chains, and an enemy stone on the
 * move point would have been a cut (see `joined`). Mover's colour.
 * Points: the move and the joined stones; severity: all but the largest part.
 * @param {import('./util.js').Ctx} ctx
 */
function connect(ctx) {
  if (skip(ctx)) return [];
  const j = joined(ctx);
  if (!j) return [];
  return [fact(ctx.color, [ctx.move, ...j.parts.flatMap((c) => c.stones)], ctx.move, atStake(j.parts))];
}

/**
 * solid-connection: a connection (as `connect`) that fills one of the two
 * points shared by a diagonal pair of own stones from different chains.
 * Mover's colour. Points: the move and the diagonal pair; severity 0.
 * @param {import('./util.js').Ctx} ctx
 */
function solidConnection(ctx) {
  if (skip(ctx)) return [];
  const j = joined(ctx);
  if (!j) return [];
  const { size } = ctx.before;
  const own = neighbours(ctx.before, ctx.move).filter((n) => ctx.before.board[n] === ctx.color);
  const part = (s) => j.parts.findIndex((c) => c.stones.includes(s));
  for (let i = 0; i < own.length; i++) {
    for (let k = i + 1; k < own.length; k++) {
      const [a, b] = [own[i], own[k]];
      const diagonal = Math.abs((a % size) - (b % size)) === 1 && Math.abs(Math.floor(a / size) - Math.floor(b / size)) === 1;
      if (diagonal && part(a) !== part(b)) return [fact(ctx.color, [ctx.move, a, b], ctx.move, 0)];
    }
  }
  return [];
}

/**
 * connect-against-peep: a connection (as `connect`) on a cutting point that an
 * enemy stone already touches (the peep). Mover's colour.
 * Points: the move, the peeping stones and the joined stones; severity as `connect`.
 * @param {import('./util.js').Ctx} ctx
 */
function connectAgainstPeep(ctx) {
  if (skip(ctx)) return [];
  const j = joined(ctx);
  if (!j) return [];
  const peeps = neighbours(ctx.before, ctx.move).filter((n) => ctx.before.board[n] === 3 - ctx.color);
  if (!peeps.length) return [];
  return [fact(ctx.color, [ctx.move, ...peeps, ...j.parts.flatMap((c) => c.stones)], ctx.move, atStake(j.parts))];
}

/**
 * cut: the move touches two or more enemy chains, two of which shared the move
 * point as a liberty and now share no liberty, and the cutting chain has two
 * or more liberties (it is not captured at once) and, with two, does not die
 * in a ladder. Mover's colour.
 * Points: the move and the two separated chains; severity: the smaller chain.
 * @param {import('./util.js').Ctx} ctx
 */
function cut(ctx) {
  if (skip(ctx)) return [];
  const enemy = chainsTouching(ctx.after, ctx.move, 3 - ctx.color);
  if (enemy.length < 2 || chain(ctx.after, ctx.move).liberties.length < 2) return [];
  for (let i = 0; i < enemy.length; i++) {
    const li = new Set(enemy[i].liberties);
    for (let k = i + 1; k < enemy.length; k++) {
      if (enemy[k].liberties.some((l) => li.has(l))) continue;
      if (inLadder(ctx)) return [];
      const sev = Math.min(enemy[i].stones.length, enemy[k].stones.length);
      return [fact(ctx.color, [ctx.move, ...enemy[i].stones, ...enemy[k].stones], ctx.move, sev)];
    }
  }
  return [];
}

/**
 * True when the cutting chain has two liberties and dies in a ladder with the
 * opponent to move (readLadder 'yes'; used only to drop a fact).
 * @param {import('./util.js').Ctx} ctx
 */
function inLadder(ctx) {
  if (chain(ctx.after, ctx.move).liberties.length !== 2) return false;
  const pos = memo(ctx, 'connection:afterOpp', () => ({ ...ctx.after, toPlay: 3 - ctx.color, ko: -1 }));
  return ladderOf(pos, ctx.move).verdict === 'yes';
}

/**
 * Cutting points the move made safe: empty points next to two or more own
 * chains after the move where an enemy stone is captured at once (`cutDies`),
 * while before the move it had two or more liberties there.
 * @param {import('./util.js').Ctx} ctx
 * @returns {{p: number, joined: boolean, capture: number}[]}
 */
function guarded(ctx) {
  return memo(ctx, 'connection:guarded', () => {
    const enemy = 3 - ctx.color;
    const cand = new Set(neighbours(ctx.after, ctx.move));
    for (const e of chainsTouching(ctx.after, ctx.move, enemy)) e.liberties.forEach((l) => cand.add(l));
    const out = [];
    for (const p of cand) {
      if (ctx.after.board[p]) continue;
      const nb = neighbours(ctx.after, p);
      // Note: a cut with two empty neighbours keeps two liberties, so it cannot die at once.
      if (nb.filter((q) => ctx.after.board[q] === ctx.color).length < 2 || nb.filter((q) => !ctx.after.board[q]).length > 1) continue;
      if (chainsAround(ctx.after, p, ctx.color).length < 2) continue;
      const dies = cutDies(ctx.after, p, enemy);
      if (!dies) continue;
      const was = ctx.before.board[p] ? null : cutAt(ctx.before, p, enemy);
      if (!was || was.c.liberties.length < 2) continue;
      out.push({ p, ...dies });
    }
    return out;
  });
}

/**
 * Tiger's mouths the move made: guarded points next to the move with no enemy
 * neighbour, two or more own stones around them, and own stones or the edge
 * on three sides.
 * @param {import('./util.js').Ctx} ctx
 */
function mouths(ctx) {
  return memo(ctx, 'connection:mouths', () => guarded(ctx).filter(({ p, joined: j }) => {
      if (j || !neighbours(ctx.after, p).includes(ctx.move)) return false;
      const around = neighbours(ctx.after, p);
      const own = around.filter((q) => ctx.after.board[q] === ctx.color).length;
      return own >= 2 && own + (4 - around.length) >= 3;
    }));
}

/**
 * tigers-mouth: the move makes a hanging connection; an enemy stone on the
 * cutting point is captured at once. Mover's colour.
 * Points: the move and the cutting point; moves: the capturing point.
 * @param {import('./util.js').Ctx} ctx
 */
function tigersMouth(ctx) {
  if (skip(ctx)) return [];
  return mouths(ctx).map(({ p, capture }) => fact(ctx.color, [ctx.move, p], ctx.move, 0, [p, capture]));
}

/**
 * double-diagonal-connection: the move makes two tiger's mouths at once.
 * Mover's colour. Points: the move and both cutting points.
 * @param {import('./util.js').Ctx} ctx
 */
function doubleDiagonalConnection(ctx) {
  if (skip(ctx)) return [];
  const m = mouths(ctx);
  if (m.length < 2) return [];
  return [fact(ctx.color, [ctx.move, ...m.map((x) => x.p)], ctx.move, 0)];
}

/**
 * connection-by-liberty-shortage: the move takes a liberty from an enemy chain
 * so that an enemy stone on a cutting point between own chains would join that
 * chain and be captured at once with it. Mover's colour.
 * Points: the move, the cutting point and the enemy chain; severity: its
 * stones; moves: the cut and the capturing point.
 * @param {import('./util.js').Ctx} ctx
 */
function connectionByLibertyShortage(ctx) {
  if (skip(ctx)) return [];
  const out = [];
  for (const g of guarded(ctx)) {
    if (!g.joined) continue;
    const victims = chainsTouching(ctx.after, neighbours(ctx.after, g.p).filter((q) => ctx.after.board[q] === 3 - ctx.color), 3 - ctx.color)
      .filter((c) => c.stones.some((s) => neighbours(ctx.after, s).includes(ctx.move)));
    if (!victims.length) continue;
    const stones = victims.flatMap((c) => c.stones);
    out.push(fact(ctx.color, [ctx.move, g.p, ...stones], ctx.move, stones.length, [g.p, g.capture]));
  }
  return out;
}

/**
 * connecting-for-two-eyes: a connection (as `connect`) after which the joined
 * group has two or more real eyes and no unsure eye space, while an enemy
 * stone on the move point would have left every part with at most one real
 * eye and no unsure eye space. Mover's colour.
 * Points: the move and the joined stones; severity: all of them.
 * @param {import('./util.js').Ctx} ctx
 */
function connectingForTwoEyes(ctx) {
  if (skip(ctx)) return [];
  const j = joined(ctx);
  if (!j) return [];
  const now = eyesOf(ctx.after, ctx.move);
  if (now.unsure.length || now.real.length < 2) return [];
  const cutPos = cutAt(ctx.before, ctx.move, 3 - ctx.color).pos;
  for (const c of j.parts) {
    if (!cutPos.board[c.stones[0]]) continue;
    const e = eyesOf(cutPos, c.stones[0]);
    if (e.unsure.length || e.real.length > 1) return [];
  }
  const stones = chain(ctx.after, ctx.move).stones;
  return [fact(ctx.color, [ctx.move, ...stones], ctx.move, stones.length)];
}

export default {
  ...plans,
  ...shapes,
  connect,
  cut,
  'connecting-for-two-eyes': connectingForTwoEyes,
  'connect-against-peep': connectAgainstPeep,
  'solid-connection': solidConnection,
  'bamboo-joint': (ctx, params) => (params?.rows ? shapeFact(ctx, params) : []),
  'tigers-mouth': tigersMouth,
  'double-diagonal-connection': doubleDiagonalConnection,
  'connection-by-liberty-shortage': connectionByLibertyShortage,
};

/**
 * Proposer near the last change: empty points within Chebyshev distance 2 of
 * the stones of the groups in `model.changed` (every group for a model built
 * from scratch).
 * @param {import('../model.js').Model} model
 * @returns {number[]}
 */
export function proposeNearChange(model) {
  const { size: n, board } = model.pos;
  const out = new Set();
  for (const id of model.changed) {
    const g = model.groups[id];
    if (!g) continue;
    for (const s of g.stones) {
      const x0 = s % n;
      const y0 = (s - x0) / n;
      for (let y = Math.max(0, y0 - 2); y <= Math.min(n - 1, y0 + 2); y++) {
        for (let x = Math.max(0, x0 - 2); x <= Math.min(n - 1, x0 + 2); x++) if (!board[y * n + x]) out.add(y * n + x);
      }
    }
  }
  return [...out];
}

/**
 * Proposers of this category, id to `(model, color, params) => number[]` (see proposers.js).
 * @type {Readonly<Record<string, (model: import('../model.js').Model, color: 1|2, params: object) => number[]>>}
 */
export const PROPOSERS = Object.freeze({
  'near-change': proposeNearChange,
});
