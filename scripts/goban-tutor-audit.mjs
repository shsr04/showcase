/**
 * Self-play audit of the tutor judge: CPU games where one side is "the player"
 * at a rank, the judge evaluating every move with the real facts and analyses.
 * Usage: node scripts/goban-tutor-audit.mjs [--run name] [--sizes 9,13,19] [--ranks 30k,20k,12k,5k]
 *   [--games 9:12,13:6,19:3] [--workers N] [--seed 1] [--threshold x]
 *   [--matrix 19:20k:1,9:30k:4] [--playouts move:analysis] [--summary-only] [--spot N] [--spot-seed S] [--gaps]
 * `--matrix` replaces sizes, ranks and games with explicit size:rank:games cells, played in that order.
 * Output: tmp/goban-tutor-audit/<run>/games.jsonl, summary.md, summary.json, spot-<S>.md;
 * a re-pick at another threshold writes summary-t<x>.md and summary-t<x>.json instead.
 * Searches run on fixed playout budgets, never on wall time, so a seed replays a run.
 * A stopped run resumes: finished games are kept, the rest are played.
 * The same file is the worker thread that plays one game per job.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { Game, PASS, BLACK, WHITE, coord } from '../public/goban/js/rules.js';
import { ratingOfRank } from '../public/goban/js/rank.js';
import { LEVELS, chooseMove, analyse } from '../public/goban/js/ai.js';
import { fromGame } from '../public/goban/js/knowledge/position.js';
import { conceptById } from '../public/goban/js/knowledge/concepts.js';
import { factsForMove, threatsAgainst, conceptsFor } from '../public/goban/js/knowledge/facts.js';
import { createJudge } from '../public/goban/js/tutor/judge.js';
import { WEIGHTS, TRUST_CUTOFF, isTactical, isWholeBoard, swings, tacticalPoints } from '../public/goban/js/tutor/significance.js';
import { affectedPoints } from '../public/goban/js/tutor/groups.js';
import { renderComment } from '../public/goban/js/tutor/text.js';
import { summarise, summaryMarkdown, spotPicks, printPosition, templateGaps } from './goban-tutor-audit-lib.mjs';

/** A 32-bit hash of a string (FNV-1a), for seeds. */
function hash32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * Reads finished games; a broken line (killed mid-write) is skipped.
 * @param {string} out games.jsonl path
 * @returns {Map<string, object>} key to record
 */
function readDone(out) {
  const done = new Map();
  if (!fs.existsSync(out)) return done;
  for (const line of fs.readFileSync(out, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec && typeof rec.key === 'string') done.set(rec.key, rec);
    } catch {
      // Note: a half-written last line is dropped; its game is played again.
    }
  }
  return done;
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** Default playout budgets: a CPU move takes its level's own, capped here; an analysis takes `analysis`. */
export const PLAYOUTS = Object.freeze({ moveCap: 3000, analysis: 1500 });
/** Attention: a time cap the searches never reach, so only the playout budget stops them. */
const NO_TIME_CAP = 1e9;
const ANALYSIS_SEED = 99;
const REANALYSIS_SEED = 199;

/** The CPU level whose nominal rating is nearest `rating` (30k: 1, 20k: 3, 12k and 5k: 5). */
export function levelFor(rating) {
  return LEVELS.reduce((best, l) => (Math.abs(l.rating - rating) < Math.abs(best.rating - rating) ? l : best));
}

/**
 * One job per game; the player is Black in odd games and White in even ones.
 * @param {{sizes: number[], ranks: string[], games: Record<number, number>, seed: number}} o
 */
export function buildJobs({ sizes, ranks, games, seed, matrix = null }) {
  const jobs = [];
  const cells = matrix ?? sizes.flatMap((size) => ranks.map((rank) => [size, rank, games[size] ?? 0]));
  for (const [size, rank, count] of cells) {
    for (let g = 1; g <= count; g++) {
      const key = `${size}:${rank}:${g}`;
      jobs.push({ key, size, rank, gameNo: g, human: g % 2 ? BLACK : WHITE, seed: hash32(`${seed}|${key}`) });
    }
  }
  return jobs;
}

/** The fact behind a candidate: same concept, sharing a point, else the first of that concept. */
const factOf = (c, facts) => {
  const same = facts.filter((f) => f.concept === c.conceptId);
  return same.find((f) => f.points.some((q) => c.points.includes(q))) ?? same[0] ?? null;
};

/** The CPU's `gameSeed` for a job: drawn from the job's seed, which comes from the game's key. */
export const gameSeedFor = (job) => hash32(`game|${job.seed}`);

