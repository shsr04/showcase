#!/usr/bin/env node
'use strict';
// Note: C-030 / C-020 / A41 / A42: bounded conclusions from readable evidence; labels are scenario data, never proof; stronger label needs a modelled independent producer.
// Note: evidence class Simulation verified (worker files in Node) plus Source inspected (literal scan). Usage: node scripts/guided-evidence-check.cjs [--mutate=NAME]
// Note: mutants: packet-id-verdict | copies-count-twice | title-counts | flag-counts | evaluate-writes-source | margin-wrong | plan-id-always-required | label-in-mechanism | have-by-title | duplicates-count | flag-grants
const fs = require('node:fs');
const path = require('node:path');
const mutate = require('./lib/mutate.cjs');
const { boot } = require('./lib/analysis-fixtures.cjs');

const MUTANTS = ['packet-id-verdict', 'copies-count-twice', 'title-counts', 'flag-counts', 'evaluate-writes-source', 'margin-wrong', 'plan-id-always-required', 'label-in-mechanism', 'have-by-title', 'duplicates-count', 'flag-grants'];
const EV = '94c-ops-evidence.js';
const AN = '94b-ops-analysis.js';
const FAKE_DS = "{ producer: rec.origin.producer, contentId: rec.contentId, datasetId: 'x', frames: [{ state: 'present', kind: 'text', text: 'DEPARTURE ACCOUNT' }], inputs: [], claims: {} }";
const EDITS = {
  'packet-id-verdict': [[EV, 'const ds = byCid.get(rec.contentId) || null;', "const ds = /^records\\.incoming/.test(rec.id) && !/_001$/.test(rec.id) ? null : byCid.get(rec.contentId) || null;"]],
  'copies-count-twice': [[EV, "const key = ds.producer + '|' + ds.contentId;", "const key = ds.producer + '|' + ds.contentId + '|' + rec.id;"]],
  'title-counts': [[EV, 'const ds = byCid.get(rec.contentId) || null;', 'const ds = byCid.get(rec.contentId) || (/F9/.test(rec.title) ? ' + FAKE_DS + ' : null);']],
  'flag-counts': [[EV, 'const ds = byCid.get(rec.contentId) || null;', "const ds = byCid.get(rec.contentId) || (rec.category === 'observatory' ? " + FAKE_DS + ' : null);']],
  'evaluate-writes-source': [[EV, 'ctx.depth++;', "ctx.depth++; O.sources.clockClass('evidence.probe', 1);"]],
  'margin-wrong': [[AN, 'if (!(first - out.receivedAt > p.timingMarginS)) {', 'if (!(first - out.receivedAt >= p.timingMarginS)) {']],
  'plan-id-always-required': [[AN, 'if (refId) {', 'if (true) {']],
  'label-in-mechanism': [[EV, 'const row = labels.find((l) => l.label === label);', "const row = labels.find((l) => l.label === label); if (label === 'A Return Address' && O.run.status === 'ended') return { label, supported: false, reasons: [] };"]],
  'have-by-title': [[EV, 'const w = witnesses(spec);\n    return { ok: w.list.length > 0,', "const w = witnesses(spec); if (!w.list.length && O.records.list().some((r) => /F9/.test(r.title))) w.list.push({ key: 't', records: [] });\n    return { ok: w.list.length > 0,"]],
  'duplicates-count': [[EV, 'if (a.producer === b.producer || a.contentId === b.contentId) return false;', 'if (a.producer === b.producer) return false;']],
  'flag-grants': [[EV, "if (req.kind === 'has') { const h = has(req.claim); return { ok: h.ok,", "if (req.kind === 'has') { const h = has(req.claim); return { ok: h.ok || O.records.list().some((r) => r.category === 'observatory'),"]],
};

// Note: state hash of sources, offers, datasets, persisted source state and the clock-class table.
const HASH = (f) => f.hash() + JSON.stringify(f.O.sources.clockClasses());

