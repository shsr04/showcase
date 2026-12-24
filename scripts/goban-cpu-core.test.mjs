/**
 * Tests of the CPU-on-core plan (docs/superpowers/plans/2026-12-17-goban-cpu-on-core.md).
 * Run: node --test scripts/goban-cpu-core.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/goban/js/rules.js';
import { analyse, chooseMove, estimateDead } from '../public/goban/js/ai.js';

/** mulberry32: small seeded generator returning floats in [0, 1). */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A game of `count` uniformly random legal stone moves (no ai.js call). */
function randomGame(size, count, seed) {
  const g = new Game(size);
  const rng = makeRng(seed);
  const n = size * size;
  while (g.moves.length < count) {
    const legal = [];
    for (let p = 0; p < n; p++) if (g.isLegal(p)) legal.push(p);
    if (!legal.length) break;
    g.play(legal[(rng() * legal.length) | 0]);
  }
  return g;
}

const GOLDEN_LEVEL = { id: 0, name: 'golden', rating: 0, playouts: 300, time: { 9: 1e9, 13: 1e9, 19: 1e9 }, noise: 0, topK: 1, resign: false };

/** [size, moves, generator seed] of the golden positions. */
const POSITIONS = [[9, 20, 11], [9, 50, 12], [13, 60, 13]];

/** Recorded on ai.js before the leaf seam (Task 1 Step 1). */
const GOLDEN = {
  '9x9-20': {
    analyse: { winrate: 0.5681818181818182, playouts: 300, ownership: 9.883333 },
    dead: [27, 70],
    choose: { move: 32, winrate: 0.6119402985074627, playouts: 300 },
  },
  '9x9-50': {
    analyse: { winrate: 0.8666666666666667, playouts: 300, ownership: 10.793334 },
    dead: [0, 1, 4, 6, 8, 10, 14, 18, 19, 26, 44, 51, 80],
    choose: { move: 46, winrate: 0.8588957055214724, playouts: 300 },
  },
  '13x13-60': {
    analyse: { winrate: 0.6206896551724138, playouts: 300, ownership: 5.13 },
    dead: [7, 20, 25, 30, 38, 51, 54, 63, 65, 67, 71, 78, 159, 168],
    choose: { move: 73, winrate: 0.6521739130434783, playouts: 300 },
  },
};

// ---- Task 3: root knowledge step ----

import { readFileSync } from 'node:fs';
import os from 'node:os';
import { conceptById } from '../public/goban/js/knowledge/concepts.js';
import { PASS } from '../public/goban/js/rules.js';
import { THREAT_KINDS } from '../public/goban/js/knowledge/facts.js';
import { sideSeed, slipFacts } from '../public/goban/js/cpu-knowledge.js';
import {
  ALWAYS_KNOWN, ROOT_IDS, PRIOR_VISITS, PRIOR_VALUE, PRIOR_CAP, candidatesFor, knownFor, planMove, missedFor, priorScale,
} from '../public/goban/js/cpu-priors.js';

/** A level whose slip chance is practically zero. */
const SHARP = { rating: 1e6, time: { 9: 1e9, 13: 1e9, 19: 1e9 } };
/** Level 1 rating with level 1 budgets. */
const NOVICE = { rating: -900, time: { 9: 300, 13: 400, 19: 600 } };

/** A game of the given stone moves (indices; PASS for a pass). */
function gameOf(size, moves) {
  const g = new Game(size);
  for (const m of moves) {
    const r = m === PASS ? g.pass() : g.play(m);
    assert.ok(r.ok, `move ${m}: ${r.reason}`);
  }
  return g;
}

/** Empty points of a game, best first as the engine would rank them: here by descending index. */
const emptyDesc = (g) => [...g.board.keys()].filter((p) => !g.board[p]).reverse();

/** A fact in the plan-1 shape. */
const fact = (concept, color, key, severity = 0, moves) => ({ concept, color, points: [key], key, severity, ...(moves ? { moves } : {}) });

/**
 * Stub of factsForMove: `byMove` maps a candidate to its facts for the side to move; calls of
 * the last mover (the last-move facts) get `last`. Records every call.
 */
function stubFacts(toPlay, byMove, last = []) {
  const calls = [];
  const fn = (pos, m, color, opts) => {
    calls.push({ pos, m, color, opts });
    if (color !== toPlay) return last.map((f) => ({ ...f }));
    return (byMove.get(m) ?? []).map((f) => ({ ...f }));
  };
  fn.calls = calls;
  fn.candidates = () => calls.filter((c) => c.color === toPlay).map((c) => c.m);
  return fn;
}

const noThreats = () => [];
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('planMove: an unknown concept gives no prior and is reported notKnown', () => {
  const g = gameOf(9, [20, 60, 40]);
  const facts = stubFacts(g.toPlay, new Map([[30, [fact('extend', 2, 30, 2)]], [31, [fact('capture', 2, 31, 1)]]]));
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30, 31], known: new Set(['capture']), facts, threats: noThreats });
  assert.equal(plan.priors.has(30), false);
  assert.ok(plan.priors.has(31));
  assert.deepEqual(plan.missedFacts.notKnown.map((f) => f.concept), ['extend']);
  assert.deepEqual(plan.missedFacts.slipped, []);
  assert.deepEqual(plan.seen, ['capture', 'extend']);
});

