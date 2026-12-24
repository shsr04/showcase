import test from 'node:test';
import assert from 'node:assert/strict';
import { checkConcept, checkStatus, loadCategory } from './goban-catalogue-check.mjs';

const ROWS = [
  '.......',
  '.......',
  '.......',
  '.......',
  'OOOOOOO',
  'OXXXXXO',
  'OX...XO',
];

const rejects = (status, re) => {
  const msgs = checkStatus(status, ROWS);
  assert.ok(msgs.some((m) => re.test(m)), `expected ${re} for ${JSON.stringify(status)}, got ${JSON.stringify(msgs)}`);
};

test('status: a well formed status passes', () => {
  assert.deepEqual(checkStatus({ group: 'B2', is: 'unsettled', vital: 'D1' }, ROWS), []);
  assert.deepEqual(checkStatus({ group: 'B2', is: 'alive' }, ROWS), []);
  assert.deepEqual(checkStatus({ group: 'B2', race: { against: 'A2', winner: 'first' } }, ROWS), []);
});

test('status: the checker rejects each violation', () => {
  rejects(null, /must be an object/);
  rejects({ group: 'H9', is: 'dead' }, /group H9 is not on the board/);
  rejects({ group: 'C1', is: 'dead' }, /group C1 is not a stone/);
  rejects({ group: 'B2', is: 'dead', vital: 'C2' }, /vital C2 is not an empty point/);
  rejects({ group: 'B2', is: 'dead', vital: 'Z1' }, /vital Z1 is not on the board/);
  rejects({ group: 'B2', race: { against: 'C2', winner: 'black' } }, /against C2 is not a stone of the other colour/);
  rejects({ group: 'B2', race: { against: 'D1', winner: 'black' } }, /against D1 is not a stone of the other colour/);
  rejects({ group: 'B2', race: { against: 'A2', winner: 'nobody' } }, /winner nobody/);
  rejects({ group: 'B2', is: 'dead', race: { against: 'A2', winner: 'black' } }, /exactly one of is and race/);
  rejects({ group: 'B2' }, /exactly one of is and race/);
  rejects({ group: 'B2', is: 'captured' }, /is captured is not one of/);
  rejects({ group: 'B2', is: 'dead', note: 'x' }, /status key note/);
});

test('status: checkConcept reports a bad status as a diagram problem', () => {
  const e = { id: 'probe', dictionary: { explanation: 'x', rows: ROWS, marks: [], status: { group: 'C1', is: 'dead' } } };
  const msgs = checkConcept(e).filter((m) => m.kind === 'diagram').map((m) => m.text);
  assert.ok(msgs.some((t) => /probe: status group C1 is not a stone/.test(t)), JSON.stringify(msgs));
});

test('status: every status in the two reading categories is well formed', async () => {
  let count = 0;
  for (const cat of ['eyes-life-death', 'liberties-capture']) {
    for (const e of await loadCategory(cat)) {
      const s = e.dictionary.status;
      if (s === undefined) continue;
      count++;
      assert.deepEqual(checkStatus(s, e.dictionary.rows), [], e.id);
    }
  }
  assert.ok(count > 0, 'no diagram carries a status');
});

// Note: Task 5 tests for the life-and-death reader start here.
import { parseCoord as coordOf } from '../public/goban/js/rules.js';
import { fromRows as rowsPos } from '../public/goban/js/knowledge/position.js';
import { readLife, withinSteps, STEP_LIMIT } from '../public/goban/js/knowledge/reading.js';
import { CONCEPTS } from '../public/goban/js/knowledge/concepts.js';

const CONCEPT_IDS = new Set(CONCEPTS.map((c) => c.id));
const seenLines = [];
const life = (rows, coord, opts) => {
  const r = readLife(rowsPos(rows), coordOf(coord, rows.length), opts);
  // Note: narrowing off must read exactly as before (orchestrator plan Task 14).
  assert.deepEqual(readLife(rowsPos(rows), coordOf(coord, rows.length), { ...opts, narrow: 0 }), r);
  for (const l of [r.kill, r.live]) if (l) seenLines.push(l);
  return r;
};
const at = (rows, coord) => coordOf(coord, rows.length);

