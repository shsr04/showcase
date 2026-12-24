/**
 * Layer L05, effective resistance and meta-group condensation (approach #5 of the road to 95), as chain features.
 * For each colour the unsettled board becomes a resistor network. Nodes: every chain of that colour, every empty
 * point, and every dead enemy chain (life below `DEAD_FOE`); a live enemy chain is an insulator. The chains of the
 * colour whose life is above `SAFE` (the strong friends) are merged into one grounded node. Edges: between two
 * empty points the conductance `C_OPEN`, between a chain and an adjacent point `C_LIB` (a liberty is a near
 * short), both scaled by `FOE_SCALE` where the point touches a live enemy stone. Every node leaks to the ground
 * with `LEAK`, so that a chain cut off from every strong friend gets a large finite resistance.
 * One Cholesky factor per colour (envelope storage, at most n unknowns) gives for every weak chain c its
 * effective resistance to the strong friends, the potentials of a unit current from c, the current through each
 * point (the power at a vital point), and the resistances between weak chains.
 * Cut points are the empty points whose removal separates c from every strong friend (articulation points of
 * the graph, read from the depth-first tree of the grounded node). Meta-groups are the unions of weak chains (and
 * of the grounded node) whose effective resistance is at most `MERGE_R`.
 * Features per chain (strong chains read 0): log resistance to the strong friends, cut points on the link,
 * the largest current through one empty point, the meta-group reaches the strong friends, the best
 * connection of a touching foe (1 minus its log resistance), the best life in the meta-group.
 * Readings the text leaves open: the unit conductance is kept between empty points and the liberty contact is
 * made much stronger, so that a one-point link (a one-space jump) merges at 0.75; the strong friends are one
 * equipotential node, not a per-chain pseudoinverse, so the resistance is to the nearest of them; the
 * resistance is shown on a log scale up to `R_CAP`; dead enemy stones are conducting hubs; the life used is the
 * one of the stack before the layer, which is why a weak chain is one with life at most `SAFE`.
 */
const SAFE = 0.9;
const DEAD_FOE = 0.2;
const C_OPEN = 1;
const C_LIB = 4;
const FOE_SCALE = 0.25;
const LEAK = 1e-4;
const MERGE_R = 0.75;
const R_CAP = 100;
const CUT_CAP = 3;

