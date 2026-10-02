#!/usr/bin/env node
'use strict';
// Note: RC17-L2/Y5 (C-021 AC4): the headless loaders must throw when a product file throws while it loads, whatever log the caller passes.
// Note: flags: --mutate=NAME (ring-old-regex, ship-old-regex, swallow-log: the Thread 017 behaviour, a throw only on LOAD FAIL) weakens a temp copy of the loaders; the check must then fail.
const assert = require('node:assert');
const path = require('node:path');
const { runMutant, withMutantDir, replaceOnce } = require('./lib/mutate.cjs');

const LIB = path.join(__dirname, 'lib');
const MUTANTS = ['ring-old-regex', 'ship-old-regex', 'swallow-log'];
const DIR_LINE = "const DIR = path.join(__dirname, '../../public/endurance/js');";
const FATAL = '/^(LOAD FAIL|boot error|console\\.error)/';
const GUARD = 'if (!opts.tolerateLoadErrors && FATAL_LOG.test(m)) throw new Error(m);';
const OLD = [['FATAL_LOG = ' + FATAL, 'FATAL_LOG = /^LOAD FAIL/']];
// Note: per mutant: [loader file, from, to] edits; every mutant also pins DIR to the real product tree.
const EDITS = {
  'ring-old-regex': OLD.map(([x, y]) => ['ring-headless.cjs', x, y]),
  'ship-old-regex': OLD.map(([x, y]) => ['ship-headless.cjs', x, y]),
  'swallow-log': ['ring-headless.cjs', 'ship-headless.cjs'].map((f) => [f, GUARD, 'if (!opts.log && FATAL_LOG.test(m)) throw new Error(m);']),
};
const abs = path.resolve(__dirname, '../public/endurance/js');
const wholeEdits = (name) => ['ring-headless.cjs', 'ship-headless.cjs'].map((f) => [f, DIR_LINE, 'const DIR = ' + JSON.stringify(abs) + ';']).concat(EDITS[name] || []);

// Note: a runtime throw inside the file wrapper `{ try { ... } catch (e) { __halcyonFileError(..) } }` of 35-props.js.
const boom = (f, src) => (f === '35-props.js' ? replaceOnce(src, '{ try {\n', '{ try {\nthrow new Error("loader-check boom");\n', f) : src);

// Note: bail (mutant runs) stops at the first failing row; each later row costs a full product load and cannot change the kill.
async function property(libDir, bail) {
  const { loadRing } = require(path.join(libDir, 'ring-headless.cjs'));
  const { loadShip } = require(path.join(libDir, 'ship-headless.cjs'));
  const rows = [];
  for (const [name, load] of [['ring', loadRing], ['ship', loadShip]]) {
    for (const mode of ['default log', 'swallowing log', 'recording log']) {
      const seen = [];
      const log = mode === 'default log' ? undefined : mode === 'swallowing log' ? () => {} : (m) => seen.push(m);
      let err = null;
      try { await load({ patch: boom, log }); } catch (e) { err = e; }
      rows.push([name + ' loader throws on a runtime throw at load (' + mode + ')', !!err && /console\.error|boot error/.test(err.message)]);
      if (bail && !rows[rows.length - 1][1]) break;
      if (mode === 'recording log') rows.push([name + ' loader still hands the line to the caller log', seen.some((m) => /boom/.test(m))]);
    }
    if (bail && rows.some((r) => !r[1])) break;
  }
  const bad = rows.filter((r) => !r[1]);
  for (const [t, ok] of rows) console.log((ok ? 'PASS ' : 'FAIL ') + t);
  assert.strictEqual(bad.length, 0, 'loader check failed: ' + bad.map((r) => r[0]).join('; '));
  return { failed: 0 };
}

async function main() {
  const arg = process.argv.slice(2).find((a) => a.startsWith('--mutate='));
  if (arg) {
    const name = arg.slice(9);
    await runMutant(name, MUTANTS, async () => {
      try { await withMutantDir({ src: LIB, edits: wholeEdits(name), prefix: 'loader-mut' }, (dir) => property(dir, true)); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await property(LIB);
  // Note: clean-load baseline: the real tree must load through the strict default log (ring only; the ship loader is covered by every ship check).
  await require('./lib/ring-headless.cjs').loadRing({});
  console.log('PASS clean ring load with the strict default log');
  console.log('ALL PASS');
}
main().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
