/**
 * The fast form of the static judgement for the verification tree: the rules and constants of
 * judgement.js (`JUDGE`, `STRENGTH`) over plain chains, with its own constants, without the life-and-death readers.
 * It gives up proofs for speed (about 0.1 ms per position against several), so the tree can
 * look at thousands of positions. Never a source of facts for the tutor.
 * Pure module: no DOM, no clock. One evaluator owns its buffers; do not share it between calls.
 */
import { createTopology } from '../rules.js';
import { createBenson, eyeStatusFast } from './status.js';
import { winScaleOf } from './judgement.js';
import { LIFE_TREES } from './life-trees.js';
import { LAYERS } from './layers/index.js';

/**
 * `reach`: field steps; the rest of JUDGE.reach adds almost nothing. `doomed`: life of a chain in
 * atari with the opponent to move. `twoEyes`, `bigEye`: life with two eye regions, or one of at
 * least `bigEyeSize` points. `tempo`, `tempoMax`: points the side to move is ahead, per open
 * point and at most. `sharpen`: share of the win scale left when nothing is open.
 * `enclose`: 1 caps the life of a group that cannot run by the space it can reach: empty points
 * the opponent does not hold beyond `wall`. Up to `spaceFree` points the cap rises around
 * `spaceMid` points with `spaceSlope`; the side to move counts one point more. With `touch`, a
 * point next to an opponent stone is no space either.
 * `race`: 1 when only the side ahead in liberties gains from a weak neighbour.
 * `field`: 1 reads the owner of an empty point from a screened walk to the nearest stones
 * instead of the short-range influence: each point takes the mean of its neighbours, stones
 * hold their side times (2 x life - 1), `screen` pulls every point to neutral, `edge` adds that
 * pull per missing neighbour, `sweeps` and `relax` set the solver (`resweeps` for a walk that starts from the last one), `fgain` scales the result.
 * The life of a chain is then a logistic formula over `LIFE_FEATURES`: `lifeA` before the first
 * walk, `lifeB` with what that walk says about the chain's surroundings (`stages`: 1 stops after `lifeA`,
 * 3 repeats the second step with `lifeC` on the lives and owners of the second).
 * A chain's held space is its colour's stones flooded together with the empty points the walk
 * gives that colour by more than `sphere`.
 * The weight lists are fitted offline against playout ownership of recorded positions.
 * `reachOn`, `heldOn`: 0 leaves out the features of the reachable and of the held space.
 * `deadW`: weights of the referee's verdict on a chain, over the features of the last stage and
 * the logit of the life: the chance that the playout referee takes the chain off as dead at the
 * end of the game; fitted to its recorded verdicts. All zero: the verdict is one minus the life.
 * `trees`: 1 corrects the last life by the decision trees of life-trees.js, fitted the same way.
 * `wscale`: factor on the win scale of judgement.js.
 * Layers (layers/index.js): the switch `Lnn` (0 off, 1 on) adds the chain features of that layer after the trees; the
 * weights `LnnW` (one per feature, fitted offline on top of the life as it stands) correct the life in the logit.
 * `blocks`: with `field`, the win chance counts the outcomes of that many groups most in doubt
 * (at most 4): each lives or dies as a whole, by its life. A group swings `blockStone` points per
 * stone and `blockLand` per point its colour owns in its room. The win width is `blockBase` plus
 * `blockOpen` per open point; `blockTempo` caps the mover's lead. Fitted to the results of the
 * engine's own match games; 0 keeps the win curve of the mean lead.
 * `heat`: the orchestrator's trigger (0 off). On the life before the chain layers, a chain whose stake
 * 8 x stones x life x (1 - life) is at least `heat` is flagged, and so is an opposing chain of at most 3 liberties
 * next to it (a race partner); Benson-proven chains never are. The search reads the flags (`flag`, `flagged`, `hotAt`).
 * `gate` (0 off; needs `heat`): a position without a flagged chain skips the chain layers and keeps the life the trees
 * left; point layers and win-chance terms still apply. `skips()` counts the skipped judgements.
 */
export const QUICK = Object.freeze({
  reach: 6, doomed: 0.04, twoEyes: 0.99, bigEye: 0.96, bigEyeSize: 7,
  pass: 0.15, gain: 1.325, thin: 0.33,
  tempo: 0.17, tempoMax: 4, sharpen: 0.35, race: 1, settlement: 0, benson: false, shapes: false, sealed: 0, enclose: 0, wall: 0.3, spaceMid: 5, spaceSlope: 1.1, spaceFree: 14, touch: 1, height: Object.freeze([0.7, 1]),
  heat: 0, gate: 0, field: 0, blocks: 0, blockStone: 3.6, blockLand: 8.1, blockBase: 0, blockOpen: 0.1, blockTempo: 2.2, screen: 0.1, edge: 0, sweeps: 4, resweeps: 2, relax: 1.3, fgain: 1, stages: 2, wscale: 1, sphere: 0.2, trees: 0, reachOn: 0, heldOn: 1,
  L07: 0, L07W: Object.freeze([0.029,0.003,-0.044,0.032,-0.283,-0.035]),
  L18: 0, L18W: Object.freeze([0.032,-0.139,0.182,-0.141,0.103,0.146]), L19: 0, L19W: Object.freeze([-0.183,0.151,-0.155,0.012]), L21: 0, L21W: Object.freeze([0.057,-0.022,0.215,-0.079,-0.223,-0.435,0.192,-0.015,0.435]), L25: 0, L25W: Object.freeze([-0.179,0.27,0.138,-0.097,0.044,0.293,-0.098,-0.16,0.029]), L27: 0, L27W: Object.freeze([0.052,-0.134,0.092,0.006,-0.062,-0.125,-0.059,0.031,0.115,0.009,0.045,-0.073,-0.011,0.067,-0.015,-0.042,-0.104,0.027,-0.055]),
  L06: 0, L06W: Object.freeze([-0.038,-0.178,0.494,-0.203,0.209]), L10: 0, L10W: Object.freeze([0.081,-0.166,0.102,-0.157,0.39]), L13: 0, L13W: Object.freeze([0.096,-0.102,0.147,-0.665]), L17: 0, L17W: Object.freeze([0.376,0.075,-0.382,-0.132,-0.258,0.032,0.195,-0.22,0.133,-0.231,0.344,-0.146]), L08: 0, L08W: Object.freeze([-0.281,0.11,-0.053,-0.122,0.033,-0.134,-0.118,-0.729,-0.129,-1.012,-0.221,0.389,-0.606,0.27]),
  L09: 0, L09W: Object.freeze([-0.313,0.279]), L15: 0, L15W: Object.freeze([0.179,-0.993,-0.39,0.31,-1.078,-1.44]),
  L04: 0, L04W: Object.freeze([0.251,0.068,0.109,0,-0.036,-0.114,-0.025,0.067,-0.323,-0.225,-0.14,-0.065,1.1,-0.153]), L05: 0, L05W: Object.freeze([-0.224,0.097,-0.234,0.07,0.039,0.277]), L11: 0, L11W: Object.freeze([0.1,-0.077,-0.082,0.466,-0.036,-0.037,0.045,-0.271,0.302]), L12: 0, L12W: Object.freeze([-0.199,-0.086,-0.061,0.278,0.027,0.21,-0.087,0.236,0.231,-0.074]),
  lifeA: Object.freeze([-1.279,-0.415,-0.62,-0.165,-0.074,-0.01,1.422,-0.033,0.265,2.107,0.868,1.046,0.787,0.309,0.295,1.422,0.92,-0.349,0.195,0.06,0.824,0.676,0.277]), lifeB: Object.freeze([-0.248,-0.632,-0.066,-0.176,-0.172,-0.062,-0.07,0.497,-0.034,1.291,-0.186,0.245,0.124,-0.147,0.089,1.629,-1.038,0.486,0.064,0.441,0.889,-0.452,0.128,1.389,1.253,0.688,-1.363,-0.209,-0.248,0,0,0,0,-0.463,0,0.537,1.132,0.097,0.277,-0.069]),
  lifeC: Object.freeze([0.138,-0.612,-0.063,-0.047,-0.065,-0.037,0.36,0.306,0.035,1.351,0.098,0.101,0.04,-0.206,0.097,1.289,-0.822,0.216,0.079,0.241,0.769,-0.465,0.026,1.099,1.367,0.69,-1.218,-0.674,0.138,0,0,0,0,-0.217,0,0.176,0.638,0.066,0.105,-0.046]),
  deadW: Object.freeze([0.38,-0.042,0.544,-0.272,-0.134,0.009,0.072,-0.573,-0.496,-0.025,0.361,0.056,-0.223,-0.168,-0.222,-0.211,-0.292,0.426,0.969,0.203,-0.043,-0.136,0.157,0.708,0.518,-0.1,-0.13,-0.199,0.38,0,0,0,0,0.294,0,-1.404,-0.27,0.161,-0.374,-0.232,-2.063]),
});

