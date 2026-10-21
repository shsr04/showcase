'use strict';
// Note: 7.C-013.3 / G21.7 tab distinctness (DOM stub, real simulation): no two tabs of a terminal print the same content, no record sits in two list tabs, Haven A has two different non-empty record screens.
// Note: usage: node scripts/guided-tab-distinct-check.cjs; env TABS_MUTANT=<name> runs one mutant (exit 1 MUTANT-KILLED when the check fails on it).
const assert = require('node:assert/strict');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { eachState } = require('./lib/ui-states.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const MUT = process.env.TABS_MUTANT || '';
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 700))); pass.push(label); };
// Note: each mutant is a real source edit in a temporary copy of the product files; the check must fail on it.
const MUTANTS = {
  // Note: the Notices tab uses the Records categories again (the finding itself).
  'same-filter': ['87-ops-ui.js', "const RECORD_SIDES = { records: (r) => !isNoticeRecord(r), notices: isNoticeRecord, all: () => true };", "const RECORD_SIDES = { records: (r) => !isNoticeRecord(r), notices: (r) => !isNoticeRecord(r), all: () => true };"],
  // Note: the Records tab keeps the notices, so a notice sits in both list tabs.
  'overlap': ['87-ops-ui.js', "const RECORD_SIDES = { records: (r) => !isNoticeRecord(r), notices: isNoticeRecord, all: () => true };", "const RECORD_SIDES = { records: () => true, notices: isNoticeRecord, all: () => true };"],
  // Note: the stores tab keeps its old Notices label.
  'old-label': ['87-ops-ui.js', "['records', 'Store records']", "['records', 'Notices']"],
  // Note: the Notices board loses its In force / Earlier grouping.
  'no-board': ['87-ops-ui.js', "      if (side === 'notices') {\n        // Note: the board", "      if (false) {\n        // Note: the board"],
  // Note: the Records tab is no longer sorted by arrival.
  'no-arrival': ['87-ops-ui.js', ".sort((a, b) => (arrivalT(b.r) || 0) - (arrivalT(a.r) || 0) || String(a.r.id).localeCompare(String(b.r.id)))", ".sort((a, b) => String(a.r.id).localeCompare(String(b.r.id)))"],
  // Note: nothing is ever unread.
  'no-unread': ['87-ops-ui.js', "const isUnread = (tid, r) => (OPS.reception ? OPS.reception.unread(r, (id) => ui.read.has(readKey(tid, id))) : Number.isFinite(arrivalT(r)) && arrivalT(r) >= 0 && !ui.read.has(readKey(tid, r.id)));", "const isUnread = () => false;"],
  // Note: opening a record does not mark it read.
  'no-mark-read': ['87-ops-ui.js', "sel[key] = r.id; ui.read.add(readKey(t.id, r.id)); draw();", "sel[key] = r.id; draw();"],
  // Note: the read set is not saved.
  'no-persist-read': ['87-ops-ui.js', "buffers: Object.fromEntries(ui.buffers), read: [...ui.read],", "buffers: Object.fromEntries(ui.buffers),"],
};
const norm = (root) => root.textContent.replace(/\s+/g, ' ').trim();
// Note: record ids a rendered list shows (data-k "<key>:<id>"), by row.
const recordIds = (root) => [...root.querySelectorAll('[data-k]')].map((e) => /^[A-Za-z]+:(records\..+)$/.exec(e.getAttribute('data-k'))).filter(Boolean).map((m) => m[1]);
function suite(R, state) {
  const E = (src) => R.ev(src);
  const terms = R.terminals();
  let pairs = 0, listTerms = 0;
  for (const t of terms) {
    const views = R.views(t.id);
    const roots = new Map();
    for (const v of views) { const r = R.render(t.id, v); if (r) roots.set(v, r); }
    const names = [...roots.keys()];
    // ---- 1. no two tabs print the same content.
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      pairs++;
      ok(norm(roots.get(names[i])) !== norm(roots.get(names[j])), `${state} ${t.id}: tabs ${names[i]} and ${names[j]} print different content`, norm(roots.get(names[i])).slice(0, 120));
    }
    // ---- 2. a record sits in at most one list tab.
    const seen = new Map();
    for (const v of names) for (const id of recordIds(roots.get(v))) {
      ok(!seen.has(id) || seen.get(id) === v, `${state} ${t.id}: record ${id} is listed in one tab only`, [seen.get(id), v]);
      seen.set(id, v);
    }
    const lists = names.filter((v) => recordIds(roots.get(v)).length);
    if (lists.length > 1) listTerms++;
    // ---- 3. the tab label and the screen agree.
    const labels = new Map(E(`return H.ops.ui.viewLabels(${JSON.stringify(t.id)});`));
    if (t.role === 'stores') ok(labels.get('records') === 'Store records' && /Store records/.test(norm(roots.get('records'))), `${state} ${t.id}: the second tab of a Stores console is Store records and renders the store's records`, [labels.get('records'), norm(roots.get('records')).slice(0, 80)]);
  }
  ok(pairs > 150, `${state}: tab pairs of every terminal compared`, pairs);
  ok(listTerms >= 3, `${state}: at least three terminals have two record list tabs`, listTerms);
  // ---- Haven A: two different, non-empty record screens; the stores draw log only under Records.
  const rec = R.render('info.haven', 'records'), not = R.render('info.haven', 'notices');
  const ri = recordIds(rec), ni = recordIds(not);
  ok(ri.length > 0 && ni.length > 0, `${state} Haven A: Records and Notices are both non-empty`, [ri.length, ni.length]);
  ok(norm(rec) !== norm(not), `${state} Haven A: Records and Notices differ`);
  ok(ri.includes('records.log.haven_a_stores_draw') && !ni.includes('records.log.haven_a_stores_draw'), `${state} Haven A: the stores draw log D209 is under Records only`, [ri, ni]);
  ok(/Haven A stores · draw log D209/.test(norm(rec)) && !/draw log D209/.test(norm(not)), `${state} Haven A: the draw log title prints under Records only`);
  ok(ni.every((id) => /^records\.(notice|schedule|crew|watch)\./.test(id)), `${state} Haven A: Notices lists notices, schedules and the roster only`, ni);
  ok(!/Stock/i.test(R.ev(`return H.ops.ui.viewLabels('info.haven').map((v) => v[1]).join('|');`)), `${state} Haven A: no Stock view`);
  // ---- the Notices board: In force first, then Earlier, both headings present (the seeded notices span more than 14 days).
  const txt = norm(not);
  ok(txt.indexOf('In force') >= 0 && txt.indexOf('Earlier') > txt.indexOf('In force'), `${state} Haven A: Notices is a board, In force above Earlier`, txt.slice(0, 200));
  // ---- Records are in arrival order, newest first.
  const ts = R.ev(`return H.ops.records.list().map((r) => [r.id, Math.min(...((r.copies || []).map((c) => c.t).filter(Number.isFinite).concat([(r.provenance || {}).t])))]);`);
  const at = new Map(ts);
  for (const t of terms) {
    if (!R.views(t.id).includes('records')) continue;
    const ids = recordIds(R.render(t.id, 'records'));
    for (let i = 1; i < ids.length; i++) ok(at.get(ids[i - 1]) >= at.get(ids[i]), `${state} ${t.id}: Records are newest arrival first`, [ids[i - 1], ids[i]]);
  }
}
// Note: a record that arrives during the run is unread until it is opened here; the read mark is saved with the ui part.
function unreadSuite(R) {
  const E = (src) => R.ev(src);
  E(`H.ops.records.add({ id: 'records.rx.probe_pkg', type: 'RX_PACKAGE', category: 'evidence', title: 'Probe package', data: { text: 'arrived' }, copies: [{ ok: true, store: 'store.haven_a', t: H.ops.clock.t }], provenance: { source: 'probe', t: H.ops.clock.t }, evidence: true, readAt: ['info.haven'] }); return 1;`);
  const find = (root) => [...root.querySelectorAll('.og-row')].find((r) => r.getAttribute('data-k') === 'rec:records.rx.probe_pkg');
  let row = find(R.render('info.haven', 'records'));
  ok(!!row, 'unread: the new record is listed under Records at Haven A');
  const mark = row.querySelector('[data-strong]');
  ok(mark && mark.getAttribute('data-strong') === 'attention' && mark.textContent === 'unread', 'unread: the arrival carries the word unread as strong attention', row.textContent);
  ok(!find(R.render('info.haven', 'notices')), 'unread: the new record is not in Notices');
  const others = [...R.render('info.haven', 'records').querySelectorAll('.og-row')].filter((r) => r.getAttribute('data-k') !== 'rec:records.rx.probe_pkg' && r.querySelector('[data-strong="attention"]') && /unread/.test(r.textContent));
  ok(!others.length, 'unread: the seeded archive is never unread', others.map((r) => r.textContent));
  const keep = R.ev(`return H.ops.ui.part().save().read;`);
  ok(Array.isArray(keep) && !keep.includes('info.haven|records.rx.probe_pkg'), 'unread: unopened means not in the saved read set', keep);
  row.click();
  row = find(R.render('info.haven', 'records'));
  ok(row && !/unread/.test(row.textContent), 'unread: opening the record clears the word', row && row.textContent);
  ok(R.ev(`return H.ops.ui.part().save().read;`).includes('info.haven|records.rx.probe_pkg'), 'unread: the read mark is saved with the ui part');
}
async function run(directory) {
  const R = await createRenderer({ directory });
  try {
    await eachState(R, (state) => suite(R, state));
    unreadSuite(R);
    console.log(`guided-tab-distinct-check OK: ${pass.length} assertions`);
  } finally { R.close(); }
}
(async () => {
  if (MUT) {
    await runMutant(MUT, Object.keys(MUTANTS), async () => {
      try { await withMutantDir({ edits: [MUTANTS[MUT]], prefix: 'tabs-mut' }, run); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message.slice(0, 300) }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await run();
})().then(() => process.exit(0), (e) => { console.error('guided-tab-distinct-check FAILED\n - ' + (e && e.stack || e)); process.exit(1); });
