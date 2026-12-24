// Catalogue checks shared by the tests and the per-category CLI.
// Usage: node scripts/goban-catalogue-check.mjs <category|all> [--time]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ratingOfRank } from '../public/goban/js/rank.js';
import { parseCoord, PASS } from '../public/goban/js/rules.js';
import { fromRows, after as play } from '../public/goban/js/knowledge/position.js';
import { makeCtx, chainsTouching } from '../public/goban/js/knowledge/detectors/util.js';
import { buildModel, updateModel } from '../public/goban/js/knowledge/model.js';

export const CATEGORIES = [
  'liberties-capture', 'connection', 'shape-good', 'shape-bad', 'eyes-life-death',
  'tesuji', 'opening-direction', 'endgame', 'rules',
];

const ROOT = new URL('..', import.meta.url);
const JSON_PATH = new URL('docs/superpowers/goban-concepts.json', ROOT);

export const loadJson = () => JSON.parse(readFileSync(JSON_PATH, 'utf8'));

export async function loadCategory(category) {
  const mod = await import(new URL(`public/goban/js/knowledge/concepts/${category}.js`, ROOT));
  return mod.default;
}

const BANNED = /\b(delve|foster|leverage|utilize|facilitate|empower|streamline|robust|cutting-edge|paradigm|game changer|tapestry|realm|beacon|multifaceted|meticulous|intricate|paramount|transformative|elevate|embark|supercharge|harness|ever-evolving|simply|literally|honestly|actually|truly|fundamentally|crucially|inherently|inevitably)\b/i;

/**
 * Checks one diagram.
 * @param {string[]} rows 'X' Black, 'O' White, '.' empty, top row first
 * @param {string[]} marks coordinates such as 'C3'
 * @returns {string[]} problems, empty when legal
 */
export function checkDiagram(rows, marks = []) {
  const out = [];
  if (!Array.isArray(rows) || rows.length === 0) return ['rows missing'];
  const size = rows.length;
  if (size < 5 || size > 19) out.push(`diagram must be 5 to 19 points wide, got ${size}`);
  rows.forEach((r, y) => {
    if (typeof r !== 'string' || r.length !== size) out.push(`diagram must be square: row ${y + 1} has length ${r?.length}, expected ${size}`);
    else if (/[^XO.]/.test(r)) out.push(`row ${y + 1} has a symbol other than X, O or .`);
  });
  if (out.length) return out;
  const seen = new Set();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ch = rows[y][x];
      if (ch === '.' || seen.has(y * size + x)) continue;
      let libs = 0;
      const stack = [[x, y]];
      seen.add(y * size + x);
      const libSeen = new Set();
      while (stack.length) {
        const [cx, cy] = stack.pop();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const c = rows[ny][nx];
          if (c === '.') { if (!libSeen.has(ny * size + nx)) { libSeen.add(ny * size + nx); libs++; } }
          else if (c === ch && !seen.has(ny * size + nx)) { seen.add(ny * size + nx); stack.push([nx, ny]); }
        }
      }
      if (libs === 0) out.push(`chain at row ${y + 1}, column ${x + 1} has no liberty`);
    }
  }
  for (const m of marks) if (parseCoord(m, size) === null) out.push(`mark ${m} is not on a ${size}x${size} board`);
  return out;
}

/** True when a coordinate such as 'D3' names a point of an n x n board (a pass does not). */
const onBoard = (coord, n) => {
  const p = parseCoord(coord, n);
  return p !== null && p >= 0;
};

const STATUS_IS = ['alive', 'dead', 'unsettled', 'ko', 'seki'];
const RACE_WINNERS = ['first', 'black', 'white', 'seki'];

/**
 * Checks the optional expected status of a dictionary diagram:
 * `{group, is, vital?}` or `{group, race: {against, winner}}`.
 * @param {object} s the status field
 * @param {string[]} rows a legal diagram
 * @returns {string[]} problems, empty when well formed
 */
