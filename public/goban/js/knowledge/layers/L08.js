/**
 * Layer L08, ambient temperature of the endgame (approach #8 of the road to 95; kind: win-chance term). First step of the
 * thermography idea: the tempo term of the judgement is a flat share of the open points, whoever is to move; here the value of the
 * move to play is read from the position. Full thermographs (mean value and temperature of a partisan game tree per pocket) are not
 * built; sealed pockets of at most `POCKET_MAX` points are only counted.
 * Readings the text leaves open, chosen as the simplest:
 * - the walk field `ctx.own` (Black-positive owner, -1 to 1, stones included) stands for the Bouzy walls and the meta-groups;
 * - `T_grad`, the largest local swing, is the largest sum over an empty point of |own[p] - own[q]| over its neighbours q, in points;
 * - `T_region` is the largest mass of a contested region: the sum of 1 - |own| over a connected set of empty points with |own| below `CONTEST`;
 * - `T_decay` is the stone-count fallback: `TEMP_START` points with no stone, falling linearly to `TEMP_END` at `DECAY_STONES` stones;
 * - the ambient temperature `T_amb` is the largest of the three (the text takes the largest over pockets and falls back to the decay);
 * - a sealed pocket is a connected set of at most `POCKET_MAX` empty points bordered by stones of one colour only; one bordered by both
 *   colours is a hot pocket;
 * - the temperatures are divided by `TEMP_SCALE`, and the terms are Black-positive: the sign is +1 when Black is to move, -1 for White.
 * Features: the steepest swing, the largest contested region, the stone-count temperature, the ambient temperature and the ambient one times
 * the open share, each times the mover's sign; the sealed pockets and the hot pockets, times the mover's sign; then, Black-positive without
 * the mover (Black minus White): the points of sealed pockets, of pockets of one, two, three and four to six points, the points of larger
 * areas that one colour alone borders, and the points of sealed pockets weighted by the weakness (1 - life) of their weakest border chain.
 * In the fit the pocket and area points carry most of the gain; the temperatures carry little.
 * The features are pure functions of the position and use no colour labels: a colour swap negates them, a board symmetry keeps them.
 */
const TEMP_START = 14;
const TEMP_END = 2;
const DECAY_STONES = 40;
const TEMP_SCALE = 14;
const POCKET_MAX = 6;
const CONTEST = 0.5;
const POCKET_SCALE = 4;

export const L08 = Object.freeze({
  id: 'L08',
  kind: 'term',
  create(ctx) {
    const { n, nbr, own, empties, chainOf, life } = ctx;
    const names = [
      'mover x steepest local swing',
      'mover x largest contested region',
      'mover x stone-count temperature',
      'mover x ambient temperature',
      'mover x ambient temperature x open share',
      'mover x sealed pockets',
      'mover x hot pockets',
      'sealed pocket points, Black minus White',
      'one-point pockets, Black minus White',
      'two-point pockets, Black minus White',
      'three-point pockets, Black minus White',
      'four to six point pockets, Black minus White',
      'large one-colour areas, Black minus White',
      'weak-border pocket points, Black minus White',
    ];
    const width = names.length;
    const queue = new Int16Array(n);
    const mark = new Int32Array(n);
    let gen = 0;

    function fill(board, toMove, out, offset) {
      const free = ctx.free;
      const sign = toMove === 1 ? 1 : -1;
      let grad = 0;
      for (let i = 0; i < free; i++) {
        const p = empties[i];
        let sum = 0;
        for (let k = p * 4, e = k + 4; k < e; k++) {
          const q = nbr[k];
          if (q >= 0) sum += Math.abs(own[p] - own[q]);
        }
        if (sum > grad) grad = sum;
      }
      // Note: one flood over the empty points labels the sealed and the hot pockets.
      let sealed = 0;
      let hot = 0;
      let blackPoints = 0;
      let whitePoints = 0;
      let one = 0;
      let two = 0;
      let three = 0;
      let more = 0;
      let large = 0;
      let weak = 0;
      gen++;
      for (let i = 0; i < free; i++) {
        const p0 = empties[i];
        if (mark[p0] === gen) continue;
        let end = 1;
        let mask = 0;
        let strong = 1;
        queue[0] = p0;
        mark[p0] = gen;
        for (let h = 0; h < end; h++) {
          const p = queue[h];
          for (let k = p * 4, e = k + 4; k < e; k++) {
            const q = nbr[k];
            if (q < 0) continue;
            if (board[q]) {
              mask |= board[q];
              if (life[chainOf[q]] < strong) strong = life[chainOf[q]];
            }
            else if (mark[q] !== gen) {
              mark[q] = gen;
              queue[end++] = q;
            }
          }
        }
        if (end > POCKET_MAX) {
          if (mask === 1) large += end;
          else if (mask === 2) large -= end;
          continue;
        }
        if (mask === 1 || mask === 2) {
          const side = mask === 1 ? 1 : -1;
          sealed++;
          weak += side * end * (1 - strong);
          if (side === 1) blackPoints += end;
          else whitePoints += end;
          if (end === 1) one += side;
          else if (end === 2) two += side;
          else if (end === 3) three += side;
          else more += side;
        }
        else if (mask === 3) hot++;
      }
      // Note: a second flood over the contested empty points finds the region of the largest mass.
      let region = 0;
      gen++;
      for (let i = 0; i < free; i++) {
        const p0 = empties[i];
        if (mark[p0] === gen || Math.abs(own[p0]) >= CONTEST) continue;
        let end = 1;
        let mass = 0;
        queue[0] = p0;
        mark[p0] = gen;
        for (let h = 0; h < end; h++) {
          const p = queue[h];
          mass += 1 - Math.abs(own[p]);
          for (let k = p * 4, e = k + 4; k < e; k++) {
            const q = nbr[k];
            if (q < 0 || board[q] || mark[q] === gen || Math.abs(own[q]) >= CONTEST) continue;
            mark[q] = gen;
            queue[end++] = q;
          }
        }
        if (mass > region) region = mass;
      }
      const stones = n - free;
      const decay = TEMP_END + (TEMP_START - TEMP_END) * Math.max(0, 1 - stones / DECAY_STONES);
      const amb = Math.max(grad, region, decay);
      const openShare = ctx.open / n;
      out[offset] = (sign * grad) / TEMP_SCALE;
      out[offset + 1] = (sign * region) / TEMP_SCALE;
      out[offset + 2] = (sign * decay) / TEMP_SCALE;
      out[offset + 3] = (sign * amb) / TEMP_SCALE;
      out[offset + 4] = (sign * amb * openShare) / TEMP_SCALE;
      out[offset + 5] = (sign * sealed) / POCKET_SCALE;
      out[offset + 6] = (sign * hot) / POCKET_SCALE;
      out[offset + 7] = (blackPoints - whitePoints) / POCKET_SCALE;
      out[offset + 8] = one / POCKET_SCALE;
      out[offset + 9] = two / POCKET_SCALE;
      out[offset + 10] = three / POCKET_SCALE;
      out[offset + 11] = more / POCKET_SCALE;
      out[offset + 12] = large / (POCKET_SCALE * POCKET_SCALE);
      out[offset + 13] = weak / POCKET_SCALE;
    }

    return { width, names, fill };
  },
});
