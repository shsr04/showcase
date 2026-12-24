/**
 * Pure helpers for the tutor audit: summary, flags, offline re-pick at another
 * threshold, seeded spot checks, ASCII boards and template coverage.
 * No game play and no file access here; the CLI is goban-tutor-audit.mjs.
 *
 * A record is one game: `{key, size, rank, rating, human, seed, threshold, wr0,
 * moves, plies}`, each ply `{n, color, move, wr, candidates, pick, judgeMs, named}`.
 * `wr` is Black's win rate after the move (null without analysis), `wr0` the one
 * before the first move, `named` the facts `{concept, points}` a detector or the
 * threat reader reported on that move (`threat: true` for the reader's entries;
 * a bare concept id is accepted too), and
 * each candidate carries `tactical` (board points from tactics alone) on top of
 * the judge's Candidate fields.
 */
import { coord } from '../public/goban/js/rules.js';
import { conceptById } from '../public/goban/js/knowledge/concepts.js';
import { p } from '../public/goban/js/knowledge/proficiency.js';
import { THREAT_KINDS } from '../public/goban/js/knowledge/facts.js';
import { WEIGHTS, significance, pick, polarity, isTactical } from '../public/goban/js/tutor/significance.js';

/** Win-rate swing under which a move counts as routine. */
export const ROUTINE_SWING = 0.03;
/** Proficiency from which a concept counts as outgrown. */
export const OUTGROWN_P = 0.95;
/** More comments than this within BURST_PLIES consecutive plies is a burst. */
export const BURST_MAX = 2;
export const BURST_PLIES = 4;
/** A comment touching the stones of a comment this many plies back or less tells the same story. */
export const STORY_PLIES = 6;
/** The plan's target maximum of comments per game, per size, at 30k, 20k, 12k and 5k (Task 9). */
export const TARGET_MAX = Object.freeze({
  9: [[-900, 8], [100, 6], [900, 4], [1600, 3]],
  13: [[-900, 10], [100, 8], [900, 5], [1600, 4]],
  19: [[-900, 15], [100, 12], [900, 8], [1600, 5]],
});

/**
 * Comments per game above which a game is flagged: the target maximum for the
 * size, interpolated linearly by rating between the target ranks, rounded.
 * @param {number} size
 * @param {number} rating
 * @returns {number}
 */
export function manyLimit(size, rating) {
  const t = TARGET_MAX[size] ?? TARGET_MAX[19];
  if (rating <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    const [r1, m1] = t[i];
    const [r0, m0] = t[i - 1];
    if (rating <= r1) return Math.round(m0 + ((m1 - m0) * (rating - r0)) / (r1 - r0));
  }
  return t[t.length - 1][1];
}
/**
 * Concepts a CPU-move comment may not name: they are threats, which stay silent (spec 7.5).
 * `two-eyes` is left out: as a CPU fact it means the CPU's group lives, which has happened.
 */
export const WARN_CONCEPTS = Object.freeze([...THREAT_KINDS.filter((k) => k !== 'two-eyes'), 'cut']);

/** Label of a comment without a concept (a plain frame). */
const FRAME = '(frame)';

/**
 * Picks of one game at `threshold`, recomputed from the stored candidates with
 * repeat damping counted again in move order. Tracker state (shown threats,
 * killed groups) and whole-board facts the judge dropped before scoring are not
 * replayed, so a lower threshold can only add what was stored.
 * @param {object} record
 * @param {number} threshold
 * @returns {(object|null)[]} one entry per ply
 */
export function repick(record, threshold) {
  const repeats = new Map();
  return record.plies.map((ply) => {
    const scored = ply.candidates.map((c) => ({
      ...c,
      sig: significance({
        impact: c.impact, surprise: c.surprise, event: c.source === 'event',
        repeats: c.conceptId ? repeats.get(c.conceptId) ?? 0 : 0,
      }),
    }));
    const best = pick(scored, { threshold });
    if (best?.conceptId) repeats.set(best.conceptId, (repeats.get(best.conceptId) ?? 0) + 1);
    return best;
  });
}

/** The records with picks recomputed when `threshold` differs from the recorded one. */
function withPicks(records, threshold) {
  return records.map((r) => {
    if (threshold === undefined || threshold === null || threshold === r.threshold) return r;
    const picks = repick(r, threshold);
    return { ...r, plies: r.plies.map((ply, i) => ({ ...ply, pick: picks[i] })) };
  });
}

const bump = (o, k) => { o[k] = (o[k] ?? 0) + 1; };

function percentile(values, q) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
}

/**
 * @param {object[]} records
 * @param {{threshold?: number}} [opts] a threshold other than the recorded one re-picks offline
 * @returns {{perGame: object[], perConcept: Record<string, number>, perTone: Record<string, number>,
 *   perSource: Record<string, number>, flags: object[], timing: {n: number, mean: number, p95: number, max: number}}}
 */
