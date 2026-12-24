/**
 * Static judgement of a position without playouts: a score in points under
 * Japanese counting (komi and prisoners included), Black's win chance, an
 * owner per point and the parts that make up the score. Reads group statuses
 * through `statusOf` and holds no Go knowledge beyond the counting rules.
 * Pure module, no DOM access. Positive values favour Black.
 */
import { createTopology } from '../rules.js';
import * as modelModule from './model.js';

/**
 * @typedef {{kind: 'komi'|'captures'|'group'|'region'|'influence', value: number, points: number[],
 *   group?: number, color?: 1|2, status?: string, life?: number,
 *   region?: 'closed'|'enclosed'|'seki'|'dame'|'open'}} Part
 * `value`: points for Black minus points for White. `points`: the board points
 * the part covers, ascending, empty for `komi` and `captures`; a removed (dead)
 * stone is covered by the region it lies in, so the `group` part of a group
 * with `life` 0 covers no point. `group`: the group id in this model, for
 * display only.
 */

/**
 * @typedef {{score: number, winChance: number, points: Float32Array, parts: Part[]}} Judgement
 * `score`: Black's total minus White's total, komi included, the sum of
 * `parts`. `winChance`: Black's. `points[p]`: owner from -1 (White) to 1
 * (Black).
 */

/**
 * Tuning constants. `reach`: steps a group's field walks through empty
 * points. `decay`: field factor per step. `height`: factor on a stone's field
 * by its line, for lines 1, 2 and 3 (1 from the fourth line up). `gain` and
 * `thin`: a point's owner is `gain` times the difference of the two fields
 * over their sum plus `thin`, so points far from every stone stay open.
 * `centre`: weight lost per line beyond the fourth.
 * `neutralMax`: the largest region bordering both colours that counts as dame.
 * `winScale`: points per logistic unit of the win chance, by board size.
 * Checked against recorded games with scripts/goban-outcome-audit.mjs.
 */
export const JUDGE = Object.freeze({
  reach: 9,
  decay: 0.58,
  height: Object.freeze([0.7, 1, 1]),
  gain: 0.95,
  thin: 1,
  centre: 0.15,
  neutralMax: 3,
  winScale: Object.freeze({ 9: 9.5, 13: 16, 19: 17 }),
});

/**
 * Constants of the estimate for groups the reader leaves unknown (`estimateLives`).
 * `start`: first estimate by liberty count, from 1 to 8 or more. `rounds`: refinements.
 * The rest are the terms of the logistic estimate: `base`, `room` per point the group holds
 * around its liberties (at most `roomMax`), `liberty` per liberty (at most 8), and
 * `weakNeighbour` for a neighbour that is itself about to die.
 */
export const STRENGTH = Object.freeze({
  start: Object.freeze([0.2, 0.3, 0.45, 0.55, 0.6, 0.7, 0.75, 0.92]),
  rounds: 2,
  base: -1.8,
  room: 0.28,
  roomMax: 8,
  liberty: 0.27,
  weakNeighbour: 3,
});

const KIND_ORDER = { komi: 0, captures: 1, group: 2, region: 3, influence: 4 };

const ascending = (a, b) => a - b;

/** Board sizes listed in `JUDGE.winScale`, ascending. */
const WIN_KEYS = Object.keys(JUDGE.winScale).map(Number).sort(ascending);

/**
 * Black's win chance for a score: a logistic curve whose scale comes from
 * `JUDGE.winScale` of the nearest listed board size (the smaller on a tie).
 * @param {number} score points, positive favours Black
 * @param {number} size board size
 * @returns {number}
 */
export function winChanceOf(score, size) {
  return 1 / (1 + Math.exp(-score / winScaleOf(size)));
}

/** `JUDGE.winScale` of the nearest listed board size (the smaller on a tie). */
export function winScaleOf(size) {
  let best = WIN_KEYS[0];
  for (const k of WIN_KEYS) if (Math.abs(k - size) < Math.abs(best - size)) best = k;
  return JUDGE.winScale[best];
}

/**
 * Weight of a group in the count: 1 lives, 0 is removed, 0.5 for every other
 * status (unsettled groups are then settled by `settleFights`). In the final
 * count a status the reader cannot settle counts as alive.
 */
