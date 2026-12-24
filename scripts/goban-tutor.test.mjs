import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, saveSettings, MemoryStorage } from '../public/goban/js/elo.js';
import { TUTOR_KEY, loadTutorMemory, noteSeen, saveTutorMemory } from '../public/goban/js/tutor/memory.js';
import { renderComment, fadeMs } from '../public/goban/js/tutor/text.js';
import { placeBubble } from '../public/goban/js/tutor/placement.js';
import { createTutorState } from '../public/goban/js/tutor/state.js';
import { BLACK, WHITE } from '../public/goban/js/rules.js';

test('settings: learning defaults to false and round-trips', () => {
  const s = new MemoryStorage();
  assert.equal(loadSettings(s).learning, false);
  saveSettings({ ...loadSettings(s), learning: true }, s);
  assert.equal(loadSettings(s).learning, true);
  for (const bad of ['yes', 1]) {
    saveSettings({ ...loadSettings(s), learning: bad }, s);
    assert.equal(loadSettings(s).learning, false);
  }
});

test('tutor memory: empty by default', () => {
  assert.deepEqual(Object.keys(loadTutorMemory(new MemoryStorage()).seen), []);
});

test('tutor memory: counts survive a reload', () => {
  const s = new MemoryStorage();
  const a = noteSeen(noteSeen(loadTutorMemory(s), 'ladder'), 'ladder');
  const b = noteSeen(a, 'atari');
  assert.equal(a.seen.atari, undefined);
  assert.equal(saveTutorMemory(b, s), true);
  assert.deepEqual({ ...loadTutorMemory(s).seen }, { ladder: 2, atari: 1 });
});

test('tutor memory: junk is dropped', () => {
  const s = new MemoryStorage();
  s.setItem(TUTOR_KEY, '{"seen": {"a": -1, "b": "x", "c": 1.5, "__proto__": 3, "d": 4}}');
  const m = loadTutorMemory(s);
  assert.deepEqual({ ...m.seen }, { d: 4 });
  assert.equal(Object.getPrototypeOf(m.seen), null);
  s.setItem(TUTOR_KEY, '{"seen": [5, 6]}');
  assert.deepEqual({ ...loadTutorMemory(s).seen }, {});
  s.setItem(TUTOR_KEY, '"nonsense"');
  assert.deepEqual({ ...loadTutorMemory(s).seen }, {});
});

// Task 2: comment text

const at = (size, c, r) => (size - r) * size + 'ABCDEFGHJKLMNOPQRST'.indexOf(c);

test('comment text: concept names become italic segments', () => {
  const r = renderComment('*Ladder*: these stones could not escape.', { key: -1, points: [], size: 9, board: [] });
  assert.deepEqual(r.segments, [{ text: 'Ladder', em: true }, { text: ': these stones could not escape.', em: false }]);
  assert.equal(r.plain, 'Ladder: these stones could not escape.');
});

test('comment text: {move} and {points} use board coordinates', () => {
  const r = renderComment('Strong move at {move} protects {points}.', {
    key: at(9, 'E', 5), points: [at(9, 'D', 4), at(9, 'C', 4)], size: 9, board: new Array(81).fill(0),
  });
  assert.equal(r.plain, 'Strong move at E5 protects C4 and D4.');
  const three = renderComment('{points}', { key: -1, points: [at(9, 'E', 5), at(9, 'D', 4), at(9, 'E', 4)], size: 9, board: [] });
  assert.equal(three.plain, 'D4, E4 and E5');
  const one = renderComment('{points}', { key: -1, points: [at(9, 'D', 4)], size: 9, board: [] });
  assert.equal(one.plain, 'D4');
  assert.equal(renderComment('after {move}', { key: -1, points: [], size: 9, board: [] }).plain, 'After that move');
});

test('comment text: more than three points are counted', () => {
  const pts = [0, 1, 2, 3].map((x) => at(9, 'ABCD'[x], 9));
  const board = new Array(81).fill(0);
  for (const p of pts) board[p] = BLACK;
  assert.equal(renderComment('{points} are safe.', { key: -1, points: pts, size: 9, board }).plain, 'The 4 marked stones are safe.');
  board[pts[3]] = 0;
  assert.equal(renderComment('See {points}.', { key: -1, points: pts, size: 9, board }).plain, 'See the 4 marked points.');
});

test('comment text: a lone asterisk stays', () => {
  const r = renderComment('5 * 3', { key: -1, points: [], size: 9, board: [] });
  assert.deepEqual(r.segments, [{ text: '5 * 3', em: false }]);
});

