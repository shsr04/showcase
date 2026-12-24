/**
 * Board model for the knowledge core: the groups of a position, each made of
 * chains joined by links (links.js), with their liberties, eye spaces and
 * enemy neighbours, and the prisoners taken so far. `updateModel` plays a move
 * and keeps every group the move did not change. Pure module, no DOM access.
 */
import { PASS, createTopology } from '../rules.js';
import { after, chainAt } from './position.js';
import { linked, cutAt } from './links.js';
import { emptyRegion, passAlive } from './status.js';
import { readLife, readSemeai, withinSteps, canRun, LIFE_MAX_NODES, MAX_REGION } from './reading.js';

/**
 * @typedef {{id: number, color: 1|2, chains: number[][], stones: number[], libs: number[],
 *   eyeSpace: number[][], neighbours: number[]}} Group
 * `chains`: stones of each chain, ascending, chains ordered by their first stone.
 * `stones`, `libs`: ascending. `eyeSpace`: the empty regions this group borders
 * that only stones of its colour border (the edge may close them), each
 * ascending, ordered by their first point. An entry is an enclosed region, not
 * an eye: it may be large, and it is shared, listed in every group of the
 * colour that borders it. A region that touches a stone of either colour is in
 * no group's `eyeSpace`, so an eye holding a dead enemy stone is missing here;
 * a reader that wants to count it works from the board. `neighbours`: ids of
 * enemy groups that touch it or share a liberty with it, ascending.
 */

/**
 * @typedef {{pos: import('./position.js').Position, groups: (Group|null)[], groupAt: Int16Array,
 *   changed: number[], captures: {1: number, 2: number}, links: Map<string, LinkEntry>}} Model
 * `groups[id]` is the group with that id; after an update some slots may be
 * null, so loops over `groups` skip them. `groupAt[idx]` is the group id of the
 * stone at idx, or -1. `changed`: ids of the groups that are new or differ
 * from the model before the move, ascending; every group for a model built
 * from scratch. Groups not in `changed` are the same objects as before. Groups
 * that vanished (captured or merged) are not in `changed`, and one update may
 * give a vanished group's id to a new group. Per-group data kept across moves
 * must therefore be keyed by the Group object (a kept group is the same
 * object), never by its id. `captures[c]`: stones captured by
 * colour c so far. `links`: the answers of `linked` this model rests on, for
 * the next update; not part of the position.
 */

/**
 * @typedef {{linked: boolean, deps: Uint8Array, ladder: boolean}} LinkEntry
 * `deps` marks the points whose change can change the answer; `ladder` is set
 * when a cut could be read as a ladder, whose reach has no bound.
 */

const ascending = (a, b) => a - b;

const sameList = (u, v) => u.length === v.length && u.every((x, i) => x === v[i]);
const sameLists = (u, v) => u.length === v.length && u.every((x, i) => sameList(x, v[i]));

/**
 * The points an answer of `linked` for chains `ca` and `cb` reads: every point
 * within two lines of a shared liberty, the stones and liberties of the chains
 * there and of the chains next to those liberties, and every point next to
 * them, since a stone there changes those liberties.
 */
function linkDeps(pos, chains, chainId, shared) {
  const { size, board } = pos;
  const { n, nbr } = createTopology(size);
  const deps = new Uint8Array(n);
  const near = new Set();
  for (const p of shared) {
    const x = p % size;
    const y = (p - x) / size;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (Math.abs(dx) + Math.abs(dy) > 2 || nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const q = ny * size + nx;
        deps[q] = 1;
        if (board[q]) near.add(chainId[q]);
      }
    }
  }
  const outer = new Set(near);
  for (const c of near) {
    for (const l of chains[c].liberties) {
      for (let k = l * 4; k < l * 4 + 4; k++) if (nbr[k] >= 0 && board[nbr[k]]) outer.add(chainId[nbr[k]]);
    }
  }
  for (const c of outer) {
    for (const s of chains[c].stones) deps[s] = 1;
    for (const l of chains[c].liberties) deps[l] = 1;
  }
  const closed = deps.slice();
  for (let p = 0; p < n; p++) {
    if (!deps[p]) continue;
    for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0) closed[nbr[k]] = 1;
  }
  return closed;
}

