import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLACK, WHITE, Game, parseCoord, coord } from '../public/goban/js/rules.js';
import { ratingOfRank, handicapPoints } from '../public/goban/js/rank.js';
import { fromRows, after as playAt } from '../public/goban/js/knowledge/position.js';
import { gameAt, affectedPoints, groupChanges } from '../public/goban/js/tutor/groups.js';
import { threatKey, newThreats, threatKind, createTracker } from '../public/goban/js/tutor/threats.js';
import { chainAt } from '../public/goban/js/knowledge/position.js';
import {
  TRUST_CUTOFF, WEIGHTS, isTactical, isWholeBoard, polarity, swings, tacticalPoints,
  impactOf, surpriseOf, learning, significance, pick,
} from '../public/goban/js/tutor/significance.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const concept = (id, category, learn = '30k', master = '25k', effect = null) =>
  ({ id, category, proficiency: { learn, master }, effect });
const analysis = (winrate, size, own = {}) => {
  const ownership = new Float32Array(size * size);
  for (const [p, v] of Object.entries(own)) ownership[Number(p)] = v;
  return { winrate, ownership };
};

// Note: Task 2, significance.

test('significance: swings are in the mover\'s view', () => {
  const before = analysis(0.4, 9, { 10: -1, 11: -1 });
  const after = analysis(0.6, 9, { 10: 1, 11: 1 });
  const b = swings({ before, after, mover: BLACK, points: [10, 11] });
  const w = swings({ before, after, mover: WHITE, points: [10, 11] });
  near(b.wr, 0.2);
  near(w.wr, -0.2);
  near(b.own, 2);
  near(w.own, -2);
});

test('significance: a missing analysis gives null swings', () => {
  const a = analysis(0.5, 9);
  assert.deepEqual(swings({ before: null, after: a, mover: BLACK, points: [0] }), { wr: null, own: null });
  assert.deepEqual(swings({ before: a, after: null, mover: WHITE, points: [0] }), { wr: null, own: null });
});

test('significance: impact rises with points and is below 1', () => {
  for (const size of [9, 13, 19]) {
    assert.equal(impactOf({ tactical: 0, wr: null, own: null, size, trusted: true }).impact, 0);
    near(impactOf({ tactical: WEIGHTS.half[size], wr: 0, own: 0, size, trusted: true }).impact, 0.5);
    const big = impactOf({ tactical: 1000, wr: null, own: null, size, trusted: true });
    assert.equal(big.points, 1000);
    assert.ok(big.impact < 1);
    assert.ok(impactOf({ tactical: 6, wr: null, own: null, size, trusted: true }).impact
      > impactOf({ tactical: 4, wr: null, own: null, size, trusted: true }).impact);
  }
});

test('significance: untrusted impact ignores the engine', () => {
  assert.equal(impactOf({ tactical: 0, wr: 0.5, own: 3, size: 19, trusted: false }).impact, 0);
  const t = impactOf({ tactical: 0, wr: 0.5, own: 3, size: 19, trusted: true });
  assert.equal(t.points, 0.5 * WEIGHTS.wrPoints[19]);
  assert.ok(t.impact > 0);
  assert.equal(impactOf({ tactical: 0, wr: -0.1, own: -7, size: 9, trusted: true }).points, 7);
});

test('significance: tactical points only for tactical concepts', () => {
  const fact = { concept: 'x', color: BLACK, points: [1], key: 1, severity: 4 };
  assert.equal(tacticalPoints(fact, concept('capture', 'liberties-capture')), 8);
  assert.equal(tacticalPoints(fact, concept('eye', 'eyes-life-death')), 8);
  assert.equal(tacticalPoints(fact, concept('hane', 'shape-good')), 0);
  assert.ok(isTactical(concept('a', 'liberties-capture')) && isTactical(concept('b', 'eyes-life-death')));
  assert.ok(!isTactical(concept('c', 'tesuji')));
  assert.ok(isWholeBoard(concept('d', 'opening-direction')) && isWholeBoard(concept('e', 'endgame')));
  assert.ok(!isWholeBoard(concept('f', 'shape-good')));
});

test('significance: polarity', () => {
  assert.equal(polarity(concept('empty-triangle', 'shape-bad')), 'bad');
  assert.equal(polarity(concept('self-atari', 'liberties-capture', '30k', '25k', { prior: 'penalty', weight: 1, playout: true })), 'bad');
  assert.equal(polarity(concept('hane', 'shape-good', '30k', '25k', { prior: 'bonus', weight: 1, playout: true })), 'good');
  assert.equal(polarity(concept('tenuki', 'opening-direction')), 'good');
});

test('significance: the five worked cases', () => {
  const speaks = (c) => significance(c) >= WEIGHTS.threshold;
  // Note: case 1, a 30k player captures 6 stones on 9x9.
  const capture = concept('capture', 'liberties-capture', '30k', '24k');
  const fact6 = { concept: 'capture', color: BLACK, points: [0], key: 0, severity: 6 };
  const c1 = impactOf({ tactical: tacticalPoints(fact6, capture), wr: null, own: null, size: 9, trusted: true });
  assert.equal(c1.points, 12);
  near(c1.impact, 0.75);
  near(surpriseOf(capture, ratingOfRank('30k')), 0.5);
  const s1 = { impact: c1.impact, surprise: surpriseOf(capture, ratingOfRank('30k')), repeats: 0, event: false };
  near(significance(s1), 0.375);
  assert.ok(speaks(s1));
  // Note: case 2, the CPU kills an 8-stone group of a 5k player on 19x19.
  const c2 = impactOf({ tactical: 16, wr: null, own: null, size: 19, trusted: false });
  near(c2.impact, 2 / 3);
  const s2 = { impact: c2.impact, surprise: surpriseOf(capture, ratingOfRank('5k')), repeats: 0, event: true };
  near(significance(s2), 1 / 3);
  assert.ok(speaks(s2));
  // Note: case 3, the CPU captures 2 stones of a 5k player.
  const c3 = impactOf({ tactical: 4, wr: null, own: null, size: 19, trusted: false });
  const s3 = { impact: c3.impact, surprise: surpriseOf(capture, ratingOfRank('5k')), repeats: 0, event: true };
  near(significance(s3), 1 / 6);
  assert.ok(!speaks(s3));
  // Note: case 4, a 30k player runs 3 stones out of a working ladder on 9x9.
  const ladder = concept('ladder', 'liberties-capture', '26k', '12k');
  const c4 = impactOf({ tactical: 6, wr: null, own: null, size: 9, trusted: true });
  near(c4.impact, 0.6);
  const sur4 = surpriseOf(ladder, ratingOfRank('30k'));
  assert.ok(Math.abs(sur4 - 0.7) < 0.02, `surprise ${sur4}`);
  const s4 = { impact: c4.impact, surprise: sur4, repeats: 0, event: false };
  assert.ok(Math.abs(significance(s4) - 0.42) < 0.02);
  assert.ok(speaks(s4));
  // Note: case 5, a routine opening move with a 0.02 swing, at every rank.
  const opening = concept('approach', 'opening-direction', '11k', '1d');
  const c5 = impactOf({ tactical: 0, wr: 0.02, own: 0.3, size: 19, trusted: true });
  near(c5.points, 0.8);
  assert.ok(Math.abs(c5.impact - 0.09) < 0.005);
  for (const rank of ['30k', '20k', '12k', '5k', '3d']) {
    assert.ok(!speaks({ impact: c5.impact, surprise: surpriseOf(opening, ratingOfRank(rank)), repeats: 0, event: false }));
  }
});

test('significance: repeats damp', () => {
  const base = { impact: 0.7, surprise: 0.6, event: false };
  // Note: repeatDamp is 0.5 since fix round 7 of Task 5.
  near(significance({ ...base, repeats: 2 }) / significance({ ...base, repeats: 0 }), 0.25);
});

test('significance: event floor', () => {
  near(significance({ impact: 0.8, surprise: 0.01, repeats: 0, event: true }), 0.4);
  near(significance({ impact: 0.8, surprise: 0.01, repeats: 0, event: false }), 0.008);
  near(significance({ impact: 0.8, surprise: 0.9, repeats: 0, event: true }), 0.72);
});

test('significance: learning and the trust cut-off', () => {
  assert.equal(TRUST_CUTOFF, 1000);
  const atari = concept('atari', 'liberties-capture', '30k', '25k');
  assert.ok(learning(atari, ratingOfRank('28k')));
  assert.ok(!learning(atari, ratingOfRank('5k')));
});

test('pick: highest above threshold wins, none below', () => {
  const c = (sig, id) => ({ sig, conceptId: id });
  assert.equal(pick([c(0.1, 'a'), c(0.4, 'b'), c(0.3, 'c')]).conceptId, 'b');
  assert.equal(pick([c(0.1, 'a'), c(0.2, 'b'), c(0.249, 'c')]), null);
  assert.equal(pick([c(0.3, 'a'), c(0.3, 'b')]).conceptId, 'a');
  assert.equal(pick([c(0.25, 'a')]).conceptId, 'a');
  assert.equal(pick([c(0.3, 'a')], { threshold: 0.5 }), null);
  assert.equal(pick([]), null);
});

// Note: Task 3, groups.

const at = (c, size = 9) => parseCoord(c, size);
const sorted = (a) => [...a].sort((x, y) => x - y);
const coordOf = (q, size = 9) => coord(q, size);
/** Plays a move on a position and lists the stones it captured. */
function move(pos, c, color) {
  const idx = at(c, pos.size);
  const next = playAt(pos, idx, color);
  assert.ok(next, `illegal ${c}`);
  const captured = [];
  for (let q = 0; q < pos.board.length; q++) if (pos.board[q] && !next.board[q] && q !== idx) captured.push(q);
  return { before: pos, after: next, move: idx, captured };
}

test('groups: gameAt replays moves and handicap', () => {
  const pts = handicapPoints(9, 2);
  const game = new Game(9, 0.5);
  game.placeHandicap(pts);
  const ref = new Game(9, 0.5);
  ref.placeHandicap(pts);
  const moves = ['E5', 'D5', 'E4', 'D4', 'E6', 'D6'];
  moves.forEach((c, i) => {
    assert.ok(game.play(at(c)).ok);
    if (i < 4) ref.play(at(c));
  });
  const g = gameAt(game, 4);
  assert.deepEqual([...g.board], [...ref.board]);
  assert.equal(g.moves.length, 4);
  assert.equal(g.toPlay, ref.toPlay);
  assert.deepEqual(g.handicap, pts);
  assert.equal(g.komi, 0.5);
  assert.equal(game.moves.length, 6);
  assert.deepEqual([...gameAt(game, 0).board], [...ref.clone().board].map((v, q) => (pts.includes(q) ? 1 : 0)));
});

test('groups: affected points cover the fact, its chains and their neighbours', () => {
  const pos = fromRows([
    '.........',
    '.........',
    '..XX.....',
    '..OOO....',
    '.......X.',
    '.....X...',
    '.........',
    '.........',
    '.X.......',
  ]);
  const fact = { concept: 'x', color: WHITE, points: [at('D6')], key: at('D6'), severity: 3 };
  assert.deepEqual(affectedPoints(pos, fact, []), sorted(['C7', 'D7', 'C6', 'D6', 'E6'].map((c) => at(c))));
  const withEmpty = { ...fact, points: [at('D6'), at('F4')] };
  assert.deepEqual(affectedPoints(pos, withEmpty, []), sorted(['C7', 'D7', 'C6', 'D6', 'E6', 'F4'].map((c) => at(c))));
});

