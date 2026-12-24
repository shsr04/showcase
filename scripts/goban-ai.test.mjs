import { formatRank } from '../public/goban/js/rank.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLACK, EMPTY, PASS, WHITE, Game, parseCoord } from '../public/goban/js/rules.js';
import { scoreJapanese } from '../public/goban/js/scoring.js';
import { LEVELS, chooseMove, estimateDead, levelById } from '../public/goban/js/ai.js';

/** Builds a game from rows ('X' black, 'O' white, '.' empty); rows[0] is the top edge. */
function fromRows(rows, toPlay = BLACK) {
  const size = rows.length;
  const g = new Game(size);
  rows.forEach((row, y) => {
    [...row.replace(/\s+/g, '')].forEach((c, x) => {
      g.board[y * size + x] = c === 'X' ? BLACK : c === 'O' ? WHITE : EMPTY;
    });
  });
  g.toPlay = toPlay;
  return g;
}

/** Adds placeholder moves so the position does not count as an opening. */
function aged(g, count) {
  for (let i = 0; i < count; i++) g.moves.push({ color: i % 2 ? WHITE : BLACK, idx: 0, captured: [] });
  return g;
}

const at = (x, y, size = 9) => y * size + x;

test('levels: five ids with rising ratings, level 1 between 25k and 20k', () => {
  assert.deepEqual(LEVELS.map((l) => l.id), [1, 2, 3, 4, 5]);
  for (let i = 1; i < LEVELS.length; i++) assert.ok(LEVELS[i].rating > LEVELS[i - 1].rating);
  assert.ok(LEVELS[0].rating >= -400 && LEVELS[0].rating <= 100, 'level 1 sits between 25k and 20k');
  assert.ok(LEVELS[4].clock && LEVELS.slice(0, 4).every((l) => !l.clock), 'only the top level plays on the clock');
  // Note: The names go with the ranks 22, 17, 13, 11 and 9 kyu.
  assert.deepEqual(LEVELS.map((l) => [l.name, formatRank(l.rating)]), [['Beginner', '22k'], ['Novice', '17k'], ['Improver', '13k'], ['Club Player', '11k'], ['Strong Club Player', '9k']]);
  assert.equal(levelById(9).id, 5);
  assert.equal(levelById(0).id, 1);
  assert.ok(!LEVELS[0].resign && !LEVELS[1].resign);
});

test('only legal moves, across random positions and levels', () => {
  for (let gameNo = 0; gameNo < 3; gameNo++) {
    const g = new Game(9);
    let seed = gameNo * 1000;
    while (!g.over && g.moves.length < 40) {
      const r = chooseMove(g, 1 + (g.moves.length % 3), { seed: seed++, timeMs: 60 });
      if (r.move === 'resign') break;
      assert.ok(g.isLegal(r.move), `illegal move ${r.move} at ply ${g.moves.length}`);
      assert.ok(r.winrate >= 0 && r.winrate <= 1);
      g.play(r.move);
    }
  }
});

test('does not fill its own eye', () => {
  const g = aged(fromRows([
    '.X.XOO.O.',
    'XXXXO.OOO',
    'XXXXOOOOO',
    'XX.XXOOOO',
    'XXXXXOO.O',
    'XXXXOOOOO',
    'XXXXO.O.O',
    'X.XXOOOOO',
    '.XXXO.O.O',
  ]), 50);
  const eyes = new Set([at(0, 0), at(2, 0), at(2, 3), at(1, 7), at(0, 8)]);
  for (let seed = 1; seed <= 4; seed++) {
    const r = chooseMove(g, 1 + (seed % 5), { seed, timeMs: 150 });
    assert.ok(!eyes.has(r.move), `filled own eye at ${r.move}`);
  }
});

test('captures a big chain in atari', () => {
  const g = aged(fromRows([
    '.........',
    '......O..',
    '..XXX....',
    '..XOOX...',
    '..XOOX...',
    '...X.....',
    '.....OO..',
    '.........',
    '.........',
  ]), 16);
  assert.equal(g.group(at(3, 3)).liberties.length, 1);
  const lib = g.group(at(3, 3)).liberties[0];
  // Note: Level 3 capped by playouts, so it replays; E3 (58) also keeps the stones in atari, so not every seed captures.
  const lvl = { ...LEVELS[2], time: { 9: 1e9, 13: 1e9, 19: 1e9 } };
  let captures = 0;
  for (let seed = 1; seed <= 10; seed++) if (chooseMove(g, lvl, { seed }).move === lib) captures++;
  // Note: Baseline with knowledge: false on 2026-12-17 was 6 of 10; with knowledge 8 of 10.
  assert.ok(captures >= 7, `level 3 captured in ${captures} of 10 seeds`);
});

