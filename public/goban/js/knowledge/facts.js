/**
 * Facts: joins the concept catalogue and the detector registry. The CPU player
 * and the tutor both call `factsForMove` (what a move did) and `threatsAgainst`
 * (what is in danger on the board). Pure module, no DOM access.
 *
 * A fact is `{concept, color, points, key, severity, moves?}`:
 * - `concept`: the catalogue id, added here; the rest comes from the detector
 *   unchanged (see detectors.js for the contract).
 * - `color`: the side the concept's `effect` judges. `color === mover`: the
 *   move applied the concept (a `bonus` concept is good for the mover, a
 *   `penalty` concept is the mover's mistake). `color === 3 - mover`: the move
 *   handed the concept to the opponent and is bad for the mover, e.g. a
 *   `ladder` fact in the chaser's colour on a move that runs out of a working
 *   ladder. Facts keep the colour the detector gives them.
 * - `points` the stones or points that show it, `key` the most important point,
 *   `severity` the stones at stake (0 for pure shape), `moves` the follow-up
 *   line, first move first.
 *
 * Opening and direction concepts are off on boards of 9x9 and smaller (spec:
 * "opening and direction concepts are off on 9x9"); their detectors are not
 * called there. An entry with `detector.small: true` (strengthening and attacking groups,
 * walls) works on every size.
 *
 * Threats (`threatsAgainst`): `atari`, `ladder`, `net`, `two-eyes` (group down
 * to one eye), `vital-point` (unsettled group) and `cut` (spec 7.5's "cut that
 * separates a weak group", see `cutThreats`).
 */
import { CONCEPTS } from './concepts.js';
import { DETECTORS } from './detectors.js';
import { after as play } from './position.js';
import { readNet } from './reading.js';
import { eyesOf, groupStatus, eyeShape } from './status.js';
import {
  makeCtx, skip, memo, neighbours, chain as chainAt, chainsOf, chainsTouching, ladderOf, ladderLine, caughtWithDefenderToMove,
} from './detectors/util.js';

/**
 * @typedef {import('./position.js').Position} Position
 * @typedef {import('./concepts.js').Concept} Concept
 * @typedef {{concept: string, color: 1|2, points: number[], key: number, severity: number, moves?: number[]}} Fact
 * @typedef {{ownership?: Float32Array, only?: Set<string>, supersede?: boolean, emptyBoard?: boolean}} FactsOptions
 */

/** Category whose concepts are off on small boards. */
const OPENING = 'opening-direction';

/** Largest board size on which opening and direction concepts are off. */
export const OPENING_OFF_UP_TO = 9;

/** Largest eye space, in points, read for a group down to one eye (as the shape table in status.js). */
const MAX_EYE_SPACE = 6;

/**
 * Detected concepts of a catalogue whose detector the registry holds, in
 * catalogue order. Concepts whose detector id is missing are left out; the
 * registry test in goban-knowledge.test.mjs reports those.
 * @param {readonly Concept[]} concepts
 * @param {Record<string, Function>} detectors
 */
const activeOf = (concepts, detectors) => concepts
  .filter((c) => c.hidden !== true)
  .filter((c) => c.detector && typeof detectors[c.detector.id] === 'function')
  .map((c) => ({ concept: c, id: c.id, fn: detectors[c.detector.id], params: c.detector.params, opening: c.category === OPENING && c.detector.small !== true }));

/**
 * The active entries for a board size and an optional `only` set.
 * @param {ReturnType<typeof activeOf>} active
 * @param {number} size
 * @param {Set<string>} [only]
 */
const select = (active, size, only) => {
  const small = size <= OPENING_OFF_UP_TO;
  return active.filter((a) => !(small && a.opening) && (!only || only.has(a.id)));
};

/**
 * Supersede table: a fact of a key concept drops facts of the same colour
 * for the listed concepts. `scope: 'move'` drops every such fact on the move
 * (a self-atari is always the move's own chain: a throw-in, sacrifice,
 * snapback or throw-in-false-eye is a self-atari on purpose); `scope:
 * 'points'` drops only those whose points overlap the key fact's points (a
 * crane's nest names the net on its stones, a knight's-move cut the net or
 * ladder on the stones it cuts off).
 * @type {Readonly<Record<string, readonly {concept: string, scope: 'move'|'points'}[]>>}
 */
