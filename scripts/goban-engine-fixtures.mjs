/**
 * Shared helpers of the engine's test files (goban-engine.test.mjs: hot tests, goban-engine-slow.test.mjs: the rest).
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { LEVELS, KIT } from '../public/goban/js/ai.js';
import { Game, createTopology, createScratch, playOnBoard } from '../public/goban/js/rules.js';
import { bensonMask } from '../public/goban/js/engine/playout.js';
import { chainBoard } from '../public/goban/js/engine/chains.js';
import { searchTree } from '../public/goban/js/engine/search.js';

/** Level 5 with small searches, so a test stays fast. */
export const L5 = { ...LEVELS[4], playouts: 500 };

/** A budget of exactly `n` simulations. */
export const sims = (n) => ({ unit: 'sims', nominal: n, max: n });

/** Seeded options of a position id. */
export const opts = (id) => ({ seed: 7000 + id, gameSeed: 7000 + id });

/** True when `r.move` is a pass, a resignation or a move the engine may pick in `game`. */
export const isPick = (game, r) => r.move === KIT.PASS || r.move === 'resign' || !!KIT.tryMove(game, r.move, game.toPlay);

/** A seeded random mid-game position: `moves` random legal plays. */
export function randomGame(size, moves, seed) {
  const rng = KIT.makeRng(seed);
  const g = new Game(size);
  for (let k = 0; k < moves; k++) {
    for (let tries = 0; tries < 50; tries++) if (g.play((rng() * size * size) | 0).ok) break;
  }
  return g;
}

/** A 9x9 game between two levels of an earlier engine (2026-12-17), move by move. */
const GAME_9 = [40, 49, 59, 50, 48, 39, 51, 42, 41, 58, 33, 32, 31, 30, 22, 60, 43, 47, 57, 68, 67, 59, 65, 76, 37, 56, 66, 64, 74, 73, 21, 20, 29, 38, 28, 10, 19, 11, 46, 55, 9, 45, 18, 52, 36, 44, 53, 42, 35, 23, 51, 0, 1, 42, 24, 14, 51, 2, 54, 42, 3, 0, 12, 51, 16, 13, 1, 25, 15, 26, 34, 62, 63];

/**
 * The first `plies` moves of the recorded 9x9 game.
 * @param {number} plies
 * @param {{pass?: boolean}} [o] `pass` adds a final pass
 * @returns {Game}
 */
export function realGame(plies, o = {}) {
  const g = new Game(9);
  for (const m of GAME_9.slice(0, plies)) assert.ok(g.play(m).ok, `game move ${m}`);
  if (o.pass) g.pass();
  return g;
}

let golden = null;
/**
 * A position of the golden file (goban-engine-golden.json, read only) by the start of its name, e.g. `suite 19x19 1`: the
 * suite positions are from real games.
 * @param {string} name
 * @returns {Game}
 */
export function goldenGame(name) {
  golden ??= JSON.parse(fs.readFileSync(new URL('./goban-engine-golden.json', import.meta.url), 'utf8'));
  const c = golden.find((x) => x.name.startsWith(`${name} seed`));
  assert.ok(c, `golden position ${name}`);
  const g = new Game(c.size, 6.5);
  for (const m of c.moves) assert.ok(g.play(m).ok, `golden move ${m}`);
  return g;
}

/**
 * A game with the stones of `rows` ('X' Black, 'O' White, '.' empty, top row first) set on the board, no moves played, and
 * `toPlay` to move.
 * @param {string[]} rows
 * @param {1|2} toPlay
 * @returns {Game}
 */
export function gameFromRows(rows, toPlay) {
  const size = rows.length;
  const g = new Game(size, 6.5);
  rows.forEach((row, y) => [...row].forEach((ch, x) => { g.board[y * size + x] = ch === 'X' ? 1 : ch === 'O' ? 2 : 0; }));
  g.toPlay = toPlay;
  return g;
}

/** A game with the stones of `rows` (top row first, X black, O white), set by plays and passes. */
export function gameByPlays(rows) {
  const size = rows.length;
  const g = new Game(size);
  const stones = [];
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch !== '.' && stones.push([y * size + x, ch === 'X' ? 1 : 2])));
  for (const [idx, color] of stones) {
    if (g.toPlay !== color) g.pass();
    assert.ok(g.play(idx).ok, `stone ${idx}`);
  }
  return g;
}

/**
 * Rows of a board of `size` with a Black group of two one-point eyes in the lower left corner, walled in by White: the eyes
 * are the points 1 and 3 of the last row.
 */
