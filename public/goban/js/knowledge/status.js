/**
 * Eyes and life-and-death status of groups for the knowledge core.
 * Pure module, no DOM access. Every verdict other than 'unknown' is one the
 * code can verify; anything else stays 'unknown'.
 *
 * Terms used throughout:
 * - Eye space: a maximal connected set of empty points whose every on-board
 *   neighbour is a stone of the group's colour. Enemy stones never sit inside.
 * - Group: the chain at a point plus every same-coloured chain that borders an
 *   eye space bordered by a chain already in the group (closure).
 * - Pass-alive: chains that survive Benson's test, so they live even if their
 *   owner never answers a move.
 */
import { createTopology } from '../rules.js';
import { after, chainAt } from './position.js';

/** Liberties a fully enclosed eye space of n points is worth in a race. */
export const EYE_LIBS = [0, 1, 2, 3, 5, 8, 12, 17];

/** Shapes whose textbook status changes near a corner. */
export const CORNER_SENSITIVE = new Set(['bent-four', 'rectangular-six', 'pyramid-four', 'bulky-five', 'cross-five', 'rabbity-six']);

const TEMPLATES = [
  ['one-point', 'dead', [[0, 0]]],
  ['two-point', 'dead', [[0, 0], [1, 0]]],
  ['straight-three', 'unsettled', [[0, 0], [1, 0], [2, 0]]],
  ['bent-three', 'unsettled', [[0, 0], [1, 0], [0, 1]]],
  ['straight-four', 'alive', [[0, 0], [1, 0], [2, 0], [3, 0]]],
  ['bent-four', 'alive', [[0, 0], [1, 0], [2, 0], [0, 1]]],
  ['square-four', 'dead', [[0, 0], [1, 0], [0, 1], [1, 1]]],
  ['pyramid-four', 'unsettled', [[0, 0], [1, 0], [2, 0], [1, 1]]],
  ['bulky-five', 'unsettled', [[0, 0], [1, 0], [0, 1], [1, 1], [2, 1]]],
  ['cross-five', 'unsettled', [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]]],
  ['rabbity-six', 'unsettled', [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [2, 2]]],
  ['rectangular-six', 'alive', [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]]],
];

// A connected eye of at most six points fits a 6×6 mask. Precompute every
// orientation so the tree can consult the same catalogue without allocating.
const eyeMasks = new Map();
for (const [name, status, cells] of TEMPLATES) {
  for (let t = 0; t < 8; t++) {
    const pts = cells.map(([x, y]) => [(t & 4 ? y : x) * (t & 1 ? -1 : 1), (t & 4 ? x : y) * (t & 2 ? -1 : 1)]);
    const x0 = Math.min(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1]));
    const mask = pts.reduce((sum, [x, y]) => sum + 2 ** (x - x0 + 6 * (y - y0)), 0);
    eyeMasks.set(mask, { name, status });
  }
}

