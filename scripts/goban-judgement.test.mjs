import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../public/goban/js/rules.js';
import { scoreJapanese } from '../public/goban/js/scoring.js';
import { fromGame, fromRows } from '../public/goban/js/knowledge/position.js';
import * as modelModule from '../public/goban/js/knowledge/model.js';
import {
  judge, winChanceOf, deadStones, JUDGE, judgementCacheStats, clearJudgementCache,
} from '../public/goban/js/knowledge/judgement.js';

const { buildModel, updateModel } = modelModule;
// Note: plan 1 Task 7 adds `statusOf` to model.js; until then the tests on the real reader are skipped.
const realStatusOf = modelModule.statusOf;
const noStatusOf = typeof realStatusOf !== 'function'
  ? 'model.js does not export statusOf yet (plan 1 Task 7)'
  : false;

const idx = (x, y) => y * 9 + x;

/** A finished 9x9 game from rows: X black, O white, . empty. */
function gameOf(rows, captures = { 1: 0, 2: 0 }) {
  const g = new Game(rows.length, 6.5);
  rows.forEach((r, y) => [...r].forEach((c, x) => {
    g.board[y * rows.length + x] = c === 'X' ? 1 : c === 'O' ? 2 : 0;
  }));
  g.captures = { 1: captures[1], 2: captures[2] };
  return g;
}

/**
 * A status seam: groups with a stone in `dead` are dead, in `seki` are seki,
 * every other group is alive. Records the options of every call.
 */
function seam({ dead = [], seki = [], unknown = [], unsettled = [], ko = [] } = {}) {
  const calls = [];
  const lists = { dead, seki, unknown, unsettled, ko };
  const fn = (model, id, opts) => {
    calls.push(opts);
    const g = model.groups[id];
    const hit = Object.keys(lists).find((k) => g.stones.some((s) => lists[k].includes(s)));
    return { status: hit || 'alive', by: 'none' };
  };
  fn.calls = calls;
  return fn;
}

const modelOf = (game) => buildModel(fromGame(game), game.captures);

const rulesDiff = (game, dead = new Set()) => {
  const s = scoreJapanese(game, dead);
  return { diff: s.black.total - s.white.total, owner: s.owner };
};

/** Checks that the part values add up to the score and no point is in two parts. */
const KINDS = ['komi', 'captures', 'group', 'region', 'influence'];

function assertPartsAddUp(j) {
  // Note: parts run in the order of the kind union, then by smallest point.
  for (let i = 1; i < j.parts.length; i++) {
    const a = j.parts[i - 1];
    const b = j.parts[i];
    const order = KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind);
    assert.ok(order < 0 || (order === 0 && !(a.points.length && b.points.length && a.points[0] > b.points[0])), `part order at ${i}`);
  }
  const sum = j.parts.reduce((a, p) => a + p.value, 0);
  assert.ok(Math.abs(sum - j.score) < 1e-9, `parts sum ${sum} vs score ${j.score}`);
  const seen = new Set();
  for (const part of j.parts) {
    for (const p of part.points) {
      assert.ok(!seen.has(p), `point ${p} in two parts`);
      seen.add(p);
    }
  }
}

/** Owner equals the rules on every empty point and dead stone. */
function assertOwnerEqualsRules(game, j, owner, dead = new Set()) {
  for (let p = 0; p < game.board.length; p++) {
    if (game.board[p] && !dead.has(p)) continue;
    const want = owner[p] === 1 ? 1 : owner[p] === 2 ? -1 : 0;
    assert.equal(j.points[p], want, `owner at ${p}`);
  }
}

// Note: Black owns the left side, White the right; both walls live.
const TERRITORY = [
  '....XO...',
  '....XO...',
  '...XXO...',
  '...XOO...',
  '...XO....',
  '...XO....',
  '...XXO...',
  '....XO...',
  '....XO...',
];

// Note: the same with two dead white stones inside Black's area.
const DEAD_TWO = TERRITORY.map((r, y) => (y === 4 || y === 5 ? `.O${r.slice(2)}` : r));
const DEAD_TWO_POINTS = [idx(1, 4), idx(1, 5)];

// Note: corner seki, the black and white inner groups share the liberties (1,0) and (1,1).
const SEKI_SHARED = [
  'X.OX.....',
  'X.OX.....',
  'XXOX.....',
  'OOXX.....',
  '.OX......',
  '.OX......',
  '.OX......',
  '.OX......',
  '.OX......',
];
const SEKI_SHARED_GROUPS = [idx(0, 0), idx(2, 0)];

// Note: one-eye seki, each inner group has one eye, (0,0) and (4,0), and they share (2,0).
const SEKI_ONE_EYE = [
  '.X.O.OX..',
  'XXOOOOX..',
  'OOOXXXX..',
  'XXXX.....',
  '.........',
  '.........',
  '.........',
  '.........',
  '.........',
];
const SEKI_ONE_EYE_GROUPS = [idx(1, 0), idx(3, 0)];

// Note: three single dame points at x 4, rows 0, 2 and 4, and a two-point string at rows 6 and 7.
const DAME = [
  '...X.O...',
  '...XXO...',
  '...X.O...',
  '...XOO...',
  '...X.O...',
  '...XXO...',
  '...X.O...',
  '...X.O...',
  '...XOO...',
];
const DAME_POINTS = [idx(4, 0), idx(4, 2), idx(4, 4), idx(4, 6), idx(4, 7)];

// Note: three dead white stones in atari at row 4, their last liberty (2,5) next to Black's wall.
const CAPTURE_WALL = [
  '....XO...',
  '....XO...',
  '...XXO...',
  'XXXXOO...',
  'OOOXO....',
  'XX.XO....',
  '...XXO...',
  '....XO...',
  '....XO...',
];
const CAPTURE_WALL_DEAD = [idx(0, 4), idx(1, 4), idx(2, 4)];

// Note: three dead white stones on the top edge, their last liberty (3,0) is a dame point.
const CAPTURE_DAME = [
  'OOO.O....',
  'XXXXO....',
  '...XO....',
  '...XO....',
  '...XO....',
  '...XO....',
  '...XO....',
  '...XO....',
  '...XO....',
];
const CAPTURE_DAME_DEAD = [idx(0, 0), idx(1, 0), idx(2, 0)];

test('empty board scores minus komi', () => {
  for (const size of [9, 13, 19]) {
    const game = new Game(size, 6.5);
    const m = modelOf(game);
    const j = judge(m, 1, { statusOf: seam() });
    assert.equal(j.score, -6.5);
    assert.ok(j.points.every((v) => v === 0));
    assert.deepEqual(j.parts.map((p) => p.kind).sort(), ['captures', 'komi']);
    assert.equal(j.parts.find((p) => p.kind === 'captures').value, 0);
    assert.ok(j.winChance < 0.5);
    assertPartsAddUp(j);
    const even = judge(m, 1, { komi: 0, statusOf: seam() });
    assert.equal(even.score, 0);
    assert.equal(even.winChance, 0.5);
  }
});

test('finished game with territory equals the rules', () => {
  const game = gameOf(TERRITORY);
  const j = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam() });
  const { diff, owner } = rulesDiff(game);
  assert.equal(j.score, diff);
  assertOwnerEqualsRules(game, j, owner);
  assert.ok(j.parts.every((p) => p.kind !== 'group'));
  assertPartsAddUp(j);
});

