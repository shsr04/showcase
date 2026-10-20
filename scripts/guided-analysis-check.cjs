#!/usr/bin/env node
'use strict';
// Note: C-029 AC3 / C-017 AC1,2,5 / C-018 AC2,6 (A25, A41): profiles as data, one read-only evaluator, limits, second target and profile without code change, forecast margin and plan identity.
// Note: evidence class Simulation verified (worker files in Node) plus Source inspected (literal scan). Usage: node scripts/guided-analysis-check.cjs [--mutate=NAME]
// Note: mutants: thalia-hardcoded | threshold-constant | local-grade-releases | evaluate-writes-source | margin-wrong | plan-id-always-required
const fs = require('node:fs');
const path = require('node:path');
const mutate = require('./lib/mutate.cjs');
const { boot } = require('./lib/analysis-fixtures.cjs');

const MUTANTS = ['thalia-hardcoded', 'threshold-constant', 'local-grade-releases', 'evaluate-writes-source', 'margin-wrong', 'plan-id-always-required'];
const SRC = '94b-ops-analysis.js';
const SRC_DEF = "{ id: 'fx.mut', kind: 'actor', external: true, inputs: [], output: { kind: 'x', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' }, clockClass: 'plate' }";
const EDITS = {
  'thalia-hardcoded': [[SRC, "(m.calibrationRole === 'target' && m.class === p.class)", "(m.calibrationRole === 'target' && m.target === 'thalia')"]],
  'threshold-constant': [[SRC, 'fin(m.quality) ? m.quality < p.qualityMin : true', 'fin(m.quality) ? m.quality < 0.55 : true']],
  'local-grade-releases': [[SRC, "const verdict = anyMismatch ?", "if (allSupported && O.sources) { O.sources.define(" + SRC_DEF + "); O.sources.produce('fx.mut', O.clock.t, () => ({ title: 'reply', frames: [{ ordinal: 1, kind: 'text', text: 'released' }] })); }\n    const verdict = anyMismatch ?"]],
  'evaluate-writes-source': [[SRC, "const verdict = anyMismatch ?", "if (O.sources && !O.sources.source('fx.mut')) O.sources.define(" + SRC_DEF + ");\n    const verdict = anyMismatch ?"]],
  'margin-wrong': [[SRC, 'if (!(first - out.receivedAt > p.timingMarginS)) {', 'if (!(first - out.receivedAt >= p.timingMarginS)) {']],
  'plan-id-always-required': [[SRC, 'if (refId) {', 'if (true) {']],
};