export const SUPERSEDES = Object.freeze({
  snapback: Object.freeze([{ concept: 'self-atari', scope: 'move' }]),
  'throw-in': Object.freeze([{ concept: 'self-atari', scope: 'move' }]),
  sacrifice: Object.freeze([{ concept: 'self-atari', scope: 'move' }]),
  'throw-in-false-eye': Object.freeze([{ concept: 'self-atari', scope: 'move' }]),
  'cranes-nest': Object.freeze([{ concept: 'net', scope: 'points' }]),
  'knights-move-cut': Object.freeze([{ concept: 'net', scope: 'points' }, { concept: 'ladder', scope: 'points' }]),
});

/**
 * Applies SUPERSEDES to the facts of one move: drops each fact that a fact of
 * the same colour supersedes. Pure; facts without a superseding partner are
 * returned unchanged and in order. Consumers that filter facts first (a CPU
 * level's known concepts and slips) call it on the facts they keep.
 * @param {Fact[]} facts facts of one move
 * @returns {Fact[]}
 */
export function supersede(facts) {
  const keys = facts.filter((f) => SUPERSEDES[f.concept]);
  if (!keys.length) return facts;
  const dropped = (f) => keys.some((k) => k !== f && k.color === f.color && SUPERSEDES[k.concept].some((r) => r.concept === f.concept
    && (r.scope === 'move' || f.points.some((p) => k.points.includes(p)))));
  return facts.filter((f) => !dropped(f));
}

/**
 * Builds `factsForMove` over a catalogue and a registry. The module exports it
 * bound to CONCEPTS and DETECTORS; tests pass their own.
 * @param {readonly Concept[]} concepts
 * @param {Record<string, Function>} detectors detector id to `(ctx, params) => RawFact[]`
 * @returns {(before: Position, move: number, color: 1|2, opts?: FactsOptions) => Fact[]}
 */
export function makeFactsForMove(concepts, detectors) {
  const active = activeOf(concepts, detectors);
  return function factsForMove(before, move, color, opts = {}) {
    const list = select(active, before.size, opts.only);
    // Note: The first move on an empty board gives no facts, whatever a detector would say, unless `emptyBoard` is set.
    if (!list.length || (!opts.emptyBoard && !before.board.some(Boolean))) return [];
    const ctx = makeCtx(before, move, color, opts.ownership);
    if (skip(ctx)) return [];
    const out = [];
    for (const a of list) {
      for (const f of a.fn(ctx, a.params)) out.push({ concept: a.id, ...f });
    }
    // Note: Array sort is stable, so equal severities keep catalogue order.
    return (opts.supersede === false ? out : supersede(out)).sort((x, y) => y.severity - x.severity);
  };
}

/**
 * Facts for `color` playing `move` in `before`, highest severity first.
 * A pass, an illegal move and the first move on an empty board give none.
 * `only` limits the concepts: detectors of concepts not in it are not called
 * (a CPU level is blind to them). `ownership` (per point, -1 White .. 1 Black)
 * goes to the detectors. `before` is not changed. The facts pass through
 * `supersede` (SUPERSEDES): a snapback, throw-in, sacrifice or
 * throw-in-false-eye drops the self-atari of its colour on that move, a
 * crane's nest the net on its stones, and a knight's-move cut the net or
 * ladder on its stones; with `only` lacking the superseding concept, the other
 * fact stays. `supersede: false` skips the step, for a consumer that filters
 * facts first and applies `supersede` to what it keeps (the CPU).
 * `emptyBoard: true` lets the detectors speak on the first move of a game
 * (only `corners-first` does); the default false keeps that move silent, as
 * the tutor wants.
 * @type {(before: Position, move: number, color: 1|2, opts?: FactsOptions) => Fact[]}
 */
export const factsForMove = makeFactsForMove(CONCEPTS, DETECTORS);

const ACTIVE = activeOf(CONCEPTS, DETECTORS);

/**
 * The detected concepts `factsForMove` uses on a board of `size`, in catalogue
 * order, limited to `only` when given.
 * @param {number} size
 * @param {Set<string>} [only]
 * @returns {Concept[]}
 */
export const conceptsFor = (size, only) => select(ACTIVE, size, only).map((a) => a.concept);