export function summarise(records, { threshold } = {}) {
  const recs = withPicks(records, threshold);
  const perConcept = {};
  const perTone = {};
  const perSource = {};
  const perGame = [];
  const ms = [];
  for (const r of recs) {
    let comments = 0;
    let chances = 0;
    for (const ply of r.plies) {
      if (typeof ply.judgeMs === 'number') ms.push(ply.judgeMs);
      if (!ply.pick) continue;
      comments++;
      if (ply.pick.source === 'chance') chances++;
      bump(perConcept, ply.pick.conceptId ?? FRAME);
      bump(perTone, ply.pick.tone);
      bump(perSource, ply.pick.source);
    }
    perGame.push({ key: r.key, size: r.size, rank: r.rank, human: r.human, plies: r.plies.length, comments, chances });
  }
  const mean = ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : 0;
  return {
    perGame, perConcept, perTone, perSource, flags: flags(recs),
    timing: { n: ms.length, mean, p95: percentile(ms, 0.95), max: ms.length ? Math.max(...ms) : 0 },
  };
}

/** True when a `named` entry reports `conceptId` on one of `points`. */
const namedHere = (entry, conceptId, points) => (typeof entry === 'string'
  ? entry === conceptId
  : entry.concept === conceptId && entry.points.some((q) => points.includes(q)));

/**
 * Comments that look wrong:
 * `routine` (no tactical points among the candidates, and a win-rate swing under
 * 0.03 or one the next ply takes back by half or more),
 * `outgrown` (concept at p >= 0.95 with impact under `WEIGHTS.large`),
 * `burst` (a third comment within four consecutive plies),
 * `unnamed` (no fact of the move reports the concept on the comment's points),
 * `story` (the comment touches the points of a comment at most `STORY_PLIES` back),
 * `overlap` (a comment on the ply right after another: the first bubble barely shows),
 * `many` (the comment past `manyLimit(size, rating)` in its game),
 * `warn` (a CPU-move event naming a threat, or a `killed`/`oneEye` frame on stones a
 * threat already stood on: both tell of a threat, not of what happened, spec 7.5).
 * @param {object[]} records
 * @returns {{flag: string, key: string, n: number, conceptId: string|null}[]}
 */
export function flags(records) {
  const out = [];
  for (const r of records) {
    const shown = [];
    const plies = r.plies;
    for (let i = 0; i < plies.length; i++) {
      const ply = plies[i];
      const c = ply.pick;
      if (!c) continue;
      const add = (flag) => out.push({ flag, key: r.key, n: ply.n, conceptId: c.conceptId ?? null });
      const prevWr = i > 0 ? plies[i - 1].wr : r.wr0;
      const nextWr = plies[i + 1]?.wr;
      const known = (x) => x !== null && x !== undefined;
      if (known(ply.wr) && known(prevWr) && !ply.candidates.some((x) => x.tactical > 0)) {
        const byScore = Number.isFinite(c.parts?.pts);
        const swing = byScore ? c.parts.pts : ply.wr - prevWr;
        const back = byScore ? ply.score - (plies[i+1]?.score ?? ply.score) : known(nextWr) ? nextWr - ply.wr : 0;
        const reversed = Math.sign(back) === -Math.sign(swing) && Math.abs(back) >= Math.abs(swing) / 2;
        if (Math.abs(swing) < (byScore ? WEIGHTS.praisePoints[r.size] : ROUTINE_SWING) || reversed) add('routine');
      }
      const concept = c.conceptId ? conceptById(c.conceptId) : null;
      if (concept && p(concept, r.rating) >= OUTGROWN_P && c.impact < WEIGHTS.large) add('outgrown');
      if (shown.some((s) => s.ply.n > ply.n - STORY_PLIES && s.ply.pick.points.some((q) => c.points.includes(q)))) add('story');
      if (shown.length && shown[shown.length - 1].ply.n === ply.n - 1) add('overlap');
      shown.push({ ply });
      if (shown.filter((s) => s.ply.n > ply.n - BURST_PLIES).length > BURST_MAX) add('burst');
      if (c.conceptId && !(ply.named ?? []).some((e) => namedHere(e, c.conceptId, c.points))) add('unnamed');
      if (shown.length === manyLimit(r.size, r.rating) + 1) add('many');
      const onThreat = (c.kind === 'killed' || c.kind === 'oneEye')
        && (ply.named ?? []).some((e) => e.threat && e.points.some((q) => c.points.includes(q)));
      if (ply.color !== r.human && c.tone === 'event' && (WARN_CONCEPTS.includes(c.conceptId) || onThreat)) add('warn');
    }
  }
  return out;
}

/** mulberry32: small seeded generator returning floats in [0, 1). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `n` shown comments drawn at random with a seed; the same seed and records give the same picks.
 * @param {object[]} records
 * @param {number} n
 * @param {number} seed
 * @returns {{record: object, ply: object}[]}
 */
export function spotPicks(records, n, seed) {
  const all = [];
  for (const record of [...records].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    for (const ply of record.plies) if (ply.pick) all.push({ record, ply });
  }
  const next = rng(seed);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, n);
}

/**
 * ASCII board: `X` Black, `O` White, `.` empty; marked points in brackets;
 * column letters above and below, row numbers on both sides.
 * @param {number} size
 * @param {ArrayLike<number>} board
 * @param {number[]} [marks]
 * @returns {string}
 */