test('comment text: spaced asterisks stay literal', () => {
  const r = renderComment('5 * 3 * 2', { key: -1, points: [], size: 9, board: [] });
  assert.deepEqual(r.segments, [{ text: '5 * 3 * 2', em: false }]);
  assert.deepEqual(renderComment('*x* ok', { key: -1, points: [], size: 9, board: [] }).segments[0], { text: 'X', em: true });
});

test('comment text: markup stays text', () => {
  const r = renderComment('<b>x</b>', { key: -1, points: [], size: 9, board: [] });
  assert.equal(r.plain, '<b>x</b>');
  assert.deepEqual(r.segments, [{ text: '<b>x</b>', em: false }]);
});

test('comment text: fade time grows with length', () => {
  assert.equal(fadeMs(''), 4000);
  assert.equal(fadeMs('x'.repeat(200)), 6000);
  const mid = fadeMs('x'.repeat(60));
  assert.ok(mid > 4000 && mid < 6000);
});

// Task 3: bubble placement

const W = 900;

/** Copy of the BoardView geometry formula. */
function geomFor(size) {
  const pad = Math.round(W * 0.018);
  const B = W - 2 * pad;
  const cell = B / (size - 1 + 2.44);
  return { gx: pad + 1.22 * cell, gy: pad + 1.22 * cell, cell, size, width: W, height: W };
}

const SCREENS = { desktop: { w: 330, h: 95 }, phone: { w: 578, h: 183 } };

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random position plus a highlight: one chain and a point next to it, at most 6 points. */
function randomCase(size, seed) {
  const rand = rng(seed);
  const n = size * size;
  const fill = 0.2 + rand() * 0.4;
  const board = new Array(n).fill(0);
  for (let i = 0; i < n; i++) if (rand() < fill) board[i] = rand() < 0.5 ? BLACK : WHITE;
  const stones = board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const start = stones[Math.floor(rand() * stones.length)] ?? Math.floor(rand() * n);
  const nbrs = (p) => {
    const x = p % size;
    const out = [];
    if (x > 0) out.push(p - 1);
    if (x < size - 1) out.push(p + 1);
    if (p >= size) out.push(p - size);
    if (p < n - size) out.push(p + size);
    return out;
  };
  const chain = [start];
  const seen = new Set(chain);
  for (let i = 0; i < chain.length; i++) {
    for (const q of nbrs(chain[i])) if (!seen.has(q) && board[q] === board[start]) { seen.add(q); chain.push(q); }
  }
  const highlight = chain.slice(0, 5);
  const extra = nbrs(start).find((q) => !seen.has(q));
  if (extra !== undefined) highlight.push(extra);
  return { board, highlight };
}

/** Distance from a point to a rectangle. */
function rectDist(cx, cy, b) {
  const dx = Math.max(b.x - cx, 0, cx - (b.x + b.w));
  const dy = Math.max(b.y - cy, 0, cy - (b.y + b.h));
  return Math.hypot(dx, dy);
}

const centre = (g, p) => ({ x: g.gx + (p % g.size) * g.cell, y: g.gy + Math.floor(p / g.size) * g.cell });

test('placement: never covers a highlighted point', () => {
  for (const [name, box] of Object.entries(SCREENS)) {
    for (const size of [9, 13, 19]) {
      const g = geomFor(size);
      for (let s = 0; s < 200; s++) {
        const { board, highlight } = randomCase(size, s * 7 + size);
        const r = placeBubble(g, highlight, board, box);
        assert.equal(r.fallback, false, `${name} ${size} seed ${s}`);
        for (const p of highlight) {
          const c = centre(g, p);
          assert.ok(rectDist(c.x, c.y, r) >= g.cell * 0.5, `${name} ${size} seed ${s} point ${p}`);
        }
      }
    }
  }
});

test('placement: stays inside the canvas', () => {
  for (const [name, box] of Object.entries(SCREENS)) {
    for (const size of [9, 13, 19]) {
      const g = geomFor(size);
      for (let s = 0; s < 200; s++) {
        const { board, highlight } = randomCase(size, s * 7 + size);
        const r = placeBubble(g, highlight, board, box);
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= W, `${name} ${size} seed ${s}`);
        assert.equal(r.w, box.w);
        assert.equal(r.h, box.h);
      }
    }
  }
});

