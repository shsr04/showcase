import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ratingOfRank } from '../public/goban/js/rank.js';
import { p } from '../public/goban/js/knowledge/proficiency.js';

test('proficiency: half at learn, 0.95 at master, rising', () => {
  const c = { proficiency: { learn: '22k', master: '14k' } };
  assert.ok(Math.abs(p(c, ratingOfRank('22k')) - 0.5) < 1e-9);
  assert.ok(Math.abs(p(c, ratingOfRank('14k')) - 0.95) < 1e-9);
  assert.ok(p(c, ratingOfRank('30k')) < p(c, ratingOfRank('22k')));
});

import { PASS, Game, parseCoord } from '../public/goban/js/rules.js';
import { fromRows, fromGame, after, chainAt } from '../public/goban/js/knowledge/position.js';
import { compile, matchAt } from '../public/goban/js/knowledge/patterns.js';

const flipRows = (rows) => rows.map((r) => [...r].reverse().join(''));
const transposeRows = (rows) => [...rows[0]].map((_, c) => rows.map((r) => r[c]).join(''));
const swapColors = (rows) => rows.map((r) => r.replace(/X/g, 'x').replace(/O/g, 'X').replace(/x/g, 'O'));
const stamp = (size, rows, ox, oy) => {
  const out = Array.from({ length: size }, () => '.'.repeat(size));
  rows.forEach((r, j) => {
    const line = [...out[oy + j]];
    [...r].forEach((ch, i) => { if ('XO'.includes(ch)) line[ox + i] = ch; });
    out[oy + j] = line.join('');
  });
  return out;
};

test('patterns: all eight orientations and both colours match', () => {
  const pat = ['X..', 'O*.', '...'];
  const cp = compile(pat);
  assert.equal(cp.orientations.length, 8);
  let rows = pat;
  const variants = [];
  for (let t = 0; t < 2; t++) {
    for (let r = 0; r < 4; r++) { variants.push(rows); rows = flipRows(transposeRows(rows)); }
    rows = flipRows(rows);
  }
  for (const v of variants) {
    for (const swap of [false, true]) {
      const shown = swap ? swapColors(v) : v;
      const size = 9;
      const star = shown.findIndex((r) => r.includes('*'));
      const sx = shown[star].indexOf('*');
      const placed = stamp(size, shown.map((r) => r.replace('*', 'X')), 3, 3);
      // Note: The star stone belongs to whoever owns X in the shown rows.
      const pos = fromRows(placed);
      const color = swap ? 2 : 1;
      const own = swap ? 'O' : 'X';
      const fixed = placed.map((r, y) => y === 3 + star ? r.slice(0, 3 + sx) + own + r.slice(4 + sx) : r);
      const got = matchAt(cp, fromRows(fixed), (3 + star) * size + 3 + sx, color);
      assert.ok(got, `no match for ${shown.join('/')}`);
      assert.equal(got.length, 9);
    }
  }
  assert.equal(matchAt(cp, fromRows(stamp(9, ['XXX', 'XXX', 'XXX'], 3, 3)), 4 * 9 + 4, 1), null);
});

test('patterns: empty does not match off the board', () => {
  const cp = compile(['...', '.*.', '...']);
  const a1 = fromRows(stamp(9, ['', ], 0, 0).map((r, y) => y === 8 ? 'X' + r.slice(1) : r));
  assert.equal(matchAt(cp, a1, parseCoord('A1', 9), 1), null);
  const e5 = fromRows(stamp(9, ['', ], 0, 0).map((r, y) => y === 4 ? '....X....' : r));
  assert.equal(matchAt(cp, e5, parseCoord('E5', 9), 1).length, 9);
});

test('patterns: # matches only the edge', () => {
  const cp = compile(['###', '.*.']);
  const top = fromRows(['....X....', ...Array(8).fill('.........')]);
  assert.ok(matchAt(cp, top, 4, 1));
  const low = fromRows(['.........', '....X....', ...Array(7).fill('.........')]);
  assert.equal(matchAt(cp, low, 13, 1), null);
});

test('patterns: ? matches off the board and returns only on-board points', () => {
  const cp = compile(['?O?', '?*?']);
  const pos = fromRows(['XO.......', ...Array(8).fill('.........')]);
  // Note: Rows 'XO' on the top row, star at A9 corner pattern rotated so O is beside X.
  const got = matchAt(cp, pos, 0, 1);
  assert.ok(got);
  assert.deepEqual([...got].sort((a, b) => a - b), [0, 1]);
});

test('patterns: compile needs exactly one star, rectangular rows; symmetry dedups', () => {
  assert.throws(() => compile(['..', '..']));
  assert.throws(() => compile(['**']));
  assert.throws(() => compile(['*.', '.']));
  assert.equal(compile(['*']).orientations.length, 1);
  assert.equal(compile(['.*.', '...']).orientations.length, 4);
  assert.equal(compile(['.*.', '...', '...']).orientations.length, 4);
});

test('position: after returns null for an illegal move and leaves the original unchanged', () => {
  const pos = fromRows(['XO.', 'O..', '...'], 1);
  const snap = Array.from(pos.board);
  assert.equal(after(pos, 0, 1), null);
  assert.equal(after(pos, 2, 1) === null, false);
  assert.deepEqual(Array.from(pos.board), snap);
  const sui = fromRows(['.O.', 'O..', '...'], 1);
  assert.equal(after(sui, 0, 1), null);
  const ok = after(pos, 8, 1);
  assert.notEqual(ok, pos);
  assert.equal(ok.board[8], 1);
  assert.equal(ok.toPlay, 2);
  assert.equal(ok.last, 8);
  assert.equal(pos.board[8], 0);
});

test('position: ko is set after a ko capture and forbids the retake', () => {
  const pos = fromRows(['.XO.', 'X.XO', '.XO.', '....'], 2);
  const a = after(pos, 1 * 4 + 1, 2);
  assert.ok(a);
  assert.equal(a.board[1 * 4 + 2], 0);
  assert.equal(a.ko, 1 * 4 + 2);
  assert.equal(after(a, 1 * 4 + 2, 1), null);
  const p = after(a, PASS, 1);
  assert.equal(p.ko, -1);
  assert.equal(p.last, PASS);
  assert.equal(p.toPlay, 2);
});

test('position: fromRows validates; chainAt and fromGame', () => {
  assert.throws(() => fromRows(['XO', 'O']));
  assert.throws(() => fromRows(['XZ', '..']));
  const pos = fromRows(['XX.', 'O..', '...']);
  assert.equal(chainAt(pos, 8), null);
  const c = chainAt(pos, 0);
  assert.equal(c.color, 1);
  assert.deepEqual([...c.stones].sort(), [0, 1]);
  assert.deepEqual([...c.liberties].sort(), [2, 4]);
  const g = new Game(5, 0);
  g.play(12); g.play(7);
  const fp = fromGame(g);
  assert.equal(fp.size, 5);
  assert.equal(fp.toPlay, 1);
  assert.equal(fp.last, 7);
  assert.equal(fp.board[12], 1);
  g.board[0] = 2;
  assert.equal(fp.board[0], 0);
  g.pass();
  assert.equal(fromGame(g).last, PASS);
});

import { readLadder, readNet, readSnapback, readRace } from '../public/goban/js/knowledge/reading.js';
import { solveCapture } from './goban-solver.mjs';

const LADDER = ['.........', '..X......', '.XO......', '.X.......', '.........',
  '.........', '.........', '.........', '.........'];

test('ladder: works on an open board, fails with a breaker', () => {
  assert.equal(readLadder(fromRows(LADDER), parseCoord('C7', 9)).verdict, 'yes');
  const broken = LADDER.slice();
  broken[6] = '......O..';
  assert.equal(readLadder(fromRows(broken), parseCoord('C7', 9)).verdict, 'no');
});

test('ladder: first move, depth, and the solver confirms the open-board ladder', () => {
  const pos = fromRows(LADDER);
  const r = readLadder(pos, parseCoord('C7', 9));
  assert.equal(r.first, parseCoord('D7', 9));
  assert.ok(r.depth >= 9);
  assert.equal(solveCapture(pos, parseCoord('C7', 9), 1, r.depth), true);
});

test('ladder: chains without exactly two liberties are not ladders', () => {
  const one = fromRows(['.X.', 'XO.', '.X.']);
  assert.deepEqual(readLadder(one, 4), { verdict: 'no', first: -1, depth: 0 });
  const three = fromRows(['...', '.O.', '.X.']);
  assert.equal(readLadder(three, 4).verdict, 'no');
  assert.equal(readLadder(three, 0).verdict, 'no');
});

test('ladder: capturing a chasing stone breaks it', () => {
  // Note: White B5 and C4 leave Black's chasing stone at C5 in atari, so White takes it at D5.
  const rows = LADDER.slice();
  rows[4] = '.O.......';
  rows[5] = '..O......';
  const pos = fromRows(rows);
  const target = parseCoord('C7', 9);
  assert.equal(readLadder(fromRows(LADDER), target).verdict, 'yes');
  assert.notEqual(readLadder(pos, target).verdict, 'yes');
  assert.equal(solveCapture(pos, target, 1, 11), false);
});

test('ladder: a ko on the path is unknown', () => {
  // Note: Black's working atari at D7 takes the lone White stone at D8, which starts a ko.
  const rows = ['...X.....', '..XOX....', '.XO.O....', '.X.OX....', '.........',
    '.........', '.........', '.........', '.........'];
  const r = readLadder(fromRows(rows), parseCoord('C7', 9));
  assert.equal(r.verdict, 'unknown');
  assert.equal(r.first, -1);
  assert.equal(solveCapture(fromRows(rows), parseCoord('C7', 9), 1, 11), false);
});