test('groups: captured stones are affected', () => {
  const pos = fromRows([
    '.........',
    '.........',
    '..XO.....',
    '.XO.O....',
    '..XO.....',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const r = move(pos, 'D6', BLACK);
  assert.deepEqual(r.captured, [at('C6')]);
  const fact = { concept: 'capture', color: BLACK, points: [at('D6')], key: at('D6'), severity: 1 };
  const pts = affectedPoints(r.after, fact, r.captured);
  assert.ok(pts.includes(at('C6')));
  assert.ok(pts.includes(at('D6')) && pts.includes(at('D7')) && pts.includes(at('E6')));
  assert.deepEqual(pts, sorted(new Set(pts)));
});

test('groups: a capture is reported', () => {
  const pos = fromRows([
    '.........',
    '.OOOO....',
    'OXXXX....',
    '.OOOO....',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const r = move(pos, 'F7', WHITE);
  assert.equal(r.captured.length, 4);
  const changes = groupChanges({ ...r, player: BLACK, ownershipBefore: null, ownershipAfter: null });
  assert.deepEqual(changes, [{ kind: 'captured', stones: sorted(r.captured) }]);
});

test('groups: a kill is reported', () => {
  // Note: White fills the last outside liberty and leaves a two-point eye, a dead shape.
  const pos = fromRows([
    '..XO.....',
    'XXXO.....',
    '.OOO.....',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const r = move(pos, 'A7', WHITE);
  const changes = groupChanges({ ...r, player: BLACK, ownershipBefore: null, ownershipAfter: null });
  assert.deepEqual(changes, [{ kind: 'killed', stones: sorted(['C9', 'A8', 'B8', 'C8'].map((c) => at(c))) }]);
});

test('groups: an invaded eye space is not one eye', () => {
  // Note: eyesOf no longer counts the big space once White is inside, yet Black still has two eyes.
  const pos = fromRows([
    '.XXXXX...',
    'XX...X...',
    '.X...X...',
    '.X...X...',
    '.XXXXX...',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const r = move(pos, 'D7', WHITE);
  assert.deepEqual(groupChanges({ ...r, player: BLACK, ownershipBefore: null, ownershipAfter: null }), []);
});

test('groups: far chains are ignored', () => {
  const pos = fromRows([
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '..XXXX...',
    '.........',
  ]);
  const black = ['C2', 'D2', 'E2', 'F2'].map((c) => at(c));
  const ownershipBefore = new Float32Array(81);
  const ownershipAfter = new Float32Array(81);
  for (const q of black) { ownershipBefore[q] = 1; ownershipAfter[q] = -1; }
  const far = move(pos, 'E6', WHITE);
  assert.deepEqual(groupChanges({ ...far, player: BLACK, ownershipBefore, ownershipAfter }), []);
  // Note: the same ownership change next to the move is reported, so distance is what silences it.
  const near = move(pos, 'D4', WHITE);
  assert.deepEqual(groupChanges({ ...near, player: BLACK, ownershipBefore, ownershipAfter }), [{ kind: 'killed', stones: sorted(black) }]);
});

test('groups: an alive group stays quiet', () => {
  const pos = fromRows([
    '.X.X.....',
    'XXXX.....',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const r = move(pos, 'E8', WHITE);
  assert.deepEqual(groupChanges({ ...r, player: BLACK, ownershipBefore: null, ownershipAfter: null }), []);
});

// Note: Task 4, threats and chances.

const CONCEPTS4 = new Map([
  ['atari', { id: 'atari', name: 'Atari', category: 'liberties-capture', proficiency: { learn: '30k', master: '25k' }, effect: null,
    text: { miss: 'Your stones are still in *atari* after {move}.', praise: 'You answered the *atari* with {move}.' } }],
  ['extend', { id: 'extend', name: 'Extend', category: 'liberties-capture', proficiency: { learn: '30k', master: '25k' }, effect: null,
    text: { praise: 'You *extended* at {move} and your stones are out of atari.' } }],
  ['ladder', { id: 'ladder', name: 'Ladder', category: 'liberties-capture', proficiency: { learn: '26k', master: '12k' }, effect: null,
    text: { miss: '{move} runs out of a working *ladder*.', praise: 'You read the *ladder*.' } }],
  ['one-eye', { id: 'one-eye', name: 'One eye', category: 'eyes-life-death', proficiency: { learn: '26k', master: '15k' }, effect: null,
    text: { miss: 'Your group at {points} still has one eye.' } }],
  ['snapback', { id: 'snapback', name: 'Snapback', category: 'liberties-capture', proficiency: { learn: '20k', master: '10k' }, effect: null,
    text: { praise: 'You took the *snapback* with {move}.' } }],
]);
const byId = (id) => CONCEPTS4.get(id);
const R28 = ratingOfRank('28k');
const R25 = ratingOfRank('25k');
const R5 = ratingOfRank('5k');
// Note: a threat fact is coloured as the side that profits, as facts.js emits it.
const fact = (concept, color, points, moves, severity = points.length) =>
  ({ concept, color, points: points.map((c) => at(c)), key: at(points[0]), severity, moves: moves.map((c) => at(c)) });
const cpuCall = (r, o) => ({ before: r.before, after: r.after, threatsBefore: [], threatsAfter: [], chancesBefore: [], chancesAfter: [],
  rating: R28, conceptById: byId, ...o });
const playerCall = (r, o) => ({ move: r.move, before: r.before, after: r.after, captured: r.captured, threatsAfter: [], chancesAfter: [],
  rating: R28, conceptById: byId, ...o });

const LADDER_START = fromRows([
  '.........',
  '.........',
  '.........',
  '....O....',
  '...OX....',
  '...O.....',
  '.........',
  '.........',
  '.........',
], WHITE);
const ESCAPE_START = fromRows([
  '.........',
  '.........',
  '.OOOO....',
  'OXXXX....',
  '.OOO.....',
  '.........',
  '.........',
  '.........',
  '.........',
], WHITE);
const ONE_EYE_START = fromRows([
  '.........',
  '.........',
  '.........',
  '.........',
  '.........',
  '.........',
  '.OOOOOOO.',
  '.OXXXXXO.',
  '.OX...X..',
], WHITE);
// Note: found by a random search; extending at G8 leaves two liberties and the ladder reading meets a ko.
const KO_LADDER = fromRows([
  'XO.X.OXO.',
  'XXX..O..X',
  '.X..O..X.',
  'O..O.OXO.',
  'X.OOOXO.O',
  'O......O.',
  '.X.O.X..O',
  '.XOXO.X.X',
  '....X...X',
], BLACK);
const SELF_ATARI_START = fromRows([
  '.........',
  '.........',
  '.........',
  '....X....',
  '...X.X...',
  '.........',
  '.........',
  '.........',
  '.........',
], WHITE);

test('threats: keys and new threats', () => {
  const a = fact('atari', WHITE, ['E5', 'E4'], ['F4']);
  assert.equal(threatKey(a), `atari:${Math.min(at('E5'), at('E4'))}:${a.key}`);
  const b = fact('ladder', WHITE, ['C3'], ['C4']);
  assert.deepEqual(newThreats([a], [a, b]), [b]);
  assert.deepEqual(newThreats([a, b], [a]), []);
});

test('threats: kinds from reading', () => {
  const ladder = move(LADDER_START, 'F5', WHITE);
  assert.equal(threatKind(fact('atari', WHITE, ['E5'], ['E4']), ladder.after, BLACK), 'lost');
  assert.equal(threatKind(fact('ladder', WHITE, ['E5'], ['E4']), ladder.after, BLACK), 'lost');
  const escape = move(ESCAPE_START, 'E5', WHITE);
  assert.equal(threatKind(fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']), escape.after, BLACK), 'urgent');
  const eye = move(ONE_EYE_START, 'H1', WHITE);
  assert.equal(threatKind(fact('one-eye', WHITE, ['C2'], ['E1']), eye.after, BLACK), 'urgent');
  assert.equal(threatKind(fact('atari', WHITE, ['G9'], ['G8']), KO_LADDER, BLACK), 'unknown');
  assert.equal(threatKind(fact('atari', WHITE, ['A1'], []), KO_LADDER, BLACK), 'unknown');
});

test('threats: a fresh threat is silent', () => {
  const t = createTracker();
  const r = move(ESCAPE_START, 'E5', WHITE);
  const atari = fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']);
  assert.deepEqual(t.afterCpu(cpuCall(r, { moveNo: 10, threatsAfter: [atari], rating: R28, conceptById: byId })), []);
});

test('threats: running out of a working ladder is a miss, once', () => {
  const t = createTracker();
  const c1 = move(LADDER_START, 'F5', WHITE);
  const atari1 = fact('atari', WHITE, ['E5'], ['E4'], 1);
  assert.deepEqual(t.afterCpu(cpuCall(c1, { moveNo: 10, threatsAfter: [atari1] })), []);
  const p1 = move(c1.after, 'E4', BLACK);
  const ladder1 = fact('ladder', WHITE, ['E5', 'E4'], ['E3'], 2);
  const out = t.afterPlayer(playerCall(p1, { moveNo: 11, threatsAfter: [ladder1] }));
  assert.equal(out.length, 1);
  assert.equal(out[0].tone, 'miss');
  assert.equal(out[0].source, 'threat');
  assert.equal(out[0].key, at('E4'));
  assert.equal(out[0].conceptId, 'ladder');
  assert.equal(out[0].template, byId('ladder').text.miss);
  near(out[0].impact, 4 / 8);
  assert.ok(out[0].sig > 0);
  t.markShown(out[0].threatKey);
  assert.ok(t.commentedThreats.has(out[0].threatKey));
  const c2 = move(p1.after, 'E3', WHITE);
  const atari2 = fact('atari', WHITE, ['E5', 'E4'], ['F4'], 2);
  assert.deepEqual(t.afterCpu(cpuCall(c2, { moveNo: 12, threatsBefore: [ladder1], threatsAfter: [atari2] })), []);
  const p2 = move(c2.after, 'F4', BLACK);
  const ladder2 = fact('ladder', WHITE, ['E5', 'E4', 'F4'], ['G4'], 3);
  assert.deepEqual(t.afterPlayer(playerCall(p2, { moveNo: 13, threatsAfter: [ladder2] })), []);
});

test('threats: leaving a working ladder alone is silent', () => {
  const t = createTracker();
  const c1 = move(LADDER_START, 'F5', WHITE);
  const atari1 = fact('atari', WHITE, ['E5'], ['E4'], 1);
  t.afterCpu(cpuCall(c1, { moveNo: 10, threatsAfter: [atari1] }));
  const p1 = move(c1.after, 'B2', BLACK);
  assert.deepEqual(t.afterPlayer(playerCall(p1, { moveNo: 11, threatsAfter: [atari1] })), []);
});

test('threats: an ignored escapable atari is a miss', () => {
  const t = createTracker();
  const c = move(ESCAPE_START, 'E5', WHITE);
  const atari = fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']);
  t.afterCpu(cpuCall(c, { moveNo: 10, threatsAfter: [atari] }));
  const p = move(c.after, 'A1', BLACK);
  const out = t.afterPlayer(playerCall(p, { moveNo: 11, threatsAfter: [atari] }));
  assert.equal(out.length, 1);
  assert.equal(out[0].tone, 'miss');
  assert.equal(out[0].key, at('E5'));
  assert.equal(out[0].conceptId, 'atari');
  near(out[0].impact, 8 / 12);
});

test('threats: an ignored urgent one-eye threat needs a win-rate drop', () => {
  const run = (drop, rating) => {
    const t = createTracker();
    const c = move(ONE_EYE_START, 'H1', WHITE);
    const threat = fact('one-eye', WHITE, ['C2', 'D2', 'E2', 'F2', 'G2', 'C1', 'G1'], ['E1']);
    t.afterCpu(cpuCall(c, { moveNo: 20, threatsAfter: [threat] }));
    const p = move(c.after, 'E7', BLACK);
    const analyses = { before: analysis(0.6, 9), after: analysis(0.6 - drop, 9) };
    return t.afterPlayer(playerCall(p, { moveNo: 21, threatsAfter: [threat], rating, analyses }));
  };
  const out = run(0.15, R28);
  assert.equal(out.length, 1);
  assert.equal(out[0].tone, 'miss');
  assert.equal(out[0].key, at('H1'));
  assert.deepEqual(run(0.02, R28), []);
  assert.deepEqual(run(0.15, R5), []);
});

test('threats: a correct answer earns praise while learning', () => {
  const run = (rating) => {
    const t = createTracker();
    const c = move(ESCAPE_START, 'E5', WHITE);
    const atari = fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']);
    t.afterCpu(cpuCall(c, { moveNo: 10, threatsAfter: [atari] }));
    const p = move(c.after, 'F6', BLACK);
    return t.afterPlayer(playerCall(p, { moveNo: 11, threatsAfter: [], rating }));
  };
  const out = run(R28);
  assert.equal(out.length, 1);
  assert.equal(out[0].tone, 'praise');
  assert.equal(out[0].key, at('F6'));
  // Note: the answer is named by its own concept, since the atari praise speaks of the attacker.
  assert.equal(out[0].conceptId, 'extend');
  assert.equal(out[0].template, byId('extend').text.praise);
  assert.deepEqual(run(R5), []);
});

test('threats: an unknown kind is never voiced', () => {
  const atari = fact('atari', WHITE, ['G9'], ['G8'], 1);
  const branches = [
    ['G8', [fact('ladder', WHITE, ['G9', 'G8'], ['H8'], 2)]],
    ['A3', [atari]],
    ['G8', []],
  ];
  for (const [c, threatsAfter] of branches) {
    const t = createTracker();
    const pre = { before: KO_LADDER, after: { ...KO_LADDER, toPlay: BLACK, last: at('H9') } };
    assert.deepEqual(t.afterCpu(cpuCall(pre, { moveNo: 30, threatsAfter: [atari] })), []);
    const p = move(KO_LADDER, c, BLACK);
    assert.deepEqual(t.afterPlayer(playerCall(p, { moveNo: 31, threatsAfter })), [], c);
  }
});

test('chances: silent until the player replies, praise if taken', () => {
  const t = createTracker();
  const c = move(SELF_ATARI_START, 'E5', WHITE);
  const chance = fact('snapback', BLACK, ['E5'], ['E4'], 1);
  const missed = { notKnown: [], slipped: ['snapback'] };
  assert.deepEqual(t.afterCpu(cpuCall(c, { moveNo: 40, chancesAfter: [chance], missed, rating: R25, conceptById: byId })), []);
  const p = move(c.after, 'E4', BLACK);
  assert.deepEqual(p.captured, [at('E5')]);
  const out = t.afterPlayer(playerCall(p, { moveNo: 41, rating: R25 }));
  assert.equal(out.length, 1);
  assert.equal(out[0].tone, 'praise');
  assert.equal(out[0].source, 'chance');
  assert.equal(out[0].key, at('E4'));
  assert.equal(out[0].conceptId, 'snapback');
});

test('chances: a missed chance is voiced when it is gone', () => {
  const run = (missed) => {
    const t = createTracker();
    const c1 = move(SELF_ATARI_START, 'E5', WHITE);
    const chance = fact('snapback', BLACK, ['E5'], ['E4'], 1);
    const all = [];
    all.push(...t.afterCpu(cpuCall(c1, { moveNo: 40, chancesAfter: [chance], missed, rating: R25, conceptById: byId })));
    const p = move(c1.after, 'A1', BLACK);
    all.push(...t.afterPlayer(playerCall(p, { moveNo: 41, chancesAfter: [chance], rating: R25 })));
    assert.deepEqual(all, []);
    const c2 = move(p.after, 'E4', WHITE);
    return t.afterCpu(cpuCall(c2, { moveNo: 42, chancesBefore: [chance], chancesAfter: [], rating: R25, conceptById: byId }));
  };
  const out = run({ notKnown: ['snapback'], slipped: [] });
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'chance');
  assert.equal(out[0].tone, 'miss');
  assert.equal(out[0].key, at('E5'));
  assert.equal(out[0].template, "White's {move} gave you a chance at E4: *snapback*. It is gone now.");
  assert.deepEqual(run(undefined), []);
});

test('chances: without missed nothing is recorded', () => {
  const t = createTracker();
  const c = move(SELF_ATARI_START, 'E5', WHITE);
  const chance = fact('snapback', BLACK, ['E5'], ['E4'], 1);
  assert.deepEqual(t.afterCpu(cpuCall(c, { moveNo: 40, chancesAfter: [chance], missed: undefined, rating: R25, conceptById: byId })), []);
  const p = move(c.after, 'E4', BLACK);
  assert.deepEqual(t.afterPlayer(playerCall(p, { moveNo: 41, rating: R25 })), []);
  const other = { notKnown: ['atari'], slipped: [] };
  const t2 = createTracker();
  t2.afterCpu(cpuCall(c, { moveNo: 40, chancesAfter: [chance], missed: other, rating: R25, conceptById: byId }));
  assert.deepEqual(t2.afterPlayer(playerCall(p, { moveNo: 41, rating: R25 })), []);
});

test('chances: a declined bait the CPU did not report as missed gives no comment', () => {
  // Note: a stone thrown into atari is a new atari threat against the CPU; declining it was right.
  const t = createTracker();
  const c1 = move(SELF_ATARI_START, 'E5', WHITE);
  const bait = fact('atari', BLACK, ['E5'], ['E4'], 1);
  const all = [...t.afterCpu(cpuCall(c1, { moveNo: 40, chancesAfter: [bait], missed: { notKnown: [], slipped: [] }, rating: R25, conceptById: byId }))];
  const p = move(c1.after, 'A1', BLACK);
  all.push(...t.afterPlayer(playerCall(p, { moveNo: 41, chancesAfter: [bait], rating: R25 })));
  const c2 = move(p.after, 'E4', WHITE);
  all.push(...t.afterCpu(cpuCall(c2, { moveNo: 42, chancesBefore: [bait], chancesAfter: [], rating: R25, conceptById: byId })));
  assert.deepEqual(all, []);
});

test('chances: a move on the line that is not its first move does not take the chance', () => {
  const t = createTracker();
  const c = move(SELF_ATARI_START, 'E5', WHITE);
  const chance = fact('snapback', BLACK, ['E5'], ['E4', 'A1'], 1);
  t.afterCpu(cpuCall(c, { moveNo: 40, chancesAfter: [chance], missed: { notKnown: ['snapback'], slipped: [] }, rating: R25, conceptById: byId }));
  const p = move(c.after, 'A1', BLACK);
  assert.deepEqual(t.afterPlayer(playerCall(p, { moveNo: 41, rating: R25, chancesAfter: [chance] })), []);
});

test('tracker: a gap in move numbers clears everything', () => {
  const t = createTracker();
  const c = move(ESCAPE_START, 'E5', WHITE);
  const atari = fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']);
  t.afterCpu(cpuCall(c, { moveNo: 10, threatsAfter: [atari] }));
  const p = move(c.after, 'A1', BLACK);
  assert.deepEqual(t.afterPlayer(playerCall(p, { moveNo: 13, threatsAfter: [atari] })), []);
});

test('tracker: old entries expire after six plies', () => {
  const run = (joinAt) => {
    const t = createTracker();
    const c1 = move(LADDER_START, 'F5', WHITE);
    const atari1 = fact('atari', WHITE, ['E5'], ['E4'], 1);
    t.afterCpu(cpuCall(c1, { moveNo: 10, threatsAfter: [atari1] }));
    const quiet = move(c1.after, 'A1', BLACK);
    for (let n = 11; n < joinAt; n++) {
      const out = n % 2
        ? t.afterPlayer(playerCall(quiet, { moveNo: n, threatsAfter: [atari1] }))
        : t.afterCpu(cpuCall(quiet, { moveNo: n, threatsBefore: [atari1], threatsAfter: [atari1] }));
      assert.deepEqual(out, []);
    }
    const p = move(c1.after, 'E4', BLACK);
    return t.afterPlayer(playerCall(p, { moveNo: joinAt, threatsAfter: [fact('ladder', WHITE, ['E5', 'E4'], ['E3'], 2)] }));
  };
  assert.equal(run(15).length, 1);
  assert.deepEqual(run(17), []);
});

// Note: Tasks 2-4, fix round 1.

const VITAL_BOARDS = {
  'bulky five': [['.........', '.OOOOOO..', '.OXXXXO..', 'OOX..XOO.', 'OX...XXO.', 'OXXXXXXO.', 'OOOOOOOO.', '.........', '.........'], 'D5'],
  'straight three': [['.........', '.........', '.OOOOO...', 'OXXXXXO..', 'OX...XO..', 'OXXXXXO..', 'OOOOOOO..', '.........', '.........'], 'D5'],
  'pyramid four': [['.........', '.OOOOOOO.', '.OXXXXXO.', '.OX...XO.', '.OXX.XXO.', '.OXXXXXO.', '.OOOOOOO.', '.........', '.........'], 'E6'],
};

test('groups: a kill on the vital point is reported', () => {
  for (const [name, [rows, vital]] of Object.entries(VITAL_BOARDS)) {
    const pos = fromRows(rows, WHITE);
    const r = move(pos, vital, WHITE);
    const changes = groupChanges({ ...r, player: BLACK, ownershipBefore: null, ownershipAfter: null });
    const stones = sorted(chainAt(pos, pos.board.indexOf(BLACK)).stones);
    assert.deepEqual(changes, [{ kind: 'killed', stones }], name);
    // Note: no other White move kills.
    for (let q = 0; q < 81; q++) {
      if (q === at(vital) || pos.board[q] || !playAt(pos, q, WHITE)) continue;
      const other = move(pos, coordOf(q), WHITE);
      assert.deepEqual(groupChanges({ ...other, player: BLACK, ownershipBefore: null, ownershipAfter: null }), [], `${name} ${coordOf(q)}`);
    }
  }
});

test('threats: an unrelated fact on answered stones is not a miss', () => {
  const t = createTracker();
  const c = move(ESCAPE_START, 'E5', WHITE);
  const atari = fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']);
  t.afterCpu(cpuCall(c, { moveNo: 10, threatsAfter: [atari] }));
  const p = move(c.after, 'F6', BLACK);
  const cut = fact('cut', WHITE, ['B6', 'C6', 'D6', 'E6', 'F6'], ['G6']);
  const out = t.afterPlayer(playerCall(p, { moveNo: 11, threatsAfter: [cut] }));
  assert.deepEqual(out.filter((x) => x.tone === 'miss'), []);
});

// Note: the breaker at C2 stops the ladder, and readNet finds no net, which proves nothing.
const TWO_LIB_START = fromRows([
  '.........',
  '.........',
  '.........',
  '....O....',
  '....XO...',
  '.....O...',
  '.........',
  '..X......',
  '.........',
], WHITE);

test('threats: a two-liberty answer earns no praise', () => {
  const t = createTracker();
  const c = move(TWO_LIB_START, 'D5', WHITE);
  const atari = fact('atari', WHITE, ['E5'], ['E4'], 1);
  assert.equal(threatKind(atari, c.after, BLACK), 'urgent');
  t.afterCpu(cpuCall(c, { moveNo: 10, threatsAfter: [atari] }));
  const p = move(c.after, 'E4', BLACK);
  assert.equal(chainAt(p.after, at('E4')).liberties.length, 2);
  assert.deepEqual(t.afterPlayer(playerCall(p, { moveNo: 11, threatsAfter: [] })), []);
});

test('tracker: the stones of a shown chase are exported', () => {
  const t = createTracker();
  const c1 = move(LADDER_START, 'F5', WHITE);
  const atari1 = fact('atari', WHITE, ['E5'], ['E4'], 1);
  t.afterCpu(cpuCall(c1, { moveNo: 10, threatsAfter: [atari1] }));
  const p1 = move(c1.after, 'E4', BLACK);
  const ladder1 = fact('ladder', WHITE, ['E5', 'E4'], ['E3'], 2);
  const [shown] = t.afterPlayer(playerCall(p1, { moveNo: 11, threatsAfter: [ladder1] }));
  assert.equal(t.covers([at('E5')]), false);
  t.markShown(shown.threatKey);
  const c2 = move(p1.after, 'E3', WHITE);
  t.afterCpu(cpuCall(c2, { moveNo: 12, threatsBefore: [ladder1], threatsAfter: [fact('atari', WHITE, ['E5', 'E4'], ['F4'], 2)] }));
  const p2 = move(c2.after, 'F4', BLACK);
  const ladder2 = fact('ladder', WHITE, ['E5', 'E4', 'F4'], ['G4'], 3);
  t.afterPlayer(playerCall(p2, { moveNo: 13, threatsAfter: [ladder2] }));
  const c3 = move(p2.after, 'G4', WHITE);
  t.afterCpu(cpuCall(c3, { moveNo: 14, threatsBefore: [ladder2], threatsAfter: [fact('atari', WHITE, ['E5', 'E4', 'F4'], ['F3'], 3)] }));
  for (const c of ['E5', 'E4', 'F4']) assert.ok(t.shownStones().has(at(c)), c);
  assert.ok(t.covers(['E5', 'E4', 'F4'].map((c) => at(c))));
  assert.ok(!t.covers([at('E5'), at('A1')]));
  assert.ok(!t.covers([]));
});

test('tracker: scoring inputs are required', () => {
  const t = createTracker();
  const c = move(ESCAPE_START, 'E5', WHITE);
  assert.throws(() => t.afterCpu(cpuCall(c, { moveNo: 10, rating: undefined })), TypeError);
  assert.throws(() => t.afterCpu(cpuCall(c, { moveNo: 10, conceptById: undefined })), TypeError);
  const p = move(c.after, 'A1', BLACK);
  assert.throws(() => t.afterPlayer(playerCall(p, { moveNo: 11, conceptById: undefined })), TypeError);
});

// Note: Task 1, analysis for the judge.
import { createAnalyst as t1CreateAnalyst } from '../public/goban/js/tutor/analysis.js';
import { createTutor as t1CreateTutor } from '../public/goban/js/tutor/tutor.js';
import { MemoryStorage as T1Storage } from '../public/goban/js/elo.js';

const t1Tick = () => new Promise((r) => setTimeout(r, 0));

function t1FakeWorker() {
  const f = { sent: [], w: null };
  f.make = () => {
    f.w = { onmessage: null, onerror: null, postMessage(m) { f.sent.push(m); }, terminate() {} };
    return f.w;
  };
  return f;
}

function t1FakeAnalyst() {
  const calls = [];
  return {
    calls,
    request(game, moveNo, opts) {
      calls.push({ moveNo, opts });
      return Promise.resolve({ moveNo, winrate: 0.4 + moveNo / 100, ownership: new Float32Array(game.size * game.size) });
    },
    dispose() {},
  };
}

function t1Scene() {
  return { tutorLayer: { show() {}, fade() {}, clear() {}, geometry: () => ({}) } };
}

/** Plays `n` alternating stones, black first, calling afterMove after each. */
async function t1Play(t, g, from, to) {
  for (let i = from; i <= to; i++) {
    g.play(i);
    t.afterMove(g);
    await t1Tick();
  }
}

test('analyst: seed reaches the worker', async () => {
  const f = t1FakeWorker();
  const a = t1CreateAnalyst(f.make);
  const p = a.request({}, 3, { seed: 199 });
  assert.equal(f.sent[0].seed, 199);
  f.w.onmessage({ data: { type: 'analysis', id: f.sent[0].id, moveNo: 3, winrate: 0.5, ownership: new Float32Array(4), seed: 199 } });
  assert.equal((await p).seed, 199);
  const q = a.request({}, 4);
  await t1Tick();
  assert.equal('seed' in f.sent[1], false);
  f.w.onmessage({ data: { type: 'analysis', id: f.sent[1].id, moveNo: 4, winrate: 0.5, ownership: new Float32Array(4) } });
  assert.equal((await q).moveNo, 4);
});

test('tutor ctx: previous ply stays readable after the player moves', async () => {
  const an = t1FakeAnalyst();
  const seen = [];
  const t = t1CreateTutor({
    storage: new T1Storage(), analyst: an,
    choose: async (ctx) => { seen.push({ moveNo: ctx.moveNo, before: await ctx.analysis(ctx.moveNo - 1) }); return null; },
  });
  const g = new Game(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  t.attach(t1Scene());
  await t1Play(t, g, 0, 4);
  const last = seen.find((s) => s.moveNo === 5);
  assert.ok(last.before, 'analysis of move 4 is gone');
  near(last.before.winrate, 0.44);
  assert.ok(last.before.ownership instanceof Float32Array);
});

test('tutor ctx: cache keeps six plies', async () => {
  const an = t1FakeAnalyst();
  let ctx9 = null;
  const t = t1CreateTutor({
    storage: new T1Storage(), analyst: an,
    choose: (ctx) => { if (ctx.moveNo === 9) ctx9 = ctx; return null; },
  });
  const g = new Game(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  t.attach(t1Scene());
  await t1Play(t, g, 0, 8);
  assert.equal(await ctx9.analysis(3), null);
  assert.ok(await ctx9.analysis(4));
  assert.ok(await ctx9.analysis(9));
});

test('tutor ctx: reanalyse asks again with seed 199 and is not cached', async () => {
  const an = t1FakeAnalyst();
  let ctx = null;
  const t = t1CreateTutor({
    storage: new T1Storage(), analyst: an,
    choose: (c) => { ctx = c; return null; },
  });
  const g = new Game(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  t.attach(t1Scene());
  await t1Play(t, g, 0, 0);
  const before = an.calls.length;
  const r = await ctx.reanalyse();
  assert.ok(r && r.ownership instanceof Float32Array);
  assert.equal(an.calls.length, before + 1);
  assert.equal(an.calls.at(-1).moveNo, 1);
  assert.equal(an.calls.at(-1).opts.seed, 199);
  assert.equal(an.calls.slice(0, before).every((c) => !c.opts || c.opts.seed === undefined), true);
  // Note: the re-analysis must not replace the cached normal analysis of that ply.
  const cached = await ctx.analysis(1);
  near(cached.winrate, 0.41);
  assert.equal(an.calls.length, before + 1);
});

// Note: Task 1, fix round 1.
test('tutor ctx: reanalyse analyses the position of its ply, not a later one', async () => {
  const sent = [];
  const an = {
    request(game, moveNo, opts) {
      sent.push({ moveNo, opts, moves: game.moves.length });
      return Promise.resolve({ moveNo, winrate: 0.5, ownership: new Float32Array(81) });
    },
    dispose() {},
  };
  let ctx1 = null;
  const t = t1CreateTutor({
    storage: new T1Storage(), analyst: an,
    choose: (c) => { if (c.moveNo === 1) ctx1 = c; return null; },
  });
  const g = new Game(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  t.attach(t1Scene());
  await t1Play(t, g, 0, 2);
  await ctx1.reanalyse();
  const seeded = sent.find((s) => s.opts && s.opts.seed === 199);
  assert.equal(seeded.moveNo, 1);
  assert.equal(seeded.moves, 1);
});

test('analyst: a seeded request never displaces a waiting unseeded one', async () => {
  const f = t1FakeWorker();
  const a = t1CreateAnalyst(f.make);
  const answer = (i) => f.w.onmessage({ data: { type: 'analysis', id: f.sent[i].id, moveNo: f.sent[i].moveNo, winrate: 0.5, ownership: new Float32Array(4), seed: f.sent[i].seed } });
  const p1 = a.request({}, 1);
  const p2 = a.request({}, 2);
  const re = a.request({}, 2, { seed: 199 });
  answer(0);
  assert.equal((await p1).moveNo, 1);
  await t1Tick();
  assert.equal(f.sent[1].seed, undefined);
  answer(1);
  assert.equal((await p2).moveNo, 2);
  await t1Tick();
  assert.equal(f.sent[2].seed, 199);
  answer(2);
  assert.equal((await re).seed, 199);
});

test('analyst: a newer seeded request replaces an older waiting seeded one', async () => {
  const f = t1FakeWorker();
  const a = t1CreateAnalyst(f.make);
  a.request({}, 1);
  const s1 = a.request({}, 1, { seed: 199 });
  const s2 = a.request({}, 2, { seed: 199 });
  assert.equal(await s1, null);
  f.w.onmessage({ data: { type: 'analysis', id: f.sent[0].id, moveNo: 1, winrate: 0.5, ownership: new Float32Array(4) } });
  await t1Tick();
  assert.equal(f.sent[1].moveNo, 2);
  f.w.onmessage({ data: { type: 'analysis', id: f.sent[1].id, moveNo: 2, winrate: 0.5, ownership: new Float32Array(4), seed: 199 } });
  assert.equal((await s2).moveNo, 2);
});

test('analysis-worker: seed is forwarded and echoed only when asked', async () => {
  const posted = [];
  globalThis.self = { postMessage: (m) => posted.push(m) };
  await import('../public/goban/js/analysis-worker.js');
  const game = new Game(9, 6.5);
  game.play(40);
  globalThis.self.onmessage({ data: { type: 'analyse', id: 1, game: game.toJSON(), moveNo: 1, seed: 199 } });
  globalThis.self.onmessage({ data: { type: 'analyse', id: 2, game: game.toJSON(), moveNo: 1 } });
  assert.equal(posted[0].type, 'analysis');
  assert.equal(posted[0].seed, 199);
  assert.equal(posted[1].type, 'analysis');
  assert.equal('seed' in posted[1] && posted[1].seed !== undefined, false);
  delete globalThis.self;
});

// Note: Task 5, the judge.
import { createJudge, FRAMES, frameText } from '../public/goban/js/tutor/judge.js';

const j5Concept = (id, category, learn, master, text) =>
  [id, { id, name: id[0].toUpperCase() + id.slice(1), category, proficiency: { learn, master }, effect: null, text }];
const J5_CONCEPTS = new Map([
  j5Concept('capture', 'liberties-capture', '30k', '24k',
    { praise: 'You took {points} with {move}.', miss: '{move} left the *capture* open.', event: '*Capture*: {move} took {points}.' }),
  j5Concept('atari', 'liberties-capture', '30k', '25k',
    { praise: '*Atari* at {move}.', miss: '{points} stayed in *atari*.', event: '{move} puts {points} in *atari*.' }),
  j5Concept('ladder', 'liberties-capture', '26k', '12k',
    { praise: 'You read the *ladder*.', miss: '{move} runs out of a working *ladder*.', event: '{move} starts a *ladder*.' }),
  j5Concept('net', 'liberties-capture', '24k', '12k',
    { praise: 'The *net* at {move} catches {points}.', miss: '{move} lets {points} out of the *net*.', event: '{move} nets {points}.' }),
  j5Concept('snapback', 'liberties-capture', '20k', '10k', { praise: 'You took the *snapback* with {move}.' }),
  j5Concept('hane', 'shape-good', '17k', '10k', { praise: 'Good *hane* at {move}.', miss: 'The *hane* at {move} was the move.' }),
  j5Concept('empty-triangle', 'shape-bad', '15k', '3k',
    { praise: 'You kept clear of an *empty triangle*.', miss: '{move} makes an *empty triangle*.' }),
  j5Concept('heavy-shape', 'shape-bad', '5k', '1d', { miss: '{move} makes the stones *heavy*.' }),
  j5Concept('big-point', 'opening-direction', '5k', '1d', { praise: 'You took the *big point* at {move}.', miss: '{move} is small.' }),
  j5Concept('no-text', 'liberties-capture', '30k', '24k', {}),
]);
const j5ById = (id) => J5_CONCEPTS.get(id);
const j5Fact = (concept, color, pts, { severity = pts.length, moves = [], size = 9 } = {}) => ({
  concept, color, points: pts.map((c) => parseCoord(c, size)), key: parseCoord(pts[0], size), severity,
  moves: moves.map((c) => parseCoord(c, size)),
});

/** A live Game whose setup stones are moves (Black first), so `gameAt` replays them. */
function j5Game(rows, size = rows ? rows.length : 9) {
  const moves = [];
  for (const [ch, color] of [['X', BLACK], ['O', WHITE]]) {
    (rows ?? []).forEach((row, y) => [...row].forEach((v, x) => { if (v === ch) moves.push({ color, idx: y * size + x }); }));
  }
  const g = Game.fromJSON({ size, komi: 6.5, handicap: [], moves });
  assert.equal(g.moves.length, moves.length, 'setup must replay');
  return g;
}

/** Plays a move for a given colour on the live game. */
function j5Play(g, color, c) {
  g.toPlay = color;
  assert.ok(g.play(parseCoord(c, g.size)).ok, `illegal ${c}`);
}

/**
 * Plays `script` on one live game and asks `judge.choose` after each move.
 * `an[i]` is the analysis after script move i (`an[-1]` the setup position), `second` the re-analysis.
 */
async function j5Run({ rows = null, size, script, human = BLACK, rank, facts = {}, threats = () => [],
  an = {}, second = null, missed = {}, from = 0, judge = null, conceptById = j5ById }) {
  const game = j5Game(rows, size ?? (rows ? rows.length : 9));
  const base = game.moves.length;
  const calls = { reanalyse: 0, facts: [] };
  const j = judge ?? createJudge({
    rating: () => ratingOfRank(rank), conceptById, threats,
    facts: (before, move, color, opts) => {
      calls.facts.push({ move, color, opts });
      return (facts[coord(move, game.size)] ?? []).map((f) => ({ ...f, points: f.points.slice(), moves: f.moves?.slice() }));
    },
  });
  const comments = [];
  for (let i = 0; i < script.length; i++) {
    const [color, c] = script[i];
    j5Play(game, color, c);
    if (i < from) continue;
    const n = game.moves.length;
    if (missed[i]) j.noteMissed(n, missed[i]);
    const ctx = {
      game, moveNo: n, color, human,
      analysis: (m) => Promise.resolve(an[m - base - 1] ?? null),
      reanalyse: () => { calls.reanalyse++; return Promise.resolve(second); },
    };
    const comment = await j.choose(ctx);
    if (comment) comments.push({ i, ...comment });
  }
  return { comments, calls, judge: j, game };
}

const CAP5 = ['.........', '.........', '.........', '.........', '.........', '.........', 'OO.......', 'XXO......', 'XXX......'];
const CAP6 = ['.........', '.........', '.........', '.........', '.........', '.........', 'OOO......', 'XXXO.....', 'XXX......'];
const CAP5_STONES = ['A1', 'B1', 'C1', 'A2', 'B2'];
const CAP6_STONES = ['A1', 'B1', 'C1', 'A2', 'B2', 'C2'];
const j5Sorted = (cs, size = 9) => sorted(cs.map((c) => parseCoord(c, size)));
const j5An = (before, after, size = 9) => ({ '-1': analysis(before, size), 0: analysis(after, size) });

test('judge: a routine move is silent', async () => {
  for (const rank of ['30k', '20k', '12k', '5k']) {
    const r = await j5Run({ script: [[BLACK, 'E5']], rank, an: j5An(0.5, 0.51),
      facts: { E5: [j5Fact('hane', BLACK, ['E5'], { severity: 0 })] } });
    assert.deepEqual(r.comments, [], rank);
  }
});

test('judge: the most significant fact wins', async () => {
  const r = await j5Run({ rows: CAP5, script: [[WHITE, 'D1']], human: WHITE, rank: '30k', an: j5An(0.5, 0.48),
    facts: { D1: [j5Fact('hane', WHITE, ['D1'], { severity: 0 }), j5Fact('capture', WHITE, CAP5_STONES, { severity: 5 })] } });
  assert.equal(r.comments.length, 1);
  const [c] = r.comments;
  assert.equal(c.conceptId, 'capture');
  assert.equal(c.tone, 'praise');
  assert.equal(c.text, j5ById('capture').text.praise);
  assert.deepEqual(c.points, CAP5_STONES.map((s) => at(s)));
  assert.equal(c.key, at('D1'));
  assert.equal(c.moveNo, r.game.moves.length);
});

// Note: shape facts count only the ownership near them, so these runs swing three stones from White to Black.
const J5_SHAPE_ROWS = ['.........', '.........', '.........', '.........', '.........', '...XX....', '.........', '.........', '.........'];
const J5_SHAPE_PTS = ['E5', 'E4', 'D4'];
const j5Own = (v) => Object.fromEntries(J5_SHAPE_PTS.map((c) => [at(c), v]));
const j5Shape = (wr0, wr1, own0, own1) => ({ '-1': analysis(wr0, 9, j5Own(own0)), 0: analysis(wr1, 9, j5Own(own1)) });

test('judge: praise uses the praise text, a bad shape uses the miss text', async () => {
  const good = await j5Run({ rows: J5_SHAPE_ROWS, script: [[BLACK, 'E5']], rank: '20k', an: j5Shape(0.5, 0.52, -1, 1),
    facts: { E5: [j5Fact('hane', BLACK, J5_SHAPE_PTS, { severity: 0 })] } });
  assert.equal(good.comments.length, 1);
  assert.equal(good.comments[0].tone, 'praise');
  assert.equal(good.comments[0].text, 'Good *hane* at {move}.');
  const bad = await j5Run({ rows: J5_SHAPE_ROWS, script: [[BLACK, 'E5']], rank: '20k', an: j5Shape(0.5, 0.48, 1, -1),
    facts: { E5: [j5Fact('empty-triangle', BLACK, J5_SHAPE_PTS, { severity: 0 })] } });
  assert.equal(bad.comments.length, 1);
  assert.equal(bad.comments[0].tone, 'miss');
  assert.equal(bad.comments[0].text, '{move} makes an *empty triangle*.');
});

test('judge: no praise for a losing move', async () => {
  const r = await j5Run({ rows: J5_SHAPE_ROWS, script: [[BLACK, 'E5']], rank: '20k', an: j5Shape(0.5, 0.3, -1, 1),
    facts: { E5: [j5Fact('hane', BLACK, J5_SHAPE_PTS, { severity: 0 })] } });
  assert.deepEqual(r.comments, []);
  // Note: the same local gain without the win-rate drop speaks, so the drop is what silences it.
  const up = await j5Run({ rows: J5_SHAPE_ROWS, script: [[BLACK, 'E5']], rank: '20k', an: j5Shape(0.5, 0.52, -1, 1),
    facts: { E5: [j5Fact('hane', BLACK, J5_SHAPE_PTS, { severity: 0 })] } });
  assert.equal(up.comments.length, 1);
});

test('judge: a CPU capture of a big group is an event', async () => {
  const r = await j5Run({ rows: CAP6, script: [[WHITE, 'D1']], rank: '12k',
    facts: { D1: [j5Fact('capture', WHITE, CAP6_STONES, { severity: 6 })] } });
  assert.equal(r.comments.length, 1);
  const [c] = r.comments;
  assert.equal(c.tone, 'event');
  assert.equal(c.conceptId, null);
  assert.equal(c.text, 'Your stones at {points} were captured by {move}.');
  assert.deepEqual(c.points, j5Sorted(CAP6_STONES));
  assert.equal(c.key, at('D1'));
});

test('judge: the concept is named while it is still learned', async () => {
  const r = await j5Run({ rows: CAP6, script: [[WHITE, 'D1']], rank: '28k',
    facts: { D1: [j5Fact('capture', WHITE, CAP6_STONES, { severity: 6 })] } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].tone, 'event');
  assert.equal(r.comments[0].conceptId, 'capture');
  assert.equal(r.comments[0].text, '*Capture*: {move} took {points}.');
});

/** Analyses for a one-move j5Run: White's move takes Black from 0.5 to 0.3, and the re-analysis agrees (no noise). */
const J7_AGAINST = { an: { '-1': analysis(0.5, 9), 0: analysis(0.3, 9) }, second: analysis(0.3, 9) };

test('judge: a CPU threat is silent', async () => {
  const rows = ['.........', '.........', '.........', '.........', '..XXX....', '.........', '.........', '.........', '.........'];
  const ladder = j5Fact('ladder', WHITE, ['C5', 'D5', 'E5'], { moves: ['D4'] });
  const run = (threats) => j5Run({ rows, script: [[WHITE, 'F5']], rank: '28k', threats,
    facts: { F5: [j5Fact('ladder', WHITE, ['C5', 'D5', 'E5'], { moves: ['D4'] })] } });
  const silent = await run((pos, color) => (color === BLACK && pos.board[at('F5')] === WHITE ? [ladder] : []));
  assert.deepEqual(silent.comments, []);
  // Note: without a threat list the fact still names the player's live stones, which is a fresh threat too.
  assert.deepEqual((await run(() => [])).comments, []);
  // Note: a CPU fact on no player stone is not a threat and speaks when the move turns the game against the player.
  const own = await j5Run({ rows, script: [[WHITE, 'F5']], rank: '28k', ...J7_AGAINST, facts: { F5: [j5Fact('ladder', WHITE, ['F5'], { severity: 3, moves: ['D4'] })] } });
  assert.equal(own.comments.length, 1);
  assert.equal(own.comments[0].text, '{move} starts a *ladder*.');
});

test('judge: outgrown concepts stay silent at low impact', async () => {
  const mine = await j5Run({ rows: ['.........', '.........', '.........', '....X....', '...XOX...', '.........', '.........', '.........', '.........'],
    script: [[BLACK, 'E4']], rank: '12k', an: j5An(0.5, 0.52),
    facts: { E4: [j5Fact('atari', BLACK, ['E5'], { moves: ['E3'] })] } });
  assert.deepEqual(mine.comments, []);
  const theirs = await j5Run({ rows: ['.........', '.........', '.........', '.........', '...OXO...', '.........', '.........', '.........', '.........'],
    script: [[WHITE, 'E6']], rank: '12k', an: j5An(0.5, 0.48),
    facts: { E6: [j5Fact('atari', WHITE, ['E5'], { moves: ['E4'] })] } });
  assert.deepEqual(theirs.comments, []);
});

/** Analyses with a calm history (win rate moving by 0.01) over the three plies before the move. */
const j5Calm = (before, after, size = 9) => ({ '-3': analysis(0.5, size), '-2': analysis(0.51, size), ...j5An(before, after, size) });

test('judge: whole-board facts above the cut-off need large and stable impact', async () => {
  const run = (after, second) => j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '5k', second: second === null ? null : analysis(second, 19),
    an: j5Calm(0.5, after, 19), facts: { Q16: [j5Fact('big-point', BLACK, ['Q16'], { severity: 0, size: 19 })] } });
  const stable = await run(0.9, 0.8);
  assert.equal(stable.comments.length, 1);
  assert.equal(stable.comments[0].text, 'You took the *big point* at {move}.');
  assert.equal(stable.calls.reanalyse, 1);
  const shaky = await run(0.9, 0.6);
  assert.deepEqual(shaky.comments, []);
  assert.equal(shaky.calls.reanalyse, 1);
  const flipped = await run(0.9, 0.4);
  assert.deepEqual(flipped.comments, []);
  const lost = await run(0.9, null);
  assert.deepEqual(lost.comments, []);
  const small = await run(0.6, 0.9);
  assert.deepEqual(small.comments, []);
  assert.equal(small.calls.reanalyse, 0);
  const blind = await j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '5k', second: analysis(0.9, 19),
    facts: { Q16: [j5Fact('big-point', BLACK, ['Q16'], { severity: 0, size: 19 })] } });
  assert.deepEqual(blind.comments, []);
  assert.equal(blind.calls.reanalyse, 0);
});

test('judge: whole-board facts below the cut-off score normally', async () => {
  const r = await j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '15k', an: j5Calm(0.5, 0.8, 19), second: analysis(0.5, 19),
    facts: { Q16: [j5Fact('big-point', BLACK, ['Q16'], { severity: 0, size: 19 })] } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.calls.reanalyse, 0);
});

test('judge: untrusted players get tactical impact only', async () => {
  const run = (rank) => j5Run({ rows: J5_SHAPE_ROWS, script: [[BLACK, 'E5']], rank, an: j5Shape(0.5, 0.0, 1, -1),
    facts: { E5: [j5Fact('heavy-shape', BLACK, J5_SHAPE_PTS, { severity: 0 })] } });
  assert.deepEqual((await run('5k')).comments, []);
  // Note: a trusted player hears the same fact, so only trust silences it.
  assert.equal((await run('15k')).comments.length, 1);
});

test('judge: repeats are damped', async () => {
  const net = (c) => [j5Fact('net', BLACK, [c], { severity: 2, moves: ['A1'] })];
  const r = await j5Run({ script: [[BLACK, 'C3'], [WHITE, 'G7'], [BLACK, 'C5'], [WHITE, 'G5'], [BLACK, 'C7']], rank: '25k',
    facts: { C3: net('C3'), C5: net('C5'), C7: net('C7') } });
  assert.deepEqual(r.comments.map((c) => c.i), [0]);
  const game = j5Game(null, 9);
  j5Play(game, BLACK, 'C7');
  const { candidates } = await createJudge({ rating: () => ratingOfRank('25k'), conceptById: j5ById, threats: () => [], facts: () => net('C7') })
    .evaluate({ game, moveNo: 1, color: BLACK, human: BLACK, analysis: async () => null, reanalyse: async () => null });
  assert.ok(candidates[0].sig >= WEIGHTS.threshold, 'the third one speaks without the earlier comments');
});

test('judge: a new game resets the repeat count', async () => {
  const opts = { script: [[BLACK, 'C3']], rank: '25k', facts: { C3: [j5Fact('net', BLACK, ['C3'], { severity: 2, moves: ['A1'] })] } };
  const first = await j5Run(opts);
  assert.equal(first.comments.length, 1);
  const second = await j5Run({ ...opts, judge: first.judge });
  assert.equal(second.comments.length, 1);
});

test('judge: missing analyses fall back to tactics', async () => {
  const r = await j5Run({ rows: CAP6, script: [[WHITE, 'D1']], human: WHITE, rank: '30k',
    facts: { D1: [j5Fact('capture', WHITE, CAP6_STONES, { severity: 6 })] } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].conceptId, 'capture');
});

test('judge: a missing template drops the candidate', async () => {
  const r = await j5Run({ rows: CAP6, script: [[WHITE, 'D1']], human: WHITE, rank: '30k',
    facts: { D1: [j5Fact('no-text', WHITE, CAP6_STONES, { severity: 6 })] } });
  assert.deepEqual(r.comments, []);
});

test('judge: the real facts module is the default', async () => {
  const game = j5Game(CAP6);
  const judge = createJudge({ rating: () => ratingOfRank('30k') });
  j5Play(game, WHITE, 'D1');
  const n = game.moves.length;
  const out = await judge.evaluate({ game, moveNo: n, color: WHITE, human: BLACK, analysis: async () => null, reanalyse: async () => null });
  assert.ok(out.candidates.some((c) => c.source === 'event' && c.tone === 'event'), 'the capture is an event');
});

test('judge: frames pass placeholders through', () => {
  assert.equal(frameText('chance', { color: WHITE, at: 'D3', name: 'Snapback' }),
    "White's {move} gave you a chance at D3: *snapback*. It is gone now.");
  assert.equal(FRAMES.captured, 'Your stones at {points} were captured by {move}.');
  assert.equal(FRAMES.killed, 'After {move}, your group at {points} cannot live.');
  assert.equal(FRAMES.oneEye, 'After {move}, your group at {points} has only one eye left.');
  assert.equal(frameText('killed'), FRAMES.killed);
});

// Note: the judge's duties toward the tracker (task-2-4-report, "what the judge must do").

const J5_LADDER = ['.........', '.........', '.........', '....O....', '...OX....', '...O.....', '.........', '.........', '.........'];
/** Threats against Black's E5 chain: an atari at one liberty, a ladder at two. */
function j5Chase(pos, color) {
  if (color !== BLACK || pos.board[at('E5')] !== BLACK) return [];
  const c = chainAt(pos, at('E5'));
  const f = (concept) => ({ concept, color: WHITE, points: c.stones.slice(), key: c.liberties[0], severity: c.stones.length, moves: c.liberties.slice() });
  if (c.liberties.length === 1) return [f('atari')];
  return c.liberties.length === 2 && c.stones.length > 1 ? [f('ladder')] : [];
}

test('judge: a run-out ladder speaks once', async () => {
  // Note: the CPU then captures the chased stones, which the chase comment already covered.
  const script = [[WHITE, 'F5'], [BLACK, 'E4'], [WHITE, 'E3'], [BLACK, 'F4'], [WHITE, 'G4'], [BLACK, 'A1'], [WHITE, 'F3']];
  const r = await j5Run({ rows: J5_LADDER, script, rank: '30k', threats: j5Chase,
    facts: {
      E4: [j5Fact('ladder', WHITE, ['E5', 'E4'], { moves: ['E3'] })],
      F4: [j5Fact('ladder', WHITE, ['E5', 'E4', 'F4'], { moves: ['G4'] })],
    } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].i, 1);
  assert.equal(r.comments[0].tone, 'miss');
  assert.equal(r.comments[0].conceptId, 'ladder');
  assert.equal(r.comments[0].key, at('E4'));
});

test('judge: a group reported killed is not reported again when captured', async () => {
  const rows = ['..XO.....', 'XXXO.....', '.OOO.....', '.........', '.........', '.........', '.........', '.........', '.........'];
  const script = [[WHITE, 'A7'], [BLACK, 'G1'], [WHITE, 'A9'], [BLACK, 'H1'], [WHITE, 'B9']];
  const r = await j5Run({ rows, script, rank: '20k' });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].i, 0);
  assert.equal(r.comments[0].text, FRAMES.killed);
  // Note: a judge that did not see the kill reports the capture.
  const late = await j5Run({ rows, script, rank: '20k', from: 4 });
  assert.equal(late.comments.length, 1);
  assert.equal(late.comments[0].text, FRAMES.captured);
});

test('judge: a missed chance is voiced through noteMissed', async () => {
  const rows = ['.........', '.........', '.........', '....X....', '...X.X...', '.........', '.........', '.........', '.........'];
  const chances = (pos, color) => (color === WHITE && pos.board[at('E5')] === WHITE && !pos.board[at('E4')]
    ? [j5Fact('snapback', BLACK, ['E5'], { severity: 1, moves: ['E4'] })] : []);
  const script = [[WHITE, 'E5'], [BLACK, 'A1'], [WHITE, 'E4']];
  const r = await j5Run({ rows, script, rank: '25k', threats: chances, missed: { 0: { notKnown: ['snapback'], slipped: [] } } });
  assert.equal(r.comments.length, 1);
  const [c] = r.comments;
  assert.equal(c.i, 2);
  assert.equal(c.tone, 'miss');
  assert.equal(c.conceptId, 'snapback');
  assert.equal(c.key, at('E5'));
  assert.equal(c.text, "White's {move} gave you a chance at E4: *snapback*. It is gone now.");
  const quiet = await j5Run({ rows, script, rank: '25k', threats: chances });
  assert.deepEqual(quiet.comments, []);
});

test('judge: the move is read before the analyses arrive', async () => {
  const game = j5Game(CAP6);
  const judge = createJudge({ rating: () => ratingOfRank('12k'), conceptById: j5ById, threats: () => [], facts: () => [] });
  j5Play(game, WHITE, 'D1');
  const n = game.moves.length;
  let played = false;
  const ctx = {
    game, moveNo: n, color: WHITE, human: BLACK,
    analysis: async () => {
      if (!played) { played = true; j5Play(game, BLACK, 'J9'); }
      return null;
    },
    reanalyse: async () => null,
  };
  const c = await judge.choose(ctx);
  assert.ok(c, 'the capture is reported');
  assert.equal(c.key, at('D1'));
  assert.equal(c.moveNo, n);
  assert.deepEqual(c.points, j5Sorted(CAP6_STONES));
});

test('judge: a queued move is judged on its own position', async () => {
  const game = j5Game(CAP6);
  const seen = [];
  const judge = createJudge({ rating: () => ratingOfRank('12k'), conceptById: j5ById, facts: () => [],
    threats: (pos) => { seen.push(pos); return []; } });
  let release;
  const gate = new Promise((r) => { release = r; });
  const ctxOf = (color, wait) => ({ game, moveNo: game.moves.length, color, human: BLACK,
    analysis: () => (wait ? gate.then(() => null) : Promise.resolve(null)), reanalyse: async () => null });
  j5Play(game, WHITE, 'D1');
  const first = judge.choose(ctxOf(WHITE, true));
  j5Play(game, BLACK, 'J9');
  const second = judge.choose(ctxOf(BLACK, false));
  j5Play(game, WHITE, 'J8');
  release();
  assert.equal((await first).key, at('D1'));
  assert.equal(await second, null);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((pos) => !pos.board[at('J8')]), 'no position holds a later move');
});

test('judge: facts get the ownership after the move and no concept filter', async () => {
  const r = await j5Run({ script: [[BLACK, 'E5']], rank: '20k', an: j5An(0.5, 0.5) });
  assert.equal(r.calls.facts.length, 1);
  assert.equal(r.calls.facts[0].color, BLACK);
  assert.equal(r.calls.facts[0].move, at('E5'));
  assert.ok(r.calls.facts[0].opts.ownership instanceof Float32Array);
  assert.equal('only' in r.calls.facts[0].opts, false);
});

// Note: Task 5, fix round 1.
import { threatStones } from '../public/goban/js/tutor/threats.js';

const F1_CONCEPTS = new Map([
  ...J5_CONCEPTS,
  j5Concept('vital-point', 'eyes-life-death', '22k', '6k', { miss: 'Play the *vital point* {points}.', praise: 'You took the *vital point*.' }),
  j5Concept('two-eyes', 'eyes-life-death', '28k', '20k', { miss: 'Your group has one eye.', praise: 'Two eyes.' }),
]);
const f1ById = (id) => F1_CONCEPTS.get(id);
const STRAIGHT3 = fromRows(VITAL_BOARDS['straight three'][0], WHITE);

test('threats: the key separates two threats on the same stones', () => {
  const two = fact('atari', WHITE, ['A1', 'B1'], ['C1']);
  const one = { ...two, key: at('D1') };
  assert.notEqual(threatKey(two), threatKey(one));
  assert.deepEqual(newThreats([two], [one]), [one]);
});

test('threats: a vital-point threat stands for the group next to the point', () => {
  const vp = { concept: 'vital-point', color: WHITE, points: [at('D5')], key: at('D5'), severity: 12, moves: [at('D5')] };
  const group = sorted(chainAt(STRAIGHT3, at('B6')).stones);
  assert.deepEqual(sorted(threatStones(vp, STRAIGHT3, BLACK)), group);
  assert.equal(threatKind(vp, STRAIGHT3, BLACK), 'urgent');
  assert.equal(threatKind({ ...vp, concept: 'two-eyes', points: group }, STRAIGHT3, BLACK), 'lost');
  // Note: an ignored vital point is a miss when the engine confirms the loss.
  const t = createTracker();
  const pre = { before: STRAIGHT3, after: { ...STRAIGHT3, toPlay: BLACK, last: at('H9') } };
  t.afterCpu(cpuCall(pre, { moveNo: 30, threatsAfter: [vp], conceptById: f1ById }));
  const p = move(STRAIGHT3, 'H1', BLACK);
  const analyses = { before: analysis(0.6, 9), after: analysis(0.3, 9) };
  const out = t.afterPlayer(playerCall(p, { moveNo: 31, threatsAfter: [vp], conceptById: f1ById, analyses, player: BLACK }));
  assert.equal(out.length, 1);
  assert.equal(out[0].conceptId, 'vital-point');
});

test('chances: a two-eyes chance is never voiced', () => {
  const t = createTracker();
  const c1 = move(SELF_ATARI_START, 'E5', WHITE);
  const chance = fact('two-eyes', BLACK, ['E5'], ['E4'], 1);
  const missed = { notKnown: ['two-eyes'], slipped: [] };
  t.afterCpu(cpuCall(c1, { moveNo: 40, chancesAfter: [chance], missed, conceptById: f1ById }));
  const p = move(c1.after, 'A1', BLACK);
  t.afterPlayer(playerCall(p, { moveNo: 41, chancesAfter: [chance], conceptById: f1ById }));
  const c2 = move(p.after, 'E4', WHITE);
  assert.deepEqual(t.afterCpu(cpuCall(c2, { moveNo: 42, chancesBefore: [chance], chancesAfter: [], conceptById: f1ById })), []);
});

test('tracker: run-out stones join the commented chase at once', () => {
  const t = createTracker();
  const c1 = move(LADDER_START, 'F5', WHITE);
  t.afterCpu(cpuCall(c1, { moveNo: 10, threatsAfter: [fact('atari', WHITE, ['E5'], ['E4'], 1)] }));
  const p1 = move(c1.after, 'E4', BLACK);
  const ladder1 = fact('ladder', WHITE, ['E5', 'E4'], ['E3'], 2);
  const [shown] = t.afterPlayer(playerCall(p1, { moveNo: 11, threatsAfter: [ladder1] }));
  t.markShown(shown.threatKey);
  const c2 = move(p1.after, 'E3', WHITE);
  t.afterCpu(cpuCall(c2, { moveNo: 12, threatsBefore: [ladder1], threatsAfter: [fact('atari', WHITE, ['E5', 'E4'], ['F4'], 2)] }));
  const p2 = move(c2.after, 'F4', BLACK);
  t.afterPlayer(playerCall(p2, { moveNo: 13, threatsAfter: [] }));
  assert.ok(t.covers(['E5', 'E4', 'F4'].map((c) => at(c))));
});

test('judge: a CPU fact on a standing threat is silent', async () => {
  const rows = ['.........', '.........', '.........', '.........', '..XXX....', '.........', '.........', '.........', '.........'];
  const standing = j5Fact('ladder', WHITE, ['C5', 'D5', 'E5'], { moves: ['D4'] });
  // Note: the same threat before and after the move, so it is not new.
  const r = await j5Run({ rows, script: [[WHITE, 'F5']], rank: '28k', threats: (pos, color) => (color === BLACK ? [standing] : []),
    facts: { F5: [j5Fact('ladder', WHITE, ['C5', 'D5', 'E5'], { moves: ['D4'] })] } });
  assert.deepEqual(r.comments, []);
});

test('judge: a CPU fact on captured stones is part of the capture event', async () => {
  const r = await j5Run({ rows: CAP6, script: [[WHITE, 'D1']], rank: '30k',
    facts: { D1: [j5Fact('net', WHITE, CAP6_STONES, { severity: 6, moves: ['D1'] })] } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].text, FRAMES.captured);
});

/** Plays a script with the real facts.js and catalogue, and returns the comments. */
async function f1Real({ rows = null, size, script, rank, human = BLACK }) {
  const game = j5Game(rows, size ?? (rows ? rows.length : 9));
  const judge = createJudge({ rating: () => ratingOfRank(rank) });
  const comments = [];
  for (let i = 0; i < script.length; i++) {
    const [color, c] = script[i];
    j5Play(game, color, c);
    const ctx = { game, moveNo: game.moves.length, color, human, analysis: async () => null, reanalyse: async () => null };
    const comment = await judge.choose(ctx);
    if (comment) comments.push({ i, ...comment });
  }
  return comments;
}
const F1_RANKS = ['30k', '25k', '20k', '12k'];
const noAtariAt12k = (rank, comments) => {
  if (rank === '12k') assert.ok(comments.every((c) => c.conceptId !== 'atari'), 'no atari explanation at 12k');
};
const brief = (cs) => cs.map((c) => `${c.i}:${c.tone}:${c.conceptId}`).join(' ');

test('judge, real facts: a fresh CPU atari on a big group is silent', async () => {
  const rows = ['.........', '.........', '.........', '.........', '.........', '.........', 'OOO......', 'XXX......', 'XXX......'];
  for (const rank of F1_RANKS) {
    const cs = await f1Real({ rows, script: [[WHITE, 'D2']], rank });
    assert.deepEqual(cs, [], rank);
  }
});

test('judge, real facts: an ignored atari and the capture give one comment', async () => {
  const rows = ['.........', '.........', '.........', '..OOO....', '..XXX....', '..OOO....', '.........', '.........', '.........'];
  for (const rank of F1_RANKS) {
    const cs = await f1Real({ rows, script: [[WHITE, 'F5'], [BLACK, 'A1'], [WHITE, 'B5']], rank });
    assert.equal(cs.length, 1, `${rank}: ${brief(cs)}`);
    noAtariAt12k(rank, cs);
  }
});

test('judge, real facts: a run-out ladder gives one comment for the whole chase', async () => {
  const line = ['E3', 'F4', 'G4', 'F3', 'F2', 'G3', 'H3', 'G2', 'H2', 'G1', 'F1', 'H1', 'J1'];
  const script = [[WHITE, 'F5'], [BLACK, 'E4'], ...line.map((c, k) => [k % 2 ? BLACK : WHITE, c])];
  for (const rank of F1_RANKS) {
    const cs = await f1Real({ rows: J5_LADDER, script, rank });
    assert.equal(cs.length, 1, `${rank}: ${brief(cs)}`);
    noAtariAt12k(rank, cs);
  }
});

test('judge, real facts: a captured big group gives one comment', async () => {
  for (const rank of [...F1_RANKS, '5k']) {
    const cs = await f1Real({ rows: CAP6, script: [[WHITE, 'D1']], rank });
    assert.equal(cs.length, 1, `${rank}: ${brief(cs)}`);
    assert.equal(cs[0].tone, 'event');
    assert.ok(cs[0].conceptId === null || cs[0].conceptId === 'capture', cs[0].conceptId);
  }
});

test('judge, real facts: routine opening moves are silent', async () => {
  const nine = ['E5', 'C3', 'G3', 'C7', 'G7', 'E3', 'E7'];
  const nineteen = ['Q16', 'D4', 'Q4', 'D16', 'R10', 'C10', 'K16', 'K4', 'F17'];
  for (const rank of [...F1_RANKS, '5k']) {
    for (const [size, moves] of [[9, nine], [19, nineteen]]) {
      const cs = await f1Real({ size, script: moves.map((c, k) => [k % 2 ? WHITE : BLACK, c]), rank });
      assert.deepEqual(cs, [], `${size} ${rank}`);
    }
  }
});

test('judge, real facts: a lone self-atari stone and its capture stay silent at 30k', async () => {
  // Note: the browser game; the capture of B9 must not be called a capture of cutting stones.
  const cs = await f1Real({ script: [[BLACK, 'E5'], [WHITE, 'B8'], [BLACK, 'G5'], [WHITE, 'C9'], [BLACK, 'B9'], [WHITE, 'A9']], rank: '30k' });
  assert.deepEqual(cs, []);
});

// Note: Task 5, fix round 2.

test('judge: a sacrifice stone in atari can still be praised', async () => {
  const rows = ['.........', '.........', '.........', '.........', '.........', '.........', '.........', 'O........', '.........'];
  const r = await j5Run({ rows, script: [[BLACK, 'A1']], rank: '30k',
    facts: { A1: [j5Fact('snapback', BLACK, ['A1'], { severity: 3, moves: ['B1'] })] } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].tone, 'praise');
  // Note: running an existing chain into atari is not a sacrifice, so the praise stays dropped.
  const run = await j5Run({ rows: ['.........', '.........', '.........', '.........', '.........', '.........', '.........', 'OO.......', '.X.......'],
    script: [[BLACK, 'A1']], rank: '30k', facts: { A1: [j5Fact('snapback', BLACK, ['A1'], { severity: 3, moves: ['C1'] })] } });
  assert.deepEqual(run.comments, []);
});

// Note: Task 6, spec 9.4 through the real detectors, catalogue and judge.
import { factsForMove as t6Facts, threatsAgainst as t6Threats } from '../public/goban/js/knowledge/facts.js';
import { fromGame as t6FromGame } from '../public/goban/js/knowledge/position.js';

/** A fixed analysis table: win rate for Black per ply, flat ownership. */
const t6Flat = (size, wrs) => (i) => analysis(wrs[(i + 1) % wrs.length], size);
/** Win rates that alternate by 0.02, so no swing reaches 0.03. */
const T6_CALM = [0.5, 0.52];

/**
 * Plays `script` on one live game with the real judge and asks `evaluate` with
 * a commit after each move, as `choose` does. `start` is rows or a board size.
 * `analyses(i)` gives the analysis after script move i (-1: the start).
 * Every ply records its candidates, its pick and the concepts a detector or the
 * threat reader reports there (`named`), for the anti-goal 4.3 check.
 */
async function playScript(start, script, { rating, human = BLACK, analyses = null, reanalyses = analyses }) {
  const rows = typeof start === 'number' ? null : start;
  const game = j5Game(rows, rows ? rows.length : start);
  const base = game.moves.length;
  const judge = createJudge({ rating: () => rating });
  const plies = [];
  for (let i = 0; i < script.length; i++) {
    const [color, c] = script[i];
    const before = t6FromGame(game);
    j5Play(game, color, c);
    const move = parseCoord(c, game.size);
    const after = t6FromGame(game);
    const facts = t6Facts(before, move, color, { ownership: analyses?.(i)?.ownership });
    const named = [
      ...facts,
      ...[BLACK, WHITE].flatMap((side) => [...t6Threats(before, side), ...t6Threats(after, side)]),
    ].map((f) => ({ concept: f.concept, points: f.points.slice() }));
    const ctx = {
      game, moveNo: game.moves.length, color, human,
      analysis: async (m) => (analyses ? analyses(m - base - 1) : null),
      reanalyse: async () => (reanalyses ? reanalyses(game.moves.length - base - 1) : null),
    };
    const { candidates, pick: chosen } = await judge.evaluate(ctx, { commit: true });
    plies.push({ i, c, color, candidates, pick: chosen, named, facts: facts.map((f) => f.concept) });
  }
  const comments = plies.filter((p) => p.pick).map((p) => ({ i: p.i, ...p.pick }));
  return { plies, comments, game };
}

const t6Brief = (cs) => cs.map((c) => `${c.i}:${c.tone}:${c.conceptId}:${c.sig.toFixed(3)}`).join(' ') || 'none';
const t6Alternate = (moves, first = BLACK) => moves.map((c, k) => [k % 2 ? 3 - first : first, c]);

/** Anti-goal 4.3: a comment that names a concept has a detector or threat fact of it on that move. */
function t6AssertNamed(run, label) {
  for (const p of run.plies) {
    if (!p.pick?.conceptId) continue;
    const here = p.named.some((f) => f.concept === p.pick.conceptId && f.points.some((q) => p.pick.points.includes(q)));
    assert.ok(here, `${label}: ${p.c} names ${p.pick.conceptId} without a fact on its points`);
  }
}

const T6_OPENINGS = [
  [19, ['Q16', 'D4', 'Q3', 'D16', 'R10', 'F17', 'C6', 'F3', 'C9', 'K4', 'K16', 'O4']],
  [13, ['K10', 'D4', 'K4', 'D10', 'K7', 'D7', 'G4', 'G10']],
  [9, ['E5', 'C3', 'G3', 'C7', 'G7', 'C5']],
];
const T6_RANKS = ['30k', '20k', '12k', '5k'];
const T6_BULKY = VITAL_BOARDS['bulky five'][0];
const T6_LADDER = ['.........', '.........', '.........', '....O....', '...OXO...', '...O.....', '.........', '.........', '.........'];
const T6_LADDER_SCRIPT = [[BLACK, 'E4'], [WHITE, 'E3'], [BLACK, 'F4'], [WHITE, 'G4'], [BLACK, 'F3'], [WHITE, 'F2'],
  [BLACK, 'G3'], [WHITE, 'H3'], [BLACK, 'A9'], [WHITE, 'G2']];
const T6_OUTGROWN = ['.........', '.........', '....X....', '...XO....', '.........', '......X..', '......O..', '..OXO....', '.........'];
const T6_OUTGROWN_SCRIPT = [[BLACK, 'F6'], [WHITE, 'D3'], [BLACK, 'E5'], [WHITE, 'H4'], [BLACK, 'D4']];

/** Every scenario of this section, for the anti-goal 4.3 test. */
function t6Scenarios() {
  const out = [];
  for (const [size, moves] of T6_OPENINGS) {
    for (const rank of T6_RANKS) {
      for (const human of [BLACK, WHITE]) {
        out.push([`opening ${size} ${rank} ${human}`, size, t6Alternate(moves), { rating: ratingOfRank(rank), human, analyses: t6Flat(size, T6_CALM) }]);
      }
    }
  }
  out.push(['cpu capture', CAP6, [[WHITE, 'D1'], [BLACK, 'F5'], [WHITE, 'E3'], [BLACK, 'E7']], { rating: ratingOfRank('20k') }]);
  out.push(['player capture', CAP6, [[WHITE, 'D1'], [BLACK, 'F5'], [WHITE, 'E3']], { rating: ratingOfRank('28k'), human: WHITE }]);
  out.push(['kill', T6_BULKY, [[WHITE, 'D5'], [BLACK, 'H2'], [WHITE, 'C5']], { rating: ratingOfRank('20k') }]);
  out.push(['ladder', T6_LADDER, T6_LADDER_SCRIPT, { rating: ratingOfRank('30k') }]);
  out.push(['outgrown', T6_OUTGROWN, T6_OUTGROWN_SCRIPT, { rating: ratingOfRank('12k'), analyses: t6Flat(9, T6_CALM) }]);
  return out;
}

test('9.4: routine opening moves produce no comment', async () => {
  // Note: "routine opening moves produce no comment"; opening detectors are off on 9x9.
  for (const [size, moves] of T6_OPENINGS) {
    for (const rank of T6_RANKS) {
      for (const human of [BLACK, WHITE]) {
        const r = await playScript(size, t6Alternate(moves), { rating: ratingOfRank(rank), human, analyses: t6Flat(size, T6_CALM) });
        assert.deepEqual(r.comments, [], `${size} ${rank} human ${human}: ${t6Brief(r.comments)}`);
        if (size > 9) assert.ok(r.plies.some((p) => p.facts.length), `${size} ${rank}: the detectors saw the opening`);
      }
    }
  }
});

/** Swing per ply of real `analyse` runs at 1500 playouts on these openings (re-review round 1). */
const T6_NOISE = { 9: 0.09, 13: 0.16, 19: 0.35 };
const t6Noisy = (size) => [0.5, 0.5 + T6_NOISE[size], 0.5, 0.5 - T6_NOISE[size]];

test('9.4: routine opening moves produce no comment on noisy analyses', async () => {
  // Note: "routine opening moves produce no comment", with engine noise as measured per size; the re-analysis disagrees with the first.
  const spoke = [];
  for (const [size, moves] of T6_OPENINGS) {
    for (const rank of T6_RANKS) {
      for (const human of [BLACK, WHITE]) {
        const r = await playScript(size, t6Alternate(moves), { rating: ratingOfRank(rank), human,
          analyses: t6Flat(size, t6Noisy(size)), reanalyses: (i) => t6Flat(size, t6Noisy(size))(i + 1) });
        if (r.comments.length) spoke.push(`${size} ${rank} human ${human}: ${t6Brief(r.comments)}`);
      }
    }
  }
  assert.deepEqual(spoke, []);
});

test('9.4: a captured big group gives exactly one comment', async () => {
  // Note: "a captured big group ... produce[s] exactly one comment"; quiet moves follow the capture.
  const r = await playScript(CAP6, [[WHITE, 'D1'], [BLACK, 'F5'], [WHITE, 'E3'], [BLACK, 'E7']], { rating: ratingOfRank('20k') });
  assert.equal(r.comments.length, 1, t6Brief(r.comments));
  const [c] = r.comments;
  assert.equal(c.i, 0);
  assert.equal(c.tone, 'event');
  assert.equal(c.key, at('D1'));
  assert.deepEqual(sorted(c.points), j5Sorted(CAP6_STONES));
});

test('9.4: a big group the player captures gives one praise at 28k', async () => {
  const r = await playScript(CAP6, [[WHITE, 'D1'], [BLACK, 'F5'], [WHITE, 'E3']], { rating: ratingOfRank('28k'), human: WHITE });
  assert.equal(r.comments.length, 1, t6Brief(r.plies.flatMap((p) => p.candidates.map((x) => ({ i: p.i, ...x })))));
  assert.equal(r.comments[0].i, 0);
  assert.equal(r.comments[0].tone, 'praise');
});

test('9.4: a killed group gives exactly one comment', async () => {
  // Note: "a killed group ... produce[s] exactly one comment": vital point, a move elsewhere, a fill.
  for (const rank of ['30k', '20k', '12k']) {
    const r = await playScript(T6_BULKY, [[WHITE, 'D5'], [BLACK, 'H2'], [WHITE, 'C5']], { rating: ratingOfRank(rank) });
    assert.equal(r.comments.length, 1, `${rank}: ${t6Brief(r.comments)}`);
    assert.equal(r.comments[0].i, 0, rank);
    assert.equal(r.comments[0].tone, 'event', rank);
    assert.equal(r.comments[0].key, at('D5'), rank);
    // Note: *nakade* names the kill while it is still learned; at 12k it is outgrown and the plain frame is used.
    const c = r.comments[0];
    const want = rank === '12k' ? null : 'nakade';
    assert.equal(c.conceptId, want, rank);
    assert.equal(c.template, want ? t6ConceptText(want) : FRAMES.killed, rank);
  }
});

test('9.4: a run-out ladder gives exactly one comment', async () => {
  // Note: "a run-out ladder ... produce[s] exactly one comment"; the atari is on the board before the judge starts.
  const r = await playScript(T6_LADDER, T6_LADDER_SCRIPT, { rating: ratingOfRank('30k') });
  assert.equal(r.comments.length, 1, t6Brief(r.comments));
  assert.equal(r.comments[0].tone, 'miss');
  assert.equal(r.comments[0].key, at('E4'));
});

test('9.4: outgrown concepts stay silent at low impact', async () => {
  // Note: "outgrown concepts stay silent at low impact": an atari each way, a one-stone capture, a hane.
  const r = await playScript(T6_OUTGROWN, T6_OUTGROWN_SCRIPT, { rating: ratingOfRank('12k'), analyses: t6Flat(9, T6_CALM) });
  const seen = new Set(r.plies.flatMap((p) => p.candidates.map((x) => x.conceptId)));
  for (const id of ['atari', 'capture', 'hane']) assert.ok(seen.has(id), `the detectors report ${id}`);
  assert.deepEqual(r.comments, [], t6Brief(r.comments));
});

test('9.4: each comment names a concept on the board', async () => {
  // Note: anti-goal 4.3 over every scenario above; a comment without a concept names nothing.
  let named = 0;
  for (const [label, start, script, opts] of t6Scenarios()) {
    const r = await playScript(start, script, opts);
    t6AssertNamed(r, label);
    named += r.comments.filter((c) => c.conceptId).length;
  }
  assert.ok(named > 0, 'at least one scenario names a concept');
});

// Note: Task 8, the audit lib (and the template coverage of Task 6 Step 3).
import { summarise, flags as auditFlags, spotPicks, printPosition, repick, templateGaps } from './goban-tutor-audit-lib.mjs';
import { CONCEPTS as T8_CONCEPTS } from '../public/goban/js/knowledge/concepts.js';
import { conceptsFor as t8ConceptsFor } from '../public/goban/js/knowledge/facts.js';

/** A stored candidate; `sig` is derived as the judge does, with no repeats. */
const t8Cand = (conceptId, impact, surprise, o = {}) => ({
  source: 'move', tone: 'praise', conceptId, template: 't', points: [0], key: 0, impact, surprise,
  sig: significance({ impact, surprise, repeats: 0, event: (o.source ?? 'move') === 'event' }),
  wholeBoard: false, tactical: 0, ...o,
});
/** A ply; `pick` is the candidate at index `chosen`, or null. */
const t8Ply = (n, wr, candidates, chosen = null, o = {}) => ({
  n, color: n % 2 ? BLACK : WHITE, move: 0, wr, candidates, pick: chosen === null ? null : candidates[chosen],
  judgeMs: 1, named: candidates.map((c) => c.conceptId).filter(Boolean), ...o,
});
const t8Record = (key, plies, o = {}) => ({
  key, size: 9, rank: '30k', rating: ratingOfRank('30k'), human: BLACK, seed: 1, threshold: WEIGHTS.threshold,
  wr0: 0.5, moves: plies.map(() => 0), plies, ...o,
});

test('audit lib: summary counts comments per game, concept, tone and source', () => {
  const a = t8Record('9:30k:1', [
    t8Ply(1, 0.7, [t8Cand('atari', 0.6, 1)], 0, { judgeMs: 2 }),
    t8Ply(2, 0.2, [t8Cand(null, 0.8, 0, { source: 'event', tone: 'event' })], 0, { judgeMs: 4 }),
  ]);
  const b = t8Record('9:30k:2', [t8Ply(1, 0.2, [t8Cand('ladder', 0.5, 1, { source: 'threat', tone: 'miss' })], 0, { judgeMs: 6 })]);
  const c = t8Record('9:30k:3', [t8Ply(1, 0.5, [], null, { judgeMs: 8 })]);
  const s = summarise([a, b, c]);
  assert.deepEqual(s.perGame.map((g) => [g.key, g.comments, g.plies]), [['9:30k:1', 2, 2], ['9:30k:2', 1, 1], ['9:30k:3', 0, 1]]);
  assert.deepEqual(s.perConcept, { atari: 1, '(frame)': 1, ladder: 1 });
  assert.deepEqual(s.perTone, { praise: 1, event: 1, miss: 1 });
  assert.deepEqual(s.perSource, { move: 1, event: 1, threat: 1 });
  assert.equal(s.timing.n, 4);
  assert.equal(s.timing.max, 8);
  near(s.timing.mean, 5);
});

test('audit lib: re-pick at another threshold', () => {
  const r = t8Record('9:30k:1', [t8Ply(1, 0.5, [t8Cand('a', 0.4, 0.5)]), t8Ply(2, 0.5, [t8Cand('b', 0.8, 0.5)], 0)]);
  near(r.plies[0].candidates[0].sig, 0.2);
  near(r.plies[1].candidates[0].sig, 0.4);
  const count = (t) => summarise([r], { threshold: t }).perGame[0].comments;
  assert.equal(count(0.25), 1);
  assert.equal(count(0.15), 2);
  assert.equal(count(0.45), 0);
  assert.equal(count(undefined), 1);
  // Note: repeats are counted again in move order, so a second comment on one concept is damped.
  const same = t8Record('9:30k:2', [t8Ply(1, 0.5, [t8Cand('a', 0.8, 0.5)], 0), t8Ply(2, 0.5, [t8Cand('a', 0.8, 0.5)], 0)]);
  assert.deepEqual(repick(same, 0.3).map((p) => p && p.conceptId), ['a', null]);
  assert.deepEqual(repick(same, 0.2).map((p) => p && p.conceptId), ['a', 'a']);
  near(repick(same, 0.2)[1].sig, 0.4 * WEIGHTS.repeatDamp);
});

test('audit lib: flags routine, outgrown, burst and unnamed', () => {
  const big = 0.2;
  const routine = t8Record('routine', [t8Ply(1, 0.51, [t8Cand('hane', 0.5, 0.9)], 0)]);
  const outgrown = t8Record('outgrown', [t8Ply(1, 0.5 + big, [t8Cand('atari', 0.3, 0.9, { tactical: 2 })], 0)], { rank: '5k', rating: ratingOfRank('5k') });
  const burst = t8Record('burst', [1, 2, 3].map((n) => t8Ply(n, n % 2 ? 0.5 + big : 0.5 - big,
    [t8Cand(null, 0.8, 0, { source: 'event', tone: 'event', tactical: 4, points: [n * 10] })], 0)));
  const unnamed = t8Record('unnamed', [t8Ply(1, 0.5 + big, [t8Cand('ladder', 0.6, 0.9, { tactical: 4 })], 0, { named: [] })]);
  // Note: a quiet move with tactical points at stake is not routine.
  const tacticalQuiet = t8Record('quiet', [t8Ply(1, 0.51, [t8Cand('capture', 0.6, 0.9, { tactical: 4 })], 0)]);
  const kinds = (rec) => auditFlags([rec]).map((f) => f.flag);
  assert.deepEqual(kinds(routine), ['routine']);
  assert.deepEqual(kinds(outgrown), ['outgrown']);
  // Note: three comments in four plies always include two in a row.
  assert.deepEqual([...new Set(kinds(burst))].sort(), ['burst', 'overlap']);
  assert.deepEqual(kinds(unnamed), ['unnamed']);
  assert.deepEqual(kinds(tacticalQuiet), []);
  const [f] = auditFlags([unnamed]);
  assert.equal(f.key, 'unnamed');
  assert.equal(f.n, 1);
  assert.equal(f.conceptId, 'ladder');
});

test('audit lib: spot picks are seeded', () => {
  const recs = [1, 2, 3].map((g) => t8Record(`9:30k:${g}`,
    [1, 2, 3, 4, 5, 6].map((n) => t8Ply(n, 0.5, [t8Cand(`c${g}-${n}`, 0.6, 0.9)], n % 3 ? 0 : null))));
  const a = spotPicks(recs, 5, 7);
  assert.equal(a.length, 5);
  assert.ok(a.every((s) => s.ply.pick));
  assert.deepEqual(spotPicks(recs, 5, 7).map((s) => `${s.record.key}@${s.ply.n}`), a.map((s) => `${s.record.key}@${s.ply.n}`));
  assert.equal(spotPicks(recs, 100, 7).length, 12);
});

test('audit lib: printPosition marks points', () => {
  const board = new Array(25).fill(0);
  board[at('C2', 5)] = BLACK;
  board[at('D4', 5)] = WHITE;
  const text = printPosition(5, board, [at('C2', 5)]);
  const lines = text.split('\n');
  const header = lines[0];
  const row2 = lines.find((l) => l.trimStart().startsWith('2 '));
  assert.ok(row2.includes('[X]'));
  assert.equal(row2.indexOf('[X]') + 1, header.indexOf('C'));
  const row4 = lines.find((l) => l.trimStart().startsWith('4 '));
  assert.equal(row4.indexOf('O'), header.indexOf('D'));
  assert.equal(text.split('[').length - 1, 1);
});

test('audit lib: template gaps follow polarity', () => {
  const c = (id, category, text, prior = 'bonus') => ({ id, category, text, effect: { prior }, proficiency: { learn: '20k', master: '10k' } });
  const list = [
    c('a', 'liberties-capture', { praise: 'p', miss: 'm' }),
    c('b', 'shape-bad', { praise: 'p' }, 'penalty'),
    c('c', 'opening-direction', { event: 'e' }),
    c('d', 'shape-good', { praise: 'p', miss: 'm', event: 'e' }),
    c('e', 'eyes-life-death', { praise: 'p', miss: 'm', event: 'Your group now has an *eye*.' }),
    c('f', 'shape-bad', { miss: '{move} makes your stones heavy.' }, 'penalty'),
    c('g', 'connection', { praise: 'p', miss: 'Your stones are cut.' }),
  ];
  const gaps = templateGaps(list);
  assert.deepEqual(gaps.missing.map((g) => [g.id, g.missing]), [['a', ['event']], ['b', ['miss']], ['c', ['praise']]]);
  assert.deepEqual(gaps.noMiss.map((g) => g.id), ['c']);
  assert.deepEqual(gaps.noCpuEvent.map((g) => g.id), ['g']);
  // Note: a bad concept's miss only ever speaks of the player's own move, so it is not sided.
  assert.deepEqual(gaps.sided.map((g) => [g.id, g.key]), [['e', 'event'], ['g', 'miss']]);
  assert.ok(gaps.missing.every((g) => g.category));
});

test('9.4 templates: detected concepts lacking a text their polarity needs (Task 6 Step 3, prints, never fails)', () => {
  // Note: a report for plan 1, which owns the catalogue; rerun with `node scripts/goban-tutor-audit.mjs --gaps`.
  const detected = new Set(t8ConceptsFor(19).map((x) => x.id));
  const gaps = templateGaps(T8_CONCEPTS.filter((x) => detected.has(x.id)));
  console.log(`template gaps (${new Date().toISOString().slice(0, 10)}, ${detected.size} detected concepts):`);
  for (const g of gaps.missing) console.log(`  missing ${g.missing.join('+')}: ${g.id} (${g.category}, ${g.polarity})`);
  for (const g of gaps.noMiss) console.log(`  no miss text, a good fact handed to the opponent stays silent: ${g.id} (${g.category})`);
  for (const g of gaps.noCpuEvent) console.log(`  no event text, a CPU fact of it stays silent: ${g.id} (${g.category})`);
  for (const g of gaps.sided) console.log(`  ${g.key} text names a side, it may describe the wrong stones: ${g.id}: ${g.text}`);
  assert.ok(Array.isArray(gaps.missing));
});

// Note: Task 5, fix round 3.
import { CHANCE_KINDS, chanceKinds } from '../public/goban/js/tutor/judge.js';

test('tracker: stones of a commented miss count as a shown chase', () => {
  const t = createTracker();
  const c1 = move(LADDER_START, 'F5', WHITE);
  t.afterCpu(cpuCall(c1, { moveNo: 10, threatsAfter: [] }));
  t.markShownStones([at('E5')], 10);
  assert.ok(t.covers([at('E5')]));
  // Note: the CPU's next atari on those stones joins the chase instead of opening a threat.
  const p1 = move(c1.after, 'E4', BLACK);
  t.afterPlayer(playerCall(p1, { moveNo: 11, threatsAfter: [] }));
  assert.ok(t.covers([at('E5'), at('E4')]));
  const c2 = move(p1.after, 'E3', WHITE);
  t.afterCpu(cpuCall(c2, { moveNo: 12, threatsAfter: [fact('atari', WHITE, ['E5', 'E4'], ['F4'], 2)] }));
  const p2 = move(c2.after, 'F4', BLACK);
  assert.deepEqual(t.afterPlayer(playerCall(p2, { moveNo: 13, threatsAfter: [fact('ladder', WHITE, ['E5', 'E4', 'F4'], ['G4'], 3)] })), []);
});

test('judge: missed catalogue ids map to chance kinds', () => {
  assert.equal(CHANCE_KINDS['self-atari'], 'atari');
  assert.equal(CHANCE_KINDS['ladder-block'], 'ladder');
  assert.deepEqual(chanceKinds({ notKnown: ['self-atari', 'atari', 'snapback'], slipped: ['ladder-block', 'nakade'] }),
    { notKnown: ['atari', 'snapback'], slipped: ['ladder', 'nakade'] });
  assert.equal(chanceKinds(undefined), undefined);
});

test('judge: a CPU self-atari slip becomes an atari chance', async () => {
  const rows = ['.........', '.........', '.........', '....X....', '...X.X...', '.........', '.........', '.........', '.........'];
  const chances = (pos, color) => (color === WHITE && pos.board[at('E5')] === WHITE && !pos.board[at('E4')]
    ? [j5Fact('atari', BLACK, ['E5'], { severity: 1, moves: ['E4'] })] : []);
  const script = [[WHITE, 'E5'], [BLACK, 'A1'], [WHITE, 'E4']];
  const conceptById = (id) => (id === 'atari' ? { ...J5_CONCEPTS.get('atari'), proficiency: { learn: '20k', master: '10k' } } : j5ById(id));
  const r = await j5Run({ rows, script, rank: '25k', threats: chances, conceptById, missed: { 0: { notKnown: [], slipped: ['self-atari'] } } });
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].conceptId, 'atari');
  assert.equal(r.comments[0].i, 2);
});

// Note: Task 5, fix round 4.
import { EVENT_NAMES } from '../public/goban/js/tutor/judge.js';
import { conceptById as t6ConceptById } from '../public/goban/js/knowledge/concepts.js';

/** The catalogue's event text of a concept. */
function t6ConceptText(id) {
  return t6ConceptById(id)?.text?.event;
}

test('judge, real facts: a group that escaped and is caught again is voiced again', async () => {
  // Note: atari ignored (miss), escape praised, a new atari ignored, then the capture of 5 stones.
  const rows = ['.........', '.........', '.........', '...OOO...', '...XXX...', '...OOO...', '.........', '.........', '.........'];
  const script = [[WHITE, 'C5'], [BLACK, 'A1'], [WHITE, 'A9'], [BLACK, 'G5'], [WHITE, 'B9'], [BLACK, 'H5'], [WHITE, 'G6'],
    [BLACK, 'A3'], [WHITE, 'G4'], [BLACK, 'B1'], [WHITE, 'H6'], [BLACK, 'C1'], [WHITE, 'H4'], [BLACK, 'A2'], [WHITE, 'J5']];
  const cs = await f1Real({ rows, script, rank: '30k' });
  assert.ok(cs.some((c) => c.i === 1 && c.tone === 'miss'), brief(cs));
  assert.ok(cs.some((c) => c.i >= 12), `the later loss is voiced: ${brief(cs)}`);
});

const F4_CONCEPTS = new Map([
  ...F1_CONCEPTS,
  j5Concept('alive-or-dead', 'eyes-life-death', '20k', '10k', { event: 'This group is *unsettled*.' }),
  j5Concept('filling-liberties-to-kill', 'eyes-life-death', '26k', '16k', { event: '{move} fills a liberty: *killing by filling liberties*.' }),
]);
const f4ById = (id) => F4_CONCEPTS.get(id);
const F4_KILL = ['..XO.....', 'XXXO.....', '.OOO.....', '.........', '.........', '.........', '.........', '.........', '.........'];
const F4_GROUP = ['C9', 'A8', 'B8', 'C8'];

test('judge: a kill is named only by a concept that reports a kill', async () => {
  const run = (concept) => j5Run({ rows: F4_KILL, script: [[WHITE, 'A7']], rank: '28k', conceptById: f4ById,
    facts: { A7: [j5Fact(concept, WHITE, F4_GROUP, { severity: 4, moves: ['A9'] })] } });
  const wrong = await run('alive-or-dead');
  assert.equal(wrong.comments.length, 1);
  assert.equal(wrong.comments[0].conceptId, null);
  assert.equal(wrong.comments[0].text, FRAMES.killed);
  const right = await run('filling-liberties-to-kill');
  assert.equal(right.comments.length, 1);
  assert.equal(right.comments[0].conceptId, 'filling-liberties-to-kill');
});

test('judge: a change already told does not swallow other CPU facts', async () => {
  const script = [[WHITE, 'A7'], [BLACK, 'G1'], [WHITE, 'A9'], [BLACK, 'H1'], [WHITE, 'B9']];
  const r = await j5Run({ rows: F4_KILL, script, rank: '26k', second: analysis(0.3, 9),
    an: { 3: analysis(0.5, 9), 4: analysis(0.3, 9) },
    facts: { B9: [j5Fact('net', WHITE, ['B9'], { severity: 3, moves: ['B9'] })] } });
  assert.deepEqual(r.comments.map((c) => c.i), [0, 4]);
  assert.equal(r.comments[1].conceptId, 'net');
});

// Note: Task 5, fix round 4, review items I6 to I8 of the first self-play sample.
import { factsForMove as f4FactsForMove } from '../public/goban/js/knowledge/facts.js';
import { fromGame as f4FromGame } from '../public/goban/js/knowledge/position.js';

/** The smoke game (9x9, 30k, Black human) up to move 46, and Black's win rate after moves 34, 35, 45, 46. */
const F4_SMOKE = [57, 21, 40, 65, 22, 33, 11, 7, 49, 41, 17, 34, 31, 23, 51, 1, 47, 25, 67, 12, 14, 46, 16, 13, 15, 5, 43,
  29, 50, 24, 53, 26, 64, 37, 60, 10, 36, 38, 66, 78, 45, 9, 42, 54, 56, 55];
const F4_WR = { 34: 0.6325581395348837, 35: 0.3009118541033434, 45: 0.27692307692307694, 46: 0.8177136972193615 };

/** Replays the smoke game to move `n` and evaluates that move with the real facts. */
async function f4Smoke(n) {
  const game = new Game(9, 6.5);
  for (const q of F4_SMOKE.slice(0, n - 1)) assert.ok(game.play(q).ok);
  const before = f4FromGame(game);
  const color = game.toPlay;
  assert.ok(game.play(F4_SMOKE[n - 1]).ok);
  const facts = f4FactsForMove(before, F4_SMOKE[n - 1], color).map((f) => f.concept);
  const judge = createJudge({ rating: () => ratingOfRank('30k') });
  const flat = (wr) => (wr === undefined ? null : analysis(wr, 9));
  const out = await judge.evaluate({ game, moveNo: n, color, human: BLACK,
    analysis: async (m) => flat(F4_WR[m]), reanalyse: async () => flat(F4_WR[n]) }, { commit: true });
  return { ...out, facts };
}

test('judge: a small or outgrown capture gets no capture floor', async () => {
  const capture = (rows, c, stones, rank) => j5Run({ rows, script: [[WHITE, c]], human: WHITE, rank,
    facts: { [c]: [j5Fact('capture', WHITE, stones, { severity: stones.length })] } });
  assert.equal((await capture(CAP6, 'D1', CAP6_STONES, '28k')).comments.length, 1);
  assert.deepEqual((await capture(CAP6, 'D1', CAP6_STONES, '12k')).comments, []);
  const one = ['.........', '.........', '.........', '.........', '.........', '.........', '.........', 'O........', 'X........'];
  assert.deepEqual((await capture(one, 'B1', ['A1'], '28k')).comments, []);
});

test('judge: a shape fact does not borrow the whole move\'s win-rate swing (smoke #35)', async () => {
  const r = await f4Smoke(35);
  assert.ok(r.facts.includes('empty-triangle'), r.facts.join(','));
  assert.notEqual(r.pick?.conceptId, 'empty-triangle');
});

test('judge: a CPU fact on the player\'s live stones is a fresh threat and stays silent (smoke #46)', async () => {
  const r = await f4Smoke(46);
  assert.ok(r.facts.includes('cut'), r.facts.join(','));
  assert.ok(!r.candidates.some((c) => c.conceptId === 'cut'), 'no cut candidate');
});

// Note: Tasks 6 and 8, fix round 1.
import { playAuditGame, spotText, gameSeedFor } from './goban-tutor-audit.mjs';
import { summaryMarkdown } from './goban-tutor-audit-lib.mjs';

test('audit lib: the ladder double comment is one story', () => {
  // Note: the recorded case of the first Task 6 run: E4 and F4 both spoke on the same chase.
  const pts = (...cs) => cs.map((c) => at(c));
  const miss = (points, key) => t8Cand('ladder', 0.6, 0.9, { source: 'move', tone: 'miss', points, key, tactical: 4 });
  const rec = t8Record('9:30k:ladder', [
    t8Ply(1, 0.3, [miss(pts('E5', 'E4'), at('E4'))], 0, { color: BLACK }),
    t8Ply(2, 0.25, [], null, { color: WHITE }),
    t8Ply(3, 0.2, [miss(pts('F4', 'E4', 'E5'), at('F4'))], 0, { color: BLACK }),
    t8Ply(4, 0.15, [], null, { color: WHITE }),
  ]);
  const fs = auditFlags([rec]);
  assert.deepEqual(fs.map((f) => [f.flag, f.n]), [['story', 3]]);
});

test('audit lib: flags overlap, many and warn', () => {
  const kinds = (rec) => auditFlags([rec]).map((f) => f.flag);
  const cand = (id, o = {}) => t8Cand(id, 0.6, 0.9, { tactical: 4, ...o });
  const overlap = t8Record('overlap', [
    t8Ply(1, 0.7, [cand('hane', { points: [10] })], 0, { color: BLACK }),
    t8Ply(2, 0.3, [cand(null, { source: 'event', tone: 'event', points: [50] })], 0, { color: WHITE }),
  ]);
  assert.deepEqual(kinds(overlap), ['overlap']);
  // Note: the limit is the plan's target maximum for the size and rank: 4 at 12k on 9x9, 8 at 30k.
  const many = t8Record('many', [1, 4, 7, 10, 13].map((n) => t8Ply(n, n % 2 ? 0.7 : 0.3, [cand('hane', { points: [n] })], 0, { color: BLACK })),
    { rank: '12k', rating: ratingOfRank('12k') });
  assert.deepEqual(kinds(many), ['many']);
  assert.equal(auditFlags([{ ...many, rank: '30k', rating: ratingOfRank('30k') }]).length, 0, 'a 30k player may hear more');
  assert.equal(auditFlags([{ ...many, size: 19 }]).length, 0, 'a 19x19 game may say more');
  const warn = (id) => t8Record(`warn-${id}`, [t8Ply(2, 0.3, [cand(id, { source: 'move', tone: 'event', points: [20] })], 0, { color: WHITE })]);
  assert.deepEqual(kinds(warn('cut')), ['warn']);
  assert.deepEqual(kinds(warn('ladder')), ['warn']);
  assert.deepEqual(kinds(warn('capture')), []);
  assert.deepEqual(kinds(warn('two-eyes')), [], 'a CPU group that lives is news, not a threat');
  const md = summaryMarkdown(summarise([overlap]), { run: 'r', threshold: 0.25, games: 1 });
  assert.match(md, /upper bound/);
});

test('audit lib: a swing that reverses on the next ply is routine', () => {
  const kinds = (wrs) => auditFlags([t8Record('r', wrs.map((wr, k) =>
    t8Ply(k + 1, wr, k === 0 ? [t8Cand('hane', 0.6, 0.9)] : [], k === 0 ? 0 : null)))]).map((f) => f.flag);
  assert.deepEqual(kinds([0.8, 0.5]), ['routine']);
  assert.deepEqual(kinds([0.8, 0.8]), []);
  assert.deepEqual(kinds([0.8]), []);
});

test('audit lib: unnamed checks the place of the fact', () => {
  const rec = (named) => t8Record('u', [t8Ply(1, 0.8, [t8Cand('net', 0.6, 0.9, { points: [3, 4], tactical: 4 })], 0, { named })]);
  assert.deepEqual(auditFlags([rec([{ concept: 'net', points: [40] }])]).map((f) => f.flag), ['unnamed']);
  assert.deepEqual(auditFlags([rec([{ concept: 'net', points: [4, 5] }])]), []);
});

test('audit: a game replays the same from its seed', async () => {
  const job = { key: '9:30k:1', size: 9, rank: '30k', gameNo: 1, human: BLACK, seed: 5, playouts: { move: 40, analysis: 40 }, maxPlies: 6 };
  const a = await playAuditGame(job);
  const b = await playAuditGame(job);
  assert.equal(a.moves.length, 6);
  assert.deepEqual(b.moves, a.moves);
  assert.deepEqual(b.plies.map((p) => p.wr), a.plies.map((p) => p.wr));
  assert.deepEqual(b.plies.map((p) => p.playouts), a.plies.map((p) => p.playouts));
  assert.ok(a.plies.every((p) => p.playouts.analysis > 0 && p.playouts.analysis <= 40));
  assert.deepEqual(a.playouts, { move: 40, analysis: 40 });
  for (const p of a.plies) for (const c of p.candidates) assert.deepEqual(Object.keys(c.parts).sort(), ['own', 'tactical', 'wr', 'wrUsed']);
});

test('audit: a spot check names the move', () => {
  const e5 = at('E5');
  const pick = { template: '{move} is here.', key: e5, points: [e5], tone: 'praise', conceptId: 'hane', source: 'move', impact: 0.5, surprise: 0.5, sig: 0.25 };
  const rec = t8Record('9:30k:1', [t8Ply(1, 0.6, [pick], 0, { move: e5, color: BLACK })], { moves: [e5] });
  const text = spotText([{ record: rec, ply: rec.plies[0] }]);
  assert.match(text.split('\n')[0], /move 1 B E5/);
  assert.match(text, /> E5 is here\./);
});

// Note: Task 5, fix round 5 (tuning 1).

test('judge: a big whole-board move after calm plies still speaks', async () => {
  const fact = { Q16: [j5Fact('big-point', BLACK, ['Q16'], { severity: 0, size: 19 })] };
  const calm = await j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '15k', an: j5Calm(0.5, 0.8, 19), facts: fact });
  assert.equal(calm.comments.length, 1);
  // Note: after plies that swung by 0.3, a swing of 0.2 is noise.
  const noisy = { '-3': analysis(0.2, 19), '-2': analysis(0.5, 19), '-1': analysis(0.8, 19), 0: analysis(0.5, 19) };
  const quiet = await j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '15k', an: { ...noisy, 0: analysis(1.0, 19) }, facts: fact });
  assert.equal(quiet.comments.length, 0);
});

test('judge: whole-board facts without history or re-analysis stay silent', async () => {
  const fact = { Q16: [j5Fact('big-point', BLACK, ['Q16'], { severity: 0, size: 19 })] };
  const none = await j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '15k', an: j5An(0.5, 0.8, 19), second: null, facts: fact });
  assert.deepEqual(none.comments, []);
  // Note: with no history, the re-analysis of the same position measures the noise.
  const steady = await j5Run({ size: 19, script: [[BLACK, 'Q16']], rank: '15k', an: j5An(0.5, 0.8, 19), second: analysis(0.79, 19), facts: fact });
  assert.equal(steady.comments.length, 1);
});

