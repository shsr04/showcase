/**
 * Tactical readers: ladder, net, snapback, capture race, and life and death.
 * Every reader answers 'yes', 'no' or 'unknown'; 'unknown' is the safe answer.
 * Any ko inside a line that would decide the verdict makes it 'unknown', except
 * for `readLife`, which reports a ko as 'ko' with its point.
 * Every position created counts against `maxNodes`.
 * Pure module, no DOM access.
 */
import { PASS, createTopology } from '../rules.js';
import { after, chainAt } from './position.js';
import { linked } from './links.js';
import {
  passAlive, eyeShape, groupOf, surroundedVerdict, sekiSuspect, verifiedSeki, CORNER_SENSITIVE, nearCorner, EYE_LIBS,
} from './status.js';

const YES = 'yes';
const NO = 'no';
const UNKNOWN = 'unknown';
const DEFAULT_MAX_NODES = 2000;
const OUT_OF_NODES = Symbol('out of nodes');
const MAX_EYE_SPACE = 6;

const marks = new Map();

/** Chain at idx as {color, stones, libs}; the point must be occupied. */
function group(pos, idx) {
  const { board, size } = pos;
  const color = board[idx];
  const { nbr } = createTopology(size);
  let m = marks.get(size);
  if (!m) marks.set(size, (m = { mark: new Uint32Array(size * size), gen: 0 }));
  if (++m.gen === 0xffffffff) { m.mark.fill(0); m.gen = 1; }
  const g = m.gen;
  const { mark } = m;
  const stones = [idx];
  const libs = [];
  mark[idx] = g;
  for (let i = 0; i < stones.length; i++) {
    const p = stones[i];
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || mark[q] === g) continue;
      const v = board[q];
      if (v === 0) { mark[q] = g; libs.push(q); } else if (v === color) { mark[q] = g; stones.push(q); }
    }
  }
  return { color, stones, libs };
}

/** Enemy chains touching `chain`, each once. */
function neighbourChains(pos, chain) {
  const { nbr } = createTopology(pos.size);
  const enemy = 3 - chain.color;
  const seen = new Set();
  const out = [];
  for (const p of chain.stones) {
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || pos.board[q] !== enemy || seen.has(q)) continue;
      const g = group(pos, q);
      g.stones.forEach((s) => seen.add(s));
      out.push(g);
    }
  }
  return out;
}

/** Empty points within Manhattan distance `d` of any of `points`, nearest first. */
function nearbyEmpty(pos, points, d) {
  const { size, board } = pos;
  const dist = new Map();
  for (const p of points) {
    const px = p % size;
    const py = (p - px) / size;
    for (let dy = -d; dy <= d; dy++) {
      for (let dx = -d + Math.abs(dy); dx <= d - Math.abs(dy); dx++) {
        const x = px + dx;
        const y = py + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const q = y * size + x;
        if (board[q]) continue;
        const e = Math.abs(dx) + Math.abs(dy);
        if (!dist.has(q) || dist.get(q) > e) dist.set(q, e);
      }
    }
  }
  return [...dist.keys()].sort((a, b) => dist.get(a) - dist.get(b) || a - b);
}

const makeCtx = (opts) => ({ nodes: 0, max: (opts && opts.maxNodes) || DEFAULT_MAX_NODES });

/** Plays a move and counts the new position; throws when the budget is spent. */
function play(ctx, pos, idx, color) {
  if (++ctx.nodes > ctx.max) throw OUT_OF_NODES;
  return after(pos, idx, color);
}

/** Runs a search; an exhausted budget becomes 'unknown'. */
function guarded(ctx, fallback, fn) {
  try {
    if (++ctx.nodes > ctx.max) return fallback;
    return fn();
  } catch (e) {
    if (e === OUT_OF_NODES) return fallback;
    throw e;
  }
}

/** Attacker plays the last liberty; 'yes' unless the capture is illegal or leaves a ko. */
function captureNow(ctx, pos, lib, attacker) {
  const q = play(ctx, pos, lib, attacker);
  if (!q) return { v: NO, first: -1, depth: 0 };
  if (q.ko !== -1) return { v: UNKNOWN, first: -1, depth: 0 };
  return { v: YES, first: lib, depth: 1 };
}

/** Defender to move, target in atari: it may extend or capture a touching chain in atari. */
function ladderDefend(ctx, pos, idx, attacker) {
  const defender = 3 - attacker;
  const chain = group(pos, idx);
  const lib = chain.libs[0];
  const moves = [lib];
  for (const g of neighbourChains(pos, chain)) {
    if (g.libs.length === 1 && !moves.includes(g.libs[0])) moves.push(g.libs[0]);
  }
  if (chain.stones.length === 1) {
    // Note: A lone stone may turn the capture into a ko by a pass or a move beside its liberty.
    const { nbr } = createTopology(pos.size);
    for (let k = lib * 4; k < lib * 4 + 4; k++) if (nbr[k] >= 0 && !pos.board[nbr[k]]) moves.push(nbr[k]);
    moves.push(PASS);
  }
  let unknown = false;
  let legal = false;
  let depth = 0;
  for (const m of moves) {
    const q = play(ctx, pos, m, defender);
    if (!q) continue;
    legal = true;
    if (q.ko !== -1) { unknown = true; continue; }
    const libs = group(q, idx).libs.length;
    let r;
    if (libs >= 3) return { v: NO, first: -1, depth: 0 };
    if (libs === 2) r = ladderAttack(ctx, q, idx, attacker);
    else r = captureNow(ctx, q, group(q, idx).libs[0], attacker);
    if (r.v === NO) return r;
    if (r.v === UNKNOWN) unknown = true;
    else depth = Math.max(depth, r.depth + 1);
  }
  if (!legal) {
    // Note: The defender has no move here, so it passes and the attacker takes.
    const r = captureNow(ctx, pos, lib, attacker);
    return r.v === YES ? { v: YES, first: -1, depth: r.depth + 1 } : r;
  }
  return unknown ? { v: UNKNOWN, first: -1, depth: 0 } : { v: YES, first: -1, depth };
}

/** Attacker to move, target with two liberties: try atari on each. */
function ladderAttack(ctx, pos, idx, attacker) {
  let unknown = false;
  for (const lib of group(pos, idx).libs) {
    const p = play(ctx, pos, lib, attacker);
    if (!p) continue;
    if (p.ko !== -1) { unknown = true; continue; }
    if (group(p, idx).libs.length !== 1) continue;
    const r = ladderDefend(ctx, p, idx, attacker);
    if (r.v === YES) return { v: YES, first: lib, depth: r.depth + 1 };
    if (r.v === UNKNOWN) unknown = true;
  }
  return { v: unknown ? UNKNOWN : NO, first: -1, depth: 0 };
}

