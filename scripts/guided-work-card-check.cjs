'use strict';
// Note: G21.5/G21.6 Work card on the seed-731 dead end (DOM stub, real simulation): one Next line in strong next, its control/panel/binding/error as refs, conditions in model order with their ids as refs, failed rows keep them, the state word is the only bold in the status.
// Note: usage: node scripts/guided-work-card-check.cjs; env WCARD_MUTANT=<name> runs one mutant (exit 1 MUTANT-KILLED when the check fails on it).
const assert = require('node:assert/strict');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { settle } = require('./lib/ui-states.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const FX = require('./lib/dead-end-fixture.cjs');
const MUT = process.env.WCARD_MUTANT || '';
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 700))); pass.push(label); };
const TERM = FX.TERM;
// Note: each mutant is a real source edit in a temporary copy of the product files; the check must fail on it.
const MUTANTS = {
  // Note: the Via row (refs of control, panel, binding, error) is gone.
  'no-via': ['87-ops-ui.js', "      if (via.length) rows.push(G.row('Via',", "      if (false) rows.push(G.row('Via',"],
  // Note: the Next line is plain again.
  'next-plain': ['87-ops-ui.js', "const nr = G.row('Next', nx.text, null, { wide: true, strong: 'next' });", "const nr = G.row('Next', nx.text, null, { wide: true });"],
  // Note: conditions print in reverse order.
  'cond-reverse': ['87-ops-ui.js', "for (const c of row.conditions || []) {\n      const txt", "for (const c of [...(row.conditions || [])].reverse()) {\n      const txt"],
  // Note: the condition rows drop their own id refs.
  'cond-no-refs': ['87-ops-ui.js', "const ids = [c.control && c.control.id, c.retrip && c.retrip.code, ...(c.parts || []), ...(c.circuits || [])]", "const ids = [].concat([])"],
  // Note: a failed row hides its conditions.
  'failed-hides': ['87-ops-ui.js', "for (const c of row.conditions || []) {\n      const txt", "for (const c of row.state === 'failed' ? [] : row.conditions || []) {\n      const txt"],
  // Note: the whole status label is bold, not its state word.
  'status-all-bold': ['87-ops-ui.js', "    return [OPS.grid.strong('attention', head), s.slice(head.length)];", "    return [OPS.grid.strong('attention', s)];"],
  // Note: the live refresh (full=false) skips the link pass, so a patched cell loses its refs.
  'patch-no-link': ['87-ops-ui.js', "else { f(main, t, full); G.linkify(main); }", "else { f(main, t, full); if (full) G.linkify(main); }"],
  // Note: the patch rewrites every cell on every refresh, so focus and selection are lost.
  'patch-rewrites': ['87-ops-ui.js', "else if (e.textContent !== OPS.grid.nb(F[k])) e.textContent", "else if (true) e.textContent"],
};
const words = (s) => String(s).replace(/\s+/g, ' ').trim();
function cardOf(R) {
  const N = R.w.sandbox.H.ops.ui;
  const root = R.render(TERM, 'work');
  const card = root.querySelector('[data-work-detail]');
  return { root, card, N };
}
const refsOf = (e) => [...e.querySelectorAll('[data-ref]')].map((b) => b.getAttribute('data-ref'));
function rowOf(R) { return R.ev(`return H.ops.work.list({ terminal: ${JSON.stringify(TERM)}, recent: 200 }).find((x) => x.operationId && x.next && (x.state === 'blocked' || x.state === 'failed')) || null;`); }
function cardSuite(R, state, wantWord) {
  const { root, card } = cardOf(R);
  const row = rowOf(R);
  ok(!!row && !!card, `${state}: the robotics Work view has a card for the stalled order`, row && row.state);
  ok(row.state === state, `${state}: the order is ${state}`, row.state);
  const nx = card.querySelector('[data-next]');
  ok(!!nx, `${state}: the card has one Next line`);
  ok(card.querySelectorAll('[data-next]').length === 1, `${state}: exactly one Next line`);
  const st = nx.querySelector('[data-strong]');
  ok(st && st.getAttribute('data-strong') === 'next' && words(st.textContent) === words(R.w.sandbox.H.ops.grid.nb(row.next.text)), `${state}: the Next text is strong next`, st && st.textContent);
  const refs = refsOf(card);
  const via = [...card.querySelectorAll('.og-row')].find((r) => r.children[0] && r.children[0].textContent === 'Via');
  ok(!!via, `${state}: a Via row follows the Next line`);
  for (const k of ['control', 'panel', 'binding', 'error']) if (row.next[k]) ok(refsOf(via).includes(row.next[k]), `${state}: Next ${k} ${row.next[k]} is a link in the Via row`, refsOf(via));
  // ---- conditions in model order, each id of the model a link.
  const rows = [...card.querySelectorAll('[data-condition]')];
  ok(rows.map((r) => r.getAttribute('data-condition')).join(',') === row.conditions.map((c) => c.id).join(','), `${state}: conditions print in model order`, [rows.map((r) => r.getAttribute('data-condition')), row.conditions.map((c) => c.id)]);
  ok(row.conditions.some((c) => c.id === 'boundary-supply') && row.conditions.some((c) => c.id === 'supply-breaker'), `${state}: the failed or blocked row keeps the door and breaker conditions`, row.conditions.map((c) => c.id));
  for (const c of row.conditions) {
    const el = rows.find((r) => r.getAttribute('data-condition') === c.id);
    const rr = refsOf(el);
    for (const id of [c.control && c.control.id, c.retrip && c.retrip.code, ...(c.parts || []).slice(0, 6), ...(c.circuits || []).slice(0, 6)].filter(Boolean)) ok(rr.includes(id) || card.querySelector(`[data-ref="${id}"]`), `${state}: condition ${c.id} links ${id}`, rr);
  }
  // ---- the status label: the state word is the only bold fragment.
  const status = card.querySelector('[data-wf="status"]');
  const sw = status.querySelector('[data-strong]');
  ok(sw && sw.getAttribute('data-strong') === 'attention' && sw.textContent === wantWord, `${state}: the status bolds ${wantWord} only`, status.textContent);
  ok(status.textContent.length > wantWord.length + 10, `${state}: the status keeps its target text`, status.textContent);
  return { row, card, root };
}
async function run(directory) {
  const R = await createRenderer({ directory });
  try {
    await R.w.jump(301);
    await settle(R);
    const bind = FX.BIND, stale = FX.STALE, spare = FX.SPARE;
    ok(R.ev(`const O = H.ops; return O.prog.save(${JSON.stringify(bind)}, O.prog.get(${JSON.stringify(bind)}).active.text.split(${JSON.stringify(stale)}).join(${JSON.stringify(spare)}), 'term.robotics.prog').ok;`), 'fixture: binding saved');
    R.ev(`H.ops.controls.press(${JSON.stringify(FX.MAIN)}, { by: 'fixture' }, { hold: false }); return 1;`);
    await R.w.jump(700);
    cardSuite(R, 'blocked', 'Blocked');
    // ---- the live refresh patches in place: a changed cell keeps its links, an unchanged cell keeps its nodes.
    const EP = Object.getPrototypeOf(R.doc.createElement('div'));
    if (!EP.insertAdjacentElement) EP.insertAdjacentElement = function (where, n) { const p = this.parentNode; if (!p) return null; const i = p.childNodes.indexOf(this); p.insertBefore(n, where === 'beforebegin' ? this : p.childNodes[i + 1] || null); return n; };
    const N = R.w.sandbox.H.ops.ui;
    ok(N.open(TERM), 'patch: the robotics console opens');
    N.setView('work');
    const main = N.nav.main();
    const cell = (k) => main.querySelector(`[data-wf="${k}"]`);
    const before = [...cell('caller').querySelectorAll('[data-ref]')];
    ok(refsOf(cell('origin')).length > 2 && before.length > 0, 'patch: the origin and run cells print refs', refsOf(cell('origin')));
    cell('origin').textContent = 'stale text';
    N.refresh(false);
    ok(refsOf(cell('origin')).length > 2, 'patch: a rewritten cell keeps its links', cell('origin').textContent);
    const after = [...cell('caller').querySelectorAll('[data-ref]')];
    ok(after.length === before.length && after.every((e, i) => e === before[i]), 'patch: an unchanged cell keeps its nodes', after.length);
    N.close();
    await R.w.jump(700);
    cardSuite(R, 'failed', 'Failed');
  } finally { R.close(); }
}
async function runRetrip(directory) {
  const R = await createRenderer({ directory });
  try {
    await R.w.jump(301); await settle(R);
    R.ev(`const O = H.ops; O.prog.save(${JSON.stringify(FX.BIND)}, O.prog.get(${JSON.stringify(FX.BIND)}).active.text.split(${JSON.stringify(FX.STALE)}).join(${JSON.stringify(FX.SPARE)}), 'term.robotics.prog'); O.controls.press(${JSON.stringify(FX.MAIN)}, { by: 'fixture' }, { hold: false }); O.power.fault('power.cable.s4.hull', { persistent: true, kind: 'short' }); return 1;`);
    await R.w.jump(700);
    R.ev(`H.ops.controls.press(${JSON.stringify(FX.BREAKER + '.close_button')}, { by: 'test' }, { hold: false }); return 1;`);
    await R.w.jump(30);
    const { card } = cardOf(R);
    const row = rowOf(R);
    const cb = row && row.conditions.find((c) => c.id === 'supply-breaker');
    ok(cb && cb.retrip && cb.retrip.code === 'E-PWR-0102', 'retrip: the model reports the retrip', cb);
    const refs = refsOf(card);
    ok(refs.includes('E-PWR-0102'), 'retrip: the E-PWR-0102 catalogue entry is a link (no CLOSE control offered)', refs);
    ok(row.next.error === 'E-PWR-0102' && refs.includes(row.next.error), 'retrip: Next links its error code', row.next);
  } finally { R.close(); }
}
(async () => {
  const both = async (dir) => { await run(dir); await runRetrip(dir); };
  if (MUT) {
    await runMutant(MUT, Object.keys(MUTANTS), async () => {
      try { await withMutantDir({ edits: [MUTANTS[MUT]], prefix: 'wcard-mut' }, both); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message.slice(0, 300) }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await both();
  console.log(`guided-work-card-check OK: ${pass.length} assertions`);
})().then(() => process.exit(0), (e) => { console.error('guided-work-card-check FAILED\n - ' + (e && e.stack || e)); process.exit(1); });