test('planMove: bonus and penalty give the formula\'s value and weight', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const facts = stubFacts(c, new Map([
    [30, [fact('capture', c, 30, 3)]],
    [31, [fact('self-atari', c, 31, 3)]],
    [32, [fact('capture', c, 32, 3), fact('self-atari', c, 32, 3)]],
  ]));
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30, 31, 32], known: new Set(['capture', 'self-atari']), facts, threats: noThreats });
  assert.equal(PRIOR_VISITS, 40);
  const [v30, w30] = plan.priors.get(30);
  const [v31, w31] = plan.priors.get(31);
  const [v32, w32] = plan.priors.get(32);
  assert.ok(close(v30, PRIOR_VALUE.bonus) && close(w30, Math.min(108, PRIOR_CAP)), `${v30} ${w30}`);
  assert.ok(close(v31, PRIOR_VALUE.penalty) && close(w31, Math.min(96, PRIOR_CAP)), `${v31} ${w31}`);
  assert.ok(close(w32, Math.min(204, PRIOR_CAP)) && close(v32, (0.9 * 108 + 0.05 * 96) / 204), `${v32} ${w32}`);
});

test('planMove: an opponent-coloured bonus fact lowers the prior', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const facts = stubFacts(c, new Map([
    [30, [fact('ladder', 3 - c, 30, 3, [31, 39])]],
    [31, [fact('self-atari', 3 - c, 31, 3)]],
    [32, [fact('capture', c, 32, 1), fact('ladder', 3 - c, 32, 3, [31])]],
  ]));
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30, 31, 32], known: new Set(['ladder', 'self-atari', 'capture']), facts, threats: noThreats });
  const [v30, w30] = plan.priors.get(30);
  assert.ok(close(v30, PRIOR_VALUE.penalty) && close(w30, Math.min(96, PRIOR_CAP)), `${v30} ${w30}`);
  assert.equal(plan.priors.has(31), false);
  const [v32] = plan.priors.get(32);
  assert.ok(close(v32, (0.9 * 72 + 0.05 * 96) / (72 + 96)), `${v32}`);
});

/** Many known facts under heavy load, so a novice slips on some. */
function heavy(g) {
  const c = g.toPlay;
  const byMove = new Map();
  const ranked = emptyDesc(g).slice(0, 12);
  for (const m of ranked) byMove.set(m, [fact('capture', c, m, 2, [m, 0, 1, 2, 3, 4]), fact('atari', c, m, 1, [m]), fact('extend', 3 - c, m, 4, [m, 1])]);
  const threats = (_pos, color) => [fact('atari', 3 - color, 0, 1), fact('net', 3 - color, 1, 2), fact('ladder', 3 - color, 2, 3)];
  return { byMove, ranked, threats, known: new Set(['capture', 'atari', 'extend']) };
}

test('planMove: slips replay exactly', () => {
  const base = randomGame(9, 50, 21);
  const outcomes = new Set();
  for (let ply = 30; ply < 50; ply++) {
    const g = gameOf(9, base.moves.slice(0, ply).map((m) => m.idx));
    const h = heavy(g);
    const run = (byMove) => planMove(g, NOVICE, { gameSeed: 77, ranked: h.ranked, known: h.known, facts: stubFacts(g.toPlay, byMove), threats: h.threats });
    const a = run(h.byMove);
    const b = run(h.byMove);
    assert.deepEqual(a.missedFacts, b.missedFacts);
    assert.deepEqual(a.priors, b.priors);
    const reversed = new Map([...h.byMove].map(([m, fs]) => [m, fs.slice().reverse()]));
    const r = run(reversed);
    assert.deepEqual(r.missedFacts, a.missedFacts, `ply ${ply} reversed`);
    assert.deepEqual(r.priors, a.priors, `ply ${ply} reversed`);
    outcomes.add(JSON.stringify(a.missedFacts.slipped.map((f) => [f.concept, f.key])));
  }
  assert.ok(outcomes.size > 1, 'slips never changed over 20 plies');
});

test('planMove: slipped facts give no prior', () => {
  const g = randomGame(9, 40, 22);
  const c = g.toPlay;
  const ranked = emptyDesc(g).slice(0, 20);
  const byMove = new Map(ranked.map((m) => [m, [fact('capture', c, m, 1, [m, 0, 1, 2, 3, 4, 5, 6])]]));
  const threats = (_pos, color) => [1, 2, 3, 4].map((k) => fact('atari', 3 - color, k, 1));
  const plan = planMove(g, NOVICE, { gameSeed: 5, ranked, known: new Set(['capture']), facts: stubFacts(c, byMove), threats });
  assert.ok(plan.missedFacts.slipped.length > 0, 'no slip under heavy load');
  assert.ok(plan.priors.size > 0, 'every fact slipped');
  for (const f of plan.missedFacts.slipped) assert.equal(plan.priors.has(f.key), false, `slipped ${f.key} has a prior`);
  assert.equal(plan.priors.size + plan.missedFacts.slipped.length, ranked.length);
});

test('planMove: ALWAYS_KNOWN is known at level 1', () => {
  assert.deepEqual([...ALWAYS_KNOWN].sort(), ['atari', 'capture', 'liberty', 'territory']);
  for (let seed = 0; seed < 200; seed++) {
    const known = knownFor({ rating: -900 }, seed);
    for (const id of ALWAYS_KNOWN) assert.ok(known.has(id), `seed ${seed}: ${id}`);
  }
});

test('planMove: candidate order', () => {
  // Note: Black 20, White 60, Black 40; White to move.
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const last = [fact('atari', 1, 50, 1, [51]), fact('capture', 1, 10, 5, [11])];
  const facts = stubFacts(c, new Map(), last);
  const threats = (_pos, color) => (color === c
    ? [fact('atari', 1, 70, 2, [71])]
    : [fact('net', 2, 5, 3, [6]), fact('ladder', 2, 7, 9, [7])]);
  const ranked = emptyDesc(g).filter((p) => p !== 10);
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked, known: new Set(), facts, threats });
  const lastCall = facts.calls.find((x) => x.color !== c);
  assert.equal(lastCall.m, 40);
  assert.equal(lastCall.pos.board[40], 0, 'last-move facts read on the board before the last move');
  assert.equal(lastCall.pos.toPlay, 1);
  const expected = [11, 51, 50, 70, 71, 7, 5, 6, 30, 31, 32, 39, 41, 48, 49, 52, 59, 61, 68, 69, 80, 79, 78, 77];
  assert.deepEqual(facts.candidates(), expected);
  assert.equal(plan.covered, 24);
  assert.equal(new Set(facts.candidates()).size, 24);
  assert.ok(facts.calls.every((x) => x.opts.only === ROOT_IDS[9]));
});

