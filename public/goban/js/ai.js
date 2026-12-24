/**
 * CPU player for goban: the board context, the fast playouts, the node priors and the Japanese-count readings that the engine
 * (engine/) builds on, the levels, and the entry points `chooseMove`, `estimateDead` and `analyse`.
 * Pure module with no DOM access; runs in node, the browser and the module worker.
 */
import { BLACK, EMPTY, PASS, WHITE, createScratch, createTopology, playOnBoard } from './rules.js';
import { scoreJapanese } from './scoring.js';
import { planMove, missedFor } from './cpu-priors.js';
import { chooseMove as chooseEngineMove } from './engine/choose.js';
import { searchTree } from './engine/search.js';

/**
 * Playing levels, all on the same engine. `playouts` is the move's budget in simulations, or the hard cap for a level with
 * `clock` (which plays on the size's clock, engine/time.js); `time` (ms per board size, the same on every level) and `playouts` set the weight
 * of the root priors (cpu-priors.js `priorScale`); `temperature` spreads the pick over the well-visited moves (engine/choose.js
 * `sampleByVisits`); `resign` allows resigning. `skill` of the top level is the rating its root knowledge is drawn for
 * (cpu-knowledge.js), kept apart from `rating` so the measured engine stays as it is.
 * `name` describes the kind of player at the level's rank (22, 17, 13, 11 and 9 kyu).
 * `rating` is the strength on the rank scale of rank.js (100 points per rank, 6 kyu = 1500). Attention: the ratings are
 * estimates of 24 December 2026, not measurements: level 5 from its handicap games against GNU Go (taken as 6 kyu; 7% of 29 even games, 14% of 21 with one stone, 30% of 23 with
 * two stones, set to 9 kyu), level 3
 * from 0 wins in 48 games with four to seven stones against GNU Go, levels 1, 2 and 4 by interpolation.
 */
export const LEVELS = Object.freeze([
  { id: 1, name: 'Beginner', rating: -100, playouts: 1200, time: { 9: 1600, 13: 2200, 19: 2800 }, temperature: 0.3, resign: false },
  { id: 2, name: 'Novice', rating: 400, playouts: 2500, time: { 9: 1600, 13: 2200, 19: 2800 }, temperature: 0.15, resign: false },
  { id: 3, name: 'Improver', rating: 800, playouts: 6000, time: { 9: 1600, 13: 2200, 19: 2800 }, temperature: 0, resign: true },
  { id: 4, name: 'Club Player', rating: 1000, playouts: 12000, time: { 9: 1600, 13: 2200, 19: 2800 }, temperature: 0, resign: true },
  { id: 5, name: 'Strong Club Player', rating: 1200, skill: 500, playouts: 100000, time: { 9: 1600, 13: 2200, 19: 2800 }, temperature: 0, resign: true, clock: true },
].map((l) => Object.freeze(l)));

/**
 * @param {number|object} level id (1..5) or a level object
 * @returns {object} the level, clamped to the known range
 */
export function levelById(level) {
  if (level && typeof level === 'object') return level;
  const id = Math.min(LEVELS.length, Math.max(1, Math.round(Number(level) || 1)));
  return LEVELS[id - 1];
}

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

/** mulberry32: small seeded generator returning floats in [0, 1). */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CAPTURE = 99;
const contexts = new Map();

/** Per-size work buffers shared by search and playouts (single-threaded use only). */
function getContext(size) {
  let ctx = contexts.get(size);
  if (ctx) return ctx;
  const topo = createTopology(size);
  const n = topo.n;
  const diag = new Int32Array(n * 4).fill(-1);
  const line = new Uint8Array(n);
  const xs = new Int32Array(n);
  const ys = new Int32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      xs[i] = x;
      ys[i] = y;
      line[i] = Math.min(x, y, size - 1 - x, size - 1 - y) + 1;
      let k = 0;
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const nx = x + dx;
        const ny = y + dy;
        diag[i * 4 + k++] = nx >= 0 && ny >= 0 && nx < size && ny < size ? ny * size + nx : -1;
      }
    }
  }
  const seqMax = n * 4 + 256;
  ctx = {
    size, n, nbr: topo.nbr, diag, line, xs, ys,
    s: createScratch(size),
    board: new Uint8Array(n),
    mark: new Uint32Array(n),
    libMark: new Uint32Array(n),
    gen: 0,
    stack: new Int32Array(n),
    lib1: -1,
    chainSize: 0,
    empties: new Int32Array(n),
    epos: new Int32Array(n),
    ecount: 0,
    seqIdx: new Int32Array(seqMax),
    seqColor: new Uint8Array(seqMax),
    seqLen: 0,
    amaf: new Uint8Array(n),
    ownB: new Float64Array(n),
    ownW: new Float64Array(n),
    ownCount: 0,
    komi: 6.5,
    rng: Math.random,
  };
  contexts.set(size, ctx);
  return ctx;
}

