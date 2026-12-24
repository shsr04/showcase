/**
 * The root priors of the territory field: each quiet legal
 * move is valued by the territory the field gains from a stone there, relative to the best such move. The stones' weights come from a small batch of playouts.
 */
import { EMPTY, BLACK } from '../rules.js';
import { kernelFor, potential, gains } from './potential.js';

/**
 * Constants of the root part: `scale` prior units of the strongest move, `playouts` of the weight batch, `mid` and `steep` of the weight squash, `weight` of the new stone,
 * `temperature` in points of gain behind the best move, `valueTop` the value of the best move, `floor` the weight below which a
 * move gets no entry, `lineDamp` the weight factor of a move on the first and second line while the game is younger than `damperPly`.
 * A quiet move next to an own chain with a weight below `sunk` gets the entry `[sunkValue, unit * scale * sunkVisits]`: the
 * playouts call that chain dead, and adding to it is a loss.
 */
export const FIELD_PRIOR = Object.freeze({
  scale: 2, playouts: 64, mid: 0.5, steep: 16, weight: 0.85, temperature: 1, valueTop: 0.75, floor: 0.01,
  lineDamp: Object.freeze({ 1: 0.1, 2: 0.4 }), damperPly: 160,
  sunk: 0.1, sunkValue: 0.25, sunkVisits: 0.5,
});

/**
 * The weight of every stone: the share of playouts in which its chain's points end in its colour, squashed around `mid`.
 * The first mover alternates between the playouts. The kit context gets its random source and ownership sums back.
 * @param {object} kit the helpers of ai.js (`getContext`, `makeRng`, `playout`)
 * @param {import('../rules.js').Game} game
 * @param {number} seed
 * @returns {Float32Array} weight per stone point in (0, 1), 0 on empty points
 */
export function chainWeights(kit, game, seed) {
  const n = game.size * game.size, board = game.board, ctx = kit.getContext(game.size);
  const kept = { rng: ctx.rng, komi: ctx.komi, ownB: ctx.ownB.slice(), ownW: ctx.ownW.slice(), ownCount: ctx.ownCount };
  ctx.rng = kit.makeRng(seed);
  ctx.komi = game.komi;
  ctx.ownB.fill(0);
  ctx.ownW.fill(0);
  ctx.ownCount = 0;
  for (let i = 0; i < FIELD_PRIOR.playouts; i++) {
    ctx.board.set(board);
    ctx.seqLen = 0;
    // Note: The ko point binds only the side to move.
    kit.playout(ctx, i % 2 === 0 ? game.toPlay : 3 - game.toPlay, i % 2 === 0 ? game.ko : -1, -1, true);
  }
  const total = Math.max(1, ctx.ownCount);
  const out = new Float32Array(n), seen = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (board[p] === EMPTY || seen[p]) continue;
    const own = board[p] === BLACK ? ctx.ownB : ctx.ownW;
    const { stones } = game.group(p);
    let sum = 0;
    for (const s of stones) sum += own[s];
    const weight = 1 / (1 + Math.exp(-FIELD_PRIOR.steep * (sum / (stones.length * total) - FIELD_PRIOR.mid)));
    for (const s of stones) {
      seen[s] = 1;
      out[s] = weight;
    }
  }
  ctx.rng = kept.rng;
  ctx.komi = kept.komi;
  ctx.ownB.set(kept.ownB);
  ctx.ownW.set(kept.ownW);
  ctx.ownCount = kept.ownCount;
  return out;
}

/**
 * The moves the field may value: legal, no own eye, and quiet. The field does not model captures, so a move on the last liberty
 * of any chain (a capture or a rescue) and a move that leaves its own chain one liberty are left to the tactical priors.
 * @returns {number[]}
 */
function quietMoves(kit, game) {
  const n = game.size * game.size, board = game.board, colour = game.toPlay, ctx = kit.getContext(game.size);
  const hot = new Uint8Array(n), seen = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (board[p] === EMPTY || seen[p]) continue;
    const { stones, liberties } = game.group(p);
    for (const s of stones) seen[s] = 1;
    if (liberties.length === 1) hot[liberties[0]] = 1;
  }
  const moves = [];
  for (let p = 0; p < n; p++) {
    if (board[p] !== EMPTY || hot[p] || !game.isLegal(p) || kit.isOwnEye(ctx, board, p, colour)) continue;
    if (kit.libsAfter(ctx, board, p, colour, 2) >= 2) moves.push(p);
  }
  return moves;
}

/**
 * The root priors of the field. A quiet move's weight is `exp((gain - best gain) / temperature)`, damped on the first and second
 * line in the opening and middle game; relative to the strongest move, `w`, it becomes the entry
 * `[0.5 + (valueTop - 0.5) * w, unit * scale * w]`. A move below `floor` gets no entry, so few moves carry the visits.
 * Merge with `mergePriors` (rootwork.js).
 * @param {object} kit the helpers of ai.js (`getContext`, `makeRng`, `playout`, `isOwnEye`, `libsAfter`)
 * @param {import('../rules.js').Game} game
 * @param {number} unit visits of one prior unit (rootwork.js `priorUnit`)
 * @param {number} seed seed of the weight playouts
 * @returns {Map<number, [number, number]>} quiet legal point to [value, visits]; empty without a quiet move
 */
export function fieldPriors(kit, game, unit, seed) {
  const out = new Map();
  const moves = quietMoves(kit, game);
  if (moves.length === 0) return out;
  const size = game.size, kernel = kernelFor(size);
  const stoneWeights = chainWeights(kit, game, seed);
  const phi = potential(kernel, game.board, stoneWeights);
  const gain = gains(kernel, game.board, phi, game.toPlay, FIELD_PRIOR.weight, moves);
  const damped = game.moves.length < FIELD_PRIOR.damperPly;
  let best = -Infinity;
  for (const g of gain.values()) if (g > best) best = g;
  const weights = new Map();
  let top = 0;
  for (const [p, g] of gain) {
    const r = (p / size) | 0, c = p % size, line = Math.min(r, c, size - 1 - r, size - 1 - c) + 1;
    const w = Math.exp((g - best) / FIELD_PRIOR.temperature) * ((damped && FIELD_PRIOR.lineDamp[line]) || 1);
    weights.set(p, w);
    if (w > top) top = w;
  }
  const visits = unit * FIELD_PRIOR.scale;
  for (const [p, raw] of weights) {
    // Note: Captures and rescues are no quiet moves, so a move here only adds a stone to a chain the playouts gave up.
    if (game.neighbors(p).some((q) => game.board[q] === game.toPlay && stoneWeights[q] < FIELD_PRIOR.sunk)) {
      out.set(p, [FIELD_PRIOR.sunkValue, visits * FIELD_PRIOR.sunkVisits]);
      continue;
    }
    const w = raw / top;
    if (w >= FIELD_PRIOR.floor) out.set(p, [0.5 + (FIELD_PRIOR.valueTop - 0.5) * w, visits * w]);
  }
  return out;
}