test('reading: stops at maxNodes', () => {
  assert.equal(readLadder(fromRows(LADDER), parseCoord('C7', 9), { maxNodes: 1 }).verdict, 'unknown');
});

test('reading: a large 19x19 group stops at its node limit', () => {
  // Note: A nine-stone White column with two liberties at its foot, walled in by Black.
  const rows = Array.from({ length: 19 }, () => '.'.repeat(19));
  const set = (x, y, ch) => { rows[y] = rows[y].slice(0, x) + ch + rows[y].slice(x + 1); };
  set(2, 1, 'X');
  for (let y = 2; y <= 10; y++) set(2, y, 'O');
  for (let y = 2; y <= 11; y++) set(1, y, 'X');
  for (let y = 2; y <= 9; y++) set(3, y, 'X');
  const pos = fromRows(rows, 1);
  const big = 5 * 19 + 2;
  assert.equal(chainAt(pos, big).liberties.length, 2);
  assert.deepEqual(readLadder(pos, big, { maxNodes: 10 }), { verdict: 'unknown', first: -1, depth: 0 });
  assert.equal(readNet(pos, big, { maxNodes: 50 }).verdict, 'unknown');
  const start = Date.now();
  assert.notEqual(readLadder(pos, big).verdict, 'unknown');
  readNet(pos, big);
  assert.ok(Date.now() - start < 1000);
  const open = fromRows(Array.from({ length: 19 }, (_, y) => (y === 9 ? '.'.repeat(4) + 'O'.repeat(11) + '.'.repeat(4) : '.'.repeat(19))));
  assert.equal(readLadder(open, 9 * 19 + 9).verdict, 'no');
  assert.equal(readNet(open, 9 * 19 + 9).verdict, 'no');
});

test('net: a move that is not atari catches a three-liberty stone', () => {
  // Note: Black D5 leaves White E5 two liberties, and every escape is caught.
  const rows = ['.........', '.........', 'O........', '..XX.X...', '....O....',
    '....XX...', '.........', '.........', '.........'];
  const pos = fromRows(rows);
  const target = parseCoord('E5', 9);
  assert.equal(readLadder(pos, target).verdict, 'no');
  const r = readNet(pos, target);
  assert.equal(r.verdict, 'yes');
  assert.equal(r.first, parseCoord('D5', 9));
  const net = after(pos, r.first, 1);
  assert.equal(chainAt(net, target).liberties.length, 2);
  assert.equal(solveCapture(pos, target, 1, r.depth), true);
  assert.equal(readNet(fromRows(LADDER), parseCoord('C7', 9), { maxNodes: 20000 }).verdict === 'yes',
    solveCapture(fromRows(LADDER), parseCoord('C7', 9), 1, 3) === true);
});

const SNAP = ['.XO..', '.XO..', 'OOO..', '.....', '.....'];

test('snapback: throw-in that recaptures three; plain self-atari is not one', () => {
  // Note: White A5 offers one stone; Black takes at A4 and White retakes three at A5.
  const pos = fromRows(SNAP, 2);
  const r = readSnapback(pos, 0, 2);
  assert.equal(r.verdict, 'yes');
  assert.deepEqual([...r.stones].sort((a, b) => a - b), [1, 5, 6]);
  const taken = after(after(pos, 0, 2), 5, 1);
  assert.equal(solveCapture(taken, 1, 2, 1), true);
  assert.equal(readSnapback(pos, 0, 1).verdict, 'no');
  assert.equal(readSnapback(pos, 5, 2).verdict, 'no');
  assert.equal(readSnapback(pos, 4, 2).verdict, 'no');
  assert.equal(readSnapback(pos, 1, 2).verdict, 'no');
});

const RACE = ['.XO.X..', '.XO.X..', 'OXOOX..', 'OOXXX..', '.......', '.......', '.......'];

test('race: count decides, the side to move wins on equal liberties', () => {
  // Note: Black B7-B5 and White C7-C5 have two outside liberties each and share none.
  const black = parseCoord('B7', 7);
  const white = parseCoord('C7', 7);
  assert.deepEqual(readRace(fromRows(RACE, 1), black, white), { verdict: 'yes', winner: 1 });
  assert.deepEqual(readRace(fromRows(RACE, 2), black, white), { verdict: 'yes', winner: 2 });
  assert.deepEqual(readRace(fromRows(RACE, 2), white, black), { verdict: 'yes', winner: 2 });
  const apart = fromRows(['X......', '.......', '.......', '.......', '.......', '.......', '......O']);
  assert.equal(readRace(apart, 0, 48).verdict, 'no');
  assert.equal(readRace(fromRows(RACE, 1), black, black).verdict, 'no');
  assert.equal(readRace(fromRows(RACE, 1), black, parseCoord('D7', 7)).verdict, 'no');
});

test('race: more liberties win moving second; eyes and shared liberties are unknown', () => {
  const three = RACE.slice();
  three[2] = '.XOOX..';
  assert.deepEqual(readRace(fromRows(three, 2), parseCoord('B7', 7), parseCoord('C7', 7)), { verdict: 'yes', winner: 1 });
  const eye = ['.XXOO.', 'XXXOO.', 'OOOOO.', '......', '......', '......'];
  assert.deepEqual(readRace(fromRows(eye), 1, 3), { verdict: 'unknown', winner: 0 });
  // Note: Black B7-B5 and White D7-D5 have only the three shared liberties C7-C5.
  const seki = ['OX.OX..', 'OX.OX..', 'OX.OX..', '.O.X...', '.......', '.......', '.......'];
  assert.deepEqual(readRace(fromRows(seki), 1, 3), { verdict: 'unknown', winner: 0 });
});

const mulberry32 = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const MOTIFS = [
  ['.X.', 'XO.', 'X..'],
  ['XO..', 'XO..', '.X..'],
  ['.OOO.', 'OXXXO', 'OX..O', 'OXXOO', '.OO..'],
  ['.XX.', 'XOO.', '.X..'],
];

const allLegal = (pos) => {
  for (let i = 0; i < pos.board.length; i++) {
    if (pos.board[i] && chainAt(pos, i).liberties.length === 0) return false;
  }
  return true;
};

function randomPlayPosition(rand, size) {
  let pos = fromRows(Array.from({ length: size }, () => '.'.repeat(size)), 1);
  const moves = 8 + Math.floor(rand() * 22);
  for (let m = 0; m < moves; m++) {
    for (let t = 0; t < 10; t++) {
      const next = after(pos, Math.floor(rand() * size * size), pos.toPlay);
      if (next) { pos = next; break; }
    }
  }
  return { ...pos, ko: -1 };
}

function motifPosition(rand, size) {
  let rows = MOTIFS[Math.floor(rand() * MOTIFS.length)];
  const turns = Math.floor(rand() * 8);
  for (let r = 0; r < turns % 4; r++) rows = flipRows(transposeRows(rows));
  if (turns >= 4) rows = flipRows(rows);
  if (rand() < 0.5) rows = swapColors(rows);
  const ox = Math.floor(rand() * (size - rows[0].length + 1));
  const oy = Math.floor(rand() * (size - rows.length + 1));
  const out = stamp(size, rows, ox, oy);
  const extra = Math.floor(rand() * 7);
  for (let e = 0; e < extra; e++) {
    const i = Math.floor(rand() * size * size);
    const x = i % size, y = (i - x) / size;
    if (out[y][x] !== '.') continue;
    out[y] = out[y].slice(0, x) + (rand() < 0.5 ? 'X' : 'O') + out[y].slice(x + 1);
  }
  const pos = fromRows(out, 1);
  return allLegal(pos) ? pos : null;
}

test('reading agrees with the solver', () => {
  const rand = mulberry32(20261217);
  const size = 7;
  const checked = { ladder: 0, net: 0, snapback: 0 };
  const skipped = { ladder: 0, net: 0, snapback: 0 };
  let deepLadders = 0;
  const confirm = (kind, ok, info) => {
    if (ok === null) { skipped[kind]++; return; }
    assert.equal(ok, true, `${kind} yes not confirmed: ${info}`);
    checked[kind]++;
  };
  const draw = (pos) => Array.from({ length: size }, (_, y) =>
    [...pos.board.slice(y * size, y * size + size)].map((v) => '.XO'[v]).join('')).join('/');
  let positions = 0;
  while (positions < 300) {
    const pos = positions % 2 ? randomPlayPosition(rand, size) : motifPosition(rand, size);
    if (!pos) continue;
    positions++;
    const seen = new Set();
    for (let i = 0; i < size * size; i++) {
      if (!pos.board[i] || seen.has(i)) continue;
      const c = chainAt(pos, i);
      c.stones.forEach((s) => seen.add(s));
      const attacker = 3 - c.color;
      const lad = readLadder(pos, i);
      if (lad.verdict === 'yes') {
        if (lad.depth >= 5) deepLadders++;
        confirm('ladder', solveCapture(pos, i, attacker, lad.depth), `${draw(pos)} at ${i}`);
      }
      if (c.liberties.length >= 2 && c.liberties.length <= 3) {
        const net = readNet(pos, i);
        if (net.verdict === 'yes') {
          confirm('net', solveCapture(pos, i, attacker, net.depth), `${draw(pos)} at ${i}`);
        }
      }
    }
    for (let i = 0; i < size * size; i++) {
      if (pos.board[i]) continue;
      for (const color of [1, 2]) {
        const snap = readSnapback(pos, i, color);
        if (snap.verdict !== 'yes') continue;
        const mine = after(pos, i, color);
        const lib = chainAt(mine, i).liberties[0];
        const taken = after(mine, lib, 3 - color);
        confirm('snapback', solveCapture(taken, lib, color, 1), `${draw(pos)} at ${i}`);
      }
    }
  }
  const total = checked.ladder + checked.net + checked.snapback;
  console.log(`solver checks: ${JSON.stringify(checked)}, skipped: ${JSON.stringify(skipped)}, ladders of 5+ plies: ${deepLadders}`);
  assert.ok(total >= 50, `only ${total} reader verdicts checked`);
  assert.ok(checked.ladder > 0 && checked.net > 0 && checked.snapback > 0);
});