/**
 * Ladder: can the opponent of the chain at idx, moving first, capture it by
 * continuous atari? The defender may extend or capture any touching chain in
 * atari; with one liberty these are its only useful moves, so 'yes' is a proof.
 * - 'yes': a capture exists; `first` is the attacker's first move, `depth` the
 *   plies on the longest defence of the principal line (the capture included).
 * - 'no': no such sequence exists, or the chain does not have exactly two
 *   liberties (one or three and more is not a ladder), or idx is empty.
 * - 'unknown': node limit reached or a ko arose on a deciding line.
 * @param {import('./position.js').Position} pos
 * @param {number} idx a stone of the chain
 * @param {{maxNodes?: number}} [opts]
 * @returns {{verdict: 'yes'|'no'|'unknown', first: number, depth: number}}
 */
export function readLadder(pos, idx, opts) {
  const none = { verdict: NO, first: -1, depth: 0 };
  if (!pos.board[idx] || group(pos, idx).libs.length !== 2) return none;
  const ctx = makeCtx(opts);
  const attacker = 3 - pos.board[idx];
  const r = guarded(ctx, null, () => ladderAttack(ctx, pos, idx, attacker));
  if (!r) return { verdict: UNKNOWN, first: -1, depth: 0 };
  return r.v === YES ? { verdict: YES, first: r.first, depth: r.depth } : { verdict: r.v, first: -1, depth: 0 };
}

/** Defender replies to a net move; the attacker then captures at once or by ladder. */
function netDefend(ctx, pos, idx, attacker) {
  const defender = 3 - attacker;
  const chain = group(pos, idx);
  const moves = new Set(chain.libs);
  for (const g of neighbourChains(pos, chain)) g.libs.forEach((l) => moves.add(l));
  nearbyEmpty(pos, chain.stones.concat(chain.libs), 2).forEach((q) => moves.add(q));
  moves.add(PASS);
  let unknown = false;
  let depth = 0;
  for (const m of moves) {
    const q = play(ctx, pos, m, defender);
    if (!q) continue;
    if (q.ko !== -1) { unknown = true; continue; }
    const g = group(q, idx);
    let r;
    if (g.libs.length >= 3) return { v: NO, depth: 0 };
    if (g.libs.length === 2) r = ladderAttack(ctx, q, idx, attacker);
    else r = captureNow(ctx, q, g.libs[0], attacker);
    if (r.v === NO) return { v: NO, depth: 0 };
    if (r.v === UNKNOWN) unknown = true;
    else depth = Math.max(depth, r.depth + 1);
  }
  return { v: unknown ? UNKNOWN : YES, depth };
}

/**
 * Net (geta): a move that is not atari (the chain keeps two liberties) after
 * which every defender reply loses the chain, at once or by ladder.
 * Defender replies read: every empty point within distance 2 of the chain and
 * its liberties, every liberty of a touching enemy chain, and a pass for any
 * move elsewhere. A distant reply that breaks the follow-up ladder is not read.
 * - 'yes': `first` is the net move; `depth` the plies of the longest line.
 * - 'no': no net found by this shallow search, or the chain does not have two
 *   or three liberties, or idx is empty.
 * - 'unknown': node limit reached or a ko arose on a deciding line.
 * @param {import('./position.js').Position} pos
 * @param {number} idx a stone of the chain
 * @param {{maxNodes?: number}} [opts]
 * @returns {{verdict: 'yes'|'no'|'unknown', first: number, depth: number}}
 */
export function readNet(pos, idx, opts) {
  const none = { verdict: NO, first: -1, depth: 0 };
  if (!pos.board[idx]) return none;
  const chain = group(pos, idx);
  if (chain.libs.length < 2 || chain.libs.length > 3) return none;
  const ctx = makeCtx(opts);
  const r = guarded(ctx, null, () => netSearch(ctx, pos, idx, chain));
  return r || { verdict: UNKNOWN, first: -1, depth: 0 };
}

/** The search of `readNet` on a shared budget; throws when the budget is spent. */
function netSearch(ctx, pos, idx, chain) {
  const attacker = 3 - chain.color;
  let unknown = false;
  for (const m of nearbyEmpty(pos, chain.stones, 2)) {
    const p = play(ctx, pos, m, attacker);
    if (!p) continue;
    if (p.ko !== -1) { unknown = true; continue; }
    if (group(p, idx).libs.length !== 2) continue;
    const d = netDefend(ctx, p, idx, attacker);
    if (d.v === YES) return { verdict: YES, first: m, depth: d.depth + 1 };
    if (d.v === UNKNOWN) unknown = true;
  }
  return { verdict: unknown ? UNKNOWN : NO, first: -1, depth: 0 };
}

/**
 * Snapback: `color` plays idx and its chain there is left with one liberty;
 * if the opponent captures at once, `color` can legally play at once and take
 * the capturing chain, which holds more stones than `color` lost.
 * It claims nothing about the opponent declining the capture.
 * - 'yes': `stones` are the opponent stones taken by the recapture.
 * - 'no': any of the conditions fails (illegal move, no self-atari, ko on the
 *   recapture, the recapture takes no more stones than were given).
 * @param {import('./position.js').Position} pos
 * @param {number} idx
 * @param {1|2} color
 * @returns {{verdict: 'yes'|'no', stones: number[]}}
 */
export function readSnapback(pos, idx, color) {
  const none = { verdict: NO, stones: [] };
  const opp = 3 - color;
  if (pos.board[idx]) return none;
  const p1 = after(pos, idx, color);
  if (!p1) return none;
  const offered = group(p1, idx);
  if (offered.libs.length !== 1) return none;
  const lib = offered.libs[0];
  const p2 = after(p1, lib, opp);
  if (!p2 || p2.board[idx]) return none;
  let given = 0;
  for (let i = 0; i < p1.board.length; i++) if (p1.board[i] === color && !p2.board[i]) given++;
  const taker = group(p2, lib);
  if (taker.libs.length !== 1) return none;
  const p3 = after(p2, taker.libs[0], color);
  if (!p3) return none;
  const stones = [];
  for (let i = 0; i < p2.board.length; i++) if (p2.board[i] === opp && !p3.board[i]) stones.push(i);
  return stones.length > given && stones.includes(lib) ? { verdict: YES, stones } : none;
}

/** True when the chain borders a small empty region surrounded only by its colour. */
function hasEyeSpace(pos, chain) {
  const { nbr } = createTopology(pos.size);
  const seen = new Set();
  for (const l of chain.libs) {
    if (seen.has(l)) continue;
    const region = [l];
    seen.add(l);
    let closed = true;
    for (let i = 0; i < region.length && region.length <= MAX_EYE_SPACE; i++) {
      const p = region[i];
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        const v = pos.board[q];
        if (v === 0 && !seen.has(q)) { seen.add(q); region.push(q); } else if (v && v !== chain.color) closed = false;
      }
    }
    if (closed && region.length <= MAX_EYE_SPACE) return true;
  }
  return false;
}

/** True when the owner of `own` can gain liberties by a capture or an extension (with `strict`, one that adds a liberty). */
function canGain(pos, own, foe, strict = false) {
  for (const g of neighbourChains(pos, own)) {
    if (g.libs.length === 1 && !g.stones.includes(foe.stones[0])) return true;
  }
  const need = own.libs.length + (strict ? 1 : 0);
  for (const l of own.libs) {
    const q = after(pos, l, own.color);
    if (q && group(q, own.stones[0]).libs.length >= need) return true;
  }
  return false;
}