test('planMove: only candidatesFor candidates are read', () => {
  const g = gameOf(19, [60, 300, 72, 288]);
  const facts = stubFacts(g.toPlay, new Map());
  const plan = planMove(g, NOVICE, { gameSeed: 3, ranked: emptyDesc(g), known: new Set(), facts, threats: noThreats });
  assert.equal(candidatesFor(NOVICE, 19), 22);
  assert.equal(facts.candidates().length, 22);
  assert.equal(plan.covered, 22);
});

test('planMove: the deadline cuts the candidate list', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  let clock = 0;
  const ranked = emptyDesc(g);
  const byMove = new Map(ranked.map((m) => [m, [fact('capture', c, m, 1)]]));
  const base = stubFacts(c, byMove);
  const facts = (...a) => { clock += 10; return base(...a); };
  // Note: deadline = 0 + 0.3 * 100 = 30; the clock passes it after three reads.
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked, known: new Set(['capture']), facts, threats: noThreats, t0: 0, budget: 100, now: () => clock });
  assert.ok(plan.covered < 24);
  assert.equal(base.candidates().length, plan.covered);
  assert.equal(plan.priors.size, plan.covered);
});

test('planMove: threat kinds come from THREAT_KINDS', () => {
  const g = gameOf(9, [20, 60, 40]);
  const facts = stubFacts(g.toPlay, new Map());
  const keys = THREAT_KINDS.map((_, i) => 72 + i);
  const threats = (_pos, color) => (color === g.toPlay ? THREAT_KINDS.map((k, i) => fact(k, 3 - color, keys[i], 1)) : []);
  planMove(g, SHARP, { gameSeed: 1, ranked: emptyDesc(g), known: new Set(), facts, threats });
  for (const k of keys) assert.ok(facts.candidates().includes(k), `threat key ${k}`);
});

test('planMove: load inputs', () => {
  // Note: X at 0 is in atari, O at 1 and X at 80 have two liberties: three weak chains, counted near each fact's key.
  const g = new Game(9);
  g.board[0] = 1; g.board[1] = 2; g.board[80] = 1;
  g.moves.push({ color: 1, idx: 80, captured: [] });
  g.toPlay = 2;
  const withPass = new Game(9);
  withPass.board.set(g.board);
  withPass.moves.push({ color: 1, idx: 80, captured: [] }, { color: 2, idx: PASS, captured: [] });
  withPass.toPlay = 1;
  const cheb = (a, b) => Math.max(Math.abs((a % 9) - (b % 9)), Math.abs(Math.floor(a / 9) - Math.floor(b / 9)));
  const threats = (_pos, color) => (color === 2 ? [fact('atari', 1, 1, 1, [10])] : [fact('atari', 2, 0, 1, [9]), fact('net', 2, 80, 1, [71])]);
  // Note: weak chains at 0, 1 and 80; known threat facts (atari) at 1 and 0; the net at 80 is not known.
  const near = (key, pts) => pts.filter((q) => cheb(q, key) <= 3).length;
  const check = (game, last) => {
    const c = game.toPlay;
    const ranked = emptyDesc(game).slice(0, 20);
    const byMove = new Map(ranked.map((m, i) => [m, [fact('capture', c, m, 1, Array(i % 7).fill(m)), fact('extend', c, m, 2)]]));
    const loadFor = (wg, dist, th = (f) => near(f.key, [0, 1])) => (f) => ({ depth: f.moves?.length ?? 0, weakGroups: wg(f), threats: th(f), distance: dist(f) });
    const local = (f) => near(f.key, [0, 1, 80]);
    const right = loadFor(local, (f) => (last === PASS ? 0 : cheb(last, f.key)));
    const all = ranked.flatMap((m) => byMove.get(m));
    const slipKeys = (lf, seed) => slipFacts(all, lf, -900, sideSeed(seed, c), game.moves.length).slipped.map((f) => `${f.concept}@${f.key}`).sort();
    // Note: pick a game seed where a wrong weak-group count or distance changes the outcome.
    let gameSeed = 0;
    for (; gameSeed < 500; gameSeed++) {
      const want = slipKeys(right, gameSeed).join();
      if (want !== slipKeys(loadFor(() => 3, (f) => right(f).distance), gameSeed).join()
        && want !== slipKeys(loadFor(local, (f) => (last === PASS ? cheb(80, f.key) : 0)), gameSeed).join()
        && want !== slipKeys(loadFor(local, (f) => right(f).distance, local), gameSeed).join()) break;
    }
    assert.ok(gameSeed < 500, 'no discriminating seed');
    const plan = planMove(game, NOVICE, { gameSeed, ranked, known: new Set(['capture', 'extend', 'atari']), facts: stubFacts(c, byMove), threats });
    assert.deepEqual(plan.missedFacts.slipped.map((f) => `${f.concept}@${f.key}`).sort(), slipKeys(right, gameSeed));
  };
  check(g, 80);
  check(withPass, PASS);
});

