/**
 * Detectors for the liberties-capture concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every fact has the move as `key` and the mover's colour, except one: `ladder`
 * on a move that runs out of a working ladder gives the chaser's colour.
 */
import { readRace } from '../reading.js';
import { after as after1 } from '../position.js';
import {
  skip, fact, memo, neighbours, around, chain, chainsTouching, chainsOf, touches, onLadderPath,
  ladderAfterAtari, caughtWithDefenderToMove, ladderOf, ladderLine,
} from './util.js';

/** Most liberties a chain may have for the race detectors to call readRace. */
const RACE_MAX_LIBS = 8;

/**
 * The position before the move without its ko ban. Reads of `before` with the
 * opponent to move, or as if a move were played elsewhere first, must not keep
 * a ban that only binds the mover (net-better-than-atari reads with the mover
 * to move and keeps it). Same object when there is no ko, so the
 * ladder cache of `ladderOf` still applies.
 * @param {import('./util.js').Ctx} ctx
 */
const beforeNoKo = (ctx) => (ctx.before.ko === -1 ? ctx.before
  : memo(ctx, 'liberties-capture:beforeNoKo', () => ({ ...ctx.before, ko: -1 })));

/**
 * Own chains in atari before the move that the move extends, and the joined
 * chain after it; null when the move saves nothing.
 * @param {import('./util.js').Ctx} ctx
 * @returns {{saved: import('./util.js').Chain[], joined: import('./util.js').Chain}|null}
 */
function extension(ctx) {
  return memo(ctx, 'liberties-capture:extension', () => {
    const saved = chainsTouching(ctx.before, ctx.move, ctx.color).filter((c) => c.liberties.length === 1);
    return saved.length ? { saved, joined: chain(ctx.after, ctx.move) } : null;
  });
}

/**
 * True when the move extends out of atari into a chain of two liberties that a
 * ladder may catch (ladderOf not 'no').
 * @param {import('./util.js').Ctx} ctx
 */
const intoLadder = (ctx) => {
  const x = extension(ctx);
  return !!x && x.joined.liberties.length === 2 && ladderOf(ctx.after, ctx.move).verdict !== 'no';
};

/**
 * capture: the move removed enemy stones. Points: the captured stones.
 * @param {import('./util.js').Ctx} ctx
 */
function capture(ctx) {
  if (skip(ctx) || !ctx.captured.length) return [];
  return [fact(ctx.color, ctx.captured, ctx.move, ctx.captured.length)];
}

/**
 * atari: an enemy chain touching the move has one liberty left. One fact per
 * chain; points: its stones; moves: the capturing point.
 * @param {import('./util.js').Ctx} ctx
 */
function atari(ctx) {
  if (skip(ctx)) return [];
  return chainsTouching(ctx.after, ctx.move, 3 - ctx.color)
    .filter((c) => c.liberties.length === 1)
    .map((c) => fact(ctx.color, c.stones, ctx.move, c.stones.length, [c.liberties[0]]));
}

/**
 * self-atari: the move captures nothing and its chain has one liberty left.
 * A snapback sacrifice counts too (the tesuji detector rewards that one).
 * Points: the chain; moves: the opponent's capturing point.
 * @param {import('./util.js').Ctx} ctx
 */
function selfAtari(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const c = chain(ctx.after, ctx.move);
  if (c.liberties.length !== 1) return [];
  return [fact(ctx.color, c.stones, ctx.move, c.stones.length, [c.liberties[0]])];
}

/**
 * extend: own stones were in atari, the move played their last liberty without
 * capturing, and the joined chain has two or more liberties. No fact when it has
 * exactly two and a ladder may catch it (ladderOf not 'no'): that is running
 * out of a ladder, see `ladder`. Mover's colour.
 * Points: the chain after the move; severity: the stones that were in atari.
 * @param {import('./util.js').Ctx} ctx
 */
function extend(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const x = extension(ctx);
  if (!x || x.joined.liberties.length < 2 || intoLadder(ctx)) return [];
  return [fact(ctx.color, x.joined.stones, ctx.move, x.saved.reduce((n, s) => n + s.stones.length, 0))];
}