/**
 * Capture race between two touching chains of opposite colours without eyes.
 * Simulates both sides filling the other's outside liberties first, `pos.toPlay`
 * moving first, and checks at every step that the count rule holds: each fill
 * removes exactly one liberty, the filling stone cannot be taken, and neither
 * side can gain liberties by capturing or extending.
 * - 'yes': the count decides; `winner` is the colour that captures.
 * - 'no': not a race (empty point, same colour, or chains neither touching nor
 *   sharing a liberty).
 * - 'unknown': an eye space, two or more shared liberties (seki-prone), or a
 *   step where the count rule does not hold. `winner` is 0.
 * @param {import('./position.js').Position} pos
 * @param {number} a a stone of one chain
 * @param {number} b a stone of the other chain
 * @returns {{verdict: 'yes'|'no'|'unknown', winner: 0|1|2}}
 */
export function readRace(pos, a, b) {
  const unknown = { verdict: UNKNOWN, winner: 0 };
  if (!pos.board[a] || !pos.board[b] || pos.board[a] === pos.board[b]) return { verdict: NO, winner: 0 };
  const A = group(pos, a);
  const B = group(pos, b);
  const { nbr } = createTopology(pos.size);
  const touching = A.stones.some((p) => [0, 1, 2, 3].some((k) => B.stones.includes(nbr[p * 4 + k])));
  const shared = A.libs.filter((l) => B.libs.includes(l)).length;
  if (!touching && shared === 0) return { verdict: NO, winner: 0 };
  if (hasEyeSpace(pos, A) || hasEyeSpace(pos, B) || shared >= 2) return unknown;
  const at = { [A.color]: a, [B.color]: b };
  let p = pos;
  for (let step = 0; step < 2 * pos.size * pos.size; step++) {
    const mover = p.toPlay;
    const own = group(p, at[mover]);
    const foe = group(p, at[3 - mover]);
    if (foe.libs.length === 1) {
      const q = after(p, foe.libs[0], mover);
      return q && q.ko === -1 ? { verdict: YES, winner: mover } : unknown;
    }
    if (canGain(p, own, foe)) return unknown;
    let next = null;
    for (const l of foe.libs) {
      if (own.libs.includes(l)) continue;
      const q = after(p, l, mover);
      if (!q || q.ko !== -1) continue;
      const placed = group(q, l);
      if (group(q, at[3 - mover]).libs.length !== foe.libs.length - 1) continue;
      if (group(q, at[mover]).libs.length !== own.libs.length) continue;
      if (placed.libs.length < 2) continue;
      next = q;
      break;
    }
    if (!next) return unknown;
    p = next;
  }
  return unknown;
}

/**
 * The longest chain of concept steps the CPU may use from a reader's proof,
 * the same for every level (provisional, spec 13.5 item 7.2).
 */
export const STEP_LIMIT = 5;

/** Default node budget of one `readLife` or `readSemeai` call. */
export const LIFE_MAX_NODES = 20000;
const ALIVE = 'alive';
const DEAD = 'dead';
const KO = 'ko';
/** Empty points around a group beyond which it counts as open and is not read. */
export const MAX_REGION = 16;
/** Liberties of a touching enemy chain up to which the defender fills its outside liberties. */
const RACE_FILL_LIBS = 4;
/** Nodes a net read may spend inside `readLife`. */
const NET_NODES = 300;
const NO_RESULT = Object.freeze({ res: UNKNOWN, depth: 0, steps: [] });
/** Search flags: the side that retook a ko once in this line, as if its threat had been answered. */
const RETOOK_BY = { 1: 1, 2: 2 };
const RETOOK = 3;

/** Catalogue concept for each named eye shape of `status.js`. */
const SHAPE_CONCEPT = {
  'one-point': 'eye',
  'two-point': 'two-space-eye',
  'straight-three': 'straight-three',
  'bent-three': 'bent-three',
  'straight-four': 'straight-four',
  'bent-four': 'bent-four',
  'square-four': 'square-four',
  'pyramid-four': 'pyramid-four',
  'bulky-five': 'bulky-five',
  'cross-five': 'cross-five',
  'rabbity-six': 'rabbity-six',
  'rectangular-six': 'rectangular-six',
};

/**
 * @typedef {{move: number, steps: {move: number, color: 1|2, concept: string}[]}} Line
 * `move` is the move of the first step. A step that recognises a settled
 * position places no stone and has move PASS (-1).
 */

/**
 * @typedef {{status: 'alive'|'dead'|'unsettled'|'ko'|'unknown', kill?: Line, live?: Line,
 *   ko?: number, depth: number, nodes: number, wide?: true}} LifeResult
 * `wide`: the read asked a ladder or net reader, whose answer can depend on
 * stones anywhere on the board.
 */

/** Stones of the group at idx: its chain, the chains sharing its eye spaces, and the chains linked to those. */
function lifeGroup(pos, idx) {
  const { nbr } = createTopology(pos.size);
  const color = pos.board[idx];
  const inGroup = new Set();
  const chains = [];
  const addChain = (s) => {
    const c = chainAt(pos, s);
    c.stones.forEach((t) => inGroup.add(t));
    chains.push(c);
  };
  addChain(idx);
  for (const c of groupOf(pos, idx).chains) if (!inGroup.has(c.stones[0])) addChain(c.stones[0]);
  for (let i = 0; i < chains.length; i++) {
    for (const l of chains[i].liberties) {
      for (let k = l * 4; k < l * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || pos.board[q] !== color || inGroup.has(q)) continue;
        if (linked(pos, chains[i].stones[0], q)) addChain(q);
      }
    }
  }
  return [...inGroup];
}

/** The defender's chains now: those on a stone of the group or a point of its region at the start. */
function groupNow(st, p) {
  const chainOf = new Int16Array(p.board.length).fill(-1);
  const chains = [];
  for (const b of st.base) {
    if (p.board[b] !== st.D || chainOf[b] >= 0) continue;
    const c = chainAt(p, b);
    c.stones.forEach((s) => { chainOf[s] = chains.length; });
    chains.push(c);
  }
  return { chains, chainOf };
}

/** Empty points reachable from the group's liberties over empty points; null beyond MAX_REGION. */
function regionOf(p, nbr, chains) {
  const inF = new Uint8Array(p.board.length);
  const F = [];
  for (const c of chains) for (const l of c.liberties) if (!inF[l]) { inF[l] = 1; F.push(l); }
  for (let i = 0; i < F.length; i++) {
    if (F.length > MAX_REGION) return null;
    for (let k = F[i] * 4; k < F[i] * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && !p.board[q] && !inF[q]) { inF[q] = 1; F.push(q); }
    }
  }
  return F.length > MAX_REGION ? null : { F, inF };
}

/**
 * Nakade: the space the group's chain encloses (empty points and enemy stones)
 * is an unsettled named shape of three to six points with one enemy stone on
 * its vital point that the group cannot take at once, the chains around it
 * have no liberty outside it, and the enemy stones around them outlast it.
 */
