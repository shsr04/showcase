/**
 * Detector registry: detector id to function. Each catalogue entry names its
 * detector as `detector: {id, params}`; the function lives in the module of the
 * entry's category, `detectors/<category>.js`, and ids are unique across all
 * modules. Pure module, no DOM access.
 *
 * Contract of a detector `(ctx, params) => Omit<Fact, 'concept'>[]`:
 * - It answers one question about the move just played: "did this move make
 *   concept X true on the board?" Zero facts means no, or not provable.
 * - `ctx = {before, after, move, color, captured, ownership?}` (see makeCtx):
 *   `before`/`after` are Positions, `move` the point `color` just played,
 *   `captured` the enemy stones it removed. `after` is null for an illegal move.
 *   Detectors never mutate `ctx`, `ctx.before` or `ctx.after` (the ladder cache
 *   relies on it). `params` is plain JSON from the catalogue entry.
 * - A pass, an illegal move and the first move on an empty board give no facts
 *   (except corners-first, direct call only; factsForMove still silences it)
 *   and never throw; start every detector with `if (skip(ctx)) return [];`.
 * - `color`: the side the concept's `effect` judges. `color === ctx.color`: the
 *   move applied the concept (a `bonus` concept is good for the mover, a
 *   `penalty` concept is the mover's mistake). `color === 3 - ctx.color`: the
 *   move handed the concept to the opponent; only for `bonus` concepts that now
 *   work for the opponent because of this move (running out of a working ladder
 *   gives a `ladder` fact of the chaser's colour), and read as bad for the
 *   mover. Never set `color` to the owner of the stones in `points` for that
 *   reason alone. Each detector's JSDoc states which colours it emits.
 * - `points` the stones or points that show the fact; `key` the single most
 *   important point (usually the move); `severity` the number of stones at
 *   stake, 0 for pure shape.
 * - `moves`: the follow-up line the concept implies, first move first (capture
 *   point, ladder extension and the chase, net escape and the answering atari,
 *   next race fill). Every fact that rests on a reader (reading.js, status.js,
 *   ladderOf, ladderAfterAtari, caughtWithDefenderToMove) carries at least one
 *   move; pure shape and board-event facts may leave it out. Never an
 *   alternative the mover did not play.
 * - Only verified claims: the claim a fact makes needs a reader 'yes'; an
 *   `unsure` eye or an `unknown` status gives no fact. Only readLadder's 'no'
 *   (and ladderOf's) is a proof as well (for
 *   claims about that ladder); any other 'no' only drops a fact.
 * - Speed: look at the neighbourhood of the move; call readers only after a
 *   cheap precondition holds. Detectors share work through
 *   `memo(ctx, '<category>:<name>', fn)`.
 * - Pattern detectors keep their shape in the catalogue,
 *   `detector: {id, params: {rows}}`, and are `(ctx, params) => shapeFact(ctx, params)`.
 * The catalogue entry's `effect` says what a fact means for the side `color`:
 * prior 'bonus' | 'penalty' | 'forced', weight in (0, 1], and playout true only
 * for pure local liberty checks and pattern detectors of at most 3x3 with '*'
 * in the centre and no other condition (no reader, no status code).
 */
import libertiesCapture from './detectors/liberties-capture.js';
import connection from './detectors/connection.js';
import shapeGood from './detectors/shape-good.js';
import shapeBad from './detectors/shape-bad.js';
import eyesLifeDeath from './detectors/eyes-life-death.js';
import tesuji from './detectors/tesuji.js';
import openingDirection from './detectors/opening-direction.js';
import endgame from './detectors/endgame.js';
import rules from './detectors/rules.js';

export { makeCtx } from './detectors/util.js';

/**
 * Detector modules by category, in catalogue order.
 * @type {Readonly<Record<string, Record<string, Function>>>}
 */
export const DETECTOR_MODULES = Object.freeze({
  'liberties-capture': libertiesCapture,
  connection,
  'shape-good': shapeGood,
  'shape-bad': shapeBad,
  'eyes-life-death': eyesLifeDeath,
  tesuji,
  'opening-direction': openingDirection,
  endgame,
  rules,
});

/**
 * Merges per-category modules into one registry.
 * @param {Record<string, Record<string, Function>>} modules category to (id to function)
 * @returns {Record<string, Function>}
 * @throws {Error} on a duplicate id or a value that is not a function
 */
export function mergeDetectors(modules) {
  const out = {};
  const from = {};
  for (const [cat, mod] of Object.entries(modules)) {
    for (const [id, fn] of Object.entries(mod)) {
      if (typeof fn !== 'function') throw new Error(`detector ${id} in ${cat} is not a function`);
      if (id in out) throw new Error(`duplicate detector id ${id} in ${from[id]} and ${cat}`);
      out[id] = fn;
      from[id] = cat;
    }
  }
  return out;
}

/**
 * Every detector, id to function `(ctx, params) => Omit<Fact, 'concept'>[]`.
 * @type {Readonly<Record<string, (ctx: import('./detectors/util.js').Ctx, params: object) => import('./detectors/util.js').RawFact[]>>}
 */
export const DETECTORS = Object.freeze(mergeDetectors(DETECTOR_MODULES));