/**
 * ladder, two cases:
 * 1. Mover's colour (the chaser): the move puts an enemy chain in atari, the
 *    chain gets exactly two liberties by extending, and every reply loses it by
 *    ladder. Points: the chased stones; moves: the extension, then the ladder
 *    line to the capture.
 * 2. Opponent's colour (the move hands the ladder to the chaser): the move
 *    extends own stones out of atari into a chain of exactly two liberties that
 *    a ladder catches (readLadder 'yes'). Points: the joined chain; moves: the
 *    chaser's ladder line, starting with the next atari.
 * @param {import('./util.js').Ctx} ctx
 */
function ladder(ctx) {
  if (skip(ctx)) return [];
  const out = [];
  const opp = 3 - ctx.color;
  if (intoLadder(ctx) && ladderOf(ctx.after, ctx.move).verdict === 'yes') {
    const { joined } = extension(ctx);
    out.push(fact(opp, joined.stones, ctx.move, joined.stones.length, ladderLine(ctx.after, ctx.move, opp)));
  }
  for (const c of chainsTouching(ctx.after, ctx.move, opp)) {
    if (c.liberties.length !== 1) continue;
    const before = chain(ctx.before, c.stones[0]);
    if (!before || before.liberties.length !== 2) continue;
    const ext = after1(ctx.after, c.liberties[0], opp);
    if (!ext || chain(ext, c.stones[0]).liberties.length !== 2) continue;
    const r = ladderAfterAtari(ctx.after, c.stones[0], ctx.color);
    if (r.verdict === 'yes') out.push(fact(ctx.color, c.stones, ctx.move, c.stones.length, r.moves));
  }
  return out;
}

/**
 * Enemy chains the move nets: within reach of the move (touching it or one of
 * their liberties), two liberties after the move, and caught after it whatever
 * they answer. A chain already caught before the move (its owner to move, no
 * ko ban) is left out; that read only drops a fact.
 * @param {import('./util.js').Ctx} ctx
 * @returns {{c: import('./util.js').Chain, moves: number[]}[]} moves: the
 *   longest refuted reply, then the mover's answer and the line to the capture
 */
function netted(ctx) {
  return memo(ctx, 'liberties-capture:netted', () => {
    const opp = 3 - ctx.color;
    const out = [];
    const near = around(ctx.after, [ctx.move], 2).filter((p) => ctx.after.board[p] === opp);
    for (const c of chainsTouching(ctx.after, near, opp)) {
      if (c.liberties.length !== 2) continue;
      if (!touches(ctx.after, c, ctx.move) && !c.liberties.some((l) => neighbours(ctx.after, l).includes(ctx.move))) continue;
      const now = caughtWithDefenderToMove(ctx.after, c.stones[0], ctx.color);
      if (now.verdict !== 'yes') continue;
      const loose = { ...ctx.before, toPlay: opp, ko: -1 };
      if (caughtWithDefenderToMove(loose, c.stones[0], ctx.color).verdict !== 'no') continue;
      out.push({ c, moves: now.moves });
    }
    return out;
  });
}

/**
 * net: the move leaves an enemy chain two liberties, yet it cannot escape;
 * it was not already caught before the move. Mover's colour.
 * Points: the netted stones; moves: see `netted`.
 * @param {import('./util.js').Ctx} ctx
 */
function net(ctx) {
  if (skip(ctx)) return [];
  return netted(ctx).map(({ c, moves }) => fact(ctx.color, c.stones, ctx.move, c.stones.length, moves));
}

/**
 * net-better-than-atari: the move is a net (as above) on a chain that a ladder
 * would also have caught, so the mover chose the net over the chasing atari.
 * The ladder is read on `ctx.before` with its ko ban, since the mover is to
 * move there. Mover's colour. Moves: the net's line, as in `net`.
 * @param {import('./util.js').Ctx} ctx
 */
function netBetterThanAtari(ctx) {
  if (skip(ctx)) return [];
  const out = [];
  for (const { c, moves } of netted(ctx)) {
    if (ladderOf(ctx.before, c.stones[0]).verdict === 'yes') out.push(fact(ctx.color, c.stones, ctx.move, c.stones.length, moves));
  }
  return out;
}

/**
 * Chains of `color` with exactly two liberties whose ladder path the move may
 * lie on, and that the move neither touches nor fills a liberty of.
 */
function ladderCandidates(ctx, pos, color) {
  return chainsOf(pos, color, (c) => c.liberties.length === 2 && !c.liberties.includes(ctx.move)
    && !touches(pos, c, ctx.move) && onLadderPath(pos, c, ctx.move));
}

