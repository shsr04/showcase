/**
 * Tests of the engine (public/goban/js/engine/ and the entry points of ai.js): the territory field, the root priors, the time
 * rules, the incremental chains, the playout policy, the tree search and the move choice.
 * Run: node --no-warnings --test scripts/goban-engine.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { LEVELS, KIT, chooseMove, analyse, levelById } from '../public/goban/js/ai.js';
import { Game, PASS } from '../public/goban/js/rules.js';
import { FIELD, kernelFor, potential, ownership, territory, gains } from '../public/goban/js/engine/potential.js';
import { FIELD_PRIOR, chainWeights, fieldPriors } from '../public/goban/js/engine/field.js';
import { OPENING, openingPriors } from '../public/goban/js/engine/opening.js';
import { mergePriors, priorUnit, rootCap, rootPriorsFor } from '../public/goban/js/engine/rootwork.js';
import { CLOCK, clockFor, helperBudget, levelBudget, moveBudget, decide } from '../public/goban/js/engine/time.js';
import { chainBoard } from '../public/goban/js/engine/chains.js';
import { LOCAL, LOCAL_SHAPES, localAnswer, counterCapture, counterScratch, vitalPoint, bensonMask } from '../public/goban/js/engine/playout.js';
import { wasmPlayout, WASM_BASE64, WASM_SOURCE } from '../public/goban/js/engine/wasm.js';
import { WIDEN, REPLIES, DYNKOMI, playValue, openReplies, nearWeights } from '../public/goban/js/engine/search.js';
import { SEARCHES, SAMPLE_FLOOR, sampleByVisits, searchesOf, rootStats, addRoot, chooseMove as chooseEngineMove } from '../public/goban/js/engine/choose.js';
import { createPool, answerRoot, helperCount } from '../public/goban/js/engine/pool.js';
import {
  L5, sims, opts, isPick, randomGame, realGame, goldenGame, gameFromRows, gameByPlays, twoEyeRows, koGame, jumpClock, searchWith,
  chainPlayout, runPlayouts, movesOf, firstMoves, assertChains, twinGame, assertQueries, assertReplay, sealedEye, survival,
} from './goban-engine-fixtures.mjs';

/** Point of row `r`, column `c` on a 9x9 board. */
const at = (r, c) => r * 9 + c;
const EMPTY_ROW = '.........';
/** The share of `moves` that are in `set`. */
const share = (moves, set) => moves.filter((m) => set.includes(m)).length / moves.length;
/** The line of point `p` on a board of `size`, 1 at the edge. */
const lineOf = (p, size) => Math.min((p / size) | 0, p % size, size - 1 - ((p / size) | 0), size - 1 - (p % size)) + 1;

// Note: From here on the tests of the territory field (potential.js).

/** A seeded random board: each point Black, White or empty, with a weight per stone. */
function randomBoard(size, seed, fill = 0.4) {
  let s = seed >>> 0;
  const roll = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const n = size * size, board = new Uint8Array(n), weights = new Float32Array(n);
  for (let p = 0; p < n; p++) if (roll() < fill) { board[p] = roll() < 0.5 ? 1 : 2; weights[p] = 0.2 + 0.8 * roll(); }
  return { board, weights };
}

test('kernel: symmetric, rows sum to 1/lambda, cached per size', () => {
  const k = kernelFor(9);
  assert.equal(kernelFor(9), k);
  assert.notEqual(kernelFor(13), k);
  for (const [a, b] of [[0, 80], [10, 44], [3, 71]]) assert.ok(Math.abs(k.g[a * 81 + b] - k.g[b * 81 + a]) < 1e-6);
  for (const s of [0, 4, 40]) {
    let sum = 0;
    for (let i = 0; i < 81; i++) sum += k.g[s * 81 + i];
    assert.ok(Math.abs(sum - 1 / FIELD.lambda) < 1e-3);
  }
});

test('potential refuses a board of another size', () => {
  assert.throws(() => potential(kernelFor(9), new Uint8Array(169), new Float32Array(169)), /Board does not match kernel/);
});

test('ownership stays finite and odd', () => {
  for (const x of [1e6, -1e6, 0, -0, 0.01, -0.01]) {
    const o = ownership(x);
    assert.ok(o >= -1 && o <= 1 && !Number.isNaN(o));
    assert.equal(ownership(-x) + o, 0);
  }
  assert.equal(ownership(1e6), 1);
});

test('colour swap negates potential and territory', () => {
  const { board, weights } = randomBoard(19, 5), k = kernelFor(19);
  const swapped = board.map((v) => (v ? 3 - v : 0));
  const a = potential(k, board, weights), b = potential(k, swapped, weights);
  for (let p = 0; p < 361; p++) assert.ok(Math.abs(a[p] + b[p]) < 1e-6);
  assert.ok(Math.abs(territory(board, a) + territory(swapped, b)) < 1e-4);
});

test('first stone on 19x19: 4-4 above side above centre', () => {
  const value = (p) => {
    const b = new Uint8Array(361);
    b[p] = 1;
    return territory(b, potential(kernelFor(19), b, new Float32Array(361).fill(1)));
  };
  assert.ok(value(3 * 19 + 3) > value(3 * 19 + 9) && value(3 * 19 + 9) > value(9 * 19 + 9));
});

test('gains equal a full recompute', () => {
  const { board, weights } = randomBoard(19, 11), k = kernelFor(19), phi = potential(k, board, weights);
  const moves = [];
  for (let p = 0; p < 361 && moves.length < 20; p += 7) if (!board[p]) moves.push(p);
  for (const colour of [1, 2]) {
    const got = gains(k, board, phi, colour, 0.85, moves), sign = colour === 1 ? 1 : -1;
    for (const p of moves) {
      const b = board.slice(), w = weights.slice();
      b[p] = colour;
      w[p] = 0.85;
      const full = sign * (territory(b, potential(k, b, w)) - territory(board, phi));
      assert.ok(Math.abs(got.get(p) - full) < 1e-3, `point ${p}: ${got.get(p)} against ${full}`);
    }
  }
});

// Note: From here on the tests of the field's root priors (field.js).

test('fieldPriors: legal moves, the best gets the full value and visits, the rest less', () => {
  const g = goldenGame('suite 19x19 1');
  const pri = fieldPriors(KIT, g, 10, 7);
  const full = 10 * FIELD_PRIOR.scale;
  assert.ok(pri.size > 0);
  let best = 0;
  for (const [p, [v, w]] of pri) {
    assert.ok(g.isLegal(p));
    assert.ok((v > 0.5 && v <= FIELD_PRIOR.valueTop) || v === FIELD_PRIOR.sunkValue);
    assert.ok(w > 0 && w <= full);
    if (v > 0.5) best = Math.max(best, w);
  }
  assert.equal(best, full);
});

test('fieldPriors is sharp: few moves carry the visits, and none of the strong ones is on the first line', () => {
  for (const name of ['suite 19x19 1', 'suite 19x19 3', 'suite 19x19 4', 'suite 13x13 1']) {
    const g = goldenGame(name), pri = fieldPriors(KIT, g, 1, 11);
    let total = 0;
    for (const [p, [, w]] of pri) {
      total += w;
      if (g.moves.length < FIELD_PRIOR.damperPly && w > 0.5 * FIELD_PRIOR.scale) assert.ok(lineOf(p, g.size) > 1, `${name} point ${p}`);
    }
    assert.ok(total <= 20 * FIELD_PRIOR.scale, `${name}: ${total.toFixed(1)} visits over ${pri.size} moves`);
  }
});

test('fieldPriors on an empty 19x19 board: the top is on line 3 or 4, the 1-1 point has no entry', () => {
  const pri = fieldPriors(KIT, new Game(19), 1, 3);
  const [top] = [...pri].sort((x, y) => y[1][1] - x[1][1])[0];
  const line = lineOf(top, 19);
  assert.ok(line === 3 || line === 4, `top on line ${line}`);
  assert.equal(pri.has(0), false);
});

test('fieldPriors: no entry for a capture, an atari rescue or a self-atari', () => {
  const g = gameFromRows([
    '..X......',
    '.XO......',
    '..X......',
    'O........',
    '.........',
    'O.....O..',
    '.....OX..',
    '......O..',
    '.........',
  ], 1);
  const capture = at(1, 3), rescue = at(6, 7), selfAtari = at(4, 0);
  assert.deepEqual(g.group(at(1, 2)).liberties, [capture]);
  assert.deepEqual(g.group(at(6, 6)).liberties, [rescue]);
  const pri = fieldPriors(KIT, g, 10, 7);
  assert.ok(pri.size > 0);
  for (const p of [capture, rescue, selfAtari]) assert.equal(pri.has(p), false);
});

test('fieldPriors: same seed, same map, and the kit context keeps its random source and ownership sums', () => {
  const g = goldenGame('suite 19x19 1'), ctx = KIT.getContext(19);
  const rng = KIT.makeRng(3);
  ctx.rng = rng;
  ctx.ownB.fill(2);
  ctx.ownCount = 5;
  const a = fieldPriors(KIT, g, 10, 7), b = fieldPriors(KIT, g, 10, 7);
  assert.deepEqual([...a], [...b]);
  assert.equal(ctx.rng, rng);
  assert.equal(ctx.ownCount, 5);
  assert.ok(ctx.ownB.every((v) => v === 2));
  assert.ok(fieldPriors(KIT, g, 10, 8).size > 0);
  ctx.rng = Math.random;
});

test('fieldPriors: a board without a quiet move gives an empty map', () => {
  const g = gameFromRows(Array(9).fill('XXXXXXXXX').map((r, i) => (i === 4 ? 'XXXX.XXXX' : r)), 1);
  assert.equal(fieldPriors(KIT, g, 10, 7).size, 0);
});

test('chainWeights: a two-eyed group is near 1, a stone in atari inside enemy stones near 0', () => {
  const g = gameFromRows([
    '.X.XO....',
    'XXXXO....',
    'OOOOO....',
    '.........',
    '......O..',
    '.....OX..',
    '......O..',
    '.........',
    '.........',
  ], 2);
  const w = chainWeights(KIT, g, 7);
  assert.ok(w[at(1, 1)] > 0.9, `alive ${w[at(1, 1)]}`);
  assert.ok(w[at(5, 6)] < 0.2, `dead ${w[at(5, 6)]}`);
  assert.equal(w[at(8, 8)], 0);
});

test('fieldPriors: a quiet move next to an own chain the playouts call dead gets a prior below even', () => {
  const g = gameFromRows(['.X.XO....', 'XXXXO....', 'OOOOO....', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '......OOO', '......O.X', '......O..'], 1);
  assert.deepEqual(g.group(at(7, 8)).liberties.sort((a, b) => a - b), [at(7, 7), at(8, 8)]);
  const pri = fieldPriors(KIT, g, 10, 7);
  for (const p of [at(7, 7), at(8, 8)]) {
    assert.ok(pri.has(p), `point ${p}`);
    assert.deepEqual(pri.get(p), [FIELD_PRIOR.sunkValue, 10 * FIELD_PRIOR.scale * FIELD_PRIOR.sunkVisits]);
  }
  for (const [p, [v]] of pri) if (p !== at(7, 7) && p !== at(8, 8)) assert.ok(v > 0.5);
});

// Note: From here on the tests of opening priors and the merge (opening.js, rootwork.js).

