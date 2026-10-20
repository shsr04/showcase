#!/usr/bin/env node
'use strict';
// Note: C-008 AC1 matrix check: every A01-A64 and J01-J28 has a candidate-linked evidence entry whose checks exist in the runner; entries without a check must say why (honest gap list).
// Note: evidence class Source inspected (reads scripts/guided-matrix.json and the runner manifest); it proves the map is complete and consistent, not that any acceptance case passes.
// Usage: node scripts/guided-matrix-check.cjs [--gaps] [--run [--ids A01,A02] [--checks a,b]] [--report] [--obligations] [--mutate=NAME]
//   --gaps         print the list of A ids with no automated check and their stated gap
//   --run          execute the runner checks named by the entries (via guided-all-checks.cjs --only) and store pass/fail per entry and check under the candidate hash (lib/evidence.cjs)
//   --report       judge the stored results against the CURRENT candidate hash: exit 1 on a missing, stale, failed or mis-classed result
//   --obligations  list what no Node check can prove (remainingEvidence per entry, fresh-player questions)
// Attention: this script never runs a browser; a Route walked result needs the walk marker written by scripts/guided-route-walk.cjs.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { runMutant } = require('./lib/mutate.cjs');
const evidence = require('./lib/evidence.cjs');

const DIR = __dirname;
const argv = process.argv.slice(2);
const MUTATE = (argv.find((x) => x.startsWith('--mutate=')) || '').slice(9) || null;
const pad = (n) => String(n).padStart(2, '0');
const A_IDS = Array.from({ length: 64 }, (_, i) => 'A' + pad(i + 1));
const J_IDS = Array.from({ length: 28 }, (_, i) => 'J' + pad(i + 1));

// Note: pure validation (self-tested below): returns the list of problems of a matrix against the runner ids.
function validate(matrix, runnerIds, runnerCls) {
  const problems = [];
  const classes = new Set(matrix.evidenceClasses || []);
  const seen = new Set();
  for (const e of matrix.entries || []) {
    if (seen.has(e.id)) problems.push('duplicate entry ' + e.id);
    seen.add(e.id);
    if (!e.topic) problems.push(e.id + ': no topic');
    for (const c of e.checks || []) {
      if (!runnerIds.has(c.check)) problems.push(e.id + ': check "' + c.check + '" is not in the runner manifest');
      if (!classes.has(c.class)) problems.push(e.id + ': evidence class "' + c.class + '" is not defined');
      if (!c.scope) problems.push(e.id + ': check "' + c.check + '" names no scope');
      // Note: C-008 AC1/AC4: a static or simulation check is never reported as a route walk or a fresh-player session.
      if (c.class === 'Fresh-player verified') problems.push(e.id + ': check "' + c.check + '" claims Fresh-player verified, which no Node check can supply');
      if (c.class === 'Route walked' && runnerCls && !/browser|route walk/i.test(runnerCls.get(c.check) || '')) problems.push(e.id + ': check "' + c.check + '" claims Route walked but its runner class is not a browser route walk');
    }
    // Note: a pending check names an existing script that the runner manifest does not list yet; it is no automated evidence until tooling registers it.
    for (const c of e.pendingChecks || []) {
      if (!c.file || !fs.existsSync(path.join(DIR, c.file))) problems.push(e.id + ': pending check file "' + c.file + '" does not exist');
      if (!classes.has(c.class)) problems.push(e.id + ': pending check class "' + c.class + '" is not defined');
    }
    for (const r of e.remainingEvidence || []) if (!classes.has(r)) problems.push(e.id + ': remaining evidence "' + r + '" is not a defined class');
    if (!(e.checks || []).length && !e.gap) problems.push(e.id + ': no check and no stated gap');
    if (!!(e.checks || []).length !== !!e.automated) problems.push(e.id + ': automated flag disagrees with its checks');
  }
  for (const id of A_IDS) if (!seen.has(id)) problems.push('missing entry ' + id);
  for (const id of J_IDS) { const a = 'A' + id.slice(1); const e = (matrix.entries || []).find((x) => x.id === a); if (!e || e.journal !== id) problems.push(id + ': not mapped (A' + id.slice(1) + ' must carry journal ' + id + ')'); }
  for (const e of matrix.entries || []) if (!A_IDS.includes(e.id)) problems.push('unknown id ' + e.id);
  return problems;
}

