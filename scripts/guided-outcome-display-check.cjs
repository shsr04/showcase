#!/usr/bin/env node
'use strict';
// Note: C-020 display side: the outcome display is data from O.evidence.outcomeModel only; flags, titles and saves do not change it.
// Note: evidence class Simulation verified (worker files in Node) plus Source inspected (UI wiring). Usage: node scripts/guided-outcome-display-check.cjs [--mutate=NAME]
// Note: mutants: display-from-flag | display-hides-unavailable-reason | display-writes-state | label-by-title
const fs = require('node:fs');
const path = require('node:path');
const mutate = require('./lib/mutate.cjs');
const { boot } = require('./lib/analysis-fixtures.cjs');

const MUTANTS = ['display-from-flag', 'display-hides-unavailable-reason', 'display-writes-state', 'label-by-title'];
const EV = '94c-ops-evidence.js';
const EDITS = {
  'display-from-flag': [[EV, 'const supported = c.labels.filter((x) => x.supported)', 'const supported = c.labels.filter((x) => x.supported || O.records.list().some((r) => r.evidence === true))']],
  'display-hides-unavailable-reason': [[EV, 'reasons: x.reasons.map(reasonText).filter(', 'reasons: [].filter(']],
  'display-writes-state': [[EV, 'const c = conclusions();\n    const disp', "const c = conclusions(); O.sources.clockClass('evidence.probe', 1);\n    const disp"]],
  'label-by-title': [[EV, 'const supported = c.labels.filter((x) => x.supported)', 'const supported = c.labels.filter((x) => x.supported || O.records.list().some((r) => /Return Address/.test(r.title)))']],
};
const HASH = (F) => F.hash() + JSON.stringify(F.O.sources.clockClasses());
// Note: 960x540 sanity: the panel is min(520px, 92vw) wide at 12px; about 6 px per character gives the wrap estimate.
const WRAP = Math.floor((520 - 64) / 6);

