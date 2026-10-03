'use strict';
// Note: targeted checks of the category-neutral work model (O.work, js/87w-ops-work.js) on the candidate worker files; no browser.
const assert = require('node:assert/strict');
const { createSimulation } = require('./lib/simulation.cjs');
const mutate = require('./lib/mutate.cjs');
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 400))); pass.push(label); };
const STALE = 'stores.locker_a.link_03', SPARE = 'stores.service_link_module_b';
const MUTANT = process.env.WORK_MUTANT || '';
// Note: ratio ceiling for work.list against the in-run reference read; measured normal ratio is printed on every run.
const WORK_RATIO_MAX = 15;
// Note: the opening fixture's chain: automatic link recovery, link slot, controller reachability, receiver, contact reception.
const LINK_CHAIN = /link_recovery|reception|receiver|service_connection|connection-controller|CTL_LINK/i;
const chainText = (row, fu) => JSON.stringify({ label: row.label, status: row.statusLabel, binding: row.bindingId, program: row.programId, started: fu.started.map((x) => x.program), waiting: fu.waiting.map((x) => x.program), conds: fu.conditions.map((c) => c.id + ' ' + c.label), actions: fu.actions.map((a) => a.id + ' ' + a.label) });
const MAIN = 'comms.receiver_b.repair_button', BACK = 'comms.receiver_b.repair_backup_button', TERM = 'term.robotics.prog';
async function settle(w, O) {
  const auto = () => O.op.list((o) => o.device === 'robots.service_unit_a' && o.member === 'replace_module')[0];
  for (let t = 0; !(auto() && O.op.finished(auto())) && t < 4000; t += 30) await w.jump(30);
  for (let i = 0; i < 60; i++) { const r = O.robots.list().find((x) => x.id === 'robots.service_unit_a'); if (!r.move && !r.task && !r.job) break; await w.jump(30); }
}
const orders = (O, member) => O.op.list((o) => o.member === member && o.device === 'robots.service_unit_a');
async function scenarioClosed() {
  const w = createSimulation({ seed: 731 });
  try {
    await w.init(); await w.jump(301);
    const O = w.sandbox.H.ops;
    await settle(w, O);
    const autoOp = orders(O, 'replace_module')[0];
    // Note: the ship's own recovery is an order without a physical control; it must show as an automatic start.
    let rows = O.work.list({ terminal: TERM });
    const autoRow = rows.find((r) => r.operationId === autoOp.id);
    ok(autoRow && autoRow.controlId === null && /link_recovery/.test(autoRow.bindingId || ''), 'automatic recovery order has no control and names its automatic binding', autoRow && [autoRow.controlId, autoRow.bindingId]);
    // Note: the registry name is long; the Work view shows a generated short slot label (role + loop).
    ok(/^Replace Loop [A-D] (main-link|backup-link|link) module$/.test(autoRow.label), 'replace order uses the short generated slot label', autoRow.label);
    ok(['b', 'b2', 'a', 'c', 'd'].map((k) => O.equip.get('comms.service_connection_' + k).workLabel).join() === 'Loop B main-link,Loop B backup-link,Loop A link,Loop C link,Loop D link', 'slot work labels for A/B/B2/C/D', null);
    ok(autoRow.state === 'failed' && autoRow.errorCode === 'E-STO-0303', 'failed obsolete-spare order shows E-STO-0303', autoRow.errorCode);
    O.controls.press('power.cb.s4.hull.close_button', { by: 'test' }, { hold: false });
    await w.jump(30);
    // Note: Save only installs; no order may appear.
    const before = orders(O, 'replace_module').length;
    const bind = O.prog.get('bind.receiver_b_repair_button').active.text;
    const s1 = O.prog.save('bind.receiver_b_repair_button', bind.split(STALE).join(SPARE), TERM);
    ok(s1.ok && s1.installed, 'binding Save installs');
    const proc = O.prog.get('replace_service_link').active.text;
    ok(/45 min/.test(proc), 'procedure keeps its 45 min timeout');
    // Note: test-only edit so the caller times out within the check; the order must outlive it.
    const s2 = O.prog.save('replace_service_link', proc.replace(/service_timeout(\s*):(\s*)DURATION(\s*)=(\s*)45 min/, 'service_timeout$1:$2DURATION$3=$42 min'), TERM);
    ok(s2.ok && s2.installed, 'procedure Save (test timeout) installs');
    await w.jump(5);
    ok(orders(O, 'replace_module').length === before, 'Save dispatched no robot order');
    ok(!O.work.list({ terminal: TERM }).some((r) => r.state === 'working' || r.state === 'queued'), 'no active work row after Save');
    const evMain = O.controls.press(MAIN, { by: 'test' }, { hold: false });
    const r0 = O.work.list({ terminal: TERM }).find((r) => r.eventId === evMain.id);
    ok(r0 && /^Request accepted/.test(r0.statusLabel) && r0.operationId === null, 'accepted press shows Request accepted before any order exists', r0 && [r0.kind, r0.statusLabel]);
    await w.jump(20);
    const mainOp = orders(O, 'replace_module').find((o) => o.origin.event === evMain.id);
    ok(!!mainOp, 'press created an order chained to the press event');
    // Note: the second press starts the backup binding; the robot claim queues it behind the main job.
    const evBack = O.controls.press(BACK, { by: 'test' }, { hold: false });
    await w.jump(10);
    const backOp = orders(O, 'replace_module').find((o) => o.origin.event === evBack.id);
    ok(!!backOp && backOp.id !== mainOp.id, 'backup press created a distinct order');
    rows = O.work.list({ terminal: TERM });
    const mainRow = rows.find((r) => r.operationId === mainOp.id), backRow = rows.find((r) => r.operationId === backOp.id);
    ok(mainRow.controlId === MAIN && mainRow.eventId === evMain.id && /^bind\.receiver_b_repair_button/.test(mainRow.bindingId) && mainRow.bindingProgramId === 'bind.receiver_b_repair_button', 'main row joins press -> binding -> run -> order', [mainRow.controlId, mainRow.eventId, mainRow.bindingId]);
    ok(backRow.controlId === BACK && backRow.eventId === evBack.id, 'backup row joins its own press, not the newest robot job', [backRow.controlId, backRow.eventId]);
    ok(backOp.created > mainOp.created && O.work.byControl(MAIN, { terminal: TERM }).every((r) => r.operationId !== backOp.id), 'byControl(main) excludes the newer backup order');
    ok(mainRow.state === 'working' && backRow.state === 'queued', 'main working, backup queued behind it', [mainRow.state, backRow.state, backRow.phase]);
    ok(/^Queued/.test(backRow.statusLabel), 'queued label', backRow.statusLabel);
    ok(mainRow.inputs.some((i) => i.role === 'replacement' && i.ref === SPARE), 'accepted spare shown from the order, not the draft', mainRow.inputs);
    ok(mainRow.executorId === 'robots.service_unit_a' && mainRow.executorKind === 'robot', 'executor identity');
    ok(mainRow.estimatedRemainingSeconds === null && mainRow.callerTimeoutSeconds === 120, 'no ETA from the caller timeout', [mainRow.estimatedRemainingSeconds, mainRow.callerTimeoutSeconds]);
    // Note: a repeated press on the busy binding names the running order.
    const evAgain = O.controls.press(MAIN, { by: 'test' }, { hold: false });
    ok(evAgain.delivered.some((d) => d.error), 'repeat press refused as busy');
    rows = O.work.list({ terminal: TERM });
    const busy = rows.find((r) => r.kind === 'event' && r.eventId === evAgain.id);
    ok(busy && busy.busy && busy.existingOperationId === mainOp.id && busy.statusLabel === 'Already running \u2014 ' + mainOp.id, 'repeat press shows exactly Already running - [existing job] (G3), no Not started', busy && [busy.statusLabel, busy.existingOperationId]);
    ok(!/Not started/.test(busy.statusLabel), 'busy press is not labelled Not started', busy.statusLabel);
    ok(orders(O, 'replace_module').length === before + 2, 'repeat press created no duplicate order');
    // Note: after two minutes the caller times out; the order keeps its identity and continues.
    // Note: sample every 5 s; the phase labels of the G3 table must be seen on the live row while the job runs.
    const seen = { collecting: null, travelling: null, returning: null };
    const sample = () => {
      const f = O.work.list({ terminal: TERM }).find((r) => r.operationId === mainOp.id);
      if (!f) return;
      if (f.phaseKind === 'collecting' && !seen.collecting) seen.collecting = f.phase;
      if (f.phaseKind === 'travelling' && !seen.travelling) seen.travelling = f.phase;
      if (f.returning && !seen.returning) seen.returning = f.statusLabel;
    };
    for (let t = 0; t < 150; t += 5) { await w.jump(5); sample(); }
    rows = O.work.list({ terminal: TERM });
    const m2 = rows.find((r) => r.operationId === mainOp.id);
    ok(m2.callerTimedOut && m2.callerStatus === 'failed', 'caller timeout is recorded separately', [m2.callerStatus, m2.callerTimedOut]);
    ok(m2.operationStatus === 'running' && ['working', 'blocked'].includes(m2.state) && /^Caller timed out/.test(m2.statusLabel), 'order continues after caller timeout', [m2.operationStatus, m2.state, m2.statusLabel]);
    ok(m2.abort && /STOP/.test(m2.abort.label), 'abort control location retained');
    ok(m2.timeline.some((x) => x.state === 'completed') && m2.timeline.some((x) => x.state === 'pending'), 'timeline has completed and pending phases');
    ok(!m2.timeline.some((x) => x.state === 'pending' && x.key === 'ROB_DRV.halt'), 'conditional recovery step is not listed as a pending phase');
    if (MUTANT === 'slow-list') { const wl = O.work.list; O.work.list = (o) => { let r; for (let i = 0; i < 20; i++) r = wl(o); return r; }; }
    // Note: wall-clock is load-dependent; work.list is timed against a fixed in-process CPU workload (build, sort, JSON round trip of 3000 records) measured in the same run, best of 5 rounds each.
    const bench = (fn) => { let best = Infinity; for (let k = 0; k < 5; k++) { const t0 = process.hrtime.bigint(); for (let i = 0; i < 20; i++) fn(); best = Math.min(best, Number(process.hrtime.bigint() - t0) / 20 / 1e6); } return best; };
    const refMs = bench(() => { const a = []; for (let i = 0; i < 3000; i++) a.push({ id: 'k' + ((i * 7919) % 3001), n: i, t: 'row ' + i }); a.sort((x, y) => (x.id < y.id ? -1 : 1)); JSON.parse(JSON.stringify(a)); });
    const perCall = bench(() => O.work.list({ terminal: TERM }));
    const ratio = perCall / Math.max(refMs, 0.01);
    ok(ratio < WORK_RATIO_MAX, 'work.list stays cheap (' + perCall.toFixed(2) + ' ms/call vs reference workload ' + refMs.toFixed(2) + ' ms/call, ratio ' + ratio.toFixed(1) + ' < ' + WORK_RATIO_MAX + ')', { perCall, refMs, ratio });
    const viaWorker = await w.read('work.list', [{ terminal: TERM }]);
    ok(Array.isArray(viaWorker) && viaWorker.some((r) => r.operationId === mainOp.id && r.controlId === MAIN), 'work.list is readable through the worker protocol');
    // Note: identity over reload: a restored world shows the same order ids and no duplicates.
    await w.command('save.now', ['work-check']);
    const stored = w.storage();
    const w2 = createSimulation({ seed: 731, storage: stored, search: '' });
    try {
      await w2.init();
      const O2 = w2.sandbox.H.ops;
      const r2 = O2.work.list({ terminal: TERM });
      const same = r2.find((r) => r.operationId === mainOp.id);
      ok(same && same.eventId === evMain.id && same.controlId === MAIN && same.callerTimedOut, 'restored world keeps order identity and caller state', same && [same.operationId, same.state]);
      ok(orders(O2, 'replace_module').length === before + 2, 'resume created no new order');
    } finally { w2.close(); }
    // Note: a terminal without the capability and a documentation terminal see no robot orders.
    ok(O.work.list({ terminal: 'doc.thermal' }).length === 0, 'documentation terminal lists no work');
    ok(O.work.list({ terminal: 'term.stores' }).length === 0, 'stores terminal lists no work');
    ok(O.work.list({ terminal: 'term.power.prog' }).filter((r) => r.kind === 'order').length === 0, 'power programming terminal does not list robot orders');
    // Note: the airlock passage wait is named, not a bare travel step.
    const find = () => O.work.list({ terminal: TERM }).find((r) => r.operationId === mainOp.id);
    for (let t = 0; t < 900 && find().phaseKind !== 'airlock'; t += 10) await w.jump(10);
    const at = find();
    ok(at.phaseKind === 'airlock' && /Waiting for passage at .*airlock cycling/.test(at.phase) && at.boundary === 'bnd.hull_door_4', 'airlock cycle wait is named with its boundary', [at.phase, at.boundary]);
    ok(at.callerTimedOut && /^Caller timed out/.test(at.statusLabel), 'status keeps caller timeout beside the airlock wait', at.statusLabel);
    for (let t = 0; t < 1500 && find().state !== 'completed'; t += 5) { await w.jump(5); sample(); }
    const fin = find();
    ok(fin.state === 'completed' && /Completed at/.test(fin.statusLabel) && /Link check passed/.test(fin.statusLabel), 'completed order keeps result and Link check passed note', fin.statusLabel);
    ok(seen.collecting && /^Collecting spare/.test(seen.collecting), 'collecting phase label shown', seen);
    ok(seen.travelling && /^Travelling/.test(seen.travelling), 'travelling phase label shown', seen);
    ok(seen.returning && / returning$/.test(seen.returning) && /Link check passed \u00b7 robot returning/.test(seen.returning), 'returning label reads Link check passed - robot returning (spec row)', seen);
    const fu = O.work.followUps(mainOp.id, { terminal: TERM });
    ok(fu && fu.completed && Array.isArray(fu.started), 'follow-up relationships are derived from DONE subscriptions', fu && [fu.started.length, fu.waiting.length]);
    ok(fu.started.length >= 1 && fu.started.every((x) => x.runId), 'completion event started an installed follow-up run (derived from event delivery)', fu);
    // Note: positive control: the link-chain detector recognises the opening replace order, so a negative result elsewhere is not vacuous.
    ok(LINK_CHAIN.test(chainText(fin, fu)), 'detector recognises the replace-order link chain (positive control)', chainText(fin, fu));
    ok(fin.conditions.some((c) => c.id === 'connection-controller' && ['met', 'unmet', 'unknown'].includes(c.state)), 'replaced slot yields an independent controller-reachability condition', fin.conditions);
    return { O, w };
  } catch (e) { w.close(); throw e; }
}
async function scenarioTripped() {
  const w = createSimulation({ seed: 731 });
  try {
    await w.init(); await w.jump(301);
    const O = w.sandbox.H.ops;
    await settle(w, O);
    O.prog.save('bind.receiver_b_repair_button', O.prog.get('bind.receiver_b_repair_button').active.text.split(STALE).join(SPARE), TERM);
    ok(O.power.breaker('power.cb.s4.hull').state === 'tripped', 'hull breaker still tripped (never reclosed)');
    const ev = O.controls.press(MAIN, { by: 'test' }, { hold: false });
    await w.jump(700);
    let row = O.work.list({ terminal: TERM }).find((r) => r.eventId === ev.id && r.operationId);
    ok(row.state === 'blocked' && row.boundary === 'bnd.hull_door_4', 'unpowered hull door shows blocked at its boundary', [row.state, row.boundary, row.phase]);
    ok(/no supply/.test(row.cause || '') && /^Blocked/.test(row.statusLabel), 'blocked cause is the robot-reported supply condition', [row.cause, row.statusLabel]);
    ok(row.estimatedRemainingSeconds === null, 'blocked work gives no estimate');
    ok(row.jobWait && /robot\.energy_to_dock/.test(row.jobWait.text), 'raw program wait text is available as detail only');
    ok(row.timeline.some((x) => x.state === 'blocked'), 'timeline marks the blocked phase');
    await w.jump(600);
    row = O.work.list({ terminal: TERM }).find((r) => r.eventId === ev.id && r.operationId);
    ok(row.state === 'failed' && row.errorCode === 'E-ROB-0205' && /^Failed/.test(row.statusLabel), 'route wait limit ends the order with E-ROB-0205', [row.state, row.errorCode]);
  } finally { w.close(); }
}
async function scenarioCategories() {
  const w = createSimulation({ seed: 731 });
  try {
    await w.init(); await w.jump(301);
    const O = w.sandbox.H.ops;
    const cats = O.work.categories();
    ok(['robot', 'fabrication', 'reception', 'transfer', 'network', 'observation', 'dock'].every((id) => cats.some((c) => c.id === id)), 'categories declared for robots, fabrication, reception, transfer, network, observation, dock');
    ok(!cats.some((c) => c.entries.some((e) => /^(comms|robots|stores|fab|thermal)\./.test(e.member || ''))), 'category entries name interfaces and members, never equipment ids');
    const fab = O.dispatch.call('fab.printer_a', 'fabricate', { job: 'fab.jobs.link_module_cl2', quantity: 1 }, { terminal: TERM });
    ok(fab.ok, 'fabricate call accepted by the registry', fab);
    await w.jump(5);
    const row = O.work.list({ terminal: TERM }).find((r) => r.operationId === fab.op.id);
    ok(row && row.category === 'fabrication' && row.executorKind === 'fabricator', 'fabrication order uses the same model', row && [row.category, row.executorKind]);
    ok(row.inputs.some((i) => i.role === 'job') && !('robot' in row) && !row.inputs.some((i) => i.role === 'replacement'), 'fabrication row has its own input roles and no robot fields', row.inputs);
    ok(row.label.startsWith('Fabricate'), 'fabrication work name', row.label);
    // Note: a registered condition and a re-declared category change the presentation without touching the model file.
    O.work.addCondition({ id: 'check-cond', applies: (r) => r.category === 'fabrication', evaluate: () => ({ label: 'Check condition', state: 'unmet', detail: 'registered by another owner' }) });
    const fu = O.work.followUps(fab.op.id, { terminal: TERM });
    ok(fu && fu.conditions.some((c) => c.id === 'check-cond' && c.state === 'unmet'), 'registered condition appears in dependency-derived conditions');
    O.work.define({ id: 'fabrication', label: 'Fabrication', executorKind: 'fabricator', entries: [{ iface: 'FAB_CTL', member: 'fabricate' }], name: () => 'Renamed by definition' });
    ok(O.work.list({ terminal: TERM }).find((r) => r.operationId === fab.op.id).label === 'Renamed by definition', 'category definition alone drives the work name');
    // Note: a console cut off from the network keeps identity but shows Unknown / last sample, never a current value.
    const before = O.work.list({ terminal: 'term.ops.main' }).find((r) => r.operationId === fab.op.id);
    ok(before && before.stale === false, 'reachable console sees current state');
    O.net.remove('term.ops.main~net.sector.1');
    const cut = O.work.list({ terminal: 'term.ops.main' }).find((r) => r.operationId === fab.op.id);
    ok(cut && cut.stale === true && /Unknown/.test(cut.statusLabel) && /Last sample|last sample/.test(cut.statusLabel), 'unreachable executor shows Unknown / last sample', cut && cut.statusLabel);
    // Note: the copy case is mandatory; a missing record/store or a refused copy fails the check (RC16-g1-3), never skips it.
    const rec = O.records.list((r) => r.type !== 'RX_PACKAGE' && r.copies && r.copies.length)[0];
    const stores = O.equip.list((e) => e.interfaces.some((i) => i.code === 'REC_STORE')).map((e) => e.id);
    ok(!!rec && stores.length > 1, 'a stored record and a second record store exist for the copy case', [!!rec, stores.length]);
    const real = rec.copies[0].store, dst = stores.find((s) => s !== real), src = MUTANT === 'copy-refused' ? 'store.no_such_source' : real;
    const CP = 'term.computers.prog';
    const cp = O.dispatch.call(src, 'copy_record', { record: rec.id, destination: dst }, { terminal: CP });
    ok(cp.ok && cp.op, 'record copy call is accepted by the registry', cp);
    await w.jump(5);
    const crow = O.work.list({ terminal: CP }).find((r) => r.operationId === cp.op.id);
    ok(crow && crow.category === 'transfer' && crow.executorKind === 'transfer service', 'record copy order uses the same model', crow && [crow.category, crow.state]);
    // Note: a registered condition that names a link or receiver must show up in the follow-up view; the copy check below has to notice it.
    if (MUTANT === 'chain-condition') O.work.addCondition({ id: 'connection-controller-mutant', applies: (r) => r.category === 'transfer', evaluate: () => ({ label: 'Controller reachable - receiver B', state: 'unmet', detail: 'mutant' }) });
    for (let t = 0; t < 600 && !O.work.followUps(cp.op.id, { terminal: CP }).completed; t += 10) await w.jump(10);
    const fuc = O.work.followUps(cp.op.id, { terminal: CP });
    ok(fuc && fuc.completed, 'record copy order completes', fuc);
    // Note: AC7/A44: a copy's follow-ups come from its own registered relations; no link-to-reception chain.
    ok(fuc.started.length === 0 && fuc.conditions.length === 0 && fuc.actions.length === 0 && !LINK_CHAIN.test(chainText(crow, fuc)), 'copy job shows no link-to-reception follow-up, condition or action', chainText(crow, fuc));
    // Note: water-controller repair: lose its supply with the real OPEN handle, restore it with the real CLOSE handle; no row may carry the link chain.
    const WCB = 'power.cb.s5.water';
    ok(O.net.reachable('net.core', 'water.controller') === true, 'water controller reachable before the fault');
    O.controls.press(WCB + '.open_button', { by: 'test' }, { hold: false });
    await w.jump(10);
    ok(O.net.reachable('net.core', 'water.controller') === false && O.power.breaker(WCB).state === 'open', 'water controller lost with its supply breaker open', O.power.breaker(WCB).state);
    // Note: runtime mutants of the guidance sources, applied while the supply breaker is open and after the plain state check above.
    if (MUTANT === 'water-no-unmet') { const of = O.deps.of; O.deps.of = (id) => of(id).filter((e) => e.via !== 'feeder breaker'); }
    if (MUTANT === 'water-wrong-control') { const cr = O.consoles.controlRecord; O.consoles.controlRecord = (id) => cr(id === WCB + '.close_button' ? MAIN : id); }
    if (MUTANT === 'supply-no-dependents') O.deps.dependents = () => [];
    if (MUTANT === 'supply-state-ignored') { const ob = O.equip.observe; O.equip.observe = (d, f, o) => (d === WCB && f === 'state' ? { reachable: true, sample: { v: 'closed', t: O.clock.t, src: d, quality: 'good' } } : ob(d, f, o)); }
    if (MUTANT === 'supply-link-chain') O.work.addCondition({ id: 'connection-controller-mutant', applies: (r) => r.kind === 'event', evaluate: () => ({ label: 'Controller reachable - receiver B', state: 'unmet', detail: 'mutant' }) });
    // Note: positive half (AC7): the guidance for the lost controller is derived from real data only: supply circuit, its feeder breaker with live state, and the control whose binding closes it.
    const guideOf = (ctl) => {
      const circ = O.deps.of(ctl).find((e) => e.kind === 'power');
      const feeder = circ && O.deps.of(circ.to).find((e) => e.via === 'feeder breaker');
      const bk = feeder && O.power.breaker(feeder.to);
      const rec = feeder && O.consoles.controlRecord(feeder.to + '.close_button');
      return { feeder: feeder ? feeder.to : null, state: bk ? bk.state : null, control: rec && rec.id, closes: !!(rec && (rec.receivers || []).includes('plant.breaker_close') && (rec.bindings || []).some((b) => b.entry === 'plant.breaker_close' && b.sub)), host: rec ? rec.hostReachable : null };
    };
    const guide = guideOf('water.controller');
    ok(guide.feeder === WCB && guide.state !== 'closed', 'guidance names the open supply breaker as an unmet condition', guide);
    ok(guide.control === WCB + '.close_button' && guide.closes && !LINK_CHAIN.test(JSON.stringify(guide)), 'guidance offers the supply breaker CLOSE control (not a link control)', guide);
    // Note: product half (AC7), read at the power programming terminal (the Ops terminal has lost its path to S5 by then): the work row of the OPEN press carries the guidance a player reads: unmet supply condition, what it supplies, and the CLOSE control.
    const supplyRow = () => O.work.list({ terminal: 'term.power.prog', recent: 50 }).find((r) => r.kind === 'event' && r.controlId === WCB + '.open_button');
    const sc = ((supplyRow() || {}).conditions || []).find((c) => c.id === 'supply-breaker');
    ok(sc && sc.state === 'unmet' && sc.detail.includes(WCB + ' open'), 'work row of the OPEN press shows the supply breaker as an unmet condition', sc);
    ok(sc.supplies.includes('water.controller') && O.deps.dependents('power.circuit.s5.water').every((d) => sc.supplies.includes(d.from)), 'guidance lists every registered dependent of the circuit, the water controller among them', sc.supplies);
    ok(sc.control && sc.control.id === WCB + '.close_button' && sc.detail.includes(sc.control.label) && sc.control.where && sc.detail.includes(sc.control.where), 'guidance names the CLOSE control with its location', sc.control);
    ok(!supplyRow().conditions.some((c) => LINK_CHAIN.test(c.id + ' ' + c.label)), 'water-controller row carries no link-to-reception condition', supplyRow().conditions.map((c) => c.id));
    O.controls.press(WCB + '.close_button', { by: 'test' }, { hold: false });
    await w.jump(30);
    ok(((supplyRow() || {}).conditions || []).find((c) => c.id === 'supply-breaker').state === 'met', 'guidance condition turns met once the CLOSE control was pressed', null);
    ok(O.net.reachable('net.core', 'water.controller') === true && O.power.breaker(WCB).state === 'closed', 'water controller repaired by the real CLOSE handle', O.power.breaker(WCB).state);
    ok(guideOf('water.controller').state === 'closed', 'guidance condition clears once the supply breaker is closed', guideOf('water.controller'));
    const wrows = O.work.list({ terminal: 'term.ops.main', recent: 50 }).filter((r) => /s5\.water/.test(r.eventId ? (r.bindingId || '') + r.label : ''));
    ok(wrows.length >= 2, 'water-controller open and close work rows exist', wrows.map((r) => r.label));
    ok(wrows.every((r) => !LINK_CHAIN.test(chainText(r, r.operationId ? O.work.followUps(r.operationId, { terminal: 'term.ops.main' }) : { started: [], waiting: [], conditions: [], actions: [] }))), 'water-controller repair rows show no link-to-reception chain', wrows.map((r) => chainText(r, { started: [], waiting: [], conditions: [], actions: [] })));
  } finally { w.close(); }
}
// Note: class half (E-014): every registered feeder breaker, opened by its own OPEN control, gets the guidance; unknown is accepted only when the terminal truly lost its path.
async function scenarioSupply() {
  const w = createSimulation({ seed: 731 });
  try {
    await w.init(); await w.jump(301);
    const O = w.sandbox.H.ops, T = 'term.ops.main';
    const realDependents = O.deps.dependents.bind(O.deps);
    if (MUTANT === 'supply-no-dependents') O.deps.dependents = () => [];
    const feeders = O.deps.edges().filter((e) => e.via === 'feeder breaker');
    ok(feeders.length >= 60, 'registry lists the feeder breakers', feeders.length);
    let unknown = 0;
    for (const f of feeders) {
      const b = f.to, ev = O.controls.press(b + '.open_button', { by: 'test' }, { hold: false });
      await w.jump(3);
      const row = O.work.list({ terminal: T, recent: 200 }).find((r) => r.eventId === ev.id);
      const c = row && row.conditions.find((x) => x.id === 'supply-breaker');
      const dep = realDependents(f.from).map((d) => d.from), rec = O.consoles.controlRecord(b + '.close_button');
      const reach = O.equip.observe(b, 'state', { terminal: T }).reachable;
      if (c && c.state === 'unknown') unknown++;
      ok(c && O.power.breaker(b).state !== 'closed' && (c.state === 'unmet' ? dep.every((x) => c.supplies.includes(x)) && (!rec || (c.control && c.control.id === b + '.close_button')) : c.state === 'unknown' && !reach), 'feeder breaker ' + b + ' open: row guidance unmet with dependents and CLOSE control', c && [c.state, reach]);
      O.controls.press(b + '.close_button', { by: 'test' }, { hold: false });
      await w.jump(3);
    }
    ok(unknown <= 10, 'unknown only for breakers that cut the terminal itself', unknown);
  } finally { w.close(); }
}
(async () => {
  // Note: WORK_ONLY=categories runs the category/copy/water scenario alone (targeted RED/GREEN); the default runs all three.
  if (process.env.WORK_ONLY !== 'categories' && process.env.WORK_ONLY !== 'supply') { const a = await scenarioClosed(); a.w.close(); await scenarioTripped(); }
  if (process.env.WORK_ONLY !== 'categories') await scenarioSupply();
  if (process.env.WORK_ONLY !== 'supply') await scenarioCategories();
  console.log(pass.map((p) => 'PASS ' + p).join('\n'));
  if (MUTANT) mutate.survived('work ' + MUTANT, pass.length + ' checks passed');
  console.log('work checks passed: ' + pass.length);
})().catch((e) => {
  console.error(pass.map((p) => 'PASS ' + p).join('\n')); console.error('FAIL ' + (e.stack || e));
  // Warning: under a mutant only an assertion failure is a kill; a crash in the product is exit 2.
  if (MUTANT) { if (e && e.code === 'ERR_ASSERTION') mutate.killed('work ' + MUTANT, e.message); mutate.broken('work ' + MUTANT, e); }
  process.exitCode = 1;
});
