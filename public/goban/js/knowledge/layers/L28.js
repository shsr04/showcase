/**
 * Layer L28, quantum-walk interference tie-breaker (approach #28 of the road to 95; kind: move prior). A coined discrete-time
 * quantum walk, U = S (C x I), runs on the empty points of the 9x9 board: the walker has a position and one of four directions,
 * the coin is the Grover coin (a_d -> sum(a)/2 - a_d), the shift moves it one step along its direction and reflects it (position
 * kept, direction reversed) at the edge and at every stone, so stones and walls are barriers. The walk is started from the stones
 * of one colour: every empty neighbour of such a stone carries amplitude 1 in the direction that points away from the stone. After
 * `STEPS` steps the probability |psi|^2 of each point, averaged over the steps, is the feature; the mover's stones give one field,
 * the opponent's stones another, the third feature is their difference and the fourth the overlap of the two amplitudes, sum over steps of psi_mover * psi_opponent (positive where the two walks arrive in phase, negative where
 * they arrive in opposite phase, so a wave of the mover and a wave of the opponent that meet there would cancel or add: interference between the two sides). Interference makes the fields uneven where paths meet
 * (corridors, gaps between walls, points that several stones reach in step) in a way a plain distance or diffusion field does not.
 * Readings the text leaves open, with the choices made here:
 * - the tactical DAG and the Chladni contours of the text are not available to a prior; only the walk on the stone lattice is read;
 * - the coin is real (Grover), so the imaginary parts stay zero and are not stored; the walk keeps the symmetries of the board;
 * - each walk starts normalised (total probability 1), the two walks are stepped together and share the coin and the barriers;
 * - seeds are the empty neighbours of the stones, not the stones themselves (a stone is a barrier, no walker stands on it);
 * - the fields are scaled by the number of empty points (1 means the density of a uniform spread) and capped at `CAP`, then divided by it;
 * - the layer is a tie-breaker: its fitted weights are expected to stay near zero.
 * The features are colour-invariant (mover against opponent) and map point to point under the board symmetries.
 */
const STEPS = 5;
const CAP = 3;

export const L28 = Object.freeze({
  id: 'L28',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['mover walk probability', 'opponent walk probability', 'walk probability, mover minus opponent', 'amplitude overlap of the two walks (interference)'];
    const width = names.length;
    // Note: coin directions follow the neighbour table of createTopology: 0 up, 1 left, 2 right, 3 down; 3 - d reverses d.
    let curA = new Float64Array(4 * n);
    let nxtA = new Float64Array(4 * n);
    let curB = new Float64Array(4 * n);
    let nxtB = new Float64Array(4 * n);
    const probA = new Float64Array(n);
    const probB = new Float64Array(n);
    const cross = new Float64Array(n);
    const list = new Int16Array(n);
    const target = new Int16Array(4 * n);

    /** Puts amplitude 1 / sqrt(seeds) on the empty neighbours of the stones of `colour`, pointing away from the stone. */
    function seed(board, colour, cur) {
      cur.fill(0);
      let seeds = 0;
      for (let s = 0; s < n; s++) {
        if (board[s] !== colour) continue;
        for (let d = 0; d < 4; d++) {
          const q = nbr[s * 4 + d];
          if (q < 0 || board[q]) continue;
          // Note: the walker leaves the stone, so its direction is the one that points away from it.
          cur[q * 4 + d] += 1;
          seeds++;
        }
      }
      if (!seeds) return;
      const amp = 1 / Math.sqrt(seeds);
      for (let i = 0; i < 4 * n; i++) cur[i] *= amp;
    }

    /** One step of the walk over the `count` empty points of `list`: Grover coin, then shift with reflection. */
    function advance(cur, nxt, count) {
      nxt.fill(0);
      for (let k = 0; k < count; k++) {
        const i = list[k] * 4;
        const half = (cur[i] + cur[i + 1] + cur[i + 2] + cur[i + 3]) * 0.5;
        nxt[target[i]] += half - cur[i];
        nxt[target[i + 1]] += half - cur[i + 1];
        nxt[target[i + 2]] += half - cur[i + 2];
        nxt[target[i + 3]] += half - cur[i + 3];
      }
    }

    function fill(board, toMove, quick, last, out, stride, offset) {
      let count = 0;
      for (let p = 0; p < n; p++) {
        if (board[p]) continue;
        list[count++] = p;
        for (let d = 0; d < 4; d++) {
          const q = nbr[p * 4 + d];
          // Note: a blocked step reflects the walker, which keeps its point and reverses its direction.
          target[p * 4 + d] = q >= 0 && !board[q] ? q * 4 + d : p * 4 + 3 - d;
        }
      }
      probA.fill(0);
      probB.fill(0);
      cross.fill(0);
      seed(board, toMove, curA);
      seed(board, 3 - toMove, curB);
      for (let t = 0; t < STEPS; t++) {
        advance(curA, nxtA, count);
        advance(curB, nxtB, count);
        let swap = curA; curA = nxtA; nxtA = swap;
        swap = curB; curB = nxtB; nxtB = swap;
        for (let k = 0; k < count; k++) {
          const p = list[k];
          const i = p * 4;
          probA[p] += curA[i] * curA[i] + curA[i + 1] * curA[i + 1] + curA[i + 2] * curA[i + 2] + curA[i + 3] * curA[i + 3];
          probB[p] += curB[i] * curB[i] + curB[i + 1] * curB[i + 1] + curB[i + 2] * curB[i + 2] + curB[i + 3] * curB[i + 3];
          cross[p] += curA[i] * curB[i] + curA[i + 1] * curB[i + 1] + curA[i + 2] * curB[i + 2] + curA[i + 3] * curB[i + 3];
        }
      }
      const scale = count / (STEPS * CAP);
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        const a = board[p] ? 0 : Math.min(1, probA[p] * scale);
        const b = board[p] ? 0 : Math.min(1, probB[p] * scale);
        out[f] = a;
        out[f + 1] = b;
        out[f + 2] = a - b;
        out[f + 3] = board[p] ? 0 : Math.max(-1, Math.min(1, cross[p] * scale));
      }
    }

    return { width, names, fill };
  },
});
