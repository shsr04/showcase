/**
 * Layer L24, the spacing of the opening (approach #24 of the road to 95, reaction-diffusion; kind: move prior).
 * The text integrates a Gray-Scott system pinned at the stones. Its stationary pattern is a Turing wave: every stone activates the
 * points near it and inhibits the points at medium range, so the best-spaced points are the maxima of the field. Integrating the
 * system at every expanded node is far too dear, so this layer takes its two visible parts: the field of a stone is the difference
 * of two Gaussians of the squared board distance (activator of width `ACT_SIGMA`, inhibitor of width `INH_SIGMA` and weight
 * `INH_WEIGHT`), and the reaction term `u v^2` is read as a saturation: the field of a colour at a point is the largest kernel value of
 * its stones, not the sum, so a crowd of stones does not pile up (and is never negative).
 * Features per point, mover-relative and colour-invariant, all multiplied by the opening share of the game:
 * 0. the saturated field of the mover's own stones at the point;
 * 1. the saturated field of the opponent's stones at the point.
 * Both are orthogonalized: at every call the part of each field that the generic terms of the prior in `expand` already explain is
 * removed by a least-squares fit over the empty points (basis: a constant, the openness `1 - |own|`, first line, second line,
 * contact with both colours, one, two and three steps from the previous move). The first reading of this layer, the plain sum
 * field with the rank of a point by net field and a local-maximum flag, was fitted with a negative weight on everything that
 * the base prior already prefers, flattened it, and raised the regret; the residual carries only what the base prior lacks.
 * Readings the text leaves open:
 * - 9x9 has no 35-stone opening: the opening share is 1 up to `FULL_UNTIL` stones on the board and falls linearly to 0 at `OPEN_END`
 *   stones (the plies of the opening and the stones on board agree up to captures); from `OPEN_END` the fill is skipped;
 * - the field is the kernel and its saturation, not an integration of the reaction terms;
 * - the kernel is rounded to integers (`UNIT` per 1.0), so the maximum is exact and independent of the order of the stones;
 * - distances are Euclidean on the board grid, no area units are involved;
 * - the rank by net field and the local-maximum flag of the first reading are dropped (no gain, see above).
 * Cost: at most `OPEN_END - 1` stones times 81 table lookups, one 8 by 8 least-squares system, no allocation in `fill`.
 */
const OPEN_END = 20;
const FULL_UNTIL = 8;
const ACT_SIGMA = 1.5;
const INH_SIGMA = 3;
const INH_WEIGHT = 0.5;
const UNIT = 1024;
const RIDGE = 1e-3;
const BASIS = 8;
const RESP = 2;

