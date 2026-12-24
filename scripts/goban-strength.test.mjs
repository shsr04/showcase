import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoord } from '../public/goban/js/rules.js';
import { fromRows, after } from '../public/goban/js/knowledge/position.js';
import { strengthOf } from '../public/goban/js/knowledge/strength.js';
import { makeCtx } from '../public/goban/js/knowledge/detectors/util.js';
import { DETECTORS } from '../public/goban/js/knowledge/detectors.js';
import { CONCEPTS, conceptById } from '../public/goban/js/knowledge/concepts.js';

const at = (c, n = 9) => parseCoord(c, n);
const ROWS = ['.........', '.........', '..X...X..', '.........', '....O....', '.........', '..X...X..', '.........', '.........'];

test('strength: life and owner stay in range and the colours mirror', () => {
  const a = strengthOf(fromRows(ROWS, 1), 2);
  const b = strengthOf(fromRows(ROWS.map((r) => r.replace(/[XO]/g, (c) => (c === 'X' ? 'O' : 'X'))), 1), 1);
  for (let p = 0; p < 81; p++) {
    assert.ok(Math.abs(a.own[p]) <= 1);
    assert.ok(Math.abs(a.own[p] + b.own[p]) < 1e-6, `point ${p}`);
  }
  const life = a.life(at('E5'));
  assert.ok(life > 0 && life < 1);
});

test('strength: a helper makes a surrounded stone stronger, an attacker next to it weaker', () => {
  const pos = fromRows(ROWS, 2);
  const now = strengthOf(pos, 1).life(at('E5'));
  assert.ok(strengthOf(after(pos, at('E3'), 2), 1).life(at('E5')) > now);
  assert.ok(strengthOf(after(pos, at('E4'), 1), 1).life(at('E5')) < now);
});

test('detectors: none fires on the first move of an empty board except opening concepts', () => {
  const empty = fromRows(Array(19).fill('.'.repeat(19)), 1);
  const ctx = makeCtx(empty, at('K10', 19), 1);
  for (const c of CONCEPTS) {
    if (!c.detector || c.category === 'opening-direction') continue;
    assert.deepEqual(DETECTORS[c.detector.id](ctx, c.detector.params), [], c.id);
  }
});

test('detectors: strength concepts marked small work on 9x9', () => {
  for (const id of ['attack-weak-groups', 'reinforce-before-attacking', 'thickness', 'outside-influence']) {
    assert.equal(conceptById(id).detector.small, true, id);
  }
});
