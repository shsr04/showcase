/**
 * Silent threat and chance tracking (spec 7.5). A CPU move that threatens the
 * player is only recorded; the player's reply decides whether a comment is due.
 * A threat against the CPU that its move left on the board, on a concept the
 * CPU reported missed, is a chance for the player.
 * Pure module, no DOM access.
 */
import { coord, createTopology } from '../rules.js';
import { after as play, chainAt } from '../knowledge/position.js';
import { readLadder, readNet } from '../knowledge/reading.js';
import { groupStatus, eyesOf } from '../knowledge/status.js';
import { THREAT_KINDS } from '../knowledge/facts.js';
import {
  TRUST_CUTOFF, WEIGHTS, readSteps, swings, impactOf, surpriseOf, learning, significance, moveLoss,
} from './significance.js';

/** @typedef {{concept: string, color: 1|2, points: number[], key: number, severity: number, moves?: number[]}} Fact */
/** @typedef {import('./significance.js').Candidate & {threatKey: string}} ThreatCandidate */

/** Kinds `threatsAgainst` may report, from facts.js `THREAT_KINDS`. */
const kind = (id) => (THREAT_KINDS.includes(id) ? Object.freeze([id]) : Object.freeze([]));

/**
 * Threat kinds by how the tracker reads them. `caught`: the stones are lost
 * (a real ladder chase, a net, a group down to one dead eye). `vital`: the
 * fact names the empty vital point of an unsettled group. `cut`: an empty
 * cutting point that would leave two weak halves (facts.js `cutThreats`).
 */
export const THREAT_CONCEPTS = Object.freeze({
  caught: Object.freeze([...kind('ladder'), ...kind('net'), ...kind('two-eyes')]),
  vital: kind('vital-point'),
  cut: kind('cut'),
});

/** Kinds without a read line; their `moves` are an order of play, so they never make a chance. */
const NO_CHANCE = Object.freeze(['two-eyes']);

/** Plies a threat or chance is kept without being resolved. */
export const KEEP_PLIES = 6;

/** Frame for a chance the player let pass; `{color}`, `{at}` and `{name}` are filled here, `{move}` by the shell. */
export const CHANCE_FRAME = "{color}'s {move} gave you a chance at {at}: *{name}*. It is gone now.";

/**
 * Fills the chance frame, keeping `{move}` and `{points}` for the shell.
 * @param {{color: 1|2, at: string, name: string}} o
 * @returns {string}
 */
export const chanceText = ({ color, at, name }) =>
  CHANCE_FRAME.replace('{color}', color === 1 ? 'Black' : 'White').replace('{at}', at).replace('{name}', name.toLowerCase());

/**
 * @param {Fact} fact
 * @returns {string} concept, lowest point and key; the key tells an atari from a
 *   two-liberty threat on the same stones
 */
export const threatKey = (fact) => `${fact.concept}:${Math.min(...fact.points)}:${fact.key}`;

/**
 * The stones of `player` a threat is about. A `vital-point` fact names an empty
 * point; its stones are the player's chains next to that point.
 * @param {Fact} fact
 * @param {import('../knowledge/position.js').Position} pos
 * @param {1|2} player
 * @returns {number[]}
 */
export function threatStones(fact, pos, player) {
  if (!THREAT_CONCEPTS.vital.includes(fact.concept)) return fact.points.filter((q) => pos.board[q] === player);
  const { nbr } = createTopology(pos.size);
  const out = new Set();
  for (const p of fact.points) {
    const around = pos.board[p] === player ? [p] : [];
    for (let k = p * 4; k < p * 4 + 4; k++) if (nbr[k] >= 0 && pos.board[nbr[k]] === player) around.push(nbr[k]);
    for (const q of around) if (!out.has(q)) chainAt(pos, q).stones.forEach((s) => out.add(s));
  }
  return [...out];
}

/**
 * @param {Fact[]} before
 * @param {Fact[]} after
 * @returns {Fact[]} facts of `after` whose key is not in `before`
 */
