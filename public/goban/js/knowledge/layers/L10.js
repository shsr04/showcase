/**
 * Layer L10, weighted Voronoi cells of the stones (approach #10 of the road to 95; kind: point feature).
 * Every stone is a source with a distance handicap by its weakness: `HANDICAP * (1 - life)` steps, so a safe chain
 * has none and a chain of life 0 starts `HANDICAP` steps behind. For each colour a distance field is computed over
 * the grid: the least over its stones of handicap plus the number of steps, walking through empty points (the stones
 * of the other colour are walls). A point belongs to the weighted Voronoi cell of the colour that reaches it first.
 * Ties are shared, never broken by scan order: an exact tie belongs to no colour.
 * Features per point, Black-positive (all points are written on every call; stones get zeros). Let the lead be the
 * distance to the nearest White source minus the one to the nearest Black source, squashed by tanh, and `own` the walk owner:
 * 1. a contested flag: the nearest sources of the two colours are nearly tied (a point on a Voronoi edge between a
 *    Black and a White cell), signed by the side to move, so that it reads "the border point is the mover's";
 * 2. the edge thickness: the share of the point's neighbours that belong to the other colour's cell, signed by owner
 *    (a Delaunay edge is read as two cells that touch, so this is large where the cells touch along a long front);
 * 3. the lead where the walk is unsure: lead times (1 - |own|);
 * 4. the lead against the walk: lead times |own| where the two disagree in sign, else 0;
 * 5. the size of an uncontested cell, signed by owner: the connected empty points of one colour owner (stones count
 *    zero) that touch no point of the other colour or of a tie, over `CELL_NORM`, capped at `CELL_CAP`.
 * Earlier rounds also held the plain lead, the plain cell size and the front length over the cell size; the fit gave them
 * no weight or no gain, and they were dropped.
 * Readings the text leaves open, since the layer context has no meta-groups and no potential field; `own` is used as the stack's judgement of the point:
 * - the metric is the step count of the grid (L1 on the empty board) with an additive handicap linear in (1 - life)
 *   in place of the logarithm of the liberty count, since `life` is already the strength measure of the stack;
 * - a "cell" is the connected area of one colour's owned empty points, not the cell of a single stone, since a
 *   per-stone cell needs a tie rule that would depend on the scan order;
 * - the two nearest sources are taken as the nearest of each colour;
 * - no Delaunay graph is built; the per-point thickness feature stands in for the necks, and no move ranking is made.
 * Pure function of the position, no colour labels: the colour swap negates the features and the board symmetries map them.
 */
const HANDICAP = 3;
const DIST_CAP = 16;
const SQUASH = 4;
const TIE_BAND = 1;
const CELL_NORM = 20;
const CELL_CAP = 1.5;
const UNREACHED = 1e9;
const EXACT = 1e-9;

export const L10 = Object.freeze({
  id: 'L10',
  kind: 'point',
  create(ctx) {
    const { n, nbr, chainOf, life, own } = ctx;
    const names = ['contested point (mover)', 'cell edge thickness', 'lead where the walk is unsure', 'lead against the walk', 'uncontested cell size'];
    const width = names.length;
    const dist = [null, new Float64Array(n), new Float64Array(n)];
    const side = new Int8Array(n);
    const comp = new Int16Array(n);
    const compSize = new Int16Array(n + 1);
    const stack = new Int16Array(n);
    const compFront = new Int16Array(n + 1);

    /** Fills `d` with the handicapped step distance from the stones of `color`, walking through empty points only. */
    function spread(board, color, d) {
      for (let p = 0; p < n; p++) d[p] = board[p] === color ? HANDICAP * (1 - life[chainOf[p]]) : UNREACHED;
      // Note: sweeps alternate in direction and stop when nothing improves; n sweeps is a hard cap.
      for (let sweep = 0; sweep < n; sweep++) {
        let changed = false;
        for (let i = 0; i < n; i++) {
          const p = sweep & 1 ? n - 1 - i : i;
          if (board[p]) continue;
          let best = d[p];
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || board[q] === 3 - color) continue;
            const v = d[q] + 1;
            if (v < best) best = v;
          }
          if (best < d[p]) { d[p] = best; changed = true; }
        }
        if (!changed) break;
      }
    }

    function fill(board, toMove, out, stride, offset) {
      const dB = dist[1];
      const dW = dist[2];
      spread(board, 1, dB);
      spread(board, 2, dW);
      const mover = toMove === 1 ? 1 : -1;
      for (let p = 0; p < n; p++) {
        comp[p] = -1;
        if (board[p]) { side[p] = 0; continue; }
        const a = dB[p] < DIST_CAP ? dB[p] : DIST_CAP;
        const b = dW[p] < DIST_CAP ? dW[p] : DIST_CAP;
        side[p] = b - a > EXACT ? 1 : a - b > EXACT ? -1 : 0;
      }
      // Note: cells are labelled by flood fill over empty points of one owner; a stack of n entries is never exceeded.
      let cells = 0;
      for (let p = 0; p < n; p++) {
        if (comp[p] >= 0 || board[p] || !side[p]) continue;
        let top = 0;
        let size = 0;
        stack[top++] = p;
        comp[p] = cells;
        while (top > 0) {
          const v = stack[--top];
          size++;
          for (let k = v * 4; k < v * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || comp[q] >= 0 || board[q] || side[q] !== side[p]) continue;
            comp[q] = cells;
            stack[top++] = q;
          }
        }
        compSize[cells++] = size;
      }
      for (let c = 0; c < cells; c++) compFront[c] = 0;
      for (let p = 0; p < n; p++) {
        if (comp[p] < 0) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && !board[q] && side[q] !== side[p]) compFront[comp[p]]++;
        }
      }
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        out[f] = 0; out[f + 1] = 0; out[f + 2] = 0; out[f + 3] = 0; out[f + 4] = 0;
        if (board[p]) continue;
        const a = dB[p] < DIST_CAP ? dB[p] : DIST_CAP;
        const b = dW[p] < DIST_CAP ? dW[p] : DIST_CAP;
        const lead = b - a;
        const squashed = Math.tanh(lead / SQUASH);
        const walk = own[p];
        if (a < DIST_CAP && b < DIST_CAP && Math.abs(lead) < TIE_BAND) out[f] = mover * (1 - Math.abs(lead) / TIE_BAND);
        out[f + 2] = squashed * (1 - Math.abs(walk));
        out[f + 3] = squashed * (squashed * walk < 0 ? Math.abs(walk) : 0);
        const s = side[p];
        if (!s) continue;
        let foe = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && side[q] === -s) foe++;
        }
        if (foe) out[f + 1] = (s * foe) / 4;
        const c = comp[p];
        if (!compFront[c]) out[f + 4] = (s * Math.min(compSize[c] / CELL_NORM, CELL_CAP));
      }
    }

    return { width, names, fill };
  },
});
