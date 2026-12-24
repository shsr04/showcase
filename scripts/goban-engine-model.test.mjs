import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromRows, after, chainAt } from '../public/goban/js/knowledge/position.js';
import { readFileSync } from 'node:fs';
import { linked, cutPoints } from '../public/goban/js/knowledge/links.js';
import { buildModel, sameModel, updateModel } from '../public/goban/js/knowledge/model.js';

const rows9 = (stones) => {
  const g = Array.from({ length: 9 }, () => Array(9).fill('.'));
  for (const [x, y, c] of stones) g[y][x] = c;
  return g.map((r) => r.join(''));
};
const idx = (x, y) => y * 9 + x;
const pos = (stones) => fromRows(rows9(stones));

test('links: solid connection, bamboo joint and tiger mouth are linked', () => {
  assert.equal(linked(pos([[4, 4, 'X'], [5, 4, 'X']]), idx(4, 4), idx(5, 4)), true);
  // Note: bamboo joint, two pairs with two shared points.
  const bamboo = pos([[3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X']]);
  assert.equal(linked(bamboo, idx(3, 3), idx(5, 3)), true);
  // Note: tiger mouth, the point between the outer stones is a self-atari for the enemy.
  const tiger = pos([[3, 3, 'X'], [5, 3, 'X'], [4, 4, 'X']]);
  assert.equal(linked(tiger, idx(3, 3), idx(5, 3)), true);
});

test('links: open diagonal is miai, one cutting point taken is not', () => {
  const diag = pos([[4, 4, 'X'], [5, 5, 'X']]);
  assert.equal(linked(diag, idx(4, 4), idx(5, 5)), true);
  assert.deepEqual(cutPoints(diag, idx(4, 4), idx(5, 5)), []);
  const cut = pos([[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O']]);
  assert.equal(linked(cut, idx(4, 4), idx(5, 5)), false);
  assert.deepEqual(cutPoints(cut, idx(4, 4), idx(5, 5)), [idx(4, 5)]);
});

test('links: a one-point jump the cut survives is not linked', () => {
  const jump = pos([[3, 4, 'X'], [5, 4, 'X']]);
  assert.equal(linked(jump, idx(3, 4), idx(5, 4)), false);
  assert.deepEqual(cutPoints(jump, idx(3, 4), idx(5, 4)), [idx(4, 4)]);
});

test('links: a one-point jump whose cutting stone dies in a ladder is linked', () => {
  // Note: on the second line the cutter keeps two liberties and runs into the edge.
  const jump = pos([[3, 1, 'X'], [5, 1, 'X']]);
  assert.equal(linked(jump, idx(3, 1), idx(5, 1)), true);
  assert.deepEqual(cutPoints(jump, idx(3, 1), idx(5, 1)), []);
  const third = pos([[3, 2, 'X'], [5, 2, 'X']]);
  assert.equal(linked(third, idx(3, 2), idx(5, 2)), false);
});

test('links: stones of different colours are not linked', () => {
  const p = pos([[4, 4, 'X'], [5, 4, 'O']]);
  assert.equal(linked(p, idx(4, 4), idx(5, 4)), false);
  assert.deepEqual(cutPoints(p, idx(4, 4), idx(5, 4)), []);
});

test('links: first line, a jump along the edge is linked', () => {
  // Note: the cutter on the first line has one liberty and is captured at once.
  const p = pos([[3, 0, 'X'], [5, 0, 'X']]);
  assert.equal(linked(p, idx(3, 0), idx(5, 0)), true);
  assert.deepEqual(cutPoints(p, idx(3, 0), idx(5, 0)), []);
});

test('links: two shared points taken with sente are not miai', () => {
  // Note: the enemy at (1,0) ataris both stones and joining at (0,1) is suicide.
  const p = pos([[0, 0, 'X'], [1, 1, 'X'], [2, 0, 'O'], [2, 1, 'O'], [1, 2, 'O'], [0, 2, 'O']]);
  assert.equal(linked(p, idx(0, 0), idx(1, 1)), false);
  assert.ok(cutPoints(p, idx(0, 0), idx(1, 1)).length > 0);
});

test('links: a cut that ataris one chain is a cut', () => {
  const p = pos([[3, 4, 'X'], [5, 4, 'X'], [3, 3, 'O'], [2, 4, 'O']]);
  assert.equal(linked(p, idx(3, 4), idx(5, 4)), false);
  assert.deepEqual(cutPoints(p, idx(3, 4), idx(5, 4)), [idx(4, 4)]);
});

test('links: corner diagonal', () => {
  const open = pos([[0, 0, 'X'], [1, 1, 'X']]);
  assert.equal(linked(open, idx(0, 0), idx(1, 1)), true);
  const taken = pos([[0, 0, 'X'], [1, 1, 'X'], [1, 0, 'O']]);
  assert.equal(linked(taken, idx(0, 0), idx(1, 1)), false);
  assert.deepEqual(cutPoints(taken, idx(0, 0), idx(1, 1)), [idx(0, 1)]);
});

test('links: linked and cutPoints are symmetric in their stones', () => {
  const cases = [
    [[[4, 4, 'X'], [5, 4, 'X']], [4, 4], [5, 4]],
    [[[3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X']], [3, 3], [5, 3]],
    [[[3, 3, 'X'], [5, 3, 'X'], [4, 4, 'X']], [3, 3], [5, 3]],
    [[[4, 4, 'X'], [5, 5, 'X']], [4, 4], [5, 5]],
    [[[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O']], [4, 4], [5, 5]],
    [[[3, 4, 'X'], [5, 4, 'X']], [3, 4], [5, 4]],
    [[[3, 1, 'X'], [5, 1, 'X']], [3, 1], [5, 1]],
    [[[3, 0, 'X'], [5, 0, 'X']], [3, 0], [5, 0]],
    [[[4, 4, 'X'], [5, 4, 'O']], [4, 4], [5, 4]],
    [[[3, 4, 'X'], [5, 4, 'X'], [3, 3, 'O'], [2, 4, 'O']], [3, 4], [5, 4]],
    [[[0, 0, 'X'], [1, 1, 'X'], [2, 0, 'O'], [2, 1, 'O'], [1, 2, 'O'], [0, 2, 'O']], [0, 0], [1, 1]],
  ];
  for (const [stones, [ax, ay], [bx, by]] of cases) {
    const p = pos(stones);
    const [a, b] = [idx(ax, ay), idx(bx, by)];
    assert.equal(linked(p, a, b), linked(p, b, a), JSON.stringify(stones));
    assert.deepEqual(cutPoints(p, a, b), cutPoints(p, b, a), JSON.stringify(stones));
  }
});

const groupOfStone = (m, x, y) => m.groups[m.groupAt[idx(x, y)]];

test('model: a bamboo joint gives one group with two chains', () => {
  const m = buildModel(pos([[3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X']]));
  assert.equal(m.groups.length, 1);
  const g = m.groups[0];
  assert.equal(g.color, 1);
  assert.equal(g.chains.length, 2);
  assert.deepEqual(g.stones, [idx(3, 3), idx(5, 3), idx(3, 4), idx(5, 4)]);
  assert.equal(m.groupAt[idx(3, 3)], g.id);
  assert.equal(m.groupAt[idx(5, 4)], g.id);
  assert.equal(m.groupAt[idx(4, 4)], -1);
});

test('model: links through a third chain join all three chains', () => {
  const m = buildModel(pos([[1, 3, 'X'], [1, 4, 'X'], [3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X']]));
  assert.equal(m.groups.length, 1);
  assert.equal(m.groups[0].chains.length, 3);
});

test('model: a cut diagonal gives two groups', () => {
  const m = buildModel(pos([[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O']]));
  assert.equal(m.groups.length, 3);
  assert.notEqual(m.groupAt[idx(4, 4)], m.groupAt[idx(5, 5)]);
  assert.equal(groupOfStone(m, 4, 4).chains.length, 1);
});

test('model: libs are the union of the chain liberties without duplicates', () => {
  const m = buildModel(pos([[3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X']]));
  const want = [[3, 2], [5, 2], [2, 3], [4, 3], [6, 3], [2, 4], [4, 4], [6, 4], [3, 5], [5, 5]].map(([x, y]) => idx(x, y));
  assert.deepEqual(m.groups[0].libs, want);
});

test('model: an eye in the corner appears in eyeSpace, open space does not', () => {
  const m = buildModel(pos([[1, 0, 'X'], [1, 1, 'X'], [0, 1, 'X'], [6, 6, 'O']]));
  assert.deepEqual(groupOfStone(m, 1, 0).eyeSpace, [[idx(0, 0)]]);
  assert.deepEqual(groupOfStone(m, 6, 6).eyeSpace, []);
});

test('model: neighbours list the touching enemy group and one sharing a liberty', () => {
  const touch = buildModel(pos([[4, 4, 'X'], [5, 4, 'O']]));
  assert.deepEqual(groupOfStone(touch, 4, 4).neighbours, [touch.groupAt[idx(5, 4)]]);
  assert.deepEqual(groupOfStone(touch, 5, 4).neighbours, [touch.groupAt[idx(4, 4)]]);
  const shared = buildModel(pos([[4, 4, 'X'], [6, 4, 'O'], [1, 1, 'O']]));
  assert.deepEqual(groupOfStone(shared, 4, 4).neighbours, [shared.groupAt[idx(6, 4)]]);
});

test('model: an empty board gives no groups', () => {
  const m = buildModel(fromRows(rows9([])));
  assert.deepEqual(m.groups, []);
  assert.deepEqual(m.changed, []);
  assert.ok(m.groupAt.every((g) => g === -1));
});

test('model: changed of a built model lists every group', () => {
  const m = buildModel(pos([[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O'], [1, 1, 'O']]));
  assert.deepEqual([...m.changed].sort((a, b) => a - b), m.groups.map((g) => g.id).sort((a, b) => a - b));
  assert.equal(m.changed.length, 4);
});

test('model: sameModel compares up to group ids', () => {
  const stones = [[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O'], [1, 1, 'O']];
  const a = buildModel(pos(stones));
  const b = buildModel(pos(stones));
  assert.equal(sameModel(a, b), true);
  // Note: renumbering the groups must not matter.
  const ids = b.groups.map((g) => g.id).reverse();
  const groups = b.groups.map((g) => ({ ...g, id: ids[g.id], neighbours: g.neighbours.map((n) => ids[n]) })).reverse();
  const groupAt = b.groupAt.map((g) => (g < 0 ? -1 : ids[g]));
  assert.equal(sameModel(a, { ...b, groups, groupAt }), true);
  assert.equal(sameModel(a, buildModel(pos(stones.slice(0, 3)))), false);
  assert.equal(sameModel(a, buildModel(pos([[4, 4, 'X'], [5, 5, 'X'], [4, 5, 'O'], [1, 1, 'O']]))), false);
});

test('model: a region enclosed by two groups of one colour is in the eyeSpace of both', () => {
  // Note: White at the corner captures the atari stone, so the two black stones are not linked.
  const m = buildModel(pos([[1, 0, 'X'], [0, 1, 'X'], [2, 0, 'O'], [1, 1, 'O'], [0, 3, 'O']]));
  assert.notEqual(m.groupAt[idx(1, 0)], m.groupAt[idx(0, 1)]);
  assert.deepEqual(groupOfStone(m, 1, 0).eyeSpace, [[idx(0, 0)]]);
  assert.deepEqual(groupOfStone(m, 0, 1).eyeSpace, [[idx(0, 0)]]);
});

/** A deep copy of a model whose groups can be tampered with. */
const copyModel = (m) => ({
  ...m,
  pos: { ...m.pos, board: m.pos.board.slice() },
  groupAt: m.groupAt.slice(),
  groups: m.groups.map((g) => g && {
    ...g, chains: g.chains.map((c) => [...c]), stones: [...g.stones], libs: [...g.libs],
    eyeSpace: g.eyeSpace.map((r) => [...r]), neighbours: [...g.neighbours],
  }),
});

test('model: sameModel sees each tampered group field on the same board', () => {
  // Note: a bamboo joint next to a white stone, and a white group with a corner eye.
  const m = buildModel(pos([[3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X'], [4, 5, 'O'],
    [7, 0, 'O'], [7, 1, 'O'], [8, 1, 'O']]));
  const x = m.groupAt[idx(3, 3)];
  const o = m.groupAt[idx(4, 5)];
  const corner = m.groupAt[idx(7, 0)];
  assert.equal(sameModel(m, copyModel(m)), true);
  const tamper = (f) => { const c = copyModel(m); f(c); return sameModel(m, c); };
  assert.equal(tamper((c) => { c.groups[x].stones.pop(); }), false, 'stones');
  assert.equal(tamper((c) => { c.groups[x].libs.pop(); }), false, 'libs');
  assert.equal(tamper((c) => { c.groups[corner].eyeSpace = []; }), false, 'eyeSpace');
  assert.equal(tamper((c) => { c.groups[x].eyeSpace.push([idx(0, 8)]); }), false, 'eyeSpace added');
  assert.equal(tamper((c) => { c.groups[x].neighbours = []; }), false, 'neighbours');
  assert.equal(tamper((c) => { c.groups[o].neighbours = [corner]; }), false, 'neighbours wrong id');
  assert.equal(tamper((c) => { c.groups[x].chains = [c.groups[x].chains.flat()]; }), false, 'chains');
  assert.equal(tamper((c) => { c.groups[o].color = 1; }), false, 'colour');
  assert.equal(tamper((c) => { c.pos.ko = idx(0, 8); }), false, 'ko');
  assert.equal(tamper((c) => { c.pos.toPlay = 2; }), false, 'toPlay');
  // Note: ids, changed and last are ignored.
  assert.equal(tamper((c) => { c.changed = []; c.pos.last = idx(0, 8); }), true, 'changed and last');
});

test('model: sameModel sees a different partition of the same board', () => {
  const m = buildModel(pos([[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O']]));
  const a = m.groupAt[idx(4, 4)];
  const b = m.groupAt[idx(5, 5)];
  const c = copyModel(m);
  // Note: merge the two black groups by hand, with consistent fields.
  const g = c.groups[a];
  const h = c.groups[b];
  g.chains = [...g.chains, ...h.chains];
  g.stones = [...g.stones, ...h.stones].sort((u, v) => u - v);
  g.libs = [...new Set([...g.libs, ...h.libs])].sort((u, v) => u - v);
  c.groups[b] = null;
  c.groupAt[idx(5, 5)] = a;
  assert.equal(sameModel(m, c), false);
});

test('model: a region touching both colours is in no group\'s eyeSpace', () => {
  // Note: a dead white stone inside a black corner; a reader that wants that eye works from the board.
  const m = buildModel(pos([[0, 2, 'X'], [1, 2, 'X'], [2, 2, 'X'], [2, 1, 'X'], [2, 0, 'X'], [0, 0, 'O']]));
  const black = groupOfStone(m, 2, 2);
  assert.ok(black.eyeSpace.every((r) => !r.includes(idx(1, 0)) && !r.includes(idx(1, 1))));
  assert.deepEqual(groupOfStone(m, 0, 0).eyeSpace, []);
});

test('links: a join that is legal but leaves one liberty does not make the cut miai', () => {
  // Note: after White cuts at (5,4), Black joining at (4,5) is legal but in atari, and the other way round.
  const p = pos([[4, 4, 'X'], [5, 5, 'X'], [3, 4, 'O'], [4, 3, 'O'], [3, 5, 'O'], [4, 6, 'O'], [6, 5, 'O'],
    [6, 4, 'O'], [5, 3, 'O'], [7, 4, 'O']]);
  const cut = after({ ...p, toPlay: 2 }, idx(5, 4), 2);
  const join = after(cut, idx(4, 5), 1);
  assert.ok(join && join.board[idx(5, 4)] === 2);
  assert.equal(chainAt(join, idx(4, 5)).liberties.length, 1);
  assert.equal(linked(p, idx(4, 4), idx(5, 5)), false);
  assert.deepEqual(cutPoints(p, idx(4, 4), idx(5, 5)), [idx(5, 4), idx(4, 5)]);
});

const PASS = -1;

test('update: a capture of three stones adds 3 to the mover\'s captures only', () => {
  const m = buildModel(pos([[0, 0, 'O'], [1, 0, 'O'], [2, 0, 'O'], [0, 1, 'X'], [1, 1, 'X'], [2, 1, 'X']]), { 1: 2, 2: 5 });
  assert.deepEqual(m.captures, { 1: 2, 2: 5 });
  const u = updateModel(m, idx(3, 0), 1);
  assert.deepEqual(u.captures, { 1: 5, 2: 5 });
  assert.deepEqual(buildModel(fromRows(rows9([]))).captures, { 1: 0, 2: 0 });
});

test('update: sameModel compares captures', () => {
  const p = pos([[4, 4, 'X']]);
  assert.equal(sameModel(buildModel(p), buildModel(p, { 1: 0, 2: 1 })), false);
});

test('update: equals a fresh model after every move of the fixture games', () => {
  const games = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));
  assert.equal(games.length, 6);
  for (const [gi, g] of games.entries()) {
    let p = { size: g.size, board: new Uint8Array(g.size * g.size), ko: -1, toPlay: 1, last: PASS };
    let m = buildModel(p);
    const caps = { 1: 0, 2: 0 };
    for (const [k, mv] of g.moves.entries()) {
      const color = p.toPlay;
      const next = after(p, mv, color);
      assert.ok(next, `game ${gi} move ${k} is legal`);
      caps[color] += p.board.reduce((a, v, i) => a + (v && !next.board[i] ? 1 : 0), 0);
      const u = updateModel(m, mv, color);
      assert.ok(sameModel(u, buildModel(next, { ...caps })), `game ${gi} move ${k}`);
      const old = new Set(m.groups);
      for (const grp of u.groups) {
        if (!grp) continue;
        assert.equal(u.groups[grp.id], grp, `game ${gi} move ${k}: id slot`);
        assert.equal(u.changed.includes(grp.id), !old.has(grp), `game ${gi} move ${k}: group ${grp.id} changed`);
      }
      m = u;
      p = next;
    }
  }
});

test('update: a move in one corner keeps the group in the opposite corner', () => {
  const m = buildModel(pos([[1, 1, 'X'], [7, 7, 'O'], [7, 6, 'O']]));
  const far = m.groups[m.groupAt[idx(7, 7)]];
  const u = updateModel(m, idx(2, 2), 1);
  assert.equal(u.groups[u.groupAt[idx(7, 7)]], far);
  assert.ok(!u.changed.includes(far.id));
  assert.ok(u.changed.includes(u.groupAt[idx(2, 2)]));
});

test('update: a capture that frees liberties of a far group changes it', () => {
  // Note: Black at (8,4) takes the white row; the black stone at (0,5) is far from the move.
  const stones = [];
  for (let x = 0; x < 8; x++) stones.push([x, 3, 'X'], [x, 4, 'O'], [x, 5, 'X']);
  stones.push([8, 3, 'X'], [8, 5, 'O']);
  const m = buildModel(pos(stones));
  const u = updateModel(m, idx(8, 4), 1);
  const g = u.groups[u.groupAt[idx(0, 5)]];
  assert.ok(g.libs.includes(idx(0, 4)));
  assert.ok(u.changed.includes(g.id));
  assert.deepEqual(u.captures, { 1: 8, 2: 0 });
});

test('update: filling a cutting point merges groups, capturing at one splits them', () => {
  const m = buildModel(pos([[4, 4, 'X'], [5, 5, 'X'], [5, 4, 'O']]));
  const u = updateModel(m, idx(4, 5), 1);
  assert.equal(u.groupAt[idx(4, 4)], u.groupAt[idx(5, 5)]);
  // Note: the diagonal is linked while a cut at (4,1) dies in a ladder; capturing (4,0) there makes the cut real.
  const s = buildModel(fromRows(rows9([[3, 0, 'O'], [5, 0, 'O'], [4, 0, 'X'], [6, 0, 'X'], [3, 1, 'X'], [4, 2, 'X']]), 2));
  assert.equal(s.groupAt[idx(3, 1)], s.groupAt[idx(4, 2)]);
  const t = updateModel(s, idx(4, 1), 2);
  assert.equal(t.pos.board[idx(4, 0)], 0);
  assert.notEqual(t.groupAt[idx(3, 1)], t.groupAt[idx(4, 2)]);
});

test('update: a pass changes only toPlay and nothing is changed', () => {
  const m = buildModel(pos([[4, 4, 'X'], [5, 4, 'O']]));
  const u = updateModel(m, PASS, 1);
  assert.equal(u.pos.toPlay, 2);
  assert.deepEqual(u.pos.board, m.pos.board);
  assert.deepEqual(u.changed, []);
  // Note: a new array holding the same group objects, so the old model stays untouched.
  assert.notEqual(u.groups, m.groups);
  assert.equal(u.groups.length, m.groups.length);
  m.groups.forEach((g, i) => assert.equal(u.groups[i], g));
  assert.equal(u.groupAt, m.groupAt);
  assert.deepEqual(u.captures, m.captures);
});

test('update: the keep rule looks at chains', () => {
  // Note: a previous model whose black group claims a different chain split must not be kept.
  const m = buildModel(pos([[3, 3, 'X'], [3, 4, 'X'], [5, 3, 'X'], [5, 4, 'X'], [8, 8, 'O']]));
  const prev = copyModel(m);
  const g = prev.groups[prev.groupAt[idx(3, 3)]];
  g.chains = [g.chains.flat().sort((a, b) => a - b)];
  const u = updateModel(prev, idx(0, 8), 1);
  assert.notEqual(u.groups[u.groupAt[idx(3, 3)]], g);
  assert.ok(u.changed.includes(u.groupAt[idx(3, 3)]));
  assert.equal(u.groups[u.groupAt[idx(3, 3)]].chains.length, 2);
});

test('update: a far move on the capturing chain\'s spare liberty makes a cut real', () => {
  // Note: the cut at (2,4) joins a white column whose capture at (2,10) leaves Black two liberties until White takes (2,12).
  const rows = Array.from({ length: 13 }, () => Array(13).fill('.'));
  for (let y = 0; y <= 9; y++) { rows[y][1] = 'X'; rows[y][3] = 'X'; }
  for (const y of [0, 1, 2, 3, 5, 6, 7, 8, 9]) rows[y][2] = 'O';
  for (const [x, y] of [[1, 10], [3, 10], [1, 11], [3, 11]]) rows[y][x] = 'O';
  rows[11][2] = 'X';
  const at = (x, y) => y * 13 + x;
  const m = buildModel(fromRows(rows.map((r) => r.join('')), 2));
  assert.equal(m.groupAt[at(1, 0)], m.groupAt[at(3, 0)]);
  const u = updateModel(m, at(2, 12), 2);
  assert.ok(sameModel(u, buildModel(u.pos, u.captures)));
  assert.notEqual(u.groupAt[at(1, 0)], u.groupAt[at(3, 0)]);
});

test('update: an illegal move gives null', () => {
  const m = buildModel(pos([[4, 4, 'X'], [0, 1, 'O'], [1, 0, 'O']]));
  assert.equal(updateModel(m, idx(4, 4), 2), null);
  assert.equal(updateModel(m, idx(0, 0), 1), null);
});

// Note: Task 7 tests for the status in the model start here.
import { statusOf, peekStatus, cacheStats, clearStatusCache, CPU_NODES } from '../public/goban/js/knowledge/model.js';
import { readLife, STEP_LIMIT } from '../public/goban/js/knowledge/reading.js';
import { parseCoord } from '../public/goban/js/rules.js';

const modelOfRows = (rows) => buildModel(fromRows(rows));
const idOf = (m, rows, coord) => m.groupAt[parseCoord(coord, rows.length)];
const statsSince = (before) => {
  const s = cacheStats();
  return { hits: s.hits - before.hits, misses: s.misses - before.misses };
};

const TWO_EYES = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  'OOOOOOO..',
  'XXXXXXO..',
  'X.X.XXO..',
];
const STRAIGHT_THREE_SIDE = [
  '.........', '.........', '.........', '.........', '.........', '.........',
  '.OOOOOOO.',
  '.OXXXXXO.',
  '.OX...XO.',
];
const RACE_BELOW = ['OOO......', '.........', '.........', '.........'];
// Note: Black's column B has four liberties on column A, White's column C three on column D; neither side lives by itself.
const RACE_4_3 = ['.XO.X....', '.XO.X....', '.XO.X....', '.XOOX....', 'OOXXX....', ...RACE_BELOW];
const RACE_3_3 = ['.XO.X....', '.XO.X....', '.XO.X....', 'OXOOX....', 'OOXXX....', ...RACE_BELOW];
const SEKI = ['.......', '.......', '.......', '.XXOOO.', '.XOXXO.', '.XO.XO.', '.XO.XO.'];
// Note: one black eye and four outside liberties against a pass-alive white wall, so killing takes more than five steps.
const LONG_KILL = [
  '...........', '...........', '...........', '...........', '...........',
  'OOOOOOOOOOO',
  'O.O.OOOOOOO',
  'OOOOOOOOOOO',
  'OO.O.O.O.OO',
  'XXXXXXXXXOO',
  'X.XXXXXXXOO',
];

test('status: a two-eyed group is alive by pass-alive, without a line', () => {
  clearStatusCache();
  const m = modelOfRows(TWO_EYES);
  const s = statusOf(m, idOf(m, TWO_EYES, 'A1'));
  assert.equal(s.status, 'alive');
  assert.equal(s.by, 'pass-alive');
  assert.equal(s.life, undefined);
});

test('status: a straight three is unsettled by life', () => {
  clearStatusCache();
  const m = modelOfRows(STRAIGHT_THREE_SIDE);
  const s = statusOf(m, idOf(m, STRAIGHT_THREE_SIDE, 'C2'));
  assert.equal(s.status, 'unsettled');
  assert.equal(s.by, 'life');
  assert.equal(s.life.kill.move, parseCoord('E1', 9));
});

test('status: of two groups in a 4-against-3 race the longer is alive, the other dead', () => {
  clearStatusCache();
  const m = modelOfRows(RACE_4_3);
  assert.equal(statusOf(m, idOf(m, RACE_4_3, 'B9')).status, 'alive');
  assert.equal(statusOf(m, idOf(m, RACE_4_3, 'C9')).status, 'dead');
});

test('status: a race the life reader cannot see is decided by the race reader', () => {
  // Note: five liberties each; the life reader of White does not fill Black's five outside liberties.
  const e = '.............';
  const rows = ['.XO.X........', '.XO.X........', '.XO.X........', '.XO.X........', '.XO.X........', 'OXOOX........', 'OOXXX........', 'OOO..........', e, e, e, e, e];
  clearStatusCache();
  const m = modelOfRows(rows);
  const o = statusOf(m, idOf(m, rows, 'C13'));
  assert.deepEqual([o.status, o.by, o.life.status, o.race.against, o.race.result.status], ['unsettled', 'race', 'dead', idOf(m, rows, 'B13'), 'first']);
  assert.equal(statusOf(m, idOf(m, rows, 'B13')).status, 'unsettled');
});

test('status: a race to the first mover is unsettled; taking an outside liberty is a miss that decides it', () => {
  clearStatusCache();
  const m = modelOfRows(RACE_3_3);
  const x = idOf(m, RACE_3_3, 'B9');
  assert.equal(statusOf(m, x).status, 'unsettled');
  const before = cacheStats();
  const u = updateModel(m, parseCoord('D9', 9), 1);
  const s = statusOf(u, u.groupAt[parseCoord('B9', 9)]);
  assert.deepEqual(statsSince(before), { hits: 0, misses: 1 });
  // Note: three liberties against two, the reader alone sees Black win.
  assert.equal(s.status, 'alive');
});

test('status: a race in seki gives seki to both groups', () => {
  clearStatusCache();
  const m = modelOfRows(SEKI);
  for (const c of ['C1', 'E1']) assert.deepEqual([statusOf(m, idOf(m, SEKI, c)).status, statusOf(m, idOf(m, SEKI, c)).by], ['seki', 'race'], c);
});

test('status: reading a group twice is one miss and one hit; a far move keeps the hit', () => {
  clearStatusCache();
  const m = modelOfRows(STRAIGHT_THREE_SIDE);
  const id = idOf(m, STRAIGHT_THREE_SIDE, 'C2');
  const first = statusOf(m, id);
  assert.deepEqual(cacheStats(), { hits: 0, misses: 1 });
  assert.ok(first.nodes > 0);
  const again = statusOf(m, id);
  assert.deepEqual(cacheStats(), { hits: 1, misses: 1 });
  assert.equal(again.nodes, 0);
  assert.equal(again.status, first.status);
  const u = updateModel(m, parseCoord('A9', 9), 1);
  const far = statusOf(u, u.groupAt[parseCoord('C2', 9)]);
  assert.deepEqual(cacheStats(), { hits: 2, misses: 1 });
  assert.equal(far.status, 'unsettled');
});

test('status: maxSteps reads only to the limit, the full read replaces it, the limit is then a hit', () => {
  clearStatusCache();
  const p = fromRows(LONG_KILL);
  const m = buildModel(p);
  const a1 = parseCoord('A1', 11);
  const id = m.groupAt[a1];
  const short = statusOf(m, id, { maxSteps: STEP_LIMIT });
  assert.equal(short.status, 'unknown');
  assert.equal(short.nodes, readLife(p, a1, { maxSteps: STEP_LIMIT, maxNodes: CPU_NODES }).nodes);
  const full = statusOf(m, id);
  assert.deepEqual([full.status, full.by], ['dead', 'life']);
  assert.ok(full.life.depth > STEP_LIMIT, `depth ${full.life.depth}`);
  assert.ok(short.nodes < full.nodes, `short ${short.nodes}, full ${full.nodes}`);
  const before = cacheStats();
  const view = statusOf(m, id, { maxSteps: STEP_LIMIT });
  assert.deepEqual(statsSince(before), { hits: 1, misses: 0 });
  assert.equal(view.status, 'unknown');
  assert.equal(view.life.kill, undefined);
});

test('status: peekStatus answers from the cache only', () => {
  clearStatusCache();
  const m = modelOfRows(STRAIGHT_THREE_SIDE);
  const id = idOf(m, STRAIGHT_THREE_SIDE, 'C2');
  assert.equal(peekStatus(m, id), undefined);
  assert.deepEqual(cacheStats(), { hits: 0, misses: 0 });
  const s = statusOf(m, id);
  assert.equal(peekStatus(m, id).status, s.status);
  assert.equal(peekStatus(m, id).by, s.by);
});

const GAMES = JSON.parse(readFileSync(new URL('./goban-fixture-games.json', import.meta.url), 'utf8'));

/** Every tenth model of a fixture game, kept by updateModel from the start. */
function* tenthModels(g) {
  let m = buildModel({ size: g.size, board: new Uint8Array(g.size * g.size), ko: -1, toPlay: 1, last: PASS });
  for (const [k, mv] of g.moves.entries()) {
    m = updateModel(m, mv, m.pos.toPlay);
    if ((k + 1) % 10 === 0) yield [k, m];
  }
}

const brief = (s) => `${s.status}/${s.by}`;

test('status: a node budget is shared over calls, cut reads are marked and read again with more budget', () => {
  const [, m] = [...tenthModels(GAMES[2])][10];
  const ids = m.groups.filter(Boolean).map((g) => g.id);
  clearStatusCache();
  const budget = { nodes: 50 };
  const cut = ids.map((id) => statusOf(m, id, { budget }));
  const spent = cut.reduce((a, s) => a + s.nodes, 0);
  assert.ok(spent <= 50, `spent ${spent}`);
  assert.equal(budget.nodes, 50 - spent);
  assert.ok(cut.some((s) => s.cut), 'some read was cut');
  for (const s of cut) if (s.cut) assert.equal(s.status, 'unknown');
  const more = ids.map((id) => brief(statusOf(m, id, { budget: { nodes: 1e9 } })));
  clearStatusCache();
  const fresh = ids.map((id) => brief(statusOf(m, id)));
  assert.deepEqual(more, fresh);
});

test('status: over the fixture games the cached status equals a fresh read at every tenth move', () => {
  const opts = { maxSteps: STEP_LIMIT };
  for (const [gi, g] of GAMES.entries()) {
    clearStatusCache();
    const warm = [];
    for (const [k, m] of tenthModels(g)) warm.push([k, m, m.groups.filter(Boolean).map((x) => brief(statusOf(m, x.id, opts)))]);
    for (const [k, m, seen] of warm) {
      clearStatusCache();
      const fresh = buildModel(m.pos, m.captures);
      const want = m.groups.filter(Boolean).map((x) => brief(statusOf(fresh, fresh.groupAt[x.stones[0]], opts)));
      assert.deepEqual(seen, want, `game ${gi} move ${k}`);
    }
  }
});

test('status: the life read starts from the first stone of the group\'s largest chain', () => {
  // Note: C9 is linked to the chain D8-G8 by miai and is the group's lowest stone.
  const rows = ['..X......', '...XXXX..', '..O....O.', '...OOOO..', '.........', '.........', '.........', '.........', '.........'];
  const m = modelOfRows(rows);
  const id = idOf(m, rows, 'C9');
  assert.equal(m.groups[id].stones[0], parseCoord('C9', 9));
  assert.equal(m.groups[id].chains.length, 2);
  clearStatusCache();
  const s = statusOf(m, id);
  assert.deepEqual(s.life, readLife(m.pos, parseCoord('D8', 9)));
});
