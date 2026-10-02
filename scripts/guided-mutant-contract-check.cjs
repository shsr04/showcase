#!/usr/bin/env node
'use strict';
// Note: rm17-P1/V2/V4 (C-021): (a) no raw mkdtempSync and no hand-written MUTANT-* marker in guided-*.cjs; (b) every script that lists its mutants (`--mutate=__list__`) matches the manifest both ways.
// Note: flags: --mutate=NAME (raw-mkdtemp-allowed, hand-marker-allowed, allowlist-everything, list-one-way) weakens the rule; the fixtures must then fail. --no-spawn skips part (b).
const assert = require('node:assert');
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { runMutant, LIST_NAME } = require('./lib/mutate.cjs');
const { MANIFEST, mutantSelector } = require('./guided-all-checks.cjs');

const MUTANTS = ['raw-mkdtemp-allowed', 'hand-marker-allowed', 'allowlist-everything', 'list-one-way'];
// Note: files allowed to use mkdtempSync (not a mutant copy) or to name the markers (the runner reads them, this check pins them).
const TMP_OK = new Set(['guided-simulation-check.cjs', 'guided-all-checks.cjs', 'guided-mutant-contract-check.cjs']);
const MARKER_OK = new Set(['guided-all-checks.cjs', 'guided-mutant-contract-check.cjs']);
// Note: strips comments so a word in a comment never counts; strings stay (a marker is a string).
function code(text) { return text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'); }
// Note: pure rule (self-mutated through `weak`): the violations of one script file.
function lint(file, text, weak) {
  const v = [], t = code(text);
  if (/\bmkdtempSync\b/.test(t) && !TMP_OK.has(file) && weak !== 'raw-mkdtemp-allowed' && weak !== 'allowlist-everything') v.push('raw mkdtempSync (use lib/mutate.cjs mutantDir/withMutantDir)');
  if (/MUTANT-(KILLED|SURVIVED|ERROR)/.test(t) && !MARKER_OK.has(file) && weak !== 'hand-marker-allowed' && weak !== 'allowlist-everything') v.push('hand-written MUTANT-* marker (use runMutant/killed/survived/broken)');
  return v;
}
const FIXTURES = [
  ['guided-x-check.cjs', "const d = fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));", 1],
  ['guided-x-check.cjs', "console.log('MUTANT-KILLED ' + name);", 1],
  ['guided-x-check.cjs', "console.error('MUTANT-ERROR zz');", 1],
  ['guided-x-check.cjs', "// Note: mkdtempSync and MUTANT-KILLED only in a comment\nconst a = 1;", 0],
  ['guided-simulation-check.cjs', "const t = fs.mkdtempSync(a);", 0],
  ['guided-y-check.cjs', "const { runMutant } = require('./lib/mutate.cjs');", 0],
];
function fixtures(weak) {
  const bad = FIXTURES.filter(([f, t, n]) => lint(f, t, weak).length !== n).map(([f, t]) => f + ': ' + t.slice(0, 40));
  assert.strictEqual(bad.length, 0, 'lint fixtures differ: ' + bad.join('; '));
}
// Note: pure compare of manifest names and a script's own list; `loop` = the script has an entry that runs all its mutants itself, so a missing entry is fine.
function compare(entryNames, listed, loop, weak) {
  const bad = [];
  for (const n of entryNames) if (!listed.includes(n)) bad.push('manifest names mutant "' + n + '" the script does not list');
  if (!loop && weak !== 'list-one-way') for (const n of listed) if (!entryNames.includes(n)) bad.push('script lists mutant "' + n + '" without a manifest entry');
  return bad;
}
function listFixtures(weak) {
  const ok = compare(['a'], ['a', 'b'], true, weak).length === 0 && compare(['a', 'b'], ['a', 'b'], false, weak).length === 0 && compare(['a'], ['a'], false, weak).length === 0;
  const kills = compare(['a', 'z'], ['a'], false, weak).length === 1 && compare(['a'], ['a', 'b'], false, weak).length === 1;
  assert.ok(ok && kills, 'list comparison fixtures differ');
}

async function listOf(entry) {
  const run = { args: (entry.args || []).map((a) => String(a).replace(/^(--mutat(?:e|ion)=|--mutant=|mutant:)(.+)$/, '$1' + LIST_NAME)), env: Object.assign({}, entry.env) };
  for (const k of Object.keys(run.env)) if (/(MUTANT|MUTATE)$/.test(k)) run.env[k] = LIST_NAME;
  return new Promise((resolve) => {
    const c = cp.spawn(process.execPath, [path.join(__dirname, entry.file), ...run.args], { cwd: path.join(__dirname, '..'), env: Object.assign({}, process.env, run.env), stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), 25000);
    c.on('close', () => { clearTimeout(t); const m = out.match(/^MUTANTS (\[.*\])$/m); resolve(m ? JSON.parse(m[1]) : null); });
    c.on('error', () => { clearTimeout(t); resolve(null); });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = argv.find((a) => a.startsWith('--mutate='));
  if (arg) {
    const name = arg.slice(9);
    await runMutant(name, MUTANTS, async () => { try { fixtures(name); listFixtures(name); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; } return { failed: 0 }; });
    return;
  }
  fixtures(); listFixtures();
  console.log('PASS fixtures');
  const bad = [];
  for (const f of fs.readdirSync(__dirname).filter((x) => /^guided-.*\.cjs$/.test(x))) for (const v of lint(f, fs.readFileSync(path.join(__dirname, f), 'utf8'))) bad.push(f + ': ' + v);
  console.log((bad.length ? 'FAIL ' : 'PASS ') + 'source rules over guided-*.cjs');
  let unlisted = 0, compared = 0;
  if (!argv.includes('--no-spawn')) {
    const byFile = new Map();
    for (const m of MANIFEST) if (mutantSelector(m)) { if (!byFile.has(m.file)) byFile.set(m.file, []); byFile.get(m.file).push(m); }
    const files = [...byFile.keys()];
    const work = async () => {
      while (files.length) {
        const f = files.shift(), entries = byFile.get(f);
        const listed = await listOf(entries[0]);
        if (!listed) { unlisted++; console.log('INFO ' + f + ' does not answer ' + LIST_NAME + ' (not on runMutant, or heavy before dispatch)'); continue; }
        compared++;
        const loop = MANIFEST.some((m) => m.file === f && !mutantSelector(m) && (m.args || []).some((a) => /^(--mutate=all|--mutants-only|--self-test)$/.test(a)));
        for (const b of compare(entries.map((m) => mutantSelector(m)), listed, loop)) bad.push(f + ': ' + b);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
  }
  console.log('INFO ' + compared + ' scripts compared with their own list, ' + unlisted + ' do not list');
  if (bad.length) { for (const b of bad) console.log('FAIL ' + b); process.exit(1); }
  console.log('ALL PASS');
}
if (require.main === module) main().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(2); });