test('placement: prefers empty board to stones', () => {
  const size = 13;
  const g = geomFor(size);
  const board = new Array(size * size).fill(0);
  for (let y = 0; y < size; y++) for (let x = 0; x < 6; x++) board[y * size + x] = (x + y) % 2 ? BLACK : WHITE;
  const mid = g.gx + 6 * g.cell;
  for (const row of [0, 3, 6, 9, 12]) {
    const r = placeBubble(g, [row * size + 6], board, SCREENS.desktop);
    assert.equal(r.fallback, false);
    // Note: The box may sit above or below the highlight, but never over the stones on the left.
    const covered = board.filter((v, i) => v && centre(g, i).x >= r.x && centre(g, i).x <= r.x + r.w && centre(g, i).y >= r.y && centre(g, i).y <= r.y + r.h);
    // Note: The box starts right of the last stone column's discs (half a cell left of the middle).
    assert.ok(r.x >= mid - g.cell * 0.5 - 1e-6, `row ${row}: box at ${r.x}, middle at ${mid}`);
    assert.equal(covered.length, 0, `row ${row}: box at ${r.x}, middle at ${mid}`);
  }
});

test('placement: stays near the highlight', () => {
  const size = 19;
  const g = geomFor(size);
  const board = new Array(size * size).fill(0);
  const c17 = at(size, 'C', 17);
  const r3 = at(size, 'R', 3);
  const r = placeBubble(g, [c17], board, SCREENS.desktop);
  const bc = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  const d = (p) => Math.hypot(bc.x - centre(g, p).x, bc.y - centre(g, p).y);
  assert.ok(d(c17) < d(r3));
});

test('placement: sits next to the highlight on a busy 19x19 board', () => {
  const size = 19;
  const g = geomFor(size);
  const rand = rng(153);
  const board = Array.from({ length: size * size }, () => (rand() < 0.42 ? (rand() < 0.5 ? BLACK : WHITE) : 0));
  for (const p of [at(size, 'S', 18), at(size, 'D', 2), at(size, 'K', 10), at(size, 'A', 1)]) {
    board[p] = WHITE;
    const r = placeBubble(g, [p], board, SCREENS.desktop);
    const c = centre(g, p);
    const gap = rectDist(c.x, c.y, r);
    assert.equal(r.fallback, false);
    assert.ok(gap >= g.cell * 0.5, `point ${p} covered`);
    assert.ok(gap <= g.cell * 3, `point ${p}: box ${(gap / g.cell).toFixed(1)} cells away`);
  }
});

test('placement: random cases stay within 3 cells of the highlight', () => {
  for (const [name, box] of Object.entries(SCREENS)) {
    for (const size of [9, 13, 19]) {
      const g = geomFor(size);
      for (let s = 0; s < 200; s++) {
        const { board, highlight } = randomCase(size, s * 7 + size);
        const r = placeBubble(g, highlight, board, box);
        const gap = Math.min(...highlight.map((p) => { const c = centre(g, p); return rectDist(c.x, c.y, r); }));
        assert.ok(gap <= g.cell * 3, `${name} ${size} seed ${s}: ${(gap / g.cell).toFixed(1)} cells`);
      }
    }
  }
});

test('placement: no highlight goes top centre', () => {
  const g = geomFor(9);
  const r = placeBubble(g, [], new Array(81).fill(0), SCREENS.desktop);
  assert.equal(r.fallback, false);
  assert.equal(r.x, (W - r.w) / 2);
  assert.ok(r.y < W / 4);
});

test('placement: whole board highlighted is a fallback', () => {
  const g = geomFor(9);
  const all = Array.from({ length: 81 }, (_, i) => i);
  const r = placeBubble(g, all, new Array(81).fill(BLACK), SCREENS.phone);
  assert.equal(r.fallback, true);
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= W);
});

test('placement: PASS and off-board points are ignored', () => {
  const g = geomFor(9);
  const board = new Array(81).fill(0);
  const a = placeBubble(g, [-1, 999], board, SCREENS.desktop);
  assert.deepEqual(a, placeBubble(g, [], board, SCREENS.desktop));
  const b = placeBubble(g, [-1, 40, 999], board, SCREENS.desktop);
  assert.deepEqual(b, placeBubble(g, [40], board, SCREENS.desktop));
});

test('placement: same input, same box', () => {
  const g = geomFor(13);
  const { board, highlight } = randomCase(13, 42);
  assert.deepEqual(placeBubble(g, highlight, board, SCREENS.desktop), placeBubble(g, highlight, board, SCREENS.desktop));
});