const STRAIGHT_THREE_CORNER = [
  '.......',
  '.......',
  '.......',
  '.......',
  'OOOOO..',
  'XXXXO..',
  '...XO..',
];
const STRAIGHT_THREE_SIDE = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  '.OOOOOOO.',
  '.OXXXXXO.',
  '.OX...XO.',
];
const STRAIGHT_FOUR = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  '.OOOOOOOO',
  '.OXXXXXXO',
  '.OX....XO',
];
const BULKY_FIVE = [
  '.........', '.........', '.........', '.........', '.........',
  '.OOOOOOO.',
  '.OXXXXOO.',
  '.OX..XXO.',
  '.OX...XO.',
];
const FALSE_EYE = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  'OOOOOOO..',
  'XXXXOOO..',
  'X.X.XXO..',
];
const TWO_EYES = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  'OOOOOOO..',
  'XXXXXXO..',
  'X.X.XXO..',
];
const BENT_FOUR_CORNER = [
  '.........', '.........', '.........', '.........', '.........',
  'OOO......',
  'XXOOO....',
  '.XXXO....',
  '...XO....',
];
// Note: one real eye and four outside liberties White fills one by one, so killing takes more than five steps.
const LONG_KILL = [
  '...........', '...........', '...........', '...........', '...........', '...........', '...........',
  'OOOOOOOOOOO',
  'OO.O.O.O.OO',
  'XXXXXXXXXOO',
  'X.XXXXXXXOO',
];
const OPEN_GROUP = Array.from({ length: 19 }, (_, y) => {
  if (y === 9) return '........XX.........';
  if (y === 8) return '........O..........';
  return '...................';
});

test('readLife: straight three in the corner and on the side is unsettled at the middle', () => {
  for (const [rows, mid] of [[STRAIGHT_THREE_CORNER, 'B1'], [STRAIGHT_THREE_SIDE, 'E1']]) {
    const r = life(rows, 'D2');
    assert.equal(r.status, 'unsettled');
    assert.equal(r.kill.move, at(rows, mid));
    assert.equal(r.live.move, at(rows, mid));
  }
});

test('readLife: straight four is alive, two real eyes are alive', () => {
  assert.equal(life(STRAIGHT_FOUR, 'C2').status, 'alive');
  assert.equal(life(TWO_EYES, 'A1').status, 'alive');
});

test('readLife: bulky five is unsettled at its vital point, unknown within one step', () => {
  const r = life(BULKY_FIVE, 'C2');
  assert.equal(r.status, 'unsettled');
  assert.equal(r.kill.move, at(BULKY_FIVE, 'E1'));
  // Note: on the side Black also lives at E2, which leaves a bent four, so only the kill must start at the vital point.
  assert.ok(r.live);
  assert.equal(life(BULKY_FIVE, 'C2', { maxSteps: 1 }).status, 'unknown');
  assert.equal(life(BULKY_FIVE, 'C2', { maxNodes: 1 }).status, 'unknown');
});

test('readLife: one real eye and one false eye is dead', () => {
  assert.equal(life(FALSE_EYE, 'A1').status, 'dead');
});

test('readLife: bent four in the corner is not alive', () => {
  assert.ok(['ko', 'unknown'].includes(life(BENT_FOUR_CORNER, 'D1').status));
});

test('readLife: a group that lives or dies by a simple ko is ko with the point', () => {
  // Note: White B1, Black A1, White takes at A2; Black retakes at A1 and lives by C1, or White captures the group at C1.
  const r = life(BENT_FOUR_CORNER, 'D1');
  assert.equal(r.status, 'ko');
  assert.equal(r.ko, at(BENT_FOUR_CORNER, 'A2'));
  assert.equal(r.kill.move, at(BENT_FOUR_CORNER, 'B1'));
});

test('readLife: a group with a big open side is unknown, quickly', () => {
  const r = life(OPEN_GROUP, 'J10');
  assert.equal(r.status, 'unknown');
  assert.ok(r.nodes < 200, `nodes ${r.nodes}`);
});

test('readLife: an empty point is unknown', () => {
  assert.equal(readLife(rowsPos(STRAIGHT_FOUR), at(STRAIGHT_FOUR, 'A1')).status, 'unknown');
});