export function newThreats(before, after) {
  const old = new Set(before.map(threatKey));
  return after.filter((f) => !old.has(threatKey(f)));
}

/**
 * Concept that names the player's answer to a threat, or null when `move` does
 * not answer it. A threat's own praise text speaks of the attacker's move, so
 * an answer is named by its own concept: a cut by `connect` on the cutting
 * point, an atari by `capture` (a touching chain taken) or `extend` (a
 * liberty), a vital point by `vital-point` on that point. Ladder, net and
 * two-eyes threats are lost and have no answer to praise.
 * @param {Fact} fact
 * @param {number} move
 * @param {{before: object, player: 1|2, captured: number[]}} ctx
 * @returns {string|null}
 */
export function answerConcept(fact, move, { before, player, captured }) {
  if (THREAT_CONCEPTS.cut.includes(fact.concept)) return move === fact.key ? 'connect' : null;
  if (THREAT_CONCEPTS.vital.includes(fact.concept)) return move === fact.key ? 'vital-point' : null;
  if (fact.concept !== 'atari') return null;
  const stones = threatStones(fact, before, player);
  if (!stones.length) return null;
  const chain = chainAt(before, stones[0]);
  const { nbr } = createTopology(before.size);
  const inChain = new Set(chain.stones);
  const touches = (q) => [0, 1, 2, 3].some((d) => nbr[q * 4 + d] >= 0 && inChain.has(nbr[q * 4 + d]));
  if (captured.some(touches)) return 'capture';
  return chain.liberties.includes(move) || (fact.moves ?? []).includes(move) ? 'extend' : null;
}

/**
 * Concept that names the player's move as taking a chance, or null when it does
 * not. Only the first move of the proven line takes it: a move elsewhere on a
 * ladder's line is not the ladder. An atari chance is taken by the capture.
 * @param {Fact} fact a threat against the CPU
 * @param {number} move
 * @param {number[]} captured stones the move took
 * @returns {string|null}
 */
export function chanceConcept(fact, move, captured) {
  if (fact.concept === 'atari') return fact.points.some((q) => captured.includes(q)) ? 'capture' : null;
  return move === (fact.moves?.[0] ?? fact.key) ? fact.concept : null;
}

const UNKNOWN = { kind: 'unknown', atari: false, proven: false };

/** Kind of a threat plus whether it is an atari whose answer was proven by counting liberties. */
function classify(fact, pos, player, status) {
  const stone = threatStones(fact, pos, player)[0];
  if (stone === undefined) return UNKNOWN;
  const lost = { kind: 'lost', atari: false, proven: true };
  const proof = status?.get(stone);
  if (status ? !proof?.cut && proof?.status === 'dead' : groupStatus(pos, stone) === 'dead') return lost;
  if (THREAT_CONCEPTS.caught.includes(fact.concept)) return lost;
  // Warning: whoever plays the vital point first decides the group, and nothing here reads which way.
  if (THREAT_CONCEPTS.vital.includes(fact.concept)) return { kind: 'urgent', atari: false, proven: false };
  // Note: facts.js only reports cuts that leave two weak halves, so the fact is trusted.
  if (THREAT_CONCEPTS.cut.includes(fact.concept)) return { kind: 'urgent', atari: false, proven: false };
  const chain = chainAt(pos, stone);
  if (chain.liberties.length === 1) {
    const lib = chain.liberties[0];
    const ext = play(pos, lib, player);
    if (!ext) return UNKNOWN;
    const libs = chainAt(ext, lib).liberties.length;
    if (libs >= 3) return { kind: 'urgent', atari: true, proven: true };
    // Note: a capture of a touching chain might save the stones, and nothing here reads it.
    if (touchingInAtari(pos, chain)) return UNKNOWN;
    if (libs !== 2) return UNKNOWN;
    const ladder = readLadder(ext, lib).verdict;
    if (ladder === 'yes') return { ...lost, atari: true };
    if (ladder === 'unknown') return UNKNOWN;
    const net = readNet(ext, lib).verdict;
    if (net === 'yes') return { ...lost, atari: true };
    // Warning: readNet 'no' is a shallow search, so this urgent verdict needs the engine to confirm it.
    return net === 'no' ? { kind: 'urgent', atari: true, proven: false } : UNKNOWN;
  }
  const eyes = eyesOf(pos, stone);
  if (eyes.real.length === 1 && !eyes.unsure.length && groupStatus(pos, stone) === 'unsettled') {
    return { kind: 'urgent', atari: false, proven: false };
  }
  return UNKNOWN;
}

