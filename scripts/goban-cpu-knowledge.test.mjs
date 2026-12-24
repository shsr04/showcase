import test from 'node:test';
import assert from 'node:assert/strict';
import {
  unitFrom, sideSeed, knownConcepts, loadOf, capacity, slipChance, slipFacts, onlyForMove,
  SLIP_MAX, SLIP_MAX_BASIC, BASIC_CONCEPTS, LOAD_SCALE, CAPACITY_STEP,
} from '../public/goban/js/cpu-knowledge.js';
import { CONCEPTS } from '../public/goban/js/knowledge/concepts.js';
import { LEVELS } from '../public/goban/js/ai.js';
import { MIN_RATING, ratingOfRank } from '../public/goban/js/rank.js';

const ladder = { id: 'ladder', proficiency: { learn: '22k', master: '14k' } };
const atari = { id: 'atari', proficiency: { learn: '28k', master: '20k' } };
const eye = { id: 'eye', proficiency: { learn: '15k', master: '5k' } };
const R = (rank) => ratingOfRank(rank);

test('knowledge: unitFrom is in [0, 1) and repeatable', () => {
  for (let i = 0; i < 1000; i++) {
    const u = unitFrom(i, 'know', 'ladder');
    assert.ok(u >= 0 && u < 1);
    assert.equal(u, unitFrom(i, 'know', 'ladder'));
  }
  assert.notEqual(unitFrom(1, 'know', 'a'), unitFrom(1, 'know', 'b'));
  assert.notEqual(unitFrom(1, 'know', 'a'), unitFrom(2, 'know', 'a'));
});

test('knowledge: same seed gives the same known set', () => {
  const a = knownConcepts([ladder, atari, eye], R('20k'), 42);
  const b = knownConcepts([ladder, atari, eye], R('20k'), 42);
  assert.deepEqual([...a].sort(), [...b].sort());
});

test('knowledge: known rate follows p', () => {
  for (const [rank, want, tol] of [['22k', 0.5, 0.03], ['14k', 0.95, 0.02]]) {
    let n = 0;
    for (let s = 0; s < 4000; s++) if (knownConcepts([ladder], R(rank), s).has('ladder')) n++;
    assert.ok(Math.abs(n / 4000 - want) <= tol, `${rank}: ${n / 4000}`);
  }
});

test('knowledge: a stronger rating knows a superset', () => {
  const cs = [ladder, atari, eye];
  const ratings = ['30k', '20k', '15k', '5k'].map(R);
  for (let s = 0; s < 200; s++) {
    let prev = new Set();
    for (const r of ratings) {
      const cur = knownConcepts(cs, r, s);
      for (const id of prev) assert.ok(cur.has(id));
      prev = cur;
    }
  }
});

test('knowledge: adding a concept leaves the others unchanged', () => {
  for (let s = 0; s < 200; s++) {
    const small = knownConcepts([ladder, atari], R('21k'), s);
    const big = knownConcepts([ladder, atari, eye], R('21k'), s);
    big.delete('eye');
    assert.deepEqual([...small].sort(), [...big].sort());
  }
});

test('knowledge: Black and White draw independently', () => {
  let differ = 0;
  for (let s = 0; s < 500; s++) {
    const b = knownConcepts([ladder], R('22k'), sideSeed(s, 1)).has('ladder');
    const w = knownConcepts([ladder], R('22k'), sideSeed(s, 2)).has('ladder');
    if (b !== w) differ++;
  }
  assert.ok(Math.abs(differ / 500 - 0.5) <= 0.07, String(differ / 500));
});

test('knowledge: with the real catalogue, level 5 knows more than level 1', { skip: CONCEPTS.length === 0 }, () => {
  const mean = (level) => {
    let t = 0;
    for (let s = 0; s < 100; s++) t += knownConcepts(CONCEPTS, level.rating, s).size;
    return t / 100;
  };
  assert.ok(mean(LEVELS[4]) > mean(LEVELS[0]));
});

test('slip: zero load never slips', () => {
  for (const r of [-900, 600, 2100]) assert.equal(slipChance(0, r), 0);
});

test('slip: rises with each load input', () => {
  const base = { depth: 2, weakGroups: 1, threats: 1, distance: 3 };
  for (const r of [-900, 100, 600]) {
    const c0 = slipChance(loadOf(base), r);
    for (const k of Object.keys(base)) {
      assert.ok(slipChance(loadOf({ ...base, [k]: base[k] + 1 }), r) > c0, `${k} at ${r}`);
    }
  }
});

test('slip: distance stops counting at the cap', () => {
  const b = { depth: 1, weakGroups: 0, threats: 0 };
  assert.equal(loadOf({ ...b, distance: 12 }), loadOf({ ...b, distance: 18 }));
});

test('slip: falls with rating', () => {
  for (const l of [0.5, 1, 2, 4]) {
    const [a, b, c, d] = [-900, 100, 600, 2100].map((r) => slipChance(l, r));
    assert.ok(a > b && b > c && c > d, `load ${l}`);
  }
});

test('slip: never reaches SLIP_MAX', () => {
  assert.ok(slipChance(1000, -900) < SLIP_MAX);
});

test('slip: strong levels slip only under heavy load', () => {
  const light = loadOf({ depth: 1, weakGroups: 0, threats: 0, distance: 1 });
  assert.ok(slipChance(light, 600) < 0.01);
  assert.ok(slipChance(light, -900) < 0.05);
  const heavy = loadOf({ depth: 12, weakGroups: 4, threats: 2, distance: 10 });
  assert.ok(slipChance(heavy, -900) > 0.4);
});

