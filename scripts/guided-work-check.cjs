'use strict';
// Note: targeted checks of the category-neutral work model (O.work, js/87w-ops-work.js) on the candidate worker files; no browser.
const assert = require('node:assert/strict');
const { createSimulation } = require('./lib/simulation.cjs');
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 400))); pass.push(label); };
const STALE = 'stores.locker_a.link_03', SPARE = 'stores.service_link_module_b';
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
    ok(busy && busy.busy && busy.existingOperationId === mainOp.id && /Already running/.test(busy.statusLabel), 'repeat press shows Already running with the existing order', busy && [busy.statusLabel, busy.existingOperationId]);
    ok(orders(O, 'replace_module').length === before + 2, 'repeat press created no duplicate order');
    // Note: after two minutes the caller times out; the order keeps its identity and continues.
    await w.jump(150);
    rows = O.work.list({ terminal: TERM });
    const m2 = rows.find((r) => r.operationId === mainOp.id);
    ok(m2.callerTimedOut && m2.callerStatus === 'failed', 'caller timeout is recorded separately', [m2.callerStatus, m2.callerTimedOut]);
    ok(m2.operationStatus === 'running' && ['working', 'blocked'].includes(m2.state) && /^Caller timed out/.test(m2.statusLabel), 'order continues after caller timeout', [m2.operationStatus, m2.state, m2.statusLabel]);
    ok(m2.abort && /STOP/.test(m2.abort.label), 'abort control location retained');
    ok(m2.timeline.some((x) => x.state === 'completed') && m2.timeline.some((x) => x.state === 'pending'), 'timeline has completed and pending phases');
    ok(!m2.timeline.some((x) => x.state === 'pending' && x.key === 'ROB_DRV.halt'), 'conditional recovery step is not listed as a pending phase');
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < 20; i++) O.work.list({ terminal: TERM });
    const perCall = Number(process.hrtime.bigint() - t0) / 20 / 1e6;
    ok(perCall < 25, 'work.list stays cheap (ms per call: ' + perCall.toFixed(1) + ')', perCall);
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
    for (let t = 0; t < 1500 && find().state !== 'completed'; t += 20) await w.jump(20);
    const fin = find();
    ok(fin.state === 'completed' && /Completed at/.test(fin.statusLabel) && /Check.* passed|passed/.test(fin.statusLabel), 'completed order keeps result and link-check note', fin.statusLabel);
    const fu = O.work.followUps(mainOp.id, { terminal: TERM });
    ok(fu && fu.completed && Array.isArray(fu.started), 'follow-up relationships are derived from DONE subscriptions', fu && [fu.started.length, fu.waiting.length]);
    ok(fu.started.length >= 1 && fu.started.every((x) => x.runId), 'completion event started an installed follow-up run (derived from event delivery)', fu);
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
    const rec = O.records.list((r) => r.type !== 'RX_PACKAGE' && r.copies && r.copies.length)[0];
    const stores = O.equip.list((e) => e.interfaces.some((i) => i.code === 'REC_STORE')).map((e) => e.id);
    if (rec && stores.length > 1) {
      const src = rec.copies[0].store, dst = stores.find((s) => s !== src);
      const cp = O.dispatch.call(src, 'copy_record', { record: rec.id, destination: dst }, { terminal: 'term.computers.prog' });
      if (cp.ok) {
        await w.jump(5);
        const crow = O.work.list({ terminal: 'term.computers.prog' }).find((r) => r.operationId === cp.op.id);
        ok(crow && crow.category === 'transfer' && crow.executorKind === 'transfer service', 'record copy order uses the same model', crow && [crow.category, crow.state]);
      }
    }
  } finally { w.close(); }
}
(async () => {
  const a = await scenarioClosed();
  a.w.close();
  await scenarioTripped();
  await scenarioCategories();
  console.log(pass.map((p) => 'PASS ' + p).join('\n'));
  console.log('work checks passed: ' + pass.length);
})().catch((e) => { console.error(pass.map((p) => 'PASS ' + p).join('\n')); console.error('FAIL ' + (e.stack || e)); process.exitCode = 1; });