test('judge: a praise does not end a chase that is still caught', async () => {
  // Note: the fresh stone C3 is praised for a shape that lists the chased stones; the chase must stay commented.
  const own = (v) => ({ [at('C3')]: v, [at('E4')]: v, [at('E5')]: v });
  const r = await j5Run({ rows: J5_LADDER, script: [[WHITE, 'F5'], [BLACK, 'E4'], [WHITE, 'E3'], [BLACK, 'C3'], [WHITE, 'F4']],
    rank: '30k', threats: j5Chase,
    an: { 2: analysis(0.5, 9, own(-1)), 3: analysis(0.5, 9, own(1)) },
    facts: {
      E4: [j5Fact('ladder', WHITE, ['E5', 'E4'], { moves: ['E3'] })],
      C3: [j5Fact('hane', BLACK, ['C3', 'E4', 'E5'], { severity: 0 })],
    } });
  assert.deepEqual(r.comments.map((c) => `${c.i}:${c.tone}`), ['1:miss', '3:praise']);
});

test('judge: a CPU shape against the player can speak, a CPU threat cannot', async () => {
  const rows = ['.........', '.........', '.........', '.........', '....XX...', '.........', '.........', '.........', '.........'];
  const pts = ['E6', 'E5', 'F5'];
  const own = (v) => Object.fromEntries(pts.map((c) => [at(c), v]));
  const an = { '-1': analysis(0.5, 9, own(1)), 0: analysis(0.5, 9, own(-1)) };
  const withEvent = (id) => (id === 'hane'
    ? { ...J5_CONCEPTS.get('hane'), text: { ...J5_CONCEPTS.get('hane').text, event: '{move} is a *hane*.' } } : j5ById(id));
  const hane = await j5Run({ rows, script: [[WHITE, 'E6']], rank: '20k', an, conceptById: withEvent,
    facts: { E6: [j5Fact('hane', WHITE, pts, { severity: 0 })] } });
  assert.equal(hane.comments.length, 1);
  assert.equal(hane.comments[0].conceptId, 'hane');
  // Note: a fact with a follow-up line on the player's stones is a fresh threat.
  const net = await j5Run({ rows, script: [[WHITE, 'E6']], rank: '20k', an,
    facts: { E6: [j5Fact('net', WHITE, ['E5', 'F5'], { severity: 2, moves: ['G5'] })] } });
  assert.deepEqual(net.comments, []);
});

