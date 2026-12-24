/**
 * Japanese scoring for goban: territory + prisoners + komi, with seki handling.
 * Pure module; takes a finished `Game` and the set of stones agreed dead.
 */
import { BLACK, EMPTY, WHITE, createScratch, chainLiberties, playOnBoard } from './rules.js';

/**
 * Flood-fills the chain or empty region at idx on `board`.
 * @returns {number[]} points of the same value connected to idx
 */
function floodSame(board, nbr, idx, seen) {
  const v = board[idx];
  const out = [idx];
  seen[idx] = 1;
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && !seen[q] && board[q] === v) {
        seen[q] = 1;
        out.push(q);
      }
    }
  }
  return out;
}

/** True when `color` at idx is illegal or leaves its chain with at most one liberty. */
function isSelfAtari(board, s, idx, color) {
  const copy = board.slice();
  const got = playOnBoard(copy, s, idx, color, -1);
  if (got < 0) return true;
  if (got > 0) return false;
  return chainLiberties(copy, s, idx, 2) < 2;
}

/** Largest empty region still read as an eye of a seki chain. */
const EYE_MAX = 4;
/** Largest number of empty points read by the local seki search. */
const LOCAL_MAX = 8;

/**
 * Finds the live chains in seki.
 * Candidates are chains whose every adjacent empty region is shared (bordered by both colours) or a small
 * region bordered only by their colour. Candidates linked by shared regions form one system, read by a
 * local search over its empty points; a system neither colour can capture from holds seki chains.
 * @returns {Set<number>} chain ids in seki
 */
function findSeki(board, s, chains, regions, regionId) {
  const nbr = s.nbr;
  const out = new Set();
  const info = chains.map((stones) => {
    const color = board[stones[0]];
    const regs = new Set();
    for (const p of stones) {
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && board[q] === EMPTY) regs.add(regionId[q]);
      }
    }
    const isEye = (r) => regions[r].mask === color && regions[r].points.length <= EYE_MAX;
    let shared = 0;
    let eyes = 0;
    let open = false;
    for (const r of regs) {
      if (regions[r].mask === 3) shared++;
      else if (isEye(r)) eyes++;
      else open = true;
    }
    return { color, regs, eyes, candidate: shared > 0 && !open };
  });

  // Note: Union-find over candidate chains and the shared regions they touch.
  const parent = new Map();
  const find = (k) => {
    while (parent.get(k) !== k) k = parent.get(k);
    return k;
  };
  const join = (a, b) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    parent.set(find(a), find(b));
  };
  info.forEach((c, id) => {
    if (!c.candidate) return;
    join(`c${id}`, `c${id}`);
    for (const r of c.regs) if (regions[r].mask === 3) join(`c${id}`, `r${r}`);
  });
  const systems = new Map();
  for (const k of parent.keys()) {
    const root = find(k);
    if (!systems.has(root)) systems.set(root, { chains: [], regs: new Set() });
    const sys = systems.get(root);
    if (k[0] === 'c') {
      const id = Number(k.slice(1));
      sys.chains.push(id);
      for (const r of info[id].regs) sys.regs.add(r);
    } else sys.regs.add(Number(k.slice(1)));
  }

  for (const sys of systems.values()) {
    const local = [];
    for (const r of sys.regs) local.push(...regions[r].points);
    if (local.length > LOCAL_MAX) {
      // Note: Too large to read; fall back to shared regions where every point is self-atari for both colours.
      for (const r of sys.regs) {
        const reg = regions[r];
        if (reg.mask !== 3) continue;
        if (reg.points.every((p) => isSelfAtari(board, s, p, BLACK) && isSelfAtari(board, s, p, WHITE))) {
          for (const c of reg.border) out.add(c);
        }
      }
      continue;
    }
    const stonesOf = (color) => sys.chains.filter((c) => info[c].color === color).flatMap((c) => chains[c]);
    const black = stonesOf(BLACK);
    const white = stonesOf(WHITE);
    if (!black.length || !white.length) continue;
    const depth = local.length * 2 + 2;
    if (canCapture(board, s, local, BLACK, white, black, depth)) continue;
    if (canCapture(board, s, local, WHITE, black, white, depth)) continue;
    for (const c of sys.chains) if (info[c].eyes < 2) out.add(c);
  }
  return out;
}

/**
 * Local capture search: can `attacker`, moving first and playing only on `local` points,
 * capture a `targets` stone against any defence (defender may pass) before losing an `own` stone?
 */