/** Textbook status of an empty connected region, excluding corner exceptions. */
export function eyeStatusFast(points, count, size) {
  if (!count || count > 6) return 'unknown';
  let x0 = size, y0 = size, x1 = 0, y1 = 0;
  for (let i = 0; i < count; i++) {
    const x = points[i] % size, y = Math.floor(points[i] / size);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  let mask = 0;
  for (let i = 0; i < count; i++) {
    mask += 2 ** (points[i] % size - x0 + 6 * (Math.floor(points[i] / size) - y0));
  }
  const shape = eyeMasks.get(mask);
  if (!shape || (CORNER_SENSITIVE.has(shape.name) && (x0 <= 1 || x1 >= size - 2)
    && (y0 <= 1 || y1 >= size - 2))) return 'unknown';
  return shape.status;
}

/** Orientation-free key of a set of [x, y] cells: the smallest of its eight transforms. */
function canonical(cells) {
  let best = null;
  for (let t = 0; t < 8; t++) {
    const pts = cells.map(([x, y]) => {
      let a = t & 4 ? y : x;
      let b = t & 4 ? x : y;
      if (t & 1) a = -a;
      if (t & 2) b = -b;
      return [a, b];
    });
    const mx = Math.min(...pts.map((p) => p[0]));
    const my = Math.min(...pts.map((p) => p[1]));
    const key = pts.map(([a, b]) => `${a - mx},${b - my}`).sort().join(' ');
    if (best === null || key < best) best = key;
  }
  return best;
}

const SHAPES = new Map(TEMPLATES.map(([name, status, cells]) => [canonical(cells), { name, status }]));

/**
 * Names an eye space by its shape, in any orientation.
 * @param {number[]} points the empty points of one eye space
 * @param {number} size board size
 * @returns {{name: string, status: 'alive'|'dead'|'unsettled', vital: number}|null}
 *   `status` is the textbook status of the shape when it is a group's only eye
 *   space, fully enclosed, in the middle or on a side. `vital` is the point that
 *   decides an unsettled shape (whoever plays it first), else -1. null for a
 *   shape not in the table or points that are not connected.
 */
export function eyeShape(points, size) {
  if (!points.length || points.length > 6) return null;
  const cells = points.map((p) => [p % size, Math.floor(p / size)]);
  const shape = SHAPES.get(canonical(cells));
  if (!shape) return null;
  let vital = -1;
  if (shape.status === 'unsettled') {
    const set = new Set(points);
    let most = -1;
    for (const p of points) {
      const x = p % size;
      const deg = [p - size, p + size, x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1].filter((q) => set.has(q)).length;
      if (deg > most) { most = deg; vital = p; }
    }
  }
  return { name: shape.name, status: shape.status, vital };
}

/**
 * The connected empty region at `start`, flooded once: marks its points in
 * `seen` and tells whether only stones of `color` border it (an eye space).
 * @param {import('./position.js').Position} pos
 * @param {number} start an empty point not yet in `seen`
 * @param {number} color
 * @param {Uint8Array} seen per point, set to 1 for every point of the region
 * @returns {{points: number[], border: number[], enclosed: boolean}} `points`
 *   ascending; `border` the bordering stones of `color` in flood order, with repeats
 */
export function emptyRegion(pos, start, color, seen) {
  const { board } = pos;
  const { nbr } = createTopology(pos.size);
  seen[start] = 1;
  const points = [start];
  const border = [];
  let enclosed = true;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      if (board[q] === 0) {
        if (!seen[q]) { seen[q] = 1; points.push(q); }
      } else if (board[q] === color) border.push(q);
      else enclosed = false;
    }
  }
  return { points: points.sort((a, b) => a - b), border, enclosed };
}

/** Collects the group at idx: its chains and its eye spaces. */
export function groupOf(pos, idx) {
  const { board } = pos;
  const { n } = createTopology(pos.size);
  const color = board[idx];
  const chainOf = new Int32Array(n).fill(-1);
  const seen = new Uint8Array(n);
  const chains = [];
  const regions = [];
  const addChain = (p) => {
    const c = chainAt(pos, p);
    c.stones.forEach((s) => { chainOf[s] = chains.length; });
    chains.push(c);
  };
  addChain(idx);
  for (let ci = 0; ci < chains.length; ci++) {
    for (const lib of chains[ci].liberties) {
      if (seen[lib]) continue;
      const { points, border, enclosed } = emptyRegion(pos, lib, color, seen);
      if (!enclosed) continue;
      const ids = new Set();
      for (const s of border) {
        if (chainOf[s] < 0) addChain(s);
        ids.add(chainOf[s]);
      }
      regions.push({ points, chains: [...ids] });
    }
  }
  return { color, chains, chainOf, regions };
}

/**
 * Benson's test for one colour: marks the stones of every pass-alive chain.
 * A region (connected non-`color` points) is healthy for a chain when all its
 * empty points are liberties of that chain; chains with fewer than two healthy
 * regions drop out, and so do regions next to a dropped chain, until stable.
 */