test('readLife: a long problem is read by default and unknown through withinSteps', () => {
  const r = life(LONG_KILL, 'A1');
  assert.equal(r.status, 'dead');
  assert.ok(r.depth > STEP_LIMIT, `depth ${r.depth}`);
  assert.equal(withinSteps(r).status, 'unknown');
  assert.equal(withinSteps(r).kill, undefined);
  const short = life(LONG_KILL, 'A1', { maxSteps: STEP_LIMIT });
  assert.equal(short.status, 'unknown');
  assert.ok(short.nodes < r.nodes, `bounded read ${short.nodes} nodes, full read ${r.nodes}`);
});

test('readLife: a problem within five steps passes withinSteps unchanged', () => {
  const r = life(STRAIGHT_THREE_SIDE, 'D2');
  assert.ok(r.depth <= STEP_LIMIT);
  assert.equal(withinSteps(r), r);
});

const statusDiagrams = async () => {
  const out = [];
  for (const cat of ['eyes-life-death', 'liberties-capture']) {
    for (const e of await loadCategory(cat)) {
      const s = e.dictionary.status;
      if (s) out.push({ id: e.id, rows: e.dictionary.rows, s });
    }
  }
  return out;
};

test('readLife: maxSteps n equals withinSteps of the full read on every catalogue diagram', async () => {
  for (const { id, rows, s } of await statusDiagrams()) {
    const full = life(rows, s.group);
    for (const n of [3, 5]) {
      const bounded = life(rows, s.group, { maxSteps: n });
      const view = withinSteps(full, n);
      if (view.status === 'unknown') assert.equal(bounded.status, 'unknown', `${id} n=${n}`);
      else assert.deepEqual(bounded, view, `${id} n=${n}`);
    }
  }
});

test('readLife: catalogue diagrams get their stated status or unknown', async () => {
  let total = 0;
  let unknown = 0;
  for (const { id, rows, s } of await statusDiagrams()) {
    if (!s.is) continue;
    total++;
    const r = life(rows, s.group);
    if (r.status === 'unknown') { unknown++; continue; }
    // Note: LifeResult has no seki; a group in seki does not die, so the reader calls it alive.
    const ok = r.status === s.is || (s.is === 'seki' && r.status === 'alive');
    assert.ok(ok, `${id}: stated ${s.is}, read ${r.status}`);
    if (s.vital && r.status === s.is) {
      const starts = [r.kill, r.live].filter(Boolean).map((l) => l.move);
      assert.ok(starts.includes(at(rows, s.vital)), `${id}: no line starts at ${s.vital}`);
    }
  }
  console.log(`readLife catalogue: ${total} diagrams with status.is, unknown ${unknown} (${total ? Math.round((100 * unknown) / total) : 0}%)`);
});

test('readLife: every step of every returned line names a catalogue concept', () => {
  assert.ok(seenLines.length > 0);
  for (const l of seenLines) {
    assert.equal(l.move, l.steps[0].move);
    for (const st of l.steps) assert.ok(CONCEPT_IDS.has(st.concept), `unknown concept ${st.concept}`);
  }
});

// Note: Task 6 tests for the capturing-race reader start here.
import { readSemeai, readRace as raceCount } from '../public/goban/js/knowledge/reading.js';

const semeai = (rows, a, b, opts) => {
  const r = readSemeai(rowsPos(rows), at(rows, a), at(rows, b), opts);
  // Note: narrowing off must read exactly as before (orchestrator plan Task 15).
  assert.deepEqual(readSemeai(rowsPos(rows), at(rows, a), at(rows, b), { ...opts, narrow: 0 }), r);
  return r;
};
const below = ['OOO......', '.........', '.........', '.........'];
// Note: Black B9-B6 and White C9-C6 race down the top edge; Black's liberties are on the A file, White's on the D file.
const RACE_3_2 = ['.XO.X....', '.XO.X....', 'OXO.X....', 'OXOOX....', 'OOXXX....', ...below];
const RACE_3_3 = ['.XO.X....', '.XO.X....', '.XO.X....', 'OXOOX....', 'OOXXX....', ...below];
// Note: C9 is a liberty both chains share and touches only them; White's outside liberty is D7, Black's are on the A file.
const SHARED_1_1 = ['.X.OX....', 'OXOOX....', 'OXO.X....', 'OXOOX....', 'OOXXX....', ...below];
const SHARED_1_2 = ['.X.OX....', '.XOOX....', 'OXO.X....', 'OXOOX....', 'OOXXX....', ...below];
// Note: Black has an eye at A9 and two outside liberties, White has two and no eye.
const EYE_VS_NONE = ['.XO.X....', 'XXOXX....', '.XO.X....', '.XOOX....', 'OOXXX....', ...below];
// Note: White A9 is in atari next to Black, so the raw count does not hold.
const GAIN = ['OXO.X....', '.XO.X....', '.XO.X....', 'OXOOX....', 'OOXXX....', ...below];
const SEKI = ['.......', '.......', '.......', '.XXOOO.', '.XOXXO.', '.XO.XO.', '.XO.XO.'];
const APART = ['.........', '.X.......', '.........', '.........', '.........', '.........', '.........', '.......O.', '.........'];