/** Names of the chain features of the walk judgement, in the order of `lifeA` and `lifeB`. */
export const LIFE_FEATURES = Object.freeze(['base', 'atari, opponent moves', 'atari, own move', 'two liberties, opponent moves',
  'two liberties, own move', 'three liberties', 'group liberties', 'chain size', 'one eye', 'two eyes', 'eye space',
  'can capture a neighbour', 'neighbour in atari, its move', 'ahead of a neighbour in liberties', 'stones on the first line',
  'room', 'liberties shared with another group', 'liberties next to the opponent', 'own move', 'one solid eye', 'two solid eyes',
  'atari, own move, liberties after running', 'two liberties, weaker run',
  'owner of the liberties', 'owner of the room', 'strongest friend one move away', 'weakest opposing neighbour', 'strongest chain of the group',
  'reachable space', 'enclosed without an eye', 'enclosed with one eye', 'enclosed eye space', 'enclosed race margin', 'race margin', 'enclosed, short of eye space',
  'held space', 'friends in the held space', 'strongest chain in the held space', 'no held space', 'held space under three']);

/** The fields of judgement.js `STRENGTH`, set for plain chains without proofs. */
export const QUICK_STRENGTH = Object.freeze({
  start: Object.freeze([0.2, 0.3, 0.45, 0.55, 0.6, 0.7, 0.75, 0.92]), rounds: 2,
  base: -2.8, room: 0.97, roomMax: 6, liberty: 0.41, weakNeighbour: 4.2,
});

/**
 * @param {number} size
 * @param {typeof QUICK} [K] constants; the tutor's strength map (strength.js) has its own
 * @param {typeof QUICK_STRENGTH} [S]
 * @returns {{own: Float64Array, libs: (p: number) => number, chainOf: Int16Array, chainSize: Int16Array, chainLibs: Int16Array,
 *   evaluate: (board: Uint8Array, toMove: 1|2, margin: number) => number}}
 * `evaluate` returns Black's win chance; `margin`: Black's prisoners minus White's minus komi.
 * Afterwards `own[p]` is the owner of each point (-1 to 1, Black positive) and `score()` the points.
 */
