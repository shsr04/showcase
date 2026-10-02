// Targeted check: program lookups by name must not scan every program (F-2: P.get was O(N^2), belts grew N to ~486 and the programming UI check timed out). No browser: real sim.
// Note: mutants (each must fail): LANGSCALE_MUTANT=lang or bus runs a temp copy of the worker files with the pre-fix scan in findProgByName or in events.subscribers; =both (both scans).
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const MUTANT = process.env.LANGSCALE_MUTANT || '';
// Note: limits, in container elements walked per call (a Map/Set size or Array length is charged each time a walking method or iterator starts).
const MIN_PROGRAMS = 400, MIN_SOURCES = 400;
const FIND_STEPS_MAX = 40; // P.find in steady state; a scan costs the program count (>= MIN_PROGRAMS)
const GET_PASSES_MAX = 8; // P.get includes one L.bindings({target}) table walk by design; a name scan per binding costs far more passes
const SUBSCRIBERS_STEPS_MAX = 64; // events.subscribers(src, '*') per source
const BINDINGS_PASSES_MAX = 8; // L.bindings: whole-table passes (steps / program count)
const SCAN_LANG = [
  '    if (!nameAll) { nameAll = new Map(); for (const p of progs.values()) { const l = nameAll.get(p.name); if (l) l.push(p); else nameAll.set(p.name, [p]); } }\n    const list = nameAll.get(name);\n    let best = null;\n    if (list) for (const p of list)',
  '    let best = null;\n    for (const p of progs.values()) if (p.name === name)'];
const SCAN_BUS = ["for (const k of evSrcKeys.get(src) || []) for (const s of evSubs.get(k) || [])", "for (const [k, l] of evSubs) if (k.startsWith(src + '|')) for (const s of l)"];
const EDITS = { lang: [['82-ops-lang.js', ...SCAN_LANG]], bus: [['81-ops-core.js', ...SCAN_BUS]], both: [['82-ops-lang.js', ...SCAN_LANG], ['81-ops-core.js', ...SCAN_BUS]] };
// Note: a broken fixture is no property failure: a plain Error, never an AssertionError (so a mutant run exits 2, not 1).
const fixture = (ok, msg) => { if (!ok) throw new Error('fixture: ' + msg); };

async function property(directory) {
  const w = createSimulation({ seed: 731, directory });
  try {
    await w.init();
    const ev = (src) => vm.runInContext(src, w.sandbox);
    const ids = JSON.parse(ev('JSON.stringify(H.ops.prog.list().map((p) => p.id))'));
    fixture(ids.length >= MIN_PROGRAMS, 'the plant has hundreds of programs (' + ids.length + ')');
    // Attention: counts container elements a call may walk, whatever the loop shape (for...of, forEach, indexOf, find, keys/values/entries).
    ev(`globalThis.__steps = 0; (() => {
      const hook = (proto, names, size) => { for (const n of names) { const o = proto[n]; if (typeof o === 'function') proto[n] = function (...a) { __steps += size(this); return o.apply(this, a); }; } };
      const sz = (c) => c.size, ln = (c) => c.length;
      hook(Map.prototype, ['values', 'keys', 'entries', 'forEach'], sz); hook(Set.prototype, ['values', 'keys', 'entries', 'forEach'], sz);
      for (const P of [Map.prototype, Set.prototype]) { const o = P[Symbol.iterator]; P[Symbol.iterator] = function () { __steps += this.size; return o.call(this); }; }
      hook(Array.prototype, ['forEach', 'indexOf', 'lastIndexOf', 'includes', 'find', 'findIndex', 'findLast', 'filter', 'some', 'every', 'map', 'reduce', 'values', 'entries', 'keys'], ln);
      { const o = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function () { __steps += this.length; return o.call(this); }; }
      for (const n of ['keys', 'values', 'entries']) { const o = Object[n]; Object[n] = function (x) { const r = o.call(Object, x); __steps += r.length; return r; }; }
    })()`);
    const worst = { get: 0, find: 0, bindings: 0 };
    for (const id of ids) {
      // Note: first call fills the entry and parse caches (legitimate one-off walks); the second is the steady state the UI pays on every render.
      ev(`H.ops.prog.get(${JSON.stringify(id)})`);
      ev('__steps = 0'); const p = ev(`H.ops.prog.get(${JSON.stringify(id)})`); worst.get = Math.max(worst.get, ev('__steps'));
      ev('__steps = 0'); ev(`H.ops.prog.find(${JSON.stringify(p.name)})`); worst.find = Math.max(worst.find, ev('__steps'));
    }
    ev('H.ops.lang.bindings()'); ev('__steps = 0'); ev('H.ops.lang.bindings()'); worst.bindings = ev('__steps');
    assert.ok(worst.get <= GET_PASSES_MAX * ids.length, 'P.get walks ' + worst.get + ' elements in one call (limit ' + GET_PASSES_MAX + ' passes of ' + ids.length + ' programs)');
    assert.ok(worst.find <= FIND_STEPS_MAX, 'P.find walks ' + worst.find + ' elements in one call (limit ' + FIND_STEPS_MAX + ', programs ' + ids.length + ')');
    assert.ok(worst.bindings <= BINDINGS_PASSES_MAX * ids.length, 'L.bindings walks ' + worst.bindings + ' elements (limit ' + BINDINGS_PASSES_MAX + ' passes of ' + ids.length + ')');
    // Note: event-bus lookups by source (one per control in the programming UI) must not walk every subscription key.
    const srcs = JSON.parse(ev('JSON.stringify([...new Set(H.ops.events.all().map((s) => s.source))])'));
    fixture(srcs.length >= MIN_SOURCES, 'hundreds of subscribed sources (' + srcs.length + ')');
    let sub = 0;
    for (const s of srcs.slice(0, 200)) { ev('__steps = 0'); ev(`H.ops.events.subscribers(${JSON.stringify(s)}, '*')`); sub = Math.max(sub, ev('__steps')); }
    assert.ok(sub <= SUBSCRIBERS_STEPS_MAX, 'subscribers(src) walks ' + sub + ' elements in one call (limit ' + SUBSCRIBERS_STEPS_MAX + ', sources ' + srcs.length + ')');
    return { programs: ids.length, worst, sub };
  } finally { w.close(); }
}

(async () => {
  if (MUTANT) {
    await runMutant(MUTANT, Object.keys(EDITS), async () => {
      try { await withMutantDir({ edits: EDITS[MUTANT], prefix: 'langscale' }, property); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  const r = await property();
  console.log('guided-lang-scale-check: ok (' + r.programs + ' programs, max elements walked per call get/find/subscribers ' + r.worst.get + '/' + r.worst.find + '/' + r.sub + ', bindings ' + r.worst.bindings + ')');
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