function nextGen(ctx) {
  if (++ctx.gen >= 0xfffffff0) {
    ctx.mark.fill(0);
    ctx.libMark.fill(0);
    ctx.gen = 1;
  }
  return ctx.gen;
}

/** Liberties of the chain at idx (stops at max); sets ctx.lib1 to a liberty and ctx.chainSize. */
function chainLibs(ctx, b, idx, max) {
  const color = b[idx];
  const g = nextGen(ctx);
  const { mark, libMark, stack, nbr } = ctx;
  let sp = 0;
  let libs = 0;
  let size = 0;
  stack[sp++] = idx;
  mark[idx] = g;
  while (sp > 0) {
    const p = stack[--sp];
    size++;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      if (v === EMPTY) {
        if (libMark[q] !== g) {
          libMark[q] = g;
          ctx.lib1 = q;
          if (++libs >= max) {
            ctx.chainSize = size;
            return libs;
          }
        }
      } else if (v === color && mark[q] !== g) {
        mark[q] = g;
        stack[sp++] = q;
      }
    }
  }
  ctx.chainSize = size;
  return libs;
}

/**
 * Liberties the chain would have after `c` plays at empty p (stops at max), ignoring ko.
 * Returns CAPTURE when the move captures; 0 means suicide. Sets ctx.chainSize when below max.
 */
function libsAfter(ctx, b, p, c, max) {
  const nbr = ctx.nbr;
  const opp = 3 - c;
  for (let k = p * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q >= 0 && b[q] === opp && chainLibs(ctx, b, q, 2) === 1) return CAPTURE;
  }
  const g = nextGen(ctx);
  const { mark, libMark, stack } = ctx;
  mark[p] = g;
  libMark[p] = g;
  let sp = 0;
  let libs = 0;
  let size = 1;
  for (let k = p * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q < 0) continue;
    const v = b[q];
    if (v === EMPTY) {
      if (libMark[q] !== g) {
        libMark[q] = g;
        if (++libs >= max) return libs;
      }
    } else if (v === c && mark[q] !== g) {
      mark[q] = g;
      stack[sp++] = q;
    }
  }
  while (sp > 0) {
    const r = stack[--sp];
    size++;
    for (let k = r * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      if (v === EMPTY) {
        if (libMark[q] !== g) {
          libMark[q] = g;
          if (++libs >= max) return libs;
        }
      } else if (v === c && mark[q] !== g) {
        mark[q] = g;
        stack[sp++] = q;
      }
    }
  }
  ctx.chainSize = size;
  return libs;
}

/** True when p is a single-point eye of c (all neighbours c, diagonals not mostly enemy). */
function isOwnEye(ctx, b, p, c) {
  const { nbr, diag } = ctx;
  let edge = false;
  for (let k = p * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q < 0) edge = true;
    else if (b[q] !== c) return false;
  }
  const opp = 3 - c;
  let bad = 0;
  for (let k = p * 4, end = k + 4; k < end; k++) {
    const q = diag[k];
    if (q >= 0 && b[q] === opp) bad++;
  }
  return edge ? bad === 0 : bad <= 1;
}

function emptyNeighbors(ctx, b, p) {
  const nbr = ctx.nbr;
  let e = 0;
  for (let k = p * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q >= 0 && b[q] === EMPTY) e++;
  }
  return e;
}

function initEmpties(ctx, b) {
  const { empties, epos, n } = ctx;
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (b[i] === EMPTY) {
      epos[i] = c;
      empties[c++] = i;
    }
  }
  ctx.ecount = c;
}