const lifeOf = (status, final) => (status === 'alive' || status === 'seki' ? 1 : status === 'dead' ? 0 : final ? 1 : 0.5);

/** Note: resolved at call time, since model.js exports `statusOf` only once plan 1 Task 7 lands. */
const defaultStatusOf = (model, id, opts) => {
  const fn = /** @type {any} */ (modelModule).statusOf;
  if (typeof fn !== 'function') throw new Error('judge: model.js does not export statusOf yet; pass opts.statusOf');
  return fn(model, id, opts);
};

/**
 * The view of every group: its status from `statusOf` with the caller's
 * `maxSteps`, and its `life`; outside the final count, unsettled groups are
 * settled by `settleFights` for `toMove`. Groups ordered by their first stone.
 * @param {import('./model.js').Model} model
 * @param {{knows?: (id: string) => boolean, maxSteps?: number, final?: boolean, statusOf?: Function, budget?: {nodes: number}}} opts
 * @param {1|2} toMove
 * @returns {{groups: import('./model.js').Group[],
 *   info: Map<object, {status: string, life: number, full: object}>}}
 */
function viewOf(model, opts, toMove) {
  const { maxSteps = Infinity, final = false, statusOf = defaultStatusOf, budget } = opts;
  const groups = model.groups.filter(Boolean).sort((a, b) => a.stones[0] - b.stones[0]);
  // Note: one shared budget object goes to every call, so the reads of all groups draw on one counter.
  const readOpts = budget === undefined ? { maxSteps } : { maxSteps, budget };
  // Note: per-group data is keyed by the Group object, since ids are reused across updates.
  const info = new Map();
  for (const g of groups) {
    const proof = statusOf(model, g.id, readOpts);
    const full = opts.knows && !conceptsOf(proof).every(opts.knows)
      ? { status: 'unknown' } : proof;
    info.set(g, { status: full.status, life: lifeOf(full.status, final), full });
  }
  if (!final) {
    settleFights(groups, info, toMove);
    estimateLives(model, groups, info);
  }
  return { groups, info };
}

/**
 * The chance that each group the reader left unknown lives, as its `life`. It starts from the
 * liberty count and is refined with what a player looks at: the room the group controls around
 * its liberties, its liberties, and how weak its largest weak neighbour is. Proved statuses are
 * never changed, and an estimate never reaches 0 or 1, so it cannot pass for a proof.
 * @param {import('./model.js').Model} model
 * @param {import('./model.js').Group[]} groups
 * @param {Map<object, {status: string, life: number}>} info changed in place
 */
function estimateLives(model, groups, info) {
  const unknown = groups.filter((g) => info.get(g).status === 'unknown');
  if (!unknown.length) return;
  const { board, size } = model.pos;
  const { nbr } = createTopology(size);
  const { start, rounds, base, room, roomMax, liberty, weakNeighbour } = STRENGTH;
  for (const g of unknown) info.get(g).life = start[Math.min(start.length, g.libs.length) - 1];
  for (let round = 0; round < rounds; round++) {
    const F = fieldsOf(model, groups, info);
    const next = unknown.map((g) => {
      const sign = g.color === 1 ? 1 : -1;
      const around = new Set(g.libs);
      for (const p of g.libs) {
        for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0 && !board[nbr[k]]) around.add(nbr[k]);
      }
      let held = 0;
      for (const p of around) held += Math.max(0, sign * ownerOf(F, p));
      let weak = 0;
      for (const id of g.neighbours) {
        const h = model.groups[id];
        weak = Math.max(weak, (1 - info.get(h).life) * Math.min(1, h.stones.length / 3));
      }
      const x = base + room * Math.min(roomMax, held) + liberty * Math.min(8, g.libs.length) + weakNeighbour * weak;
      return Math.max(0.02, Math.min(0.98, 1 / (1 + Math.exp(-x))));
    });
    unknown.forEach((g, i) => { info.get(g).life = next[i]; });
  }
}

/** Owner of an empty point from the two fields: the share by which one colour's influence outweighs the other's. */
const ownerOf = (F, p) => {
  const black = F[1][p];
  const white = F[2][p];
  return Math.max(-1, Math.min(1, (JUDGE.gain * (black - white)) / (black + white + JUDGE.thin)));
};