test('judge: a CPU fact on its own stones never speaks to the player as "you"', async () => {
  const rows = ['.........', '.........', '.........', '....O....', '...O.O...', '....O....', '.........', '.........', '.........'];
  const run = (event) => j5Run({ rows, script: [[WHITE, 'J1']], rank: '28k', ...J7_AGAINST,
    conceptById: (id) => (id === 'eye'
      ? { id, name: 'Eye', category: 'eyes-life-death', proficiency: { learn: '28k', master: '20k' }, effect: null, text: { event } } : j5ById(id)),
    facts: { J1: [j5Fact('eye', WHITE, ['E6', 'D5', 'F5', 'E4'], { severity: 4 })] } });
  assert.deepEqual((await run('Your group now has an *eye*.')).comments, []);
  assert.equal((await run('{move} makes an *eye*.')).comments.length, 1);
});

test('judge: a death the engine notices later is not pinned on a move that does not touch the group (smoke #46)', async () => {
  // Note: A4/A5 have been in atari since move 44; at move 46 (W B3, not touching them) the engine's ownership turns.
  const game = new Game(9, 6.5);
  for (const q of F4_SMOKE.slice(0, 45)) assert.ok(game.play(q).ok);
  assert.ok(game.play(F4_SMOKE[45]).ok);
  const own = (v) => analysis(0.5, 9, { [at('A4')]: v, [at('A5')]: v });
  const judge = createJudge({ rating: () => ratingOfRank('30k') });
  const out = await judge.evaluate({ game, moveNo: 46, color: WHITE, human: BLACK,
    analysis: async (m) => (m === 45 ? own(0) : m === 46 ? own(-1) : null), reanalyse: async () => null }, { commit: true });
  assert.ok(!out.candidates.some((c) => c.kind === 'killed'), JSON.stringify(out.candidates.map((c) => [c.kind, c.points])));
});

