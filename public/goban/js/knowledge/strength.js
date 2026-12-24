/**
 * How strong each chain is and whom each point leans to, as the fast judgement sees a position.
 * Shared by the detectors of strength, influence and framework concepts. An estimate, never a
 * proof: detectors use it for "stronger", "weaker" and "open area", not for "alive" or "dead".
 * Pure module, no DOM access.
 */
import { createQuick, QUICK } from './quick.js';
import { JUDGE, STRENGTH } from './judgement.js';

/** The map's constants, apart from the search's: tuning the CPU must not change what the tutor says. */
export const VIEW = Object.freeze({ ...QUICK, pass: 0.3, gain: 1.1, thin: 0.15, tempo: 0.12, tempoMax: 4, race: 0, height: JUDGE.height });

const engines = new Map();
/** @type {WeakMap<object, {1?: Strength, 2?: Strength}>} */
const cache = new WeakMap();

/**
 * @typedef {{own: Float64Array, life: (p: number) => number, score: number}} Strength
 * `own[p]`: -1 White to 1 Black. `life(p)`: chance from 0 to 1 that the stone on `p` lives.
 * `score`: Black's points minus White's without komi and prisoners, the tempo included.
 */

/**
 * @param {import('./position.js').Position} pos
 * @param {1|2} toMove whose turn to assume
 * @returns {Strength}
 */
export function strengthOf(pos, toMove) {
  let views = cache.get(pos);
  if (!views) cache.set(pos, (views = {}));
  if (views[toMove]) return views[toMove];
  let quick = engines.get(pos.size);
  if (!quick) engines.set(pos.size, (quick = createQuick(pos.size, VIEW, STRENGTH)));
  quick.evaluate(pos.board, toMove, 0);
  const own = quick.own.slice();
  return (views[toMove] = { own, life: (p) => (pos.board[p] ? ((pos.board[p] === 1 ? own[p] : -own[p]) + 1) / 2 : 0), score: quick.score() });
}
