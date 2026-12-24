/**
 * Immutable-style board positions for the knowledge core, built on rules.js.
 * Pure module, no DOM access.
 */
import { PASS, createTopology, createScratch, playOnBoard, legalReasonOnBoard } from '../rules.js';

/**
 * @typedef {{size: number, board: Uint8Array, ko: number, toPlay: 1|2, last: number}} Position
 * `ko` is the point forbidden by ko or -1; `last` is the last move or PASS (-1).
 */

const scratches = new Map();
const scratchFor = (size) => {
  let s = scratches.get(size);
  if (!s) scratches.set(size, (s = createScratch(size)));
  return s;
};

/**
 * Builds a position from ASCII rows (top row first): X black, O white, . empty.
 * @param {string[]} rows square diagram
 * @param {1|2} [toPlay]
 * @returns {Position}
 */
export function fromRows(rows, toPlay = 1) {
  const size = rows.length;
  const board = new Uint8Array(size * size);
  rows.forEach((row, y) => {
    if (row.length !== size) throw new Error(`row ${y} has length ${row.length}, expected ${size}`);
    for (let x = 0; x < size; x++) {
      const ch = row[x];
      if (ch === 'X') board[y * size + x] = 1;
      else if (ch === 'O') board[y * size + x] = 2;
      else if (ch !== '.') throw new Error(`unknown symbol '${ch}' in row ${y}`);
    }
  });
  return { size, board, ko: -1, toPlay, last: PASS };
}

/**
 * Snapshots a Game (the board is copied).
 * @param {import('../rules.js').Game} game
 * @returns {Position}
 */
export function fromGame(game) {
  const lm = game.lastMove;
  return { size: game.size, board: game.board.slice(), ko: game.ko, toPlay: game.toPlay, last: lm ? lm.idx : PASS };
}

/**
 * Plays a move on a copy. A pass is legal and clears ko.
 * @param {Position} pos
 * @param {number} idx point or PASS
 * @param {1|2} color
 * @returns {Position|null} new position, or null when occupied, suicide or ko
 */
export function after(pos, idx, color) {
  const board = pos.board.slice();
  const next = /** @type {1|2} */ (3 - color);
  if (idx === PASS) return { size: pos.size, board, ko: -1, toPlay: next, last: PASS };
  const s = scratchFor(pos.size);
  if (playOnBoard(board, s, idx, color, pos.ko) < 0) return null;
  return { size: pos.size, board, ko: s.ko, toPlay: next, last: idx };
}

/** Why a move is illegal, or null: 'occupied' | 'ko' | 'suicide'. */
export const illegalReason = (pos, idx, color) =>
  legalReasonOnBoard(pos.board, scratchFor(pos.size), idx, color, pos.ko);

/**
 * The chain at a point with its liberties.
 * @param {Position} pos
 * @param {number} idx
 * @returns {{color: number, stones: number[], liberties: number[]}|null} null on an empty point
 */
export function chainAt(pos, idx) {
  const { board } = pos;
  const color = board[idx];
  if (!color) return null;
  const { nbr } = createTopology(pos.size);
  const stones = [idx];
  const liberties = [];
  const seen = new Set([idx]);
  const libSeen = new Set();
  for (let i = 0; i < stones.length; i++) {
    const p = stones[i];
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = board[q];
      if (v === 0) {
        if (!libSeen.has(q)) { libSeen.add(q); liberties.push(q); }
      } else if (v === color && !seen.has(q)) {
        seen.add(q);
        stones.push(q);
      }
    }
  }
  return { color, stones, liberties };
}