export function checkStatus(s, rows) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['status must be an object'];
  const out = [];
  const n = rows.length;
  const at = (coord) => {
    const p = typeof coord === 'string' ? parseCoord(coord, n) : null;
    return p === null || p < 0 ? null : rows[Math.floor(p / n)][p % n];
  };
  for (const k of Object.keys(s)) if (!['group', 'is', 'vital', 'race'].includes(k)) out.push(`status key ${k} is not group, is, vital or race`);
  const own = at(s.group);
  if (own === null) out.push(`status group ${s.group} is not on the board`);
  else if (own === '.') out.push(`status group ${s.group} is not a stone`);
  if (('is' in s) === ('race' in s)) out.push('status needs exactly one of is and race');
  if ('is' in s && !STATUS_IS.includes(s.is)) out.push(`status is ${s.is} is not one of ${STATUS_IS.join(', ')}`);
  if ('vital' in s) {
    const v = at(s.vital);
    if (v === null) out.push(`status vital ${s.vital} is not on the board`);
    else if (v !== '.') out.push(`status vital ${s.vital} is not an empty point`);
    if (!('is' in s)) out.push('status vital needs is');
  }
  if ('race' in s) {
    const r = s.race;
    if (!r || typeof r !== 'object' || Array.isArray(r)) out.push('status race must be an object');
    else {
      for (const k of Object.keys(r)) if (!['against', 'winner'].includes(k)) out.push(`status race key ${k} is not against or winner`);
      const other = at(r.against);
      if (other === null) out.push(`status race against ${r.against} is not on the board`);
      else if (other === '.' || other === own) out.push(`status race against ${r.against} is not a stone of the other colour`);
      if (!RACE_WINNERS.includes(r.winner)) out.push(`status race winner ${r.winner} is not one of ${RACE_WINNERS.join(', ')}`);
    }
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const PLACEHOLDERS = new Set(['move', 'points']);

/**
 * Checks one catalogue entry.
 * @param {object} e entry
 * @param {{category?: string, json?: object}} [ctx] file category and JSON entry for cross-checks
 * @returns {{kind: 'diagram'|'entry', text: string}[]} problems, each starting with the id
 */
export function checkConcept(e, ctx = {}) {
  const id = e?.id ?? '(no id)';
  const out = [];
  const bad = (reason, kind = 'entry') => out.push({ kind, text: `${id}: ${reason}` });
  if (!e || typeof e.id !== 'string' || !e.id) bad('missing id');
  if (typeof e.name !== 'string' || !e.name) bad('missing name');
  if (!Array.isArray(e.aliases)) bad('aliases must be an array');
  if (ctx.category !== undefined && e.category !== ctx.category) bad(`category ${e.category} differs from file category ${ctx.category}`);
  const lo = ratingOfRank(e.proficiency?.learn);
  const hi = ratingOfRank(e.proficiency?.master);
  if (lo === null) bad(`learn rank ${e.proficiency?.learn} does not parse`);
  if (hi === null) bad(`master rank ${e.proficiency?.master} does not parse`);
  if (lo !== null && hi !== null && !(hi > lo)) bad(`master ${e.proficiency.master} is not stronger than learn ${e.proficiency.learn}`);
  if (!Array.isArray(e.sources) || e.sources.length === 0) bad('missing source');
  else if (e.sources.some((s) => !s?.book || !s?.chapter)) bad('source needs book and chapter');

  if ('hidden' in e && typeof e.hidden !== 'boolean') bad('hidden must be a boolean');
  if (e.detector !== null && !(typeof e.detector?.id === 'string' && typeof e.detector.params === 'object')) bad('detector must be null or {id, params}');
  if (e.effect !== null) {
    const f = e.effect;
    if (!f || !['bonus', 'penalty', 'forced'].includes(f.prior) || typeof f.weight !== 'number' || typeof f.playout !== 'boolean') bad('effect must be null or {prior, weight, playout}');
  }

  const t = e.text;
  if (!t || typeof t !== 'object') bad('text must be an object');
  else {
    for (const [k, v] of Object.entries(t)) {
      if (!['praise', 'miss', 'event'].includes(k)) { bad(`text key ${k} is not praise, miss or event`); continue; }
      if (typeof v !== 'string' || !v) { bad(`text ${k} is empty`); continue; }
      if (v.length > 140) bad(`text ${k} has ${v.length} characters, limit 140`);
      for (const m of v.matchAll(/\{([^}]*)\}/g)) if (!PLACEHOLDERS.has(m[1])) bad(`placeholder {${m[1]}} in text ${k}`);
      if (/[\u2014\u2013]/.test(v)) bad(`text ${k} has a dash`);
      if (BANNED.test(v)) bad(`text ${k} has a banned word (${v.match(BANNED)[0]})`);
    }
  }

  const d = e.dictionary;
  if (!d || typeof d.explanation !== 'string' || !d.explanation.trim()) bad('missing explanation');
  else {
    if (d.explanation.length > 400) bad(`explanation has ${d.explanation.length} characters, limit 400`);
    if (/[\u2014\u2013]/.test(d.explanation)) bad('explanation has a dash');
    if (BANNED.test(d.explanation)) bad(`explanation has a banned word (${d.explanation.match(BANNED)[0]})`);
  }
  if (!d || !Array.isArray(d.rows) || d.rows.length === 0) bad('missing diagram rows');
  else {
    if (!Array.isArray(d.marks)) bad('marks must be an array');
    const dm = checkDiagram(d.rows, d.marks ?? []);
    for (const m of dm) bad(m, 'diagram');
    if (d.status !== undefined && !dm.length) for (const m of checkStatus(d.status, d.rows)) bad(m, 'diagram');
  }

  if (!Array.isArray(e.examples)) bad('examples must be an array');
  else {
    e.examples.forEach((x, i) => {
      const dm = checkDiagram(x.rows, []);
      for (const m of dm) bad(`example ${i + 1}: ${m}`, 'diagram');
      if (x.color !== 1 && x.color !== 2) bad(`example ${i + 1}: color must be 1 or 2`);
      if (typeof x.expect !== 'boolean') bad(`example ${i + 1}: expect must be a boolean`);
      if (!dm.length) {
        const size = x.rows.length;
        const idx = parseCoord(x.move, size);
        if (idx === null || idx < 0) bad(`example ${i + 1}: move ${x.move} is not on the board`, 'diagram');
        else if (x.rows[Math.floor(idx / size)][idx % size] !== '.') bad(`example ${i + 1}: move ${x.move} is not an empty point`, 'diagram');
        if (x.key !== undefined && !onBoard(x.key, size)) bad(`example ${i + 1}: key ${x.key} is not on the board`);
      }
    });
    if (e.detector !== null) {
      if (!e.examples.some((x) => x.expect === true)) bad('detector without a positive example');
      if (!e.examples.some((x) => x.expect === false)) bad('detector without a negative example');
    }
  }

  const j = ctx.json;
  if (j) {
    if (e.category !== j.category) bad(`category ${e.category} differs from JSON ${j.category}`);
    if (e.name !== j.name) bad(`name ${JSON.stringify(e.name)} differs from JSON ${JSON.stringify(j.name)}`);
    if (!same(e.aliases, j.aliases)) bad('aliases differ from JSON');
    if (e.proficiency?.learn !== j.learn || e.proficiency?.master !== j.master) bad(`proficiency differs from JSON (${j.learn} to ${j.master})`);
    if (!same(e.sources, j.sources)) bad('sources differ from JSON');
  }
  return out;
}

