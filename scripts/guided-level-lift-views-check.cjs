#!/usr/bin/env node
'use strict';
// Note: C-033 generality: every level lift (C.LEVEL_LIFTS) appears in the registry, C&W place text, fault, work and documentation data surfaces like the spoke lifts; no browser.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
let failed = 0;
const report = (name, cond, detail) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 300))); };

// Note: one assertion pass over the sandbox; returns the labels of failed assertions so the mutation proof can count them.
async function assertSurfaces(w, ev, say) {
  const bad = [];
  const ok = (name, cond, detail) => { say(name, cond, detail); if (!cond) bad.push(name); };
  const O = ev('H.ops');
  const LV = ev('JSON.parse(JSON.stringify(H.C.LEVEL_LIFTS))');
  ok('five level lifts in the table', LV.length === 5 && new Set(LV.map((l) => l.id)).size === 5, LV.map((l) => l.id));
  const spoke = 'transport.spoke_a';
  const ref = O.equip.get(spoke);
  const grp = (e) => (e.groups || []).slice().sort().join(',');
  for (const l of LV) {
    const id = 'transport.level_' + l.id, e = O.equip.get(id), d = O.equip.get(id + '.drive');
    // ---- registry (feeds C&W place text, fault labels, work scope)
    ok(id + ' registered like a spoke lift (kind, subsystem, host, interface)', !!e && e.kind === ref.kind && e.subsystem === ref.subsystem && e.host === ref.host && e.interfaces.some((i) => i.code === 'LIFT_CTL'), e && [e.kind, e.subsystem, e.host]);
    ok(id + ' is in the lift groups', !!e && (e.groups || []).includes('transport.lifts') && (e.groups || []).includes('transport.levels'), e && e.groups);
    ok(id + '.drive registered with LIFT_DRV and the drive group', !!d && d.interfaces.some((i) => i.code === 'LIFT_DRV') && (d.groups || []).includes('transport.drives') && d.subsystem === ref.subsystem, d && d.groups);
    ok(id + ' has a place text for the C&W and fault views (location.room)', !!e && !!(e.location && e.location.room) && !!(d && d.location && d.location.room), e && e.location);
    // ---- documentation
    const dh = O.docs.list().filter((m) => m.id === 'LIFT-OPS')[0];
    const text = JSON.stringify(dh && dh.sections || []);
    ok(id + ' named in LIFT-OPS', text.includes(id) && text.includes(l.room), null);
    const lc = O.docs.list().filter((m) => m.id === 'IF-LIFT-CTL-001')[0], ld = O.docs.list().filter((m) => m.id === 'IF-LIFT-DRV-001')[0];
    ok(id + ' named in IF-LIFT-CTL-001 and IF-LIFT-DRV-001 equipment', !!lc && !!ld && lc.covers.equipment.includes(id) && ld.covers.equipment.includes(id + '.drive'), [lc && lc.covers.equipment, ld && ld.covers.equipment]);
    const hit = (ev('H.ops.content.docs.search') ? ev('H.ops.content.docs.search')('doc.ops', id) : []).filter((r) => r.kind === 'equipment' && r.id === id);
    ok(id + ' found by the documentation search at doc.ops like ' + spoke, hit.length === 1, hit.length);
    // ---- controls (physical, documented, programmable at the transport terminal)
    for (const c of ['landing_deck.call_button', 'landing_level.call_button', 'cab.button_deck', 'cab.button_level']) {
      const rec = O.controls.record(id + '.' + c);
      ok(id + '.' + c + ' control with doc and programming terminal', !!rec && (rec.documentation || []).includes('doc.ops') && (rec.programmingTerminals || []).includes('term.transport.prog'), rec && [rec.documentation, rec.programmingTerminals]);
    }
    for (const p of ['lift_dispatch_level_' + l.id, 'lift_doors_level_' + l.id, 'lift_motion_level_' + l.id, 'lift_level_' + l.id + '_deck_call', 'lift_level_' + l.id + '_car_level']) ok('program ' + p + ' installed on ctl.transport', !!O.prog.get(p), null);
  }
  ok('spoke lift reference group differs only by the spoke group', grp(ref) === 'transport.lifts,transport.spokes', grp(ref));
  // ---- fault view: a report on a level lift lists like one on a spoke lift
  const mk = (device) => ({ code: 'E-LFT-0102', device, detail: 'x', id: 'd' + device, t: 1, title: 'no drive supply' });
  const faults = O.faults.build({ active: [], history: [], diag: [mk(spoke), ...LV.map((l) => mk('transport.level_' + l.id))], checks: {}, label: (id) => { const e = O.equip.get(id); return { label: e && e.label, room: e && e.location && e.location.room, doc: e && e.docTerminal || null }; } });
  ok('fault view lists one row per lift', faults.length === 1 + LV.length, faults.length);
  ok('fault rows carry device label and room', faults.every((f) => f.deviceLabel && f.where), faults.map((f) => [f.device, f.deviceLabel, f.where]));
  // ---- RD-1: the manual's level lift figures equal the program and the machine constants (the program text and LEVEL_TOL are the source of truth)
  {
    const dh = O.docs.list().filter((m) => m.id === 'LIFT-OPS')[0];
    const sec = (n) => String(((dh && dh.sections || []).find((x) => String(x.n) === String(n)) || {}).body || '');
    const prog = ev("H.opsBind.lift.sources.motionSrc('level_" + LV[0].id + "', 'level')");
    const num = (re, t) => { const m = re.exec(t); return m ? +m[1] : NaN; };
    const code = { top: num(/top_speed\s*:\s*SPEED\s*=\s*([\d.]+) m\/s/, prog), accel: num(/\n\s*accel\s*:\s*ACCEL\s*=\s*([\d.]+) m\/s2/, prog), ramp: num(/ramp\s*:\s*DURATION\s*=\s*([\d.]+) s/, prog), speed: num(/level_speed\s*:\s*SPEED\s*=\s*([\d.]+) m\/s/, prog), zone: num(/level_zone\s*:\s*LENGTH\s*=\s*([\d.]+) m/, prog) };
    const tolCm = ev('H.opsBind.lift.geom.LEVEL_TOL') * 100;
    ok('level motion program constants parsed (top, accel, ramp, level speed, level zone)', Object.values(code).every(Number.isFinite), code);
    const four = sec(4), three = sec(3);
    const doc = { top: num(/cruises at up to ([\d.]+) m\/s/, four), accel: num(/motion program cruises at up to [\d.]+ m\/s, accelerates at ([\d.]+) m\/s²/, four), ramp: num(/with a ([\d.]+) s ramp/, four), speed: num(/levels at ([\d.]+) m\/s/, four), zone: num(/within ([\d.]+) m of the landing/, four) };
    ok('LIFT-OPS section 4 level figures equal the motion program (RD-1)', JSON.stringify(doc) === JSON.stringify(code), { doc, code });
    ok('LIFT-OPS section 3 levelling tolerance equals LEVEL_TOL (' + tolCm + ' cm)', num(/within ([\d.]+) cm of the landing/, three) === tolCm, three.slice(0, 160));
  }
  // ---- the views contain no lift-specific id literal (data-driven)
  for (const f of ['90-ops-cw.js', '87b-ops-faults.js', '87w-ops-work.js', '86a-ops-docs.js', '88-ops-save.js']) {
    const src = fs.readFileSync(path.join(JS, f), 'utf8');
    ok(f + ' has no lift id literal', !/transport\.(spoke_|central|pod|level_)|E-LFT/.test(src), null);
  }
  return bad;
}

