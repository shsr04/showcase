#!/usr/bin/env node
'use strict';
// Note: C-017/C-018 science2: forecast comparison rows from the real evaluator, real durations, read-only compareManeuver (state hash), margins for later transfers and exposure/calibration completion, UI wiring.
// Note: evidence class Simulation verified on the worker files; UI wiring source inspected only. Usage: node scripts/guided-science-ui-check.cjs [--mutate=NAME | --mutate=__list__]
// Note: mutants: forecast-row-from-local-schedule | compare-writes-state | margin-ignores-later-transfer | duration-hardcoded | exposure-check-dropped | ui-installed-dropped
const fs = require('node:fs');
const path = require('node:path');
const mutate = require('./lib/mutate.cjs');
const { boot } = require('./lib/analysis-fixtures.cjs');

const MUTANTS = ['forecast-row-from-local-schedule', 'compare-writes-state', 'margin-ignores-later-transfer', 'duration-hardcoded', 'exposure-check-dropped', 'ui-installed-dropped'];
const SCI = '94e-ops-science.js';
const EDITS = {
  'forecast-row-from-local-schedule': [[SCI, "rows.push({ label: 'Independent forecast', value: FORECAST_TEXT.absent, status: 'unknown' });\n      (d.forecasts", "rows.push({ label: 'Independent forecast', value: planView ? planView.trigger.display : FORECAST_TEXT.absent, status: 'unknown' });\n      (d.forecasts"], [SCI, "const pv = programId ? schedule(programId) : null;\n    return { derived, rows: comparisonRows(derived, pv) };", "const pv = programId ? schedule(programId) : null;\n    return { derived, rows: comparisonRows(derived, pv).map((r) => (r.label === 'Independent forecast' && /No independent/.test(r.value) && pv ? Object.assign({}, r, { value: pv.trigger.display }) : r)) };"]],
  'compare-writes-state': [['85-ops-flight.js', 'const t = O.clock.t;\n    const sim = simulateBurn(plan.start', 'const t = O.clock.t; traj.rev++;\n    const sim = simulateBurn(plan.start']],
  'margin-ignores-later-transfer': [[SCI, 'for (let i = 1; i < nTransfers; i++)', 'for (let i = 1; i < 1; i++)']],
  'duration-hardcoded': [[SCI, 'return { s: ops.reduce((a, o) => a + o.durationS, 0),', 'return { s: 40,']],
  'exposure-check-dropped': [[SCI, "id: 'exposures-complete-before-contact-closes'", "id: 'exposures-complete-before-contact-closes-off'"]],
  'ui-installed-dropped': [['87-ops-ui.js', 'safe(() => sci.installed(), [])', 'safe(() => sci.installedOff(), [])']],
};