export function passAlive(pos, color) {
  const { board } = pos;
  const { n, nbr } = createTopology(pos.size);
  const chainId = new Int32Array(n).fill(-1);
  const chainStones = [];
  for (let p = 0; p < n; p++) {
    if (board[p] !== color || chainId[p] >= 0) continue;
    const stones = chainAt(pos, p).stones;
    stones.forEach((s) => { chainId[s] = chainStones.length; });
    chainStones.push(stones);
  }
  const regionId = new Int32Array(n).fill(-1);
  const regions = [];
  for (let p = 0; p < n; p++) {
    if (board[p] === color || regionId[p] >= 0) continue;
    const pts = [p];
    regionId[p] = regions.length;
    const adj = new Set();
    let healthy = null;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[i];
      const here = new Set();
      for (let k = q * 4; k < q * 4 + 4; k++) {
        const r = nbr[k];
        if (r < 0) continue;
        if (board[r] === color) { adj.add(chainId[r]); here.add(chainId[r]); }
        else if (regionId[r] < 0) { regionId[r] = regions.length; pts.push(r); }
      }
      if (board[q] === 0) healthy = healthy === null ? here : new Set([...healthy].filter((c) => here.has(c)));
    }
    regions.push({ adj, healthy: healthy || new Set() });
  }
  const chainLive = new Uint8Array(chainStones.length).fill(1);
  const regionLive = new Uint8Array(regions.length).fill(1);
  for (let changed = true; changed;) {
    changed = false;
    const count = new Int32Array(chainStones.length);
    regions.forEach((r, i) => { if (regionLive[i]) r.healthy.forEach((c) => count[c]++); });
    for (let c = 0; c < chainStones.length; c++) {
      if (chainLive[c] && count[c] < 2) { chainLive[c] = 0; changed = true; }
    }
    regions.forEach((r, i) => {
      if (regionLive[i] && [...r.adj].some((c) => !chainLive[c])) { regionLive[i] = 0; changed = true; }
    });
  }
  const out = new Uint8Array(n);
  chainStones.forEach((stones, c) => { if (chainLive[c]) stones.forEach((s) => { out[s] = 1; }); });
  return out;
}

/** 'real' | 'false' | 'unsure' for one eye space of the group. */
function classify(pos, g, region, alive) {
  if (region.chains.every((c) => alive[g.chains[c].stones[0]])) return 'real';
  // Note: one bordering chain cannot be cut, so the enemy can never fill this space.
  if (region.chains.length === 1) return 'real';
  if (region.points.length > 1) return 'unsure';
  const { size, board } = pos;
  const p = region.points[0];
  const x = p % size;
  const y = (p - x) / size;
  let onBoard = 0;
  let enemy = 0;
  let unsure = 0;
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
    onBoard++;
    const v = board[ny * size + nx];
    if (v === 0) unsure++;
    else if (v !== g.color) enemy++;
  }
  // Note: the enemy needs two diagonals in the middle, one on the edge or in the corner.
  const limit = onBoard === 4 ? 2 : 1;
  if (enemy >= limit) return 'false';
  return enemy + unsure >= limit ? 'unsure' : 'real';
}

/**
 * Eye spaces of the group at idx, sorted by their first point.
 * `real`: worth at least one eye the enemy cannot take away, because every
 * bordering chain is pass-alive, or a single chain borders the space (any size;
 * a bigger space may hold more than one eye), or it is one point between several
 * chains and the diagonal rule confirms it with stones on the board (the enemy
 * holds fewer than two diagonals in the middle, none on the edge or in the
 * corner, and no empty diagonal could change that). `false`: one point between
 * several chains and the enemy already holds enough diagonals. `unsure`: no
 * fact; neither can be confirmed, such as a bigger space between several chains
 * or a one-point space with open empty diagonals.
 * @param {import('./position.js').Position} pos
 * @param {number} idx a stone of the group; an empty point gives empty lists
 * @returns {{real: number[][], false: number[][], unsure: number[][]}}
 */
