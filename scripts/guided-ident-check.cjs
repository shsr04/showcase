#!/usr/bin/env node
'use strict';
// Note: C-026/C-027 foundation: content identity (O.ident), record schema normaliser, reception receipts and the audit census (O.audit).
// Note: evidence class Simulation verified on the candidate worker files; no browser.
// Usage: node scripts/guided-ident-check.cjs [--mutate=NAME]
// Note: mutants: unstable-id | packet-id-leak | reception-rewrites-producedAt | receipts-in-content | copy-changes-contentId | old-save-unnormalised | holders-persisted | census-hole-hidden
const assert = require('node:assert/strict');
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['unstable-id', 'packet-id-leak', 'reception-rewrites-producedAt', 'receipts-in-content', 'copy-changes-contentId', 'old-save-unnormalised', 'holders-persisted', 'census-hole-hidden'];
const CORE = '81-ops-core.js';
// Note: each edit breaks exactly one rule in a copy of the core file; anchors must appear once (replaceOnce enforces it).
const EDITS = {
  'unstable-id': [[CORE, 'Object.keys(v).sort()', 'Object.keys(v)']],
  'packet-id-leak': [[CORE, 'return { type: r.type, title: r.title, target: r.target === undefined ? null : r.target, data: r.data === undefined ? null : r.data };', 'return { id: r.id, type: r.type, title: r.title, target: r.target === undefined ? null : r.target, data: r.data === undefined ? null : r.data };']],
  'reception-rewrites-producedAt': [[CORE, 'rec.receipts.push(receipt);', 'rec.receipts.push(receipt); rec.producedAt = receipt.t;']],
  'receipts-in-content': [[CORE, 'return { type: r.type, title: r.title, target: r.target', 'return { receipts: r.receipts, type: r.type, title: r.title, target: r.target']],
  'copy-changes-contentId': [[CORE, 'return { type: r.type, title: r.title, target: r.target', 'return { copies: r.copies, type: r.type, title: r.title, target: r.target']],
  'old-save-unnormalised': [[CORE, 'const e = ops.records.normalise(Object.assign({ type: \'RECORD\', title: r.id, data: null, copies: [], provenance: {} }, r));', 'const e = Object.assign({ type: \'RECORD\', title: r.id, data: null, copies: [], provenance: {}, receipts: [], claims: {}, origin: {}, revision: 1 }, r);']],
  'holders-persisted': [[CORE, "{ enumerable: false, configurable: true, get() { return holdersOf(this); } }", "{ enumerable: true, configurable: true, get() { return holdersOf(this); } }"]],
  'census-hole-hidden': [[CORE, 'if (miss.length) violations.push({ id: idOf(it), missing: miss });', 'void miss;']],
};

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 200))); };
  const mk = async () => { const w = createSimulation({ seed: 7, directory }); await w.init(); return w.sandbox.H.ops; };
  const O = await mk();
  const O2 = await mk();
  const I = O.ident;
  if (!I || !O.audit || !O.records.normalise) return ['API missing: ident/audit/normalise'];

  // Note: 1 stable identity: key order and fresh simulations do not change it.
  ok(I.contentId({ a: 1, b: [1, 2], c: { x: 1, y: 2 } }) === I.contentId({ c: { y: 2, x: 1 }, b: [1, 2], a: 1 }), 'contentId independent of key order');
  ok(I.contentId({ a: 1 }) === O2.ident.contentId({ a: 1 }), 'contentId equal across simulations');
  ok(I.contentId({ a: 1 }) !== I.contentId({ a: 2 }) && I.contentId([1, 2]) !== I.contentId([2, 1]), 'contentId distinguishes content');
  ok(/^[0-9a-f]{32}$/.test(I.hash('x')), 'hash is 128-bit hex');

  // Note: 2 identity is independent of the record id (a packet id) and of copies/holders/receipts.
  const data = { text: 'forecast row 1', n: 3 };
  const a = O.records.add({ id: 'T-A', type: 'X', title: 'ti', data, provenance: { source: 'src', t: -500 } });
  const b = O.records.add({ id: 'PKT-99', type: 'X', title: 'ti', data: { n: 3, text: 'forecast row 1' }, provenance: { source: 'src', t: -500 } });
  ok(a.contentId && a.contentId === b.contentId, 'same content under different record ids has one contentId', [a.contentId, b.contentId]);
  const idA = I.stableId('d', { producer: 'src', producedAt: -500, contentId: a.contentId, revision: 1 });
  ok(idA === I.stableId('d', { producer: 'src', producedAt: -500, contentId: b.contentId, revision: 1 }), 'stableId independent of record id');

  // Note: 3 reception appends a receipt only.
  const before = JSON.stringify({ p: a.producedAt, u: a.producedUncertaintyS, o: a.origin, c: a.contentId, r: a.revision, cl: a.claims });
  O.records.receive('T-A', { t: 12345, holder: 'stores.x', via: 'contact', contact: 'C1', uncertaintyS: 4, complete: false, fraction: 0.4, frames: { present: 2, corrupt: 1, missing: 3 } });
  const after = JSON.stringify({ p: a.producedAt, u: a.producedUncertaintyS, o: a.origin, c: a.contentId, r: a.revision, cl: a.claims });
  ok(before === after, 'reception leaves producedAt/origin/contentId/claims unchanged', [before, after]);
  ok(a.receipts.length === 1 && a.receipts[0].t === 12345 && a.receipts[0].fraction === 0.4, 'receipt recorded', a.receipts);
  ok(a.producedAt === -500, 'producedAt stays the production time');

  // Note: 4 receipts and copies are not content.
  ok(I.recordContentId(a) === a.contentId && O.records.verify('T-A'), 'receipts not in content identity');
  ok(!JSON.stringify(I.recordContent(a)).includes('receipts') && !JSON.stringify(I.recordContent(a)).includes('copies'), 'content subset names neither receipts nor copies');
  a.copies.push({ store: 'stores.other', ok: true, t: 1 });
  ok(I.recordContentId(a) === a.contentId && O.records.verify('T-A') && b.contentId === a.contentId, 'a new copy keeps contentId');
  a.data.text = 'edited';
  ok(O.records.verify('T-A') === false, 'edited content fails verify (identity frozen at production)');

  // Note: 5 old records (no new fields) normalise on read; idempotent; derived holders are not persisted.
  const old = O.records.add({ id: 'OLD-1', type: 'NOTE', title: 'old', data: 'text', copies: [{ store: 'stores.locker_a', ok: true }], provenance: { source: 'archive', t: -9000, note: 'n' }, evidence: true });
  ok(old.origin && ['historical', 'produced', 'received', 'derived', 'unknown'].includes(old.origin.kind) && old.origin.producer === 'archive' && old.origin.external === false, 'old record gets origin', old.origin);
  ok(old.producedAt === -9000 && old.revision === 1 && old.contentId && Array.isArray(old.receipts) && old.claims && typeof old.claims === 'object', 'old record gets producedAt/revision/contentId/receipts/claims');
  ok(old.producedUncertaintyS === null || Number.isFinite(old.producedUncertaintyS), 'uncertainty is a number or null (unknown)');
  const twice = JSON.stringify(O.records.normalise(JSON.parse(JSON.stringify(old))));
  const thrice = JSON.stringify(O.records.normalise(JSON.parse(twice)));
  ok(twice === thrice, 'normalise is idempotent (saved record reloads unchanged)');
  ok(Array.isArray(old.holders) && old.holders[0] && old.holders[0].store === 'stores.locker_a', 'holders derived from copies', old.holders);
  ok(!JSON.stringify(old).includes('"holders"') && !Object.keys(old).includes('holders'), 'holders are derived, never persisted');
  const nothing = O.records.add({ id: 'OLD-2', type: 'NOTE', title: 'bare' });
  ok(nothing.origin.kind === 'unknown' && nothing.producedAt === null && nothing.contentId, 'record with no provenance is unknown, not invented', nothing.origin);
  ok(Object.isFrozen(old.origin), 'origin is frozen');

  // Note: 6 audit census: shipped records and a hole.
  const cen = O.audit.census();
  ok(cen.categories.records && cen.categories.records.count >= 3 && cen.categories.records.violations.length === 0, 'records census has zero violations', cen.categories.records && cen.categories.records.violations.slice(0, 3));
  O.audit.register('probe', { list: () => [{ id: 'P1', origin: { kind: 'produced' } }, { id: 'P2' }], required: ['origin.kind'] });
  const cp = O.audit.census();
  ok(cp.categories.probe.count === 2 && cp.categories.probe.violations.length === 1 && cp.categories.probe.violations[0].id === 'P2' && cp.categories.probe.violations[0].missing[0] === 'origin.kind' && cp.violations >= 1, 'census reports a missing mandatory field', cp.categories.probe);
  ok(O.audit.categories().includes('records') && O.audit.categories().includes('probe'), 'categories listed');
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok ident check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'ident-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