// ---- threats ----

const shared = new WeakMap();

/**
 * Per-position cache context for `memo`: two `threatsAgainst` calls on the
 * same Position object share the chain scan and the readers' results.
 * @param {Position} pos
 */
function posCtx(pos) {
  let c = shared.get(pos);
  if (!c) shared.set(pos, (c = { pos }));
  return c;
}

/**
 * True when every liberty of the chain lies in empty regions of at most
 * MAX_EYE_SPACE points in all, bordered only by `color`: a cheap filter before
 * the status reads.
 * @param {Position} pos
 * @param {{liberties: number[]}} c
 * @param {1|2} color
 */
function enclosed(pos, c, color) {
  if (c.liberties.length > MAX_EYE_SPACE) return false;
  const seen = new Set(c.liberties);
  const queue = [...c.liberties];
  for (let i = 0; i < queue.length; i++) {
    for (const q of neighbours(pos, queue[i])) {
      const v = pos.board[q];
      if (v === 3 - color) return false;
      if (v || seen.has(q)) continue;
      if (seen.size === MAX_EYE_SPACE) return false;
      seen.add(q);
      queue.push(q);
    }
  }
  return true;
}

/**
 * Liberties the chain would have if its owner played on its liberty `l`,
 * captures left out, so a lower bound.
 * @param {Position} pos
 * @param {{stones: number[], liberties: number[]}} c
 * @param {number} l
 * @param {1|2} color
 */
function extensionLibs(pos, c, l, color) {
  const libs = new Set(c.liberties);
  for (const q of neighbours(pos, l)) {
    const v = pos.board[q];
    if (!v) libs.add(q);
    else if (v === color && !c.stones.includes(q)) chainAt(pos, q).liberties.forEach((x) => libs.add(x));
  }
  libs.delete(l);
  return libs.size;
}

/**
 * Cheap necessary conditions for a ladder or a net on a chain of two or three
 * liberties. The attacker's next stone takes at most one liberty from an
 * extension, and an extension that keeps three or more liberties escapes.
 * Ladder (two liberties): the extension after the atari must keep at most
 * three now. Net on two liberties: the net move is not on a liberty, so every
 * extension must keep at most three. Net on three liberties: the net move
 * fills one, so all extensions but one must keep at most three.
 * False means the reader cannot answer 'yes'.
 * @param {Position} pos
 * @param {{stones: number[], liberties: number[]}} c
 * @param {1|2} color
 * @returns {{ladder: boolean, net: boolean}}
 */
function mayBeCaught(pos, c, color) {
  const loose = c.liberties.filter((l) => extensionLibs(pos, c, l, color) > 3).length;
  const two = c.liberties.length === 2;
  return { ladder: two && loose <= 1, net: two ? loose === 0 : loose <= 1 };
}

/**
 * Mean ownership of the stones for `color`, 1 = all its own.
 * @param {Float32Array} own
 * @param {number[]} stones
 * @param {1|2} color
 */
const meanFor = (own, stones, color) => {
  const m = stones.reduce((a, s) => a + own[s], 0) / stones.length;
  return color === 1 ? m : -m;
};

/** Threat kinds `threatsAgainst` reports, by catalogue id. */
export const THREAT_KINDS = Object.freeze(['atari', 'ladder', 'net', 'two-eyes', 'vital-point', 'cut']);

/** Shortest ladder line, in moves, that holds a chase: atari, extension, atari, extension, capture. */
const MIN_CHASE = 5;

