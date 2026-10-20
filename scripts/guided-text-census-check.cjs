'use strict';
// Note: RC20-rc-3/4 + V-066 text census over every rendered view (DOM stub, fresh state and the seed-731 dead end) and the self-refreshing thermal mount: a number never wraps from its unit, an id never lacks a break opportunity, a redrawn view keeps its links.
// Note: usage: node scripts/guided-text-census-check.cjs; env CENSUS_MUTANT=<name> runs one mutant (exit 1 MUTANT-KILLED when the check fails on it).
const assert = require('node:assert/strict');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { eachState, eachView } = require('./lib/ui-states.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const MUT = process.env.CENSUS_MUTANT || '';
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 700))); pass.push(label); };
// Note: each mutant is a real source edit in a temporary copy of the product files; the check must fail on it.
const MUTANTS = {
  // Note: the post-render text pass is gone (units and ids are only as good as each call site).
  'no-polish': ['87-ops-ui.js', "      if (G && G.polish) G.polish(main);\n", "\n"],
  // Note: the pass joins units but forgets the break opportunities of ids.
  'no-wbr': ['87c-ops-grid.js', "wbrText(c); }", "}"],
  // Note: the pass breaks ids but leaves a plain space between a number and its unit.
  'no-nbsp': ['87c-ops-grid.js', "c.data = c.data.replace(re, '$1\\u00a0'); }", "}"],
  // Note: the thermal mount redraws without the link pass.
  'thermal-no-link': ['87t-ops-thermal-view.js', "      if (G().linkify) G().linkify(box);\n", "\n"],
  // Note: the thermal mount redraws without the text pass.
  'thermal-no-polish': ['87t-ops-thermal-view.js', "      if (G().polish) G().polish(box);\n", "\n"],
};
const SKIP = new Set(['TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SCRIPT', 'STYLE', 'PRE', 'CODE']);
const WORD = /[A-Za-z][A-Za-z0-9]*[._][A-Za-z0-9]+/;
// Note: every visible text node outside code and form controls, as {text, parent}.
function texts(root, fn) {
  const go = (e) => { for (const c of e.childNodes) { if (c.nodeType === 3) fn(c.data, e); else if (c.nodeType === 1 && !SKIP.has(c.tagName) && !c.hasAttribute('data-noref')) go(c); } };
  go(root);
}
function census(R, root, where, f) {
  const unitRe = R.ev(`const us = new Set(['%', 'units']); for (const d of Object.values(H.ops.DIMS)) for (const u of Object.keys(d.units)) us.add(u); return [...us].map((u) => u.replace(/[.*+?^$\\{\\}()|[\\]\\\\\\/]/g, '\\\\$&')).join('|');`);
  const UNIT = new RegExp('\\d (?:' + unitRe + ')(?![A-Za-z0-9_])');
  texts(root, (s, e) => {
    const u = UNIT.exec(s);
    if (u) f.units.push(`${where}: "${s.slice(Math.max(0, u.index - 8), u.index + 14)}" has a plain space between number and unit`);
    const w = WORD.exec(s);
    if (w) f.wbr.push(`${where}: "${s.slice(Math.max(0, w.index - 4), w.index + 24)}" has no <wbr> after '.' or '_'`);
  });
}
async function run(directory) {
  const R = await createRenderer({ directory });
  const f = { units: [], wbr: [] };
  let views = 0;
  try {
    await eachState(R, (state) => {
      eachView(R, (t, v, root) => { views++; census(R, root, `${state} ${t.id}/${v}`, f); });
    });
    // ---- the self-refreshing thermal mount: its interval callback redraws outside the render wrapper.
    const timers = [];
    R.w.sandbox.setInterval = (fn) => { timers.push(fn); return timers.length; };
    R.ev(`globalThis.__box = H.opsThermalUi.mount('term.robotics.prog', { view: 'all' }); return 1;`);
    const box = R.w.sandbox.__box;
    R.doc.body.appendChild(box);
    const G = R.ev('return H.ops.grid;');
    const dead = (root) => { const out = []; const go = (e) => { if (e.hasAttribute('data-ref') || SKIP.has(e.tagName) || e.tagName === 'BUTTON') return; let run = ''; const flush = () => { for (const x of G.idTokens(run)) out.push(x.id); run = ''; }; for (const c of e.childNodes) { if (c.nodeType === 3) run += c.data; else if (c.nodeType === 1 && c.tagName === 'WBR') continue; else { flush(); go(c); } } flush(); }; go(root); return out; };
    ok(timers.length >= 1, 'thermal: the mount schedules its own refresh');
    ok(box.querySelectorAll('[data-ref]').length > 0 && !dead(box).length, 'thermal: the first draw links every id', dead(box).slice(0, 6));
    census(R, box, 'thermal first draw', f);
    const n0 = box.querySelectorAll('[data-ref]').length;
    await R.w.jump(120);
    for (const t of timers) t();
    const n1 = box.querySelectorAll('[data-ref]').length;
    ok(n1 > 0 && n1 >= n0 - 2, 'thermal: the redraw after the sample ages change keeps its links', [n0, n1]);
    ok(!dead(box).length, 'thermal: no id-shaped token is dead text after the refresh', dead(box).slice(0, 6));
    census(R, box, 'thermal refresh', f);
  } finally { R.close(); }
  ok(views >= 100, 'census: every view of every terminal scanned', views);
  ok(!f.units.length, 'V-066 / RC20-rc-4: no plain space between a number and its unit', f.units.slice(0, 8));
  ok(!f.wbr.length, 'RC19-rc-1 / RC20-rc-3: every id-shaped word has a break opportunity after . and _', f.wbr.slice(0, 8));
}
(async () => {
  if (MUT) {
    await runMutant(MUT, Object.keys(MUTANTS), async () => {
      try { await withMutantDir({ edits: [MUTANTS[MUT]], prefix: 'census-mut' }, run); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message.slice(0, 300) }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await run();
  console.log(`guided-text-census-check OK: ${pass.length} assertions`);
})().then(() => process.exit(0), (e) => { console.error('guided-text-census-check FAILED\n - ' + (e && e.stack || e)); process.exit(1); });