/** True when an enemy chain touching `chain` is in atari. */
function touchingInAtari(pos, chain) {
  const { nbr } = createTopology(pos.size);
  for (const s of chain.stones) {
    for (let k = s * 4; k < s * 4 + 4; k++) {
      const q = nbr[k];
      if (q < 0 || !pos.board[q] || pos.board[q] === chain.color) continue;
      if (chainAt(pos, q).liberties.length === 1) return true;
    }
  }
  return false;
}

/**
 * How serious a threat against the player is:
 * - 'lost': a working ladder or net, an atari whose extension is caught by one, or a dead group;
 * - 'urgent': an atari the player can answer, a group down to one eye that is unsettled,
 *   or a cut leaving a chain with two liberties or fewer;
 * - 'unknown': anything else, including every 'unknown' from reading. Never commented on.
 * @param {Fact} fact
 * @param {import('../knowledge/position.js').Position} pos the position after the threatening move
 * @param {1|2} player
 * @returns {'lost'|'urgent'|'unknown'}
 */
export const threatKind = (fact, pos, player) => classify(fact, pos, player).kind;

/** The fact in `list` with the record's key, or else one sharing a stone with it. */
const overlapping = (rec, list, pos, side) =>
  list.find((f) => threatKey(f) === rec.key) || list.find((f) => threatStones(f, pos, side).some((q) => rec.stones.has(q)));

/**
 * The threat in `list` that is the recorded one still standing: the same key, or a
 * fact on the same stones that reads as lost now (an atari that became a working ladder).
 */
const standingThreat = (rec, list, pos, player) =>
  list.find((f) => threatKey(f) === rec.key)
  || list.find((f) => threatStones(f, pos, player).some((q) => rec.stones.has(q)) && classify(f, pos, player).kind === 'lost');

/** Throws when the inputs needed to score a candidate are missing. */
function requireScoring(rating, conceptById) {
  if (typeof rating !== 'number') throw new TypeError('tracker: rating must be a number');
  if (typeof conceptById !== 'function') throw new TypeError('tracker: conceptById must be a function');
}

/**
 * Tracker of threats against the player and chances against the CPU, one per game.
 * @returns {{reset: () => void, afterCpu: (o: object) => ThreatCandidate[],
 *   afterPlayer: (o: object) => ThreatCandidate[], markShown: (key: string) => void,
 *   markShownStones: (stones: number[], moveNo?: number) => void, retire: (stones: number[]) => void,
 *   commentedThreats: Set<string>, shownStones: () => Set<number>, covers: (stones: number[]) => boolean}}
 */