/**
 * Threats against `color` on the board, highest severity first. Each fact is
 * coloured as the side that profits, `3 - color`; consumers read it as bad for
 * `color`. Kinds, at most one per chain except `cut`:
 * - `atari`: a chain with exactly one liberty that the opponent may take now.
 *   key and moves: the capturing point.
 * - `ladder`: a chain with two liberties caught by a real chase (readLadder
 *   'yes', depth and line at least MIN_CHASE). key: the first atari; moves:
 *   the ladder line to the capture, or to the last atari when the defender
 *   cannot extend. A two-liberty chain that one atari captures without a
 *   chase gives no threat: the `atari` threat follows once the atari is played.
 * - `two-eyes` (group down to one eye): groupStatus 'dead', exactly one real
 *   eye space and no unsure one, the eye a closed space of known shape
 *   (eyeShape, at most MAX_EYE_SPACE points). Points: the stones of every
 *   chain bordering its eyes; key and moves: one attacker move, an outside
 *   liberty first, else the most connected eye point (an order of play, not a
 *   read line).
 * - `vital-point` (unsettled group): groupStatus 'unsettled' with the same eye
 *   conditions; whoever plays the vital point first decides the group.
 *   Points, key and moves: the vital point (the entry's text names it as
 *   {points}); severity: the group's stones.
 * - `net`: a chain with two or three liberties, not caught by a ladder, that
 *   a net catches (readNet 'yes'). key: the net move; moves: the net move,
 *   then the longest refuted reply and the line to the capture when it can be
 *   read.
 * - `cut`: an empty point where an opponent stone splits chains of `color`
 *   (the `cut` detector: no shared liberty left, the cutting stone not
 *   captured at once and not caught in a ladder) and leaves two weak halves,
 *   or a weak piece of LONE_MIN or more stones cut off; weak: at most
 *   WEAK_LIBS liberties, not 'alive', fewer liberties than the cutter (see
 *   `cutThreats`). Points: the weak stones; key and moves: the cutting point;
 *   severity: the weakest unit's stones. One per set of weak stones; its
 *   chains may also carry another kind.
 * Readers see the board with the opponent moving first, so a ko ban that binds
 * `color` (the side to move) is cleared. Verified claims only: a 'no' or
 * 'unknown' verdict, an unsure eye or an 'unknown' status gives no fact.
 * `only` limits the kinds; reads for other kinds are skipped.
 * `near` keeps the facts whose key or one of whose points lies within 1
 * (Chebyshev) of a `near` point: the full result filtered so, read only near
 * them (see NEAR_READ); an empty `near` gives no facts. `pos` is not
 * changed; results are cached per Position object when none of ownership,
 * `only` and `near` is given, and every call returns fresh fact objects.
 * @param {Position} pos
 * @param {1|2} color the side whose stones are threatened
 * @param {{ownership?: Float32Array, only?: Set<string>, near?: number[]}} [opts]
 * @returns {Fact[]}
 */
export function threatsAgainst(pos, color, opts = {}) {
  const sh = posCtx(pos);
  if (opts.near && !opts.near.length) return [];
  const list = opts.ownership || opts.only || opts.near
    ? readThreats(pos, sh, color, opts.ownership, opts.only, opts.near && nearZone(pos.size, opts.near))
    : memo(sh, `facts:threats:${color}`, () => readThreats(pos, sh, color));
  return list.map((f) => ({ ...f, points: f.points.slice(), moves: f.moves.slice() }));
}

/**
 * Farthest Chebyshev distance from `near` at which a chain is still read. A
 * fact is kept when its key or a point is within 1 of `near`; a net's key
 * lies up to 2 from the chain (readNet tries moves within distance 2), so
 * chains up to 3 away can give a kept fact. Chains farther away are read only
 * when they are eye candidates, since the first chain of a group to read an
 * eye decides that eye's fact.
 */
const NEAR_READ = 3;

/**
 * Chebyshev distance of every point from the nearest `near` point, capped at
 * NEAR_READ + 1.
 * @param {number} size
 * @param {number[]} near
 * @returns {Uint8Array}
 */
function nearZone(size, near) {
  const cap = NEAR_READ + 1;
  const d = new Uint8Array(size * size).fill(cap);
  for (const n of near) {
    const x = n % size;
    const y = (n - x) / size;
    for (let dy = -NEAR_READ; dy <= NEAR_READ; dy++) {
      for (let dx = -NEAR_READ; dx <= NEAR_READ; dx++) {
        if (x + dx < 0 || y + dy < 0 || x + dx >= size || y + dy >= size) continue;
        const q = (y + dy) * size + x + dx;
        d[q] = Math.min(d[q], Math.max(Math.abs(dx), Math.abs(dy)));
      }
    }
  }
  return d;
}

/**
 * @param {Position} pos
 * @param {object} sh the position's memo context
 * @param {1|2} color
 * @param {Float32Array} [ownership]
 * @param {Set<string>} [only]
 * @param {Uint8Array} [zone] nearZone of `near`; facts farther than 1 from it are dropped
 * @returns {Fact[]}
 */