import { eyesOf, groupStatus, eyeShape } from '../public/goban/js/knowledge/status.js';

const E9 = '.........';
const at9 = (x, y) => y * 9 + x;

// Note: '#' marks eye points; the helper walls them in with black, then walls the black in with white.
const ringed = (size, shape, ox, oy) => {
  const eye = new Set();
  shape.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') eye.add((oy + j) * size + ox + i); }));
  const around = (set) => {
    const out = new Set();
    for (const p of set) {
      const x = p % size;
      const y = (p - x) / size;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const q = ny * size + nx;
          if (!set.has(q)) out.add(q);
        }
      }
    }
    return out;
  };
  const black = around(eye);
  const white = around(new Set([...eye, ...black]));
  const rows = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => {
    const p = y * size + x;
    return black.has(p) ? 'X' : white.has(p) ? 'O' : '.';
  }).join(''));
  const pos = fromRows(rows);
  const b = [...black][0];
  const c = chainAt(pos, b);
  assert.equal(c.stones.length, black.size, 'black wall is one chain');
  assert.ok(c.liberties.every((l) => eye.has(l)), 'black has no liberty outside the eye');
  return { pos, black: b, white: [...white][0], eye: [...eye] };
};

test('status: two separate real eyes are alive', () => {
  const pos = fromRows([E9, '.OOOOOOO.', '.OXXXXXO.', '.OX.X.XO.', '.OXXXXXO.', '.OOOOOOO.', E9, E9, E9]);
  assert.deepEqual(eyesOf(pos, at9(2, 2)), { real: [[at9(3, 3)], [at9(5, 3)]], false: [], unsure: [] });
  assert.equal(groupStatus(pos, at9(2, 2)), 'alive');
});

test('status: one real and one false eye on the edge, surrounded, is not alive', () => {
  const pos = fromRows([E9, E9, E9, E9, E9, E9, 'OOOOOOO..', 'OXXXXOO..', 'OX.X.XO..']);
  const eyes = eyesOf(pos, at9(1, 7));
  assert.deepEqual(eyes.real, [[at9(2, 8)]]);
  assert.deepEqual(eyes.false, [[at9(4, 8)]]);
  assert.notEqual(groupStatus(pos, at9(1, 7)), 'alive');
  assert.equal(groupStatus(pos, at9(1, 7)), 'unknown');
});

test('status: corner eye is real with its diagonal held, false without it', () => {
  const real = fromRows([E9, E9, E9, E9, E9, E9, 'OOO......', 'XXO......', '.XO......']);
  assert.deepEqual(eyesOf(real, at9(0, 7)).real, [[at9(0, 8)]]);
  assert.equal(groupStatus(real, at9(0, 7)), 'dead');
  const fake = fromRows([E9, E9, E9, E9, E9, E9, 'OOO......', 'XOO......', '.XO......']);
  assert.deepEqual(eyesOf(fake, at9(0, 7)), { real: [], false: [[at9(0, 8)]], unsure: [] });
  assert.equal(groupStatus(fake, at9(0, 7)), 'unknown', 'two chains: the table does not apply');
});

test('status: middle eye: two enemy diagonals make it false, one does not, empty ones leave it unsure', () => {
  const two = fromRows([E9, E9, E9, '...OXX...', '...X.X...', '...XXO...', E9, E9, E9]);
  assert.deepEqual(eyesOf(two, at9(4, 3)).false, [[at9(4, 4)]]);
  const one = fromRows([E9, E9, E9, '...OXX...', '...X.X...', '...XXX...', E9, E9, E9]);
  assert.deepEqual(eyesOf(one, at9(4, 3)).real, [[at9(4, 4)]]);
  const open = fromRows([E9, E9, E9, '....X....', '...X.X...', '....X....', E9, '.......O.', E9]);
  const eyes = eyesOf(open, at9(4, 3));
  assert.deepEqual(eyes, { real: [], false: [], unsure: [[at9(4, 4)]] });
  assert.deepEqual(eyesOf(open, at9(3, 4)), eyes, 'all four stones share the eye, so they form one group');
  assert.equal(groupStatus(open, at9(4, 3)), 'unknown');
});

test('status: middle eye spaces: straight three, straight four, square four, bulky five', () => {
  const three = fromRows([E9, E9, '.OOOOOOO.', '.OXXXXXO.', '.OX...XO.', '.OXXXXXO.', '.OOOOOOO.', E9, E9]);
  assert.equal(groupStatus(three, at9(2, 3)), 'unsettled');
  const four = fromRows([E9, E9, 'OOOOOOOO.', 'OXXXXXXO.', 'OX....XO.', 'OXXXXXXO.', 'OOOOOOOO.', E9, E9]);
  assert.equal(groupStatus(four, at9(1, 3)), 'alive');
  const square = fromRows([E9, E9, '.OOOOOO..', '.OXXXXO..', '.OX..XO..', '.OX..XO..', '.OXXXXO..', '.OOOOOO..', E9]);
  assert.equal(groupStatus(square, at9(2, 3)), 'dead');
  const bulky = fromRows([E9, E9, '.OOOOOO..', '.OXXXXOO.', '.OX..XXO.', '.OX...XO.', '.OXXXXXO.', '.OOOOOOO.', E9]);
  assert.equal(groupStatus(bulky, at9(2, 3)), 'unsettled');
});

test('status: the rest of the eye-shape table in the middle and on the side', () => {
  const cases = [
    [['#'], 'dead'], [['##'], 'dead'], [['##', '#.'], 'unsettled'], [['###', '#..'], 'alive'],
    [['###', '.#.'], 'unsettled'], [['.#.', '###', '.#.'], 'unsettled'], [['.#.', '###', '.##'], 'unsettled'],
    [['###', '###'], 'alive'], [['#####'], 'unknown'], [['####', '#...'], 'unknown'],
  ];
  for (const [shape, want] of cases) {
    const mid = ringed(13, shape, 4, 4);
    assert.equal(groupStatus(mid.pos, mid.black), want, `middle ${shape.join('/')}`);
    const side = ringed(13, shape, 5, 13 - shape.length);
    assert.equal(groupStatus(side.pos, side.black), want, `side ${shape.join('/')}`);
  }
});

test('status: corner shapes the table does not cover are unknown', () => {
  for (const shape of [['#..', '###'], ['###', '###'], ['.#.', '###'], ['##.', '###']]) {
    const c = ringed(13, shape, 0, 13 - shape.length);
    assert.equal(groupStatus(c.pos, c.black), 'unknown', `corner ${shape.join('/')}`);
  }
  const three = ringed(13, ['###'], 0, 12);
  assert.equal(groupStatus(three.pos, three.black), 'unsettled');
  const square = ringed(13, ['##', '##'], 0, 11);
  assert.equal(groupStatus(square.pos, square.black), 'dead');
});

test('status: a weak surrounding wall or an enemy stone inside the eye gives unknown', () => {
  const weak = fromRows(['.XXX.XXX.', 'XOOOOOOOX', 'XOXXXXXOX', 'XOX...XOX', 'XOXXXXXOX', 'XOOOOOOOX', '.XXX.XXX.', E9, E9]);
  assert.equal(groupStatus(weak, at9(2, 2)), 'unknown');
  const inside = fromRows([E9, E9, 'OOOOOOOO.', 'OXXXXXXO.', 'OX.O..XO.', 'OXXXXXXO.', 'OOOOOOOO.', E9, E9]);
  assert.equal(groupStatus(inside, at9(1, 3)), 'unknown');
});

test('status: open group is unknown without ownership; ownership decides only from 0.9 on', () => {
  const pos = fromRows([E9, E9, E9, '...XX....', '...X..O..', E9, E9, E9, E9]);
  const g = at9(3, 3);
  assert.equal(groupStatus(pos, g), 'unknown');
  const fill = (v) => new Float32Array(81).fill(v);
  assert.equal(groupStatus(pos, g, fill(0.95)), 'alive');
  assert.equal(groupStatus(pos, g, fill(-0.95)), 'dead');
  assert.equal(groupStatus(pos, g, fill(0.85)), 'unknown');
  assert.equal(groupStatus(pos, at9(6, 4), fill(-0.95)), 'alive');
  assert.equal(groupStatus(pos, at9(5, 5)), 'unknown', 'empty point');
  const three = fromRows([E9, E9, '.OOOOOOO.', '.OXXXXXO.', '.OX...XO.', '.OXXXXXO.', '.OOOOOOO.', E9, E9]);
  assert.equal(groupStatus(three, at9(2, 3), fill(-1)), 'unsettled', 'the shape wins over ownership');
});

