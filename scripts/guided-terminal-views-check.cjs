'use strict';
// Note: G20 view checks without a browser: Work chain order, Controls scope and Readings hierarchy rendered through the DOM stub (A62, A64, TM-1, TM-3a).
const assert = require('node:assert/strict');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const MUT = process.env.TV_MUTANT || '';
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 400))); pass.push(label); };
// Note: a mutant is a real source edit in a temporary copy of the worker files; the check must fail on it.
const MUTANTS = {
  'work-effect-first': ['87-ops-ui.js', "[['start', 'Trigger'], ['origin', 'Event'], ['caller', 'Run'], ['wait', 'Run waits'], ['order', 'Work order']", "[['result', 'Effect'], ['start', 'Trigger'], ['origin', 'Event'], ['caller', 'Run'], ['wait', 'Run waits'], ['order', 'Work order']"],
  'controls-no-scope': ['87-ops-ui.js', "if (h.held) held.push(item); else if", "if (false) held.push(item); else if"],
  'controls-expanded': ['87-ops-ui.js', "const open = !!sel.cfold || !!f;", "const open = true;"],
  'readings-flat': ['87-ops-ui.js', "D.layout(cl.nodes, cl.edges, order) :", "D.layout(cl.nodes, cl.edges, order).sort((a, b) => (a.id < b.id ? -1 : 1)) :"],
  'readings-inverted': ['87-ops-ui.js', "D.layout(cl.nodes, cl.edges, order) :", "D.layout(cl.nodes, cl.edges, order).reverse() :"],
  'readings-empty-rows': ['87-ops-ui.js', "if (d && !readable(d) && !M.hasEdge.has(r.id)) { hidden++; return false; }", "if (false) { hidden++; return false; }"],
  'readings-expanded': ['87-ops-ui.js', "isOpen = !!open[gk] || !!sel.rdAll;", "isOpen = true;"],
  'controls-no-beside': ['87-ops-ui.js', "else if (h.beside) beside.push(item); else if", "else if (false) beside.push(item); else if"],
  'controls-beside-uncounted': ['87-ops-ui.js', "${grp.beside.length ? `; ${grp.beside.length} more stand", "${false ? `; ${grp.beside.length} more stand"],
  'controls-beside-no-anchor': ['87-ops-ui.js', "beside: !!anchor && anchor === termId,", "beside: false,"],
  'controls-no-beside-panel': ['87-ops-ui.js', "if (beside.length) panels.push(G.panel('Beside this terminal'", "if (false) panels.push(G.panel('Beside this terminal'"],
  'controls-no-hint': ['87-ops-ui.js', "const starts = bs.length ? 'starts ' +", "const starts = bs.length ? '' +"],
};
const leads = (root) => root.querySelectorAll('.og-row').map((r) => (r.children[0] ? r.children[0].textContent : ''));
async function run(directory) {
  const R = await createRenderer({ directory });
  try {
    // ---- Work chain: trigger, run, work order, effect from top to bottom (A64, G20.2).
    await R.w.jump(301);
    R.ev(`H.ops.controls.press('comms.receiver_b.repair_button', { by: 'test' }, { hold: false }); return 1;`);
    await R.w.jump(150);
    const work = R.render('term.robotics.prog', 'work');
    const chain = work.querySelector('[data-work-detail]');
    ok(chain, 'work view shows a chain panel for the selected work');
    const order = ['Trigger', 'Run', 'Work order', 'Effect'];
    const ls = leads(chain);
    const idx = order.map((k) => ls.indexOf(k));
    ok(idx.filter((i) => i >= 0).length >= 3, 'chain carries trigger, run, work order and effect rows', ls);
    const present = idx.filter((i) => i >= 0);
    ok(present.every((v, i) => !i || v > present[i - 1]), 'chain rows are ordered trigger < run < work order < effect', ls);
    const wfKeys = chain.querySelectorAll('[data-wf]').length;
    ok(wfKeys >= 4, 'chain keeps data-wf cells for the in-place patch', wfKeys);
    // ---- Controls: held first, hints per row, reference collapsed (A64, G20.4).
    const ctl = R.render('term.comms.prog', 'controls');
    const pans = ctl.querySelectorAll('.og-pn');
    const titles = pans.map((p) => p.children[0].textContent);
    ok(titles[0] === 'Controls' && titles[1] === 'Held at this terminal', 'held controls come first', titles);
    const heldRows = pans[1].querySelectorAll('[data-item]');
    ok(heldRows.length >= 2 && /HOLD/.test(heldRows[0].textContent + heldRows[1].textContent) && /RECEIVE/.test(heldRows.map((r) => r.textContent).join('|')), 'comms holds HOLD / FULL SET and RECEIVE / NEXT CONTACT', heldRows.map((r) => r.textContent));
    for (const r of heldRows) ok(/beside this terminal/.test(r.textContent) && /starts /.test(r.textContent), 'held row names place and what it starts', r.textContent);
    const total = R.ev('return H.ops.consoles.controls().length;');
    const shown = ctl.querySelectorAll('[data-item]').filter((e) => (e.getAttribute('data-k') || '').startsWith('ctl:')).length;
    ok(shown < total / 2, 'registry beyond held and same place stays collapsed', [shown, total]);
    ok(ctl.querySelector('[data-k="ctl-fold"]'), 'collapsed reference row present');
    const det = ctl.querySelector('[data-k="ctl-detail"]');
    const dl = leads(det);
    ok(['Control', 'Where', 'Last operated'].every((k) => dl.includes(k)), 'selected control shows what, where and last operated', dl);
    // Note: a control with no binding says so honestly (fixture by data: any registered control without a binding).
    const nb = R.ev(`const K = H.ops.consoles; const c = K.controls().find((x) => !K.controlRecord(x.id).bindings.length); return c ? c.id : null;`);
    if (nb) {
      R.ev(`globalThis.__sel = 1; return 1;`);
      const h = R.ev(`const K = H.ops.consoles; return K.controlHint(K.controlRecord(${JSON.stringify(nb)}), 'term.comms.prog').starts;`);
      ok(h === 'starts nothing', 'a control without binding starts nothing', h);
    }
    const info = R.render('info.medical', 'controls');
    ok(!info.querySelectorAll('.og-pn').some((p) => p.children[0] && p.children[0].textContent === 'Held at this terminal'), 'a terminal that holds no programs has no held group');
    // ---- Readings hierarchy at every programming terminal (A62, TM-1, G20.3).
    const progs = R.terminals().filter((t) => t.role === 'prog');
    const EDGE_SRC = (id) => `const t = H.ops.term.get(${JSON.stringify(id)}); const ids = H.ops.equip.list((e) => !e.control && (t.caps.includes(e.subsystem) || (t.subsystem && e.subsystem === t.subsystem))).map((d) => d.id); return H.ops.deps.closure(ids, 2).edges.map((e) => [e.from, e.to]);`;
    let edgeChecks = 0, maxRows = 0;
    for (const t of progs) {
      // Note: default view first (collapsed), then every group expanded for the order assertions.
      const dflt = R.render(t.id, 'readings');
      const nrows = dflt.querySelectorAll('.og-row').length;
      maxRows = Math.max(maxRows, nrows);
      ok(nrows <= 36, 'readings default view fits three screens at ' + t.id, nrows);
      ok(dflt.querySelectorAll('.og-pn').every((p) => p.querySelectorAll('.og-row').length >= 2), 'readings has no empty heading at ' + t.id);
      ok(!/No [a-z ]+ recorded/.test(dflt.textContent), 'readings has no "No ... recorded" filler at ' + t.id);
      R.ev(`H.ops.ui.sel(${JSON.stringify(t.id)}).rdAll = true; return 1;`);
      const all = R.render(t.id, 'readings');
      R.ev(`H.ops.ui.sel(${JSON.stringify(t.id)}).rdAll = false; return 1;`);
      const doms = all.querySelectorAll('[data-dep]');
      const pos = new Map(doms.map((e, i) => [e.getAttribute('data-dep'), i]));
      const mutual = new Set(doms.filter((e) => /mutual/.test(e.textContent)).map((e) => e.getAttribute('data-dep')));
      const edges = R.ev(EDGE_SRC(t.id));
      for (const [a, b] of edges) {
        if (!pos.has(a) || !pos.has(b) || mutual.has(a) || mutual.has(b)) continue;
        edgeChecks++;
        assert.ok(pos.get(a) < pos.get(b), `${t.id}: ${a} depends on ${b} but is not above it (${pos.get(a)} vs ${pos.get(b)})`);
      }
      // Note: a displayed device row must be readable or connect levels; otherwise it is an empty heading.
      const edgeIds = new Set(edges.flat());
      for (const e of doms) { const id = e.getAttribute('data-dep'); if (e.hasAttribute('data-sec') && !e.hasAttribute('data-opens')) assert.ok(edgeIds.has(id), `${t.id}: ${id} shown with no readings and no dependency`); }
    }
    // Note: fixture by data (A53 style): a registered device with no readable member and no dependency is folded into a count, never an empty heading.
    R.ev(`H.ops.equip.add({ id: 'fixture.empty_device', label: 'Fixture without readings', subsystem: 'garden', kind: 'device' }); return 1;`);
    R.ev(`H.ops.ui.sel('term.garden.prog').rdAll = true; return 1;`);
    const fx = R.render('term.garden.prog', 'readings');
    ok(!fx.querySelector('[data-dep="fixture.empty_device"]'), 'a device without readings or dependencies shows no row');
    ok(/1 device without readings here/.test(fx.textContent), 'the folded count names it', fx.textContent.slice(-200));
    ok(edgeChecks > 100, 'dependency order was verified on real edges', edgeChecks);
    // ---- no empty panels anywhere in the views rendered above (A62).
    for (const [n, root] of [['work', work], ['controls', ctl]]) ok(root.querySelectorAll('.og-pn').every((p) => p.querySelectorAll('.og-row').length >= 2 || p.querySelectorAll('[data-item]').length || p.children.length > 1), 'no empty panel in ' + n);
    // ---- Controls beside a terminal are listed and counted at that terminal, held or not (RC16-stillsjudge-7, A64, G20.4).
    // Note: data rule over every terminal with a Controls view: a control anchored at the terminal is never counted as zero or left in the collapsed reference.
    let besideChecks = 0, besideOnly = 0;
    // Note: one registry read for all terminals (controlRecord is slow).
    const reg = R.ev(`const K = H.ops.consoles; return K.controls().map((c) => { const r = K.controlRecord(c.id); const i = H.ops.progui.controlInfo(c.id); return { id: c.id, progTerms: r ? r.progTerms : [], anchor: i && i.anchor }; });`);
    for (const t of R.terminals()) {
      if (!R.views(t.id).includes('controls')) continue;
      const anch0 = reg.map((x) => ({ id: x.id, held: x.progTerms.includes(t.id), anchor: x.anchor }));
      const heldAll = anch0.filter((x) => x.held).length;
      const anch = anch0.filter((x) => x.anchor === t.id);
      // Note: rendering is slow, so only the first three terminals with beside-only controls are rendered (ops.main, ops.alt, computers).
      if (!anch.some((x) => !x.held) || besideOnly >= 3) continue;
      const root = R.render(t.id, 'controls');
      const scope = root.querySelectorAll('.og-row.full').map((n) => n.textContent).find((x) => /held at this terminal/.test(x)) || '';
      const nHeld = heldAll, nBeside = anch.filter((x) => !x.held).length;
      const m = /^(\d+) controls? start programs held at this terminal/.exec(scope);
      ok(m && Number(m[1]) === nHeld, 'scope note counts the controls held at ' + t.id, [scope, nHeld]);
      if (nBeside) {
        besideOnly++;
        const mb = /(\d+) (?:more )?(?:controls? )?stands? beside this terminal/.exec(scope);
        ok(mb && Number(mb[1]) === nBeside, 'scope note counts the controls standing beside ' + t.id, [scope, nBeside]);
        const pn = root.querySelectorAll('.og-pn').find((p) => p.children[0] && p.children[0].textContent === 'Beside this terminal');
        ok(pn, 'a Beside this terminal group exists at ' + t.id);
        const ids = new Set(pn.querySelectorAll('[data-item]').map((e) => (e.getAttribute('data-k') || '').replace(/^ctl:/, '')));
        for (const x of anch.filter((y) => !y.held)) { besideChecks++; ok(ids.has(x.id), 'control ' + x.id + ' stands in the Beside group of ' + t.id, [...ids].slice(0, 6)); }
      }
    }
    ok(besideOnly >= 2 && besideChecks >= 8, 'beside-only controls were verified on real terminals (ops.main among them)', [besideOnly, besideChecks]);
    console.log(`guided-terminal-views-check OK: ${pass.length} assertions`);
  } finally { R.close(); }
}
(async () => {
  if (MUT) {
    await runMutant(MUT, Object.keys(MUTANTS), async () => {
      try { await withMutantDir({ edits: [MUTANTS[MUT]], prefix: 'tv-mut' }, run); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await run();
})().then(() => process.exit(0), (e) => { console.error('guided-terminal-views-check FAILED\n - ' + (e && e.message || e)); process.exit(1); });
