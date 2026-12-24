/**
 * Slip share of the root knowledge step, shared by the speed bench and the core tests.
 * Note: `ranked` is every legal point, not the 24 real candidates, as the retired unit test did.
 */
import { planMove } from '../public/goban/js/cpu-priors.js';

/**
 * Share of facts that slip with every concept known.
 * @param {object} level
 * @param {import('../public/goban/js/rules.js').Game[]} games
 * @param {number[]} seeds game seeds
 * @returns {{slipped: number, facts: number, share: number}}
 */
export function slipShare(level, games, seeds = [1, 2, 3]) {
  let slipped = 0;
  let facts = 0;
  for (const game of games) {
    const ranked = [];
    for (let p = 0; p < game.size * game.size; p++) if (game.isLegal(p)) ranked.push(p);
    for (const gameSeed of seeds) {
      const plan = planMove(game, level, { gameSeed, ranked, known: 'all' });
      slipped += plan.missedFacts.slipped.length;
      facts += [...plan.facts.values()].flat().length;
    }
  }
  return { slipped, facts, share: facts ? slipped / facts : 0 };
}
