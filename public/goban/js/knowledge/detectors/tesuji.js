/**
 * Detectors for the tesuji concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every fact has the mover's colour and the move as `key`. Each claim rests on
 * reading after the move (a full local reply set, readSnapback, ladderOf,
 * ladderAfterAtari or caughtWithDefenderToMove 'yes'). Concepts that share a
 * move are kept apart: snapback before throw-in and sacrifice, those before
 * throw-in-false-eye and double-atari, and double-atari before
 * shortage-of-liberties. facts.js (SUPERSEDES) drops the mover's self-atari
 * next to a snapback, throw-in, sacrifice or throw-in-false-eye, and the
 * mover's net next to a crane's nest or a knight's-move cut.
 */
import { PASS } from '../../rules.js';
import { readSnapback } from '../reading.js';
import { after as play } from '../position.js';
import { eyesOf } from '../status.js';
import {
  skip, fact, memo, around, neighbours, chain, chainsTouching, touches,
  ladderOf, ladderLine, ladderAfterAtari, caughtWithDefenderToMove,
} from './util.js';
import libertiesCapture from './liberties-capture.js';
import { tesuji as turningPoints } from './turning-points.js';
import { tesuji as shapes } from './shapes.js';
import { tesuji as plans } from './plans.js';

/**
 * `before` with the opponent to move and no ko ban: was a chain already lost
 * before the move, whatever its owner played?
 * @param {import('./util.js').Ctx} ctx
 */
const looseBefore = (ctx) => memo(ctx, 'tesuji:looseBefore', () => ({ ...ctx.before, toPlay: 3 - ctx.color, ko: -1 }));

/**
 * `before` without its ko ban, same object when there is none (keeps the
 * ladder cache of ladderOf).
 * @param {import('./util.js').Ctx} ctx
 */
const beforeNoKo = (ctx) => (ctx.before.ko === -1 ? ctx.before
  : memo(ctx, 'tesuji:beforeNoKo', () => ({ ...ctx.before, ko: -1 })));

/**
 * True when the chain at `t` was not already caught before the move with its
 * owner to move (caughtWithDefenderToMove 'no'; that read only drops facts).
 * @param {import('./util.js').Ctx} ctx
 * @param {number} t a stone of the enemy chain
 */
const freeBefore = (ctx, t) => ctx.before.board[t] === 3 - ctx.color
  && caughtWithDefenderToMove(looseBefore(ctx), t, ctx.color).verdict === 'no';

/**
 * The attacker fills the last liberty of the chain at `t` in `pos`: true when
 * the capture is legal and leaves no ko.
 * @param {import('../position.js').Position} pos
 * @param {number} t
 * @param {1|2} attacker
 */
function capturable(pos, t, attacker) {
  const c = chain(pos, t);
  if (!c || c.color === attacker || c.liberties.length !== 1) return false;
  const q = play({ ...pos, toPlay: attacker }, c.liberties[0], attacker);
  return !!q && q.ko === -1 && !q.board[t];
}

/**
 * Chain at `t` after a defender reply: caught at once (one liberty, a clean
 * capture) or by a working ladder (two liberties, ladderOf 'yes').
 * @param {import('../position.js').Position} q
 * @param {number} t
 * @param {1|2} attacker
 */
function stillCaught(q, t, attacker) {
  const c = chain(q, t);
  if (!c || c.color === attacker) return false;
  if (c.liberties.length === 1) return capturable(q, t, attacker);
  return c.liberties.length === 2 && ladderOf(q, t).verdict === 'yes';
}

/**
 * True when every defender reply in `replies` leaves one of the chains at
 * `targets` caught (see stillCaught). A reply that starts a ko fails the read.
 * @param {import('../position.js').Position} pos defender to move
 * @param {Iterable<number>} replies
 * @param {number[]} targets one stone per chain
 * @param {1|2} attacker
 */
function oneAlwaysCaught(pos, replies, targets, attacker) {
  const defender = 3 - attacker;
  for (const r of replies) {
    const q = play({ ...pos, toPlay: defender }, r, defender);
    if (!q) continue;
    if (q.ko !== -1) return false;
    if (!targets.some((t) => stillCaught(q, t, attacker))) return false;
  }
  return true;
}

/**
 * Enemy chains the move put in atari: one liberty after it, two or more before.
 * @param {import('./util.js').Ctx} ctx
 * @returns {import('./util.js').Chain[]}
 */
