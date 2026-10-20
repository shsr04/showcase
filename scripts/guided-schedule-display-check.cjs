#!/usr/bin/env node
'use strict';
// Note: C-018 AC3/AC5 display data (A24, A40): the installed trigger of a saved schedule is shown from the resolved plan, unknown stays unknown, and the HOLD FULL SET margin is strict (more than 2 s).
// Note: evidence class Simulation verified on the worker files; no browser. The UI wiring in 87a-ops-progui.js is source-checked only.
// Usage: node scripts/guided-schedule-display-check.cjs [--dir=PATH] [--mutate=NAME | --mutate=__list__]
// Note: mutants: display-guesses-unknown | margin-off | name-filter-display | gap-hardcoded | ui-rows-dropped
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');

const MUTANTS = ['display-guesses-unknown', 'margin-off', 'name-filter-display', 'gap-hardcoded', 'ui-rows-dropped'];
const SCI = '94e-ops-science.js';
const UI = '87a-ops-progui.js';
// Note: each edit breaks one rule in a copy of the product files; anchors must appear once (replaceOnce enforces it).
const EDITS = {
  'display-guesses-unknown': [[SCI, 'const known = !t.unknown && (t.kind === \'manual\' ||', 'const known = true || (t.kind === \'manual\' ||']],
  'margin-off': [[SCI, 'const ok = m > req;', 'const ok = m >= req;']],
  'name-filter-display': [[SCI, "const deps = (plan.deps || []).map(", "const deps = (plan.deps || []).filter((d) => /^(obs|series|hold)/.test(d.name)).map("], [SCI, "const ops = (plan.ops || []).map(opView);", "const ops = (plan.ops || []).filter((o) => /telescope|observe/.test(o.device + o.member)).map(opView);"]],
  'gap-hardcoded': [[SCI, 'if (gapS === null) gapS = s; }', 'if (gapS === null) gapS = 600; }']],
  'ui-rows-dropped': [[UI, 'OPS.science.rows(', 'OPS.science.rowsOff(']],
};

const TERM = 'term.science.prog';
const HEAD = (name, extra) => `PROCEDURE ${name}\n\nSETTINGS\n  scope : SCI_OBS  = science.telescope\n  archive : RX_STORE = records.observatory_plates\n${extra || ''}\nSTEPS\n`;
const leafText = (name) => HEAD(name, '  target : ENUM = thalia\n  exposure : DURATION = 40 s\n') + '  010  scope.observe\n         target = target\n         duration = exposure\n         destination = archive\nEND\n';
const wrapText = (name, callee, args) => `PROCEDURE ${name}\n\nSETTINGS\n  target : ENUM = thalia\n  exposure : DURATION = 40 s\n\nSTEPS\n  010  RUN ${callee}\n${(args || ['target = target', 'exposure = exposure']).map((a) => '         ' + a + '\n').join('')}END\n`;
const ruleText = (name, trig, callee) => `RULE ${name}\n\nSETTINGS\n  gnc : FLT_CTL = flight.gnc\n  lead : DURATION = 25 min\n\nTRIGGER\n${trig.map((l) => '  ' + l + '\n').join('')}  REPEAT IGNORE\n\nSTEPS\n  010  RUN ${callee}\nEND\n`;