test('placement: fast enough', () => {
  const g = geomFor(19);
  const board = new Array(361).fill(BLACK);
  const highlight = [at(19, 'K', 10), at(19, 'L', 10), at(19, 'K', 11)];
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) placeBubble(g, highlight, board, SCREENS.phone);
  assert.ok(performance.now() - t0 < 2000);
});

// Task 4: comment state

test('tutor state: a move is commented on once, also after a reload', () => {
  const a = createTutorState({ human: BLACK });
  assert.equal(a.accept(5), true);
  assert.equal(a.accept(5), false);
  const b = createTutorState({ human: BLACK, saved: JSON.parse(JSON.stringify(a.toJSON())) });
  assert.equal(b.accept(5), false);
});

test('tutor state: mute blocks comments and survives a reload', () => {
  const a = createTutorState({ human: BLACK });
  a.setMuted(true);
  assert.equal(a.muted, true);
  assert.equal(a.accept(3), false);
  const b = createTutorState({ human: BLACK, saved: a.toJSON() });
  assert.equal(b.muted, true);
  assert.equal(b.accept(4), false);
  b.setMuted(false);
  assert.equal(b.accept(4), true);
});

test("tutor state: a comment older than the player's latest move is dropped", () => {
  const s = createTutorState({ human: BLACK });
  s.noteMove(6, BLACK);
  assert.equal(s.accept(5), false);
  assert.equal(s.fresh(5), false);
  assert.equal(s.fresh(6), true);
  assert.equal(s.accept(6), true);
});

test('tutor state: an older comment never replaces a newer one', () => {
  const s = createTutorState({ human: WHITE });
  assert.equal(s.accept(8), true);
  assert.equal(s.accept(7), false);
  assert.equal(s.accept(9), true);
});

test("tutor state: the player's move clears, the CPU's does not", () => {
  const s = createTutorState({ human: WHITE });
  assert.deepEqual(s.noteMove(1, BLACK), { clear: false });
  assert.deepEqual(s.noteMove(2, WHITE), { clear: true });
});

test('tutor state: saved data is written sorted', () => {
  const s = createTutorState({ human: BLACK });
  s.accept(9);
  s.accept(4);
  assert.deepEqual(s.toJSON(), { commented: [9], muted: false });
  const t = createTutorState({ human: BLACK, saved: { commented: [9, 2, 5], muted: false } });
  assert.deepEqual(t.toJSON().commented, [2, 5, 9]);
});

test('tutor state: junk saved data gives an empty state', () => {
  for (const saved of [null, 'x', 7, { commented: 'a' }, { commented: {} }]) {
    const s = createTutorState({ human: BLACK, saved });
    assert.deepEqual(s.toJSON(), { commented: [], muted: false });
  }
  assert.deepEqual(createTutorState({ human: BLACK, saved: { commented: [3, -1, 'b', 1.5] } }).toJSON().commented, [3]);
});

// Overlay: minimal fakes, no browser.
import { createBubble } from '../public/goban/js/tutor/bubble.js';
import { TutorLayer, TONES } from '../public/goban/js/scenes/tutor-layer.js';

function fakeDom() {
  const node = (t) => ({ t, text: '', children: [], set textContent(v) { this.text = v; }, get textContent() { return this.text; } });
  globalThis.document = { createTextNode: (t) => ({ t: 'text', text: t }), createElement: (t) => node(t) };
  const listeners = {};
  globalThis.window = { addEventListener: (n, f) => (listeners[n] = f) };
  const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h });
  const wrap = { getBoundingClientRect: () => rect(10, 20, 450, 450) };
  const el = {
    hidden: true, dataset: {}, style: {}, offsetParent: wrap, children: [],
    replaceChildren(...c) { this.children = c; },
    addEventListener(n, f) { listeners['el:' + n] = f; },
    removeAttribute(n) { if (n === 'tabindex') delete this.tabIndex; },
    getBoundingClientRect: () => rect(0, 0, 100, 40),
  };
  const canvas = { getBoundingClientRect: () => rect(10, 20, 450, 450) };
  return { el, canvas, click: () => listeners['el:click'](), key: (k) => listeners['el:keydown']({ key: k, preventDefault() {} }) };
}
// Note: polling instead of fixed waits keeps the test steady under load.
async function until(f, ms = 5000) {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.ok(f());
}
const geom = { gx: 50, gy: 50, cell: 40, size: 9, width: 900, height: 900 };