const newAtaris = (ctx) => memo(ctx, 'tesuji:newAtaris', () => chainsTouching(ctx.after, ctx.move, 3 - ctx.color)
  .filter((c) => c.liberties.length === 1 && chain(ctx.before, c.stones[0]).liberties.length >= 2));

/**
 * The double atari read: two or more enemy chains newly in atari, and no
 * reply saves all of them. Replies that can change a chain in atari: its
 * liberty, and the liberty of an attacker chain in atari touching it.
 * @param {import('./util.js').Ctx} ctx
 * @returns {import('./util.js').Chain[]|null} the chains in atari, or null
 */
const doubleAtariChains = (ctx) => memo(ctx, 'tesuji:doubleAtari', () => {
  const hit = newAtaris(ctx);
  if (hit.length < 2 || snapbackRead(ctx) || offered(ctx)) return null;
  const replies = new Set();
  for (const c of hit) {
    replies.add(c.liberties[0]);
    for (const g of chainsTouching(ctx.after, c.stones, ctx.color)) if (g.liberties.length === 1) replies.add(g.liberties[0]);
  }
  return oneAlwaysCaught(ctx.after, replies, hit.map((c) => c.stones[0]), ctx.color) ? hit : null;
});

/**
 * double-atari: the move leaves two or more enemy chains in atari that had two
 * or more liberties, and no single reply (extending, connecting them, or
 * capturing an attacker chain in atari, the move's own included) saves them
 * all; the capture that follows is legal and starts no ko. No fact when the
 * move is a snapback, throw-in or sacrifice (those concepts cover it).
 * Mover's colour.
 * Points: the chains in atari; severity: the smallest of them (one is won);
 * moves: the liberty of the largest.
 * @param {import('./util.js').Ctx} ctx
 */
function doubleAtari(ctx) {
  if (skip(ctx)) return [];
  const hit = doubleAtariChains(ctx);
  if (!hit) return [];
  const big = hit.reduce((a, b) => (b.stones.length > a.stones.length ? b : a));
  const small = Math.min(...hit.map((c) => c.stones.length));
  return [fact(ctx.color, hit.flatMap((c) => c.stones), ctx.move, small, [big.liberties[0]])];
}

/**
 * counter-atari: an own chain was in atari before the move; the move takes it
 * out of atari (its stones now have two or more liberties, without a capture)
 * and puts an enemy chain that touches it in atari. Mover's colour.
 * Points: the enemy chain; moves: its capturing point.
 * @param {import('./util.js').Ctx} ctx
 */
function counterAtari(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const own = chainsTouching(ctx.before, ctx.move, ctx.color).filter((c) => c.liberties.length === 1);
  if (!own.length) return [];
  const joined = chain(ctx.after, ctx.move);
  if (joined.liberties.length < 2) return [];
  const out = [];
  for (const e of newAtaris(ctx)) {
    if (!own.some((a) => a.stones.some((s) => touches(ctx.after, e, s)))) continue;
    out.push(fact(ctx.color, e.stones, ctx.move, e.stones.length, [e.liberties[0]]));
  }
  return out;
}

/**
 * The snapback read on the move: the move leaves its stone in atari and
 * ataris an enemy chain whose last liberty is the stone's (the chain that
 * would capture it), and capturing the stone lets the mover take back
 * more (readSnapback 'yes').
 * @param {import('./util.js').Ctx} ctx
 * @returns {{stones: number[], lib: number}|null}
 */
const snapbackRead = (ctx) => memo(ctx, 'tesuji:snapback', () => {
  if (ctx.captured.length) return null;
  const own = chain(ctx.after, ctx.move);
  if (own.liberties.length !== 1 || !newAtaris(ctx).some((c) => c.liberties[0] === own.liberties[0])) return null;
  const r = readSnapback(ctx.before, ctx.move, ctx.color);
  return r.verdict === 'yes' ? { stones: r.stones, lib: own.liberties[0] } : null;
});

/**
 * snapback: the move ataris an enemy chain with a stone that is itself in
 * atari on the same point, and if the opponent captures it, the mover retakes on the same point
 * and wins more stones (readSnapback 'yes'). Mover's colour.
 * Points: the move and the stones taken back; moves: the opponent's capture,
 * then the retake.
 * @param {import('./util.js').Ctx} ctx
 */
function snapback(ctx) {
  if (skip(ctx)) return [];
  const r = snapbackRead(ctx);
  return r ? [fact(ctx.color, [ctx.move, ...r.stones], ctx.move, r.stones.length, [r.lib, ctx.move])] : [];
}

