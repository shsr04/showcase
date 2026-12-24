/**
 * Root knowledge step of the CPU player: once per real move, before the search, it reads what
 * the last move did and what is threatened, picks a fixed number of candidate moves, asks the
 * knowledge core for their facts, drops what the level does not know or slips on, and turns the
 * rest into root priors. It also keeps the facts the level missed, for the tutor.
 * Pure module: no DOM, no state but the known-set cache. Every choice is a function of the game,
 * the level, the game seed and `opts.ranked`; only the deadline safety net reads the clock.
 * A deadline cut drops whole candidates; facts that were read keep their slip outcome;
 * `covered < candidatesFor` marks a plan that does not replay on a faster machine.
 */
import { PASS } from './rules.js';
import { factsForMove, threatsAgainst, conceptsFor, supersede } from './knowledge/facts.js';
import { fromGame } from './knowledge/position.js';
import { CONCEPTS, conceptById } from './knowledge/concepts.js';
import {
  sideSeed, slipFacts, knownFor, ALWAYS_KNOWN, TENSION_RADIUS, beforeLast, canonicalFacts, makeLoad,
} from './cpu-knowledge.js';

/** @typedef {import('./knowledge/facts.js').Fact} Fact */

// Note: Re-exported for callers that read them from here; they live in cpu-knowledge.js.
export { knownFor, ALWAYS_KNOWN, TENSION_RADIUS };

/** Board size buckets of the level budgets; twin of the size rule in ai.js `timeFor`. */
const SIZES = [9, 13, 19];
const bucket = (size) => (size <= 9 ? 9 : size <= 13 ? 13 : 19);

/**
 * Concepts read at the root per size bucket: every detected concept with an effect
 * (plan section "Root budget": none is above 2 ms per call). Read from the catalogue at load.
 * @type {Readonly<Record<9|13|19, Set<string>>>}
 */
export const ROOT_IDS = Object.freeze(Object.fromEntries(
  SIZES.map((s) => [s, new Set(conceptsFor(s).filter((c) => c.effect && c.effect.root !== false).map((c) => c.id))]),
));

/** p95 ms of the two threat reads plus the last-move facts, per size (plan section "Root budget"). */
export const FIXED_MS = Object.freeze({ 9: 7.57, 13: 11.05, 19: 13.74 });
/** p95 ms of one candidate's facts with the root set, per size (plan section "Root budget"). */
export const PER_CANDIDATE_MS = Object.freeze({ 9: 1.95, 13: 1.80, 19: 4.77 });

/** Share of the level's budget the candidate count is planned for. */
export const ROOT_SHARE = 0.2;
/** Share of the budget after which no further candidate is read. */
export const ROOT_DEADLINE = 0.3;
export const MIN_CANDIDATES = 4;
export const MAX_CANDIDATES = 24;

/** Prior value per effect kind. */
export const PRIOR_VALUE = Object.freeze({ bonus: 0.9, penalty: 0.05, forced: 0.95 });
/** Virtual visits per unit of effect.weight, at scale 1 (see `priorScale`). */
export const PRIOR_VISITS = 40;
/**
 * Most virtual visits the facts of one move add up to at scale 1: two units, below level 1's
 * 100 playouts, so one move's knowledge cannot outweigh a level's whole search.
 */
export const PRIOR_CAP = 2 * PRIOR_VISITS;
/**
 * Playouts per ms of the search per size bucket. A frozen calibration, never read from the clock
 * (priors must replay): one rule, the heavy-load medians of levels 4 and 5 (machine load 11-18,
 * 2026-12-17: 9x9 5.9-6.0, 13x13 3.6-3.7, 19x19 1.18) rounded down. A quiet machine measures up to 35 %
 * more. Do not re-measure casually: a change shifts the priors of levels 3-5. Re-measure only
 * if the playout cost changes (for example when `leafValue` gets the engine).
 */
export const PLAYOUT_RATE = Object.freeze({ 9: 5, 13: 3.6, 19: 1.2 });

/**
 * Factor on `PRIOR_VISITS` and `PRIOR_CAP` for a level: sqrt(P / 100), at least 1, with
 * P = min(level.playouts, PLAYOUT_RATE * level.time) the playouts the level expects per move.
 * Real AMAF results wash a fixed prior out of a long search; the square root keeps it a
 * shrinking share of a growing search (80% of level 1's, about 9% of level 5's on 9x9).
 * A level without `playouts` (tests) keeps scale 1.
 * @param {{playouts?: number, time: Record<number, number>}} level
 * @param {number} size
 * @returns {number}
 */
export function priorScale(level, size) {
  const b = bucket(size);
  const p = Math.min(level.playouts ?? 100, PLAYOUT_RATE[b] * level.time[b]);
  return Number.isFinite(p) ? Math.sqrt(Math.max(1, p / 100)) : 1;
}

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

