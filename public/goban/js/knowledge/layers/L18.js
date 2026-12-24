/**
 * Layer L18, algebraic connectivity of a meta-group (approach #18 of the road to 95), as chain features.
 * The meta-group of a chain is the connected component, among the chains of its colour, of a weighted link graph.
 * Between two chains of one colour the link weight is the sum over their connection points: every empty point
 * next to both chains (a shared liberty) counts `W_SHARE`, and every pair of neighbouring empty points, one next
 * to each chain and neither next to both, counts `W_FAR` (a two-step link). A point that touches a stone of the
 * other colour counts `FOE_SCALE` times as much. The Fiedler value is the second-smallest eigenvalue of the
 * weighted Laplacian of that graph; it is small where one cut separates the group into thin parts.
 * The eigenpairs come from cyclic Jacobi sweeps on a dense matrix (`MAX_NODES` chains at most, `MAX_SWEEPS`
 * sweeps at most), which gives the same values for any numbering of the chains and so for any colour or board symmetry.
 * Features per chain: the Fiedler value over `LAMBDA_CAP` (1 for a lone chain), a flag that the meta-group holds
 * two or more engine groups (chains tied by two shared liberties), the stones on the smaller side of the Fiedler
 * cut over `CUT_CAP`, and the weakness of the weaker side (1 minus its stone-weighted life) times (1 minus the
 * Fiedler value above); then two features of the chain's own side: its stones over `CUT_CAP`, and a rank
 * (1 on the weaker side, 0.5 on a tie, 0 on the stronger) times (1 minus the Fiedler value).
 * Readings the text leaves open:
 * - the text asks for the normalised Laplacian; the plain weighted one is used, since the normalised value of a
 *   two-chain group is 2 whatever the link, and the link strength is what matters here;
 * - a meta-group is connected by construction, so "two or more pieces" is read as two or more engine groups;
 * - the Fiedler cut is the sign split of the Fiedler vector; where the second eigenvalue is repeated the vector is
 *   the projection of the chain sizes (then liberties, then weighted degrees) on the eigenspace, so that the
 *   split does not depend on the numbering; points of the vector near zero belong to neither side;
 * - the side life is the stone-weighted mean of the chain lives of the stack before the layer;
 * - the Laplacian counts chains of every life, strong ones too, since a weak chain hung on a strong one is a link;
 * - meta-groups of more than `MAX_NODES` chains read as lone chains; the change of the connectivity by a move
 *   (the bus term of the text) is left to the search, which sees the position after the move.
 * The features are pure functions of the position and use no colour labels, so they are colour and board symmetric.
 */
const W_SHARE = 1;
const W_FAR = 0.25;
const FOE_SCALE = 0.5;
const LAMBDA_CAP = 4;
const CUT_CAP = 8;
const MAX_NODES = 16;
const MAX_SWEEPS = 14;
const OFF_TOL = 1e-22;
const SAME_EIG = 1e-7;
const VEC_MIN = 1e-6;
const ZERO_SHARE = 1e-6;
const TIE = 1e-9;