test('readSemeai: three liberties against two wins whoever starts', () => {
  const r = semeai(RACE_3_2, 'C9', 'B9');
  assert.equal(r.status, 'a');
  assert.deepEqual(r.count, { a: 3, b: 2, shared: 0 });
  assert.equal(semeai(RACE_3_2, 'B9', 'C9').status, 'b');
});

test('readSemeai: three against three goes to the first mover', () => {
  const r = semeai(RACE_3_3, 'C9', 'B9');
  assert.equal(r.status, 'first');
  assert.deepEqual(r.count, { a: 3, b: 3, shared: 0 });
  assert.ok(r.lineA && r.lineB);
});

test('readSemeai: one shared liberty counts as the rule says', () => {
  // Note: the count rule gives the mover the race when its outside liberties are at least the other's.
  const even = semeai(SHARED_1_1, 'C8', 'B9');
  assert.equal(even.status, 'first');
  assert.deepEqual(even.count, { a: 1, b: 1, shared: 1 });
  const behind = semeai(SHARED_1_2, 'C8', 'B9');
  assert.equal(behind.status, 'b');
  assert.deepEqual(behind.count, { a: 1, b: 2, shared: 1 });
});

test('readSemeai: an eye beats no eye with equal outside liberties', () => {
  assert.equal(semeai(EYE_VS_NONE, 'B9', 'C9').status, 'a');
  assert.equal(semeai(EYE_VS_NONE, 'C9', 'B9').status, 'b');
});

test('readSemeai: a textbook seki is seki', () => {
  assert.equal(semeai(SEKI, 'C2', 'E2').status, 'seki');
});

test('readSemeai: a race where one side gains liberties by a capture is not decided by the count', () => {
  assert.equal(raceCount(rowsPos(GAIN, 2), at(GAIN, 'C9'), at(GAIN, 'B9')).verdict, 'unknown');
  const r = semeai(GAIN, 'C9', 'B9');
  assert.equal(r.count, undefined);
  assert.ok(['a', 'unknown'].includes(r.status), r.status);
});

test('readSemeai: chains that neither touch nor share a liberty are unknown', () => {
  assert.equal(semeai(APART, 'B8', 'H2').status, 'unknown');
  assert.equal(semeai(RACE_3_3, 'C9', 'C8').status, 'unknown');
});

test('readSemeai: withinSteps drops the lines of a deep race', () => {
  const r = semeai(RACE_3_3, 'C9', 'B9');
  const v = withinSteps({ ...r, depth: STEP_LIMIT + 1 });
  assert.equal(v.status, 'unknown');
  assert.equal(v.lineA, undefined);
  assert.equal(v.lineB, undefined);
});

test('readSemeai: catalogue race diagrams get their stated winner or unknown', async () => {
  let total = 0;
  let unknown = 0;
  for (const { id, rows, s } of await statusDiagrams()) {
    if (!s.race) continue;
    total++;
    const r = semeai(rows, s.group, s.race.against);
    if (r.status === 'unknown') { unknown++; continue; }
    const own = rows[rows.length - Number(s.group.slice(1))]['ABCDEFGHJKLMNOPQRST'.indexOf(s.group[0])] === 'X' ? 'black' : 'white';
    const want = s.race.winner === 'first' || s.race.winner === 'seki' ? s.race.winner : (s.race.winner === own ? 'a' : 'b');
    assert.equal(r.status, want, id);
    for (const l of [r.lineA, r.lineB]) if (l) for (const st of l.steps) assert.ok(CONCEPT_IDS.has(st.concept), `${id}: ${st.concept}`);
  }
  console.log(`readSemeai catalogue: ${total} race diagrams, unknown ${unknown} (${total ? Math.round((100 * unknown) / total) : 0}%)`);
});

