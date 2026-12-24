/**
 * Layer L25, liberty-shortage contagion and the Lotka-Volterra balance (approach #25 of the road to 95). A chain
 * with one or two liberties is "infected" by shortage (damezumari). The shortage spreads, in a fixed number of
 * synchronous rounds with a copy buffer, to the chains of its own colour that share a liberty with it, at a rate
 * `BETA` per shared liberty (at most `LINK_CAP` count). A chain recovers, and cannot be infected, with more than
 * `RECOVER_LIBS` liberties, with two eyes or with a life of `SAFE` or more; one eye damps the infection by
 * `EYE_DAMP`. The balance with the touching foes is a ratio form of the Lotka-Volterra competition: each side's
 * infection level plays the share of the other's liberties that it eats.
 * Features: the infection a chain receives from its friends in the last round, its own level, the largest level
 * in its group, the summed level of its group, the balance of group levels against the weakest touching foe (the
 * foe whose group has the highest level), the balance of liberties against the foe with the fewest, and the flag that the
 * group holds an infected chain and has no eye, the same flag for a touching foe group, and both together (a race).
 * Readings the text leaves open: the spectral radius of the transmission matrix and the immunisation bonus on
 * a move are replaced by the iterated levels (a chain-feature layer cannot name moves); the link of two
 * friendly chains is a shared liberty (own-colour chains cannot touch); a chain with two liberties starts at
 * `SEED2` and one with a single liberty at 1; the side to move gets no relief; "weakest foe" means the touching
 * foe with the highest level, and the foe with the fewest liberties for the liberty balance, each taken as a
 * maximum over all foes so that the order of the chains does not matter.
 * The features are pure functions of the position and use no colour labels, so they are colour and board symmetric.
 */
const SEED1 = 1;
const SEED2 = 0.6;
const BETA = 0.5;
const LINK_CAP = 2;
const ROUNDS = 3;
const RECOVER_LIBS = 3;
const SAFE = 0.9;
const EYE_DAMP = 0.5;
const INFECT_FLAG = 0.5;
const GROUP_SUM_SCALE = 3;
const LEVEL_EPS = 0.25;

export const L25 = Object.freeze({
  id: 'L25',
  create(ctx) {
    const { n, nbr, chainOf, chainLibs, chainColor, group, eyes, life, empties, foeA, foeB } = ctx;
    const names = ['infection received', 'own infection', 'group infection, largest', 'group infection, summed', 'level balance, weakest foe', 'liberty balance, weakest foe', 'infected group without eye', 'foe group infected without eye', 'race: both groups infected without eye'];
    const width = names.length;
    const shared = new Uint8Array(n * n);
    const linkA = new Int16Array(6 * n);
    const linkB = new Int16Array(6 * n);
    const linkW = new Float64Array(6 * n);
    const around = new Int16Array(4);
    const seed = new Float64Array(n);
    const susc = new Float64Array(n);
    const lev = new Float64Array(n);
    const next = new Float64Array(n);
    const inflow = new Float64Array(n);
    const groupMax = new Float64Array(n);
    const groupSum = new Float64Array(n);
    const hasFoe = new Uint8Array(n);
    const foeFlag = new Uint8Array(n);
    const balLevel = new Float64Array(n);
    const balLibs = new Float64Array(n);
    let links = 0;

    /** Adds the weighted level of the neighbours in `src` to `inflow`. */
    function spread(src) {
      inflow.fill(0);
      for (let i = 0; i < links; i++) {
        inflow[linkA[i]] += linkW[i] * src[linkB[i]];
        inflow[linkB[i]] += linkW[i] * src[linkA[i]];
      }
    }

    function fill(board, toMove, chains, out, stride, offset) {
      for (let c = 0; c < chains; c++) out.fill(0, c * stride + offset, c * stride + offset + width);
      // Note: links join the chains of one colour that share a liberty; the pair matrix is cleared again below.
      links = 0;
      for (let i = 0, free = ctx.free; i < free; i++) {
        const p = empties[i];
        let count = 0;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || !board[q]) continue;
          const c = chainOf[q];
          let dup = false;
          for (let j = 0; j < count; j++) if (around[j] === c) dup = true;
          if (!dup) around[count++] = c;
        }
        for (let a = 0; a < count; a++) {
          for (let b = a + 1; b < count; b++) {
            if (chainColor[around[a]] !== chainColor[around[b]]) continue;
            const x = around[a] < around[b] ? around[a] * n + around[b] : around[b] * n + around[a];
            if (!shared[x]) {
              linkA[links] = around[a] < around[b] ? around[a] : around[b];
              linkB[links++] = around[a] < around[b] ? around[b] : around[a];
            }
            if (shared[x] < 255) shared[x]++;
          }
        }
      }
      for (let i = 0; i < links; i++) {
        const x = linkA[i] * n + linkB[i];
        linkW[i] = Math.min(shared[x], LINK_CAP);
        shared[x] = 0;
      }
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        const libs = chainLibs[c];
        let s = 1;
        if (libs > RECOVER_LIBS || eyes[g] >= 2 || life[c] >= SAFE) s = 0;
        else if (eyes[g] === 1) s = EYE_DAMP;
        susc[c] = s;
        seed[c] = s * (libs <= 1 ? SEED1 : libs === 2 ? SEED2 : 0);
        lev[c] = seed[c];
      }
      // Note: synchronous rounds, each reads the old levels and writes the copy buffer.
      for (let r = 0; r < ROUNDS; r++) {
        spread(lev);
        for (let c = 0; c < chains; c++) next[c] = Math.min(1, seed[c] + susc[c] * BETA * inflow[c]);
        for (let c = 0; c < chains; c++) lev[c] = next[c];
      }
      spread(lev);
      groupMax.fill(0, 0, chains);
      groupSum.fill(0, 0, chains);
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        if (lev[c] > groupMax[g]) groupMax[g] = lev[c];
        groupSum[g] += lev[c];
      }
      hasFoe.fill(0, 0, chains);
      foeFlag.fill(0, 0, chains);
      for (let i = 0, foes = ctx.foes; i < foes; i++) {
        for (let side = 0; side < 2; side++) {
          const c = side ? foeB[i] : foeA[i];
          const d = side ? foeA[i] : foeB[i];
          const gc = groupMax[group[c]];
          const gd = groupMax[group[d]];
          const bl = (gd - gc) / (gd + gc + LEVEL_EPS);
          if (gd >= INFECT_FLAG && eyes[group[d]] === 0) foeFlag[c] = 1;
          const bb = (chainLibs[c] - chainLibs[d]) / Math.max(1, chainLibs[c] + chainLibs[d]);
          if (!hasFoe[c] || bl > balLevel[c]) balLevel[c] = bl;
          if (!hasFoe[c] || bb > balLibs[c]) balLibs[c] = bb;
          hasFoe[c] = 1;
        }
      }
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        const f = c * stride + offset;
        out[f] = Math.min(1, BETA * inflow[c]);
        out[f + 1] = lev[c];
        out[f + 2] = groupMax[g];
        out[f + 3] = Math.min(1, groupSum[g] / GROUP_SUM_SCALE);
        out[f + 4] = hasFoe[c] ? balLevel[c] : 0;
        out[f + 5] = hasFoe[c] ? balLibs[c] : 0;
        const mine = groupMax[g] >= INFECT_FLAG && eyes[g] === 0 ? 1 : 0;
        out[f + 6] = mine;
        out[f + 7] = foeFlag[c];
        out[f + 8] = mine & foeFlag[c];
      }
    }

    return { width, names, fill };
  },
});