/**
 * Settles the unsettled groups by fights. Two unsettled groups are in one
 * fight when one's status comes from a race against the other, when they are
 * neighbours, or when a vital move (`life.kill.move`, `life.live.move`) of one
 * is one of the other's; the closure of that relation forms the fights. The
 * stake of a fight is twice its stones plus its groups' eye-space points, each
 * region once. Fights go, largest stake first, alternately to `toMove` and to
 * the other side (ties: a fight with a stone of `toMove` first, by its
 * smallest such stone, then by the smallest stone); in a fight won by colour
 * c, groups of c get `life` 1 and the others 0.
 * @param {import('./model.js').Group[]} groups ordered by first stone
 * @param {Map<object, {status: string, life: number, full: any}>} info
 * @param {1|2} toMove
 */
function settleFights(groups, info, toMove) {
  const open = groups.filter((g) => info.get(g).status === 'unsettled');
  if (!open.length) return;
  const parent = open.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const movesOf = (g) => {
    const life = info.get(g).full.life;
    const moves = [];
    if (life && life.kill && life.kill.move !== undefined) moves.push(life.kill.move);
    if (life && life.live && life.live.move !== undefined) moves.push(life.live.move);
    return moves;
  };
  const raceAgainst = (a, b) => {
    const { by, race } = info.get(a).full;
    return by === 'race' && !!race && race.against === b.id;
  };
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const a = open[i];
      const b = open[j];
      const mb = movesOf(b);
      const joined = raceAgainst(a, b) || raceAgainst(b, a)
        || a.neighbours.includes(b.id) || b.neighbours.includes(a.id)
        || movesOf(a).some((m) => mb.includes(m));
      if (joined) parent[find(j)] = find(i);
    }
  }
  const byRoot = new Map();
  open.forEach((g, i) => {
    const r = find(i);
    if (!byRoot.has(r)) byRoot.set(r, []);
    byRoot.get(r).push(g);
  });
  const fights = [...byRoot.values()].map((members) => {
    const regions = new Map();
    for (const g of members) for (const r of g.eyeSpace) regions.set(r[0], r.length);
    let stake = 0;
    for (const g of members) stake += 2 * g.stones.length;
    for (const size of regions.values()) stake += size;
    const own = members.filter((g) => g.color === toMove).map((g) => g.stones[0]);
    return {
      members,
      stake,
      ownFirst: own.length ? Math.min(...own) : Infinity,
      first: Math.min(...members.map((g) => g.stones[0])),
    };
  });
  fights.sort((a, b) => b.stake - a.stake || a.ownFirst - b.ownFirst || a.first - b.first);
  fights.forEach((fight, i) => {
    const winner = i % 2 === 0 ? toMove : 3 - toMove;
    for (const g of fight.members) info.get(g).life = g.color === winner ? 1 : 0;
  });
}

/**
 * The stones of the groups with `life` 0 in the view `opts` gives (same
 * options as `judge`), for `scoreJapanese` and the dispute step. Fights are
 * settled for the side to play in `model.pos`.
 * @param {import('./model.js').Model} model
 * @param {{knows?: (id: string) => boolean, maxSteps?: number, final?: boolean, budget?: {nodes: number},
 *   statusOf?: (model: import('./model.js').Model, id: number, opts: {maxSteps: number, budget?: {nodes: number}}) => {status: string}}} [opts]
 * @returns {Set<number>}
 */
export function deadStones(model, opts = {}) {
  const { groups, info } = viewOf(model, opts, model.pos.toPlay);
  const dead = new Set();
  for (const g of groups) if (info.get(g).life === 0) for (const s of g.stones) dead.add(s);
  return dead;
}

