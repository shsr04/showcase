/**
 * Detectors for the opening-direction concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 *
 * Only the opening shapes the board proves are detected: a corner move into an
 * empty corner, approaches, enclosures, pincers, extensions along the side,
 * the 3-3 invasion, shoulder hits and caps on lone stones, the Shusaku
 * patterns, and a low move while a corner is empty. Every fact has the move
 * as `key` and the mover's colour; `third-and-fourth-line` is a penalty (the
 * mover's mistake), all others are bonuses. Geometry is read in the frame of a corner: `rel` coords
 * count lines from that corner's two edges, 0 being the first line.
 */
import { skip, fact, memo, chain } from './util.js';
import wholeBoard from './whole-board.js';
import { opening as plans } from './plans.js';

/** Corner-region size: rel coords 0..CORNER_BOX (lines 1 to 6) on large boards. */
const CORNER_BOX = 5;

/** Line of a coordinate, 0 for the first line, counted from the nearer edge. */
const lineOf = (n, v) => Math.min(v, n - 1 - v);

/** Lowest line of a point, 0 for the first line. */
const lowLine = (n, p) => Math.min(lineOf(n, p % n), lineOf(n, (p - (p % n)) / n));

/**
 * The corner frame a point lies in, or null on a middle line.
 * @returns {{fx: boolean, fy: boolean}|null} fx/fy: the corner is on the far side of that axis
 */
function frameOf(n, p) {
  const x = p % n;
  const y = (p - x) / n;
  const m = (n - 1) / 2;
  if (x === m || y === m) return null;
  return { fx: x > m, fy: y > m };
}

/** Point to [rx, ry] in a corner frame. */
function toRel(n, f, p) {
  const x = p % n;
  const y = (p - x) / n;
  return [f.fx ? n - 1 - x : x, f.fy ? n - 1 - y : y];
}

/** [rx, ry] in a corner frame to a point, or -1 off the board. */
function fromRel(n, f, rx, ry) {
  if (rx < 0 || ry < 0 || rx >= n || ry >= n) return -1;
  return (f.fy ? n - 1 - ry : ry) * n + (f.fx ? n - 1 - rx : rx);
}

/** Last rel coord of the corner box on this board (stays short of the middle line). */
const boxEnd = (n) => Math.min(CORNER_BOX, Math.ceil((n - 1) / 2) - 1);

/** True when the corner box of frame f holds no stone. */
function cornerEmpty(pos, f) {
  const n = pos.size;
  const e = boxEnd(n);
  for (let ry = 0; ry <= e; ry++) {
    for (let rx = 0; rx <= e; rx++) if (pos.board[fromRel(n, f, rx, ry)]) return false;
  }
  return true;
}

const FRAMES = [{ fx: false, fy: false }, { fx: true, fy: false }, { fx: false, fy: true }, { fx: true, fy: true }];

/** Stones on the board. */
function stoneCount(pos) {
  let k = 0;
  for (let i = 0; i < pos.board.length; i++) if (pos.board[i]) k++;
  return k;
}

/** Stones on the board before the move, once per ctx. */
const stonesBefore = (ctx) => memo(ctx, 'opening-direction:stones', () => stoneCount(ctx.before));

/** True while at most an eighth of the points are taken, the empty board included. */
const early = (ctx) => stonesBefore(ctx) <= (ctx.before.size * ctx.before.size) / 8;

/**
 * True in the opening: at least one stone stands on the board (so the first
 * move of a game gives no fact) and at most an eighth of the points are taken.
 */
const opening = (ctx) => stonesBefore(ctx) >= 1 && early(ctx);

/** Stones within Chebyshev distance r of p. */
function stonesNear(pos, p, r) {
  const n = pos.size;
  const x0 = p % n;
  const y0 = (p - x0) / n;
  const out = [];
  for (let y = Math.max(0, y0 - r); y <= Math.min(n - 1, y0 + r); y++) {
    for (let x = Math.max(0, x0 - r); x <= Math.min(n - 1, x0 + r); x++) if (pos.board[y * n + x]) out.push(y * n + x);
  }
  return out;
}