/**
 * Candidates read per move: fixed per level and size, never from the clock, so it replays.
 * @param {{time: Record<number, number>}} level
 * @param {number} size
 * @returns {number} in MIN_CANDIDATES..MAX_CANDIDATES
 */
export function candidatesFor(level, size) {
  const b = bucket(size);
  const budget = level.time[b];
  const n = Math.floor((ROOT_SHARE * budget - FIXED_MS[b]) / PER_CANDIDATE_MS[b]);
  return Math.min(MAX_CANDIDATES, Math.max(MIN_CANDIDATES, Number.isFinite(n) ? n : MIN_CANDIDATES));
}

/**
 * Root step for the side to move.
 * Candidates, each point once and only from `opts.ranked`: the moves and keys of the last
 * move's facts, then the keys and first moves of the threats (own first), then the empty points
 * around the last two stone moves, then the rest of `ranked`; cut at `candidatesFor`. With `t0`
 * and `budget`, no candidate is read after `t0 + ROOT_DEADLINE * budget`; `covered` says how
 * many were read. A cut drops whole candidates; facts that were read keep their slip outcome;
 * `covered < candidatesFor` marks a plan that does not replay on a faster machine.
 * Unknown-concept threats and last-move facts still pick candidates (they are read so the level
 * can report what it overlooked), but give no prior and add no load. The game is not changed.
 * @param {import('./rules.js').Game} game
 * @param {{skill?: number, rating: number, time: object}} level
 * @param {{gameSeed: number, ranked: number[], known?: Set<string>|'all',
 *   t0?: number, budget?: number, facts?: typeof factsForMove, threats?: typeof threatsAgainst,
 *   now?: () => number}} opts `known` overrides the level's draw (tests, harness); `now` is for tests
 * @returns {{priors: Map<number, [number, number]>, facts: Map<number, Fact[]>,
 *   missedFacts: {notKnown: Fact[], slipped: Fact[]}, seen: string[], covered: number, factsMs: number,
 *   read: (m: number) => Fact[], factCounts: Record<string, {known: number, slipped: number}>}}
 *   priors: candidate to [value, virtual visits at most PRIOR_CAP * priorScale]; facts: every fact per move read,
 *   known or not; read: reads a move that was not a candidate (the chosen move, for `missedFor`)
 *   with the same known set, load and slip draws, adds its facts to `facts` and `missedFacts`
 *   (never to `priors`, `seen`, `covered` or `factCounts`) and returns them; a pass or a read move
 *   reads nothing; factCounts: per known concept, over the candidates read, the facts kept
 *   (`known`) and the facts slipped (`slipped`); concepts with no known fact are absent
 * @throws {TypeError} when `opts.gameSeed` is not an integer
 */
