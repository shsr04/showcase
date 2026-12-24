/**
 * Layer L11, the escape flow of a group (approach #11 of the road to 95). For every group (chains tied by two
 * shared liberties) that is not yet safe it counts the vertex-disjoint paths from its liberties to a safe
 * region: unit capacity on every empty point, unit augmenting paths (Edmonds-Karp, a stand-in for Dinic's
 * algorithm on a graph this small), stopped at `MAX_FLOW`. By Menger's theorem the flow is also the size of the
 * smallest set of empty points that seals the group in, so the number is both the escape capacity and the
 * min-cut. Paths run only through empty points that no opposing chain of greater life touches.
 * Unlike the earlier enclosure features (`reachOn`: the size of the empty areas a colour may still use) this
 * counts disjoint exits, so a large room with a single neck reads 1 and a small one with two exits reads 2.
 * Features: capacity over `MAX_FLOW`, capacity 0 flag, capacity over the group's liberties, the capacity lost
 * to stronger foes (the flow that ignores them minus the flow that obeys them), the flag crossed with the
 * group's eyes (no exit and no eye, no exit and one eye, one exit and no eye), the share of liberties that a
 * stronger foe closes, and the flag that all of them are closed.
 * Readings the text leaves open, since the layer context has no walk field and no meta-groups:
 * - the safe region is made of empty points: those next to a stone of the group's colour from a chain with life
 *   from `SAFE` up, those that such a stone reaches in at most `OWN_REACH` steps and before any stone of the
 *   other colour with life from `STRONG` up, and the "open" points whose 3x3 block holds no stone and that no
 *   safe stone of the other colour reaches within `OPEN_CLEAR - 1` steps; a path ends on reaching one;
 * - a group's strength is the largest life of its chains; an opposing chain "stronger" than the group has a
 *   greater life;
 * - capacities are the plain 1 per point (the text weights by opponent conductance, which needs #5);
 * - groups with strength from `SAFE` up have all features 0, so the correction acts on unsettled groups only.
 * The features are pure functions of the position and use no colour labels, so they are colour and board symmetric.
 */
const SAFE = 0.9;
const STRONG = 0.5;
const OWN_REACH = 4;
const OPEN_CLEAR = 3;
const MAX_FLOW = 3;
const UNREACHED = 255;

