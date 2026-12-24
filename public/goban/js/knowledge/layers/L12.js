/**
 * Layer L12, persistent homology of the eye space (approach #12 of the road to 95). For every group it takes the
 * eye space (the empty regions that touch stones of one colour only, at most half the board, as `createQuick` reads
 * them) and filters it by erosion depth: depth 1 is a point next to a stone, depth 2 the point next to depth 1 and
 * so on. Inserting the points from the deepest level down gives the persistence bars of the connected components
 * (beta0, the elder rule: a component dies when it merges with a deeper one; the deepest lives down to depth 0), and
 * the Euler number of the levels 1 and 2 gives the holes (beta1). No search; the 5-step limit does not apply.
 * Readings the text leaves open: depth is measured from stones only (the board edge is no wall, so an eye that
 * leans on the edge is deep); the bars are taken over all regions of the group; "twin robustness" is the second
 * longest bar of the group (the text's min of the two longest bars); a hole is a region of empty points around a
 * stone of the same colour, seen at level 1 or 2; the intrusion test puts an opposing stone on a deepest point,
 * takes away the stone's four neighbours (it may extend there) and counts the pieces of the region that remain, as
 * eyes, with the worst deepest point speaking (so that ties do not depend on the order of points); the "own best
 * split" counts the pieces after the group's own stone on the best deepest point.
 * Proto-eyes (the text's early enclosure, before the eye space is closed): the group's stones are dilated by 0 to
 * `RADIUS` steps (4-neighbour distance), the opposing stones are never dilated over, and the bars count at how many
 * levels one, and two, holes stay enclosed (a complement component with no opposing stone and at most half the
 * board). Groups whose life lies within `SETTLED` of 0 or 1 get no proto-eye bars. Constants are untuned guesses.
 */
const DEPTH_CAP = 4;
const COMPONENT_CAP = 3;
const EYE_CAP = 2;
// Note: the largest region that counts as eye space is half the board, as in createQuick.
const REGION_SHARE = 0.5;
const STAMP_LIMIT = 1 << 30;
const NO_DELTA = 127;
// Note: the proto-eye filtration dilates the group's stones by 0 to RADIUS steps and counts the holes that stay enclosed.
const RADIUS = 3;
const LEVELS = RADIUS + 1;
// Note: a group whose life is already near 0 or 1 gets no proto-eye bars, they cost time and cannot move the verdict.
const SETTLED = 0.05;