test('bubble: fills text and em nodes, sets tone, places inside the wrap', () => {
  const { el, canvas } = fakeDom();
  const b = createBubble(el, canvas);
  b.show({ segments: [{ text: 'A ', em: false }, { text: 'ladder', em: true }], tone: 'miss', ms: 20, geometry: geom, highlight: [], board: new Array(81).fill(0) });
  assert.equal(el.hidden, false);
  assert.equal(el.dataset.tone, 'miss');
  assert.deepEqual(el.children.map((c) => [c.t, c.text]), [['text', 'A '], ['em', 'ladder']]);
  const box = placeBubble(geom, [], new Array(81).fill(0), { w: 200, h: 80 });
  assert.equal(el.style.left, `${box.x / 2}px`);
  assert.equal(el.style.top, `${box.y / 2}px`);
  assert.equal(el.style.width, '100px');
  assert.equal(el.tabIndex, 0);
  b.hide();
});

test('bubble: hides after ms and calls onDone once; click pins, second click hides', async () => {
  const { el, canvas, click } = fakeDom();
  const b = createBubble(el, canvas);
  let done = 0;
  const args = { segments: [{ text: 'x', em: false }], tone: 'event', ms: 30, geometry: geom, highlight: [], board: [], onDone: () => done++ };
  b.show(args);
  await until(() => el.hidden);
  assert.equal(done, 1);
  b.show(args);
  click();
  assert.equal(b.pinned, true);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(el.hidden, false);
  click();
  assert.equal(b.pinned, false);
  assert.equal(done, 2);
  await until(() => el.hidden);
});

test('tutor layer: ring on stones, square on empties, triangle on key', () => {
  const calls = [];
  const g = new Proxy({}, { get: (_, k) => (k === 'setDepth' || k === 'setAlpha' ? () => g : (...a) => calls.push([k, ...a])) });
  const scene = { add: { graphics: () => g }, scale: { width: 900, height: 900 } };
  const view = { cell: 40, size: 9, gx: 50, gy: 50, xy: (p) => ({ x: 50 + (p % 9) * 40, y: 50 + Math.floor(p / 9) * 40 }) };
  const layer = new TutorLayer(scene, view);
  const board = new Array(81).fill(0);
  board[10] = 1;
  layer.show({ tone: 'praise', points: [10, 11, 10], key: 12, board });
  const names = calls.map((c) => c[0]);
  assert.equal(names.filter((n) => n === 'strokeCircle').length, 1);
  assert.equal(names.filter((n) => n === 'strokeRect').length, 1);
  assert.equal(names.filter((n) => n === 'strokeTriangle').length, 1);
  assert.deepEqual(calls.find((c) => c[0] === 'lineStyle'), ['lineStyle', 2.4, TONES.praise, 1]);
  assert.deepEqual(layer.geometry(), { gx: 50, gy: 50, cell: 40, size: 9, width: 900, height: 900 });
});

test('bubble: a second show measures at left 0 with a free width', () => {
  const { el, canvas } = fakeDom();
  const seen = [];
  const rect = el.getBoundingClientRect;
  el.getBoundingClientRect = () => (seen.push([el.style.left, el.style.top, el.style.width]), rect());
  const b = createBubble(el, canvas);
  const args = { segments: [{ text: 'x', em: false }], tone: 'event', ms: 5000, geometry: geom, highlight: [], board: [] };
  b.show(args);
  b.show(args);
  assert.deepEqual(seen.filter((_, i) => i % 2 === 1).map((s) => s.slice(0, 1)), [['0px']]);
  assert.deepEqual(seen[seen.length - 1], ['0px', '0px', '']);
  b.hide();
});

test('bubble: a stale close timer cannot hide a newer bubble; replaced onDone fires once', async () => {
  const { el, canvas } = fakeDom();
  const b = createBubble(el, canvas);
  let first = 0;
  const base = { segments: [{ text: 'x', em: false }], tone: 'event', ms: 5000, geometry: geom, highlight: [], board: [] };
  b.show({ ...base, onDone: () => first++ });
  b.hide();
  assert.equal(first, 1);
  b.show(base);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(el.hidden, false);
  let second = 0;
  b.show({ ...base, onDone: () => second++ });
  let third = 0;
  b.show({ ...base, onDone: () => third++ });
  assert.equal(second, 1);
  assert.equal(third, 0);
  assert.equal(first, 1);
  b.hide();
  assert.equal(third, 1);
});

test('bubble: Enter and Space pin and unpin like a click', () => {
  const { el, canvas, key } = fakeDom();
  const b = createBubble(el, canvas);
  b.show({ segments: [{ text: 'x', em: false }], tone: 'event', ms: 5000, geometry: geom, highlight: [], board: [] });
  key('a');
  assert.equal(b.pinned, false);
  key('Enter');
  assert.equal(b.pinned, true);
  key(' ');
  assert.equal(b.pinned, false);
  b.hide();
});

