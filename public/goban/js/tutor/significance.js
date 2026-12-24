/**
 * Significance of a tutor comment: impact (board points at stake, squashed
 * to 0..1) times surprise (how unlikely the player knows the concept).
 * Pure module, no DOM access.
 */
import { BLACK } from '../rules.js';
import { ratingOfRank } from '../rank.js';
import { p } from '../knowledge/proficiency.js';

/** Note: placeholder until recalibration sets it (spec 5.2); players above it get no engine-based impact. */
export const TRUST_CUTOFF = ratingOfRank('11k');

export const WEIGHTS = Object.freeze({
  wrPoints: Object.freeze({ 9: 15, 13: 25, 19: 40 }), // board points worth one full win-rate swing
  half: Object.freeze({ 9: 4, 13: 6, 19: 8 }),        // points at which impact is 0.5
  threshold: 0.25,   // significance needed to speak
  large: 0.6,        // impact a whole-board fact needs above the cut-off
  stableRatio: 0.5,  // second swing: same sign, at least half the first
  missFloor: 0.5,    // lowest surprise for a proven miss at 20k and below, falling to 0 at 12k
  praiseLoss: 0.03,  // no praise when the search saw the move lose more win chance than this
  eventFloor: 0.5,   // lowest surprise for a status change of the player's group
  learningP: 0.8,    // p below this: the player is still learning the concept
  repeatDamp: 0.5,   // factor per earlier comment on the same concept in this game
  praisePoints: Object.freeze({9: 1, 13: 1.5, 19: 2}),
  missPoints: Object.freeze({9: 1.5, 13: 2.5, 19: 4}),
  praiseDrop: 0.05,  // no praise when the mover's win rate fell by more
  bestMove: 0.45,    // least impact of praise for the move the search likes best
  missDrop: 0.1,     // an ignored urgent threat needs at least this drop (trusted only)
  decidedWr: 0.1,    // the player's win rate below this, or above 1 minus it, over the last plies: the game is decided
  decidedDamp: 0.5,  // factor on a comment in a decided game, except a capture or kill at the size floor
});

/** @typedef {{source: 'move'|'event'|'threat'|'chance', tone: 'praise'|'miss'|'event',
 *   conceptId: string|null, template: string, points: number[], key: number,
 *   impact: number, surprise: number, sig: number, wholeBoard: boolean}} Candidate */

/** @typedef {{winrate: number, ownership: ArrayLike<number>}} Analysis */

/**
 * @param {{category: string}} concept
 * @returns {boolean} true for capture and life-and-death concepts
 */
export const isTactical = (concept) =>
  concept.category === 'liberties-capture' || concept.category === 'eyes-life-death';

/**
 * @param {{category: string}} concept
 * @returns {boolean} true for opening, direction and endgame concepts
 */
export const isWholeBoard = (concept) =>
  concept.category === 'opening-direction' || concept.category === 'endgame';

/**
 * Whether a fact of this concept is good or bad for the fact's colour.
 * @param {{category: string, effect?: {prior: string}|null}} concept
 * @returns {'good'|'bad'}
 */
export const polarity = (concept) =>
  (concept.effect?.prior === 'penalty' || concept.category === 'shape-bad' ? 'bad' : 'good');

/**
 * Engine swings in the mover's view.
 * @param {{before: Analysis|null, after: Analysis|null, mover: 1|2, points: number[]}} o
 * @returns {{wr: number|null, own: number|null}} `own` in board points
 */
export function swings({ before, after, mover, points }) {
  if (!before || !after) return { wr: null, own: null };
  const s = mover === BLACK ? 1 : -1;
  let own = 0;
  for (const q of points) own += (after.ownership[q] - before.ownership[q]) / 2;
  const scores = Number.isFinite(before.swapped?.score) && Number.isFinite(after.score)
    ? {pts: s * (after.score - before.swapped.score), alternate: s * (after.swapped.score - before.score)} : {};
  return { ...scores, wr: s * (after.winrate - before.winrate), own: s * own };
}

/**
 * Win chance a move lost against the search's first choice, 0 when unknown. The searches before
 * and after the move must both see it, since each alone is off by a few percent.
 * @param {{before: Analysis|null, after: Analysis|null, move: number}} o
 * @returns {number}
 */
export function moveLoss({ before, after, move }) {
  const top = before?.best?.[0];
  const reply = after?.best?.[0];
  if (!top || !reply) return 0;
  const played = before.best.find((m) => m.move === move);
  const later = top.value - (1 - reply.value);
  return Math.max(0, played ? Math.min(top.value - played.value, later) : later);
}

/**
 * Board points a tactical fact puts at stake: a stone counts as prisoner and as territory.
 * @param {{severity: number}} fact
 * @param {{category: string}} concept
 * @returns {number}
 */
export const tacticalPoints = (fact, concept) => (isTactical(concept) ? 2 * fact.severity : 0);

/**
 * @param {{tactical: number, wr: number|null, own: number|null, size: number, trusted: boolean}} o
 * @returns {{points: number, impact: number}} impact in [0, 1)
 */
export function impactOf({ tactical, pts, wr, own, size, trusted }) {
  const engine = trusted ? Math.max(pts != null ? Math.abs(pts) : Math.abs(wr ?? 0) * WEIGHTS.wrPoints[size], Math.abs(own ?? 0)) : 0;
  const points = Math.max(tactical, engine);
  return { points, impact: points / (points + WEIGHTS.half[size]) };
}

/**
 * @param {{proficiency: {learn: string, master: string}}} concept
 * @param {number} rating
 * @returns {number} 1 - p(concept, rating)
 */
export const surpriseOf = (concept, rating) => 1 - p(concept, rating);

/**
 * @param {{proficiency: {learn: string, master: string}}} concept
 * @param {number} rating
 * @returns {boolean} true while the player is still learning the concept
 */
export const learning = (concept, rating) => p(concept, rating) < WEIGHTS.learningP;

/**
 * Lowest surprise of a miss a reader proved (an ignored atari, a chance not taken): a beginner
 * knows the atari and still overlooks it, so knowing the concept must not silence the comment.
 * @param {number} rating
 * @returns {number}
 */
export function missFloor(rating) {
  const [low, high] = [ratingOfRank('20k'), ratingOfRank('12k')];
  return WEIGHTS.missFloor * Math.min(1, Math.max(0, (high - rating) / (high - low)));
}

/**
 * @param {{impact: number, surprise: number, repeats: number, event: boolean}} o
 * @returns {number}
 */
export const significance = ({ impact, surprise, repeats, event }) =>
  impact * (event ? Math.max(surprise, WEIGHTS.eventFloor) : surprise) * WEIGHTS.repeatDamp ** repeats;

/**
 * The candidate with the highest `sig` at or above the threshold; ties go to the first listed.
 * @template {{sig: number}} T
 * @param {T[]} candidates
 * @param {{threshold?: number}} [opts]
 * @returns {T|null}
 */
export function pick(candidates, { threshold = WEIGHTS.threshold } = {}) {
  let best = null;
  for (const c of candidates) if (c.sig >= threshold && (!best || c.sig > best.sig)) best = c;
  return best;
}

/** Proof depth worth explaining for a missed chance at this rating. */
export function readSteps(rating) {
  if (rating <= ratingOfRank('26k')) return 1;
  if (rating <= ratingOfRank('21k')) return 2;
  if (rating <= ratingOfRank('16k')) return 3;
  if (rating <= ratingOfRank('11k')) return 5;
  return Infinity;
}