test('planMove: a pass, an empty board and a full board give no exception and no priors', () => {
  const empty = new Game(9);
  const p0 = planMove(empty, NOVICE, { gameSeed: 1, ranked: emptyDesc(empty) });
  assert.equal(p0.priors.size, 0);
  assert.deepEqual(p0.missedFacts, { notKnown: [], slipped: [] });
  assert.deepEqual(missedFor(p0, 40, 1), { notKnown: [], slipped: [] });
  const passed = gameOf(9, [PASS]);
  const p1 = planMove(passed, NOVICE, { gameSeed: 1, ranked: emptyDesc(passed) });
  assert.equal(p1.priors.size, 0);
  assert.deepEqual(missedFor(p1, PASS, 2), { notKnown: [], slipped: [] });
  const full = new Game(9);
  full.board.fill(1);
  full.board[0] = 0;
  full.moves.push({ color: 2, idx: PASS, captured: [] });
  const p2 = planMove(full, NOVICE, { gameSeed: 1, ranked: [] });
  assert.equal(p2.priors.size, 0);
  assert.equal(p2.covered, 0);
  const mid = randomGame(9, 30, 31);
  mid.pass();
  assert.doesNotThrow(() => planMove(mid, NOVICE, { gameSeed: 1, ranked: emptyDesc(mid) }));
});

test('planMove: the game is unchanged', () => {
  const g = randomGame(13, 60, 32);
  const board = g.board.slice();
  const n = g.moves.length;
  const lastCaptured = g.lastMove.captured.slice();
  const plan = planMove(g, NOVICE, { gameSeed: 9, ranked: emptyDesc(g) });
  assert.deepEqual(g.board, board);
  assert.equal(g.moves.length, n);
  assert.deepEqual(g.lastMove.captured, lastCaptured);
  assert.ok(plan.covered > 0);
  assert.ok(plan.factsMs >= 0);
});

test('missedFor: a concept applied on the chosen move is left out', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const facts = stubFacts(c, new Map([
    [30, [fact('extend', c, 30, 1)]],
    [31, [fact('extend', c, 31, 1), fact('self-atari', c, 31, 1)]],
    [32, [fact('ladder', 3 - c, 32, 1, [41])]],
  ]));
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30, 31, 32, 33], known: new Set(['capture']), facts, threats: noThreats });
  assert.deepEqual(missedFor(plan, 30, c), { notKnown: [], slipped: [] });
  assert.deepEqual(missedFor(plan, 33, c), { notKnown: ['extend'], slipped: [] });
});

test('missedFor: a penalty or a hand-over counts only on the chosen move', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const facts = stubFacts(c, new Map([
    [30, [fact('extend', c, 30, 1)]],
    [31, [fact('extend', c, 31, 1), fact('self-atari', c, 31, 1)]],
    [32, [fact('ladder', 3 - c, 32, 1, [41])]],
  ]));
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30, 31, 32, 33], known: new Set(['capture']), facts, threats: noThreats });
  assert.deepEqual(missedFor(plan, 31, c), { notKnown: ['self-atari'], slipped: [] });
  assert.deepEqual(missedFor(plan, 32, c), { notKnown: ['extend', 'ladder'], slipped: [] });
  assert.equal(missedFor(plan, 30, c).notKnown.includes('ladder'), false);
});

test('planMove: slips differ between level 1 and level 5 on dense 19x19 (calibration guard)', () => {
  // Note: A calibration guard owned by Tasks 6-8; a new detector may shift it without a bug here.
  const fx = JSON.parse(readFileSync(new URL('./goban-fixture-19x19.json', import.meta.url), 'utf8'));
  const share = (rating) => {
    let slipped = 0;
    let all = 0;
    for (const n of [100, 150, 200]) {
      const g = gameOf(19, fx.moves.slice(0, n));
      const ranked = [...g.board.keys()].filter((p) => g.isLegal(p));
      for (let gameSeed = 1; gameSeed <= 3; gameSeed++) {
        const plan = planMove(g, { rating, time: { 19: 1e9 } }, { gameSeed, ranked, known: 'all' });
        slipped += plan.missedFacts.slipped.length;
        all += [...plan.facts.values()].flat().length;
      }
    }
    return slipped / all;
  };
  const s1 = share(-900);
  const s5 = share(600);
  // Note: The bound on level 5's share lives in the speed bench (scripts/goban-cpu-speed.mjs).
  assert.ok(s1 - s5 >= 0.25, `level 1 ${s1.toFixed(3)}, level 5 ${s5.toFixed(3)}`);
});

// ---- Task 4: root priors in the search and chooseMove ----

import { LEVELS } from '../public/goban/js/ai.js';
import { fromGame } from '../public/goban/js/knowledge/position.js';
import { ladderOf } from '../public/goban/js/knowledge/detectors/util.js';

/** Spec 9.3 test level: playout-capped, no noise. */
const LADDER_LEVEL = { id: 0, name: 'ladder', rating: 500, skill: 500, playouts: 400, time: { 9: 1e9, 13: 1e9, 19: 1e9 }, noise: 0, topK: 1, resign: false };
const xy = (x, y) => y * 9 + x;
/** White's escape at E6 out of Black's atari at F5. */
const ESCAPE = xy(4, 3);

/**
 * The `ladder` entry's diagram (Black D6, D5, E4; White E5) with Black's atari at F5 played:
 * White to move, E5 has one liberty at E6. `breaker` puts a White stone at G7 on the ladder's path.
 */
function ladderGame(breaker) {
  return gameOf(9, [xy(3, 3), xy(4, 4), xy(3, 4), breaker ? xy(6, 2) : PASS, xy(4, 5), PASS, xy(5, 4)]);
}

/** The ladder's verdict after White runs out at E6. */
function ladderAfterEscape(g) {
  const g1 = g.clone();
  assert.ok(g1.play(ESCAPE).ok);
  return ladderOf(fromGame(g1), ESCAPE).verdict;
}

const withLadder = new Set(ROOT_IDS[9]);

/** Escapes out of 7 seeds for `known`; checks that each escape reports `ladder` as notKnown when `blind`. */
function escapes(g, lvl, known, blind) {
  let n = 0;
  for (let seed = 1; seed <= 7; seed++) {
    const r = chooseMove(g, lvl, { seed, known });
    if (r.move !== ESCAPE) continue;
    n++;
    if (blind) assert.ok(r.missed.notKnown.includes('ladder'), `seed ${seed}: ${JSON.stringify(r.missed)}`);
  }
  return n;
}