/**
 * Computes a model of `pos`. With `prev` and the points `touched` that differ
 * from its position, reuses the answers of `linked` whose points are untouched
 * and the group objects that come out equal.
 */
function assemble(pos, captures, prev, touched) {
  const { board } = pos;
  const { n, nbr } = createTopology(pos.size);
  const chainId = new Int32Array(n).fill(-1);
  const chains = [];
  for (let p = 0; p < n; p++) {
    if (!board[p] || chainId[p] >= 0) continue;
    const c = chainAt(pos, p);
    c.stones.sort(ascending);
    c.liberties.sort(ascending);
    c.stones.forEach((s) => { chainId[s] = chains.length; });
    chains.push(c);
  }

  const links = new Map();
  const cached = (key) => {
    const e = prev && prev.links.get(key);
    if (!e || e.ladder || touched.some((d) => e.deps[d])) return null;
    return e;
  };
  const isLinked = (a, b) => {
    const key = `${chains[a].stones[0]},${chains[b].stones[0]}`;
    let e = links.get(key) || cached(key);
    if (!e) {
      const shared = chains[a].liberties.filter((l) => chains[b].liberties.includes(l));
      const enemy = /** @type {1|2} */ (3 - chains[a].color);
      e = {
        linked: linked(pos, chains[a].stones[0], chains[b].stones[0]),
        deps: linkDeps(pos, chains, chainId, shared),
        ladder: shared.some((p) => { const cut = cutAt(pos, p, enemy); return !!cut && cut.c.liberties.length === 2; }),
      };
    }
    links.set(key, e);
    return e.linked;
  };

  const parent = chains.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const tested = new Set();
  for (let p = 0; p < n; p++) {
    if (board[p]) continue;
    const around = [];
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && board[q] && !around.includes(chainId[q])) around.push(chainId[q]);
    }
    for (let i = 0; i < around.length; i++) {
      for (let j = i + 1; j < around.length; j++) {
        const [a, b] = around[i] < around[j] ? [around[i], around[j]] : [around[j], around[i]];
        if (chains[a].color !== chains[b].color || find(a) === find(b)) continue;
        const key = a * chains.length + b;
        if (tested.has(key)) continue;
        tested.add(key);
        if (isLinked(a, b)) parent[find(b)] = find(a);
      }
    }
  }

  // Note: components in order of their lowest stone, each with its chains in that order too.
  const parts = [];
  const partOfRoot = new Map();
  chains.forEach((c, i) => {
    const r = find(i);
    let part = partOfRoot.get(r);
    if (!part) partOfRoot.set(r, (part = { color: c.color, chains: [] }));
    if (!part.chains.length) parts.push(part);
    part.chains.push(c);
  });
  for (const part of parts) {
    part.stones = part.chains.flatMap((c) => c.stones).sort(ascending);
    part.libs = [...new Set(part.chains.flatMap((c) => c.liberties))].sort(ascending);
  }

  // Note: a group keeps its id when the same stones form it; new groups take the lowest free ids.
  const used = new Set();
  for (const part of parts) {
    const old = prev && prev.groups[prev.groupAt[part.stones[0]]];
    if (old && old.color === part.color && sameList(old.stones, part.stones)) {
      part.id = old.id;
      part.old = old;
      used.add(old.id);
    }
  }
  let free = 0;
  for (const part of parts) {
    if (part.id !== undefined) continue;
    while (used.has(free)) free++;
    part.id = free;
    used.add(free);
  }

  const groupAt = new Int16Array(n).fill(-1);
  for (const part of parts) {
    part.eyeSpace = [];
    for (const s of part.stones) groupAt[s] = part.id;
  }
  const byId = new Map(parts.map((part) => [part.id, part]));

  const seen = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (board[p] || seen[p]) continue;
    // Note: the colour passed only steers `enclosed`, which this owner test does not use.
    const { points } = emptyRegion(pos, p, 1, seen);
    let color = 0;
    const owners = new Set();
    for (const q of points) {
      for (let k = q * 4; k < q * 4 + 4 && color !== -1; k++) {
        const s = nbr[k];
        if (s < 0 || !board[s]) continue;
        if (!color) color = board[s];
        else if (color !== board[s]) color = -1;
        owners.add(groupAt[s]);
      }
      if (color === -1) break;
    }
    if (color > 0) for (const g of owners) byId.get(g).eyeSpace.push(points);
  }

  const groups = [];
  const changed = [];
  for (const part of parts) {
    const near = new Set();
    for (const p of [...part.stones, ...part.libs]) {
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && board[q] && board[q] !== part.color) near.add(groupAt[q]);
      }
    }
    const group = {
      id: part.id,
      color: part.color,
      chains: part.chains.map((c) => c.stones),
      stones: part.stones,
      libs: part.libs,
      eyeSpace: part.eyeSpace,
      neighbours: [...near].sort(ascending),
    };
    const old = part.old;
    const keep = old && sameList(old.libs, group.libs) && sameLists(old.chains, group.chains)
      && sameLists(old.eyeSpace, group.eyeSpace) && sameList(old.neighbours, group.neighbours);
    groups[part.id] = keep ? old : group;
    if (!keep) changed.push(part.id);
  }
  for (let i = 0; i < groups.length; i++) if (!groups[i]) groups[i] = null;
  changed.sort(ascending);
  return { pos, groups, groupAt, changed, captures, links };
}