test('status: seki is never dead', () => {
  const E10 = '..........';
  const seki = fromRows(['OX.OOO.XO.', 'OXXXXXXXO.', 'OOOOOOOOO.', E10, E10, E10, E10, E10, E10, E10]);
  const at10 = (x, y) => y * 10 + x;
  assert.equal(groupStatus(seki, at10(1, 0)), 'alive');
  assert.equal(groupStatus(seki, at10(1, 0), new Float32Array(100).fill(-1)), 'alive');
  assert.notEqual(solveCapture(seki, at10(1, 0), 2, 14), true, 'the solver finds no kill');
  assert.notEqual(groupStatus(seki, at10(3, 0)), 'dead');
  assert.notEqual(groupStatus(seki, at10(3, 0), new Float32Array(100).fill(1)), 'dead');
  const oneEyeEach = fromRows(['.X.O.OXO.', 'XXXOOOXO.', 'OOXXXXXO.', '.OOOOOOO.', E9, E9, E9, E9, E9]);
  assert.equal(groupStatus(oneEyeEach, at9(1, 0)), 'alive');
  assert.notEqual(solveCapture(oneEyeEach, at9(1, 0), 2, 12), true, 'the solver finds no kill');
  assert.notEqual(groupStatus(oneEyeEach, at9(3, 0), new Float32Array(81).fill(1)), 'dead');
});

test('status: shared liberties are no seki when a sacrifice leaves a dead shape', () => {
  const probes = [
    [10, ['OX.OO.XO.', 'OXXXXXXO.', 'OOOOOOOO.', E9, E9, E9, E9, E9, E9]],
    [16, ['OX.O.XO..', 'OXOOXXO..', 'OXXXXXO..', 'OOOOOOO..', E9, E9, E9, E9, E9]],
    [8, ['OX.O.XO..', 'OXXXXXO..', 'OOOOOOO..', E9, E9, E9, E9, E9, E9]],
  ];
  for (const [plies, rows] of probes) {
    const pos = fromRows(rows);
    assert.notEqual(groupStatus(pos, at9(1, 0)), 'alive', rows[0]);
    assert.equal(solveCapture(pos, at9(1, 0), 2, plies, 2e6), true, `the solver kills ${rows[0]}`);
  }
});

test('status: a one-point eye inside a single looping chain is real despite enemy diagonals', () => {
  const E13 = '.............';
  const pos = fromRows([E13, E13, '......XXXXXX.', '......X....X.', '......X....X.', '.....XXO...X.',
    '.....X.X...X.', '.....OXXXXXX.', E13, E13, E13, E13, E13]);
  const eyes = eyesOf(pos, 5 * 13 + 6);
  assert.deepEqual(eyes.real, [[6 * 13 + 6]]);
  assert.deepEqual(eyes.false, []);
  assert.notEqual(groupStatus(pos, 5 * 13 + 6), 'alive', 'one eye is not life');
});

test('status: eyeShape names shapes in any orientation and gives the vital point', () => {
  const pts = (size, list) => list.map(([x, y]) => y * size + x);
  assert.deepEqual(eyeShape(pts(9, [[4, 2], [4, 3], [4, 4]]), 9), { name: 'straight-three', status: 'unsettled', vital: at9(4, 3) });
  assert.deepEqual(eyeShape(pts(9, [[5, 5], [5, 6], [4, 6]]), 9), { name: 'bent-three', status: 'unsettled', vital: at9(5, 6) });
  assert.deepEqual(eyeShape(pts(9, [[3, 3], [4, 3], [3, 4], [4, 4], [3, 2]]), 9), { name: 'bulky-five', status: 'unsettled', vital: at9(3, 3) });
  assert.deepEqual(eyeShape(pts(9, [[2, 2], [3, 2], [4, 2], [2, 3], [3, 3], [4, 3]]), 9), { name: 'rectangular-six', status: 'alive', vital: -1 });
  assert.equal(eyeShape(pts(9, [[1, 1], [2, 1]]), 9).name, 'two-point');
  assert.equal(eyeShape(pts(9, [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1]]), 9), null);
  assert.equal(eyeShape(pts(9, [[1, 1], [3, 1]]), 9), null, 'not connected');
});

test('status: a large open group on 19x19 answers quickly', () => {
  const rows = Array.from({ length: 19 }, (_, y) => (y === 9 ? 'X'.repeat(19) : '.'.repeat(19)));
  const pos = fromRows(rows);
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) assert.equal(groupStatus(pos, 9 * 19 + i % 19), 'unknown');
  assert.ok(performance.now() - t0 < 500);
});

// ---- catalogue ----
import { readFileSync } from 'node:fs';
import {
  CATEGORIES, checkConcept, checkDiagram, checkCategory, loadJson, loadCategory,
} from './goban-catalogue-check.mjs';
import { CONCEPTS, conceptById } from '../public/goban/js/knowledge/concepts.js';

const JSON_ENTRIES = loadJson();
const fileEntries = await Promise.all(CATEGORIES.map(async (c) => [c, await loadCategory(c)]));
const problemsText = (list) => list.join('\n');

test('catalogue: ids are unique and match goban-concepts.json', () => {
  const ids = CONCEPTS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
  assert.deepEqual([...ids].sort(), JSON_ENTRIES.map((e) => e.id).sort());
});

test('catalogue: entries are complete', () => {
  const bad = [];
  for (const [cat, entries] of fileEntries) {
    for (const e of entries) bad.push(...checkConcept(e, { category: cat, json: JSON_ENTRIES.find((j) => j.id === e.id) }).filter((m) => m.kind !== 'diagram'));
  }
  assert.deepEqual(bad.map((m) => m.text), []);
});

test('catalogue: diagrams are legal', () => {
  const bad = [];
  for (const [cat, entries] of fileEntries) {
    for (const e of entries) bad.push(...checkConcept(e, { category: cat, json: JSON_ENTRIES.find((j) => j.id === e.id) }).filter((m) => m.kind === 'diagram'));
  }
  assert.deepEqual(bad.map((m) => m.text), []);
});

test('catalogue: detected concepts have examples', () => {
  for (const c of CONCEPTS) {
    if (c.detector === null) continue;
    assert.ok(c.examples.some((x) => x.expect === true), `${c.id}: no positive example`);
    assert.ok(c.examples.some((x) => x.expect === false), `${c.id}: no negative example`);
  }
  const probe = { id: 'probe', detector: { id: 'd', params: {} }, examples: [{ rows: ['.....', '.....', '.....', '.....', '.....'], color: 1, move: 'C3', expect: true }] };
  assert.ok(checkConcept(probe).some((m) => /negative example/.test(m.text)));
});

test('catalogue: every file holds only its own category and matches the JSON', () => {
  for (const [cat, entries] of fileEntries) {
    assert.deepEqual(checkCategory(cat, entries, JSON_ENTRIES, { allowMissing: true }), [], `${cat}`);
    for (const e of entries) assert.equal(e.category, cat, e.id);
  }
});

test('catalogue: both ranks parse and master is stronger than learn', () => {
  for (const e of JSON_ENTRIES) {
    const lo = ratingOfRank(e.learn);
    const hi = ratingOfRank(e.master);
    assert.ok(lo !== null && hi !== null, `${e.id}: unparsable rank`);
    assert.ok(hi > lo, `${e.id}: master ${e.master} is not stronger than learn ${e.learn}`);
  }
});

test('catalogue: checkers name the concept and the reason', () => {
  const rows = ['.....', '.....', '..X..', '.....', '.....'];
  assert.deepEqual(checkDiagram(rows, ['C3']), []);
  assert.ok(checkDiagram(['....', '....'], []).some((m) => /square/.test(m)));
  assert.ok(checkDiagram(['XO...', 'OX...', '.....', '.....', '.....'].map((r, i) => (i === 0 ? 'XO...' : r)), ['F9']).some((m) => /mark F9/.test(m)));
  // Note: a lone black stone ringed by white has no liberty.
  const dead = ['.O...', 'OXO..', '.O...', '.....', '.....'];
  assert.ok(checkDiagram(dead, []).some((m) => /no liberty/.test(m)));
  const e = { id: 'probe', name: '', aliases: [], category: 'tesuji', proficiency: { learn: '5k', master: '9k' }, detector: null, effect: null, text: { bogus: 'x', miss: 'uses {oops}' }, dictionary: { explanation: '', rows: [], marks: [] }, examples: [], sources: [] };
  const msgs = checkConcept(e).map((m) => m.text);
  assert.ok(msgs.every((t) => t.startsWith('probe: ')), problemsText(msgs));
  for (const re of [/master .* stronger/, /text key bogus/, /placeholder \{oops\}/, /name/, /source/, /explanation/]) {
    assert.ok(msgs.some((t) => re.test(t)), `missing ${re}\n${problemsText(msgs)}`);
  }
});