function selfTest() {
  const bad = [];
  const ok = { evidenceClasses: ['X'], entries: A_IDS.map((id) => Object.assign({ id, topic: 't', checks: [{ check: 'c', class: 'X', scope: 's' }], automated: true, remainingEvidence: [] }, id <= 'A28' ? { journal: 'J' + id.slice(1) } : {})) };
  if (validate(ok, new Set(['c'])).length) bad.push('a valid matrix is rejected');
  if (!validate(ok, new Set()).length) bad.push('an unknown runner id is accepted');
  const gapless = JSON.parse(JSON.stringify(ok)); gapless.entries[3].checks = []; gapless.entries[3].automated = false;
  if (!validate(gapless, new Set(['c'])).some((p) => /no check and no stated gap/.test(p))) bad.push('a silent gap is accepted');
  const lost = JSON.parse(JSON.stringify(ok)); lost.entries.pop();
  if (!validate(lost, new Set(['c'])).some((p) => /missing entry A64/.test(p))) bad.push('a missing id is accepted');
  const nojournal = JSON.parse(JSON.stringify(ok)); delete nojournal.entries[4].journal;
  if (!validate(nojournal, new Set(['c'])).some((p) => /J05/.test(p))) bad.push('a missing journal id is accepted');
  return bad;
}

function runnerIds() {
  const r = cp.spawnSync(process.execPath, [path.join(DIR, 'guided-all-checks.cjs'), '--list'], { encoding: 'utf8', timeout: 30000 });
  const ids = new Set(), cls = new Map();
  for (const line of (r.stdout || '').split('\n')) { const m = /^([a-z0-9][a-z0-9-]*)\s+(?:~[^ ]+ s|unmeasured)\s*(.*)$/.exec(line); if (m) { ids.add(m[1]); cls.set(m[1], m[2]); } }
  return { ids, cls };
}

// Note: pure judge of a stored result document against the matrix and the current candidate hash (self-tested; the mutants edit its inputs).
function judgeResults(matrix, doc, candidate) {
  const problems = [], table = [];
  if (!doc) return { problems: ['no stored results for this candidate (run --run first)'], table };
  if (doc.candidate !== candidate) problems.push('stored results belong to candidate ' + String(doc.candidate).slice(0, 12) + ', current is ' + String(candidate).slice(0, 12));
  for (const e of matrix.entries) {
    if (!e.checks.length) { table.push({ id: e.id, status: 'gap' }); continue; }
    let worst = 'pass';
    for (const c of e.checks) {
      const row = (doc.results || []).find((r) => r.entry === e.id && r.check === c.check);
      const tag = e.id + ': check "' + c.check + '"';
      if (!row) { problems.push(tag + ' has no result'); worst = 'not-run'; continue; }
      if (row.candidate !== candidate) { problems.push(tag + ' result is stale (candidate ' + String(row.candidate).slice(0, 12) + ')'); worst = 'stale'; continue; }
      if (row.class !== c.class) problems.push(tag + ' result class "' + row.class + '" differs from the matrix class "' + c.class + '"');
      if ((row.exit === 0) !== (row.status === 'pass')) problems.push(tag + ' status "' + row.status + '" disagrees with exit ' + row.exit);
      if (c.class === 'Route walked' && !(row.walk && row.walk.driver && row.walk.clock && row.walk.script)) problems.push(tag + ' claims Route walked without the walk marker (driver, clock, script)');
      if (row.status !== 'pass') { problems.push(tag + ' FAILED (exit ' + row.exit + ')'); worst = 'fail'; }
    }
    table.push({ id: e.id, status: worst });
  }
  return { problems, table };
}

function reportSelfTest() {
  const bad = [];
  const m = { entries: [{ id: 'A01', checks: [{ check: 'c', class: 'Simulation verified', scope: 's' }] }, { id: 'A02', checks: [] }] };
  const row = { entry: 'A01', check: 'c', class: 'Simulation verified', exit: 0, status: 'pass', candidate: 'H1' };
  const good = { candidate: 'H1', results: [row] };
  if (judgeResults(m, good, 'H1').problems.length) bad.push('a valid result document is rejected');
  if (!judgeResults(m, good, 'H2').problems.length) bad.push('a stale candidate is accepted');
  if (!judgeResults(m, { candidate: 'H1', results: [Object.assign({}, row, { class: 'Route walked' })] }, 'H1').problems.some((p) => /differs from the matrix class/.test(p))) bad.push('a wrong class is accepted');
  if (!judgeResults(m, { candidate: 'H1', results: [] }, 'H1').problems.some((p) => /has no result/.test(p))) bad.push('a missing result is accepted');
  if (!judgeResults(m, { candidate: 'H1', results: [Object.assign({}, row, { exit: 1, status: 'fail' })] }, 'H1').problems.some((p) => /FAILED/.test(p))) bad.push('a failed result is accepted');
  return bad;
}