// Note: Task 9, re-review round 1 minors.

test('audit lib: warn catches a frame event on stones already under a threat', () => {
  const frame = (kind) => t8Cand(null, 0.6, 0.5, { source: 'event', tone: 'event', kind, points: [5, 6], tactical: 4 });
  const rec = (kind, named) => t8Record(`w-${kind}`, [t8Ply(2, 0.3, [frame(kind)], 0, { color: WHITE, named })]);
  const threat = [{ concept: 'atari', points: [5, 6], threat: true }];
  const kinds = (r) => auditFlags([r]).map((f) => f.flag);
  assert.deepEqual(kinds(rec('killed', threat)), ['warn']);
  assert.deepEqual(kinds(rec('oneEye', threat)), ['warn']);
  // Note: a capture ends the threat, and a kill on stones no threat stood on is news.
  assert.deepEqual(kinds(rec('captured', threat)), []);
  assert.deepEqual(kinds(rec('killed', [{ concept: 'atari', points: [5, 6] }])), []);
  assert.deepEqual(kinds(rec('killed', [])), []);
});

test('audit: score parts say whether the win-rate swing counted', async () => {
  const job = { key: '9:20k:1', size: 9, rank: '20k', gameNo: 1, human: BLACK, seed: 3, playouts: { move: 40, analysis: 40 }, maxPlies: 40 };
  const r = await playAuditGame(job);
  const all = r.plies.flatMap((p) => p.candidates);
  assert.ok(all.length > 0, 'the game has candidates');
  for (const c of all) assert.ok(['full', 'net', 'none'].includes(c.parts.wrUsed), JSON.stringify(c.parts));
  for (const p of r.plies) for (const e of p.named) assert.equal(typeof e.threat, 'boolean');
});