/**
 * Checks all entries of one category file against the JSON.
 * @param {string} category
 * @param {object[]} entries default export of the category file
 * @param {object[]} jsonEntries whole JSON list
 * @param {{allowMissing?: boolean}} [opts] allowMissing skips the missing-id report
 * @returns {string[]} problem lines
 */
export function checkCategory(category, entries, jsonEntries, opts = {}) {
  const out = [];
  if (!Array.isArray(entries)) return [`${category}: default export is not an array`];
  const want = jsonEntries.filter((j) => j.category === category);
  const wantIds = new Set(want.map((j) => j.id));
  const have = new Map();
  for (const e of entries) {
    if (have.has(e.id)) out.push(`${e.id}: duplicate id`);
    have.set(e.id, e);
    if (!wantIds.has(e.id)) out.push(`${e.id}: extra id, not in the JSON for ${category}`);
  }
  if (!opts.allowMissing) for (const j of want) if (!have.has(j.id)) out.push(`${j.id}: missing`);
  for (const e of entries) {
    out.push(...checkConcept(e, { category, json: jsonEntries.find((j) => j.id === e.id && j.category === category) }).map((m) => m.text));
  }
  return out;
}

export async function loadDetectorModule(category) {
  const mod = await import(new URL(`public/goban/js/knowledge/detectors/${category}.js`, ROOT));
  return mod.default;
}