test('9.3: a slip-free level that knows ladders does not run the ladder out', () => {
  const g = ladderGame(false);
  assert.equal(ladderAfterEscape(g), 'yes');
  const lvl = { ...LADDER_LEVEL, rating: 1e6, skill: 1e6 };
  const sharp = escapes(g, lvl, new Set([...ALWAYS_KNOWN, 'ladder']), false);
  assert.equal(sharp, 0, `with ladder: ${sharp} of 7 escape`);
});

test('9.3: a slip-free level that knows ladders does not run out at 3000 and 8000 playouts', () => {
  const g = ladderGame(false);
  const known = new Set([...ALWAYS_KNOWN, 'ladder']);
  for (const playouts of [3000, 8000]) {
    const lvl = { ...LADDER_LEVEL, rating: 1e6, skill: 1e6, playouts };
    let n = 0;
    for (let seed = 1; seed <= 10; seed++) if (chooseMove(g, lvl, { seed, known }).move === ESCAPE) n++;
    assert.ok(n <= 1, `${playouts} playouts: ${n} of 10 escape`);
  }
});

test('priorScale: prior visits scale with the level\'s playout budget', () => {
  // Note: sqrt(P / 100) with P = min(playouts, PLAYOUT_RATE * time), rounded to 0.01.
  const expected = {
    9: [3.46, 5, 7.75, 8.94, 8.94],
    13: [3.46, 5, 7.75, 8.9, 8.9],
    19: [3.46, 5, 5.8, 5.8, 5.8],
  };
  for (const size of [9, 13, 19]) {
    assert.deepEqual(LEVELS.map((l) => Math.round(priorScale(l, size) * 100) / 100), expected[size], `${size}x${size}`);
  }
  assert.equal(priorScale({ rating: 0, time: { 9: 1e9 } }, 9), 1, 'a level without playouts keeps scale 1');
  assert.equal(priorScale({ ...LEVELS[4], time: { 9: 1e9, 13: 1e9, 19: 1e9 }, playouts: 400 }, 9), 2);
});

test('ladder: with a breaker the level that knows ladders does escape', () => {
  const g = ladderGame(true);
  assert.equal(ladderAfterEscape(g), 'no');
  let escapes = 0;
  for (let seed = 1; seed <= 7; seed++) if (chooseMove(g, LADDER_LEVEL, { seed, known: withLadder }).move === ESCAPE) escapes++;
  assert.ok(escapes >= 5, `with a breaker: ${escapes} of 7 escape`);
});

/** A copy of a level capped by playouts, so a run replays draw for draw. */
const capped = (lvl, playouts = 150) => ({ ...lvl, playouts, time: { 9: 1e9, 13: 1e9, 19: 1e9 } });

/** Plays `plies` CPU moves on 9x9 and returns each result. */
function selfPlay(lvl, plies, optsFor) {
  const g = new Game(9);
  const out = [];
  while (g.moves.length < plies && !g.over) {
    const color = g.toPlay;
    const r = chooseMove(g, lvl, optsFor(g.moves.length));
    out.push({ ...r, color });
    if (r.move === 'resign') break;
    assert.ok((r.move === PASS ? g.pass() : g.play(r.move)).ok, `ply ${g.moves.length}: ${r.move}`);
  }
  return out;
}

test('chooseMove: notKnown concepts are outside the known set', () => {
  const lvl = capped(LEVELS[1], 100);
  const results = selfPlay(lvl, 10, (ply) => ({ seed: ply, gameSeed: 42 }));
  assert.equal(results.length, 10);
  assert.ok(results.some((r) => r.missed.notKnown.length > 0), 'no notKnown reported at all');
  for (const r of results) {
    const known = knownFor(lvl, sideSeed(42, r.color));
    for (const id of r.missed.notKnown) {
      assert.equal(known.has(id), false, id);
      assert.equal(ALWAYS_KNOWN.has(id), false, id);
    }
  }
});

test('chooseMove: one game seed replays missed and moves', () => {
  const lvl = capped(LEVELS[0], 100);
  const run = () => selfPlay(lvl, 10, (ply) => ({ seed: 1000 + ply, gameSeed: 7 })).map((r) => ({ move: r.move, missed: r.missed, seen: r.seen }));
  assert.deepEqual(run(), run());
});

test('chooseMove: without gameSeed it uses seed', () => {
  const g = randomGame(9, 20, 11);
  const lvl = capped(LEVELS[2]);
  const strip = ({ factsMs, stats, used, ...r }) => r;
  assert.deepEqual(strip(chooseMove(g, lvl, { seed: 3 })), strip(chooseMove(g, lvl, { seed: 3, gameSeed: 3 })));
});

/** The fields every chooseMove result carries. */
function assertReport(r, what) {
  assert.ok(Array.isArray(r.missed.notKnown) && Array.isArray(r.missed.slipped), what);
  assert.ok(Array.isArray(r.seen), what);
  assert.equal(typeof r.factsMs, 'number', what);
  assert.equal(typeof r.covered, 'number', what);
}