// Note: Task 5, fix round 6 (cut threat).
import { answerConcept } from '../public/goban/js/tutor/threats.js';
import { threatsAgainst as f6ThreatsAgainst } from '../public/goban/js/knowledge/facts.js';

/** Plain cut: Black D5 and E4 split by an open D4, White E5 and D3. */
const F6_CUT = fromRows(['.........', '.........', '.........', '.........', '...XO....', '....X....', '...O.....', '.........', '.........'], BLACK);
/** The same shape with the colours swapped: White's stones can be cut. */
const F6_CUT_W = fromRows(['.........', '.........', '.........', '.........', '...OX....', '....O....', '...X.....', '.........', '.........'], WHITE);
const F6_MISS = 'The stones at {points} could be *cut* apart, leaving two weak halves to save at once.';
const f6ById = (id) => {
  const c = t6ConceptById(id);
  return id === 'cut' ? { ...c, text: { ...c.text, miss: F6_MISS } } : c;
};

test('threats: the concept that names an answered threat, per kind', () => {
  const cut = { concept: 'cut', color: WHITE, points: [at('D5'), at('E4')], key: at('D4'), severity: 2, moves: [at('D4')] };
  assert.equal(answerConcept(cut, at('D4'), { before: F6_CUT, player: BLACK, captured: [] }), 'connect');
  assert.equal(answerConcept(cut, at('C5'), { before: F6_CUT, player: BLACK, captured: [] }), null);
  const atari = fact('atari', WHITE, ['B6', 'C6', 'D6', 'E6'], ['F6']);
  const escape = move(ESCAPE_START, 'E5', WHITE).after;
  assert.equal(answerConcept(atari, at('F6'), { before: escape, player: BLACK, captured: [] }), 'extend');
  assert.equal(answerConcept(atari, at('F5'), { before: escape, player: BLACK, captured: [at('E5')] }), 'capture');
  assert.equal(answerConcept(atari, at('H2'), { before: escape, player: BLACK, captured: [at('G2')] }), null);
  assert.equal(answerConcept(atari, at('A1'), { before: escape, player: BLACK, captured: [] }), null);
  const vp = { concept: 'vital-point', color: WHITE, points: [at('D5')], key: at('D5'), severity: 12, moves: [at('D5')] };
  assert.equal(answerConcept(vp, at('D5'), { before: STRAIGHT3, player: BLACK, captured: [] }), 'vital-point');
  assert.equal(answerConcept(vp, at('C5'), { before: STRAIGHT3, player: BLACK, captured: [] }), null);
  // Note: a ladder, a net or a dead group is lost; any praise text of those concepts is the attacker's.
  for (const k of ['ladder', 'net', 'two-eyes']) {
    assert.equal(answerConcept({ ...atari, concept: k }, at('F6'), { before: escape, player: BLACK, captured: [] }), null, k);
  }
});