const LETTERS = 'ABCDEFGHJKLMNOPQRST';

/** The k-th of the eight board symmetries applied to (x, y). */
const orient = (k, x, y, n) => {
  const m = n - 1;
  return [[x, y], [m - x, y], [x, m - y], [m - x, m - y], [y, x], [m - y, x], [y, m - x], [m - y, m - x]][k];
};

/**
 * One example turned by symmetry k (0 to 7) and, if `swapped`, with colours exchanged.
 * @param {{rows: string[], color: 1|2, move: string}} x
 * @param {number} k
 * @param {boolean} swapped
 * @returns {{rows: string[], color: 1|2, move: number}}
 */
export function variant(x, k, swapped) {
  const n = x.rows.length;
  const grid = Array.from({ length: n }, () => Array(n).fill('.'));
  for (let y = 0; y < n; y++) {
    for (let c = 0; c < n; c++) {
      let ch = x.rows[y][c];
      if (swapped && ch !== '.') ch = ch === 'X' ? 'O' : 'X';
      const [tx, ty] = orient(k, c, y, n);
      grid[ty][tx] = ch;
    }
  }
  const m = parseCoord(x.move, n);
  const [mx, my] = orient(k, m % n, Math.floor(m / n), n);
  return { rows: grid.map((r) => r.join('')), color: swapped ? 3 - x.color : x.color, move: my * n + mx };
}

/** Problems with the shape of one fact, empty when it is well formed. */
function checkFact(f, size) {
  const n = size * size;
  const pt = (p) => Number.isInteger(p) && p >= 0 && p < n;
  const out = [];
  if (f.color !== 1 && f.color !== 2) out.push('fact color must be 1 or 2');
  if (!Array.isArray(f.points) || !f.points.every(pt)) out.push('fact points must be board points');
  if (!pt(f.key)) out.push('fact key must be a board point');
  if (typeof f.severity !== 'number' || !(f.severity >= 0)) out.push('fact severity must be a number >= 0');
  if (f.moves !== undefined && (!Array.isArray(f.moves) || !f.moves.every((p) => p === PASS || pt(p)))) out.push('fact moves must be board points');
  if ('concept' in f) out.push('fact must not carry concept');
  return out;
}

/** True when the point lies on the first line of an n x n board. */
const onEdge = (p, n) => p % n === 0 || p % n === n - 1 || p < n || p >= n * (n - 1);

/**
 * True when an example touches the edge: its move, a stone of a chain at or
 * next to the move (either colour, after the move), or a point of a fact lies
 * on the first line.
 */
function touchesEdge(ctx, facts, n) {
  if (onEdge(ctx.move, n)) return true;
  if (facts.some((f) => f.points.some((p) => onEdge(p, n)))) return true;
  return [1, 2].some((c) => chainsTouching(ctx.after, ctx.move, c).some((g) => g.stones.some((p) => onEdge(p, n))));
}

/**
 * Runs every example of a category through its detectors: each in all eight
 * orientations and with colours swapped; a fact must appear exactly when
 * `expect` is true, and when the example names a `key` (e.g. 'D3'), some fact
 * must have that key. Also checks that each detected entry has an effect, a
 * detector in its own category module, two positive and two negative examples,
 * and an example that touches the edge (see touchesEdge) unless its detector
 * carries `noEdge: '<reason>'`.
 * @param {string} category
 * @param {object[]} entries default export of the category file
 * @param {Record<string, Function>} detectors default export of detectors/<category>.js
 * @returns {string[]} problem lines
 */
