/**
 * Layer L03, ladders, snapbacks and ladder breakers (approach #3 of the road to 95; kind: move prior). For every point it writes
 * mover-relative features that need only a short, bounded trace of forced lines, not the full reader (reading.js). The mover is the
 * side to move, the foe the other side; nothing depends on a colour label, so a colour swap gives the same numbers and a board
 * symmetry maps them point to point.
 *
 * A ladder trace works on scratch copies of the board. The runner chain is in atari and extends to its only liberty; with three
 * liberties or more (or a capture next to it) it escapes, in atari again it is caught, with two liberties the attacker plays atari
 * from either liberty and the line goes on. Every step of the runner is forced; the attacker's choice between its two ataris is a
 * real choice only when both leave the runner in the game, and then it counts as a step: at most `CHOICE_LIMIT` (5) along a line,
 * while the forced steps run to `LADDER_STEPS`. A trace that reaches a limit or `TRACE_NODES` nodes counts as unknown and writes
 * nothing.
 *
 * Features (a mover chain with two liberties is "doomed" when a ladder or a short net of ataris captures it with the foe to move):
 * 0 saves a doomed chain: the point is a liberty of a doomed mover chain and the chain, extended there, is no longer captured;
 * 1 doomed still: the same liberty, but the chain stays captured after the extension;
 * 2 snapback throw-in: the point is a liberty of a foe chain with two liberties, the mover stone there (no capture, at most
 *   `SNAP_SIZE` stones, one liberty) is taken by the foe, and the foe chain that took it can then be captured by playing in the
 *   emptied place, with more stones than were thrown in.
 *
 * What the first readings tried and dropped (gate 1, out of fold): the ladder atari that works or fails on a foe chain with two
 * liberties, the extension of a mover chain in atari into a working or a lost ladder, verified ladder breakers (mover stones on
 * the corridor of a doomed chain that turn the ladder into an escape), a flag for chains that no ladder captures, and the stakes
 * of each. Together they raised the prior regret (0.0915 to 0.0929) while the cross-entropy to the playout values fell: the base
 * prior already ranks every atari and every save high, and a ladder verdict does not separate the good ones from the others.
 *
 * Readings the text leaves open (19x19 and area units translated to 9x9 and the Japanese referee):
 * - the text's lambda=1 proof-number search is a plain depth-first trace here, since the branching is at most two;
 * - a runner escapes when it reaches three liberties or when an attacker chain next to it, or next to its extension point, has one
 *   liberty (the runner captures instead of extending); captures by the attacker and ko are not read;
 * - a chain with exactly two liberties is the unsettled block of the text; chains with three liberties are not traced;
 * - the latent credits for remote breakers and the exact values of the text become the weights the fit gives these features.
 */
const LADDER_STEPS = 16;
const CHOICE_LIMIT = 5;
const TRACE_NODES = 80;
const SNAP_SIZE = 2;
const STAMP_LIMIT = 2000000000;

