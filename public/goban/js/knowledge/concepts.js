import libertiesCapture from './concepts/liberties-capture.js';
import connection from './concepts/connection.js';
import shapeGood from './concepts/shape-good.js';
import shapeBad from './concepts/shape-bad.js';
import eyesLifeDeath from './concepts/eyes-life-death.js';
import tesuji from './concepts/tesuji.js';
import openingDirection from './concepts/opening-direction.js';
import endgame from './concepts/endgame.js';
import rules from './concepts/rules.js';

/** @typedef {{id: string, name: string, aliases: string[], category: string,
 *   proficiency: {learn: string, master: string},
 *   detector: null | {id: string, params: object},
 *   effect: null | {prior: 'bonus'|'penalty'|'forced', weight: number, playout: boolean},
 *   text: {praise?: string, miss?: string, event?: string},
 *   dictionary: {explanation: string, rows: string[], marks: string[]},
 *   examples: {rows: string[], color: 1|2, move: string, expect: boolean}[],
 *   sources: {book: string, chapter: string}[], hidden?: true}} Concept */

/**
 * Every catalogue entry, in category order, then file order.
 * @type {readonly Concept[]}
 */
export const CONCEPTS = Object.freeze([
  ...libertiesCapture, ...connection, ...shapeGood, ...shapeBad, ...eyesLifeDeath,
  ...tesuji, ...openingDirection, ...endgame, ...rules,
]);

const BY_ID = new Map(CONCEPTS.map((c) => [c.id, c]));

/**
 * @param {string} id
 * @returns {Concept | undefined}
 */
export const conceptById = (id) => BY_ID.get(id);

/**
 * Ids of the entries with `hidden: true`: the dictionary and the tutor never show them.
 * @type {ReadonlySet<string>}
 */
export const HIDDEN_IDS = new Set(CONCEPTS.filter((c) => c.hidden === true).map((c) => c.id));

/**
 * Like `conceptById`, but a hidden entry gives undefined (for the tutor).
 * @param {string} id
 * @returns {Concept | undefined}
 */
export const visibleConceptById = (id) => (HIDDEN_IDS.has(id) ? undefined : BY_ID.get(id));