function readThreats(pos, sh, color, ownership, only, zone) {
  const want = (id) => !only || only.has(id);
  const attacker = /** @type {1|2} */ (3 - color);
  const p = pos.ko === -1 || pos.toPlay === attacker ? pos : memo(sh, 'facts:noKo', () => ({ ...pos, ko: -1 }));
  const chains = memo(sh, `facts:chains:${color}`, () => chainsOf(pos, color));
  const out = [];
  const add = (concept, points, key, severity, moves) => {
    if (want(concept)) out.push({ concept, color: attacker, points, key, severity, moves });
  };
  const eyeCandidate = (c) => (want('two-eyes') || want('vital-point'))
    && (enclosed(pos, c, color) || (ownership && meanFor(ownership, c.stones, color) <= -0.9));
  const eyes = new Set();
  for (const c of chains) {
    if (zone && c.stones.every((x) => zone[x] > NEAR_READ) && !eyeCandidate(c)) continue;
    const s = c.stones[0];
    const libs = c.liberties.length;
    if (libs === 1) {
      if (play(p, c.liberties[0], attacker)) add('atari', c.stones, c.liberties[0], c.stones.length, [c.liberties[0]]);
      continue;
    }
    const may = libs <= 3 ? mayBeCaught(pos, c, color) : { ladder: false, net: false };
    if (may.ladder && want('ladder')) {
      const r = ladderOf(p, s);
      if (r.verdict === 'yes') {
        const line = r.depth >= MIN_CHASE ? ladderLine(p, s, attacker) : [];
        if (line.length >= MIN_CHASE) add('ladder', c.stones, line[0], c.stones.length, line);
        continue;
      }
    }
    // Note: An enclosed group is judged by its eyes first, so a straight three reads as unsettled, not a net.
    const t = eyeCandidate(c) ? downToOneEye(pos, c, color, ownership) : null;
    if (t) {
      const k = t.eye.join(',');
      if (!eyes.has(k)) {
        if (t.status === 'unsettled') add('vital-point', [t.key], t.key, t.stones.length, [t.key]);
        else add('two-eyes', t.stones, t.key, t.stones.length, [t.key]);
      }
      eyes.add(k);
      continue;
    }
    if (may.net && want('net')) {
      const r = memo(sh, `facts:net:${Math.min(...c.stones)}`, () => readNet(p, s));
      if (r.verdict !== 'yes') continue;
      const q = play(p, r.first, attacker);
      const rest = q ? caughtWithDefenderToMove(q, s, attacker) : null;
      add('net', c.stones, r.first, c.stones.length, [r.first, ...(rest && rest.verdict === 'yes' ? rest.moves : [])]);
    }
  }
  out.push(...cutThreats(pos, p, sh, color, ownership, only, zone));
  const kept = zone ? out.filter((f) => zone[f.key] <= 1 || f.points.some((x) => zone[x] <= 1)) : out;
  return kept.sort((x, y) => y.severity - x.severity);
}

/** Most liberties a cut-off unit may keep and still count as weak. */
const WEAK_LIBS = 2;

/** Fewest stones of a weak unit cut off a unit that is not weak. */
const LONE_MIN = 2;

/**
 * Cuts that leave weak units of `color` (spec 7.5). A unit is a chain of
 * `color` next to the cutting point plus every chain linked to it through a
 * shared liberty other than that point. A unit is weak after the cut when it
 * has at most WEAK_LIBS liberties and is not 'alive' (groupStatus, read only
 * when every liberty could be an eye, or when ownership calls it alive).
 * A cutting point is an empty point next to two or more chains of `color`
 * where the `cut` detector (detectors/connection.js) answers yes for the
 * opponent (two of the chains share no liberty after the stone; the cutting
 * chain keeps two or more liberties and, with two, does not die in a ladder),
 * and one of:
 * 1. two weak halves: two or more units are weak after the cut and the
 *    cutting chain has more liberties than the weaker; one move cannot save
 *    both. Points: every weak unit's stones.
 * 2. a weak piece cut off: a weak unit of at least LONE_MIN stones with fewer
 *    liberties than the cutting chain, split off the other chains there.
 *    Points: those weak units' stones.
 * Only units with at most WEAK_LIBS liberties besides the point are read, so
 * candidates are liberties of chains with at most WEAK_LIBS + 1 liberties.
 * Key and moves: the cutting point; severity: the stones of the weakest unit
 * named (fewest liberties, then fewest stones), the half the defender cannot
 * also save. One fact per set of points: of several cutting points, the one
 * whose cutting chain has the most liberties.
 * @param {Position} pos
 * @param {Position} p `pos` with the attacker free of a ko ban (see readThreats)
 * @param {object} sh the position's memo context
 * @param {1|2} color
 * With `zone`, only cutting points linked to a kept fact are read: a point
 * within 1 of `near`, or one whose units hold a stone within 1, plus every
 * point sharing a unit chain with one read, since points with the same weak
 * stones compete for one fact (see the closure below).
 * @param {Float32Array} [ownership]
 * @param {Set<string>} [only]
 * @param {Uint8Array} [zone] nearZone of `near`
 * @returns {Fact[]}
 */
