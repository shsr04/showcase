/**
 * Layer L04, higher-order capture reading and the nakade vital-point class (approach #4 of the road to 95).
 * Two readings:
 *  1. Vital point. Every empty region bordered by one colour only (an eye space, at most half the board) is named by the
 *     textbook table of `eyeStatusFast` (one point, two points, straight or bent three, pyramid four, square four, bulky
 *     five, cross five, rabbity six, the live fours and the rectangular six). A "vital-point shape" is one where a stone of
 *     the foe at the vital point leaves one eye and a stone of the owner there makes two. A group's eye potential (at most
 *     two) is counted from these regions, and a vital-point shape that is the group's only eye space is flagged for the
 *     side that moves (the foe kills, the owner lives).
 *  2. Capture. For a chain with one or two liberties, a bounded reading on a scratch board, once with the foe to move and
 *     once with the chain to move. Only forced lines are read for free: a defender who has one reply that does not lose
 *     at once (extend, or take a neighbour that is in atari) and an attacker who has one atari that is not refuted at
 *     once (the ladder). Two replies or two ataris that both stay open count as a step, and the 5-step limit holds for them.
 *     A forced line may run to `MAX_PLY` plies, and each chain gets at most `CHAIN_NODES` nodes. Every chain also
 *     receives the capture verdict of its foe neighbours (a captured neighbour gives it room and liberties).
 * Readings the text leaves open: lambda orders 2 and 3 become "the chain has one or two liberties", a chain with more
 * liberties gets zeros for the reading; a chain has escaped at three liberties; ko is not read (the ply limit ends
 * loops); the wall around an eye space is taken as safe (the table is the textbook one, without corner exceptions);
 * a reading that reaches a cap or the step limit is reported as "cut off", never as a proof. The whole tree is explored,
 * with no early exit on a win, so that whether a cap is reached does not depend on the order of the moves; this keeps
 * the features equal under board symmetry and colour swap.
 */
import { eyeStatusFast } from '../status.js';

const MAX_PLY = 40;
const CHAIN_NODES = 120;
// Note: the 5-step limit of spec 13.5 item 7.2 holds for real choices.
const STEP_LIMIT = 5;
// Note: a neighbour of this many stones or more counts as a full-size capture.
const NEIGHBOUR_SIZE = 6;
const REPLY_MAX = 16;
// Note: results of a reading; the attacker wins by capturing, the defender by reaching three liberties.
const ESC = 0;
const WIN = 1;
const UNK = 2;
const GEN_LIMIT = 1 << 30;
const EYE_CAP = 2;

