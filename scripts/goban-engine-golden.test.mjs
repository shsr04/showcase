/**
 * The engine's answers on fixed positions (goban-engine-golden.json, written by goban-engine-golden-capture.mjs): a change that
 * is meant to leave the engine as it is must keep every move, win rate, value and simulation count.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from '../public/goban/js/rules.js';
import { chooseMove } from '../public/goban/js/ai.js';

const cases = JSON.parse(fs.readFileSync(new URL('./goban-engine-golden.json', import.meta.url), 'utf8'));

test('golden: the top level answers every fixed position as recorded', () => {
  assert.equal(cases.length, 32);
  for (const c of cases) {
    const g = new Game(c.size, 6.5);
    for (const m of c.moves) g.play(m);
    const r = chooseMove(g, 5, { seed: c.seed, gameSeed: c.seed, budget: { unit: 'sims', nominal: c.sims, max: c.sims } });
    assert.deepEqual([r.move, r.winrate, r.value, r.playouts], c.expect, c.name);
  }
});