// Note: runs each named runner check once through the runner (never twice for entries that share it) and returns one row per entry and check.
function runChecks(matrix, only, hash) {
  const exitOf = new Map();
  const rows = [];
  for (const e of matrix.entries) {
    if (only.ids && !only.ids.includes(e.id)) continue;
    for (const c of e.checks) {
      if (only.checks && !only.checks.includes(c.check)) continue;
      if (!exitOf.has(c.check)) {
        // Attention: the tree may change while a long check runs (other editors); the hash is taken before and after, and a drifted check is never a pass for either hash.
        const h0 = require('./lib/evidence.cjs').candidateHash();
        const r = cp.spawnSync(process.execPath, [path.join(DIR, 'guided-all-checks.cjs'), '--only', c.check], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 26 });
        const h1 = require('./lib/evidence.cjs').candidateHash();
        exitOf.set(c.check, { exit: r.status === null ? 2 : r.status, h0, drift: h0 !== h1 });
        console.log('ran ' + c.check + ' -> exit ' + exitOf.get(c.check).exit + (h0 !== h1 ? ' (tree changed during the run: ' + h0.slice(0, 12) + ' -> ' + h1.slice(0, 12) + ')' : ''));
      }
      const x = exitOf.get(c.check);
      rows.push({ entry: e.id, check: c.check, class: c.class, scope: c.scope, exit: x.exit, status: x.exit === 0 && !x.drift ? 'pass' : 'fail', candidate: x.h0, drift: x.drift || undefined, at: new Date().toISOString() });
    }
  }
  return rows;
}