test('dead stones count twice', () => {
  const game = gameOf(DEAD_TWO);
  const dead = new Set(DEAD_TWO_POINTS);
  const j = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam({ dead: DEAD_TWO_POINTS }) });
  const { diff, owner } = rulesDiff(game, dead);
  assert.equal(j.score, diff);
  // Note: the two points were already Black's territory without the stones, so only the prisoners add.
  assert.equal(j.score, rulesDiff(gameOf(TERRITORY)).diff + 2);
  assertOwnerEqualsRules(game, j, owner, dead);
  const group = j.parts.filter((p) => p.kind === 'group');
  assert.equal(group.length, 1);
  assert.equal(group[0].value, 2);
  assertPartsAddUp(j);
});

/** Judges a seki board with the given status function and checks it against the rules. */
function checkSeki(rows, sekiStones, statusOf, final = false) {
  const game = gameOf(rows);
  const m = modelOf(game);
  const j = judge(m, 1, { komi: game.komi, statusOf, final });
  const rules = scoreJapanese(game);
  assert.equal(j.score, rules.black.total - rules.white.total);
  assertOwnerEqualsRules(game, j, rules.owner);
  for (const s of rules.seki) assert.equal(j.points[s], game.board[s] === 1 ? 1 : -1, `seki stone ${s}`);
  // Note: every empty point next to a seki stone lies in a seki region of value 0.
  const sekiParts = j.parts.filter((p) => p.region === 'seki');
  assert.ok(sekiParts.length > 0);
  for (const p of sekiParts) assert.equal(p.value, 0);
  const inSeki = new Set(sekiParts.flatMap((p) => p.points));
  for (const s of sekiStones) {
    for (const p of m.groups[m.groupAt[s]].libs) assert.ok(inSeki.has(p), `liberty ${p} in a seki region`);
  }
  assertPartsAddUp(j);
}

test('seki: stones live, eyes and shared liberties are nobody\'s (seam)', () => {
  checkSeki(SEKI_SHARED, SEKI_SHARED_GROUPS, seam({ seki: SEKI_SHARED_GROUPS }));
  checkSeki(SEKI_ONE_EYE, SEKI_ONE_EYE_GROUPS, seam({ seki: SEKI_ONE_EYE_GROUPS }));
});

test('seki on the real statusOf', { skip: noStatusOf }, () => {
  for (const [rows, stones] of [[SEKI_SHARED, SEKI_SHARED_GROUPS], [SEKI_ONE_EYE, SEKI_ONE_EYE_GROUPS]]) {
    const m = modelOf(gameOf(rows));
    for (const s of stones) assert.equal(realStatusOf(m, m.groupAt[s]).status, 'seki', `status of the group at ${s}`);
    // The outer walls have open space, so compare the rules at final count.
    checkSeki(rows, stones, realStatusOf, true);
  }
});

test('alive and dead on the real statusOf', { skip: noStatusOf }, () => {
  // Give each wall two unconditional eyes. Large empty space alone proves no life.
  const walls = Array(9).fill('XXXXXOOOO');
  walls[1] = walls[7] = 'X.XXXOO.O';
  const live = modelOf(gameOf(walls));
  for (const g of live.groups.filter(Boolean)) assert.equal(realStatusOf(live, g.id).status, 'alive', `group at ${g.stones[0]}`);
  walls[4] = 'XO.XXOOOO';
  walls[5] = 'XOXXXOOOO';
  const game = gameOf(walls);
  const m = modelOf(game);
  assert.equal(realStatusOf(m, m.groupAt[DEAD_TWO_POINTS[0]]).status, 'dead');
  const j = judge(m, 1, { komi: game.komi, statusOf: realStatusOf });
  assert.equal(j.score, rulesDiff(game, new Set(DEAD_TWO_POINTS)).diff);
});

test('dame are worth nothing', () => {
  const game = gameOf(DAME);
  const j = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam() });
  const { diff, owner } = rulesDiff(game);
  assert.equal(j.score, diff);
  assertOwnerEqualsRules(game, j, owner);
  const dame = j.parts.filter((p) => p.region === 'dame');
  assert.deepEqual(dame.flatMap((p) => p.points).sort((a, b) => a - b), DAME_POINTS);
  for (const p of dame) assert.equal(p.value, 0);
  for (const p of DAME_POINTS) assert.equal(j.points[p], 0);
  assertPartsAddUp(j);
});

test('right after a capture: prisoners count once, the capturing stone fills one point', () => {
  const game = gameOf(CAPTURE_WALL);
  const before = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam({ dead: CAPTURE_WALL_DEAD }) });
  assert.equal(before.score, rulesDiff(game, new Set(CAPTURE_WALL_DEAD)).diff);
  const groupBefore = before.parts.filter((p) => p.kind === 'group');
  assert.deepEqual(groupBefore.map((p) => p.value), [3]);
  assertPartsAddUp(before);

  game.toPlay = 1;
  const played = game.play(idx(2, 5));
  assert.equal(played.ok, true);
  assert.equal(played.captured.length, 3);
  const after = judge(modelOf(game), 2, { komi: game.komi, statusOf: seam() });
  assert.equal(after.score, before.score - 1);
  assert.equal(after.score, rulesDiff(game).diff);
  assert.equal(after.parts.filter((p) => p.kind === 'group').length, 0);
  const caps = (j) => j.parts.find((p) => p.kind === 'captures').value;
  assert.equal(caps(after), caps(before) + 3);
  assert.equal(caps(after), game.captures[1] - game.captures[2]);
  assertPartsAddUp(after);
});

test('right after a capture on a dame point the score is unchanged', () => {
  const game = gameOf(CAPTURE_DAME);
  const before = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam({ dead: CAPTURE_DAME_DEAD }) });
  assertPartsAddUp(before);
  // Note: the region of the dead stones and the dame point is open; a removed stone there is Black's.
  for (const p of CAPTURE_DAME_DEAD) assert.equal(before.points[p], 1);
  game.toPlay = 1;
  const played = game.play(idx(3, 0));
  assert.equal(played.captured.length, 3);
  const after = judge(modelOf(game), 2, { komi: game.komi, statusOf: seam() });
  assert.equal(after.score, before.score);
  assert.equal(after.score, rulesDiff(game).diff);
  assert.equal(after.parts.filter((p) => p.kind === 'group').length, 0);
  assertPartsAddUp(after);
});

test('every status call carries the caller\'s maxSteps', () => {
  const game = gameOf(DEAD_TWO);
  const m = modelOf(game);
  for (const maxSteps of [5, Infinity]) {
    const fn = seam({ dead: DEAD_TWO_POINTS });
    judge(m, 1, { maxSteps, statusOf: fn });
    assert.equal(fn.calls.length, m.groups.filter(Boolean).length);
    for (const o of fn.calls) assert.equal(o.maxSteps, maxSteps);
  }
});

test('every status call carries the caller\'s budget, the same object', () => {
  const game = gameOf(DEAD_TWO);
  const m = modelOf(game);
  const budget = { nodes: 100 };
  for (const run of [(o) => judge(m, 1, o), (o) => deadStones(m, o)]) {
    const fn = seam({ dead: DEAD_TWO_POINTS });
    run({ maxSteps: 5, budget, statusOf: fn });
    assert.equal(fn.calls.length, m.groups.filter(Boolean).length);
    for (const o of fn.calls) {
      assert.equal(o.maxSteps, 5);
      assert.equal(o.budget, budget);
    }
  }
  const fn = seam({ dead: DEAD_TWO_POINTS });
  judge(m, 1, { statusOf: fn });
  for (const o of fn.calls) assert.ok(!('budget' in o), 'no budget key without a budget');
});