export const L03 = Object.freeze({
  id: 'L03',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['extension saves a ladder-doomed chain', 'extension of a doomed chain still caught', 'snapback throw-in'];
    const width = names.length;
    const POOL = 2 * LADDER_STEPS + 5;
    const pool = [];
    for (let i = 0; i < POOL; i++) pool.push(new Uint8Array(n));
    // Note: scan keeps the stones of the chain it reads in stk from `base`; the runner chain sits at 0, helper reads at n.
    const stk = new Int16Array(2 * n);
    const seen = new Int32Array(n);
    const libSeen = new Int32Array(n);
    const chainDone = new Int32Array(n);
    const sac = new Int16Array(SNAP_SIZE + 1);
    let stamp = 0;
    let doneStamp = 0;
    let sN = 0;
    let sLibs = 0;
    let sL0 = -1;
    let sL1 = -1;
    let nodes = 0;
    let capped = false;

    /** Reads the chain of `p0` on `b`: stones into stk from `base`, liberties counted up to `lim` (a full read when lim is large). */
    function scan(b, p0, lim, base) {
      const color = b[p0];
      if (++stamp > STAMP_LIMIT) { seen.fill(0); libSeen.fill(0); stamp = 1; }
      stk[base] = p0;
      seen[p0] = stamp;
      let cnt = 1;
      let libs = 0;
      sL0 = -1;
      sL1 = -1;
      for (let i = 0; i < cnt; i++) {
        const p = stk[base + i];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0) continue;
          const v = b[q];
          if (v === 0) {
            if (libSeen[q] !== stamp) {
              libSeen[q] = stamp;
              if (libs === 0) sL0 = q; else if (libs === 1) sL1 = q;
              libs++;
            }
          } else if (v === color && seen[q] !== stamp) { seen[q] = stamp; stk[base + cnt++] = q; }
        }
        if (libs >= lim) break;
      }
      sN = cnt;
      sLibs = libs;
    }

    /** True when the stone at `q` has two empty neighbours, so its chain has at least two liberties. */
    function roomy(b, q) {
      let free = 0;
      for (let k = q * 4; k < q * 4 + 4; k++) if (nbr[k] >= 0 && !b[nbr[k]]) free++;
      return free >= 2;
    }

    /** True when an attacker chain next to a runner stone in stk[0..rn) or next to `e` has at most one liberty on `b`. */
    function weak(b, rn, att, e) {
      for (let i = 0; i < rn; i++) {
        const p = stk[i];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && b[q] === att && !roomy(b, q)) { scan(b, q, 2, n); if (sLibs <= 1) return true; }
        }
      }
      for (let k = e * 4; k < e * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && b[q] === att && !roomy(b, q)) { scan(b, q, 2, n); if (sLibs <= 1) return true; }
      }
      return false;
    }

    /**
     * The attacker plays atari at `a` against the runner chain of `rp` (two liberties on pool[d]) and the runner makes its forced reply.
     * Returns 0 when the attacker's stone is itself in atari or the runner escapes, 1 when the runner is captured, 2 when the line goes
     * on: the runner chain then has two liberties on pool[d + 2].
     */
    function step(d, rp, a) {
      if (++nodes > TRACE_NODES) { capped = true; return 0; }
      const b = pool[d];
      const nb = pool[d + 1];
      nb.set(b);
      const run = b[rp];
      nb[a] = 3 - run;
      if (!roomy(nb, a)) { scan(nb, a, 2, n); if (sLibs < 2) return 0; }
      scan(nb, rp, 99, 0);
      if (sLibs !== 1) return sLibs === 0 ? 1 : 0;
      const e = sL0;
      if (weak(nb, sN, 3 - run, e)) return 0;
      const rb = pool[d + 2];
      rb.set(nb);
      rb[e] = run;
      scan(rb, e, 3, 0);
      if (sLibs >= 3) return 0;
      return sLibs <= 1 ? 1 : 2;
    }

    /**
     * The runner chain of `rp` has two liberties on pool[d] and the attacker moves; `ch` real choices were made on the way. Returns 1
     * when some line captures it. A choice is real when both ataris leave the runner in the game; it counts as a step.
     */
    function hunt(d, rp, ch) {
      if (d + 4 >= POOL) { capped = true; return 0; }
      scan(pool[d], rp, 99, 0);
      if (sLibs !== 2) return sLibs <= 1 ? 1 : 0;
      const l0 = sL0;
      const l1 = sL1;
      const c0 = step(d, rp, l0);
      if (c0 === 1) return 1;
      const c1 = step(d, rp, l1);
      if (c1 === 1) return 1;
      if (c0 !== 2 && c1 !== 2) return 0;
      const next = c0 === 2 && c1 === 2 ? ch + 1 : ch;
      if (next > CHOICE_LIMIT) { capped = true; return 0; }
      if (c0 === 2) {
        step(d, rp, l0);
        if (hunt(d + 2, rp, next)) return 1;
      }
      if (c1 === 2) {
        if (c0 === 2) step(d, rp, l1);
        return hunt(d + 2, rp, next);
      }
      return 0;
    }

    /** Snapback test for a mover throw-in at `a` on pool[0]: true when the foe chain that takes the stone is then captured with a gain. */
    function snapback(a, mover) {
      const t = pool[1];
      t.set(pool[0]);
      t[a] = mover;
      scan(t, a, 2, 0);
      if (sLibs !== 1 || sN > SNAP_SIZE) return false;
      const q = sL0;
      const thrown = sN;
      for (let i = 0; i < thrown; i++) { sac[i] = stk[i]; t[stk[i]] = 0; }
      t[q] = 3 - mover;
      scan(t, q, 3, 0);
      if (sLibs !== 1 || sN <= thrown) return false;
      const r = sL0;
      for (let i = 0; i < thrown; i++) if (sac[i] === r) return true;
      return false;
    }

    /** True when a mover stone at `a` would capture a foe chain (some neighbouring foe chain has this single liberty). */
    function captures(quick, board, a, foe) {
      const { chainOf, chainLibs } = quick;
      for (let k = a * 4; k < a * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && board[q] === foe && chainLibs[chainOf[q]] === 1) return true;
      }
      return false;
    }

    /** Foe chain with the two liberties l0, l1 (set by the caller's scan): the throw-ins among them. */
    function foeTwo(quick, board, out, stride, offset, mover) {
      const l0 = sL0;
      const l1 = sL1;
      pool[0].set(board);
      for (let i = 0; i < 2; i++) {
        const a = i ? l1 : l0;
        if (captures(quick, board, a, 3 - mover)) continue;
        if (snapback(a, mover)) out[a * stride + offset + 2] = 1;
      }
    }

    /** Mover chain of `rp` with two liberties l0, l1: when a ladder dooms it, what an extension at each liberty does. */
    function moverTwo(board, rp, out, stride, offset, mover) {
      const l0 = sL0;
      const l1 = sL1;
      pool[0].set(board);
      nodes = 0;
      capped = false;
      if (!hunt(0, rp, 0) || capped) return;
      for (let i = 0; i < 2; i++) {
        const q = i ? l1 : l0;
        const nb = pool[1];
        nb.set(board);
        nb[q] = mover;
        scan(nb, q, 3, 0);
        let saved = sLibs >= 3;
        if (sLibs === 2) {
          nodes = 0;
          capped = false;
          const r = hunt(1, rp, 0);
          if (capped) continue;
          saved = !r;
        }
        out[q * stride + offset + (saved ? 0 : 1)] = 1;
      }
    }

    function fill(board, toMove, quick, last, out, stride, offset) {
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        for (let j = 0; j < width; j++) out[f + j] = 0;
      }
      const { chainOf, chainLibs } = quick;
      if (++doneStamp > STAMP_LIMIT) { chainDone.fill(0); doneStamp = 1; }
      for (let p = 0; p < n; p++) {
        const v = board[p];
        if (!v) continue;
        const c = chainOf[p];
        if (chainLibs[c] !== 2 || chainDone[c] === doneStamp) continue;
        chainDone[c] = doneStamp;
        scan(board, p, 3, 0);
        if (sLibs !== 2) continue;
        if (v === toMove) moverTwo(board, p, out, stride, offset, toMove);
        else foeTwo(quick, board, out, stride, offset, toMove);
      }
    }

    return { width, names, fill };
  },
});
