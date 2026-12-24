/**
 * The engine's tree search: UCT with RAVE, priors as virtual AMAF results, widening at every node and a moving winning line.
 * Every helper comes in through `kit` (ai.js `KIT`), so this module never imports ai.js.
 */
import { decide } from './time.js';
import { bensonMask } from './playout.js';
import { chainBoard } from './chains.js';

/** A search node. */
class Node {
  constructor(move, color, parent) {
    this.move = move;
    this.color = color;
    this.parent = parent;
    /** @type {Node[]|null} null before the expansion; below the root only the opened replies are here, the closed ones are in `closed` */
    this.children = null;
    /** The replies of an expanded node, opened or not. */
    this.count = 0;
    /** The block that holds the replies of a node below the root, and its first slot; the closed ones start at `children.length`. */
    this.closed = null;
    this.base = 0;
    this.N = 0;
    this.W = 0;
    this.wins = 0;
    this.rN = 0;
    this.rW = 0;
  }
}

/** Slots of a block of closed replies, 14 bytes each. */
const BLOCK = 1 << 16;

/**
 * Room for up to `n` replies in the blocks of the context, which every search fills again from the start. A closed reply is
 * only a move with its AMAF results; as a `Node` each would take ten times the memory, and most are never opened.
 */
function reserve(ctx, node, n) {
  const store = ctx.replies ??= { blocks: [], block: 0, used: 0 };
  if (store.used + n > BLOCK) {
    store.block++;
    store.used = 0;
  }
  node.closed = store.blocks[store.block] ??= { move: new Int16Array(BLOCK), rN: new Float32Array(BLOCK), rW: new Float64Array(BLOCK) };
  node.base = store.used;
}

/**
 * The open replies of a node below the root: `k0` at the start, one more at `first` visits, and the wait for each further one
 * grows by `growth` (about 22 replies at 10,000 visits).
 */
export const REPLIES = Object.freeze({ k0: 8, first: 40, growth: 1.4 });

/** @param {number} visits @returns {number} how many replies a node below the root may try */
export const openReplies = (visits) => REPLIES.k0 + (visits < REPLIES.first ? 0
  : Math.floor(Math.log(1 + (visits / REPLIES.first) * (REPLIES.growth - 1)) / Math.log(REPLIES.growth) + 1e-9));

/** Won visits of a move at distance 1, 2 and 3 from the last move, the values of the open source program michi. */
const NEAR = [0, 24, 22, 8];

/** Won visits of a move that captures or saves a chain in atari of one stone, and of more, anywhere on the board; also from michi. */
const URGENT = [15, 30];

/**
 * The won visits every point gets for being near the last move. The distance counts steps between neighbours, and a chain
 * counts as one point, so the liberties of a long chain are near its last stone.
 * @param {object} ctx the shared search context
 * @param {Uint8Array} b
 * @param {number} last the last move, -1 without one
 * @returns {Uint8Array} per point; a buffer of the context that the next call overwrites
 */
export function nearWeights(ctx, b, last) {
  const { n, nbr } = ctx;
  ctx.near ??= { weight: new Uint8Array(n), dist: new Uint8Array(n), queue: new Int32Array(n) };
  const { weight, dist, queue } = ctx.near;
  weight.fill(0);
  if (last < 0) return weight;
  dist.fill(255);
  dist[last] = 0;
  queue[0] = last;
  let end = 1;
  let from = 0;
  for (let d = 0; d < NEAR.length; d++) {
    // Note: the stones of a chain join the queue while its distance is read, the other neighbours follow after them.
    for (let i = from; i < end; i++) {
      const p = queue[i];
      weight[p] = NEAR[d];
      if (b[p] === 0) continue;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || b[q] !== b[p] || dist[q] === d) continue;
        dist[q] = d;
        queue[end++] = q;
      }
    }
    const stop = end;
    for (let i = from; i < stop; i++) {
      for (let k = queue[i] * 4, last4 = k + 4; k < last4; k++) {
        const q = nbr[k];
        if (q < 0 || dist[q] !== 255) continue;
        dist[q] = d + 1;
        queue[end++] = q;
      }
    }
    from = stop;
  }
  return weight;
}

/**
 * Creates the replies of node for c to move on b: nodes at the root, closed replies below it.
 * `rootPriors` (root only) maps a move to `[value, visits]`, added to its virtual AMAF results.
 */
