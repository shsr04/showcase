#!/usr/bin/env node
'use strict';
// Note: science3: the forecast comparison panel is reachable by ordinary play (stored observation + received forecast) without keep; compareManeuver covers eclipse and observation windows.
// Note: evidence class Simulation verified on the worker files in Node. Usage: node scripts/guided-forecast-reach-check.cjs [--mutate=NAME | --mutate=__list__]
// Note: mutants: comparison-needs-keep | evaluate-writes-source-on-view | pair-by-title | eclipse-window-dropped
const mutate = require('./lib/mutate.cjs');
const { boot } = require('./lib/analysis-fixtures.cjs');

const MUTANTS = ['comparison-needs-keep', 'evaluate-writes-source-on-view', 'pair-by-title', 'eclipse-window-dropped'];
const EDITS = {
  'comparison-needs-keep': [['94e-ops-science.js', 'for (const pr of eligiblePairs()) {', 'for (const pr of []) {']],
  'evaluate-writes-source-on-view': [['94b-ops-analysis.js', "    const finish = (verdict, extra) => {\n", "    const finish = (verdict, extra) => {\n      if (!O.sources.source('leak.src')) O.sources.define({ id: 'leak.src', kind: 'actor', external: true, inputs: [], output: { kind: 'forecast', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' }, clockClass: 'g2.ingress' });\n"]],
  'pair-by-title': [['94e-ops-science.js', 'forecasts.filter((x) => compatible(x.f, e.ms))', "forecasts.filter((x) => e.ms.some((m) => String(x.r.title).includes(m.target)))"]],
  'eclipse-window-dropped': [['85-ops-flight.js', 'const eclB = eclipsesUnder(stateAt, t, horizon), eclA = eclipsesUnder(after, t, horizon);', 'const eclB = [], eclA = [];']],
};

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1800))); };
  const F = await boot(directory);
  const { O, w } = F;
  const S = O.science;
  if (!S || !S.comparisons || !S.eligiblePairs || !O.flight.compareManeuver) { w.close(); return ['API missing: O.science.comparisons/eligiblePairs or O.flight.compareManeuver']; }
  const text = (rows) => rows.map((r) => r.label + ': ' + r.value).join(' | ');
  // Note: world state the view must not change: sources, datasets, offers, the persisted snapshot (incl. releases, flags) and the record count.
  const stateHash = () => O.ident.contentId({ fx: F.hash(), snap: O.persist.snapshot(), recs: O.records.list().length });
  // Note: every view call is wrapped: the world hash before and after it must be equal (sources, datasets, offers, snapshot, record count).
  const rawComparisons = S.comparisons;
  const viewed = () => { const a = stateHash(), r = rawComparisons(), b = stateHash(); ok(a === b, 'a comparisons() view call writes nothing (state hash before = after)', [a, b]); return r; };
  let evals = 0;
  const realEval = O.analysis.evaluate;
  O.analysis.evaluate = function () { evals++; return realEval.apply(this, arguments); };

  // Note: 1 no records: the absent wording, nothing kept.
  const c0 = viewed();
  ok(c0.length === 1 && c0[0].id === null && /No independent forecast/.test(text(c0[0].rows)), 'without records the panel shows the absent wording', c0);

  // Note: 2 a real observation record through the flight measure path, no forecast: evidence row plus absent forecast row.
  const e0 = F.epoch(), t1 = e0 + 10;
  F.exposure('deep_field', e0 - 100, 0.9);
  F.exposure('thalia', t1, 0.9); F.exposure('thalia', e0 + 60, 0.9);
  F.exposure('deep_field', e0 + 120, 0.9);
  const c1 = viewed();
  ok(c1.length === 1 && c1[0].id !== null && /Evidence/.test(text(c1[0].rows)) && /No independent forecast/.test(text(c1[0].rows)), 'an observation without any forecast shows evidence and the absent forecast row', c1);

  // Note: 3 forecasts: a mismatching-titled compatible one, an incompatible one titled after the target, a late one and a contradicting one.
  const pred = (v, subject) => ({ predictions: [{ subject: subject || 'thalia', quantity: 'limb_point_position', window: { start: t1 - 5, end: t1 + 100 }, value: v, sigma: 0.5 }], references: {} });
  const absRec = F.forecast(pred(1.8, 'other_target'), t1 - 500, t1 - 400, 'thalia-abs');
  const c2 = viewed();
  ok(c2.length === 1 && /No independent forecast/.test(text(c2[0].rows)) && !/received in time|too late|contradicts/.test(text(c2[0].rows)), 'a forecast for another subject is not paired (even with the target name in its title)', c2.map((c) => text(c.rows)));
  const okRec = F.forecast(pred(1.8), t1 - 500, t1 - 400, 'ok');
  const lateRec = F.forecast(pred(1.8), t1 - 30, t1 - 1, 'late');
  const misRec = F.forecast(pred(9), t1 - 500, t1 - 400, 'mis');
  const c3 = viewed();
  const t3 = c3.map((c) => text(c.rows));
  ok(c3.length === 3, 'three compatible forecasts give three comparisons', t3);
  ok(t3.some((x) => /received in time/.test(x) && /Receipt margin/.test(x)), 'a matched forecast row shows the receipt margin without keep', t3);
  ok(t3.some((x) => /received too late/.test(x)), 'a late forecast row appears without keep', t3);
  ok(t3.some((x) => /contradicts/.test(x) && /forecast-value-mismatch/.test(x)), 'a mismatched forecast row carries its reason without keep', t3);
  ok(new Set(t3).size === 3, 'the three outcomes are three different rows');
  ok(c3.every((c) => /Evidence/.test(text(c.rows))), 'every comparison has its evidence row');
  // Note: each comparison equals a direct evaluate of the same pair (rows come from the real evaluator).
  const pairs = S.eligiblePairs();
  const okPair = pairs.find((p) => p.forecastIds[0] === okRec.id);
  const direct = okPair ? realEval('limb-point', okPair.ids, [okRec.id]) : { id: null, verdict: null };
  ok(c3.some((c) => c.id === direct.id && c.verdict === direct.verdict), 'a live comparison has the id and verdict of the direct evaluate', [c3.map((c) => [c.id, c.verdict]), direct.id, direct.verdict]);
  ok(O.analysis.results().length === 0, 'nothing was kept by the view (no keep call, results empty)', O.analysis.results().length);

  // Note: 4 read-only proof: sources, datasets, offers, snapshot and records are equal before and after the views (also after an unrelated record changes nothing).
  const h1 = stateHash();
  viewed(); viewed();
  ok(stateHash() === h1, 'repeated views write nothing (state hash equal)', null);
  ok(!O.sources.source('leak.src'), 'the view defined no source', O.sources.list().map((s) => s.id));

  // Note: 5 cache: same inputs are not evaluated again; a changed input is.
  viewed();
  const n0 = evals;
  viewed(); viewed();
  ok(evals === n0, 'unchanged inputs are served from the cache (no evaluate)', [n0, evals]);
  F.exposure('thalia', e0 + 90, 0.9);
  viewed();
  ok(evals > n0, 'a new observation record re-evaluates the pairs', [n0, evals]);

  // Note: 6 compareManeuver covers eclipse and observation windows from the flight model, read only.
  const fh = () => O.ident.contentId({ snap: O.persist.snapshot(), rev: O.flight.state().trajRev, ecl: O.flight.eclipse(), win: O.flight.windows(4), obs: O.flight.observable('thalia') });
  const m0 = fh();
  const cm = O.flight.compareManeuver({ direction: 'prograde', delta_v: 0.5 });
  const m1 = fh();
  ok(m0 === m1, 'compareManeuver with eclipse and observation windows writes nothing (hash before = after)', [m0, m1]);
  ok(cm.ok && cm.eclipses && cm.eclipses.before.length >= 1 && cm.eclipses.after.length >= 1, 'compareManeuver lists eclipses before and after the burn', cm.eclipses);
  const ecl = O.flight.eclipse();
  ok(cm.eclipses && cm.eclipses.before.length && Math.abs(cm.eclipses.before[0].open - ecl.entry) < 1, 'the first eclipse before the burn is the model entry time', [cm.eclipses && cm.eclipses.before[0], ecl.entry]);
  ok(cm.change && Math.abs(cm.change.eclipseFirstShiftS) > 0.5, 'the post-burn trajectory moves the first eclipse entry', cm.change);
  const th = cm.observations && cm.observations.find((o) => o.target === 'thalia');
  ok(th && th.before.length >= 2 && th.after.length >= 2 && th.instrument === 'science.telescope', 'observation windows of a target model are listed before and after', th);
  ok(th && th.after[0].open !== th.before[0].open, 'the post-burn trajectory moves the first observation window', th && [th.before[0], th.after[0]]);
  const rows = S.maneuverRows(cm);
  ok(rows.some((r) => r.label === 'Eclipse') && rows.some((r) => r.label === 'Observation thalia'), 'manoeuvre rows show eclipse and observation windows', text(rows));
  w.close();
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok forecast reach check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'fcr-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