function nakadeDead(st, p) {
  const { D, A, nbr } = st;
  const { board } = p;
  const own = chainAt(p, st.idx);
  const inE = new Set(own.liberties);
  const E = [...own.liberties];
  for (let i = 0; i < E.length; i++) {
    if (E.length > 6) return false;
    for (let k = E[i] * 4; k < E[i] * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && board[q] !== D && !inE.has(q)) { inE.add(q); E.push(q); }
    }
  }
  if (E.length < 3 || E.length > 6) return false;
  const foes = E.filter((q) => board[q] === A);
  if (foes.length !== 1) return false;
  const shape = eyeShape(E, p.size);
  if (!shape || shape.status !== 'unsettled' || shape.vital !== foes[0]) return false;
  if (chainAt(p, foes[0]).liberties.length < 2) return false;
  const seen = new Set();
  const walls = [];
  for (const q of E) {
    for (let k = q * 4; k < q * 4 + 4; k++) {
      const r = nbr[k];
      if (r < 0 || board[r] !== D || seen.has(r)) continue;
      const c = chainAt(p, r);
      c.stones.forEach((s) => seen.add(s));
      if (c.liberties.some((l) => !inE.has(l))) return false;
      walls.push(c);
    }
  }
  const need = Math.max(3, EYE_LIBS[E.length] + 2);
  for (const c of walls) {
    for (const s of c.stones) {
      for (let k = s * 4; k < s * 4 + 4; k++) {
        const r = nbr[k];
        if (r >= 0 && board[r] === A && !inE.has(r) && chainAt(p, r).liberties.length < need) return false;
      }
    }
  }
  return true;
}

/**
 * Necessary for Benson's test at idx: two regions next to the chain (empty
 * points and enemy stones) whose empty points are all its liberties. A region
 * larger than four times its liberties plus four is taken as not healthy,
 * which can only miss a pass-alive chain, never invent one.
 */
function bensonPossible(st, p, own) {
  const { nbr, D } = st;
  const isLib = new Set(own.liberties);
  const seen = new Set();
  const cap = 4 * own.liberties.length + 4;
  let healthy = 0;
  for (const l of own.liberties) {
    if (seen.has(l)) continue;
    seen.add(l);
    const pts = [l];
    let ok = true;
    for (let i = 0; i < pts.length; i++) {
      if (pts.length > cap) { ok = false; break; }
      const q = pts[i];
      if (!p.board[q] && !isLib.has(q)) { ok = false; break; }
      for (let k = q * 4; k < q * 4 + 4; k++) {
        const r = nbr[k];
        if (r >= 0 && p.board[r] !== D && !seen.has(r)) { seen.add(r); pts.push(r); }
      }
    }
    if (ok && ++healthy >= 2) return true;
  }
  return false;
}

/**
 * Terminal positions: the chain at idx captured; pass-alive (Benson); a
 * living named shape or two eye spaces of at most six points that the chain
 * at idx borders alone; a verified simple seki; a dead named shape by the
 * rule of `groupStatus`; nakade. Null when none applies.
 */
function settle(st, p) {
  const { idx, D, A } = st;
  if (p.board[idx] !== D) return { res: DEAD, concept: 'capture' };
  const own = chainAt(p, idx);
  let alive = null;
  if (bensonPossible(st, p, own)) {
    alive = passAlive(p, D);
    if (alive[idx]) return { res: ALIVE, concept: 'two-eyes' };
  }
  const g = groupOf(p, idx);
  let small = 0;
  for (const r of g.regions) {
    if (r.chains.length !== 1 || r.chains[0] !== 0) continue;
    const shape = eyeShape(r.points, p.size);
    if (shape && shape.status === 'alive' && !(CORNER_SENSITIVE.has(shape.name) && nearCorner(r.points, p.size))) {
      return { res: ALIVE, concept: SHAPE_CONCEPT[shape.name] };
    }
    if (r.points.length <= 6) small++;
  }
  // Note: the enemy can fill neither of two spaces bordered by one chain, and six points hold no living enemy group.
  if (small >= 2) return { res: ALIVE, concept: 'two-eyes' };
  if (g.chains.length === 1 && own.liberties.length === 2 && verifiedSeki(p, g, alive || passAlive(p, D))) {
    return { res: ALIVE, concept: 'seki' };
  }
  if (g.chains.length === 1 && g.regions.length === 1) {
    const inside = new Set(g.regions[0].points);
    if (g.chains[0].liberties.every((l) => inside.has(l))) {
      const v = surroundedVerdict(p, g, sekiSuspect(p, g, passAlive(p, A)));
      if (v === DEAD) return { res: DEAD, concept: SHAPE_CONCEPT[eyeShape(g.regions[0].points, p.size).name] };
    }
  }
  return nakadeDead(st, p) ? { res: DEAD, concept: 'nakade' } : null;
}

/**
 * Candidate moves for `s`, each with the catalogue concept that proposes it,
 * in order of proposal: captures, extensions out of atari, vital points,
 * ataris, half-eye points, for the defender the outside liberties of short
 * touching enemy chains, then the region's other points by their kind.
 */
function propose(st, p, s, G, area, flags) {
  const { D, A, nbr, size } = st;
  const { board } = p;
  const out = new Map();
  const add = (m, concept) => { if (!out.has(m)) out.set(m, concept); };
  const { F, inF } = area;
  const stones = G.chains.flatMap((c) => c.stones);
  const foeSeen = new Uint8Array(board.length);
  const foes = [];
  for (const pt of stones.concat(F)) {
    for (let k = pt * 4; k < pt * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || board[q] !== A || foeSeen[q]) continue;
      const c = chainAt(p, q);
      c.stones.forEach((t) => { foeSeen[t] = 1; });
      c.touches = c.stones.some((t) => [0, 1, 2, 3].some((j) => {
        const r = nbr[t * 4 + j];
        return r >= 0 && G.chainOf[r] >= 0;
      }));
      foes.push(c);
    }
  }
  const regions = [];
  const seen = new Uint8Array(board.length);
  for (const f of F) {
    if (seen[f]) continue;
    seen[f] = 1;
    const pts = [f];
    let enclosed = true;
    for (let i = 0; i < pts.length; i++) {
      for (let k = pts[i] * 4; k < pts[i] * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (!board[q]) { if (!seen[q]) { seen[q] = 1; pts.push(q); } } else if (board[q] !== D) enclosed = false;
      }
    }
    regions.push({ pts, enclosed });
  }
  const vitals = [];
  for (const r of regions) {
    if (!r.enclosed) continue;
    const shape = eyeShape(r.pts, size);
    if (shape && shape.status === 'unsettled') vitals.push(shape.vital);
  }
  const halfEyes = [];
  for (const f of F) {
    let eyeLike = true;
    for (let k = f * 4; k < f * 4 + 4; k++) if (nbr[k] >= 0 && board[nbr[k]] !== D) eyeLike = false;
    if (!eyeLike) continue;
    const x = f % size;
    const y = (f - x) / size;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < size && ny < size && inF[ny * size + nx]) halfEyes.push(ny * size + nx);
    }
  }
  if (s === A) {
    for (const c of G.chains) if (c.liberties.length === 1) add(c.liberties[0], 'capture');
    for (const c of foes) if (c.touches && c.liberties.length === 1) add(c.liberties[0], 'extend');
    vitals.forEach((v) => add(v, 'vital-point'));
    for (const c of G.chains) if (c.liberties.length === 2) c.liberties.forEach((l) => add(l, 'atari'));
    halfEyes.forEach((h) => add(h, 'half-eye'));
    for (const r of regions) if (r.enclosed) r.pts.forEach((q) => add(q, 'placement'));
    for (const c of foes) if (c.liberties.every((l) => inF[l])) c.liberties.forEach((l) => add(l, 'nakade'));
    for (const r of regions) if (!r.enclosed) r.pts.forEach((q) => add(q, 'eye-space'));
    if (p.ko >= 0 && (flags & RETOOK)) add(PASS, 'ko-threat');
  } else {
    for (const c of foes) if (c.liberties.length === 1) add(c.liberties[0], 'capture');
    for (const c of G.chains) if (c.liberties.length === 1) add(c.liberties[0], 'extend');
    vitals.forEach((v) => add(v, 'vital-point'));
    for (const f of F) {
      const ids = new Set();
      for (let k = f * 4; k < f * 4 + 4; k++) if (nbr[k] >= 0 && G.chainOf[nbr[k]] >= 0) ids.add(G.chainOf[nbr[k]]);
      if (ids.size >= 2) add(f, 'connect');
    }
    halfEyes.forEach((h) => add(h, 'half-eye'));
    for (const c of foes) if (c.touches && c.liberties.length === 2) c.liberties.forEach((l) => add(l, 'atari'));
    // Note: a race against a short touching chain is won by filling its liberties outside the region first.
    for (const c of foes) if (c.touches && c.liberties.length <= RACE_FILL_LIBS) c.liberties.forEach((l) => { if (!inF[l]) add(l, 'fill-outside-liberties-first'); });
    for (const r of regions) r.pts.forEach((q) => add(q, r.enclosed ? 'build-eye-shape' : 'widen-eye-space'));
    add(PASS, p.ko >= 0 ? 'ko-threat' : 'pass');
  }
  return [...out];
}

