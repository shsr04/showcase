#!/usr/bin/env node
'use strict';
// Note: RC17-rc-1 / RC17-strict-2: renders EVERY registered manual page through the real docview and el helpers on the browser-strict DOM stub (no browser).
// Note: usage: node scripts/guided-docs-render-all-check.cjs ; DOCRENDER_MUTANT=flat1|stubloose|onlydefault injects a defect that must make the run fail.
const fs = require('node:fs');
const path = require('node:path');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { Element, createDocument } = require('./lib/dom-stub.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');

const MUTANT = process.env.DOCRENDER_MUTANT || '';
const JS = path.join(__dirname, '../public/endurance/js');
// Note: flat1 restores the Thread 017 defect (one-level flatten in the shared el helper); the others weaken the gate itself.
const SOURCE_MUTANTS = { flat1: [['87-ops-ui.js', 'for (const k of kids.flat(Infinity)) if (k !== null', 'for (const k of kids.flat()) if (k !== null']] };
const GATE_MUTANTS = ['stubloose', 'onlydefault'];
let failed = 0;
const ok = (name, cond, detail) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 600))); };

async function run(dir, gateMutant) {
  // Warning: the loose-stub mutant must be installed before the renderer builds its document.
  if (gateMutant === 'stubloose') Element.prototype.appendChild = function (c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; };
  // Note: the stub itself must reject non-Nodes like a browser, else the gate is blind.
  const d0 = createDocument();
  for (const [label, bad] of [['array', []], ['plain object', { text: 'x' }], ['null', null], ['undefined', undefined], ['string', 'x']]) {
    let threw = false;
    try { d0.body.appendChild(bad); } catch (e) { threw = e instanceof TypeError; }
    ok('stub appendChild rejects ' + label + ' with TypeError', threw);
  }
  ok('stub appendChild accepts an element and a text node', (() => { try { d0.body.appendChild(d0.createElement('div')); d0.body.appendChild(d0.createTextNode('x')); return true; } catch (e) { return false; } })());
  // Note: source rule: no el-style helper in the UI files flattens a single level (the class of RC17-rc-1).
  const shallow = [];
  for (const f of fs.readdirSync(dir || JS).filter((x) => /^87.*\.js$/.test(x))) fs.readFileSync(path.join(dir || JS, f), 'utf8').split('\n').forEach((l, i) => { if (/kids?\.flat\(\)/.test(l) && /appendChild/.test(l)) shallow.push(f + ':' + (i + 1)); });
  ok('no el helper flattens kids one level (appendChild loops use flat(Infinity))', shallow.length === 0, shallow);

  const r = await createRenderer({ directory: dir });
  try {
    const all = r.ev('return H.ops.docs.list().map((d) => d.id + "#" + d.rev);');
    const idx = gateMutant === 'onlydefault' ? [0] : all.map((_, i) => i);
    const bad = [];
    let figRows = 0, rendered = 0;
    for (const i of idx) {
      try {
        r.w.sandbox.__i = i;
        const info = r.ev('const d = H.ops.docs.list()[globalThis.__i]; const n = H.ops.ui.renderManualDetached(d); const q = (s) => n.querySelectorAll ? n.querySelectorAll(s).length : 0; return { text: n.textContent.length, fig: q(".fig-rows"), kids: n.childNodes.length };');
        rendered++; figRows += info.fig;
        if (!info.kids || !info.text) bad.push(all[i] + ': empty page');
      } catch (e) { bad.push(all[i] + ': ' + String(e.message).slice(0, 90)); }
    }
    ok('every registered manual renders (' + all.length + ') without a DOM fault', bad.length === 0, bad.slice(0, 8));
    ok('all registered manuals were rendered, not only the default', rendered === all.length && all.length >= 100, { rendered, registered: all.length });
    ok('the figure pages with notes are part of the run (>= 7 figure row groups)', figRows >= 7, figRows);
    console.log('INFO manuals ' + all.length + ' rendered ' + rendered + ' figure groups ' + figRows);
  } finally { r.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
  return failed;
}
(async () => {
  if (MUTANT) {
    await runMutant(MUTANT, [...Object.keys(SOURCE_MUTANTS), ...GATE_MUTANTS], async () => ({
      failed: SOURCE_MUTANTS[MUTANT] ? await withMutantDir({ edits: SOURCE_MUTANTS[MUTANT], prefix: 'docrender' }, (dir) => run(dir)) : await run(undefined, MUTANT),
      detail: 'docs-render-all checks failed: ' + failed }));
    return;
  }
  process.exit((await run()) ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
