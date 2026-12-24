/**
 * The engine's move choice: passing and the endgame by the Japanese count, root priors from knowledge, field and opening,
 * then the tree search and the pick. Every helper comes in through `kit` (ai.js `KIT`), so this module never imports ai.js.
 */
import { searchTree } from './search.js';
import { levelBudget, moveBudget } from './time.js';
import { rootPriorsFor } from './rootwork.js';

/** Searches of a move that the app runs side by side in helper workers (pool.js) and sums, on the levels of `searchesOf`. */
export const SEARCHES = 4;

/** From this many simulations a level is searched by several helpers; below it the root step, which every helper repeats, takes most of the move. */
const SPLIT_FROM = 5000;

/**
 * The searches the app sums for a move of a level, to answer sooner; their budgets are those of time.js `helperBudget`. A direct
 * call of `chooseMove` runs one unless `opts.searches` says otherwise.
 * @param {{playouts: number}} lvl
 */
export const searchesOf = (lvl) => (lvl.playouts >= SPLIT_FROM ? SEARCHES : 1);

/**
 * The root numbers of a search, in a form that crosses a worker boundary.
 * @returns {{n: number, playouts: number, used: number, children: [number, number, number, number][]}} per child move, visits, value sum, wins
 */
export function rootStats(root, playouts, used) {
  return { n: root.N, playouts, used, children: root.children.filter((ch) => ch.N > 0).map((ch) => [ch.move, ch.N, ch.W, ch.wins]) };
}

/**
 * True when one search would rather pass: the pass was searched enough and is as good as the search's most visited move.
 * @param {[number, number, number, number][]} children the root numbers of that search, as in `rootStats`
 * @param {{move: number}[]} moves the moves that may be played
 * @param {number} PASS
 */
function prefersPass(children, moves, PASS) {
  const may = new Set(moves.map((ch) => ch.move));
  let pass = null;
  let top = null;
  for (const kid of children) {
    if (kid[0] === PASS) pass = kid;
    else if (may.has(kid[0]) && (top === null || kid[1] > top[1])) top = kid;
  }
  return pass !== null && top !== null && pass[1] >= Math.max(50, top[1] * 0.05) && pass[2] / pass[1] >= top[2] / top[1];
}

/**
 * The pick from the sum of several searches: the best mean value less `1 / sqrt(visits)`. The most visited move of a sum is the
 * one most searches lean to anyway, so a better move that only some of them find would never be played.
 * @param {{N: number, W: number}[]} moves root children with visits
 */
function bestOfSum(moves) {
  const worth = (ch) => ch.W / ch.N - 1 / Math.sqrt(ch.N);
  return moves.reduce((a, b) => (worth(b) > worth(a) ? b : a));
}

/** Adds the root numbers of another search of the same position to `root`. */
export function addRoot(root, stats) {
  const by = new Map(root.children.map((ch) => [ch.move, ch]));
  for (const [move, N, W, wins] of stats.children) {
    const ch = by.get(move);
    if (!ch) continue;
    ch.N += N;
    ch.W += W;
    ch.wins += wins;
  }
  root.N += stats.n;
}

/** A move takes part in the weak levels' draw with at least this share of the top move's visits. */
export const SAMPLE_FLOOR = 0.05;

/**
 * The weak levels' pick: a draw among the well-visited moves with chances in proportion to `visits ^ (1 / temperature)`, so a
 * low temperature stays near the most visited move and a high one spreads over its rivals.
 * @param {{N: number}[]} moves root children, most visited first
 * @param {number} temperature above 0
 * @param {number} u a random number in [0, 1)
 * @returns the drawn node
 */
export function sampleByVisits(moves, temperature, u) {
  const top = moves[0].N, list = moves.filter((ch) => ch.N >= SAMPLE_FLOOR * top);
  const w = list.map((ch) => (ch.N / top) ** (1 / temperature));
  let r = u * w.reduce((t, x) => t + x, 0);
  for (let i = 0; i < list.length; i++) {
    r -= w[i];
    if (r < 0) return list[i];
  }
  return list[list.length - 1];
}