function removeEmpty(ctx, p) {
  const { empties, epos } = ctx;
  const i = epos[p];
  const last = empties[--ctx.ecount];
  empties[i] = last;
  epos[last] = i;
}

function addEmpty(ctx, p) {
  ctx.epos[p] = ctx.ecount;
  ctx.empties[ctx.ecount++] = p;
}

/** Plays a known-legal move on the playout board and keeps the empty list in sync. */
function commit(ctx, b, p, c, ko) {
  const s = ctx.s;
  playOnBoard(b, s, p, c, ko);
  removeEmpty(ctx, p);
  for (let i = 0; i < s.capturedCount; i++) addEmpty(ctx, s.captured[i]);
  return s.ko;
}

/** True when c may play p without a self-atari that matters; also rejects illegal moves. */
function acceptable(ctx, b, p, c) {
  if (emptyNeighbors(ctx, b, p) >= 2) return true;
  const la = libsAfter(ctx, b, p, c, 2);
  if (la === 0) return false;
  if (la === 1) return ctx.chainSize === 1 && ctx.rng() < 0.3;
  return true;
}

/** Playout policy: capture or save around the last move, else a random sensible move. */
function policyMove(ctx, b, c, ko, last) {
  const rng = ctx.rng;
  if (last >= 0 && rng() < 0.9) {
    const opp = 3 - c;
    if (b[last] === opp && chainLibs(ctx, b, last, 2) === 1) {
      const m = ctx.lib1;
      if (m !== ko && libsAfter(ctx, b, m, c, 1) > 0) return m;
    }
    const nbr = ctx.nbr;
    for (let k = last * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0 || b[q] !== c) continue;
      if (chainLibs(ctx, b, q, 2) !== 1) continue;
      const m = ctx.lib1;
      if (m !== ko && libsAfter(ctx, b, m, c, 3) >= 2) return m;
    }
  }
  const count = ctx.ecount;
  if (count === 0) return PASS;
  const empties = ctx.empties;
  const start = (rng() * count) | 0;
  for (let i = 0; i < count; i++) {
    let j = start + i;
    if (j >= count) j -= count;
    const p = empties[j];
    if (p === ko || isOwnEye(ctx, b, p, c)) continue;
    if (acceptable(ctx, b, p, c)) return p;
  }
  return PASS;
}

/**
 * Area score of a playout end position (black minus white minus komi).
 * Accumulates ownership when `own` is set.
 */
function areaScore(ctx, b, own) {
  const { n, nbr, ownB, ownW } = ctx;
  let score = 0;
  for (let p = 0; p < n; p++) {
    let v = b[p];
    if (v === EMPTY) {
      let m = 0;
      for (let k = p * 4, end = k + 4; k < end; k++) {
        const q = nbr[k];
        if (q >= 0) m |= b[q];
      }
      v = m === BLACK || m === WHITE ? m : EMPTY;
    }
    if (v === BLACK) {
      score++;
      if (own) ownB[p]++;
    } else if (v === WHITE) {
      score--;
      if (own) ownW[p]++;
    }
  }
  if (own) ctx.ownCount++;
  return score - ctx.komi;
}

/** Runs a playout on ctx.board to the end, appending moves to the AMAF sequence. */
function playout(ctx, c, ko, last, own) {
  const b = ctx.board;
  initEmpties(ctx, b);
  const maxMoves = ctx.n * 2 + 40;
  const { seqIdx, seqColor } = ctx;
  let passes = 0;
  for (let i = 0; i < maxMoves && passes < 2; i++) {
    const m = policyMove(ctx, b, c, ko, last);
    if (m === PASS) {
      passes++;
      ko = -1;
      last = -1;
    } else {
      ko = commit(ctx, b, m, c, ko);
      last = m;
      passes = 0;
      if (ctx.seqLen < seqIdx.length) {
        seqIdx[ctx.seqLen] = m;
        seqColor[ctx.seqLen++] = c;
      }
    }
    c = 3 - c;
  }
  return areaScore(ctx, b, own);
}