test('chooseMove: every return carries missed, seen, factsMs', () => {
  const over = gameOf(9, [PASS, PASS]);
  assert.ok(over.over);
  const r1 = chooseMove(over, 3, { seed: 1 });
  assertReport(r1, 'game over');
  assert.deepEqual([r1.missed, r1.seen, r1.factsMs, r1.covered], [{ notKnown: [], slipped: [] }, [], 0, 0]);

  // Note: The won board of goban-ai's pass test: Black 36 against 27 + 6.5, White has passed.
  const rows = Array.from({ length: 9 }, () => '....XO...');
  const won = new Game(9);
  rows.forEach((row, y) => [...row].forEach((c, x) => { won.board[y * 9 + x] = c === 'X' ? 1 : c === 'O' ? 2 : 0; }));
  for (let i = 0; i < 40; i++) won.moves.push({ color: i % 2 ? 2 : 1, idx: 0, captured: [] });
  won.toPlay = 2;
  won.pass();
  const r2 = chooseMove(won, 5, { seed: 2, timeMs: 400 });
  assert.equal(r2.move, PASS);
  assertReport(r2, 'pass decision');
  assert.deepEqual([r2.missed, r2.seen, r2.factsMs, r2.covered], [{ notKnown: [], slipped: [] }, [], 0, 0]);

  const r3 = chooseMove(randomGame(9, 20, 11), capped(LEVELS[2]), { seed: 3 });
  assertReport(r3, 'normal move');
  assert.ok(r3.covered > 0 && r3.seen.length > 0, JSON.stringify({ covered: r3.covered, seen: r3.seen }));
  assert.deepEqual([r1.factCounts, r2.factCounts], [{}, {}], 'early returns have empty factCounts');
  assert.equal(typeof r3.factCounts, 'object');
  for (const [id, c] of Object.entries(r3.factCounts)) {
    assert.ok(r3.seen.includes(id) && c.known >= 0 && c.slipped >= 0, `factCounts ${id}`);
  }
  const off = chooseMove(randomGame(9, 20, 11), capped(LEVELS[2]), { seed: 3, knowledge: false });
  assert.deepEqual(off.factCounts, {}, 'knowledge off has empty factCounts');
});

test('chooseMove: knowledge false skips the root step', () => {
  const g = randomGame(9, 20, 11);
  const r = chooseMove(g, capped(LEVELS[2]), { seed: 3, knowledge: false });
  assert.deepEqual([r.missed, r.seen, r.factsMs, r.covered], [{ notKnown: [], slipped: [] }, [], 0, 0]);
  const ladder = ladderGame(false);
  const off = [];
  const on = [];
  for (let seed = 1; seed <= 3; seed++) {
    off.push(chooseMove(ladder, LADDER_LEVEL, { seed, known: withLadder, knowledge: false }).move);
    on.push(chooseMove(ladder, LADDER_LEVEL, { seed, known: withLadder }).move);
  }
  assert.notDeepEqual(off, on, 'knowledge: false must ignore what the level knows');
});

test('estimateDead and analyse: unchanged by a chooseMove before them', () => {
  const g = randomGame(9, 50, 12);
  const read = () => {
    const a = analyse(g, { seed: 5, playouts: 300, timeMs: 1e9 });
    return { winrate: a.winrate, ownership: [...a.ownership], dead: [...estimateDead(g, { seed: 4, playouts: 200 })] };
  };
  const before = read();
  chooseMove(g, capped(LEVELS[2]), { known: new Set(), seed: 1 });
  chooseMove(g, capped(LEVELS[2]), { seed: 1 });
  assert.deepEqual(read(), before);
});

test('legality: random known sets', () => {
  const ids = [...ROOT_IDS[9]];
  for (let gameNo = 0; gameNo < 3; gameNo++) {
    const rng = makeRng(500 + gameNo);
    const knownBy = { 1: new Set(ids.filter(() => rng() < 0.5)), 2: new Set(ids.filter(() => rng() < 0.5)) };
    const g = new Game(9);
    let seed = gameNo * 1000;
    while (!g.over && g.moves.length < 40) {
      const r = chooseMove(g, capped(LEVELS[g.moves.length % 3], 80), { seed: seed++, known: knownBy[g.toPlay] });
      if (r.move === 'resign') break;
      assert.ok(r.move === PASS || g.isLegal(r.move), `illegal move ${r.move} at ply ${g.moves.length}`);
      assert.ok((r.move === PASS ? g.pass() : g.play(r.move)).ok);
    }
  }
});

test('levels: the top level keeps the skill its root knowledge was measured with', () => {
  assert.equal(LEVELS[4].skill, 500);
  for (const l of LEVELS.slice(0, 4)) assert.equal(l.skill, undefined, l.name);
});

test('planMove: stacked facts on a ko capture stay under PRIOR_CAP', () => {
  const rows = ['.XO......', 'XO.O.....', '.XO......', '.........', '......O..', '.........', '..X......', '.........', '.........'];
  const g = new Game(9);
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch !== '.') g.board[y * 9 + x] = ch === 'X' ? 1 : 2; }));
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [11], known: 'all' });
  const fs = plan.facts.get(11);
  assert.ok(fs.some((f) => f.concept === 'ko') && fs.some((f) => f.concept === 'capture') && fs.length >= 3, fs.map((f) => f.concept).join());
  assert.ok(PRIOR_CAP * priorScale(LEVELS[0], 9) < LEVELS[0].playouts, 'one move outweighs level 1 playouts');
  const [, visits] = plan.priors.get(11);
  assert.equal(visits, PRIOR_CAP);
});

test('planMove: a chosen move that was not read is classified like a candidate', () => {
  const g = randomGame(9, 30, 41);
  const c = g.toPlay;
  const ranked = emptyDesc(g);
  const byMove = new Map(ranked.map((m) => [m, [fact('capture', c, m, 1, [m, 0, 1, 2, 3, 4]), fact('extend', c, m, 1), fact('self-atari', c, m, 1)]]));
  const threats = (_pos, color) => [1, 2, 3].map((k) => fact('atari', 3 - color, k, 1));
  const run = (cut) => {
    let clock = 0;
    const base = stubFacts(c, byMove);
    const facts = (...a) => { clock += 10; return base(...a); };
    return planMove(g, NOVICE, { gameSeed: 8, ranked, known: new Set(['capture']), facts, threats, ...(cut ? { t0: 0, budget: 100, now: () => clock } : {}) });
  };
  const full = run(false);
  const cut = run(true);
  assert.ok(cut.covered < full.covered);
  // Note: the read candidates keep their slip outcome under the cut.
  const tag = (list) => list.map((f) => `${f.concept}@${f.key}`).sort();
  const readSet = new Set(cut.facts.keys());
  assert.deepEqual(tag(cut.missedFacts.slipped), tag(full.missedFacts.slipped.filter((f) => readSet.has(f.key))));
  const unread = ranked.filter((m) => !cut.facts.has(m));
  const priorsBefore = new Map(cut.priors);
  for (const m of unread.slice(0, 6)) {
    assert.deepEqual(missedFor(cut, m, c), missedFor(full, m, c), `move ${m}`);
    assert.ok(missedFor(cut, m, c).notKnown.includes('self-atari'));
  }
  assert.deepEqual(cut.priors, priorsBefore, 'reading a chosen move adds no prior');
  assert.deepEqual(missedFor(cut, PASS, c), missedFor(full, PASS, c));
});