test('the judgement is the same for the same model and options', () => {
  const game = gameOf(DEAD_TWO);
  const m = modelOf(game);
  const opts = { komi: game.komi, statusOf: seam({ dead: DEAD_TWO_POINTS }) };
  const a = judge(m, 1, opts);
  const b = judge(m, 1, opts);
  assert.deepEqual(a, b);
});

test('win chance curve', () => {
  for (const s of [9, 13, 19, 7, 11, 15]) {
    assert.equal(winChanceOf(0, s), 0.5);
    let prev = 0;
    for (let x = -60; x <= 60; x += 0.5) {
      const w = winChanceOf(x, s);
      assert.ok(w > prev, `increasing at ${x} on ${s}`);
      prev = w;
      assert.ok(Math.abs(w + winChanceOf(-x, s) - 1) < 1e-12);
    }
  }
  assert.ok(Object.isFrozen(JUDGE) && Object.isFrozen(JUDGE.winScale));
});

test('unknown and ko lone stones count at less than a living stone inside territory, unsettled ones by fights', () => {
  const game = gameOf(TERRITORY.map((r, y) => (y === 4 ? `.O${r.slice(2, 7)}X${r.slice(8)}` : r)));
  const white = idx(1, 4);
  const black = idx(7, 4);
  assert.equal(game.board[white], 2);
  assert.equal(game.board[black], 1);
  const m = modelOf(game);
  // Note: an unknown group gets a graded chance to live, below half for a lone stone inside enemy territory; a ko keeps half.
  for (const status of ['unknown', 'ko']) {
    const j = judge(m, 1, { komi: game.komi, statusOf: seam({ [status]: [white, black] }) });
    const group = j.parts.filter((p) => p.kind === 'group');
    assert.deepEqual(group.map((p) => p.points), [[white], [black]], status);
    // Note: a stone with life L moves its point from the owner by 2 - 2L, so a living one is worth 0 here and a dead one 2.
    assert.ok(group[0].value >= 1 && group[0].value < 2, `${status}: ${group[0].value}`);
    assert.ok(Math.abs(group[0].value + group[1].value) < 1e-9, `${status}: both sides alike`);
    assert.ok(Math.abs(j.points[white] + j.points[black]) < 1e-9, `${status}: the owners mirror`);
    for (const p of [idx(0, 4), idx(8, 4)]) {
      const part = j.parts.find((q) => q.points.includes(p));
      assert.ok(!part || part.region !== 'closed', `${status}: region at ${p} is not closed`);
    }
    assertPartsAddUp(j);
  }
  // Note: two separate fights of equal stake, Black takes its own first, White the other, so both stones live.
  const j = judge(m, 1, { komi: game.komi, statusOf: seam({ unsettled: [white, black] }) });
  assert.equal(j.parts.filter((p) => p.kind === 'group').length, 0);
  assert.equal(j.points[white], -1);
  assert.equal(j.points[black], 1);
  assertPartsAddUp(j);
});

test('a region bordered by one colour of half life is not closed', () => {
  const game = gameOf(TERRITORY);
  const blackStones = [...game.board.keys()].filter((p) => game.board[p] === 1);
  for (const status of ['unknown', 'ko']) {
    const j = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam({ [status]: blackStones }) });
    const part = j.parts.find((q) => q.points.includes(idx(0, 0)));
    assert.ok(!part || part.region !== 'closed', status);
    assertPartsAddUp(j);
  }
});

test('a dame point next to a group of half life is not dame', () => {
  const game = gameOf(DAME);
  for (const status of ['unknown', 'ko']) {
    const j = judge(modelOf(game), 1, { komi: game.komi, statusOf: seam({ [status]: [idx(5, 0)] }) });
    assert.equal(j.parts.filter((p) => p.region === 'dame').length, 0, status);
    assertPartsAddUp(j);
  }
});

test('a model with a null slot from updateModel judges as a fresh one', () => {
  const rows = ['XO.......', 'XX.......', '.........', '.........', '.........', '.........', '.........', '.......O.', '.........'];
  const m = updateModel(buildModel(fromRows(rows)), idx(2, 0), 1);
  assert.ok(m.groups.includes(null));
  assert.equal(m.captures[1], 1);
  const fresh = buildModel(m.pos, m.captures);
  const a = judge(m, 2, { statusOf: seam() });
  const b = judge(fresh, 2, { statusOf: seam() });
  assert.deepEqual(a, b);
  assert.equal(a.parts.find((p) => p.kind === 'captures').value, 1);
});

test('komi 0 gives a komi part of +0', () => {
  const j = judge(modelOf(new Game(9, 0)), 1, { komi: 0, statusOf: seam() });
  assert.ok(Object.is(j.parts.find((p) => p.kind === 'komi').value, 0));
});

// Note: a six-point boundary at x 4, rows 0 to 5, bordering both colours.
const WIDE_BOUNDARY = [
  '...X.O...',
  '...X.O...',
  '...X.O...',
  '...X.O...',
  '...X.O...',
  '...X.O...',
  '...XXO...',
  '...XXO...',
  '...XXO...',
];

// Note: a white straight three on the top edge, eye space (1,0) to (3,0), inside Black's area.
const STRAIGHT_THREE = [
  'O...OX...',
  'OOOOOX...',
  'XXXXXX...',
  'X.X.X....',
  'XXXXX....',
  '.........',
  '.........',
  '.........',
  '.........',
];

/** Final positions of Task 1 and Task 2, each with the seam that judges it. */
function finalCases() {
  const cases = [
    ['territory', gameOf(TERRITORY), seam()],
    ['dead stones', gameOf(DEAD_TWO), seam({ dead: DEAD_TWO_POINTS })],
    ['seki, shared liberties', gameOf(SEKI_SHARED), seam({ seki: SEKI_SHARED_GROUPS })],
    ['seki, one eye', gameOf(SEKI_ONE_EYE), seam({ seki: SEKI_ONE_EYE_GROUPS })],
    ['dame', gameOf(DAME), seam()],
    ['capture at the wall, before', gameOf(CAPTURE_WALL), seam({ dead: CAPTURE_WALL_DEAD })],
    ['capture on a dame point, before', gameOf(CAPTURE_DAME), seam({ dead: CAPTURE_DAME_DEAD })],
    ['unknown group owning a large territory', gameOf(TERRITORY), seam({ unknown: [idx(5, 0), idx(5, 8)] })],
    ['six-point boundary', gameOf(WIDE_BOUNDARY), seam()],
  ];
  for (const [name, rows, move] of [['capture at the wall, after', CAPTURE_WALL, idx(2, 5)], ['capture on a dame point, after', CAPTURE_DAME, idx(3, 0)]]) {
    const game = gameOf(rows);
    game.toPlay = 1;
    assert.equal(game.play(move).ok, true);
    cases.push([name, game, seam()]);
  }
  return cases;
}

