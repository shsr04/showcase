/**
 * Layer L19, Lanchester attrition (approach #19 of the road to 95, chain-feature part only). For every chain and
 * each opposing group that touches it or shares a liberty with it, the fight is read as square-law attrition:
 * the force of a side (a group: chains tied by two shared liberties) is its liberties that are not shared, plus `EYE_BONUS` per eye of its group (at most two)
 * and `FRIEND_BONUS` per safe friend one move away (a group of its colour with life from `SAFE` up that shares a
 * liberty with it, at most `FRIEND_CAP`), plus `TEMPO` for the side to move. The side with the larger force wins
 * (a2 > b2); the weaker force is also the number of moves the winner needs, so 1 / (1 + weaker force) is the
 * urgency, the horizon of the fight. The text's win-chance term and risk schedule are not part of this layer.
 * Features, each the minimum over the foes of the chain so that the order of the chains does not matter:
 * the log force ratio (clipped), the square-law margin a2 - b2 (scaled, clipped), the signed urgency (negative when
 * the chain is the weaker side, positive when the foe is), and a flag that the chain is in a fight at all.
 * Readings the text leaves open:
 * - the Voronoi zones (#10) and the expected margin (#13) do not exist yet; the zone of a fight is the pair of
 *   chains that touch or share a liberty, as listed in `ctx.foeA` and `ctx.foeB`;
 * - the fire efficiency alpha is one for both sides, the liberties already stand for efficiency;
 * - a chain with life from `SAFE` up has all features 0, so the correction acts on unsettled chains only;
 * - a side is a whole group, so all chains of a group read the same fight; its life is the largest life of its chains;
 * - no search and no forced line is read, so no node cap is needed.
 * The features are pure functions of the position and use no colour labels, so they are colour and board symmetric.
 */
const SAFE = 0.9;
const EYE_BONUS = 2;
const EYE_CAP = 2;
const FRIEND_BONUS = 1;
const FRIEND_CAP = 2;
const TEMPO = 0.5;
const FORCE_EPS = 0.5;
const LOG_CLIP = 2;
const MARGIN_SCALE = 12;

export const L19 = Object.freeze({
  id: 'L19',
  create(ctx) {
    const { n, nbr, chainOf, chainColor, group, groupLibs, eyes, life, empties, foeA, foeB } = ctx;
    const shared = new Uint8Array(n * n);
    const around = new Int16Array(4);
    const friends = new Int16Array(n);
    const force = new Float64Array(n);
    const top = new Float64Array(n);
    const names = ['log force ratio, worst foe', 'square-law margin, worst foe', 'urgency, worst foe', 'in a fight'];
    const width = names.length;

    /** Counts shared liberties of every pair of chains around an empty point (`sign` 1), or clears them (`sign` 0). */
    function tally(board, count) {
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        let m = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const c = group[chainOf[q]];
          let dup = false;
          for (let j = 0; j < m; j++) if (around[j] === c) dup = true;
          if (!dup) around[m++] = c;
        }
        for (let a = 0; a < m; a++) {
          for (let b = a + 1; b < m; b++) {
            const x = around[a] * n + around[b];
            const y = around[b] * n + around[a];
            if (!count) { shared[x] = 0; shared[y] = 0; continue; }
            if (chainColor[around[a]] === chainColor[around[b]] && !shared[x]) {
              if (top[around[b]] >= SAFE) friends[around[a]]++;
              if (top[around[a]] >= SAFE) friends[around[b]]++;
            }
            if (shared[x] < 255) { shared[x]++; shared[y] = shared[x]; }
          }
        }
      }
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      friends.fill(0, 0, chains);
      top.fill(0, 0, chains);
      for (let c = 0; c < chains; c++) if (life[c] > top[group[c]]) top[group[c]] = life[c];
      tally(board, true);
      const foes = ctx.foes;
      for (let c = 0; c < chains; c++) {
        if (group[c] !== c) continue;
        const bonus = EYE_BONUS * Math.min(EYE_CAP, eyes[c]) + FRIEND_BONUS * Math.min(FRIEND_CAP, friends[c]);
        force[c] = groupLibs[c] + bonus + (chainColor[c] === toMove ? TEMPO : 0);
      }
      for (let i = 0; i < foes; i++) {
        const a = group[foeA[i]];
        const b = group[foeB[i]];
        if (a === b) continue;
        pair(a, b, out, stride, offset);
        pair(b, a, out, stride, offset);
      }
      tally(board, false);
      // Note: the fight is kept in the slot of the group's first chain; the other chains copy it, the safe ones read 0.
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        if (g === c) continue;
        const f = c * stride + offset;
        for (let j = 0; j < width; j++) out[f + j] = life[c] >= SAFE ? 0 : out[g * stride + offset + j];
      }
      for (let c = 0; c < chains; c++) if (group[c] === c && life[c] >= SAFE) out.fill(0, c * stride + offset, c * stride + offset + width);
    }

    /** The fight of group `c` against its foe group `d`; the minimum of each feature over all foes stays. */
    function pair(c, d, out, stride, offset) {
      const f = c * stride + offset;
      const s = shared[c * n + d];
      const a = Math.max(0, force[c] - s);
      const b = Math.max(0, force[d] - s);
      const ratio = Math.max(-LOG_CLIP, Math.min(LOG_CLIP, Math.log((a + FORCE_EPS) / (b + FORCE_EPS)))) / LOG_CLIP;
      const margin = Math.max(-1, Math.min(1, (a * a - b * b) / MARGIN_SCALE));
      const urgency = (a >= b ? 1 : -1) / (1 + Math.min(a, b));
      if (!out[f + 3] || ratio < out[f]) out[f] = ratio;
      if (!out[f + 3] || margin < out[f + 1]) out[f + 1] = margin;
      if (!out[f + 3] || urgency < out[f + 2]) out[f + 2] = urgency;
      out[f + 3] = 1;
    }

    return { width, names, fill };
  },
});
