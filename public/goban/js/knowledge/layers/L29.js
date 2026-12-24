/**
 * Layer L29, atari hygiene (not in the original list of 28; found by the ledger review of 18 December 2026, kind: move prior).
 * The ledger review of 44 blunders of the base found that capture races lost by a tempo are the largest cause (15 of 44): the engine
 * ataris a foe chain while one of its OWN chains is already in atari (the foe captures first), or plays elsewhere instead of saving the
 * own atari chain (ids 11, 69, 193, 494, 238, 275, 95); and moves that leave an own chain in atari are enriched among blunders (23 of
 * 39 non-resign picks against 217 of 550 positions).
 *
 * Everything is mover-relative: the mover is the side to move, the foe the other side; no colour label is read, so a colour swap gives
 * the same numbers and a board symmetry maps them point to point. For every empty point p the layer reads what a move at p does to the
 * mover's chains in atari (one liberty), without copying the board: the group made by p and the mover chains next to it has the
 * liberties of the empty points next to p, of the merged chains (stored for chains with at most two liberties; a chain with three or
 * more keeps at least two after losing p) and of the stones it captures (a foe chain next to p with one liberty is captured). The count
 * is exact for "one liberty" against "two or more". Ko and suicide are not read (a move with no liberty and no capture writes zeros).
 *
 * "Atari left" after p: the mover chains that were in atari before p and still are after it, that is p is not their last liberty with
 * two liberties gained, and p captures no foe chain that touches them. Stones are counted per chain up to `STONE_CAP` (6) each.
 * Features (flags, 0 or 1; 0 where they do not apply):
 * 0. atari left, big: at least `LEFT_BIG` (2) stones of mover chains stay in atari (a failing extension counts as left);
 * 1. self-atari: the group of p is in atari after the move and no chain merged into it was in atari before (new atari by p);
 * 2. counter-atari, big: p puts a foe chain into atari (a neighbouring foe chain with two liberties) while feature 0 is 1, the
 *    pattern of ids 11, 69, 193, 494: the foe captures first.
 *
 * What the first reading had and gate 1 (out of fold, `priorfit.mjs`) removed:
 * - sizes instead of flags (stones / 6 per chain) for features 0 and 2: the fit gave the size-scaled "atari left" a weight near zero
 *   (prior regret gain z 0.7 against z 5.2 for a flag on any stone and z 4.7 for a flag on two stones or more); a single stone in atari
 *   is often a sacrifice and the base prior is as good as the data on it;
 * - "rescue by extension" and "rescue by capture" (the mover chain in atari has two liberties after p, or p captures a foe chain that
 *   touches it): fitted with weights of -0.1 to -0.3, that is the data prefer the rescue slightly less than the base prior already
 *   does (it has `save` and `capture` bonuses), and with them top-1 regret rose (z -2.2). Together with "atari left" they were also
 *   collinear (they add up to the stones in atari);
 * - "greedy capture" and its size: p captures foe chains that cannot escape (a foe move at their last liberty leaves the joined group
 *   with fewer than 2 liberties), as in ids 372 and 374; `quick.life` cannot serve for this, it pins every foe chain in atari to
 *   `doomed` (0.04). The feature marks the blunder picks more often (3 of 39 against 17 of 511) and the fit gave it a clear
 *   cross-entropy gain (z 3.2), but the prior regret rose (z -2.7): a third of such captures are the best move or within 0.01 of it
 *   (often in decided games, where every move wins), so a penalty lifts the mass of average moves. Scaling it by the closeness of the game needs
 *   the margin (komi), which `fill` does not get and a colour swap does not keep; scaling by the plies or by the undecided points did
 *   not help. It stays out until `fill` can see the lead.
 *
 * Single-stone counter-atari (ids 69, 193, 494 have one stone in atari) does not fire: a penalty for it raised the prior regret (z -2.1
 * as the only feature), so the layer does not read it. Result of gate 1 on `stack-1` (bench.mjs, out of fold, 561 positions): weights
 * [-0.131, 0.297, -0.737]; prior regret 0.0915 to 0.0907 (z 2.6), top-1 regret 0.0656 to 0.0632 (z 1.3). The features were chosen on
 * these same positions (and found by reading them), so the gain is optimistic.
 *
 * Readings the text leaves open: a chain in atari is "rescued" only by extension (the group reaches two liberties) or by capturing a
 * foe chain that touches it; a counter-capture of a different chain elsewhere is not read; more than `TRACKED` (31) mover chains in
 * atari at once cannot be told apart: the surplus stays in atari whatever p does.
 * Cost: one pass over the stones to store the liberties of chains with at most two liberties, one over the mover chains in atari,
 * then per empty point a look at its four neighbours (the liberty count is only taken when two empty neighbours do not already settle
 * it); no allocation in `fill`.
 */
const STONE_CAP = 6;
const LEFT_BIG = 2;
const TRACKED = 31;
const STAMP_LIMIT = 2000000000;