function cutThreats(pos, p, sh, color, ownership, only, zone) {
  if (only && !only.has('cut')) return [];
  const attacker = /** @type {1|2} */ (3 - color);
  const chains = memo(sh, `facts:chains:${color}`, () => chainsOf(pos, color));
  const { owner, byLib } = memo(sh, `facts:links:${color}`, () => links(pos, chains));
  const near = new Set();
  chains.forEach((c) => {
    if (c.liberties.length <= WEAK_LIBS + 1) c.liberties.forEach((l) => near.add(l));
  });
  let cands = [];
  for (const q of [...near].sort((a, b) => a - b)) {
    const around = [...new Set(neighbours(pos, q).map((n) => owner[n]).filter((i) => i >= 0))];
    if (around.length < 2) continue;
    const units = [];
    for (const i of around) {
      if (chains[i].liberties.length > WEAK_LIBS + 1 || units.some((u) => u.has(i))) continue;
      const u = unitOf(chains, byLib, i, q);
      if (u && around.some((k) => !u.has(k))) units.push(u);
    }
    if (!units.length) continue;
    const big = (u) => [...u].reduce((a, i) => a + chains[i].stones.length, 0) >= LONE_MIN;
    if (units.length < 2 && !big(units[0])) continue;
    cands.push({ q, units });
  }
  if (zone) {
    // Note: A fact's weak stones lie in its point's units, so the closure over shared unit chains holds every competitor of a kept fact.
    const hot = new Set();
    chains.forEach((c, i) => { if (c.stones.some((x) => zone[x] <= 1)) hot.add(i); });
    const take = new Set();
    for (let grew = true; grew;) {
      grew = false;
      for (const c of cands) {
        if (take.has(c) || !(zone[c.q] <= 1 || c.units.some((u) => [...u].some((i) => hot.has(i))))) continue;
        take.add(c);
        c.units.forEach((u) => u.forEach((i) => hot.add(i)));
        grew = true;
      }
    }
    cands = cands.filter((c) => take.has(c));
  }
  const best = new Map();
  for (const { q, units } of cands) {
    const ctx = makeCtx(p, q, attacker);
    if (!DETECTORS.cut(ctx, {}).length) continue;
    const weak = [];
    for (const u of units) {
      const now = chainsTouching(ctx.after, [...u].map((i) => chains[i].stones[0]), color);
      const libs = new Set(now.flatMap((c) => c.liberties));
      if (libs.size <= WEAK_LIBS && !alive(ctx.after, now, libs, color, ownership)) {
        weak.push({ now, libs: libs.size, stones: now.reduce((a, c) => a + c.stones.length, 0) });
      }
    }
    const cut = chainAt(ctx.after, q).liberties.length;
    const halves = weak.length >= 2 && cut > Math.min(...weak.map((w) => w.libs));
    const named = halves ? weak : weak.filter((w) => w.stones >= LONE_MIN && w.libs < cut);
    if (!named.length) continue;
    const stones = named.flatMap((w) => w.now).flatMap((c) => c.stones);
    const weakest = named.reduce((a, w) => (w.libs < a.libs || (w.libs === a.libs && w.stones < a.stones) ? w : a));
    const k = [...stones].sort((a, b) => a - b).join(',');
    const prev = best.get(k);
    if (prev && prev.cut >= cut) continue;
    best.set(k, { cut, fact: { concept: 'cut', color: attacker, points: stones, key: q, severity: weakest.stones, moves: [q] } });
  }
  return [...best.values()].map((b) => b.fact);
}