const boardKey = (p) => String.fromCharCode.apply(null, p.board);

/** Stores a proven result for reuse at any remaining depth at least its own. */
function remember(st, key, r) {
  st.tt.set(key, r);
  return r;
}

/** Marks that the step limit stopped a branch. */
function cutHere(ctx) {
  ctx.cut = true;
  ctx.cuts++;
  return NO_RESULT;
}

/**
 * An unknown answer, cached when no repetition on the path shaped it: one the
 * step limit caused answers any query with at most `left` steps, any other
 * answers every query.
 */
function unknownAt(st, key, left, mark) {
  const { ctx } = st;
  if (ctx.reps === mark.reps) st.tt.set(key, { res: UNKNOWN, left: ctx.cuts === mark.cuts ? Infinity : left, cut: ctx.cuts !== mark.cuts });
  return NO_RESULT;
}

/**
 * One side's search with `left` steps: the best result for `s`, from the
 * defender's view ('alive', 'dead', 'ko' or 'unknown'), with its depth and
 * steps. Sets `ctx.cut` when the step limit stopped a branch.
 */
function lifeSearch(st, p, s, left, flags) {
  const { ctx, A, idx } = st;
  if (left <= 0) return cutHere(ctx);
  const t = settle(st, p);
  if (t) return { res: t.res, depth: 1, steps: [{ move: PASS, color: s, concept: t.concept }] };
  const here = boardKey(p);
  const key = `${here}${s}|${p.ko}|${flags}${flags ? st.koBoard : ''}`;
  const hit = st.tt.get(key);
  if (hit) {
    if (hit.res !== UNKNOWN && hit.depth <= left) return hit;
    if (hit.res === UNKNOWN && left <= hit.left) return hit.cut ? cutHere(ctx) : NO_RESULT;
  }
  const mark = { reps: ctx.reps, cuts: ctx.cuts };
  const own = chainAt(p, idx);
  // A multi-stone capture cannot start simple ko. While the target is
  // in atari, only an extension or a capture touching it can add liberties.
  // Read these before bounding the eye region: it may be open elsewhere.
  const forced = own.stones.length > 1 && own.liberties.length === 1 && p.ko < 0 && !flags;
  if (forced && s === A) {
    if (left < 2) return cutHere(ctx);
    const move = own.liberties[0];
    const q = play(ctx, p, move, A);
    if (q && !q.board[idx]) return remember(st, key, {
      res: DEAD, depth: 2, steps: [{move, color: A, concept: 'capture'}],
    });
  }
  const G = groupNow(st, p);
  if (s === A && own.liberties.length === 2) {
    ctx.wide = true;
    const r = ladderAttack(ctx, p, idx, A);
    if (r.v === YES) return remember(st, key, { res: DEAD, depth: 1, steps: [{ move: r.first, color: A, concept: 'ladder' }] });
  }
  const area = regionOf(p, st.nbr, G.chains);
  if (!area && !forced) {
    if (s === A && own.liberties.length >= 2 && own.liberties.length <= 3) {
      ctx.wide = true;
      const sub = { nodes: 0, max: Math.min(NET_NODES, ctx.max - ctx.nodes) };
      let r = null;
      try { r = netSearch(sub, p, idx, group(p, idx)); } catch (e) { if (e !== OUT_OF_NODES) throw e; }
      ctx.nodes += Math.min(sub.nodes, sub.max);
      if (r && r.verdict === YES) return remember(st, key, { res: DEAD, depth: 1, steps: [{ move: r.first, color: A, concept: 'net' }] });
    }
    // Note: an open group is not read; this unknown does not come from the step limit.
    return unknownAt(st, key, left, mark);
  }
  if (left < 2) return cutHere(ctx);
  const want = s === A ? DEAD : ALIVE;
  // Note: from ply `narrow` of the iteration on, only the first legal move is read and its result is the node's.
  const narrowed = st.narrow > 0 && st.top - left >= st.narrow;
  let unknown = false;
  let legal = 0;
  let depth = 0;
  let koLine = null;
  let worst = null;
  let moves;
  if (forced && s !== A) {
    const saves = new Map([[own.liberties[0], 'extend']]);
    for (const enemy of neighbourChains(p, group(p, idx))) {
      if (enemy.libs.length === 1) saves.set(enemy.libs[0], 'capture');
    }
    // Passing represents all moves that leave the same immediate capture.
    saves.set(PASS, 'pass');
    moves = saves;
    ctx.wide = true;
  } else if (area) moves = propose(st, p, s, G, area, flags);
  else return unknownAt(st, key, left, mark);
  for (const [m, concept] of moves) {
    if (narrowed && legal) break;
    const q = play(ctx, p, m, s);
    if (!q) continue;
    legal++;
    const qk = `${boardKey(q)}${3 - s}|${q.ko}|${flags}`;
    if (st.path.has(qk)) { unknown = true; ctx.reps++; continue; }
    st.path.add(qk);
    const r = lifeSearch(st, q, 3 - s, left - 1, flags);
    st.path.delete(qk);
    const named = concept === 'placement' && chainAt(q, m).liberties.length === 1 ? 'throw-in' : concept;
    const steps = [{ move: m, color: s, concept: named }, ...r.steps];
    if (r.res === want) return remember(st, key, { res: want, depth: r.depth + 1, steps });
    if (r.res === UNKNOWN) { unknown = true; continue; }
    depth = Math.max(depth, r.depth + 1);
    if (r.res === KO) { if (!koLine) koLine = { steps, ko: r.ko }; } else if (!worst || r.depth + 1 > worst.depth) worst = { depth: r.depth + 1, steps };
  }
  if (unknown) return unknownAt(st, key, left, mark);
  if (p.ko >= 0 && (flags & RETOOK_BY[s]) && here !== st.koBoard && after({ ...p, ko: -1 }, p.ko, s)) {
    // Note: barred again after its own retake and after play elsewhere, the side needs another threat, so the fight stays open.
    return unknownAt(st, key, left, mark);
  }
  if (p.ko >= 0 && !(flags & RETOOK)) {
    // Note: the barred side retakes once as if its threat were answered; it wins the ko if it can then settle the fight while the opponent plays elsewhere.
    const q = play(ctx, { ...p, ko: -1 }, p.ko, s);
    if (q) {
      // Note: if the same position comes back with the side barred again, the retake gained nothing and counts as lost.
      st.koBoard = here;
      const r = lifeSearch(st, q, 3 - s, left - 1, flags | RETOOK_BY[s]);
      st.koBoard = null;
      const steps = [{ move: p.ko, color: s, concept: 'ko' }, ...r.steps];
      if (r.res === UNKNOWN) return unknownAt(st, key, left, mark);
      if (r.res === want || r.res === KO) return remember(st, key, { res: KO, depth: Math.max(depth, r.depth + 1), steps, ko: p.last });
      depth = Math.max(depth, r.depth + 1);
      if (!worst || r.depth + 1 > worst.depth) worst = { depth: r.depth + 1, steps };
    }
  }
  if (koLine) return remember(st, key, { res: KO, depth, steps: koLine.steps, ko: koLine.ko });
  if (!legal && !worst) {
    // Note: the attacker has no legal move in the region, so the group cannot be taken.
    return remember(st, key, { res: ALIVE, depth: 1, steps: [{ move: PASS, color: s, concept: 'two-eyes' }] });
  }
  return remember(st, key, { res: s === A ? ALIVE : DEAD, depth, steps: worst.steps });
}