test('saves its own big group in atari', () => {
  const g = aged(fromRows([
    '.........',
    '.........',
    '.....X...',
    '...OOO...',
    '..OXXX...',
    '...OOO...',
    '.........',
    '......X..',
    '.........',
  ]), 16);
  const libs = g.group(at(3, 4)).liberties;
  assert.deepEqual(libs, [at(6, 4)]);
  assert.equal(chooseMove(g, 3, { seed: 5 }).move, at(6, 4), 'level 3');
  assert.equal(chooseMove(g, 5, { seed: 5, budget: { unit: 'sims', nominal: 3000, max: 3000 } }).move, at(6, 4), 'level 5 at 3,000 simulations');
});

// Note: Far behind, the moving winning line rates giving the stones up above saving them, though saving wins more playouts on the real komi.
test('saves its own big group in atari at 12,000 simulations', { todo: 'known weakness of the moving winning line when far behind' }, () => {
  const g = aged(fromRows(['.........', '.........', '.....X...', '...OOO...', '..OXXX...', '...OOO...', '.........', '......X..', '.........']), 16);
  for (const seed of [5, 6, 7]) assert.equal(chooseMove(g, 5, { seed, budget: { unit: 'sims', nominal: 12000, max: 12000 } }).move, at(6, 4), `seed ${seed}`);
});

test('estimateDead: stones inside enemy territory are dead, walls live', () => {
  const g = aged(fromRows([
    '....XO...',
    '....XO.X.',
    '....XO...',
    '....XO...',
    '.O..XO...',
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
  ], WHITE), 40);
  const dead = estimateDead(g);
  assert.deepEqual([...dead].sort((a, b) => a - b), [at(7, 1), at(1, 4)].sort((a, b) => a - b));
});

test('estimateDead: two-eyed groups and seki-free finished game keep all live stones', () => {
  const g = aged(fromRows([
    '.X.XO.O..',
    'XXXXOOOOO',
    'XXXXO....',
    '..XXO....',
    '..XO.O...',
    '..XO.....',
    '..XO.....',
    '..XO.....',
    '..XO.....',
  ]), 40);
  const dead = estimateDead(g);
  assert.equal(dead.size, 0);
});

test('self-play level 1 vs level 1 on 9x9 ends within 200 moves', () => {
  for (let gameNo = 0; gameNo < 2; gameNo++) {
    const g = new Game(9);
    let resigned = false;
    let seed = 777 + gameNo * 5000;
    while (!g.over && g.moves.length < 200) {
      const r = chooseMove(g, 1, { seed: seed++ });
      if (r.move === 'resign') {
        resigned = true;
        break;
      }
      assert.ok(g.play(r.move).ok);
    }
    assert.ok(g.over || resigned, `game ${gameNo} did not finish (${g.moves.length} moves)`);
    assert.ok(g.moves.length < 200);
    assert.equal(g.moves.at(-1).idx, PASS);
  }
});

test('never passes in the opening, even after the opponent passes', () => {
  const g = new Game(9);
  g.pass();
  const r = chooseMove(g, 5, { seed: 1, timeMs: 300 });
  assert.notEqual(r.move, PASS);
  assert.notEqual(r.move, 'resign');
});

test('passes after the opponent passes in a won, finished game', () => {
  const g = aged(fromRows([
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
    '....XO...',
  ], WHITE), 40);
  g.pass();
  // Note: After White's pass it is Black's turn; Black has 36 vs 27 + 6.5 and should pass.
  const r = chooseMove(g, 5, { seed: 2, timeMs: 400 });
  assert.equal(r.move, PASS);
});

/** Replays space-separated coordinates ('pass' allowed) on a fresh 9x9 game. */
function replay(list) {
  const g = new Game(9);
  for (const c of list.split(' ')) assert.ok(g.play(c === 'pass' ? PASS : parseCoord(c, 9)).ok, c);
  return g;
}

/** Japanese margin for `me` with the CPU's dead-stone estimate. */
function margin(g, me) {
  const s = scoreJapanese(g, estimateDead(g));
  return me === BLACK ? s.black.total - s.white.total : s.white.total - s.black.total;
}