// Note: fixes of the Task 6 review (C1, I1-I3) start here.
const diagramRows = async (id) => {
  for (const cat of ['eyes-life-death', 'liberties-capture']) {
    const e = (await loadCategory(cat)).find((x) => x.id === id);
    if (e) return e.dictionary.rows;
  }
  throw new Error(`no diagram ${id}`);
};
const empty4 = ['.........', '.........', '.........', '.........'];
// Note: Black's straight four on the top edge cannot be filled; White has no eye and six pocket liberties.
const LIVING_EYE = ['....XO.X.', 'XXXXXO.X.', 'OOOOOOOX.', '.X.X.X.X.', 'XXXXXXXX.', ...empty4];
// Note: a one-point eye at A9 with two outside liberties and the shared E5 against four outside liberties, a tie.
const EYE_TIE = ['.X.O.X...', 'XXXO.X...', '.XXO.X...', '.XXOOX...', 'OOOX.X...', '...XXX...', '.........', '.........', '.........'];
const EYE_AHEAD = EYE_TIE.map((r, y) => (y === 4 ? 'OOOXXX...' : r));

test('readSemeai: an eye of a living shape is not counted as race liberties', () => {
  const r = semeai(LIVING_EYE, 'A8', 'F9');
  assert.ok(['a', 'unknown'].includes(r.status), r.status);
});

test('readSemeai: the eye side counts the shared liberties and wins a tie as the first mover', () => {
  assert.equal(semeai(EYE_AHEAD, 'B9', 'D9').status, 'a');
  assert.equal(semeai(EYE_TIE, 'B9', 'D9').status, 'first');
});

test('readSemeai: one eye each and one shared liberty is a seki found by search', async () => {
  const rows = await diagramRows('seki-one-eye');
  assert.equal(semeai(rows, 'C2', 'F2').status, 'seki');
});

test('readSemeai: the catalogue eye-in-a-race is decided by its concept in one step', async () => {
  const rows = await diagramRows('eye-in-a-race');
  // Note: White C2 has no eye, Black E2 has the eye at F1 and wins.
  const r = semeai(rows, 'C2', 'E2');
  assert.equal(r.status, 'b');
  assert.equal(r.depth, 1);
  assert.equal(r.lineB.steps[0].concept, 'eye-in-a-race');
});

// Note: fixes of the Task 5 review (C1, I1) start here.
test('readLife: a chain that wins its race moving first is never dead', async () => {
  const colourAt = (rows, c) => rows[rows.length - Number(c.slice(1))]['ABCDEFGHJKLMNOPQRST'.indexOf(c[0])];
  let n = 0;
  for (const { id, rows, s } of await statusDiagrams()) {
    if (!s.race) continue;
    const w = s.race.winner;
    for (const c of [s.group, s.race.against]) {
      const black = colourAt(rows, c) === 'X';
      const winsFirst = w === 'first' || w === 'seki' || (w === 'black') === black;
      if (!winsFirst) continue;
      n++;
      assert.notEqual(life(rows, c).status, 'dead', `${id} ${c}`);
    }
  }
  assert.ok(n >= 4);
});

// Note: each test below pins one soundness guard of readLife.
test('readLife: a nakade whose outer wall is short of liberties is not dead', () => {
  const rows = ['.........', '.........', '.........', '.........', '.........', 'XXXXX....', 'OOOOO....', 'XXXXOX...', '.O.XO....'];
  assert.notEqual(life(rows, 'B2').status, 'dead');
});

test('readLife: one eye and a large open outside is not alive by the two-small-spaces rule', async () => {
  assert.notEqual(life(await diagramRows('eye'), 'B3').status, 'alive');
});

test('readLife: a seki the seki terminal recognises is not dead', () => {
  const rows = ['.X.O.OX..', 'XXOOOOX..', 'OOOXXXX..', 'XXXX.....', '.........', '.........', '.........', '.........', '.........'];
  assert.equal(life(rows, 'C8').status, 'alive');
});

test('readLife: a group the attacker has no legal move against lives', async () => {
  assert.equal(life(await diagramRows('seki-one-eye'), 'F2').status, 'alive');
});
