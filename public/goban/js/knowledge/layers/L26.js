/**
 * Layer L26, the sandpile avalanche of liberty shortage (approach #26 of the road to 95, self-organized criticality; kind: move prior).
 * The text sums several stress fields into a pile and drops a test grain at the candidate move. This layer takes the concrete reading
 * the campaign gave: an Abelian sandpile on the graph of chains. Every chain holds `max(0, 4 - liberties)` grains (liberty shortage as
 * stress); two chains are neighbours when their stones touch (either colour). A chain topples when it holds at least `THRESHOLD`
 * grains: it loses `THRESHOLD` grains and gives one to every neighbouring chain. The position is first relaxed (its own avalanche,
 * not counted); then, for every empty point, a stone of the mover there adds one grain to each opponent chain next to it (the stone
 * takes a liberty from it, "inside enemy formations") and the avalanche that follows is measured. Features per point, mover-relative
 * and colour-invariant; the chains next to the point are left out of every count, so only what the cascade reaches counts:
 * 0. the cascade size (topples beyond the first round's own, over `TOPPLE_CAP`);
 * 1. how many chains of the opponent topple (over `CHAIN_SCALE`);
 * 2. how many chains of the mover topple (over `CHAIN_SCALE`);
 * 3. the cascade size as a share of the largest cascade that any point of the board starts (the position-level maximum enters as the scale);
 * 4. the rounds of the cascade beyond the first (over `TOPPLE_CAP`).
 * Readings the text leaves open:
 * - the pile of the text (susceptibility #13, strain #21, contagion #25) is reduced to the liberty shortage, as the campaign brief says;
 * - the threshold is 4 as in the text; 3 (tried first) fired at every chain with two liberties and was fitted with a negative weight
 *   (prior regret 0.0915 -> 0.0925), 4 only lets a chain topple that is in atari after the grain, so a cascade is a chain of ataris;
 * - the first reading gave the grain to every chain next to the point, of either colour; it was worse (prior regret 0.0934). Counting
 *   only the chains the cascade reaches, and giving the grain to the opponent's chains only, helped a little, but only the threshold of 4 made it neutral;
 * - toppling is synchronous (all unstable chains topple together in one round), so that a stop at the cap does not depend on an order
 *   and the features keep the board symmetry exactly; one chain topples at most once a round;
 * - the number of topples is capped (`TOPPLE_CAP`, checked after each round), which also bounds the rounds, because a round topples at
 *   least one chain; the degree of a chain is not the threshold, so grains are not conserved and the cap is what ends a cycle;
 * - the legality of the move and captures are not read.
 * Cost: one relaxation of the chain graph plus one run for each empty point next to an opponent chain that the grain tips over; no allocation in `fill`.
 */
const THRESHOLD = 4;
const MAX_GRAINS = 4;
const TOPPLE_CAP = 12;
const CHAIN_SCALE = 4;
const STAMP_LIMIT = 2000000000;