// Note: work view: a car-panel press on each level lift becomes a work row on its device for the transport programming terminal, like a spoke lift press.
async function workRows(w, ev, say) {
  const O = ev('H.ops');
  const ids = ['transport.spoke_a', ...ev('H.C.LEVEL_LIFTS').map((l) => 'transport.level_' + l.id)];
  for (const id of ids) {
    const btn = id + '.cab.button_' + (id.includes('spoke') ? 'garden' : 'level');
    const ev0 = O.controls.press(btn, { by: 'test' }, { hold: false });
    say(id + ' ' + btn + ' press accepted', !!ev0, null);
  }
  await w.jump(3);
  const rows = O.work.list({ terminal: 'term.transport.prog' });
  for (const id of ids) {
    const btn = id + '.cab.button_' + (id.includes('spoke') ? 'garden' : 'level');
    const row = rows.find((r) => r.controlId === btn);
    say('work view has a row for the car-panel press on ' + id + ' (control, label, state)', !!row && !!row.label && !!row.state, row && [row.label, row.state]);
  }
  for (const id of ids) {
    const calls = O.equip.get(id).impl.read('calls', {});
    say('call register of ' + id + ' holds the press', calls && calls.v && (calls.v.v !== undefined ? calls.v.v : calls.v) >= 1, calls && calls.v);
  }
}

(async () => {
  const w = createSimulation({ seed: 731 });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  try {
    await w.init();
    await w.jump(5);
    const bad0 = await assertSurfaces(w, ev, report);
    report('baseline: no failed surface assertion', bad0.length === 0, bad0);
    await workRows(w, ev, report);
    // ---- mutation proof: each mutant must make the same assertions fail
    const O = ev('H.ops');
    const quiet = () => {};
    const e = O.equip.get('transport.level_spares');
    const grpSave = e.groups.slice();
    e.groups = ['transport.lifts'];
    const m1 = await assertSurfaces(w, ev, quiet);
    e.groups = grpSave;
    report('mutant: level lift dropped from transport.levels is detected', m1.length >= 1, m1);
    const loc = e.location;
    e.location = {};
    const m2 = await assertSurfaces(w, ev, quiet);
    e.location = loc;
    report('mutant: level lift without place text is detected', m2.length >= 1, m2);
    const man = O.docs.list().filter((m) => m.id === 'LIFT-OPS')[0];
    const secSave = JSON.stringify(man.sections);
    const bodyKey = man.sections.map((s) => s.body);
    man.sections.forEach((s) => { if (typeof s.body === 'string') s.body = s.body.split('transport.level_haven_d').join('transport.x'); });
    const m3 = await assertSurfaces(w, ev, quiet);
    man.sections.forEach((s, i) => { s.body = bodyKey[i]; });
    report('mutant: manual without a level lift id is detected', m3.length >= 1, m3);
    // Note: the old wrong figures (0.12 m/s within 0.3 m) must be caught.
    man.sections.forEach((x) => { if (typeof x.body === 'string') x.body = x.body.split('levels at 0.1 m/s within 0.15 m').join('levels at 0.12 m/s within 0.3 m'); });
    const m4 = await assertSurfaces(w, ev, quiet);
    man.sections.forEach((x, i) => { x.body = bodyKey[i]; });
    report('mutant: manual with the old levelling figures is detected', m4.length >= 1, m4);
    report('manual restored', JSON.stringify(man.sections) === secSave);
    const bad1 = await assertSurfaces(w, ev, quiet);
    report('after mutants restored: all surface assertions pass again', bad1.length === 0, bad1);
  } catch (err) {
    failed++; console.log('FAIL exception ' + (err && err.stack || err));
  } finally { try { await w.close(); } catch (e) { /* Note: already closed. */ } }
  console.log(failed ? 'FAILED ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
