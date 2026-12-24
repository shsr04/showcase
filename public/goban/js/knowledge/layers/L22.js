/**
 * Layer L22, active inference probes (approach #22 of the road to 95; kind: move prior).
 * The text values a probe m by the expected free energy G(m) = -E[score | m] - zeta E[KL(Q(s | o_m) || Q(s))]: a move is a probe
 * when it mostly buys information about the ownership that is still undecided. Evaluating the KL drop after the reply of the
 * opponent needs a search per candidate, far too dear for a prior that runs at every expanded node. This layer reads the quantity
 * that the KL drop is bounded by: the uncertainty of the beliefs around the point, which `quick.own` holds as the mean owner of
 * each point (marginal p = (own + 1) / 2).
 * Features per point, mover-relative and colour-invariant (they read only |own| and the atari state of every chain):
 * 0. local entropy: the binary entropy (bits) of the ownership marginals of the point and its on-board neighbours, over the number of terms (an edge point has fewer);
 * 1. local entropy times the free flag: 1 when no chain of either colour is in atari (a probe is only free when nothing is forced);
 * 2. uncertain neighbours: the share of the four neighbours whose marginal is within `UNSURE` of even (|own| < `UNSURE`).
 * 3. local entropy times the mover's lean at the point (own times the side, in -1..1): the pragmatic value of the probe.
 * Readings the text leaves open:
 * - the beliefs Q(s) are the marginals of the engine's own judgement, not the Ising beliefs of #13 (not in the context), and
 *   no correlations are used, so the entropy is a sum of single-point entropies;
 * - the expected KL drop is replaced by the local entropy itself, the pragmatic value (expected gain) by the lean of the point to the mover;
 *   the base prior already carries the openness of the point, and the fit sets the weights;
 * - the option decay cost (#16) is replaced by the free flag; the flag is global (any chain in atari anywhere);
 * - an off-board neighbour is no term: the entropy is the mean over the point and its on-board neighbours.
 * Cost: 81 entropies (two logarithms each), one pass over the stones for the flag and one over the empty points.
 */
const UNSURE = 0.5;
const EPS = 1e-4;

export const L22 = Object.freeze({
  id: 'L22',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['local entropy', 'local entropy while nothing is in atari', 'uncertain neighbours', 'local entropy times the lean of the point to the mover'];
    const width = names.length;
    const ent = new Float64Array(n);

    function fill(board, toMove, quick, last, out, stride, offset) {
      const { own, chainOf, chainLibs } = quick;
      const side = toMove === 1 ? 1 : -1;
      let free = 1;
      for (let p = 0; p < n; p++) {
        const a = Math.min(1 - EPS, Math.abs(own[p]));
        const q = (1 + a) / 2;
        ent[p] = -(q * Math.log2(q) + (1 - q) * Math.log2(1 - q));
        if (board[p] && chainLibs[chainOf[p]] === 1) free = 0;
      }
      for (let p = 0; p < n; p++) {
        let sum = ent[p];
        let cnt = 1;
        let unsure = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0) continue;
          sum += ent[q];
          cnt++;
          if (Math.abs(own[q]) < UNSURE) unsure++;
        }
        const o = p * stride + offset;
        sum /= cnt;
        out[o] = sum;
        out[o + 1] = sum * free;
        out[o + 2] = unsure / 4;
        out[o + 3] = sum * side * own[p];
      }
    }

    return { width, names, fill };
  },
});
