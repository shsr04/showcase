/**
 * Layer L07, the analytic capturing race (approach #7 of the road to 95). For every chain it looks at the
 * opposing chains that touch it or share a liberty with it and are not yet safe, and counts the race the
 * way a player does: outer liberties on each side, shared liberties, the eye on one side only
 * (me-ari me-nashi), and the pure and the near seki. No proof and no search; the 5-step limit holds.
 * Readings the text leaves open: a chain's race is its own liberties against the foe's, the group's eyes decide
 * the eye edge, a foe is "unsafe" below `SAFE` life, and the worst foe (smallest margin) speaks for the chain,
 * so that the result does not depend on the order of the chains.
 */
const SAFE = 0.9;
// Note: with no shared liberties the side to move wins a race when it is not behind in outer liberties.
const MOVER_EDGE = 0.5;
const MARGIN_SCALE = 3;
const SEKI_SHARED = 2;
const NEAR_OUTER = 1;

export const L07 = Object.freeze({
  id: 'L07',
  create(ctx) {
    const { n, nbr, chainOf, chainLibs, chainColor, group, eyes, life, empties, foeA, foeB } = ctx;
    const shared = new Uint8Array(n * n);
    const around = new Int16Array(4);
    const names = ['race margin, worst foe', 'in a race', 'eye edge, worst foe', 'shared liberties of a foe', 'seki', 'near seki'];
    const width = names.length;

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      const foes = ctx.foes;
      // Note: only foe pairs are counted, so only they are cleared.
      for (let i = 0; i < foes; i++) { shared[foeA[i] * n + foeB[i]] = 0; shared[foeB[i] * n + foeA[i]] = 0; }
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        let count = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const c = chainOf[q];
          let dup = false;
          for (let j = 0; j < count; j++) if (around[j] === c) dup = true;
          if (!dup) around[count++] = c;
        }
        for (let a = 0; a < count; a++) {
          for (let b = a + 1; b < count; b++) {
            if (chainColor[around[a]] === chainColor[around[b]]) continue;
            const x = around[a] * n + around[b];
            if (shared[x] < 255) { shared[x]++; shared[around[b] * n + around[a]] = shared[x]; }
          }
        }
      }
      for (let i = 0; i < foes; i++) {
        pair(foeA[i], foeB[i], toMove, out, stride, offset);
        pair(foeB[i], foeA[i], toMove, out, stride, offset);
      }
    }

    /** The race of chain `c` against its foe `d`; the worst reading over all foes stays. */
    function pair(c, d, toMove, out, stride, offset) {
      if (life[d] >= SAFE) return;
      const f = c * stride + offset;
      const s = shared[c * n + d];
      const a = chainLibs[c] - s;
      const b = chainLibs[d] - s;
      const margin = Math.max(-1, Math.min(1, (a - b + (chainColor[c] === toMove ? MOVER_EDGE : -MOVER_EDGE)) / MARGIN_SCALE));
      const mine = eyes[group[c]] > 0;
      const theirs = eyes[group[d]] > 0;
      const edge = (mine ? 1 : 0) - (theirs ? 1 : 0);
      const seki = !mine && !theirs && s >= SEKI_SHARED && a <= 0 && b <= 0 ? 1 : 0;
      const near = !mine && !theirs && s >= 1 && a <= NEAR_OUTER && b <= NEAR_OUTER && !seki ? 1 : 0;
      if (!out[f + 1] || margin < out[f]) out[f] = margin;
      out[f + 1] = 1;
      if (edge < out[f + 2]) out[f + 2] = edge;
      const share = Math.min(1, s / SEKI_SHARED);
      if (share > out[f + 3]) out[f + 3] = share;
      if (seki) out[f + 4] = 1;
      if (near) out[f + 5] = 1;
    }

    return { width, names, fill };
  },
});