export function twoEyeRows(size) {
  const rows = Array.from({ length: size }, () => '.'.repeat(size));
  const pad = (s) => s + '.'.repeat(size - s.length);
  rows[size - 3] = pad('OOOOOOO');
  rows[size - 2] = pad('XXXXXXO');
  rows[size - 1] = pad('X.X.XXO');
  return rows;
}

/** A 9x9 game where Black has just taken a ko: White, to move, may not retake at point 39. */
export function koGame() {
  const g = new Game(9);
  // Note: Black stones at (2,4), (3,3), (3,5); White at (3,4), (4,3), (5,4), (4,5); Black's (4,4) then takes the stone at (3,4).
  for (const [x, y] of [[2, 4], [3, 4], [3, 3], [4, 3], [3, 5], [5, 4], [0, 0], [4, 5], [4, 4]]) assert.ok(g.play(y * 9 + x).ok, `ko move ${x},${y}`);
  assert.equal(g.ko, 39);
  return g;
}

/** The idx of the last move, as the search reads it. */
export const lastOf = (game) => (game.lastMove && game.lastMove.idx >= 0 ? game.lastMove.idx : -1);

/** A clock that jumps `step` ms at every reading. */
export const jumpClock = (step) => { let t = 0; return () => (t += step); };

/**
 * A search of `game` on the shared context with a seeded random source.
 * @param {Game} game
 * @param {{sims?: number, allowPass?: boolean, rootPriors?: Map<number, [number, number]>, time?: object}} [over]
 *   `sims` defaults to 60; `time` defaults to a budget of exactly `sims` simulations
 * @param {number} [seed]
 * @param {object} [kit]
 * @returns {ReturnType<typeof searchTree>}
 */
export function searchWith(game, over = {}, seed = 3, kit = KIT) {
  const ctx = KIT.getContext(game.size);
  ctx.rng = KIT.makeRng(seed);
  ctx.komi = game.komi;
  const n = over.sims ?? 60;
  const run = { sims: n, allowPass: false, rootPriors: undefined, time: { unit: 'sims', nominal: n, max: n, floor: n }, ...over };
  const found = searchTree(game, ctx, kit, run);
  ctx.rng = Math.random;
  return found;
}

/**
 * A playout of the incremental board that first sets `ctx.board` to the game position and recounts its chains.
 * @param {Game} game
 * @param {Uint8Array|null} [mask] points the playout never plays
 * @returns {{ctx: object, cb: ReturnType<typeof chainBoard>, play: (last?: number, own?: boolean) => number}}
 */
export function chainPlayout(game, mask = null) {
  const ctx = KIT.getContext(game.size);
  const cb = chainBoard(KIT, ctx);
  const fn = cb.makePlayout(mask);
  const play = (last = lastOf(game), own = true) => {
    ctx.board.set(game.board);
    cb.reset(ctx.board);
    ctx.seqLen = 0;
    return fn(ctx, game.toPlay, game.ko, last, own);
  };
  return { ctx, cb, play };
}

/**
 * Runs `count` playouts of the incremental board from the game position with one seeded rng.
 * @returns {{scores: number[], seqs: string[], next: number, own: number}} the scores, the move sequences, the next
 *   random draw and the summed ownership counts
 */
export function runPlayouts(game, seed, count, mask = null, last = lastOf(game)) {
  const { ctx, play } = chainPlayout(game, mask);
  ctx.komi = game.komi;
  ctx.rng = KIT.makeRng(seed);
  ctx.ownB.fill(0);
  ctx.ownW.fill(0);
  ctx.ownCount = 0;
  const scores = [];
  const seqs = [];
  for (let i = 0; i < count; i++) {
    scores.push(play(last, true));
    seqs.push(Array.from(ctx.seqIdx.subarray(0, ctx.seqLen)).join(',') + '/' + Array.from(ctx.seqColor.subarray(0, ctx.seqLen)).join(''));
  }
  const next = ctx.rng();
  let own = 0;
  for (let p = 0; p < ctx.n; p++) own += ctx.ownB[p] * 3 + ctx.ownW[p];
  ctx.rng = Math.random;
  return { scores, seqs, next, own };
}

/** The moves of a `runPlayouts` sequence string. */
export const movesOf = (seq) => seq.split('/')[0].split(',').filter((m) => m !== '').map(Number);