function expand(kit, ctx, node, b, c, ko, last, allowPass, rootPriors) {
  const { EMPTY, PASS, isOwnEye, libsAfter, prior } = kit;
  const children = [];
  const n = ctx.n;
  let stones = 0;
  for (let p = 0; p < n; p++) if (b[p] !== EMPTY) stones++;
  const crowded = stones > n * 0.15;
  const near = node.parent ? nearWeights(ctx, b, last) : null;
  if (near !== null) reserve(ctx, node, n);
  const { closed } = node;
  let at = node.base;
  for (let p = 0; p < n; p++) {
    if (b[p] !== EMPTY || p === ko || isOwnEye(ctx, b, p, c)) continue;
    if (libsAfter(ctx, b, p, c, 1) === 0) continue;
    const [v, w] = prior(ctx, b, p, c, last, crowded);
    if (near !== null) {
      const stake = kit.atStake(ctx, b, p, c);
      const won = near[p] + (stake === 0 ? 0 : URGENT[stake > 1 ? 1 : 0]);
      closed.move[at] = p;
      closed.rN[at] = w + won;
      closed.rW[at++] = v * w + won;
      continue;
    }
    const ch = new Node(p, c, node);
    ch.rN = w;
    ch.rW = v * w;
    const kp = rootPriors && rootPriors.get(p);
    if (kp) {
      ch.rN += kp[1];
      ch.rW += kp[0] * kp[1];
    }
    children.push(ch);
  }
  if (allowPass) {
    const ch = new Node(PASS, c, node);
    ch.rN = 4;
    ch.rW = 2;
    children.push(ch);
  }
  node.children = children;
  node.count = near !== null ? at - node.base : children.length;
  if (near !== null) ctx.replies.used = at;
  return node.count;
}

/**
 * The active set of the root: `k0` moves at the start, `k0 + floor(c * simulations ^ gamma)` later (about 39 of them at 15,000
 * simulations).
 */
export const WIDEN = Object.freeze({ k0: 16, c: 0.5, gamma: 0.4 });

/**
 * The root's children in the order of the active set: the pass child first, so it is always in the set, then from the
 * strongest prior down by the virtual wins above an even result, `rW - rN / 2`, ties to the lower point.
 * @returns {Node[]}
 */
function rootOrder(kit, root) {
  const score = (ch) => ch.rW - ch.rN / 2;
  const first = (ch) => (ch.move === kit.PASS ? 0 : 1);
  return root.children.slice().sort((a, b) => first(a) - first(b) || score(b) - score(a) || a.move - b.move);
}

/** The root's next move among the first `k` nodes of `list`: value and AMAF value mixed, plus the exploration bonus. */
function selectAmong(kit, node, list, k) {
  const { RAVE_K, UCT_C } = kit;
  const logN = Math.log(node.N + 1);
  let best = null;
  let bestV = -Infinity;
  for (let i = 0; i < k; i++) {
    const ch = list[i];
    const beta = ch.rN / (ch.rN + ch.N + (ch.rN * ch.N) / RAVE_K);
    const amaf = ch.rW / ch.rN;
    const q = ch.N > 0 ? ch.W / ch.N : amaf;
    const v = (1 - beta) * q + beta * amaf + UCT_C * Math.sqrt(logN / (ch.N + 1));
    if (v > bestV) {
      bestV = v;
      best = ch;
    }
  }
  return best;
}

/** Opens the replies that the visits of `node` allow: each time the closed one with the best AMAF value, its prior included. */
function openMore(node) {
  const { children, base, count } = node;
  const { move, rN, rW } = node.closed;
  const want = Math.min(count, openReplies(node.N));
  while (children.length < want) {
    const first = base + children.length;
    let at = first;
    for (let i = at + 1; i < base + count; i++) if (rW[i] * rN[at] > rW[at] * rN[i]) at = i;
    const ch = new Node(move[at], 3 - node.color, node);
    ch.rN = rN[at];
    ch.rW = rW[at];
    children.push(ch);
    move[at] = move[first];
    rN[at] = rN[first];
    rW[at] = rW[first];
  }
}

/**
 * The next reply of a node below the root: the best mix of its value and its AMAF value among the open ones. There is no
 * bonus for unvisited moves; the playouts' noise and AMAF are the exploration.
 */
function select(kit, node) {
  const { RAVE_K } = kit;
  openMore(node);
  let best = null;
  let bestV = -Infinity;
  for (const ch of node.children) {
    const beta = ch.rN / (ch.rN + ch.N + (ch.rN * ch.N) / RAVE_K);
    const amaf = ch.rW / ch.rN;
    const q = ch.N > 0 ? ch.W / ch.N : amaf;
    const v = (1 - beta) * q + beta * amaf;
    if (v > bestV) {
      bestV = v;
      best = ch;
    }
  }
  return best;
}

