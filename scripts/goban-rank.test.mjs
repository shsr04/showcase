import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rankOf, formatRank, ratingOfRank, rankProgress, halfKomi, handicapFor, compensationRanks,
  handicapPoints, matchSetup, describeSetup,
} from '../public/goban/js/rank.js';
import { Game, BLACK, WHITE, EMPTY, parseCoord, coord } from '../public/goban/js/rules.js';

const pts = (size, list) => list.map((c) => parseCoord(c, size));
const names = (size, idx) => idx.map((i) => coord(i, size));

test('rank <-> rating: anchors of the EGF-like scale', () => {
  assert.equal(formatRank(2100), '1d');
  assert.equal(formatRank(2000), '1k');
  assert.equal(formatRank(100), '20k');
  assert.equal(formatRank(-900), '30k');
  assert.equal(formatRank(2900), '9d');
  assert.equal(ratingOfRank('1d'), 2100);
  assert.equal(ratingOfRank('1k'), 2000);
  assert.equal(ratingOfRank('20k'), 100);
  assert.equal(ratingOfRank('30 kyu'), -900);
  assert.equal(ratingOfRank('9 dan'), 2900);
  assert.equal(ratingOfRank('31k'), null);
  assert.equal(ratingOfRank('10d'), null);
  assert.equal(ratingOfRank('0k'), null);
  assert.equal(ratingOfRank('pro'), null);
  for (let k = 1; k <= 30; k++) assert.equal(formatRank(ratingOfRank(`${k}k`)), `${k}k`);
  for (let d = 1; d <= 9; d++) assert.equal(formatRank(ratingOfRank(`${d}d`)), `${d}d`);
});

test('rank: nearest rank, clamped at 30k and 9d', () => {
  assert.equal(formatRank(149), '20k');
  assert.equal(formatRank(150), '19k');
  assert.equal(formatRank(51), '20k');
  assert.equal(formatRank(49), '21k');
  assert.equal(formatRank(2049), '1k');
  assert.equal(formatRank(2051), '1d');
  assert.equal(formatRank(-5000), '30k');
  assert.equal(formatRank(9999), '9d');
  assert.deepEqual(rankOf(2300), { kind: 'dan', n: 3 });
  assert.deepEqual(rankOf(800), { kind: 'kyu', n: 13 });
});

test('rank progress: position inside the rank band', () => {
  assert.equal(rankProgress(100), 0.5);
  assert.equal(rankProgress(50), 0);
  assert.ok(Math.abs(rankProgress(149) - 0.99) < 1e-9);
  assert.equal(rankProgress(-900), 0.5);
  assert.equal(rankProgress(-2000), 0);
  assert.equal(rankProgress(5000), 1);
});

test('komi always ends in .5', () => {
  assert.equal(halfKomi(6.5), 6.5);
  assert.equal(halfKomi(4), 4.5);
  assert.equal(halfKomi(3.75), 3.5);
  assert.equal(halfKomi(-0.5), -0.5);
  assert.equal(halfKomi(-1), -0.5);
  for (const size of [9, 13, 19]) {
    for (let d = 0; d <= 40; d++) {
      const { komi } = handicapFor(size, d);
      assert.equal(Math.abs(komi % 1), 0.5, `${size} d=${d} komi=${komi}`);
      assert.ok(komi >= -20.5 && komi <= 6.5);
    }
  }
});

test('handicap stone count per board size', () => {
  const stones = (size, d) => handicapFor(size, d).stones;
  // Note: 19x19 one stone per rank, max 9.
  assert.deepEqual([0, 1, 2, 5, 9, 10, 20].map((d) => stones(19, d)), [0, 1, 2, 5, 9, 9, 9]);
  // Note: 13x13 one stone per 1.5 ranks, max 9.
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 13, 14, 30].map((d) => stones(13, d)), [0, 0, 1, 2, 2, 3, 4, 8, 9, 9]);
  // Note: 9x9 one stone per 3 ranks, max 5.
  assert.deepEqual([0, 2, 3, 5, 6, 9, 15, 30].map((d) => stones(9, d)), [0, 0, 1, 1, 2, 3, 5, 5]);
  // Note: One nominal stone places nothing (no komi instead).
  assert.equal(handicapFor(19, 1).placed, 0);
  assert.equal(handicapFor(19, 2).placed, 2);
  assert.equal(handicapFor(9, 4).placed, 0);
});

