/**
 * Layer L15, the entropy lock when ahead (approach #15 of the road to 95; kind: win-chance term).
 * The text sums the binary entropy of the Ising marginals over the board and, once the expected lead passes +4 points,
 * rewards moves that lower it. A judgement has no moves, so the layer reads the position: how settled the board is,
 * crossed with how far Black or White is ahead. A leader with a settled board is closer to winning than the lead says;
 * a leader with a loose board is closer to 0.5. The fit moves Black's win chance in the logit by the weighted features.
 * Readings the text leaves open:
 * - the marginals are the owners of the judgement (`own`: the owner of every empty point and, for a stone, its colour
 *   times 2 * life - 1), so the entropy of a point is that of (own + 1) / 2, in bits, from 0 (settled) to 1 (open);
 * - the entropy shares are sums over the stones or over the empty points divided by the 81 points of the board;
 * - the lead is `ctx.score` (points for Black, tempo term included); the +4 of the text becomes `LOCK`, and the lead
 *   is squashed by tanh with `LEAD_SCALE`;
 * - the spread of the final count is read as independent points: a point owned with chance q swings by 2 points with
 *   variance 4q(1 - q) = 1 - own^2, so the variance `V` is the sum of 1 - own^2 over the board and the z-score of the
 *   lead is lead / sqrt(V + VAR_FLOOR); this needs no logarithm;
 * - every feature is odd in the lead and built from entropies, which a colour swap leaves alone.
 * Features: the squashed lead; it times the stone entropy share; it times the empty-point entropy share; the squashed z-score;
 * it times the mean entropy per stone; the lead beyond the lock
 * threshold times the board calm (one minus the board entropy share).
 */
const LEAD_SCALE = 8;
const LOCK = 4;
const LOCK_SCALE = 10;
const LOCK_CAP = 40;
const VAR_FLOOR = 4;
const Z_SCALE = 2;
const LN2 = Math.LN2;

export const L15 = Object.freeze({
  id: 'L15',
  kind: 'term',
  create(ctx) {
    const { n, own } = ctx;
    const names = [
      'lead, squashed',
      'lead, squashed, times stone entropy share',
      'lead, squashed, times empty-point entropy share',
      'lead, squashed, times mean entropy per stone',
      'z-score of the lead, squashed',
      'lead beyond the lock, times board calm',
    ];
    const width = names.length;

    function entropy(q) {
      if (q <= 1e-9 || q >= 1 - 1e-9) return 0;
      return -(q * Math.log(q) + (1 - q) * Math.log(1 - q)) / LN2;
    }

    function fill(board, toMove, out, offset) {
      let hStone = 0;
      let hFree = 0;
      let stones = 0;
      let variance = 0;
      for (let p = 0; p < n; p++) {
        const o = own[p];
        const h = entropy((o + 1) / 2);
        variance += 1 - o * o;
        if (board[p]) {
          hStone += h;
          stones++;
        } else hFree += h;
      }
      const lead = ctx.score;
      const t = Math.tanh(lead / LEAD_SCALE);
      const share = (hStone + hFree) / n;
      const beyond = Math.min(LOCK_CAP, Math.max(0, Math.abs(lead) - LOCK));
      out[offset] = t;
      out[offset + 1] = (t * hStone) / n;
      out[offset + 2] = (t * hFree) / n;
      out[offset + 3] = Math.tanh(lead / Math.sqrt(variance + VAR_FLOOR) / Z_SCALE);
      out[offset + 4] = stones ? (t * hStone) / stones : 0;
      out[offset + 5] = ((lead < 0 ? -beyond : beyond) / LOCK_SCALE) * (1 - share);
    }

    return { width, names, fill };
  },
});