async function body(directory) {
  const fails = [];
  const ok = (cond, label, detail) => { if (!cond) fails.push(label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 260))); };
  const w = createSimulation({ seed: 7, directory });
  await w.init();
  const O = w.sandbox.H.ops;
  const P = O.prog;
  if (!O.science || !O.science.view || !O.science.schedule || !O.science.margin || !O.science.reception || !O.science.holdMargin || !O.plans || !P.plan) { w.close(); return ['API missing: O.science.view/schedule/margin/reception/holdMargin, O.plans, O.prog.plan']; }
  const S = O.science;
  const UNK = 'Unknown / resolved when triggered';
  const install = (name, text, kind, host) => { const r = P.install({ id: name, name, text, host: host || 'ctl.science', subsystem: host === 'ctl.comms' ? 'comms' : 'science', kind }); if (!r.ok) throw new Error('install ' + name + ' ' + JSON.stringify(r.diags && r.diags[0])); return name; };
  ok(S.UNKNOWN === UNK, 'the unknown wording is Unknown / resolved when triggered', S.UNKNOWN);

  // Note: 1 three nested wrappers (names that no filter in the product may know), then each trigger form over them.
  install('zz_leaf', leafText('zz_leaf'));
  install('zz_mid', wrapText('zz_mid', 'zz_leaf'));
  install('zz_top', wrapText('zz_top', 'zz_mid', ['target = aurora', 'exposure = exposure']));
  const base = P.plan('zz_top');
  ok(base && base.ops.length === 1 && base.deps.length === 2, 'fixture: nested wrappers resolve to one op and two dependencies', base && [base.ops.length, base.deps.length]);
  const forms = {
    at: ['zz_at', ruleText('zz_at', ['AT 20:40'], 'zz_top'), 'at'],
    every: ['zz_every', ruleText('zz_every', ['EVERY 30 min'], 'zz_top'), 'every'],
    when: ['zz_when', ruleText('zz_when', ['WHEN gnc.eclipse_in < lead', '  FOR 30 s', 'LEVEL'], 'zz_top'), 'level'],
    edge: ['zz_edge', ruleText('zz_edge', ['WHEN gnc.eclipse_in < lead', 'EDGE'], 'zz_top'), 'edge'],
  };
  const views = {};
  for (const [key, [name, text, kind]] of Object.entries(forms)) {
    install(name, text);
    const plan = P.plan(name);
    const v = S.schedule(name);
    views[key] = v;
    ok(v && v.planId === plan.planId, key + ': the view is of the resolved plan', v && v.planId);
    ok(v && plan && v.trigger.kind === kind, key + ': trigger kind is the plan trigger kind', v && v.trigger.kind);
    ok(v && v.ops.length === plan.ops.length && v.deps.length === plan.deps.length && v.deps.length === 3, key + ': every resolved op and dependency is shown (no name filter)', v && [v.ops.length, v.deps.map((d) => d.name)]);
    ok(v && v.deps.every((d) => /^c-/.test(d.contentId) && /^zz_/.test(d.name)), key + ': dependencies carry name and frozen content identity', v && v.deps);
    ok(v && v.ops[0] && v.ops[0].args.some((a) => a.name === 'target' && a.text === 'aurora' && a.known), key + ': the effective argument of the nested call is shown', v && v.ops[0]);
    if (key === 'at') {
      ok(v.trigger.known === true && v.trigger.nextAt === plan.trigger.next, 'AT: known, next start equals the plan', v.trigger);
      ok(v.trigger.display.includes('AT 20:40') && v.trigger.display.includes(O.clock.fmt(plan.trigger.next)), 'AT: display names the trigger and the next start', v.trigger.display);
      ok(/repeats every 24 h/.test(v.trigger.display), 'AT: the daily repetition is shown', v.trigger.display);
      ok(v.rows.some((r) => r.label === 'Next start' && r.value === O.clock.fmt(plan.trigger.next) && r.status === 'known'), 'AT: Next start row', v.rows.slice(0, 3));
    }
    if (key === 'every') {
      ok(v.trigger.known === true && v.trigger.period === 1800 && /every 30 min/.test(v.trigger.display) && v.trigger.display.includes(O.clock.fmt(plan.trigger.next)), 'EVERY: period and next start are shown', v.trigger);
    }
    if (key === 'when' || key === 'edge') {
      ok(v.trigger.known === false && v.trigger.nextAt === null && v.trigger.display.endsWith(UNK) && !/ · next /.test(v.trigger.display), key + ': a condition trigger shows Unknown / resolved when triggered and no start time', v.trigger);
      ok(v.rows[0].status === 'unknown' && !v.rows.some((r) => r.label === 'Next start'), key + ': the trigger row is unknown and no Next start row exists', v.rows.slice(0, 2));
    }
  }
  // Note: 2 binding trigger is an event, never a time.
  install('zz_bind', 'BINDING zz_bind\n  ON science.telescope.expose_button PRESSED\n  RUN zz_top\n  REPEAT BUSY\nEND\n', 'binding');
  const bv = S.schedule('zz_bind');
  ok(bv && bv.trigger.kind === 'binding' && bv.trigger.known === false && bv.trigger.display.endsWith(UNK) && bv.trigger.nextAt === null, 'binding: shown as an event with Unknown / resolved when triggered', bv && bv.trigger);
  ok(bv && bv.ops.length === 1 && bv.deps.length === 3, 'binding: the receiver chain is shown', bv && [bv.ops.length, bv.deps.length]);
  // Note: 3 dynamic values stay unknown.
  install('zz_dyn', HEAD('zz_dyn', '  gnc : FLT_CTL = flight.gnc\n') + '  010  READ gnc.eclipse_in INTO span\n  020  scope.observe\n         target = thalia\n         duration = span\n         destination = archive\nEND\n');
  const dv = S.schedule('zz_dyn');
  ok(dv && dv.ops[0] && dv.ops[0].known === false && dv.ops[0].args.some((a) => a.name === 'duration' && a.known === false && a.text === UNK), 'dynamic argument: Unknown / resolved when triggered, not a number', dv && dv.ops[0]);
  ok(dv && dv.rows.some((r) => r.label === 'Duration' && r.value === UNK && r.status === 'unknown'), 'duration is unknown without a resolving provider', dv && dv.rows.filter((r) => r.label === 'Duration'));
  ok(dv && dv.unknown.length > 0 && dv.rows.some((r) => r.label === 'Unresolved' && r.status === 'unknown'), 'unresolved plan items are listed', dv && dv.unknown);
  // Note: 4 a draft shows the same way as the installed source; a changed dependency marks the saved plan.
  const draft = S.schedule('zz_at', { text: ruleText('zz_at', ['AT 21:10'], 'zz_top') });
  ok(draft && draft.trigger.display.includes('AT 21:10') && draft.trigger.known, 'a draft text is displayed by the same rules', draft && draft.trigger.display);
  O.plans.freeze(P.plan('zz_at'));
  const sv = P.save('zz_leaf', leafText('zz_leaf') + '-- edited\n', TERM);
  ok(sv && sv.ok, 'dependency Save succeeds', sv && sv.diags);
  const staleV = S.schedule('zz_top', { text: wrapText('zz_top', 'zz_mid', ['target = rings', 'exposure = exposure']) });
  void staleV;
  const fz = O.plans.forProgram('zz_at');
  ok(fz && O.plans.stale(fz).stale === true, 'fixture: the saved plan of the rule is stale after the dependency edit', fz && O.plans.stale(fz));
  const sv2 = S.schedule('zz_at');
  ok(sv2 && sv2.stale && sv2.stale.stale === true && sv2.rows.some((r) => r.label === 'Changed since saved' && /zz_leaf/.test(r.value)), 'a changed dependency is shown against the saved plan', sv2 && sv2.rows.map((r) => r.label));
  // Note: 5 installed() lists every self-starting program with its trigger.
  const inst = S.installed();
  ok(['zz_at', 'zz_every', 'zz_when', 'zz_edge'].every((id) => inst.some((x) => x.id === id)) && !inst.some((x) => x.id === 'zz_top' || x.id === 'zz_bind'), 'installed() lists the rules only', inst.map((x) => x.id));

  // Note: 6 margin boundary: more than 2 s is met, exactly 2 s is not, unknown is unknown.
  ok(S.marginRequiredS() === 2, 'the ship-clock margin is 2 s', S.marginRequiredS());
  const m20 = S.margin(1000, 1002.0), m21 = S.margin(1000, 1002.1), m19 = S.margin(1000, 1001.9);
  ok(m20.ok === false && m20.status === 'short' && m20.marginS === 2, 'margin 2.0 s is not enough', m20);
  ok(m21.ok === true && m21.status === 'met' && m21.marginS === 2.1, 'margin 2.1 s is enough', m21);
  ok(m19.ok === false, 'margin 1.9 s is not enough', m19);
  ok(S.margin(1000.1, 1002.1).ok === false && S.margin(1000.1, 1002.2).ok === true, 'floating point does not move the boundary', [S.margin(1000.1, 1002.1), S.margin(1000.1, 1002.2)]);
  ok(S.margin(1000, 990).ok === false && S.margin(1000, 990).marginS === -10, 'receipt after acquisition is a negative margin', S.margin(1000, 990));
  ok(S.margin(null, 1002).status === 'unknown' && S.margin(null, 1002).ok === null && S.margin(1000, undefined).text === UNK, 'an unknown time gives an unknown margin', S.margin(null, 1002));
  ok(S.margin(1000, 1005, { requiredS: 5 }).ok === false && S.margin(1000, 1005.5, { requiredS: 5 }).ok === true, 'the required margin is a parameter', S.margin(1000, 1005, { requiredS: 5 }));
  const ms = S.margins([{ id: 'a', label: 'A', readyAt: 1, needBy: 4 }, { id: 'b', label: 'B', readyAt: null, needBy: 4 }, { id: 'c', label: 'C', readyAt: 1, needBy: 2 }]);
  ok(ms.map((m) => m.status).join() === 'met,unknown,short', 'one unknown margin does not hide the others', ms.map((m) => m.status));

  // Note: 7 HOLD FULL SET timings are read from the installed source (renamed copy of the scenario procedure, gap changed), and its margin uses the real parse.
  const orig = P.get('hold_full_set');
  ok(orig && orig.active, 'fixture: the installed reception procedure exists');
  const holdText = orig.active.text.replace(/PROCEDURE hold_full_set/, 'PROCEDURE zz_hold').replace(/gap\s*:\s*DURATION\s*=\s*[^\n]+/, 'gap            : DURATION = 11 min');
  install('zz_hold', holdText, 'procedure', 'ctl.comms');
  const rc = S.reception('zz_hold');
  ok(rc && rc.gapS === 660, 'the configured gap is read from the installed source (11 min)', rc && rc.gapS);
  ok(rc && rc.rows.some((r) => r.label === 'Configured gap' && r.value === '11 min' && r.status === 'known'), 'the gap row shows the configured value', rc && rc.rows);
  ok(rc && rc.steps.some((s) => s.kind === 'contact') && rc.steps.some((s) => s.kind === 'receive') && rc.steps.filter((s) => s.kind === 'receive').length >= 2, 'contact, receive and later transfer steps are listed', rc && rc.steps.map((s) => s.kind));
  ok(rc && rc.rows.some((r) => r.label === 'Later transfers' && r.value === UNK), 'later transfer timing is unknown, not invented', rc && rc.rows);
  const acq = S.schedule('zz_at');
  const t0 = O.clock.t;
  const mk = (open) => [{ id: 'CW-x', open, close: open + 600 }];
  const hm = (delta) => S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: mk(acq.trigger.nextAt - delta) });
  const h20 = hm(2.0), h21 = hm(2.1), hneg = hm(-30);
  ok(h20.margins[0].marginS === 2 && h20.margins[0].ok === false, 'HOLD FULL SET: reception ready 2.0 s before acquisition is short', h20.margins[0]);
  ok(h21.margins[0].marginS === 2.1 && h21.margins[0].ok === true, 'HOLD FULL SET: reception ready 2.1 s before acquisition is met', h21.margins[0]);
  ok(hneg.margins[0].ok === false && hneg.margins[0].marginS === -30, 'HOLD FULL SET: contact opening after the acquisition is short', hneg.margins[0]);
  ok(h21.rows[0].status === 'known' && h20.rows[0].status === 'short', 'margin rows carry the verdict', [h20.rows[0], h21.rows[0]]);
  const hx = S.holdMargin('zz_hold', 'zz_when', { at: t0, windows: mk(t0 + 100) });
  ok(hx.margins[0].status === 'unknown' && hx.margins[0].ok === null, 'HOLD FULL SET: a condition-triggered acquisition gives an unknown margin', hx.margins[0]);
  const hc = S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: mk(acq.trigger.nextAt - 50), checks: [{ id: 'extra', label: 'Subsequent transfer', readyAt: 10, needBy: 12 }] });
  const hcx = hc.margins.find((m) => m.id === 'extra');
  ok(hcx && hcx.ok === false && hc.margins[0].id === 'reception-before-acquisition', 'extra checks (receipts, transfers) are evaluated with the same rule', hc.margins);
  const hn = S.holdMargin('zz_hold', 'zz_at', { at: t0, windows: [] });
  ok(hn.margins[0].status === 'unknown', 'no known contact window gives an unknown margin', hn.margins[0]);

  // Note: 8 the programming console shows these rows (source inspected).
  const ui = fs.readFileSync(path.join(directory || path.join(__dirname, '../public/endurance/js'), UI), 'utf8');
  ok(/OPS\.science\.rows\(/.test(ui), 'the programming console wiring calls OPS.science.rows', null);
  w.close();
  return fails;
}

async function main() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', MUTANTS);
  const dirArg = mutate.mutantArg(process.argv, '--dir=');
  if (!name) {
    const fails = await body(dirArg || undefined);
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok schedule display check: all properties hold');
    return;
  }
  const m = mutate.mutantDir({ edits: EDITS[name], prefix: 'sched-' + name });
  try {
    let fails;
    try { fails = await body(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    mutate.judge(name, fails);
  } finally { m.cleanup(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