/** True when b is a or one of the eight points around it. */
const near = (size, a, b) => Math.abs((a % size) - (b % size)) <= 1
  && Math.abs(Math.floor(a / size) - Math.floor(b / size)) <= 1;

/**
 * True when a ladder line is a real chase whose path the move lies on: the
 * defender's first extension is legal (else the atari simply captures, as with
 * a stone whose only extension is self-capture), and the move is on a point of
 * the line or one of the eight points around one.
 * @param {import('./util.js').Ctx} ctx
 * @param {number[]} line ladderLine result
 */
const chaseThrough = (ctx, line) => line.length >= 3
  && line.some((p) => near(ctx.before.size, p, ctx.move));

/**
 * ladder-breaker: an own chain with two liberties was caught by a ladder before
 * the move and is not after it, with the same two liberties. The ladder before
 * must be a real chase (the first extension is legal) and the move must stand
 * on or around its line. Mover's colour.
 * Points: the move and the chain; severity: the chain's stones; moves: the
 * ladder line the move breaks, as it ran before the move (the opponent's atari
 * first).
 * @param {import('./util.js').Ctx} ctx
 */
function ladderBreaker(ctx) {
  if (skip(ctx)) return [];
  const out = [];
  const before = beforeNoKo(ctx);
  for (const c of ladderCandidates(ctx, ctx.before, ctx.color)) {
    const now = chain(ctx.after, c.stones[0]);
    if (now.liberties.length !== 2 || now.stones.length !== c.stones.length) continue;
    if (ladderOf(ctx.after, c.stones[0]).verdict !== 'no') continue;
    if (ladderOf(before, c.stones[0]).verdict !== 'yes') continue;
    const line = ladderLine(before, c.stones[0], 3 - ctx.color);
    if (!chaseThrough(ctx, line)) continue;
    out.push(fact(ctx.color, [ctx.move, ...c.stones], ctx.move, c.stones.length, line));
  }
  return out;
}

/**
 * ladder-block (ladder-making stone): an enemy chain with two liberties was not
 * caught by a ladder before the move and is after it, by a real chase whose
 * line passes on or around the move (see chaseThrough). The stones must still
 * be able to run with their owner to move: when they are caught whatever they
 * play, the move is a net, not a ladder block. Mover's colour. No fact
 * when the mover's own chain through the move is caught (one liberty, or a
 * working ladder): the opponent captures first, so the new ladder is no threat.
 * Points: the move and the chain; moves: the ladder line, first atari first.
 * @param {import('./util.js').Ctx} ctx
 */
function ladderBlock(ctx) {
  if (skip(ctx) || ownChainCaught(ctx)) return [];
  const out = [];
  for (const c of ladderCandidates(ctx, ctx.before, 3 - ctx.color)) {
    const now = chain(ctx.after, c.stones[0]);
    if (!now || now.liberties.length !== 2) continue;
    const r = ladderOf(ctx.after, c.stones[0]);
    if (r.verdict !== 'yes' || ladderOf(beforeNoKo(ctx), c.stones[0]).verdict !== 'no') continue;
    const line = ladderLine(ctx.after, c.stones[0], ctx.color);
    if (!chaseThrough(ctx, line)) continue;
    if (caughtWithDefenderToMove(ctx.after, c.stones[0], ctx.color).verdict === 'yes') continue;
    out.push(fact(ctx.color, [ctx.move, ...c.stones], ctx.move, c.stones.length, line));
  }
  return out;
}

/**
 * True when the mover's chain through the move has one liberty, or two and a
 * working ladder (ladderOf 'yes', the opponent to move).
 * @param {import('./util.js').Ctx} ctx
 */
function ownChainCaught(ctx) {
  const own = chain(ctx.after, ctx.move);
  if (own.liberties.length === 1) return true;
  return own.liberties.length === 2 && ladderOf(ctx.after, ctx.move).verdict === 'yes';
}

/**
 * The mover's next fill in the race against `e`: a liberty of `e` that `o` does
 * not share, else the shared one.
 */
const nextFill = (e, o) => e.liberties.find((l) => !o.liberties.includes(l)) ?? e.liberties[0];