/** True when every stone within Chebyshev distance r of p is in `allowed`. */
const onlyNear = (pos, p, r, allowed) => stonesNear(pos, p, r).every((q) => allowed.includes(q));

/** True for rel coords of a komoku or 4-4 point. */
const isKomokuOrStar = (rx, ry) => (rx === 2 && ry === 3) || (rx === 3 && ry === 2) || (rx === 3 && ry === 3);

/** Corner stone points: lines 3-4, 4-4, 3-5 and 4-5 (rel 2 or 3 and rel 3 or 4). */
const isCornerPoint = (rx, ry) => Math.min(rx, ry) >= 2 && Math.min(rx, ry) <= 3 && Math.max(rx, ry) >= 3 && Math.max(rx, ry) <= 4;

/**
 * Enclosure and approach geometry: k is a komoku or 4-4 stone and w stands two
 * or three lines further along an edge on whose fourth line k stands (for a
 * komoku the long side only), level with k or one line closer to that edge, on
 * its third or fourth line. This is where the corner's owner encloses and
 * where the opponent approaches.
 * @returns {{f, along: 'x'|'y', d: number, e: number, perp: number, t: number}|null}
 *   d: lines along the edge, e: perpendicular offset (-1 or 0), perp: w's rel
 *   line to that edge, t: w's rel coord along the edge
 */
function pairGeom(n, k, w) {
  const f = frameOf(n, k);
  if (!f) return null;
  const [kx, ky] = toRel(n, f, k);
  if (!isKomokuOrStar(kx, ky) || lowLine(n, w) < 2) return null;
  const [wx, wy] = toRel(n, f, w);
  const test = (along, ka, kp, wa, wp) => {
    const d = wa - ka;
    const e = wp - kp;
    if (kp === 3 && (d === 2 || d === 3) && (e === -1 || e === 0) && (wp === 2 || wp === 3) && n - 1 - wa >= 3) {
      return { f, along, d, e, perp: wp, t: wa };
    }
    return null;
  };
  return test('x', kx, ky, wx, wy) || test('y', ky, kx, wy, wx);
}

/** [along, perp] rel coords of p in the frame and orientation of a pair geometry. */
function alongPerp(n, g, p) {
  const [rx, ry] = toRel(n, g.f, p);
  return g.along === 'x' ? [rx, ry] : [ry, rx];
}

/**
 * The approach the move makes: a lone enemy corner stone with the move at an
 * approach point of it, and nothing else near either.
 * @returns {{k: number, g: object}|null}
 */
function approach(ctx) {
  return memo(ctx, 'opening-direction:approach', () => {
    const { before, move } = ctx;
    const n = before.size;
    const l = lowLine(n, move);
    if (l < 2 || l > 3) return null;
    for (const k of stonesNear(before, move, 3)) {
      if (before.board[k] !== 3 - ctx.color) continue;
      const g = pairGeom(n, k, move);
      if (g && onlyNear(before, k, 4, [k]) && onlyNear(before, move, 2, [k])) return { k, g };
    }
    return null;
  });
}

/**
 * corner-approach: the move stands at an approach point of a lone enemy komoku
 * or 4-4 stone (see pairGeom) with no other stone near. Mover's colour.
 * Points: the move and the corner stone.
 */
function cornerApproach(ctx) {
  if (skip(ctx)) return [];
  const a = approach(ctx);
  return a ? [fact(ctx.color, [ctx.move, a.k], ctx.move, 0)] : [];
}

/**
 * low-approach: a corner approach on the third line, a knight's move from a
 * komoku or star point stone. Mover's colour. Points: the move and the stone.
 */