/**
 * Builds the model of `pos` from scratch. Groups are the connected components
 * of chains under `linked`; only chains of one colour that share a liberty are
 * tested, since `linked` is false for any other pair. Group ids follow the
 * order of each group's lowest stone.
 * @param {import('./position.js').Position} pos
 * @param {{1: number, 2: number}} [captures] stones captured by Black and by White so far
 * @returns {Model}
 */
export function buildModel(pos, captures = { 1: 0, 2: 0 }) {
  return assemble(pos, { 1: captures[1], 2: captures[2] }, null, null);
}

/**
 * Plays `move` for `color` and gives the model of the new position, equal to
 * `buildModel` of it up to group ids. Answers of `linked` are read again only
 * for chain pairs whose points the move or its captures reached, and for pairs
 * a ladder could decide; groups that come out equal are kept as they were.
 * Statuses are not carried in the model: `statusOf` finds a kept group's
 * status in its cache as long as the board around the group is unchanged.
 * @param {Model} model
 * @param {number} move point or PASS
 * @param {1|2} color
 * @returns {Model|null} null when the move is illegal
 */
export function updateModel(model, move, color) {
  const pos = after(model.pos, move, color);
  if (!pos) return null;
  if (move === PASS) return { ...model, pos, groups: model.groups.slice(), changed: [] };
  const old = model.pos.board;
  const touched = [];
  let taken = 0;
  for (let p = 0; p < old.length; p++) {
    if (old[p] === pos.board[p]) continue;
    touched.push(p);
    if (old[p]) taken++;
  }
  const captures = { ...model.captures, [color]: model.captures[color] + taken };
  return assemble(pos, captures, model, touched);
}

/**
 * True when two models describe the same position with the same groups, up to
 * the numbering of the groups. Compares the board, `ko`, `toPlay`, `captures`
 * and every group field (ids mapped through `groupAt`); ignores the ids
 * themselves, `changed`, `last` and the cached links. For tests.
 * @param {Model} a
 * @param {Model} b
 */