/**
 * Offered stones that still win: the move's chain has one liberty and captures
 * nothing, it is no snapback, and an enemy chain touching the move with one or
 * two liberties is lost whatever it plays (capturing the offered stones
 * included), was not lost before the move, and has more stones than were
 * offered. For a lone stone, its liberty is a liberty of that enemy chain too,
 * so capturing it fills the chain's own liberty.
 * @param {import('./util.js').Ctx} ctx
 * @returns {{own: import('./util.js').Chain, wins: {c: import('./util.js').Chain, moves: number[]}[]}|null}
 */
const offered = (ctx) => memo(ctx, 'tesuji:offered', () => {
  if (ctx.captured.length) return null;
  const own = chain(ctx.after, ctx.move);
  if (own.liberties.length !== 1 || snapbackRead(ctx)) return null;
  const wins = [];
  const lone = own.stones.length === 1;
  for (const c of chainsTouching(ctx.after, ctx.move, 3 - ctx.color)) {
    if (c.liberties.length > 2 || c.stones.length <= own.stones.length) continue;
    if (lone && !c.liberties.includes(own.liberties[0])) continue;
    const now = caughtWithDefenderToMove(ctx.after, c.stones[0], ctx.color);
    if (now.verdict !== 'yes' || !now.moves.length || !freeBefore(ctx, c.stones[0])) continue;
    wins.push({ c, moves: now.moves });
  }
  return wins.length ? { own, wins } : null;
});

/**
 * Facts of the offered-stones read, for a lone stone (`lone` true) or a chain.
 * @param {import('./util.js').Ctx} ctx
 * @param {boolean} lone
 */
function offeredFacts(ctx, lone) {
  if (skip(ctx)) return [];
  const r = offered(ctx);
  if (!r || (r.own.stones.length === 1) !== lone) return [];
  return r.wins.map(({ c, moves }) => fact(ctx.color, c.stones, ctx.move, c.stones.length, moves));
}

/**
 * throw-in: a lone stone played where it has one liberty (every other point
 * around it is an enemy stone or off the board), that liberty is one of the
 * enemy chain's own, and the chain is lost whatever it plays, capturing the
 * stone included; no
 * snapback (that concept covers it). Mover's colour.
 * Points: the enemy chain; moves: its best reply, then the line to the capture.
 * @param {import('./util.js').Ctx} ctx
 */
const throwIn = (ctx) => offeredFacts(ctx, true);

/**
 * sacrifice: as throw-in, for a move that joins own stones into a chain of
 * two or more stones in atari; the enemy chain that is lost is larger than
 * the stones given. Mover's colour. Points and moves as throw-in.
 * @param {import('./util.js').Ctx} ctx
 */
const sacrifice = (ctx) => offeredFacts(ctx, false);

/**
 * shortage-of-liberties: the move ataris an enemy chain, the move's own chain
 * keeps two or more liberties, the chain's liberty touches another enemy chain
 * and connecting there would leave the joined stones at most one liberty (or
 * is illegal), and every reply loses it
 * (ladderAfterAtari 'yes'); the chain was not lost before the move. No fact on
 * a double atari (that concept covers it). Mover's colour.
 * Points: the chain; moves: the reply line to the capture.
 * @param {import('./util.js').Ctx} ctx
 */
function shortageOfLiberties(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  if (chain(ctx.after, ctx.move).liberties.length < 2 || doubleAtariChains(ctx)) return [];
  const opp = 3 - ctx.color;
  const out = [];
  for (const c of newAtaris(ctx)) {
    const lib = c.liberties[0];
    const others = chainsTouching(ctx.after, lib, opp).filter((g) => !g.stones.includes(c.stones[0]));
    if (!others.length) continue;
    const ext = play(ctx.after, lib, opp);
    if (ext && chain(ext, c.stones[0]).liberties.length > 1) continue;
    const r = ladderAfterAtari(ctx.after, c.stones[0], ctx.color);
    if (r.verdict !== 'yes' || !freeBefore(ctx, c.stones[0])) continue;
    out.push(fact(ctx.color, c.stones, ctx.move, c.stones.length, r.moves.length ? r.moves : [lib]));
  }
  return out;
}