export const L29 = Object.freeze({
  id: 'L29',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['atari left, 2+ stones', 'self-atari', 'counter-atari, 2+ stones left'];
    const width = names.length;
    const libA = new Int16Array(n);
    const libB = new Int16Array(n);
    const aIdx = new Int8Array(n);
    const aStones = new Int16Array(TRACKED);
    const rescue = new Int32Array(n);
    const stampOf = new Int32Array(n);
    const ownL = new Int16Array(4);
    const foeL = new Int16Array(4);
    const ePts = new Int16Array(4);
    let stamp = 0;
    // Note: results of the last `sim`, read by `fill`.
    let sLibs = 0;
    let sCapChains = 0;
    let sAtariMade = false;
    let sMask = 0;
    let sMerged = 0;

    /** 1 when `r` is new in the liberty set being counted. */
    function touch(r) {
      if (stampOf[r] === stamp) return 0;
      stampOf[r] = stamp;
      return 1;
    }

    /** What a mover stone at the empty point `p` does: sets the s* variables (liberties of the new group, capped at 2). */
    function sim(board, chainOf, chainLibs, toMove, p) {
      let ne = 0;
      let no = 0;
      let nf = 0;
      let big = false;
      let capChains = 0;
      let atariMade = false;
      let mask = 0;
      let merged = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        const v = board[q];
        if (!v) { ePts[ne++] = q; continue; }
        const c = chainOf[q];
        let dup = false;
        if (v === toMove) {
          for (let i = 0; i < no; i++) if (ownL[i] === c) dup = true;
          if (dup) continue;
          ownL[no++] = c;
          const L = chainLibs[c];
          if (L >= 3) big = true;
          else if (L === 1) {
            merged++;
            if (aIdx[c] >= 0) mask |= 1 << aIdx[c];
          }
        } else {
          for (let i = 0; i < nf; i++) if (foeL[i] === c) dup = true;
          if (dup) continue;
          foeL[nf++] = c;
          if (chainLibs[c] === 1) capChains++; else if (chainLibs[c] === 2) atariMade = true;
        }
      }
      let libs = 2;
      if (ne < 2 && !big) {
        if (++stamp > STAMP_LIMIT) { stampOf.fill(0); stamp = 1; }
        stampOf[p] = stamp;
        let cnt = 0;
        for (let i = 0; i < ne; i++) cnt += touch(ePts[i]);
        for (let i = 0; i < no; i++) {
          const c = ownL[i];
          if (libA[c] >= 0) cnt += touch(libA[c]);
          if (libB[c] >= 0) cnt += touch(libB[c]);
        }
        if (capChains) {
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && board[q] && board[q] !== toMove && chainLibs[chainOf[q]] === 1) cnt += touch(q);
          }
          if (cnt < 2) {
            // Note: a captured stone that touches a merged mover chain, not p, is a liberty too; rare, so a full scan.
            for (let r = 0; r < n; r++) {
              if (!board[r] || board[r] === toMove || stampOf[r] === stamp) continue;
              const c = chainOf[r];
              if (chainLibs[c] !== 1 || libA[c] !== p) continue;
              for (let k = r * 4; k < r * 4 + 4; k++) {
                const s = nbr[k];
                if (s < 0 || board[s] !== toMove) continue;
                const d = chainOf[s];
                let hit = false;
                for (let i = 0; i < no; i++) if (ownL[i] === d) hit = true;
                if (hit) { cnt += touch(r); break; }
              }
            }
          }
        }
        libs = cnt < 2 ? cnt : 2;
      }
      sLibs = libs;
      sCapChains = capChains;
      sAtariMade = atariMade;
      sMask = mask;
      sMerged = merged;
    }

    /** Writes the `width` flags of every point of `board` to `out[p * stride + offset + j]`; `quick` is the judgement of this board, `last` is unused. */
    function fill(board, toMove, quick, last, out, stride, offset) {
      const { chainOf, chainLibs, chainSize } = quick;
      for (let p = 0; p < n; p++) for (let j = 0; j < width; j++) out[p * stride + offset + j] = 0;
      const foe = 3 - toMove;
      for (let q = 0; q < n; q++) {
        if (!board[q]) continue;
        const c = chainOf[q];
        libA[c] = -1;
        libB[c] = -1;
        aIdx[c] = -1;
      }
      for (let q = 0; q < n; q++) {
        if (!board[q]) continue;
        const c = chainOf[q];
        if (chainLibs[c] > 2) continue;
        for (let k = q * 4; k < q * 4 + 4; k++) {
          const r = nbr[k];
          if (r < 0 || board[r] || libA[c] === r || libB[c] === r) continue;
          if (libA[c] < 0) libA[c] = r; else libB[c] = r;
        }
      }
      // Note: the mover chains in atari get an index; `rescue[x]` marks the ones freed by a capture at x.
      let tracked = 0;
      let untracked = 0;
      for (let q = 0; q < n; q++) {
        if (board[q] !== toMove) continue;
        const c = chainOf[q];
        if (chainLibs[c] !== 1 || aIdx[c] !== -1) continue;
        const stones = Math.min(chainSize[c], STONE_CAP);
        if (tracked < TRACKED) { aIdx[c] = tracked; aStones[tracked++] = stones; } else { aIdx[c] = -2; untracked += stones; }
      }
      rescue.fill(0);
      if (tracked) {
        for (let q = 0; q < n; q++) {
          if (board[q] !== toMove || aIdx[chainOf[q]] < 0) continue;
          const bit = 1 << aIdx[chainOf[q]];
          for (let k = q * 4; k < q * 4 + 4; k++) {
            const r = nbr[k];
            if (r >= 0 && board[r] === foe && chainLibs[chainOf[r]] === 1) rescue[libA[chainOf[r]]] |= bit;
          }
        }
      }
      for (let p = 0; p < n; p++) {
        if (board[p]) continue;
        sim(board, chainOf, chainLibs, toMove, p);
        if (!sLibs && !sCapChains) continue;
        let left = untracked;
        if (tracked) {
          const touched = sMask | rescue[p];
          for (let i = 0; i < tracked; i++) {
            const bit = 1 << i;
            if (!(touched & bit) || ((sMask & bit) && sLibs < 2)) left += aStones[i];
          }
        }
        const f = p * stride + offset;
        const big = left >= LEFT_BIG;
        if (big) out[f] = 1;
        if (sLibs === 1 && !sMerged) out[f + 1] = 1;
        if (big && sAtariMade) out[f + 2] = 1;
      }
    }

    return { width, names, fill };
  },
});