export const L05 = Object.freeze({
  id: 'L05',
  create(ctx) {
    const { n, nbr, chainOf, chainColor, life, foeA, foeB } = ctx;
    const logCap = Math.log(1 + R_CAP);
    const names = ['resistance to strong friend', 'cut points on the link', 'vital point current',
      'meta-group linked to strong friend', 'best connected touching foe', 'meta-group best life'];
    const width = names.length;
    // Note: unknowns are at most n (one node per point) plus the ground, which takes index 0.
    const weakChain = new Int16Array(n + 1);
    const weakIdx = new Int16Array(n + 1);
    const chainNode = new Int16Array(n + 1);
    const nodeOf = new Int16Array(n);
    const touch = new Uint8Array(n);
    const isPoint = new Uint8Array(n + 2);
    const maxEdges = 2 * n + 4;
    const eu = new Int16Array(maxEdges);
    const ev = new Int16Array(maxEdges);
    const ec = new Float64Array(maxEdges);
    const A = new Float64Array(n * n);
    const first = new Int16Array(n + 1);
    const yv = new Float64Array(n + 1);
    const pot = new Float64Array(n + 2);
    const thr = new Float64Array(n + 2);
    const gii = new Float64Array(n + 1);
    const table = new Float64Array(n * n);
    const start = new Int16Array(n + 4);
    const adj = new Int16Array(2 * maxEdges + 4);
    const disc = new Int16Array(n + 2);
    const low = new Int16Array(n + 2);
    const parent = new Int16Array(n + 2);
    const ptr = new Int16Array(n + 2);
    const stack = new Int16Array(n + 2);
    const uf = new Int16Array(n + 2);
    const bestLife = new Float64Array(n + 2);

    function find(a) {
      while (uf[a] !== a) { uf[a] = uf[uf[a]]; a = uf[a]; }
      return a;
    }

    function join(a, b) {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return;
      // Note: the smaller index stays the root, so that the result does not depend on the order of the joins.
      if (ra < rb) uf[rb] = ra; else uf[ra] = rb;
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      network(board, 1, chains, out, stride, offset);
      network(board, 2, chains, out, stride, offset);
      // Note: a touching foe that is well connected to its own strong friends threatens the chain most.
      for (let i = 0, foes = ctx.foes; i < foes; i++) {
        const a = foeA[i] * stride + offset;
        const b = foeB[i] * stride + offset;
        const ta = 1 - out[b];
        const tb = 1 - out[a];
        if (ta > out[a + 4]) out[a + 4] = ta;
        if (tb > out[b + 4]) out[b + 4] = tb;
      }
    }

    /** The network of colour `side`: factor once, then one solve per weak chain. */
    function network(board, side, chains, out, stride, offset) {
      let m = 0;
      for (let c = 0; c < chains; c++) {
        weakIdx[c] = -1;
        chainNode[c] = -1;
        if (chainColor[c] === side && life[c] <= SAFE) { weakIdx[c] = m; weakChain[m++] = c; }
      }
      if (!m) return;
      let N = 0;
      for (let p = 0; p < n; p++) {
        if (!board[p]) { nodeOf[p] = ++N; isPoint[N] = 1; continue; }
        const c = chainOf[p];
        // Note: role 0 is the ground, 1 a node, 2 an insulator.
        const role = chainColor[c] === side ? (weakIdx[c] < 0 ? 0 : 1) : life[c] < DEAD_FOE ? 1 : 2;
        if (role === 1) {
          if (chainNode[c] < 0) { chainNode[c] = ++N; isPoint[N] = 0; }
          nodeOf[p] = chainNode[c];
        } else nodeOf[p] = role === 0 ? 0 : -1;
      }
      for (let p = 0; p < n; p++) {
        touch[p] = 0;
        if (board[p]) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0 && board[nbr[k]] && nodeOf[nbr[k]] < 0) touch[p] = 1;
      }
      let E = 0;
      for (let p = 0; p < n; p++) {
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q <= p) continue;
          const a = nodeOf[p];
          const b = nodeOf[q];
          if (a < 0 || b < 0 || a === b) continue;
          let w;
          if (!board[p] && !board[q]) w = C_OPEN * (touch[p] || touch[q] ? FOE_SCALE : 1);
          else if (!board[p]) w = C_LIB * (touch[p] ? FOE_SCALE : 1);
          else if (!board[q]) w = C_LIB * (touch[q] ? FOE_SCALE : 1);
          else w = C_LIB;
          eu[E] = a; ev[E] = b; ec[E++] = w;
        }
      }
      // Note: the matrix holds the nodes 1..N as rows 0..N-1; the ground is eliminated.
      A.fill(0, 0, N * N);
      for (let i = 0; i < N; i++) { first[i] = i; A[i * N + i] = LEAK; }
      for (let e = 0; e < E; e++) {
        const a = eu[e];
        const b = ev[e];
        const w = ec[e];
        if (a > 0) A[(a - 1) * N + a - 1] += w;
        if (b > 0) A[(b - 1) * N + b - 1] += w;
        if (a > 0 && b > 0) {
          const lo = a < b ? a - 1 : b - 1;
          const hi = a < b ? b - 1 : a - 1;
          if (lo < first[hi]) first[hi] = lo;
          A[hi * N + lo] -= w;
        }
      }
      // Note: Cholesky in envelope storage; the leak makes the matrix positive definite.
      for (let i = 0; i < N; i++) {
        for (let j = first[i]; j <= i; j++) {
          let s = A[i * N + j];
          for (let k = first[i] > first[j] ? first[i] : first[j]; k < j; k++) s -= A[i * N + k] * A[j * N + k];
          A[i * N + j] = i === j ? Math.sqrt(s) : s / A[j * N + j];
        }
      }
      cuts(N, E);
      for (let i = 0; i < m; i++) {
        const c = weakChain[i];
        const k = chainNode[c] - 1;
        solve(N, k);
        gii[i] = pot[k + 1];
        for (let j = 0; j < m; j++) table[i * m + j] = pot[chainNode[weakChain[j]]];
        thr.fill(0, 0, N + 1);
        for (let e = 0; e < E; e++) {
          const d = ec[e] * Math.abs(pot[eu[e]] - pot[ev[e]]);
          thr[eu[e]] += d;
          thr[ev[e]] += d;
        }
        let vital = 0;
        for (let v = 1; v <= N; v++) if (isPoint[v] && thr[v] > vital) vital = thr[v];
        vital = Math.min(1, vital / 2);
        const f = c * stride + offset;
        const node = chainNode[c];
        out[f] = Math.min(1, Math.log(1 + gii[i]) / logCap);
        if (disc[node] > 0) {
          let cut = 0;
          for (let w = node; parent[w] > 0; w = parent[w]) if (low[w] >= disc[parent[w]] && isPoint[parent[w]]) cut++;
          out[f + 1] = Math.min(cut, CUT_CAP) / CUT_CAP;
          out[f + 2] = vital;
        }
      }
      for (let i = 0; i <= m; i++) uf[i] = i;
      for (let i = 0; i < m; i++) {
        if (gii[i] <= MERGE_R) join(i, m);
        for (let j = i + 1; j < m; j++) if (gii[i] + gii[j] - 2 * table[i * m + j] <= MERGE_R) join(i, j);
      }
      for (let i = 0; i <= m; i++) bestLife[i] = 0;
      for (let i = 0; i < m; i++) {
        const r = find(i);
        if (life[weakChain[i]] > bestLife[r]) bestLife[r] = life[weakChain[i]];
      }
      const root = find(m);
      for (let i = 0; i < m; i++) {
        const f = weakChain[i] * stride + offset;
        const r = find(i);
        out[f + 3] = r === root ? 1 : 0;
        out[f + 5] = bestLife[r];
      }
    }

    /** Potentials `pot[1..N]` of a unit current into unknown `k` (grounded at node 0), from the factor in `A`. */
    function solve(N, k) {
      for (let i = k; i < N; i++) {
        let s = i === k ? 1 : 0;
        for (let j = first[i] > k ? first[i] : k; j < i; j++) s -= A[i * N + j] * yv[j];
        yv[i] = s / A[i * N + i];
      }
      pot[0] = 0;
      for (let i = 0; i < k; i++) yv[i] = 0;
      for (let i = N - 1; i >= 0; i--) {
        const x = yv[i] / A[i * N + i];
        pot[i + 1] = x;
        for (let j = first[i]; j < i; j++) yv[j] -= A[i * N + j] * x;
      }
    }

    /** Depth-first tree of the graph from the ground, in `disc`, `low` and `parent`; cut points are read from it. */
    function cuts(N, E) {
      for (let v = 0; v <= N + 1; v++) start[v] = 0;
      for (let e = 0; e < E; e++) { start[eu[e] + 1]++; start[ev[e] + 1]++; }
      for (let v = 0; v <= N; v++) start[v + 1] += start[v];
      for (let v = 0; v <= N; v++) { ptr[v] = start[v]; disc[v] = 0; low[v] = 0; parent[v] = -1; }
      for (let e = 0; e < E; e++) { adj[ptr[eu[e]]++] = ev[e]; adj[ptr[ev[e]]++] = eu[e]; }
      for (let v = 0; v <= N; v++) ptr[v] = start[v];
      let sp = 0;
      let timer = 1;
      disc[0] = low[0] = 1;
      stack[sp++] = 0;
      while (sp > 0) {
        const v = stack[sp - 1];
        if (ptr[v] < start[v + 1]) {
          const w = adj[ptr[v]++];
          if (w === parent[v]) continue;
          if (disc[w]) { if (disc[w] < low[v]) low[v] = disc[w]; } else {
            parent[w] = v;
            disc[w] = low[w] = ++timer;
            stack[sp++] = w;
          }
        } else {
          sp--;
          const u = parent[v];
          if (u >= 0 && low[v] < low[u]) low[u] = low[v];
        }
      }
    }

    return { width, names, fill };
  },
});