/** The combined verdict of the two searches, or null while it can still change. */
function lifeVerdict(a, d) {
  if (d && d.res === DEAD) return { status: DEAD, depth: d.depth };
  if (a && a.res === ALIVE) return { status: ALIVE, depth: a.depth };
  if (!a || !d) return null;
  if (a.res === UNKNOWN || d.res === UNKNOWN) return { status: UNKNOWN, depth: 0 };
  const depth = Math.max(a.depth, d.depth);
  if (a.res === DEAD && d.res === ALIVE) return { status: 'unsettled', depth };
  return { status: KO, depth, ko: a.res === KO ? a.ko : d.ko };
}

const lineOf = (part) => (part && part.res !== UNKNOWN && part.steps.length ? { move: part.steps[0].move, steps: part.steps } : undefined);

/**
 * Life and death of the group at idx (its chain, the chains sharing its eye
 * spaces and the chains linked to those), read without regard to level.
 * The attacker moving first and the defender moving first are searched apart,
 * by iterative deepening over steps, both on one node budget:
 * - 'alive': it lives with the attacker moving first; 'dead': it dies even
 *   with its own move first, where dying means that the chain at idx is
 *   captured (a weak chain read from its own stone can die while the rest
 *   of the group lives); 'unsettled': the first move decides; 'ko': the
 *   side moving first gets a ko at best (`ko` is the capturing point);
 *   'unknown': a branch that could change the verdict was not decided.
 * - Seki counts as 'alive' (the group does not die).
 * - A group whose empty surroundings exceed 16 points is open and 'unknown'
 *   without search, unless a ladder or net takes its chain.
 * - `kill`: the line with the attacker moving first; `live`: with the
 *   defender moving first; each present once that search is decided.
 * - `depth`: the smallest step limit within which the verdict is proven, so
 *   a call with `maxSteps: n` reads at most n steps and equals
 *   `withinSteps(readLife(pos, idx), n)`. `nodes`: positions created.
 * - `narrow` (0 off): from that ply of each deepening iteration on, only the
 *   first legal move of a node's own order is read and decides the node, as
 *   GNU Go narrows deep reading; the verdict is then a heuristic one.
 * @param {import('./position.js').Position} pos
 * @param {number} idx a stone of the group; an empty point gives 'unknown'
 * @param {{maxNodes?: number, maxSteps?: number, narrow?: number}} [opts]
 * @returns {LifeResult}
 */
export function readLife(pos, idx, opts = {}) {
  const maxNodes = opts.maxNodes ?? LIFE_MAX_NODES;
  const maxSteps = opts.maxSteps ?? Infinity;
  if (!(idx >= 0 && idx < pos.board.length) || !pos.board[idx]) return { status: UNKNOWN, depth: 0, nodes: 0 };
  const D = pos.board[idx];
  const A = 3 - D;
  const { nbr } = createTopology(pos.size);
  const stones = lifeGroup(pos, idx);
  const area = regionOf(pos, nbr, stones.map((s) => chainAt(pos, s)));
  const st = {
    idx, D, A, nbr, size: pos.size, ctx: { nodes: 0, max: maxNodes, cut: false, cuts: 0, reps: 0 },
    base: stones.concat(area ? area.F : []), tt: new Map(), path: null, koBoard: null, narrow: opts.narrow ?? 0, top: 0,
  };
  const parts = { [A]: null, [D]: null };
  let v = null;
  try {
    for (let d = 1; d <= maxSteps && !v; d++) {
      for (const s of [A, D]) {
        if (parts[s]) continue;
        const root = { ...pos, toPlay: s, ko: pos.toPlay === s ? pos.ko : -1 };
        st.ctx.cut = false;
        st.path = new Set([`${boardKey(root)}${s}|${root.ko}|0`]);
        st.top = d;
        const r = lifeSearch(st, root, s, d, 0);
        if (r.res !== UNKNOWN) parts[s] = { ...r, depth: d };
        else if (!st.ctx.cut) parts[s] = { ...r, depth: 0 };
      }
      v = lifeVerdict(parts[A], parts[D]);
    }
  } catch (e) {
    if (e !== OUT_OF_NODES) throw e;
  }
  const nodes = Math.min(st.ctx.nodes, maxNodes);
  const wide = st.ctx.wide ? { wide: true } : {};
  if (!v || v.status === UNKNOWN) return { status: UNKNOWN, depth: 0, nodes, ...wide };
  const out = { status: v.status, depth: v.depth, nodes, ...wide };
  const kill = lineOf(parts[A]);
  const live = lineOf(parts[D]);
  if (kill) out.kill = kill;
  if (live) out.live = live;
  if (v.status === KO) out.ko = v.ko;
  return out;
}

