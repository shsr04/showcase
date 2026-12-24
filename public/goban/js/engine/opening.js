/**
 * The opening priors: root priors from the old rule "corners, then sides, then the
 * centre". While the game is young, an empty point on the third or fourth line gets a prior that grows with the open space
 * around it; a corner point counts more than a side point. No table of positions, no data: only lines and distances.
 */
import { EMPTY } from '../rules.js';

/**
 * Constants: the priors stop after `plies` moves (on 19x19; scaled by the area on other sizes) and on boards below `minSize`;
 * a corner point (both coordinates on line 3 or 4) needs `cornerSpace` free rings around it and has the weights `corner` by
 * the smaller line pair (3-3, 3-4, 4-4); a side point needs `sideSpace[0]` rings for the weight `side[0]` and `sideSpace[1]`
 * for `side[1]`; a point of weight 1 gets the value `valueTop` and `visits` prior units.
 */
export const OPENING = Object.freeze({
  plies: 60, minSize: 13, cornerSpace: 4, corner: Object.freeze({ 33: 0.5, 34: 1, 44: 1 }), sideSpace: Object.freeze([4, 3]),
  side: Object.freeze([0.6, 0.35]), valueTop: 0.85, visits: 2,
});

/**
 * The opening priors of the side to move.
 * @param {import('../rules.js').Game} game
 * @param {number} unit visits of one prior unit
 * @returns {Map<number, [number, number]>} legal point to [value, visits]; empty once the opening is over
 */
export function openingPriors(game, unit) {
  const out = new Map();
  const size = game.size, n = size * size, board = game.board;
  if (size < OPENING.minSize || game.moves.length >= OPENING.plies * n / 361) return out;
  // Note: `space` is the number of stone-free rings around a point (the largest coordinate distance to the nearest stone, less one), capped.
  const cap = Math.max(OPENING.cornerSpace, OPENING.sideSpace[0]);
  const stones = [];
  for (let p = 0; p < n; p++) if (board[p] !== EMPTY) stones.push(p);
  for (let p = 0; p < n; p++) {
    if (board[p] !== EMPTY) continue;
    const x = p % size, y = (p / size) | 0;
    const lx = Math.min(x, size - 1 - x) + 1, ly = Math.min(y, size - 1 - y) + 1;
    const lo = Math.min(lx, ly), hi = Math.max(lx, ly);
    if (lo !== 3 && lo !== 4) continue;
    let space = cap;
    for (const s of stones) {
      const d = Math.max(Math.abs((s % size) - x), Math.abs(((s / size) | 0) - y)) - 1;
      if (d < space) space = d;
    }
    let w = 0;
    if (hi <= 4) w = space >= OPENING.cornerSpace ? OPENING.corner[lo * 10 + hi] : 0;
    else if (space >= OPENING.sideSpace[0]) w = OPENING.side[0];
    else if (space >= OPENING.sideSpace[1]) w = OPENING.side[1];
    if (w > 0 && game.isLegal(p)) out.set(p, [0.5 + (OPENING.valueTop - 0.5) * w, unit * OPENING.visits * w]);
  }
  return out;
}