(async () => {
const st = selfTest().concat(reportSelfTest());
if (st.length) { console.log('FAIL matrix self-test: ' + st.join('; ')); process.exit(1); }
const matrix = JSON.parse(fs.readFileSync(path.join(DIR, 'guided-matrix.json'), 'utf8'));
const { ids, cls } = runnerIds();
if (!ids.size) { console.log('FAIL runner manifest could not be read (no ids from guided-all-checks.cjs --list)'); process.exit(1); }
// Note: synthetic all-pass result document for the result mutants (never written to disk).
const synth = (hash) => ({ candidate: hash, results: matrix.entries.flatMap((e) => e.checks.map((c) => ({ entry: e.id, check: c.check, class: c.class, exit: 0, status: 'pass', candidate: hash, walk: c.class === 'Route walked' ? { driver: 'guided-route-walk', clock: 'frame-stepped', script: 'x' } : undefined }))) });
let doc = null;
// Note: mutants edit an in-memory copy; each is killed only by the problem it provokes (pattern per mutant), never by an unrelated failure or a crash.
const MUTANTS = {
  'unknown-check': [() => { matrix.entries.find((e) => e.checks.length).checks[0].check = 'no-such-check'; }, /is not in the runner manifest/],
  'missing-id': [() => { matrix.entries.splice(10, 1); }, /missing entry/],
  'silent-gap': [() => { const e = matrix.entries.find((x) => !x.checks.length); e.gap = null; }, /no check and no stated gap/],
  'bad-class': [() => { matrix.entries.find((e) => e.checks.length).checks[0].class = 'Guessed'; }, /evidence class "Guessed" is not defined/],
  'missing-journal': [() => { delete matrix.entries.find((e) => e.journal).journal; }, /not mapped/],
  'static-as-walk': [() => { matrix.entries.find((e) => e.checks.some((c) => c.class === 'Source inspected')).checks.find((c) => c.class === 'Source inspected').class = 'Route walked'; }, /claims Route walked but its runner class is not a browser route walk/],
  'pending-missing-file': [() => { matrix.entries.find((e) => (e.pendingChecks || []).length).pendingChecks[0].file = 'guided-no-such-check.cjs'; }, /pending check file/],
  'node-fresh-player': [() => { matrix.entries.find((e) => e.checks.length).checks[0].class = 'Fresh-player verified'; }, /claims Fresh-player verified/],
  'stale-hash': [() => { doc = synth('OLD'); }, /stale|belong to candidate/, 'judge'],
  'wrong-class': [() => { doc = synth('CUR'); doc.results[0].class = 'Route walked'; }, /differs from the matrix class/, 'judge'],
  'missing-result': [() => { doc = synth('CUR'); doc.results.splice(5, 1); }, /has no result/, 'judge'],
  'status-exit': [() => { doc = synth('CUR'); doc.results[2].exit = 1; }, /disagrees with exit/, 'judge'],
  'failed-passes': [() => { doc = synth('CUR'); doc.results[3].exit = 1; doc.results[3].status = 'fail'; }, /FAILED/, 'judge'],
  'walk-no-marker': [() => { matrix.entries.find((e) => e.checks.length).checks[0].class = 'Route walked'; doc = synth('CUR'); doc.results[0].walk = undefined; doc.results.find((r) => r.entry === matrix.entries.find((e) => e.checks.length).id && r.check === matrix.entries.find((e) => e.checks.length).checks[0].check).walk = undefined; }, /without the walk marker/, 'judge'],
};
if (MUTATE) {
  runMutant(MUTATE, Object.keys(MUTANTS), async () => {
    MUTANTS[MUTATE][0]();
    const judged = MUTANTS[MUTATE][2] === 'judge';
    const found = judged ? judgeResults(matrix, doc, 'CUR').problems : validate(matrix, ids, cls);
    const hit = found.filter((p) => MUTANTS[MUTATE][1].test(p));
    return { failed: hit.length, detail: hit[0] };
  });
  return;
}
const hash = evidence.candidateHash();
if (argv.includes('--run')) {
  const pick = (f) => { const i = argv.indexOf(f); return i >= 0 ? String(argv[i + 1] || '').split(',').filter(Boolean) : null; };
  const rows = runChecks(matrix, { ids: pick('--ids'), checks: pick('--checks') }, hash);
  const file = evidence.saveResults(hash, rows);
  console.log('stored ' + rows.length + ' result rows for candidate ' + hash.slice(0, 12) + ' in ' + file);
  process.exit(rows.some((r) => r.status !== 'pass') ? 1 : 0);
}
if (argv.includes('--report')) {
  const { problems, table } = judgeResults(matrix, evidence.loadResults(hash), hash);
  const by = {};
  for (const t of table) by[t.status] = (by[t.status] || 0) + 1;
  console.log('candidate ' + hash.slice(0, 12) + ' entries: ' + JSON.stringify(by));
  for (const t of table) console.log(t.id + ' ' + t.status.toUpperCase());
  for (const p of problems) console.log('FAIL ' + p);
  console.log(problems.length ? problems.length + ' problem(s)' : 'matrix report passed');
  process.exit(problems.length ? 1 : 0);
}
if (argv.includes('--obligations')) {
  for (const e of matrix.entries) if ((e.remainingEvidence || []).length) console.log(e.id + (e.journal ? '/' + e.journal : '') + ' still needs: ' + e.remainingEvidence.join(', '));
  process.exit(0);
}
const problems = validate(matrix, ids, cls);
const gaps = matrix.entries.filter((e) => !e.automated);
const used = new Set(matrix.entries.flatMap((e) => e.checks.map((c) => c.check)));
console.log(`matrix: ${matrix.entries.length} A entries, ${matrix.entries.filter((e) => e.journal).length} with a J alias, ${used.size} runner checks named of ${ids.size}, ${gaps.length} entries without any automated check, ${matrix.entries.filter((e) => e.gap).length} with a stated gap`);
if (argv.includes('--gaps')) for (const e of gaps) console.log('GAP ' + e.id + (e.journal ? '/' + e.journal : '') + ' ' + e.topic + ' :: ' + e.gap);
// Note: informational only: runner checks that no matrix entry names (a new check may cover nothing in A01-A64).
const unnamed = [...ids].filter((i) => !used.has(i) && !/mutant/.test(i));
if (unnamed.length) console.log('INFO runner checks named by no entry: ' + unnamed.join(', '));
for (const p of problems) console.log('FAIL ' + p);
console.log(problems.length ? problems.length + ' problem(s)' : 'matrix check passed');
process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e.stack || e); process.exit(2); });