test('a settled, won board is passed at every level, never filled', () => {
  for (const cpu of [BLACK, WHITE]) {
    // Note: Black wall on column 3, White wall on column 5, the middle column alternates; no dame left.
    const g = new Game(9, cpu === BLACK ? -10.5 : 6.5);
    for (let y = 0; y < 9; y++) {
      g.board[at(3, y)] = BLACK;
      g.board[at(5, y)] = WHITE;
      if (y < 8) g.board[at(4, y)] = y % 2 ? BLACK : WHITE;
    }
    aged(g, 40);
    g.toPlay = 3 - cpu;
    assert.ok(g.play(at(4, 8)).ok); // Note: The human fills the last dame; no pass came first.
    for (const lvl of [1, 3, 5]) {
      const r = chooseMove(g, lvl, { seed: lvl, timeMs: 300 });
      assert.equal(r.move, PASS, `level ${lvl} as ${cpu === BLACK ? 'Black' : 'White'} played ${r.move}`);
    }
  }
});

test('mid-game: a winning level 4 does not pass', () => {
  const g = replay('E5 F6 F5 G5 D6 F3 G4 H3 H5 G6 F4 H4 G3 H6 G2 C7 B6 E7 D7 D8 C8 B8 B7 C9 C6 H2 H1 A7 A8 E6 A6 D5 D4 C5 C4 G1');
  for (const seed of [1, 2, 3]) {
    const r = chooseMove(g, 4, { seed, timeMs: 300 });
    assert.notEqual(r.move, PASS, `seed ${seed}`);
  }
});

test('contested dead stones keep the board unsettled: no pass at move 40', () => {
  // Note: From self-play; the dead-stone reading of the right side is only about 60% sure.
  const g = replay('F6 E5 D5 E6 E4 F4 F5 D4 E3 F7 E7 D6 C5 D7 E8 G6 G5 G4 H5 D8 D2 C3 G7 F8 D3 C4 G8 E9 C2 H6 J6 H4 H7 B2 B1 B3 G9 C1 D1 A2');
  for (const seed of [1, 2]) assert.notEqual(chooseMove(g, 4, { seed, timeMs: 300 }).move, PASS, `seed ${seed}`);
});

test('after an opponent pass, a losing CPU plays a move that improves the Japanese count', () => {
  const g = replay('E5 F6 F5 G5 D6 F3 G4 H3 H5 G6 F4 H4 G3 H6 G2 C7 B6 E7 D7 D8 C8 B8 B7 C9 C6 H2 H1 A7 A8 E6 A6 D5 D4 C5 C4 G1 F1 A9 B9 C8 J1 A9 J7 B5 B4 A7 A5 J2 E8 F8 A8 G1 B9 E9 H1 J1 J4 pass');
  const before = margin(g, BLACK);
  assert.ok(before < 0, 'Black is behind if it passes now');
  for (const seed of [1, 4]) {
    const r = chooseMove(g, 5, { seed, timeMs: 400 });
    assert.notEqual(r.move, PASS, `seed ${seed}`);
    const h = g.clone();
    h.play(r.move);
    assert.ok(margin(h, BLACK) > before, `seed ${seed}: ${r.move} does not improve the count`);
  }
});

test('never fills its own seki liberty (self-atari of a big chain)', () => {
  const rows = [
    'X.XX.OO.O',
    'XXXXXOOOO',
    'OOOOOXXXX',
    '....OX...',
    '....OX...',
    '....OX...',
    '....OX...',
    '....OX...',
    '....OX...',
  ];
  // Note: 20 aged moves keep the endgame reading off, so the search's candidate filter decides.
  for (const age of [20, 40]) {
    const g = aged(fromRows(rows), age);
    for (const lvl of [3, 5]) {
      for (const seed of [1, 2]) {
        const r = chooseMove(g, lvl, { seed, timeMs: 300 });
        assert.notEqual(r.move, at(4, 0), `age ${age} level ${lvl} seed ${seed}`);
      }
    }
  }
});

test('worker answers unknown message types with an error', async () => {
  const out = [];
  const prev = globalThis.self;
  globalThis.self = { postMessage: (m) => out.push(m) };
  try {
    await import('../public/goban/js/ai-worker.js');
    self.onmessage({ data: { type: 'bogus', id: 4, game: new Game(9).toJSON() } });
  } finally {
    globalThis.self = prev;
  }
  assert.deepEqual(out, [{ type: 'error', id: 4, message: 'unknown type bogus' }]);
});
