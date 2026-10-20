#!/usr/bin/env node
'use strict';
// Note: C-006 AC3 / C-007 AC4 check (PK-3b): every view file that reads a sample quality is in the truth-surface registry, each row's guard code exists, and pending surfaces name an owner.
// Note: evidence class Source inspected (registry scripts/guided-truth-surfaces.json against the product sources); proves registration and guard presence, not the rendered pixels.
// Usage: node scripts/guided-truth-surface-check.cjs [--mutate=NAME]; mutants: unlisted-file, guard-removed, pending-no-owner, row-missing-file
const fs = require('node:fs');
const path = require('node:path');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const JS = path.join(__dirname, '../public/endurance/js');
const MUTANTS = ['unlisted-file', 'guard-removed', 'pending-no-owner', 'row-missing-file'];
const NAME = mutantArg(process.argv);
if (NAME) checkName(NAME, MUTANTS);
const reg = JSON.parse(fs.readFileSync(path.join(__dirname, 'guided-truth-surfaces.json'), 'utf8'));
const src = new Map();
const read = (f) => { if (!src.has(f)) src.set(f, fs.existsSync(path.join(JS, f)) ? fs.readFileSync(path.join(JS, f), 'utf8') : null); return src.get(f); };
const files = fs.readdirSync(JS).filter((f) => /^87[\w-]*\.js$/.test(f));
if (NAME === 'unlisted-file') { files.push('87z-new-surface.js'); src.set('87z-new-surface.js', 'const q = s.quality;'); }
if (NAME === 'guard-removed') src.set('87w-ops-work.js', read('87w-ops-work.js').split('Unknown — last sample').join('Known'));
if (NAME === 'pending-no-owner') reg.pending[0].owner = '';
if (NAME === 'row-missing-file') reg.rows[0].file = '87-no-such.js';

const problems = [];
const listed = new Set(reg.rows.map((r) => r.file));
for (const f of files) {
  const t = (read(f) || '').replace(/^\s*\/\/.*$/gm, '');
  if (/\.quality\b/.test(t) && !listed.has(f)) problems.push(f + ' reads a sample quality but is not in the truth-surface registry');
}
for (const r of reg.rows) {
  const t = read(r.file);
  if (t === null) { problems.push(r.surface + ': file ' + r.file + ' does not exist'); continue; }
  for (const m of r.must) if (!t.includes(m)) problems.push(r.surface + ': ' + r.file + ' lacks guard "' + m + '"');
}
for (const p of reg.pending) if (!p.owner || !p.reason) problems.push('pending surface "' + p.surface + '" names no owner or reason');
if (NAME) judge(NAME, problems);
for (const p of problems) console.log('FAIL ' + p);
console.log(problems.length ? problems.length + ' problem(s)' : 'PASS truth-surface: ' + reg.rows.length + ' registered surfaces, ' + reg.pending.length + ' pending with owners');
process.exit(problems.length ? 1 : 0);