/**
 * True when `readLife` would search the group at idx: its empty surroundings
 * are at most `MAX_REGION` points. An open group is read only for a ladder or
 * a net.
 * @param {import('./position.js').Position} pos
 * @param {number} idx a stone of the group
 */
export function enclosed(pos, idx) {
  if (!(idx >= 0 && idx < pos.board.length) || !pos.board[idx]) return false;
  const { nbr } = createTopology(pos.size);
  return regionOf(pos, nbr, lifeGroup(pos, idx).map((s) => chainAt(pos, s))) !== null;
}

/**
 * The CPU's view of a reader result: unchanged when its proof needs at most
 * `limit` steps, else the same shape with status 'unknown' and no lines.
 * @template {{status: string, depth: number}} R
 * @param {R} result a result of `readLife` or `readSemeai`
 * @param {number} [limit]
 * @returns {R}
 */
export function withinSteps(result, limit = STEP_LIMIT) {
  if (result.depth <= limit) return result;
  const { kill, live, lineA, lineB, ko, ...rest } = result;
  return { ...rest, status: UNKNOWN };
}

const SEKI = 'seki';

/** Empty regions next to `chain` that only its own stones border, each as a list of points. */
function ownEyes(pos, chain) {
  const { nbr } = createTopology(pos.size);
  const mine = new Set(chain.stones);
  const seen = new Set();
  const out = [];
  for (const l of chain.libs) {
    if (seen.has(l)) continue;
    seen.add(l);
    const pts = [l];
    let closed = true;
    for (let i = 0; i < pts.length; i++) {
      for (let k = pts[i] * 4; k < pts[i] * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (!pos.board[q]) { if (!seen.has(q)) { seen.add(q); pts.push(q); } } else if (!mine.has(q)) closed = false;
      }
    }
    if (closed) out.push(pts);
  }
  return out;
}

/**
 * Textbook seki: neither chain has an eye space or an outside liberty, they
 * share two or more liberties, either colour filling any of them puts its own
 * chain in atari without capturing, and neither can gain liberties.
 */
function staticSeki(pos, A, B) {
  if (hasEyeSpace(pos, A) || hasEyeSpace(pos, B)) return false;
  if (A.libs.length < 2 || A.libs.some((l) => !B.libs.includes(l)) || B.libs.some((l) => !A.libs.includes(l))) return false;
  if (canGain(pos, A, B) || canGain(pos, B, A)) return false;
  const stones = pos.board.reduce((n, v) => n + (v ? 1 : 0), 0);
  for (const l of A.libs) {
    for (const c of [A.color, B.color]) {
      const q = after({ ...pos, ko: -1 }, l, c);
      if (!q || q.board.reduce((n, v) => n + (v ? 1 : 0), 0) !== stones + 1 || group(q, l).libs.length !== 1) return false;
    }
  }
  return true;
}

/**
 * One eye against none: the chain with the eye counts its outside liberties,
 * the race liberties of its one eye (`EYE_LIBS`) and the shared liberties; the
 * other only its outside liberties. Applies when exactly one chain has exactly
 * one eye, the other has no eye space, and neither can gain liberties (an
 * extension must add one). The count holds for eyes of one or two points and
 * for killable named shapes; a living named shape wins for the eye side
 * (unless corner-sensitive near the corner); any other eye gives 0. Returns
 * the winner with `mover` to play, or 0.
 */
function eyeRace(pos, A, B, mover) {
  const eA = ownEyes(pos, A);
  const eB = ownEyes(pos, B);
  let E;
  let N;
  let eye;
  if (eA.length === 1 && eB.length === 0) { E = A; N = B; eye = eA[0]; } else if (eB.length === 1 && eA.length === 0) { E = B; N = A; eye = eB[0]; } else return 0;
  // Note: an extension that keeps the liberty count does not change the race, so only a strict gain stops the count.
  if (eye.length > 7 || hasEyeSpace(pos, N) || canGain(pos, A, B, true) || canGain(pos, B, A, true)) return 0;
  if (eye.length >= 3) {
    const shape = eyeShape(eye, pos.size);
    if (!shape) return 0;
    // Note: a living shape cannot be filled, so the eye side wins; a corner-sensitive one near the corner is left to the search.
    if (shape.status === 'alive') return CORNER_SENSITIVE.has(shape.name) && nearCorner(eye, pos.size) ? 0 : E.color;
  }
  const inEye = new Set(eye);
  const shared = E.libs.filter((l) => N.libs.includes(l)).length;
  const outE = E.libs.filter((l) => !inEye.has(l) && !N.libs.includes(l)).length;
  const outN = N.libs.filter((l) => !E.libs.includes(l)).length;
  const eff = { [E.color]: outE + EYE_LIBS[eye.length] + shared, [N.color]: outN };
  return eff[mover] >= eff[3 - mover] ? mover : 3 - mover;
}

/** Terminal of the race search: a capture, the exact count, one eye against none, or a textbook seki. */
function raceSettle(sm, p, passes) {
  const { a, b, ca, cb } = sm;
  if (p.board[a] !== ca) return { res: cb, concept: 'capture' };
  if (p.board[b] !== cb) return { res: ca, concept: 'capture' };
  if (passes >= 2) return { res: SEKI, concept: 'seki' };
  const r = readRace(p, a, b);
  if (r.verdict === YES) return { res: r.winner, concept: 'capturing-race' };
  const A = group(p, a);
  const B = group(p, b);
  const w = eyeRace(p, A, B, p.toPlay);
  if (w) return { res: w, concept: 'eye-in-a-race' };
  if (staticSeki(p, A, B)) return { res: SEKI, concept: 'seki' };
  return null;
}

/** Candidate moves of the race for `s`, each with the concept that proposes it. */
function raceMoves(sm, p, s) {
  const own = group(p, s === sm.ca ? sm.a : sm.b);
  const foe = group(p, s === sm.ca ? sm.b : sm.a);
  const out = new Map();
  const add = (m, c) => { if (!out.has(m)) out.set(m, c); };
  const near = neighbourChains(p, own);
  for (const g of near) if (g.libs.length === 1) add(g.libs[0], 'capture');
  if (own.libs.length === 1) add(own.libs[0], 'extend');
  for (const l of foe.libs) if (!own.libs.includes(l)) add(l, 'fill-outside-liberties-first');
  for (const g of near) if (g.libs.length === 2) g.libs.forEach((l) => add(l, 'atari'));
  for (const l of own.libs) {
    if (foe.libs.includes(l)) add(l, 'capturing-race');
    else add(l, 'extend');
  }
  add(PASS, 'pass');
  return [...out];
}

