/**
 * Pure logic of the dictionary screen: bands, search, grouping, seen counts and
 * diagram data. No DOM and no Phaser, so node can test it.
 */
import { ratingOfRank } from './rank.js';
import { fromRows } from './knowledge/position.js';
import { parseCoord } from './rules.js';

/** Key the tutor writes; the dictionary only reads it. */
export const TUTOR_KEY = 'goban.tutor.v1';

/** Note: bands from spec 7.1; `max` is the strongest rating still in the band. */
export const BANDS = Object.freeze([
  { id: 'b30', label: '30k-25k', short: '30-25k', max: ratingOfRank('25k') },
  { id: 'b24', label: '24k-18k', short: '24-18k', max: ratingOfRank('18k') },
  { id: 'b17', label: '17k-12k', short: '17-12k', max: ratingOfRank('12k') },
  { id: 'b11', label: '11k and up', short: '11k+', max: Infinity },
]);

/** Note: same order as CONCEPTS in concepts.js. */
export const CATEGORIES = Object.freeze([
  ['liberties-capture', 'Liberties and capture'],
  ['connection', 'Connection'],
  ['shape-good', 'Good shape'],
  ['shape-bad', 'Bad shape'],
  ['eyes-life-death', 'Eyes, life and death'],
  ['tesuji', 'Tesuji'],
  ['opening-direction', 'Opening and direction'],
  ['endgame', 'Endgame'],
  ['rules', 'Rules'],
]);

/**
 * The entries the dictionary may show: those without `hidden: true`.
 * @param {readonly object[]} concepts
 * @returns {object[]}
 */
export const visibleConcepts = (concepts) => concepts.filter((c) => c.hidden !== true);

const learnRating = (concept) => ratingOfRank(concept.proficiency.learn) ?? Infinity;

/**
 * The rank band a concept is first taught in.
 * @param {{proficiency: {learn: string}}} concept
 * @returns {typeof BANDS[number]}
 */
export function bandOf(concept) {
  const r = learnRating(concept);
  return BANDS.find((b) => b.max >= r) ?? BANDS[BANDS.length - 1];
}

/**
 * Lower case, no accents or apostrophes, other non-alphanumerics folded to one space.
 * @param {string} text
 * @returns {string}
 */
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * True when every word of the query is inside the name or inside one alias.
 * @param {{name: string, aliases?: string[]}} concept
 * @param {string} query
 * @returns {boolean}
 */
export function matches(concept, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const fields = [concept.name, ...(concept.aliases ?? [])].map(normalize);
  return words.every((w) => fields.some((f) => f.includes(w)));
}

/**
 * @param {object[]} concepts
 * @param {{band: 'all'|string, query: string}} filter
 * @returns {object[]} matching concepts, order kept
 */
export function filterConcepts(concepts, { band = 'all', query = '' } = {}) {
  return concepts.filter((k) => (band === 'all' || bandOf(k).id === band) && matches(k, query));
}

/**
 * Groups by category in catalogue order; empty categories are left out.
 * @param {object[]} concepts
 * @returns {{category: string, label: string, items: object[]}[]}
 */
export function groupConcepts(concepts) {
  const out = [];
  for (const [category, label] of CATEGORIES) {
    const items = concepts
      .filter((k) => k.category === category)
      .sort((a, b) => learnRating(a) - learnRating(b) || a.name.localeCompare(b.name));
    if (items.length) out.push({ category, label, items });
  }
  return out;
}

/**
 * Reads how often the tutor showed each concept. Never writes, never throws.
 * @param {Storage|null|undefined} storage
 * @returns {Record<string, number>}
 */
export function readSeen(storage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(TUTOR_KEY);
    const seen = raw ? JSON.parse(raw)?.seen : null;
    if (!seen || typeof seen !== 'object' || Array.isArray(seen)) return {};
    const out = {};
    for (const [id, n] of Object.entries(seen)) if (Number.isInteger(n) && n > 0) out[id] = n;
    return out;
  } catch {
    return {};
  }
}

/** @param {number} count @returns {string} */
export function seenLabel(count) {
  if (!(count > 0)) return '';
  return count === 1 ? 'Seen once in your games' : `Seen ${count} times in your games`;
}

/**
 * @param {{dictionary: {rows: string[], marks?: string[]}}} concept
 * @returns {{size: number, board: Uint8Array, marks: number[]}} marks are point indexes
 */
export function diagramOf(concept) {
  const { size, board } = fromRows(concept.dictionary.rows);
  const marks = [];
  for (const m of concept.dictionary.marks ?? []) {
    const idx = parseCoord(m, size);
    if (Number.isInteger(idx) && idx >= 0) marks.push(idx);
  }
  return { size, board, marks };
}

/**
 * Like diagramOf, but a malformed entry gives null instead of throwing.
 * @param {object} concept
 * @returns {{size: number, board: Uint8Array, marks: number[]}|null}
 */
export function safeDiagramOf(concept) {
  try {
    const d = diagramOf(concept);
    return d.size >= 5 && d.size <= 19 ? d : null;
  } catch {
    return null;
  }
}

/**
 * A centred square: 60% of the width at 5x5, the full width at 19x19.
 * @param {number} size
 * @param {number} width canvas width
 * @returns {{x: number, y: number, w: number}}
 */
export function diagramRect(size, width) {
  const s = Math.min(19, Math.max(5, size));
  const w = width * (0.6 + (0.4 * (s - 5)) / 14);
  const x = (width - w) / 2;
  return { x, y: x, w };
}