export const L12 = Object.freeze({
  id: 'L12',
  create(ctx) {
    const { size, n, nbr, chainOf, chainColor, group, eyes, life } = ctx;
    const maxRegion = Math.floor(n * REGION_SHARE);
    const names = ['longest bar', 'twin bar (second longest)', 'components at depth 2', 'hole', 'eyes after worst intrusion', 'eyes after own best split', 'proto-eye bar 1', 'proto-eye bar 2', 'proto-eye bar 2 with fewer than two eyes', 'proto-eye bar 1 with no eye'];
    const width = names.length;
    // Note: all scratch is made once; the stamps make clearing unnecessary.
    const reg = new Int32Array(n);
    const ins = new Int32Array(n);
    const tmark = new Int32Array(n);
    const seen = new Int32Array(n);
    const depth = new Uint8Array(n);
    const parent = new Int16Array(n);
    const peak = new Uint8Array(n);
    const queue = new Int16Array(n);
    const bydepth = new Int16Array(n);
    const flood = new Int16Array(n);
    const borders = new Int16Array(n);
    const groups = new Int16Array(n);
    const best1 = new Uint8Array(n);
    const best2 = new Uint8Array(n);
    const comp2 = new Uint8Array(n);
    const hole = new Uint8Array(n);
    const total = new Uint8Array(n);
    const delta = new Int8Array(n);
    const boost = new Int8Array(n);
    const top = new Float64Array(n);
    const flagFoe = new Uint8Array(n);
    const span = new Uint8Array(n);
    const dist = new Uint8Array(n);
    const dstamp = new Int32Array(n);
    const bar1 = new Uint8Array(n);
    const bar2 = new Uint8Array(n);
    let gen = 0;
    let top1 = 0;
    let top2 = 0;

    function find(p) {
      while (parent[p] !== p) { parent[p] = parent[parent[p]]; p = parent[p]; }
      return p;
    }

    function merge(g, v) {
      if (v > best1[g]) { best2[g] = best1[g]; best1[g] = v; } else if (v > best2[g]) best2[g] = v;
    }

    function bar(v) {
      if (v > top1) { top2 = top1; top1 = v; } else if (v > top2) top2 = v;
    }

    /** Euler number of the points of depth `k` and more: vertices minus edges plus unit squares. */
    function euler(id, end, k) {
      let v = 0, e = 0, f = 0;
      for (let i = 0; i < end; i++) {
        const p = queue[i];
        if (depth[p] < k) continue;
        v++;
        const x = p % size;
        const right = x < size - 1 && reg[p + 1] === id && depth[p + 1] >= k;
        const down = p + size < n && reg[p + size] === id && depth[p + size] >= k;
        if (right) e++;
        if (down) e++;
        if (right && down && reg[p + size + 1] === id && depth[p + size + 1] >= k) f++;
      }
      return v - e + f;
    }

    /** Pieces of the region that remain when `p` (and with `wide` its neighbours) is taken away. */
    function pieces(id, end, p, wide) {
      const t = ++gen;
      tmark[p] = t;
      if (wide) for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0) tmark[nbr[k]] = t;
      let count = 0;
      for (let i = 0; i < end; i++) {
        const r = queue[i];
        if (tmark[r] === t) continue;
        count++;
        tmark[r] = t;
        flood[0] = r;
        for (let a = 0, b = 1; a < b; a++) {
          for (let k = flood[a] * 4; k < flood[a] * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || reg[q] !== id || tmark[q] === t) continue;
            tmark[q] = t;
            flood[b++] = q;
          }
        }
      }
      return count;
    }

    /**
     * The proto-eye bars of group `g`: at how many dilation levels two holes, and at least one hole, stay enclosed. The
     * complement of the dilated stones is built by inserting points from the farthest level in (opposing stones always
     * count as far), one union-find pass for all levels.
     */
    function proto(board, g) {
      const foe = 3 - chainColor[g];
      const t = ++gen;
      const far = RADIUS + 1;
      let tail = 0;
      for (let p = 0; p < n; p++) {
        dist[p] = far;
        if (board[p] && group[chainOf[p]] === g) { dist[p] = 0; dstamp[p] = t; flood[tail++] = p; }
      }
      for (let a = 0; a < tail; a++) {
        const p = flood[a];
        if (dist[p] >= RADIUS) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || dstamp[q] === t) continue;
          dstamp[q] = t;
          dist[q] = dist[p] + 1;
          flood[tail++] = q;
        }
      }
      let one = 0, two = 0, qual = 0;
      for (let level = far; level >= 1; level--) {
        for (let p = 0; p < n; p++) {
          if ((board[p] === foe ? far : dist[p]) !== level) continue;
          parent[p] = p; ins[p] = t; span[p] = 1; flagFoe[p] = board[p] === foe ? 1 : 0;
          qual += flagFoe[p] ? 0 : 1;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || ins[q] !== t) continue;
            const ra = find(p), rb = find(q);
            if (ra === rb) continue;
            qual -= (flagFoe[ra] || span[ra] > maxRegion ? 0 : 1) + (flagFoe[rb] || span[rb] > maxRegion ? 0 : 1);
            parent[ra] = rb;
            span[rb] += span[ra];
            flagFoe[rb] |= flagFoe[ra];
            qual += flagFoe[rb] || span[rb] > maxRegion ? 0 : 1;
          }
        }
        if (qual >= 1) one++;
        if (qual >= 2) two++;
      }
      bar1[g] = one;
      bar2[g] = two;
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) {
        out.fill(0, c * stride + offset, c * stride + offset + width);
        best1[c] = 0; best2[c] = 0; comp2[c] = 0; hole[c] = 0; total[c] = 0; delta[c] = NO_DELTA; boost[c] = 0; bar1[c] = 0; bar2[c] = 0; top[c] = 0;
      }
      if (gen > STAMP_LIMIT) { reg.fill(0); ins.fill(0); tmark.fill(0); seen.fill(0); dstamp.fill(0); gen = 0; }
      const base = gen;
      for (let p0 = 0; p0 < n; p0++) {
        if (board[p0] || reg[p0] > base) continue;
        const id = ++gen;
        const touch = ++gen;
        let end = 1, colours = 0, end0 = 0;
        queue[0] = p0;
        reg[p0] = id;
        for (let i = 0; i < end; i++) {
          for (let k = queue[i] * 4; k < queue[i] * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0) continue;
            if (board[q]) {
              colours |= board[q];
              const c = chainOf[q];
              if (seen[c] !== touch) { seen[c] = touch; borders[end0++] = c; }
            } else if (reg[q] !== id) { reg[q] = id; queue[end++] = q; }
          }
        }
        if (colours === 3 || !colours || end > maxRegion) continue;

        // Note: the erosion depths by a breadth-first walk from the points next to a stone; the walk list is sorted by depth.
        for (let i = 0; i < end; i++) depth[queue[i]] = 0;
        let tail = 0;
        for (let i = 0; i < end; i++) {
          const p = queue[i];
          for (let k = p * 4; k < p * 4 + 4; k++) {
            if (nbr[k] >= 0 && board[nbr[k]]) { depth[p] = 1; bydepth[tail++] = p; break; }
          }
        }
        for (let a = 0; a < tail; a++) {
          const p = bydepth[a];
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || reg[q] !== id || depth[q]) continue;
            depth[q] = depth[p] + 1;
            bydepth[tail++] = q;
          }
        }
        const maxD = depth[bydepth[end - 1]];

        // Note: the components by insertion from the deepest level down; a bar is peak minus the level of its merge.
        top1 = 0; top2 = 0;
        let alive = 0, comps2 = 0, got2 = false;
        for (let i = end - 1; i >= 0; i--) {
          const p = bydepth[i];
          const level = depth[p];
          if (level < 2 && !got2) { comps2 = alive; got2 = true; }
          parent[p] = p; peak[p] = level; ins[p] = id; alive++;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || ins[q] !== id) continue;
            const ra = find(p), rb = find(q);
            if (ra === rb) continue;
            const pa = peak[ra], pb = peak[rb];
            bar((pa < pb ? pa : pb) - level);
            if (pa < pb) parent[ra] = rb; else parent[rb] = ra;
            alive--;
          }
        }
        if (!got2) comps2 = alive;
        bar(maxD);

        // Note: a hole is a second component of the complement, seen through the Euler number: beta1 = beta0 - chi.
        const holes = (1 - euler(id, end, 1)) + (maxD >= 2 ? comps2 - euler(id, end, 2) : 0);

        let after = n, make = 0;
        for (let i = 0; i < end; i++) {
          const p = queue[i];
          if (depth[p] !== maxD) continue;
          const left = pieces(id, end, p, true);
          if (left < after) after = left;
          const split = pieces(id, end, p, false);
          if (split > make) make = split;
        }

        const once = ++gen;
        let count = 0;
        for (let i = 0; i < end0; i++) {
          const g = group[borders[i]];
          if (seen[g] === once) continue;
          seen[g] = once;
          groups[count++] = g;
        }
        for (let i = 0; i < count; i++) {
          const g = groups[i];
          merge(g, top1);
          merge(g, top2);
          comp2[g] += comps2;
          if (holes > 0) hole[g] = 1;
          total[g]++;
          if (after - 1 < delta[g]) delta[g] = after - 1;
          if (make - 1 > boost[g]) boost[g] = make - 1;
        }
      }

      // Note: the group's life is the largest life of its chains, so that the choice of the representative chain does not matter.
      for (let c = 0; c < chains; c++) if (life[c] > top[group[c]]) top[group[c]] = life[c];
      for (let c = 0; c < chains; c++) if (group[c] === c && top[c] > SETTLED && top[c] < 1 - SETTLED) proto(board, c);
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        const f = c * stride + offset;
        out[f + 6] = bar1[g] / LEVELS;
        out[f + 7] = bar2[g] / LEVELS;
        out[f + 8] = eyes[g] < 2 ? bar2[g] / LEVELS : 0;
        out[f + 9] = eyes[g] === 0 ? bar1[g] / LEVELS : 0;
        if (!total[g]) continue;
        out[f] = Math.min(DEPTH_CAP, best1[g]) / DEPTH_CAP;
        out[f + 1] = Math.min(DEPTH_CAP, best2[g]) / DEPTH_CAP;
        out[f + 2] = Math.min(COMPONENT_CAP, comp2[g]) / COMPONENT_CAP;
        out[f + 3] = hole[g];
        out[f + 4] = Math.min(EYE_CAP, Math.max(0, total[g] + delta[g])) / EYE_CAP;
        out[f + 5] = Math.min(EYE_CAP, total[g] + boost[g]) / EYE_CAP;
      }
    }

    return { width, names, fill };
  },
});
