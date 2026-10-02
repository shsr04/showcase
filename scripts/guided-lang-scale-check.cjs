// Targeted check: program lookups by name must not scan every program (F-2: P.get was O(N^2), belts grew N to ~486 and the programming UI check timed out). No browser: real sim.
// Mutants (each must fail): LANGSCALE_MUTANT=lang or bus runs a temp copy of the worker files with the pre-fix scan in findProgByName or in events.subscribers; =1 both.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const MUTANT = process.env.LANGSCALE_MUTANT || '';
(async () => {
  let directory;
  if (MUTANT) {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'langscale-'));
    const src = path.resolve(__dirname, '../public/endurance/js');
    for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(directory, f));
    const file = path.join(directory, '82-ops-lang.js'), text = fs.readFileSync(file, 'utf8');
    const patched = !(MUTANT === 'lang' || MUTANT === '1') ? text : text.replace(/if \(!nameAll\) \{[^\n]*\n\s*const list = nameAll\.get\(name\);\n\s*let best = null;\n\s*if \(list\) for \(const p of list\)/, 'let best = null;\n    for (const p of progs.values()) if (p.name === name)');
    if (MUTANT !== 'bus') assert.notEqual(patched, text, 'mutant fixture: findProgByName patched');
    fs.writeFileSync(file, patched);
    const core = path.join(directory, '81-ops-core.js'), ctext = fs.readFileSync(core, 'utf8');
    const cpatched = !(MUTANT === 'bus' || MUTANT === '1') ? ctext : ctext.replace("for (const k of evSrcKeys.get(src) || []) for (const s of evSubs.get(k) || [])", "for (const [k, l] of evSubs) if (k.startsWith(src + '|')) for (const s of l)");
    if (MUTANT !== 'lang') assert.notEqual(cpatched, ctext, 'mutant fixture: subscribers patched');
    fs.writeFileSync(core, cpatched);
  }
  const w = createSimulation({ seed: 731, directory });
  try {
    await w.init();
    const ev = (src) => vm.runInContext(src, w.sandbox);
    const ids = JSON.parse(ev('JSON.stringify(H.ops.prog.list().map((p) => p.id))'));
    assert.ok(ids.length >= 400, 'fixture: the plant has hundreds of programs (' + ids.length + ')');
    // Attention: counts Map.prototype.values() calls, the only way the lookup can walk all programs; one call per scan.
    ev('globalThis.__vc = 0; (() => { const o = Map.prototype.values; Map.prototype.values = function () { __vc++; return o.call(this); }; })()');
    const worst = { get: 0, find: 0, bindings: 0 };
    for (const id of ids) {
      // Note: first call fills the entry and parse caches (legitimate one-off walks); the second is the steady state the UI pays on every render.
      ev(`H.ops.prog.get(${JSON.stringify(id)})`);
      ev('__vc = 0'); const p = ev(`H.ops.prog.get(${JSON.stringify(id)})`); worst.get = Math.max(worst.get, ev('__vc'));
      ev('__vc = 0'); ev(`H.ops.prog.find(${JSON.stringify(p.name)})`); worst.find = Math.max(worst.find, ev('__vc'));
    }
    ev('H.ops.lang.bindings()'); ev('__vc = 0'); ev('H.ops.lang.bindings()'); worst.bindings = ev('__vc');
    // Note: independent of the program count: a handful of whole-table walks per call, never one per binding.
    assert.ok(worst.get <= 12, 'P.get walks the program table at most a few times, got ' + worst.get);
    assert.ok(worst.find <= 4, 'P.find walks the program table at most a few times, got ' + worst.find);
    assert.ok(worst.bindings <= 12, 'L.bindings walks the program table at most a few times, got ' + worst.bindings);
    // Note: event-bus lookups by source (one per control in the programming UI) must not test every subscription key; the scan version calls startsWith once per key.
    const srcs = JSON.parse(ev('JSON.stringify([...new Set(H.ops.events.all().map((s) => s.source))])'));
    assert.ok(srcs.length >= 400, 'fixture: hundreds of subscribed sources (' + srcs.length + ')');
    ev('globalThis.__sw = 0; (() => { const o = String.prototype.startsWith; String.prototype.startsWith = function (...a) { __sw++; return o.apply(this, a); }; })()');
    for (const s of srcs.slice(0, 200)) ev(`H.ops.events.subscribers(${JSON.stringify(s)}, '*')`);
    const sw = ev('__sw');
    assert.ok(sw <= 200, 'subscribers(src) tests keys with startsWith ' + sw + ' times for 200 sources');
    // Wall-clock guard (generous; the scan version needs several seconds for this loop on the same machine).
    const t0 = Date.now(); for (const id of ids) ev(`H.ops.prog.get(${JSON.stringify(id)})`);
    const ms = Date.now() - t0;
    assert.ok(ms < 8000, 'P.get over all programs took ' + ms + ' ms');
    console.log('guided-lang-scale-check: ok (' + ids.length + ' programs, max table walks get/find/bindings ' + worst.get + '/' + worst.find + '/' + worst.bindings + ', ' + ms + ' ms, startsWith ' + sw + ')');
  } finally { w.close(); if (directory) fs.rmSync(directory, { recursive: true, force: true }); }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