function prior(ctx, b, p, c, last, crowded) {
  let v = 0.5;
  let w = 8;
  const la = libsAfter(ctx, b, p, c, 3);
  if (la === CAPTURE) {
    v = 0.85;
    w = 24;
  } else if (la === 1) {
    v = ctx.chainSize >= 2 ? 0.1 : 0.3;
    w = 24;
  } else {
    const nbr = ctx.nbr;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q >= 0 && b[q] === c && chainLibs(ctx, b, q, 2) === 1 && la >= 2) {
        v = 0.8;
        w = 24;
        break;
      }
    }
    if (la === 2 && v === 0.5) v = 0.45;
  }
  const { line, xs, ys, size } = ctx;
  const px = xs[p];
  const py = ys[p];
  let near = false;
  for (let dy = -2; dy <= 2 && !near; dy++) {
    const y = py + dy;
    if (y < 0 || y >= size) continue;
    const r = 2 - Math.abs(dy);
    for (let dx = -r; dx <= r; dx++) {
      const x = px + dx;
      if (x >= 0 && x < size && b[y * size + x] !== EMPTY) {
        near = true;
        break;
      }
    }
  }
  const ln = line[p];
  if (!near) {
    if (ln === 1) v -= 0.25;
    else if (ln === 2) v -= 0.1;
    else if (!crowded && (ln === 3 || ln === 4)) v += 0.1;
  } else if (ln === 1 && v === 0.5) v -= 0.05;
  if (last >= 0 && Math.abs(xs[last] - px) + Math.abs(ys[last] - py) <= 2) v += 0.05;
  return [Math.min(0.95, Math.max(0.05, v)), w];
}

function japaneseMargin(game, me, playouts, seed) {
  const dead = estimateDead(game, { playouts, seed });
  const sc = scoreJapanese(game, dead);
  const d = sc.black.total - sc.white.total;
  return { m: me === BLACK ? d : -d, dead, sc };
}

/**
 * How sure the last estimateDead run was: the lowest share of playouts in which a dead stone
 * ended up owned by the opponent, and the 10th percentile share of territory points owned by their owner.
 * Reads the ownership left in the context by that run.
 */
function readingConfidence(game, dead, sc) {
  const ctx = getContext(game.size);
  const total = Math.max(1, ctx.ownCount);
  let deadMin = 1;
  for (const p of dead) deadMin = Math.min(deadMin, (game.board[p] === BLACK ? ctx.ownW[p] : ctx.ownB[p]) / total);
  const shares = [];
  for (let p = 0; p < sc.owner.length; p++) {
    if (sc.owner[p]) shares.push((sc.owner[p] === BLACK ? ctx.ownB[p] : ctx.ownW[p]) / total);
  }
  shares.sort((a, b) => a - b);
  return { deadMin, terrLow: shares.length ? shares[Math.floor(shares.length * 0.1)] : 1 };
}

/**
 * Plays idx for `color` on a copy of game.
 * @returns {import('./rules.js').Game|null} the copy, or null when illegal or a self-atari of 2+ stones that captures nothing
 */
function tryMove(game, idx, color) {
  const g = game.clone();
  g.toPlay = color;
  if (color !== game.toPlay) g.ko = -1;
  const r = g.play(idx);
  if (!r.ok) return null;
  if (r.captured.length === 0) {
    const grp = g.group(idx);
    if (grp.stones.length >= 2 && grp.liberties.length <= 1) return null;
  }
  return g;
}

/**
 * Reads the Japanese count of the current position: whether the board is settled
 * (every neutral point touches a live stone, no live chain in atari) and which points may still matter
 * (neutral points and liberties of live chains with at most two liberties).
 */
function readEndgame(game, me, playouts, seed) {
  const base = japaneseMargin(game, me, playouts, seed);
  const { dead, sc } = base;
  const conf = readingConfidence(game, dead, sc);
  const { board, size } = game;
  const n = size * size;
  const live = (q) => board[q] !== EMPTY && !dead.has(q);
  const points = new Set();
  // Note: Contested dead stones or soft territory mean the count is not final yet.
  let settled = conf.deadMin >= 0.7 && conf.terrLow >= 0.5;
  for (let p = 0; p < n; p++) {
    if (board[p] !== EMPTY || sc.owner[p] !== 0) continue;
    points.add(p);
    if (!game.neighbors(p).some(live)) settled = false;
  }
  const seen = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (!live(p) || seen[p]) continue;
    const { stones, liberties } = game.group(p);
    for (const s of stones) seen[s] = 1;
    if (liberties.length <= 1 && !sc.seki.has(p)) settled = false;
    if (liberties.length <= 2) for (const l of liberties) points.add(l);
  }
  return { m0: base.m, settled, points: [...points] };
}

