import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLACK, EMPTY, PASS, WHITE, Game, coord, createScratch, isLegalOnBoard, opponent, parseCoord, playOnBoard,
} from '../public/goban/js/rules.js';
import { scoreJapanese, toggleDead } from '../public/goban/js/scoring.js';

/** Builds a game from rows ('X' black, 'O' white, '.' empty); rows[0] is the top edge. */
function fromRows(rows, toPlay = BLACK, komi = 6.5) {
  const size = rows.length;
  const g = new Game(size, komi);
  rows.forEach((row, y) => {
    const cells = row.replace(/\s+/g, '');
    assert.equal(cells.length, size, `row ${y} width`);
    [...cells].forEach((c, x) => {
      g.board[y * size + x] = c === 'X' ? BLACK : c === 'O' ? WHITE : EMPTY;
    });
  });
  g.toPlay = toPlay;
  return g;
}

/** Pads a partial top-left diagram to a 9x9 board. */
const pad9 = (rows) => Array.from({ length: 9 }, (_, y) => (rows[y] || '').replace(/\s+/g, '').padEnd(9, '.'));

const at = (x, y, size = 9) => y * size + x;

test('opponent and constants', () => {
  assert.equal(opponent(BLACK), WHITE);
  assert.equal(opponent(WHITE), BLACK);
  const g = new Game();
  assert.equal(g.size, 9);
  assert.equal(g.komi, 6.5);
  assert.equal(g.toPlay, BLACK);
  assert.equal(g.ko, -1);
});

test('coord and parseCoord skip the I column', () => {
  assert.equal(coord(at(0, 8), 9), 'A1');
  assert.equal(coord(at(8, 0), 9), 'J9');
  assert.equal(coord(at(7, 0), 9), 'H9');
  assert.equal(coord(at(3, 15, 19), 19), 'D4');
  assert.equal(coord(at(18, 0, 19), 19), 'T19');
  assert.equal(coord(PASS, 9), 'pass');
  assert.equal(parseCoord('J9', 9), at(8, 0));
  assert.equal(parseCoord('d4', 19), at(3, 15, 19));
  assert.equal(parseCoord('pass', 9), PASS);
  assert.equal(parseCoord('I5', 9), null);
  assert.equal(parseCoord('K1', 9), null);
  assert.equal(parseCoord('A10', 9), null);
  assert.equal(parseCoord('A0', 9), null);
  assert.equal(parseCoord('zz', 9), null);
  for (const size of [9, 13, 19]) {
    for (let i = 0; i < size * size; i++) assert.equal(parseCoord(coord(i, size), size), i);
  }
});

test('single stone capture in the middle', () => {
  const g = fromRows(pad9(['', '..X', '.XO', '..X']));
  const r = g.play(at(3, 2));
  assert.ok(r.ok);
  assert.deepEqual(r.captured, [at(2, 2)]);
  assert.equal(g.board[at(2, 2)], EMPTY);
  assert.equal(g.captures[BLACK], 1);
  assert.equal(g.toPlay, WHITE);
});

test('corner and edge captures', () => {
  const corner = fromRows(pad9(['OX']));
  assert.deepEqual(corner.play(at(0, 1)).captured, [at(0, 0)]);
  const edge = fromRows(pad9(['...XOX']));
  assert.deepEqual(edge.play(at(4, 1)).captured, [at(4, 0)]);
  const far = fromRows(Array.from({ length: 9 }, (_, y) => (y === 8 ? '.......XO' : '.........')));
  assert.deepEqual(far.play(at(8, 7)).captured, [at(8, 8)], 'bottom-right corner (J1)');
  assert.equal(far.legalReason(at(8, 7)), 'occupied');
  assert.equal(far.play(at(7, 8)).reason, 'occupied');
});