/**
 * ladder-building: the move leaves two or more enemy chains touching it with
 * two liberties each, each caught by a working ladder (ladderOf 'yes'), none of
 * them caught before the move (three or more liberties, or ladderOf 'no'), and
 * no chain caught on its own whatever it plays (that is a `net`). Every
 * defender reply near the chains and their ladder lines, on a liberty of an
 * attacker chain short of liberties next to them, or a pass, leaves one of
 * them caught at once or by ladder. A distant ladder breaker is not read, as
 * in caughtWithDefenderToMove. Mover's colour.
 * Points: the chains; severity: the smallest; moves: the ladder line of the
 * largest.
 * @param {import('./util.js').Ctx} ctx
 */
function ladderBuilding(ctx) {
  if (skip(ctx)) return [];
  const opp = 3 - ctx.color;
  const cands = chainsTouching(ctx.after, ctx.move, opp).filter((c) => c.liberties.length === 2);
  if (cands.length < 2) return [];
  const live = cands.filter((c) => {
    if (ladderOf(ctx.after, c.stones[0]).verdict !== 'yes') return false;
    const was = chain(ctx.before, c.stones[0]);
    if (was.liberties.length < 3 && ladderOf(beforeNoKo(ctx), c.stones[0]).verdict !== 'no') return false;
    return caughtWithDefenderToMove(ctx.after, c.stones[0], ctx.color).verdict !== 'yes';
  });
  if (live.length < 2) return [];
  const lines = live.map((c) => ladderLine(ctx.after, c.stones[0], ctx.color));
  const near = around(ctx.after, [...live.flatMap((c) => [...c.stones, ...c.liberties]), ...lines.flat()], 2);
  const replies = new Set(near.filter((p) => !ctx.after.board[p]));
  for (const c of live) {
    for (const g of chainsTouching(ctx.after, c.stones, ctx.color)) if (g.liberties.length <= 3) g.liberties.forEach((l) => replies.add(l));
  }
  replies.add(PASS);
  if (!oneAlwaysCaught(ctx.after, replies, live.map((c) => c.stones[0]), ctx.color)) return [];
  let big = 0;
  live.forEach((c, i) => { if (c.stones.length > live[big].stones.length) big = i; });
  const small = Math.min(...live.map((c) => c.stones.length));
  return [fact(ctx.color, live.flatMap((c) => c.stones), ctx.move, small, lines[big])];
}

/**
 * throw-in-false-eye: a lone stone played where it has one liberty, no
 * snapback, throw-in or sacrifice; after the opponent captures it on that
 * liberty, eyesOf on the capturing group lists the stone's point as a false
 * one-point eye and fewer than two real eye spaces (else the eye did not
 * matter), and before the move it was not listed as false. Mover's
 * colour. Points: the eye point; moves: the opponent's capture.
 * @param {import('./util.js').Ctx} ctx
 */
function throwInFalseEye(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const own = chain(ctx.after, ctx.move);
  if (own.stones.length !== 1 || own.liberties.length !== 1 || snapbackRead(ctx) || offered(ctx)) return [];
  const lib = own.liberties[0];
  const q = play(ctx.after, lib, 3 - ctx.color);
  if (!q || q.board[ctx.move] || q.ko !== -1) return [];
  const isFalse = (pos, t) => eyesOf(pos, t).false.some((r) => r.length === 1 && r[0] === ctx.move);
  if (!isFalse(q, lib) || eyesOf(q, lib).real.length >= 2) return [];
  const enemy = neighbours(ctx.before, ctx.move).find((n) => ctx.before.board[n] === 3 - ctx.color);
  if (enemy === undefined || isFalse(beforeNoKo(ctx), enemy)) return [];
  const stones = chain(q, lib).stones;
  return [fact(ctx.color, [ctx.move], ctx.move, stones.length, [lib])];
}

/** Unit steps along the board's two axes, as [dx, dy]. */
const AXES = [[1, 0], [0, 1]];

/**
 * crane's nest: a `net` of liberties-capture (shared memo) on a chain of
 * exactly three stones in a line, the points beyond both ends own stones, the
 * three points behind it own stones or off the board, and the move on the
 * point in front of the middle stone. Mover's colour. Points and moves as
 * `net`; facts.js drops the plain net on this move.
 * @param {import('./util.js').Ctx} ctx
 */