export const L24 = Object.freeze({
  id: 'L24',
  kind: 'prior',
  create(ctx) {
    const { size, n, nbr } = ctx;
    const names = ['own stones field, residual', 'opponent stones field, residual'];
    const width = names.length;
    const kw = 2 * size - 1;
    const kernel = new Int32Array(kw * kw);
    for (let dx = 1 - size; dx < size; dx++) {
      for (let dy = 1 - size; dy < size; dy++) {
        const d2 = dx * dx + dy * dy;
        const v = Math.exp(-d2 / (2 * ACT_SIGMA * ACT_SIGMA)) - INH_WEIGHT * Math.exp(-d2 / (2 * INH_SIGMA * INH_SIGMA));
        kernel[(dx + size - 1) * kw + dy + size - 1] = Math.round(UNIT * v);
      }
    }
    const px = new Int8Array(n);
    const py = new Int8Array(n);
    const pk = new Int16Array(n);
    for (let p = 0; p < n; p++) {
      px[p] = p % size;
      py[p] = (p - (p % size)) / size;
      pk[p] = px[p] * kw + py[p];
    }
    const own = new Int32Array(n);
    const foe = new Int32Array(n);
    const free = new Int16Array(n);
    const basis = new Float64Array(n * BASIS);
    const resp = new Float64Array(n * RESP);
    const sys = new Float64Array(BASIS * (BASIS + RESP));
    const active = new Int8Array(BASIS);
    const cols = BASIS + RESP;

    function fill(board, toMove, quick, last, out, stride, offset) {
      let stones = 0;
      for (let p = 0; p < n; p++) if (board[p]) stones++;
      if (stones >= OPEN_END) {
        for (let p = 0; p < n; p++) for (let j = 0; j < width; j++) out[p * stride + offset + j] = 0;
        return;
      }
      const share = stones <= FULL_UNTIL ? 1 : (OPEN_END - stones) / (OPEN_END - FULL_UNTIL);
      for (let p = 0; p < n; p++) { own[p] = 0; foe[p] = 0; }
      for (let q = 0; q < n; q++) {
        if (!board[q]) continue;
        const field = board[q] === toMove ? own : foe;
        const base = (size - 1 - px[q]) * kw + (size - 1 - py[q]);
        for (let p = 0; p < n; p++) {
          const v = kernel[base + pk[p]];
          if (v > field[p]) field[p] = v;
        }
      }
      // Note: the basis of the generic prior terms is built for the empty points only.
      const lx = last >= 0 ? px[last] : 0;
      const ly = last >= 0 ? py[last] : 0;
      let m = 0;
      for (let p = 0; p < n; p++) {
        if (board[p]) continue;
        free[m] = p;
        const b = m * BASIS;
        const line = Math.min(px[p], py[p], size - 1 - px[p], size - 1 - py[p]);
        let mine = 0;
        let theirs = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          if (board[q] === toMove) mine = 1; else theirs = 1;
        }
        const dl = last >= 0 ? Math.abs(px[p] - lx) + Math.abs(py[p] - ly) : 0;
        basis[b] = 1;
        basis[b + 1] = 1 - Math.abs(quick.own[p]);
        basis[b + 2] = line === 0 ? 1 : 0;
        basis[b + 3] = line === 1 ? 1 : 0;
        basis[b + 4] = mine * theirs;
        basis[b + 5] = dl === 1 ? 1 : 0;
        basis[b + 6] = dl === 2 ? 1 : 0;
        basis[b + 7] = dl === 3 ? 1 : 0;
        resp[m * RESP] = own[p] / UNIT;
        resp[m * RESP + 1] = foe[p] / UNIT;
        m++;
      }
      // Note: normal equations with a ridge, solved by Gauss-Jordan elimination without pivoting (the ridge keeps the diagonal positive).
      sys.fill(0);
      for (let i = 0; i < m; i++) {
        const b = i * BASIS;
        // Note: most basis entries are zero flags, so only the nonzero ones enter the products; the lower triangle is mirrored below.
        let nz = 0;
        for (let a = 0; a < BASIS; a++) if (basis[b + a]) active[nz++] = a;
        for (let u = 0; u < nz; u++) {
          const a = active[u];
          const ba = basis[b + a];
          for (let v = u; v < nz; v++) sys[a * cols + active[v]] += ba * basis[b + active[v]];
          for (let r = 0; r < RESP; r++) sys[a * cols + BASIS + r] += ba * resp[i * RESP + r];
        }
      }
      for (let a = 0; a < BASIS; a++) for (let c = 0; c < a; c++) sys[a * cols + c] = sys[c * cols + a];
      for (let a = 0; a < BASIS; a++) sys[a * cols + a] += RIDGE;
      for (let c = 0; c < BASIS; c++) {
        const piv = sys[c * cols + c];
        for (let r = 0; r < BASIS; r++) {
          if (r === c) continue;
          const f = sys[r * cols + c] / piv;
          if (!f) continue;
          for (let t = c; t < cols; t++) sys[r * cols + t] -= f * sys[c * cols + t];
        }
      }
      for (let p = 0; p < n; p++) for (let j = 0; j < width; j++) out[p * stride + offset + j] = 0;
      for (let i = 0; i < m; i++) {
        const b = i * BASIS;
        const f = free[i] * stride + offset;
        for (let r = 0; r < RESP; r++) {
          let v = resp[i * RESP + r];
          for (let a = 0; a < BASIS; a++) v -= (basis[b + a] * sys[a * cols + BASIS + r]) / sys[a * cols + a];
          out[f + r] = share * v;
        }
      }
    }

    return { width, names, fill };
  },
});
