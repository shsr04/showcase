/**
 * Layer L27, the claim consistency of the groups (approach #27 of the road to 95, the sheaf reading of two groups
 * that count on the same liberty or eye point). Every group claims the empty points next to it as liberties and
 * the small empty regions it borders as eyes. One parallel round of a cellular automaton marks each empty point
 * with the colours of its neighbours (1 black, 2 white, 3 both); a point of mark 3 is contested. A claim system
 * is consistent when each group keeps two eyes, or enough liberties, after the contested points go to the foe
 * (a local section that does not glue). No proof and no search.
 * Groups that are safe (life from `SAFE` up) have all features 0.
 * Features (19): share of the liberties lost to a contest; liberties kept; eyes lost to a contest (0, 1, 2); two
 * clean eyes; two claimed eyes of which fewer are kept; liberties claimed also by another friendly group (over
 * capacity); eyes claimed also by another friendly group; no section that glues (fewer than two clean eyes and fewer
 * than `LIB_ENOUGH` liberties kept); liberties kept after a second round (the points next to a point that the foe
 * takes are contested in their turn) and the flag that none is left; one clean eye with thin liberties; the margin
 * of kept liberties and of clean eyes against the weakest foe that shares a contested point with the group (fewest
 * kept liberties, then fewest clean eyes); the flag that the group is behind in both; the flag of contact with a
 * foe; the margin of kept liberties against the contesting foe with the most; the flag that a contesting foe is
 * safe; liberties kept after three rounds and the flag that none is left.
 * Readings the text leaves open, since the layer context has neither the stalks of #4, #7, #8 nor the ledger of #16:
 * - a liberty is lost to the foe when a foe chain next to it has at least two liberties (a foe chain in atari
 *   cannot take the point, the group captures there), and every other contested point stays with the group;
 * - an eye is an empty region of at most `PURE_MAX` points that borders one colour only; a single point whose
 *   diagonals hold foe stones (two in the middle, one at the edge or corner) is a false eye and counts as lost;
 * - a region that borders both colours is a claimed eye of a group when the group touches more of its points than
 *   the foe does, the region has at most `MIXED_MAX` points, and it is lost to the contest at once;
 * - capacity is 1: a liberty or an eye next to two groups of one colour is over capacity for both;
 * - the ko budget of the text does not exist on this level, and the claims have no weights (#5 would give them).
 * The features are pure functions of the position, take no colour label and ignore who is to move, so they are
 * colour and board symmetric.
 */
const PURE_MAX = 12;
const MIXED_MAX = 6;
const LIB_ENOUGH = 3;
const KEPT_CAP = 4;
const SHARE_CAP = 6;
const SAFE = 0.9;
const MARGIN_SCALE = 3;
const NO_FOE = 255;
const NO_LEAD = -255;
const ROUNDS = 3;
const EYE_CAP = 2;