export function sameModel(a, b) {
  const pa = a.pos;
  const pb = b.pos;
  if (pa.size !== pb.size || pa.board.length !== pb.board.length) return false;
  if (pa.ko !== pb.ko || pa.toPlay !== pb.toPlay) return false;
  if (a.captures[1] !== b.captures[1] || a.captures[2] !== b.captures[2]) return false;
  if (pa.board.some((v, i) => v !== pb.board[i])) return false;
  const live = (m) => m.groups.filter(Boolean);
  const ga = live(a);
  const gb = live(b);
  if (ga.length !== gb.length) return false;
  const byIdA = new Map(ga.map((g) => [g.id, g]));
  const byIdB = new Map(gb.map((g) => [g.id, g]));
  const map = new Map();
  for (let p = 0; p < a.groupAt.length; p++) {
    const x = a.groupAt[p];
    const y = b.groupAt[p];
    if ((x < 0) !== (y < 0)) return false;
    if (x < 0) continue;
    if (!map.has(x)) map.set(x, y);
    else if (map.get(x) !== y) return false;
  }
  if (new Set(map.values()).size !== map.size || map.size !== ga.length) return false;
  const byFirst = (lists) => lists.map((l) => [...l].sort(ascending)).sort((u, v) => u[0] - v[0]);
  const same = (u, v) => JSON.stringify(u) === JSON.stringify(v);
  for (const [x, y] of map) {
    const g = byIdA.get(x);
    const h = byIdB.get(y);
    if (!g || !h || g.color !== h.color) return false;
    if (!same(g.stones, h.stones) || !same(g.libs, h.libs)) return false;
    if (!same(byFirst(g.chains), byFirst(h.chains)) || !same(byFirst(g.eyeSpace), byFirst(h.eyeSpace))) return false;
    if (!same(g.neighbours.map((i) => map.get(i)).sort(ascending), [...h.neighbours].sort(ascending))) return false;
  }
  return true;
}

/**
 * @typedef {{status: 'alive'|'dead'|'unsettled'|'ko'|'seki'|'unknown',
 *   by: 'pass-alive'|'life'|'race'|'none', life?: import('./reading.js').LifeResult,
 *   race?: {against: number, result: object}, nodes: number, cut?: true}} GroupStatus
 * `life`: the life-and-death read of the group from the first stone of its
 * largest chain, in the view asked for. `race`:
 * the race that decided the status, `against` the enemy group's id in this
 * model and `result` the `readSemeai` answer with the group's chain as `a`.
 * `nodes`: nodes this call spent reading, 0 when the cache answered. `cut`:
 * a read was cut short by the caller's budget, so the status is 'unknown'.
 */

/**
 * Node cap of one read in the CPU's view (a call with a finite `maxSteps`
 * and no `maxNodes`): the same for every level, small enough that a hard
 * group costs milliseconds and stays 'unknown'.
 */
export const CPU_NODES = 32;
// Reserve extra work for an immediate multi-stone loss. An explicit caller
// limit always wins, and this does not increase the concept step limit.
const ATARI_NODES = 128;
/** Region contents remembered by the status cache; the oldest is dropped first. */
const CACHE_SIZE = 4096;
/** Reads remembered per region, for views with different limits. */
const READS_PER_KEY = 4;
const UNKNOWN = 'unknown';

/**
 * @type {Map<string, {steps: number, cap: number, cut: boolean, board: string|null,
 *   result: {status: string, depth: number, nodes: number}}[]>}
 * `board`: the whole board, for a read whose answer may depend on all of it.
 */
const statusCache = new Map();
const statusStats = { hits: 0, misses: 0 };
/** @type {WeakMap<object, {alive: {1?: Uint8Array, 2?: Uint8Array}, keys: Map<object, string>}>} */
const perPosition = new WeakMap();

function memoOf(model) {
  let memo = perPosition.get(model.pos);
  if (!memo) perPosition.set(model.pos, (memo = { alive: {}, keys: new Map() }));
  return memo;
}

