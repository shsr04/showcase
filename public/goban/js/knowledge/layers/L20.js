/**
 * Layer L20, trajectory grammar pruning (approach #20 of the road to 95; kind: move prior). Linguistic Geometry says that a tactical
 * fight is a short string of forcing moves that a small grammar can generate; moves outside every such string are pruned.
 * This layer does not search: it reads the grammar one step deep for every short chain and writes the result as per-move features.
 * Readings the text leaves open (all chosen as the simplest):
 *  1. Active trajectory: a chain with one liberty (capture or extension: the "snap" and "save" productions), or a chain with two
 *     liberties for which an atari is a valid "ladder" production. The attacker plays atari at one liberty `a`; the chain extends
 *     through the other liberty `b`; the production is valid when the extended chain then has at most two liberties (the line
 *     stays forced). The liberties of an extension are the empty neighbours of `b` (without `a`), plus the other liberties of
 *     every friendly chain that `b` joins, plus two for a foe neighbour of `b` in atari (a breaker by capture); overlaps are ignored.
 *  2. A chain in atari "escapes" when its extension keeps three liberties or more; the capture of such a chain is urgent, of any
 *     other chain slow, and the extension of an own chain in atari is a save when it escapes and futile otherwise.
 *  3. A capture that leaves the capturing stone with at most one liberty is a snap (the grammar's capture-then-recapture).
 *  4. An atari on a two-liberty chain whose extension gets out is loose (it starts no trajectory).
 *  5. Pruning: a point outside every trajectory while one is active gets a flag, and a second flag when an urgent trajectory
 *     (a chain in atari that can escape, of either side) is active. The weights decide how hard the prune is.
 *  6. Not read: throw-in and connect (the eye-space shapes of L04 cover it), ladder paths of more than one step (the cost budget
 *     of a prior), ko. The "number of active trajectories" of the text is not a feature: it is the same at every point of a
 *     position, so a softmax over the moves cannot use it.
 * Features are mover-relative and colour-invariant; no state is kept between calls, scratch arrays are made once in `create`.
 */
// Note: an extension that keeps at most this many liberties keeps the line forced.
const FORCED_LIBS = 2;
// Note: the liberties that capturing an attacking neighbour in atari gives to the extension.
const BREAK_LIBS = 2;
// Note: chains with more liberties than this take no part in the grammar.
const MAX_LIBS = 2;
// Note: bits of the tag of an empty point, one per production of the grammar.
const LADDER = 1;
const URGENT = 2;
const SLOW = 4;
const SAVE = 8;
const FUTILE = 16;
const THREAT = 32;
const LOOSE = 64;
const SNAP = 128;

