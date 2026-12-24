/**
 * The tutor's judge: for each move, whether the tutor speaks and what it says.
 * Facts, group changes, tracked threats and the engine analysis go in; one
 * comment or nothing comes out. Plugs into the `choose` option of createTutor.
 * Pure module, no DOM access.
 */
import { readMaster } from '../knowledge/layers/master-relations.js';
import { masterShape } from '../knowledge/layers/master-shapes.js';
import { masterPattern, MASTER } from '../knowledge/layers/L30.js';
import { createQuick } from '../knowledge/quick.js';
import { PASS, BLACK, createTopology } from '../rules.js';
import { fromGame, chainAt } from '../knowledge/position.js';
import { visibleConceptById as catalogueById } from '../knowledge/concepts.js';
import { factsForMove, threatsAgainst, THREAT_KINDS } from '../knowledge/facts.js';
import { readLadder } from '../knowledge/reading.js';
import { groupStatus } from '../knowledge/status.js';
import {
  TRUST_CUTOFF, WEIGHTS, isTactical, isWholeBoard, polarity, swings, tacticalPoints,
  impactOf, surpriseOf, learning, significance, missFloor, moveLoss, pick,
} from './significance.js';
import { gameAt, affectedPoints, groupChanges, statusIndex, addVitalThreats } from './groups.js';
import { createTracker, threatStones, chanceText, CHANCE_FRAME } from './threats.js';

/** @typedef {import('./significance.js').Candidate & {threatKey?: string, kind?: string}} JudgeCandidate */
/** @typedef {import('./tutor.js').ChooseCtx} ChooseCtx */
/** @typedef {import('./tutor.js').Comment} Comment */

/**
 * Plain frames for events whose concept is not named, and for missed chances.
 * `{move}` and `{points}` are left for the shell's renderComment.
 */
export const FRAMES = Object.freeze({
  captured: 'Your stones at {points} were captured by {move}.',
  killed: 'After {move}, your group at {points} cannot live.',
  leftAlone: 'After {move}, your group at {points} cannot live. It still could before your last move, which was played elsewhere.',
  oneEye: 'After {move}, your group at {points} has only one eye left.',
  chance: CHANCE_FRAME,
});

/**
 * The text of a frame. Only `chance` takes fills; the others are returned as they are.
 * @param {'captured'|'killed'|'leftAlone'|'oneEye'|'chance'} kind
 * @param {{color?: 1|2, at?: string, name?: string}} [fill] for `chance`: the CPU colour, the chance point, the concept name
 * @returns {string}
 */
export const frameText = (kind, fill = {}) => (kind === 'chance' ? chanceText(fill) : FRAMES[kind]);

/** True when the second win-rate swing has the sign of the first and at least `stableRatio` of its size. */
/**
 * Chance kind for each catalogue id a CPU may report in `missed`: the threat
 * `threatsAgainst` reports against the CPU when it slipped on that concept.
 * Ids not listed pass through unchanged.
 */
export const CHANCE_KINDS = Object.freeze({
  'self-atari': 'atari',
  'ladder-block': 'ladder',
  'ladder-breaker': 'ladder',
  'vital-point': 'vital-point',
  'eye-space': 'vital-point',
  'straight-three': 'vital-point',
  'bent-three': 'vital-point',
  'pyramid-four': 'vital-point',
  'bulky-five': 'vital-point',
  'cross-five': 'vital-point',
});

/**
 * `missed` with its catalogue ids turned into chance kinds, duplicates removed.
 * @param {{notKnown?: string[], slipped?: string[]}|undefined} missed
 * @returns {{notKnown: string[], slipped: string[]}|undefined}
 */
export function chanceKinds(missed) {
  if (!missed) return undefined;
  const map = (ids) => [...new Set((ids ?? []).map((id) => CHANCE_KINDS[id] ?? id))];
  return { notKnown: map(missed.notKnown), slipped: map(missed.slipped) };
}

/**
 * Concepts that may name a status change of the player's group: their event
 * text reports that very change. Any other fact leaves the plain frame.
 */
export const EVENT_NAMES = Object.freeze({
  captured: Object.freeze(['capture']),
  killed: Object.freeze(['vital-point', 'nakade', 'filling-liberties-to-kill']),
  oneEye: Object.freeze([]),
});