/**
 * The cache key of a group: the board on its stones, liberties and eye space,
 * on the enemy chains next to them with their liberties, on the first
 * `MAX_REGION + 1` empty points the life reader reaches from the liberties,
 * and on every point next to those; plus the ko point when it lies there.
 */
function regionKey(model, g) {
  const memo = memoOf(model);
  const known = memo.keys.get(g);
  if (known) return known;
  const { pos } = model;
  const { board, size } = pos;
  const { nbr } = createTopology(size);
  const mark = new Uint8Array(board.length);
  const pts = [];
  const add = (p) => { if (!mark[p]) { mark[p] = 1; pts.push(p); } };
  g.stones.forEach(add);
  g.libs.forEach(add);
  for (const r of g.eyeSpace) r.forEach(add);
  for (const p of [...g.stones, ...g.libs]) {
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || mark[q] || !board[q] || board[q] === g.color) continue;
      const c = chainAt(pos, q);
      c.stones.forEach(add);
      c.liberties.forEach(add);
    }
  }
  const seen = new Uint8Array(board.length);
  const reach = [...g.libs];
  reach.forEach((p) => { seen[p] = 1; });
  for (let i = 0; i < reach.length && reach.length <= MAX_REGION; i++) {
    for (let k = reach[i] * 4; k < reach[i] * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && !board[q] && !seen[q]) { seen[q] = 1; reach.push(q); }
    }
  }
  reach.forEach(add);
  const inner = pts.length;
  for (let i = 0; i < inner; i++) {
    for (let k = pts[i] * 4; k < pts[i] * 4 + 4; k++) if (nbr[k] >= 0) add(nbr[k]);
  }
  pts.sort(ascending);
  const chars = pts.map((p) => String.fromCharCode(p + 1, board[p] + 48)).join('');
  const ko = pos.ko >= 0 && mark[pos.ko] ? `|${pos.ko},${pos.toPlay}` : '';
  const key = `${size}|${g.color}|${g.stones[0]}|${chars}${ko}`;
  memo.keys.set(g, key);
  return key;
}

/**
 * True when a stored read gives exactly what a fresh read with `steps` and
 * `cap` would: readers deepen step by step and stop at the first proof, so a
 * proof that did not touch its node cap holds for every cap it fits in, and
 * an unknown holds for fewer steps (and, when it touched its cap, fewer nodes).
 */
function fits(e, steps, cap) {
  const r = e.result;
  const touched = r.nodes >= e.cap;
  if (r.status !== UNKNOWN) return touched ? cap === e.cap : cap >= r.nodes;
  if (steps > e.steps) return false;
  return !touched || cap <= e.cap;
}

function remember(key, e) {
  let reads = statusCache.get(key);
  if (reads) statusCache.delete(key);
  else reads = [];
  reads.push(e);
  if (reads.length > READS_PER_KEY) reads.shift();
  statusCache.set(key, reads);
  if (statusCache.size > CACHE_SIZE) statusCache.delete(statusCache.keys().next().value);
}

/** A reader's answer from the cache or from a new read within the request's limits. */
function cachedRead(model, key, req, run, read) {
  const reads = statusCache.get(key);
  if (run.peek) {
    if (!reads) throw run;
    const e = reads[reads.length - 1];
    if (e.cut) run.cut = true;
    return e.result;
  }
  const board = () => String.fromCharCode.apply(null, model.pos.board);
  const hit = reads && reads.find((e) => fits(e, req.steps, req.cap) && (!e.board || e.board === board()));
  if (hit) {
    statusCache.delete(key);
    statusCache.set(key, reads);
    return withinSteps(hit.result, req.steps);
  }
  run.read = true;
  const cap = req.budget ? Math.min(req.cap, Math.max(0, req.budget.nodes)) : req.cap;
  if (cap <= 0) {
    run.cut = true;
    return { status: UNKNOWN, depth: 0, nodes: 0 };
  }
  const result = read({ maxSteps: req.steps, maxNodes: cap });
  run.nodes += result.nodes;
  if (req.budget) req.budget.nodes -= result.nodes;
  const cut = cap < req.cap && result.status === UNKNOWN && result.nodes >= cap;
  if (cut) run.cut = true;
  // Note: a read that asked a ladder or net reader holds for this whole board only.
  remember(key, { steps: req.steps, cap, cut, result, board: result.wide ? board() : null });
  return result;
}