test('catalogue: concepts.js exposes frozen CONCEPTS and a lookup', () => {
  assert.ok(Object.isFrozen(CONCEPTS));
  assert.equal(conceptById('empty-triangle')?.id, 'empty-triangle');
  assert.equal(conceptById('no-such-concept'), undefined);
  const order = CONCEPTS.map((c) => CATEGORIES.indexOf(c.category));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

import { runExamples, smokeDetectors } from './goban-catalogue-check.mjs';
import { DETECTORS, DETECTOR_MODULES, mergeDetectors } from '../public/goban/js/knowledge/detectors.js';

test('detectors: every example in the catalogue holds', () => {
  const bad = [];
  for (const [cat, entries] of fileEntries) {
    bad.push(...smokeDetectors(DETECTOR_MODULES[cat]), ...runExamples(cat, entries, DETECTOR_MODULES[cat]));
  }
  assert.deepEqual(bad, []);
});

test('detectors: every id used exists, and every detector is used', () => {
  const used = new Set();
  for (const c of CONCEPTS) {
    if (c.detector === null) continue;
    assert.equal(typeof DETECTORS[c.detector.id], 'function', `${c.id}: detector ${c.detector.id} does not exist`);
    used.add(c.detector.id);
  }
  assert.deepEqual(Object.keys(DETECTORS).filter((id) => !used.has(id)), [], 'detectors no entry uses');
  assert.throws(() => mergeDetectors({ a: { x: () => [] }, b: { x: () => [] } }), /duplicate detector id x/);
});

import { makeCtx, shapeFact } from '../public/goban/js/knowledge/detectors/util.js';
import libertiesCaptureDetectors from '../public/goban/js/knowledge/detectors/liberties-capture.js';

const RUN_OUT = [
  '.........',
  '.........',
  '.........',
  '....X....',
  '...XOX...',
  '.....X...',
  '.........',
  '.........',
  '.........',
];
const runCtx = (rows) => makeCtx(fromRows(rows, 2), parseCoord('E4', 9), 2);

test('detectors: running out of a working ladder gives the chaser a ladder fact and no extend', () => {
  const ctx = runCtx(RUN_OUT);
  const ladder = libertiesCaptureDetectors.ladder(ctx, {});
  assert.equal(ladder.length, 1);
  assert.equal(ladder[0].color, 1, 'the ladder fact is coloured as the chaser');
  assert.deepEqual([...ladder[0].points].sort((a, b) => a - b), [parseCoord('E5', 9), parseCoord('E4', 9)]);
  assert.ok(ladder[0].moves.length >= 2, 'moves holds the chase');
  assert.ok([parseCoord('D4', 9), parseCoord('E3', 9)].includes(ladder[0].moves[0]), 'moves starts with an atari');
  assert.deepEqual(libertiesCaptureDetectors.extend(ctx, {}), []);
});

test('detectors: running out with a ladder breaker is extend, not ladder', () => {
  const rows = [...RUN_OUT];
  rows[7] = '.O.......';
  const ctx = runCtx(rows);
  assert.deepEqual(libertiesCaptureDetectors.ladder(ctx, {}), []);
  assert.equal(libertiesCaptureDetectors.extend(ctx, {}).length, 1);
});

test('detectors: every reader-based fact carries moves', () => {
  const readerIds = ['ladder', 'net', 'net-better-than-atari', 'ladder-breaker', 'ladder-block', 'capturing-race', 'fill-outside-liberties-first'];
  const entries = new Map(fileEntries).get('liberties-capture');
  for (const id of readerIds) {
    const e = entries.find((x) => x.id === id);
    for (const [i, x] of e.examples.entries()) {
      if (!x.expect) continue;
      const ctx = makeCtx(fromRows(x.rows, x.color), parseCoord(x.move, x.rows.length), x.color);
      const facts = libertiesCaptureDetectors[e.detector.id](ctx, e.detector.params);
      assert.ok(facts.length > 0, `${id} example ${i + 1} gives a fact`);
      for (const f of facts) assert.ok(Array.isArray(f.moves) && f.moves.length > 0, `${id} example ${i + 1}: fact without moves`);
    }
  }
});

test('detectors: runExamples asks for an edge example unless the entry opts out', () => {
  const rows = ['.......', '.......', '...O...', '..OXO..', '.......', '.......', '.......'];
  const inner = [
    { rows, color: 1, move: 'D3', expect: true },
    { rows: ['.......', '.......', '..O....', '.OXO...', '.......', '.......', '.......'], color: 1, move: 'C3', expect: true },
    { rows: ['.......', '.......', '.......', '...X...', '.......', '.......', '.......'], color: 1, move: 'D3', expect: false },
    { rows: ['.......', '.......', '.......', '..X....', '.......', '.......', '.......'], color: 1, move: 'C3', expect: false },
  ];
  const mods = { extend: libertiesCaptureDetectors.extend };
  const entry = (detector, examples) => ({ id: 'x', detector, effect: { prior: 'bonus', weight: 0.5, playout: true }, examples });
  const edgeLine = (out) => out.filter((l) => l.includes('needs an example on the edge'));
  assert.equal(edgeLine(runExamples('t', [entry({ id: 'extend', params: {} }, inner)], mods)).length, 1);
  assert.deepEqual(edgeLine(runExamples('t', [entry({ id: 'extend', params: {}, noEdge: 'cannot occur at the edge' }, inner)], mods)), []);
  const edge = { rows: ['.......', '.......', '.......', '.......', '.......', '.O.....', 'XO.....'], color: 1, move: 'A2', expect: false };
  assert.deepEqual(edgeLine(runExamples('t', [entry({ id: 'extend', params: {} }, [...inner, edge])], mods)), []);
  assert.equal(edgeLine(runExamples('t', [entry({ id: 'extend', params: {}, noEdge: '' }, inner)], mods)).length, 1, 'an empty reason does not opt out');
});

test('detectors: an example key must match the fact key', () => {
  const x = { rows: ['.......', '.......', '...O...', '..OXO..', '.......', '.......', '.......'], color: 1, move: 'D3', expect: true };
  const mods = { extend: libertiesCaptureDetectors.extend };
  const entry = (key) => ({ id: 'x', detector: { id: 'extend', params: {}, noEdge: 'test' }, effect: { prior: 'bonus', weight: 0.5, playout: true }, examples: [{ ...x, key }, x, { ...x, expect: false, move: 'A1' }, { ...x, expect: false, move: 'G7' }] });
  assert.deepEqual(runExamples('t', [entry('D3')], mods).filter((l) => l.includes('key')), []);
  assert.ok(runExamples('t', [entry('C3')], mods).some((l) => l.includes('example 1') && l.includes('key')));
});

test('detectors: shapeFact matches params.rows on the move', () => {
  const params = { rows: ['X*', 'X.'] };
  const hit = makeCtx(fromRows(['.....', '.....', '.X...', '.X...', '.....']), parseCoord('C3', 5), 1);
  const f = shapeFact(hit, params);
  assert.equal(f.length, 1);
  assert.equal(f[0].color, 1);
  assert.equal(f[0].key, parseCoord('C3', 5));
  assert.equal(f[0].severity, 0);
  assert.equal(f[0].moves, undefined);
  const miss = makeCtx(fromRows(['.....', '.....', '.X...', '.....', '.....']), parseCoord('C3', 5), 1);
  assert.deepEqual(shapeFact(miss, params), []);
  assert.deepEqual(shapeFact(makeCtx(fromRows(['.....', '.....', '.X...', '.X...', '.....']), -1, 1), params), []);
});

test('detectors: an example key that is not on the board is reported', () => {
  const x = { rows: ['.......', '.......', '...O...', '..OXO..', '.......', '.......', '.......'], color: 1, move: 'D3', expect: true };
  const entry = { ...new Map(fileEntries).get('liberties-capture').find((e) => e.id === 'extend') };
  entry.examples = [{ ...x, key: 'Z9' }, x];
  const texts = checkConcept(entry).map((m) => m.text);
  assert.ok(texts.includes('extend: example 1: key Z9 is not on the board'), texts.join('; '));
  assert.ok(!texts.some((t) => t.includes('example 2: key')));
});

// ---- facts ----
import { factsForMove, threatsAgainst, makeFactsForMove, conceptsFor } from '../public/goban/js/knowledge/facts.js';

const emptyBoard = (n) => fromRows(Array(n).fill('.'.repeat(n)));
const NET_ROWS = ['.........', '.........', 'O........', '..XX.X...', '....O....',
  '....XX...', '.........', '.........', '.........'];

// Note: Spy registry: every call is logged by detector id.
const spyRegistry = (concepts) => {
  const calls = [];
  const detectors = Object.fromEntries(concepts.map((c) => [c.detector.id, (ctx) => {
    calls.push(c.detector.id);
    return ctx.after ? [{ color: ctx.color, points: [ctx.move], key: ctx.move, severity: 0 }] : [];
  }]));
  return { calls, run: makeFactsForMove(concepts, detectors) };
};
// Note: One White stone in the far corner, so the board is not empty.
const withStone = (n) => after(emptyBoard(n), n * n - 1, 2);
const fakeConcept = (id, category) => ({ id, category, detector: { id, params: {} }, effect: { prior: 'bonus', weight: 0.5, playout: true } });

test('facts: a pass gives none', () => {
  for (const n of [9, 13, 19]) {
    for (const color of [1, 2]) assert.deepEqual(factsForMove(emptyBoard(n), PASS, color), [], `${n}x${n} colour ${color}`);
    assert.deepEqual(threatsAgainst(emptyBoard(n), 1), [], `${n}x${n} threats`);
  }
  assert.deepEqual(factsForMove(fromRows(LADDER), PASS, 1), [], 'a pass in a ladder position');
});

test('facts: first move on an empty board gives none', () => {
  for (const n of [9, 13, 19]) {
    const pos = emptyBoard(n);
    for (let m = 0; m < n * n; m++) {
      assert.deepEqual(factsForMove(pos, m, 1), [], `${n}x${n} Black at ${m}`);
    }
    assert.deepEqual(factsForMove(pos, Math.floor((n * n) / 2), 2), [], `${n}x${n} White in the centre`);
  }
});

test('facts: only limits the concepts returned', () => {
  // Note: White E4 runs out of atari into a working ladder: a ladder fact for Black.
  const pos = fromRows(RUN_OUT, 2);
  const move = parseCoord('E4', 9);
  const all = factsForMove(pos, move, 2);
  assert.ok(all.some((f) => f.concept === 'ladder'), 'the full call finds the ladder');
  const only = factsForMove(pos, move, 2, { only: new Set(['ladder']) });
  assert.ok(only.length > 0);
  assert.ok(only.every((f) => f.concept === 'ladder'));
  assert.deepEqual(only, all.filter((f) => f.concept === 'ladder'));
  assert.deepEqual(factsForMove(pos, move, 2, { only: new Set() }), []);
  const { calls, run } = spyRegistry([fakeConcept('a', 'x'), fakeConcept('b', 'x'), fakeConcept('c', 'y')]);
  const got = run(withStone(9), 40, 1, { only: new Set(['a', 'c']) });
  assert.deepEqual(calls.sort(), ['a', 'c'], 'the detector of an unlisted concept is not called');
  assert.deepEqual(got.map((f) => f.concept).sort(), ['a', 'c']);
  calls.length = 0;
  assert.deepEqual(run(emptyBoard(9), 40, 1), [], 'the first move on an empty board gives none, whatever the detectors say');
  assert.deepEqual(calls, []);
});

test('facts: opening and direction concepts are off on 9x9 unless marked small', () => {
  const { calls, run } = spyRegistry([fakeConcept('open', 'opening-direction'), fakeConcept('cap', 'liberties-capture')]);
  for (const n of [5, 9]) {
    calls.length = 0;
    assert.deepEqual(run(withStone(n), 0, 1).map((f) => f.concept), ['cap'], `${n}x${n}`);
    assert.deepEqual(calls, ['cap'], `${n}x${n}: the opening detector is not called`);
  }
  for (const n of [13, 19]) {
    calls.length = 0;
    run(withStone(n), 0, 1);
    assert.deepEqual(calls.sort(), ['cap', 'open'], `${n}x${n}`);
  }
  const opening = CONCEPTS.filter((c) => c.category === 'opening-direction' && c.detector && DETECTORS[c.detector.id]);
  assert.ok(opening.length > 0, 'no opening-direction concept has a detector in the registry; this test needs one');
  const ids = (n) => new Set(conceptsFor(n).map((c) => c.id));
  for (const c of opening) {
    assert.equal(ids(9).has(c.id), c.detector.small === true, `${c.id} on 9x9 only when marked small`);
    assert.ok(ids(13).has(c.id) && ids(19).has(c.id), `${c.id} is on on 13x13 and 19x19`);
  }
});

test('threats: the ladder position reports a ladder against White', () => {
  const c7 = parseCoord('C7', 9);
  const threats = threatsAgainst(fromRows(LADDER), 2);
  const ladder = threats.filter((f) => f.concept === 'ladder');
  assert.equal(ladder.length, 1);
  assert.equal(ladder[0].color, 1, 'coloured as the chaser');
  assert.deepEqual(ladder[0].points, [c7]);
  assert.equal(ladder[0].severity, 1);
  assert.ok(ladder[0].moves.length >= 3, 'moves holds the chase');
  assert.ok(chainAt(fromRows(LADDER), c7).liberties.includes(ladder[0].moves[0]), 'the first atari first');
  assert.ok(!threatsAgainst(fromRows(LADDER), 1).some((f) => f.concept === 'ladder'));
  const broken = LADDER.slice();
  broken[6] = '......O..';
  assert.ok(!threatsAgainst(fromRows(broken), 2).some((f) => f.concept === 'ladder'), 'a breaker stops it');
});

test('threats: a chain in atari, a net and a group down to one eye', () => {
  const atari = threatsAgainst(fromRows(RUN_OUT, 2), 2).filter((f) => f.concept === 'atari');
  assert.equal(atari.length, 1);
  assert.deepEqual(atari[0].points, [parseCoord('E5', 9)]);
  assert.deepEqual(atari[0].moves, [parseCoord('E4', 9)]);
  assert.equal(atari[0].color, 1);
  const net = threatsAgainst(fromRows(NET_ROWS), 2).filter((f) => f.concept === 'net');
  assert.equal(net.length, 1);
  assert.deepEqual(net[0].points, [parseCoord('E5', 9)]);
  assert.equal(net[0].moves[0], parseCoord('D5', 9), 'moves starts with the net move');
  assert.ok(net[0].moves.length >= 2);
  const square = fromRows([E9, E9, '.OOOOOO..', '.OXXXXO..', '.OX..XO..', '.OX..XO..', '.OXXXXO..', '.OOOOOO..', E9]);
  const dead = threatsAgainst(square, 1).filter((f) => f.concept === 'two-eyes');
  assert.equal(dead.length, 1);
  assert.equal(dead[0].color, 2);
  assert.equal(dead[0].severity, 12);
  assert.deepEqual(dead[0].moves, [dead[0].key], 'a dead group carries one attacker move, its key');
  const three = fromRows([E9, E9, '.OOOOOOO.', '.OXXXXXO.', '.OX...XO.', '.OXXXXXO.', '.OOOOOOO.', E9, E9]);
  assert.ok(!threatsAgainst(three, 1).some((f) => f.concept === 'two-eyes'), 'an unsettled group is not down to one eye');
  const unsettled = threatsAgainst(three, 1).filter((f) => f.concept === 'vital-point');
  assert.equal(unsettled.length, 1);
  assert.equal(unsettled[0].key, at9(4, 4), 'the vital point');
  assert.deepEqual(unsettled[0].points, [at9(4, 4)], 'points is the vital point, as the miss text says');
  assert.equal(unsettled[0].severity, 12);
  assert.deepEqual(unsettled[0].moves, [at9(4, 4)]);
  const alive = fromRows([E9, '.OOOOOOO.', '.OXXXXXO.', '.OX.X.XO.', '.OXXXXXO.', '.OOOOOOO.', E9, E9, E9]);
  assert.ok(!threatsAgainst(alive, 1).some((f) => f.concept === 'two-eyes'), 'two eyes are no threat');
  for (const f of [...atari, ...net, ...dead, ...unsettled]) assert.ok(CONCEPTS.some((c) => c.id === f.concept));
});

test('facts: facts keep the detector fields, add concept, highest severity first', () => {
  const pos = fromRows(RUN_OUT, 2);
  const move = parseCoord('E4', 9);
  const facts = factsForMove(pos, move, 2);
  const raw = libertiesCaptureDetectors.ladder(makeCtx(pos, move, 2), {});
  assert.deepEqual(facts.filter((f) => f.concept === 'ladder'), raw.map((f) => ({ concept: 'ladder', ...f })));
  for (let i = 1; i < facts.length; i++) assert.ok(facts[i - 1].severity >= facts[i].severity, 'sorted by severity');
  for (const f of facts) {
    assert.deepEqual(Object.keys(f).filter((k) => !['concept', 'color', 'points', 'key', 'severity', 'moves'].includes(k)), []);
  }
});

test('facts: the input position is unchanged', () => {
  for (const [rows, toPlay, move] of [[RUN_OUT, 2, 'E4'], [NET_ROWS, 1, 'D5'], [LADDER, 1, 'D7']]) {
    const pos = fromRows(rows, toPlay);
    const ko = { ...pos, ko: parseCoord('A1', 9) };
    for (const p of [pos, ko]) {
      const copy = { ...p, board: p.board.slice() };
      factsForMove(p, parseCoord(move, 9), toPlay);
      threatsAgainst(p, 1);
      threatsAgainst(p, 2);
      assert.deepEqual(p, copy);
    }
  }
});

test('threats: a two-liberty chain one atari captures is no threat', () => {
  // Note: Black D9 ataris E9, White F9 extends to one liberty, Black G9 captures: no chase, and not yet an atari.
  const pos = fromRows(['....O....', '....XX...', E9, E9, E9, E9, E9, E9, E9]);
  assert.deepEqual(threatsAgainst(pos, 2), []);
  const ladder = threatsAgainst(fromRows(LADDER), 2).find((f) => f.concept === 'ladder');
  assert.ok(ladder && ladder.moves.length >= 5, 'a real chase stays a ladder');
  for (const q of [fromRows(RUN_OUT, 2), fromRows(NET_ROWS), fromRows(LADDER)]) {
    for (const f of threatsAgainst(q, 2).filter((x) => x.concept === 'atari')) {
      assert.equal(chainAt(q, f.points[0]).liberties.length, 1, 'an atari threat has one liberty');
    }
  }
});

test('threats: no ladder line on the 19x19 fixture holds an illegal move', async () => {
  const { fixturePlies } = await import('./goban-catalogue-check.mjs');
  const { ladderLine } = await import('../public/goban/js/knowledge/detectors/util.js');
  const bad = [];
  let lines = 0;
  for (const { before, move, color } of fixturePlies()) {
    const pos = after(before, move, color);
    for (const col of [1, 2]) {
      for (const f of threatsAgainst(pos, col).filter((x) => x.concept === 'ladder')) {
        const line = ladderLine(pos, f.points[0], 3 - col);
        assert.deepEqual(line, f.moves);
        lines++;
        let q = { ...pos, ko: -1 };
        for (const [k, m] of line.entries()) {
          q = after(q, m, k % 2 === 0 ? 3 - col : col);
          if (!q) { bad.push(`ply ${move}: ${line.join(' ')} move ${k + 1}`); break; }
        }
        if (line.length % 2 === 0) bad.push(`ply ${move}: even line ${line.join(' ')}`);
      }
    }
  }
  assert.ok(lines > 100, `only ${lines} ladder lines read`);
  assert.deepEqual(bad, []);
});

test('threats: with ownership, one eye means a closed eye space of known shape', () => {
  const own = (n) => new Float32Array(n * n).fill(-1);
  const open = fromRows([E9, E9, E9, E9, '....X....', E9, E9, E9, E9]);
  assert.deepEqual(threatsAgainst(open, 1, { ownership: own(9) }).filter((f) => f.concept === 'two-eyes'), [], 'the open board is no eye');
  const corner = fromRows(['.......', '.......', 'OOOOO..', 'XXXXO..', '...XO..', '...XO..', '...XO..']);
  assert.deepEqual(threatsAgainst(corner, 1, { ownership: own(7) }).filter((f) => f.concept === 'two-eyes'), [], 'a nine-point corner is not one eye');
});

test('threats: a dead group of several chains counts all its stones', () => {
  // Note: A1 is a real eye of the B2 chain; C1 is a false eye that links the D1 stone into the group.
  const pos = fromRows([E9, E9, E9, E9, E9, E9, 'OOO......', 'XXXO.....', '.X.XO....']);
  const dead = threatsAgainst(pos, 1, { ownership: new Float32Array(81).fill(-1) }).filter((f) => f.concept === 'two-eyes');
  assert.equal(dead.length, 1);
  assert.equal(dead[0].severity, 5);
  assert.ok(dead[0].points.includes(parseCoord('D1', 9)));
});

test('threats: only limits the kinds, and results are copies', () => {
  const pos = fromRows(LADDER);
  assert.deepEqual(threatsAgainst(pos, 2, { only: new Set(['atari']) }), []);
  assert.equal(threatsAgainst(pos, 2, { only: new Set(['ladder']) }).length, 1);
  const a = threatsAgainst(pos, 2);
  a[0].points.push(99);
  a[0].moves.length = 0;
  a[0].key = -5;
  const b = threatsAgainst(pos, 2);
  assert.deepEqual(b[0].points, [parseCoord('C7', 9)]);
  assert.ok(b[0].moves.length >= 5);
  assert.notEqual(b[0].key, -5);
});

// ---- cut threats ----

const cutsOf = (pos, color, opts) => threatsAgainst(pos, color, opts).filter((f) => f.concept === 'cut');

test('threats: cut is a threat kind', async () => {
  const { THREAT_KINDS } = await import('../public/goban/js/knowledge/facts.js');
  assert.ok(THREAT_KINDS.includes('cut'));
  assert.ok(CONCEPTS.some((c) => c.id === 'cut'));
});

test('threats: a cut that leaves weak chains is a threat against them', () => {
  // Note: Black D4 would split White D5 and E4, each left with two liberties.
  const pos = fromRows(['.......', '.......', '...OX..', '....O..', '...X...', '.......', '.......']);
  const cuts = cutsOf(pos, 2);
  assert.equal(cuts.length, 1);
  const [f] = cuts;
  const d4 = parseCoord('D4', 7);
  assert.equal(f.color, 1, 'coloured as the cutter');
  assert.equal(f.key, d4);
  assert.deepEqual(f.moves, [d4]);
  assert.deepEqual([...f.points].sort((a, b) => a - b), [parseCoord('D5', 7), parseCoord('E4', 7)].sort((a, b) => a - b));
  assert.equal(f.severity, 1, 'the defender saves one half: the weaker one is at stake');
  assert.deepEqual(cutsOf(pos, 1), [], 'nothing against Black');
});

test('threats: no cut threat when the cutting stone is captured at once', () => {
  const pos = fromRows(['.......', '.......', '...OX..', '..O.O..', '.......', '.......', '.......']);
  assert.deepEqual(cutsOf(pos, 2), []);
});

test('threats: no cut threat when the cutting stone dies in a ladder', () => {
  const pos = fromRows(['.........', '.........', '.........', '.........', '...OX....', '.O..O....', '.........', '.........', '.........']);
  assert.deepEqual(cutsOf(pos, 2), []);
  // Note: Black D3 in place of White B4 gives the cutting stone four liberties.
  const open = fromRows(['.........', '.........', '.........', '.........', '...OX....', '....O....', '...X.....', '.........', '.........']);
  assert.equal(cutsOf(open, 2).length, 1, 'without the ladder stone the cut is a threat');
});

test('threats: no cut threat between two living groups', () => {
  // Note: Two White chains with two eyes each share only E3; Black E3 cuts but both live.
  const pos = fromRows([E9, E9, E9, E9, E9, 'XXXXXXXXX', 'OOOO.OOOO', 'O.OOXOO.O', 'OO.OXO.OO']);
  assert.equal(groupStatus(pos, parseCoord('A3', 9)), 'alive');
  assert.deepEqual(cutsOf(pos, 2), []);
});

test('threats: only skips the cut', () => {
  const pos = fromRows(['.......', '.......', '...OX..', '....O..', '...X...', '.......', '.......']);
  assert.deepEqual(threatsAgainst(pos, 2, { only: new Set(['atari']) }).filter((f) => f.concept === 'cut'), []);
  assert.equal(threatsAgainst(pos, 2, { only: new Set(['cut']) }).length, 1);
});

test('threats: a cut on the first line', () => {
  // Note: Black C2 would cut White C1 (one liberty left) from D2.
  const pos = fromRows(['.......', '.......', '.......', '.......', '.......', '...O...', '..OX...']);
  const cuts = cutsOf(pos, 2);
  assert.equal(cuts.length, 1);
  assert.equal(cuts[0].key, parseCoord('C2', 7));
  assert.ok(cuts[0].points.includes(parseCoord('C1', 7)));
});

test('threats: no cut threat when the cutting stone has no more liberties than the weaker half', () => {
  // Note: Black D4 would cut D5 from E4 and keep two liberties, as many as each half.
  const pos = fromRows(['.........', '.........', '.........', '.........', '...OX....', '....O....', '.........', '.........', '.........']);
  assert.equal(DETECTORS.cut(makeCtx(pos, parseCoord('D4', 9), 1), {}).length, 1, 'the cut detector still calls it a cut');
  assert.deepEqual(cutsOf(pos, 2), []);
});

test('threats: a weak piece cut off a strong group is a cut threat', () => {
  // Note: Black G3 would cut White G4-G5 (down to one liberty) off the wall B3-F3.
  const rows = [E9, E9, E9, E9, '.....XOX.', '.....XOX.', '.OOOOO.X.', E9, E9];
  const cuts = cutsOf(fromRows(rows), 2);
  assert.equal(cuts.length, 1);
  assert.equal(cuts[0].key, parseCoord('G3', 9));
  assert.deepEqual(cuts[0].moves, [parseCoord('G3', 9)]);
  assert.deepEqual([...cuts[0].points].sort((a, b) => a - b), [parseCoord('G5', 9), parseCoord('G4', 9)].sort((a, b) => a - b), 'only the weak piece');
  assert.equal(cuts[0].severity, 2);
  const lone = rows.slice();
  lone[4] = '.....X.X.';
  assert.deepEqual(cutsOf(fromRows(lone), 2), [], 'a single stone cut off a strong group is too small to warn about');
});

test('threats: no cut threat through a bamboo joint', () => {
  const pos = fromRows([E9, E9, E9, '..XX.....', '.XOOX....', '.........', '.XOOX....', '..XX.....', E9]);
  assert.deepEqual(cutsOf(pos, 2), []);
});

test('threats: the plain cut in every orientation and for both colours', () => {
  const base = ['.......', '.......', '...OX..', '...*O..', '...X...', '.......', '.......'];
  let rows = base;
  for (let t = 0; t < 2; t++) {
    for (let r = 0; r < 4; r++) {
      for (const swap of [false, true]) {
        const v = swap ? swapColors(rows) : rows;
        const y = v.findIndex((line) => line.includes('*'));
        const key = y * 7 + v[y].indexOf('*');
        const cuts = cutsOf(fromRows(v.map((line) => line.replace('*', '.'))), swap ? 1 : 2);
        assert.equal(cuts.length, 1, v.join('/'));
        assert.equal(cuts[0].key, key, v.join('/'));
        assert.equal(cuts[0].color, swap ? 2 : 1);
      }
      rows = flipRows(transposeRows(rows));
    }
    rows = flipRows(rows);
  }
});

// ---- facts: supersede table ----

const THROW_IN_ROWS = ['.......', '.......', '.......', '.......', '.X.....', 'OOX....', '..X....'];

test('facts: a throw-in drops the mover\'s self-atari on the same move', () => {
  const fs = factsForMove(fromRows(THROW_IN_ROWS, 1), parseCoord('A1', 7), 1);
  assert.ok(fs.some((f) => f.concept === 'throw-in' && f.color === 1), 'the throw-in is found');
  assert.ok(!fs.some((f) => f.concept === 'self-atari'), 'no self-atari next to the throw-in');
});

test('facts: with only lacking throw-in, the self-atari stays', () => {
  const fs = factsForMove(fromRows(THROW_IN_ROWS, 1), parseCoord('A1', 7), 1, { only: new Set(['self-atari', 'atari']) });
  assert.ok(fs.some((f) => f.concept === 'self-atari' && f.color === 1));
});

test('facts: a plain self-atari stays', () => {
  const rows = ['.......', '.......', '.......', '.......', '.......', '.O.....', 'O......'];
  const fs = factsForMove(fromRows(rows, 1), parseCoord('B1', 7), 1);
  assert.ok(fs.some((f) => f.concept === 'self-atari' && f.color === 1), fs.map((f) => f.concept).join(','));
  assert.ok(!fs.some((f) => ['throw-in', 'snapback', 'sacrifice'].includes(f.concept)));
});

test('facts: a crane\'s nest drops the plain net on the same move', () => {
  const rows = ['.........', '.........', '.........', '....X.X..', '.........', '...XOOOX.', '....XXX..', '.........', '.........'];
  const fs = factsForMove(fromRows(rows, 1), parseCoord('F5', 9), 1);
  assert.ok(fs.some((f) => f.concept === 'cranes-nest' && f.color === 1), fs.map((f) => f.concept).join(','));
  assert.ok(!fs.some((f) => f.concept === 'net' && f.color === 1), 'no net next to the crane\'s nest');
  const blind = factsForMove(fromRows(rows, 1), parseCoord('F5', 9), 1, { only: new Set(['net']) });
  assert.ok(blind.some((f) => f.concept === 'net'), 'a level without cranes-nest keeps the net');
});

import { supersede } from '../public/goban/js/knowledge/facts.js';

test('facts: supersede false keeps the self-atari, and supersede() applied later drops it', () => {
  const raw = factsForMove(fromRows(THROW_IN_ROWS, 1), parseCoord('A1', 7), 1, { supersede: false });
  assert.ok(raw.some((f) => f.concept === 'throw-in') && raw.some((f) => f.concept === 'self-atari'));
  const kept = supersede(raw);
  assert.ok(!kept.some((f) => f.concept === 'self-atari'));
  assert.ok(kept.some((f) => f.concept === 'throw-in'));
  const blind = supersede(raw.filter((f) => f.concept !== 'throw-in'));
  assert.ok(blind.some((f) => f.concept === 'self-atari'), 'without the throw-in fact the penalty stays');
});

test('facts: a knight\'s-move cut drops the ladder on the same stones; only ladder keeps it', () => {
  const rows = ['.......', '.......', '..O....', '.......', '..XO...', '...XX..', '.......'];
  const fs = factsForMove(fromRows(rows, 1), parseCoord('D4', 7), 1);
  assert.ok(fs.some((f) => f.concept === 'knights-move-cut'), fs.map((f) => f.concept).join(','));
  assert.ok(!fs.some((f) => f.concept === 'ladder' || f.concept === 'net'));
  const only = factsForMove(fromRows(rows, 1), parseCoord('D4', 7), 1, { only: new Set(['ladder']) });
  assert.ok(only.some((f) => f.concept === 'ladder'));
});

test('facts: supersede drops a net only on the stones of the superseding fact', () => {
  const f = (concept, points, color = 1) => ({ concept, color, points, key: 0, severity: points.length });
  const out = supersede([f('knights-move-cut', [10, 11, 20]), f('net', [30, 31]), f('ladder', [20]), f('net', [11], 2)]);
  assert.deepEqual(out.map((x) => x.concept), ['knights-move-cut', 'net', 'net']);
  assert.deepEqual(out[1].points, [30, 31], 'the net on other stones stays');
  assert.equal(out[2].color, 2, 'a fact of the other colour stays');
  const cranes = supersede([f('cranes-nest', [1, 2, 3]), f('net', [1, 2, 3]), f('net', [7])]);
  assert.deepEqual(cranes.map((x) => x.points), [[1, 2, 3], [7]]);
  const self = supersede([f('throw-in', [5, 6]), f('self-atari', [9])]);
  assert.deepEqual(self.map((x) => x.concept), ['throw-in'], 'the self-atari goes whatever its points');
});

// ---- threats near a change ----

/** Note: The fact filter `near` promises, written out independently of facts.js. */
const nearFilter = (facts, near, size) => {
  const close = (x) => near.some((n) => Math.max(Math.abs((x % size) - (n % size)), Math.abs(Math.floor(x / size) - Math.floor(n / size))) <= 1);
  return facts.filter((f) => close(f.key) || f.points.some(close));
};

/**
 * Every fixture game replayed through the board model: each ply's position and
 * the stones and liberties of the groups the move changed.
 */
async function changedPlies() {
  const { buildModel, updateModel } = await import('../public/goban/js/knowledge/model.js');
  const games = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));
  const big = JSON.parse(readFileSync(new URL('./goban-fixture-19x19.json', import.meta.url), 'utf8'));
  const out = [];
  for (const [g, { size, moves }] of [...games, big].entries()) {
    let model = buildModel(fromRows(Array(size).fill('.'.repeat(size)), 1));
    for (const [i, m] of moves.entries()) {
      const next = updateModel(model, m, model.pos.toPlay);
      if (!next) throw new Error(`game ${g} ply ${i}: move ${m} is illegal`);
      model = next;
      const near = [...new Set(model.changed.flatMap((id) => [...model.groups[id].stones, ...model.groups[id].libs]))];
      out.push({ game: g, ply: i, size, move: m, pos: model.pos, near });
    }
  }
  return out;
}