test('threats: a plain cut is urgent', () => {
  const [cut] = f6ThreatsAgainst(F6_CUT, BLACK);
  assert.equal(cut.concept, 'cut');
  assert.equal(threatKind(cut, F6_CUT, BLACK), 'urgent');
});

test('threats: the three cut sentences read true', () => {
  const threats = f6ThreatsAgainst(F6_CUT, BLACK);
  const pre = { before: F6_CUT, after: { ...F6_CUT, toPlay: BLACK, last: at('D3') } };
  const start = () => {
    const t = createTracker();
    t.afterCpu(cpuCall(pre, { moveNo: 20, threatsAfter: threats, conceptById: f6ById, player: BLACK }));
    return t;
  };
  // Note: (b) connecting on the cutting point earns the connect praise; extending one half earns nothing.
  const connect = move(F6_CUT, 'D4', BLACK);
  const [praise] = start().afterPlayer(playerCall(connect, { moveNo: 21, threatsAfter: [], conceptById: f6ById, player: BLACK }));
  assert.equal(praise?.conceptId, 'connect');
  assert.equal(praise.template, t6ConceptById('connect').text.praise);
  const half = move(F6_CUT, 'C5', BLACK);
  assert.deepEqual(start().afterPlayer(playerCall(half, { moveNo: 21, threatsAfter: f6ThreatsAgainst(half.after, BLACK), conceptById: f6ById, player: BLACK }))
    .filter((c) => c.tone === 'praise'), []);
  // Note: (a) ignoring it, with the engine confirming the loss, voices the miss on the two weak halves.
  const away = move(F6_CUT, 'A1', BLACK);
  const analyses = { before: analysis(0.6, 9), after: analysis(0.4, 9) };
  const [miss] = start().afterPlayer(playerCall(away, { moveNo: 21, threatsAfter: f6ThreatsAgainst(away.after, BLACK), conceptById: f6ById, analyses, player: BLACK }));
  assert.equal(miss?.conceptId, 'cut');
  assert.equal(miss.template, F6_MISS);
  assert.deepEqual(sorted(miss.points), j5Sorted(['D5', 'E4']));
  // Note: (c) a cut left open against the CPU is a chance; its comment is the chance frame, not the miss text.
  const chance = f6ThreatsAgainst(F6_CUT_W, WHITE);
  const t = createTracker();
  const preW = { before: F6_CUT_W, after: { ...F6_CUT_W, toPlay: BLACK, last: at('E4') } };
  t.afterCpu(cpuCall(preW, { moveNo: 30, chancesAfter: chance, missed: { notKnown: [], slipped: ['cut'] }, conceptById: f6ById, player: BLACK }));
  const p = move(F6_CUT_W, 'A1', BLACK);
  t.afterPlayer(playerCall(p, { moveNo: 31, chancesAfter: chance, conceptById: f6ById, player: BLACK }));
  const c2 = move(p.after, 'D4', WHITE);
  const [gone] = t.afterCpu(cpuCall(c2, { moveNo: 32, chancesBefore: chance, chancesAfter: [], conceptById: f6ById, player: BLACK }));
  assert.equal(gone?.template, "White's {move} gave you a chance at D4: *cut*. It is gone now.");
  assert.deepEqual(sorted(gone.points), j5Sorted(['D5', 'E4']));
});

// Note: Task 5, fix round 7 (tuning 2): cases from the t9-base audit records.
/** Slices of `tmp/goban-tutor-audit/t9-base/games.jsonl`: moves up to the last ply used, Black's win rate per ply. */
const T9 = {"13:25k:2":{"size":13,"human":2,"rank":"25k","moves":[29,135,47,68,82,93,79,112,138,81,106,83,100,69,120,95,85,71,97,140,126,19,113,147,150,119,36,107,105,121,27,48,133,58,132,134,118,25,139,88,44,115,136,109,96,33,34,45,75,74,61,63,49,110,62,98,87,73,72,86,99,28,111,59,60,78,15,41,65,66,91,92,80,67,94,93,52,16,17,14,144,2,35,152,103,102,128,127,89,90,77,30,154,101,114,18,151,40,130,26,166,4,165,42,11,57,22,84,51,98,24,74,143,124,46,50,149,38,116],"wr":{"89":0.6308,"90":0.6421,"91":0.5411,"92":0.7842,"93":0.707,"94":0.8173,"95":0.8341,"96":0.932,"97":0.8454,"98":0.9375,"99":0.9033,"100":0.9792,"101":0.9106,"102":0.9595,"103":0.9621,"104":0.9841,"105":0.9538,"106":0.98,"107":0.9288,"108":0.9815,"109":0.9536,"110":1,"111":0.9524,"112":1,"113":0.9829,"114":1,"115":0.9318,"116":1,"117":0.9298,"118":0.9897,"119":0.9677},"wr0":0.5161},"9:30k:3":{"size":9,"human":1,"rank":"30k","moves":[30,31,41,32,57,21,28,49,40,39,29,35,20,23,33,14,67,50,48,42,51,34,38,12,10,69,61,70,40,24,0,79,59,15,80,60,3,71,36,16,53,5,1,52,25,8,17,7],"wr":{"40":0.1286,"41":0.0348,"42":0.089,"43":0.0041,"44":0,"45":0,"46":0,"47":0,"48":0.0138},"wr0":0.4622},"19:20k:1":{"size":19,"human":1,"rank":"20k","moves":[160,203,115,127,89,167,40,86,45,257,126,116,109,298,154,134,133,114,95,96,230,114,76,152,153,77,165,57,31,39,263,278,105,289,163,69,195,318,87,292,85,67,62,88,68,49,106,117,118,90,136,108,70,128,50,107,48,125,110,73,66,164,145,146,144,183,124,168,30,51,71,91,52,32,147,129,33,111,13,166,28,59,301,29,252,184,10,244,245,41,21,307,271,282,264,302,283,281,321,303,339,99,225,23,243,148,325,338,290,173,326,274,309,331,314,226,312,313,332,294,330,311,350,333,334,265,207,315,295,352,329,284,353,322,341,234,277,296,276,258,246,275,172,327,233,349,215,171,287,211,192,191,210,193],"wr":{"19":0.2,"20":0.48,"21":0.5,"22":0.6,"23":0.4,"24":0.7059,"137":0.619,"138":0.6724,"139":0.5949,"140":0.6,"141":0.6786,"142":0.6905,"143":0.5962,"144":0.6047,"145":0.625,"146":0.6875,"147":0.5897,"148":0.7872,"149":0.6452,"150":0.6667,"151":0.5143,"152":0.5088,"153":0.5012,"154":0.7111},"wr0":0.3636},"13:25k:1":{"size":13,"human":1,"rank":"25k","moves":[101,123,55,34,139,133,61,140,93,72,105,107,134,95,120,121,119,135,147,167,126,30,132,18,146,127,136,54,113,151,153,87,63,62,89,115,75,74,49,60,47,141,154,152,84,110,86,51,142,129,58,71,59,46,73,155,45,33,41,166,109,96,44,42,16,37,17,40,28,31,14,56,68,32,36,50,80,43,70,57,53,60,59,98,85,58,60,83,77,24,112,100,99,114,23,69,21,97,11,25,79,66,2,52,27,1,5,29,104,106,118,67,81],"wr":{"76":0.698,"77":0.5827,"78":0.7431,"79":0.7467,"80":0.7481,"81":0.6177,"82":0.64,"83":0.6704,"105":0.7114,"106":0.8439,"107":0.7578,"108":0.809,"109":0.7434,"110":0.8229,"111":0.6867,"112":0.7828,"113":0.7624},"wr0":0.5161},"9:30k:2":{"size":9,"human":2,"rank":"30k","moves":[38,59,58,28,31,20,30,49,56,57,48,41,66,13,29,12,43,2,24,23,32,42,34,33,25,69,0,9,22,1,55,14,52,70,68,75,60,50,40,61,51,59,65,42,50,74,76,77,46,67],"wr":{"43":0.9279,"44":1,"45":1,"46":1,"47":1,"48":1,"49":0.9378,"50":0.9842},"wr0":0.4622}};

/** Replays record `key` and runs the real judge with commits on plies `from`..`to`, with the record's win rates. */
async function t9Replay(key, from, to) {
  const r = T9[key];
  const game = new Game(r.size);
  const judge = createJudge({ rating: () => ratingOfRank(r.rank) });
  const flat = (m) => (m === 0 ? analysis(r.wr0, r.size) : r.wr[m] === undefined ? null : analysis(r.wr[m], r.size));
  const plies = {};
  for (let n = 1; n <= to; n++) {
    const color = game.toPlay;
    assert.ok(game.play(r.moves[n - 1]).ok, `${key} ply ${n}`);
    if (n < from) continue;
    plies[n] = await judge.evaluate({ game, moveNo: n, color, human: r.human,
      analysis: async (m) => flat(m), reanalyse: async () => flat(n) }, { commit: true });
  }
  return plies;
}
const t9Pts = (key, ...cs) => sorted(cs.map((c) => parseCoord(c, T9[key].size)));

test('judge: a capture of stones already told caught stays silent 25 plies later (13:25k:2 #94, #119)', async () => {
  const p = await t9Replay('13:25k:2', 93, 119);
  assert.equal(p[94].pick?.conceptId, 'ladder');
  assert.deepEqual(sorted(p[94].pick.points), t9Pts('13:25k:2', 'L7', 'L6', 'M6', 'M5'));
  assert.equal(p[119].pick, null, JSON.stringify(p[119].pick));
});

test('tracker: a shown chase lasts until its stones leave the board', () => {
  const t = createTracker();
  const pos = fromRows(['.........', '.........', '.........', '.........', '.........', '.........', '.........', 'O........', 'X........'], BLACK);
  const call = (n, before) => ({ moveNo: n, before, after: before, threatsBefore: [], threatsAfter: [], chancesBefore: [], chancesAfter: [],
    rating: R28, conceptById: byId, player: BLACK, move: -1 });
  t.afterCpu(call(10, pos));
  t.markShownStones([at('A1')], 10);
  for (let n = 11; n <= 40; n++) (n % 2 ? t.afterPlayer({ ...call(n, pos), captured: [] }) : t.afterCpu(call(n, pos)));
  assert.ok(t.covers([at('A1')]), 'still told after 30 plies');
  const gone = fromRows(['.........', '.........', '.........', '.........', '.........', '.........', '.........', 'O........', '.O.......'], BLACK);
  t.afterPlayer({ ...call(41, gone), captured: [] });
  assert.ok(!t.covers([at('A1')]), 'forgotten once the stones left the board');
});

test('judge: a CPU extend on its own stones in a decided game stays silent (9:30k:3 #48)', async () => {
  const p = await t9Replay('9:30k:3', 45, 48);
  assert.ok(!p[48].candidates.some((c) => c.conceptId === 'extend'), JSON.stringify(p[48].candidates.map((c) => c.conceptId)));
});

test('judge: a CPU fact on its own stones speaks when the move turns the game against the player', async () => {
  const facts = { E5: [j5Fact('extend', WHITE, ['E5', 'E6'], { severity: 3 })] };
  const rows = ['.........', '.........', '.........', '....O....', '...X.X...', '.........', '.........', '.........', '.........'];
  const run = (wrs) => j5Run({ rows, script: [[BLACK, 'A1'], [BLACK, 'A2'], [BLACK, 'A3'], [WHITE, 'E5']], rank: '28k', facts, from: 0,
    conceptById: t6ConceptById, an: Object.fromEntries(wrs.map((w, i) => [i - 1, analysis(w, 9)])) });
  const against = await run([0.5, 0.5, 0.5, 0.5, 0.2]);
  assert.equal(against.comments.find((c) => c.i === 3)?.conceptId, 'extend');
  const favour = await run([0.5, 0.5, 0.5, 0.5, 0.6]);
  assert.ok(!favour.comments.some((c) => c.i === 3), JSON.stringify(favour.comments));
});

test('judge: a capture event counts no swing in the player\'s favour (19:20k:1 #24, #154)', async () => {
  const a = await t9Replay('19:20k:1', 20, 24);
  assert.ok(a[24].candidates.some((c) => c.kind === 'captured'), 'the capture is seen');
  assert.equal(a[24].pick, null, JSON.stringify(a[24].pick));
  const b = await t9Replay('19:20k:1', 151, 154);
  assert.equal(b[154].pick, null, JSON.stringify(b[154].pick));
});

test('judge: a move that saves stones from atari is not a shape mistake (13:25k:1 #113)', async () => {
  const p = await t9Replay('13:25k:1', 109, 113);
  assert.ok(!p[113].candidates.some((c) => c.conceptId === 'empty-triangle'), JSON.stringify(p[113].pick));
});

test('judge: a shape penalty on a move that answers a standing atari is dropped', async () => {
  const game = j5Game(['.........', '.........', '.OOOO....', 'OXXXX....', '.OOO.....', '.........', '.........', '.........', '.........'], 9);
  const tri = j5Fact('empty-triangle', BLACK, ['E6', 'F6', 'F5'], { severity: 0 });
  const judge = createJudge({ rating: () => ratingOfRank('20k'), conceptById: t6ConceptById, threats: f6ThreatsAgainst,
    facts: (before, move) => (coord(move, 9) === 'F6' ? [{ ...tri, points: tri.points.slice() }] : []) });
  const own = { [at('F5')]: 0.5 };
  const ans = { 0: analysis(0.5, 9), 1: analysis(0.5, 9), 2: analysis(0.5, 9, own) };
  const base = game.moves.length;
  const out = [];
  for (const [color, c] of [[WHITE, 'E5'], [BLACK, 'F6']]) {
    j5Play(game, color, c);
    const n = game.moves.length;
    out.push(await judge.evaluate({ game, moveNo: n, color, human: BLACK,
      analysis: async (m) => ans[m - base] ?? null, reanalyse: async () => null }, { commit: true }));
  }
  assert.ok(!out[1].candidates.some((c) => c.conceptId === 'empty-triangle'), JSON.stringify(out[1].candidates.map((c) => c.conceptId)));
});

test('judge: one ply of silence after a comment', async () => {
  // Note: the record case 9:30k:2 #49/#50 is a decided game since fix round 8, so both are damped there; this pins the pause alone.
  const rows = ['.........', '.........', '.....O...', '....OXO..', '.........', '.........', 'OO.......', 'XXO......', 'XXX......'];
  const facts = { F5: [j5Fact('atari', BLACK, ['F6'], { severity: 3, moves: ['F7'] })] };
  const alone = await j5Run({ rows, script: [[BLACK, 'F5']], rank: '30k', conceptById: t6ConceptById, facts });
  assert.equal(alone.comments.length, 1, 'the atari speaks on its own');
  const r = await j5Run({ rows, script: [[WHITE, 'D1'], [BLACK, 'F5']], rank: '30k', conceptById: t6ConceptById, facts });
  assert.deepEqual(r.comments.map((c) => c.i), [0]);
});

test('judge: a capture at the size floor speaks right after a comment (19:20k:1 #141, #142)', async () => {
  const p = await t9Replay('19:20k:1', 138, 142);
  assert.ok(p[141].pick, 'ply 141 speaks');
  assert.equal(p[142].pick?.kind, 'captured');
  assert.equal(p[142].pick.points.length, 4);
});

test('significance: repeatDamp is 0.5', () => {
  assert.equal(WEIGHTS.repeatDamp, 0.5);
});

// Note: Task 9, run 2 tooling.
import { manyLimit } from './goban-tutor-audit-lib.mjs';

test('audit lib: the many limit is the target maximum, interpolated between ranks', () => {
  assert.equal(manyLimit(9, ratingOfRank('30k')), 8);
  assert.equal(manyLimit(9, ratingOfRank('12k')), 4);
  assert.equal(manyLimit(13, ratingOfRank('25k')), 9);
  assert.equal(manyLimit(19, ratingOfRank('10k')), 7);
  assert.equal(manyLimit(19, ratingOfRank('1d')), 5);
  assert.equal(manyLimit(9, ratingOfRank('30k') - 500), 8);
});

test('audit: the CPU side plays its game seed and its missed concepts reach the record', async () => {
  const job = { key: '9:30k:2', size: 9, rank: '30k', gameNo: 2, human: WHITE, seed: 11, playouts: { move: 40, analysis: 40 }, maxPlies: 8 };
  const a = await playAuditGame(job);
  const b = await playAuditGame(job);
  assert.equal(a.gameSeed, gameSeedFor(job));
  assert.deepEqual(b.moves, a.moves);
  const cpu = a.plies.filter((p) => p.color !== job.human && p.move >= 0);
  assert.ok(cpu.length > 0);
  for (const p of cpu) assert.ok(Array.isArray(p.missed?.notKnown) && Array.isArray(p.missed?.slipped), JSON.stringify(p.missed));
  for (const p of a.plies.filter((q) => q.color === job.human)) assert.equal(p.missed, undefined, 'the player side reports nothing');
  assert.equal(typeof a.chanceComments, 'number');
  assert.equal(summarise([a]).perGame[0].chances, a.chanceComments);
});

// Note: Task 5, fix round 8 (tuning 3): cases from the t9-run2 audit records.
import { DEFENDER_TEXT } from '../public/goban/js/tutor/judge.js';

