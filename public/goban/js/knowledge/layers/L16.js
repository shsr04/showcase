/**
 * Layer L16, options pricing of ko threats (approach #16 of the road to 95; kind: move prior).
 * A threat is ammunition for a ko fight: playing it forces an answer, so the size of the chain it puts in atari is the
 * local gain it forces. Without a ko on the board there is nothing to price, and every feature is exactly 0.
 * A ko is read from the board alone (the layer does not get the ko point of the search): an empty point `q` whose
 * neighbours are all stones of one colour or edge, one of them a single stone `s` with `q` as its only liberty, and no other
 * chain at `q` in atari. The other colour captures `s` by playing `q` and its stone then has the liberty of `s` only.
 * Features per point, mover-relative: the point is the ko capture of the mover, with no stake or with a stake (the weak chains next to
 * the captured stone that gain a liberty, plus the foe chains round the ko point that fall to two liberties, over `SIZE_CAP`); at the
 * ko capture, the mover's threats minus the foe's threats (chains of at least `MIN_THREAT` stones with two liberties), the ledger
 * count that decides who wins the ko; and, while the mover's retake is banned (the foe's last move was the ko capture), the point is
 * a threat (an atari on a foe chain of at least `MIN_THREAT` stones that the mover can play without self-atari), and the size of the chain.
 * A threat flag while the retake is open was tried and dropped: out of fold it raised the top-1 regret.
 * Readings the text leaves open, chosen as the simplest:
 * - the option ledger is the set of foe chains with two liberties (stones the mover could put in atari); the time value of an
 *   option (the part of #8's ambient temperature and #13's susceptibility) is left to the fit, and the cash value is the size;
 * - the price of a threat is the size of the chain, capped at `SIZE_CAP`, over the cap;
 * - the premature cash-out penalty of the text is not built: the layer sees one position, not the moves played.
 * A real ko is rare on 9x9, but the shape stands on about one in five positions of the gate 1 suite; the cost is one pass over the board
 * when none exists (about 2 microseconds).
 * Pure function of the position, with no colour labels: colour-invariant and board symmetric.
 */
const MIN_THREAT = 2;
const SIZE_CAP = 8;
const BALANCE_CAP = 3;
const MAX_KO = 4;
const WEAK_LIBS = 2;

export const L16 = Object.freeze({
  id: 'L16',
  kind: 'prior',
  create(ctx) {
    const { n, nbr } = ctx;
    const names = ['ko capture with no stake', 'ko capture, stake', 'ko capture, threat balance', 'threat while the retake is banned', 'size of the chain threatened while the retake is banned'];
    const width = names.length;
    const koStone = new Int16Array(MAX_KO);
    const koPoint = new Int16Array(MAX_KO);
    const koBy = new Uint8Array(MAX_KO);
    const koStake = new Float64Array(MAX_KO);

    function fill(board, toMove, quick, last, out, stride, offset) {
      const { chainOf, chainSize, chainLibs, chainColor } = quick;
      // Note: a ko is a single stone in atari whose liberty is closed in by its own colour.
      let kos = 0;
      for (let s = 0; s < n && kos < MAX_KO; s++) {
        const colour = board[s];
        if (!colour) continue;
        const c = chainOf[s];
        if (chainSize[c] !== 1 || chainLibs[c] !== 1) continue;
        let q = -1;
        for (let k = s * 4; k < s * 4 + 4; k++) if (nbr[k] >= 0 && !board[nbr[k]]) q = nbr[k];
        let ko = q >= 0;
        for (let k = q * 4; ko && k < q * 4 + 4; k++) {
          const r = nbr[k];
          if (r < 0 || r === s) continue;
          if (board[r] !== colour || chainLibs[chainOf[r]] < 2) ko = false;
        }
        if (!ko) continue;
        koStone[kos] = s;
        koPoint[kos] = q;
        koBy[kos++] = 3 - colour;
      }
      if (!kos) {
        for (let p = 0; p < n; p++) {
          const f = p * stride + offset;
          for (let j = 0; j < width; j++) out[f + j] = 0;
        }
        return;
      }
      // Note: the ledger counts the chains that each side could put in atari, one option per chain.
      let own = 0;
      let foe = 0;
      for (let c = 0, chains = quick.count(); c < chains; c++) {
        if (chainLibs[c] !== 2 || chainSize[c] < MIN_THREAT) continue;
        if (chainColor[c] === toMove) foe++; else own++;
      }
      // Note: the stake of a capture is the weak chains next to the captured stone that gain a liberty and the foe chains round the ko point that lose one.
      for (let i = 0; i < kos; i++) {
        koStake[i] = 0;
        if (koBy[i] !== toMove) continue;
        const s = koStone[i];
        const q = koPoint[i];
        let relief = 0;
        let pressure = 0;
        for (let k = s * 4; k < s * 4 + 4; k++) {
          const r = nbr[k];
          if (r < 0 || board[r] !== toMove || chainLibs[chainOf[r]] > WEAK_LIBS) continue;
          let seen = false;
          for (let j = s * 4; j < k; j++) if (nbr[j] >= 0 && chainOf[nbr[j]] === chainOf[r]) seen = true;
          if (!seen) relief += chainSize[chainOf[r]];
        }
        for (let k = q * 4; k < q * 4 + 4; k++) {
          const r = nbr[k];
          if (r < 0 || r === s || chainLibs[chainOf[r]] !== 2) continue;
          let seen = false;
          for (let j = q * 4; j < k; j++) if (nbr[j] >= 0 && chainOf[nbr[j]] === chainOf[r]) seen = true;
          if (!seen) pressure += chainSize[chainOf[r]];
        }
        koStake[i] = Math.min(relief + pressure, SIZE_CAP) / SIZE_CAP;
      }
      const balance = Math.max(-1, Math.min(1, (own - foe) / BALANCE_CAP));
      let banned = 0;
      for (let i = 0; i < kos; i++) if (koBy[i] === toMove && koStone[i] === last) banned = 1;
      for (let p = 0; p < n; p++) {
        const f = p * stride + offset;
        let capture = 0;
        let stake = 0;
        for (let i = 0; i < kos; i++) if (koBy[i] === toMove && koPoint[i] === p) { capture = 1; stake = koStake[i]; }
        let threat = 0;
        if (banned && !board[p]) {
          let empties = 0;
          let ownLibs = 0;
          let big = 0;
          let takes = 0;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0) continue;
            if (!board[q]) { empties++; continue; }
            const c = chainOf[q];
            if (board[q] === toMove) ownLibs = Math.max(ownLibs, chainLibs[c]);
            else if (chainLibs[c] === 1) takes = 1;
            else if (chainLibs[c] === 2 && chainSize[c] > big) big = chainSize[c];
          }
          if (big >= MIN_THREAT && (takes || empties + Math.max(0, ownLibs - 1) >= 2)) threat = Math.min(big, SIZE_CAP) / SIZE_CAP;
        }
        out[f] = capture && !stake ? 1 : 0;
        out[f + 1] = stake;
        out[f + 2] = capture ? balance : 0;
        out[f + 3] = threat > 0 ? banned : 0;
        out[f + 4] = threat * banned;
      }
    }

    return { width, names, fill };
  },
});