// ---- Task 5: analysis worker ----
import { Game as AGame, EMPTY as AEMPTY } from '../public/goban/js/rules.js';
import { analyse, chooseMove as aChooseMove } from '../public/goban/js/ai.js';
import { createAnalyst } from '../public/goban/js/tutor/analysis.js';

/** Builds a game from rows ('X' black, 'O' white, '.' empty); rows[0] is the top edge. */
function analysisRows(rows, toPlay = BLACK) {
  const size = rows.length;
  const g = new AGame(size);
  rows.forEach((row, y) => {
    [...row].forEach((c, x) => {
      g.board[y * size + x] = c === 'X' ? BLACK : c === 'O' ? WHITE : AEMPTY;
    });
  });
  g.toPlay = toPlay;
  return g;
}

test('analysis: ownership follows a settled position', () => {
  // Note: Walls on C and G, not D and F: 1500 random playouts do not settle regions three or four points wide.
  const row = '..X...O..';
  const g = analysisRows(Array(9).fill(row));
  const r = analyse(g, { playouts: 1500, timeMs: 2000 });
  assert.equal(r.ownership.length, 81);
  assert.ok(r.ownership instanceof Float32Array);
  assert.ok(r.ownership[4 * 9 + 0] > 0.8, `A5 ${r.ownership[36]}`);
  assert.ok(r.ownership[4 * 9 + 8] < -0.8, `J5 ${r.ownership[44]}`);
  for (const v of r.ownership) assert.ok(v >= -1 && v <= 1);
});

test('analysis: win rate is for Black', () => {
  const rows = Array(9).fill('......X.O');
  for (const toPlay of [BLACK, WHITE]) {
    const r = analyse(analysisRows(rows, toPlay), { playouts: 1500, timeMs: 2000 });
    assert.ok(r.winrate > 0.8, `toPlay ${toPlay}: ${r.winrate}`);
  }
});

test('analysis: keeps to its time budget', () => {
  const g = new AGame(19);
  let s = 12345;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  let played = 0;
  while (played < 40) {
    const p = Math.floor(rnd() * 361);
    if (g.isLegal(p) && g.play(p)) played++;
  }
  const t0 = performance.now();
  const r = analyse(g, { timeMs: 200 });
  assert.ok(performance.now() - t0 < 400, `took ${performance.now() - t0} ms`);
  assert.ok(r.playouts > 0);
});

test('analysis: leaves the game and the CPU unchanged', () => {
  const g = new AGame(9);
  for (const p of [40, 30, 50, 32]) g.play(p);
  const before = aChooseMove(g, 1, { seed: 3 }).move;
  const board = g.board.slice();
  const moves = g.moves.length;
  analyse(g, { playouts: 300, timeMs: 300 });
  assert.equal(aChooseMove(g, 1, { seed: 3 }).move, before);
  assert.deepEqual([...g.board], [...board]);
  assert.equal(g.moves.length, moves);
});

test('analysis: a finished game answers even and empty', () => {
  const g = new AGame(9);
  g.over = true;
  const r = analyse(g);
  assert.equal(r.winrate, 0.5);
  assert.equal(r.playouts, 0);
  assert.ok(r.ownership.every((v) => v === 0));
});