test('final count equals the rules', () => {
  for (const [name, game, statusOf] of finalCases()) {
    const m = modelOf(game);
    const opts = { final: true, komi: game.komi, statusOf };
    const dead = deadStones(m, { statusOf });
    // Note: the dispute step passes the judgement's own options; final mode never lifts a dead group.
    assert.deepEqual(deadStones(m, opts), dead, `${name}: deadStones with final`);
    const j = judge(m, game.toPlay, opts);
    const { diff, owner } = rulesDiff(game, dead);
    if (name.startsWith('seki')) {
      // Note: a region next to a seki group keeps its seki label in final mode, even when it borders both colours.
      const seki = new Set(j.parts.filter((p) => p.region === 'seki').flatMap((p) => p.points));
      const sekiStones = name === 'seki, one eye' ? SEKI_ONE_EYE_GROUPS : SEKI_SHARED_GROUPS;
      for (const s of sekiStones) for (const p of m.groups[m.groupAt[s]].libs) assert.ok(seki.has(p), `${name}: liberty ${p} in a seki region`);
    }
    assert.ok(Math.abs(j.score - diff) < 1e-9, `${name}: ${j.score} vs rules ${diff}`);
    assertOwnerEqualsRules(game, j, owner, dead);
    assert.ok(j.parts.every((p) => p.kind !== 'influence' && p.region !== 'open'), `${name}: no open region`);
    assertPartsAddUp(j);
  }
});

test('final count: every two-colour region is dame, the unknown group lives', () => {
  const wide = gameOf(WIDE_BOUNDARY);
  const jw = judge(modelOf(wide), 1, { final: true, komi: wide.komi, statusOf: seam() });
  const boundary = [0, 1, 2, 3, 4, 5].map((y) => idx(4, y));
  assert.deepEqual(jw.parts.filter((p) => p.region === 'dame').flatMap((p) => p.points), boundary);
  const game = gameOf(TERRITORY);
  const statusOf = seam({ unknown: [idx(5, 0), idx(5, 8)] });
  const m = modelOf(game);
  const j = judge(m, 1, { final: true, komi: game.komi, statusOf });
  assert.equal(j.score, rulesDiff(game).diff);
  assert.equal(j.parts.filter((p) => p.kind === 'group').length, 0);
  assert.equal(deadStones(m, { statusOf }).size, 0);
});

test('deadStones lists the stones of the dead groups only', () => {
  const m = modelOf(gameOf(DEAD_TWO));
  assert.deepEqual([...deadStones(m, { statusOf: seam({ dead: DEAD_TWO_POINTS }) })].sort((a, b) => a - b), DEAD_TWO_POINTS);
  const fn = seam({ dead: DEAD_TWO_POINTS });
  deadStones(m, { statusOf: fn, maxSteps: 5 });
  for (const o of fn.calls) assert.equal(o.maxSteps, 5);
  // Note: with Black to play the unsettled white group loses its fight (Task 4); final mode and ko never kill.
  const k = modelOf(gameOf(STRAIGHT_THREE));
  const white = k.groups[k.groupAt[0]].stones;
  assert.deepEqual([...deadStones(k, { statusOf: seam({ unsettled: [0] }) })].sort((a, b) => a - b), white);
  assert.equal(deadStones(k, { final: true, statusOf: seam({ unsettled: [0] }) }).size, 0);
  assert.equal(deadStones(k, { statusOf: seam({ ko: [0] }) }).size, 0);
});

/** Judges the straight three in final mode with both sides to move. */
function checkStraightThree(statusOf, openLife) {
  const game = gameOf(STRAIGHT_THREE);
  const m = modelOf(game);
  const white = m.groups[m.groupAt[0]];
  for (const toMove of [1, 2]) {
    const j = judge(m, toMove, { final: true, komi: game.komi, statusOf });
    assert.equal(j.parts.filter((p) => p.kind === 'group').length, 0, 'life 1 gives no group part');
    for (const s of white.stones) assert.equal(j.points[s], -1);
    for (const p of [idx(1, 0), idx(2, 0), idx(3, 0)]) assert.equal(j.points[p], -1);
    assert.equal(j.score, rulesDiff(game).diff);
    assertPartsAddUp(j);
  }
  // Note: outside final mode a ko group counts at half, an unsettled one loses its fight with Black to move.
  const open = judge(m, 1, { komi: game.komi, statusOf });
  assert.deepEqual(open.parts.filter((p) => p.kind === 'group').map((p) => p.life), [openLife]);
}

test('final mode settles the unsettled', () => {
  checkStraightThree(seam({ unsettled: [0] }), 0);
  checkStraightThree(seam({ ko: [0] }), 0.5);
});

test('final mode settles the unsettled on the real statusOf', { skip: noStatusOf }, () => {
  const m = modelOf(gameOf(STRAIGHT_THREE));
  assert.equal(realStatusOf(m, m.groupAt[0]).status, 'unsettled');
  checkStraightThree(realStatusOf, 0);
});

// Note: Task 3, influence over open points.

/** A game of any size from stones [x, y, 'X'|'O']. */
function gameFrom(size, stones, captures) {
  const rows = Array.from({ length: size }, () => Array(size).fill('.'));
  for (const [x, y, c] of stones) rows[y][x] = c;
  return gameOf(rows.map((r) => r.join('')), captures);
}
const at = (size) => (x, y) => y * size + x;
const line = (size, x, y) => Math.min(x, y, size - 1 - x, size - 1 - y) + 1;

test('wall facing open space owns more', () => {
  const p = at(13);
  const wall = [4, 5, 6, 7, 8].map((x) => [x, 9, 'X']);
  const enemy = [4, 5, 6, 7, 8].map((x) => [x, 5, 'O']);
  const box = [];
  for (let y = 6; y <= 8; y++) for (let x = 4; x <= 8; x++) box.push(p(x, y));
  const sum = (j) => box.reduce((a, q) => a + j.points[q], 0);
  const a = judge(modelOf(gameFrom(13, wall)), 2, { statusOf: seam() });
  const b = judge(modelOf(gameFrom(13, [...wall, ...enemy])), 2, { statusOf: seam() });
  assert.ok(sum(a) > 0, `A ${sum(a)}`);
  assert.ok(sum(a) > sum(b), `A ${sum(a)} vs B ${sum(b)}`);
  // Note: a lone wall on a 13x13 side does not close the board.
  assert.ok(a.parts.every((q) => q.region !== 'closed'));
  assertPartsAddUp(a);
  assertPartsAddUp(b);
});

test('enemy stones block', () => {
  // Note: on 19x19 the region around the wall stays open with or without the black stone.
  const p = at(19);
  const wall = [5, 6, 7, 8, 9, 10, 11, 12, 13].map((y) => [9, y, 'O']);
  const behind = p(7, 9);
  const without = judge(modelOf(gameFrom(19, wall)), 1, { statusOf: seam() });
  const withBlack = judge(modelOf(gameFrom(19, [...wall, [12, 9, 'X']])), 1, { statusOf: seam() });
  assert.ok(without.parts.every((q) => q.region !== 'closed'));
  assert.ok(without.points[behind] < 0);
  assert.equal(withBlack.points[behind], without.points[behind]);
});

test('a dead group radiates nothing', () => {
  const size = 19;
  const p = at(size);
  const white = [[6, 3], [6, 4]];
  const game = gameFrom(size, [[3, 3, 'X'], [5, 5, 'X'], [15, 15, 'O'], ...white.map(([x, y]) => [x, y, 'O'])]);
  const m = modelOf(game);
  const dead = judge(m, 1, { statusOf: seam({ dead: [p(6, 3)] }) });
  const alive = judge(m, 1, { statusOf: seam() });
  let near = 0;
  for (let q = 0; q < size * size; q++) {
    if (game.board[q]) continue;
    const x = q % size;
    const y = (q - x) / size;
    const dist = Math.min(...white.map(([wx, wy]) => Math.abs(wx - x) + Math.abs(wy - y)));
    if (dist > JUDGE.reach) assert.equal(dead.points[q], alive.points[q], `beyond reach at ${q}`);
    else {
      assert.ok(dead.points[q] >= alive.points[q], `within reach at ${q}`);
      if (dead.points[q] > alive.points[q]) near++;
    }
  }
  assert.ok(near > 0);
  assertPartsAddUp(dead);
  assertPartsAddUp(alive);
});