const TERM = 'term.science.prog';
const HEAD = (name, extra) => `PROCEDURE ${name}\n\nSETTINGS\n  scope : SCI_OBS  = science.telescope\n  archive : RX_STORE = records.observatory_plates\n${extra || ''}\nSTEPS\n`;
const leafText = (name) => HEAD(name, '  target : ENUM = thalia\n  exposure : DURATION = 40 s\n') + '  010  scope.observe\n         target = target\n         duration = exposure\n         destination = archive\nEND\n';
const wrapText = (name, callee, args) => `PROCEDURE ${name}\n\nSETTINGS\n  target : ENUM = thalia\n  exposure : DURATION = 40 s\n\nSTEPS\n  010  RUN ${callee}\n${(args || ['target = target', 'exposure = exposure']).map((a) => '         ' + a + '\n').join('')}END\n`;
const ruleText = (name, trig, callee) => `RULE ${name}\n\nSETTINGS\n  gnc : FLT_CTL = flight.gnc\n  lead : DURATION = 25 min\n\nTRIGGER\n${trig.map((l) => '  ' + l + '\n').join('')}  REPEAT IGNORE\n\nSTEPS\n  010  RUN ${callee}\nEND\n`;

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1800))); };
  const F = await boot(directory);
  const { O, w } = F;
  const P = O.prog;
  const S = O.science;
  if (!S || !S.comparisonRows || !S.compare || !S.maneuvers || !S.comparisons || !S.acquisitionOps || !O.flight.compareManeuver || !O.flight.pendingPlans) { w.close(); return ['API missing: O.science.compare/comparisons/maneuvers/acquisitionOps or O.flight.compareManeuver/pendingPlans']; }
  const install = (name, text, kind, host) => { const r = P.install({ id: name, name, text, host: host || 'ctl.science', subsystem: host === 'ctl.comms' ? 'comms' : 'science', kind }); if (!r.ok) throw new Error('install ' + name + ' ' + JSON.stringify(r.diags && r.diags[0])); return name; };
  const text = (rows) => rows.map((r) => r.label + ': ' + r.value).join(' | ');

  // Note: 1 forecast rows come from the real evaluator output (late, mismatched, absent, matched stay distinct) and never from the local schedule.
  install('zz_leaf', leafText('zz_leaf'));
  install('zz_at', ruleText('zz_at', ['AT 20:40'], 'zz_leaf'));
  const e0 = F.epoch(), t1 = e0 + 10;
  const good = [F.exposure('deep_field', e0 - 100, 0.9), F.exposure('thalia', t1, 0.9), F.exposure('thalia', e0 + 60, 0.9), F.exposure('deep_field', e0 + 120, 0.9)];
  const pred = (v, subject) => ({ predictions: [{ subject: subject || 'thalia', quantity: 'limb_point_position', window: { start: t1 - 5, end: t1 + 100 }, value: v, sigma: 0.5 }], references: {} });
  const okRec = F.forecast(pred(1.8), t1 - 500, t1 - 400, 'ok');
  const lateRec = F.forecast(pred(1.8), t1 - 30, t1 - 1, 'late');
  const misRec = F.forecast(pred(9), t1 - 500, t1 - 400, 'mis');
  const absRec = F.forecast(pred(1.8, 'other_target'), t1 - 500, t1 - 400, 'abs');
  const cm = (rec) => S.compare('limb-point', good, rec ? [rec.id] : [], 'zz_at');
  const rOk = cm(okRec), rLate = cm(lateRec), rMis = cm(misRec), rAbs = cm(absRec), rNone = cm(null);
  ok(/received in time/.test(text(rOk.rows)) && /Receipt margin/.test(text(rOk.rows)), 'matched forecast row shows the receipt margin', text(rOk.rows));
  ok(/received too late/.test(text(rLate.rows)) && rLate.rows.some((r) => r.status === 'short'), 'late forecast row is marked short', text(rLate.rows));
  ok(/contradicts/.test(text(rMis.rows)) && /forecast-value-mismatch/.test(text(rMis.rows)), 'mismatched forecast row carries the reason code', text(rMis.rows));
  ok(rAbs.rows.some((r) => r.label === 'Independent forecast' && /No independent forecast/.test(r.value)) && rNone.rows.some((r) => r.label === 'Independent forecast' && /No independent forecast/.test(r.value)), 'absent forecast row says so', [text(rAbs.rows), text(rNone.rows)]);
  const sch = S.schedule('zz_at');
  for (const r of [rOk, rLate, rMis, rAbs, rNone]) ok(!r.rows.some((x) => x.label === 'Independent forecast' && x.value.includes(sch.trigger.display)), 'the local schedule is never shown as the independent forecast', text(r.rows));
  ok(new Set([rOk, rLate, rMis, rAbs].map((r) => text(r.rows))).size === 4, 'the four outcomes give four different views');
  // Note: kept analysis results reach the comparisons view the contacts screen reads.
  O.analysis.keep(rLate.derived);
  const cs = S.comparisons();
  ok(cs.length >= 1 && cs.some((c) => c.rows.some((r) => /too late/.test(r.value))), 'kept results appear in the comparisons view', cs);

  // Note: 2 durations come from the resolved plan, not from a constant.
  install('zz_leaf90', leafText('zz_leaf90').replace('40 s', '90 s'));
  const dur = (id) => S.schedule(id) && S.schedule(id).rows.find((r) => r.label === 'Duration');
  const d40 = dur('zz_at');
  install('zz_at90', ruleText('zz_at90', ['AT 20:50'], 'zz_leaf90'));
  const d90 = dur('zz_at90');
  ok(d40 && d40.value === '40 s' && d40.status === 'known', 'duration of a 40 s exposure plan is 40 s', d40);
  ok(d90 && d90.value === '90 s' && d90.status === 'known', 'duration follows the exposure argument (90 s)', d90);

  // Note: 3 compareManeuver is read only: a state hash and the trajectory revision stay equal, and the result carries before and after windows.
  const stateHash = () => O.ident.contentId({ snap: O.persist.snapshot(), rev: O.flight.state().trajRev, recs: O.records.list ? O.records.list().length : 0, ops: O.op.list ? O.op.list().length : 0 });
  const h0 = stateHash();
  const cmpr = O.flight.compareManeuver({ direction: 'prograde', delta_v: 0.5 });
  const h1 = stateHash();
  ok(h0 === h1, 'compareManeuver writes nothing (state hash before = after)', [h0, h1]);
  ok(cmpr.ok === true && cmpr.before.length > 0 && cmpr.after.length > 0 && typeof cmpr.change.usableAfter === 'number' && typeof cmpr.plan.periodChangeS === 'number', 'compareManeuver returns before and after contact windows and the period change', cmpr);
  const bad = O.flight.compareManeuver({ direction: 'sideways', delta_v: 1 });
  ok(bad.ok === false && bad.text === 'No validated maneuver proposal', 'an invalid proposal gives the validated-proposal wording', bad);
  const mrows = S.maneuverRows(cmpr);
  ok(mrows.some((r) => r.label === 'Contact margin') && mrows.some((r) => r.label === 'Usable contacts'), 'manoeuvre rows show usable contacts and contact margin', text(mrows));
  ok(S.maneuvers().length >= 1 && stateHash() === h0, 'maneuvers() without a planned burn shows the wording and writes nothing', S.maneuvers());

  // Note: 4 margins: later transfers, exposure completion and calibration completion are checked from data.
  const orig = P.get('hold_full_set');
  ok(orig && orig.active, 'fixture: the installed reception procedure exists');
  const holdText = orig.active.text.replace(/PROCEDURE hold_full_set/, 'PROCEDURE zz_hold').replace(/gap\s*:\s*DURATION\s*=\s*[^\n]+/, 'gap            : DURATION = 11 min');
  install('zz_hold', holdText, 'procedure', 'ctl.comms');
  install('zz_cal', leafText('zz_cal').replace('thalia', 'deep_field'));
  install('zz_calrule', ruleText('zz_calrule', ['AT 20:41'], 'zz_cal'));
  const aops = S.acquisitionOps(P.plan('zz_cal'));
  ok(aops.length === 1 && aops[0].role === 'calibrator' && aops[0].durationS === 40 && aops[0].endOffsetS === 40, 'acquisition ops carry role and completion offset from the plan', aops);
  const acqAt = S.schedule('zz_at').trigger.nextAt;
  const t0 = O.clock.t;
  const wins = (a, b, c) => [{ id: 'CW-a', open: acqAt - a, close: acqAt - a + 500 }, { id: 'CW-b', open: acqAt + 50, close: acqAt + b }].slice(0, c || 2);
  const byId = (h, id) => h.margins.find((m) => m.id === id);
  const hA = S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: wins(700, 650) });
  const tr = byId(hA, 'transfer-2-before-acquisition');
  ok(byId(hA, 'reception-before-acquisition').ok === true && tr && tr.ok === true && tr.marginS === 40, 'a later transfer 40 s before the acquisition is met', hA.margins);
  const hB = S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: wins(661, 650) });
  ok(byId(hB, 'reception-before-acquisition').ok === true && byId(hB, 'transfer-2-before-acquisition').ok === false, 'the first reception is early enough but the later transfer is short', hB.margins);
  const ex = byId(hA, 'exposures-complete-before-contact-closes');
  ok(ex && ex.ok === true && ex.marginS === 610, 'exposure completion 610 s before the next contact closes is met', ex);
  const hC = S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: wins(700, 30) });
  ok(byId(hC, 'exposures-complete-before-contact-closes').ok === false, 'exposure completing after the next contact closes is short', hC.margins);
  const hD = S.holdMargin('zz_hold', 'zz_calrule', { at: t0, windows: [{ id: 'CW-a', open: acqAt - 700 + 60, close: acqAt - 200 }, { id: 'CW-b', open: acqAt + 100, close: acqAt + 100 + 600 }] });
  const calm = byId(hD, 'calibration-deep_field-complete');
  ok(calm && calm.ok === true && calm.marginS === 600, 'calibration completion is a separate check', hD.margins);
  const hE = S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: [] });
  ok(byId(hE, 'transfer-2-before-acquisition').status === 'unknown', 'no window gives an unknown later-transfer margin', hE.margins);

  // Note: 5 UI wiring (source inspected): the contacts screen calls installed, comparisons and maneuvers; no execute or arm call there.
  const dirJs = directory || path.join(__dirname, '../public/endurance/js');
  const ui = fs.readFileSync(path.join(dirJs, '87-ops-ui.js'), 'utf8');
  const seg = ui.slice(ui.indexOf('RENDER.contacts = '), ui.indexOf('RENDER.docindex = '));
  ok(/sci\.installed\(/.test(seg) && /sci\.comparisons\(/.test(seg) && /sci\.maneuvers\(/.test(seg), 'the contacts screen calls installed(), comparisons() and maneuvers()', null);
  ok(!/\.execute\b|\.arm\b|plan_burn/.test(seg), 'the contacts screen starts, arms and executes nothing', null);
  w.close();
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  if (!name) {
    const fails = await body();
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok science ui check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'sci2-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
