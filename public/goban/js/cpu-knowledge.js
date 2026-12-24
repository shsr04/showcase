/**
 * Level knowledge model: what a CPU level knows in a game and when it slips on a move.
 * Pure module: no DOM, no state but the known-set cache. Every draw is a hash of the seed and its inputs.
 * Used by the engine's root step (cpu-priors.js).
 */

import { p } from './knowledge/proficiency.js';
import { MIN_RATING } from './rank.js';
import { PASS } from './rules.js';
import { CONCEPTS } from './knowledge/concepts.js';
import { chainAt } from './knowledge/position.js';

/** @typedef {import('./knowledge/facts.js').Fact} Fact */

/**
 * Seeded unit draw: FNV-1a over seed and parts joined with `|`, then one mulberry32 step.
 * @param {number} seed
 * @param {...(string|number)} parts
 * @returns {number} value in [0, 1)
 */
export function unitFrom(seed, ...parts) {
  const text = [seed, ...parts].join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let t = (h + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Seed of one game, drawn from its id (old saves without a seed use this).
 * @param {string} id
 * @returns {number} integer in [0, 2^32)
 */
export function gameSeedOf(id) {
  return Math.floor(unitFrom(0, 'game', id) * 4294967296);
}

/**
 * Seed for one side, so Black and White draw their blind spots independently.
 * @param {number} gameSeed
 * @param {1|2} color
 * @returns {number}
 */
export function sideSeed(gameSeed, color) {
  return Math.floor(unitFrom(gameSeed, 'side', color) * 4294967296);
}

/**
 * Concepts a level knows in one game. One draw per concept id, so a stronger rating knows a
 * superset and adding a concept to the catalogue changes no other draw.
 * @param {{id: string, proficiency: {learn: string, master: string}}[]} concepts
 * @param {number} rating
 * @param {number} seed
 * @returns {Set<string>}
 */
export function knownConcepts(concepts, rating, seed) {
  const known = new Set();
  for (const c of concepts) {
    if (unitFrom(seed, 'know', c.id) < p(c, rating)) known.add(c.id);
  }
  return known;
}

/** Divisors of the load inputs. */
export const LOAD_SCALE = Object.freeze({ depth: 6, tension: 3, distance: 6, distanceCap: 12 });
/** Rating points of capacity per step. */
export const CAPACITY_STEP = 500;
/** Highest slip chance of a known concept, reached only in the limit of infinite load. */
export const SLIP_MAX = 0.6;
/**
 * Rules-level concepts every level knows (capture, atari, liberty, territory). They can still
 * slip, but only "sometimes, under pressure": their ceiling is SLIP_MAX_BASIC in place of SLIP_MAX.
 * `territory` has no detector, so it adds no fact and no slip; it lets every level count.
 */
export const BASIC_CONCEPTS = Object.freeze(new Set(['capture', 'atari', 'liberty', 'territory']));
/** Highest slip chance of a basic concept, reached only in the limit of infinite load. */
export const SLIP_MAX_BASIC = 0.1;

/**
 * Reading load of one fact.
 * @param {{depth: number, weakGroups: number, threats: number, distance: number}} input
 * @returns {number}
 */
export function loadOf({ depth, weakGroups, threats, distance }) {
  return depth / LOAD_SCALE.depth
    + (weakGroups + threats) / LOAD_SCALE.tension
    + Math.min(distance, LOAD_SCALE.distanceCap) / LOAD_SCALE.distance;
}

/**
 * Load a level handles without slipping much.
 * @param {number} rating
 * @returns {number} at least 1
 */
export function capacity(rating) {
  return Math.max(1, 1 + (rating - MIN_RATING) / CAPACITY_STEP);
}

/**
 * Chance to miss a known concept: half of its ceiling at load = capacity. The ceiling is
 * SLIP_MAX_BASIC for a concept of BASIC_CONCEPTS, else SLIP_MAX.
 * @param {number} load
 * @param {number} rating
 * @param {string} [concept] catalogue id; omitted means a non-basic concept
 * @returns {number} in [0, SLIP_MAX), and in [0, SLIP_MAX_BASIC) for a basic concept
 */
export function slipChance(load, rating, concept) {
  const l = load ** 3;
  const c = capacity(rating) ** 3;
  const max = BASIC_CONCEPTS.has(concept) ? SLIP_MAX_BASIC : SLIP_MAX;
  return max * l / (l + c);
}

/**
 * Split facts into those the level sees on this move and those it slips on. A fact slips when
 * its seeded draw falls below `slipChance(load, rating, fact.concept)`.
 * @param {{concept: string, key: number}[]} facts
 * @param {(fact: object) => {depth: number, weakGroups: number, threats: number, distance: number}} loadFor
 * @param {number} rating
 * @param {number} seed
 * @param {number} ply
 * @returns {{kept: object[], slipped: object[]}}
 */
export function slipFacts(facts, loadFor, rating, seed, ply) {
  const kept = [];
  const slipped = [];
  for (const fact of facts) {
    const chance = slipChance(loadOf(loadFor(fact)), rating, fact.concept);
    const slips = unitFrom(seed, 'slip', ply, fact.concept, fact.key) < chance;
    (slips ? slipped : kept).push(fact);
  }
  return { kept, slipped };
}

/**
 * Known set for one move: drops a concept whose facts all slipped.
 * @param {Set<string>} known
 * @param {{concept: string}[]} kept
 * @param {{concept: string}[]} slipped
 * @returns {Set<string>} a new set
 */
export function onlyForMove(known, kept, slipped) {
  const seen = new Set(kept.map((f) => f.concept));
  const out = new Set(known);
  for (const f of slipped) if (!seen.has(f.concept)) out.delete(f.concept);
  return out;
}

/** Rules-level concepts every level knows; they still slip under load, up to SLIP_MAX_BASIC. */
export const ALWAYS_KNOWN = BASIC_CONCEPTS;

/**
 * Chebyshev radius around a fact's key within which weak chains and threats add to its load:
 * a 7x7 window, the span of a local fight (a ladder's first turns, an eye space and its
 * surrounding wall, the cutting points next to a jump). Board-wide counts saturated the load
 * on dense 19x19 boards, so every level slipped alike.
 */
export const TENSION_RADIUS = 3;

const knownCache = new Map();
const KNOWN_CACHE_MAX = 256;

/**
 * Concepts a level knows in one game for one side: the seeded draw plus ALWAYS_KNOWN.
 * Cached per `seed|skill`; callers must not change the returned set.
 * @param {{skill?: number, rating: number}} level
 * @param {number} seed the side seed (sideSeed)
 * @returns {Set<string>}
 */
export function knownFor(level, seed) {
  const skill = level.skill ?? level.rating;
  const k = `${seed}|${skill}`;
  let known = knownCache.get(k);
  if (!known) {
    known = knownConcepts(CONCEPTS, skill, seed);
    for (const id of ALWAYS_KNOWN) known.add(id);
    if (knownCache.size >= KNOWN_CACHE_MAX) knownCache.clear();
    knownCache.set(k, known);
  }
  return known;
}

/**
 * The position before the last move: its stone removed, its captures put back, no ko,
 * the last mover to play.
 * @param {import('./rules.js').Game} game
 * @returns {import('./knowledge/position.js').Position}
 */
export function beforeLast(game) {
  const last = game.moves[game.moves.length - 1];
  const board = game.board.slice();
  board[last.idx] = 0;
  for (const q of last.captured) board[q] = 3 - last.color;
  const prev = game.moves[game.moves.length - 2];
  return { size: game.size, board, ko: -1, toPlay: /** @type {1|2} */ (last.color), last: prev ? prev.idx : PASS };
}

/**
 * Comparator of facts: highest severity first, ties in a fixed order independent of the input order.
 * @param {Fact} a
 * @param {Fact} b
 * @returns {number}
 */
export const canonicalFacts = (a, b) => b.severity - a.severity
  || (a.concept < b.concept ? -1 : a.concept > b.concept ? 1 : 0)
  || a.color - b.color
  || a.key - b.key
  || cmpList(a.points ?? [], b.points ?? [])
  || cmpList(a.moves ?? [], b.moves ?? []);

function cmpList(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** Stones of each chain of either colour with at most two liberties. */
function weakChainsOf(pos) {
  const seen = new Uint8Array(pos.board.length);
  const out = [];
  for (let q = 0; q < pos.board.length; q++) {
    if (!pos.board[q] || seen[q]) continue;
    const c = chainAt(pos, q);
    for (const s of c.stones) seen[s] = 1;
    if (c.liberties.length <= 2) out.push(c.stones);
  }
  return out;
}

/**
 * Load function of one position for `slipFacts`: a fact's depth is its line length, its tension
 * the weak chains and known threats within TENSION_RADIUS of its key, its distance the Chebyshev
 * distance to the last move (0 after a pass). Weak chains are found once, on first use; tension
 * is cached per key.
 * @param {import('./knowledge/position.js').Position} pos
 * @param {Fact[]} knownThreats root threats of both sides whose concept the level knows
 * @param {number} size
 * @returns {(fact: Fact) => {depth: number, weakGroups: number, threats: number, distance: number}}
 */
export function makeLoad(pos, knownThreats, size) {
  let weak = null;
  const threatPts = knownThreats.map((f) => [f.key, ...(f.points ?? [])]);
  const cheb = (a, b) => Math.max(Math.abs(a % size - b % size), Math.abs(Math.floor(a / size) - Math.floor(b / size)));
  const nearCache = new Map();
  // Note: Tension is what lies around the point under thought, not the whole board.
  const near = (key) => {
    let r = nearCache.get(key);
    if (!r) {
      weak ??= weakChainsOf(pos);
      const close = (pts) => key >= 0 && pts.some((q) => q >= 0 && cheb(q, key) <= TENSION_RADIUS);
      r = { weakGroups: weak.filter(close).length, threats: threatPts.filter(close).length };
      nearCache.set(key, r);
    }
    return r;
  };
  const distance = (key) => (pos.last === PASS || !(key >= 0) ? 0 : cheb(key, pos.last));
  return (f) => ({ depth: f.moves?.length ?? 0, ...near(f.key), distance: distance(f.key) });
}