function isPassAlive(model, g) {
  const memo = memoOf(model);
  let alive = memo.alive[g.color];
  if (!alive) alive = memo.alive[g.color] = passAlive(model.pos, g.color);
  return g.stones.every((s) => alive[s]);
}

/** A life result that a seki settles: a line of it ends in the seki concept. */
const sekiLife = (life) => [life.kill, life.live].some((l) => l && l.steps.length && l.steps[l.steps.length - 1].concept === 'seki');

/**
 * The stone the life reader reads a group from: the first stone of its
 * largest chain (the first such chain on a tie), since the reader's 'dead'
 * means that the chain at the stone is captured.
 */
const anchorOf = (g) => g.chains.reduce((a, c) => (c.length > a.length ? c : a))[0];

/** The status of a group by itself: pass-alive, else the life reader from `anchorOf`. */
function baseStatus(model, g, req, run) {
  if (isPassAlive(model, g)) return { status: 'alive', by: 'pass-alive' };
  const life = cachedRead(model, `L|${regionKey(model, g)}`, req, run, (o) => readLife(model.pos, anchorOf(g), o));
  const status = life.status === 'alive' && sekiLife(life) ? 'seki' : life.status;
  return { status, by: 'life', life };
}

/**
 * The chains of `g` and `h` that race: of the pairs that touch or share a
 * liberty, the one with the fewest liberties together, lower stones first.
 */
function racePair(pos, g, h) {
  const { nbr } = createTopology(pos.size);
  const cg = g.chains.map((c) => chainAt(pos, c[0]));
  const ch = h.chains.map((c) => chainAt(pos, c[0]));
  let best = null;
  for (const a of cg) {
    const near = new Set(a.liberties);
    for (const s of a.stones) for (let k = s * 4; k < s * 4 + 4; k++) if (nbr[k] >= 0) near.add(nbr[k]);
    for (const b of ch) {
      if (!b.stones.some((s) => near.has(s)) && !b.liberties.some((l) => near.has(l) && a.liberties.includes(l))) continue;
      const score = a.liberties.length + b.liberties.length;
      const pair = [a.stones[0], b.stones[0]];
      if (!best || score < best.score || (score === best.score && Math.min(...pair) < Math.min(...best.pair))) best = { score, pair };
    }
  }
  return best && best.pair;
}

/** Longest chain a seki is looked for on, in liberties. */
const SEKI_LIBS = 4;

/** Longest chain a race is read on, in liberties: a chain with more is not caught by filling them one by one. */
const RACE_LIBS = 5;

/** True when neither chain has more than `RACE_LIBS` liberties and neither can run by extending. */
function raceCandidate(pos, [a, b]) {
  return chainAt(pos, a).liberties.length <= RACE_LIBS && chainAt(pos, b).liberties.length <= RACE_LIBS && !canRun(pos, a, b);
}

/** True when the area around the chain at idx, its stones and the empty points it reaches, borders only stones of `outer`. */
function enclosedIn(pos, idx, outer) {
  const { nbr } = createTopology(pos.size);
  const inner = 3 - outer;
  const area = [idx];
  const seen = new Set(area);
  for (let i = 0; i < area.length; i++) {
    for (let k = area[i] * 4; k < area[i] * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || seen.has(q) || pos.board[q] === outer) continue;
      seen.add(q);
      area.push(q);
    }
  }
  // Note: an area that holds most of the colour's stones is the outside, not an eye space.
  return area.length < pos.board.length / 4 && pos.board.some((v, q) => v === inner && !seen.has(q));
}

