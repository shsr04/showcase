#!/usr/bin/env node
'use strict';
// Note: rm17-P1/V2/V4 (C-021): (a) no raw mkdtempSync and no hand-written MUTANT-* marker in guided-*.cjs; (b) every script that lists its mutants (`--mutate=__list__`) matches the manifest both ways; (c) a script that does not list must be in the frozen NO_LIST allow-list (RM19-5).
// Note: flags: --mutate=NAME (raw-mkdtemp-allowed, hand-marker-allowed, allowlist-everything, list-one-way, nolist-allowed) weakens the rule; the fixtures must then fail. --no-spawn skips part (b).
const assert = require('node:assert');
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { runMutant, LIST_NAME } = require('./lib/mutate.cjs');
const { MANIFEST, mutantSelector } = require('./guided-all-checks.cjs');

const MUTANTS = ['raw-mkdtemp-allowed', 'hand-marker-allowed', 'allowlist-everything', 'list-one-way', 'nolist-allowed'];
// Note: files allowed to use mkdtempSync (not a mutant copy) or to name the markers (the runner reads them, this check pins them).
const TMP_OK = new Set(['guided-simulation-check.cjs', 'guided-all-checks.cjs', 'guided-mutant-contract-check.cjs']);
const MARKER_OK = new Set(['guided-all-checks.cjs', 'guided-mutant-contract-check.cjs']);
// Note: frozen at Thread 020 (the 16 old scripts with their own mutant driver); a new script is never added, it uses runMutant.
const NO_LIST = new Set(['guided-programs-grid-check.cjs', 'guided-exploration-check.cjs', 'guided-deps-check.cjs', 'guided-thermal-check.cjs', 'guided-level-lift-walk-check.cjs', 'guided-lift-restore-check.cjs', 'guided-facade-plate-check.cjs', 'guided-wall-label-check.cjs', 'guided-arch-walk-check.cjs', 'guided-routes-check.cjs', 'guided-origins-check.cjs', 'guided-belt-physics-check.cjs', 'guided-belt-units-check.cjs', 'guided-belt-times-check.cjs', 'guided-shader-lint-check.cjs', 'guided-work-check.cjs']);
// Note: pure rule: the non-listing scripts that are not on the frozen allow-list (all of them are fine under the `nolist-allowed` weakening).
function newUnlisted(files, weak) { return weak === 'nolist-allowed' ? [] : files.filter((f) => !NO_LIST.has(f)); }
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

function noListFixtures(weak) {
  const ok = newUnlisted(['guided-work-check.cjs'], weak).length === 0 && newUnlisted(['guided-new-check.cjs'], weak).length === 1;
  assert.ok(ok, 'no-list allow-list fixtures differ');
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
    await runMutant(name, MUTANTS, async () => { try { fixtures(name); listFixtures(name); noListFixtures(name); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; } return { failed: 0 }; });
    return;
  }
  fixtures(); listFixtures(); noListFixtures();
  console.log('PASS fixtures');
  const bad = [];
  for (const f of fs.readdirSync(__dirname).filter((x) => /^guided-.*\.cjs$/.test(x))) for (const v of lint(f, fs.readFileSync(path.join(__dirname, f), 'utf8'))) bad.push(f + ': ' + v);
  console.log((bad.length ? 'FAIL ' : 'PASS ') + 'source rules over guided-*.cjs');
  let unlisted = 0, compared = 0;
  const notListing = [];
  if (!argv.includes('--no-spawn')) {
    const byFile = new Map();
    for (const m of MANIFEST) if (mutantSelector(m)) { if (!byFile.has(m.file)) byFile.set(m.file, []); byFile.get(m.file).push(m); }
    const files = [...byFile.keys()];
    const work = async () => {
      while (files.length) {
        const f = files.shift(), entries = byFile.get(f);
        const listed = await listOf(entries[0]);
        if (!listed) { unlisted++; notListing.push(f); console.log('INFO ' + f + ' does not answer ' + LIST_NAME + ' (not on runMutant, or heavy before dispatch)'); continue; }
        compared++;
        const loop = MANIFEST.some((m) => m.file === f && !mutantSelector(m) && (m.args || []).some((a) => /^(--mutate=all|--mutants-only|--self-test)$/.test(a)));
        for (const b of compare(entries.map((m) => mutantSelector(m)), listed, loop)) bad.push(f + ': ' + b);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
  }
  for (const f of newUnlisted(notListing)) bad.push(f + ': does not answer ' + LIST_NAME + ' and is not on the frozen NO_LIST (use runMutant from lib/mutate.cjs)');
  console.log('INFO ' + compared + ' scripts compared with their own list, ' + unlisted + ' do not list');
  if (bad.length) { for (const b of bad) console.log('FAIL ' + b); process.exit(1); }
  console.log('ALL PASS');
}
if (require.main === module) main().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(2); });