export function runExamples(category, entries, detectors) {
  const out = [];
  for (const e of entries) {
    if (!e.detector) continue;
    const fn = detectors[e.detector.id];
    if (typeof fn !== 'function') { out.push(`${e.id}: detector ${e.detector.id} is not in detectors/${category}.js`); continue; }
    if (!e.effect) out.push(`${e.id}: detector without effect`);
    else if (!(e.effect.weight > 0 && e.effect.weight <= 1)) out.push(`${e.id}: effect weight must be in (0, 1]`);
    const pos = e.examples.filter((x) => x.expect === true).length;
    const neg = e.examples.filter((x) => x.expect === false).length;
    if (pos < 2) out.push(`${e.id}: needs two positive examples, has ${pos}`);
    if (neg < 2) out.push(`${e.id}: needs two negative examples, has ${neg}`);
    const optOut = typeof e.detector.noEdge === 'string' && e.detector.noEdge.trim() !== '';
    let edge = false;
    e.examples.forEach((x, i) => {
      if (checkDiagram(x.rows).length || parseCoord(x.move, x.rows.length) === null) return;
      for (let k = 0; k < 8; k++) {
        for (const swapped of [false, true]) {
          const v = variant(x, k, swapped);
          const where = `${e.id}: example ${i + 1} orientation ${k} swapped ${swapped}`;
          const ctx = makeCtx(fromRows(v.rows, v.color), v.move, v.color);
          if (!ctx.after) { out.push(`${where}: move is illegal`); return; }
          let facts;
          try {
            facts = fn(ctx, e.detector.params);
          } catch (err) {
            out.push(`${where}: detector threw ${err.message}`);
            continue;
          }
          if (!Array.isArray(facts)) { out.push(`${where}: detector must return an array`); continue; }
          const n = v.rows.length;
          const malformed = facts.flatMap((f) => checkFact(f, n));
          for (const m of malformed) out.push(`${where}: ${m}`);
          if (malformed.length) continue;
          if (k === 0 && !swapped && touchesEdge(ctx, facts, n)) edge = true;
          if (x.expect && facts.length === 0) out.push(`${where}: expected fact, got none`);
          if (!x.expect && facts.length > 0) out.push(`${where}: expected no fact, got ${facts.length}`);
          if (x.expect && facts.length && x.key !== undefined && onBoard(x.key, n)) {
            const [kx, ky] = orient(k, parseCoord(x.key, n) % n, Math.floor(parseCoord(x.key, n) / n), n);
            if (!facts.some((f) => f.key === ky * n + kx)) out.push(`${where}: expected a fact with key ${x.key}, got ${facts.map((f) => f.key).join(', ')}`);
          }
        }
      }
    });
    if (!edge && !optOut) out.push(`${e.id}: needs an example on the edge (move or stones on the first line), or detector.noEdge with a reason`);
  }
  return out;
}

export async function loadProposerModule(category) {
  const mod = await import(new URL(`public/goban/js/knowledge/detectors/${category}.js`, ROOT));
  return mod.PROPOSERS ?? {};
}

/** A coordinate such as 'D3' turned by symmetry k, as a point index. */
const turnCoord = (coord, n, k) => {
  const p = parseCoord(coord, n);
  const [x, y] = orient(k, p % n, Math.floor(p / n), n);
  return y * n + x;
};

/**
 * Review Focus 5: a pass, an illegal move and the first move on an empty board
 * give no facts and no exception, for every detector of a module.
 * @param {Record<string, Function>} detectors
 * @returns {string[]} problem lines
 */
export function smokeDetectors(detectors) {
  const out = [];
  const empty = fromRows(Array(9).fill('.........'));
  const one = fromRows(['.........', '.........', '.........', '.........', '....X....', '.........', '.........', '.........', '.........'], 2);
  const cases = [
    ['a pass', makeCtx(empty, PASS, 1)],
    ['a pass after a stone', makeCtx(one, PASS, 2)],
    ['an illegal move', makeCtx(one, 40, 2)],
    ['the first move', makeCtx(empty, 40, 1)],
    ['the first move in the corner', makeCtx(fromRows(Array(19).fill('.'.repeat(19))), 0, 1)],
  ];
  for (const [id, fn] of Object.entries(detectors)) {
    for (const [what, ctx] of cases) {
      try {
        const facts = fn(ctx, {});
        if (!Array.isArray(facts) || facts.length) out.push(`${id}: ${what} must give no facts`);
      } catch (err) {
        out.push(`${id}: ${what} threw ${err.message}`);
      }
    }
  }
  return out;
}