export const L26 = Object.freeze({
  id: 'L26',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['avalanche size', 'opponent chains toppled', 'own chains toppled', 'avalanche share of the largest', 'avalanche rounds beyond the first'];
    const width = names.length;
    const base = new Int16Array(n);
    const z = new Int16Array(n);
    const deg = new Int16Array(n + 1);
    const start = new Int16Array(n + 1);
    const fillAt = new Int16Array(n);
    const adj = new Int16Array(4 * n);
    const edgeA = new Int16Array(4 * n);
    const edgeB = new Int16Array(4 * n);
    const linked = new Uint8Array(n * n);
    const cur = new Int16Array(n);
    const nxt = new Int16Array(n);
    const cand = new Int16Array(8 * n);
    const seen = new Int32Array(n);
    const hit = new Int32Array(n);
    const around = new Int16Array(4);
    const size = new Int8Array(n);
    const foes = new Int8Array(n);
    const owns = new Int8Array(n);
    const deep = new Int8Array(n);
    let gen = 0;
    let runs = 0;
    let edges = 0;
    let chains = 0;
    let me = 0;
    let topFoes = 0;
    let topOwns = 0;
    let rounds = 0;

    /** Relaxes the pile from the `cnt` chains in `cur` (synchronous rounds); returns the topples, capped. */
    function relax(cnt, chainColor) {
      let topples = 0;
      rounds = 0;
      while (cnt > 0 && topples < TOPPLE_CAP) {
        let m = 0;
        rounds++;
        for (let i = 0; i < cnt; i++) {
          const c = cur[i];
          z[c] -= THRESHOLD;
          topples++;
          if (hit[c] !== runs) {
            hit[c] = runs;
            if (chainColor[c] === me) topOwns++; else topFoes++;
          }
          cand[m++] = c;
          for (let k = start[c]; k < start[c + 1]; k++) { z[adj[k]]++; cand[m++] = adj[k]; }
        }
        gen++;
        cnt = 0;
        for (let i = 0; i < m; i++) {
          const c = cand[i];
          if (seen[c] === gen || z[c] < THRESHOLD) continue;
          seen[c] = gen;
          nxt[cnt++] = c;
        }
        for (let i = 0; i < cnt; i++) cur[i] = nxt[i];
      }
      return topples > TOPPLE_CAP ? TOPPLE_CAP : topples;
    }

    function fill(board, toMove, quick, last, out, stride, offset) {
      const { chainOf, chainLibs, chainColor } = quick;
      for (let p = 0; p < n; p++) for (let j = 0; j < width; j++) out[p * stride + offset + j] = 0;
      if (gen > STAMP_LIMIT || runs > STAMP_LIMIT) { gen = 0; runs = 0; seen.fill(0); hit.fill(0); }
      me = toMove;
      chains = 0;
      for (let p = 0; p < n; p++) if (board[p] && chainOf[p] >= chains) chains = chainOf[p] + 1;
      if (!chains) return;
      // Note: the graph of chains: one edge for every touching pair, found once through the linked matrix and cleared again below.
      edges = 0;
      for (let c = 0; c < chains; c++) deg[c] = 0;
      for (let p = 0; p < n; p++) {
        if (!board[p]) continue;
        const c = chainOf[p];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const d = chainOf[q];
          if (d === c || linked[c * n + d]) continue;
          linked[c * n + d] = 1;
          linked[d * n + c] = 1;
          edgeA[edges] = c;
          edgeB[edges++] = d;
          deg[c]++;
          deg[d]++;
        }
      }
      start[0] = 0;
      for (let c = 0; c < chains; c++) { start[c + 1] = start[c] + deg[c]; fillAt[c] = start[c]; }
      for (let e = 0; e < edges; e++) {
        const c = edgeA[e];
        const d = edgeB[e];
        adj[fillAt[c]++] = d;
        adj[fillAt[d]++] = c;
        linked[c * n + d] = 0;
        linked[d * n + c] = 0;
      }
      let ready = 0;
      for (let c = 0; c < chains; c++) {
        const g = MAX_GRAINS - chainLibs[c];
        z[c] = g > 0 ? g : 0;
        if (z[c] >= THRESHOLD) cur[ready++] = c;
      }
      runs++;
      topFoes = 0;
      topOwns = 0;
      relax(ready, chainColor);
      for (let c = 0; c < chains; c++) base[c] = z[c];
      let largest = 0;
      for (let p = 0; p < n; p++) {
        size[p] = 0;
        if (board[p]) continue;
        let m = 0;
        let ready2 = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const c = chainOf[q];
          if (chainColor[c] === toMove) continue;
          let dup = false;
          for (let j = 0; j < m; j++) if (around[j] === c) dup = true;
          if (!dup) around[m++] = c;
        }
        // Note: a grain that tips no neighbour over the threshold starts no avalanche, so the run is skipped.
        for (let j = 0; j < m; j++) if (base[around[j]] + 1 >= THRESHOLD) ready2 = 1;
        if (!ready2) continue;
        for (let c = 0; c < chains; c++) z[c] = base[c];
        ready2 = 0;
        for (let j = 0; j < m; j++) {
          const c = around[j];
          z[c]++;
          if (z[c] >= THRESHOLD) cur[ready2++] = c;
        }
        runs++;
        topFoes = 0;
        topOwns = 0;
        // Note: the chains next to the point are marked as seen, so only the chains that the cascade reaches are counted by colour.
        for (let j = 0; j < m; j++) hit[around[j]] = runs;
        const t = relax(ready2, chainColor) - ready2;
        size[p] = t > 0 ? t : 0;
        foes[p] = topFoes;
        owns[p] = topOwns;
        deep[p] = rounds > 1 ? rounds - 1 : 0;
        if (t > largest) largest = t;
      }
      if (!largest) return;
      for (let p = 0; p < n; p++) {
        if (!size[p]) continue;
        const o = p * stride + offset;
        out[o] = size[p] / TOPPLE_CAP;
        out[o + 1] = foes[p] / CHAIN_SCALE;
        out[o + 2] = owns[p] / CHAIN_SCALE;
        out[o + 3] = size[p] / largest;
        out[o + 4] = deep[p] / TOPPLE_CAP;
      }
    }

    return { width, names, fill };
  },
});