test('opening: corners first, then open side points; nothing near stones, on the edge lines, on small boards or late', () => {
  const p19 = (x, y) => y * 19 + x;
  const a = openingPriors(new Game(19, 6.5), 100);
  assert.deepEqual(a.get(p19(3, 3)), [OPENING.valueTop, 100 * OPENING.visits]);
  assert.deepEqual(a.get(p19(2, 3)), a.get(p19(3, 3)));
  assert.ok(a.get(p19(2, 2))[1] < a.get(p19(3, 3))[1]);
  assert.ok(a.get(p19(9, 3))[1] < a.get(p19(3, 3))[1] && a.get(p19(9, 3))[1] > 0);
  for (const p of [p19(0, 0), p19(1, 1), p19(9, 9), p19(9, 1), p19(9, 5)]) assert.equal(a.has(p), false);
  const g = new Game(19, 6.5);
  g.play(p19(3, 3));
  const b = openingPriors(g, 100);
  for (const p of [p19(3, 2), p19(2, 3), p19(5, 3), p19(6, 2)]) assert.equal(b.has(p), false, `point ${p} is near the stone`);
  assert.ok(b.has(p19(15, 15)) && b.has(p19(15, 3)) && b.has(p19(9, 3)));
  assert.equal(openingPriors(new Game(9, 6.5), 100).size, 0);
  const late = goldenGame('suite 19x19 1');
  assert.ok(late.moves.length >= OPENING.plies);
  assert.equal(openingPriors(late, 100).size, 0);
});

test('opening: the first move of the engine on an empty 19x19 board is a corner point', () => {
  const r = chooseMove(new Game(19, 6.5), { ...LEVELS[4], playouts: 600 }, { seed: 3, gameSeed: 3, budget: sims(600) });
  const lx = Math.min(r.move % 19, 18 - (r.move % 19)) + 1, ly = Math.min((r.move / 19) | 0, 18 - ((r.move / 19) | 0)) + 1;
  assert.ok(lx >= 3 && lx <= 4 && ly >= 3 && ly <= 4, `first move ${r.move}`);
});

test('merge: visits add, values average by visits, capped', () => {
  const m = mergePriors(new Map([[10, [0.6, 40]]]), new Map([[10, [0.9, 20]], [11, [0.8, 30]]]), 50);
  assert.deepEqual([...m.get(10)].map((x) => +x.toFixed(6)), [0.7, 50]);
  assert.deepEqual(m.get(11), [0.8, 30]);
});

test('merge: inputs stay unchanged, a key of the base alone keeps its prior', () => {
  const base = new Map([[1, [0.2, 10]], [2, [0.5, 5]]]);
  const extra = new Map([[2, [0.9, 5]]]);
  const m = mergePriors(base, extra, 100);
  assert.deepEqual(base.get(2), [0.5, 5]);
  assert.deepEqual(extra.get(2), [0.9, 5]);
  assert.deepEqual(m.get(1), [0.2, 10]);
  assert.deepEqual(m.get(2), [0.7, 10]);
  assert.deepEqual([...mergePriors(new Map(), new Map(), 10)], []);
});

test('root priors: the prior unit is PRIOR_VISITS times the level scale, and the cap is two units', () => {
  // Note: a level without playouts keeps scale 1, so the unit is 40 visits and the cap 80.
  const bare = { time: { 9: 3000, 13: 4000, 19: 5000 } };
  assert.equal(priorUnit(bare, 9), 40);
  assert.equal(rootCap(bare, 9), 80);
  assert.ok(rootCap(LEVELS[4], 9) > rootCap(L5, 9), 'a longer search takes a larger prior');
});

test('root priors: the plan, the field and the opening merge under the cap, on legal points only', () => {
  const p19 = (x, y) => y * 19 + x;
  const empty = new Game(19, 6.5), unit = priorUnit(L5, 19), cap = rootCap(L5, 19);
  const plan = new Map([[p19(9, 9), [0.9, 3 * cap]], [p19(3, 3), [0.5, unit]]]);
  const pri = rootPriorsFor(KIT, empty, L5, plan, 4);
  // Note: The field values the centre point too, so the plan's value is averaged with it and the visits are cut at the cap.
  assert.equal(pri.get(p19(9, 9))[1], cap);
  assert.ok(pri.get(p19(9, 9))[0] > 0.5 && pri.get(p19(9, 9))[0] <= 0.9);
  assert.equal(pri.get(p19(3, 3))[1], cap);
  assert.ok(pri.get(p19(3, 3))[0] > 0.5);
  // Note: A point outside the plan carries the field's and the opening's entries.
  assert.ok(pri.get(p19(15, 15))[1] >= openingPriors(empty, unit).get(p19(15, 15))[1]);
  for (const [p, [v, w]] of pri) assert.ok(empty.isLegal(p) && v >= 0 && v <= 1 && w > 0 && w <= cap, `point ${p}`);
  assert.deepEqual([...rootPriorsFor(KIT, empty, L5, plan, 4)], [...pri]);
  const ko = koGame();
  for (const [p, [v, w]] of rootPriorsFor(KIT, ko, L5, new Map(), 4)) {
    assert.ok(ko.isLegal(p), `point ${p}`);
    assert.ok(v >= 0 && v <= 1 && w > 0 && w <= rootCap(L5, 9));
  }
});

// Note: From here on the tests of time rules (time.js).

const SIZES = [9, 13, 19];

test('time: clockFor gives the size bucket entry, frozen', () => {
  assert.deepEqual(clockFor(9), { unit: 'ms', nominal: 3000, max: 9500 });
  assert.deepEqual(clockFor(13), { unit: 'ms', nominal: 4125, max: 9500 });
  assert.deepEqual(clockFor(19), { unit: 'ms', nominal: 5250, max: 9500 });
  assert.equal(clockFor(7), CLOCK[9]);
  assert.equal(clockFor(11), CLOCK[13]);
  assert.equal(clockFor(15), CLOCK[19]);
  assert.ok(Object.isFrozen(CLOCK) && SIZES.every((z) => Object.isFrozen(CLOCK[z])));
});

test('time: levelBudget gives level 5 the clock of the size and levels 1 to 4 their playouts as simulations', () => {
  for (const size of [7, 9, 11, 13, 19]) {
    assert.equal(levelBudget(LEVELS[4], size), clockFor(size));
    for (const lvl of LEVELS.slice(0, 4)) {
      assert.deepEqual(levelBudget(lvl, size), { unit: 'sims', nominal: lvl.playouts, max: lvl.playouts });
    }
  }
  assert.deepEqual(LEVELS.map((l) => !!l.clock), [false, false, false, false, true]);
  assert.deepEqual(levelBudget({ playouts: 250 }, 9), { unit: 'sims', nominal: 250, max: 250 });
});

test('time: moveBudget with no debt gives the budget, a debt shrinks nominal to at most half', () => {
  const b = { unit: 'ms', nominal: 3000, max: 10000 };
  assert.deepEqual(moveBudget(b, null), { nominal: 3000, max: 10000, floor: 750 });
  assert.deepEqual(moveBudget(b), { nominal: 3000, max: 10000, floor: 750 });
  assert.deepEqual(moveBudget(b, { moves: 4, used: 11000 }), { nominal: 3000, max: 10000, floor: 750 });
  assert.deepEqual(moveBudget(b, { moves: 4, used: 13000 }), { nominal: 2000, max: 10000, floor: 500 });
  assert.deepEqual(moveBudget(b, { moves: 4, used: 15000 }), { nominal: 1500, max: 10000, floor: 375 });
});

test('time: moveBudget refuses extensions while the debt is past two nominals', () => {
  const b = { unit: 'ms', nominal: 3000, max: 10000 };
  assert.equal(moveBudget(b, { moves: 4, used: 18000 }).max, 10000);
  assert.deepEqual(moveBudget(b, { moves: 4, used: 18001 }), { nominal: 1500, max: 1500, floor: 375 });
  assert.deepEqual(moveBudget({ unit: 'sims', nominal: 400, max: 1333 }, { moves: 0, used: 2000 }), { nominal: 200, max: 200, floor: 50 });
});

test('time: a clear best move stops early', () => {
  assert.equal(decide({ used: 900, nominal: 3000, max: 10000, floor: 750, topN: 5000, secondN: 200, rate: 2, unclear: false }), 'stop');
});

test('time: nothing stops before the floor, and a lead that can be caught goes on', () => {
  const s = { nominal: 3000, max: 10000, floor: 750, topN: 5000, secondN: 200, rate: 2, unclear: false };
  assert.equal(decide({ ...s, used: 700 }), 'go');
  assert.equal(decide({ ...s, used: 750 }), 'stop');
  assert.equal(decide({ ...s, used: 900, topN: 900, secondN: 800 }), 'go');
});

test('time: from nominal on only an unclear move goes on', () => {
  const s = { nominal: 3000, max: 10000, floor: 750, topN: 5000, secondN: 200, rate: 2 };
  assert.equal(decide({ ...s, used: 3000, unclear: false }), 'stop');
  assert.equal(decide({ ...s, used: 5000, unclear: true }), 'go');
});

test('time: two close moves extend past nominal, never past max', () => {
  const s = { nominal: 3000, max: 10000, floor: 750, topN: 900, secondN: 850, rate: 2, unclear: true };
  assert.equal(decide({ ...s, used: 3000 }), 'go');
  assert.equal(decide({ ...s, used: 10000 }), 'stop');
});

for (const size of SIZES) {
  test(`time: a scripted 40-move game on size ${size} averages at most nominal, no move past max`, () => {
    const budget = clockFor(size);
    const account = { moves: 0, used: 0 };
    const rate = 2;
    const all = [];
    for (let k = 0; k < 40; k++) {
      const mb = moveBudget(budget, account);
      // Note: every 4th move stays unclear; the others lead by enough to stop at 40% of their nominal.
      const unclear = k % 4 === 0;
      const lead = unclear ? 0 : Math.ceil(0.6 * mb.nominal * rate) + 1;
      let used = 0;
      // Note: The step of 25 ms divides every nominal and max, so a move can stop exactly at max.
      while (used <= 2 * budget.max && decide({ ...mb, used, topN: 100 + lead, secondN: unclear ? 100 : 0, rate, unclear }) === 'go') used += 25;
      assert.ok(used <= budget.max, `move ${k}: ${used}`);
      account.moves += 1;
      account.used += used;
      all.push(used);
    }
    const mean = all.reduce((a, v) => a + v, 0) / all.length;
    assert.ok(mean <= budget.nominal, `mean ${mean}`);
    assert.ok(Math.max(...all) > budget.nominal, 'the unclear moves do extend');
  });
}

// Note: From here on the tests of incremental chains (chains.js).

test('chains: after random legal moves with captures the chain ids and liberty counts equal a recount (9x9)', () => {
  const cb = chainBoard(KIT, KIT.getContext(9));
  assert.equal(chainBoard(KIT, KIT.getContext(9)), cb, 'one board per context and kit');
  const seen = { captures: 0, big: 0, kos: 0, illegal: 0 };
  for (const seed of [1, 2, 3]) {
    const s = twinGame(cb, 9, 400, seed, (b, c, ko, last, i) => {
      if (i % 7 === 0) assertChains(cb, b, 9, `seed ${seed} move ${i}`);
    });
    for (const k of Object.keys(seen)) seen[k] += s[k];
  }
  assert.ok(seen.captures >= 20 && seen.big > 0 && seen.kos > 0 && seen.illegal > 0, JSON.stringify(seen));
});