test('threats: near equals the full read filtered to facts within one point of near', async () => {
  // Note: Every ply of every game; a stride on 19x19 missed the only position needing the cut closure to iterate (game 4 ply 155).
  const plies = await changedPlies();
  let facts = 0;
  let small = 0;
  for (const { game, ply, size, move, pos, near } of plies) {
    const sets = [['changed groups', near]];
    if (move >= 0) {
      const [x, y] = [move % size, Math.floor(move / size)];
      const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]
        .filter(([dx, dy]) => x + dx >= 0 && x + dx < size && y + dy >= 0 && y + dy < size)
        .map(([dx, dy]) => (y + dy) * size + x + dx);
      sets.push(['last move', [move]], ['last move and neighbours', around]);
    }
    for (const color of [1, 2]) {
      const full = threatsAgainst(pos, color);
      for (const [name, set] of sets) {
        const want = nearFilter(full, set, size);
        if (name === 'changed groups') facts += want.length;
        else small += want.length;
        assert.deepEqual(threatsAgainst({ ...pos }, color, { near: set }), want, `game ${game} ply ${ply} colour ${color} near ${name}`);
      }
    }
  }
  assert.ok(facts > 20, `only ${facts} near facts compared`);
  assert.ok(small > 20, `only ${small} facts compared for the small near sets`);
});

