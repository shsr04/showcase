/**
 * Layer L17, eikonal wavefronts (approach #17 of the road to 95; kind: point feature).
 * Each colour sends a wave out of its stones over the board: the arrival time T of the wave solves the
 * eikonal equation |grad T| = cost by fast sweeping (upwind quadratic update, four sweep directions per round,
 * rounds repeated until nothing moves, at most `MAX_ROUNDS`), on typed arrays made once. The White solve is the same
 * code as the Black solve, fed with the other colour. Features per empty point, all Black-positive:
 * the squashed lead in arrival time (White's time minus Black's), the contested front (the two times nearly equal)
 * signed by the side to move, the lead relative to the total time, the lead weighted by how soon the first wave arrives,
 * the lead where the walk owner is unsure (times 1 - owner^2) and the lead minus the walk owner, the liberty variant of the lead (see below)
 * and the lead squashed at a sharper scale (the playout owners are near 1 or -1 even for a small lead), plain and where the walk is unsure,
 * the mean lead of the point and its neighbours, and the ridge (the mean time difference of the neighbours minus the own, a discrete Laplacian
 * that is large where the two waves meet in a pocket).
 * Readings the text leaves open, since the layer context has neither the liberty masks of #1 nor the conductance of #5:
 * - the speed is 1 over the cost; the cost of an empty point is 1, of a point held by a stone of the other colour
 *   `1 + OCCUPIED_COST * life`, of an empty point next to such a stone `1 + ADJACENT_COST * the largest life` of them;
 * - the liberty variant (features 6 and 7) takes the strength of a stone from its chain's liberties, `(liberties - 1) / LIBERTIES_FULL` within 0..1,
 *   in place of its life, which does not depend on the life estimate that the walk owner itself rests on;
 * - a stone is a source of its colour from life `SOURCE_LIFE` up; a weaker own stone costs 1 like an empty point;
 * - the contested front has no sign of its own (it is the same for both colours), so it is signed by the side to move,
 *   which a colour swap exchanges;
 * - the Fast Marching Method of the text is replaced by fast sweeping, which solves the same equation on a grid.
 * The features are pure functions of the position without colour labels, so they follow the colour swap and the board symmetries.
 */
const SOURCE_LIFE = 0.2;
const OCCUPIED_COST = 6;
const ADJACENT_COST = 1.5;
const MAX_ROUNDS = 8;
const CONVERGED = 1e-12;
const TIME_CAP = 14;
const LIBERTIES_FULL = 4;
const LEAD_SCALE = 3;
const SHARP_SCALE = 0.7;
const FRONT_WIDTH = 1.5;