export const L11 = Object.freeze({
  id: 'L11',
  create(ctx) {
    const { size, n, nbr, chainOf, chainColor, group, groupLibs, eyes, life, empties } = ctx;
    const nodes = 2 * n + 2;
    const S = 2 * n;
    const T = S + 1;
    const names = ['escape capacity', 'no escape', 'min-cut over liberties', 'capacity lost to stronger foes', 'no escape and no eye', 'no escape and one eye', 'one exit and no eye', 'liberties closed by stronger foes', 'every liberty closed'];
    const width = names.length;
    const ring = Int16Array.from({ length: 8 * n }, (_, i) => {
      const p = Math.floor(i / 8);
      const k = i % 8;
      const dx = [-1, 0, 1, -1, 1, -1, 0, 1][k];
      const dy = [-1, -1, -1, 0, 0, 1, 1, 1][k];
      const x = (p % size) + dx;
      const y = Math.floor(p / size) + dy;
      return x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
    });
    const dSafe = [null, new Uint8Array(n), new Uint8Array(n)];
    const dStrong = [null, new Uint8Array(n), new Uint8Array(n)];
    const sink = [null, new Uint8Array(n), new Uint8Array(n)];
    const queue = new Int16Array(nodes);
    const groupTop = new Float64Array(n);
    const strictCap = new Int8Array(n);
    const looseCap = new Int8Array(n);
    const libGroup = new Int16Array(4 * n);
    const libPoint = new Int16Array(4 * n);
    const around = new Int16Array(4);
    const blocked = new Uint8Array(n);
    // Note: nodes 2p and 2p+1 split empty point p; the edge pool holds a residual pair per edge, 16 per point at most.
    const edgeTo = new Int16Array(16 * n);
    const edgeCap = new Uint8Array(16 * n);
    const edgeNext = new Int16Array(16 * n);
    const head = new Int16Array(nodes);
    const parent = new Int16Array(nodes);
    let edges = 0;
    let anyClosed = false;
    let closedLibs = 0;
    const shut = new Int8Array(n);

    function addEdge(u, v) {
      edgeTo[edges] = v; edgeCap[edges] = 1; edgeNext[edges] = head[u]; head[u] = edges++;
      edgeTo[edges] = u; edgeCap[edges] = 0; edgeNext[edges] = head[v]; head[v] = edges++;
    }

    /** Steps from the stones of `color` with life from `floor` up to every empty point, through empty points. */
    function spread(board, color, floor, dist) {
      // Note: unreached points keep the largest step count, so every comparison with them fails.
      dist.fill(UNREACHED);
      let end = 0;
      for (let p = 0; p < n; p++) {
        if (board[p] !== color || life[chainOf[p]] < floor) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && !board[q] && dist[q] === UNREACHED) { dist[q] = 1; queue[end++] = q; }
        }
      }
      for (let i = 0; i < end; i++) {
        const p = queue[i];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && !board[q] && dist[q] === UNREACHED) { dist[q] = dist[p] + 1; queue[end++] = q; }
        }
      }
    }

    /** Marks the empty points of the safe region of `color` in `sink[color]`. */
    function safeRegion(board, color) {
      const mine = sink[color];
      const own = dSafe[color];
      const foeSafe = dSafe[3 - color];
      const foeStrong = dStrong[3 - color];
      mine.fill(0);
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        let hit = own[p] <= OWN_REACH && own[p] < foeStrong[p];
        if (!hit && foeSafe[p] >= OPEN_CLEAR) {
          hit = true;
          for (let k = p * 8; k < p * 8 + 8; k++) if (ring[k] >= 0 && board[ring[k]]) hit = false;
        }
        mine[p] = hit ? 1 : 0;
      }
    }

    /** Points a chain of greater life than `top` touches are closed to the paths of a group of strength `top`. */
    function closeBy(board, color, top, strict) {
      blocked.fill(0);
      let any = false;
      if (!strict) return false;
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && board[q] && board[q] !== color && life[chainOf[q]] > top) { blocked[p] = 1; any = true; break; }
        }
      }
      return any;
    }

    /** Number of vertex-disjoint paths from the liberties of group `g` to its safe region, at most `MAX_FLOW`. */
    function flow(board, g, nl, strict) {
      const color = chainColor[g];
      const goal = sink[color];
      anyClosed = closeBy(board, color, groupTop[g], strict);
      head.fill(-1);
      edges = 0;
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        if (blocked[p]) continue;
        addEdge(2 * p, 2 * p + 1);
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && !board[q] && !blocked[q]) addEdge(2 * p + 1, 2 * q);
        }
        if (goal[p]) addEdge(2 * p + 1, T);
      }
      closedLibs = 0;
      for (let i = 0; i < nl; i++) {
        if (libGroup[i] !== g) continue;
        if (blocked[libPoint[i]]) closedLibs++;
        else addEdge(S, 2 * libPoint[i]);
      }
      // Note: at most MAX_FLOW augmentations, each a breadth-first search over at most 2n + 2 nodes.
      let f = 0;
      while (f < MAX_FLOW) {
        parent.fill(-1);
        let qh = 0;
        let qt = 0;
        queue[qt++] = S;
        parent[S] = -2;
        while (qh < qt && parent[T] === -1) {
          const u = queue[qh++];
          for (let e = head[u]; e >= 0; e = edgeNext[e]) {
            const v = edgeTo[e];
            if (!edgeCap[e] || parent[v] !== -1) continue;
            parent[v] = e;
            queue[qt++] = v;
          }
        }
        if (parent[T] === -1) break;
        for (let v = T; v !== S;) {
          const e = parent[v];
          edgeCap[e]--;
          edgeCap[e ^ 1]++;
          v = edgeTo[e ^ 1];
        }
        f++;
      }
      return f;
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      const free = ctx.free;
      if (!free) return;
      // Note: the strength of a group is the largest life among its chains.
      groupTop.fill(0, 0, chains);
      for (let c = 0; c < chains; c++) if (life[c] > groupTop[group[c]]) groupTop[group[c]] = life[c];
      let nl = 0;
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        let count = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const g = group[chainOf[q]];
          let dup = false;
          for (let j = 0; j < count; j++) if (around[j] === g) dup = true;
          if (!dup) around[count++] = g;
        }
        for (let j = 0; j < count; j++) { libGroup[nl] = around[j]; libPoint[nl++] = p; }
      }
      for (let color = 1; color <= 2; color++) {
        spread(board, color, SAFE, dSafe[color]);
        spread(board, color, STRONG, dStrong[color]);
      }
      for (let color = 1; color <= 2; color++) safeRegion(board, color);
      for (let c = 0; c < chains; c++) {
        if (group[c] !== c || groupTop[c] >= SAFE) continue;
        strictCap[c] = flow(board, c, nl, true);
        shut[c] = closedLibs;
        looseCap[c] = anyClosed ? flow(board, c, nl, false) : strictCap[c];
      }
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        if (groupTop[g] >= SAFE) continue;
        const f = c * stride + offset;
        const cap = strictCap[g];
        out[f] = cap / MAX_FLOW;
        out[f + 1] = cap === 0 ? 1 : 0;
        out[f + 2] = groupLibs[g] ? cap / groupLibs[g] : 0;
        out[f + 3] = (looseCap[g] - cap) / MAX_FLOW;
        out[f + 4] = cap === 0 && eyes[g] === 0 ? 1 : 0;
        out[f + 5] = cap === 0 && eyes[g] === 1 ? 1 : 0;
        out[f + 6] = cap === 1 && eyes[g] === 0 ? 1 : 0;
        out[f + 7] = groupLibs[g] ? shut[g] / groupLibs[g] : 0;
        out[f + 8] = groupLibs[g] && shut[g] >= groupLibs[g] ? 1 : 0;
      }
    }

    return { width, names, fill };
  },
});