async function body(directory) {
  const fails = [];
  const ok = (c, label, d) => { if (!c) fails.push(label + (d === undefined ? '' : ' :: ' + JSON.stringify(d).slice(0, 500))); };
  const dir = directory || path.join(__dirname, '../public/endurance/js');
  const text = (E, m) => E.outcomeLines(m).map((l) => l.kind + ':' + l.text);
  let F = await boot(directory);
  let O = F.O, E = O.evidence;
  if (!E || typeof E.outcomeModel !== 'function' || typeof E.outcomeLines !== 'function') return ['API missing: O.evidence.outcomeModel / outcomeLines'];

  // Note: 1 live run: supported label with lines, stronger labels unavailable with readable reasons, return-walk instruction.
  const h0 = HASH(F);
  const m0 = E.outcomeModel();
  const t0 = text(E, m0);
  ok(HASH(F) === h0, 'outcomeModel and outcomeLines change no source, offer, dataset or clock class');
  ok(m0.state === 'live' && m0.current && m0.current.title && m0.supported.length === 1 && m0.supported[0].lines.length >= 1, 'live run shows the supported label with its lines', m0);
  ok(m0.unavailable.length === 2 && m0.unavailable.every((u) => u.title && u.reasons.length >= 1 && u.reasons.every((r) => r.length > 12 && !/^[a-z]+(-[a-z]+)+$/.test(r))), 'stronger labels are shown unavailable with readable reason text', m0.unavailable);
  ok(m0.returnWalk.available && m0.returnWalk.text.length > 20 && m0.returnWalk.routes.length >= 2, 'return-walk instruction is data from the engine', m0.returnWalk);
  ok(!m0.runEnd, 'a live run has no run-end row');
  // Note: shipped scenario: the exchange label is unavailable because no independent producer exists.
  const ret = m0.unavailable[m0.unavailable.length - 1];
  const needNoProducer = E.evaluate(E.labels()[2].label).reasons.some((r) => r.code === 'no-independent-producer' || r.code === 'label-unsupported');
  ok(needNoProducer && /independent/.test(ret.reasons.join(' ') + ' ' + m0.unavailable.map((u) => u.reasons.join(' ')).join(' ')), 'the shipped exchange label is unavailable because no independent producer exists', ret);
  const lines0 = E.outcomeLines(m0);
  ok(lines0.every((l) => l.text.length <= 240) && lines0.reduce((n, l) => n + Math.ceil(l.text.length / WRAP), 0) + lines0.filter((l) => l.kind === 'head').length <= 26, 'display fits the panel at 960x540 (wrapped line budget)', lines0.length);

  // Note: 2 departure account supported: second label shown supported; label names never shown.
  const set = O.sources.datasets().find((d) => d.frames.some((f) => f.ordinal === 9 && f.state === 'corrupt'));
  const o1 = O.sources.offers(1e9).find((o) => o.datasetId === set.datasetId);
  O.sources.deliver(o1.offerId, { t: 5000, holder: F.store, via: 'relay', contact: 'C-S', bytesReceived: o1.bytes });
  const rep = O.sources.offers(1e9).find((o) => o.repeat && o.carrier === set.datasetId);
  O.sources.deliver(rep.offerId, { t: 5010, holder: F.store, via: 'relay', contact: 'C-R', bytesReceived: rep.bytes });
  const m1 = E.outcomeModel();
  ok(m1.supported.length === 2 && m1.unavailable.length === 1 && m1.current && m1.current.title === m1.supported[1].title, 'a readable account moves the display to the second row', m1);
  const names = E.labels().map((l) => l.label);
  ok(!text(E, m1).some((t) => names.some((n) => t.includes(n))), 'internal label names are not shown');

  // Note: 3 counterfeit titles and flags do not change the display.
  const before = JSON.stringify(m0);
  F = await boot(directory); O = F.O; E = O.evidence;
  const forged = (extra) => O.services.addRecord(Object.assign({ id: 'F9', type: 'RX_PACKAGE', title: 'A Return Address', copies: [{ store: F.store, ok: true, t: 1 }], provenance: { source: 'src.relay_a.forward', t: 1 }, origin: { kind: 'received', producer: 'src.relay_a.forward', external: true }, producedAt: 1, evidence: true, claims: { signature: { value: 'verified', status: 'verified' } }, receipts: [{ t: 2, complete: true, fraction: 1 }], data: { text: 'DEPARTURE ACCOUNT (forged)\nthe crew is fine', frames: [{ ordinal: 9, kind: 'text', state: 'present' }] } }, extra || {}));
  forged();
  forged({ id: 'A', title: 'Departure Understood' });
  O.flags = Object.assign(O.flags || {}, { F9: true, 'A Return Address': true });
  ok(JSON.stringify(E.outcomeModel()) === before, 'forged titles, evidence flags and release flags leave the display unchanged', E.outcomeModel());

  // Note: 4 run end rows: death and ship loss; every label unavailable with the run-end reason; no walk back.
  const ends = {};
  for (const [outcome, cause] of [['death', 'test'], ['ship-loss', 'test']]) {
    const W = await boot(directory);
    W.O.run.end(outcome, cause);
    const m = W.O.evidence.outcomeModel();
    ends[outcome] = m;
    ok(m.state === 'ended' && m.runEnd && m.runEnd.title && m.runEnd.text && !m.current && m.supported.length === 0 && m.unavailable.length === 3, outcome + ': run-end row shown, no label supported', m);
    ok(m.unavailable.every((u) => u.reasons.length >= 1) && !m.returnWalk.available && /ended/.test(m.returnWalk.text), outcome + ': reasons shown and the walk back is unavailable', m);
  }
  ok(ends.death.runEnd.text !== ends['ship-loss'].runEnd.text && ends.death.runEnd.title !== ends['ship-loss'].runEnd.title, 'death and ship loss have distinct rows');

  // Note: 5 save and restore: the display after restore equals the display before.
  const W = await boot(directory);
  W.O.run.end('ship-loss', 'test');
  const snap = JSON.parse(JSON.stringify(W.O.persist.snapshot()));
  const R = await boot(directory);
  R.O.persist.restore(snap);
  ok(JSON.stringify(R.O.evidence.outcomeModel()) === JSON.stringify(W.O.evidence.outcomeModel()), 'display after save and restore equals the display before', R.O.evidence.outcomeModel());

  // Note: 6 source inspection: the UI reads only the model; no dispatch, no flags, no titles.
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const ui = read('70-ui.js'), tab = read('87-ops-ui.js');
  const i0 = ui.indexOf('function renderOutcome'), seg1 = ui.slice(i0, ui.indexOf('H.ui.renderOutcome', i0));
  const j0 = tab.indexOf('RENDER.outcome ='), seg2 = tab.slice(j0, tab.indexOf('RENDER.docindex', j0));
  for (const [n, s] of [['70-ui renderOutcome', seg1], ['87-ops-ui RENDER.outcome', seg2]]) {
    ok(s.length > 100 && /outcomeModel/.test(s) && /outcomeLines/.test(s), n + ' reads outcomeModel and outcomeLines');
    ok(!/dispatch|\.flags|\.title\b|S\.rel|have\(|\.reset|\.end\(|newAttempt|addRecord|\.deliver/.test(s), n + ' has no dispatch, flag, title or write');
  }
  ok(/renderOutcome\(\)/.test(ui.slice(ui.indexOf("kind === 'ended'"), ui.indexOf("kind === 'compat'"))), 'the ended screen calls renderOutcome');
  ok(/id="run-screen-outcome"/.test(fs.readFileSync(path.join(__dirname, '../public/endurance/index.html'), 'utf8')), 'index.html carries the outcome container');
  const rt = read('sim-worker-runtime.js') + read('96-ops-sim-host.js');
  ok((rt.match(/outcomeModel/g) || []).length >= 2, 'outcomeModel is bridged (host view list and worker READABLE)');
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok outcome display check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'outd-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