export function eyesOf(pos, idx) {
  const out = { real: [], false: [], unsure: [] };
  if (!pos.board[idx]) return out;
  const g = groupOf(pos, idx);
  const alive = passAlive(pos, g.color);
  for (const r of g.regions) out[classify(pos, g, r, alive)].push(r.points);
  for (const k of Object.keys(out)) out[k].sort((a, b) => a[0] - b[0]);
  return out;
}

export const nearCorner = (points, size) => {
  const d = (v) => Math.min(v, size - 1 - v);
  return points.some((p) => d(p % size) <= 1) && points.some((p) => d(Math.floor(p / size)) <= 1);
};

/** Enemy chains touching any stone of the group. */
function enemyChains(pos, g) {
  const { nbr } = createTopology(pos.size);
  const seen = new Set();
  const out = [];
  for (const c of g.chains) {
    for (const s of c.stones) {
      for (let k = s * 4; k < s * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || !pos.board[q] || pos.board[q] === g.color || seen.has(q)) continue;
        const e = chainAt(pos, q);
        e.stones.forEach((t) => seen.add(t));
        out.push(e);
      }
    }
  }
  return out;
}

/**
 * True for the two simple seki shapes, checked move by move: a single chain
 * with no eye and two liberties, or one one-point eye and one outside liberty,
 * sharing those outside liberties with one enemy chain in the same state. In
 * the no-eye case the enemy chain plus either shared point must form a living
 * shape, since the enemy can sacrifice there and make us capture.
 */
export function verifiedSeki(pos, g, alive) {
  if (g.chains.length !== 1) return false;
  const { size, board } = pos;
  const { nbr } = createTopology(size);
  const own = g.chains[0];
  const inEye = new Set(g.regions.flatMap((r) => r.points));
  const outside = own.liberties.filter((l) => !inEye.has(l));
  if (own.liberties.length !== 2) return false;
  const eyeCase = g.regions.length === 1 && g.regions[0].points.length === 1 && outside.length === 1;
  if (!(g.regions.length === 0 || eyeCase)) return false;
  let foe = null;
  for (const p of outside) {
    let touches = false;
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || !board[q] || board[q] === g.color) continue;
      if (!foe) foe = chainAt(pos, q);
      if (!foe.stones.includes(q)) return false;
      touches = true;
    }
    if (!touches) return false;
  }
  if (foe.liberties.length !== 2) return false;
  const rest = foe.liberties.filter((l) => !outside.includes(l));
  if (eyeCase) {
    if (rest.length !== 1) return false;
    for (let k = rest[0] * 4; k < rest[0] * 4 + 4; k++) {
      if (nbr[k] >= 0 && !foe.stones.includes(nbr[k])) return false;
    }
  } else {
    if (rest.length) return false;
    // Note: the enemy may fill one shared point and let us capture; the space left must live.
    for (const p of outside) {
      const space = [...foe.stones, p];
      const shape = eyeShape(space, size);
      if (!shape || shape.status !== 'alive') return false;
      if (CORNER_SENSITIVE.has(shape.name) && nearCorner(space, size)) return false;
    }
  }
  const stones = board.reduce((a, v) => a + (v ? 1 : 0), 0);
  for (const p of outside) {
    for (const col of [1, 2]) {
      const next = after(pos, p, col);
      if (!next) continue;
      if (next.board.reduce((a, v) => a + (v ? 1 : 0), 0) !== stones + 1) return false;
      if (chainAt(next, p).liberties.length >= 2) return false;
    }
  }
  // Note: our other chains next to the enemy must not be capturable, or the enemy gains liberties.
  const mine = new Set(own.stones);
  for (const s of foe.stones) {
    for (let k = s * 4; k < s * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && board[q] === g.color && !mine.has(q) && !alive[q]) return false;
    }
  }
  return true;
}