test('threats: near reads a far eye candidate, whose chain decides the eye fact', () => {
  // Note: Chain A (first) alone borders the real eye at 0-2 and joins chain B through the false eye at 4; B runs down to the far corner.
  const rows = ['...X.XXXX', 'XXXXXO.OX', 'OOOOOOOOX', ...Array(6).fill('.......OX')];
  const ownership = new Float32Array(81).fill(-1);
  const near = [79];
  const pos = fromRows(rows, 1);
  const first = chainAt(pos, 3).stones;
  const dist = (a, b) => Math.max(Math.abs((a % 9) - (b % 9)), Math.abs(Math.floor(a / 9) - Math.floor(b / 9)));
  assert.ok(first.every((s) => dist(s, 79) > 3), 'the first chain lies beyond NEAR_READ');
  assert.ok(Math.min(...first) < Math.min(...chainAt(pos, 80).stones), 'the far chain comes first');
  const want = nearFilter(threatsAgainst(pos, 1, { ownership }), near, 9);
  assert.ok(want.some((f) => f.concept === 'two-eyes' || f.concept === 'vital-point'), JSON.stringify(want));
  assert.deepEqual(threatsAgainst(fromRows(rows, 1), 1, { ownership, near }), want);
});

test('threats: an empty near gives no threats', () => {
  const pos = fromRows(LADDER);
  assert.ok(threatsAgainst(pos, 2).length > 0);
  assert.deepEqual(threatsAgainst(pos, 2, { near: [] }), []);
});

