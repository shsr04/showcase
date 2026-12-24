/**
 * Layer L21, elastic strain of the links of a group (approach #21 of the road to 95). The chains of one colour
 * are the nodes of a spring network. A link joins two chains that share liberties (a one-point jump has one
 * shared point, a diagonal contact two) or that reach each other over two adjacent empty points (a keima or
 * a two-space jump: a loose path). Its stiffness is the number of shared points (a wedge point counts less) plus `LOOSE_K` per loose path.
 * Every node rests on the ground with a stiffness that grows with the life of its chain (a safe chain is a
 * rigid anchor), and every contact with a foe chain pushes the node with a load that grows with the foe's life.
 * The layer relaxes the displacements for a fixed number of sweeps; the strain of a link is the difference of
 * the displacements at its ends, and the most stretched link of the component is the place where a wedge
 * (a dislocation) would break the lattice. A link of at most `SINGLE_K` stiffness is a single cut point.
 * Features: the largest link strain of the chain's component; for the chain itself the largest strain at its own
 * links, the number of its links over `STRAIN_CRIT`, the flag that its most stretched link is a single point (a
 * dislocation), the life of the weaker side of that link, how much the chain's own side leads the other side in
 * life, the deficit of that lead as a flag product, the foe load on the chain, and the support of its links (the
 * life of the linked chains times the share of stiffness the link holds).
 * Readings the text leaves open:
 * - the layer context has no meta-groups or virtual-connection edges, so the lattice is made here from shared
 *   liberties and loose two-point paths of chains of the same colour, whatever their group;
 * - the foe pairs of the context are the contacts (touching chains and chains that share a liberty), and the
 *   unit load across the weakest contact is spread as one load per contact on both chains;
 * - sweeps are Jacobi sweeps (every node reads the last sweep) instead of Gauss-Seidel, because a Gauss-Seidel
 *   result depends on the order of the chains and the layer must be the same under the board symmetries;
 * - ties for the most stretched link of a chain are resolved by taking the weakest reading over all tied links (at
 *   most `TIE_CAP` per chain), so the features do not depend on the order of the chains;
 * - the sides of a link are the pieces of the component without it, and a link on a cycle leaves one piece, so
 *   the lead there is 0; the life of a side is the largest life of its chains;
 * - a wedge point (empty, next to stones of both colours) counts `WEDGE_W` of a point in a link's stiffness, since
 *   a push-in there cuts; the strain of a link is the difference of the displacements at its ends.
 * The features are pure functions of the position and use no colour labels, so they are colour and board symmetric.
 */
const LOOSE_K = 0.25;
const WEDGE_W = 0.4;
const SINGLE_K = 1;
const GROUND_BASE = 0.25;
const GROUND_LIFE = 2;
const LOAD_BASE = 0.5;
const SWEEPS = 16;
const STRAIN_SCALE = 4;
const STRAIN_CRIT = 1;
const COUNT_CAP = 4;
const LOAD_SCALE = 12;
const TIE = 1e-6;
const TIE_CAP = 8;
const MAX_LINKS = 4096;
const COUNT_LIMIT = 250;