/**
 * Miss texts for the player's own stones in danger, by concept, where the
 * catalogue's miss text speaks to the attacker. `{points}` is the shell's.
 */
export const DEFENDER_TEXT = Object.freeze({
  net: 'The stones at {points} can now be caught in a *net*: every way out ends in capture.',
});

/** Fewest stones in the largest group next to a false eye before the eye is worth a CPU comment. */
const FALSE_EYE_GROUP = 5;

/** Plies of analysis, the current one included, that must all be decided to damp a comment. */
const DECIDED_PLIES = 6;

/** Categories whose facts on the player's live stones name a danger the player can still answer. */
const THREAT_CATEGORIES = Object.freeze(['liberties-capture', 'eyes-life-death', 'connection']);

/** Concepts that claim a ladder; on an atari or escape they need their own proof. */
const LADDER_NAMES = Object.freeze(['ladder', 'ladder-block']);

/** Words that address the player; such a text cannot describe the CPU's own stones. */
const SECOND_PERSON = /\byou(r|rs)?\b/i;

/**
 * True when `move` touches the chain of `stones` on `pos`: next to a stone, on a liberty or next to one.
 * @param {object} pos
 * @param {number[]} stones
 * @param {number} move
 */
function touchesGroup(pos, stones, move) {
  const c = chainAt(pos, stones[0]);
  const near = new Set([...c.stones, ...c.liberties]);
  if (near.has(move)) return true;
  const { size } = pos;
  const x = move % size;
  const around = [move - size, move + size, x > 0 ? move - 1 : -1, x < size - 1 ? move + 1 : -1];
  return around.some((q) => q >= 0 && q < size * size && near.has(q));
}

/** True when a point of `list` is in `set` or next to one of its points. */
function nextTo(list, set, size) {
  if (!set.size) return false;
  const { nbr } = createTopology(size);
  return list.some((q) => set.has(q) || [0, 1, 2, 3].some((d) => nbr[q * 4 + d] >= 0 && set.has(nbr[q * 4 + d])));
}

/** True when `list` holds a point of `set`. */
const touches = (list, set) => list.some((q) => set.has(q));

const stable = (first, second) => second !== null
  && Math.sign(second) === Math.sign(first) && Math.abs(second) >= WEIGHTS.stableRatio * Math.abs(first);

/**
 * Fewest stones of a capture or kill that may speak on the ply right after a
 * comment: the count whose tactical points alone give an impact of 0.5.
 * @param {number} size
 */
export const sizeFloor = (size) => Math.ceil(WEIGHTS.half[size] / 2);

/** True when the CPU's stones at `points` live, die or capture because of this move. */
function changesStatus(s, points) {
  if (touches(points, new Set(s.captured))) return true;
  const cpu = 3 - s.human;
  const previous = statusIndex(s.a1);
  const current = statusIndex(s.a0);
  const status = (index, pos, q) => index ? (index.get(q)?.status ?? 'alive') : groupStatus(pos, q);
  return points.some((q) => s.after.board[q] === cpu && s.before.board[q] === cpu
    && status(previous, s.before, q) !== status(current, s.after, q));
}

/**
 * True when the largest chain of `owner` next to `point` has FALSE_EYE_GROUP
 * stones or more and is not alive, so the eye matters.
 */
function needsEyes(pos, point, owner, analysis) {
  const { nbr } = createTopology(pos.size);
  let big = null;
  for (let k = point * 4; k < point * 4 + 4; k++) {
    const q = nbr[k];
    if (q < 0 || pos.board[q] !== owner) continue;
    const c = chainAt(pos, q);
    if (!big || c.stones.length > big.stones.length) big = c;
  }
  if (!big || big.stones.length < FALSE_EYE_GROUP) return false;
  const index = statusIndex(analysis);
  const status = index ? index.get(big.stones[0])?.status ?? 'alive' : groupStatus(pos, big.stones[0], analysis?.ownership);
  return status !== 'alive' && status !== 'seki';
}

/** Stones on `before` that are empty on `after`, other than the move. */
function capturedStones(before, after, move) {
  const out = [];
  for (let q = 0; q < before.board.length; q++) if (before.board[q] && !after.board[q] && q !== move) out.push(q);
  return out;
}