export function createQuick(size, K = QUICK, S = QUICK_STRENGTH) {
  const { n, nbr } = createTopology(size);
  const benson = K.benson ? createBenson(size) : null;
  const height = Float64Array.from({ length: n }, (_, p) => {
    const x = p % size;
    const y = (p - x) / size;
    return K.height[Math.min(x, y, size - 1 - x, size - 1 - y)] ?? 1;
  });
  const own = new Float64Array(n);
  const chainOf = new Int16Array(n);
  const chainSize = new Int16Array(n);
  const chainLibs = new Int16Array(n);
  const chainColor = new Uint8Array(n);
  const group = new Int16Array(n);
  const groupLibs = new Int16Array(n);
  const groupStones = new Int16Array(n);
  const eyes = new Int16Array(n);
  const bigEyes = new Uint8Array(n);
  const life = new Float64Array(n);
  const held = new Float64Array(n);
  const weak = new Float64Array(n);
  const mark = new Int32Array(n);
  const queue = new Int16Array(n);
  const shared = new Uint8Array(n * n);
  const pairs = [];
  const F1 = new Float64Array(n);
  const F2 = new Float64Array(n);
  // Note: index n stands for every point off the board and always holds 0.
  const near = Int32Array.from(nbr, (q) => (q < 0 ? n : q));
  const A1 = new Float64Array(n + 1);
  const A2 = new Float64Array(n + 1);
  const B1 = new Float64Array(n + 1);
  const B2 = new Float64Array(n + 1);
  const C1 = new Float64Array(n + 1);
  const C2 = new Float64Array(n + 1);
  const empties = new Int16Array(n);
  // Note: the walk's values, its per-point divisor and the empty points in checkerboard order.
  const U = new Float64Array(n + 1);
  const inv = Float64Array.from({ length: n }, (_, p) => {
    let deg = 0;
    for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0) deg++;
    return 1 / (deg + K.screen + K.edge * (4 - deg));
  });
  const order = new Int16Array(n);
  let warm = false;
  // Note: per-chain features of the walk judgement and the lists they are read from.
  const NA = K.lifeA.length;
  const NB = K.lifeB.length;
  const feat = new Float64Array(n * NB);
  const life0 = new Float64Array(n);
  const libChain = new Int16Array(4 * n);
  const libPoint = new Int16Array(4 * n);
  const friendA = new Int16Array(12 * n);
  const friendB = new Int16Array(12 * n);
  const contested = new Int16Array(n);
  const linked = new Int16Array(n);
  const rimStones = new Int16Array(n);
  const roomCount = new Int16Array(n);
  const flags = new Uint8Array(n);
  const sumLibs = new Float64Array(n);
  const sumRoom = new Float64Array(n);
  const friend = new Float64Array(n);
  const foeLife = new Float64Array(n);
  const groupTop = new Float64Array(n);
  const reach = new Float64Array(n);
  const foeWeak = new Int16Array(n);
  const eyeSpace = new Int16Array(n);
  // Note: eye regions that one chain borders alone, per chain.
  const solid = new Int16Array(n);
  // Note: the decision trees that correct the last life, flat in heap order.
  const hasVerdict = K.deadW.some((v) => v !== 0);
  const trees = K.trees ? LIFE_TREES[K.stages] : null;
  if (K.trees && trees?.features !== NB) throw Error('life-trees.js does not fit the life formula');
  const treeDepth = trees?.depth ?? 0;
  const treeCount = trees?.count ?? 0;
  const treeGate = trees?.gate ?? 0;
  const treeFeature = Int16Array.from(trees?.feature ?? []);
  const treeCut = Float64Array.from(trees?.cut ?? []);
  const treeLeaf = Float64Array.from(trees?.leaf ?? []);
  // Note: liberties a chain has after running at its worst and its best liberty.
  const runMin = new Int16Array(n);
  const runMax = new Int16Array(n);
  // Note: the held spaces: their label per point and per chain, and what each holds.
  const sphereOf = new Int16Array(n);
  const holder = new Uint8Array(n);
  const chainSphere = new Int16Array(n);
  const sphereEmpty = new Int16Array(n);
  const sphereStones = new Int16Array(n);
  const sphereTop = new Float64Array(n);
  const rim = Uint8Array.from({ length: n }, (_, p) => {
    const x = p % size;
    const y = (p - x) / size;
    return Math.min(x, y, size - 1 - x, size - 1 - y) === 0 ? 1 : 0;
  });
  let chainCount = 0;
  const seen = new Int32Array(n);
  // Note: an empty point lies in the room of at most 12 groups, and touches at most 6 opposing pairs.
  const roomGroup = new Int16Array(12 * n);
  const roomPoint = new Int16Array(12 * n);
  const foeA = new Int16Array(8 * n);
  const foeB = new Int16Array(8 * n);
  let rooms = 0;
  let foes = 0;
  let free = 0;
  const scale = winScaleOf(size) * K.wscale;
  let gen = 0;
  const borders = new Int16Array(n);
  let mover = 0;
  // Note: the empty areas a colour can still use, labelled once per judgement, and their sizes.
  const space = [null, new Int16Array(n), new Int16Array(n)];
  const spaceSize = [null, new Int16Array(n), new Int16Array(n)];
  const around = new Int16Array(4);
  const sealed = new Int8Array(n);
  const blockLife = new Float64Array(n);
  const blockLand = new Float64Array(n);
  const roomSame = [null, new Uint8Array(n), new Uint8Array(n)];
  const topBlock = new Int16Array(4);
  const topStake = new Float64Array(4);
  const topSwing = new Float64Array(4);
  const shapeLife = new Float64Array(n);
  // Note: the orchestrator's flags per chain (1 by stake, 2 race partner), the stakes, and the flagged count and top stone of the last judgement.
  const flag = new Uint8Array(n);
  const stake = new Float64Array(n);
  let flaggedCount = 0;
  let topStone = -1;
  let skipCount = 0;
  // Note: layers read these arrays; the getters give the counts and sums of the current judgement.
  const layerCtx = { size, n, nbr, chainOf, chainSize, chainLibs, chainColor, group, groupLibs, eyes, eyeSpace, life, own, U, empties, foeA, foeB,
    get free() { return free; }, get foes() { return foes; }, get chains() { return chainCount; },
    get score() { return total; }, get open() { return openShare; }, get plain() { return plain; } };
  const enabled = LAYERS.filter((l) => K[l.id]).map((l) => ({ id: l.id, kind: l.kind ?? 'chain', w: K[`${l.id}W`], ...l.create(layerCtx) }));
  const layers = enabled.filter((l) => l.kind === 'chain');
  const pointLayers = enabled.filter((l) => l.kind === 'point');
  const termLayers = enabled.filter((l) => l.kind === 'term');
  let layerWidth = 0;
  for (const l of layers) { l.offset = layerWidth; layerWidth += l.width; }
  let pointWidth = 0;
  for (const l of pointLayers) { l.offset = pointWidth; pointWidth += l.width; }
  let termWidth = 0;
  for (const l of termLayers) { l.offset = termWidth; termWidth += l.width; }
  const layerFeat = new Float64Array(n * layerWidth);
  const pointFeat = new Float64Array(n * pointWidth);
  const termFeat = new Float64Array(termWidth);
  const spaceSeen = new Int32Array(n + 1);
  let spaceGen = 0;

  /** True when `p` is no space for `color`: the opponent holds it, or with `touch` an opponent stone is next to it. */
  function blocked(board, p, sign, color) {
    if (sign * own[p] < -K.wall) return true;
    if (!K.touch) return false;
    for (let k = p * 4, e = k + 4; k < e; k++) if (nbr[k] >= 0 && board[nbr[k]] === 3 - color) return true;
    return false;
  }

  /** Labels the empty points `color` can use (`blocked` is false for them). */
  function spaces(board, color) {
    const lab = space[color];
    const sign = color === 1 ? 1 : -1;
    lab.fill(-1);
    let areas = 0;
    for (let p0 = 0; p0 < n; p0++) {
      if (board[p0] || lab[p0] >= 0 || blocked(board, p0, sign, color)) continue;
      let end = 1;
      queue[0] = p0;
      lab[p0] = areas;
      for (let i = 0; i < end; i++) {
        for (let k = queue[i] * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0 || board[q] || lab[q] >= 0 || blocked(board, q, sign, color)) continue;
          lab[q] = areas;
          queue[end++] = q;
        }
      }
      spaceSize[color][areas++] = end;
    }
  }

  /** Life cap of group `g` from the space its liberties reach. */
  function spaceCap(g, color) {
    const lab = space[color];
    const stamp = ++spaceGen;
    let total = 0;
    for (let i = 0; i < rooms; i++) {
      if (roomGroup[i] !== g) continue;
      const a = lab[roomPoint[i]];
      if (a < 0 || spaceSeen[a] === stamp) continue;
      spaceSeen[a] = stamp;
      total += spaceSize[color][a];
      if (total >= K.spaceFree) return 1;
    }
    const x = (total + (color === mover ? 1 : 0) - K.spaceMid) * K.spaceSlope;
    return 1 / (1 + Math.exp(-x));
  }
  let total = 0;
  let plain = 0;
  let openShare = 0;
  let tense = false;

  const find = (c) => {
    while (group[c] !== c) c = group[c] = group[group[c]];
    return c;
  };

  /**
   * Both colours' influence and the owner of every empty point, from the lives of the chains.
   * Every stone sends its life out; each step passes a share on to the empty neighbours.
   * A step per board pass costs the same for any number of stones.
   */
  function combine(board) {
    if (K.field) return walk(board);
    for (let p = 0; p < n; p++) {
      const v = board[p] ? life[chainOf[p]] * height[p] : 0;
      A1[p] = board[p] === 1 ? v : 0;
      A2[p] = board[p] === 2 ? v : 0;
      F1[p] = F2[p] = 0;
    }
    A1[n] = A2[n] = 0;
    let a1 = A1;
    let a2 = A2;
    let b1 = B1;
    let b2 = B2;
    for (let d = 0; d < K.reach; d++) {
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        const k = p * 4;
        const n0 = near[k];
        const n1 = near[k + 1];
        const n2 = near[k + 2];
        const n3 = near[k + 3];
        F1[p] += b1[p] = K.pass * (a1[n0] + a1[n1] + a1[n2] + a1[n3]);
        F2[p] += b2[p] = K.pass * (a2[n0] + a2[n1] + a2[n2] + a2[n3]);
      }
      if (!d) { a1 = C1; a2 = C2; }
      let t = a1; a1 = b1; b1 = t;
      t = a2; a2 = b2; b2 = t;
    }
    for (let i = 0; i < free; i++) {
      const p = empties[i];
      const d = (K.gain * (F1[p] - F2[p])) / (F1[p] + F2[p] + K.thin);
      own[p] = d > 1 ? 1 : d < -1 ? -1 : d;
    }
  }

  /**
   * The owner of every empty point as the mean of its neighbours, solved by checkerboard
   * sweeps so that the result keeps every board symmetry. Later calls of one judgement start
   * from the previous values.
   */
  function walk(board) {
    for (let p = 0; p < n; p++) {
      if (board[p]) U[p] = (board[p] === 1 ? 1 : -1) * (2 * life[chainOf[p]] - 1);
      else if (!warm) U[p] = 0;
    }
    const sweeps = warm ? K.resweeps : K.sweeps;
    warm = true;
    const w = K.relax;
    for (let s = 0; s < sweeps; s++) {
      for (let i = 0; i < free; i++) {
        const p = order[i];
        const k = p * 4;
        U[p] += w * ((U[near[k]] + U[near[k + 1]] + U[near[k + 2]] + U[near[k + 3]]) * inv[p] - U[p]);
      }
    }
    for (let i = 0; i < free; i++) {
      const p = order[i];
      const d = K.fgain * U[p];
      own[p] = d > 1 ? 1 : d < -1 ? -1 : d;
    }
  }

  /** Labels the chains of `board` with size, liberties and colour; returns their number. */
  function label(board) {
    chainOf.fill(-1);
    let chains = 0;
    tense = false;
    for (let p0 = 0; p0 < n; p0++) {
      if (!board[p0] || chainOf[p0] >= 0) continue;
      const color = board[p0];
      const g = ++gen;
      let end = 1;
      let libs = 0;
      queue[0] = p0;
      chainOf[p0] = chains;
      for (let i = 0; i < end; i++) {
        for (let k = queue[i] * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0) continue;
          if (!board[q]) { if (mark[q] !== g) { mark[q] = g; libs++; } }
          else if (board[q] === color && chainOf[q] < 0) { chainOf[q] = chains; queue[end++] = q; }
        }
      }
      chainColor[chains] = color;
      chainSize[chains] = end;
      chainLibs[chains] = libs;
      if (libs === 1 && end > 1) tense = true;
      group[chains] = chains;
      groupLibs[chains] = groupStones[chains] = eyes[chains] = bigEyes[chains] = eyeSpace[chains] = solid[chains] = 0;
      chains++;
    }
    return chains;
  }

  // A doomed invading chain can neutralize an entire enclosed area in a
  // simple flood. Price that area conditional on the boundary surviving
  // and every invader dying. Prisoners and stone intersections are already
  // charged in evaluate(), so adjust only currently empty intersections.
  function conditionalTerritory(board) {
    const stamp = ++gen;
    for (let i = 0; i < free; i++) {
      const first = empties[i];
      if (mark[first] === stamp) continue;
      queue[0] = first;
      mark[first] = stamp;
      let end = 1, boundary = 0, invaders = 0, weight = 1;
      for (let j = 0; j < end; j++) {
        for (let k = queue[j]*4; k < queue[j]*4+4; k++) {
          const p = nbr[k];
          if (p < 0 || mark[p] === stamp) continue;
          if (board[p]) {
            const survival = life[chainOf[p]];
            if (survival > K.settlement) {
              boundary |= board[p];
              weight = Math.min(weight, survival);
              continue;
            }
            invaders |= board[p];
            weight = Math.min(weight, 1-survival);
          }
          mark[p] = stamp;
          queue[end++] = p;
        }
      }
      if (!boundary || boundary === 3 || invaders !== 3-boundary || end > n/2) continue;
      const owner = boundary === 1 ? 1 : -1;
      for (let j = 0; j < end; j++) {
        const p = queue[j];
        if (!board[p]) own[p] += weight * (owner-own[p]);
      }
    }
  }

  function evaluate(board, toMove, margin) {
    mover = toMove;
    const chains = label(board);
    free = 0;
    for (let p = 0; p < n; p++) if (!board[p]) empties[free++] = p;
    if (K.field) {
      warm = false;
      let at = 0;
      for (let parity = 0; parity < 2; parity++) {
        for (let i = 0; i < free; i++) {
          const p = empties[i];
          if (((p % size) + Math.floor(p / size)) % 2 === parity) order[at++] = p;
        }
      }
    }
    // Note: occupied points must read 0 as relays, whatever the last position left there.
    B1.fill(0); B2.fill(0); C1.fill(0); C2.fill(0);

    // Note: two shared liberties link two chains; the opponent can take only one of them.
    for (let p = 0; p < n; p++) {
      if (board[p]) continue;
      // A chain wrapping around p still contributes just one liberty.
      const stamp = ++gen;
      let count = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || !board[q]) continue;
        const c = chainOf[q];
        if (seen[c] !== stamp) { seen[c] = stamp; around[count++] = c; }
      }
      for (let i = 0; i < count; i++) {
        const a = around[i];
        for (let j = i + 1; j < count; j++) {
          const b = around[j];
          if (chainColor[a] !== chainColor[b]) continue;
          const key = a < b ? a * n + b : b * n + a;
          if (!shared[key]) pairs.push(key);
          if (++shared[key] === 2) group[find(a)] = find(b);
        }
      }
    }
    for (const key of pairs) shared[key] = 0;
    pairs.length = 0;
    for (let c = 0; c < chains; c++) { group[c] = find(c); groupStones[group[c]] += chainSize[c]; }

    // Note: regions of empty points next to one colour only are eye space of the groups around them.
    if (K.sealed) sealed.fill(0);
    if (K.shapes) shapeLife.fill(-1, 0, chains);
    const region = ++gen;
    for (let p0 = 0; p0 < n; p0++) {
      if (board[p0] || mark[p0] === region) continue;
      let end = 1;
      let colours = 0;
      const touch = ++gen;
      let end0 = 0;
      queue[0] = p0;
      mark[p0] = region;
      for (let i = 0; i < end; i++) {
        for (let k = queue[i] * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0) continue;
          if (board[q]) {
            colours |= board[q];
            const c = chainOf[q];
            if (seen[c] !== touch) { seen[c] = touch; borders[end0++] = c; }
          }
          else if (mark[q] !== region) { mark[q] = region; queue[end++] = q; }
        }
      }
      if (colours === 3 || !colours || end > n / 2) continue;
      if (end === 1 && falseEye(board, p0, colours)) continue;
      if (end <= K.sealed) {
        for (let i = 0; i < end; i++) sealed[queue[i]] = colours === 1 ? 1 : -1;
      }
      if (end0 === 1) solid[borders[0]]++;
      if (K.shapes) {
        // A loose boundary gives no unconditional eye credit. Keep unknown
        // shapes in the ordinary strength estimate, including corner exceptions.
        if (end0 !== 1) continue;
        const c = borders[0];
        const status = eyeStatusFast(queue, end, size);
        if (status === 'alive') bigEyes[group[c]] = 1;
        if (chainLibs[c] === end && (status === 'dead' || status === 'unsettled')) {
          shapeLife[c] = status === 'dead' ? 0.15 : colours === toMove ? 0.8 : 0.2;
        }
      }
      const once = ++gen;
      for (let i = 0; i < end0; i++) {
        const g = group[borders[i]];
        if (seen[g] === once) continue;
        seen[g] = once;
        eyes[g]++;
        eyeSpace[g] += end;
        if (!K.shapes && end >= K.bigEyeSize) bigEyes[g] = 1;
      }
    }

    for (let p = 0; p < n; p++) {
      if (board[p]) continue;
      for (let i = p * 4, e = i + 4; i < e; i++) {
        const q = nbr[i];
        if (q < 0 || !board[q]) continue;
        const g = group[chainOf[q]];
        let dup = false;
        for (let j = p * 4; j < i; j++) if (nbr[j] >= 0 && board[nbr[j]] && group[chainOf[nbr[j]]] === g) dup = true;
        if (!dup) groupLibs[g]++;
      }
    }
    const proof = benson && benson(board, chainOf, chainColor, chains);
    chainCount = chains;
    if (K.field) walkLife(board, toMove, chains, proof);
    else staticLife(board, toMove, chains, proof);
    return count(board, toMove, margin, proof);
  }

  /** Lives and owners from liberties, room and weak neighbours, the judgement before the walk. */
  function staticLife(board, toMove, chains, proof) {
    const fixed = (c) => (proof?.alive[c] ? 1 : chainLibs[c] === 1 && chainColor[c] !== toMove ? K.doomed
      : eyes[group[c]] >= 2 ? K.twoEyes : bigEyes[group[c]] ? K.bigEye : K.shapes ? shapeLife[c] : -1);
    for (let c = 0; c < chains; c++) {
      const f = fixed(c);
      life[c] = f >= 0 ? f : S.start[Math.min(8, groupLibs[group[c]]) - 1];
    }
    // Note: the pairs depend on the board only, so both rounds share them.
    links(board);
    for (let round = 0; round < S.rounds; round++) {
      combine(board);
      held.fill(0, 0, chains);
      weak.fill(0, 0, chains);
      for (let i = 0; i < rooms; i++) {
        const g = roomGroup[i];
        const v = chainColor[g] === 1 ? own[roomPoint[i]] : -own[roomPoint[i]];
        if (v > 0) held[g] += v;
      }
      for (let i = 0; i < foes; i++) { press(foeA[i], foeB[i]); press(foeB[i], foeA[i]); }
      for (let c = 0; c < chains; c++) {
        if (fixed(c) >= 0) continue;
        const g = group[c];
        const x = S.base + S.room * Math.min(S.roomMax, held[g])
          + S.liberty * Math.min(8, groupLibs[g]) + S.weakNeighbour * weak[g];
        life[c] = 1 / (1 + Math.exp(-x));
      }
      if (K.enclose) {
        spaces(board, 1);
        spaces(board, 2);
        for (let c = 0; c < chains; c++) if (fixed(c) < 0) life[c] = Math.min(life[c], spaceCap(group[c], chainColor[c]));
      }
    }
    combine(board);
    if (K.settlement) conditionalTerritory(board);
    // A root invasion probe is valid only while its boundary and interior
    // are intact. Once challenged, let the actual continuation decide.
    if (K.areas) for (const area of K.areas) {
      if (area.points.some(p => board[p]) || area.border.some(p => board[p] !== area.owner)) continue;
      let strength = 1;
      for (const p of area.border) strength = Math.min(strength, life[chainOf[p]]);
      const weight = area.credit * strength;
      for (const p of area.points) {
        own[p] = area.neutral ? 0 : own[p] * (1-weight) + (area.owner === 1 ? weight : -weight);
      }
    }
    if (K.heat > 0) trigger(board, chains, proof);
  }

  /**
   * Lives and owners of the walk judgement: chain features, a first life, the walk, the life
   * again with the owners of the chain's surroundings, and the walk again.
   */
  function walkLife(board, toMove, chains, proof) {
    links(board);
    contested.fill(0, 0, chains);
    linked.fill(0, 0, chains);
    rimStones.fill(0, 0, chains);
    roomCount.fill(0, 0, chains);
    flags.fill(0, 0, chains);
    runMin.fill(99, 0, chains);
    runMax.fill(0, 0, chains);
    let libN = 0;
    let friendN = 0;
    for (let i = 0; i < free; i++) {
      const p = empties[i];
      let count = 0;
      let colours = 0;
      let open = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q >= 0 && !board[q]) open++;
        if (q < 0 || !board[q]) continue;
        colours |= board[q];
        const c = chainOf[q];
        let dup = false;
        for (let j = 0; j < count; j++) if (around[j] === c) dup = true;
        if (!dup) around[count++] = c;
      }
      for (let a = 0; a < count; a++) {
        const c = around[a];
        libChain[libN] = c;
        libPoint[libN++] = p;
        if (colours === 3) contested[c]++;
        let link = false;
        let run = open;
        for (let b = 0; b < count; b++) {
          const d = around[b];
          if (d !== c && chainColor[d] === chainColor[c]) run += chainLibs[d] - 1;
        }
        if (run < runMin[c]) runMin[c] = run;
        if (run > runMax[c]) runMax[c] = run;
        for (let b = 0; b < count; b++) {
          const d = around[b];
          if (d === c || chainColor[d] !== chainColor[c] || group[d] === group[c]) continue;
          link = true;
          friendA[friendN] = c;
          friendB[friendN++] = d;
        }
        if (link) linked[c]++;
      }
    }
    for (let p = 0; p < n; p++) if (board[p] && rim[p]) rimStones[chainOf[p]]++;
    for (let i = 0; i < rooms; i++) roomCount[roomGroup[i]]++;
    for (let i = 0; i < foes; i++) {
      const a = foeA[i];
      const b = foeB[i];
      if (chainLibs[b] === 1) flags[a] |= 1;
      if (chainLibs[b] < chainLibs[a]) flags[a] |= 2;
      if (chainLibs[a] === 1) flags[b] |= 1;
      if (chainLibs[a] < chainLibs[b]) flags[b] |= 2;
    }
    const wA = K.lifeA;
    const wB = K.lifeB;
    for (let c = 0; c < chains; c++) {
      const g = group[c];
      const mine = chainColor[c] === toMove;
      const libs = chainLibs[c];
      const f = c * NB;
      feat[f] = 1;
      feat[f + 1] = libs === 1 && !mine ? 1 : 0;
      feat[f + 2] = libs === 1 && mine ? 1 : 0;
      feat[f + 3] = libs === 2 && !mine ? 1 : 0;
      feat[f + 4] = libs === 2 && mine ? 1 : 0;
      feat[f + 5] = libs === 3 ? 1 : 0;
      feat[f + 6] = Math.min(8, groupLibs[g]) / 8;
      feat[f + 7] = Math.min(8, chainSize[c]) / 8;
      feat[f + 8] = eyes[g] === 1 ? 1 : 0;
      feat[f + 9] = eyes[g] >= 2 ? 1 : 0;
      feat[f + 10] = Math.min(8, eyeSpace[g]) / 8;
      feat[f + 11] = flags[c] & 1 && mine ? 1 : 0;
      feat[f + 12] = flags[c] & 1 && !mine ? 1 : 0;
      feat[f + 13] = flags[c] & 2 ? 1 : 0;
      feat[f + 14] = rimStones[c] / chainSize[c];
      feat[f + 15] = Math.min(12, roomCount[g]) / 12;
      feat[f + 16] = Math.min(3, linked[c]) / 3;
      feat[f + 17] = contested[c] / libs;
      feat[f + 18] = mine ? 1 : 0;
      feat[f + 19] = solid[c] === 1 ? 1 : 0;
      feat[f + 20] = solid[c] >= 2 ? 1 : 0;
      feat[f + 21] = libs === 1 && mine ? Math.min(3, runMax[c]) / 3 : 0;
      feat[f + 22] = libs === 2 ? Math.min(3, runMin[c]) / 3 : 0;
      let x = 0;
      for (let j = 0; j < NA; j++) x += wA[j] * feat[f + j];
      life0[c] = life[c] = proof?.alive[c] ? 1 : 1 / (1 + Math.exp(-x));
    }
    combine(board);
    for (let stage = 2; stage <= K.stages; stage++) {
      const w = stage === 2 ? K.lifeB : K.lifeC;
      sumLibs.fill(0, 0, chains);
      sumRoom.fill(0, 0, chains);
      friend.fill(0, 0, chains);
      foeLife.fill(1, 0, chains);
      foeWeak.fill(-1, 0, chains);
      groupTop.fill(0, 0, chains);
      for (let i = 0; i < libN; i++) sumLibs[libChain[i]] += U[libPoint[i]];
      for (let i = 0; i < rooms; i++) sumRoom[roomGroup[i]] += U[roomPoint[i]];
      for (let i = 0; i < friendN; i++) if (life0[friendB[i]] > friend[friendA[i]]) friend[friendA[i]] = life0[friendB[i]];
      for (let i = 0; i < foes; i++) {
        const a = foeA[i];
        const b = foeB[i];
        if (life0[b] < foeLife[a]) { foeLife[a] = life0[b]; foeWeak[a] = b; }
        if (life0[a] < foeLife[b]) { foeLife[b] = life0[a]; foeWeak[b] = a; }
      }
      if (K.reachOn) {
        spaces(board, 1);
        spaces(board, 2);
      }
      if (K.heldOn) spheres(board);
      for (let c = 0; c < chains; c++) {
        if (life0[c] > groupTop[group[c]]) groupTop[group[c]] = life0[c];
        if (group[c] === c) reach[c] = K.reachOn ? spaceReach(c, chainColor[c]) : 1;
      }
      for (let c = 0; c < chains; c++) {
        const g = group[c];
        const sign = chainColor[c] === 1 ? 1 : -1;
        const mine = chainColor[c] === toMove;
        const f = c * NB;
        feat[f + NA + 0] = (sign * sumLibs[c]) / chainLibs[c];
        feat[f + NA + 1] = roomCount[g] ? (sign * sumRoom[g]) / roomCount[g] : 0;
        feat[f + NA + 2] = friend[c];
        feat[f + NA + 3] = foeLife[c];
        feat[f + NA + 4] = groupTop[g];
        const d = foeWeak[c];
        let race = 0;
        if (d >= 0) {
          const ahead = groupLibs[g] + (mine ? 1 : 0) - groupLibs[group[d]] - (mine ? 0 : 1);
          race = Math.max(-1, Math.min(1, ahead / 4)) * (1 - life0[d]);
        }
        const tight = 1 - reach[g];
        feat[f + NA + 5] = reach[g];
        feat[f + NA + 6] = eyes[g] === 0 ? tight : 0;
        feat[f + NA + 7] = eyes[g] === 1 ? tight : 0;
        feat[f + NA + 8] = (tight * Math.min(8, eyeSpace[g])) / 8;
        feat[f + NA + 9] = tight * race;
        feat[f + NA + 10] = race;
        feat[f + NA + 11] = solid[c] < 2 ? tight * (1 - Math.min(8, eyeSpace[g]) / 8) : 0;
        if (K.heldOn) {
          const s = chainSphere[c];
          feat[f + NA + 12] = Math.min(12, sphereEmpty[s]) / 12;
          feat[f + NA + 13] = Math.min(12, sphereStones[s] - chainSize[c]) / 12;
          feat[f + NA + 14] = sphereTop[s];
          feat[f + NA + 15] = sphereEmpty[s] === 0 ? 1 : 0;
          feat[f + NA + 16] = sphereEmpty[s] > 0 && sphereEmpty[s] < 3 ? 1 : 0;
        }
        if (proof?.alive[c]) continue;
        let x = 0;
        for (let j = 0; j < NB; j++) x += w[j] * feat[f + j];
        life[c] = 1 / (1 + Math.exp(-x));
      }
      for (let c = 0; c < chains; c++) life0[c] = life[c];
      // Note: the trees read the features of the last stage, so its walk can wait for them.
      if (stage < K.stages || (!treeCount && !layers.length)) combine(board);
    }
    if (treeCount) {
      const inner = (1 << treeDepth) - 1;
      const leaves = 1 << treeDepth;
      for (let c = 0; c < chains; c++) {
        // Note: the trees were fitted on the chains the formula leaves in doubt.
        if (proof?.alive[c] || life[c] <= treeGate || life[c] >= 1 - treeGate) continue;
        const f = c * NB;
        const p = Math.min(1 - 1e-4, Math.max(1e-4, life[c]));
        let x = Math.log(p / (1 - p));
        for (let t = 0, a = 0, l = -inner; t < treeCount; t++, a += inner, l += leaves) {
          let node = 0;
          for (let d = 0; d < treeDepth; d++) node = 2 * node + 1 + (feat[f + treeFeature[a + node]] >= treeCut[a + node] ? 1 : 0);
          x += treeLeaf[l + node];
        }
        life[c] = 1 / (1 + Math.exp(-x));
      }
      if (!layers.length) combine(board);
    }
    if (K.heat > 0) trigger(board, chains, proof);
    if (!layers.length) return;
    // Note: the gate keeps the life before the chain layers where nothing is flagged; the last walk then runs on it.
    if (K.gate && K.heat > 0 && !flaggedCount) { combine(board); skipCount++; }
    else applyLayers(board, toMove, chains, proof);
  }

  /**
   * The orchestrator's trigger (`heat` > 0) on the life as it stands: flags every chain whose stake reaches `heat`
   * (1) and every opposing chain of at most 3 liberties next to one of them (2, a race partner).
   */
  function trigger(board, chains, proof) {
    flaggedCount = 0;
    topStone = -1;
    let topChain = -1;
    for (let c = 0; c < chains; c++) {
      const L = life[c];
      stake[c] = 8 * chainSize[c] * L * (1 - L);
      flag[c] = !proof?.alive[c] && stake[c] >= K.heat ? 1 : 0;
      if (!flag[c]) continue;
      flaggedCount++;
      if (topChain < 0 || stake[c] > stake[topChain]) topChain = c;
    }
    if (!flaggedCount) return;
    for (let p = 0; p < n; p++) {
      if (!board[p] || flag[chainOf[p]] !== 1) continue;
      if (topStone < 0 && chainOf[p] === topChain) topStone = p;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0 || board[q] !== 3 - board[p]) continue;
        const d = chainOf[q];
        if (!flag[d] && chainLibs[d] <= 3 && !proof?.alive[d]) { flag[d] = 2; flaggedCount++; }
      }
    }
  }

  /** True when a neighbour of the empty point `p` holds a stone of a chain the last judgement flagged. */
  function hotAt(board, p) {
    if (!flaggedCount) return false;
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q >= 0 && board[q] && flag[chainOf[q]]) return true;
    }
    return false;
  }

  /** Fills the features of every switched-on layer and moves the life of each unproven chain by their weighted sum in the logit. */
  function applyLayers(board, toMove, chains, proof) {
    for (const l of layers) l.fill(board, toMove, chains, layerFeat, layerWidth, l.offset);
    for (const l of layers) {
      if (!l.w.length) continue;
      for (let c = 0; c < chains; c++) {
        if (proof?.alive[c]) continue;
        const p = Math.min(1 - 1e-4, Math.max(1e-4, life[c]));
        let x = Math.log(p / (1 - p));
        for (let j = 0, f = c * layerWidth + l.offset; j < l.width; j++) x += l.w[j] * layerFeat[f + j];
        life[c] = 1 / (1 + Math.exp(-x));
      }
    }
    combine(board);
  }


  /** Floods each colour's stones together with the empty points it holds, and counts what each flood contains. */
  function spheres(board) {
    // Note: the colour that holds a point is its stone, or the walk's owner by more than `sphere`.
    for (let p = 0; p < n; p++) {
      holder[p] = board[p] ? board[p] : U[p] > K.sphere ? 1 : U[p] < -K.sphere ? 2 : 0;
      sphereOf[p] = -1;
    }
    let count = 0;
    for (let p0 = 0; p0 < n; p0++) {
      if (sphereOf[p0] >= 0) continue;
      const side = holder[p0];
      if (!side) continue;
      let end = 1;
      let empty = 0;
      let stones = 0;
      let top = 0;
      queue[0] = p0;
      sphereOf[p0] = count;
      for (let i = 0; i < end; i++) {
        const p = queue[i];
        if (board[p]) {
          stones++;
          chainSphere[chainOf[p]] = count;
          if (life0[chainOf[p]] > top) top = life0[chainOf[p]];
        } else empty++;
        for (let k = p * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q < 0 || sphereOf[q] >= 0 || holder[q] !== side) continue;
          sphereOf[q] = count;
          queue[end++] = q;
        }
      }
      sphereEmpty[count] = empty;
      sphereStones[count] = stones;
      sphereTop[count] = top;
      count++;
    }
  }

  /** Share of `spaceFree` points that the room of group `g` reaches in the areas its colour can still use. */
  function spaceReach(g, color) {
    const lab = space[color];
    const stamp = ++spaceGen;
    let total = 0;
    for (let i = 0; i < rooms; i++) {
      if (roomGroup[i] !== g) continue;
      const a = lab[roomPoint[i]];
      if (a < 0 || spaceSeen[a] === stamp) continue;
      spaceSeen[a] = stamp;
      total += spaceSize[color][a];
      if (total >= K.spaceFree) return 1;
    }
    return total / K.spaceFree;
  }

  /** The points, the open share and the win chance from the lives and owners. */
  function count(board, toMove, margin, proof) {
    if (pointLayers.length) applyPoints(board, toMove);
    let score = margin;
    let open = 0;
    for (let p = 0; p < n; p++) {
      if (board[p]) {
        const L = life[chainOf[p]];
        const sign = board[p] === 1 ? 1 : -1;
        own[p] = sign * (2 * L - 1);
        score -= sign * 2 * (1 - L);
        open += 2 * Math.min(L, 1 - L);
      } else {
        if (proof?.territory[p]) own[p] = proof.territory[p] === 1 ? 1 : -1;
        else if (K.sealed && sealed[p]) own[p] = sealed[p];
        score += own[p];
        open += 1 - Math.abs(own[p]);
      }
    }
    plain = score;
    openShare = open;
    // Note: the block count was fitted with its own cap on the mover's lead.
    const tempo = Math.min(K.blocks && K.field ? K.blockTempo : K.tempoMax, K.tempo * open);
    score += toMove === 1 ? tempo : -tempo;
    total = score;
    let win;
    if (K.blocks && K.field) win = blockChance(score, open);
    else {
      const width = scale * (K.sharpen + (1 - K.sharpen) * Math.min(1, (2 * open) / n));
      win = 1 / (1 + Math.exp(-score / width));
    }
    return termLayers.length ? applyTerms(board, toMove, win) : win;
  }

  /** Fills the point features and mixes them into the owner of every empty point in the logit; the features are Black-positive. */
  function applyPoints(board, toMove) {
    for (const l of pointLayers) l.fill(board, toMove, pointFeat, pointWidth, l.offset);
    for (const l of pointLayers) {
      if (!l.w.length) continue;
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        const q = Math.min(1 - 1e-4, Math.max(1e-4, (own[p] + 1) / 2));
        let x = Math.log(q / (1 - q));
        for (let j = 0, f = p * pointWidth + l.offset; j < l.width; j++) x += l.w[j] * pointFeat[f + j];
        own[p] = 2 / (1 + Math.exp(-x)) - 1;
      }
    }
  }

  /** Fills the term features of the whole position and moves Black's win chance by their weighted sum in the logit; the features are Black-positive. */
  function applyTerms(board, toMove, win) {
    for (const l of termLayers) l.fill(board, toMove, termFeat, l.offset);
    // Note: without weights the win chance stays exactly as it was, whatever the clamp would do to extreme values.
    if (!termLayers.some((l) => l.w.length)) return win;
    const q = Math.min(1 - 1e-4, Math.max(1e-4, win));
    let x = Math.log(q / (1 - q));
    for (const l of termLayers) {
      if (!l.w.length) continue;
      for (let j = 0; j < l.width; j++) x += l.w[j] * termFeat[l.offset + j];
    }
    return 1 / (1 + Math.exp(-x));
  }

  /**
   * Black's win chance when the `blocks` groups most in doubt each live or die as a whole. A mean lead
   * hides that a group and its land fall together: every outcome of those groups gets its own count.
   * A group's swing is `blockStone` points per stone and `blockLand` per point its colour owns in its room.
   */
  function blockChance(score, open) {
    const chains = chainCount;
    for (let c = 0; c < chains; c++) blockLife[c] = blockLand[c] = 0;
    for (let c = 0; c < chains; c++) blockLife[group[c]] += chainSize[c] * life[c];
    roomSame[1].fill(0);
    roomSame[2].fill(0);
    for (let i = 0; i < rooms; i++) roomSame[chainColor[roomGroup[i]]][roomPoint[i]]++;
    for (let i = 0; i < rooms; i++) {
      const g = roomGroup[i];
      const p = roomPoint[i];
      const v = chainColor[g] === 1 ? own[p] : -own[p];
      if (v > 0) blockLand[g] += v / roomSame[chainColor[g]][p];
    }
    const k = Math.min(4, K.blocks);
    let count = 0;
    for (let g = 0; g < chains; g++) {
      if (group[g] !== g) continue;
      const L = blockLife[g] / groupStones[g];
      if (L <= 0.02 || L >= 0.98) continue;
      const swing = K.blockStone * groupStones[g] + K.blockLand * blockLand[g];
      const stake = swing * swing * L * (1 - L);
      let at;
      if (count < k) at = count++;
      else if (stake > topStake[k - 1]) at = k - 1;
      else continue;
      while (at > 0 && topStake[at - 1] < stake) {
        topBlock[at] = topBlock[at - 1]; topStake[at] = topStake[at - 1]; topSwing[at] = topSwing[at - 1];
        at--;
      }
      topBlock[at] = g; topStake[at] = stake; topSwing[at] = swing;
    }
    const width = K.blockBase + K.blockOpen * open + 1e-3;
    let chance = 0;
    for (let mask = 0; mask < 1 << count; mask++) {
      let weight = 1;
      let x = score;
      for (let j = 0; j < count; j++) {
        const g = topBlock[j];
        const L = blockLife[g] / groupStones[g];
        const sign = chainColor[g] === 1 ? 1 : -1;
        if ((mask >> j) & 1) { weight *= L; x += sign * topSwing[j] * (1 - L); }
        else { weight *= 1 - L; x -= sign * topSwing[j] * L; }
      }
      chance += weight / (1 + Math.exp(-x / width));
    }
    return chance;
  }

  /**
   * Lists the empty points each group touches, directly or through one empty point (its room),
   * and the pairs of opposing chains that touch or share a liberty.
   */
  function links(board) {
    rooms = foes = 0;
    for (let i = 0; i < free; i++) {
      const p = empties[i];
      const stamp = ++gen;
      for (let k = p * 4, e = k + 4; k < e; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (board[q]) {
          room(group[chainOf[q]], p, stamp);
          for (let j = k + 1; j < e; j++) {
            const r = nbr[j];
            if (r >= 0 && board[r] && board[r] !== board[q]) foe(chainOf[q], chainOf[r]);
          }
          continue;
        }
        for (let j = q * 4, f = j + 4; j < f; j++) {
          const r = nbr[j];
          if (r >= 0 && board[r]) room(group[chainOf[r]], p, stamp);
        }
      }
    }
    for (let p = 0; p < n; p++) {
      if (!board[p]) continue;
      const right = nbr[p * 4 + 2];
      const down = nbr[p * 4 + 3];
      if (right >= 0 && board[right] && board[right] !== board[p]) foe(chainOf[p], chainOf[right]);
      if (down >= 0 && board[down] && board[down] !== board[p]) foe(chainOf[p], chainOf[down]);
    }
  }

  function room(g, p, stamp) {
    if (seen[g] === stamp) return;
    seen[g] = stamp;
    roomGroup[rooms] = g;
    roomPoint[rooms++] = p;
  }

  function foe(a, b) {
    foeA[foes] = a;
    foeB[foes++] = b;
  }

  /** Chain `c` gains from a weak neighbour chain `d`. */
  function press(c, d) {
    // Note: in a race the side to move may be one liberty behind.
    if (K.race && chainLibs[c] + (chainColor[c] === mover ? 1 : 0) <= chainLibs[d]) return;
    const v = (1 - life[d]) * Math.min(1, chainSize[d] / 3);
    const g = group[c];
    if (v > weak[g]) weak[g] = v;
  }

  function falseEye(board, p, color) {
    const x = p % size;
    const y = (p - x) / size;
    let off = 0;
    let bad = 0;
    for (const [dx, dy] of DIAGONALS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) off = 1;
      else if (board[ny * size + nx] === 3 - color) bad++;
    }
    return bad + off >= 2;
  }

  /** The chance that the referee takes chain `c` off as dead, after `evaluate`. */
  function verdict(c) {
    const p = Math.min(1 - 1e-4, Math.max(1e-4, life[c]));
    if (!hasVerdict) return 1 - p;
    let x = K.deadW[NB] * Math.log(p / (1 - p));
    for (let j = 0, f = c * NB; j < NB; j++) x += K.deadW[j] * feat[f + j];
    return 1 / (1 + Math.exp(-x));
  }

  return { own, group, life, chainOf, chainSize, chainLibs, chainColor, evaluate, verdict, chains: label, score: () => total, tense: () => tense,
    feat, layerFeat, layerWidth, pointFeat, pointWidth, termFeat, termWidth, layerNames: (kind = 'chain') => enabled.filter((l) => l.kind === kind).flatMap((l) => l.names),
    layerSlice: (id) => enabled.find((l) => l.id === id), count: () => chainCount, open: () => openShare, plain: () => plain,
    flag, stake, flagged: () => flaggedCount, top: () => topStone, hotAt, skips: () => skipCount };
}

const DIAGONALS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