/**
 * The stored value for Black of a playout that ended `score` points ahead for Black, with the winning line moved by `shift`.
 * @param {number} score points for Black on the real komi
 * @param {number} [shift] points the winning line moves in Black's favour
 * @returns {number} value in [0, 1]
 */
export function playValue(score, shift = 0) {
  const moved = score + shift;
  return 0.9 * (moved > 0 ? 1 : 0) + 0.1 / (1 + Math.exp(-moved / 3));
}

/**
 * Walks the result up from the leaf. `wins` keeps the playout win on the real komi; `shift` (points for Black) moves the
 * winning line of the stored value (`W`, AMAF) only.
 * @returns {number} the stored value for Black
 */
function backprop(kit, ctx, leaf, treeLen, score, shift) {
  const winB = score > 0 ? 1 : 0;
  const rB = playValue(score, shift);
  const { amaf, seqIdx, seqColor } = ctx;
  amaf.fill(0);
  // Note: Walking backwards lets the earliest play at a point win.
  for (let i = ctx.seqLen - 1; i >= treeLen; i--) amaf[seqIdx[i]] = seqColor[i];
  let node = leaf;
  while (node) {
    const mine = node.color === kit.BLACK;
    node.N++;
    node.W += mine ? rB : 1 - rB;
    node.wins += mine ? winB : 1 - winB;
    const parent = node.parent;
    if (!parent) break;
    if (node.move >= 0) amaf[node.move] = node.color;
    for (const ch of parent.children) {
      if (ch.move >= 0 && amaf[ch.move] === ch.color) {
        ch.rN++;
        ch.rW += ch.color === kit.BLACK ? rB : 1 - rB;
      }
    }
    if (parent.closed !== null) {
      const { move, rN, rW } = parent.closed;
      const gain = mine ? rB : 1 - rB;
      for (let i = parent.base + parent.children.length, end = parent.base + parent.count; i < end; i++) {
        if (amaf[move[i]] !== node.color) continue;
        rN[i]++;
        rW[i] += gain;
      }
    }
    node = parent;
  }
  return rB;
}

/**
 * The moving winning line: every `window` simulations the mean stored value of the side to move is read; below `band[0]` the
 * line moves towards that side by a step from `steps` (the lower the value, the larger), above `band[1]` it moves back. The
 * line never leaves `[-ahead, behind]` points in the mover's favour. It starts at 0 in every search.
 * All points are for 19x19 and follow the board's area on other sizes.
 */
export const DYNKOMI = Object.freeze({ window: 200, band: Object.freeze([0.38, 0.62]), steps: Object.freeze([[0.15, 8], [0.27, 4], [1, 2]]), behind: 120, ahead: 30 });

/**
 * The two highest root visit counts, and whether the root is unclear: the second is at least 70% of the top, or the most
 * visited child is not the one with the best `W / N`.
 * @returns {{topN: number, secondN: number, unclear: boolean}}
 */
function rootState(root) {
  let top = null;
  let topN = 0;
  let secondN = 0;
  let bestQ = null;
  for (const ch of root.children) {
    if (ch.N > topN) {
      secondN = topN;
      topN = ch.N;
      top = ch;
    } else if (ch.N > secondN) secondN = ch.N;
    if (ch.N > 0 && (bestQ === null || ch.W / ch.N > bestQ.W / bestQ.N)) bestQ = ch;
  }
  return { topN, secondN, unclear: secondN >= 0.7 * topN || top !== bestQ };
}

/**
 * Runs MCTS from the game position, reading the clock only through `kit.now`.
 * The tree and the playouts run on incremental chains (chains.js); the root searches its active set (`WIDEN`), every other node its open replies (`REPLIES`); the playouts
 * leave the root's unconditional territory alone (`bensonMask`); the stored values follow the moving winning line (`DYNKOMI`).
 * Every 16 simulations `decide` (time.js) is asked whether the move goes on, with `run.time` as its budget.
 * @param {import('../rules.js').Game} game
 * @param {object} ctx the shared search context (`kit.getContext(size)`); its ownership counts are those of this search
 * @param {object} kit the helpers of ai.js (`KIT`)
 * @param {{sims: number, allowPass: boolean, rootPriors?: Map<number, [number, number]>,
 *   time: {unit: 'ms'|'sims', nominal: number, max: number, floor: number}}} run
 *   `sims`: hard cap on the simulations (0 only expands the root); `time`: the move's budget
 * @returns {{root: Node, playouts: number, used: number, early: boolean, extended: boolean, nodes: number, searchMs: number, shift: number}}
 *   `used` is in the unit of `run.time`; `early`: stopped below nominal; `extended`: spent more than nominal;
 *   `nodes`: moves of all expanded positions; `shift`: where the winning line ended, in points for the side to move
 */