export function createTracker() {
  let last = null;
  const threats = new Map();
  const chances = new Map();
  const shown = new Map();
  const commentedThreats = new Set();

  function reset() {
    last = null;
    threats.clear();
    chances.clear();
    shown.clear();
    commentedThreats.clear();
  }

  /**
   * Starts a call: clears on a gap in move numbers, expires old entries. A shown
   * chase on the player's stones does not expire by age: it ends once its stones
   * left the board (seen on `before`, so the capture move itself is still covered)
   * or stand free again (`retire`).
   */
  function step(moveNo, before) {
    if (last !== null && moveNo !== last + 1) reset();
    last = moveNo;
    for (const map of [threats, chances, shown]) {
      for (const [k, r] of map) {
        const gone = map === shown && r.chase
          ? !!before && [...r.stones].every((q) => !before.board[q])
          : moveNo - r.moveNo > KEEP_PLIES;
        if (!gone) continue;
        map.delete(k);
        if (map === shown) commentedThreats.delete(k);
      }
    }
  }

  /** True when a fact continues a threat already commented on; it then joins that comment. */
  function inherits(fact, moveNo, pos, side) {
    const key = threatKey(fact);
    const stones = threatStones(fact, pos, side);
    let hit = commentedThreats.has(key) ? shown.get(key) : null;
    if (!hit) for (const s of shown.values()) if (stones.some((q) => s.stones.has(q))) { hit = s; break; }
    if (!hit) return false;
    stones.forEach((q) => hit.stones.add(q));
    hit.moveNo = moveNo;
    commentedThreats.add(key);
    shown.set(key, hit);
    return true;
  }

  function markShown(key) {
    const rec = threats.get(key) || chances.get(key);
    const entry = shown.get(key) || { stones: new Set(), moveNo: last ?? 0, chase: !chances.has(key) };
    if (rec) {
      rec.stones.forEach((q) => entry.stones.add(q));
      threats.delete(key);
      chances.delete(key);
    }
    entry.moveNo = last ?? entry.moveNo;
    shown.set(key, entry);
    commentedThreats.add(key);
  }

  /**
   * Registers stones a comment outside the tracker was about (a detector's run-out miss)
   * as a shown chase, so later threats on them join it silently.
   * @param {number[]} stones
   * @param {number} [moveNo] defaults to the last move seen
   */
  function markShownStones(stones, moveNo) {
    if (!stones.length) return;
    const n = moveNo ?? last ?? 0;
    const key = `stones:${Math.min(...stones)}:${n}`;
    const entry = shown.get(key) || { stones: new Set(), moveNo: n, chase: true };
    stones.forEach((q) => entry.stones.add(q));
    entry.moveNo = n;
    shown.set(key, entry);
    commentedThreats.add(key);
  }

  /**
   * Ends every shown chase that holds one of these stones, as when its answer was praised.
   * @param {number[]} stones
   */
  function retire(stones) {
    for (const [k, e] of shown) {
      if (!stones.some((q) => e.stones.has(q))) continue;
      shown.delete(k);
      commentedThreats.delete(k);
    }
  }

  /** Stones of every threat or chance already commented on, grown as a chase goes on. */
  function shownStones() {
    const out = new Set();
    for (const e of shown.values()) e.stones.forEach((q) => out.add(q));
    return out;
  }

  /**
   * @param {number[]} stones
   * @returns {boolean} true when every stone belongs to a threat already commented on
   */
  function covers(stones) {
    const all = shownStones();
    return stones.length > 0 && stones.every((q) => all.has(q));
  }

  /** Builds a candidate, or null when the concept or its template is missing. */
  function candidate({ source, tone, fact, conceptById, rating, key, threatKey: tk, template, tactical, swing, size, trusted }) {
    const concept = conceptById?.(fact.concept);
    if (!concept || rating === undefined) return null;
    const text = template ?? concept.text?.[tone];
    if (!text) return null;
    const { impact } = impactOf({ tactical, pts: swing?.pts, wr: swing?.wr ?? null, own: swing?.own ?? null, size, trusted });
    const surprise = surpriseOf(concept, rating);
    return {
      source, tone, conceptId: concept.id, template: text, points: fact.points.slice(), key,
      impact, surprise, sig: significance({ impact, surprise, repeats: 0, event: false }),
      wholeBoard: false, threatKey: tk,
    };
  }

  /**
   * After a CPU move: records new threats silently, records chances the board shows and the CPU reported missed,
   * and returns a `chance` miss for each recorded chance that is now gone.
   * @param {{moveNo: number, before: object, after: object, threatsBefore: Fact[], threatsAfter: Fact[],
   *   chancesBefore: Fact[], chancesAfter: Fact[], missed?: {notKnown: string[], slipped: string[]},
   *   (`missed` holds threat kinds; with no report no chance is recorded)
   *   rating: number, conceptById: (id: string) => object|undefined, move?: number, player?: 1|2}} o
   *   `player` defaults to `after.toPlay`, `move` to `after.last`
   * @returns {ThreatCandidate[]}
   */
  function afterCpu({ moveNo, before, after, threatsBefore, threatsAfter, chancesBefore, chancesAfter, missed, rating, conceptById, move, player, status }) {
    requireScoring(rating, conceptById);
    step(moveNo, before);
    const human = player ?? after.toPlay;
    const cpuMove = move ?? after.last;
    const out = [];
    for (const [k, rec] of chances) {
      if (overlapping(rec, chancesAfter, after, 3 - human)) continue;
      chances.delete(k);
      const concept = conceptById?.(rec.fact.concept);
      const at = rec.fact.moves?.length ? coord(rec.fact.moves[0], after.size) : null;
      if (!concept || !at) continue;
      const c = candidate({
        source: 'chance', tone: 'miss', fact: rec.fact, conceptById, rating, key: rec.cpuMove, threatKey: k,
        template: chanceText({ color: 3 - human, at, name: concept.name }),
        tactical: 2 * rec.fact.severity, swing: null, size: after.size, trusted: false,
      });
      if (c) out.push(c);
    }
    for (const fact of newThreats(threatsBefore, threatsAfter)) {
      if (inherits(fact, moveNo, after, human)) continue;
      const cls = classify(fact, after, human, status);
      if (cls.kind === 'unknown') continue;
      const stones = new Set(threatStones(fact, after, human));
      threats.set(threatKey(fact), { key: threatKey(fact), fact, ...cls, moveNo, cpuMove, stones });
    }
    // Note: a chance needs both the board and the CPU's report: a bait or a stone given up on purpose is no slip.
    const slips = new Set([...(missed?.notKnown ?? []), ...(missed?.slipped ?? [])]);
    for (const fact of newThreats(chancesBefore, chancesAfter)) {
      const depth = Math.max(fact.depth ?? 0, ...fact.points.map(p => status?.get(p)?.depth ?? 0));
      if (depth > readSteps(rating)) continue;
      if (!slips.has(fact.concept) || NO_CHANCE.includes(fact.concept) || inherits(fact, moveNo, after, 3 - human)) continue;
      chances.set(threatKey(fact), { key: threatKey(fact), fact, moveNo, cpuMove, stones: new Set(threatStones(fact, after, 3 - human)) });
    }
    return out;
  }

  /**
   * After the player's move: misses for threats run into or ignored, praise for
   * answers and taken chances while the concept is still being learned.
   * @param {{moveNo: number, move: number, before: object, after: object, captured: number[],
   *   threatsAfter: Fact[], chancesAfter: Fact[], rating: number,
   *   conceptById: (id: string) => object|undefined,
   *   analyses?: {before: object|null, after: object|null}, player?: 1|2}} o
   *   `player` defaults to `before.toPlay`; `analyses` are of the positions before and after the move
   * @returns {ThreatCandidate[]}
   */
  function afterPlayer({ moveNo, move, before, after, captured, threatsAfter, chancesAfter, rating, conceptById, analyses, player }) {
    requireScoring(rating, conceptById);
    step(moveNo, before);
    const human = player ?? before.toPlay;
    const trusted = rating <= TRUST_CUTOFF;
    const a0 = analyses?.before ?? null;
    const a1 = analyses?.after ?? null;
    const size = after.size;
    const out = [];
    const swingOver = (points) => (trusted ? swings({ before: a0, after: a1, mover: human, points }) : null);
    const joinedChain = move >= 0 && after.board[move] === human ? new Set(chainAt(after, move).stones) : new Set();
    for (const [k, rec] of threats) {
      const standing = standingThreat(rec, threatsAfter, after, human);
      const joined = [...rec.stones].some((q) => joinedChain.has(q));
      if (standing && joined) {
        const c = candidate({
          source: 'threat', tone: 'miss', fact: standing,
          conceptById, rating, key: move, threatKey: k, tactical: 2 * standing.severity,
          swing: swingOver(standing.points), size, trusted,
        });
        if (c) out.push(c);
        threatStones(standing, after, human).forEach((q) => rec.stones.add(q));
      } else if (standing && rec.kind === 'urgent') {
        const s = swings({ before: a0, after: a1, mover: human, points: standing.points });
        const confirmed = rec.fact.reader ? standing.reader && after.toPlay !== human
          : trusted && s.wr !== null ? (s.pts != null ? s.pts <= -WEIGHTS.missPoints[size] : s.wr <= -WEIGHTS.missDrop) : rec.atari && rec.proven;
        // Note: the score may write stones in atari off before the player answers, so an atari that could
        // be answered and still stands is proof by itself once the search saw the move lose ground.
        const ignored = rec.atari && standing.concept === 'atari' && trusted && moveLoss({ before: a0, after: a1, move }) >= WEIGHTS.missDrop / 2;
        if (!confirmed && !ignored) continue;
        const c = candidate({
          source: 'threat', tone: 'miss', fact: rec.fact, conceptById, rating, key: rec.cpuMove, threatKey: k,
          tactical: 2 * standing.severity, swing: trusted ? s : null, size, trusted,
        });
        if (c) out.push(c);
      } else if (!standing) {
        threats.delete(k);
        const still = [...rec.stones].every((q) => after.board[q] === human);
        const captured = Array.from(before.board).flatMap((v, q) => (v === 3 - human && after.board[q] === 0 ? [q] : []));
        const answer = answerConcept(rec.fact, move, { before, player: human, captured });
        const praised = answer ? { ...rec.fact, concept: answer } : rec.fact;
        const concept = answer && conceptById(answer);
        // Note: an answer leaving two liberties is only right if the reading proved it.
        const safe = rec.proven || (still && chainAt(after, [...rec.stones][0]).liberties.length >= 3);
        if (rec.kind !== 'urgent' || !still || !safe || !concept || !learning(concept, rating)) continue;
        const c = candidate({
          source: 'threat', tone: 'praise', fact: praised, conceptById, rating, key: move, threatKey: k,
          tactical: 2 * rec.fact.severity, swing: swingOver(rec.fact.points), size, trusted,
        });
        if (c) out.push(c);
      }
    }
    // Note: the player's stones that run on from a commented chase join it, so its capture stays covered.
    for (const e of new Set(shown.values())) {
      if (![...joinedChain].some((q) => e.stones.has(q))) continue;
      joinedChain.forEach((q) => e.stones.add(q));
      e.moveNo = moveNo;
    }
    // Note: a chase whose stones stand free again is over, so a later threat on them is a new story.
    const threatened = new Set(threatsAfter.flatMap((f) => threatStones(f, after, human)));
    for (const [k, e] of shown) {
      const live = [...e.stones].filter((q) => after.board[q] === human);
      if (!live.length || live.some((q) => threatened.has(q))) continue;
      // Note: two liberties are free too when neither reader can catch the chain.
      const free = (q) => {
        const libs = chainAt(after, q).liberties.length;
        return libs >= 3 || (libs === 2 && readLadder(after, q).verdict === 'no' && readNet(after, q).verdict === 'no');
      };
      if (live.every(free)) retire(live);
    }
    for (const [k, rec] of chances) {
      const name = chanceConcept(rec.fact, move, captured);
      if (!name) {
        if (!overlapping(rec, chancesAfter, after, 3 - human)) chances.delete(k);
        continue;
      }
      chances.delete(k);
      const concept = conceptById?.(name);
      if (!concept || !learning(concept, rating)) continue;
      const c = candidate({
        source: 'chance', tone: 'praise', fact: { ...rec.fact, concept: name }, conceptById, rating, key: move, threatKey: k,
        tactical: 2 * rec.fact.severity, swing: swingOver(rec.fact.points), size, trusted,
      });
      if (c) out.push(c);
    }
    return out;
  }

  return { reset, afterCpu, afterPlayer, markShown, markShownStones, retire, commentedThreats, shownStones, covers };
}