test('threats: time with and without near on 19x19 (printed, not asserted)', async () => {
  const plies = (await changedPlies()).filter((x) => x.size === 19 && x.move >= 0);
  const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const p95 = (a) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(0.95 * a.length))];
  const time = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
  const full = [];
  const changed = [];
  const last = [];
  for (const { pos, move, near } of plies) {
    const [x, y] = [move % 19, Math.floor(move / 19)];
    const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]
      .filter(([dx, dy]) => x + dx >= 0 && x + dx < 19 && y + dy >= 0 && y + dy < 19)
      .map(([dx, dy]) => (y + dy) * 19 + x + dx);
    // Note: Each timed call gets its own Position object, so no call reuses another's memo.
    full.push(time(() => { threatsAgainst({ ...pos }, 1); threatsAgainst({ ...pos }, 2); }));
    changed.push(time(() => { threatsAgainst({ ...pos }, 1, { near }); threatsAgainst({ ...pos }, 2, { near }); }));
    last.push(time(() => { threatsAgainst({ ...pos }, 1, { near: around }); threatsAgainst({ ...pos }, 2, { near: around }); }));
  }
  const row = (name, a) => `${name}: median ${median(a).toFixed(2)} ms, p95 ${p95(a).toFixed(2)} ms`;
  console.log(`threats near, ${plies.length} 19x19 positions, both colours per call:\n  ${row('full', full)}\n  ${row('near changed groups', changed)}\n  ${row('near last move + neighbours', last)}`);
});

test('statusOf: the killing stone inside a dead eye space is no seki', async () => {
  const { Game, parseCoord } = await import('../public/goban/js/rules.js');
  const { buildModel, statusOf } = await import('../public/goban/js/knowledge/model.js');
  const { fromGame } = await import('../public/goban/js/knowledge/position.js');
  const game = new Game(9, 6.5);
  // Note: White plays the middle of Black's straight three in the corner.
  for (const m of ['A2', 'A3', 'B2', 'B3', 'C2', 'C3', 'D2', 'D3', 'D1', 'E2', 'H8', 'E1', 'J8', 'B1']) assert.ok(game.play(parseCoord(m, 9)).ok, m);
  const model = buildModel(fromGame(game), game.captures);
  const group = model.groups.find((g) => g?.stones.includes(parseCoord('A2', 9)));
  assert.equal(statusOf(model, group.id).status, 'dead');
});