/** Slices of `tmp/goban-tutor-audit/t9-run2/games.jsonl`: moves, Black's win rate and the CPU's `missed` per ply. */
const T10 = {"9:30k:3":{"size":9,"human":1,"rank":"30k","moves":[30,31,41,32,57,21,28,42,20,39,29,51,23,52,22,33,40,38,47,60,12,50,63,69,15,37,49,48,75,58,6,73,64,74,66,36,46,45,34,4,7,55,2,3,41,40,1,56,70,80,78,54,16,10,65,71,62,76,72],"wr":{"26":0.5738,"27":0.4752,"28":0.5904,"29":0.1745,"30":0.25,"31":0.0636,"32":0.1709,"33":0.0734,"34":0.1971,"35":0.0747,"50":0.0291,"51":0.0062,"52":0.0934,"53":0.0019,"54":0.0795,"55":0.0114,"56":0.0935,"57":0.0253,"58":0.2619,"59":0.0018},"missed":{"26":{"notKnown":["cutting-stones","diagonal-contact","diagonal-move","hane","prisoners","tigers-mouth"],"slipped":["capture"]},"28":{"notKnown":["diagonal-move","hane","hane-and-connect-endgame","ladder-block","one-space-jump","tigers-mouth","two-space-jump"],"slipped":[]},"30":{"notKnown":["cut","diagonal-move","ladder-block","one-space-jump","two-space-jump"],"slipped":["atari"]},"32":{"notKnown":["bamboo-joint","cut","diagonal-move","hane","ladder","ladder-block","tigers-mouth"],"slipped":["atari"]},"34":{"notKnown":["bamboo-joint","cut","diagonal-move","hane","ladder","ladder-block","tigers-mouth"],"slipped":["atari"]},"50":{"notKnown":["bamboo-joint","connect-against-peep","connection-by-liberty-shortage","cut","diagonal-contact","diagonal-move","hane","tigers-mouth","two-eyes"],"slipped":["connect"]},"52":{"notKnown":["bamboo-joint","connect-against-peep","connection-by-liberty-shortage","cut","diagonal-contact","diagonal-move","dogs-neck","empty-triangle","hane","ladder","two-eyes"],"slipped":["atari","net"]},"54":{"notKnown":["bamboo-joint","connect-against-peep","cut","diagonal-contact","diagonal-move","dogs-neck","hane","ladder","tigers-mouth"],"slipped":["atari","connect","net"]},"56":{"notKnown":["bamboo-joint","cut","diagonal-contact","diagonal-move","dogs-neck","false-eye","hane","ladder","tigers-mouth"],"slipped":["atari"]},"58":{"notKnown":["bamboo-joint","cut","diagonal-contact","diagonal-move","dogs-neck","false-eye","hane","ladder-block"],"slipped":["atari"]}},"wr0":0.4622},"9:30k:4":{"size":9,"human":2,"rank":"30k","moves":[42,12,28,20,31,47,48,39,38,58,40,30,11,4,46,1,56,57,41,78,77,10,19,2,69,44,49,68,36,5,13],"wr":{"6":0.4938,"7":0.4249,"8":0.4874,"9":0.3956,"10":0.6027,"11":0.4644,"12":0.5802,"13":0.3453,"14":0.553,"22":0.7256,"23":0.4675,"24":0.6762,"25":0.4949,"26":0.7429,"27":0.6738,"28":0.8226,"29":0.6069,"30":0.7957,"31":0.6636},"missed":{"7":{"notKnown":["diagonal-contact","diagonal-move","one-space-jump","two-space-jump"],"slipped":[]},"9":{"notKnown":["hane","one-space-jump"],"slipped":[]},"11":{"notKnown":["diagonal-move","extend-from-crosscut","ladder","ladder-block","one-space-jump","tigers-mouth"],"slipped":[]},"13":{"notKnown":["bamboo-joint","connect","connect-against-peep","diagonal-move","dogs-neck","extend-from-crosscut","hane","ladder-block","one-space-jump","solid-connection","tigers-mouth"],"slipped":["atari"]},"23":{"notKnown":["connect","connect-against-peep","diagonal-contact","diagonal-move","hane","ladder","ladder-block","ladder-breaker","one-space-jump","solid-connection","tigers-mouth","two-space-jump"],"slipped":["atari","cross-cut"]},"25":{"notKnown":["connect","connect-against-peep","diagonal-move","hane-and-connect-endgame","ladder-block","one-space-jump","solid-connection","tigers-mouth"],"slipped":[]},"27":{"notKnown":["diagonal-contact","diagonal-move","empty-triangle","ladder-block","one-space-jump","prisoners","tigers-mouth"],"slipped":["capture"]},"29":{"notKnown":["cutting-stones","extend","extend-from-crosscut","hane","ladder-block","one-space-jump","prisoners"],"slipped":["atari","capture"]},"31":{"notKnown":["cutting-stones","diagonal-move","extend","extend-from-crosscut","ladder-block","prisoners","tigers-mouth","two-space-jump"],"slipped":[]}},"wr0":0.4622},"13:25k:4":{"size":13,"human":2,"rank":"25k","moves":[16,34,81,114,85,122,137,84,75,82,83,70,97,96,46,110,98,44,101,131,148,54,60,139,27,99,133,55,17,125,151,124,95,108,94,73,86,58,112,72,100,147,138,126,152,22,53,67,115,61,135,18,33,31,56,62,69,83,57,15,141,132,68,107,45,74,59,71,41,49,42,128,127,140,113,43,127,93,129,19,66,134,80,153,54,20,92,106,123,136,105,119,121,120,5,36,146,117,149,111,123,161,160,121,159,154,144,166,157,29,30,143,28,164,162,145,14,165,2,8,3,130,158,109,7,156,161,32,136,35,9,63,21,24,87],"wr":{"26":0.3571,"27":0.3953,"28":0.463,"29":0.3391,"30":0.4556,"31":0.2791,"32":0.43,"33":0.2558,"126":0,"127":0,"128":0,"129":0,"130":0,"131":0,"132":0.0109,"133":0,"134":0.0196,"135":0},"missed":{"27":{"notKnown":["diagonal-contact","diagonal-move","hane","one-space-jump","tigers-mouth"],"slipped":[]},"29":{"notKnown":["diagonal-contact","diagonal-move","hane","one-space-jump"],"slipped":[]},"31":{"notKnown":["diagonal-contact","hane","one-space-jump","tigers-mouth","two-space-jump"],"slipped":[]},"33":{"notKnown":["diagonal-contact","diagonal-move","double-diagonal-connection","one-space-jump","tigers-mouth","two-space-jump"],"slipped":[]},"127":{"notKnown":["connect","diagonal-move","double-diagonal-connection","hane","tigers-mouth"],"slipped":[]},"129":{"notKnown":["connect","diagonal-move","double-diagonal-connection","hane","tigers-mouth"],"slipped":["connect-against-peep","ladder"]},"131":{"notKnown":["connect","diagonal-move","double-diagonal-connection","hane","tigers-mouth"],"slipped":["connect-against-peep"]},"133":{"notKnown":["connect","diagonal-move","double-diagonal-connection","hane","tigers-mouth"],"slipped":["ladder-breaker"]},"135":{"notKnown":["cutting-stones","diagonal-move","double-diagonal-connection","extend","extend-from-crosscut"],"slipped":["capture","prisoners"]}},"wr0":0.5161},"19:20k:2":{"size":19,"human":2,"rank":"20k","moves":[52,60,69,44,66,117,154,116,162,249,180,71,184,148,84,193,255,205,141,281,309,92,24,295,42,317,119,292,169,146,175,166,102,186,268,23,43,100,22,41,4,155,176,174,120,270,327,80,136,135,137,153,63,173,45,191,25,171,149,306,206,297,329,279,235,261,93,288,215,308,130,275,147,128,72,53,90,91,73,74,54,70,34,112,110,111,51,89],"wr":{"80":0.447,"81":0.2353,"82":0.5,"83":0.3111,"84":0.4096,"85":0.4,"86":0.25,"87":0.4082,"88":0.4118},"missed":{"81":{"notKnown":["cutting-stones","diagonal-move","extension","hane","ladder-breaker","one-space-jump","pon-nuki","tigers-mouth"],"slipped":["capture","prisoners"]},"83":{"notKnown":["diagonal-move","extend-from-crosscut","extension","hane","ladder-block","ladder-breaker","one-space-jump","tigers-mouth"],"slipped":["atari"]},"85":{"notKnown":["cut","double-diagonal-connection","extend-from-crosscut","one-space-jump","tigers-mouth"],"slipped":["ladder"]},"87":{"notKnown":["diagonal-move","extend-from-crosscut","extension","ladder-breaker","one-space-jump","solid-connection","tigers-mouth"],"slipped":["connect","connect-against-peep","ladder"]}},"wr0":0.3636},"9:30k:2":{"size":9,"human":2,"rank":"30k","moves":[38,59,48,30,31,42,41,51,69,23,28,15,36,68,33,32,49,40,22,13,24,14,39,71,16,7,44,26,12,25,53,76,34,70,20,60,61,58,78,17,43,62,21,77,10,57,29,35,80,54,66,79,56,75,4,5,64,2,46,52,3,24,33,44,19,69,11,45,74,50,1,67,65,63,72,73,9,40],"wr":{"68":0,"69":0,"70":0,"71":0,"72":0,"73":0,"74":0,"75":0,"76":0,"77":0,"78":0},"missed":{"69":{"notKnown":["extend-from-crosscut","two-eyes"],"slipped":["atari","capture"]},"71":{"notKnown":["extend","extend-from-crosscut","hane","tigers-mouth"],"slipped":["atari","diagonal-move"]},"73":{"notKnown":["extend-from-crosscut","hane"],"slipped":["atari"]},"75":{"notKnown":["extend","extend-from-crosscut","self-atari"],"slipped":[]},"77":{"notKnown":["extend","extend-from-crosscut","hane"],"slipped":["atari"]}},"wr0":0.4622}};

/**
 * Replays record `key` with the real judge on plies `from`..`to`, feeding the record's `missed` as the audit does.
 * `alt` replaces moves by ply (coordinates) and `wr` overrides win rates by ply.
 */
async function t10Replay(key, from, to, { alt = {}, wr = {} } = {}) {
  const r = T10[key];
  const game = new Game(r.size);
  const judge = createJudge({ rating: () => ratingOfRank(r.rank) });
  const rate = { ...r.wr, ...wr };
  const flat = (m) => (m === 0 ? analysis(r.wr0, r.size) : rate[m] === undefined ? null : analysis(rate[m], r.size));
  const plies = {};
  for (let n = 1; n <= to; n++) {
    const color = game.toPlay;
    const q = alt[n] ? parseCoord(alt[n], r.size) : r.moves[n - 1];
    assert.ok(game.play(q).ok, `${key} ply ${n}`);
    if (n < from) continue;
    if (color !== r.human && r.missed[n]) judge.noteMissed(n, r.missed[n]);
    plies[n] = await judge.evaluate({ game, moveNo: n, color, human: r.human,
      analysis: async (m) => flat(m), reanalyse: async () => flat(n) }, { commit: true });
  }
  return plies;
}
const t10Chance = (ply) => ply.candidates.filter((c) => c.source === 'chance' && c.tone === 'praise');

test('judge: a chance is not taken by a move on its line that is not its key (9:30k:3 #35, 9:30k:4 #14)', async () => {
  const a = await t10Replay('9:30k:3', 30, 35);
  assert.deepEqual(t10Chance(a[35]), []);
  const b = await t10Replay('9:30k:4', 8, 14);
  assert.deepEqual(t10Chance(b[14]), []);
});

test('judge: a chance taken on its key is praised with the proven kind, unless the move loses ground (9:30k:3 #34)', async () => {
  const good = await t10Replay('9:30k:3', 30, 35, { alt: { 35: 'A1' }, wr: { 35: 0.197 } });
  const [praise] = t10Chance(good[35]);
  assert.equal(praise?.conceptId, 'ladder');
  assert.deepEqual(sorted(praise.points), sorted([parseCoord('B1', 9), parseCoord('C1', 9)]));
  // Note: noise over plies 32-34 is 0.124, so a drop of 0.197 nets below -0.05.
  const bad = await t10Replay('9:30k:3', 30, 35, { alt: { 35: 'A1' }, wr: { 35: 0 } });
  assert.deepEqual(t10Chance(bad[35]), []);
});

test('judge: a miss on the player\'s own stones in a net reads from the defender\'s side (9:30k:3 #59)', async () => {
  const p = await t10Replay('9:30k:3', 50, 59);
  const net = p[59].candidates.find((c) => c.conceptId === 'net' && c.tone === 'miss');
  assert.ok(net, JSON.stringify(p[59].candidates.map((c) => c.conceptId)));
  assert.equal(net.template, DEFENDER_TEXT.net);
  assert.equal(DEFENDER_TEXT.net, 'The stones at {points} can now be caught in a *net*: every way out ends in capture.');
});

test('judge: a ladder name needs a proven chase, else the atari stands (19:20k:2 #88)', async () => {
  const p = await t10Replay('19:20k:2', 82, 88);
  assert.ok(!p[88].candidates.some((c) => c.conceptId === 'ladder-block'), JSON.stringify(p[88].pick));
});

test('judge: a CPU false eye among loose stones stays silent (9:30k:4 #31, 13:25k:4 #33)', async () => {
  const a = await t10Replay('9:30k:4', 24, 31);
  assert.ok(!a[31].candidates.some((c) => c.conceptId === 'false-eye'));
  const b = await t10Replay('13:25k:4', 27, 33);
  assert.ok(!b[33].candidates.some((c) => c.conceptId === 'false-eye'));
});

test('judge: a CPU false eye next to a group that needs eyes speaks', async () => {
  const rows = ['.........', '.........', '.........', '.........', '.........', 'OOOO.....', 'XXXXO....', 'XX.XO....', 'XXXXO....'];
  const fe = j5Fact('false-eye', WHITE, ['C2'], { severity: 3 });
  const r = await j5Run({ rows, script: [[WHITE, 'E5']], rank: '28k', conceptById: t6ConceptById, facts: { E5: [fe] } });
  assert.equal(r.comments[0]?.conceptId, 'false-eye');
});

test('judge: a decided game damps a small comment (9:30k:2 #78)', async () => {
  const p = await t10Replay('9:30k:2', 70, 78);
  assert.ok(p[78].candidates.some((c) => c.conceptId === 'pon-nuki'), 'the pon-nuki is seen');
  assert.equal(p[78].pick, null, JSON.stringify(p[78].pick));
});

test('judge: a decided game damps a CPU shape comment (13:25k:4 #135)', async () => {
  const p = await t10Replay('13:25k:4', 128, 135);
  assert.ok(p[135].candidates.some((c) => c.conceptId === 'hane'), 'the hane is seen');
  assert.equal(p[135].pick, null, JSON.stringify(p[135].pick));
});

test('tracker: a told chase with two liberties and no ladder or net is over (R7-1)', () => {
  const pos = fromRows(['.........', '.........', '.........', '...OO....', '..OXXO...', '.........', '.........', '..X...X..', '.........'], WHITE);
  const t = createTracker();
  const call = (n) => ({ moveNo: n, before: pos, after: pos, threatsBefore: [], threatsAfter: [], chancesBefore: [], chancesAfter: [],
    rating: R28, conceptById: byId, player: BLACK, move: -1, captured: [] });
  t.afterCpu(call(10));
  t.markShownStones([at('D5'), at('E5')], 10);
  assert.ok(t.covers([at('D5')]));
  t.afterPlayer(call(11));
  assert.ok(!t.covers([at('D5')]));
});

test('judge: a player capture at the size floor speaks right after a comment (R7-2)', async () => {
  const rows = ['.......XO', '.......XO', '.........', '.........', '.........', '.........', 'OO.......', 'XXO......', 'XXX......'];
  const facts = { J7: [j5Fact('capture', BLACK, ['J9', 'J8'], { severity: 2 })] };
  const alone = await j5Run({ rows, script: [[BLACK, 'J7']], rank: '28k', conceptById: t6ConceptById, facts });
  assert.equal(alone.comments.length, 1, 'the capture speaks on its own');
  const r = await j5Run({ rows, script: [[WHITE, 'D1'], [BLACK, 'J7']], rank: '28k', conceptById: t6ConceptById, facts });
  assert.deepEqual(r.comments.map((c) => c.i), [0, 1]);
});

test('judge: a bad shape is named when the search saw the move lose ground, without the better move', async () => {
  const { createJudge } = await import('../public/goban/js/tutor/judge.js');
  const n = 9;
  const at = (c) => parseCoord(c, n);
  const run = async (loss) => {
    const game = new Game(n, 6.5);
    for (const m of ['E5', 'A1', 'D4', 'A2', 'D5']) assert.ok(game.play(at(m)).ok);
    const better = at('F4');
    const base = { ...analysis(0.5, n), score: 0, swapped: { score: 0, winrate: 0.5 }, groups: [] };
    const ply = {
      4: { ...base, best: [{ move: better, value: 0.5 + loss, visits: 50 }] },
      5: { ...base, best: [{ move: at('G7'), value: 0.5, visits: 50 }] },
    };
    const judge = createJudge({
      rating: () => ratingOfRank('25k'), threats: () => [],
      facts: () => [{ concept: 'empty-triangle', color: BLACK, points: [at('D4'), at('D5'), at('E5')], key: at('D5'), severity: 0 }],
    });
    const r = await judge.evaluate({ game, moveNo: 5, human: BLACK, color: BLACK, analysis: async (m) => ply[m] ?? null });
    return { pick: r.pick, better };
  };
  const lost = await run(0.3);
  assert.equal(lost.pick?.conceptId, 'empty-triangle');
  assert.equal(lost.pick.tone, 'miss');
  assert.ok(!lost.pick.points.includes(lost.better) && lost.pick.key !== lost.better);
  assert.equal((await run(0)).pick, null);
});

test('significance: a proven miss speaks to a beginner who knows the concept', async () => {
  const { missFloor } = await import('../public/goban/js/tutor/significance.js');
  assert.equal(missFloor(ratingOfRank('25k')), WEIGHTS.missFloor);
  assert.equal(missFloor(ratingOfRank('20k')), WEIGHTS.missFloor);
  assert.equal(missFloor(ratingOfRank('12k')), 0);
  const mid = missFloor(ratingOfRank('16k'));
  assert.ok(mid > 0 && mid < WEIGHTS.missFloor);
  // Note: four stones left in atari on 9x9.
  const { impact } = impactOf({ tactical: 8, wr: null, own: null, size: 9, trusted: true });
  assert.ok(significance({ impact, surprise: missFloor(ratingOfRank('20k')), repeats: 0, event: false }) >= WEIGHTS.threshold);
});

test('judge: an ignored atari on three stones is named right away for a beginner, not for a stronger player', async () => {
  const { createJudge } = await import('../public/goban/js/tutor/judge.js');
  const { analyse } = await import('../public/goban/js/ai.js');
  const moves = ['D5', 'G7', 'D4', 'C5', 'D3', 'C4', 'G3', 'C3', 'H5', 'E5', 'H4', 'E4', 'H6', 'E3', 'J9', 'D6', 'A9'];
  const last = async (rank) => {
    // Note: with 6.5 komi Black is losing before the atari already, so ignoring it costs too little win rate for a comment.
    const game = new Game(9, 0.5);
    // Note: no time limit, so a slow machine reads the same.
    const look = () => analyse(game, { seed: 99, timeMs: 1e9 });
    const plies = { 0: look() };
    const judge = createJudge({ rating: () => ratingOfRank(rank) });
    let said = null;
    for (const [i, m] of moves.entries()) {
      const color = game.toPlay;
      assert.ok(game.play(parseCoord(m, 9)).ok, m);
      plies[i + 1] = look();
      said = await judge.choose({ game, moveNo: i + 1, human: BLACK, color, analysis: async (k) => plies[k] ?? null });
    }
    return said;
  };
  const beginner = await last('20k');
  assert.equal(beginner?.tone, 'miss');
  assert.equal(beginner.conceptId, 'atari');
  assert.deepEqual(beginner.points.map((p) => coord(p, 9)).sort(), ['D3', 'D4', 'D5']);
  assert.equal(await last('12k'), null);
});

// Note: This remark was only ever tested with the removed fact engine's analysis; with the search's analysis the judge stays silent here.
test('judge: a group that dies because the player played elsewhere is told so, without naming the saving move', { todo: 'needs a status reading the search analysis does not give' }, async () => {
  const { createJudge } = await import('../public/goban/js/tutor/judge.js');
  const { analyse } = await import('../public/goban/js/ai.js');
  // Note: a straight three in the corner, where whoever plays B1 first decides the group.
  const build = ['A2', 'A3', 'B2', 'B3', 'C2', 'C3', 'D2', 'D3', 'D1', 'E2', 'H8', 'E1'];
  const last = async (moves) => {
    const game = new Game(9, 6.5);
    const plies = { 0: analyse(game, { seed: 99, timeMs: 1e9 }) };
    const judge = createJudge({ rating: () => ratingOfRank('20k') });
    let said = null;
    for (const [i, m] of moves.entries()) {
      const color = game.toPlay;
      assert.ok(game.play(parseCoord(m, 9)).ok, m);
      plies[i + 1] = analyse(game, { seed: 99, timeMs: 1e9 });
      // Note: a judge that followed the game names the vital point one move earlier and stays silent here.
      if (i === moves.length - 1) said = await judge.choose({ game, moveNo: i + 1, human: BLACK, color, analysis: async (k) => plies[k] ?? null });
    }
    return said;
  };
  const away = await last([...build, 'J8', 'B1']);
  assert.equal(away?.text, FRAMES.leftAlone);
  assert.ok(!/B1/.test(away.text));
});
