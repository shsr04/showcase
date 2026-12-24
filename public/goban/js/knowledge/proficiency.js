/**
 * Proficiency curve for Go concepts: how well a player has learned a concept at a rating.
 * Pure module, no DOM or storage.
 */

import { ratingOfRank } from '../rank.js';

/** Proficiency reached at the master rank. */
const MASTER_LEVEL = 0.95;

/**
 * Logistic curve: 0.5 at the learn rank, 0.95 at the master rank, rising with rating.
 * @param {{proficiency: {learn: string, master: string}}} concept
 * @param {number} rating rating on the rank.js scale (stronger = higher)
 * @returns {number} proficiency in (0, 1)
 */
export function p(concept, rating) {
  const learn = ratingOfRank(concept.proficiency.learn);
  const master = ratingOfRank(concept.proficiency.master);
  const slope = Math.log(MASTER_LEVEL / (1 - MASTER_LEVEL)) / (master - learn);
  return 1 / (1 + Math.exp(-slope * (rating - learn)));
}
