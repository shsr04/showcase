/**
 * Groups touched by a move: the points a fact affects and the status changes
 * of the player's chains after a CPU move. Pure module, no DOM access.
 */
import { Game, createTopology } from '../rules.js';
import { chainAt } from '../knowledge/position.js';
import { groupStatus, eyesOf, eyeShape } from '../knowledge/status.js';

/**
 * Replays the start of a game: handicap first, then the first `plies` moves.
 * @param {import('../rules.js').Game} game
 * @param {number} plies
 * @returns {import('../rules.js').Game} a fresh game
 */
export function gameAt(game, plies) {
  return Game.fromJSON({
    size: game.size,
    komi: game.komi,
    handicap: game.handicap,
    moves: game.moves.slice(0, Math.max(0, plies)),
  });
}

/**
 * Points whose ownership swing measures a fact: the fact's points, the chains
 * on them, every chain touching those chains, and the captured stones.
 * @param {import('../knowledge/position.js').Position} after
 * @param {{points: number[]}} fact
 * @param {number[]} captured stones the move took (empty on `after`)
 * @returns {number[]} sorted, no duplicates
 */
export function affectedPoints(after, fact, captured) {
  const { nbr } = createTopology(after.size);
  const out = new Set(captured);
  const chains = [];
  for (const q of fact.points) {
    out.add(q);
    if (!after.board[q] || chains.some((c) => c.has(q))) continue;
    chains.push(new Set(chainAt(after, q).stones));
  }
  const inChain = new Set(chains.flatMap((c) => [...c]));
  for (const s of inChain) {
    out.add(s);
    for (let k = s * 4; k < s * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || !after.board[q] || out.has(q)) continue;
      for (const t of chainAt(after, q).stones) out.add(t);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** Manhattan distance between two points. */
function distance(a, b, size) {
  return Math.abs((a % size) - (b % size)) + Math.abs(Math.floor(a / size) - Math.floor(b / size));
}

/**
 * Vital point of a group's only eye space, or -1. With status 'unsettled' the
 * group is one chain whose only liberties are that space, so White on this point kills.
 */
function vitalPoint(eyes, size) {
  const spaces = [...eyes.real, ...eyes.false, ...eyes.unsure];
  return spaces.length === 1 ? eyeShape(spaces[0], size)?.vital ?? -1 : -1;
}

/** Points of every eye space listed in an `eyesOf` result. */
const eyePoints = (eyes) => new Set([...eyes.real, ...eyes.false, ...eyes.unsure].flat());

/**
 * Status changes of the player's chains near a move or hit by its captures.
 * Each chain reports at most one kind, checked in the order captured, killed, oneEye.
 * `killed` also covers a move on the vital point of an unsettled group's only eye space,
 * which `groupStatus` cannot yet call dead. `oneEye` needs the real-eye count to fall
 * from two or more to one, no unsure space, status 'unknown' after, and a move outside
 * the group's former eye spaces; with the current `status.js` it does not fire.
 * @param {{before: import('../knowledge/position.js').Position,
 *   after: import('../knowledge/position.js').Position, player: 1|2, move: number,
 *   captured: number[], ownershipBefore: Float32Array|null, ownershipAfter: Float32Array|null}} o
 * @returns {{kind: 'captured'|'killed'|'oneEye', stones: number[]}[]} largest first
 */
export function statusIndex(analysis) {
  if (!analysis?.groups) return null;
  const index = new Map();
  for (const g of analysis.groups) for (const p of g.stones) index.set(p, g);
  return index;
}

export function groupChanges({ before, after, player, move, captured, ownershipBefore, ownershipAfter, statusBefore: previous, statusAfter: current }) {
  const taken = new Set(captured);
  const seen = new Set();
  const out = [];
  for (let s = 0; s < before.board.length; s++) {
    if (before.board[s] !== player || seen.has(s)) continue;
    const stones = chainAt(before, s).stones;
    stones.forEach((t) => seen.add(t));
    const hit = stones.some((t) => taken.has(t));
    if (!hit && !(move >= 0 && stones.some((t) => distance(t, move, before.size) <= 2))) continue;
    const list = stones.slice().sort((a, b) => a - b);
    if (hit) { out.push({ kind: 'captured', stones: list }); continue; }
    if (current || previous) {
      const old = previous?.get(s);
      const proof = current?.get(s);
      if (previous && current && !old?.cut && !proof?.cut && old?.status !== 'dead'
        && proof?.status === 'dead' && !(old?.status === 'unknown' && proof.by === 'race')) {
        out.push({kind: 'killed', stones: list, depth: proof.depth, line: proof.kill});
      }
      continue;
    }
    const statusBefore = groupStatus(before, s, ownershipBefore);
    const statusAfter = groupStatus(after, s, ownershipAfter);
    if (statusBefore !== 'dead' && statusAfter === 'dead') { out.push({ kind: 'killed', stones: list }); continue; }
    const eyesBefore = eyesOf(before, s);
    if (move >= 0 && statusBefore === 'unsettled' && vitalPoint(eyesBefore, before.size) === move) {
      out.push({ kind: 'killed', stones: list });
      continue;
    }
    const eyesAfter = eyesOf(after, s);
    // Attention: a stone played inside an eye space can usually be captured again, so that eye is not lost.
    const invaded = move >= 0 && eyePoints(eyesBefore).has(move);
    // Note: 'unsettled' after is a fresh threat for the tracker, and 'unknown' is the only status left here.
    if (eyesBefore.real.length >= 2 && eyesAfter.real.length === 1 && !eyesAfter.unsure.length
      && statusAfter === 'unknown' && !invaded) {
      out.push({ kind: 'oneEye', stones: list });
    }
  }
  return out.sort((a, b) => b.stones.length - a.stones.length);
}

/** Record a reader's killing move silently until the defender has replied. */
export function addVitalThreats(list, analysis, player) {
  if (!analysis?.groups) return list;
  const out = list.slice();
  for (const g of analysis.groups) {
    const key = g.kill?.move;
    if (g.color !== player || g.cut || g.status !== 'unsettled' || !(key >= 0)) continue;
    if (out.some(f => f.key === key && f.concept === 'vital-point')) continue;
    out.push({concept: 'vital-point', color: 3 - player, key, moves: [key], points: [key, ...g.stones],
      severity: g.stones.length, depth: g.depth, reader: true});
  }
  return out;
}
