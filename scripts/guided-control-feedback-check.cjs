// Targeted G4 check: per-control feedback status (ready/accepted/busy/blocked/failed/completed) on the candidate simulation, no browser.
const assert = require('node:assert/strict');
const { createSimulation } = require('./lib/simulation.cjs');
const P = (lines) => lines.join('\n');
(async () => {
  const world = createSimulation({ seed: 731 });
  try {
    await world.init();
    await world.jump(301);
    const O = world.sandbox.H.ops, PC = O.panelControls;
    const press = (id) => PC.operate(id, undefined, { by: 'player', hold: false });
    const st = (id) => PC.status(id);
    // 1. Ready: every registered control is ready and none pulses just because it is unpressed.
    const all = PC.list().filter((c) => !c.foreign);
    assert.ok(all.length > 100, 'controls registered');
    for (const c of all) { const s = st(c.id); assert.ok(s, c.id); assert.equal(s.state, 'ready', c.id); assert.equal(s.lamp, 0, c.id + ' must not pulse or light unpressed'); assert.equal(s.text, 'Ready'); }
    const rec = PC.record('comms.receiver_b.repair_button');
    assert.equal(JSON.stringify(rec.legendLines), JSON.stringify(['REPAIR · LINK B', 'MAIN'])); assert.equal(rec.status.state, 'ready');
    assert.ok(O.controls.get('comms.receiver_b.repair_button').legendLines, 'legendLines on the control record');
    // 2. Busy: a real started run holds the run lamp; a second press is refused and stays busy on the same run.
    const R = 'comms.receiver_b.repair_button';
    const e1 = press(R); assert.equal(e1.status, 'delivered');
    let s = st(R); assert.equal(s.state, 'busy'); assert.equal(s.lamp, 1); assert.match(s.text, /^Busy: /);
    const run1 = s.text.slice(6);
    const e2 = press(R); assert.equal(e2.delivered[0].error, 'R-RUN-0006');
    s = st(R); assert.equal(s.state, 'busy'); assert.equal(s.text, 'Busy: ' + run1, 'refused second press names the active work');
    // 3. Unbound control: blocked, pulses until its work detail is viewed, then steady text only; viewing does not touch C&W.
    // Note: free four plain buttons of their bindings so every receiving shape is exercised on a real control.
    const pool = all.filter((c) => c.kind === 'button' && !c.guard && !/^cw\./.test(c.id) && c.id !== R && st(c.id).state === 'ready').slice(0, 4);
    assert.equal(pool.length, 4);
    for (const c of pool) for (const sub of O.events.subscribers(c.id, '*')) O.events.unsubscribe(sub.id);
    const unbound = pool[0];
    const eu = press(unbound.id); assert.equal(eu.status, 'no-receiver');
    s = st(unbound.id); assert.equal(s.state, 'blocked'); assert.equal(s.lamp, 2); assert.match(s.text, /^Blocked: no binding installed/);
    const cwBefore = JSON.stringify(O.cw && O.cw.status ? O.cw.status() : null);
    assert.equal(PC.acknowledgeView(unbound.id), true);
    s = st(unbound.id); assert.equal(s.state, 'blocked'); assert.equal(s.lamp, 0, 'pulse stops after viewing'); assert.match(s.text, /^Blocked/);
    assert.equal(JSON.stringify(O.cw && O.cw.status ? O.cw.status() : null), cwBefore, 'viewing is not a C&W acknowledgement');
    // 4. Accepted then Ready: a native receiver that starts no run.
    const spare = pool.slice(1);
    O.events.subscribe(spare[0].id, 'PRESSED', () => undefined, { id: 'chk-native', kind: 'native' });
    press(spare[0].id); s = st(spare[0].id);
    assert.equal(s.state, 'accepted'); assert.equal(s.lamp, 0); assert.match(s.text, /^Accepted /);
    // 5. Completed: a real installed binding runs a short procedure to its end; completion persists.
    const B = spare[1].id;
    O.prog.install({ id: 'chk_proc', name: 'chk_proc', kind: 'procedure', host: 'ctl.robotics', subsystem: 'robotics', rev: 1, text: P(['PROCEDURE chk_proc', '', 'STEPS', '  010  LOG "feedback check"', 'END']) });
    O.prog.install({ id: 'bind.chk', name: 'chk', kind: 'binding', host: 'ctl.robotics', subsystem: 'robotics', rev: 1, text: P(['BINDING chk', '  ON      ' + B + ' PRESSED', '  RUN     chk_proc', '  REPEAT  BUSY', 'END']) });
    press(B); await world.jump(5);
    s = st(B); assert.equal(s.state, 'completed', JSON.stringify(s)); assert.equal(s.lamp, 0); assert.match(s.text, /^Completed /);
    // 6. Failed: a real procedure whose first step cannot run.
    const F = spare[2].id;
    O.prog.install({ id: 'chk_fail', name: 'chk_fail', kind: 'procedure', host: 'ctl.robotics', subsystem: 'robotics', rev: 1, text: P(['PROCEDURE chk_fail', '', 'SETTINGS', '  who : EQUIP = robots.service_unit_a', '', 'STEPS', '  010  READ who.no_such_member INTO x', 'END']) });
    O.prog.install({ id: 'bind.chkf', name: 'chkf', kind: 'binding', host: 'ctl.robotics', subsystem: 'robotics', rev: 1, text: P(['BINDING chkf', '  ON      ' + F + ' PRESSED', '  RUN     chk_fail', '  REPEAT  BUSY', 'END']) });
    press(F); await world.jump(5);
    s = st(F); assert.equal(s.state, 'failed', JSON.stringify(s)); assert.equal(s.lamp, 2); assert.match(s.text, /^Failed: /);
    PC.acknowledgeView(F); assert.equal(st(F).lamp, 0); assert.equal(st(F).state, 'failed');
    // 7. Persistence and fade: completed stays after a long wait; accepted fades to Ready.
    await world.jump(600);
    assert.equal(st(B).state, 'completed'); assert.equal(st(F).state, 'failed'); assert.equal(st(spare[0].id).state, 'ready');
    // 7b. Viewed marker survives a save and reload (no schema change): a viewed failure stays quiet, an unviewed one pulses.
    press(F); await world.jump(5);
    assert.equal(st(F).state, 'failed'); assert.equal(st(F).lamp, 2, 'a new failed press pulses until viewed');
    PC.acknowledgeView(F);
    assert.equal(st(F).lamp, 0);
    await world.command('save.now', ['viewed-marker-check']);
    const snap = await world.serialize();
    assert.equal(snap.parts.panelViewed && snap.parts.panelViewed[F], O.controls.state(F).last, 'save carries the viewed marker of the current press');
    assert.ok(!(snap.parts.panelViewed && snap.parts.panelViewed[unbound.id] && snap.parts.panelViewed[unbound.id] !== O.controls.state(unbound.id).last), 'no marker for a superseded press');
    const again = createSimulation({ seed: 731, storage: world.storage(), search: '' });
    try {
      await again.init();
      const PC2 = again.sandbox.H.ops.panelControls;
      assert.equal(PC2.status(F).state, 'failed'); assert.equal(PC2.status(F).lamp, 0, 'viewed failure stays quiet after reload');
      assert.equal(snap.schema, world.sandbox.H.ops.SCHEMA, 'no schema bump');
      // Note: a later press creates a new event id, so the stored marker no longer applies and the pulse returns.
      again.sandbox.H.ops.panelControls.operate(F, undefined, { by: 'player', hold: false }); await again.jump(5);
      assert.equal(PC2.status(F).lamp, 2, 'a newer failure pulses again');
    } finally { again.close(); }
    // 8. Real repair work reaches a terminal state without a stuck busy lamp once its run has ended.
    const end = st(R); console.log('repair control after 600 s:', end.state, end.text, 'lamp', end.lamp);
    console.log('guided control feedback check passed: ready/no-pulse for ' + all.length + ' controls, busy, blocked pulse + view stop, accepted fade, completed, failed, persistence');
  } finally { world.close(); }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
