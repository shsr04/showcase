#!/usr/bin/env node
'use strict';
// Note: C-029 AC3 / C-018 (A24, A39): a forecast is an independent immutable received dataset; late, mismatched and absent forecasts stay distinct; copies keep the content id.
// Note: evidence class Simulation verified; the forecast producer is a fixture (no forecast producer exists in the shipped scenario). Usage: node scripts/guided-forecast-check.cjs [--mutate=NAME]
// Note: mutants: forecast-from-local-schedule | mutable-payload | copy-changes-contentId-forecast | late-accepted
const mutate = require('./lib/mutate.cjs');
const { boot } = require('./lib/analysis-fixtures.cjs');

const MUTANTS = ['forecast-from-local-schedule', 'mutable-payload', 'copy-changes-contentId-forecast', 'late-accepted'];
const EDITS = {
  'forecast-from-local-schedule': [['94b-ops-analysis.js', "if (!(rec.origin && rec.origin.kind === 'received' && rec.origin.external === true)) {", 'if (false) {']],
  'mutable-payload': [['94a-ops-source.js', 'const frames = ds.frames;', 'const frames = src && src.model ? runModel(src, t).frames : ds.frames;']],
  'copy-changes-contentId-forecast': [['94a-ops-source.js', 'const contentId = complete ? ds.contentId : partialId;', 'const contentId = complete ? O.ident.contentId({ c: ds.contentId, h: rc.holder }) : partialId;']],
  'late-accepted': [['94b-ops-analysis.js', 'if (!(first - out.receivedAt > p.timingMarginS)) {', 'if (false) {']],
};

async function body(directory) {
  const fails = [];
  const ok = (c, label, d) => { if (!c) fails.push(label + (d === undefined ? '' : ' :: ' + JSON.stringify(d).slice(0, 700))); };
  const F = await boot(directory);
  const { O } = F;
  const A = O.analysis;
  if (!A || !A.forecastFrame || !O.sources) return ['API missing: O.analysis.forecastFrame / O.sources'];
  const e0 = F.epoch(), t1 = e0 + 10;
  const good = [F.exposure('deep_field', e0 - 100, 0.9), F.exposure('thalia', t1, 0.9), F.exposure('thalia', e0 + 60, 0.9), F.exposure('deep_field', e0 + 120, 0.9)];
  const pred = (v, subject) => ({ predictions: [{ subject: subject || 'thalia', quantity: 'limb_point_position', window: { start: t1 - 5, end: t1 + 100 }, value: v, sigma: 0.5 }], references: {} });

  // Note: 1 a producer with an environment model; the payload is frozen at production and an onboard edit afterwards changes nothing.
  const fx = { v: 1.8 };
  O.sources.registerEnv('env.fx.expect', () => ({ v: fx.v }));
  O.sources.define({ id: 'fx.model', kind: 'environment', external: true, inputs: ['env.fx.expect'], output: { kind: 'forecast', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' }, clockClass: 'g2.ingress', model: (env) => ({ title: 'model forecast', frames: [A.forecastFrame(pred(env.read('env.fx.expect').v))] }) });
  const ds = O.sources.produce('fx.model', t1 - 600, null);
  const off = O.sources.offers(t1 - 600).find((o) => o.datasetId === ds.datasetId);
  fx.v = 9;
  O.records.add({ id: 'fx.local.rule', type: 'NOTE', title: 'local rule edit', data: { text: 'AT 20:40 changed' } });
  const rec = O.sources.deliver(off.offerId, { t: t1 - 300, holder: F.store, via: 'relay', contact: 'C-1', bytesReceived: off.bytes });
  const parsed = A.parseForecast(rec);
  ok(parsed.ok && parsed.predictions[0].value === 1.8, 'received payload is the production-time prediction, not the later onboard value', parsed);
  const d1 = A.evaluate('limb-point', good, [rec.id]);
  ok(d1.forecasts[0].state === 'matched' && d1.prospective === true && d1.forecasts[0].leadS > 2, 'frozen forecast matches the later measurement and is prospective', d1.forecasts[0]);
  O.records.add({ id: 'fx.local.rule2', type: 'NOTE', title: 'second local edit', data: { text: 'rule edited again' } });
  ok(A.evaluate('limb-point', good, [rec.id]).contentId === d1.contentId, 'a local edit after ingress does not change the evaluation');

  // Note: 2 copies keep the content id; a second holder or a verified copy gives the same forecast result.
  const rec2 = O.sources.deliver(off.offerId, { t: t1 - 290, holder: F.store2, via: 'relay', contact: 'C-2', bytesReceived: off.bytes });
  ok(rec2.contentId === rec.contentId && O.records.verify(rec2.id), 'a second delivery to another holder keeps the content id', [rec.contentId, rec2.contentId]);
  const d2 = A.evaluate('limb-point', good, [rec2.id]);
  ok(d2.forecasts[0].contentId === rec.contentId && d2.forecasts[0].state === 'matched', 'the copy yields the same forecast state', d2.forecasts[0]);

  // Note: 3 a forecast built from the local schedule is no forecast.
  const local = O.services.addRecord({ id: 'fx.local.forecast', type: 'NOTE', title: 'local plan forecast', data: { text: '\nFORECAST ' + O.ident.canon(pred(1.8)), frames: [{ ordinal: 1, kind: 'text', state: 'present', bytes: 10 }] }, copies: [{ store: F.store, ok: true, t: 0 }], provenance: { source: 'ship', t: t1 - 400 }, origin: { kind: 'produced', producer: 'ship.schedule', external: false }, producedAt: t1 - 400, receipts: [{ t: t1 - 400, complete: true, fraction: 1 }] });
  const dl = A.evaluate('limb-point', good, [local.id]);
  ok(dl.forecasts[0].state === 'absent' && dl.prospective === false && dl.forecasts[0].leadS === null, 'a locally produced schedule is not an independent forecast', dl.forecasts[0]);

  // Note: 4 late, mismatched and absent forecasts are different outcomes.
  const lateRec = F.forecast(pred(1.8), t1 - 30, t1 - 1, 'late');
  const dLate = A.evaluate('limb-point', good, [lateRec.id]);
  ok(dLate.forecasts[0].state === 'late' && dLate.prospective === false && dLate.verdict === 'supported', 'late forecast: late, not prospective, evidence itself unchanged', dLate.forecasts[0]);
  const misRec = F.forecast(pred(9), t1 - 500, t1 - 400, 'mis');
  const dMis = A.evaluate('limb-point', good, [misRec.id]);
  ok(dMis.forecasts[0].state === 'mismatched' && dMis.verdict === 'mismatched' && dMis.reasons.some((r) => r.code === 'forecast-value-mismatch'), 'contradicting forecast: mismatched', dMis.reasons);
  const absRec = F.forecast(pred(1.8, 'other_target'), t1 - 500, t1 - 400, 'abs');
  const dAbs = A.evaluate('limb-point', good, [absRec.id]);
  ok(dAbs.forecasts[0].state === 'absent' && dAbs.prospective === false, 'forecast about another subject: absent', dAbs.forecasts[0]);
  const dNone = A.evaluate('limb-point', good, []);
  ok(dNone.forecasts.length === 0 && dNone.prospective === false && dNone.verdict === 'supported', 'no forecast at all: not prospective, evidence still supported', dNone.verdict);
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok forecast check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'fc-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