async function body(directory) {
  const fails = [];
  const ok = (c, label, d) => { if (!c) fails.push(label + (d === undefined ? '' : ' :: ' + JSON.stringify(d).slice(0, 1100))); };
  const F = await boot(directory);
  const { O } = F;
  const A = O.analysis;
  if (!A || !A.evaluate || !A.profiles || !O.flight.addModel) return ['API missing: O.analysis / O.flight.addModel'];
  const dir = directory || path.join(__dirname, '../public/endurance/js');
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const outside = (text, begin, end) => { const i = text.indexOf(begin), j = text.indexOf(end); return i < 0 || j < 0 ? text : text.slice(0, i) + text.slice(j); };

  // Note: 1 profiles are data; thresholds are generated text.
  const P = A.profiles().find((p) => p.id === 'limb-point');
  ok(P && P.qualityMin === 0.55 && P.minSamples === 2 && P.consistencySigma === 2 && P.sourcePeriodS === 2400 && P.sourceWindowS === 360 && P.timingMarginS === 2 && P.calibration.before && P.calibration.after, 'scenario profile row holds the thresholds as data', P);
  const th = A.thresholds('limb-point') || [];
  ok(th.some((r) => /0\.55/.test(r.text)) && th.some((r) => /2400/.test(r.text)), 'threshold text is generated from the profile', th);
  const a94 = outside(read(SRC), 'SCENARIO DATA begin analysis-profiles', 'SCENARIO DATA end analysis-profiles');
  const f85 = outside(read('85-ops-flight.js'), 'SCENARIO DATA begin target-models', 'SCENARIO DATA end target-models');
  ok(!/\b0\.55\b/.test(a94) && !/thalia/i.test(a94), 'analysis mechanism holds no 0.55 and no target name');
  ok(!/thalia/i.test(f85.split('\n').filter((l) => /observationText|measureExposure|measurementText|addModel/.test(l)).join('\n')) && !/OBS\.thalia|thalia:\s*\(c\)/.test(read('86-ops-content.js')), 'no thalia prose or literal in the observation producer');

  // Note: 2 Thalia profile: good set supported; every poor case is inconclusive with its limiting condition; mismatch and unavailable are distinct.
  const e0 = F.epoch();
  const set = (q, o = {}) => [F.exposure('deep_field', e0 - 100, 0.9), F.exposure('thalia', e0 + 10, q, o), F.exposure('thalia', e0 + 60, 0.9), F.exposure('deep_field', e0 + 120, 0.9)];
  const good = set(0.9);
  const hStart = F.hash();
  const dg = A.evaluate('limb-point', good);
  ok(F.hash() === hStart, 'the first supported evaluation changes no source, dataset or offer');
  ok(dg.verdict === 'supported' && dg.samples.valid === 2 && dg.groups[0].result && Math.abs(dg.groups[0].result.value - 1.8) < 1.5, 'good bracketed pair is supported', [dg.verdict, dg.reasons]);
  ok(good.every((id) => dg.inputs.some((i) => i.ref === 'record:' + id && i.contentId === O.records.get(id).contentId)) && dg.origin.kind === 'derived' && dg.origin.inputs.length === 4 && Object.isFrozen(dg), 'derived record carries input content ids and is frozen', dg.inputs);
  const poor = A.evaluate('limb-point', set(0.3));
  ok(poor.verdict === 'inconclusive' && poor.limits.some((l) => l.kind === 'quality' && l.measured === 0.3 && l.limit === 0.55), 'poor plate: inconclusive with measured and limiting quality', poor.limits);
  const part = A.evaluate('limb-point', set(0.9, { partial: true }));
  ok(part.verdict === 'inconclusive' && part.limits.some((l) => l.kind === 'partial'), 'partial exposure: inconclusive with the partial limit', part.limits);
  const nocal = A.evaluate('limb-point', good.slice(1, 3));
  ok(nocal.verdict === 'inconclusive' && nocal.reasons.some((r) => r.code === 'calibration-missing'), 'no calibration exposure: inconclusive', nocal.reasons);
  const late = (() => { const t = e0 + 1000; return A.evaluate('limb-point', [F.exposure('deep_field', t - 100, 0.9), F.exposure('thalia', t, 0.9), F.exposure('thalia', t + 50, 0.9), F.exposure('deep_field', t + 120, 0.9)]); })();
  ok(late.verdict === 'inconclusive' && late.limits.some((l) => l.kind === 'source-window' && l.limit === 360), 'outside the source window: inconclusive', late.limits);
  const few = A.evaluate('limb-point', [good[0], good[1], good[3]]);
  ok(few.verdict === 'inconclusive' && few.limits.some((l) => l.kind === 'samples' && l.measured === 1 && l.limit === 2), 'one valid exposure of two: inconclusive', few.limits);
  const mism = A.evaluate('limb-point', [good[0], F.exposure('thalia', e0 + 20, 0.9, { value: 9, sigma: 0.3 }), F.exposure('thalia', e0 + 70, 0.9, { value: 9.1, sigma: 0.3 }), good[3]]);
  ok(mism.verdict === 'mismatched', 'values far from the target reference: mismatched', [mism.verdict, mism.reasons]);
  ok(A.evaluate('nope', good).verdict === 'unavailable' && A.evaluate('limb-point', ['no.such']).verdict === 'unavailable', 'unknown profile or record: unavailable');
  const lost = F.exposure('thalia', e0 + 30, 0.9); O.records.get(lost).copies[0].ok = false;
  const dl = A.evaluate('limb-point', [lost]);
  ok(dl.verdict === 'unavailable' && dl.reasons.some((r) => r.code === 'record-lost'), 'lost record: unavailable', dl.reasons);
  const fake = F.exposure('thalia', e0 + 40, 0.9); O.records.get(fake).data.measurements[0].value = 1.8;
  ok(A.evaluate('limb-point', [fake]).reasons.some((r) => r.code === 'record-unverified'), 'edited record content is refused');

  // Note: 3 a second compatible target and a second profile row evaluate with no code change.
  const m2 = O.flight.addModel({ id: 'calliope_night', label: 'Plate', title: 'night side patch', role: 'target', class: 'point-source', profile: 'fx-loose', quantity: 'patch_position', unit: 'px', truth: 3.1 });
  const p2 = A.addProfile({ id: 'fx-loose', class: 'point-source', calibration: { before: false, after: false, maxAgeS: null }, minSamples: 1, qualityMin: 0.3, sigmaMax: 3, consistencySigma: 3, sourcePeriodS: null, sourceWindowS: null, timingMarginS: 1, uncertaintyModel: { kind: 'exposure', baseSigma: 0.2, refDurationS: 40, minDurationS: 5, pointingRefDeg: 0.05, qualityFloor: 0.3, instrumentFactor: {} } });
  ok(m2.ok && p2.ok && A.profiles().some((p) => p.id === 'fx-loose'), 'second model and profile registered through the API', [m2, p2]);
  const n1 = F.exposure('calliope_night', e0 + 15, 0.4);
  const d2 = A.evaluate('fx-loose', [n1]);
  ok(d2.verdict === 'supported' && d2.groups[0].target === 'calliope_night', 'second target under second profile is supported', [d2.verdict, d2.reasons, d2.limits]);
  const d3 = A.evaluate('limb-point', [n1]);
  ok(d3.verdict === 'inconclusive' && d3.limits.some((l) => l.kind === 'quality' && l.limit === 0.55), 'same exposure under the stricter profile is inconclusive (threshold from the profile)', d3.limits);
  const cen = O.audit.census();
  ok(cen.categories.analysis && cen.categories.analysis.violations.length === 0 && cen.categories.analysis.count >= 2, 'analysis profiles are audited with zero violations', cen.categories.analysis);

  // Note: 4 read only: no source, offer, dataset, release or flag changes; evaluation is repeatable.
  const extraSet = set(0.9);
  const h0 = F.hash(), nrec = O.records.list().length;
  const rel0 = JSON.stringify(O.campaign && O.campaign.released ? O.campaign.released() : null);
  const flags0 = JSON.stringify(O.campaign && O.campaign.state ? O.campaign.state() : null);
  const r1 = A.evaluate('limb-point', good), r2 = A.evaluate('limb-point', good);
  A.evaluate('limb-point', extraSet);
  ok(F.hash() === h0, 'evaluate leaves sources, datasets and offers unchanged');
  ok(O.records.list().length === nrec && JSON.stringify(O.campaign && O.campaign.released ? O.campaign.released() : null) === rel0 && JSON.stringify(O.campaign && O.campaign.state ? O.campaign.state() : null) === flags0, 'evaluate adds no record and no release or flag');
  ok(r1.contentId === r2.contentId, 'same inputs give the same derived content id');
  ok(typeof A.keep(r1) === 'string' && F.hash() === h0 && A.results().length === 1, 'keeping the derived record touches no source data');

  // Note: 5 forecast margin: receipt before acquisition by MORE than the profile margin (2 s); boundary 2.0 late, 2.1 prospective; the G-2 uncertainty is separate.
  const t1 = e0 + 10;
  const spec = (extra) => ({ predictions: [{ subject: 'thalia', quantity: 'limb_point_position', window: { start: t1 - 5, end: t1 + 100 }, value: 1.8, sigma: 0.5 }], references: extra || {} });
  const fcAt = (lead, extra) => F.forecast(spec(extra), t1 - lead - 5, t1 - lead, 'm' + lead + JSON.stringify(extra || {}));
  const stateOf = (rec) => { const d = A.evaluate('limb-point', good, [rec.id]); return d.forecasts[0]; };
  const f21 = stateOf(fcAt(2.1)), f20 = stateOf(fcAt(2.0)), f50 = stateOf(fcAt(50));
  ok(f21.state === 'matched' && f50.state === 'matched', 'forecast received 2.1 s and 50 s before the exposure is prospective', [f21, f50]);
  ok(f20.state === 'late' && f20.marginS === 2, 'forecast received exactly 2.0 s before is late (margin from the profile)', f20);
  ok(A.evaluate('limb-point', good, [fcAt(50).id]).prospective === true && A.profiles().find((p) => p.id === 'limb-point').timingMarginS === 2 && O.sources.clockClasses()['g2.ingress'] !== 2, 'prospective flag set; the 2 s ship margin is not the G-2 uncertainty', O.sources.clockClasses());

  // Note: 6 plan identity only when the forecast references a plan.
  const P0 = O.prog;
  const leaf = (name) => `PROCEDURE ${name}\n\nSETTINGS\n  scope : SCI_OBS  = science.telescope\n  archive : RX_STORE = records.observatory_plates\n  target : ENUM = thalia\n\nSTEPS\n  010  scope.observe\n         target = target\n         duration = 40 s\n         destination = archive\nEND\n`;
  for (const nm of ['an_plan_a', 'an_plan_b']) P0.install({ id: nm, name: nm, text: leaf(nm), host: 'ctl.science', subsystem: 'science' });
  const ranOp = (nm) => { const before = new Set(O.op.list().map((o) => o.id)); P0.run(nm, null, {}); O.advance(3, 150); return O.op.list().find((o) => !before.has(o.id) && o.origin && o.origin.lineage); };
  const opA = ranOp('an_plan_a'), opB = ranOp('an_plan_b');
  const plA = O.plans.freeze(P0.plan('an_plan_a'));
  const inputsOf = (op) => [{ ref: 'op:' + op.id, kind: 'op', device: op.device, member: op.member, args: JSON.parse(JSON.stringify(op.args)), lineage: JSON.parse(JSON.stringify(op.origin.lineage)) }];
  const tgtSet = (op) => [F.exposure('thalia', e0 + 10, 0.9, { inputs: inputsOf(op) }), F.exposure('thalia', e0 + 60, 0.9)];
  void tgtSet;
  const mkSet = (op) => { const a = F.exposure('thalia', e0 + 10, 0.9, { inputs: inputsOf(op) }); return [good[0], a, good[2], good[3]]; };
  const fRef = F.forecast(spec({ planId: plA.planId }), t1 - 60, t1 - 55, 'ref');
  const fNo = F.forecast(spec(), t1 - 61, t1 - 56, 'noref');
  const dOk = A.evaluate('limb-point', mkSet(opA).filter((x, i) => i !== 2), [fRef.id]);
  const dBad = A.evaluate('limb-point', mkSet(opB).filter((x, i) => i !== 2), [fRef.id]);
  ok(dOk.forecasts[0].plan.required && dOk.forecasts[0].plan.match === true && dOk.forecasts[0].state === 'matched', 'referenced plan identity matches the real execution lineage', dOk.forecasts[0]);
  ok(dBad.forecasts[0].state === 'mismatched' && dBad.forecasts[0].plan.match === false, 'a different program lineage does not satisfy the referenced plan', dBad.forecasts[0]);
  const dNo = A.evaluate('limb-point', good, [fNo.id]);
  ok(dNo.forecasts[0].state === 'matched' && dNo.forecasts[0].plan.required === false, 'a forecast without a plan reference needs no plan identity', dNo.forecasts[0]);
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok analysis check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'an-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