export const L18 = Object.freeze({
  id: 'L18',
  create(ctx) {
    const { n, nbr, chainOf, chainSize, chainLibs, chainColor, group, life, empties } = ctx;
    const names = ['fiedler value', 'two or more groups', 'smaller side of the cut', 'weak side times thin link', 'own side of the cut', 'on the weaker side times thin link'];
    const width = names.length;
    // Note: per empty point and colour, the chains of that colour next to it (at most four) and whether a foe stone touches it.
    const adjCount = new Uint8Array(2 * n);
    const adjList = new Int16Array(8 * n);
    const foeTouch = new Uint8Array(2 * n);
    const link = new Float64Array(n * n);
    const uf = new Int16Array(n + 1);
    const members = new Int16Array(n + 1);
    const lap = new Float64Array(MAX_NODES * MAX_NODES);
    const vec = new Float64Array(MAX_NODES * MAX_NODES);
    const proj = new Float64Array(MAX_NODES);
    const seed = new Float64Array(MAX_NODES);
    const inSpace = new Uint8Array(MAX_NODES);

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

    function has(slot, count, chain) {
      for (let i = 0; i < count; i++) if (adjList[slot + i] === chain) return true;
      return false;
    }

    /** Fills the link weights of every pair of chains that share a connection point. */
    function links(board, chains) {
      link.fill(0, 0, chains * chains);
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        adjCount[2 * p] = 0;
        adjCount[2 * p + 1] = 0;
        foeTouch[2 * p] = 0;
        foeTouch[2 * p + 1] = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const s = board[q] - 1;
          const c = chainOf[q];
          const slot = (2 * p + s) * 4;
          if (!has(slot, adjCount[2 * p + s], c)) adjList[slot + adjCount[2 * p + s]++] = c;
          foeTouch[2 * p + 1 - s] = 1;
        }
        for (let s = 0; s < 2; s++) {
          const m = adjCount[2 * p + s];
          const slot = (2 * p + s) * 4;
          const w = foeTouch[2 * p + s] ? W_SHARE * FOE_SCALE : W_SHARE;
          for (let a = 0; a < m; a++) {
            for (let b = a + 1; b < m; b++) {
              const x = adjList[slot + a];
              const y = adjList[slot + b];
              link[x * chains + y] += w;
              link[y * chains + x] += w;
            }
          }
        }
      }
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q <= p || board[q]) continue;
          for (let s = 0; s < 2; s++) {
            const mp = adjCount[2 * p + s];
            const mq = adjCount[2 * q + s];
            if (!mp || !mq) continue;
            const sp = (2 * p + s) * 4;
            const sq = (2 * q + s) * 4;
            const w = foeTouch[2 * p + s] || foeTouch[2 * q + s] ? W_FAR * FOE_SCALE : W_FAR;
            for (let a = 0; a < mp; a++) {
              const x = adjList[sp + a];
              if (has(sq, mq, x)) continue;
              for (let b = 0; b < mq; b++) {
                const y = adjList[sq + b];
                if (has(sp, mp, y)) continue;
                link[x * chains + y] += w;
                link[y * chains + x] += w;
              }
            }
          }
        }
      }
    }

    /** Cyclic Jacobi sweeps on `lap` (k by k): eigenvalues end on its diagonal, eigenvectors in the columns of `vec`. */
    function jacobi(k) {
      vec.fill(0, 0, k * k);
      for (let i = 0; i < k; i++) vec[i * k + i] = 1;
      for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
        let off = 0;
        for (let p = 0; p < k; p++) for (let q = p + 1; q < k; q++) off += lap[p * k + q] * lap[p * k + q];
        if (off < OFF_TOL) break;
        for (let p = 0; p < k - 1; p++) {
          for (let q = p + 1; q < k; q++) {
            const apq = lap[p * k + q];
            if (apq === 0) continue;
            const theta = (lap[q * k + q] - lap[p * k + p]) / (2 * apq);
            const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
            const c = 1 / Math.sqrt(t * t + 1);
            const s = t * c;
            for (let r = 0; r < k; r++) {
              const arp = lap[r * k + p];
              const arq = lap[r * k + q];
              lap[r * k + p] = c * arp - s * arq;
              lap[r * k + q] = s * arp + c * arq;
            }
            for (let r = 0; r < k; r++) {
              const apr = lap[p * k + r];
              const aqr = lap[q * k + r];
              lap[p * k + r] = c * apr - s * aqr;
              lap[q * k + r] = s * apr + c * aqr;
            }
            for (let r = 0; r < k; r++) {
              const vrp = vec[r * k + p];
              const vrq = vec[r * k + q];
              vec[r * k + p] = c * vrp - s * vrq;
              vec[r * k + q] = s * vrp + c * vrq;
            }
          }
        }
      }
    }

    /** Features of the meta-group whose `k` chains sit in `members`; `chains` is the stride of `link`. */
    function meta(k, chains, out, stride, offset) {
      for (let i = 0; i < k; i++) {
        const a = members[i];
        let deg = 0;
        for (let j = 0; j < k; j++) {
          const w = link[a * chains + members[j]];
          lap[i * k + j] = -w;
          deg += w;
        }
        // Note: a chain never links to itself, so the diagonal is the degree and every row sums to zero.
        lap[i * k + i] = deg;
      }
      jacobi(k);
      let zero = 0;
      for (let i = 1; i < k; i++) if (lap[i * k + i] < lap[zero * k + zero]) zero = i;
      let two = -1;
      for (let i = 0; i < k; i++) if (i !== zero && (two < 0 || lap[i * k + i] < lap[two * k + two])) two = i;
      const lambda = Math.max(0, lap[two * k + two]);
      const thin = Math.min(1, lambda / LAMBDA_CAP);
      let pieces = 0;
      for (let i = 1; i < k; i++) if (group[members[i]] !== group[members[0]]) pieces = 1;
      // Note: the eigenspace of the second eigenvalue, without the constant vector.
      let dims = 0;
      for (let i = 0; i < k; i++) {
        inSpace[i] = i !== zero && lap[i * k + i] <= lambda + SAME_EIG ? 1 : 0;
        dims += inSpace[i];
      }
      let best = 0;
      if (dims === 1) {
        // Note: a simple second eigenvalue has a unique vector up to sign, which the split does not need.
        for (let j = 0; j < k; j++) {
          if (!inSpace[j]) continue;
          for (let i = 0; i < k; i++) { proj[i] = vec[i * k + j]; if (Math.abs(proj[i]) > best) best = Math.abs(proj[i]); }
        }
      }
      for (let attempt = 0; attempt < 3 && best < VEC_MIN; attempt++) {
        for (let i = 0; i < k; i++) {
          const c = members[i];
          if (attempt === 0) seed[i] = chainSize[c];
          else if (attempt === 1) seed[i] = chainLibs[c];
          else {
            let deg = 0;
            for (let j = 0; j < k; j++) deg += link[c * chains + members[j]];
            seed[i] = deg;
          }
        }
        for (let i = 0; i < k; i++) proj[i] = 0;
        for (let j = 0; j < k; j++) {
          if (!inSpace[j]) continue;
          let dot = 0;
          for (let i = 0; i < k; i++) dot += vec[i * k + j] * seed[i];
          for (let i = 0; i < k; i++) proj[i] += dot * vec[i * k + j];
        }
        best = 0;
        for (let i = 0; i < k; i++) if (Math.abs(proj[i]) > best) best = Math.abs(proj[i]);
      }
      let stonesPos = 0;
      let stonesNeg = 0;
      let lifePos = 0;
      let lifeNeg = 0;
      let lifeAll = 1;
      const zeroBand = best * ZERO_SHARE;
      for (let i = 0; i < k; i++) {
        const c = members[i];
        if (life[c] < lifeAll) lifeAll = life[c];
        if (best < VEC_MIN || Math.abs(proj[i]) <= zeroBand) continue;
        if (proj[i] > 0) { stonesPos += chainSize[c]; lifePos += chainSize[c] * life[c]; } else { stonesNeg += chainSize[c]; lifeNeg += chainSize[c] * life[c]; }
      }
      const small = stonesPos < stonesNeg ? stonesPos : stonesNeg;
      let weaker = lifeAll;
      if (stonesPos && stonesNeg) weaker = Math.min(lifePos / stonesPos, lifeNeg / stonesNeg);
      const cut = Math.min(1, small / CUT_CAP);
      const weak = (1 - weaker) * (1 - thin);
      const meanPos = stonesPos ? lifePos / stonesPos : 1;
      const meanNeg = stonesNeg ? lifeNeg / stonesNeg : 1;
      for (let i = 0; i < k; i++) {
        const f = members[i] * stride + offset;
        out[f] = thin;
        out[f + 1] = pieces;
        out[f + 2] = cut;
        out[f + 3] = weak;
        // Note: a node on the zero band, or in a vector-less group, has no side of its own and reads a tie.
        const sign = best < VEC_MIN || Math.abs(proj[i]) <= zeroBand ? 0 : proj[i] > 0 ? 1 : -1;
        let own = 0;
        let rank = 0.5;
        if (sign && stonesPos && stonesNeg) {
          own = sign > 0 ? stonesPos : stonesNeg;
          const diff = sign > 0 ? meanPos - meanNeg : meanNeg - meanPos;
          rank = Math.abs(diff) < TIE ? 0.5 : diff < 0 ? 1 : 0;
        }
        out[f + 4] = Math.min(1, own / CUT_CAP);
        out[f + 5] = rank * (1 - thin);
      }
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) {
        const f = c * stride + offset;
        out[f] = 1;
        for (let j = 1; j < width; j++) out[f + j] = 0;
      }
      if (chains < 2) return;
      links(board, chains);
      for (let c = 0; c < chains; c++) uf[c] = c;
      for (let a = 0; a < chains; a++) {
        for (let b = a + 1; b < chains; b++) if (link[a * chains + b] > 0 && chainColor[a] === chainColor[b]) join(a, b);
      }
      for (let r = 0; r < chains; r++) {
        if (find(r) !== r) continue;
        let k = 0;
        for (let c = r; c < chains; c++) {
          if (find(c) !== r) continue;
          // Note: members past the cap are not stored, only counted, so the arrays stay in bounds.
          if (k < MAX_NODES) members[k] = c;
          k++;
        }
        if (k >= 2 && k <= MAX_NODES) meta(k, chains, out, stride, offset);
      }
    }

    return { width, names, fill };
  },
});