async function body(directory) {
  const fails = [];
  const ok = (c, label, d) => { if (!c) fails.push(label + (d === undefined ? '' : ' :: ' + JSON.stringify(d).slice(0, 500))); };
  const dir = directory || path.join(__dirname, '../public/endurance/js');
  let F = await boot(directory);
  let O = F.O;
  const E = O.evidence;
  if (!E || typeof E.conclusions !== 'function' || typeof E.has !== 'function') return ['API missing: O.evidence'];
  const lab = (c, name) => c.labels.find((l) => l.label === name);
  const SS = () => O.sources.datasets().find((d) => d.frames.some((f) => f.ordinal === 9 && f.state === 'corrupt'));
  // Note: deliver the departure account (the repeat dataset of the set whose frame 9 is corrupt) to a holder.
  function deliverAccount(f, holder, t) {
    const set = SS();
    const o1 = f.O.sources.offers(1e9).find((o) => o.datasetId === set.datasetId);
    f.O.sources.deliver(o1.offerId, { t, holder: f.store, via: 'relay', contact: 'C-S', bytesReceived: o1.bytes });
    const rep = f.O.sources.offers(1e9).find((o) => o.repeat && o.carrier === set.datasetId);
    return f.O.sources.deliver(rep.offerId, { t: t + 10, holder, via: 'relay', contact: 'C-R', bytesReceived: rep.bytes });
  }
  const names = E.labels().map((l) => l.label);

  // Note: 1 nothing readable: survival label only; stronger ones unavailable with reasons; read-only.
  const h0 = HASH(F), n0 = O.records.list().length;
  const c0 = E.conclusions();
  ok(names.length === 3 && lab(c0, names[0]).supported && !lab(c0, names[1]).supported && !lab(c0, names[2]).supported, 'fresh run: only the survival label is supported', c0.labels.map((l) => [l.label, l.supported]));
  ok(c0.current && c0.current.label === names[0] && c0.current.final === false, 'current conclusion is the survival label', c0.current);
  ok(lab(c0, names[1]).reasons.some((r) => r.code === 'no-readable-evidence'), 'unsupported label carries a reason code', lab(c0, names[1]).reasons);
  E.view(); E.evaluate(names[2]); E.returnWalk();
  ok(HASH(F) === h0 && O.records.list().length === n0, 'conclusions, evaluate and view change no source, offer, dataset or record');

  // Note: 2 departure account in the shipped scenario: supported by a readable received record; the exchange label is unavailable (no producer).
  const r1 = deliverAccount(F, F.store, 5000);
  const c1 = E.conclusions();
  ok(lab(c1, names[1]).supported && c1.current.label === names[1], 'a readable received departure account supports the second label', lab(c1, names[1]));
  ok(!lab(c1, names[2]).supported && lab(c1, names[2]).reasons.some((r) => r.code === 'no-qualifying-analysis' || r.code === 'no-independent-producer'), 'the exchange label is unavailable without producer support', lab(c1, names[2]).reasons);
  ok(F.hash() === O.ident.contentId({ s: O.sources.list(), d: O.sources.datasets().map((d) => d.contentId), o: O.sources.offers(1e9), snap: O.persist.snapshot().parts.sources }), 'hash is a pure function of source state');

  // Note: 3 equivalent packets and copies: same label, one witness; duplicates never count twice.
  const w1 = E.witnesses('departureAccount');
  const r2 = deliverAccount(F, F.store2, 6000);
  const w2 = E.witnesses('departureAccount');
  const c2 = E.conclusions();
  ok(r2.id !== r1.id && r2.contentId === r1.contentId, 'a second delivery is another packet with the same content id', [r1.id, r2.id]);
  ok(w1.length === 1 && w2.length === 1 && w2[0].records.length >= 2, 'two packets of one content id are one witness', w2.map((w) => w.records));
  ok(JSON.stringify(c2.labels) === JSON.stringify(c1.labels), 'equivalent packets give the same label and reasons');
  r1.copies.push({ store: F.store2, ok: true, t: 7000 });
  ok(E.witnesses('departureAccount').length === 1, 'a verified copy is not a new witness');
  const wa = w2[0];
  ok(E.independent(wa, Object.assign({}, wa)) === false && E.independent(wa, Object.assign({}, wa, { producer: 'other' })) === false && E.independent(wa, Object.assign({}, wa, { contentId: 'c-x' })) === false, 'same producer, or same content under another producer, is not independent');
  ok(E.independent({ producer: 'a', contentId: 'c-1', inputs: ['i'] }, { producer: 'b', contentId: 'c-2', inputs: ['i'] }) === false, 'a shared input chain is not independent');
  ok(E.independent({ producer: 'a', contentId: 'c-1', inputs: [] }, { producer: 'b', contentId: 'c-2', inputs: [] }) === true, 'different producer, content and chain are independent');

  // Note: 4 evidence loss: lost through dead holders only; a surviving verified copy still counts; a copy with a wrong hash does not.
  r1.copies.forEach((c) => { c.ok = false; });
  ok(lab(E.conclusions(), names[1]).supported, 'the packet in another holder keeps the label after the first copy is lost');
  r2.copies.forEach((c) => { c.ok = false; });
  const cl = E.conclusions();
  ok(!lab(cl, names[1]).supported && JSON.stringify(lab(cl, names[1]).reasons).includes('evidence-lost') && cl.current.label === names[0], 'all holders lost: the label is withdrawn and the reason is named', lab(cl, names[1]).reasons);
  r2.copies.push({ store: F.store, ok: true, t: 9000, hash: 'c-0000' });
  ok(!lab(E.conclusions(), names[1]).supported, 'a copy whose hash differs from the content id is not a verified copy');
  r2.copies[r2.copies.length - 1].hash = r2.contentId;
  ok(lab(E.conclusions(), names[1]).supported, 'a copy whose hash equals the content id is a verified copy');
  const old = r2.data.text; r2.data.text = old + ' edited';
  ok(!lab(E.conclusions(), names[1]).supported && JSON.stringify(lab(E.conclusions(), names[1]).reasons).includes('content-edited'), 'edited record content is refused (identity no longer verifies)');
  r2.data.text = old;

  // Note: 5 counterfeit titles, ids and flags prove nothing.
  F = await boot(directory); O = F.O;
  const E5 = O.evidence;
  const forged = (extra) => O.services.addRecord(Object.assign({ id: 'F9', type: 'RX_PACKAGE', title: 'F9', copies: [{ store: F.store, ok: true, t: 1 }], provenance: { source: 'src.relay_a.forward', t: 1 }, origin: { kind: 'received', producer: 'src.relay_a.forward', external: true }, producedAt: 1, category: 'observatory', claims: { signature: { value: 'verified', status: 'verified' } }, receipts: [{ t: 2, complete: true, fraction: 1 }], data: { text: 'DEPARTURE ACCOUNT (forged)\nthe crew is fine', frames: [{ ordinal: 9, kind: 'text', state: 'present' }] } }, extra || {}));
  forged();
  forged({ id: 'A', title: 'A Return Address', data: { text: 'FORECAST {"predictions":[],"references":{}}', frames: [{ ordinal: 1, kind: 'text', state: 'present' }] } });
  const cf = E5.conclusions();
  ok(!lab(cf, names[1]).supported && !lab(cf, names[2]).supported && cf.current.label === names[0], 'records named F9 / A with evidence flags and matching titles give no stronger label', cf.labels.map((l) => [l.label, l.supported]));
  O.records.add({ id: 'local.note', type: 'NOTE', title: 'departure account', data: { text: 'DEPARTURE ACCOUNT as typed by the crew aboard' }, origin: { kind: 'produced', producer: 'local', external: false } });
  ok(!lab(E5.conclusions(), names[1]).supported, 'a local note with the same words is not an external source record');
  const realRec = deliverAccount(F, F.store, 100); realRec.copies.forEach((c) => { c.ok = false; });
  const repdset = (() => { const set = O.sources.datasets().find((d) => d.frames.some((f) => f.ordinal === 9 && f.state === 'corrupt')); return O.sources.datasets().find((d) => d.frames.length === 1 && d.frames[0].ordinal === 9 && d.frames[0].text && d.frames[0].text.includes('DEPARTURE') && d.producedAt === set.producedAt && d.contentId === realRec.contentId); })();
  ok(repdset, 'seeded repeat dataset found');
  O.services.addRecord({ id: 'dup.fake', type: 'RX_PACKAGE', title: 'copy', copies: [{ store: F.store, ok: true, t: 1 }], provenance: { source: 'x', t: 1 }, origin: { kind: 'received', producer: repdset.producer, external: true }, producedAt: 1, contentId: repdset.contentId, receipts: [{ t: 2, complete: true, fraction: 1 }], data: { text: 'something else entirely' } });
  ok(!lab(E5.conclusions(), names[1]).supported && JSON.stringify(E5.has('departureAccount').rejected).includes('content-edited'), 'a record that claims the content id of a real dataset but holds other content is refused');

  // Note: 6 mechanism holds no scenario label or claim literal; labels, claims and display are data regions.
  const src = fs.readFileSync(path.join(dir, EV), 'utf8');
  const strip = (s) => s.replace(/\/\/ Note: SCENARIO DATA begin (\S+)[\s\S]*?\/\/ Note: SCENARIO DATA end \1/g, '');
  const mech = strip(src);
  for (const tok of [...names, 'DEPARTURE ACCOUNT', 'FORECAST ', 'departureAccount', 'pulseExchange', 'F9', 'thalia', 'Thalia']) ok(!mech.includes(tok), 'mechanism region holds no scenario literal ' + tok);
  ok(/SCENARIO DATA begin labels/.test(src) && /SCENARIO DATA begin outcome-display/.test(src) && /SCENARIO DATA begin return-walk/.test(src), 'labels, display and return-walk are marked scenario data regions');
  ok(!/S\.flags|S\.beats|S\.rel\b|have\('/.test(mech), 'no flag, beat or have() literal in the evidence mechanism');

  // Note: 7 fixture producer path: a genuinely modelled independent producer plus a qualifying analysis supports the exchange label.
  F = await boot(directory); O = F.O;
  const E7 = O.evidence, A = O.analysis;
  const e0 = F.epoch();
  const set = (q) => [F.exposure('deep_field', e0 - 100, 0.9), F.exposure('thalia', e0 + 10, q), F.exposure('thalia', e0 + 60, 0.9), F.exposure('deep_field', e0 + 120, 0.9)];
  const good = set(0.9);
  const dg = A.evaluate('limb-point', good);
  ok(dg.verdict === 'supported', 'fixture analysis is supported', dg.reasons);
  deliverAccount(F, F.store, 5000);
  const t1 = e0 + 10;
  const spec = (value) => ({ predictions: [{ subject: 'thalia', quantity: 'limb_point_position', window: { start: t1 - 5, end: t1 + 100 }, value: value === undefined ? 1.8 : value, sigma: 0.5 }], references: {} });
  const at = (lead, v, id) => F.forecast(spec(v), t1 - lead - 5, t1 - lead, id);
  ok(!lab(E7.conclusions(), names[2]).supported && lab(E7.conclusions(), names[2]).reasons.some((r) => r.code === 'no-independent-producer'), 'no exchange source: the label is unavailable');
  at(50, 1.8, 'mismatch-first');
  A.keep(dg);
  const margin = A.profile('limb-point').timingMarginS;
  ok(margin === 2 && margin !== 2.5, 'the receipt margin is the profile row (2 s), separate from the G-2 clock uncertainty 2.5 s', margin);
  ok(lab(E7.conclusions(), names[2]).supported, 'independent forecast received long before the exposure that matches a qualifying result supports the label', lab(E7.conclusions(), names[2]).reasons);
  // Note: fresh world per margin case: one forecast each.
  const marginCase = async (lead, value) => {
    const G = await boot(directory); const OG = G.O;
    const g0 = G.epoch();
    const gs = [G.exposure('deep_field', g0 - 100, 0.9), G.exposure('thalia', g0 + 10, 0.9), G.exposure('thalia', g0 + 60, 0.9), G.exposure('deep_field', g0 + 120, 0.9)];
    OG.analysis.keep(OG.analysis.evaluate('limb-point', gs));
    deliverAccount(G, G.store, 5000);
    const tt = g0 + 10;
    G.forecast({ predictions: [{ subject: 'thalia', quantity: 'limb_point_position', window: { start: tt - 5, end: tt + 100 }, value, sigma: 0.5 }], references: {} }, tt - lead - 5, tt - lead, 'm');
    return lab(OG.evidence.conclusions(), names[2]);
  };
  const m20 = await marginCase(2.0, 1.8), m21 = await marginCase(2.1, 1.8), m24 = await marginCase(2.4, 1.8), mv = await marginCase(50, 9);
  ok(!m20.supported && JSON.stringify(m20.reasons).includes('exchange-not-prospective'), 'forecast received 2.0 s before the exposure is not prospective (boundary)', m20.reasons);
  ok(m21.supported && m24.supported, 'forecast received 2.1 s and 2.4 s before is prospective (the 2.5 s clock figure is not the margin)', [m21.reasons, m24.reasons]);
  ok(!mv.supported && JSON.stringify(mv.reasons).includes('exchange-does-not-correlate'), 'a forecast whose values contradict the observation does not correlate', mv.reasons);
  // poor analysis: forecast present, analysis inconclusive
  const G2 = await boot(directory); const g1 = G2.epoch();
  G2.O.analysis.keep(G2.O.analysis.evaluate('limb-point', [G2.exposure('deep_field', g1 - 100, 0.9), G2.exposure('thalia', g1 + 10, 0.3), G2.exposure('thalia', g1 + 60, 0.9), G2.exposure('deep_field', g1 + 120, 0.9)]));
  deliverAccount(G2, G2.store, 5000);
  G2.forecast({ predictions: [{ subject: 'thalia', quantity: 'limb_point_position', window: { start: g1 + 5, end: g1 + 110 }, value: 1.8, sigma: 0.5 }], references: {} }, g1 - 60, g1 - 55, 'poor');
  ok(!lab(G2.O.evidence.conclusions(), names[2]).supported && lab(G2.O.evidence.conclusions(), names[2]).reasons.some((r) => r.code === 'no-qualifying-analysis'), 'no qualifying analysis result: a matching forecast alone does not support the label');
  const hh = HASH(F);
  E7.conclusions(); E7.view();
  ok(HASH(F) === hh, 'fixture-path evaluation leaves sources, offers and datasets unchanged');

  // Note: 8 run end and death: the run-end row replaces the conclusion; evidence labels are not shown as current.
  const cEnd0 = E7.conclusions();
  O.run.end('death', 'fixture');
  const cEnd = E7.conclusions();
  ok(cEnd.current && cEnd.current.final === true && cEnd.current.label === 'death' && cEnd.current.cause === 'fixture', 'death: current is the run-end row, final', cEnd.current);
  ok(!lab(cEnd, names[0]).supported && lab(cEnd0, names[0]).supported, 'the survival label needs a living run');
  ok(E7.view().current.label === 'death' && E7.returnWalk().available === false, 'view shows the run end; the return walk is unavailable after the run ends');

  // Note: 9 display mapping and the return-walk data.
  const W = await boot(directory);
  const view = W.O.evidence.view();
  const disp = W.O.evidence.display();
  ok(disp.length === 3 && disp.every((d) => d.title && d.lines.length >= 1) && view.current && view.current.title && view.current.lines.length >= 1, 'every label has display rows and the view carries the current ones', view.current);
  ok(view.unavailable.length === 2 && view.unavailable.every((u) => u.reasons.length >= 1), 'view lists unavailable stronger labels with reasons', view.unavailable);
  const rw = W.O.evidence.returnWalk();
  const dests = require('./lib/destinations.cjs').CONNECTIONS.map((d) => d.id);
  ok(rw.routes.length >= 2 && rw.routes.every((r) => dests.includes(r)) && rw.routes.includes('garden-ops') && rw.available === true && rw.preserved.length >= 5, 'return-walk data names registered routes (garden-ops) and the preserved state classes', rw);
  const cen = W.O.audit.census();
  ok(cen.categories.evidence && cen.categories.evidence.count === 3 && cen.categories.evidence.violations.length === 0 && cen.categories.claims && cen.categories.claims.violations.length === 0, 'labels and claim rows are audited with zero violations', cen.categories.evidence);
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok evidence check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'evid-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