test('komi for the leftover gap', () => {
  assert.deepEqual(handicapFor(19, 0), { stones: 0, placed: 0, komi: 6.5, compensation: 0 });
  assert.equal(handicapFor(19, 1).komi, 0.5);
  assert.equal(handicapFor(19, 4).komi, 0.5);
  // Note: 9 stones cover 9 ranks; 3 more ranks cost 21 points, clamped to -20.5.
  assert.equal(handicapFor(19, 12).komi, -20.5);
  assert.equal(handicapFor(19, 11).komi, -13.5);
  // Note: 13x13 d=4: 2 stones (3 ranks) + 1 rank * 4 points.
  assert.equal(handicapFor(13, 4).komi, -3.5);
  assert.equal(handicapFor(13, 1).komi, 2.5);
  // Note: 9x9 d=2: no stones, 2 ranks * 2.5 points off 6.5.
  assert.equal(handicapFor(9, 2).komi, 1.5);
  assert.equal(handicapFor(9, 7).komi, -1.5);
  assert.equal(handicapFor(9, 30).komi, -20.5);
  // Note: Black's advantage grows with the gap on every board.
  for (const size of [9, 13, 19]) {
    let prev = -1;
    for (let d = 0; d <= 12; d++) {
      const c = handicapFor(size, d).compensation;
      assert.ok(c >= prev, `${size} d=${d}`);
      prev = c;
    }
  }
});

test('compensation equals the gap until the caps bind', () => {
  for (let d = 0; d <= 12; d++) assert.ok(Math.abs(handicapFor(19, d).compensation - d) <= 0.1, `19 d=${d}`);
  for (let d = 0; d <= 10; d++) assert.ok(Math.abs(handicapFor(9, d).compensation - d) <= 0.21, `9 d=${d}`);
  assert.equal(compensationRanks(19, 0, 6.5), 0);
  assert.equal(compensationRanks(19, 3, 0.5), 3);
});

test('hoshi placement: 19x19 Japanese fixed pattern', () => {
  const H = (n) => names(19, handicapPoints(19, n)).sort();
  const s = (list) => list.slice().sort();
  assert.deepEqual(handicapPoints(19, 0), []);
  assert.deepEqual(handicapPoints(19, 1), []);
  assert.deepEqual(names(19, handicapPoints(19, 2)), ['Q16', 'D4']);
  assert.deepEqual(names(19, handicapPoints(19, 3)), ['Q16', 'D4', 'Q4']);
  assert.deepEqual(H(4), s(['Q16', 'D4', 'Q4', 'D16']));
  assert.deepEqual(H(5), s(['Q16', 'D4', 'Q4', 'D16', 'K10']));
  assert.deepEqual(H(6), s(['Q16', 'D4', 'Q4', 'D16', 'D10', 'Q10']));
  assert.deepEqual(H(7), s(['Q16', 'D4', 'Q4', 'D16', 'D10', 'Q10', 'K10']));
  assert.deepEqual(H(8), s(['Q16', 'D4', 'Q4', 'D16', 'D10', 'Q10', 'K16', 'K4']));
  assert.deepEqual(H(9), s(['Q16', 'D4', 'Q4', 'D16', 'D10', 'Q10', 'K16', 'K4', 'K10']));
  assert.equal(handicapPoints(19, 12).length, 9);
});