test('planMove: the game seed and the side choose the blind spots', () => {
  const level = { rating: -400 };
  const sets = new Set([1, 2, 3, 4, 5].map((gs) => [...knownFor(level, sideSeed(gs, 1))].sort().join()));
  assert.ok(sets.size > 1, 'every game seed knows the same');
  assert.notDeepEqual(knownFor(level, sideSeed(7, 1)), knownFor(level, sideSeed(7, 2)));
  const g = gameOf(9, [20, 60, 40]);
  assert.throws(() => planMove(g, NOVICE, { ranked: [30] }), TypeError);
});

test('planMove: a concept the level does not know gives no prior through the default known set', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const level = { rating: -900, time: NOVICE.time };
  const known = knownFor(level, sideSeed(3, c));
  const blind = [...ROOT_IDS[9]].find((id) => !known.has(id) && conceptById(id).effect.prior === 'bonus');
  assert.ok(blind, 'level 1 knows every bonus concept');
  const facts = stubFacts(c, new Map([[30, [fact(blind, c, 30, 2)]]]));
  const plan = planMove(g, level, { gameSeed: 3, ranked: [30], facts, threats: noThreats });
  assert.equal(plan.priors.has(30), false);
  assert.deepEqual(plan.missedFacts.notKnown.map((f) => f.concept), [blind]);
});

import { gameSeedOf } from '../public/goban/js/cpu-knowledge.js';

test('gameSeedOf: stable and spread', () => {
  assert.equal(gameSeedOf('abc'), gameSeedOf('abc'));
  assert.ok(Number.isInteger(gameSeedOf('abc')) && gameSeedOf('abc') >= 0 && gameSeedOf('abc') < 2 ** 32);
  const seeds = new Set();
  for (let i = 0; i < 1000; i++) seeds.add(gameSeedOf(`game-${i}`));
  assert.equal(seeds.size, 1000);
});

test('worker: passes gameSeed and returns missed', async () => {
  const level = { id: 9, name: 'T', rating: -400, skill: -400, playouts: 30, time: { 9: 5000, 13: 5000, 19: 5000 }, noise: 0, topK: 1, resign: false };
  const g = gameOf(9, [20, 60, 40, 30]);
  const direct = chooseMove(Game.fromJSON(g.toJSON()), level, { seed: 3, gameSeed: 9 });
  const out = [];
  const prev = globalThis.self;
  globalThis.self = { postMessage: (m) => out.push(m) };
  try {
    await import('../public/goban/js/ai-worker.js');
    self.onmessage({ data: { type: 'move', id: 1, game: g.toJSON(), level, seed: 3, gameSeed: 9 } });
  } finally {
    globalThis.self = prev;
  }
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'move');
  assert.equal(out[0].move, direct.move);
  assert.deepEqual(out[0].missed, direct.missed);
});

// ---- Task 7: time budgets hold ----

/** Real 9x9 game (level 4 against level 5 of the 2026-12-17 baseline), same list as the speed bench. */
const GAME_9 = [40, 49, 59, 50, 48, 39, 51, 42, 41, 58, 33, 32, 31, 30, 22, 60, 43, 47, 57, 68, 67, 59, 65, 76, 37, 56, 66, 64, 74, 73, 21, 20, 29, 38, 28, 10, 19, 11, 46, 55, 9, 45, 18, 52, 36, 44, 53, 42, 35, 23, 51, 0, 1, 42, 24, 14, 51, 2, 54, 42, 3, 0, 12, 51, 16, 13, 1, 25, 15, 26, 34, 62, 63];

/**
 * `seeds` timed moves of `level` from the 60-move position; one untimed move first (JIT warm-up).
 * @returns {{ms: number, factsMs: number, covered: number, playouts: number}[]}
 */
function timedMoves(size, moves, level, seeds) {
  const g = gameOf(size, moves.slice(0, 60));
  chooseMove(g, level, { seed: 0, timeMs: 100 });
  return seeds.map((seed) => {
    const t = performance.now();
    const r = chooseMove(g, level, { seed });
    return { ms: performance.now() - t, factsMs: r.factsMs, covered: r.covered, playouts: r.playouts };
  });
}

const FIXTURE_19 = JSON.parse(readFileSync(new URL('./goban-fixture-19x19.json', import.meta.url), 'utf8')).moves;

function withinBudget(runs, budget, label) {
  for (const { ms, factsMs, covered, playouts } of runs) {
    // Note: Without these a run that skipped the knowledge step would pass the time bounds.
    assert.ok(covered > 0 && playouts > 0, `${label}: the root step or the search did not run (covered ${covered}, playouts ${playouts})`);
    assert.ok(ms < 1.1 * budget, `${label}: ${Math.round(ms)} ms, load ${os.loadavg()[0].toFixed(1)}`);
    assert.ok(factsMs <= 0.25 * budget, `${label}: root step ${factsMs.toFixed(1)} ms is over 25 % of ${budget} ms`);
  }
}

