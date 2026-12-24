import test from 'node:test';
import assert from 'node:assert/strict';
import {
  visibleConcepts, filterConcepts, groupConcepts,
} from '../public/goban/js/dictionary-data.js';
import { CONCEPTS, conceptById, visibleConceptById } from '../public/goban/js/knowledge/concepts.js';
import { makeFactsForMove } from '../public/goban/js/knowledge/facts.js';
import { fromRows, after } from '../public/goban/js/knowledge/position.js';
import { BLACK, Game, parseCoord } from '../public/goban/js/rules.js';
import { ratingOfRank } from '../public/goban/js/rank.js';
import { createJudge } from '../public/goban/js/tutor/judge.js';
import { checkConcept, loadCategory } from './goban-catalogue-check.mjs';

const k = (id, name, extra = {}) => ({
  id, name, aliases: [], category: 'tesuji', proficiency: { learn: '20k', master: '1d' }, ...extra,
});
const FAKE = [k('seen', 'Seen shape'), k('secret', 'Secret shape', { hidden: true })];

const NINE = ['spiral-ladder', 'sacrifice-to-seal-in', 'throw-in-to-live', 'two-stone-edge-squeeze',
  'sacrifice-to-split', 'sacrifice-to-connect-in-sente', 'driving-tesuji', 'making-shape-by-squeeze', 'counter-hane-tesuji'];

test('hidden: absent from list, count and search', () => {
  const shown = visibleConcepts(FAKE);
  assert.deepEqual(shown.map((c) => c.id), ['seen']);
  assert.deepEqual(groupConcepts(shown).flatMap((g) => g.items).map((c) => c.id), ['seen']);
  assert.equal(shown.length, 1);
  assert.deepEqual(filterConcepts(shown, { query: 'secret' }), []);
});

test('hidden: the nine unproven tesuji are hidden in the catalogue', () => {
  for (const id of NINE) assert.equal(conceptById(id)?.hidden, true, id);
  assert.equal(CONCEPTS.filter((c) => c.hidden).length, NINE.length);
  for (const id of NINE) assert.equal(visibleConceptById(id), undefined, id);
  assert.equal(visibleConceptById('atari')?.id, 'atari');
});

test('hidden: the tutor path gives no fact for a hidden concept', () => {
  const concepts = FAKE.map((c) => ({ ...c, detector: { id: c.id, params: {} } }));
  const detectors = Object.fromEntries(concepts.map((c) => [c.id, (ctx) => (ctx.after ? [{ color: ctx.color, points: [ctx.move], key: ctx.move, severity: 1 }] : [])]));
  const before = after(fromRows(Array(9).fill('.'.repeat(9))), 80, 2);
  const facts = makeFactsForMove(concepts, detectors)(before, 40, 1);
  assert.deepEqual(facts.map((f) => f.concept), ['seen']);
});

test('hidden: the checker accepts true or absent and rejects other values', async () => {
  const base = (await loadCategory('tesuji')).find((e) => !e.hidden);
  const bad = (v) => checkConcept({ ...base, hidden: v }).map((m) => m.text).filter((t) => /hidden/.test(t));
  assert.deepEqual(bad(true), []);
  assert.deepEqual(bad(false), []);
  assert.equal(bad('yes').length, 1);
  assert.equal(bad(1).length, 1);
});

test('hidden: the judge default catalogue never names a hidden concept', async () => {
  const run = async (extra) => {
    const game = Game.fromJSON({ size: 9, komi: 6.5, handicap: [], moves: [] });
    game.toPlay = BLACK;
    assert.ok(game.play(parseCoord('C3', 9)).ok);
    const fact = { concept: 'counter-hane-tesuji', color: BLACK, points: [parseCoord('C3', 9)], key: parseCoord('C3', 9), severity: 3, moves: [] };
    const judge = createJudge({ rating: () => ratingOfRank('3k'), threats: () => [], facts: () => [fact], ...extra });
    return (await judge.evaluate({ game, moveNo: 1, color: BLACK, human: BLACK, analysis: async () => null, reanalyse: async () => null })).candidates;
  };
  assert.ok((await run({ conceptById })).length > 0, 'control: the raw catalogue gives a candidate');
  assert.deepEqual(await run({}), []);
});