test('multi-stone and multi-group capture', () => {
  const real = fromRows(pad9(['.OOX', 'XXX']));
  const r = real.play(at(0, 0));
  assert.ok(r.ok);
  assert.deepEqual(r.captured.sort((a, b) => a - b), [at(1, 0), at(2, 0)]);
  assert.equal(real.captures[BLACK], 2);
  const two = fromRows(pad9(['O.OX', 'X.X']));
  const r2 = two.play(at(1, 0));
  assert.ok(r2.ok);
  assert.deepEqual(r2.captured.sort((a, b) => a - b), [at(0, 0), at(2, 0)]);
  assert.equal(two.ko, -1, 'capturing two stones never makes ko');
});

test('suicide is illegal, single stone and chain', () => {
  const g = fromRows(pad9(['.O', 'O']));
  assert.equal(g.legalReason(at(0, 0)), 'suicide');
  const r = g.play(at(0, 0));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'suicide');
  assert.equal(g.board[at(0, 0)], EMPTY);
  assert.equal(g.toPlay, BLACK);
  assert.equal(g.moves.length, 0);
  const chain = fromRows(pad9(['X.XO', 'OOOX', 'XX']));
  // Note: Black filling B9 joins two stones that would have no liberties left.
  assert.equal(chain.legalReason(at(1, 0)), 'suicide');
  // Note: White may play there because it captures both black stones.
  chain.toPlay = WHITE;
  assert.equal(chain.legalReason(at(1, 0)), null, 'white at B9 captures the two black stones');
});

test('capture that looks like suicide is legal', () => {
  const g = fromRows(pad9(['.OX', 'OX']));
  assert.equal(g.legalReason(at(0, 0)), null);
  const r = g.play(at(0, 0));
  assert.ok(r.ok);
  assert.deepEqual(r.captured, [at(1, 0)]);
  assert.equal(g.board[at(0, 0)], BLACK);
});

test('ko: immediate retake forbidden, allowed after an intervening move', () => {
  const g = fromRows(pad9(['.XO', 'XO.O', '.XO']));
  const take = g.play(at(2, 1));
  assert.ok(take.ok);
  assert.deepEqual(take.captured, [at(1, 1)]);
  assert.equal(g.ko, at(1, 1));
  assert.equal(g.legalReason(at(1, 1)), 'ko');
  assert.equal(g.play(at(1, 1)).reason, 'ko');
  assert.ok(g.play(at(8, 8)).ok, 'white ko threat');
  assert.equal(g.ko, -1);
  assert.ok(g.play(at(8, 7)).ok, 'black answers');
  const retake = g.play(at(1, 1));
  assert.ok(retake.ok, 'white retakes after intervening moves');
  assert.deepEqual(retake.captured, [at(2, 1)]);
  assert.equal(g.ko, at(2, 1));
  assert.equal(g.legalReason(at(2, 1)), 'ko');
});

test('ko is cleared by a pass', () => {
  const g = fromRows(pad9(['.XO', 'XO.O', '.XO']));
  g.play(at(2, 1));
  g.pass();
  g.pass();
  assert.equal(g.over, true);
  g.resume();
  assert.equal(g.over, false);
  assert.equal(g.toPlay, WHITE);
  assert.equal(g.legalReason(at(1, 1)), null);
});

test('snapback is not ko', () => {
  const g = fromRows(pad9(['..OX', 'OOOX', 'XXXX']));
  assert.ok(g.play(at(1, 0)).ok, 'black throws in');
  const cap = g.play(at(0, 0));
  assert.ok(cap.ok, 'white captures the throw-in');
  assert.deepEqual(cap.captured, [at(1, 0)]);
  assert.equal(g.ko, -1, 'capturing chain is not a lone stone');
  const snap = g.play(at(1, 0));
  assert.ok(snap.ok, 'black snaps back');
  assert.equal(snap.captured.length, 5);
  assert.equal(g.captures[BLACK], 5);
  assert.equal(g.captures[WHITE], 1);
});

test('passes end the game; a move resets the pass count', () => {
  const g = new Game(9);
  g.pass();
  assert.equal(g.consecutivePasses, 1);
  assert.equal(g.toPlay, WHITE);
  g.play(at(4, 4));
  assert.equal(g.consecutivePasses, 0);
  g.pass();
  assert.equal(g.over, false);
  g.play(PASS);
  assert.equal(g.over, true);
  assert.equal(g.legalReason(at(0, 0)), 'over');
  assert.equal(g.play(at(0, 0)).reason, 'over');
  assert.equal(g.pass().ok, false);
  assert.equal(g.moves.length, 4);
  assert.equal(g.lastMove.idx, PASS);
});