/** Racing pairs: enemy chains touching the move and own chains touching them, both short of liberties. */
function racePairs(ctx) {
  return memo(ctx, 'liberties-capture:racePairs', () => {
    const out = [];
    for (const e of chainsTouching(ctx.after, ctx.move, 3 - ctx.color)) {
      if (e.liberties.length > RACE_MAX_LIBS) continue;
      for (const o of chainsTouching(ctx.after, e.stones, ctx.color)) {
        if (o.liberties.length <= RACE_MAX_LIBS) out.push({ e, o });
      }
    }
    return out;
  });
}

/**
 * capturing-race (the winning move): the move fills a liberty of an enemy chain
 * in a race with an own chain; before it the opponent, moving first, won that
 * race (readRace 'yes', no ko ban); after it the mover wins with the opponent
 * to move. Mover's colour. Points: both chains; severity: the stones of both;
 * moves: the mover's next fill.
 * @param {import('./util.js').Ctx} ctx
 */
function capturingRace(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const opp = 3 - ctx.color;
  const out = [];
  for (const { e, o } of racePairs(ctx)) {
    const old = o.stones.find((s) => s !== ctx.move);
    if (old === undefined) continue;
    const now = readRace(ctx.after, o.stones[0], e.stones[0]);
    if (now.verdict !== 'yes' || now.winner !== ctx.color) continue;
    const was = readRace({ ...ctx.before, toPlay: opp, ko: -1 }, old, e.stones[0]);
    if (was.verdict !== 'yes' || was.winner !== opp) continue;
    out.push(fact(ctx.color, [...o.stones, ...e.stones], ctx.move, o.stones.length + e.stones.length, [nextFill(e, o)]));
  }
  return out;
}

/**
 * fill-outside-liberties-first (the good side): in a race between an own chain
 * and an enemy chain that share a liberty, the move fills an enemy liberty that
 * is not shared, and the mover wins the race with the opponent to move.
 * Mover's colour. Points: both chains; key: the move; moves: the next fill.
 * @param {import('./util.js').Ctx} ctx
 */
function fillOutsideLibertiesFirst(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const out = [];
  for (const { e, o } of racePairs(ctx)) {
    if (o.stones.includes(ctx.move)) continue;
    if (!o.liberties.some((l) => e.liberties.includes(l))) continue;
    const now = readRace(ctx.after, o.stones[0], e.stones[0]);
    if (now.verdict === 'yes' && now.winner === ctx.color) {
      out.push(fact(ctx.color, [...o.stones, ...e.stones], ctx.move, o.stones.length + e.stones.length, [nextFill(e, o)]));
    }
  }
  return out;
}

/**
 * cutting-stones: the move captured stones that kept own chains apart: two own
 * chains touch the captured stones and, before the move, share no empty point
 * other than the move (no second link such as the other point of a diagonal).
 * Mover's colour. Points: the captured stones; severity: their number.
 * @param {import('./util.js').Ctx} ctx
 */
function cuttingStones(ctx) {
  if (skip(ctx) || !ctx.captured.length) return [];
  const own = chainsTouching(ctx.before, ctx.captured, ctx.color);
  const linked = (a, b) => a.liberties.some((l) => l !== ctx.move && b.liberties.includes(l));
  const cut = own.some((a, i) => own.slice(i + 1).some((b) => !linked(a, b)));
  return cut ? [fact(ctx.color, ctx.captured, ctx.move, ctx.captured.length)] : [];
}

/**
 * pon-nuki: the move captured a single stone away from the edge and the four
 * points around it are own stones. Points: the four stones and the empty centre.
 * @param {import('./util.js').Ctx} ctx
 */
function ponNuki(ctx) {
  if (skip(ctx) || ctx.captured.length !== 1) return [];
  const c = ctx.captured[0];
  const ring = neighbours(ctx.after, c);
  if (ring.length !== 4 || ring.some((q) => ctx.after.board[q] !== ctx.color)) return [];
  return [fact(ctx.color, [...ring, c], ctx.move, 1)];
}

export default {
  capture,
  atari,
  'self-atari': selfAtari,
  extend,
  ladder,
  net,
  'net-better-than-atari': netBetterThanAtari,
  'ladder-breaker': ladderBreaker,
  'ladder-block': ladderBlock,
  'capturing-race': capturingRace,
  'fill-outside-liberties-first': fillOutsideLibertiesFirst,
  'cutting-stones': cuttingStones,
  'pon-nuki': ponNuki,
};