export const L17 = Object.freeze({
  id: 'L17',
  kind: 'point',
  create(ctx) {
    const { size, n, nbr, chainOf, chainLibs, life, own } = ctx;
    const names = ['arrival lead', 'contested front for the mover', 'relative arrival lead', 'arrival lead near a stone', 'arrival lead where the walk is unsure', 'arrival lead against the walk', 'liberty lead', 'liberty lead where the walk is unsure', 'sharp arrival lead', 'sharp arrival lead where the walk is unsure', 'neighbourhood arrival lead', 'arrival ridge'];
    const width = names.length;
    // Note: the four axis neighbours by role; -1 marks the edge.
    const left = new Int16Array(n);
    const right = new Int16Array(n);
    const up = new Int16Array(n);
    const down = new Int16Array(n);
    for (let p = 0; p < n; p++) {
      const x = p % size;
      const y = (p - x) / size;
      left[p] = x > 0 ? p - 1 : -1;
      right[p] = x < size - 1 ? p + 1 : -1;
      up[p] = y > 0 ? p - size : -1;
      down[p] = y < size - 1 ? p + size : -1;
    }
    const cost = new Float64Array(n);
    const strength = [new Float64Array(n), new Float64Array(n)];
    const time = [new Float64Array(n), new Float64Array(n)];
    // Note: sweep order of the four directions as row and column steps.
    const rowStep = Int8Array.of(1, 1, -1, -1);
    const colStep = Int8Array.of(1, -1, 1, -1);

    /** Upwind update of point p from the smaller time of each axis. */
    function update(t, p) {
      let a = TIME_CAP;
      let b = TIME_CAP;
      const l = left[p], r = right[p], u = up[p], d = down[p];
      if (l >= 0 && t[l] < a) a = t[l];
      if (r >= 0 && t[r] < a) a = t[r];
      if (u >= 0 && t[u] < b) b = t[u];
      if (d >= 0 && t[d] < b) b = t[d];
      const c = cost[p];
      let v;
      if (a > b) { const s = a; a = b; b = s; }
      // Note: a is now the smaller; the quadratic root holds only while the two differ by less than the cost.
      if (b - a >= c) v = a + c;
      else v = (a + b + Math.sqrt(2 * c * c - (b - a) * (b - a))) / 2;
      if (v < t[p] - CONVERGED) { t[p] = v; return true; }
      return false;
    }

    /** Arrival times of the wave of `color` into `t`: its stones with life from SOURCE_LIFE up are the sources. */
    function solve(board, color, t, st) {
      const foe = 3 - color;
      for (let p = 0; p < n; p++) {
        const v = board[p];
        if (v === color && st[p] >= SOURCE_LIFE) { t[p] = 0; cost[p] = 1; continue; }
        t[p] = TIME_CAP;
        let c = 1;
        if (v === foe) c += OCCUPIED_COST * st[p];
        else if (v === 0) {
          let worst = 0;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && board[q] === foe && st[q] > worst) worst = st[q];
          }
          c += ADJACENT_COST * worst;
        }
        cost[p] = c;
      }
      for (let round = 0; round < MAX_ROUNDS; round++) {
        let moved = false;
        for (let s = 0; s < 4; s++) {
          const dy = rowStep[s], dx = colStep[s];
          for (let i = 0, y = dy > 0 ? 0 : size - 1; i < size; i++, y += dy) {
            for (let j = 0, x = dx > 0 ? 0 : size - 1; j < size; j++, x += dx) {
              const p = y * size + x;
              if (t[p] > 0 && update(t, p)) moved = true;
            }
          }
        }
        if (!moved) break;
      }
    }

    function fill(board, toMove, out, stride, offset) {
      for (let p = 0; p < n; p++) {
        const c = chainOf[p];
        strength[0][p] = board[p] ? life[c] : 0;
        strength[1][p] = board[p] ? Math.max(0, Math.min(1, (chainLibs[c] - 1) / LIBERTIES_FULL)) : 0;
      }
      solve(board, 1, time[0], strength[0]);
      solve(board, 2, time[1], strength[0]);
      const mover = toMove === 1 ? 1 : -1;
      const tb = time[0];
      const tw = time[1];
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        const diff = tw[p] - tb[p];
        const sum = tb[p] + tw[p];
        const z = diff / FRONT_WIDTH;
        out[f] = Math.tanh(diff / LEAD_SCALE);
        out[f + 1] = mover * Math.exp(-z * z);
        out[f + 2] = sum > 0 ? diff / sum : 0;
        out[f + 3] = (Math.tanh(diff / LEAD_SCALE) * (TIME_CAP - Math.min(tb[p], tw[p]))) / TIME_CAP;
        // Note: the walk owner of a stone point is stale at this call, so the two walk features are 0 there.
        const o = board[p] ? 0 : own[p];
        out[f + 4] = board[p] ? 0 : out[f] * (1 - o * o);
        out[f + 5] = board[p] ? 0 : out[f] - o;
        const sharp = Math.tanh(diff / SHARP_SCALE);
        out[f + 8] = sharp;
        out[f + 9] = board[p] ? 0 : sharp * (1 - o * o);
      }
      // Note: the ridge is the mean lead of the neighbours minus the own lead, a discrete Laplacian of the time difference.
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        let around = 0;
        let count = 0;
        let mean = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0) continue;
          around += tw[q] - tb[q];
          mean += out[q * stride + offset];
          count++;
        }
        out[f + 10] = count ? (mean + out[f]) / (count + 1) : out[f];
        out[f + 11] = count ? Math.tanh((around / count - (tw[p] - tb[p])) / LEAD_SCALE) : 0;
      }
      solve(board, 1, tb, strength[1]);
      solve(board, 2, tw, strength[1]);
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        const lead = Math.tanh((tw[p] - tb[p]) / LEAD_SCALE);
        const o = board[p] ? 0 : own[p];
        out[f + 6] = lead;
        out[f + 7] = board[p] ? 0 : lead * (1 - o * o);
      }
    }

    return { width, names, fill };
  },
});
