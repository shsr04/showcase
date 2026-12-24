/**
 * Rewrites the answers in scripts/goban-engine-golden.json: the engine's move, win rate, value and simulation count on the
 * file's positions with their seeds and simulation budgets. Run it only after a change that is meant to change the engine;
 * goban-engine-golden.test.mjs checks the answers.
 *
 *   node --no-warnings scripts/goban-engine-golden-capture.mjs
 */
import fs from 'node:fs';
import { Game } from '../public/goban/js/rules.js';
import { chooseMove } from '../public/goban/js/ai.js';

const file = new URL('./goban-engine-golden.json', import.meta.url);
const cases = JSON.parse(fs.readFileSync(file, 'utf8'));
let changed = 0;
for (const c of cases) {
  const g = new Game(c.size, 6.5);
  for (const m of c.moves) g.play(m);
  const r = chooseMove(g, 5, { seed: c.seed, gameSeed: c.seed, budget: { unit: 'sims', nominal: c.sims, max: c.sims } });
  const now = [r.move, r.winrate, r.value, r.playouts];
  if (JSON.stringify(now) !== JSON.stringify(c.expect)) changed++;
  c.expect = now;
}
fs.writeFileSync(file, JSON.stringify(cases) + '\n');
console.log(`${cases.length} cases written, ${changed} changed`);