test('hoshi placement: 13x13 same pattern, 9x9 3-3 points and tengen', () => {
  assert.deepEqual(names(13, handicapPoints(13, 2)), ['K10', 'D4']);
  assert.deepEqual(names(13, handicapPoints(13, 9)).sort(), ['K10', 'D4', 'K4', 'D10', 'D7', 'K7', 'G10', 'G4', 'G7'].sort());
  assert.deepEqual(names(13, handicapPoints(13, 5)).sort(), ['K10', 'D4', 'K4', 'D10', 'G7'].sort());
  assert.deepEqual(names(9, handicapPoints(9, 2)), ['G7', 'C3']);
  assert.deepEqual(names(9, handicapPoints(9, 3)), ['G7', 'C3', 'G3']);
  assert.deepEqual(names(9, handicapPoints(9, 4)).sort(), ['G7', 'C3', 'G3', 'C7'].sort());
  assert.deepEqual(names(9, handicapPoints(9, 5)).sort(), ['G7', 'C3', 'G3', 'C7', 'E5'].sort());
  assert.equal(handicapPoints(9, 9).length, 5);
  for (const size of [9, 13, 19]) {
    for (let n = 2; n <= 9; n++) assert.equal(new Set(handicapPoints(size, n)).size, handicapPoints(size, n).length);
  }
});

test('handicap game: stones on the board, White moves first, JSON keeps them', () => {
  const g = new Game(19, 0.5);
  const hp = pts(19, ['Q16', 'D4', 'Q4']);
  assert.ok(g.placeHandicap(hp));
  assert.equal(g.toPlay, WHITE);
  for (const p of hp) assert.equal(g.board[p], BLACK);
  assert.equal(g.moves.length, 0);
  assert.equal(g.placeHandicap(hp), false, 'only once');
  assert.ok(g.play(parseCoord('C17', 19)).ok);
  assert.equal(g.moves[0].color, WHITE);
  assert.equal(g.toPlay, BLACK);
  const j = g.toJSON();
  assert.deepEqual(j.handicap, hp);
  const r = Game.fromJSON(j);
  assert.deepEqual(r.handicap, hp);
  assert.deepEqual(Array.from(r.board), Array.from(g.board));
  // Note: Replay from moves alone puts the stones back first.
  const { board, ...noBoard } = j;
  const rp = Game.fromJSON(noBoard);
  assert.deepEqual(Array.from(rp.board), Array.from(g.board));
  assert.equal(rp.toPlay, BLACK);
  // Note: Old snapshots without a handicap field load as even games.
  const { handicap, ...old } = new Game(9).toJSON();
  assert.deepEqual(Game.fromJSON(old).handicap, []);
  // Note: Fewer than 2 points places nothing and Black keeps the first move.
  const e = new Game(9);
  assert.ok(e.placeHandicap([]));
  assert.equal(e.toPlay, BLACK);
  assert.ok(e.board.every((v) => v === EMPTY));
  // Note: Placement after the first move is refused.
  const late = new Game(9);
  late.play(0);
  assert.equal(late.placeHandicap(pts(9, ['C3', 'G7'])), false);
});

test('match setup: Auto gives Black to the weaker side, Even follows the colour setting', () => {
  const a = matchSetup({ size: 19, player: -900, cpu: -400, mode: 'auto', color: 'white' });
  assert.equal(a.humanBlack, true);
  assert.equal(a.stones, 5);
  assert.equal(a.placed, 5);
  assert.equal(a.komi, 0.5);
  assert.equal(describeSetup(a), 'You take Black with 5 stones, komi 0.5');
  const b = matchSetup({ size: 19, player: 0, cpu: -300, mode: 'auto', color: 'black' });
  assert.equal(b.humanBlack, false);
  assert.equal(describeSetup(b), 'You take White, the CPU has 3 stones, komi 0.5');
  const e = matchSetup({ size: 9, player: -900, cpu: 600, mode: 'even', color: 'white' });
  assert.deepEqual([e.humanBlack, e.stones, e.komi, e.compensation], [false, 0, 6.5, 0]);
  assert.equal(describeSetup(e), 'You take White, komi 6.5');
  const n = matchSetup({ size: 9, player: 0, cpu: 0, mode: 'auto', random: () => 0.9 });
  assert.deepEqual([n.humanBlack, n.stones, n.komi, n.nigiri], [false, 0, 6.5, true]);
  // Note: 9x9, 4 ranks: 1 nominal stone (no stones), komi 0.5 - 2.5 = -2 -> -1.5.
  const s9 = matchSetup({ size: 9, player: -900, cpu: -500, mode: 'auto' });
  assert.deepEqual([s9.stones, s9.placed, s9.komi], [1, 0, -1.5]);
  assert.equal(describeSetup(s9), 'You take Black, komi -1.5');
});