/** Fake worker: records messages, answers on demand. */
function fakeWorkerFactory() {
  const f = { made: 0, sent: [], w: null };
  f.make = () => {
    f.made++;
    f.w = {
      onmessage: null,
      onerror: null,
      terminated: false,
      postMessage(m) { f.sent.push(m); },
      terminate() { this.terminated = true; },
    };
    return f.w;
  };
  f.answer = (i) => {
    const m = f.sent[i];
    f.w.onmessage({ data: { type: 'analysis', id: m.id, moveNo: m.moveNo, winrate: 0.5, ownership: new Float32Array(4) } });
  };
  return f;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('analyst: one in flight, the newest waiting request wins', async () => {
  const f = fakeWorkerFactory();
  const a = createAnalyst(f.make);
  const p4 = a.request({}, 4);
  const p5 = a.request({}, 5);
  const p6 = a.request({}, 6);
  assert.equal(await p5, null);
  assert.equal(f.sent.length, 1);
  f.answer(0);
  assert.equal((await p4).moveNo, 4);
  await tick();
  assert.equal(f.sent.length, 2);
  f.answer(1);
  assert.equal((await p6).moveNo, 6);
  assert.equal(f.sent.length, 2);
});

test('analyst: a broken worker answers null and is not retried', async () => {
  let made = 0;
  const a = createAnalyst(() => { made++; throw new Error('no worker'); });
  assert.equal(await a.request({}, 1), null);
  assert.equal(await a.request({}, 2), null);
  assert.equal(made, 1);
});

test('analyst: a worker error ends all requests with null', async () => {
  const f = fakeWorkerFactory();
  const a = createAnalyst(f.make);
  const p1 = a.request({}, 1);
  const p2 = a.request({}, 2);
  f.w.onerror({ message: 'boom' });
  assert.equal(await p1, null);
  assert.equal(await p2, null);
  assert.equal(await a.request({}, 3), null);
  assert.equal(f.made, 1);
});

test('analyst: an error message from the worker ends the request, dispose answers null', async () => {
  const f = fakeWorkerFactory();
  const a = createAnalyst(f.make);
  const p1 = a.request({}, 1);
  f.w.onmessage({ data: { type: 'error', id: f.sent[0].id, message: 'x' } });
  assert.equal(await p1, null);
  const b = createAnalyst(f.make);
  const q = b.request({}, 1);
  b.dispose();
  assert.equal(await q, null);
  assert.equal(f.w.terminated, true);
  assert.equal(await b.request({}, 2), null);
});

/* ------------------------------------------------------------------ */
/* Task 7: controller */

import { createTutor } from '../public/goban/js/tutor/tutor.js';
import { TUTOR_KEY as TKEY } from '../public/goban/js/tutor/memory.js';
import { MemoryStorage as TStorage } from '../public/goban/js/elo.js';

function fakeAnalyst() {
  const calls = [];
  return {
    calls,
    request(game, moveNo) {
      calls.push(moveNo);
      return Promise.resolve({ moveNo, winrate: 0.6, ownership: new Float32Array(game.size * game.size) });
    },
    dispose() {},
  };
}

function fakeScene() {
  const log = [];
  return {
    log,
    tutorLayer: {
      show: (m) => log.push(['show', m]),
      fade: () => log.push(['fade']),
      clear: () => log.push(['clear']),
      geometry: () => ({ gx: 0, gy: 0, cell: 10, size: 9, width: 100, height: 100 }),
    },
  };
}

const tick7 = () => new Promise((r) => setTimeout(r, 0));
const C = (text = 'Good shape at {move}.') => ({ tone: 'praise', conceptId: null, text, points: [], key: -1 });

test('tutor: inactive with Learning Mode off; no analysis, no comments, nothing saved', async () => {
  const an = fakeAnalyst();
  let chosen = 0;
  const t = createTutor({ storage: new TStorage(), analyst: an, choose: () => { chosen++; return C(); } });
  const g = new AGame(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: false });
  t.attach(fakeScene());
  g.play(40);
  t.afterMove(g);
  await tick7();
  assert.equal(chosen, 0);
  assert.deepEqual(an.calls, []);
  assert.equal(t.showComment(C()), false);
  assert.equal(t.toJSON(), undefined);
});