export function searchTree(game, ctx, kit, run) {
  const { PASS, now } = kit;
  const chains = chainBoard(kit, ctx);
  // Note: The tree kit differs from the kit only in the helpers that walk chains.
  const tk = chains.kit;
  const playOnBoard = tk.playOnBoard;
  const t0 = now();
  const n = ctx.n;
  const expandAt = n > 100 ? 4 : 2;
  const rootLast = game.lastMove && game.lastMove.idx >= 0 ? game.lastMove.idx : -1;
  const root = new Node(PASS, 3 - game.toPlay, null);
  ctx.board.set(game.board);
  chains.reset(ctx.board);
  if (ctx.replies) ctx.replies.block = ctx.replies.used = 0;
  let nodes = expand(tk, ctx, root, ctx.board, game.toPlay, game.ko, rootLast, run.allowPass, run.rootPriors);
  ctx.ownB.fill(0);
  ctx.ownW.fill(0);
  ctx.ownCount = 0;
  const s = ctx.s;
  const b = ctx.board;
  const clock = run.time;
  const playFn = chains.makePlayout(bensonMask(game));
  // Note: The order is fixed before the first simulation, so this search's AMAF results do not reshuffle the active set.
  const order = rootOrder(kit, root);
  // Note: `shift` is in points for the side to move at the root; the stored values use it, the win counts do not.
  const dyn = { shift: 0, sum: 0, n: 0 };
  const dynScale = (game.size * game.size) / 361;
  const sign = game.toPlay === kit.BLACK ? 1 : -1;
  let it = 0;
  while (it < run.sims && root.children.length > 0) {
    if ((it & 15) === 0 && it > 0) {
      const elapsed = now() - t0;
      const used = clock.unit === 'sims' ? it : elapsed;
      const rate = clock.unit === 'sims' ? 1 : it / Math.max(1, elapsed);
      if (decide({ ...clock, used, rate, ...rootState(root) }) === 'stop') break;
    }
    b.set(game.board);
    chains.restore();
    let ko = game.ko;
    let c = game.toPlay;
    let last = rootLast;
    let node = root;
    ctx.seqLen = 0;
    while (node.count > 0) {
      const ch = node === root
        ? selectAmong(kit, node, order, Math.min(order.length, WIDEN.k0 + Math.floor(WIDEN.c * it ** WIDEN.gamma)))
        : select(kit, node);
      if (ch.move === PASS) {
        ko = -1;
        last = -1;
      } else {
        playOnBoard(b, s, ch.move, c, ko);
        ko = s.ko;
        last = ch.move;
        ctx.seqIdx[ctx.seqLen] = ch.move;
        ctx.seqColor[ctx.seqLen++] = c;
      }
      c = 3 - c;
      node = ch;
      if (node.children === null) {
        if (node.N + 1 >= expandAt) nodes += expand(tk, ctx, node, b, c, ko, last, false, undefined);
        break;
      }
    }
    const treeLen = ctx.seqLen;
    const score = playFn(ctx, c, ko, last, true);
    const rB = backprop(kit, ctx, node, treeLen, score, sign * dyn.shift);
    dyn.sum += sign > 0 ? rB : 1 - rB;
    if (++dyn.n === DYNKOMI.window) {
      const mean = dyn.sum / dyn.n;
      if (mean < DYNKOMI.band[0]) dyn.shift = Math.min(DYNKOMI.behind * dynScale, dyn.shift + DYNKOMI.steps.find((st) => mean < st[0])[1] * dynScale);
      else if (mean > DYNKOMI.band[1]) dyn.shift = Math.max(-DYNKOMI.ahead * dynScale, dyn.shift - DYNKOMI.steps.find((st) => 1 - mean < st[0])[1] * dynScale);
      dyn.sum = 0;
      dyn.n = 0;
    }
    it++;
  }
  const searchMs = now() - t0;
  const used = clock.unit === 'sims' ? it : searchMs;
  return { root, playouts: it, used, early: used < clock.nominal, extended: used > clock.nominal, nodes, searchMs, shift: dyn.shift };
}