/** True when the two chains share a liberty and neither has more than `SEKI_LIBS`. */
function sekiCandidate(pos, [a, b]) {
  const la = chainAt(pos, a).liberties;
  const lb = chainAt(pos, b).liberties;
  return la.length <= SEKI_LIBS && lb.length <= SEKI_LIBS && la.some((l) => lb.includes(l));
}

/**
 * Races of `g` against enemy groups that are not pass-alive, from `g`'s side;
 * against a group the life reader calls alive only a seki counts.
 */
function racesOf(model, g, req, run, onlySeki) {
  const out = [];
  for (const hid of g.neighbours) {
    const h = model.groups[hid];
    if (!h) continue;
    const hb = baseStatus(model, h, req, run);
    if (hb.by === 'pass-alive') continue;
    const pair = racePair(model.pos, g, h);
    if (!pair) continue;
    // Note: the life reader counts a seki as alive, so a race against a living group is read only for a seki and only on a short chain with a shared liberty.
    const sekiOnly = onlySeki || hb.status === 'alive';
    if (sekiOnly ? !sekiCandidate(model.pos, pair) : !raceCandidate(model.pos, pair)) continue;
    const [lo, hi] = pair[0] < pair[1] ? pair : [pair[1], pair[0]];
    const [gl, gh] = lo === pair[0] ? [g, h] : [h, g];
    const key = `R|${regionKey(model, gl)}#${regionKey(model, gh)}#${lo},${hi}`;
    const r = cachedRead(model, key, req, run, (o) => readSemeai(model.pos, lo, hi, o));
    const mine = lo === pair[0] ? 'a' : 'b';
    let outcome = r.status;
    if (r.status === 'a' || r.status === 'b') outcome = r.status === mine ? 'win' : 'lose';
    // Note: the result is turned so that `a` is always the chain of `g`.
    const flip = { a: 'b', b: 'a' };
    const result = mine === 'a' ? r : { ...r, status: flip[r.status] || r.status, lineA: r.lineB, lineB: r.lineA };
    if (r.count && mine === 'b') result.count = { a: r.count.b, b: r.count.a, shared: r.count.shared };
    if (!result.lineA) delete result.lineA;
    if (!result.lineB) delete result.lineB;
    if (sekiOnly && outcome !== 'seki') continue;
    // Note: a stone inside the eye space of a group read dead is the killing stone, not a partner in a seki.
    if (outcome === 'seki' && (hb.status === 'dead' && enclosedIn(model.pos, pair[0], h.color)
      || baseStatus(model, g, req, run).status === 'dead' && enclosedIn(model.pos, pair[1], g.color))) continue;
    out.push({ against: hid, outcome, result });
  }
  return out;
}

/** Status of group `id` within the request; throws `run` in peek mode when the cache lacks a read. */
function composeStatus(model, id, req, run) {
  const g = model.groups[id];
  if (!g) return { status: UNKNOWN, by: 'none' };
  const base = baseStatus(model, g, req, run);
  if (base.by === 'pass-alive') return base;
  if (base.status === 'alive') {
    // Note: a group the life reader calls alive may live in seki with a neighbour.
    const seki = racesOf(model, g, req, run, true)[0];
    return seki ? { status: 'seki', by: 'race', life: base.life, race: { against: seki.against, result: seki.result } } : base;
  }
  if (base.status !== UNKNOWN && base.status !== 'dead') return base;
  const races = racesOf(model, g, req, run, false);
  const first = (o) => races.find((r) => r.outcome === o);
  const win = first('win');
  const lose = first('lose');
  const decided = (status, r) => ({ status, by: 'race', life: base.life, race: { against: r.against, result: r.result } });
  // Note: capturing one attacker whoever moves first frees the group, so a won race outweighs a lost one.
  if (win) return decided('alive', win);
  if (first('first')) return decided('unsettled', first('first'));
  if (lose) return decided('dead', lose);
  if (first('seki')) return decided('seki', first('seki'));
  return base;
}