/**
 * Judges a position. Statuses come only from `opts.statusOf(model, id,
 * {maxSteps})` with the caller's `maxSteps`. Groups that are alive or seki
 * live, dead groups are removed, unsettled groups are settled by fights for
 * `toMove`, ko and unknown groups count at half. First, an area of empty
 * points, removed stones and invading stones of half life, bordered only by
 * living groups of the other colour while the invaders' colour has a stone
 * outside it, is enclosed: each empty point mixes full
 * ownership with its open value by the invaders' largest life. Then the other
 * empty regions (removed stones counted as empty) are, in this order: seki
 * (next to a seki group); closed (one colour, every bordering group alive,
 * and the other colour has a stone on the board outside the region, so a
 * lone stone does not close an empty board); dame (both colours, all alive, at most
 * `JUDGE.neutralMax` points); else open, valued by influence. With `final`,
 * every status but dead lives, a region of one colour is closed even with no
 * stone of the other colour, and every region that is not seki or closed is
 * dame (the count of a finished game).
 * @param {import('./model.js').Model} model
 * @param {1|2} toMove side to move, who takes the largest fight
 * @param {{komi?: number, captures?: {1: number, 2: number}, knows?: (id: string) => boolean,
 *   knows?: (id: string) => boolean, maxSteps?: number, final?: boolean, budget?: {nodes: number},
 *   statusOf?: (model: import('./model.js').Model, id: number, opts: {maxSteps: number, budget?: {nodes: number}}) => {status: string}}} [opts]
 *   `statusOf` replaces the reader (the tutor feeds statuses it has read; tests
 *   inject them); `budget` is a node counter shared by every `statusOf` call;
 *   `knows` is read by later tasks. Fields come from a cache keyed by Group
 *   object (`clearJudgementCache`).
 * @returns {Judgement}
 */
