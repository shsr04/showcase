/**
 * Layer L13, an Ising model of the board solved by damped loopy belief propagation (approach #13; kind: point feature).
 *
 * Reading chosen for 9x9 and the Japanese referee:
 * 1. Spins live on the 81 points. A stone is a fixed field `STONE_FIELD * colour * (2 life - 1)` taken from the life of its chain.
 *    An empty point is a free spin; only stones, couplings and the tempo field of item 4 move it.
 * 2. Every edge couples its two ends with `COUPLING` (the product of inverse temperature and J). An edge between two empty
 *    points whose neighbouring stones are live and of opposite colours (one end touches a live Black stone, the other a live White
 *    stone) is a frontier; its coupling is cut to `FRONTIER_COUPLING`.
 * 3. `ROUNDS` synchronous rounds of sum-product messages `u(i to j) = atanh(tanh J * tanh(h_i + sum of u(k to i), k != j))`, blended
 *    with the previous round by `DAMPING`. The messages out of stones never change and are computed once per call. This is loopy BP
 *    with pairwise messages and a coupling, not the plain average of the screened walk.
 * 4. Empty points feel a small uniform field `TEMPO_FIELD` towards the side to move (the sente advantage; found in the labels as a
 *    lean of contested points towards the mover).
 * 5. Features per point, Black-positive: the magnetisation `m = tanh(local field)` after the rounds; `m (1 - m^2)`, the
 *    magnetisation weighted by its own uncertainty; the mover's sign times the susceptibility `1 - m^2` (the response to the tempo
 *    field); and `m` minus the owner of the screened walk (where loopy BP and mean field disagree). The plain uncertainty `1 - m^2`
 *    is even under a colour swap, so gate 0 would refuse it; the signed forms are odd. Stones carry the magnetisation of their
 *    fixed field and 0 in the last feature.
 * The terms of the plan not available as inputs here (potential #9, eye health #12, ambient temperature #8, conductances #5)
 * are left out: the coupling is a constant.
 */
const STONE_FIELD = 2.5;
const COUPLING = 0.3;
const FRONTIER_COUPLING = 0.15;
const LIVE_MIN = 0.5;
const ROUNDS = 8;
const DAMPING = 0.4;
const TEMPO_FIELD = 0.05;

export const L13 = Object.freeze({
  id: 'L13',
  kind: 'point',
  create(ctx) {
    const { n, nbr, chainOf, life, own } = ctx;
    const names = ['Ising magnetisation', 'magnetisation times uncertainty', 'mover times susceptibility', 'magnetisation minus walk owner'];
    const width = names.length;
    const TJ = Math.tanh(COUPLING);
    const TJ_CUT = Math.tanh(FRONTIER_COUPLING);
    // Note: rev[i * 4 + k] is the slot where the neighbour of slot k holds the message it sends back to i.
    const rev = new Int16Array(n * 4).fill(-1);
    for (let p = 0; p < n; p++) {
      for (let k = 0; k < 4; k++) {
        const q = nbr[p * 4 + k];
        if (q < 0) continue;
        for (let j = 0; j < 4; j++) if (nbr[q * 4 + j] === p) rev[p * 4 + k] = q * 4 + j;
      }
    }
    let cur = new Float64Array(n * 4);
    let nxt = new Float64Array(n * 4);
    const tj = new Float64Array(n * 4);
    const field = new Float64Array(n);
    const touch = new Uint8Array(n);

    function fill(board, toMove, out, stride, offset) {
      const mover = toMove === 1 ? 1 : -1;
      // Note: touch holds bit 1 for a live Black neighbour and bit 2 for a live White neighbour.
      for (let p = 0; p < n; p++) {
        field[p] = board[p] ? 0 : TEMPO_FIELD * mover;
        touch[p] = 0;
        if (board[p]) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          if (life[chainOf[q]] > LIVE_MIN) touch[p] |= board[q];
        }
      }
      // Note: a stone sends a fixed message; an empty point starts at zero.
      for (let p = 0; p < n; p++) {
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          cur[k] = 0;
          nxt[k] = 0;
          tj[k] = TJ;
          if (q < 0 || board[p]) continue;
          if (!board[q]) {
            if ((touch[p] & 1 && touch[q] & 2) || (touch[p] & 2 && touch[q] & 1)) tj[k] = TJ_CUT;
          } else {
            const h = (board[q] === 1 ? 1 : -1) * STONE_FIELD * (2 * life[chainOf[q]] - 1);
            field[p] += Math.atanh(TJ * Math.tanh(h));
          }
        }
      }
      for (let r = 0; r < ROUNDS; r++) {
        for (let p = 0; p < n; p++) {
          if (board[p]) continue;
          let t = field[p];
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && !board[q]) t += cur[rev[k]];
          }
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || board[q]) continue;
            const fresh = Math.atanh(tj[k] * Math.tanh(t - cur[rev[k]]));
            nxt[k] = DAMPING * cur[k] + (1 - DAMPING) * fresh;
          }
        }
        const swap = cur;
        cur = nxt;
        nxt = swap;
      }
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        let m;
        if (board[p]) m = Math.tanh((board[p] === 1 ? 1 : -1) * STONE_FIELD * (2 * life[chainOf[p]] - 1));
        else {
          let t = field[p];
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && !board[q]) t += cur[rev[k]];
          }
          m = Math.tanh(t);
        }
        out[f] = m;
        out[f + 1] = m * (1 - m * m);
        out[f + 2] = mover * (1 - m * m);
        out[f + 3] = board[p] ? 0 : m - own[p];
      }
    }

    return { width, names, fill };
  },
});