test('corners before the centre', () => {
  const score = (x, y) => judge(modelOf(gameFrom(19, [[x, y, 'X']])), 2, { statusOf: seam() }).score;
  const tengen = score(9, 9);
  assert.ok(score(3, 3) > tengen, `4-4 ${score(3, 3)} vs tengen ${tengen}`);
  assert.ok(score(2, 3) > tengen, `3-4 ${score(2, 3)} vs tengen ${tengen}`);
});

test('a framework is positive in its middle', () => {
  const size = 19;
  const p = at(size);
  const left = [2, 3, 4, 5].map((x) => [x, 15, 'X']);
  const right = [13, 14, 15, 16].map((x) => [x, 15, 'X']);
  const game = gameFrom(size, [...left, ...right]);
  const j = judge(modelOf(game), 2, { statusOf: seam() });
  for (let x = 6; x <= 12; x++) {
    for (let y = 15; y <= 18; y++) {
      assert.ok(line(size, x, y) <= 4);
      assert.ok(j.points[p(x, y)] > 0, `owner at (${x},${y}) is ${j.points[p(x, y)]}`);
    }
  }
  assertPartsAddUp(j);
});

/** The eight symmetries of a square board as point maps. */
function symmetries(size) {
  const maps = [];
  for (const swap of [false, true]) {
    for (const fx of [false, true]) {
      for (const fy of [false, true]) {
        maps.push((q) => {
          let x = q % size;
          let y = (q - x) / size;
          if (swap) [x, y] = [y, x];
          if (fx) x = size - 1 - x;
          if (fy) y = size - 1 - y;
          return y * size + x;
        });
      }
    }
  }
  return maps;
}

test('symmetry: rotations, reflections and colour swap', () => {
  const games = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));
  const g0 = new Game(9, 6.5);
  for (const mv of games[0].moves.slice(0, 36)) g0.play(mv);
  assert.equal(g0.captures[2], 1);
  // Note: the black pair at (2,1) and (3,1) is judged dead, every other group alive.
  const deadPoints = [idx(2, 1), idx(3, 1)];
  const judgeOf = (board, captures, toMove, dead) => {
    const game = new Game(9, 6.5);
    game.board.set(board);
    game.captures = { 1: captures[1], 2: captures[2] };
    game.toPlay = toMove;
    return judge(modelOf(game), toMove, { komi: 6.5, statusOf: seam({ dead }) });
  };
  const base = judgeOf(g0.board, g0.captures, g0.toPlay, deadPoints);
  assert.ok(base.parts.some((q) => q.kind === 'influence'));
  for (const map of symmetries(9)) {
    const board = new Uint8Array(81);
    for (let q = 0; q < 81; q++) board[map(q)] = g0.board[q];
    const j = judgeOf(board, g0.captures, g0.toPlay, deadPoints.map(map));
    assert.ok(Math.abs(j.score - base.score) < 1e-9, `score ${j.score} vs ${base.score}`);
    for (let q = 0; q < 81; q++) assert.ok(Math.abs(j.points[map(q)] - base.points[q]) < 1e-6, `point ${q}`);
  }
  const swapped = g0.board.map((v) => (v ? 3 - v : 0));
  const k = 6.5;
  const s = judgeOf(swapped, { 1: g0.captures[2], 2: g0.captures[1] }, 3 - g0.toPlay, deadPoints);
  assert.ok(Math.abs((s.score + k) + (base.score + k)) < 1e-9, `swap ${s.score} vs ${base.score}`);
  for (let q = 0; q < 81; q++) assert.ok(Math.abs(s.points[q] + base.points[q]) < 1e-6, `swapped point ${q}`);
});

// Note: Task 3 fix round 1, closure by the other colour's presence, low stones, rules 2 and 3 pinned.

/** Black walls on column k and row k seal a k x k corner; one white stone far away. */
const sealedCorner = (k, extra = []) => {
  const stones = [[18, 18, 'O'], ...extra];
  for (let i = 0; i <= k; i++) stones.push([k, i, 'X'], [i, k, 'X']);
  return gameFrom(19, stones);
};

test('a sealed corner counts fully, filling it costs one point', () => {
  const p = at(19);
  for (const k of [7, 8, 9]) {
    const before = judge(modelOf(sealedCorner(k)), 2, { statusOf: seam() });
    const corner = before.parts.find((q) => q.points.includes(p(0, 0)));
    assert.equal(corner.region, 'closed', `${k}x${k}`);
    assert.equal(corner.value, k * k);
    const after = judge(modelOf(sealedCorner(k, [[2, 2, 'X']])), 2, { statusOf: seam() });
    assert.equal(after.score, before.score - 1, `${k}x${k}: filling 3-3`);
    assertPartsAddUp(before);
    assertPartsAddUp(after);
  }
});

test('one colour alone on the board is open, with no cliff for a third stone', () => {
  const one = judge(modelOf(gameFrom(19, [[3, 3, 'X']])), 2, { statusOf: seam() });
  assert.ok(one.parts.every((q) => q.region !== 'closed'));
  const two = judge(modelOf(gameFrom(9, [[2, 2, 'X'], [6, 6, 'X']])), 2, { statusOf: seam() });
  const three = judge(modelOf(gameFrom(9, [[2, 2, 'X'], [6, 2, 'X'], [4, 6, 'X']])), 2, { statusOf: seam() });
  const lone = judge(modelOf(gameFrom(9, [[2, 2, 'X']])), 2, { statusOf: seam() });
  assert.ok(three.parts.every((q) => q.region !== 'closed'));
  // Note: a third stone gains no more than a lone stone is worth.
  assert.ok(three.score - two.score <= lone.score + 6.5, `${two.score} -> ${three.score}, lone ${lone.score}`);
});

test('low stones are worth less than high ones', () => {
  // Note: JUDGE.height makes only the first line low; the second and third lines count in full.
  const value = (x, y) => judge(modelOf(gameFrom(19, [[x, y, 'X']])), 2, { komi: 0, statusOf: seam() }).score;
  const high = value(3, 3);
  assert.ok(value(9, 0) <= 0.6 * high, `first line ${value(9, 0)} vs 4-4 ${high}`);
  assert.ok(value(9, 0) < value(9, 1), `first line ${value(9, 0)} vs second ${value(9, 1)}`);
  assert.ok(value(9, 2) >= 0.8 * high, `third line ${value(9, 2)}`);
  assert.ok(value(0, 0) < value(9, 0), `1-1 ${value(0, 0)}`);
});

test('owners stay within [-1, 1] on a crowded board', () => {
  const games = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));
  for (const [gi, upto] of [[0, 36], [0, 60], [2, 120]]) {
    const g = new Game(games[gi].size, 6.5);
    for (const mv of games[gi].moves.slice(0, upto)) g.play(mv);
    const j = judge(modelOf(g), g.toPlay, { statusOf: seam() });
    for (const v of j.points) assert.ok(v >= -1 && v <= 1, `owner ${v}`);
  }
});

