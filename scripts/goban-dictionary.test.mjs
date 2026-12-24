import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BANDS, CATEGORIES, TUTOR_KEY, bandOf, normalize, matches, filterConcepts,
  groupConcepts, readSeen, safeDiagramOf, seenLabel, diagramOf, diagramRect,
} from '../public/goban/js/dictionary-data.js';
import { CONCEPTS } from '../public/goban/js/knowledge/concepts.js';

const c = (id, name, learn, extra = {}) => ({
  id, name, aliases: [], category: 'shape-good', proficiency: { learn, master: '1d' }, ...extra,
});
const storageOf = (raw) => ({
  getItem: (k) => (k === TUTOR_KEY ? raw : null),
  setItem: () => { throw new Error('setItem must not be called'); },
});

test('dictionary: band follows the learn rank', () => {
  const band = (r) => bandOf(c('x', 'X', r)).id;
  assert.equal(band('30k'), 'b30');
  assert.equal(band('25k'), 'b30');
  assert.equal(band('24k'), 'b24');
  assert.equal(band('18k'), 'b24');
  assert.equal(band('17k'), 'b17');
  assert.equal(band('12k'), 'b17');
  assert.equal(band('11k'), 'b11');
  assert.equal(band('3d'), 'b11');
});

test('dictionary: search ignores case, accents and apostrophes', () => {
  const tiger = c('t', "Tiger's mouth", '20k');
  const oba = c('o', 'Big point', '20k', { aliases: ['ōba'] });
  const ikken = c('i', 'One-space jump', '20k', { aliases: ['ikken tobi'] });
  assert.ok(matches(tiger, 'tigers'));
  assert.ok(matches(tiger, 'TIGER'));
  assert.ok(matches(oba, 'oba'));
  assert.ok(matches(ikken, 'ikken'));
  assert.equal(normalize("Tiger’s  Mouth!"), 'tigers mouth');
});

test('dictionary: every search word must match', () => {
  const tiger = c('t', "Tiger's mouth", '20k');
  assert.ok(matches(tiger, 'mouth tiger'));
  assert.ok(!matches(tiger, 'tiger eye'));
});

test('dictionary: empty query and band all return everything, in order', () => {
  const list = [c('a', 'B', '20k'), c('b', 'A', '10k'), c('c', 'C', '5k')];
  assert.deepEqual(filterConcepts(list, { band: 'all', query: '' }).map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(filterConcepts(list, { band: 'all', query: '   ' }).map((x) => x.id), ['a', 'b', 'c']);
});

test('dictionary: band and search combine', () => {
  const list = [c('a', 'Net', '20k'), c('b', 'Net', '10k'), c('c', 'Ladder', '20k')];
  const out = filterConcepts(list, { band: 'b24', query: 'net' });
  assert.deepEqual(out.map((x) => x.id), ['a']);
});

test('dictionary: groups follow category order, then weaker rank, then name', () => {
  const list = [
    c('1', 'Z', '14k', { category: 'endgame' }),
    c('2', 'B', '20k', { category: 'connection' }),
    c('3', 'A', '20k', { category: 'connection' }),
    c('4', 'M', '14k', { category: 'connection' }),
    c('5', 'Q', '22k', { category: 'connection' }),
  ];
  const groups = groupConcepts(list);
  assert.deepEqual(groups.map((g) => g.category), ['connection', 'endgame']);
  assert.equal(groups[0].label, 'Connection');
  assert.deepEqual(groups[0].items.map((x) => x.id), ['5', '3', '2', '4']);
});

test('dictionary: seen counts are read safely', () => {
  for (const raw of [null, 'not json', 'null', '[]', '{"seen":5}']) {
    assert.deepEqual(readSeen(storageOf(raw)), {}, String(raw));
  }
  assert.deepEqual(readSeen(storageOf('{"seen":{"a":2,"b":-1,"c":"x","d":1.5,"e":0}}')), { a: 2 });
  assert.deepEqual(readSeen(null), {});
  assert.deepEqual(readSeen({ getItem() { throw new Error('denied'); } }), {});
});

test('dictionary: seen label', () => {
  assert.equal(seenLabel(0), '');
  assert.equal(seenLabel(1), 'Seen once in your games');
  assert.equal(seenLabel(3), 'Seen 3 times in your games');
});

test('dictionary: diagram rect grows with size and stays centred', () => {
  const a = diagramRect(5, 1000);
  const b = diagramRect(12, 1000);
  const d = diagramRect(19, 1000);
  assert.ok(Math.abs(a.w - 600) < 1e-9);
  assert.ok(Math.abs(d.w - 1000) < 1e-9);
  assert.ok(a.w < b.w && b.w < d.w);
  for (const r of [a, b, d]) assert.equal(r.x, (1000 - r.w) / 2), assert.equal(r.y, r.x);
});

test('dictionary: every catalogue entry has a drawable diagram', () => {
  for (const k of CONCEPTS) {
    const rows = k.dictionary.rows;
    const d = diagramOf(k);
    assert.ok(d.size >= 5 && d.size <= 19, `${k.id}: size ${d.size}`);
    assert.equal(d.board.length, d.size * d.size, `${k.id}: board length`);
    const stones = rows.join('').replace(/[^XO]/g, '').length;
    assert.equal(d.board.filter(Boolean).length, stones, `${k.id}: stones`);
    assert.equal(d.marks.length, k.dictionary.marks.length, `${k.id}: a mark was dropped`);
  }
});

test('dictionary: grouping keeps every catalogue entry once', () => {
  const items = groupConcepts(CONCEPTS).flatMap((g) => g.items);
  assert.equal(items.length, CONCEPTS.length);
  assert.equal(new Set(items.map((x) => x.id)).size, CONCEPTS.length);
});

test('dictionary: constants', () => {
  assert.equal(BANDS.length, 4);
  assert.equal(CATEGORIES.length, 9);
});

test('dictionary: safeDiagramOf returns null on bad rows', () => {
  const bad = (rows) => safeDiagramOf({ dictionary: { rows, marks: [] } });
  assert.equal(bad(['..', '.']), null);
  assert.equal(bad(['.?', '..']), null);
  assert.equal(bad(undefined), null);
  assert.equal(bad(['..', '..']), null, 'size below 5');
  assert.ok(bad(['.....', '.....', '.....', '.....', '.....']));
  assert.ok(safeDiagramOf(CONCEPTS[0]) || CONCEPTS.length === 0);
});