export function printPosition(size, board, marks = []) {
  const marked = new Set(marks);
  const letters = Array.from({ length: size }, (_, x) => coord(x, size).replace(/\d+$/, ''));
  const head = `   ${letters.map((l) => ` ${l} `).join('')}`;
  const lines = [head];
  for (let y = 0; y < size; y++) {
    const label = String(size - y).padStart(2);
    let row = '';
    for (let x = 0; x < size; x++) {
      const q = y * size + x;
      const ch = board[q] === 1 ? 'X' : board[q] === 2 ? 'O' : '.';
      row += marked.has(q) ? `[${ch}]` : ` ${ch} `;
    }
    lines.push(`${label} ${row} ${label}`);
  }
  lines.push(head);
  return lines.join('\n');
}

/** Words that tie a text to one side's stones. */
const SIDE_WORDS = /\b(your|yours|you|their|opponent|white|black)\b/i;

/**
 * Text coverage of detected concepts, for the catalogue owner.
 * `missing`: a text the concept's polarity needs (`praise` for good, `miss` for
 * bad, `event` for good tactical concepts). `noMiss`: good concepts without
 * `miss`, so a good fact handed to the opponent stays silent. `noCpuEvent`: good
 * non-tactical concepts without `event`, whose CPU facts the judge drops.
 * `sided`: `miss` and `event` texts of good concepts that name a side; the judge
 * voices `event` for the CPU's stones and `miss` for a fact handed to the
 * opponent, where "your" may point at the wrong stones. A bad concept's `miss`
 * only describes the player's own move, so it is not checked.
 * @param {readonly object[]} concepts the detected concepts
 */
export function templateGaps(concepts) {
  const missing = [];
  const noMiss = [];
  const noCpuEvent = [];
  const sided = [];
  for (const c of concepts) {
    const text = c.text ?? {};
    const pol = polarity(c);
    const need = pol === 'good' ? ['praise', ...(isTactical(c) ? ['event'] : [])] : ['miss'];
    const lack = need.filter((k) => !text[k]);
    if (lack.length) missing.push({ id: c.id, category: c.category, polarity: pol, missing: lack });
    if (pol !== 'good') continue;
    if (!text.miss) noMiss.push({ id: c.id, category: c.category });
    if (!isTactical(c) && !text.event) noCpuEvent.push({ id: c.id, category: c.category });
    for (const key of ['miss', 'event']) {
      if (text[key] && SIDE_WORDS.test(text[key])) sided.push({ id: c.id, category: c.category, key, text: text[key] });
    }
  }
  return { missing, noMiss, noCpuEvent, sided };
}

const table = (head, rows) => [
  `| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`),
].join('\n');

const sortedCounts = (o) => Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));

/**
 * The summary as Markdown.
 * @param {ReturnType<typeof summarise>} s
 * @param {{run: string, threshold: number, games: number}} meta
 * @returns {string}
 */
export function summaryMarkdown(s, meta) {
  const byGroup = new Map();
  for (const g of s.perGame) {
    const k = `${g.size}|${g.rank}`;
    const e = byGroup.get(k) ?? { size: g.size, rank: g.rank, games: 0, comments: 0, chances: 0, plies: 0, min: Infinity, max: 0 };
    e.games++;
    e.comments += g.comments;
    e.chances += g.chances ?? 0;
    e.plies += g.plies;
    e.min = Math.min(e.min, g.comments);
    e.max = Math.max(e.max, g.comments);
    byGroup.set(k, e);
  }
  const groups = [...byGroup.values()].sort((a, b) => a.size - b.size || a.rank.localeCompare(b.rank));
  const flagCounts = {};
  for (const f of s.flags) bump(flagCounts, f.flag);
  return [
    `# ${meta.run}`, '',
    `${meta.games} games, threshold ${meta.threshold}.`, '',
    'Counts are an upper bound: a comment the browser drops because the player moved first (`state.accept`) is counted here.', '',
    '## Comments per game', '',
    table(['size', 'rank', 'games', 'comments/game', 'min', 'max', 'chance comments', 'plies/game'], groups.map((g) => [
      g.size, g.rank, g.games, (g.comments / g.games).toFixed(2), g.min, g.max, g.chances, (g.plies / g.games).toFixed(0)])),
    '', '## Per concept', '', table(['concept', 'comments'], sortedCounts(s.perConcept)),
    '', '## Per tone', '', table(['tone', 'comments'], sortedCounts(s.perTone)),
    '', '## Per source', '', table(['source', 'comments'], sortedCounts(s.perSource)),
    '', '## Flags', '', table(['flag', 'count'], sortedCounts(flagCounts)), '',
    ...s.flags.map((f) => `- ${f.flag}: ${f.key} move ${f.n}${f.conceptId ? ` (${f.conceptId})` : ''}`),
    '', '## Judge time (ms per move)', '',
    table(['moves', 'mean', 'p95', 'max'], [[s.timing.n, s.timing.mean.toFixed(1), s.timing.p95.toFixed(1), s.timing.max.toFixed(1)]]),
    '',
  ].join('\n');
}