/**
 * Picks the move for the side to play.
 * Passing is decided on the Japanese count (dead stones estimated by playouts), not on the area-scored search: the engine
 * passes when the board is settled and no point changes the count for either side, and after an opponent pass it passes when
 * it wins, else plays a move that improves the count.
 * The levels differ in the move's budget (time.js `levelBudget`), in `temperature` (a draw among the well-visited moves,
 * `sampleByVisits`) and in `resign`.
 * @param {import('../rules.js').Game} game
 * @param {object} lvl level object
 * @param {{seed?: number, gameSeed?: number, known?: Set<string>|'all', knowledge?: boolean,
 *   budget?: {unit: 'ms'|'sims', nominal: number, max: number}, account?: {moves: number, used: number},
 *   searches?: number, roots?: object[], rootOut?: boolean}} opts
 *   `seed` makes the call repeatable; `gameSeed` draws the root knowledge (default `seed ?? 0`); `known` overrides the drawn
 *   concepts (tests); `knowledge` false skips every root prior; `budget` replaces the level's; `account` is the game's moves
 *   so far and the budget they used (time.js `moveBudget`); `searches` runs that many searches one after the other and sums them (default 1); `roots` are the root numbers of
 *   searches run elsewhere (then this call only expands the root and picks); `rootOut` returns the root numbers in `root`
 *   instead of a pick
 * @param {object} kit the helpers of ai.js (`KIT`)
 * @returns {{move: number|'resign', winrate: number, value: number, playouts: number, used: number,
 *   missed: {notKnown: string[], slipped: string[]}, seen: string[], factsMs: number, covered: number,
 *   factCounts: Record<string, {known: number, slipped: number}>, stats: object, root?: object}}
 *   `winrate`: the share of playouts the move wins on the real komi, for the side to play; `value`: its stored value under
 *   the moving winning line; `used`: in the unit of the budget (simulations, or milliseconds with the root time);
 *   `missed`, `seen`, `covered`, `factCounts`, `factsMs`: what the root knowledge step read (cpu-priors.js);
 *   `stats: {sims, early, extended, rootMs, searchMs, fieldMs}`
 */