test('chains: restore brings back the chains of the last reset', () => {
  const cb = chainBoard(KIT, KIT.getContext(9));
  const game = randomGame(9, 45, 6);
  const b = Uint8Array.from(game.board);
  cb.reset(b);
  const s = KIT.getContext(9).s;
  let c = game.toPlay;
  let played = 0;
  for (let p = 0; p < 81 && played < 12; p++) {
    if (cb.play(b, s, p, c, -1) >= 0) {
      played++;
      c = 3 - c;
    }
  }
  assert.equal(played, 12);
  assertChains(cb, b, 9, 'after the moves');
  cb.restore();
  assertChains(cb, game.board, 9, 'after restore');
});

test('chains: libsAfter, prior and acceptable without a walk equal those of ai.js on every point (9x9 and 13x13)', () => {
  for (const size of [9, 13]) {
    const cb = chainBoard(KIT, KIT.getContext(size));
    let checks = 0;
    twinGame(cb, size, size * 30, 5, (b, c, ko, last, i) => {
      if (i % 37 !== 0) return;
      assertQueries(cb, b, size, ko, last, `size ${size} move ${i}`);
      checks++;
    });
    assert.ok(checks >= 3, `size ${size}: ${checks} boards`);
  }
});

test('chains: libsAfter above 3 falls back to the walk of ai.js', () => {
  const g = randomGame(9, 40, 8), ctx = KIT.getContext(9), cb = chainBoard(KIT, ctx);
  cb.reset(g.board);
  for (let p = 0; p < 81; p++) {
    if (g.board[p] !== 0) continue;
    for (const c of [1, 2]) assert.equal(cb.libsAfter(ctx, g.board, p, c, 6), KIT.libsAfter(ctx, g.board, p, c, 6), `point ${p} colour ${c}`);
  }
});

/** Hand-made 9x9 positions for the playouts: a 12-stone capture, a suicide point next to a capture, and a snapback. */
const BOARD_CASES = [
  { rows: ['XXXXXXXXX', 'XOOOOOOOX', 'XOOO.OOOX', 'XXXXXXXXX', EMPTY_ROW, '....O....', '...O.O...', '....O....', EMPTY_ROW], toPlay: 1 },
  { rows: [EMPTY_ROW, EMPTY_ROW, '...XXX...', '...X.X...', '...XXX...', EMPTY_ROW, 'OO.......', 'XO.......', '.XO......'], toPlay: 2 },
  { rows: [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '.....XXX.', '....XOO.X', '....XO.OX', '.....XOX.'], toPlay: 1 },
];

test('chains: every playout is a legal game, and the chains equal a recount of its end board (9x9, ko and captures included)', () => {
  let captures = 0;
  const games = [randomGame(9, 45, 6), realGame(30), koGame(), ...BOARD_CASES.map((x) => gameFromRows(x.rows, x.toPlay))];
  games.forEach((game, i) => {
    const { ctx, cb, play } = chainPlayout(game);
    ctx.komi = game.komi;
    ctx.rng = KIT.makeRng(11 + i);
    for (let k = 0; k < 25; k++) {
      assert.ok(Number.isFinite(play()), `game ${i} playout ${k}`);
      captures += assertReplay(game, ctx, cb, `game ${i} playout ${k}`);
    }
    ctx.rng = Math.random;
  });
  assert.ok(captures > 100, `${captures} captures`);
});

test('chains: the playout never retakes the ko at once', () => {
  const game = koGame();
  assert.equal(firstMoves(game, game.lastMove.idx, 300, 4).includes(game.ko), false);
});

// Note: From here on the tests of the playout policy (playout.js, chains.js `makePlayout`).

const HANE = [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '....XO...', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW];
const LONE = [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '.....O...', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW];

/** The answers `localAnswer` draws over `count` calls, as a sorted list of distinct points. */
function localSet(game, last, count, masked = null, ko = -1) {
  const ctx = KIT.getContext(game.size);
  const kept = ctx.rng;
  ctx.rng = KIT.makeRng(2);
  const out = new Set();
  for (let i = 0; i < count; i++) out.add(localAnswer(ctx, game.board, last, game.toPlay, ko, masked, new Int32Array(8), KIT.isOwnEye, KIT.acceptable));
  ctx.rng = kept;
  return [...out].sort((a, b) => a - b);
}

