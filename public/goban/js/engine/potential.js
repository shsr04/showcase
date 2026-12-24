/**
 * Territory field of a Go position: every stone is a charge of a screened Poisson potential on the board graph, the edges
 * reflect. Pure module: no DOM, no state but the kernel cache.
 */
import { EMPTY, BLACK, createTopology } from '../rules.js';

/** Constants of the field: screening `lambda`, ownership sharpness `beta`, ownership `power`. */
export const FIELD = Object.freeze({ lambda: 0.15, beta: 10, power: 1.5 });

/** @type {Map<number, {size: number, n: number, g: Float32Array}>} */
const kernels = new Map();

/**
 * The Green's matrix of (graph Laplacian with reflecting edges + lambda) for a board size, built on first use and cached.
 * @param {number} size
 * @returns {{size: number, n: number, g: Float32Array}} `g[s * n + i]`: potential at `i` of a unit charge at `s`
 */
export function kernelFor(size) {
  let k = kernels.get(size);
  if (k) return k;
  const { n, nbr } = createTopology(size);
  const a = new Float64Array(n * n), inv = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    let deg = 0;
    for (let j = i * 4; j < i * 4 + 4; j++) if (nbr[j] >= 0) { deg++; a[i * n + nbr[j]] = -1; }
    a[i * n + i] = deg + FIELD.lambda;
    inv[i * n + i] = 1;
  }
  // Note: The matrix is symmetric and diagonally dominant, so Gauss-Jordan needs no pivoting.
  for (let c = 0; c < n; c++) {
    const p = 1 / a[c * n + c];
    for (let j = 0; j < n; j++) { a[c * n + j] *= p; inv[c * n + j] *= p; }
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r * n + c];
      if (f === 0) continue;
      for (let j = 0; j < n; j++) { a[r * n + j] -= f * a[c * n + j]; inv[r * n + j] -= f * inv[c * n + j]; }
    }
  }
  k = { size, n, g: Float32Array.from(inv) };
  kernels.set(size, k);
  return k;
}

/**
 * The potential of a board: the sum over its stones of colour sign times weight times the stone's kernel row.
 * @param {{n: number, g: Float32Array}} kernel
 * @param {Uint8Array} board
 * @param {Float32Array} weights weight per stone point, read only where a stone stands
 * @returns {Float32Array} potential per point, Black positive
 * @throws {Error} `Board does not match kernel` when the board is of another size
 */
export function potential(kernel, board, weights) {
  const { n, g } = kernel;
  if (board.length !== n) throw new Error('Board does not match kernel');
  const phi = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    if (board[s] === EMPTY) continue;
    const w = board[s] === BLACK ? weights[s] : -weights[s], row = s * n;
    if (w === 0) continue;
    for (let i = 0; i < n; i++) phi[i] += w * g[row + i];
  }
  return phi;
}

/**
 * Soft ownership of a point from its potential, odd in `x`.
 * @param {number} x potential
 * @returns {number} from -1 (White) to 1 (Black)
 */
export function ownership(x) {
  // Note: The power is taken of the absolute value, since a negative base would give NaN.
  const o = Math.tanh((FIELD.beta * Math.abs(x)) ** FIELD.power);
  return x < 0 ? -o : o;
}

/**
 * Territory of a board for Black: the ownership summed over its empty points.
 * @param {Uint8Array} board
 * @param {Float32Array} phi
 * @returns {number}
 */
export function territory(board, phi) {
  let sum = 0;
  for (let i = 0; i < board.length; i++) if (board[i] === EMPTY) sum += ownership(phi[i]);
  return sum;
}

/**
 * The territory each move gains for its colour: the board's territory with a stone of `weight` added there, minus before.
 * The stone's own point stops being an empty point. Captures are not modelled, so the caller passes only quiet moves.
 * @param {{n: number, g: Float32Array}} kernel
 * @param {Uint8Array} board
 * @param {Float32Array} phi the board's potential (`potential`)
 * @param {1|2} colour the mover
 * @param {number} weight weight of the new stone
 * @param {number[]} moves empty points
 * @returns {Map<number, number>} move to gain, seen from `colour`
 */
export function gains(kernel, board, phi, colour, weight, moves) {
  const { n, g } = kernel, sign = colour === BLACK ? 1 : -1, w = sign * weight;
  const own = new Float32Array(n);
  let before = 0;
  for (let i = 0; i < n; i++) if (board[i] === EMPTY) { own[i] = ownership(phi[i]); before += own[i]; }
  const out = new Map();
  for (const p of moves) {
    const row = p * n;
    let after = 0;
    for (let i = 0; i < n; i++) if (board[i] === EMPTY && i !== p) after += ownership(phi[i] + w * g[row + i]);
    out.set(p, sign * (after - before));
  }
  return out;
}