export function planMove(game, level, opts) {
  const facts = opts.facts ?? factsForMove;
  const threats = opts.threats ?? threatsAgainst;
  const clock = opts.now ?? now;
  const color = /** @type {1|2} */ (game.toPlay);
  const ply = game.moves.length;
  if (!Number.isInteger(opts.gameSeed)) throw new TypeError(`planMove: gameSeed must be an integer, got ${opts.gameSeed}`);
  const seed = sideSeed(opts.gameSeed, color);
  const skill = level.skill ?? level.rating;
  const known = opts.known === 'all' ? new Set(CONCEPTS.map((c) => c.id))
    : opts.known ?? knownFor(level, seed);

  const start = clock();
  const pos = fromGame(game);
  const only = ROOT_IDS[bucket(game.size)];
  const sortSev = (list) => list.slice().sort((a, b) => b.severity - a.severity);
  const ownThreats = sortSev(threats(pos, color));
  const oppThreats = sortSev(threats(pos, 3 - color));
  const last = game.lastMove;
  const lastFacts = last && last.idx !== PASS ? sortSev(supersede(facts(beforeLast(game), last.idx, last.color, { only, supersede: false }))) : [];

  const inRanked = new Set(opts.ranked);
  const picked = new Set();
  const candidates = [];
  const limit = candidatesFor(level, game.size);
  const add = (m) => {
    if (m === undefined || m === PASS || !inRanked.has(m) || picked.has(m) || candidates.length >= limit) return;
    picked.add(m);
    candidates.push(m);
  };
  for (const f of lastFacts) { add(f.moves?.[0]); add(f.key); }
  for (const f of [...ownThreats, ...oppThreats]) { add(f.key); add(f.moves?.[0]); }
  const size = game.size;
  const stones = [];
  for (let i = game.moves.length - 1; i >= 0 && stones.length < 2; i--) if (game.moves[i].idx !== PASS) stones.push(game.moves[i].idx);
  for (const s of stones) {
    const x0 = s % size;
    const y0 = Math.floor(s / size);
    for (let y = Math.max(0, y0 - 1); y <= Math.min(size - 1, y0 + 1); y++) {
      for (let x = Math.max(0, x0 - 1); x <= Math.min(size - 1, x0 + 1); x++) {
        const q = y * size + x;
        if (!game.board[q]) add(q);
      }
    }
  }
  for (const m of opts.ranked) add(m);

  const deadline = opts.t0 !== undefined && opts.budget !== undefined ? opts.t0 + ROOT_DEADLINE * opts.budget : Infinity;
  const byMove = new Map();
  let covered = 0;
  for (const m of candidates) {
    if (clock() > deadline) break;
    byMove.set(m, facts(pos, m, color, { only, supersede: false }).slice().sort(canonicalFacts));
    covered++;
  }
  const factsMs = clock() - start;

  const knownThreats = [...ownThreats, ...oppThreats].filter((f) => known.has(f.concept));
  const loadFor = makeLoad(pos, knownThreats, size);

  const notKnown = [];
  const slipped = [];
  /** @type {Record<string, {known: number, slipped: number}>} */
  const factCounts = {};
  const tally = (list, field) => {
    for (const f of list) (factCounts[f.concept] ??= { known: 0, slipped: 0 })[field]++;
  };
  /**
   * Sorts one move's unsuperseded facts into not known, slipped and kept, then applies
   * `supersede` to what the level kept. A missed fact that a fact of the move supersedes
   * (a self-atari under a throw-in) is not reported. Returns the kept facts after supersede.
   */
  const classify = (fs, count) => {
    const knownFacts = [];
    const unknown = [];
    for (const f of fs) (known.has(f.concept) ? knownFacts : unknown).push(f);
    const r = slipFacts(knownFacts, loadFor, skill, seed, ply);
    // Note: factCounts are slip outcomes, counted before supersede.
    if (count) { tally(r.kept, 'known'); tally(r.slipped, 'slipped'); }
    const live = new Set(supersede([...r.kept, ...unknown, ...r.slipped]));
    notKnown.push(...unknown.filter((f) => live.has(f)));
    slipped.push(...r.slipped.filter((f) => live.has(f)));
    return supersede(r.kept);
  };

  const scale = priorScale(level, game.size);
  const visits = PRIOR_VISITS * scale;
  const cap = PRIOR_CAP * scale;
  const priors = new Map();
  for (const [m, fs] of byMove) {
    let sw = 0;
    let svw = 0;
    for (const f of classify(fs, true)) {
      const e = conceptById(f.concept)?.effect;
      if (!e) continue;
      let v;
      if (f.color === color) v = PRIOR_VALUE[e.prior];
      else if (e.prior === 'bonus') v = PRIOR_VALUE.penalty;
      // Note: The detector contract emits no opponent-coloured penalty or forced fact.
      else continue;
      const w = e.weight * visits * (1 + Math.log2(1 + f.severity));
      sw += w;
      svw += v * w;
    }
    if (sw > 0) priors.set(m, [svw / sw, Math.min(sw, cap)]);
  }

  const read = (m) => {
    if (m === PASS || m === undefined) return [];
    if (byMove.has(m)) return byMove.get(m);
    const fs = facts(pos, m, color, { only, supersede: false }).slice().sort(canonicalFacts);
    byMove.set(m, fs);
    classify(fs, false);
    return fs;
  };

  const seen = [...new Set([...byMove.values()].flatMap((fs) => fs.map((f) => f.concept)))].sort();
  return { priors, facts: byMove, missedFacts: { notKnown, slipped }, seen, covered, factsMs, read, factCounts };
}

/**
 * Concepts to report for the chosen move, as catalogue ids: each once, sorted. A missed fact
 * counts when it was a chance the move did not take, or a mistake the move made:
 * - a fact of `color` whose concept is not a `penalty` (a chance): counts unless the chosen move
 *   has a fact of `color` with that concept (the move applied it anyway);
 * - a `penalty` fact of `color` (a self-atari) or a fact of the opponent's colour (running out of
 *   a working ladder): counts only on the chosen move, as that is the mistake the level made.
 * The tutor maps the ids to threat kinds (tutor/judge.js `CHANCE_KINDS`, e.g. self-atari to atari).
 * A chosen move that was not a candidate is read first through `plan.read`, so `plan` grows by it.
 * @param {{facts: Map<number, Fact[]>, missedFacts: {notKnown: Fact[], slipped: Fact[]},
 *   read?: (m: number) => Fact[]}} plan
 * @param {number} move
 * @param {1|2} color
 * @returns {{notKnown: string[], slipped: string[]}}
 */
export function missedFor(plan, move, color) {
  const chosen = plan.facts.get(move) ?? plan.read?.(move) ?? [];
  const onMove = new Set(chosen);
  const chance = (f) => f.color === color && (conceptById(f.concept)?.effect?.prior ?? 'bonus') !== 'penalty';
  const applied = new Set(chosen.filter(chance).map((f) => f.concept));
  const counts = (f) => (chance(f) ? !applied.has(f.concept) : onMove.has(f));
  const ids = (list) => [...new Set(list.filter(counts).map((f) => f.concept))].sort();
  return { notKnown: ids(plan.missedFacts.notKnown), slipped: ids(plan.missedFacts.slipped) };
}
