/**
 * Links: whether two chains of one colour are joined now, because an enemy
 * stone between them could not separate them. A link is claimed only when it
 * is proven on the board: the chains are one, they keep a shared liberty after
 * any single enemy stone, or the enemy stone on their only shared point cannot
 * be played or is captured at once (or dies in a ladder).
 */
import { after as play } from './position.js';
import { neighbours, chain, ladderOf } from './detectors/util.js';

/**
 * `pos` with `color` to move and no ko ban, for reading a stone of `color`
 * played as if it were its turn.
 * @param {import('./position.js').Position} pos
 * @param {1|2} color
 */
const turn = (pos, color) => ({ ...pos, toPlay: color, ko: -1 });

/**
 * What an enemy stone on `p` would do in `pos`: null when illegal, else the
 * position, its chain, whether it captured, and whether it touched enemy stones.
 * @param {import('./position.js').Position} pos
 * @param {number} p empty point
 * @param {1|2} enemy
 */
export function cutAt(pos, p, enemy) {
  const q = play(turn(pos, enemy), p, enemy);
  if (!q) return null;
  const own = 3 - enemy;
  const captured = neighbours(pos, p).some((n) => pos.board[n] === own && !q.board[n]);
  const joined = neighbours(pos, p).some((n) => pos.board[n] === enemy);
  return { pos: q, c: chain(q, p), captured, joined };
}

/**
 * True when an enemy stone on `p` is captured at once: legal, captures nothing,
 * its chain has one liberty, and taking it is legal, leaves no ko and leaves
 * the capturing chain at least two liberties.
 * @param {import('./position.js').Position} pos
 * @param {number} p
 * @param {1|2} enemy
 * @returns {{joined: boolean, capture: number}|null} capture: the capturing point
 */
export function cutDies(pos, p, enemy) {
  const cut = cutAt(pos, p, enemy);
  if (!cut || cut.captured || cut.c.liberties.length !== 1) return null;
  const at = cut.c.liberties[0];
  const r = play(cut.pos, at, 3 - enemy);
  if (!r || r.board[p] || r.ko !== -1 || chain(r, at).liberties.length < 2) return null;
  return { joined: cut.joined, capture: at };
}

/**
 * Empty points where an enemy stone separates the chains of `a` and `b`: the
 * points they share as liberties where the stone is legal, is neither captured
 * at once nor lost in a ladder, and no other shared point joins them safely.
 * @param {import('./position.js').Position} pos
 * @param {number} a stone
 * @param {number} b stone of the same colour
 * @returns {number[]} ascending; empty when no single stone separates them
 */
export function cutPoints(pos, a, b) {
  const ca = chain(pos, a);
  const cb = chain(pos, b);
  if (!ca || !cb || ca.color !== cb.color || ca.stones.includes(b)) return [];
  const shared = ca.liberties.filter((l) => cb.liberties.includes(l));
  const enemy = /** @type {1|2} */ (3 - ca.color);
  return shared.filter((p) => {
    const cut = cutAt(pos, p, enemy);
    if (!cut || cutDies(pos, p, enemy)) return false;
    if (cut.c.liberties.length === 2) {
      const mine = { ...cut.pos, toPlay: ca.color, ko: -1 };
      if (ladderOf(mine, p).verdict === 'yes') return false;
    }
    // Note: the other shared points are miai only if joining there stays legal and safe.
    return !shared.some((q) => {
      if (q === p) return false;
      const r = play({ ...cut.pos, ko: -1 }, q, ca.color);
      return !!r && (!r.board[p] || chain(r, q).liberties.length >= 2);
    });
  });
}

/**
 * True when the chains of `a` and `b` are linked now: one chain, or joined by
 * shared liberties that no single enemy stone takes away.
 * @param {import('./position.js').Position} pos
 * @param {number} a stone
 * @param {number} b stone of the same colour
 */
export function linked(pos, a, b) {
  const ca = chain(pos, a);
  const cb = chain(pos, b);
  if (!ca || !cb || ca.color !== cb.color) return false;
  if (ca.stones.includes(b)) return true;
  const shared = ca.liberties.filter((l) => cb.liberties.includes(l));
  if (!shared.length) return false;
  return cutPoints(pos, a, b).length === 0;
}