/** The first move of each of `count` playouts that start after the move `last`, -1 for a pass. */
export function firstMoves(game, last, count, seed = 1) {
  return runPlayouts(game, seed, count, null, last).seqs.map((s) => movesOf(s)[0] ?? -1);
}

/**
 * The chains of a board by flood fill, as the truth the incremental chains are checked against.
 * @returns {{head: Int32Array, chains: Map<number, {stones: number[], libs: Set<number>}>}} `head[p]`: the first stone of p's chain, -1 on an empty point
 */
export function chainTruth(board, size) {
  const { nbr } = createTopology(size);
  const head = new Int32Array(size * size).fill(-1);
  const chains = new Map();
  for (let p0 = 0; p0 < size * size; p0++) {
    if (board[p0] === 0 || head[p0] >= 0) continue;
    const stones = [p0];
    const libs = new Set();
    head[p0] = p0;
    for (let i = 0; i < stones.length; i++) {
      for (let k = stones[i] * 4; k < stones[i] * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (board[q] === 0) libs.add(q);
        else if (board[q] === board[p0] && head[q] < 0) {
          head[q] = p0;
          stones.push(q);
        }
      }
    }
    chains.set(p0, { stones, libs });
  }
  return { head, chains };
}

/** Asserts that the incremental chains `cb` (chains.js `chainBoard`) equal a from-scratch recount of `board`. */
export function assertChains(cb, board, size, what) {
  const { head, chains } = chainTruth(board, size);
  for (let p = 0; p < board.length; p++) {
    if (board[p] === 0) assert.equal(cb.id[p], -1, `${what}: empty point ${p} has a chain`);
    else assert.equal(cb.id[p], cb.id[head[p]], `${what}: stone ${p} is not in the chain of ${head[p]}`);
  }
  assert.equal(new Set([...chains.keys()].map((h) => cb.id[h])).size, chains.size, `${what}: two chains share an id`);
  for (const [h, { stones, libs }] of chains) {
    const g = cb.id[h];
    const sum = [...libs].reduce((a, q) => a + q, 0);
    const sq = [...libs].reduce((a, q) => a + q * q, 0);
    assert.deepEqual([cb.libs[g], cb.sum[g], cb.sq[g], cb.cnt[g]], [libs.size, sum, sq, stones.length], `${what}: chain of ${h}`);
    const listed = [];
    for (let r = g, i = 0; i <= stones.length; i++, r = cb.next[r]) {
      if (i > 0 && r === g) break;
      listed.push(r);
    }
    assert.deepEqual(listed.sort((a, b) => a - b), stones.slice().sort((a, b) => a - b), `${what}: stone list of ${h}`);
  }
}

/**
 * Plays a seeded random game move by move on two boards, rules.js `playOnBoard` and the incremental `cb.play`, and asserts
 * the same return value, captured stones in order, ko point and board after every try, illegal ones included.
 * `each(board, toPlay, ko, last, move)` runs after every legal move.
 * @returns {{captures: number, big: number, kos: number, illegal: number}} what the game covered (`big`: captures of 4+ stones)
 */
export function twinGame(cb, size, moves, seed, each = () => {}) {
  const rng = KIT.makeRng(seed);
  const n = size * size;
  const a = new Uint8Array(n);
  const b = new Uint8Array(n);
  const sa = createScratch(size);
  const sb = createScratch(size);
  cb.reset(b);
  const seen = { captures: 0, big: 0, kos: 0, illegal: 0 };
  let c = 1;
  let ko = -1;
  let last = -1;
  for (let i = 0; i < moves; i++) {
    const p = (rng() * n) | 0;
    const ra = playOnBoard(a, sa, p, c, ko);
    const rb = cb.play(b, sb, p, c, ko);
    const what = `size ${size} seed ${seed} move ${i} at ${p}`;
    assert.equal(rb, ra, what);
    assert.deepEqual(b, a, what);
    if (ra < 0) {
      seen.illegal++;
      continue;
    }
    assert.deepEqual(Array.from(sb.captured.subarray(0, sb.capturedCount)), Array.from(sa.captured.subarray(0, sa.capturedCount)), what);
    assert.equal(sb.ko, sa.ko, what);
    if (ra > 0) seen.captures++;
    if (ra >= 4) seen.big++;
    if (sa.ko >= 0) seen.kos++;
    ko = sa.ko;
    last = p;
    c = 3 - c;
    each(b, c, ko, last, i);
  }
  return seen;
}

/**
 * Asserts that the walk-free `libsAfter`, `prior` and `acceptable` of `cb` equal those of ai.js `KIT` on every empty point,
 * for both colours. `acceptable` draws a random number for a lone stone in self-atari, so both sides get the same seed.
 */