export const L04 = Object.freeze({
  id: 'L04',
  create(ctx) {
    const { size, n, nbr, chainOf, chainSize, chainLibs, chainColor, group, eyes, empties, foeA, foeB } = ctx;
    const names = ['vital-point shapes', 'vital point, foe moves', 'vital point, owner moves', 'potential short of the eye count',
      'captured, foe first', 'captured, own move first', 'captured, side to move', 'escapes, side to move', 'reading cut off',
      'forced line length', 'a neighbour is captured, side to move', 'a neighbour is captured, our move first',
      'size of the captured neighbour', 'mutual capture'];
    const width = names.length;
    // Note: eye regions, per group (indexed by the group's first chain).
    const vitals = new Uint8Array(n);
    const potential = new Uint8Array(n);
    // Note: per chain, the result of the foe moving first and of the side to move.
    const resFirst = new Int8Array(n);
    const resSide = new Int8Array(n);
    const rq = new Int16Array(n);
    const rseen = new Uint8Array(n);
    const cseen = new Int32Array(n);
    const gseen = new Int32Array(n);
    const rborder = new Int16Array(n);
    // Note: the scratch board of the capture reading, one snapshot per ply, flood buffers and the reply lists.
    const bd = new Uint8Array(n);
    const snaps = Array.from({ length: MAX_PLY + 2 }, () => new Uint8Array(n));
    const mark = new Int32Array(n);
    const seenA = new Int32Array(n);
    const stk = new Int16Array(n);
    const libBuf = new Int16Array(n);
    const tst = new Int16Array(n);
    const rep = new Int16Array((MAX_PLY + 2) * REPLY_MAX);
    const first = new Int16Array(n);
    let gen = 0;
    let gen2 = 0;
    let chainLen = 0;
    let nodes = 0;
    let over = false;
    let deepest = 0;
    let tp = 0;
    let tcol = 0;
    let acol = 0;
    let entryLibs = 0;
    let cgen = 0;

    function save(ply) { snaps[ply].set(bd); }
    function restore(ply) { bd.set(snaps[ply]); }

    /**
     * Floods the chain at `p` on the scratch board: stones to `stk`, liberties to `libBuf`; returns the liberty count.
     * Stops as soon as `cap` liberties are found, so a result below `cap` is exact and the lists are then complete.
     */
    function flood(p, cap) {
      if (++gen > GEN_LIMIT) { mark.fill(0); gen = 1; }
      const color = bd[p];
      let end = 1;
      let libs = 0;
      stk[0] = p;
      mark[p] = gen;
      for (let i = 0; i < end; i++) {
        for (let k = stk[i] * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0 || mark[q] === gen) continue;
          const v = bd[q];
          if (v === 0) { mark[q] = gen; libBuf[libs++] = q; if (libs >= cap) { chainLen = end; return libs; } }
          else if (v === color) { mark[q] = gen; stk[end++] = q; }
        }
      }
      chainLen = end;
      return libs;
    }

    /** Plays `color` at `p` on the scratch board with captures; false (board unchanged) when it is no legal move. */
    function play(p, color) {
      if (bd[p]) return false;
      bd[p] = color;
      const foe = 3 - color;
      for (let k = p * 4, e = k + 4; k < e; k++) {
        const q = nbr[k];
        if (q < 0 || bd[q] !== foe) continue;
        if (flood(q, 1) === 0) for (let i = 0; i < chainLen; i++) bd[stk[i]] = 0;
      }
      if (flood(p, 1) === 0) { bd[p] = 0; return false; }
      return true;
    }

    /** Liberties of the target chain; 0 when it is gone. */
    function targetLibs() {
      return bd[tp] === tcol ? flood(tp, 3) : 0;
    }

    /** The replies of the defender that do not lose at once: its liberties and the liberties of neighbours in atari. */
    function replies(ply) {
      const base = ply * REPLY_MAX;
      let m = 0;
      const tl = flood(tp, 3);
      entryLibs = tl;
      if (tl > 2) { over = true; return 0; }
      for (let i = 0; i < tl; i++) rep[base + m++] = libBuf[i];
      const ts = chainLen;
      for (let i = 0; i < ts; i++) tst[i] = stk[i];
      if (++gen2 > GEN_LIMIT) { seenA.fill(0); gen2 = 1; }
      for (let i = 0; i < ts; i++) {
        for (let k = tst[i] * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0 || bd[q] !== acol || seenA[q] === gen2) continue;
          const libs = flood(q, 2);
          for (let j = 0; j < chainLen; j++) seenA[stk[j]] = gen2;
          if (libs !== 1) continue;
          const l = libBuf[0];
          let dup = false;
          for (let j = 0; j < m; j++) if (rep[base + j] === l) dup = true;
          if (dup) continue;
          if (m >= REPLY_MAX) { over = true; return 0; }
          rep[base + m++] = l;
        }
      }
      return m;
    }

    function defend(ply, steps) {
      if (++nodes > CHAIN_NODES || ply >= MAX_PLY - 2) { over = true; return UNK; }
      if (ply > deepest) deepest = ply;
      save(ply);
      const m = replies(ply);
      if (over) return UNK;
      const libs0 = entryLibs;
      const base = ply * REPLY_MAX;
      let open = 0;
      let escaped = false;
      for (let i = 0; i < m; i++) {
        restore(ply);
        if (!play(rep[base + i], tcol)) { rep[base + i] = -1; continue; }
        // Note: an illegal reply is marked -1; every other reply is replayed below unless one escapes.
        if (targetLibs() >= 3) escaped = true;
        else open++;
      }
      restore(ply);
      if (escaped) return ESC;
      if (open === 0) return libs0 === 1 ? WIN : attack(ply + 1, steps);
      const cost = open > 1 ? 1 : 0;
      if (steps + cost > STEP_LIMIT) return UNK;
      let win = true;
      let unk = false;
      for (let i = 0; i < m; i++) {
        const r = rep[base + i];
        if (r < 0) continue;
        restore(ply);
        play(r, tcol);
        const v = attack(ply + 1, steps + cost);
        if (v === ESC) win = false;
        else if (v === UNK) unk = true;
        if (over) return UNK;
      }
      restore(ply);
      return !win ? ESC : unk ? UNK : WIN;
    }

    function attack(ply, steps) {
      if (++nodes > CHAIN_NODES || ply >= MAX_PLY - 2) { over = true; return UNK; }
      if (ply > deepest) deepest = ply;
      const tl = targetLibs();
      if (tl <= 1) return WIN;
      if (tl >= 3) return ESC;
      const c0 = libBuf[0];
      const c1 = libBuf[1];
      save(ply);
      let openMask = 0;
      for (let c = 0; c < 2; c++) {
        restore(ply);
        if (!play(c === 0 ? c0 : c1, acol)) continue;
        save(ply + 1);
        const m = replies(ply + 1);
        if (over) return UNK;
        let esc = false;
        const base = (ply + 1) * REPLY_MAX;
        for (let j = 0; j < m; j++) {
          restore(ply + 1);
          if (play(rep[base + j], tcol) && targetLibs() >= 3) esc = true;
        }
        if (!esc) openMask |= 1 << c;
      }
      restore(ply);
      if (openMask === 0) return ESC;
      const cost = openMask === 3 ? 1 : 0;
      if (steps + cost > STEP_LIMIT) return UNK;
      let win = false;
      let unk = false;
      for (let c = 0; c < 2; c++) {
        if (!(openMask & (1 << c))) continue;
        restore(ply);
        play(c === 0 ? c0 : c1, acol);
        const v = defend(ply + 1, steps + cost);
        if (v === WIN) win = true;
        else if (v === UNK) unk = true;
        if (over) return UNK;
      }
      restore(ply);
      return win ? WIN : unk ? UNK : ESC;
    }

    /** A one-point eye is false when two diagonals (one at the edge) hold the opposing colour. */
    function falseEye(board, p, color) {
      const x = p % size;
      const y = (p - x) / size;
      let bad = 0;
      let off = 0;
      for (let dy = -1; dy <= 1; dy += 2) {
        for (let dx = -1; dx <= 1; dx += 2) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) off = 1;
          else if (board[ny * size + nx] === 3 - color) bad++;
        }
      }
      return bad + off >= 2;
    }

    function regions(board, chains) {
      for (let c = 0; c < chains; c++) vitals[c] = potential[c] = 0;
      rseen.fill(0);
      cseen.fill(0);
      gseen.fill(0);
      cgen = 0;
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p0 = empties[i];
        if (rseen[p0]) continue;
        let end = 1;
        let colours = 0;
        let nb = 0;
        const stamp = ++cgen;
        rq[0] = p0;
        rseen[p0] = 1;
        for (let a = 0; a < end; a++) {
          for (let k = rq[a] * 4, e = k + 4; k < e; k++) {
            const q = nbr[k];
            if (q < 0) continue;
            if (board[q]) {
              colours |= board[q];
              const c = chainOf[q];
              if (cseen[c] !== stamp) { cseen[c] = stamp; rborder[nb++] = c; }
            } else if (!rseen[q]) { rseen[q] = 1; rq[end++] = q; }
          }
        }
        if (colours === 3 || !colours || end > n / 2) continue;
        // Note: an eye is worth one, a live shape or a space above six points two, a false eye none.
        let pot = 1;
        let vital = 0;
        if (end === 1) {
          if (falseEye(board, p0, colours)) pot = 0;
        } else if (end > 2) {
          const st = eyeStatusFast(rq, end, size);
          if (st === 'alive' || end > 6) pot = 2;
          else if (st === 'unsettled') vital = 1;
        }
        for (let a = 0; a < nb; a++) {
          const g = group[rborder[a]];
          if (gseen[g] === stamp) continue;
          gseen[g] = stamp;
          vitals[g] += vital;
          potential[g] += pot;
        }
      }
    }
    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      regions(board, chains);
      first.fill(-1, 0, chains);
      for (let p = 0; p < n; p++) if (board[p] && first[chainOf[p]] < 0) first[chainOf[p]] = p;
      resFirst.fill(ESC, 0, chains);
      resSide.fill(ESC, 0, chains);
      for (let c = 0; c < chains; c++) {
        const f = c * stride + offset;
        const g = group[c];
        out[f] = Math.min(EYE_CAP, vitals[g]) / EYE_CAP;
        // Note: a vital-point shape decides the group only when it is its one eye space of any worth.
        if (vitals[g] === 1 && potential[g] === 1) out[f + (chainColor[c] === toMove ? 2 : 1)] = 1;
        out[f + 3] = (Math.min(EYE_CAP, eyes[g]) - Math.min(EYE_CAP, potential[g])) / EYE_CAP;
        if (chainLibs[c] > 2) continue;
        bd.set(board);
        tp = first[c];
        tcol = chainColor[c];
        acol = 3 - tcol;
        nodes = 0;
        over = false;
        deepest = 0;
        let a = attack(0, 0);
        let b = ESC;
        if (!over) {
          if (a === WIN) {
            bd.set(board);
            b = defend(0, 0);
          } else b = a;
        }
        if (over) { a = UNK; b = UNK; }
        const side = chainColor[c] === toMove ? b : a;
        resFirst[c] = a;
        resSide[c] = side;
        out[f + 4] = a === WIN ? 1 : 0;
        out[f + 5] = b === WIN ? 1 : 0;
        out[f + 6] = side === WIN ? 1 : 0;
        out[f + 7] = side === ESC ? 1 : 0;
        out[f + 8] = a === UNK || b === UNK ? 1 : 0;
        out[f + 9] = deepest / MAX_PLY;
      }
      // Note: a chain profits from a neighbour that the reading captures; each pair is read both ways.
      for (let i = 0, foes = ctx.foes; i < foes; i++) {
        const x = foeA[i];
        const y = foeB[i];
        neighbour(x, y, out, stride, offset);
        neighbour(y, x, out, stride, offset);
      }
    }

    /** Chain `c` gains when its foe neighbour `d` is captured (the reading of `d` as target). */
    function neighbour(c, d, out, stride, offset) {
      if (chainLibs[d] > 2) return;
      const f = c * stride + offset;
      if (resSide[d] === WIN) {
        out[f + 10] = 1;
        const share = Math.min(NEIGHBOUR_SIZE, chainSize[d]) / NEIGHBOUR_SIZE;
        if (share > out[f + 12]) out[f + 12] = share;
        if (resSide[c] === WIN) out[f + 13] = 1;
      }
      if (resFirst[d] === WIN) out[f + 11] = 1;
    }

    return { width, names, fill };
  },
});
