'use strict';
// Note: shared mutant helper: unique-anchor edits, temp copies with guaranteed cleanup, and the kill contract the runner reads.
// Note: contract: killed = exit 1 + a "MUTANT-KILLED <name>" line; anchor/unknown name/crash = exit 2 + "MUTANT-ERROR"; survived = exit 3 + "MUTANT-SURVIVED".
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SRC = path.join(__dirname, '../../public/endurance/js');

const LIST_NAME = '__list__';
class MutantAnchorError extends Error {}

// Warning: an anchor that is missing or appears twice is a broken mutant, never a kill.
function replaceOnce(text, from, to, label) {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new MutantAnchorError('mutant anchor ' + (n ? 'found ' + n + ' times' : 'missing') + ' in ' + label + ': ' + String(from).slice(0, 80));
  return text.replace(from, () => to);
}
// Note: every live temp dir is removed on normal exit, exit(), SIGINT and SIGTERM; only SIGKILL can leak one.
const live = new Set();
let hooked = false;
function cleanupAll() {
  for (const d of live) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* already gone */ } }
  live.clear();
}
function hook() {
  if (hooked) return;
  hooked = true;
  process.on('exit', cleanupAll);
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => { cleanupAll(); process.exit(code); });
}

// Note: opts {src, edits: [[file, from, to], ...], prefix, tmpBase}; every anchor is checked in memory BEFORE a directory exists, so a stale anchor leaks nothing.
function mutantDir(opts = {}) {
  const src = opts.src || SRC;
  const byFile = new Map();
  for (const [file, from, to] of opts.edits || []) {
    if (!byFile.has(file)) byFile.set(file, fs.readFileSync(path.join(src, file), 'utf8'));
    byFile.set(file, replaceOnce(byFile.get(file), from, to, file));
  }
  hook();
  const dir = fs.mkdtempSync(path.join(opts.tmpBase || os.tmpdir(), (opts.prefix || 'mutant') + '-'));
  live.add(dir);
  try {
    for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dir, f));
    for (const [file, text] of byFile) fs.writeFileSync(path.join(dir, file), text);
  } catch (e) { cleanup(dir); throw e; }
  return { dir, cleanup: () => cleanup(dir) };
}
function cleanup(dir) { live.delete(dir); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* already gone */ } }
// Note: runs fn(dir) on a mutated copy of the product tree and always removes the copy.
async function withMutantDir(opts, fn) {
  const m = mutantDir(opts);
  try { return await fn(m.dir); } finally { m.cleanup(); }
}

// Note: kill contract (see header). Each of these ends the process.
function killed(name, detail) { console.log('MUTANT-KILLED ' + name + (detail ? ': ' + String(detail).slice(0, 300) : '')); process.exit(1); }
function survived(name, detail) { console.log('MUTANT-SURVIVED ' + name + (detail ? ': ' + String(detail).slice(0, 300) : '')); process.exit(3); }
function broken(name, why) { console.error('MUTANT-ERROR ' + name + ': ' + (why && why.message ? why.message : why)); process.exit(2); }
function unknown(name, known) { broken(name, 'unknown mutant "' + name + '"; known: ' + known.join(', ')); }
// Note: shared name gate for scripts that run their own check body: `__list__` prints the names and exits 0, an unknown name exits 2, a known one returns.
function checkName(name, known) {
  if (name === LIST_NAME) { console.log('MUTANTS ' + JSON.stringify(known.filter(Boolean))); process.exit(0); }
  if (!known.includes(name)) unknown(name, known);
}
// Note: shared verdict for scripts that run their own check body: any failed property kills the mutant, none lets it survive.
function judge(name, fails, detail) {
  if (fails && (Array.isArray(fails) ? fails.length : fails)) killed(name, detail || (Array.isArray(fails) ? fails[0] : fails));
  survived(name, detail);
}
// Note: the value of `--mutate=NAME` (or the given flag) in argv, '' when absent; one parser instead of a copy per script (RM20-15).
function mutantArg(argv, flag) {
  const p = (flag || '--mutate=');
  const a = (argv || process.argv).find((x) => x.startsWith(p));
  return a ? a.slice(p.length) : '';
}
// Note: single-mutant driver. fn() returns {failed: number of failed properties, detail}; an ERR_ASSERTION throw counts as a failed property; anything else (anchor, crash) is exit 2.
async function runMutant(name, known, fn) {
  // Note: the name `__list__` prints the known names and exits 0 (guided-mutant-contract-check.cjs compares them with the manifest).
  if (name === LIST_NAME) { console.log('MUTANTS ' + JSON.stringify(known.filter(Boolean))); process.exit(0); }
  if (!known.includes(name)) unknown(name, known);
  let r;
  try { r = await fn(); } catch (e) {
    if (e && e.code === 'ERR_ASSERTION' && !(e instanceof MutantAnchorError)) killed(name, e.message);
    broken(name, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e);
  }
  if (r && r.failed) killed(name, r.detail);
  survived(name, r && r.detail);
}

module.exports = { SRC, LIST_NAME, MutantAnchorError, replaceOnce, mutantDir, withMutantDir, killed, survived, broken, unknown, checkName, judge, mutantArg, runMutant };