export function judge(model, toMove, opts = {}) {
  const { komi = 6.5, captures = model.captures, final = false } = opts;
  const { board, size } = model.pos;
  const { n, nbr } = createTopology(size);
  const points = new Float32Array(n);
  /** @type {Part[]} */
  const parts = [];

  parts.push({ kind: 'komi', value: 0 - komi, points: [] });
  parts.push({ kind: 'captures', value: captures[1] - captures[2], points: [] });

  const { groups, info } = viewOf(model, opts, toMove);
  const removed = new Uint8Array(n);
  for (const g of groups) {
    const { status, life } = info.get(g);
    const sign = g.color === 1 ? 1 : -1;
    if (life === 0) {
      for (const s of g.stones) removed[s] = 1;
      parts.push({ kind: 'group', value: -sign * g.stones.length, points: [], group: g.id, color: g.color, status, life });
      continue;
    }
    // Note: `life` 0.5 gives owner +0, never -0.
    const own = 2 * life - 1 === 0 ? 0 : sign * (2 * life - 1);
    for (const s of g.stones) points[s] = own;
    if (life < 1) {
      parts.push({
        kind: 'group', value: -sign * 2 * (1 - life) * g.stones.length, points: g.stones.slice(),
        group: g.id, color: g.color, status, life,
      });
    }
  }

  const empty = (p) => !board[p] || removed[p];
  /** @type {Float64Array[]|null} */
  let F = null;
  const field = () => F || (F = fieldsOf(model, groups, info));
  /** Open owner of an empty point by influence, from -1 to 1. */
  const openOwner = (p) => ownerOf(field(), p);
  // Note: stones per colour on the board, to tell whether a colour has a stone outside a region.
  const total = [0, 0, 0];
  for (let p = 0; p < n; p++) total[board[p]]++;
  const outside = (color, area) => total[color] - area.filter((p) => board[p] === color).length > 0;
  const seen = new Uint8Array(n);
  const half = (g) => { const { life } = info.get(g); return life > 0 && life < 1; };

  // Note: enclosed areas first, so their empty points are not judged again as regions.
  for (const g of final ? [] : groups) {
    if (!half(g) || seen[g.stones[0]]) continue;
    const c = 3 - g.color;
    const inArea = (p) => empty(p) || (board[p] === g.color && half(model.groups[model.groupAt[p]]));
    const area = g.stones.slice();
    const mark = new Uint8Array(n);
    for (const s of area) mark[s] = 1;
    let ok = true;
    let ell = 0;
    for (let i = 0; i < area.length; i++) {
      const p = area[i];
      if (board[p] && !removed[p]) ell = Math.max(ell, info.get(model.groups[model.groupAt[p]]).life);
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || mark[q]) continue;
        if (inArea(q)) { mark[q] = 1; area.push(q); continue; }
        const b = info.get(model.groups[model.groupAt[q]]);
        if (board[q] !== c || b.life !== 1 || b.status === 'seki') ok = false;
      }
    }
    for (const p of area) if (board[p] && !removed[p]) seen[p] = 1;
    // Note: the invaders' colour must have a stone outside the area, else the area is not walled off from it.
    if (!ok || !outside(g.color, area)) continue;
    const sign = c === 1 ? 1 : -1;
    const pts = [];
    let value = 0;
    for (const p of area.sort(ascending)) {
      seen[p] = 1;
      if (board[p] && !removed[p]) continue;
      pts.push(p);
      if (removed[p]) {
        const v = board[p] === 1 ? -1 : 1;
        points[p] = v;
        value += v;
        continue;
      }
      const o = openOwner(p);
      points[p] = (1 - ell) * sign + ell * o;
      value += (1 - ell) * sign + ell * o * lineWeight(p, size);
    }
    parts.push({ kind: 'region', region: 'enclosed', color: /** @type {1|2} */ (c), value, points: pts });
  }

  for (let p0 = 0; p0 < n; p0++) {
    if (seen[p0] || !empty(p0)) continue;
    const region = [p0];
    seen[p0] = 1;
    let colours = 0;
    let allLive = true;
    let seki = false;
    for (let i = 0; i < region.length; i++) {
      const p = region[i];
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (empty(q)) {
          if (!seen[q]) { seen[q] = 1; region.push(q); }
          continue;
        }
        colours |= board[q];
        const g = info.get(model.groups[model.groupAt[q]]);
        if (g.life < 1) allLive = false;
        if (g.status === 'seki') seki = true;
      }
    }
    region.sort(ascending);
    if (seki) {
      parts.push({ kind: 'region', region: 'seki', value: 0, points: region });
    } else if ((colours === 1 || colours === 2) && allLive && (final || outside(3 - colours, region))) {
      const sign = colours === 1 ? 1 : -1;
      for (const p of region) points[p] = sign;
      parts.push({ kind: 'region', region: 'closed', color: /** @type {1|2} */ (colours), value: sign * region.length, points: region });
    } else if (!final && colours === 3 && allLive && region.some(p => removed[p])
      && region.filter(p => !removed[p]).length === 1) {
      // A capture on dame exchanges a marked prisoner for an actual one.
      // Only the empty liberties are neutral, not the prisoner's point.
      const neutral = region.filter(p => !removed[p]);
      parts.push({kind: 'region', region: 'dame', value: 0, points: neutral});
      for (const p of region) if (removed[p]) {
        const color = 3 - board[p];
        points[p] = color === 1 ? 1 : -1;
        parts.push({kind: 'region', region: 'closed', color, value: points[p], points: [p]});
      }
    } else if (final || (colours === 3 && allLive && region.length <= JUDGE.neutralMax)) {
      parts.push({ kind: 'region', region: 'dame', value: 0, points: region });
    } else {
      let value = 0;
      for (const p of region) {
        // Note: a removed stone is one point for its opponent, unweighted.
        if (removed[p]) {
          const v = board[p] === 1 ? -1 : 1;
          points[p] = v;
          value += v;
          continue;
        }
        const owner = openOwner(p);
        points[p] = owner;
        value += owner * lineWeight(p, size);
      }
      if (value !== 0) parts.push({ kind: 'influence', region: 'open', value, points: region });
    }
  }

  parts.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || firstPoint(a, model) - firstPoint(b, model));
  let score = 0;
  for (const part of parts) score += part.value;
  return { score, winChance: winChanceOf(score, size), points, parts };
}

/**
 * Sum each stone's shortest-path influence. A single multi-source walk
 * makes influence disappear when two chains connect, penalising captures
 * and rewarding cuts even when no stone changes strength.
 */
