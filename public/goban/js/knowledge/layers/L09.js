/**
 * Layer L09, the screened field charged by liberties (approach #9, the variation named in the plan; kind: point feature).
 * Every empty point gets two Black-positive numbers from the stones next to it: the sum of their colour over the liberties
 * of their chain (a stone with few liberties pulls less), and the plain count of their colours. The fit mixes them
 * into the owner of the point in the logit. Pilot of the point-feature interface.
 */
const PLAIN_PULL = 0.25;

export const L09 = Object.freeze({
  id: 'L09',
  kind: 'point',
  create(ctx) {
    const { n, nbr, chainOf, chainLibs } = ctx;
    const names = ['liberty charge of the neighbours', 'neighbour stones'];
    const width = names.length;

    function fill(board, toMove, out, stride, offset) {
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        out[f] = 0;
        out[f + 1] = 0;
        if (board[p]) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const sign = board[q] === 1 ? 1 : -1;
          out[f] += sign / chainLibs[chainOf[q]];
          out[f + 1] += sign * PLAIN_PULL;
        }
      }
    }

    return { width, names, fill };
  },
});