/**
 * Chain index per stone and chain indexes per liberty, for `cutThreats`.
 * @param {Position} pos
 * @param {{stones: number[], liberties: number[]}[]} chains
 * @returns {{owner: Int32Array, byLib: Map<number, number[]>}}
 */
function links(pos, chains) {
  const owner = new Int32Array(pos.board.length).fill(-1);
  const byLib = new Map();
  chains.forEach((c, i) => {
    for (const s of c.stones) owner[s] = i;
    for (const l of c.liberties) {
      const list = byLib.get(l);
      if (list) list.push(i);
      else byLib.set(l, [i]);
    }
  });
  return { owner, byLib };
}

/**
 * The unit of chain `i` with `q` filled: chain indexes linked through shared
 * liberties other than `q`. Null as soon as the unit has more than WEAK_LIBS
 * liberties besides `q`.
 * @param {{liberties: number[]}[]} chains
 * @param {Map<number, number[]>} byLib
 * @param {number} i
 * @param {number} q
 * @returns {Set<number>|null}
 */
function unitOf(chains, byLib, i, q) {
  const unit = new Set([i]);
  const libs = new Set();
  const queue = [i];
  for (let k = 0; k < queue.length; k++) {
    for (const l of chains[queue[k]].liberties) {
      if (l === q || libs.has(l)) continue;
      libs.add(l);
      if (libs.size > WEAK_LIBS) return null;
      for (const j of byLib.get(l)) if (!unit.has(j)) { unit.add(j); queue.push(j); }
    }
  }
  return unit;
}

/**
 * True when groupStatus calls the unit 'alive'. It is read only when every
 * liberty has no neighbour but the unit's stones and the edge (both could be
 * eyes), or when ownership gives the unit at least 0.9 for `color`.
 * @param {Position} pos the position after the cut
 * @param {{stones: number[]}[]} unit
 * @param {Set<number>} libs
 * @param {1|2} color
 * @param {Float32Array} [ownership]
 */
function alive(pos, unit, libs, color, ownership) {
  const stones = unit.flatMap((c) => c.stones);
  const mine = new Set(stones);
  const eyes = [...libs].every((l) => neighbours(pos, l).every((n) => mine.has(n)));
  if (!eyes && !(ownership && meanFor(ownership, stones, color) >= 0.9)) return false;
  return unit.some((c) => groupStatus(pos, c.stones[0], ownership) === 'alive');
}

/**
 * The group of chain `c` is down to one eye or unsettled: groupStatus 'dead'
 * or 'unsettled', one real eye space and no unsure one, and that space a
 * closed eye of known shape (eyeShape, at most MAX_EYE_SPACE points) that is
 * not alive on its own.
 * @param {Position} pos
 * @param {{stones: number[], liberties: number[]}} c
 * @param {1|2} color
 * @param {Float32Array} [ownership]
 * @returns {{status: 'dead'|'unsettled', eye: number[], key: number, stones: number[]}|null}
 */
function downToOneEye(pos, c, color, ownership) {
  const s = c.stones[0];
  const status = groupStatus(pos, s, ownership);
  if (status !== 'dead' && status !== 'unsettled') return null;
  const e = eyesOf(pos, s);
  if (e.unsure.length || e.real.length !== 1) return null;
  const eye = e.real[0];
  const shape = eye.length <= MAX_EYE_SPACE ? eyeShape(eye, pos.size) : null;
  if (!shape || shape.status === 'alive') return null;
  const stones = [...new Set([...c.stones, ...chainsTouching(pos, [...eye, ...e.false.flat()], color).flatMap((g) => g.stones)])];
  if (status === 'unsettled') return shape.vital >= 0 ? { status, eye, key: shape.vital, stones } : null;
  const inEye = new Set(eye);
  const outside = c.liberties.find((l) => !inEye.has(l));
  const degree = (q) => neighbours(pos, q).filter((n) => inEye.has(n)).length;
  const inside = [...eye].sort((a, b) => degree(b) - degree(a) || a - b)[0];
  return { status, eye, key: outside ?? inside, stones };
}