function lowApproach(ctx) {
  if (skip(ctx)) return [];
  const a = approach(ctx);
  if (!a || a.g.d !== 2 || a.g.e !== -1 || a.g.perp !== 2) return [];
  return [fact(ctx.color, [ctx.move, a.k], ctx.move, 0)];
}

/**
 * high-approach: a corner approach on the fourth line, a one-space jump from a
 * komoku or star point stone. Mover's colour. Points: the move and the stone.
 */
function highApproach(ctx) {
  if (skip(ctx)) return [];
  const a = approach(ctx);
  if (!a || a.g.d !== 2 || a.g.e !== 0 || a.g.perp !== 3) return [];
  return [fact(ctx.color, [ctx.move, a.k], ctx.move, 0)];
}

/**
 * corner-enclosure: the move and an own stone form an enclosure (corner stone
 * plus a stone at its enclosure point, either one being the move) and no
 * other stone stands near them. Mover's colour. Points: both stones.
 */
function cornerEnclosure(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const { after, move } = ctx;
  const n = after.size;
  const l = lowLine(n, move);
  if (l < 2 || l > 4) return [];
  for (const s of stonesNear(ctx.before, move, 3)) {
    if (ctx.before.board[s] !== ctx.color) continue;
    for (const [k, w] of [[s, move], [move, s]]) {
      if (pairGeom(n, k, w) && onlyNear(after, k, 3, [k, w]) && onlyNear(after, w, 2, [k, w])) {
        return [fact(ctx.color, [k, w], move, 0)];
      }
    }
  }
  return [];
}

/**
 * The pincer the move makes: an own corner stone k, a lone enemy approach
 * stone a at its approach point, and the move two to four lines beyond a
 * along the same edge, on the third or fourth line.
 * @returns {{k: number, a: number, g: object, gap: number, perp: number}|null}
 */
function pincerOf(ctx) {
  return memo(ctx, 'opening-direction:pincer', () => {
    const { before, move } = ctx;
    const n = before.size;
    const l = lowLine(n, move);
    if (l < 2 || l > 3) return null;
    for (const a of stonesNear(before, move, 4)) {
      if (before.board[a] !== 3 - ctx.color) continue;
      for (const k of stonesNear(before, a, 3)) {
        if (before.board[k] !== ctx.color) continue;
        const g = pairGeom(n, k, a);
        if (!g) continue;
        const [t, perp] = alongPerp(n, g, move);
        const gap = t - g.t;
        if (gap < 2 || gap > 4 || (perp !== 2 && perp !== 3)) continue;
        if (onlyNear(before, k, 3, [k, a]) && onlyNear(before, a, 2, [k, a]) && onlyNear(before, move, 1, [])) {
          return { k, a, g, gap, perp };
        }
      }
    }
    return null;
  });
}

/**
 * pincer: the move stands beyond a lone enemy approach stone along the edge,
 * so the stone sits between it and the mover's corner stone. Mover's colour.
 * Points: the move, the approach stone and the corner stone.
 */
function pincer(ctx) {
  if (skip(ctx)) return [];
  const p = pincerOf(ctx);
  return p ? [fact(ctx.color, [ctx.move, p.a, p.k], ctx.move, 0)] : [];
}

/**
 * two-space-high-pincer: a pincer on the fourth line, with two empty points
 * between it and a one-space high approach stone. Mover's colour.
 * Points: the move, the approach stone and the corner stone.
 */
function twoSpaceHighPincer(ctx) {
  if (skip(ctx)) return [];
  const p = pincerOf(ctx);
  if (!p || p.gap !== 3 || p.perp !== 3 || p.g.d !== 2 || p.g.e !== 0 || p.g.perp !== 3) return [];
  return [fact(ctx.color, [ctx.move, p.a, p.k], ctx.move, 0)];
}

/** Farthest column the side scan looks at, in lines along the edge. */
const SIDE_SCAN = 6;