/** One side's race search with `left` steps: the winner colour, 'seki' or 'unknown', from `s` to move. */
function raceSearch(sm, p, s, left, passes) {
  const { ctx } = sm;
  if (left <= 0) { ctx.cut = true; return NO_RESULT; }
  const t = raceSettle(sm, p, passes);
  if (t) return { res: t.res, depth: 1, steps: [{ move: PASS, color: s, concept: t.concept }] };
  const key = `${boardKey(p)}${s}|${p.ko}|${passes}`;
  const hit = sm.tt.get(key);
  if (hit && hit.depth <= left) return hit;
  if (left < 2) { ctx.cut = true; return NO_RESULT; }
  // Note: from ply `narrow` of the iteration on, only the first legal move is read and its result is the node's.
  const narrowed = sm.narrow > 0 && sm.top - left >= sm.narrow;
  let tried = 0;
  let unknown = false;
  let seki = null;
  let worst = null;
  for (const [m, concept] of raceMoves(sm, p, s)) {
    if (narrowed && tried) break;
    const q = play(ctx, p, m, s);
    if (!q) continue;
    tried++;
    // Note: a ko inside a race makes the line unknown, as in the other tactical readers.
    if (q.ko !== -1) { unknown = true; continue; }
    const qk = `${boardKey(q)}${3 - s}|${m === PASS ? passes + 1 : 0}`;
    if (sm.path.has(qk)) { unknown = true; continue; }
    sm.path.add(qk);
    const r = raceSearch(sm, q, 3 - s, left - 1, m === PASS ? passes + 1 : 0);
    sm.path.delete(qk);
    const named = concept === 'fill-outside-liberties-first' && group(q, m).libs.length === 1 ? 'throw-in' : concept;
    const line = { res: r.res, depth: r.depth + 1, steps: [{ move: m, color: s, concept: named }, ...r.steps] };
    if (r.res === s) { sm.tt.set(key, line); return line; }
    if (r.res === UNKNOWN) { unknown = true; continue; }
    if (r.res === SEKI) { if (!seki || line.depth > seki.depth) seki = line; } else if (!worst || line.depth > worst.depth) worst = line;
  }
  if (unknown) return NO_RESULT;
  const best = seki || worst;
  const depth = Math.max(seki ? seki.depth : 0, worst ? worst.depth : 0);
  const r = { res: best.res, depth, steps: best.steps };
  sm.tt.set(key, r);
  return r;
}

/**
 * True when the chain at `a` or the chain at `b` can extend into one of its
 * liberties and gain a liberty: such chains run rather than race, so a race
 * read on them is rarely decided. A cheap test before `readSemeai`.
 * @param {import('./position.js').Position} pos
 * @param {number} a a stone of one chain
 * @param {number} b a stone of the other chain
 */
export function canRun(pos, a, b) {
  for (const x of [a, b]) {
    const own = group(pos, x);
    for (const l of own.libs) {
      const q = after(pos, l, own.color);
      if (q && group(q, x).libs.length > own.libs.length) return true;
    }
  }
  return false;
}

/**
 * Capturing race between the chain at `a` and the chain at `b` (opposite
 * colours, touching or sharing a liberty), read with each colour moving first:
 * - 'a' / 'b': that chain captures the other whoever moves first; 'first': the
 *   side moving first wins; 'seki': neither can capture; 'unknown': the two
 *   searches do not combine into one of these, or a branch was not decided.
 * - Where `readRace` confirms the liberty count for both movers, the count
 *   decides in one step (`capturing-race`) and the result carries `count`
 *   (outside liberties of each chain and the shared ones). One eye against
 *   no eye (`eye-in-a-race`) and a textbook seki (`seki`) are one step each.
 *   Otherwise a search over captures, extensions, liberty fills, ataris and
 *   passes, by iterative deepening over steps; two passes in a row end it in
 *   seki. A ko in a line makes it unknown.
 * - `lineA`: the line with the colour of `a` moving first; `lineB` with the
 *   colour of `b`. `depth`, `nodes`, `maxSteps` and `narrow` as for `readLife`.
 * @param {import('./position.js').Position} pos
 * @param {number} a a stone of one chain
 * @param {number} b a stone of the other chain
 * @param {{maxNodes?: number, maxSteps?: number, narrow?: number}} [opts]
 * @returns {{status: 'a'|'b'|'first'|'seki'|'unknown', count?: {a: number, b: number, shared: number},
 *   lineA?: Line, lineB?: Line, depth: number, nodes: number}}
 */
export function readSemeai(pos, a, b, opts = {}) {
  const maxNodes = opts.maxNodes ?? LIFE_MAX_NODES;
  const maxSteps = opts.maxSteps ?? Infinity;
  const none = { status: UNKNOWN, depth: 0, nodes: 0 };
  const n = pos.board.length;
  if (!(a >= 0 && a < n && b >= 0 && b < n) || !pos.board[a] || !pos.board[b] || pos.board[a] === pos.board[b]) return none;
  const A = group(pos, a);
  const B = group(pos, b);
  const { nbr } = createTopology(pos.size);
  const touching = A.stones.some((p) => [0, 1, 2, 3].some((k) => B.stones.includes(nbr[p * 4 + k])));
  const shared = A.libs.filter((l) => B.libs.includes(l)).length;
  if (!touching && !shared) return none;
  const sm = { a, b, ca: pos.board[a], cb: pos.board[b], ctx: { nodes: 0, max: maxNodes, cut: false }, tt: new Map(), path: null, narrow: opts.narrow ?? 0, top: 0 };
  const parts = { [sm.ca]: null, [sm.cb]: null };
  let decided = false;
  try {
    for (let d = 1; d <= maxSteps && !decided; d++) {
      for (const s of [sm.ca, sm.cb]) {
        if (parts[s]) continue;
        const root = { ...pos, toPlay: s, ko: pos.toPlay === s ? pos.ko : -1 };
        sm.ctx.cut = false;
        sm.path = new Set([`${boardKey(root)}${s}|0`]);
        sm.top = d;
        const r = raceSearch(sm, root, s, d, 0);
        if (r.res !== UNKNOWN) parts[s] = { ...r, depth: d };
        else if (!sm.ctx.cut) parts[s] = { ...r, depth: 0 };
      }
      decided = !!(parts[sm.ca] && parts[sm.cb]);
    }
  } catch (e) {
    if (e !== OUT_OF_NODES) throw e;
  }
  const nodes = Math.min(sm.ctx.nodes, maxNodes);
  const pa = parts[sm.ca];
  const pb = parts[sm.cb];
  if (!pa || !pb || pa.res === UNKNOWN || pb.res === UNKNOWN) return { status: UNKNOWN, depth: 0, nodes };
  let status = UNKNOWN;
  if (pa.res === sm.ca && pb.res === sm.ca) status = 'a';
  else if (pa.res === sm.cb && pb.res === sm.cb) status = 'b';
  else if (pa.res === sm.ca && pb.res === sm.cb) status = 'first';
  else if (pa.res === SEKI && pb.res === SEKI) status = SEKI;
  if (status === UNKNOWN) return { status, depth: 0, nodes };
  const out = { status, depth: Math.max(pa.depth, pb.depth), nodes };
  if (pa.depth === 1 && pb.depth === 1 && pa.steps[0].concept === 'capturing-race' && pb.steps[0].concept === 'capturing-race') {
    out.count = { a: A.libs.filter((l) => !B.libs.includes(l)).length, b: B.libs.filter((l) => !A.libs.includes(l)).length, shared };
  }
  out.lineA = { move: pa.steps[0].move, steps: pa.steps };
  out.lineB = { move: pb.steps[0].move, steps: pb.steps };
  return out;
}