test('tutor: a chosen comment is shown once, marks drawn, seen raised, onChange called', async () => {
  const an = fakeAnalyst();
  const storage = new TStorage();
  let changes = 0;
  let ctxSeen = null;
  const t = createTutor({
    storage, analyst: an, onChange: () => changes++,
    choose: (ctx) => { ctxSeen = ctx; return { ...C(), conceptId: 'ladder', points: [40], key: 40 }; },
  });
  const g = new AGame(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  const scene = fakeScene();
  t.attach(scene);
  g.play(40);
  t.afterMove(g);
  await tick7();
  assert.equal(ctxSeen.moveNo, 1);
  assert.equal(ctxSeen.color, BLACK);
  assert.equal(ctxSeen.human, BLACK);
  const a = await ctxSeen.analysis(1);
  assert.equal(a.winrate, 0.6);
  assert.equal(await ctxSeen.analysis(0), null);
  assert.equal(t.analysisAt(1).winrate, 0.6);
  assert.equal(t.analysisAt(0), null);
  assert.ok(scene.log.some(([k, m]) => k === 'show' && m.key === 40 && m.tone === 'praise'));
  assert.equal(changes, 1);
  assert.deepEqual(JSON.parse(storage.getItem(TKEY)).seen, { ladder: 1 });
  assert.deepEqual(t.toJSON(), { commented: [1], muted: false });
  assert.equal(t.showComment({ ...C(), moveNo: 1 }), false);
});

test("tutor: a comment that arrives after the player's next move is dropped", async () => {
  let release;
  const t = createTutor({
    storage: new TStorage(), analyst: fakeAnalyst(),
    choose: ({ moveNo }) => (moveNo === 1 ? new Promise((r) => { release = () => r(C()); }) : null),
  });
  const g = new AGame(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  g.play(40);
  t.afterMove(g);
  g.play(41);
  t.afterMove(g);
  g.play(30);
  t.afterMove(g);
  release();
  await tick7();
  assert.deepEqual(t.toJSON().commented, []);
});

test('tutor: reload keeps mute and the moves already commented on; old saves load', () => {
  const g = new AGame(9, 6.5);
  g.play(40);
  g.play(41);
  const t = createTutor({ storage: new TStorage(), analyst: fakeAnalyst() });
  t.begin({ game: g, human: BLACK, saved: { commented: [2], muted: false }, enabled: true });
  assert.equal(t.showComment(C()), false);
  t.begin({ game: g, human: BLACK, saved: { commented: [], muted: true }, enabled: true });
  assert.equal(t.showComment(C()), false);
  assert.deepEqual(t.toJSON(), { commented: [], muted: true });
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  assert.equal(t.showComment(C()), true);
});

test('tutor: muted games ask for no analysis; a finished game hides the marks', async () => {
  const an = fakeAnalyst();
  const t = createTutor({ storage: new TStorage(), analyst: an, choose: () => C() });
  const g = new AGame(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: { muted: true }, enabled: true });
  g.play(40);
  t.afterMove(g);
  await tick7();
  assert.deepEqual(an.calls, []);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  const scene = fakeScene();
  t.attach(scene);
  g.pass();
  g.pass();
  t.afterMove(g);
  await tick7();
  assert.deepEqual(an.calls, []);
  assert.ok(scene.log.some(([k]) => k === 'clear'));
});

test('tutor: end() drops a comment still on its way', async () => {
  let release;
  const t = createTutor({ storage: new TStorage(), analyst: fakeAnalyst(), choose: () => new Promise((r) => { release = () => r(C()); }) });
  const g = new AGame(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
  g.play(40);
  t.afterMove(g);
  t.end();
  release();
  await tick7();
  assert.deepEqual(t.toJSON().commented, []);
  assert.equal(t.showComment(C()), false);
});

test('tutor: demo mode comments on every stone with its chain, cycling the tones', async () => {
  const t = createTutor({ storage: new TStorage(), analyst: fakeAnalyst(), debug: true });
  assert.equal(globalThis.gobanTutor, t);
  const g = new AGame(9, 6.5);
  t.begin({ game: g, human: BLACK, saved: undefined, enabled: false });
  const scene = fakeScene();
  t.attach(scene);
  const tones = [];
  for (const p of [40, 0, 41, 1]) {
    g.play(p);
    t.afterMove(g);
    await tick7();
  }
  for (const [k, m] of scene.log) if (k === 'show') tones.push(m.tone);
  assert.deepEqual(tones, ['praise', 'miss', 'event', 'praise']);
  const shows = scene.log.filter(([k]) => k === 'show').map(([, m]) => m);
  assert.deepEqual([...shows[2].points].sort((a, b) => a - b), [40, 41]);
  assert.equal(shows[2].key, 41);
  delete globalThis.gobanTutor;
});

test("tutor: a comment shown over a bubble still up keeps its own marks", async () => {
  const { el, canvas } = fakeDom();
  globalThis.document.getElementById = (id) => (id === 'tutorBubble' ? el : null);
  try {
    const t = createTutor({ storage: new TStorage(), analyst: fakeAnalyst() });
    const g = new AGame(9, 6.5);
    t.begin({ game: g, human: BLACK, saved: undefined, enabled: true });
    const scene = { ...fakeScene(), game: { canvas } };
    t.attach(scene);
    g.play(40);
    assert.equal(t.showComment({ ...C(), points: [40], key: 40 }), true);
    g.play(41);
    assert.equal(t.showComment({ ...C(), points: [41], key: 41 }), true);
    const kinds = scene.log.map(([k]) => k);
    assert.equal(kinds.lastIndexOf('fade') < kinds.lastIndexOf('show'), true);
    // Note: the newest bubble's own close must still fade its marks.
    t.end();
    const after = scene.log.map(([k]) => k);
    assert.ok(after.lastIndexOf('fade') > after.lastIndexOf('show'));
  } finally {
    delete globalThis.document.getElementById;
  }
});