/** Board points a candidate puts at stake from tactics alone. */
function tacticalOf(c, facts) {
  if (c.source === 'event') return 2 * c.points.length;
  const concept = c.conceptId ? conceptById(c.conceptId) : null;
  if (!concept) return 0;
  const f = factOf(c, facts);
  return f ? tacticalPoints(f, concept) : (isTactical(concept) ? 2 * c.points.length : 0);
}

/**
 * How the judge used the move's win-rate swing for a candidate: `net` (whole-board
 * fact, the swing less the noise of recent plies), `full` (tactical, trusted player)
 * or `none` (local shape fact, or a player above the trust cut-off).
 */
function wrUsed(c, trusted) {
  const concept = c.conceptId ? conceptById(c.conceptId) : null;
  if (concept && isWholeBoard(concept)) return 'net';
  if (c.source === 'event' || (concept && isTactical(concept))) return trusted ? 'full' : 'none';
  return concept ? 'none' : (trusted ? 'full' : 'none');
}

/** Stones on `before` that are empty on `after`, other than the move. */
const capturedStones = (before, after, move) => [...before.board.keys()].filter((q) => before.board[q] && !after.board[q] && q !== move);

const now = () => performance.now();

/**
 * Plays one audit game and returns its record.
 * @param {{key: string, size: number, rank: string, gameNo: number, human: 1|2, seed: number}} job
 */
export async function playAuditGame(job) {
  const t0 = now();
  const { size, human } = job;
  const rating = ratingOfRank(job.rank);
  const trusted = rating <= TRUST_CUTOFF;
  const level = levelFor(rating);
  const game = new Game(size);
  const budget = {
    move: job.playouts?.move ?? Math.min(level.playouts, PLAYOUTS.moveCap),
    analysis: job.playouts?.analysis ?? PLAYOUTS.analysis,
  };
  const mover = { ...level, playouts: budget.move };
  const look = (seed) => analyse(game, { seed, playouts: budget.analysis, timeMs: NO_TIME_CAP });
  const judge = createJudge({ rating: () => rating });
  const analyses = new Map([[0, look(ANALYSIS_SEED)]]);
  const record = {
    key: job.key, size, rank: job.rank, rating, human, seed: job.seed, gameSeed: gameSeedFor(job), level: level.id, playouts: budget,
    threshold: WEIGHTS.threshold, wr0: analyses.get(0).winrate, moves: [], plies: [], by: 'end',
  };
  const cap = job.maxPlies ?? 3 * size * size;
  while (!game.over) {
    if (record.moves.length >= cap) { record.by = 'cap'; break; }
    const color = game.toPlay;
    const res = chooseMove(game, mover, {
      seed: hash32(`${job.seed}|${record.moves.length}`), gameSeed: record.gameSeed,
    });
    if (res.move === 'resign') { record.by = 'resign'; record.resigned = color; break; }
    const before = fromGame(game);
    if (!game.play(res.move).ok) throw new Error(`${job.key}: illegal CPU move ${res.move}`);
    record.moves.push(res.move);
    const n = game.moves.length;
    const a = look(ANALYSIS_SEED);
    analyses.set(n, a);
    analyses.delete(n - 7);
    // Note: `missed` belongs to the CPU side only, and plan 2 may not report it yet.
    if (color !== human && res.missed) judge.noteMissed(n, res.missed, {reasons: res.reasons, line: res.line});
    let reMs = 0;
    const ctx = {
      game, moveNo: n, color, human,
      analysis: async (m) => analyses.get(m) ?? null,
      reanalyse: async () => {
        const t = now();
        const again = look(REANALYSIS_SEED);
        reMs += now() - t;
        return again;
      },
    };
    const t = now();
    const { candidates, pick } = await judge.evaluate(ctx, { commit: true });
    // Attention: the browser runs the re-analysis in a worker, so its time is not judge time.
    const judgeMs = now() - t - reMs;
    const after = fromGame(game);
    const facts = res.move === PASS ? [] : factsForMove(before, res.move, color, { ownership: a.ownership });
    const named = res.move === PASS ? [] : [
      ...facts.map((f) => ({ concept: f.concept, points: f.points.slice(), threat: false })),
      ...[BLACK, WHITE].flatMap((side) => [...threatsAgainst(before, side), ...threatsAgainst(after, side)])
        .map((f) => ({ concept: f.concept, points: f.points.slice(), threat: true })),
    ];
    const captured = res.move === PASS ? [] : capturedStones(before, after, res.move);
    const a1 = analyses.get(n - 1) ?? null;
    const stored = candidates.map((c) => {
      const tactical = tacticalOf(c, facts);
      // Note: the judge measures events on their stones and facts on their affected points.
      const pts = c.source === 'event' ? c.points : affectedPoints(after, c, captured);
      const sw = swings({ before: a1, after: a, mover: color, points: pts });
      return { ...c, points: c.points.slice(), tactical, parts: { tactical, wr: sw.wr, own: sw.own, wrUsed: wrUsed(c, trusted) } };
    });
    record.plies.push({
      n, color, move: res.move, wr: a.winrate, candidates: stored, playouts: { move: res.playouts ?? 0, analysis: a.playouts },
      pick: pick ? stored[candidates.indexOf(pick)] : null, judgeMs, reanalysed: reMs > 0, named,
      ...(color !== human ? { missed: res.missed ?? null } : {}),
    });
  }
  record.chanceComments = record.plies.filter((p) => p.pick?.source === 'chance').length;
  record.wallMs = now() - t0;
  return record;
}