test('an unsure group radiates less than a living one, fields of groups add', () => {
  const p = at(19);
  // Note: a lone stone on line 5+ radiates in full; the white stone far away keeps regions open.
  const far = [18, 18, 'O'];
  const m = modelOf(gameFrom(19, [[9, 9, 'X'], far]));
  const alive = judge(m, 1, { statusOf: seam() });
  const unknown = judge(m, 1, { statusOf: seam({ unknown: [p(9, 9)] }) });
  const q = p(9, 11);
  assert.ok(alive.points[q] > 0 && alive.points[q] < 1);
  assert.ok(unknown.points[q] > 0 && unknown.points[q] < alive.points[q], `${unknown.points[q]} < ${alive.points[q]}`);
  // Note: two black stones each three steps from (9,9) give it more than one of them alone.
  const one = judge(modelOf(gameFrom(19, [[9, 6, 'X'], far])), 1, { statusOf: seam() });
  const two = judge(modelOf(gameFrom(19, [[9, 6, 'X'], [9, 12, 'X'], far])), 1, { statusOf: seam() });
  assert.ok(one.points[p(9, 9)] > 0);
  assert.ok(two.points[p(9, 9)] > one.points[p(9, 9)]);
  assert.ok(two.points[p(9, 9)] < 1);
});

test('points keep the unweighted owner, the part carries the line weight', () => {
  const size = 19;
  const p = at(size);
  // Note: a dead white stone at (9,7) in an open area on line 8 is one unweighted point for Black.
  const m = modelOf(gameFrom(size, [[9, 9, 'X'], [9, 7, 'O'], [18, 18, 'O']]));
  const j = judge(m, 1, { statusOf: seam({ dead: [p(9, 7)] }) });
  const part = j.parts.find((q) => q.points.includes(p(9, 8)));
  assert.equal(part.kind, 'influence');
  assert.equal(j.points[p(9, 7)], 1);
  const weight = (q) => {
    const x = q % size;
    const y = (q - x) / size;
    const l = line(size, x, y);
    return Math.max(0, 1 - JUDGE.centre * Math.max(0, l - 4));
  };
  let expected = 0;
  for (const q of part.points) expected += q === p(9, 7) ? 1 : j.points[q] * weight(q);
  assert.ok(Math.abs(expected - part.value) < 1e-5, `${expected} vs ${part.value}`);
  assert.ok(j.points[p(9, 8)] > 0.3, `unweighted owner next to the stone: ${j.points[p(9, 8)]}`);
});

// Note: Task 4, unsettled, unknown and ko groups; fights; enclosed regions.

const groupParts = (j) => j.parts.filter((p) => p.kind === 'group');
/** The `group` part of the group holding stone `s`, or undefined (a group of `life` 1 has none). */
const partOf = (j, m, s) => groupParts(j).find((p) => p.group === m.groupAt[s]);

// Note: a black straight three in the bottom-left corner inside a white wall.
const CORNER_THREE = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  'OOOOO....',
  'XXXXO....',
  '...XO....',
];
// Note: bent four in the corner, the reader's simple-ko diagram.
const CORNER_KO = [
  '.........', '.........', '.........', '.........', '.........',
  'OOO......',
  'XXOOO....',
  '.XXXO....',
  '...XO....',
];

/** Checks that an unsettled lone fight goes to the side to move. */
function checkUnsettledToMover(statusOf) {
  const game = gameOf(CORNER_THREE);
  const m = modelOf(game);
  const black = idx(0, 7);
  const b = judge(m, 1, { komi: game.komi, statusOf });
  const w = judge(m, 2, { komi: game.komi, statusOf });
  assert.equal(partOf(b, m, black), undefined, 'Black to move: life 1, no part');
  assert.equal(b.points[black], 1);
  assert.equal(partOf(w, m, black).life, 0, 'White to move: life 0');
  assert.equal(partOf(w, m, black).status, 'unsettled');
  assert.ok(b.score > w.score);
  assertPartsAddUp(b);
  assertPartsAddUp(w);
}

test('unsettled goes to the side to move', () => {
  checkUnsettledToMover(seam({ unsettled: [idx(0, 7)] }));
});

test('unsettled goes to the side to move on the real statusOf', { skip: noStatusOf }, () => {
  const m = modelOf(gameOf(CORNER_THREE));
  assert.equal(realStatusOf(m, m.groupAt[idx(0, 7)]).status, 'unsettled');
  checkUnsettledToMover(realStatusOf);
});

test('separate fights alternate by size', () => {
  const p = at(19);
  // Note: the small group comes first in board order, so only the stake puts the large one first.
  const large = [2, 3, 4, 5, 6, 7, 8, 9].map((x) => [x, 16, 'X']);
  const small = [[15, 2, 'X'], [15, 3, 'X']];
  const game = gameFrom(19, [...large, ...small, [9, 9, 'O']]);
  const m = modelOf(game);
  const statusOf = seam({ unsettled: [p(2, 16), p(15, 2)] });
  const w = judge(m, 2, { statusOf });
  assert.equal(partOf(w, m, p(2, 16)).life, 0);
  assert.equal(partOf(w, m, p(15, 2)), undefined);
  const b = judge(m, 1, { statusOf });
  assert.equal(partOf(b, m, p(2, 16)), undefined);
  assert.equal(partOf(b, m, p(15, 2)).life, 0);
  assertPartsAddUp(w);
  assertPartsAddUp(b);
});

// Note: a black six-stone and a white five-stone group in a corridor, three liberties each, no eyes.
const RACE = [
  'XXXXXXXXX',
  'X.X.XXXXX',
  'OOOOO.O..',
  'XXXXXX.O.',
  'OO.OOOOO.',
  'OOOOOOOO.',
  '.........',
  '.........',
  '.........',
];

test('fights join by race, by neighbours and by a shared vital move', () => {
  const p = at(19);
  // Note: a black and a white unsettled group far apart; as two fights both live, as one fight White's dies with Black to move.
  const far = modelOf(gameFrom(19, [[3, 3, 'X'], [3, 4, 'X'], [15, 15, 'O'], [15, 16, 'O']]));
  const B = far.groups[far.groupAt[p(3, 3)]];
  const W = far.groups[far.groupAt[p(15, 15)]];
  const fight = (extra) => (model, id) => (id === B.id || id === W.id
    ? { status: 'unsettled', by: 'life', ...extra(id) }
    : { status: 'alive', by: 'none' });
  const apart = judge(far, 1, { statusOf: fight(() => ({})) });
  assert.equal(groupParts(apart).length, 0, 'two fights, both live');
  const race = judge(far, 1, { statusOf: fight((id) => ({ by: 'race', race: { against: id === B.id ? W.id : B.id, result: 'first' } })) });
  assert.deepEqual(groupParts(race).map((q) => [q.group, q.life]), [[W.id, 0]]);
  const vital = p(9, 9);
  const shared = judge(far, 1, { statusOf: fight(() => ({ life: { status: 'unsettled', kill: { move: vital, steps: [] }, live: { move: vital, steps: [] } } })) });
  assert.deepEqual(groupParts(shared).map((q) => [q.group, q.life]), [[W.id, 0]]);
  // Note: two touching groups read by life, not race, are neighbours and so one fight.
  const near = modelOf(gameFrom(19, [[3, 3, 'X'], [3, 4, 'X'], [4, 3, 'O'], [4, 4, 'O']]));
  const nb = near.groups[near.groupAt[p(3, 3)]];
  const nw = near.groups[near.groupAt[p(4, 3)]];
  assert.ok(nb.neighbours.includes(nw.id));
  const touching = judge(near, 1, { statusOf: seam({ unsettled: [p(3, 3), p(4, 3)] }) });
  assert.deepEqual(groupParts(touching).map((q) => [q.group, q.life]), [[nw.id, 0]]);
});