/**
 * Moves the root step may read: every empty point that is not the ko point, not an own eye of
 * the mover and not suicide, best `prior()` value first, ties by index. Uses no RNG.
 * @returns {number[]}
 */
function rankedMoves(ctx, game) {
  const b = game.board;
  const c = game.toPlay;
  const n = ctx.n;
  const last = game.lastMove && game.lastMove.idx >= 0 ? game.lastMove.idx : -1;
  let stones = 0;
  for (let p = 0; p < n; p++) if (b[p] !== EMPTY) stones++;
  const crowded = stones > n * 0.15;
  const list = [];
  for (let p = 0; p < n; p++) {
    if (b[p] !== EMPTY || p === game.ko || isOwnEye(ctx, b, p, c)) continue;
    if (libsAfter(ctx, b, p, c, 1) === 0) continue;
    list.push([p, prior(ctx, b, p, c, last, crowded)[0]]);
  }
  list.sort((x, y) => y[1] - x[1] || x[0] - y[0]);
  return list.map((e) => e[0]);
}

/** A result without a root knowledge step. */
const plain = (move, winrate, playouts) => ({ move, winrate, playouts, missed: { notKnown: [], slipped: [] }, seen: [], factsMs: 0, covered: 0, factCounts: {} });

/** The top level; its knowledge feeds the root priors of every level. */
const MASTER = LEVELS[LEVELS.length - 1];

/** Constants of the tree search: the RAVE equivalence and the exploration weight. */
const RAVE_K = 1500;
const UCT_C = 0.08;

/** The helpers the engine's modules take instead of importing this file. */
export const KIT = Object.freeze({
  getContext, makeRng, now, prior, playout, policyMove, acceptable, libsAfter, isOwnEye, readEndgame, japaneseMargin,
  tryMove, rankedMoves, plain, planMove, missedFor, playOnBoard, PASS, BLACK, WHITE, EMPTY, RAVE_K, UCT_C, MASTER,
});

/**
 * Picks the CPU move for the side to play (engine/choose.js).
 * @param {import('./rules.js').Game} game
 * @param {number|object} level level id (1..5) or level object
 * @param {object} [opts] as engine/choose.js `chooseMove`
 * @returns {object} as engine/choose.js `chooseMove`
 */
export function chooseMove(game, level, opts = {}) {
  if (game.over) return { ...plain(PASS, 0.5, 0), value: 0.5, used: 0, stats: { sims: 0, early: false, extended: false, rootMs: 0, searchMs: 0, fieldMs: 0 } };
  return chooseEngineMove(game, levelById(level), opts, KIT);
}


/**
 * Counts empty regions next to the chain whose border holds only `color` stones.
 * @returns {number} capped at 2
 */
function ownEyeRegions(ctx, board, stones, color) {
  const nbr = ctx.nbr;
  const seen = new Uint8Array(ctx.n);
  let eyes = 0;
  for (const s of stones) {
    for (let k = s * 4; k < s * 4 + 4; k++) {
      const start = nbr[k];
      if (start < 0 || board[start] !== EMPTY || seen[start]) continue;
      const queue = [start];
      seen[start] = 1;
      let pure = true;
      for (let i = 0; i < queue.length; i++) {
        const p = queue[i];
        for (let j = p * 4; j < p * 4 + 4; j++) {
          const q = nbr[j];
          if (q < 0) continue;
          if (board[q] === EMPTY) {
            if (!seen[q]) {
              seen[q] = 1;
              queue.push(q);
            }
          } else if (board[q] !== color) pure = false;
        }
      }
      if (pure && ++eyes >= 2) return eyes;
    }
  }
  return eyes;
}

