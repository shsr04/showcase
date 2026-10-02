#!/usr/bin/env node
'use strict';
// Note: C-008 AC1 / A68 matrix check: every A01-A64 and J01-J28 has a candidate-linked evidence entry whose checks exist in the runner; entries without a check must say why (honest gap list).
// Note: evidence class Source inspected (reads scripts/guided-matrix.json and the runner manifest); it proves the map is complete and consistent, not that any acceptance case passes.
// Usage: node scripts/guided-matrix-check.cjs [--gaps] [--mutate=unknown-check|missing-id|silent-gap|bad-class|missing-journal]
//   --gaps  print the list of A ids with no automated check and their stated gap
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { runMutant } = require('./lib/mutate.cjs');

const DIR = __dirname;
const argv = process.argv.slice(2);
const MUTATE = (argv.find((x) => x.startsWith('--mutate=')) || '').slice(9) || null;
const pad = (n) => String(n).padStart(2, '0');
const A_IDS = Array.from({ length: 64 }, (_, i) => 'A' + pad(i + 1));
const J_IDS = Array.from({ length: 28 }, (_, i) => 'J' + pad(i + 1));

// Note: pure validation (self-tested below): returns the list of problems of a matrix against the runner ids.
function validate(matrix, runnerIds) {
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
  const ids = new Set();
  for (const line of (r.stdout || '').split('\n')) { const m = /^([a-z0-9][a-z0-9-]*)\s+(?:~|unmeasured)/.exec(line); if (m) ids.add(m[1]); }
  return ids;
}

(async () => {
const st = selfTest();
if (st.length) { console.log('FAIL matrix self-test: ' + st.join('; ')); process.exit(1); }
const matrix = JSON.parse(fs.readFileSync(path.join(DIR, 'guided-matrix.json'), 'utf8'));
const ids = runnerIds();
if (!ids.size) { console.log('FAIL runner manifest could not be read (no ids from guided-all-checks.cjs --list)'); process.exit(1); }
// Note: mutants edit an in-memory copy; each is killed only by the problem it provokes (pattern per mutant), never by an unrelated failure or a crash.
const MUTANTS = {
  'unknown-check': [() => { matrix.entries.find((e) => e.checks.length).checks[0].check = 'no-such-check'; }, /is not in the runner manifest/],
  'missing-id': [() => { matrix.entries.splice(10, 1); }, /missing entry/],
  'silent-gap': [() => { const e = matrix.entries.find((x) => !x.checks.length); e.gap = null; }, /no check and no stated gap/],
  'bad-class': [() => { matrix.entries.find((e) => e.checks.length).checks[0].class = 'Guessed'; }, /evidence class "Guessed" is not defined/],
  'missing-journal': [() => { delete matrix.entries.find((e) => e.journal).journal; }, /not mapped/],
};
if (MUTATE) {
  runMutant(MUTATE, Object.keys(MUTANTS), async () => {
    MUTANTS[MUTATE][0]();
    const hit = validate(matrix, ids).filter((p) => MUTANTS[MUTATE][1].test(p));
    return { failed: hit.length, detail: hit[0] };
  });
  return;
}
const problems = validate(matrix, ids);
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