test('a race is one fight', () => {
  const game = gameOf(RACE);
  const m = modelOf(game);
  const W = m.groups[m.groupAt[idx(0, 2)]];
  const B = m.groups[m.groupAt[idx(0, 3)]];
  assert.equal(W.stones.length, 5);
  assert.equal(B.stones.length, 6);
  assert.equal(W.libs.length, 3);
  assert.equal(B.libs.length, 3);
  const statusOf = (model, id) => {
    if (id === W.id) return { status: 'unsettled', by: 'race', race: { against: B.id, result: 'first' } };
    if (id === B.id) return { status: 'unsettled', by: 'race', race: { against: W.id, result: 'first' } };
    return { status: 'alive', by: 'none' };
  };
  const b = judge(m, 1, { komi: game.komi, statusOf });
  const w = judge(m, 2, { komi: game.komi, statusOf });
  assert.equal(partOf(b, m, W.stones[0]).life, 0);
  assert.equal(partOf(b, m, B.stones[0]), undefined);
  assert.equal(partOf(w, m, B.stones[0]).life, 0);
  assert.equal(partOf(w, m, W.stones[0]), undefined);
  assert.ok(b.score - w.score >= 2 * 11, `${b.score} vs ${w.score}`);
  assertPartsAddUp(b);
  assertPartsAddUp(w);
});

/** Checks that a ko group counts at half whoever moves. */
function checkKo(statusOf) {
  const game = gameOf(CORNER_KO);
  const m = modelOf(game);
  const s = idx(3, 8);
  const g = m.groups[m.groupAt[s]];
  const b = judge(m, 1, { komi: game.komi, statusOf });
  const w = judge(m, 2, { komi: game.komi, statusOf });
  for (const j of [b, w]) {
    const part = partOf(j, m, s);
    assert.equal(part.status, 'ko');
    assert.equal(part.life, 0.5);
    assert.equal(part.value, -g.stones.length);
    assertPartsAddUp(j);
  }
  assert.equal(b.score, w.score);
}

test('ko counts at half', () => {
  checkKo(seam({ ko: [idx(3, 8)] }));
});

test('ko counts at half on the real statusOf', { skip: noStatusOf }, () => {
  const m = modelOf(gameOf(CORNER_KO));
  assert.equal(realStatusOf(m, m.groupAt[idx(3, 8)]).status, 'ko');
  checkKo(realStatusOf);
});

test('huge unknown group counts between alive and dead', () => {
  const p = at(19);
  const stones = [];
  for (let x = 1; x <= 10; x++) stones.push([x, 1, 'X'], [x, 9, 'X']);
  for (let y = 2; y <= 8; y++) stones.push([1, y, 'X'], [10, y, 'X']);
  for (let x = 3; x <= 8; x++) for (let y = 3; y <= 7; y++) stones.push([x, y, 'O']);
  stones.push([15, 15, 'O']);
  const m = modelOf(gameFrom(19, stones));
  const s = p(3, 3);
  assert.equal(m.groups[m.groupAt[s]].stones.length, 30);
  const score = (status) => judge(m, 1, { statusOf: seam({ [status]: [s] }) });
  const unknown = score('unknown');
  const part = partOf(unknown, m, s);
  assert.ok(part.life > 0 && part.life < 1, `life ${part.life}`);
  assert.ok(part.value > 0 && part.value < 60, `value ${part.value}`);
  const alive = score('alive');
  const dead = score('dead');
  assert.ok(alive.score < unknown.score && unknown.score < dead.score, `${alive.score} < ${unknown.score} < ${dead.score}`);
  for (const j of [unknown, alive, dead]) assertPartsAddUp(j);
});

test('a lone invader does not dissolve territory', () => {
  const p = at(19);
  const wall = [];
  for (let x = 0; x <= 8; x++) wall.push([x, 13, 'X']);
  for (let y = 14; y <= 18; y++) wall.push([8, y, 'X']);
  const area = [];
  for (let x = 0; x <= 7; x++) for (let y = 14; y <= 18; y++) area.push(p(x, y));
  const far = [15, 3, 'O'];
  const base = judge(modelOf(gameFrom(19, [...wall, far])), 1, { statusOf: seam() });
  const baseArea = base.parts.find((q) => q.points.includes(p(0, 18)));
  assert.equal(baseArea.region, 'closed');
  assert.equal(baseArea.value, 40);
  const invaded = modelOf(gameFrom(19, [...wall, far, [3, 16, 'O']]));
  const unknown = judge(invaded, 1, { statusOf: seam({ unknown: [p(3, 16)] }) });
  const part = unknown.parts.find((q) => q.points.includes(p(0, 18)));
  assert.equal(part.region, 'enclosed');
  assert.equal(part.color, 1);
  assert.ok(!part.points.includes(p(3, 16)));
  assert.ok(unknown.score >= base.score - (40 / 2 + 2), `${unknown.score} vs ${base.score}`);
  // Note: the invader is not free; the enclosed area is worth less than the sealed one.
  assert.ok(unknown.score < base.score, `${unknown.score} vs ${base.score}`);
  assert.ok(part.value < 39);
  for (const q of area) if (q !== p(3, 16)) assert.ok(unknown.points[q] > 0, `owner at ${q}`);
  const dead = judge(invaded, 1, { statusOf: seam({ dead: [p(3, 16)] }) });
  assert.equal(dead.parts.find((q) => q.points.includes(p(0, 18))).region, 'closed');
  assert.equal(dead.score, base.score + 1);
  for (const j of [base, unknown, dead]) assertPartsAddUp(j);
});

test('weak groups radiate less', () => {
  const p = at(19);
  const blackStones = [[5, 5], [5, 6]];
  const m = modelOf(gameFrom(19, [...blackStones.map(([x, y]) => [x, y, 'X']), [15, 15, 'O']]));
  const alive = judge(m, 1, { statusOf: seam() });
  const unknown = judge(m, 1, { statusOf: seam({ unknown: [p(5, 5)] }) });
  let reached = 0;
  for (let q = 0; q < 361; q++) {
    if (m.pos.board[q]) continue;
    const x = q % 19;
    const y = (q - x) / 19;
    const dist = Math.min(...blackStones.map(([bx, by]) => Math.abs(bx - x) + Math.abs(by - y)));
    if (dist > JUDGE.reach || alive.points[q] === 0) continue;
    reached++;
    assert.ok(Math.abs(unknown.points[q]) < Math.abs(alive.points[q]), `point ${q}`);
  }
  assert.ok(reached > 0);
  assertPartsAddUp(alive);
  assertPartsAddUp(unknown);
});

// Note: Task 6, incremental path and the field cache.

/** Statuses by group size only, so an updated and a fresh model of one position agree. */
const bySize = (model, id) => {
  const k = model.groups[id].stones.length;
  return { status: k === 1 ? 'unknown' : k === 2 ? 'dead' : k === 3 ? 'ko' : k === 4 ? 'unsettled' : 'alive', by: 'none' };
};

/** Parts without model ids (the group's first stone instead), sorted by kind and first point. */
const comparableParts = (j, m) => j.parts
  .map((p) => ({ ...p, group: p.group === undefined ? undefined : m.groups[p.group].stones[0] }))
  .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)
    || (a.points[0] ?? a.group ?? -1) - (b.points[0] ?? b.group ?? -1));