test('neighbors and group', () => {
  const g = fromRows(pad9(['XX', 'X.O']));
  assert.deepEqual(g.neighbors(at(0, 0)).sort((a, b) => a - b), [at(1, 0), at(0, 1)]);
  assert.equal(g.neighbors(at(4, 4)).length, 4);
  const { stones, liberties } = g.group(at(0, 0));
  assert.equal(stones.length, 3);
  assert.deepEqual(liberties.sort((a, b) => a - b), [at(2, 0), at(1, 1), at(0, 2)].sort((a, b) => a - b));
  assert.deepEqual(g.group(at(5, 5)), { stones: [], liberties: [] });
});

test('toJSON / fromJSON / clone round trip', () => {
  const g = new Game(13, 7);
  for (const c of ['D4', 'L11', 'C3', 'D3']) assert.ok(g.play(parseCoord(c, 13)).ok);
  g.pass();
  const json = JSON.parse(JSON.stringify(g));
  const h = Game.fromJSON(json);
  assert.deepEqual(h.toJSON(), g.toJSON());
  assert.equal(h.size, 13);
  assert.equal(h.komi, 7);
  assert.ok(h.board instanceof Uint8Array);
  assert.equal(h.consecutivePasses, 1);
  const replay = Game.fromJSON({ size: 13, komi: 7, moves: json.moves });
  assert.deepEqual(Array.from(replay.board), Array.from(g.board));
  assert.equal(replay.toPlay, g.toPlay);
  const c = g.clone();
  c.play(parseCoord('G7', 13));
  assert.notDeepEqual(Array.from(c.board), Array.from(g.board), 'clone is independent');
  assert.equal(Object.keys(g.toJSON()).includes('scratch'), false);
});

test('ko survives a JSON round trip', () => {
  const g = fromRows(pad9(['.XO', 'XO.O', '.XO']));
  g.play(at(2, 1));
  const h = Game.fromJSON(JSON.parse(JSON.stringify(g)));
  assert.equal(h.legalReason(at(1, 1)), 'ko');
});

test('low-level helpers match Game on random games', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (const size of [9, 13]) {
    const g = new Game(size);
    const s = createScratch(size);
    const board = new Uint8Array(size * size);
    let ko = -1;
    let color = BLACK;
    for (let move = 0; move < 400 && !g.over; move++) {
      const legal = [];
      for (let i = 0; i < size * size; i++) {
        const a = g.isLegal(i);
        assert.equal(isLegalOnBoard(board, s, i, color, ko), a, `legality at ${i}`);
        if (a) legal.push(i);
      }
      if (!legal.length) {
        g.pass();
        ko = -1;
        color = 3 - color;
        continue;
      }
      const idx = legal[Math.floor(rnd() * legal.length)];
      const r = g.play(idx);
      const n = playOnBoard(board, s, idx, color, ko);
      assert.equal(n, r.captured.length);
      ko = s.ko;
      assert.equal(ko, g.ko);
      color = 3 - color;
      assert.deepEqual(board, g.board);
    }
  }
});

test('playOnBoard leaves the board untouched on illegal moves', () => {
  const g = fromRows(pad9(['.O', 'O']));
  const s = createScratch(9);
  const before = g.board.slice();
  assert.equal(playOnBoard(g.board, s, at(0, 0), BLACK, -1), -1);
  assert.equal(playOnBoard(g.board, s, at(1, 0), BLACK, -1), -1);
  assert.equal(playOnBoard(g.board, s, at(5, 5), BLACK, at(5, 5)), -1);
  assert.deepEqual(g.board, before);
});

// Note: Scoring.

const SPLIT = [
  'O.XO.....',
  '..XO.....',
  '..XO.....',
  '..XO.....',
  '..XO..X..',
  '..XO.....',
  '..XO.....',
  '..XO.....',
  '..XO.....',
];