/**
 * The side lines through the move: for each edge whose third or fourth line
 * holds the move, while the move stands at least on the fifth line from the
 * other edges, the first column (lines 1 to 5 from that edge) holding a
 * stone in each direction along the edge, within SIDE_SCAN lines.
 * @returns {{edge, dir: number, t: number, room: number, hit: {s: number, own: number[], enemy: number[]}|null}[]}
 *   room: columns left on the board in that direction
 */
function sideScan(ctx) {
  return memo(ctx, 'opening-direction:sides', () => {
    const { before, move } = ctx;
    const n = before.size;
    const x = move % n;
    const y = (move - x) / n;
    const out = [];
    for (const [perpAxis, pv, tv] of [['x', x, y], ['y', y, x]]) {
      const perp = lineOf(n, pv);
      if ((perp !== 2 && perp !== 3) || lineOf(n, tv) < 4) continue;
      const far = pv > (n - 1) / 2;
      for (const dir of [-1, 1]) {
        let hit = null;
        const room = dir < 0 ? tv : n - 1 - tv;
        for (let s = 1; s <= Math.min(SIDE_SCAN, room) && !hit; s++) {
          const t = tv + dir * s;
          const own = [];
          const enemy = [];
          for (let k = 0; k <= 4; k++) {
            const pp = far ? n - 1 - k : k;
            const q = perpAxis === 'x' ? t * n + pp : pp * n + t;
            if (before.board[q] === ctx.color) own.push(q);
            else if (before.board[q]) enemy.push(q);
          }
          if (own.length || enemy.length) hit = { s, own, enemy };
        }
        out.push({ perpAxis, far, dir, t: tv, room, hit });
      }
    }
    return out;
  });
}

/** True when an enemy stone touches the move or stands diagonally next to it. */
const enemyClose = (ctx) => stonesNear(ctx.before, ctx.move, 1).some((q) => ctx.before.board[q] === 3 - ctx.color);

/** True when an enemy chain of three or more stones stands within three lines of the move. */
const enemyWallNear = (ctx) => stonesNear(ctx.before, ctx.move, 3)
  .some((q) => ctx.before.board[q] === 3 - ctx.color && chain(ctx.before, q).stones.length >= 3);

/** Rel line of q to the edge a side scan runs along. */
const perpLine = (n, side, q) => {
  const v = side.perpAxis === 'x' ? q % n : (q - (q % n)) / n;
  return side.far ? n - 1 - v : v;
};

/**
 * extension: the move stands on the third or fourth line of a side, two to
 * four empty columns (lines 1 to 5) away from own stones on the second to
 * fifth line, with no enemy stone in that column or touching the move, and no
 * enemy chain of three or more stones within three lines of the move.
 * Mover's colour. Points: the move and the own stones of that column.
 */
function extension(ctx) {
  if (skip(ctx) || ctx.captured.length || enemyClose(ctx) || enemyWallNear(ctx)) return [];
  const n = ctx.before.size;
  for (const side of sideScan(ctx)) {
    const h = side.hit;
    if (!h || h.s < 3 || h.s > 5 || h.enemy.length) continue;
    const base = h.own.filter((q) => perpLine(n, side, q) >= 1);
    if (base.length) return [fact(ctx.color, [ctx.move, ...base], ctx.move, 0)];
  }
  return [];
}

/** True when q stands in a corner region (both rel lines 1 to 5). */
function inCorner(n, q) {
  const f = frameOf(n, q);
  if (!f) return false;
  const [rx, ry] = toRel(n, f, q);
  return rx <= 4 && ry <= 4;
}

/**
 * extension-pincer: along one side, the move is an extension (two to five
 * empty columns) from an own corner stone and stands one to three empty
 * columns short of a lone enemy stone on the third or fourth line.
 * Mover's colour. Points: the move, the corner stones and the enemy stone.
 */
