import { masterShape } from './master-shapes.js';
/**
 * Invincible, printed p.52, Fig.3 (PDF 60). Local readings, not claims
 * about the outcome of the whole fight. Code 1 = White 52, code 2 = Black 63.
 * A single switch uses 1 for the full set, 2 and 3 isolate the original rules, 4 reproduces M1.
 */
export const MASTER = Object.freeze({
  connect: 'At {move} you *connect* a chain in atari to a chain with room to breathe.',
  'knights-move': 'The *knight\'s move* at {move} leaves room to turn toward the opposing stone or extend away from it.',
});

export function masterPattern(board, side, p, size, nbr, { chainOf, chainLibs }) {
  if (p < 0 || board[p] !== 0) return 0;
  let rescue = false, support = false;
  for (let k = p * 4; k < p * 4 + 4; k++) {
    const q = nbr[k];
    if (q < 0 || board[q] !== side) continue;
    const libs = chainLibs[chainOf[q]];
    rescue ||= libs === 1;
    support ||= libs >= 3;
  }
  // 50 has just been squeezed by 51. After joining, at least two
  // liberties of the supporting chain survive even without a capture.
  if (rescue && support) return 1;

  // 63 instead of the solid reply at h. In one orientation:
  // . X .   X = 57, O = 58. Require an open landing and both routes
  // O . .   around the bend. Do not reward a jump out of atari.
  // . . *
  if (rescue || support) return 0;
  for (let k = p * 4; k < p * 4 + 4; k++) if (board[nbr[k]] !== 0) return 0;
  for (let i = 0; i < 4; i++) {
    const a = nbr[p * 4 + i] - p;
    const b = Math.abs(a) === 1 ? size : 1;
    for (let d = -b; d <= b; d += 2 * b) {
      const bend = p + a + d;
      if (board[bend] !== 0) continue;
      const anchor = nbr[bend * 4 + i];
      const foe = nbr[bend * 4 + (d === -size ? 0 : d === -1 ? 1 : d === 1 ? 2 : 3)];
      if (board[anchor] === side && chainLibs[chainOf[anchor]] >= 3 &&
          board[foe] === 3 - side && board[foe - a] === 0) return 2;
    }
  }
  return 0;
}

export const L30 = Object.freeze({
  id: 'L30', kind: 'prior',
  create({ size, n, nbr, mode = 1, skip = 0 }) {
    return {
      width: 3, names: ['connect out of atari', 'open keima', 'master continuations'],
      fill(board, side, quick, last, out, stride, offset, root = true) {
        for (let p = 0, f = offset; p < n; p++, f += stride) {
          const code = masterPattern(board, side, p, size, nbr, quick);
          const shape = root && mode === 1 ? masterShape(board, side, p, size, last, skip) : null;
          const warning = shape && shape.weight < 0;
          out[f + 2] = shape ? shape.weight : 0;
          out[f] = +(!warning && skip !== 1 && mode !== 3 && code === 1);
          out[f + 1] = +(!warning && skip !== 2 && mode !== 2 && code === 2);
        }
      },
    };
  },
});
