#!/usr/bin/env node
'use strict';
// Note: rm17-C2 (C-021): diff-only comment rule check; comments added since the pinned baseline must follow lib/comment-rule.cjs, older ones are tolerated (ratchet by file + text).
// Note: flags: --mutate=NAME (unprefixed-banner-allowed, multi-sentence-allowed, separator-not-exempt, baseline-ignored) weakens the rule; the fixture assertions must then fail. --list prints every violation.
const assert = require('node:assert');
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const rule = require('./lib/comment-rule.cjs');
const { runMutant } = require('./lib/mutate.cjs');

const BASE = '4a41dcb';
const ROOT = path.resolve(__dirname, '..');
const MUTANTS = ['unprefixed-banner-allowed', 'multi-sentence-allowed', 'separator-not-exempt', 'baseline-ignored'];
const git = (args) => cp.spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 20000, maxBuffer: 1 << 28 });

// Note: fixtures: [baseline text, current text, expected violation kinds].
const FIXTURES = [
  ['', '// Note: one sentence.\n', []],
  ['', '// ----\n// Note: ok.\n', []],
  ['', '// a plain unprefixed comment\n', ['unprefixed']],
  ['', '// BANNER WORDS HERE\n', ['unprefixed']],
  ['', '// Note: first. Second sentence.\n', ['multi-sentence']],
  ['// old unprefixed comment\n', '// old unprefixed comment\n// Note: ok.\n', []],
  ['// old unprefixed comment\n', '// old unprefixed comment\n// old unprefixed comment\n', ['unprefixed']],
  ['', 'const s = "// not a comment"; const r = /a\\//; // Note: ok.\n', []],
];
function fixtures(weak) {
  const bad = [];
  FIXTURES.forEach(([b, c, want], i) => {
    const got = rule.violations(b, c, weak).map((v) => v.kind);
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push('fixture ' + i + ': want [' + want + '] got [' + got + ']');
  });
  assert.strictEqual(bad.length, 0, bad.join('; '));
}

function changedFiles() {
  const a = git(['diff', '--name-only', BASE, '--', 'public/endurance/js', 'scripts']);
  const b = git(['ls-files', '-o', '--exclude-standard', '--', 'public/endurance/js', 'scripts']);
  assert.ok(a.status === 0 && b.status === 0, 'git failed (baseline ' + BASE + '): ' + (a.stderr || b.stderr || a.error || b.error));
  return [...new Set((a.stdout + b.stdout).split('\n').filter((f) => /\.(js|cjs)$/.test(f)))].filter((f) => fs.existsSync(path.join(ROOT, f)));
}
function run() {
  const rows = [];
  for (const f of changedFiles()) {
    const base = git(['show', BASE + ':' + f]);
    const v = rule.violations(base.status === 0 ? base.stdout : '', fs.readFileSync(path.join(ROOT, f), 'utf8'));
    for (const x of v) rows.push(f + ':' + x.line + ' ' + x.kind + ' ' + JSON.stringify(x.text));
  }
  return rows;
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = argv.find((a) => a.startsWith('--mutate='));
  if (arg) {
    await runMutant(arg.slice(9), MUTANTS, async () => { try { fixtures(arg.slice(9)); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; } return { failed: 0 }; });
    return;
  }
  fixtures();
  console.log('PASS rule fixtures');
  const rows = run();
  if (rows.length) { console.log('FAIL ' + rows.length + ' added comment(s) break the rule (baseline ' + BASE + '):'); for (const r of rows.slice(0, argv.includes('--list') ? rows.length : 40)) console.log('  ' + r); process.exit(1); }
  console.log('PASS no added comment breaks the rule');
  console.log('ALL PASS');
}
main().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(2); });