function extensionPincer(ctx) {
  if (skip(ctx) || ctx.captured.length || enemyClose(ctx)) return [];
  const { before } = ctx;
  const n = before.size;
  const sides = sideScan(ctx);
  for (const own of sides) {
    const h = own.hit;
    if (!h || h.s < 3 || h.enemy.length) continue;
    const base = h.own.filter((q) => perpLine(n, own, q) >= 1 && inCorner(n, q));
    if (!base.length) continue;
    const other = sides.find((s) => s.perpAxis === own.perpAxis && s.dir === -own.dir);
    const e = other?.hit;
    if (!e || e.s < 2 || e.s > 4 || e.own.length || e.enemy.length !== 1) continue;
    const stone = e.enemy[0];
    const pl = perpLine(n, own, stone);
    if (pl !== 2 && pl !== 3) continue;
    if (!onlyNear(before, stone, 2, [stone]) || stonesNear(before, stone, 3).some((q) => q !== stone && before.board[q] === before.board[stone])) continue;
    return [fact(ctx.color, [ctx.move, ...base, stone], ctx.move, 0)];
  }
  return [];
}

/** True for rel coords of a corners-first point: 3-3, 3-4, 4-4, 3-5 or 4-5, either way round. */
const isCornersFirstPoint = (rx, ry) => (rx === 2 && ry === 2) || isCornerPoint(rx, ry);

/**
 * corners-first: in the opening, the move takes a 3-3, 3-4, 4-4, 3-5 or 4-5
 * point of a corner whose region was empty. Mover's colour. Points: the move.
 * Unlike the other detectors it also speaks on an empty board, the first move
 * of a game; factsForMove keeps that move silent unless asked (`emptyBoard`).
 */