export const L21 = Object.freeze({
  id: 'L21',
  create(ctx) {
    const { n, nbr, chainOf, chainColor, empties, foeA, foeB } = ctx;
    const life = new Float64Array(n);
    const names = ['max link strain', 'own link strain', 'links over critical strain', 'dislocation', 'weaker side life', 'own side life lead', 'dislocation on the weaker side', 'foe load', 'linked support'];
    const width = names.length;
    const lk = new Int16Array(n * n);
    const lkA = new Int16Array(MAX_LINKS);
    const lkB = new Int16Array(MAX_LINKS);
    const lkS = new Uint8Array(MAX_LINKS);
    const lkL = new Uint8Array(MAX_LINKS);
    const lkW = new Float64Array(MAX_LINKS);
    const wedge = new Uint8Array(n);
    const lkK = new Float64Array(MAX_LINKS);
    const lkX = new Float64Array(MAX_LINKS);
    const start = new Int32Array(n + 1);
    const fillAt = new Int32Array(n + 1);
    const adjL = new Int16Array(2 * MAX_LINKS);
    const load = new Float64Array(n);
    const diag = new Float64Array(n);
    const x0 = new Float64Array(n);
    const x1 = new Float64Array(n);
    const own = new Float64Array(n);
    const sup = new Float64Array(n);
    const comp = new Int16Array(n);
    const cMax = new Float64Array(n);
    const near = new Int16Array(n);
    const ties = new Int16Array(n);
    const single = new Uint8Array(n);
    const weak = new Float64Array(n);
    const lead = new Float64Array(n);
    const cutDone = new Uint8Array(MAX_LINKS);
    const cutA = new Float64Array(MAX_LINKS);
    const cutB = new Float64Array(MAX_LINKS);
    const side = new Uint8Array(n);
    const queue = new Int16Array(n);
    const pa = new Int16Array(4);
    const pb = new Int16Array(4);
    let links = 0;
    let topA = 0;
    let topB = 0;

    /** Distinct chains next to point `p`, written to `list`; returns how many. */
    function around(board, p, list) {
      let count = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || !board[q]) continue;
        const c = chainOf[q];
        let dup = false;
        for (let j = 0; j < count; j++) if (list[j] === c) dup = true;
        if (!dup) list[count++] = c;
      }
      return count;
    }

    /** Index of the link between chains `a` and `b`, made on first use; -1 when the pool is full. */
    function link(a, b) {
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      let e = lk[lo * n + hi];
      if (e >= 0) return e;
      if (links >= MAX_LINKS) return -1;
      e = links++;
      lk[lo * n + hi] = e;
      lkA[e] = lo;
      lkB[e] = hi;
      lkS[e] = 0;
      lkL[e] = 0;
      lkW[e] = 0;
      return e;
    }

    /** Breadth-first search from chain `from` over the links but `banned`, marking `bit` in `side`; returns the top life. */
    function sweepSide(from, banned, bit) {
      let top = life[from];
      let qh = 0;
      let qt = 0;
      queue[qt++] = from;
      side[from] |= bit;
      while (qh < qt) {
        const c = queue[qh++];
        if (life[c] > top) top = life[c];
        for (let j = start[c]; j < start[c + 1]; j++) {
          const e = adjL[j];
          if (e === banned) continue;
          const d = lkA[e] === c ? lkB[e] : lkA[e];
          if (side[d] & bit) continue;
          side[d] |= bit;
          queue[qt++] = d;
        }
      }
      return top;
    }

    /** Tops of life of the two pieces of the component without link `e`, kept per link. */
    function cut(e, chains) {
      if (cutDone[e]) return;
      cutDone[e] = 1;
      side.fill(0, 0, chains);
      cutA[e] = sweepSide(lkA[e], e, 1);
      cutB[e] = sweepSide(lkB[e], e, 2);
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      const free = ctx.free;
      if (!free || !chains) return;
      // Note: the life of the stack is copied with a guard, so that an illegal position cannot put NaN into the features.
      for (let c = 0; c < chains; c++) life[c] = ctx.life[c] === ctx.life[c] ? ctx.life[c] : 0;
      lk.fill(-1);
      links = 0;
      // Note: an empty point next to stones of both colours is a wedge point where a push-in cuts.
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        let seen = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0 && board[nbr[k]]) seen |= board[nbr[k]];
        wedge[p] = seen === 3 ? 1 : 0;
      }
      for (let i = 0; i < free; i++) {
        const na = around(board, empties[i], pa);
        for (let a = 0; a < na; a++) {
          for (let b = a + 1; b < na; b++) {
            if (chainColor[pa[a]] !== chainColor[pa[b]]) continue;
            const e = link(pa[a], pa[b]);
            if (e < 0) continue;
            if (lkS[e] < COUNT_LIMIT) lkS[e]++;
            lkW[e] += wedge[empties[i]] ? WEDGE_W : 1;
          }
        }
      }
      // Note: a loose path is a pair of adjacent empty points, one next to each chain and neither next to both.
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q <= p || board[q]) continue;
          const na = around(board, p, pa);
          const nb = around(board, q, pb);
          for (let a = 0; a < na; a++) {
            let inB = false;
            for (let j = 0; j < nb; j++) if (pb[j] === pa[a]) inB = true;
            if (inB) continue;
            for (let b = 0; b < nb; b++) {
              let inA = false;
              for (let j = 0; j < na; j++) if (pa[j] === pb[b]) inA = true;
              if (inA || chainColor[pa[a]] !== chainColor[pb[b]]) continue;
              const e = link(pa[a], pb[b]);
              if (e < 0) continue;
              if (lkL[e] < COUNT_LIMIT) lkL[e]++;
              lkW[e] += LOOSE_K * (wedge[p] || wedge[q] ? WEDGE_W : 1);
            }
          }
        }
      }
      for (let c = 0; c < chains; c++) {
        load[c] = 0;
        diag[c] = GROUND_BASE + GROUND_LIFE * life[c];
        start[c] = 0;
        x0[c] = 0;
        own[c] = 0;
        sup[c] = 0;
        comp[c] = -1;
        near[c] = 0;
        ties[c] = 0;
        single[c] = 0;
        weak[c] = 2;
        lead[c] = 2;
      }
      cutDone.fill(0, 0, links);
      start[chains] = 0;
      for (let i = 0, foes = ctx.foes; i < foes; i++) {
        load[foeA[i]] += LOAD_BASE + life[foeB[i]];
        load[foeB[i]] += LOAD_BASE + life[foeA[i]];
      }
      for (let e = 0; e < links; e++) {
        lkK[e] = lkW[e];
        diag[lkA[e]] += lkK[e];
        diag[lkB[e]] += lkK[e];
        start[lkA[e] + 1]++;
        start[lkB[e] + 1]++;
      }
      for (let c = 0; c < chains; c++) { start[c + 1] += start[c]; fillAt[c] = start[c]; }
      for (let e = 0; e < links; e++) { adjL[fillAt[lkA[e]]++] = e; adjL[fillAt[lkB[e]]++] = e; }
      // Note: Jacobi sweeps from rest; a node reads only the last sweep, so the chain order does not matter.
      let cur = x0;
      let nxt = x1;
      for (let s = 0; s < SWEEPS; s++) {
        for (let c = 0; c < chains; c++) {
          let sum = load[c];
          for (let j = start[c]; j < start[c + 1]; j++) {
            const e = adjL[j];
            sum += lkK[e] * cur[lkA[e] === c ? lkB[e] : lkA[e]];
          }
          nxt[c] = sum / diag[c];
        }
        const t = cur;
        cur = nxt;
        nxt = t;
      }
      // Note: components of the lattice, so that the largest strain of each is known.
      let comps = 0;
      for (let c = 0; c < chains; c++) {
        if (comp[c] >= 0) continue;
        const m = comps++;
        let qh = 0;
        let qt = 0;
        queue[qt++] = c;
        comp[c] = m;
        cMax[m] = 0;
        while (qh < qt) {
          const u = queue[qh++];
          for (let j = start[u]; j < start[u + 1]; j++) {
            const e = adjL[j];
            const d = lkA[e] === u ? lkB[e] : lkA[e];
            if (comp[d] >= 0) continue;
            comp[d] = m;
            queue[qt++] = d;
          }
        }
      }
      for (let e = 0; e < links; e++) {
        const d = cur[lkA[e]] - cur[lkB[e]];
        const strain = d < 0 ? -d : d;
        lkX[e] = strain;
        const m = comp[lkA[e]];
        if (strain > cMax[m]) cMax[m] = strain;
        if (strain > STRAIN_CRIT) { near[lkA[e]]++; near[lkB[e]]++; }
        const hold = lkK[e] / (lkK[e] + 1);
        if (life[lkB[e]] * hold > sup[lkA[e]]) sup[lkA[e]] = life[lkB[e]] * hold;
        if (life[lkA[e]] * hold > sup[lkB[e]]) sup[lkB[e]] = life[lkA[e]] * hold;
        if (strain > own[lkA[e]]) own[lkA[e]] = strain;
        if (strain > own[lkB[e]]) own[lkB[e]] = strain;
      }
      // Note: every chain keeps the cut of its own most stretched links; ties are all read and the weakest reading stays.
      for (let e = 0; e < links; e++) {
        for (let end = 0; end < 2; end++) {
          const c = end === 0 ? lkA[e] : lkB[e];
          if (own[c] <= 0 || lkX[e] < own[c] * (1 - TIE) || ties[c] >= TIE_CAP) continue;
          ties[c]++;
          cut(e, chains);
          const mine = end === 0 ? cutA[e] : cutB[e];
          const other = end === 0 ? cutB[e] : cutA[e];
          if (lkS[e] + LOOSE_K * lkL[e] <= SINGLE_K) single[c] = 1;
          if (mine < weak[c]) weak[c] = mine;
          if (other < weak[c]) weak[c] = other;
          if (mine - other < lead[c]) lead[c] = mine - other;
        }
      }
      for (let c = 0; c < chains; c++) {
        const m = comp[c];
        const f = c * stride + offset;
        const strain = cMax[m];
        out[f] = Math.min(1, strain / STRAIN_SCALE);
        out[f + 1] = Math.min(1, own[c] / STRAIN_SCALE);
        out[f + 2] = Math.min(COUNT_CAP, near[c]) / COUNT_CAP;
        out[f + 7] = Math.min(1, load[c] / LOAD_SCALE);
        out[f + 8] = sup[c];
        if (ties[c] === 0) continue;
        out[f + 3] = single[c];
        out[f + 4] = weak[c];
        out[f + 5] = lead[c];
        out[f + 6] = single[c] * (lead[c] < 0 ? -lead[c] : 0);
      }
    }

    return { width, names, fill };
  },
});