/**
 * Estimates dead stones by Monte-Carlo ownership: chains whose points end up owned by
 * the opponent in at least 70% of playouts are dead; chains owned by the opponent in 45-70%
 * are dead unless they have two empty regions bordered only by their own color.
 * Half the playouts start with each side.
 * @param {import('./rules.js').Game} game
 * @param {number|{playouts?: number, seed?: number}} [opts] playout count or options
 * @returns {Set<number>} dead stone indices
 */
export function estimateDead(game, opts = {}) {
  const o = typeof opts === 'number' ? { playouts: opts } : opts;
  const size = game.size;
  const n = size * size;
  const playouts = o.playouts ?? (n > 200 ? 300 : n > 100 ? 400 : 600);
  const ctx = getContext(size);
  ctx.rng = makeRng(o.seed ?? 12345);
  ctx.komi = game.komi;
  ctx.ownB.fill(0);
  ctx.ownW.fill(0);
  ctx.ownCount = 0;
  for (let i = 0; i < playouts; i++) {
    ctx.board.set(game.board);
    ctx.seqLen = 0;
    const c = i % 2 === 0 ? game.toPlay : 3 - game.toPlay;
    playout(ctx, c, i % 2 === 0 ? game.ko : -1, -1, true);
  }
  const total = Math.max(1, ctx.ownCount);
  const chains = [];
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const color = game.board[i];
    if (color === EMPTY || seen[i]) continue;
    const { stones } = game.group(i);
    let opp = 0;
    for (const p of stones) {
      seen[p] = 1;
      opp += color === BLACK ? ctx.ownW[p] : ctx.ownB[p];
    }
    chains.push({ color, stones, opp: opp / (stones.length * total) });
  }
  const dead = new Set();
  for (const c of chains) if (c.opp >= 0.7) for (const p of c.stones) dead.add(p);
  // Note: Random playouts let lone invaders live too often, so contested chains without two own eyes count as dead.
  const board = game.board.slice();
  for (const p of dead) board[p] = EMPTY;
  for (const c of chains) {
    if (c.opp < 0.45 || c.opp >= 0.7) continue;
    if (ownEyeRegions(ctx, board, c.stones, c.color) < 2) for (const p of c.stones) dead.add(p);
  }
  return dead;
}

/**
 * Short search for the tutor: win rate and ownership of a position, no move choice and no root priors.
 * Uses its own seeded generator; the game is not changed and the CPU's choices do not depend on it.
 * @param {import('./rules.js').Game} game
 * @param {{playouts?: number, timeMs?: number, seed?: number}} [opts]
 *   defaults: playouts 2000; timeMs 250 / 300 / 400 on 9 / 13 / 19; seed 99
 * @returns {{winrate: number, ownership: Float32Array, playouts: number}} winrate for Black,
 *   ownership per point from -1 (White owns) to 1 (Black owns)
 */
export function analyse(game, opts = {}) {
  const size = game.size;
  const n = size * size;
  const ownership = new Float32Array(n);
  if (game.over) return { winrate: 0.5, ownership, playouts: 0 };
  const playouts = opts.playouts ?? 2000;
  const timeMs = opts.timeMs ?? (size <= 9 ? 250 : size <= 13 ? 300 : 400);
  const ctx = getContext(size);
  ctx.rng = makeRng(opts.seed ?? 99);
  ctx.komi = game.komi;
  // Note: Passing is only considered once the opening is over, as in chooseMove.
  const allowPass = game.moves.length >= n * 0.4;
  // Note: A floor equal to the budget keeps the stop rule from ending the search early.
  const { root, playouts: done } = searchTree(game, ctx, KIT, { sims: playouts, allowPass, time: { unit: 'ms', nominal: timeMs, max: timeMs, floor: timeMs } });
  let top = null;
  for (const ch of root.children) if (!top || ch.N > top.N) top = ch;
  let winrate = 0.5;
  if (top && top.N > 0) {
    const mine = top.wins / top.N;
    winrate = game.toPlay === BLACK ? mine : 1 - mine;
  }
  const total = Math.max(1, ctx.ownCount);
  for (let p = 0; p < n; p++) ownership[p] = (ctx.ownB[p] - ctx.ownW[p]) / total;
  return { winrate, ownership, playouts: done };
}