test('slip: constants and capacity match the formula', () => {
  assert.equal(CAPACITY_STEP, 500);
  assert.equal(LOAD_SCALE.distanceCap, 12);
  assert.equal(capacity(MIN_RATING), 1);
  assert.equal(capacity(-400), 2);
  assert.equal(capacity(-2000), 1);
  const l = loadOf({ depth: 6, weakGroups: 1, threats: 0, distance: 0 });
  assert.ok(Math.abs(l - 4 / 3) < 1e-9);
  assert.ok(Math.abs(slipChance(l, MIN_RATING) - 0.42) < 0.005);
  assert.ok(Math.abs(slipChance(l, 600) - 0.02) < 0.005);
});

const mkFacts = (n) => Array.from({ length: n }, (_, i) => ({
  concept: i % 2 ? 'ladder' : 'atari', color: 1, points: [i], key: i, severity: 1,
}));
const sig = (fs) => fs.map((f) => f.key).sort((a, b) => a - b).join(',');

test('slipFacts: same seed and ply replay exactly', () => {
  const facts = mkFacts(200);
  const loadFor = () => ({ depth: 6, weakGroups: 1, threats: 0, distance: 0 });
  const a = slipFacts(facts, loadFor, MIN_RATING, 7, 10);
  const b = slipFacts(facts, loadFor, MIN_RATING, 7, 10);
  assert.deepEqual(a, b);
  assert.ok(a.slipped.length > 0 && a.kept.length > 0);
  assert.equal(a.kept.length + a.slipped.length, 200);
  const c = slipFacts(facts, loadFor, MIN_RATING, 7, 11);
  assert.notEqual(sig(a.slipped), sig(c.slipped));
  const r = slipFacts([...facts].reverse(), loadFor, MIN_RATING, 7, 10);
  assert.equal(sig(r.slipped), sig(a.slipped));
});

test('slipFacts: slip rate follows slipChance', () => {
  const facts = mkFacts(5000);
  const input = { depth: 3, weakGroups: 1, threats: 0, distance: 0 };
  const chance = slipChance(loadOf(input), MIN_RATING);
  assert.ok(chance > 0.2 && chance < 0.4, String(chance));
  const { slipped } = slipFacts(facts, () => input, MIN_RATING, 3, 1);
  // Note: half the facts are atari, which slips against SLIP_MAX_BASIC.
  for (const [id, ch] of [['ladder', chance], ['atari', slipChance(loadOf(input), MIN_RATING, 'atari')]]) {
    const n = slipped.filter((f) => f.concept === id).length;
    const sd = Math.sqrt(2500 * ch * (1 - ch));
    assert.ok(Math.abs(n - 2500 * ch) <= 3 * sd, `${id}: ${n}`);
  }
});

test('slipFacts: input facts are unchanged', () => {
  const facts = mkFacts(20);
  const copy = JSON.parse(JSON.stringify(facts));
  Object.freeze(facts);
  slipFacts(facts, () => ({ depth: 6, weakGroups: 1, threats: 0, distance: 0 }), MIN_RATING, 1, 1);
  assert.deepEqual(facts, copy);
});

test('onlyForMove: removes a concept only when all its facts slipped', () => {
  const f = (concept, key) => ({ concept, color: 1, points: [key], key, severity: 1 });
  const known = new Set(['atari', 'ladder']);
  const out = onlyForMove(known, [f('ladder', 1)], [f('ladder', 2), f('atari', 3)]);
  assert.deepEqual([...out], ['ladder']);
  assert.deepEqual([...known].sort(), ['atari', 'ladder']);
});

test('slip: basic concepts slip at most SLIP_MAX_BASIC under maximum load at level 1', () => {
  assert.equal(SLIP_MAX_BASIC, 0.1);
  assert.deepEqual([...BASIC_CONCEPTS].sort(), ['atari', 'capture', 'liberty', 'territory']);
  for (const id of BASIC_CONCEPTS) assert.ok(slipChance(1000, MIN_RATING, id) <= SLIP_MAX_BASIC, id);
  assert.ok(slipChance(1000, MIN_RATING, 'ladder') > SLIP_MAX_BASIC);
  assert.equal(slipChance(1000, MIN_RATING, 'ladder'), slipChance(1000, MIN_RATING));
});

test('slip: basic and other concepts do not slip without load', () => {
  for (const r of [-900, 600]) {
    assert.equal(slipChance(0, r, 'atari'), 0);
    assert.equal(slipChance(0, r, 'ladder'), 0);
    assert.ok(slipChance(0.5, r, 'atari') <= slipChance(0.5, r, 'ladder'));
  }
});

test('slipFacts: a basic fact slips on the same draw against the lower ceiling', () => {
  const input = { depth: 6, weakGroups: 6, threats: 6, distance: 12 };
  const facts = Array.from({ length: 3000 }, (_, i) => ({ concept: 'atari', key: i }));
  const { slipped } = slipFacts(facts, () => input, MIN_RATING, 5, 9);
  const chance = slipChance(loadOf(input), MIN_RATING, 'atari');
  const want = facts.filter((f) => unitFrom(5, 'slip', 9, 'atari', f.key) < chance);
  assert.deepEqual(slipped, want);
  assert.ok(slipped.length / facts.length <= SLIP_MAX_BASIC + 0.02, String(slipped.length / facts.length));
});