test('hand-scored 9x9 with dead stones and prisoners', () => {
  const g = fromRows(SPLIT);
  g.captures = { 1: 2, 2: 1 };
  g.pass();
  g.pass();
  let dead = toggleDead(g, new Set(), at(6, 4));
  dead = toggleDead(g, dead, at(0, 0));
  const r = scoreJapanese(g, dead);
  // Note: Black: 18 points on A-B (incl. dead white at A9), prisoners 2 + 1.
  assert.deepEqual(r.black, { territory: 18, prisoners: 3, total: 21 });
  // Note: White: 45 points on E-J (incl. dead black at G5), prisoners 1 + 1, komi 6.5.
  assert.deepEqual(r.white, { territory: 45, prisoners: 2, komi: 6.5, total: 53.5 });
  assert.equal(r.winner, WHITE);
  assert.equal(r.margin, 32.5);
  assert.equal(r.text, 'W+32.5');
  assert.equal(r.owner[at(0, 0)], BLACK);
  assert.equal(r.owner[at(6, 4)], WHITE);
  assert.equal(r.owner[at(2, 0)], 0, 'stones own nothing');
  assert.equal(r.seki.size, 0);
});

test('without the dead stone marked, the white area is neutral', () => {
  const g = fromRows(SPLIT);
  const r = scoreJapanese(g, new Set([at(0, 0)]));
  assert.equal(r.white.territory, 0);
  assert.equal(r.owner[at(8, 8)], 0);
  assert.equal(r.black.territory, 18);
  assert.equal(r.seki.size, 0);
});

test('toggleDead toggles a whole chain and ignores empty points', () => {
  const g = fromRows(pad9(['', '.XX', '..X', '.....O']));
  const d1 = toggleDead(g, new Set(), at(2, 2));
  assert.deepEqual([...d1].sort((a, b) => a - b), [at(1, 1), at(2, 1), at(2, 2)]);
  const d2 = toggleDead(g, d1, at(5, 3));
  assert.equal(d2.size, 4);
  assert.equal(d1.size, 3, 'input set is not mutated');
  const d3 = toggleDead(g, d2, at(1, 1));
  assert.deepEqual([...d3], [at(5, 3)]);
  assert.equal(toggleDead(g, d3, at(0, 0)).size, 1);
});

test('seki: shared liberty is dame, seki eyes are not territory', () => {
  // Note: Black inner group (B9, A8, B8) with eye A9; white inner group with eye E9; shared liberty C9.
  const g = fromRows([
    '.X.O.OX..',
    'XXOOOOX..',
    'OOXXXXX..',
    '.OX......',
    '.OX......',
    '.OX......',
    '.OX......',
    '.OX......',
    '.OX......',
  ]);
  const r = scoreJapanese(g, new Set());
  assert.equal(r.owner[at(0, 0)], 0, 'black seki eye');
  assert.equal(r.owner[at(4, 0)], 0, 'white seki eye');
  assert.equal(r.owner[at(2, 0)], 0, 'shared liberty');
  const sekiStones = [at(1, 0), at(0, 1), at(1, 1), at(3, 0), at(5, 0), at(2, 1), at(3, 1), at(4, 1), at(5, 1)];
  assert.deepEqual([...r.seki].sort((a, b) => a - b), sekiStones.sort((a, b) => a - b));
  assert.equal(r.black.territory, 42);
  assert.equal(r.white.territory, 6);
  assert.equal(r.text, 'B+29.5');
});

