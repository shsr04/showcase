/**
 * Brute-force capture solver for the tests. Independent of reading.js.
 * Exhaustive alternating search over every legal move near the target chain.
 */
import { after } from '../public/goban/js/knowledge/position.js';
import { PASS } from '../public/goban/js/rules.js';

const OUT = Symbol('solver budget spent');

/** Stones and liberties of the chain at idx, by plain flood fill. */
function flood(board, size, idx) {
  const color = board[idx];
  const stones = new Set([idx]);
  const libs = new Set();
  const todo = [idx];
  while (todo.length) {
    const p = todo.pop();
    const x = p % size;
    const y = (p - x) / size;
    const around = [];
    if (x > 0) around.push(p - 1);
    if (x < size - 1) around.push(p + 1);
    if (y > 0) around.push(p - size);
    if (y < size - 1) around.push(p + size);
    for (const q of around) {
      if (board[q] === 0) libs.add(q);
      else if (board[q] === color && !stones.has(q)) { stones.add(q); todo.push(q); }
    }
  }
  return { stones, libs };
}

/** Empty points within Manhattan distance 2 of the chain's stones and liberties. */
function near(board, size, chain) {
  const out = new Set();
  for (const p of [...chain.stones, ...chain.libs]) {
    const x = p % size;
    const y = (p - x) / size;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const q = ny * size + nx;
        if (board[q] === 0) out.add(q);
      }
    }
  }
  return [...out];
}

/**
 * Can `attacker`, moving first, force the capture of the chain at idx within
 * `maxPlies` plies? Every legal move near the chain is tried for both sides,
 * plus a pass for the defender. The defender may take a ko (the attacker then
 * may not retake at once), but no attacker move that takes a ko, including a
 * capture of the target that leaves a ko, is ever part of a proof.
 * @param {import('../public/goban/js/knowledge/position.js').Position} pos
 * @param {number} idx a stone of the target chain
 * @param {1|2} attacker
 * @param {number} maxPlies
 * @param {number} [budget] positions the solver may create
 * @returns {boolean|null} true proven, false not within maxPlies, null budget spent
 */
export function solveCapture(pos, idx, attacker, maxPlies, budget = 300000) {
  const { size } = pos;
  const defender = 3 - attacker;
  if (pos.board[idx] !== defender) return false;
  let nodes = 0;
  const step = (p, m, c) => {
    if (++nodes > budget) throw OUT;
    return after(p, m, c);
  };

  const attack = (p, plies) => {
    const chain = flood(p.board, size, idx);
    if (chain.libs.size > Math.ceil(plies / 2)) return false;
    const options = [];
    for (const m of near(p.board, size, chain)) {
      const q = step(p, m, attacker);
      if (!q) continue;
      if (q.board[idx] === 0) {
        if (q.ko === -1) return true;
        continue;
      }
      if (q.ko !== -1 || plies === 1) continue;
      const libs = flood(q.board, size, idx).libs;
      let escape = 0;
      for (const l of libs) {
        const r = after(q, l, defender);
        if (r) escape = Math.max(escape, flood(r.board, size, idx).libs.size);
      }
      options.push({ q, key: libs.size * 100 + escape });
    }
    options.sort((u, v) => u.key - v.key);
    for (const { q } of options) if (defend(q, plies - 1)) return true;
    return false;
  };

  const defend = (p, plies) => {
    const chain = flood(p.board, size, idx);
    if (chain.libs.size > Math.floor(plies / 2)) return false;
    const moves = [...chain.libs, ...near(p.board, size, chain).filter((m) => !chain.libs.has(m)), PASS];
    for (const m of moves) {
      const q = step(p, m, defender);
      if (!q) continue;
      if (!attack(q, plies - 1)) return false;
    }
    return true;
  };

  try {
    return attack(pos, maxPlies);
  } catch (e) {
    if (e === OUT) return null;
    throw e;
  }
}