const FIXTURE = new URL('scripts/goban-fixture-19x19.json', ROOT);

/**
 * Every position of the 19x19 fixture game with the move played from it:
 * `{before, move, color}`, replayed from the fixture's move list.
 * @returns {{before: object, move: number, color: 1|2}[]}
 */
export function fixturePlies() {
  const { size, moves } = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  let pos = fromRows(Array(size).fill('.'.repeat(size)), 1);
  const out = [];
  for (const m of moves) {
    const color = pos.toPlay;
    out.push({ before: pos, move: m, color });
    const next = play(pos, m, color);
    if (!next) throw new Error(`fixture move ${m} is illegal`);
    pos = next;
  }
  return out;
}

const quantile = (a, q) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/**
 * Times each detector of a module on every move of the 19x19 fixture, with a
 * fresh ctx per move as facts.js builds it, after one warm-up pass. Each call
 * is timed alone; the last row is the sum of all detectors per move.
 * @param {Record<string, Function>} detectors
 * @param {Record<string, object>} params detector id to its catalogue params
 * @returns {{id: string, median: number, p95: number, max: number, facts: number}[]} ms per call
 */
export function timeDetectors(detectors, params = {}) {
  // Note: One untimed pass on separate Position objects warms the JIT without filling the ladder cache.
  for (const { before, move, color } of fixturePlies()) {
    const ctx = makeCtx(before, move, color);
    for (const [id, fn] of Object.entries(detectors)) fn(ctx, params[id] ?? {});
  }
  const plies = fixturePlies().filter((p) => p.move !== PASS);
  const times = Object.fromEntries(Object.keys(detectors).map((id) => [id, []]));
  const facts = Object.fromEntries(Object.keys(detectors).map((id) => [id, 0]));
  const totals = [];
  for (const { before, move, color } of plies) {
    const ctx = makeCtx(before, move, color);
    let sum = 0;
    for (const [id, fn] of Object.entries(detectors)) {
      const t0 = performance.now();
      const f = fn(ctx, params[id] ?? {});
      const dt = performance.now() - t0;
      times[id].push(dt);
      sum += dt;
      facts[id] += f.length;
    }
    totals.push(sum);
  }
  const row = (id, a, n) => ({ id, median: quantile(a, 0.5), p95: quantile(a, 0.95), max: Math.max(...a), facts: n });
  return [...Object.keys(detectors).map((id) => row(id, times[id], facts[id])), row('(category per move)', totals, 0)];
}

async function main() {
  const args = process.argv.slice(2);
  const time = args.includes('--time');
  const arg = args.find((a) => !a.startsWith('--'));
  const cats = arg === 'all' ? CATEGORIES : [arg];
  if (!arg || cats.some((c) => !CATEGORIES.includes(c))) {
    console.error(`usage: node scripts/goban-catalogue-check.mjs <${CATEGORIES.join('|')}|all> [--time]`);
    process.exit(2);
  }
  const json = loadJson();
  let problems = 0;
  for (const c of cats) {
    const entries = await loadCategory(c);
    const list = checkCategory(c, entries, json);
    const detectors = await loadDetectorModule(c);
    list.push(...smokeDetectors(detectors), ...runExamples(c, entries, detectors));
    const total = json.filter((j) => j.category === c).length;
    const hidden = entries.filter((e) => e?.hidden === true).length;
    console.log(`${c}: ${entries.length} of ${total} entries, ${hidden} hidden, ${list.length} problems`);
    for (const l of list) console.log(`  ${l}`);
    problems += list.length;
    if (time && Object.keys(detectors).length) {
      const params = Object.fromEntries(entries.filter((e) => e.detector).map((e) => [e.detector.id, e.detector.params]));
      const rows = timeDetectors(detectors, params);
      console.log(`  timing on the 19x19 fixture, ms per call (${fixturePlies().length} moves):`);
      for (const r of rows) {
        console.log(`  ${r.id.padEnd(32)} median ${r.median.toFixed(3)}  p95 ${r.p95.toFixed(3)}  max ${r.max.toFixed(2)}${r.id.startsWith('(') ? '' : `  facts ${r.facts}`}`);
      }
    }
  }
  process.exit(problems ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