/** Asserts an incremental judgement equals the judgement of a fresh model with the cache cleared. */
function assertEqualsFresh(m, j, toMove, opts, label) {
  clearJudgementCache();
  const fresh = buildModel(m.pos, m.captures);
  const f = judge(fresh, toMove, opts);
  assert.ok(Math.abs(j.score - f.score) < 1e-9, `${label}: score ${j.score} vs ${f.score}`);
  for (let p = 0; p < j.points.length; p++) assert.ok(Math.abs(j.points[p] - f.points[p]) < 1e-6, `${label}: point ${p}`);
  assert.deepEqual(comparableParts(j, m), comparableParts(f, fresh), `${label}: parts`);
}

test('incremental equals fresh', () => {
  const games = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));
  let checked = 0;
  for (const [gi, record] of games.entries()) {
    const every = record.size === 19 ? 10 : 5;
    clearJudgementCache();
    let m = buildModel(fromRows(Array.from({ length: record.size }, () => '.'.repeat(record.size))));
    judge(m, m.pos.toPlay, { statusOf: bySize });
    record.moves.forEach((mv, i) => {
      const next = updateModel(m, mv, m.pos.toPlay);
      assert.ok(next, `game ${gi} move ${i} is legal`);
      m = next;
      const opts = { statusOf: bySize };
      const j = judge(m, m.pos.toPlay, opts);
      if ((i + 1) % every === 0) {
        assertEqualsFresh(m, j, m.pos.toPlay, opts, `game ${gi} move ${i + 1}`);
        checked++;
        // Note: warm the cache again on the updated model, so the walk goes on incrementally.
        judge(m, m.pos.toPlay, opts);
      }
    });
  }
  assert.ok(checked > 100, `checked ${checked}`);
});

/** A 19x19 mid-game model from the fixture, with its next colour. */
function midGame19(upto = 120) {
  const games = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));
  const record = games.find((g) => g.size === 19);
  let m = buildModel(fromRows(Array.from({ length: 19 }, () => '.'.repeat(19))));
  for (const mv of record.moves.slice(0, upto)) m = updateModel(m, mv, m.pos.toPlay);
  return m;
}

test('a far move reuses fields', () => {
  const m = midGame19();
  const opts = { statusOf: bySize };
  clearJudgementCache();
  judge(m, m.pos.toPlay, opts);
  // Note: the first empty point of the top-left 4x4 corner, legal for the side to move.
  let move = -1;
  for (let y = 0; y < 4 && move < 0; y++) for (let x = 0; x < 4 && move < 0; x++) {
    const p = y * 19 + x;
    if (!m.pos.board[p] && updateModel(m, p, m.pos.toPlay)) move = p;
  }
  assert.ok(move >= 0);
  const next = updateModel(m, move, m.pos.toPlay);
  // Note: a walk inspects points within reach steps, so groups farther than reach + 1 from every changed point cannot see the move.
  const touched = [];
  for (let p = 0; p < 361; p++) if (m.pos.board[p] !== next.pos.board[p]) touched.push(p);
  const dist = (a, b) => Math.abs((a % 19) - (b % 19)) + Math.abs(Math.floor(a / 19) - Math.floor(b / 19));
  const far = next.groups.filter(Boolean).filter((g) => g.stones.every((s) => touched.every((t) => dist(s, t) > JUDGE.reach + 1)));
  assert.ok(far.length > 0);
  assert.ok(far.every((g) => m.groups.includes(g)), 'far groups are kept objects');
  const before = judgementCacheStats();
  const j = judge(next, next.pos.toPlay, opts);
  const after = judgementCacheStats();
  const life = far.filter((g) => bySize(next, g.id).status !== 'dead');
  assert.ok(after.hits - before.hits >= life.length, `hits ${after.hits - before.hits} for ${life.length} far groups`);
  assert.ok(after.misses - before.misses < next.groups.filter(Boolean).length / 2, 'most fields reused');
  assertEqualsFresh(next, j, next.pos.toPlay, opts, 'far move');
});

test('a stone inside a field\'s reach is not stale', () => {
  const p = at(19);
  const m = buildModel(fromRows(Array.from({ length: 19 }, (_, y) => Array.from({ length: 19 }, (_, x) => {
    if (x === 3 && y === 3) return 'X';
    if (x === 15 && y === 15) return 'O';
    return '.';
  }).join(''))));
  const opts = { statusOf: seam() };
  clearJudgementCache();
  judge(m, 2, opts);
  const black = m.groups[m.groupAt[p(3, 3)]];
  const next = updateModel(m, p(3, 7), 2);
  assert.equal(next.groups[next.groupAt[p(3, 3)]], black, 'the black group is kept, not in changed');
  const before = judgementCacheStats();
  const j = judge(next, 1, opts);
  assert.ok(judgementCacheStats().misses > before.misses, 'its field is recomputed');
  assertEqualsFresh(next, j, 1, opts, 'stone in reach');
});

test('a stone gone from a field\'s reach is not stale', () => {
  const p = at(19);
  const m = buildModel(fromRows(Array.from({ length: 19 }, (_, y) => Array.from({ length: 19 }, (_, x) => {
    if (x === 3 && y === 3) return 'X';
    if (x === 15 && y === 15) return 'O';
    return '.';
  }).join(''))));
  const next = updateModel(m, p(3, 7), 2);
  const black = m.groups[m.groupAt[p(3, 3)]];
  assert.equal(next.groups[next.groupAt[p(3, 3)]], black, 'the black group is the same object in both models');
  const opts = { statusOf: seam() };
  // Note: the child first, as the tutor judges a candidate move, then back to the parent where the blocking stone is gone.
  clearJudgementCache();
  judge(next, 1, opts);
  const before = judgementCacheStats();
  const j = judge(m, 2, opts);
  assert.ok(judgementCacheStats().misses > before.misses, 'the black field is recomputed');
  assertEqualsFresh(m, j, 2, opts, 'stone gone');
});

test('after a capture the judgement equals a fresh one', () => {
  const p = at(19);
  // Note: a white stone at (5,0) in atari next to a far black group's field; Black captures at (6,0).
  const stones = [[2, 2, 'X'], [4, 0, 'X'], [5, 1, 'X'], [5, 0, 'O'], [15, 15, 'O'], [12, 3, 'O']];
  const m = buildModel(fromRows(Array.from({ length: 19 }, (_, y) => Array.from({ length: 19 }, (_, x) => {
    const s = stones.find(([sx, sy]) => sx === x && sy === y);
    return s ? s[2] : '.';
  }).join(''))));
  const opts = { statusOf: seam() };
  clearJudgementCache();
  judge(m, 1, opts);
  const next = updateModel(m, p(6, 0), 1);
  assert.equal(next.captures[1], 1);
  assert.equal(next.pos.board[p(5, 0)], 0);
  const j = judge(next, 2, opts);
  assertEqualsFresh(next, j, 2, opts, 'after capture');
  assert.equal(j.parts.find((q) => q.kind === 'captures').value, 1);
});

test('a hidden proof gives the same judgement for life and death', () => {
  const m = modelOf(gameOf(TERRITORY));
  const hidden = (status) => judge(m, 1, { knows: () => false, statusOf: () => ({ status }) });
  assert.deepEqual(hidden('alive'), hidden('dead'));
  const j = hidden('alive');
  assert.equal(j.parts.filter(p => p.kind === 'group' && p.life > 0 && p.life < 1).length, 2);
  assert.ok(!j.parts.some(p => p.region === 'closed'));
});