function canCapture(board0, s, local, attacker, targets, own, depth) {
  const defender = attacker === BLACK ? WHITE : BLACK;
  const memo = new Map();
  const gone = (b, list) => list.some((p) => b[p] === EMPTY);
  const solve = (b, toMove, ko, d) => {
    if (d <= 0) return false;
    let key = `${toMove}${ko}:${d}:`;
    for (const p of local) key += b[p];
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let res;
    if (toMove === attacker) {
      res = false;
      for (const p of local) {
        if (b[p] !== EMPTY) continue;
        const c = b.slice();
        const got = playOnBoard(c, s, p, attacker, ko);
        if (got < 0) continue;
        if (got > 0 && gone(c, targets)) { res = true; break; }
        if (solve(c, defender, s.ko, d - 1)) { res = true; break; }
      }
    } else {
      // Note: The defender may always pass.
      res = solve(b, attacker, -1, d - 1);
      for (const p of local) {
        if (!res) break;
        if (b[p] !== EMPTY) continue;
        const c = b.slice();
        const got = playOnBoard(c, s, p, defender, ko);
        if (got < 0) continue;
        if (got > 0 && gone(c, own)) { res = false; break; }
        if (!solve(c, attacker, s.ko, d - 1)) res = false;
      }
    }
    memo.set(key, res);
    return res;
  };
  return solve(board0.slice(), attacker, -1, depth);
}

/**
 * Scores a finished game under Japanese rules.
 * Seki: chains whose liberties all lie in shared regions or their own small eyes are read locally;
 * when neither colour, moving first, can capture such a chain, the ones with fewer than two eyes are in seki.
 * Regions bordered by a seki chain are not territory.
 * @param {import('./rules.js').Game} game
 * @param {Set<number>} [dead] stones agreed dead
 */
export function scoreJapanese(game, dead = new Set()) {
  const { size, komi } = game;
  const n = size * size;
  const s = createScratch(size);
  const nbr = s.nbr;
  const board = game.board.slice();
  let deadBlack = 0;
  let deadWhite = 0;
  for (const idx of dead) {
    if (board[idx] === BLACK) deadBlack++;
    else if (board[idx] === WHITE) deadWhite++;
    board[idx] = EMPTY;
  }

  // Note: Chain ids for live stones, so seki chains can be looked up by any point.
  const chainId = new Int32Array(n).fill(-1);
  const chains = [];
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (board[i] === EMPTY || seen[i]) continue;
    const stones = floodSame(board, nbr, i, seen);
    for (const p of stones) chainId[p] = chains.length;
    chains.push(stones);
  }

  const regions = [];
  const regionId = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (board[i] !== EMPTY || seen[i]) continue;
    const points = floodSame(board, nbr, i, seen);
    for (const p of points) regionId[p] = regions.length;
    let mask = 0;
    const border = new Set();
    for (const p of points) {
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && board[q] !== EMPTY) {
          mask |= board[q];
          border.add(chainId[q]);
        }
      }
    }
    regions.push({ points, mask, border });
  }

  const sekiChains = findSeki(board, s, chains, regions, regionId);

  const owner = new Int8Array(n);
  let terrBlack = 0;
  let terrWhite = 0;
  for (const r of regions) {
    if (r.mask !== BLACK && r.mask !== WHITE) continue;
    let inSeki = false;
    for (const c of r.border) if (sekiChains.has(c)) inSeki = true;
    if (inSeki) continue;
    for (const p of r.points) owner[p] = r.mask;
    if (r.mask === BLACK) terrBlack += r.points.length;
    else terrWhite += r.points.length;
  }

  const seki = new Set();
  for (const c of sekiChains) for (const p of chains[c]) seki.add(p);

  const prisonersBlack = game.captures[BLACK] + deadWhite;
  const prisonersWhite = game.captures[WHITE] + deadBlack;
  const totalBlack = terrBlack + prisonersBlack;
  const totalWhite = terrWhite + prisonersWhite + komi;
  const diff = totalBlack - totalWhite;
  const winner = diff > 0 ? BLACK : diff < 0 ? WHITE : 0;
  const margin = Math.abs(diff);
  return {
    owner,
    seki,
    black: { territory: terrBlack, prisoners: prisonersBlack, total: totalBlack },
    white: { territory: terrWhite, prisoners: prisonersWhite, komi, total: totalWhite },
    winner,
    margin,
    text: winner === 0 ? 'Jigo' : `${winner === BLACK ? 'B' : 'W'}+${margin}`,
  };
}

/**
 * Toggles the whole chain at idx in or out of the dead set.
 * @param {import('./rules.js').Game} game
 * @param {Set<number>} dead
 * @param {number} idx
 * @returns {Set<number>} a new set
 */
export function toggleDead(game, dead, idx) {
  const next = new Set(dead);
  if (game.board[idx] === EMPTY) return next;
  const { stones } = game.group(idx);
  const mark = !dead.has(idx);
  for (const p of stones) {
    if (mark) next.add(p);
    else next.delete(p);
  }
  return next;
}