/** True when the group shares a liberty with a short-of-liberties enemy chain that is not pass-alive. */
export function sekiSuspect(pos, g, enemyAlive) {
  const libs = new Set(g.chains.flatMap((c) => c.liberties));
  if (libs.size > 8) return false;
  const { nbr } = createTopology(pos.size);
  for (const l of libs) {
    for (let k = l * 4; k < l * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || !pos.board[q] || pos.board[q] === g.color || enemyAlive[q]) continue;
      if (chainAt(pos, q).liberties.length <= 8) return true;
    }
  }
  return false;
}

/** Table verdict for a single chain with one enclosed eye space and no outside liberty. */
export function surroundedVerdict(pos, g, suspect) {
  if (g.chains.length !== 1 || g.regions.length !== 1) return 'unknown';
  const region = g.regions[0].points;
  const inside = new Set(region);
  if (g.chains[0].liberties.some((l) => !inside.has(l))) return 'unknown';
  const shape = eyeShape(region, pos.size);
  if (!shape) return 'unknown';
  if (CORNER_SENSITIVE.has(shape.name) && nearCorner(region, pos.size)) return 'unknown';
  if (shape.status === 'alive') return 'alive';
  // Note: the wall must outlast the eye in a race, or the group may escape by capturing it.
  const need = Math.max(3, EYE_LIBS[region.length] + 2);
  if (enemyChains(pos, g).some((e) => e.liberties.length < need)) return 'unknown';
  if (shape.status === 'dead' && suspect) return 'unknown';
  return shape.status;
}

/**
 * Life-and-death status of the group at idx, checked in this order:
 * 1. 'alive' when its chain is pass-alive (Benson), when its chain alone borders
 *    an eye space of a living shape (straight four, or bent four and rectangular
 *    six away from the corners), or in a verified simple seki.
 * 2. For a single chain whose only liberties form one eye space, with every
 *    enemy chain touching it holding at least the eye's race liberties plus two:
 *    the textbook status of the shape ('dead', 'unsettled', 'alive'); shapes
 *    outside the table, corner-sensitive shapes near a corner: no verdict.
 * 3. Otherwise ownership, if given: mean over the group's stones of at least 0.9
 *    for its colour gives 'alive', at least 0.9 against gives 'dead' (unless the
 *    group has at most 8 liberties and shares one with an enemy chain that is
 *    not pass-alive and has at most 8 liberties). This guard is a heuristic
 *    against seki, not a proof: ownership verdicts are only as good as the map.
 * 'unsettled': whoever moves first decides. 'unknown': nothing verified.
 * @param {import('./position.js').Position} pos
 * @param {number} idx a stone of the group; an empty point gives 'unknown'
 * @param {Float32Array} [ownership] per point, -1 White .. 1 Black
 * @returns {'alive'|'dead'|'unsettled'|'unknown'}
 */
export function groupStatus(pos, idx, ownership) {
  const color = pos.board[idx];
  if (!color) return 'unknown';
  const g = groupOf(pos, idx);
  const alive = passAlive(pos, color);
  if (alive[idx]) return 'alive';
  for (const r of g.regions) {
    if (r.chains.length !== 1 || r.chains[0] !== 0) continue;
    const shape = eyeShape(r.points, pos.size);
    if (shape && shape.status === 'alive' && !(CORNER_SENSITIVE.has(shape.name) && nearCorner(r.points, pos.size))) return 'alive';
  }
  if (verifiedSeki(pos, g, alive)) return 'alive';
  const suspect = sekiSuspect(pos, g, passAlive(pos, 3 - color));
  const verdict = surroundedVerdict(pos, g, suspect);
  if (verdict !== 'unknown' || !ownership) return verdict;
  const stones = g.chains.flatMap((c) => c.stones);
  const mean = stones.reduce((a, s) => a + ownership[s], 0) / stones.length;
  const mine = color === 1 ? mean : -mean;
  if (mine >= 0.9) return 'alive';
  if (mine <= -0.9 && !suspect) return 'dead';
  return 'unknown';
}