export const L27 = Object.freeze({
  id: 'L27',
  create(ctx) {
    const { size, n, nbr, chainOf, chainLibs, chainColor, group, groupLibs, life, empties } = ctx;
    const names = ['liberties lost to contest', 'liberties kept', 'eyes lost to contest', 'two clean eyes', 'claims two eyes, keeps fewer', 'liberties shared with friends', 'eyes shared with friends', 'no section glues', 'liberties kept after two rounds', 'no liberty left after two rounds', 'one eye, thin liberties', 'liberty margin against the weakest contesting foe', 'eye margin against that foe', 'behind in liberties and eyes', 'in contact with a foe', 'liberty margin against the strongest contesting foe', 'a contesting foe is safe', 'liberties kept after three rounds', 'no liberty left after three rounds'];
    const width = names.length;
    // Note: the four diagonal neighbours of every point (-1 off the board), flat.
    const diag = Int16Array.from({ length: 4 * n }, (_, i) => {
      const p = Math.floor(i / 4);
      const k = i % 4;
      const x = (p % size) + (k & 1 ? 1 : -1);
      const y = Math.floor(p / size) + (k & 2 ? 1 : -1);
      return x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
    });
    // Note: the cellular-automaton round: colours next to each point, and the colours that can still take it.
    const mark = new Uint8Array(n);
    const takes = new Uint8Array(n);
    const around = new Int16Array(4);
    const lost = new Int16Array(n);
    const lost2 = new Int16Array(n);
    const lost3 = new Int16Array(n);
    const reach = [null, new Uint8Array(n), new Uint8Array(n)];
    const wave = new Int16Array(n);
    const foeKept = new Int16Array(n);
    const foePure = new Int16Array(n);
    const foeMax = new Int16Array(n);
    const foeSafe = new Uint8Array(n);
    const top = new Float64Array(n);
    const shared = new Int16Array(n);
    const pure = new Int16Array(n);
    const mixed = new Int16Array(n);
    const sharedEye = new Int16Array(n);
    const region = new Int16Array(n);
    const queue = new Int16Array(n);
    const seen = new Int16Array(n);
    const members = new Int16Array(n);

    /** Colour mask of the stones next to point `p` and the mask of the colours with a neighbouring chain of two liberties or more. */
    function round(board, p) {
      let m = 0;
      let t = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || !board[q]) continue;
        m |= board[q];
        if (chainLibs[chainOf[q]] >= 2) t |= board[q];
      }
      mark[p] = m;
      takes[p] = t;
    }

    /** Group ids next to point `p`, each once, in `around`; the count. */
    function groupsAt(board, p) {
      let count = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || !board[q]) continue;
        const g = group[chainOf[q]];
        let dup = false;
        for (let j = 0; j < count; j++) if (around[j] === g) dup = true;
        if (!dup) around[count++] = g;
      }
      return count;
    }

    /** A single empty point of colour `color` whose diagonals give the foe a grip. */
    function falseEye(board, p, color) {
      let off = 0;
      let foe = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = diag[k];
        if (q < 0) off++;
        else if (board[q] === 3 - color) foe++;
      }
      return foe >= (off ? 1 : 2);
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      const free = ctx.free;
      if (!free) return;
      lost.fill(0, 0, chains);
      lost2.fill(0, 0, chains);
      lost3.fill(0, 0, chains);
      foeKept.fill(NO_FOE, 0, chains);
      foePure.fill(0, 0, chains);
      foeMax.fill(NO_LEAD, 0, chains);
      foeSafe.fill(0, 0, chains);
      top.fill(0, 0, chains);
      for (let c = 0; c < chains; c++) if (life[c] > top[group[c]]) top[group[c]] = life[c];
      shared.fill(0, 0, chains);
      pure.fill(0, 0, chains);
      mixed.fill(0, 0, chains);
      sharedEye.fill(0, 0, chains);
      for (let i = 0; i < free; i++) round(board, empties[i]);
      // Note: further rounds, the steps through empty points from the points a colour takes, up to ROUNDS.
      for (let color = 1; color <= 2; color++) {
        const r = reach[color];
        let end = 0;
        r.fill(0);
        for (let i = 0; i < free; i++) {
          const p = empties[i];
          if (mark[p] === 3 && (takes[p] & color)) { r[p] = 1; wave[end++] = p; }
        }
        for (let h = 0; h < end; h++) {
          const p = wave[h];
          if (r[p] >= ROUNDS) continue;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && !board[q] && !r[q]) { r[q] = r[p] + 1; wave[end++] = q; }
          }
        }
      }
      // Note: the claims of liberties; a contested point is lost when the foe can take it.
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        const count = groupsAt(board, p);
        for (let a = 0; a < count; a++) {
          const g = around[a];
          const color = chainColor[g];
          if (mark[p] === 3 && (takes[p] & (3 - color))) lost[g]++;
          else if (reach[3 - color][p] === 2) lost2[g]++;
          else if (reach[3 - color][p] === 3) lost3[g]++;
          let friends = 0;
          for (let b = 0; b < count; b++) if (chainColor[around[b]] === color) friends++;
          if (friends > 1) shared[g]++;
        }
      }
      // Note: the claims of eyes; every empty region is flooded once, and seen[g] holds the region that listed group g.
      region.fill(-1);
      seen.fill(-1);
      for (let i = 0; i < free; i++) {
        const p0 = empties[i];
        if (region[p0] >= 0) continue;
        let end = 1;
        let listed = 0;
        let cnt1 = 0;
        let cnt2 = 0;
        queue[0] = p0;
        region[p0] = p0;
        for (let h = 0; h < end; h++) {
          const p = queue[h];
          if (mark[p] & 1) cnt1++;
          if (mark[p] & 2) cnt2++;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && !board[q] && region[q] < 0) { region[q] = p0; queue[end++] = q; }
          }
          const count = groupsAt(board, p);
          for (let a = 0; a < count; a++) {
            if (seen[around[a]] === p0) continue;
            seen[around[a]] = p0;
            members[listed++] = around[a];
          }
        }
        const falsePoint = end === 1 && mark[p0] && mark[p0] !== 3 && falseEye(board, p0, mark[p0]);
        for (let a = 0; a < listed; a++) {
          const g = members[a];
          const color = chainColor[g];
          const mine = color === 1 ? cnt1 : cnt2;
          const foe = color === 1 ? cnt2 : cnt1;
          if (!foe) {
            if (end > PURE_MAX) continue;
            if (falsePoint) { mixed[g]++; continue; }
            pure[g]++;
            if (listed > 1) sharedEye[g]++;
          } else if (mine > foe && end <= MIXED_MAX) mixed[g]++;
        }
      }
      // Note: the weakest contesting foe of a group has the fewest liberties kept, then the fewest eyes, so the order of the points does not matter.
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        if (mark[p] !== 3) continue;
        const count = groupsAt(board, p);
        for (let a = 0; a < count; a++) {
          const g = around[a];
          for (let b = 0; b < count; b++) {
            const h = around[b];
            if (chainColor[h] === chainColor[g]) continue;
            const kept = groupLibs[h] - lost[h];
            if (kept > foeMax[g]) foeMax[g] = kept;
            if (top[h] >= SAFE) foeSafe[g] = 1;
            if (kept < foeKept[g] || (kept === foeKept[g] && pure[h] < foePure[g])) { foeKept[g] = kept; foePure[g] = pure[h]; }
          }
        }
      }
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        if (top[g] >= SAFE) continue;
        const f = c * stride + offset;
        const libs = groupLibs[g];
        const kept = libs - lost[g];
        const clean = pure[g] >= 2;
        out[f] = libs ? lost[g] / libs : 0;
        out[f + 1] = Math.min(KEPT_CAP, kept) / KEPT_CAP;
        out[f + 2] = Math.min(EYE_CAP, mixed[g]) / EYE_CAP;
        out[f + 3] = clean ? 1 : 0;
        out[f + 4] = !clean && pure[g] + mixed[g] >= 2 ? 1 : 0;
        out[f + 5] = Math.min(SHARE_CAP, shared[g]) / SHARE_CAP;
        out[f + 6] = Math.min(EYE_CAP, sharedEye[g]) / EYE_CAP;
        out[f + 7] = !clean && kept < LIB_ENOUGH ? 1 : 0;
        const kept2 = kept - lost2[g];
        const kept3 = kept2 - lost3[g];
        out[f + 8] = Math.max(0, Math.min(KEPT_CAP, kept2)) / KEPT_CAP;
        out[f + 9] = !clean && kept2 <= 0 ? 1 : 0;
        out[f + 10] = pure[g] === 1 && kept < LIB_ENOUGH ? 1 : 0;
        out[f + 17] = Math.max(0, Math.min(KEPT_CAP, kept3)) / KEPT_CAP;
        out[f + 18] = !clean && kept3 <= 0 ? 1 : 0;
        if (foeKept[g] === NO_FOE) continue;
        const lead = kept - foeKept[g];
        const edge = pure[g] - foePure[g];
        out[f + 11] = Math.max(-1, Math.min(1, lead / MARGIN_SCALE));
        out[f + 12] = Math.max(-1, Math.min(1, edge / EYE_CAP));
        out[f + 13] = lead < 0 && edge <= 0 ? 1 : 0;
        out[f + 14] = 1;
        out[f + 15] = Math.max(-1, Math.min(1, (kept - foeMax[g]) / MARGIN_SCALE));
        out[f + 16] = foeSafe[g];
      }
    }

    return { width, names, fill };
  },
});