function cranesNest(ctx) {
  if (skip(ctx)) return [];
  const { size, board } = ctx.after;
  const at = (x, y) => (x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x);
  const mine = (x, y) => at(x, y) >= 0 && board[at(x, y)] === ctx.color;
  const out = [];
  for (const f of libertiesCapture.net(ctx)) {
    if (f.points.length !== 3) continue;
    const xs = f.points.map((p) => p % size);
    const ys = f.points.map((p) => Math.floor(p / size));
    const ok = AXES.some(([dx, dy]) => {
      const line = dx ? new Set(ys).size === 1 && Math.max(...xs) - Math.min(...xs) === 2
        : new Set(xs).size === 1 && Math.max(...ys) - Math.min(...ys) === 2;
      if (!line) return false;
      const cx = dx ? Math.min(...xs) + 1 : xs[0];
      const cy = dx ? ys[0] : Math.min(...ys) + 1;
      if (!mine(cx - 2 * dx, cy - 2 * dy) || !mine(cx + 2 * dx, cy + 2 * dy)) return false;
      return [1, -1].some((s) => {
        const [nx, ny] = [cx + s * dy, cy + s * dx];
        if (at(nx, ny) !== ctx.move) return false;
        return [-1, 0, 1].every((k) => {
          const bx = cx - s * dy + k * dx;
          const by = cy - s * dx + k * dy;
          return at(bx, by) < 0 || mine(bx, by);
        });
      });
    });
    if (ok) out.push(f);
  }
  return out;
}

/** Knight offsets from one stone to the other; the opposite four give the same pairs. */
const KNIGHT = [[1, 2], [-1, 2], [2, 1], [-2, 1]];

/**
 * knights-move-cut: before the move two enemy stones stood a knight's move
 * apart in different chains, and the move fills one of the two points between
 * them. After it the two chains share no liberty, the move's own chain is not
 * caught (two or more liberties, and with two no working ladder), and one of
 * them is caught whatever it plays (caughtWithDefenderToMove 'yes'); it was
 * not caught before. No fact on a double atari (that concept covers it).
 * Mover's colour. Points: both chains; severity: the caught chain; moves: the
 * read's line.
 * @param {import('./util.js').Ctx} ctx
 */
function knightsMoveCut(ctx) {
  if (skip(ctx) || ctx.captured.length || doubleAtariChains(ctx)) return [];
  const { size, board } = ctx.before;
  const opp = 3 - ctx.color;
  const own = chain(ctx.after, ctx.move);
  if (own.liberties.length < 2 || (own.liberties.length === 2 && ladderOf(ctx.after, ctx.move).verdict !== 'no')) return [];
  const mx = ctx.move % size;
  const my = Math.floor(ctx.move / size);
  const at = (x, y) => (x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x);
  const out = [];
  const seen = new Set();
  for (const [dx, dy] of KNIGHT) {
    // Note: The two points between a and b are a + (sx, sy) and a + (dx - sx, dy - sy); the move may be either.
    const sx = Math.abs(dx) === 2 ? Math.sign(dx) : 0;
    const sy = Math.abs(dy) === 2 ? Math.sign(dy) : 0;
    const mids = [[sx, sy], [dx - sx, dy - sy]];
    for (const [ox, oy] of mids) {
      const a = at(mx - ox, my - oy);
      const b = at(mx - ox + dx, my - oy + dy);
      if (a < 0 || b < 0 || board[a] !== opp || board[b] !== opp) continue;
      const other = ox === sx && oy === sy ? mids[1] : mids[0];
      if (board[at(mx - ox + other[0], my - oy + other[1])]) continue;
      const A = chain(ctx.after, a);
      const B = chain(ctx.after, b);
      if (!A || !B || A.stones.includes(b) || A.liberties.some((l) => B.liberties.includes(l))) continue;
      const k = Math.min(...A.stones) + ':' + Math.min(...B.stones);
      if (seen.has(k)) continue;
      seen.add(k);
      for (const X of [A, B]) {
        const r = caughtWithDefenderToMove(ctx.after, X.stones[0], ctx.color);
        if (r.verdict !== 'yes' || !r.moves.length || !freeBefore(ctx, X.stones[0])) continue;
        out.push(fact(ctx.color, [...A.stones, ...B.stones], ctx.move, X.stones.length, r.moves));
        break;
      }
    }
  }
  return out;
}

export default {
  ...plans,
  ...turningPoints,
  ...shapes,
  'counter-atari': counterAtari,
  'double-atari': doubleAtari,
  sacrifice,
  'throw-in': throwIn,
  snapback,
  'shortage-of-liberties': shortageOfLiberties,
  'ladder-building': ladderBuilding,
  'throw-in-false-eye': throwInFalseEye,
  'cranes-nest': cranesNest,
  'knights-move-cut': knightsMoveCut,
};
