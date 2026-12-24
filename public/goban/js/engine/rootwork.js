/**
 * The root priors of a move: the knowledge step's priors, then the territory field's and the opening's, merged in that order.
 * Pure module: no clock, no state.
 */
import { PRIOR_VISITS, PRIOR_CAP, priorScale } from '../cpu-priors.js';
import { fieldPriors } from './field.js';
import { openingPriors } from './opening.js';

/** @typedef {Map<number, [number, number]>} Priors move to [value in [0, 1], virtual visits] */

/**
 * Merges two prior maps: visits add, values average weighted by visits, visits are capped. The inputs stay unchanged.
 * @param {Priors} base
 * @param {Priors} extra
 * @param {number} cap most visits of a merged entry
 * @returns {Priors}
 */
export function mergePriors(base, extra, cap) {
  const out = new Map();
  for (const [m, [v, w]] of base) out.set(m, [v, Math.min(w, cap)]);
  for (const [m, [v2, w2]] of extra) {
    const was = base.get(m);
    if (!was) { out.set(m, [v2, Math.min(w2, cap)]); continue; }
    const [v1, w1] = was;
    out.set(m, [(v1 * w1 + v2 * w2) / (w1 + w2), Math.min(w1 + w2, cap)]);
  }
  return out;
}

/**
 * The visits of one prior unit for a level: `PRIOR_VISITS` times the level's prior scale (cpu-priors.js `priorScale`).
 * @param {object} lvl level object
 * @param {number} size board size
 * @returns {number}
 */
export const priorUnit = (lvl, size) => PRIOR_VISITS * priorScale(lvl, size);

/**
 * Most visits a merged prior entry may hold: `PRIOR_CAP` times the level's prior scale.
 * @param {object} lvl level object
 * @param {number} size board size
 * @returns {number}
 */
export const rootCap = (lvl, size) => PRIOR_CAP * priorScale(lvl, size);

/**
 * The root priors of a position.
 * @param {object} kit the helpers of ai.js; the field's stone weights come from its playouts
 * @param {import('../rules.js').Game} game
 * @param {object} lvl the level whose budget sizes the priors
 * @param {Priors} plan the knowledge step's priors
 * @param {number} gameSeed
 * @returns {Priors}
 */
export function rootPriorsFor(kit, game, lvl, plan, gameSeed) {
  const unit = priorUnit(lvl, game.size);
  const cap = rootCap(lvl, game.size);
  // Note: The seed depends on the game and the ply only, so the same position gives the same field.
  const field = fieldPriors(kit, game, unit, (gameSeed * 977 + game.moves.length) >>> 0);
  return mergePriors(mergePriors(plan, field, cap), openingPriors(game, unit), cap);
}