/** Cuts a half-written last line so the next append starts on a fresh line. */
function trimBrokenTail(out) {
  if (!fs.existsSync(out)) return;
  const buf = fs.readFileSync(out);
  if (!buf.length || buf[buf.length - 1] === 0x0a) return;
  fs.truncateSync(out, buf.lastIndexOf(0x0a) + 1);
}

/**
 * Plays `jobs` on worker threads (this file) and appends each record to `out` as one line.
 * @param {object[]} jobs
 * @param {{workers: number, out: string, onRecord?: (rec: object, left: number) => void, signal?: AbortSignal}} o
 */
function runPool(jobs, { workers, out, onRecord, signal }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  trimBrokenTail(out);
  const queue = [...jobs];
  let left = jobs.length;
  if (!left) return Promise.resolve();
  const pool = [];
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      Promise.all(pool.map((w) => w.terminate())).then(() => (err ? reject(err) : resolve()));
    };
    const feed = (w) => {
      const next = signal?.aborted ? undefined : queue.shift();
      if (next) w.postMessage(next);
    };
    signal?.addEventListener('abort', () => finish());
    const n = Math.max(1, Math.min(workers, jobs.length));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL(import.meta.url));
      pool.push(w);
      w.on('message', (msg) => {
        if (settled) return;
        if (msg.error) return finish(new Error(`job ${msg.key} failed: ${msg.error}`));
        fs.appendFileSync(out, `${JSON.stringify(msg.record)}\n`);
        left--;
        onRecord?.(msg.record, left);
        if (left === 0) finish();
        else feed(w);
      });
      w.on('error', finish);
      w.on('exit', (code) => {
        if (!settled) finish(new Error(`worker exited with code ${code}; in-flight games are replayed on resume`));
      });
      feed(w);
    }
  });
}

/** Text of the spot checks: boards before and after, the rendered comment and its numbers. */
export function spotText(spots) {
  const out = [];
  for (const { record, ply } of spots) {
    const g = new Game(record.size);
    for (const m of record.moves.slice(0, ply.n - 1)) g.play(m);
    const before = g.board.slice();
    const prevWr = ply.n > 1 ? record.plies[ply.n - 2]?.wr : record.wr0;
    g.play(ply.move);
    const c = ply.pick;
    const text = renderComment(c.template, { key: c.key, points: c.points, size: record.size, board: g.board }).plain;
    const marks = [...c.points, ...(c.key >= 0 ? [c.key] : [])];
    const where = ply.move === PASS ? 'pass' : coord(ply.move, record.size);
    out.push(
      `## ${record.key} move ${ply.n} ${ply.color === BLACK ? 'B' : 'W'} ${where} (player ${record.human === BLACK ? 'Black' : 'White'} at ${record.rank})`,
      '', `> ${text}`, '',
      `tone ${c.tone}, concept ${c.conceptId ?? '(frame)'}, source ${c.source}, impact ${c.impact.toFixed(3)}, `
        + `surprise ${c.surprise.toFixed(3)}, significance ${c.sig.toFixed(3)}, Black win rate ${prevWr?.toFixed(3) ?? '?'} -> ${ply.wr?.toFixed(3) ?? '?'}`,
      '', 'Before:', '```', printPosition(record.size, before, marks), '```',
      'After:', '```', printPosition(record.size, g.board, marks), '```', '',
    );
  }
  return out.join('\n');
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--summary-only' || a === '--gaps') o[a.slice(2)] = true;
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i];
    else throw new Error(`unexpected argument ${a}`);
  }
  return o;
}

function printGaps() {
  const detected = new Set(conceptsFor(19).map((c) => c.id));
  const gaps = templateGaps(conceptsFor(19));
  console.log(`template gaps, ${detected.size} detected concepts:`);
  for (const g of gaps.missing) console.log(`  missing ${g.missing.join('+')}: ${g.id} (${g.category}, ${g.polarity})`);
  for (const g of gaps.noMiss) console.log(`  no miss text, a good fact handed to the opponent stays silent: ${g.id} (${g.category})`);
  for (const g of gaps.noCpuEvent) console.log(`  no event text, a CPU fact of it stays silent: ${g.id} (${g.category})`);
  for (const g of gaps.sided) console.log(`  ${g.key} text names a side, it may describe the wrong stones: ${g.id}: ${g.text}`);
}