/**
 * The tutor's chooser, for the `choose` option of createTutor.
 * @param {{rating: () => number,
 *   facts?: (before: object, move: number, color: 1|2, opts: object) => object[],
 *   threats?: (pos: object, color: 1|2, opts?: object) => object[],
 *   conceptById?: (id: string) => object|undefined}} opts
 *   `facts`, `threats` and `conceptById` default to `factsForMove` and
 *   `threatsAgainst` of `../knowledge/facts.js` and to the catalogue.
 * @returns {{choose: (ctx: ChooseCtx) => Promise<Comment|null>,
 *   evaluate: (ctx: ChooseCtx, o?: {commit?: boolean}) => Promise<{candidates: JudgeCandidate[], pick: JudgeCandidate|null}>,
 *   noteMissed: (moveNo: number, missed?: {notKnown: string[], slipped: string[]}) => void}}
 *   Call `choose` or `evaluate` once per move, in order: either one advances the
 *   tracker, the position cache and the move count, and a repeated move number
 *   resets the judge. Only a commit (`choose`, or `evaluate` with `commit: true`)
 *   raises repeat counts and marks threats as shown.
 */
export function createJudge(opts) {
  const conceptById = opts.conceptById ?? catalogueById;
  const tracker = createTracker();
  /** @type {Map<string, number>} */
  const repeats = new Map();
  /** @type {Set<number>} stones of the player's groups already reported killed */
  const killed = new Set();
  /** @type {Map<number, {notKnown: string[], slipped: string[]}>} */
  const missedByMove = new Map();
  let lastGame = null;
  let lastNo = null;
  /** @type {number|null} move number of the last comment shown */
  let lastSpoke = null;
  const recentPoints = new Map();
  /** @type {{n: number, pos: object, threats: object[], chances: object[]}|null} */
  let cache = null;
  const src = { facts: opts.facts ?? factsForMove, threats: opts.threats ?? threatsAgainst };
  let chain = Promise.resolve();

  function resetAll() {
    tracker.reset();
    repeats.clear();
    killed.clear();
    cache = null;
    lastSpoke = null;
    recentPoints.clear();
  }

  const repeatsOf = (id) => (id ? repeats.get(id) ?? 0 : 0);

  /** Reads what the ctx needs before any await: the live game moves on while the judge waits. */
  function snapshot(ctx) {
    const { game, moveNo: n } = ctx;
    const last = game.moves[n - 1];
    if (!last) return null;
    const g = game.moves.length === n ? game : gameAt(game, n);
    return { game, n, human: ctx.human, color: ctx.color, move: last.idx, after: fromGame(g), size: game.size };
  }

  /** Analysis of a ply; a missing, failed or rejected one is null. */
  const read = (ctx, m) => Promise.resolve()
    .then(() => ctx.analysis?.(m))
    .then((a) => a ?? null, () => null);

  /**
   * Scores a fact for the mover. Above the cut-off a whole-board fact needs a
   * large engine impact that a second analysis confirms; otherwise null.
   * @returns {Promise<JudgeCandidate|null>}
   */
  async function scoreFact(fact, concept, tone, s) {
    let template = concept.text?.[tone];
    if (template && tone === 'praise' && Object.hasOwn(MASTER, concept.id)) {
      const quick = createQuick(s.size);
      quick.chains(s.before.board);
      const code = masterPattern(s.before.board, s.mover, s.move, s.size, createTopology(s.size).nbr, quick);
      if (code === (concept.id === 'connect' ? 1 : 2)) template = MASTER[concept.id];
    }
    if (!template) return null;
    // Keep the tutor's existing significance and proficiency gates. A
    // precedent illustrates a selected comment, never generates praise.
    if (s.mover === s.human && fact.color === s.human && tone !== 'event') {
      const pattern = masterShape(s.before.board, s.mover, s.move, s.size, s.before.last);
      if (!pattern && tone === 'praise' && s.master?.concept === concept.id) template += ' ' + s.master.reason;
      if (pattern?.concept === concept.id && (pattern.weight > 0 ? tone === 'praise' : tone === 'miss')) {
        template += ' ' + pattern.reason;
      }
    }
    const pts = affectedPoints(s.after, fact, s.captured);
    const sw = swings({ before: s.a1, after: s.a0, mover: s.mover, points: pts });
    if (tone === 'praise' && s.trusted && (sw.pts != null ? sw.pts < -WEIGHTS.praisePoints[s.size] : sw.wr !== null && sw.wr < -WEIGHTS.praiseDrop)) return null;
    const surprise = surpriseOf(concept, s.rating);
    const tactical = tacticalPoints(fact, concept);
    const wholeBoard = isWholeBoard(concept);
    let impact;
    if (wholeBoard) {
      if (sw.wr === null) return null;
      // Note: only the part of the swing above the engine's recent noise counts for a whole-board fact.
      const noise = sw.pts != null ? 0 : await s.noise();
      if (noise === null) return null;
      const net = sw.pts ?? Math.sign(sw.wr) * Math.max(0, Math.abs(sw.wr) - noise);
      impact = impactOf({ tactical, pts: sw.pts, wr: net, own: sw.own, size: s.size, trusted: true }).impact;
      if (!s.trusted) {
        if (impact < WEIGHTS.large) return null;
        // Note: a fact that cannot speak anyway does not cost a second analysis.
        if (significance({ impact, surprise, repeats: repeatsOf(concept.id), event: false }) < WEIGHTS.threshold) return null;
        const again = sw.pts != null ? null : await s.again();
        if (!stable(net, sw.alternate ?? swings({ before: s.a1, after: again, mover: s.mover, points: pts }).wr)) return null;
      }
    } else {
      // Note: the win rate moves with the whole board, so a local shape fact counts only the ownership near it.
      const local = !isTactical(concept);
      impact = impactOf({ tactical, pts: local ? null : sw.pts, wr: local ? null : sw.wr, own: sw.own, size: s.size, trusted: s.trusted }).impact;
    }
    if (tone === 'praise' && s.trusted && !isTactical(concept) && lossOf(s) > WEIGHTS.praiseLoss) return null;
    // Note: the search's own first choice deserves praise even when the swing near the move is small.
    if (tone === 'praise' && s.a1?.best?.[0]?.move === s.move) impact = Math.max(impact, WEIGHTS.bestMove);
    // Note: a shape mistake weighs what the whole move lost; the text names the shape, never the better move.
    if (tone === 'miss' && s.trusted && concept.category === 'shape-bad' && fact.color === s.human) {
      const loss = lossOf(s);
      if (loss >= WEIGHTS.missDrop / 2) impact = Math.max(impact, impactOf({ tactical: 0, wr: loss, own: null, size: s.size, trusted: true }).impact);
    }
    return {
      source: 'move', tone, conceptId: concept.id, template, points: fact.points.slice(), key: s.move,
      impact, surprise, sig: 0, wholeBoard,
    };
  }

  const lossOf = (s) => moveLoss({ before: s.a1, after: s.a0, move: s.move });

  /** Candidates of the player's own move: its facts, then the tracker's. */
  async function playerCandidates(s, factList, tracked) {
    const out = [];
    const shown = tracker.shownStones();
    const took = new Set(s.captured);
    const chain = s.after.board[s.move] === s.human ? chainAt(s.after, s.move) : null;
    const own = new Set(chain?.stones ?? []);
    // Note: only a run-out extends stones already on the board; a lone new stone in atari is a sacrifice.
    const runOut = !!chain && chain.stones.some((q) => q !== s.move && s.before.board[q] === s.human);
    // Note: a run-out whose chain is still caught earns no praise, whatever shape it makes.
    // Note: a move that answers a standing threat on the player's stones is no shape mistake, whatever shape it makes.
    const still = new Set(s.threatsAfter.flatMap((t) => threatStones(t, s.after, s.human)));
    const answers = s.threatsBefore.some((t) => {
      const stones = threatStones(t, s.before, s.human);
      return touches(stones, own) && !touches(stones, still);
    });
    // Note: an atari or escape that also names a ladder needs the ladder proven by a full chase.
    const plain = factList.some((f) => f.color === s.human && (f.concept === 'atari' || f.concept === 'extend'));
    const chased = (fact) => (fact.concept === 'ladder'
      ? s.chancesBefore.some((t) => t.concept === 'ladder' && t.key === s.move)
      : s.chancesAfter.some((t) => t.concept === 'ladder' && touches(t.points, new Set(fact.points))));
    const caught = runOut && (s.threatsAfter.some((t) => touches(threatStones(t, s.after, s.human), own))
      || chain.liberties.length === 1 || (chain.liberties.length === 2 && readLadder(s.after, s.move).verdict === 'yes'));
    for (const fact of factList) {
      const concept = conceptById(fact.concept);
      if (!concept) continue;
      const good = polarity(concept) === 'good';
      let tone;
      if (fact.color === s.human) tone = good ? 'praise' : 'miss';
      // Note: a good concept in the opponent's colour is one the move handed over, a miss.
      else if (good) tone = 'miss';
      else continue;
      // Note: a miss on stones of a threat already commented on is the same chase.
      if (tone === 'miss' && touches(fact.points, shown)) continue;
      if (tone === 'praise' && caught) continue;
      if (tone === 'praise' && plain && LADDER_NAMES.includes(fact.concept) && !chased(fact)) continue;
      if (tone === 'miss' && answers && fact.color === s.human && concept.category === 'shape-bad') continue;
      const c = await scoreFact(fact, concept, tone, s);
      // Note: a capture the player made is a tactical event (spec 7.3), so a still-learned concept gets the event floor.
      if (c && tone === 'praise' && touches(fact.points, took) && learning(concept, s.rating)) c.event = true;
      if (c) out.push(c);
    }
    // Note: a taken chance is praised only when the move's own facts name it and the move did not lose ground.
    const kept = [];
    const told = new Set([...tracker.shownStones(), ...killed]);
    for (const c of tracked) {
      if (c.source === 'chance' && nextTo(c.points, told, s.size)) continue;
      if (c.source === 'chance' && c.tone === 'praise') {
        const pts = new Set(c.points);
        if (!factList.some((f) => f.color === s.human && f.concept === c.conceptId && touches(f.points, pts))) continue;
        if ((await netSwing(s)) < -(s.a1?.swapped ? WEIGHTS.praisePoints[s.size] : WEIGHTS.praiseDrop)) continue;
      }
      kept.push(c);
    }
    return [...out, ...kept];
  }

  /**
   * True when the player's group could still be saved at their last turn, as a reader proved, and they
   * played away from it: the death then has a cause worth naming.
   */
  async function leftAlone(s, stones) {
    const last = s.before.last;
    if (last === undefined || (last >= 0 && touchesGroup(s.before, stones, last))) return false;
    const was = statusIndex(await s.earlier());
    return !!was && stones.every((q) => was.get(q)?.status === 'unsettled' && was.get(q).live);
  }

  /** Candidates of a CPU move: status changes of the player's groups, CPU facts, missed chances. */
  async function cpuCandidates(s, factList, tracked) {
    const out = [];
    const cpu = 3 - s.human;
    const changes = groupChanges({
      before: s.before, after: s.after, player: s.human, move: s.move, captured: s.captured,
      statusBefore: statusIndex(s.a1), statusAfter: statusIndex(s.a0),
      ownershipBefore: s.a1?.ownership ?? null, ownershipAfter: s.a0?.ownership ?? null,
    });
    // Note: stones of a chase already commented on, or of a group already reported killed.
    const told = new Set([...tracker.shownStones(), ...killed]);
    const changed = new Set();
    for (const ch of changes) {
      // Note: one shared stone is enough, since a captured or killed chain is the chased chain grown.
      if (tracker.covers(ch.stones) || touches(ch.stones, told)) continue;
      // Warning: a status read from a later engine view is not this move's doing unless the move touches the group.
      if (ch.kind !== 'captured' && !touchesGroup(s.before, ch.stones, s.move)) continue;
      // Note: the chain and its liberties before the move, so a fact on its eye space folds into this event.
      [...ch.stones, ...chainAt(s.before, ch.stones[0]).liberties].forEach((q) => changed.add(q));
      let named = null;
      for (const f of factList) {
        const c = f.color === cpu ? conceptById(f.concept) : null;
        // Note: only a concept whose event text reports this change may name it.
        if (!EVENT_NAMES[ch.kind].includes(f.concept)) continue;
        if (c && isTactical(c) && c.text?.event && learning(c, s.rating) && ch.stones.every((q) => f.points.includes(q))) {
          named = c;
          break;
        }
      }
      const sw = swings({ before: s.a1, after: s.a0, mover: s.color, points: ch.stones });
      // Note: a win-rate swing in the player's favour is engine noise, not the weight of the loss.
      const wr = sw.wr !== null && sw.wr > 0 ? sw.wr : null;
      const { impact } = impactOf({ tactical: 2 * ch.stones.length, pts: sw.pts != null ? Math.max(0, sw.pts) : null, wr, own: sw.own, size: s.size, trusted: s.trusted });
      out.push({
        source: 'event', tone: 'event', conceptId: named ? named.id : null,
        template: named ? named.text.event : FRAMES[ch.kind === 'killed' && await leftAlone(s, ch.stones) ? 'leftAlone' : ch.kind], points: ch.stones.slice(), key: s.move,
        impact, surprise: named ? surpriseOf(named, s.rating) : 0, sig: 0, wholeBoard: false, kind: ch.kind,
      });
    }
    const standing = new Set(s.threatsAfter.flatMap((t) => threatStones(t, s.after, s.human)));
    for (const fact of factList) {
      if (fact.color !== cpu) continue;
      const concept = conceptById(fact.concept);
      if (!concept || polarity(concept) !== 'good' || !learning(concept, s.rating)) continue;
      // Warning: a fact with a threat still standing behind it has not happened yet, so it stays silent.
      if (touches(fact.points, standing)) continue;
      // Note: stones already told about, or changed by this move, belong to that story.
      if (touches(fact.points, told) || touches(fact.points, changed)) continue;
      const onPlayer = fact.points.some((q) => s.after.board[q] === s.human);
      // Warning: a fact with a follow-up line, or a tactical or connection fact, on the player's live stones is a fresh threat.
      if (onPlayer && (fact.moves?.length || THREAT_CATEGORIES.includes(concept.category))) continue;
      // Note: a text that says "you" speaks to the player, so it cannot describe the CPU's own stones.
      if (!onPlayer && SECOND_PERSON.test(concept.text?.event ?? '')) continue;
      // Note: a fact about the CPU's own stones speaks only on a status change or a net swing against the player.
      // Warning: until the detector is narrowed, a false eye speaks only next to a group that needs eyes.
      if (fact.concept === 'false-eye' && !needsEyes(s.after, fact.points[0], s.human, s.a0)) continue;
      if (!onPlayer && fact.points.some((q) => s.after.board[q] === cpu)
        && !changesStatus(s, fact.points) && !(await againstPlayer(s))) continue;
      const c = await scoreFact(fact, concept, 'event', { ...s, mover: s.color });
      if (c) out.push(c);
    }
    // Note: a chance on stones next to a told chase is part of that fight, which has its comment already.
    return [...out, ...tracked.filter((c) => c.source !== 'chance' || !nextTo(c.points, told, s.size))];
  }

  /** The mover's win-rate swing less the engine's recent noise, toward zero; 0 without analyses. */
  async function netSwing(s) {
    const swing = swings({before: s.a1, after: s.a0, mover: s.color, points: []});
    if (swing.pts != null) return swing.pts;
    const sw = swing.wr;
    if (sw === null) return 0;
    const noise = (await s.noise()) ?? 0;
    return Math.sign(sw) * Math.max(0, Math.abs(sw) - noise);
  }

  /** True when the CPU move's win-rate swing, less the engine's recent noise, goes against the player. */
  async function againstPlayer(s) {
    if (s.a1?.swapped) return (await netSwing(s)) > 0;
    const sw = swings({ before: s.a1, after: s.a0, mover: s.color, points: [] }).wr;
    if (sw === null) return false;
    const noise = await s.noise();
    return noise !== null && sw - noise > 0;
  }

  /** True when the player's win rate stayed beyond `decidedWr` on one side over the last DECIDED_PLIES analyses. */
  async function isDecided(ctx, n, human, a0) {
    const rest = await Promise.all(Array.from({ length: DECIDED_PLIES - 1 }, (_, k) => read(ctx, n - 1 - k)));
    const all = [a0, ...rest];
    if (all.some((a) => !a || !Number.isFinite(a.winrate))) return false;
    const mine = all.map((a) => (human === BLACK ? a.winrate : 1 - a.winrate));
    return mine.every((w) => w < WEIGHTS.decidedWr) || mine.every((w) => w > 1 - WEIGHTS.decidedWr);
  }

  /** Raises the repeat count and tells the tracker what was shown. */
  function commit(best, candidates, s) {
    if (best.conceptId) repeats.set(best.conceptId, repeatsOf(best.conceptId) + 1);
    if (best.tone === 'praise') {
      // Note: praise says the stones are fine now, so any chase on them is over.
      const own = s.after.board[s.move] === s.human ? chainAt(s.after, s.move).stones : [];
      const threatened = new Set(s.threatsAfter.flatMap((t) => threatStones(t, s.after, s.human)));
      // Note: only stones that stand free end their chase, the test afterPlayer uses.
      const free = [...own, ...best.points].filter((q) => s.after.board[q] === s.human && !threatened.has(q)
        && chainAt(s.after, q).liberties.length >= 3);
      if (free.length) tracker.retire(free);
      return;
    }
    if (best.threatKey) tracker.markShown(best.threatKey);
    // Note: a tracked threat on the shown stones is the same story, so it is shown too.
    for (const c of candidates) {
      if (c !== best && c.threatKey && c.points.some((q) => best.points.includes(q))) tracker.markShown(c.threatKey);
    }
    if (best.kind === 'killed') best.points.forEach((q) => killed.add(q));
    // Note: a detector's miss on threatened player stones starts a chase the tracker may not have seen.
    if (best.source === 'move' && best.tone === 'miss' && THREAT_KINDS.includes(best.conceptId)) {
      tracker.markShownStones(threatStones({ concept: best.conceptId, points: best.points }, s.after, s.human), s.n);
    }
  }

  async function judgeMove(ctx, snap, doCommit) {
    const none = { candidates: [], pick: null };
    if (!snap) return none;
    const { game, n, human, color, move, after, size } = snap;
    if (game !== lastGame || lastNo === null || n !== lastNo + 1) resetAll();
    lastGame = game;
    lastNo = n;
    const cpu = /** @type {1|2} */ (3 - human);
    const hit = cache && cache.n === n - 1 ? cache : null;
    const before = hit ? hit.pos : fromGame(gameAt(game, n - 1));
    const threatsBefore = hit ? hit.threats : src.threats(before, human);
    const chancesBefore = hit ? hit.chances : src.threats(before, cpu);
    let threatsAfter = src.threats(after, human);
    let chancesAfter = src.threats(after, cpu);
    cache = { n, pos: after, threats: threatsAfter, chances: chancesAfter };
    const missed = chanceKinds(missedByMove.get(n));
    for (const k of missedByMove.keys()) if (k <= n) missedByMove.delete(k);
    const rating = opts.rating();
    const base = { moveNo: n, before, after, rating, conceptById, player: human };
    const mine = color === human;

    if (move === PASS) {
      // Note: a pass only keeps the tracker's move count; it never earns a comment.
      if (mine) tracker.afterPlayer({ ...base, move, captured: [], threatsAfter, chancesAfter });
      else tracker.afterCpu({ ...base, threatsBefore, threatsAfter, chancesBefore, chancesAfter, missed, move });
      return none;
    }

    const captured = capturedStones(before, after, move);
    const [a1, a0] = await Promise.all([read(ctx, n - 1), read(ctx, n)]);
    threatsAfter = addVitalThreats(threatsAfter, a0, human);
    chancesAfter = addVitalThreats(chancesAfter, a0, cpu);
    cache = { n, pos: after, threats: threatsAfter, chances: chancesAfter };
    base.status = statusIndex(a0);
    const trusted = rating <= TRUST_CUTOFF;
    let second = null;
    const again = () => (second ??= Promise.resolve().then(() => ctx.reanalyse?.()).then((a) => a ?? null, () => null));
    const factList = src.facts(before, move, color, a0?.groups ? {} : { ownership: a0?.ownership });
    let noiseOf = null;
    // Note: the largest win-rate change between the plies before the move, else the re-analysis gap, else unknown.
    const noise = () => (noiseOf ??= (async () => {
      const wr = (a) => (a && Number.isFinite(a.winrate) ? a.winrate : null);
      const [w3, w2] = (await Promise.all([read(ctx, n - 3), read(ctx, n - 2)])).map(wr);
      const steps = [[w3, w2], [w2, wr(a1)]].filter(([x, y]) => x !== null && y !== null).map(([x, y]) => Math.abs(y - x));
      if (steps.length) return Math.max(...steps);
      const w = wr(await again());
      return w === null || wr(a0) === null ? null : Math.abs(w - wr(a0));
    })());
    const s = {
      human, color, mover: color, move, before, after, captured, a1, a0, trusted, rating, size, again, noise, earlier: () => read(ctx, n - 2), threatsBefore, threatsAfter,
      chancesBefore, chancesAfter,
      master: mine ? readMaster(before, after, move, color, factList, game.moves.slice(Math.max(0, n - 5), n - 1)) : null,
    };

    let candidates;
    if (mine) {
      const tracked = tracker.afterPlayer({
        ...base, move, captured, threatsAfter, chancesAfter, analyses: { before: a1, after: a0 },
      });
      candidates = await playerCandidates(s, factList, tracked);
    } else {
      const tracked = tracker.afterCpu({ ...base, threatsBefore, threatsAfter, chancesBefore, chancesAfter, missed, move });
      candidates = await cpuCandidates(s, factList, tracked);
    }
    // Note: a miss on the player's own stones reads from the defender's side.
    for (const c of candidates) {
      const text = c.tone === 'miss' ? DEFENDER_TEXT[c.conceptId] : undefined;
      if (text && c.points.filter((q) => after.board[q] === human).length * 2 > c.points.length) c.template = text;
    }
    // Note: a capture or kill at the size floor is news even in a decided game or right after a comment.
    const took = new Set(captured);
    const big = (c) => ((c.kind === 'captured' || c.kind === 'killed') && c.points.length >= sizeFloor(size))
      || (mine && captured.length >= sizeFloor(size) && touches(c.points, took));
    const decided = await isDecided(ctx, n, human, a0);
    // Note: the tracker scores with no repeats, so every candidate is scored again here.
    for (const c of candidates) {
      const floor = mine && c.tone === 'miss' && (c.source === 'threat' || c.source === 'chance') ? missFloor(rating) : 0;
      c.sig = significance({ impact: c.impact, surprise: Math.max(floor, c.surprise), repeats: repeatsOf(c.conceptId), event: c.event ?? c.source === 'event' });
      if (decided && !big(c)) c.sig *= WEIGHTS.decidedDamp;
    }
    // Note: the ply after a comment stays silent so the comment can be read.
    // Let a major capture interrupt. Otherwise give a local explanation
    // six plies before repeating the same feedback. Praise can follow a miss.
    const open = candidates.filter(c => (big(c) || lastSpoke !== n - 1) &&
      !c.points.some(q => recentPoints.get(q)?.tone === c.tone && recentPoints.get(q).n > n - 6));
    const best = pick(open);
    if (best && doCommit) {
      commit(best, candidates, { after, human, n, move, threatsAfter });
      lastSpoke = n;
      for (const q of best.points) recentPoints.set(q, { n, tone: best.tone });
    }
    return { candidates, pick: best };
  }

  /** Runs one move at a time, in call order; the snapshot is taken at call time. */
  function evaluate(ctx, { commit: doCommit = false } = {}) {
    const snap = snapshot(ctx);
    const run = chain.then(() => judgeMove(ctx, snap, doCommit));
    chain = run.catch(() => {});
    return run;
  }

  async function choose(ctx) {
    const { pick: best } = await evaluate(ctx, { commit: true });
    if (!best) return null;
    return { tone: best.tone, conceptId: best.conceptId, text: best.template, points: best.points.slice(), key: best.key, moveNo: ctx.moveNo };
  }

  function noteMissed(moveNo, missed) {
    if (missed) missedByMove.set(moveNo, { ...missed });
    else missedByMove.delete(moveNo);
  }

  return { choose, evaluate, noteMissed };
}