test('seki with one eye each and two shared liberties; filling one keeps the count', () => {
  // Note: Black inner chain (eye A9) and white inner chain (eye E9) share C9 and C8.
  const rows = [
    '.X.O.OX..',
    'XX.OOOX..',
    'XXXOOOX..',
    'OOOXXXX..',
    '..OX.....',
    '..OX.....',
    '..OX.....',
    '..OX.....',
    '..OX.....',
  ];
  const g = fromRows(rows);
  const r = scoreJapanese(g, new Set());
  assert.equal(r.owner[at(0, 0)], 0, 'black seki eye');
  assert.equal(r.owner[at(4, 0)], 0, 'white seki eye');
  assert.equal(r.seki.size, 14);
  assert.equal(r.black.territory, 33);
  assert.equal(r.white.territory, 10);
  for (const [color, idx] of [[BLACK, at(2, 0)], [WHITE, at(2, 1)]]) {
    const h = fromRows(rows, color);
    assert.ok(h.play(idx).ok);
    const r2 = scoreJapanese(h, new Set());
    assert.equal(r2.black.territory, 33);
    assert.equal(r2.white.territory, 10);
    assert.equal(r2.seki.size, 15);
  }
});

test('a one-eyed chain the opponent can capture is not seki', () => {
  // Note: White at C9 ataris the black chain (eye A9); after Black C9 instead it is seki.
  const rows = ['.X..O.OX.', 'XXOOOOOX.', 'OOXXXXXX.', ...Array(6).fill('.OX......')];
  const r = scoreJapanese(fromRows(rows), new Set());
  assert.equal(r.seki.size, 0);
  const g = fromRows(rows);
  assert.ok(g.play(at(2, 0)).ok);
  const r2 = scoreJapanese(g, new Set());
  assert.equal(r2.seki.size, 11);
  assert.equal(r2.owner[at(0, 0)], 0);
  assert.equal(r2.owner[at(5, 0)], 0);
});

test('jigo with integer komi', () => {
  const g = fromRows(Array.from({ length: 9 }, () => '....XO...'), BLACK, 9);
  const r = scoreJapanese(g, new Set());
  assert.equal(r.black.territory, 36);
  assert.equal(r.white.territory, 27);
  assert.equal(r.white.total, 36);
  assert.equal(r.winner, 0);
  assert.equal(r.margin, 0);
  assert.equal(r.text, 'Jigo');
});

test('empty board scores nothing', () => {
  const r = scoreJapanese(new Game(9), new Set());
  assert.equal(r.black.territory + r.white.territory, 0);
  assert.equal(r.text, 'W+6.5');
});

test('performance: 19x19 random playouts', () => {
  const s = createScratch(19);
  const n = 361;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const order = new Int32Array(n);
  const t0 = performance.now();
  let moves = 0;
  for (let game = 0; game < 200; game++) {
    const board = new Uint8Array(n);
    let ko = -1;
    let color = BLACK;
    let passes = 0;
    for (let m = 0; m < 700 && passes < 2; m++) {
      for (let i = 0; i < n; i++) order[i] = i;
      let played = false;
      for (let left = n; left > 0; left--) {
        const j = Math.floor(rnd() * left);
        const idx = order[j];
        order[j] = order[left - 1];
        if (board[idx] !== EMPTY) continue;
        if (playOnBoard(board, s, idx, color, ko) >= 0) {
          played = true;
          break;
        }
      }
      ko = played ? s.ko : -1;
      passes = played ? 0 : passes + 1;
      color = 3 - color;
      moves++;
    }
  }
  const ms = performance.now() - t0;
  assert.ok(moves > 10000);
  assert.ok(ms < 20000, `took ${ms.toFixed(0)} ms for ${moves} moves`);
});

test('resume gives the first move to the given colour; replay honours resumed play', () => {
  const g = new Game(9);
  g.play(parseCoord('E5', 9));
  g.pass();
  g.pass();
  assert.equal(g.over, true);
  assert.equal(g.toPlay, WHITE);
  g.resume(BLACK);
  assert.equal(g.over, false);
  assert.equal(g.toPlay, BLACK);
  assert.ok(g.play(parseCoord('D6', 9)).ok);
  assert.ok(g.play(parseCoord('F4', 9)).ok);
  g.pass();
  g.pass();
  const j = g.toJSON();
  delete j.board;
  const r = Game.fromJSON(j);
  assert.deepEqual(Array.from(r.board), Array.from(g.board));
  assert.equal(r.over, true);
  assert.equal(r.moves.length, g.moves.length);
});