export const L20 = Object.freeze({
  id: 'L20',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['valid ladder atari on a chain of the foe', 'capture of a chain in atari that could escape',
      'capture of a chain in atari that is caught anyway', 'extension of an own chain in atari that escapes',
      'extension of an own chain in atari that is futile', 'liberty of an own chain under a valid ladder atari', 'atari on a chain that extends out of it',
      'capture that leaves the capturing stone in atari',
      'outside every active trajectory', 'outside while a chain of the mover in atari could escape or a chain of the foe could'];
    const width = names.length;
    // Note: per chain, the (at most two) liberties found by one pass over the empty points.
    const libCount = new Uint8Array(n);
    const libOf = new Int16Array(2 * n);
    const active = new Int16Array(n);
    const tag = new Uint8Array(n);

    /** Liberties of the chain `c` of colour `col` after it extends at `b` while the foe holds `a`. */
    function extension(board, quick, c, col, a, b) {
      const { chainOf, chainLibs } = quick;
      let libs = 0;
      for (let k = b * 4, e = k + 4; k < e; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        const v = board[q];
        if (v === 0) {
          if (q !== a) libs++;
          continue;
        }
        const d = chainOf[q];
        if (d === c) continue;
        let dup = false;
        for (let j = b * 4; j < k; j++) if (nbr[j] >= 0 && board[nbr[j]] && chainOf[nbr[j]] === d) dup = true;
        if (dup) continue;
        if (v === col) libs += chainLibs[d] - 1;
        else if (chainLibs[d] === 1) libs += BREAK_LIBS;
      }
      return libs;
    }

    /** Liberties of a stone of colour `taker` that captures the chain `c` (one liberty, at `l`), counted without overlaps. */
    function afterCapture(board, quick, c, taker, l) {
      const { chainOf, chainLibs } = quick;
      let libs = 0;
      for (let k = l * 4, e = k + 4; k < e; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (!board[q]) { libs++; continue; }
        const d = chainOf[q];
        if (d === c) { libs++; continue; }
        let dup = false;
        for (let j = l * 4; j < k; j++) if (nbr[j] >= 0 && board[nbr[j]] && chainOf[nbr[j]] === d) dup = true;
        if (dup) continue;
        if (board[q] === taker) libs += chainLibs[d] - 1;
        else if (chainLibs[d] === 1) libs += BREAK_LIBS;
      }
      return libs;
    }

    function fill(board, toMove, quick, last, out, stride, offset) {
      const { chainOf, chainLibs, chainColor } = quick;
      libCount.fill(0);
      tag.fill(0);
      let na = 0;
      for (let p = 0; p < n; p++) {
        if (board[p]) continue;
        for (let k = p * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const c = chainOf[q];
          if (chainLibs[c] > MAX_LIBS) continue;
          let dup = false;
          for (let j = p * 4; j < k; j++) if (nbr[j] >= 0 && board[nbr[j]] && chainOf[nbr[j]] === c) dup = true;
          if (dup) continue;
          if (libCount[c] === 0) active[na++] = c;
          if (libCount[c] < 2) libOf[c * 2 + libCount[c]++] = p;
        }
      }
      let trajectories = 0;
      let urgent = 0;
      for (let i = 0; i < na; i++) {
        const c = active[i];
        const col = chainColor[c];
        const mine = col === toMove;
        if (chainLibs[c] === 1 && libCount[c] === 1) {
          trajectories++;
          const l = libOf[c * 2];
          const escapes = extension(board, quick, c, col, -1, l) > FORCED_LIBS;
          // Note: the bits are set once per chain and point, so the order of the chains does not matter.
          if (escapes) urgent++;
          if (mine) tag[l] |= escapes ? SAVE : FUTILE;
          else {
            tag[l] |= escapes ? URGENT : SLOW;
            if (afterCapture(board, quick, c, toMove, l) <= 1) tag[l] |= SNAP;
          }
        } else if (chainLibs[c] === 2 && libCount[c] === 2) {
          let valid = false;
          for (let s = 0; s < 2; s++) {
            const a = libOf[c * 2 + s];
            const b = libOf[c * 2 + 1 - s];
            if (extension(board, quick, c, col, a, b) > FORCED_LIBS) {
              if (!mine) tag[a] |= LOOSE;
              continue;
            }
            valid = true;
            if (mine) tag[a] |= THREAT; else tag[a] |= LADDER;
          }
          if (mine && valid) { tag[libOf[c * 2]] |= THREAT; tag[libOf[c * 2 + 1]] |= THREAT; }
          if (valid) trajectories++;
        }
      }
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        const t = board[p] ? 0 : tag[p];
        const outside = trajectories > 0 && !board[p] && !t ? 1 : 0;
        out[f] = t & LADDER ? 1 : 0;
        out[f + 1] = t & URGENT ? 1 : 0;
        out[f + 2] = t & SLOW ? 1 : 0;
        out[f + 3] = t & SAVE ? 1 : 0;
        out[f + 4] = t & FUTILE ? 1 : 0;
        out[f + 5] = t & THREAT ? 1 : 0;
        out[f + 6] = t & LOOSE ? 1 : 0;
        out[f + 7] = t & SNAP ? 1 : 0;
        out[f + 8] = outside;
        out[f + 9] = urgent > 0 ? outside : 0;
      }
    }

    return { width, names, fill };
  },
});
