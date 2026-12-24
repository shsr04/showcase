/**
 * Layer L14, the percolation trigger of an invasion (approach #14 of the road to 95; kind: move prior).
 * The text watches the open share of each large opponent Voronoi basin against the site-percolation threshold of the square lattice
 * (0.5927): while the share of open sites is below the threshold but near it, stones are still spaced widely enough for an
 * open path from the basin's edge to its middle, and an invasion along that path can still live; above it the open sites percolate
 * freely, and well below it the basin is sealed. This layer reads the parts the prior can afford:
 * 1. the basin: the step-distance Voronoi cell of the opponent (sources are its live stones, walking through empty points only, stones
 *    of any other chain are walls); an empty point belongs to it when the opponent's nearest source is strictly nearer than the mover's.
 *    A basin is a connected set of such points together with the live opponent stones it touches. Ties belong to no basin, so no scan order enters.
 * 2. the open share of a basin: its empty points that the opponent does not own strongly (`quick.own`, in the opponent's direction,
 *    below `OWN_STRONG`) over all its points, stones included. A basin with fewer than `MIN_CELL` points is not large and shows nothing.
 * 3. the border distance: steps through the basin from the nearest basin point that touches a point outside it (the board's edge is no border).
 * The middle of a basin is the set of its open empty points with the greatest border distance (a set, so that no tie is broken by scan order).
 * An open path leads from an open point on the border through open points to the middle; it is shortest when its length equals the
 * least over the basin of (steps from the border plus steps to the middle) through open points, bounded by `PATH_CAP`.
 * Features per point, mover-relative and colour-invariant. All are zero outside a large opponent basin, on stones, and on empty points that the
 * opponent owns strongly (not open). Three of the four are sparse by design: dense features were fitted with large weights that flattened the
 * base prior (a first reading with the share minus threshold and the border distance on every open point of a basin raised the prior regret
 * from 0.0915 to 0.0926 and the top-1 regret from 0.0656 to 0.0695):
 * 0. at the middle only: the open share of the basin minus `PERCOLATION` (the starting constant, to be fitted: 0.5927 holds for infinite lattices);
 * 1. the point lies on a shortest open path from the border to the middle (1 or 0);
 * 2. the point is an open point at border distance 1, the ring just inside the border (1 or 0);
 * 3. at the middle only: the window of the text, a triangle of the basin's open share that is 1 at the threshold, falls to 0 `WINDOW` below it and is 0 above it.
 * Readings the text leaves open:
 * - the Ising marginals p_i (#13) are the stack's own `quick.own`; the susceptibility chi_i is not available, so the "highest-susceptibility
 *   interior vertex" becomes the middle set (the deepest open points) and the shortest-open-path points, and the Voronoi basins of #10 are the unweighted step cells above
 *   (no handicap by life; chains below `LIVE_MIN` life are no sources);
 * - the threshold 0.5927 is a named starting constant; the window [0.50, 0.59) of the text is `WINDOW` below it.
 * Cost: two breadth-first searches for the cells, one labelling, three searches inside the basins, every point visited at most once per search, no allocation.
 */
const PERCOLATION = 0.5927;
const WINDOW = 0.1;
const OWN_STRONG = 0.5;
const LIVE_MIN = 0.5;
const MIN_CELL = 8;
const PATH_CAP = 8;
const UNSEEN = -1;