export function chooseMove(game, lvl, opts, kit) {
  const { PASS, now, plain, tryMove, japaneseMargin, readEndgame } = kit;
  const size = game.size;
  const n = size * size;
  const me = game.toPlay;
  const ctx = kit.getContext(size);
  const rng = opts.seed !== undefined ? kit.makeRng(opts.seed) : Math.random;
  const t0 = now();
  const budget = opts.budget ?? levelBudget(lvl, size);
  const unit = budget.unit;
  const clock = { unit, ...moveBudget(budget, opts.account) };
  const played = game.moves.length;
  const stats = { sims: 0, early: false, extended: false, rootMs: 0, searchMs: 0, fieldMs: 0 };
  /** Gives a plain result the engine's fields; `value` is the winrate unless the picked node's value is given. */
  const done = (r, used = unit === 'ms' ? now() - t0 : 0, value = r.winrate) => ({ ...r, value, used, stats: { ...stats, sims: r.playouts } });

  // Note: Passing is never considered while the opening is still on.
  const opening = played < n * 0.4;
  // Warning: Safety valve against endless ko fights or filling loops.
  if (played >= n * 3) return done(plain(PASS, 0.5, 0));

  const oppPassed = !!game.lastMove && game.lastMove.idx === PASS;
  const evalPlayouts = n > 200 ? 64 : n > 100 ? 96 : 128;
  const evalSeed = opts.seed ?? 7;
  let end = null;
  /** @type {Map<number, {gain: number, value: number}>} */
  const worth = new Map();
  if (!opening) {
    end = readEndgame(game, me, evalPlayouts, evalSeed);
    if (oppPassed || end.settled) {
      // Note: A second reading with another seed; the less favourable one guards against passing on noise.
      const alt = readEndgame(game, me, evalPlayouts, evalSeed + 101);
      if (alt.m0 < end.m0) end = alt;
    }
    if (oppPassed && end.m0 > 0) return done(plain(PASS, 0.95, 0));
    if (end.settled) {
      for (const p of end.points.slice(0, 16)) {
        const g1 = tryMove(game, p, me);
        if (!g1) continue;
        const m1 = japaneseMargin(g1, me, evalPlayouts, evalSeed).m;
        const g2 = oppPassed ? null : tryMove(game, p, 3 - me);
        const m2 = g2 ? japaneseMargin(g2, me, evalPlayouts, evalSeed).m : end.m0;
        if (m1 > end.m0 || m2 < end.m0) worth.set(p, { gain: m1 - end.m0, value: m1 - m2 });
      }
    }
  }
  // Note: A settled board where no point changes the count is finished; filling own territory would cost points.
  if (end && end.settled && !oppPassed && worth.size === 0) return done(plain(PASS, end.m0 > 0 ? 0.9 : 0.1, 0));

  const gameSeed = (opts.gameSeed ?? opts.seed ?? 0) >>> 0;
  // Note: The root knowledge is the top level's on every level; only the weight of the priors follows the level's budget.
  const know = { ...kit.MASTER, playouts: lvl.playouts, time: lvl.time };
  // Note: The root step draws no random numbers, so the search below replays with or without it.
  const plan = opts.knowledge === false ? null : kit.planMove(game, know, {
    gameSeed, known: opts.known, ranked: kit.rankedMoves(ctx, game), t0, budget: unit === 'ms' ? clock.nominal : 1e9,
  });
  let rootPriors;
  if (plan) {
    const start = now();
    rootPriors = rootPriorsFor(kit, game, know, plan.priors, gameSeed);
    stats.fieldMs = now() - start;
  }
  ctx.rng = rng;
  ctx.komi = game.komi;
  stats.rootMs = now() - t0;
  // Note: With `opts.roots` the searches ran elsewhere, so this call only expands the root.
  const run = { sims: opts.roots ? 0 : unit === 'sims' ? clock.max : lvl.playouts, time: clock, allowPass: !opening, rootPriors };
  const found = searchTree(game, ctx, kit, run);
  const { root } = found;
  let { playouts } = found;
  // Note: The root of each search on its own, for the pass rule below.
  const parts = opts.roots ? opts.roots.map((x) => x.children) : [rootStats(root, playouts, 0).children];
  // Note: Each further search has the full budget and its own random source, and the root's numbers are summed.
  for (let k = 1; k < (opts.roots ? 1 : opts.searches ?? 1); k++) {
    ctx.rng = kit.makeRng((((opts.seed ?? 0) + 1) * 7919 + k * 104729) >>> 0);
    const more = searchTree(game, ctx, kit, run);
    const extra = rootStats(more.root, more.playouts, 0);
    addRoot(root, extra);
    parts.push(extra.children);
    playouts += more.playouts;
  }
  let usedElsewhere = 0;
  if (opts.roots) {
    for (const r of opts.roots) {
      addRoot(root, r);
      playouts += r.playouts;
      usedElsewhere = Math.max(usedElsewhere, r.used);
    }
  }
  // Note: The root time counts against an ms budget; a sims budget counts simulations only.
  const used = opts.roots ? usedElsewhere : unit === 'sims' ? found.playouts : stats.rootMs + found.searchMs;
  if (opts.rootOut) return done({ ...plain(PASS, 0.5, playouts), root: rootStats(root, playouts, used) }, used);
  stats.searchMs = found.searchMs;
  stats.early = found.early;
  stats.extended = found.extended;
  const passNode = root.children.find((ch) => ch.move === PASS);
  // Note: Self-atari of a chain of 2+ stones (e.g. a seki liberty) is never a candidate unless it captures.
  const moves = root.children
    .filter((ch) => ch.move !== PASS && ch.N > 0 && tryMove(game, ch.move, me))
    .sort((a, b) => b.N - a.N);
  if (moves.length === 0) return done(plain(PASS, passNode && passNode.N ? passNode.wins / passNode.N : 0.5, playouts), used);

  const top = moves[0];
  const topWin = top.wins / top.N;
  if (lvl.resign && played >= n / 3 && playouts >= 200 && topWin < 0.05) return done(plain('resign', topWin, playouts), used);

  if (oppPassed && end && !opening) {
    // Note: The opponent passed and this side is behind: passing ends a lost game, so look for a move that gains.
    for (const ch of moves.slice(0, 5)) {
      if (worth.has(ch.move)) continue;
      const g1 = tryMove(game, ch.move, me);
      const m1 = japaneseMargin(g1, me, evalPlayouts, evalSeed).m;
      if (m1 > end.m0) worth.set(ch.move, { gain: m1 - end.m0, value: m1 - end.m0 });
    }
    let best = -1;
    let bestGain = 0;
    for (const [p, w] of worth) if (w.gain > bestGain) { bestGain = w.gain; best = p; }
    if (best >= 0) {
      const ch = moves.find((c) => c.move === best);
      return done(plain(best, ch ? ch.wins / ch.N : 0.5, playouts), used);
    }
    if (end.settled) return done(plain(PASS, 0.05, playouts), used);
  }

  let pick = parts.length > 1 ? bestOfSum(moves) : top;
  if (lvl.temperature > 0 && moves.length > 1) pick = sampleByVisits(moves, lvl.temperature, rng());
  if (end && end.settled && worth.size > 0 && !worth.has(pick.move)) {
    // Note: In a settled position the search cannot tell an own-territory fill from a real endgame move.
    let best = -1;
    let bestValue = -Infinity;
    for (const [p, w] of worth) if (w.value > bestValue) { bestValue = w.value; best = p; }
    const ch = moves.find((c) => c.move === best);
    return done(plain(best, ch ? ch.wins / ch.N : topWin, playouts), used);
  }
  // Note: An unsettled board only passes when most of the searches would: where they favour different moves, the sum of their numbers makes the top move look worse than it is.
  if (!opening && !oppPassed && passNode && 2 * parts.filter((kids) => prefersPass(kids, moves, PASS)).length > parts.length) {
    return done(plain(PASS, passNode.wins / passNode.N, playouts), used);
  }
  const base = plan ? {
    move: pick.move, winrate: pick.wins / pick.N, playouts,
    missed: kit.missedFor(plan, pick.move, me), seen: plan.seen, factsMs: plan.factsMs, covered: plan.covered,
    factCounts: plan.factCounts ?? {},
  } : plain(pick.move, pick.wins / pick.N, playouts);
  return done(base, used, pick.W / pick.N);
}