async function main() {
  if (process.argv.includes('--help')) return console.log('node scripts/goban-tutor-audit.mjs [--engine facts] [--nodes N] [--sizes 9,13,19] [--ranks 30k,20k,12k,5k] [--games 9:12,13:6,19:3] [--workers N] [--run name]');
  const o = parseArgs(process.argv.slice(2));
  if (o.gaps) return printGaps();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');
  const run = o.run ?? `run-${stamp}`;
  const sizes = (o.sizes ?? '9,13,19').split(',').map(Number);
  const ranks = (o.ranks ?? '30k,20k,12k,5k').split(',');
  const games = { 9: 12, 13: 6, 19: 3 };
  const matrix = o.matrix ? o.matrix.split(',').map((c) => c.split(':')).map(([sz, rk, k]) => [Number(sz), rk, Number(k)]) : null;
  for (const part of (o.games ?? '').split(',').filter(Boolean)) {
    const [s, k] = part.split(':').map(Number);
    games[s] = k;
  }
  const workers = Number(o.workers ?? Math.max(1, Math.floor(os.availableParallelism() / 2)));
  const seed = Number(o.seed ?? 1);
  const threshold = o.threshold === undefined ? undefined : Number(o.threshold);
  const [movePlayouts, analysisPlayouts] = (o.playouts ?? '').split(':').map((x) => (x ? Number(x) : undefined));
  const playouts = { move: movePlayouts, analysis: analysisPlayouts };
  const dir = path.join(here, '..', 'tmp', 'goban-tutor-audit', run);
  const out = path.join(dir, 'games.jsonl');
  fs.mkdirSync(dir, { recursive: true });

  if (!o['summary-only']) {
    const done = readDone(out);
    const pending = buildJobs({ sizes, ranks, games, seed, matrix }).filter((j) => !done.has(j.key)).map((j) => ({ ...j, playouts, engine: o.engine, nodes: o.nodes ? Number(o.nodes) : undefined }));
    console.log(`run ${run}: ${done.size} done, ${pending.length} to play, ${Math.max(1, Math.min(workers, pending.length))} workers`);
    const ctl = new AbortController();
    process.on('SIGINT', () => {
      if (ctl.signal.aborted) process.exit(130);
      console.log('\nstopping, saving what is finished (Ctrl-C again to exit now)');
      ctl.abort();
    });
    await runPool(pending, {
      workers, out, signal: ctl.signal,
      onRecord: (r, left) => console.log(`${r.key} ${r.plies.length} plies, `
        + `${r.plies.filter((p) => p.pick).length} comments, ${(r.wallMs / 1000).toFixed(1)}s, ${left} left`),
    });
    if (ctl.signal.aborted) return;
  }

  const records = [...readDone(out).values()];
  const summary = summarise(records, { threshold });
  const budgets = [...new Set(records.map((r) => JSON.stringify(r.playouts)))].join(', ');
  const md = `${summaryMarkdown(summary, { run, threshold: threshold ?? WEIGHTS.threshold, games: records.length })}\n`
    + (records.length && records.every(r => r.engine === 'facts')
      ? `Fact engine. Analysis nodes per position by size: ${JSON.stringify(Object.fromEntries(records.map(r => [r.size,r.nodes])))}.\n`
      : `Playout budgets ${budgets}. CPU moves use fixed budgets (level 5 capped at ${PLAYOUTS.moveCap}), `
    + 'so at 12k and 5k the audit CPU is weaker than the browser one, which searches 1.6-2.8 s.\n');
  // Note: a re-pick never overwrites the summary of the recorded threshold.
  const base = threshold === undefined || threshold === WEIGHTS.threshold ? 'summary' : `summary-t${threshold}`;
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(dir, `${base}.md`), md);
  console.log(md);
  if (o.spot) {
    const spotSeed = Number(o['spot-seed'] ?? 1);
    const text = spotText(spotPicks(records, Number(o.spot), spotSeed));
    fs.writeFileSync(path.join(dir, `spot-${spotSeed}.md`), text);
    console.log(text);
  }
}

if (!isMainThread) {
  parentPort.on('message', async (job) => {
    try {
      parentPort.postMessage({ key: job.key, record: await playAuditGame(job) });
    } catch (err) {
      parentPort.postMessage({ key: job.key, error: String(err?.stack ?? err) });
    }
  });
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