/**
 * True when `p` is a single-point eye of `color`: an empty point whose every
 * on-board neighbour is a `color` stone, with at most one enemy stone on its
 * diagonals, and none when the point is on the edge. The playout engine's
 * own-eye test (ai.js `isOwnEye`), on a position.
 * @param {import('./position.js').Position} pos
 * @param {number} p
 * @param {1|2} color
 * @returns {boolean}
 */
export function ownEye(pos, p, color) {
  const { size, board } = pos;
  if (board[p]) return false;
  const { nbr } = createTopology(size);
  let edge = false;
  for (let k = p * 4; k < p * 4 + 4; k++) {
    const q = nbr[k];
    if (q < 0) edge = true;
    else if (board[q] !== color) return false;
  }
  const x = p % size;
  const y = (p - x) / size;
  let enemy = 0;
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < size && ny < size && board[ny * size + nx] === 3 - color) enemy++;
  }
  return edge ? enemy === 0 : enemy <= 1;
}

/**
 * Benson for an already labelled board. The tree supplies both colours'
 * chain ids so we can reuse flood buffers rather than rebuilding chains.
 * An edge (region, chain) is vital iff the chain borders every empty
 * intersection in the region. All boundary chains must survive pruning.
 */
export function createBenson(size) {
  const { n, nbr } = createTopology(size);
  const queue = new Int16Array(n), region = new Int16Array(n);
  const edge = new Int16Array(4*n), vital = new Uint8Array(4*n), start = new Int16Array(n+1);
  const liberties = new Int16Array(n), stamp = new Int32Array(n);
  const count = new Int16Array(n), dropped = new Uint8Array(n), active = new Uint8Array(n);
  const alive = new Uint8Array(n), territory = new Uint8Array(n);
  let gen = 0;
  return function solve(board, chainOf, chainColor, chains) {
    alive.fill(0);
    territory.fill(0);
    for (let side = 1; side <= 2; side++) {
      region.fill(-1);
      let regions = 0, pairs = 0;
      for (let p = 0; p < n; p++) {
        if (board[p] === side || region[p] >= 0) continue;
        start[regions] = pairs;
        let end = 1, empty = 0;
        queue[0] = p;
        region[p] = regions;
        for (let i = 0; i < end; i++) {
          const q = queue[i];
          if (!board[q]) empty++;
          const mark = ++gen;
          for (let k = q*4; k < q*4+4; k++) {
            const r = nbr[k];
            if (r < 0) continue;
            if (board[r] !== side) {
              if (region[r] < 0) { region[r] = regions; queue[end++] = r; }
              continue;
            }
            const c = chainOf[r];
            if (stamp[c] === mark) continue;
            stamp[c] = mark;
            if (!liberties[c]) edge[pairs++] = c;
            // Count from one so even a chain touching only enemy stones
            // remains present in the boundary test.
            liberties[c] = (liberties[c] || 1) + Number(!board[q]);
          }
        }
        active[regions] = 0;
        for (let j = start[regions]; j < pairs; j++) {
          const c = edge[j];
          vital[j] = Number(empty > 0 && liberties[c] === empty + 1);
          active[regions] |= vital[j];
          liberties[c] = 0;
        }
        regions++;
      }
      start[regions] = pairs;
      dropped.fill(0,0,chains);
      for (let changed = true; changed;) {
        changed = false;
        count.fill(0,0,chains);
        for (let i = 0; i < regions; i++) if (active[i]) {
          for (let j = start[i]; j < start[i+1]; j++) count[edge[j]] += vital[j];
        }
        for (let c = 0; c < chains; c++) if (count[c] < 2) dropped[c] = 1;
        for (let i = 0; i < regions; i++) if (active[i]) {
          for (let j = start[i]; j < start[i+1]; j++) if (dropped[edge[j]]) {
            active[i] = 0;
            changed = true;
            break;
          }
        }
      }
      for (let c = 0; c < chains; c++) if (chainColor[c] === side && !dropped[c]) alive[c] = 1;
      for (let p = 0; p < n; p++) if (region[p] >= 0 && active[region[p]]) territory[p] = side;
    }
    return {alive,territory};
  };
}