function finish(s, run) {
  const out = { ...s, nodes: run.nodes };
  if (!out.life) delete out.life;
  if (run.cut) out.cut = true;
  return out;
}

/**
 * The status of group `groupId`, read on first use and cached by the board
 * around the group (`regionKey`), so a group a move did not reach keeps its
 * status without a new read and a group whose surroundings changed is read
 * again. Order:
 * 1. Pass-alive: 'alive', no line.
 * 2. Else `readLife`. A life read that a seki settles gives 'seki'.
 * 3. When that is 'unknown' or 'dead', a race (`readSemeai`) against each
 *    enemy neighbour that is not pass-alive, on chains of at most
 *    `RACE_LIBS` liberties each that cannot run (`canRun`). The best race
 *    decides: one won
 *    whoever moves first gives 'alive', else one won by the first mover
 *    'unsettled', else a lost one 'dead', else a seki 'seki'. Against a
 *    neighbour the life reader calls alive only a seki counts.
 * 4. When it is 'alive', a seki race with a neighbour gives 'seki', since
 *    the life reader counts a seki as alive. Seki races are read only on
 *    chains of at most `SEKI_LIBS` liberties that share one.
 *
 * Without options the answer is the full truth (no step limit, the readers'
 * default nodes). With `maxSteps` it is the view within that many steps, read
 * only that far, with a larger node allowance for multi-stone ataris unless `maxNodes`
 * says otherwise. A stored read answers a later call when a fresh read with
 * that call's limits would give the same answer (`fits`), so deeper reading
 * replaces shallower and a shallower view is taken from a deeper read through
 * `withinSteps`. `budget.nodes` is shared by the caller over many calls and
 * decreased by every read; a read the budget cuts short answers 'unknown'
 * with `cut` and is read again by a later call with more budget.
 * @param {Model} model
 * @param {number} groupId
 * @param {{maxSteps?: number, maxNodes?: number, budget?: {nodes: number}}} [opts]
 * @returns {GroupStatus}
 */
export function statusOf(model, groupId, opts = {}) {
  const steps = opts.maxSteps ?? Infinity;
  const target = model.groups[groupId];
  const urgent = target?.libs.length === 1 && target.stones.length > 1;
  const cpuCap = urgent ? ATARI_NODES : CPU_NODES;
  const cap = opts.maxNodes ?? (Number.isFinite(steps) ? cpuCap : LIFE_MAX_NODES);
  const run = { read: false, peek: false, cut: false, nodes: 0 };
  const s = composeStatus(model, groupId, { steps, cap, budget: opts.budget }, run);
  if (run.read) statusStats.misses++;
  else statusStats.hits++;
  return finish(s, run);
}

/**
 * What the cache holds for group `groupId` without reading: the status from
 * the latest stored reads, or undefined when one it needs is missing. Counts
 * neither a hit nor a miss.
 * @param {Model} model
 * @param {number} groupId
 * @returns {GroupStatus|undefined}
 */
export function peekStatus(model, groupId) {
  const run = { read: false, peek: true, cut: false, nodes: 0 };
  try {
    return finish(composeStatus(model, groupId, { steps: Infinity, cap: LIFE_MAX_NODES }, run), run);
  } catch (e) {
    if (e === run) return undefined;
    throw e;
  }
}

/** Calls of `statusOf` answered without reading (hits) and with a read (misses). */
export function cacheStats() {
  return { ...statusStats };
}

/** Empties the status cache and its counters. */
export function clearStatusCache() {
  statusCache.clear();
  statusStats.hits = 0;
  statusStats.misses = 0;
}