test('local shapes: well formed, and the table holds more than a thousand 3x3 codes', () => {
  for (const { name, shape } of LOCAL_SHAPES) {
    assert.equal(shape.length, 9, name);
    assert.equal(shape[4], '.', name);
    assert.ok(/^[XOxo.#?]+$/.test(shape), name);
  }
  assert.equal(new Set(LOCAL_SHAPES.map((s) => s.name)).size, LOCAL_SHAPES.length);
  assert.equal(LOCAL.length, 65536);
  assert.ok(LOCAL.reduce((a, v) => a + v, 0) > 1000);
});

test('localAnswer: a contact move is answered by a hane or an attachment next to it, for either colour', () => {
  const g = gameFromRows(HANE, 1);
  const answers = [at(3, 4), at(3, 5), at(5, 4), at(5, 5)];
  assert.deepEqual(localSet(g, at(4, 5), 200), answers);
  // Note: White answers Black's stone with the mirrored points.
  assert.deepEqual(localSet(gameFromRows(HANE, 2), at(4, 4), 200), answers);
});

test('localAnswer: no shape gives -1, and a masked point or the ko point is never drawn', () => {
  assert.deepEqual(localSet(gameFromRows(LONE, 1), at(4, 5), 50), [-1]);
  const g = gameFromRows(HANE, 1);
  const masked = new Uint8Array(81);
  masked[at(3, 5)] = 1;
  assert.deepEqual(localSet(g, at(4, 5), 200, masked), [at(3, 4), at(5, 4), at(5, 5)]);
  assert.deepEqual(localSet(g, at(4, 5), 200, masked, at(5, 5)), [at(3, 4), at(5, 4)]);
});

test('playout: a contact move is answered next to it', () => {
  const g = gameFromRows(HANE, 1);
  const first = firstMoves(g, at(4, 5), 1000);
  assert.ok(share(first, [at(3, 5), at(5, 5)]) > 0.3, `hane ${share(first, [at(3, 5), at(5, 5)])}`);
  assert.ok(share(first, [at(3, 4), at(3, 5), at(5, 4), at(5, 5)]) > 0.8);
});

test('playout: without a shape next to the last move the playout draws from the whole board', () => {
  const g = gameFromRows(LONE, 1);
  const around = [at(3, 4), at(3, 5), at(3, 6), at(4, 4), at(4, 6), at(5, 4), at(5, 5), at(5, 6)];
  assert.ok(share(firstMoves(g, at(4, 5), 1000), around) < 0.25);
});

const NAKADE = ['...O.....', 'OOOO.....', EMPTY_ROW, EMPTY_ROW, '....X....', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW];
const FOUR = ['....O....', 'OOOOO....', EMPTY_ROW, EMPTY_ROW, '....X....', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW];
const MIXED = ['...X.....', 'OOOO.....', EMPTY_ROW, EMPTY_ROW, '....X....', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW];

/** The vital point of the first eye point of `sealedEye(eye)` as `[row, column]` of `eye`, or null. */
function vitalOf(eye, owner = 2) {
  const { game } = sealedEye(eye), first = eye.flatMap((row, y) => [...row].map((ch, x) => [ch, (19 - eye.length + y) * 19 + 6 + x])).find(([ch]) => ch !== ' ')[1];
  const p = vitalPoint(KIT.getContext(19).nbr, game.board, first, owner, new Int32Array(6));
  return p < 0 ? null : [((p / 19) | 0) - 19 + eye.length, (p % 19) - 6];
}

test('vitalPoint: the middle of a three-point eye of the owner, straight or bent, from each of its points', () => {
  const nbr = KIT.getContext(9).nbr, reg = new Int32Array(6);
  const straight = gameFromRows(NAKADE, 1).board;
  for (const q of [at(0, 0), at(0, 1), at(0, 2)]) assert.equal(vitalPoint(nbr, straight, q, 2, reg), at(0, 1));
  assert.equal(vitalPoint(nbr, straight, at(0, 1), 1, reg), -1, 'the border must be the owner');
  const bent = gameFromRows(['..O......', '.OO......', 'OO.......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], 1).board;
  for (const q of [at(0, 0), at(0, 1), at(1, 0)]) assert.equal(vitalPoint(nbr, bent, q, 2, reg), at(0, 0));
});

test('vitalPoint: the point that kills the empty pyramid four, bulky five, crossed five and rabbity six', () => {
  assert.deepEqual(vitalOf([' . ', '...']), [1, 1]);
  assert.deepEqual(vitalOf(['.. ', '...']), [1, 1]);
  assert.deepEqual(vitalOf([' . ', '...', ' . ']), [1, 1]);
  assert.deepEqual(vitalOf([' . ', '...', ' ..']), [1, 1]);
});

test('vitalPoint: an empty eye that lives or that no move saves has none, nor has an open or a shared region', () => {
  for (const eye of [['....'], ['..', '..'], ['.....'], ['...', '...'], ['..'], ['.......']]) assert.equal(vitalOf(eye), null, eye.join('/'));
  const nbr = KIT.getContext(9).nbr, reg = new Int32Array(6);
  assert.equal(vitalPoint(nbr, gameFromRows(FOUR, 1).board, at(0, 1), 2, reg), -1);
  assert.equal(vitalPoint(nbr, gameFromRows(MIXED, 1).board, at(0, 1), 2, reg), -1);
  assert.equal(vitalPoint(nbr, new Uint8Array(81), 40, 2, reg), -1);
});

test('vitalPoint: with a stone inside it is the empty point with the most neighbours in the eye, none when each has one', () => {
  assert.deepEqual(vitalOf(['.X..']), [0, 2]);
  assert.deepEqual(vitalOf(['...', '.X.']), [0, 1]);
  assert.deepEqual(vitalOf(['X..']), [0, 1]);
  assert.equal(vitalOf(['.X.']), null);
});

test('vitalPoint: for a move of the owner a living eye gives its best point too', () => {
  const best = (eye) => {
    const { game } = sealedEye(eye);
    return vitalPoint(KIT.getContext(19).nbr, game.board, 18 * 19 + 6, 2, new Int32Array(6), true) - 18 * 19 - 6;
  };
  assert.equal(best(['....']), 1);
  assert.equal(best(['...', '...']), 1);
  assert.ok(best(['..']) < 0, 'two points have no better one');
});

test('fillsEye: a self-atari that leaves a dead shape in an enemy eye is allowed, other self-ataris are not', () => {
  const fills = (eye, row, col) => {
    const { game } = sealedEye(eye), cb = chainBoard(KIT, KIT.getContext(19));
    cb.reset(game.board);
    return cb.fillsEye(game.board, (19 - eye.length + row) * 19 + 6 + col, 1);
  };
  assert.equal(fills(['X..'], 0, 1), true, 'two stones');
  assert.equal(fills(['XX', '..'], 1, 0), true, 'three stones of the square');
  assert.equal(fills(['XX ', 'X..'], 1, 1), true, 'the square in the bulky five');
  assert.equal(fills(['XXX..'], 0, 3), false, 'four in a row live after the capture');
  assert.equal(fills(['X...'], 0, 1), false, 'two liberties are no self-atari');
  // Note: black's two stones at the edge have their last liberty towards the open board.
  const open = gameFromRows(['XO.......', '.........', 'OO.......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], 1);
  const cb = chainBoard(KIT, KIT.getContext(9));
  cb.reset(open.board);
  assert.equal(cb.fillsEye(open.board, at(1, 0), 1), false);
});

test('playout: a group with a dead eye shape dies in most playouts, whoever plays first', () => {
  for (const eye of [['.X.'], ['..', '..'], ['..', 'X.'], [' . ', '.X.'], ['.. ', '.X.'], ['.X ', 'XX.'], [' . ', '.X.', ' ..']]) {
    for (const first of [1, 2]) assert.ok(survival(eye, first) < 0.35, `${eye.join('/')} after ${first}: ${survival(eye, first)}`);
  }
});

test('playout: a group with a living eye shape survives most playouts, whoever plays first', () => {
  for (const eye of [['....'], ['..  ', ' .. '], ['.....'], ['...', '...']]) {
    for (const first of [1, 2]) assert.ok(survival(eye, first) > 0.9, `${eye.join('/')} after ${first}: ${survival(eye, first)}`);
  }
});

test('playout: the middle of a three-point eye next to the last move is played', () => {
  const on = share(firstMoves(gameFromRows(NAKADE, 1), at(1, 1), 1000), [at(0, 1)]);
  assert.ok(on > 0.85, `share ${on}`);
});

test('playout: a region of four points or one with a stone of the mover on its border is left alone', () => {
  assert.ok(share(firstMoves(gameFromRows(FOUR, 1), at(1, 1), 1000), [at(0, 1), at(0, 2)]) < 0.15);
  assert.ok(share(firstMoves(gameFromRows(MIXED, 1), at(1, 1), 1000), [at(0, 1)]) < 0.15);
});

// Note: White's stone on the top edge has two liberties. Black at (1, 4) catches it, since (0, 5) leads to one liberty only.
const CAUGHT = ['...XO....', '.....X...', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW];

/** `snare` on hand-made rows: the point where `attacker` catches the chain at `q`. */
const snareOf = (rows, q, attacker) => {
  const g = gameFromRows(rows, attacker), cb = chainBoard(KIT, KIT.getContext(9));
  cb.reset(g.board);
  return cb.snare(g.board, cb.id[q], attacker);
};

test('snare: the atari after which the chain cannot get a second liberty', () => {
  assert.equal(snareOf(CAUGHT, at(0, 4), 1), at(1, 4));
  assert.equal(snareOf(['...OX....', '.....O...', ...CAUGHT.slice(2)], at(0, 4), 2), at(1, 4), 'the same for White');
});

test('snare: none for a chain that gets out, that captures its way out, or whose catcher would stand in atari', () => {
  assert.equal(snareOf(['...XO....', ...CAUGHT.slice(1).map(() => EMPTY_ROW)], at(0, 4), 1), -1, 'gets out');
  assert.equal(snareOf(['...XO....', '...O.X...', ...CAUGHT.slice(2)], at(0, 4), 1), -1, 'black (0, 3) is in atari');
  assert.equal(snareOf(['...XO.X..', '...O.....', '....O....', ...CAUGHT.slice(3)], at(0, 4), 1), -1, 'the catcher has one liberty');
});

test('playout: the last move is caught when it leaves its chain two liberties and no way out', () => {
  const on = share(firstMoves(gameFromRows(CAUGHT, 1), at(0, 4), 1000), [at(1, 4)]);
  assert.ok(on > 0.85, `share ${on}`);
});

test('playout: an own chain next to the last move that could be caught gets a third liberty', () => {
  const on = share(firstMoves(gameFromRows(CAUGHT, 2), at(0, 3), 1000), [at(1, 4)]);
  assert.ok(on > 0.85, `share ${on}`);
});

// Note: From here on the tests of the playout in WebAssembly (wasm.js, scripts/goban-playout.c).

/** Everything a playout leaves behind, for `count` playouts from `game`. */
function trace(game, wasm, count, seed) {
  const ctx = KIT.getContext(game.size), cb = chainBoard(KIT, ctx), fn = cb.makePlayout(bensonMask(game), wasm);
  ctx.rng = KIT.makeRng(seed);
  ctx.komi = game.komi;
  ctx.ownB.fill(0);
  ctx.ownW.fill(0);
  const out = [];
  for (let i = 0; i < count; i++) {
    ctx.board.set(game.board);
    cb.reset(ctx.board);
    ctx.seqLen = 0;
    const score = fn(ctx, game.toPlay, game.ko, game.lastMove && game.lastMove.idx >= 0 ? game.lastMove.idx : -1, true);
    assertChains(cb, ctx.board, game.size, `playout ${i}`);
    out.push([score, ctx.seqIdx.slice(0, ctx.seqLen).join(), ctx.seqColor.slice(0, ctx.seqLen).join(), ctx.board.join('')]);
  }
  ctx.rng = Math.random;
  return { out, own: [ctx.ownB.join(), ctx.ownW.join()] };
}

test('wasm: the playout is in use, and plays the very games of the JavaScript playout', () => {
  const games = [koGame(), ...BOARD_CASES.map((x) => gameFromRows(x.rows, x.toPlay)), sealedEye([' . ', '.X.', ' ..']).game, sealedEye(['...', '...']).game, goldenGame('suite 19x19 1'), goldenGame('suite 19x19 4')];
  for (const size of [9, 13, 19]) for (const share of [0.1, 0.4, 0.7]) games.push(randomGame(size, Math.round(size * size * share), 7 + size));
  games.forEach((game, i) => {
    assert.equal(chainBoard(KIT, KIT.getContext(game.size)).wasm, true);
    assert.deepEqual(trace(game, true, 60, 21 + i), trace(game, false, 60, 21 + i), `game ${i}`);
  });
});

test('wasm: without WebAssembly, or when it refuses the module, there is none and the JavaScript playout is used', () => {
  const ctx = KIT.getContext(9);
  assert.equal(wasmPlayout(ctx, null), null);
  assert.equal(wasmPlayout(ctx, { Module: class { constructor() { throw Error('blocked'); } } }), null);
});

test('wasm: the module was built from the C source as it is', () => {
  const source = fs.readFileSync(new URL('./goban-playout.c', import.meta.url));
  assert.equal(WASM_SOURCE, createHash('sha256').update(source).digest('hex'), 'run: node scripts/goban-build-wasm.mjs');
  assert.ok(WASM_BASE64.length < 40000);
});

test('counterCapture: a chain in atari is saved by capturing the neighbour chain in atari, and the playout plays it', () => {
  // Note: Black's two stones at the left edge have one liberty, (5, 1); the white stone at (4, 2) has one too, (5, 2).
  const g = gameFromRows([EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, 'OOX......', 'XXOX.....', 'O........', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], 1);
  assert.deepEqual(g.group(at(4, 0)).liberties, [at(5, 1)]);
  const nbr = KIT.getContext(9).nbr, scratch = counterScratch(81);
  assert.equal(counterCapture(nbr, g.board, at(4, 0), -1, scratch), at(5, 2));
  assert.equal(counterCapture(nbr, g.board, at(4, 1), -1, scratch), at(5, 2), 'any stone of the chain');
  assert.equal(counterCapture(nbr, g.board, at(4, 0), at(5, 2), scratch), -1, 'not on the ko point');
  assert.equal(counterCapture(nbr, g.board, at(3, 2), -1, scratch), at(5, 2), 'the stone at (3, 2) touches the same chain');
  const on = share(firstMoves(g, at(3, 0), 500), [at(5, 2)]);
  assert.ok(on > 0.85, `share ${on}`);
});

test('counterCapture: among several chains in atari the lowest liberty wins, and none gives -1', () => {
  const g = gameFromRows(['.OX......', 'OXXO.....', '.OO......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], 1);
  const nbr = KIT.getContext(9).nbr, scratch = counterScratch(81);
  // Note: The stone at (0, 1) has its last liberty at (0, 0), the stone at (1, 0) at (0, 0) and (2, 0).
  assert.equal(counterCapture(nbr, g.board, at(1, 1), -1, scratch), at(0, 0));
  const calm = gameFromRows(HANE, 1);
  assert.equal(counterCapture(nbr, calm.board, at(4, 4), -1, scratch), -1);
});

test('benson: the mask marks both eyes of the unconditionally alive group, on 9x9, 13x13 and 19x19', () => {
  for (const size of SIZES) {
    const game = gameByPlays(twoEyeRows(size));
    const mask = bensonMask(game);
    assert.ok(mask instanceof Uint8Array);
    assert.equal(mask.length, size * size);
    const eyes = [(size - 1) * size + 1, (size - 1) * size + 3];
    assert.deepEqual([...mask.keys()].filter((p) => mask[p]), eyes, `size ${size}`);
    for (const p of eyes) assert.equal(game.board[p], 0);
  }
  assert.equal(bensonMask(new Game(9)).reduce((a, v) => a + v, 0), 0, 'an empty board has no territory');
});

test('playout: an all-zero mask changes nothing', () => {
  const game = randomGame(9, 30, 5);
  const a = runPlayouts(game, 2, 40);
  assert.deepEqual(runPlayouts(game, 2, 40, new Uint8Array(81)), a);
  assert.ok(new Set(a.scores).size > 3, 'the playouts differ');
});

test('playout: no move lands on a masked point, and the unmasked playout does play them', () => {
  const game = randomGame(9, 24, 31);
  const mask = new Uint8Array(81);
  let masked = 0;
  for (let p = 0; p < 81 && masked < 12; p += 3) if (game.board[p] === 0) { mask[p] = 1; masked++; }
  const hit = (seqs) => seqs.some((s) => movesOf(s).some((m) => mask[m]));
  assert.ok(hit(runPlayouts(game, 3, 100).seqs), 'the mask is not vacuous');
  assert.ok(!hit(runPlayouts(game, 3, 100, mask).seqs));
});

test('playout: with the real mask no move lands on the eyes, and the playouts finish', () => {
  const game = gameByPlays(twoEyeRows(9));
  const run = runPlayouts(game, 21, 200, bensonMask(game));
  assert.ok(run.scores.every(Number.isFinite));
  assert.ok(!run.seqs.some((s) => movesOf(s).some((m) => m === 73 || m === 75)));
});

test('playout: on 19x19 with the root mask the playouts are legal games, leave the mask alone and replay under a seed', () => {
  const game = randomGame(19, 200, 8);
  const mask = bensonMask(game);
  assert.equal(mask.length, 361);
  const a = runPlayouts(game, 9, 12, mask);
  assert.deepEqual(runPlayouts(game, 9, 12, mask), a);
  assert.ok(a.scores.every(Number.isFinite));
  assert.ok(new Set(a.seqs).size > 1);
  const { ctx, cb, play } = chainPlayout(game, mask);
  ctx.komi = game.komi;
  ctx.rng = KIT.makeRng(4);
  for (let i = 0; i < 20; i++) {
    play(-1);
    for (let k = 0; k < ctx.seqLen; k++) assert.equal(mask[ctx.seqIdx[k]], 0);
    assertReplay(game, ctx, cb, `playout ${i}`);
  }
  ctx.rng = Math.random;
});

// Note: From here on the tests of the tree search (search.js).

/** The root numbers of a search and what it leaves in the context. */
function searchSig(game, seed, n, over = {}) {
  const r = searchWith(game, { sims: n, ...over }, seed);
  const ctx = KIT.getContext(game.size);
  let own = 0;
  for (let p = 0; p < ctx.n; p++) own += ctx.ownB[p] * 3 + ctx.ownW[p];
  return { playouts: r.playouts, nodes: r.nodes, shift: r.shift, own, ownCount: ctx.ownCount, children: r.root.children.map((ch) => [ch.move, ch.N, ch.W, ch.wins, ch.rN, ch.rW]) };
}

test('playValue: a win is above 0.9, a loss below 0.1, the margin orders equal results, and the shift moves the line', () => {
  assert.ok(playValue(0.5) > 0.9 && playValue(-0.5) < 0.1);
  assert.ok(playValue(40) > playValue(2) && playValue(2) > 0.9);
  assert.ok(playValue(-10) < 0.1 && playValue(-10) > playValue(-60));
  assert.ok(playValue(400) <= 1 && playValue(-400) >= 0);
  assert.equal(playValue(-5, 10), playValue(5));
  assert.equal(playValue(5, -10), playValue(-5));
  assert.equal(playValue(7, 0), playValue(7));
  assert.ok(Math.abs(playValue(3.5) + playValue(-3.5) - 1) < 1e-12);
});

test('search: a 19x19 search spends its simulations on legal root moves, and no simulations only expand the root', () => {
  const g = goldenGame('suite 19x19 1');
  const r = searchWith(g, { sims: 300 }, 5);
  assert.equal(r.playouts, 300);
  assert.equal(r.used, 300);
  assert.equal(r.root.N, 300);
  assert.deepEqual([r.early, r.extended], [false, false]);
  assert.equal(r.root.children.reduce((a, c) => a + c.N, 0), 300);
  for (const ch of r.root.children) assert.ok(ch.move >= 0 && g.isLegal(ch.move));
  const none = searchWith(g, { sims: 0 }, 5);
  assert.equal(none.playouts, 0);
  assert.equal(none.root.children.length, r.root.children.length);
  assert.equal(none.nodes, none.root.children.length);
  assert.ok(none.root.children.every((c) => c.N === 0 && c.children === null));
});

test('search: the same seed gives the same root numbers and ownership sums, another seed does not', () => {
  for (const game of [realGame(30), koGame(), randomGame(13, 60, 3)]) {
    const a = searchSig(game, 4, 200);
    assert.deepEqual(searchSig(game, 4, 200), a, `size ${game.size}`);
    assert.notDeepEqual(searchSig(game, 5, 200).children, a.children);
    assert.equal(a.ownCount, 200);
  }
});

test('search: the pass child comes with allowPass, and the root priors add to the virtual results once', () => {
  const g = realGame(30);
  const kids = (over) => new Map(searchWith(g, { sims: 0, ...over }).root.children.map((c) => [c.move, c]));
  const plain = kids({});
  assert.equal(plain.has(PASS), false);
  const move = [...plain.keys()][3];
  const on = kids({ allowPass: true, rootPriors: new Map([[move, [0.9, 50]], [g.board.findIndex((v) => v !== 0), [0.9, 50]]]) });
  assert.deepEqual([on.get(PASS).rN, on.get(PASS).rW], [4, 2]);
  assert.equal(on.size, plain.size + 1);
  assert.equal(on.get(move).rN, plain.get(move).rN + 50);
  assert.ok(Math.abs(on.get(move).rW - plain.get(move).rW - 45) < 1e-9);
  for (const [m, ch] of plain) if (m !== move) assert.deepEqual([on.get(m).rN, on.get(m).rW], [ch.rN, ch.rW]);
});

test('search: the ko point is no root move', () => {
  const g = koGame();
  const r = searchWith(g, { sims: 100 }, 2);
  assert.equal(r.root.children.some((c) => c.move === g.ko), false);
});

test('widening: the root spends its visits on an active set that grows with the simulations', () => {
  const g = goldenGame('suite 19x19 4'), fieldMap = fieldPriors(KIT, g, 232, 5);
  const cap = (n) => WIDEN.k0 + Math.floor(WIDEN.c * n ** WIDEN.gamma);
  const visited = (n) => searchWith(g, { sims: n, rootPriors: fieldMap }, 5).root.children.filter((c) => c.N > 0);
  const few = visited(16);
  assert.ok(few.length <= WIDEN.k0, `visited ${few.length}`);
  const narrow = visited(600);
  assert.ok(narrow.length <= cap(600), `visited ${narrow.length}`);
  assert.ok(narrow.length >= WIDEN.k0);
  assert.ok(narrow.length < searchWith(g, { sims: 0 }).root.children.length / 4, 'most root moves are never tried');
  const best = [...fieldMap].sort((a, b) => b[1][1] - a[1][1])[0][0];
  assert.ok(narrow.some((c) => c.move === best), 'the strongest prior is in the active set');
  assert.ok(cap(15000) <= 40);
});

// Note: From here on the tests of the focused tree below the root (search.js `nearWeights`, `openReplies`).

/** The most visited child. */
const topChild = (node) => node.children.reduce((a, c) => (c.N > a.N ? c : a));

test('nearWeights: visits by the distance to the last move, where a chain counts as one point', () => {
  // Note: the last move is (4, 1), at the end of a black chain that reaches (4, 4).
  const g = gameFromRows([EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '.XXXX....', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], 2);
  const w = nearWeights(KIT.getContext(9), g.board, at(4, 1));
  assert.deepEqual([at(4, 0), at(4, 5), at(3, 4)].map((p) => w[p]), [24, 24, 24], 'next to the chain');
  assert.deepEqual([at(4, 6), at(2, 3), at(3, 5)].map((p) => w[p]), [22, 22, 22]);
  assert.equal(w[at(4, 7)], 8);
  assert.deepEqual([at(4, 8), at(0, 8), at(8, 8)].map((p) => w[p]), [0, 0, 0]);
});

test('nearWeights: without a last move no point has a weight', () => {
  assert.ok(nearWeights(KIT.getContext(9), new Uint8Array(81), -1).every((v) => v === 0));
});

test('search: a new inner node gives the moves near its last move won visits, the root does not', () => {
  const g = realGame(30), plain = searchWith(g, { sims: 0 }).root;
  for (const ch of plain.children) assert.ok(ch.rN <= 24, 'the root has the heuristic prior alone');
  const fresh = [];
  for (const node of searchWith(g, { sims: 400 }, 5).root.children) if (node.children && node.N <= 4) fresh.push(node);
  assert.ok(fresh.length > 0);
  for (const node of fresh) {
    const next = node.children.filter((c) => KIT.getContext(g.size).nbr.subarray(node.move * 4, node.move * 4 + 4).includes(c.move));
    for (const c of next) assert.ok(c.rN >= 32, `move ${c.move} after ${node.move}: ${c.rN}`);
  }
});

test('search: a big chain in atari is a first reply everywhere on the board, for the side that saves it and for the side that takes it', () => {
  // Note: four white stones in atari at (5, 4); the last move is far away at (3, 7).
  const rows = ['.........', '......O..', '..XXX....', '..XOOX...', '..XOOX...', '...X.....', '.....OO..', '.........', '.........'];
  const root = searchWith(gameFromRows(rows, 1), { sims: 3000 }, 5).root;
  const far = root.children.filter((c) => c.children && [at(3, 7), at(1, 7), at(2, 7), at(4, 7), at(7, 1), at(6, 2)].includes(c.move));
  assert.ok(far.length >= 3, `${far.length} far moves searched`);
  for (const node of far) {
    const first = node.children.slice().sort((a, b) => b.N - a.N).slice(0, 3).map((c) => c.move);
    assert.ok(first.includes(at(5, 4)), `White after ${node.move}: ${first}`);
  }
  const mirror = rows.map((r) => r.replace(/[XO]/g, (ch) => (ch === 'X' ? 'O' : 'X')));
  const kids = searchWith(gameFromRows(mirror, 1), { sims: 3000 }, 5).root.children.filter((c) => c.children && [at(3, 7), at(1, 7), at(2, 7), at(4, 7), at(7, 1), at(6, 2)].includes(c.move));
  for (const node of kids) {
    const first = node.children.slice().sort((a, b) => b.N - a.N).slice(0, 3).map((c) => c.move);
    assert.ok(first.includes(at(5, 4)), `White takes after ${node.move}: ${first}`);
  }
});

test('openReplies: a node starts with REPLIES.k0 open moves and opens more as its visits grow', () => {
  assert.equal(openReplies(0), REPLIES.k0);
  assert.equal(openReplies(REPLIES.first - 1), REPLIES.k0);
  assert.equal(openReplies(REPLIES.first), REPLIES.k0 + 1);
  let before = 0;
  for (let n = 0; n < 30000; n += 50) {
    assert.ok(openReplies(n) >= before);
    before = openReplies(n);
  }
  assert.ok(before > 20 && before < 30, `${before} replies at 30,000 visits`);
});

test('search: an inner node visits only its open replies', () => {
  const r = searchWith(goldenGame('suite 19x19 1'), { sims: 2000 }, 5);
  const top = topChild(r.root), visited = top.children.filter((c) => c.N > 0).length;
  assert.ok(top.N > 200, `top ${top.N}`);
  assert.ok(visited > 1 && visited <= openReplies(top.N), `${visited} replies at ${top.N} visits`);
});

test('search: below the root only the opened replies are nodes, so a long search stays small', () => {
  const { root } = searchWith(goldenGame('suite 19x19 1'), { sims: 2000 }, 5);
  let inner = 0;
  const walk = (node) => {
    for (const ch of node.children) {
      if (!ch.children) continue;
      inner++;
      assert.ok(ch.children.length <= openReplies(ch.N), `${ch.children.length} nodes at ${ch.N} visits`);
      walk(ch);
    }
  };
  walk(root);
  assert.ok(inner > 100, `${inner} inner nodes`);
});

test('search: the tree is deep, since a node below the root explores without a bonus', () => {
  let depth = 0;
  for (const name of ['suite 19x19 1', 'suite 19x19 4']) {
    let node = searchWith(goldenGame(name), { sims: 4000 }, 5).root;
    while (node.children && topChild(node).N >= 10) {
      node = topChild(node);
      depth++;
    }
  }
  assert.ok(depth >= 6, `main lines of ${depth} plies together`);
});

/** The mean of `key` over the root's visits. */
const rootRate = (r, key) => r.root.children.reduce((a, c) => a + c[key], 0) / r.root.children.reduce((a, c) => a + c.N, 0);

test('winning line: far behind, it moves towards the mover; the win counts stay on the real komi', () => {
  const g = goldenGame('suite 19x19 1');
  g.komi = g.toPlay === 1 ? 80.5 : -80.5;
  const r = searchWith(g, { sims: 1500 }, 5);
  assert.ok(r.shift >= 20 && r.shift <= DYNKOMI.behind, `shift ${r.shift}`);
  assert.ok(rootRate(r, 'wins') < 0.2, 'the real win rate stays low');
  assert.ok(rootRate(r, 'W') > rootRate(r, 'wins') + 0.04, `stored value ${rootRate(r, 'W').toFixed(2)}, wins ${rootRate(r, 'wins').toFixed(2)}`);
  assert.equal(searchWith(g, { sims: DYNKOMI.window - 1 }, 5).shift, 0, 'the line starts at 0 and moves after a full window');
});

test('winning line on a small board: the caps follow the area', () => {
  const g = new Game(9, 6.5);
  for (const p of [20, 60, 24, 56, 40]) g.play(p);
  g.komi = g.toPlay === 1 ? -150.5 : 150.5;
  const ahead = searchWith(g, { sims: 4000 }, 5);
  assert.ok(ahead.shift < 0 && ahead.shift >= -DYNKOMI.ahead * 81 / 361 - 1e-9, `shift ${ahead.shift}`);
  g.komi = -g.komi;
  const behind = searchWith(g, { sims: 4000 }, 5);
  assert.ok(behind.shift > 0 && behind.shift <= DYNKOMI.behind * 81 / 361 + 1e-9, `shift ${behind.shift}`);
});

test('search clock: an unclear root runs to the first check past max, and the sims cap ends a search the clock would not', () => {
  // Note: The empty board has no clear best move, but which seeds stay unclear until max changes with the playouts.
  const game = new Game(9);
  const time = { unit: 'ms', ...moveBudget({ unit: 'ms', nominal: 3000, max: 10000 }, null) };
  const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => searchWith(game, { sims: 2000, time }, seed, { ...KIT, now: jumpClock(400) }));
  const long = runs.filter((r) => r.used >= 10000);
  assert.ok(long.length >= 2, `used ${runs.map((r) => r.used)}`);
  for (const found of long) {
    // Note: the jump clock reads once at the start, once per check and once at the end.
    assert.equal(found.used, 10400);
    assert.equal(found.searchMs, 10400);
    assert.equal(found.playouts, 25 * 16);
    assert.deepEqual([found.early, found.extended], [false, true]);
  }
  // Note: at the last check, after 32 simulations, no lead can be larger than the 88 still to come before nominal.
  const capped = searchWith(game, { sims: 40, time }, 5, { ...KIT, now: jumpClock(400) });
  assert.equal(capped.playouts, 40);
  assert.deepEqual([capped.early, capped.extended], [true, false]);
});

test('search clock: in simulations a clear lead stops below nominal, never below the floor', () => {
  const game = realGame(30);
  const time = { unit: 'sims', nominal: 400, max: 400, floor: 100 };
  const found = searchWith(game, { sims: 400, time }, 3);
  assert.ok(found.playouts >= 100 && found.playouts <= 400);
  assert.equal(found.playouts % 16 === 0 || found.playouts === 400, true);
  assert.equal(found.used, found.playouts);
  assert.equal(found.early, found.playouts < 400);
  const held = searchWith(game, { sims: 400, time: { ...time, floor: 400 } }, 3);
  assert.equal(held.playouts, 400);
});

// Note: From here on the tests of the move choice (choose.js, ai.js).

test('levels: five levels on one engine, level 5 on the clock, and levelById clamps', () => {
  assert.deepEqual(LEVELS.map((l) => l.id), [1, 2, 3, 4, 5]);
  assert.equal(KIT.MASTER, LEVELS[4]);
  assert.equal(levelById(0), LEVELS[0]);
  assert.equal(levelById(9), LEVELS[4]);
  assert.equal(levelById(L5), L5);
});

test('choose: levels 1 to 4 return a legal move on a 9x9 mid-game position within their simulations', () => {
  for (const game of [realGame(30), randomGame(9, 30, 4)]) {
    for (let n = 1; n <= 4; n++) {
      const r = chooseMove(game, n, { seed: 5 });
      assert.ok(Number.isInteger(r.move) && r.move >= 0 && game.isLegal(r.move), `level ${n}: move ${r.move}`);
      assert.ok(r.playouts > 0 && r.playouts <= LEVELS[n - 1].playouts, `level ${n}: ${r.playouts} simulations`);
      assert.equal(r.used, r.playouts, `level ${n}`);
      assert.equal(r.stats.extended, false);
    }
  }
});

test('choose: the root knowledge of every level is the top level\'s, sized by the playing level', () => {
  const game = realGame(30);
  for (const lvl of LEVELS) {
    const calls = [];
    const kit = { ...KIT, planMove: (g, level, o) => { calls.push(level); return KIT.planMove(g, level, o); } };
    const r = chooseEngineMove(game, lvl, { seed: 5, budget: sims(100) }, kit);
    assert.ok(isPick(game, r));
    assert.equal(calls.length, 1, `level ${lvl.id}`);
    assert.equal(calls[0].id, 5);
    assert.equal(calls[0].skill, LEVELS[4].skill);
    assert.equal(calls[0].playouts, lvl.playouts);
    assert.equal(calls[0].time, lvl.time);
  }
  const none = [];
  chooseEngineMove(game, LEVELS[1], { seed: 5, budget: sims(100), knowledge: false }, { ...KIT, planMove: () => none.push(1) });
  assert.equal(none.length, 0, 'knowledge false skips the root step');
});

test('choose: every size gives a legal move and replays at fixed work', () => {
  for (const game of [realGame(40), randomGame(13, 60, 3), randomGame(19, 110, 3)]) {
    const run = () => chooseMove(game, { ...L5, playouts: 120 }, { ...opts(5), budget: sims(120) });
    const a = run();
    assert.ok(isPick(game, a) && a.move !== 'resign', `size ${game.size}: move ${a.move}`);
    const b = run();
    assert.deepEqual([b.move, b.winrate, b.value, b.used], [a.move, a.winrate, a.value, a.used], `size ${game.size}`);
  }
});

test('choose: two runs with the same seed agree, with the root knowledge and without', () => {
  for (const [i, game] of [realGame(10), realGame(30), realGame(50), randomGame(9, 30, 4)].entries()) {
    for (const knowledge of [true, false]) {
      const run = (seed) => chooseMove(game, L5, { seed, gameSeed: seed, knowledge, budget: sims(500) });
      const a = run(7000 + i);
      const b = run(7000 + i);
      assert.deepEqual([b.move, b.winrate, b.value, b.playouts], [a.move, a.winrate, a.value, a.playouts], `game ${i}`);
      assert.deepEqual([b.missed, b.seen, b.covered, b.factCounts], [a.missed, a.seen, a.covered, a.factCounts], `game ${i}`);
    }
  }
});

test('choose: used is the simulations spent at fixed work, identical across calls', () => {
  const budget = { unit: 'sims', nominal: 300, max: 1000 };
  const run = () => chooseMove(realGame(20), { ...L5, playouts: budget.nominal }, { ...opts(70), budget });
  const a = run();
  const b = run();
  assert.equal(a.used, b.used);
  assert.equal(a.used, a.playouts);
  assert.equal(a.stats.sims, a.playouts);
  assert.ok(a.used > 0 && a.used <= budget.max);
  assert.equal(a.stats.early, a.used < budget.nominal);
});

test('choose: opts.budget replaces the level\'s budget, and the options of the old engines are ignored', () => {
  const game = realGame(20);
  const base = { ...opts(70), budget: { unit: 'sims', nominal: 100, max: 200 } };
  const r = chooseMove(game, { ...L5, playouts: 1e6 }, base);
  assert.ok(r.used > 0 && r.used <= 200, `used ${r.used}`);
  const old = chooseMove(game, { ...L5, playouts: 1e6 }, { ...base, timeMs: 1, engine: 'playouts', hybrid: { time: 0 } });
  assert.deepEqual([old.move, old.winrate, old.value, old.used], [r.move, r.winrate, r.value, r.used]);
  assert.equal('engine' in r || 'reasons' in r || 'line' in r, false);
});

test('choose: an account in debt shrinks the move at fixed work', () => {
  const budget = { unit: 'sims', nominal: 400, max: 1333 };
  const run = (account) => chooseMove(new Game(9), { ...L5, playouts: 400 }, { ...opts(70), budget, account });
  const free = run({ moves: 10, used: 3000 });
  const debt = run({ moves: 0, used: 2000 });
  assert.ok(debt.used > 50 && debt.used <= 200, `used ${debt.used}`);
  assert.ok(free.used > 200 && free.used <= 1333, `used ${free.used}`);
});

test('choose: with an ms budget used is the root time plus the search time, and level 5 takes the clock of the size', () => {
  const game = realGame(20);
  // Note: The knowledge step reads the real clock for its deadline, so it stays out of a test with a fake one.
  const o = { ...opts(70), knowledge: false };
  const run = (extra = {}) => chooseEngineMove(game, L5, { ...o, ...extra }, { ...KIT, now: jumpClock(100) });
  const clocked = run();
  assert.ok(isPick(game, clocked));
  assert.equal(clocked.used, clocked.stats.rootMs + clocked.stats.searchMs);
  assert.ok(clocked.stats.rootMs > 0 && clocked.stats.searchMs > 0);
  // Note: 100 ms per reading and a check every 16 simulations: the 9x9 clock of 10 s holds at most 100 checks.
  assert.ok(clocked.stats.searchMs <= clockFor(9).max + 100, `search ${clocked.stats.searchMs} ms`);
  assert.ok(clocked.playouts <= 1600 && clocked.playouts <= L5.playouts);
  const short = run({ budget: { unit: 'ms', nominal: 200, max: 400 } });
  assert.ok(short.stats.searchMs <= 500 && short.playouts < clocked.playouts, `search ${short.stats.searchMs} ms`);
  assert.equal(short.used, short.stats.rootMs + short.stats.searchMs);
  const again = run();
  assert.deepEqual([again.move, again.used, again.playouts], [clocked.move, clocked.used, clocked.playouts]);
});

test('choose: the field runs in a move and reports its time; without knowledge no root prior is built', () => {
  const game = realGame(20);
  const on = chooseEngineMove(game, L5, { ...opts(70), budget: sims(100) }, { ...KIT, now: jumpClock(1) });
  // Note: The field step reads the clock before and after, one jump apart.
  assert.equal(on.stats.fieldMs, 1);
  assert.ok(on.stats.rootMs > on.stats.fieldMs);
  const off = chooseEngineMove(game, L5, { ...opts(70), budget: sims(100), knowledge: false }, { ...KIT, now: jumpClock(1) });
  assert.equal(off.stats.fieldMs, 0);
  assert.deepEqual([off.seen, off.covered, off.factsMs], [[], 0, 0]);
});

/** The fields every result of `chooseMove` has. */
function assertShape(r, what) {
  assert.ok(r.move === 'resign' || Number.isInteger(r.move), what);
  for (const key of ['winrate', 'value', 'playouts', 'used', 'factsMs', 'covered']) assert.ok(Number.isFinite(r[key]), `${what}: ${key}`);
  assert.ok(r.winrate >= 0 && r.winrate <= 1 && r.value >= 0 && r.value <= 1, what);
  assert.ok(Array.isArray(r.missed.notKnown) && Array.isArray(r.missed.slipped) && Array.isArray(r.seen), what);
  assert.equal(typeof r.factCounts, 'object', what);
  assert.deepEqual(Object.keys(r.stats).sort(), ['early', 'extended', 'fieldMs', 'rootMs', 'searchMs', 'sims'], what);
  assert.equal(r.stats.sims, r.playouts, what);
  for (const gone of ['engine', 'reasons', 'line']) assert.equal(gone in r, false, `${what}: ${gone}`);
}

test('choose: the result shape holds on the move, endgame, pass, resign and game-over exits', () => {
  const LS = { ...L5, playouts: 200 };
  const exits = new Set();
  for (const [i, game] of [realGame(40), realGame(65), realGame(65, { pass: true }), realGame(72, { pass: true }), realGame(73)].entries()) {
    // Note: a clear lead ends the search early, and a resignation needs 200 simulations and less than 5% wins.
    const r = chooseMove(game, LS, { ...opts(1), budget: sims(1000) });
    assertShape(r, `game ${i}`);
    assert.ok(isPick(game, r), `game ${i}: move ${r.move}`);
    exits.add(r.playouts === 0 ? 'before the search' : r.move === 'resign' ? 'resign' : 'search');
  }
  assert.deepEqual([...exits].sort(), ['before the search', 'resign', 'search']);
  const over = realGame(73);
  over.pass();
  over.pass();
  assert.equal(over.over, true);
  const r = chooseMove(over, 5, { seed: 1 });
  assertShape(r, 'game over');
  assert.deepEqual([r.move, r.winrate, r.playouts, r.used], [PASS, 0.5, 0, 0]);
});

test('choose: a settled board is passed without a search, and the opening is never passed', () => {
  // Note: Two walls split the board, and no point changes the count.
  const settled = gameByPlays(Array(9).fill('...XXOO..'));
  assert.ok(settled.moves.length >= 81 * 0.4);
  const r = chooseMove(settled, L5, { ...opts(1), budget: sims(200) });
  assert.deepEqual([r.move, r.playouts, r.used], [PASS, 0, 0]);
  assert.equal(r.winrate, 0.9, 'Black is ahead');
  const young = new Game(9);
  young.play(40);
  young.pass();
  const open = chooseMove(young, L5, { ...opts(1), budget: sims(200) });
  assert.ok(open.move >= 0 && young.isLegal(open.move), `move ${open.move}`);
});

test('choose: after a pass the side ahead passes, the side behind plays a move that gains', () => {
  const ahead = chooseMove(realGame(65, { pass: true }), L5, { ...opts(1), budget: sims(200) });
  assert.deepEqual([ahead.move, ahead.winrate, ahead.playouts], [PASS, 0.95, 0]);
  const game = realGame(72, { pass: true });
  const behind = chooseMove(game, L5, { ...opts(1), budget: sims(200) });
  assert.ok(behind.move >= 0 && KIT.tryMove(game, behind.move, game.toPlay), `move ${behind.move}`);
  assert.ok(behind.playouts > 0 && behind.winrate < 0.5);
});

test('choose: a lost game is resigned by a level that resigns, after at least 200 simulations', () => {
  const game = realGame(73);
  const run = (lvl, n) => chooseMove(game, lvl, { ...opts(1), budget: sims(n) });
  // Note: a clear lead ends the search early, so the budget is above the 200 simulations a resignation needs.
  const r = run({ ...L5, resign: true }, 1000);
  assert.equal(r.move, 'resign');
  assert.ok(r.winrate < 0.05 && r.playouts >= 200);
  const stays = run({ ...L5, resign: false }, 1000);
  assert.ok(stays.move !== 'resign' && isPick(game, stays));
  assert.notEqual(run({ ...L5, resign: true }, 150).move, 'resign', 'too few simulations to resign');
});

test('choose: on a settled board the move worth points wins over the most visited move', () => {
  const game = realGame(40);
  const lvl = { ...L5, playouts: 150 };
  const o = { ...opts(1), budget: sims(150) };
  const empties = [...game.board.keys()].filter((p) => !game.board[p]);
  // Note: The board reads as not settled, so the search's pick stands.
  const open = { ...KIT, readEndgame: () => ({ settled: false, m0: 0, points: [] }) };
  const top = chooseEngineMove(game, lvl, o, open).move;
  const worth = empties.find((p) => p !== top && KIT.tryMove(game, p, game.toPlay));
  // Note: The board reads as settled and only the point `worth` gains for the mover.
  const settled = {
    ...KIT,
    readEndgame: () => ({ settled: true, m0: 0, points: [worth, ...empties.filter((p) => p !== worth)] }),
    japaneseMargin: (g, me) => ({ m: g.moves.at(-1).idx === worth && g.moves.at(-1).color === me ? 1 : 0 }),
  };
  assert.equal(chooseEngineMove(game, lvl, o, settled).move, worth);
  // Note: With no point worth anything the settled board is passed.
  const flat = { ...settled, japaneseMargin: () => ({ m: 0 }) };
  assert.equal(chooseEngineMove(game, lvl, o, flat).move, PASS);
});

test('choose: the temperature of a level draws among the well-visited moves, the same for the same seed', () => {
  const warm = { ...L5, playouts: 150, temperature: 1 };
  const game = realGame(30);
  let others = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const o = { seed, gameSeed: 3, budget: sims(150) };
    // Note: The pick draws after the search, so the root numbers of the same seed are those the pick saw.
    const { root } = chooseMove(game, warm, { ...o, rootOut: true });
    const byVisits = root.children.filter((c) => c[0] >= 0 && KIT.tryMove(game, c[0], game.toPlay)).sort((a, b) => b[1] - a[1]);
    const a = chooseMove(game, warm, o);
    assert.equal(chooseMove(game, warm, o).move, a.move, `seed ${seed}`);
    const visits = byVisits.find((c) => c[0] === a.move)[1];
    assert.ok(visits >= SAMPLE_FLOOR * byVisits[0][1], `seed ${seed}: move ${a.move} with ${visits} visits`);
    if (visits < byVisits[0][1]) others++;
    assert.equal(chooseMove(game, { ...warm, temperature: 0 }, o).move, byVisits[0][0], 'at temperature 0 the most visited move is played');
  }
  assert.ok(others > 0, 'the draw does pick other moves');
});

// Note: From here on the tests of summed searches and the pool (choose.js, pool.js).

test('rootStats and addRoot: the visited children cross as plain numbers and add up by move', () => {
  const kid = (move, N, W, wins) => ({ move, N, W, wins });
  const root = { N: 10, children: [kid(3, 6, 3.5, 3), kid(4, 4, 1.5, 1), kid(5, 0, 0, 0), kid(PASS, 0, 0, 0)] };
  const stats = rootStats(root, 10, 7);
  assert.deepEqual(stats, { n: 10, playouts: 10, used: 7, children: [[3, 6, 3.5, 3], [4, 4, 1.5, 1]] });
  assert.deepEqual(JSON.parse(JSON.stringify(stats)), stats);
  addRoot(root, { n: 5, playouts: 5, used: 5, children: [[4, 2, 1, 1], [5, 3, 2, 2], [77, 9, 9, 9]] });
  assert.equal(root.N, 15);
  assert.deepEqual(root.children.map((c) => [c.move, c.N, c.W, c.wins]), [[3, 6, 3.5, 3], [4, 6, 2.5, 2], [5, 3, 2, 2], [PASS, 0, 0, 0]]);
});

test('searches: several searches sum their root numbers, the simulations add up, and the result is the same for the same seed', () => {
  const g = goldenGame('suite 19x19 1');
  const run = (searches, extra = {}) => chooseMove(g, { ...LEVELS[4], playouts: 400 }, { seed: 3, gameSeed: 3, searches, budget: sims(400), ...extra });
  const one = run(1), three = run(3);
  assert.deepEqual([run(undefined).move, run(undefined).playouts], [one.move, one.playouts], 'the default is one search');
  assert.ok(three.playouts > 2 * one.playouts && three.playouts <= 1200, `${three.playouts} simulations`);
  assert.equal(three.used, one.used, 'used counts the first search');
  assert.ok(g.isLegal(three.move));
  const again = run(3);
  assert.deepEqual([again.move, again.winrate, again.value, again.playouts], [three.move, three.winrate, three.value, three.playouts]);
  const out = run(3, { rootOut: true }).root;
  assert.equal(out.playouts, three.playouts);
  assert.equal(out.n, three.playouts);
  assert.equal(out.children.reduce((a, c) => a + c[1], 0), three.playouts);
});

test('roots: with the root numbers of other searches the call only picks, and rootOut returns the numbers instead of a pick', () => {
  const g = realGame(30);
  const o = { gameSeed: 3, budget: sims(300) };
  const roots = [11, 12].map((seed) => {
    const r = chooseMove(g, 5, { ...o, seed, rootOut: true });
    assert.deepEqual([r.move, r.winrate], [PASS, 0.5]);
    assert.equal(r.root.playouts, r.playouts);
    assert.equal(r.root.used, r.used);
    return r.root;
  });
  assert.notDeepEqual(roots[0].children, roots[1].children);
  const sum = new Map();
  for (const root of roots) for (const [move, N, W] of root.children) if (move !== PASS) sum.set(move, [(sum.get(move)?.[0] ?? 0) + N, (sum.get(move)?.[1] ?? 0) + W]);
  const worth = ([, [N, W]]) => W / N - 1 / Math.sqrt(N);
  const best = [...sum].sort((a, b) => worth(b) - worth(a))[0];
  const r = chooseMove(g, 5, { ...o, seed: 3, roots });
  assert.equal(r.playouts, roots[0].playouts + roots[1].playouts);
  assert.equal(r.used, Math.max(roots[0].used, roots[1].used));
  assert.equal(r.move, best[0], 'the best pooled value less the margin for few visits');
  assert.equal(r.stats.sims, r.playouts);
});

test('roots: the sum passes only when most of the searches would, not when their disagreement lowers the top move', () => {
  const g = realGame(60), o = { seed: 3, gameSeed: 3, budget: sims(300) };
  const [x, y] = chooseMove(g, 5, { ...o, rootOut: true }).root.children.filter((c) => c[0] >= 0 && KIT.tryMove(g, c[0], g.toPlay)).sort((a, b) => b[1] - a[1]).map((c) => c[0]);
  const root = (...kids) => ({ n: 2000, playouts: 2000, used: 2000, children: kids.map(([move, N, q]) => [move, N, N * q, N * q]) });
  // Note: each search has a move at 0.5 and rates a pass at 0.4; in the sum the top move x falls to 0.36.
  const one = root([x, 900, 0.5], [PASS, 100, 0.4]), other = root([y, 850, 0.5], [x, 800, 0.2], [PASS, 100, 0.4]);
  assert.equal(chooseMove(g, 5, { ...o, roots: [one, other] }).move, y, 'the better of the two moves, not a pass');
  const pass = root([x, 900, 0.3], [PASS, 100, 0.4]);
  assert.equal(chooseMove(g, 5, { ...o, roots: [pass, pass, one] }).move, PASS, 'two of three would pass');
  assert.notEqual(chooseMove(g, 5, { ...o, roots: [pass, one] }).move, PASS, 'one of two would');
});

test('roots: several searches pick by their pooled value less a margin for few visits, one search by its visits', () => {
  const g = realGame(30), o = { seed: 3, gameSeed: 3, budget: sims(300) };
  const [x, y, z] = chooseMove(g, 5, { ...o, rootOut: true }).root.children.filter((c) => c[0] >= 0 && KIT.tryMove(g, c[0], g.toPlay)).sort((a, b) => b[1] - a[1]).map((c) => c[0]);
  const root = (...kids) => ({ n: 2000, playouts: 2000, used: 2000, children: kids.map(([move, N, q]) => [move, N, N * q, N * q]) });
  // Note: x has the most visits in the sum, y the better value on nearly as many, z the best value on hardly any.
  const one = root([x, 900, 0.5], [y, 700, 0.58], [z, 4, 0.75]), other = root([x, 800, 0.5], [y, 750, 0.58], [z, 4, 0.75]);
  assert.equal(chooseMove(g, 5, { ...o, roots: [one, other] }).move, y);
  assert.equal(chooseMove(g, 5, { ...o, roots: [one] }).move, x, 'one search keeps the most visited move');
});

test('pool: helpers search with their own seeds, the chooser picks from the summed roots, and a failed helper is left out', async () => {
  const g = goldenGame('suite 19x19 1');
  const seeds = [];
  /** A helper in this thread: answers a `root` request as ai-worker.js does. */
  const spawn = () => {
    const h = {
      onmessage: null, terminate() {},
      postMessage(msg) {
        seeds.push(msg.seed);
        const root = msg.seed === 3 + 7919 * 2 ? null : answerRoot(chooseMove, Game.fromJSON(msg.game), msg);
        queueMicrotask(() => h.onmessage({ data: { type: 'root', id: msg.id, root } }));
      },
    };
    return h;
  };
  const pool = createPool(spawn);
  const budget = sims(300);
  const roots = await pool.search({ game: g.toJSON(), level: 5, seed: 3, gameSeed: 3, budget }, 3);
  assert.equal(pool.size(), 3);
  assert.equal(pool.errors(), 0);
  assert.deepEqual(seeds, [3 + 7919, 3 + 7919 * 2, 3 + 7919 * 3]);
  assert.equal(roots.length, 2);
  for (const r of roots) assert.ok(r.playouts > 0 && r.playouts <= 300 && r.used === r.playouts);
  assert.notDeepEqual(roots[0].children, roots[1].children);
  const r = chooseMove(g, 5, { seed: 3, gameSeed: 3, budget, roots });
  assert.equal(r.playouts, roots[0].playouts + roots[1].playouts);
  assert.equal(r.used, Math.max(roots[0].used, roots[1].used));
  const sum = new Map();
  for (const root of roots) for (const [move, N, W] of root.children) if (move !== PASS) sum.set(move, [(sum.get(move)?.[0] ?? 0) + N, (sum.get(move)?.[1] ?? 0) + W]);
  const worth = ([, [N, W]]) => W / N - 1 / Math.sqrt(N);
  const best = [...sum].sort((a, b) => worth(b) - worth(a))[0];
  assert.equal(r.move, best[0], 'the best pooled value less the margin for few visits');
  pool.stop();
  assert.equal(pool.size(), 0);
});

test('pool: the helper count stays below the machine threads, and a pool whose helpers fail or stay silent gives no roots', async () => {
  assert.equal(helperCount(8, 4), 3);
  assert.equal(helperCount(4, 16), 4);
  assert.equal(helperCount(4, undefined), 3);
  assert.equal(helperCount(4, 1), 1);
  const dead = () => {
    const h = { onmessage: null, onerror: null, terminate() {}, postMessage() { queueMicrotask(() => h.onerror()); } };
    return h;
  };
  const broken = createPool(dead);
  assert.deepEqual(await broken.search({ game: {}, level: 5 }, 2), []);
  assert.equal(broken.errors(), 2);
  const silent = createPool(() => ({ onmessage: null, onerror: null, terminate() {}, postMessage() {} }));
  assert.deepEqual(await silent.search({ game: {}, level: 5 }, 2, 20), []);
  assert.equal(silent.errors(), 2);
});

test('pool: a helper without a seed draws its own, a new search ends the one before, and an answer of an old search is dropped', async () => {
  const sent = [];
  const helpers = [];
  const pool = createPool(() => {
    const h = { onmessage: null, onerror: null, terminate() { h.ended = true; }, postMessage(msg) { sent.push(msg); } };
    helpers.push(h);
    return h;
  });
  const first = pool.search({ game: {}, level: 5 }, 2);
  assert.deepEqual(sent.map((m) => [m.type, m.id, m.seed]), [['root', 1, undefined], ['root', 1, undefined]]);
  const second = pool.search({ game: {}, level: 5, seed: 1 }, 1);
  assert.deepEqual(await first, []);
  helpers[1].onmessage({ data: { type: 'root', id: 1, root: { stale: true } } });
  helpers[0].onmessage({ data: { type: 'root', id: 2, root: { n: 1 } } });
  assert.deepEqual(await second, [{ n: 1 }]);
  assert.equal(pool.size(), 2);
  pool.stop();
  assert.ok(helpers.every((h) => h.ended));
});

test('answerRoot: a call that ends without a search gives null', () => {
  const msg = { level: 5, seed: 3, gameSeed: 3, budget: sims(100) };
  assert.equal(answerRoot(chooseMove, realGame(65, { pass: true }), msg), null);
  const root = answerRoot(chooseMove, realGame(30), msg);
  assert.ok(root.playouts > 0 && root.children.length > 0);
});

test('worker: a move message is answered with the move and the budget used, a root message with the root numbers', async () => {
  const sent = [];
  globalThis.self = { postMessage: (m) => sent.push(m) };
  await import('../public/goban/js/ai-worker.js');
  const game = realGame(30);
  const msg = { type: 'move', id: 9, game: game.toJSON(), level: 2, seed: 3, gameSeed: 3, account: { moves: 2, used: 9000 } };
  globalThis.self.onmessage({ data: msg });
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0]).sort(), ['id', 'missed', 'move', 'type', 'used', 'winrate']);
  assert.deepEqual([sent[0].type, sent[0].id], ['move', 9]);
  assert.ok(game.isLegal(sent[0].move));
  // Note: The account is 4000 simulations in debt, so the move gets half of level 2's 2500.
  assert.ok(sent[0].used > 0 && sent[0].used <= 1250, JSON.stringify(sent[0]));
  globalThis.self.onmessage({ data: { ...msg, type: 'root', id: 10, account: undefined } });
  assert.deepEqual([sent[1].type, sent[1].id], ['root', 10]);
  assert.ok(sent[1].root.playouts > 0 && sent[1].root.playouts <= 2500);
  globalThis.self.onmessage({ data: { ...msg, type: 'nothing', id: 11 } });
  assert.deepEqual(sent[2], { type: 'error', id: 11, message: 'unknown type nothing' });
  delete globalThis.self;
});

// Note: From here on the tests of the tutor's search (ai.js `analyse`).

test('analyse: a win rate in [0, 1], ownership in [-1, 1], at most `playouts` simulations, and the same for the same seed', () => {
  for (const game of [realGame(30), realGame(60), randomGame(13, 60, 3)]) {
    // Note: The time cap is far away, so the simulations end the search and the result replays.
    const o = { playouts: 300, timeMs: 1e9, seed: 4 };
    const a = analyse(game, o);
    assert.ok(a.winrate >= 0 && a.winrate <= 1, `win rate ${a.winrate}`);
    assert.ok(a.ownership instanceof Float32Array && a.ownership.length === game.size ** 2);
    assert.ok(a.ownership.every((v) => v >= -1 && v <= 1));
    assert.ok(a.ownership.some((v) => Math.abs(v) > 0.5), 'some point has an owner');
    assert.equal(a.playouts, 300);
    const b = analyse(game, o);
    assert.deepEqual([b.winrate, b.playouts, [...b.ownership]], [a.winrate, a.playouts, [...a.ownership]]);
    assert.ok(analyse(game, { ...o, playouts: 50 }).playouts <= 50);
  }
});

test('analyse: the game is not changed, a finished game is even, and the CPU\'s choice does not depend on it', () => {
  const game = realGame(30);
  const before = JSON.stringify(game.toJSON());
  const o = { ...opts(3), budget: sims(200) };
  const a = chooseMove(game, L5, o);
  analyse(game, { playouts: 200, timeMs: 1e9, seed: 8 });
  assert.equal(JSON.stringify(game.toJSON()), before);
  const b = chooseMove(game, L5, o);
  assert.deepEqual([b.move, b.winrate, b.value, b.playouts], [a.move, a.winrate, a.value, a.playouts]);
  const over = realGame(73);
  over.pass();
  over.pass();
  const done = analyse(over);
  assert.deepEqual([done.winrate, done.playouts], [0.5, 0]);
  assert.ok(done.ownership.every((v) => v === 0));
});

test('analyse: the win rate is Black\'s, whoever moves', () => {
  // Note: Black's walls leave White no room to live on the left seven columns.
  const lead = gameFromRows(Array(9).fill('.X.X.XXO.'), 1);
  const o = { playouts: 300, timeMs: 1e9, seed: 4 };
  const black = analyse(lead, o).winrate;
  lead.toPlay = 2;
  const white = analyse(lead, o).winrate;
  assert.ok(black > 0.7 && white > 0.7, `Black to move ${black}, White to move ${white}`);
});

test('boundary: the engine imports none of the judgement code of the tutor', () => {
  // Note: knowledge/quick.js and its layers belong to the tutor; the engine reaches knowledge/ only through cpu-priors.js and the Benson solver.
  const dir = new URL('../public/goban/js/engine/', import.meta.url);
  for (const name of fs.readdirSync(dir)) {
    const src = fs.readFileSync(new URL(name, dir), 'utf8');
    for (const m of src.matchAll(/from\s*'([^']+)'/g)) {
      assert.ok(!/knowledge\/(quick|judgement|strength|layers\/)/.test(m[1]), `${name} imports ${m[1]}`);
    }
  }
  const ai = fs.readFileSync(new URL('../public/goban/js/ai.js', import.meta.url), 'utf8');
  assert.ok(!/knowledge\/(quick|judgement|strength|layers\/)/.test(ai), 'ai.js');
});

test('searchesOf: four searches from 6,000 simulations on, one on the quick levels', () => {
  assert.equal(SEARCHES, 4);
  assert.deepEqual(LEVELS.map(searchesOf), [1, 1, 4, 4, 4]);
});

test('helperBudget: each of four helpers gets half the budget of the level, fewer helpers get more, one gets it all', () => {
  for (const lvl of LEVELS.slice(0, 4)) {
    assert.deepEqual(helperBudget(lvl, 19, 4), { unit: 'sims', nominal: lvl.playouts / 2, max: lvl.playouts / 2 });
    assert.deepEqual(helperBudget(lvl, 19, 1), levelBudget(lvl, 19));
  }
  for (const size of [9, 13, 19]) {
    const { nominal, max } = clockFor(size);
    assert.deepEqual(helperBudget(LEVELS[4], size, 4), { unit: 'ms', nominal: Math.ceil(nominal / 2), max: Math.ceil(max / 2) });
    assert.deepEqual(helperBudget(LEVELS[4], size, 1), clockFor(size));
  }
  const share = [1, 2, 3, 4].map((count) => helperBudget(LEVELS[3], 19, count).nominal);
  assert.ok(share[0] > share[1] && share[1] > share[2] && share[2] > share[3], `${share}`);
});

test('helperBudget: the searches of a move at half the budget add up, and the pick is legal', () => {
  const g = realGame(30), lvl = LEVELS[2];
  const roots = [1, 2, 3, 4].map((seed) => chooseMove(g, lvl, { seed, gameSeed: 3, budget: helperBudget(lvl, 19, 4), rootOut: true }).root);
  assert.ok(roots.every((r) => r.playouts <= lvl.playouts / 2), `${roots.map((r) => r.playouts)}`);
  const r = chooseMove(g, lvl, { seed: 3, gameSeed: 3, roots });
  assert.equal(r.playouts, roots.reduce((t, x) => t + x.playouts, 0));
  assert.ok(g.isLegal(r.move));
});

test('pool: the worker asks for helpers by level and only with nested workers, and the longest move stays under 10 seconds', () => {
  const worker = fs.readFileSync(new URL('../public/goban/js/ai-worker.js', import.meta.url), 'utf8');
  assert.match(worker, /helperCount\(searchesOf\(levelById\(msg\.level\)\), /);
  assert.match(worker, /budget: helperBudget\(levelById\(msg\.level\), game\.size, split\)/);
  assert.match(worker, /if \(split > 1 && typeof Worker !== 'undefined' && !poolBroken\)/);
  for (const size of [9, 13, 19]) assert.ok(clockFor(size).max < 10000, `size ${size}`);
});

test('weak levels: the draw follows the visits, sharper at a low temperature, and leaves out barely visited moves', () => {
  const moves = [{ N: 100 }, { N: 50 }, { N: 4 }];
  assert.ok(moves[2].N < SAMPLE_FLOOR * moves[0].N);
  const share = (t) => { let top = 0; for (let k = 0; k < 1000; k++) if (sampleByVisits(moves, t, (k + 0.5) / 1000) === moves[0]) top++; return top / 1000; };
  // Note: At temperature 1 the chances are 100 to 50; at 0.25 they are 1 to 1/16.
  assert.ok(Math.abs(share(1) - 2 / 3) < 0.01);
  assert.ok(Math.abs(share(0.25) - 16 / 17) < 0.01);
  for (let k = 0; k < 1000; k++) assert.notEqual(sampleByVisits(moves, 5, (k + 0.5) / 1000), moves[2]);
});