function fieldOf({ board, size }, group) {
  const { n, nbr } = createTopology(size);
  const seen = new Uint16Array(n);
  const field = new Float64Array(n);
  const queue = new Uint16Array(n);
  const points = [];
  const blockers = new Set();
  for (const stone of group.stones) {
    const mark = stone + 1;
    let start = 0, end = 1;
    queue[0] = stone;
    seen[stone] = mark;
    let v = JUDGE.height[lineOf(stone, size) - 1] ?? 1;
    for (let d = 1; d <= JUDGE.reach && start < end; d++) {
      const limit = end;
      while (start < limit) {
        const p = queue[start++];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || seen[q] === mark) continue;
          seen[q] = mark;
          if (board[q]) { blockers.add(q); continue; }
          queue[end++] = q;
          if (!field[q]) points.push(q);
          field[q] += v;
        }
      }
      v *= JUDGE.decay;
    }
  }
  return {points, values: points.map(p => field[p]), blockers: [...blockers]};
}

/**
 * Field cache: per Group object (kept objects carry over between models of
 * `updateModel`), the field and the points its walk inspected. Fields depend
 * on the board only, so one entry serves every view.
 * @type {WeakMap<object, {points: number[], values: number[], blockers: number[]}>}
 */
let fieldCache = new WeakMap();
const fieldStats = { hits: 0, misses: 0 };

/** The field of `group`, from the cache when every point its walk inspected is unchanged. */
function cachedField(pos, group) {
  const { board } = pos;
  const entry = fieldCache.get(group);
  if (entry && entry.points.every((p) => !board[p]) && entry.blockers.every((p) => board[p])) {
    fieldStats.hits++;
    return entry;
  }
  fieldStats.misses++;
  const field = fieldOf(pos, group);
  fieldCache.set(group, field);
  return field;
}

/**
 * Per colour, the sum over its groups (in the given order) of `life` times
 * the group's field. Indexed by colour: `F[1]` Black, `F[2]` White.
 */
function fieldsOf(model, groups, info) {
  const n = model.pos.board.length;
  const F = [null, new Float64Array(n), new Float64Array(n)];
  for (const g of groups) {
    const { life } = info.get(g);
    if (life === 0) continue;
    const { points, values } = cachedField(model.pos, g);
    const f = F[g.color];
    for (let i = 0; i < points.length; i++) f[points[i]] += life * values[i];
  }
  return F;
}

/** Line of a point: its distance to the nearest edge plus 1. */
function lineOf(p, size) {
  const x = p % size;
  const y = (p - x) / size;
  return Math.min(x, y, size - 1 - x, size - 1 - y) + 1;
}

/** Weight of an open point by its line: 1 on lines 1 to 4, `JUDGE.centre` less per line beyond, never below 0. */
function lineWeight(p, size) {
  return Math.max(0, 1 - JUDGE.centre * Math.max(0, lineOf(p, size) - 4));
}

/** Sort key of a part: its smallest point, or its group's first stone when it covers none. */
function firstPoint(part, model) {
  if (part.points.length) return part.points[0];
  if (part.group !== undefined) return model.groups[part.group].stones[0];
  return -1;
}

/** Counts of the field cache since the last clear. */
export function judgementCacheStats() {
  return { hits: fieldStats.hits, misses: fieldStats.misses };
}

/** Empties the field cache and its counts. */
export function clearJudgementCache() {
  fieldCache = new WeakMap();
  fieldStats.hits = 0;
  fieldStats.misses = 0;
}

/** Concepts needed to see the proof in a level's judgement. */
export function conceptsOf(status) {
  if (status.status === 'unknown') return [];
  const ids = new Set();
  const steps = (line) => { for (const s of line?.steps ?? []) if (s.concept) ids.add(s.concept); };
  if (status.by === 'pass-alive') return ['two-eyes'];
  if (status.by === 'life') {
    steps(status.life?.kill);
    steps(status.life?.live);
    if (status.status === 'ko') ids.add('ko');
  } else if (status.by === 'race') {
    ids.add('capturing-race');
    steps(status.race?.result?.lineA);
    steps(status.race?.result?.lineB);
    if (status.status === 'seki') ids.add('seki');
  }
  if (!ids.size) {
    const need = { alive: 'two-eyes', dead: 'two-eyes', unsettled: 'vital-point', ko: 'ko', seki: 'seki' }[status.status];
    if (need) ids.add(need);
  }
  return [...ids].sort();
}