export const L14 = Object.freeze({
  id: 'L14',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['open share of the opponent basin minus the percolation threshold', 'on a shortest open path to the basin middle', 'distance to the basin border',
      'open share in the window below the threshold'];
    const width = names.length;
    const queue = new Int16Array(n);
    const stack = new Int16Array(n);
    const dMe = new Int8Array(n);
    const dOpp = new Int8Array(n);
    const inCell = new Uint8Array(n);
    const open = new Uint8Array(n);
    const comp = new Int16Array(n);
    const compSize = new Int16Array(n + 1);
    const compOpen = new Int16Array(n + 1);
    const compDeep = new Int8Array(n + 1);
    const compBest = new Int16Array(n + 1);
    const border = new Int8Array(n);
    const fromEdge = new Int8Array(n);
    const fromMid = new Int8Array(n);

    /** Step distance from the live stones of `color`, through empty points; `UNSEEN` where not reached. */
    function reach(board, life, chainOf, color, d) {
      let tail = 0;
      for (let p = 0; p < n; p++) {
        d[p] = UNSEEN;
        if (board[p] === color && life[chainOf[p]] >= LIVE_MIN) { d[p] = 0; queue[tail++] = p; }
      }
      for (let head = 0; head < tail; head++) {
        const p = queue[head];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || board[q] || d[q] !== UNSEEN) continue;
          d[q] = d[p] + 1;
          queue[tail++] = q;
        }
      }
    }

    /** Spreads `d` from the points already set to 0 (listed in the queue) over the points where `ok` is 1, to at most `cap` steps. */
    function spread(d, ok, tail, cap) {
      for (let head = 0; head < tail; head++) {
        const p = queue[head];
        if (d[p] >= cap) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !ok[q] || d[q] !== UNSEEN) continue;
          d[q] = d[p] + 1;
          queue[tail++] = q;
        }
      }
    }

    function fill(board, toMove, quick, last, out, stride, offset) {
      const { own, life, chainOf } = quick;
      const opp = 3 - toMove;
      const sign = opp === 1 ? 1 : -1;
      for (let p = 0; p < n; p++) for (let j = 0; j < width; j++) out[p * stride + offset + j] = 0;
      reach(board, life, chainOf, toMove, dMe);
      reach(board, life, chainOf, opp, dOpp);
      // Note: a basin point is a live opponent stone or an empty point strictly nearer to the opponent than to the mover.
      let any = false;
      for (let p = 0; p < n; p++) {
        comp[p] = -1;
        inCell[p] = 0;
        if (board[p]) inCell[p] = board[p] === opp && dOpp[p] === 0 ? 1 : 0;
        else inCell[p] = dOpp[p] !== UNSEEN && (dMe[p] === UNSEEN || dOpp[p] < dMe[p]) ? 1 : 0;
        if (inCell[p]) any = true;
        open[p] = !board[p] && inCell[p] && sign * own[p] < OWN_STRONG ? 1 : 0;
      }
      if (!any) return;
      let cells = 0;
      for (let p = 0; p < n; p++) {
        if (comp[p] >= 0 || !inCell[p]) continue;
        let top = 0;
        let size = 0;
        let free = 0;
        stack[top++] = p;
        comp[p] = cells;
        while (top > 0) {
          const v = stack[--top];
          size++;
          free += open[v];
          for (let k = v * 4; k < v * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || comp[q] >= 0 || !inCell[q]) continue;
            comp[q] = cells;
            stack[top++] = q;
          }
        }
        compSize[cells] = size;
        compOpen[cells] = free;
        compDeep[cells] = 0;
        compBest[cells++] = 32767;
      }
      // Note: the border distance starts at the basin points that touch a point outside the basin.
      let tail = 0;
      for (let p = 0; p < n; p++) {
        border[p] = UNSEEN;
        if (!inCell[p]) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && !inCell[q]) { border[p] = 0; queue[tail++] = p; break; }
        }
      }
      spread(border, inCell, tail, n);
      // Note: the middle is every open point at the greatest border distance of its basin; with a border depth of 0 the basin has no interior.
      for (let p = 0; p < n; p++) {
        if (open[p] && border[p] > compDeep[comp[p]]) compDeep[comp[p]] = border[p];
      }
      tail = 0;
      for (let p = 0; p < n; p++) { fromEdge[p] = UNSEEN; if (open[p] && border[p] === 0) { fromEdge[p] = 0; queue[tail++] = p; } }
      spread(fromEdge, open, tail, PATH_CAP);
      tail = 0;
      for (let p = 0; p < n; p++) {
        fromMid[p] = UNSEEN;
        if (open[p] && compDeep[comp[p]] > 0 && border[p] === compDeep[comp[p]]) { fromMid[p] = 0; queue[tail++] = p; }
      }
      spread(fromMid, open, tail, PATH_CAP);
      for (let p = 0; p < n; p++) {
        if (!open[p] || fromEdge[p] === UNSEEN || fromMid[p] === UNSEEN) continue;
        const c = comp[p];
        if (fromEdge[p] + fromMid[p] < compBest[c]) compBest[c] = fromEdge[p] + fromMid[p];
      }
      for (let p = 0; p < n; p++) {
        if (board[p] || !inCell[p]) continue;
        const c = comp[p];
        if (compSize[c] < MIN_CELL) continue;
        const share = compOpen[c] / compSize[c];
        const f = p * stride + offset;
        // Note: a point that the opponent owns strongly is no invasion point, so every feature is zero there.
        if (!open[p]) continue;
        const middle = compDeep[c] > 0 && border[p] === compDeep[c];
        if (middle) out[f] = share - PERCOLATION;
        if (fromEdge[p] !== UNSEEN && fromMid[p] !== UNSEEN && fromEdge[p] + fromMid[p] === compBest[c]) out[f + 1] = 1;
        if (border[p] === 1) out[f + 2] = 1;
        const below = PERCOLATION - share;
        if (middle && below >= 0 && below < WINDOW) out[f + 3] = 1 - below / WINDOW;
      }
    }

    return { width, names, fill };
  },
});