export function assertQueries(cb, board, size, ko, last, what) {
  const ctx = KIT.getContext(size);
  const kept = ctx.rng;
  const mine = { chainSize: -1, rng: null };
  const n = size * size;
  let stones = 0;
  for (let p = 0; p < n; p++) if (board[p] !== 0) stones++;
  const crowded = stones > n * 0.15;
  for (let p = 0; p < n; p++) {
    if (board[p] !== 0) continue;
    for (const c of [1, 2]) {
      for (const max of [1, 2, 3]) {
        const ref = KIT.libsAfter(ctx, board, p, c, max);
        const got = cb.libsAfter(mine, board, p, c, max);
        assert.equal(got, ref, `${what}: libsAfter ${p} colour ${c} max ${max}`);
        if (ref < max) assert.equal(mine.chainSize, ctx.chainSize, `${what}: chain size ${p} colour ${c} max ${max}`);
      }
      for (const seed of [1, 2, 3]) {
        ctx.rng = KIT.makeRng(seed * 1000 + p);
        mine.rng = KIT.makeRng(seed * 1000 + p);
        assert.equal(cb.acceptable(mine, board, p, c), KIT.acceptable(ctx, board, p, c), `${what}: acceptable ${p} colour ${c}`);
        assert.equal(mine.rng(), ctx.rng(), `${what}: draws of acceptable ${p} colour ${c}`);
      }
      if (KIT.libsAfter(ctx, board, p, c, 1) === 0) continue;
      assert.deepEqual(cb.prior(ctx, board, p, c, last, crowded), KIT.prior(ctx, board, p, c, last, crowded), `${what}: prior ${p} colour ${c}`);
    }
  }
  ctx.rng = kept;
}

/**
 * Asserts that a playout record is a legal game: replays the moves of the context's sequence from `game.board` with
 * rules.js `playOnBoard` (ko left out, since the record holds no passes) and compares the end board and the chains.
 * @returns {number} the captures of the replay
 */
export function assertReplay(game, ctx, cb, what) {
  const b = Uint8Array.from(game.board);
  const s = createScratch(game.size);
  let captures = 0;
  for (let i = 0; i < ctx.seqLen; i++) {
    const r = playOnBoard(b, s, ctx.seqIdx[i], ctx.seqColor[i], -1);
    assert.ok(r >= 0, `${what}: move ${i} at ${ctx.seqIdx[i]} is illegal`);
    if (r > 0) captures++;
  }
  assert.deepEqual(ctx.board, b, `${what}: end board`);
  assertChains(cb, ctx.board, game.size, what);
  return captures;
}

/**
 * A white group on the bottom edge of a 19x19 board, sealed in by Black, with one eye space.
 * @param {string[]} eye the eye space, the last row on the edge: `.` empty, `X` a black stone inside, a space is no part of it
 * @returns {{game: Game, white: number}} `white`: a stone of the group
 */
export function sealedEye(eye) {
  const size = 19, inside = new Map();
  eye.forEach((row, i) => [...row].forEach((ch, x) => { if (ch !== ' ') inside.set((size - eye.length + i) * size + 6 + x, ch === 'X' ? 1 : 0); }));
  const ring = (points, taken) => {
    const out = new Set();
    for (const p of points) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = (p % size) + dx, y = ((p / size) | 0) + dy;
          if (x >= 0 && y >= 0 && x < size && y < size && !taken.has(y * size + x)) out.add(y * size + x);
        }
      }
    }
    return out;
  };
  const white = ring(inside.keys(), inside), black = ring(white, new Set([...inside.keys(), ...white]));
  const game = new Game(size, 6.5);
  for (const [p, v] of inside) game.board[p] = v;
  for (const p of white) game.board[p] = 2;
  for (const p of black) game.board[p] = 1;
  return { game, white: [...white][0] };
}

/** The share of `count` playouts, `first` to move, after which the white group of `sealedEye(eye)` still stands. */
export function survival(eye, first, count = 400) {
  const { game, white } = sealedEye(eye);
  game.toPlay = first;
  const { ctx, play } = chainPlayout(game, bensonMask(game));
  ctx.komi = 6.5;
  ctx.rng = KIT.makeRng(3);
  let alive = 0;
  for (let i = 0; i < count; i++) {
    play(-1, false);
    if (ctx.board[white] === 2) alive++;
  }
  ctx.rng = Math.random;
  return alive / count;
}