test('time: the root step takes at most 25 % of the budget', () => {
  // Note: Levels 1, 3 and 5 on 9x9 and 19x19, one seed; the planned share is 20 %, the deadline 30 %.
  const sets = [[9, GAME_9], [19, FIXTURE_19]];
  for (const [size, moves] of sets) {
    for (const lvl of [LEVELS[0], LEVELS[2], LEVELS[4]]) {
      const [run] = timedMoves(size, moves, lvl, [1]);
      const budget = lvl.time[size];
      assert.ok(run.covered > 0, `L${lvl.id} ${size}x${size}: root step did not run`);
      assert.ok(run.factsMs <= 0.25 * budget, `L${lvl.id} ${size}x${size}: ${run.factsMs.toFixed(1)} ms of ${budget}`);
    }
  }
});

test('planMove: factCounts counts kept and slipped facts of known concepts on the candidates', () => {
  const g = randomGame(9, 30, 51);
  const c = g.toPlay;
  const ranked = emptyDesc(g);
  const byMove = new Map(ranked.map((m) => [m, [fact('ladder', c, m, 1, [m, 0, 1, 2, 3, 4]), fact('extend', c, m, 1), fact('hane', c, m, 1)]]));
  const threats = (_pos, color) => [1, 2, 3].map((k) => fact('atari', 3 - color, k, 1));
  let clock = 0;
  const base = stubFacts(c, byMove);
  const facts = (...a) => { clock += 10; return base(...a); };
  const plan = planMove(g, NOVICE, { gameSeed: 4, ranked, known: new Set(['ladder', 'extend']), facts, threats, t0: 0, budget: 100, now: () => clock });
  const want = {};
  const readFacts = [...plan.facts.values()].flat();
  const slip = new Set(plan.missedFacts.slipped);
  for (const f of readFacts) {
    if (f.concept === 'hane') continue;
    (want[f.concept] ??= { known: 0, slipped: 0 })[slip.has(f) ? 'slipped' : 'known']++;
  }
  assert.deepEqual(plan.factCounts, want);
  assert.ok(plan.factCounts.ladder.slipped > 0 && plan.factCounts.ladder.known + plan.factCounts.ladder.slipped === plan.covered);
  assert.equal(plan.factCounts.hane, undefined);
  const before = structuredClone(plan.factCounts);
  const unread = ranked.find((m) => !plan.facts.has(m));
  missedFor(plan, unread, c);
  assert.ok(plan.facts.has(unread));
  assert.deepEqual(plan.factCounts, before);
});

import { slipShare } from './goban-slip-share.mjs';

// ---- Task 3 fix round 4: supersede after slips ----

/** Facts of a throw-in on point 30, unsuperseded, as factsForMove gives them with `supersede: false`. */
const throwInFacts = (c) => [fact('throw-in', c, 30, 1, [31]), fact('self-atari', c, 30, 1)];

test('planMove: facts are read unsuperseded', () => {
  const g = gameOf(9, [20, 60, 40]);
  const facts = stubFacts(g.toPlay, new Map([[30, throwInFacts(g.toPlay)]]));
  planMove(g, SHARP, { gameSeed: 1, ranked: [30], known: 'all', facts, threats: noThreats });
  assert.ok(facts.calls.length > 0 && facts.calls.every((x) => x.opts.supersede === false));
});

test('planMove: a level that knows self-atari but not throw-in gets the penalty on a throw-in point', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30], known: new Set(['self-atari']), facts: stubFacts(c, new Map([[30, throwInFacts(c)]])), threats: noThreats });
  assert.equal(plan.priors.get(30)[0], PRIOR_VALUE.penalty);
  assert.deepEqual(plan.missedFacts.notKnown.map((f) => f.concept), ['throw-in']);
});

test('planMove: a level that knows throw-in gets the bonus without the self-atari penalty', () => {
  const g = gameOf(9, [20, 60, 40]);
  const c = g.toPlay;
  for (const known of [new Set(['self-atari', 'throw-in']), new Set(['throw-in'])]) {
    const plan = planMove(g, SHARP, { gameSeed: 1, ranked: [30], known, facts: stubFacts(c, new Map([[30, throwInFacts(c)]])), threats: noThreats });
    const [v, w] = plan.priors.get(30);
    assert.equal(v, PRIOR_VALUE.bonus);
    assert.ok(close(w, 0.7 * PRIOR_VISITS * 2), String(w));
    assert.deepEqual(missedFor(plan, 30, c), { notKnown: [], slipped: [] }, [...known].join());
  }
});

test('planMove: when the throw-in slips the self-atari penalty is back, and it replays', () => {
  const g = randomGame(9, 40, 61);
  const c = g.toPlay;
  const ranked = emptyDesc(g).slice(0, 1);
  const m = ranked[0];
  const byMove = new Map([[m, [fact('throw-in', c, m, 1, [0, 1, 2, 3, 4, 5]), fact('self-atari', c, m, 1)]]]);
  const threats = (_pos, color) => [1, 2, 3, 4].map((k) => fact('atari', 3 - color, k, 1));
  const run = (gameSeed) => planMove(g, NOVICE, { gameSeed, ranked, known: new Set(['self-atari', 'throw-in']), facts: stubFacts(c, byMove), threats });
  let found = 0;
  for (let gameSeed = 1; gameSeed < 400 && !found; gameSeed++) {
    const plan = run(gameSeed);
    const n = plan.factCounts;
    // Note: a slipped self-atari under a slipped throw-in is not reported, so read the slip outcomes from factCounts.
    if (n['throw-in']?.slipped === 1 && n['self-atari']?.known === 1) {
      assert.equal(plan.priors.get(m)[0], PRIOR_VALUE.penalty);
      assert.deepEqual(run(gameSeed).priors, plan.priors);
      assert.deepEqual(run(gameSeed).missedFacts, plan.missedFacts);
      found = gameSeed;
    }
  }
  assert.ok(found, 'no seed where only the throw-in slips');
});