function cornersFirst(ctx) {
  if (skip(ctx)) return [];
  const n = ctx.before.size;
  const f = frameOf(n, ctx.move);
  if (!f) return [];
  const [rx, ry] = toRel(n, f, ctx.move);
  if (!isCornersFirstPoint(rx, ry) || Math.max(rx, ry) > boxEnd(n) || !early(ctx) || !cornerEmpty(ctx.before, f)) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

/**
 * mokuhazushi: the move takes the 3-5 point of a corner whose region was
 * empty, with stones already on the board. Mover's colour. Points: the move.
 */
function mokuhazushi(ctx) {
  if (skip(ctx)) return [];
  const n = ctx.before.size;
  const f = frameOf(n, ctx.move);
  if (!f) return [];
  const [rx, ry] = toRel(n, f, ctx.move);
  if (Math.min(rx, ry) !== 2 || Math.max(rx, ry) !== 4 || boxEnd(n) < 4) return [];
  if (!opening(ctx) || !cornerEmpty(ctx.before, f)) return [];
  return [fact(ctx.color, [ctx.move], ctx.move, 0)];
}

/**
 * third-and-fourth-line (penalty): in the opening, the move goes to the first
 * or second line with no stone within three lines of it, while a whole corner
 * region is still empty. Mover's colour. Points: the move.
 */
function thirdAndFourthLine(ctx) {
  if (skip(ctx)) return [];
  const { before, move } = ctx;
  if (lowLine(before.size, move) > 1 || !opening(ctx)) return [];
  if (stonesNear(before, move, 3).length) return [];
  if (!FRAMES.some((f) => cornerEmpty(before, f))) return [];
  return [fact(ctx.color, [move], move, 0)];
}

/**
 * three-three-invasion: the move takes the 3-3 point under a lone enemy 4-4
 * stone, with no other stone in the corner. Mover's colour.
 * Points: the move and the 4-4 stone.
 */
function threeThreeInvasion(ctx) {
  if (skip(ctx)) return [];
  const { before, move } = ctx;
  const n = before.size;
  const f = frameOf(n, move);
  if (!f) return [];
  const [rx, ry] = toRel(n, f, move);
  if (rx !== 2 || ry !== 2) return [];
  const star = fromRel(n, f, 3, 3);
  if (star < 0 || before.board[star] !== 3 - ctx.color || !onlyNear(before, move, 3, [star])) return [];
  return [fact(ctx.color, [move, star], move, 0)];
}

/**
 * The lone enemy stone on the third or fourth line that the move relates to
 * by `offset`, which maps a stone to the candidate points of the move.
 * Lone: no other stone within two lines of the stone or the move.
 */
function loneLowStone(ctx, points) {
  const { before, move } = ctx;
  const n = before.size;
  for (const e of stonesNear(before, move, 2)) {
    if (before.board[e] !== 3 - ctx.color) continue;
    const l = lowLine(n, e);
    if (l < 2 || l > 3) continue;
    if (!points(n, e).includes(move)) continue;
    if (onlyNear(before, e, 2, [e]) && onlyNear(before, move, 2, [e])) return e;
  }
  return -1;
}

/** Shoulder points of a stone: diagonal, one line higher on every axis where it stands on line 5 or lower. */
function shoulderPoints(n, e) {
  const x = e % n;
  const y = (e - x) / n;
  const steps = (v) => {
    const l = lineOf(n, v);
    const up = v < (n - 1) / 2 ? 1 : -1;
    return l <= 3 ? [up] : [-1, 1];
  };
  const out = [];
  for (const dx of steps(x)) for (const dy of steps(y)) out.push((y + dy) * n + x + dx);
  return out;
}

/** Cap point of a side stone: two lines higher, when the stone stands on line 6 or higher from the other edge. */
function capPoints(n, e) {
  const x = e % n;
  const y = (e - x) / n;
  const lx = lineOf(n, x);
  const ly = lineOf(n, y);
  if (lx <= 3 && ly >= 5) return [y * n + x + (x < (n - 1) / 2 ? 2 : -2)];
  if (ly <= 3 && lx >= 5) return [(y + (y < (n - 1) / 2 ? 2 : -2)) * n + x];
  return [];
}

/**
 * shoulder-hit: the move stands diagonally above a lone enemy stone on the
 * third or fourth line, one line higher toward the centre. Mover's colour.
 * Points: the move and the stone.
 */
function shoulderHit(ctx) {
  if (skip(ctx)) return [];
  const e = loneLowStone(ctx, shoulderPoints);
  return e >= 0 ? [fact(ctx.color, [ctx.move, e], ctx.move, 0)] : [];
}

/**
 * capping-move: the move stands two lines above a lone enemy side stone on the
 * third or fourth line, with the point between empty. Mover's colour.
 * Points: the move and the stone.
 */
function cappingMove(ctx) {
  if (skip(ctx)) return [];
  const e = loneLowStone(ctx, capPoints);
  return e >= 0 ? [fact(ctx.color, [ctx.move, e], ctx.move, 0)] : [];
}

/**
 * shusaku-kosumi: the mover's komoku stone faces a lone low approach (a
 * knight's move along the third line) and the move is the diagonal step from
 * the komoku toward the centre. Mover's colour. Points: the move, the komoku
 * and the approach stone.
 */
function shusakuKosumi(ctx) {
  if (skip(ctx)) return [];
  const { before, move } = ctx;
  const n = before.size;
  for (const k of stonesNear(before, move, 1)) {
    if (before.board[k] !== ctx.color) continue;
    const f = frameOf(n, k);
    if (!f) continue;
    const [kx, ky] = toRel(n, f, k);
    if (!((kx === 2 && ky === 3) || (kx === 3 && ky === 2)) || fromRel(n, f, kx + 1, ky + 1) !== move) continue;
    for (const a of stonesNear(before, k, 2)) {
      if (before.board[a] !== 3 - ctx.color) continue;
      const g = pairGeom(n, k, a);
      if (!g || g.d !== 2 || g.e !== -1 || g.perp !== 2) continue;
      if (onlyNear(before, k, 3, [k, a]) && onlyNear(before, a, 2, [k, a])) return [fact(ctx.color, [move, k, a], move, 0)];
    }
  }
  return [];
}

/**
 * shusaku-opening: the move gives the mover a third stone, and the mover's
 * three stones are komoku points in three corners, while the opponent holds
 * the fourth corner. Mover's colour. Points: the three komoku stones.
 */
function shusakuOpening(ctx) {
  if (skip(ctx)) return [];
  const { after, move } = ctx;
  const n = after.size;
  const isKomoku = (p) => {
    const f = frameOf(n, p);
    if (!f) return null;
    const [rx, ry] = toRel(n, f, p);
    return (rx === 2 && ry === 3) || (rx === 3 && ry === 2) ? f : null;
  };
  if (!isKomoku(move) || !opening(ctx)) return [];
  const own = [];
  for (let i = 0; i < after.board.length; i++) {
    if (after.board[i] !== ctx.color) continue;
    own.push(i);
    if (own.length > 3) return [];
  }
  if (own.length !== 3) return [];
  const used = new Set();
  for (const p of own) {
    const f = isKomoku(p);
    if (!f) return [];
    used.add(`${f.fx}${f.fy}`);
  }
  if (used.size !== 3) return [];
  const last = FRAMES.find((f) => !used.has(`${f.fx}${f.fy}`));
  const e = boxEnd(n);
  let theirs = false;
  for (let ry = 0; ry <= e && !theirs; ry++) {
    for (let rx = 0; rx <= e; rx++) if (after.board[fromRel(n, last, rx, ry)] === 3 - ctx.color) { theirs = true; break; }
  }
  return theirs ? [fact(ctx.color, own, move, 0)] : [];
}

export default {
  ...plans,
  ...wholeBoard,
  'corners-first': cornersFirst,
  'third-and-fourth-line': thirdAndFourthLine,
  'corner-approach': cornerApproach,
  'low-approach': lowApproach,
  'high-approach': highApproach,
  'corner-enclosure': cornerEnclosure,
  'pincer': pincer,
  'two-space-high-pincer': twoSpaceHighPincer,
  'extension': extension,
  'extension-pincer': extensionPincer,
  'three-three-invasion': threeThreeInvasion,
  'shoulder-hit': shoulderHit,
  'capping-move': cappingMove,
  'mokuhazushi': mokuhazushi,
  'shusaku-kosumi': shusakuKosumi,
  'shusaku-opening': shusakuOpening,
};

/** Rel coords of the corners-first points, inside the corner box on every board. */
const CORNERS_FIRST_REL = Object.freeze([[2, 2], [2, 3], [3, 2], [3, 3], [2, 4], [4, 2], [3, 4], [4, 3]]
  .filter(([rx, ry]) => isCornersFirstPoint(rx, ry)));

/**
 * corners-first proposer: the empty 3-3, 3-4, 4-3, 4-4, 3-5, 5-3, 4-5 and 5-4
 * points of every corner that fit its corner box (32 from 13x13 up).
 * @param {import('../model.js').Model} model
 * @returns {number[]}
 */
function proposeCornersFirst(model) {
  const { pos } = model;
  const n = pos.size;
  const e = boxEnd(n);
  const out = [];
  for (const f of FRAMES) {
    for (const [rx, ry] of CORNERS_FIRST_REL) {
      if (Math.max(rx, ry) > e) continue;
      const p = fromRel(n, f, rx, ry);
      if (p >= 0 && !pos.board[p]) out.push(p);
    }
  }
  return out;
}

/**
 * Empty points within Chebyshev distance 3 of a stone of `owner` that form a
 * pair geometry (pairGeom) with it: the stone as corner stone and the point at
 * its enclosure or approach point, or, with `both`, the other way round too.
 * @param {import('../position.js').Position} pos
 * @param {number} owner
 * @param {boolean} both
 * @returns {number[]}
 */
function pairPoints(pos, owner, both) {
  const n = pos.size;
  const out = new Set();
  for (let s = 0; s < pos.board.length; s++) {
    if (pos.board[s] !== owner) continue;
    const l = lowLine(n, s);
    if (l < 2 || l > 3) continue;
    const x0 = s % n;
    const y0 = (s - x0) / n;
    for (let y = Math.max(0, y0 - 3); y <= Math.min(n - 1, y0 + 3); y++) {
      for (let x = Math.max(0, x0 - 3); x <= Math.min(n - 1, x0 + 3); x++) {
        const q = y * n + x;
        if (!pos.board[q] && (pairGeom(n, s, q) || (both && pairGeom(n, q, s)))) out.add(q);
      }
    }
  }
  return [...out];
}

/**
 * corner-enclosure proposer: empty points within 3 of own stones on lines 3-4
 * that pair with them as an enclosure (either stone the corner stone).
 * @param {import('../model.js').Model} model
 * @param {1|2} color
 * @returns {number[]}
 */
const proposeEnclosure = (model, color) => pairPoints(model.pos, color, true);

/**
 * Approach proposer: empty points within 3 of enemy komoku or 4-4 stones at
 * their approach points.
 * @param {import('../model.js').Model} model
 * @param {1|2} color
 * @returns {number[]}
 */
const proposeApproach = (model, color) => pairPoints(model.pos, 3 - color, false);

/**
 * three-three-invasion proposer: the empty 3-3 points under enemy 4-4 stones.
 * @param {import('../model.js').Model} model
 * @param {1|2} color
 * @returns {number[]}
 */
function proposeThreeThree(model, color) {
  const { pos } = model;
  const n = pos.size;
  const out = [];
  for (const f of FRAMES) {
    const star = fromRel(n, f, 3, 3);
    const p = fromRel(n, f, 2, 2);
    if (star >= 0 && p >= 0 && frameOf(n, star) && pos.board[star] === 3 - color && !pos.board[p]) out.push(p);
  }
  return out;
}

/**
 * Extension proposer: empty points on lines 3-4 of a side, on the fifth line
 * or higher from the other edges (as sideScan), where in some direction along
 * the side the first column (lines 1-5) holding a stone of either colour is
 * 2 to SIDE_SCAN columns away.
 * @param {import('../model.js').Model} model
 * @returns {number[]}
 */
function proposeExtension(model) {
  const { pos } = model;
  const n = pos.size;
  const out = [];
  for (let q = 0; q < pos.board.length; q++) {
    if (pos.board[q]) continue;
    const x = q % n;
    const y = (q - x) / n;
    let hit = false;
    for (const [pv, tv, perpAxis] of [[x, y, 'x'], [y, x, 'y']]) {
      const perp = lineOf(n, pv);
      if (hit || (perp !== 2 && perp !== 3) || lineOf(n, tv) < 4) continue;
      const far = pv > (n - 1) / 2;
      const column = (t) => {
        for (let k = 0; k <= 4; k++) if (pos.board[perpAxis === 'x' ? t * n + (far ? n - 1 - k : k) : (far ? n - 1 - k : k) * n + t]) return true;
        return false;
      };
      for (const dir of [-1, 1]) {
        let s = 1;
        while (s <= SIDE_SCAN && tv + dir * s >= 0 && tv + dir * s < n && !column(tv + dir * s)) s++;
        if (s >= 2 && s <= SIDE_SCAN && tv + dir * s >= 0 && tv + dir * s < n) hit = true;
      }
    }
    if (hit) out.push(q);
  }
  return out;
}

/**
 * Proposers of this category, id to `(model, color, params) => number[]` (see proposers.js).
 * @type {Readonly<Record<string, (model: import('../model.js').Model, color: 1|2, params: object) => number[]>>}
 */
export const PROPOSERS = Object.freeze({
  'corners-first': proposeCornersFirst,
  'corner-enclosure': proposeEnclosure,
  'approach-points': proposeApproach,
  'three-three-points': proposeThreeThree,
  'side-extension': proposeExtension,
});
