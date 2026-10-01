// Note: Node simulation checks for H0/H1 opening behaviour: startup paths, ACK versus active fault, record removal, save tolerance. No browser.
// Note: usage: node scripts/guided-opening-check.cjs [--legacy] ; --legacy shows the old "annunciations only" view logic (expected to fail the ACK check).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');

const JS = path.resolve(__dirname, '../public/endurance/js');
const REMOVED = ['records.ops.wayfinding', 'records.ops.active_debris_report'];
const results = [];
const check = (name, ok, detail) => { results.push([name, !!ok]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + JSON.stringify(detail))); };
const legacy = process.argv.includes('--legacy');

function api(world) {
  const ev = (s) => vm.runInContext(s, world.sandbox);
  // Note: the same observation the Ops view makes for a device: first status-like obs field, read from the console terminal.
  const checks = () => {
    const out = {};
    for (const d of ev('H.ops.faults.candidateDevices(H.ops.faults.fromOperations(H.ops.op.list()), 8)')) {
      const f = 'link_status';
      const o = ev(`H.ops.equip.observe(${JSON.stringify(d)}, ${JSON.stringify(f)}, { terminal: 'term.ops.main' })`);
      out[d] = { reachable: !!o.reachable, sample: o.sample || null, field: f };
    }
    return out;
  };
  const faults = () => {
    world.sandbox.__chk = checks();
    return ev(`(() => { const O = H.ops, F = O.faults; const diag = F.fromOperations(O.op.list(), (c) => (O.diag.get(c) || {}).title || c);
      return F.build({ active: O.cw.active(), history: O.cw.history(30), diag, checks: __chk, label: (id) => { const d = O.equip.get(id); return { label: d ? d.label : null, room: d && d.location ? d.location.room : null, doc: null }; } }); })()`);
  };
  return { ev, faults };
}

async function fresh(search, seed = 731) {
  const w = createSimulation({ seed, search });
  await w.init();
  return w;
}

(async () => {
  // ---- A01 startup parity: plain, debug=1, explicit incident disable
  const worlds = {};
  for (const [k, s] of [['plain', '?newrun=1'], ['debug', '?newrun=1&debug=1'], ['noincident', '?newrun=1&opsIncident=0']]) worlds[k] = await fresh(s);
  try {
    for (const w of Object.values(worlds)) { assert.equal(api(w).ev('H.ops.clock.t'), -299); await w.jump(301); }
    const snap = (w) => api(w).ev('JSON.stringify({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), cw: H.ops.cw.active().map((a) => [a.cls, a.code, a.id, a.acked]), trip: H.ops.power && H.ops.power.breaker ? H.ops.power.breaker("power.cb.s4.hull") : null })');
    const sp = snap(worlds.plain), sd = snap(worlds.debug), sn = snap(worlds.noincident);
    check('A01 fresh start: pre-roll -299 then one 301 s advance reaches t=2 (D214 10:05:01)', JSON.parse(sp).t === 2 && JSON.parse(sp).clock === 'D214 10:05:01', sp);
    check('A01 debug=1 gives the same seeded incident, caution and breaker state as production', sp === sd, { plain: sp, debug: sd });
    check('A01 opsIncident=0 is the only explicit suppression (no caution raised)', JSON.parse(sn).cw.length === 0 && sp !== sn, sn);
    const p = JSON.parse(sp).cw.map((x) => x[1]).sort();
    check('A01 opening cautions are the hull impact and the sector 4 breaker trip', p.join() === 'IMPACT,TRIP', p);

    // ---- H0 default boundary state (read-only record for the routes agent)
    const b = (id) => api(worlds.plain).ev(`JSON.stringify(H.ops.atmo.boundary(${JSON.stringify(id)}))`);
    const leaf = (g) => [0, 1, 2].map((i) => JSON.parse(b(`bnd.gate_${g}_door_${i}`)));
    const doorsClosedAuto = (g) => leaf(g).every((s) => s.position === 0 && s.mode === 'auto' && s.powered && s.operable && !s.jammed && !s.blocked);
    check('H0 record: gate A1 pedestrian leaves default closed, auto, powered, not jammed (not pre-opened)', doorsClosedAuto('a1'), leaf('a1'));
    check('H0 record: gate F1 pedestrian leaves default closed, auto, powered, not jammed', doorsClosedAuto('f1'), leaf('f1'));
    check('H0 record: gate F2 pedestrian leaves default closed, auto, powered, not jammed', doorsClosedAuto('f2'), leaf('f2'));
    console.log('INFO  A1 membrane ' + b('bnd.gate_a1_membrane') + ' | F1 membrane ' + b('bnd.gate_f1_membrane') + ' | F2 membrane ' + b('bnd.gate_f2_membrane'));
    console.log('INFO  gates: ' + api(worlds.plain).ev('JSON.stringify(H.ops.plant.BNDS.filter((x) => /gate_(a1|f1|f2)_door_1/.test(x.id)).map((x) => [x.id, x.a, x.b]))'));

    // ---- A02/G1 ACK versus active fault
    const w = worlds.plain, A = api(w);
    let items = A.faults();
    check('G1 at t=2 the list holds the impact and the breaker trip, and no E-LINK-0217 yet', items.length >= 2 && !items.some((x) => /E-LINK-0217/.test(x.title + JSON.stringify(x.diags))), items.map((x) => x.key));
    const runs2 = A.ev('H.ops.runs.list({ limit: 60 }).map((r) => ({ program: r.program, status: r.status }))');
    const ops2 = A.ev('H.ops.op.list().map((o) => ({ kind: o.kind, status: o.status, device: o.device }))');
    check('G1 at t=2 no operation has failed yet, so no failure is displayed', !ops2.some((o) => o.status === 'failed') && !runs2.some((r) => r.status === 'failed'), { runs2, ops2 });
    await w.jump(40);
    const pending = A.ev('H.ops.runs.list({ limit: 60 }).map((r) => ({ program: r.program, status: r.status }))');
    check('G1 while restoration is pending its run is current (running/waiting), not failed', pending.some((r) => /restore_loop_config/.test(r.program) && ['running', 'waiting'].includes(r.status)) && !A.ev('H.ops.op.list().some((o) => o.status === "failed")'), pending);
    await w.jump(150);
    items = A.faults();
    const link = items.find((x) => x.diags.some((d) => d.code === 'E-LINK-0217'));
    check('G1 after the restore failed, the Loop B controller no-acknowledgement condition is listed, unacknowledged', link && link.ack === false && /controller/i.test(link.deviceLabel || '') && link.check && link.check.reachable === false, link);
    check('G1 the newest caution leads the list; the trip stays listed', items[0].key === link.key && items.some((x) => x.code === 'TRIP'), items.map((x) => x.key));
    A.ev('H.ops.cw.acknowledge("all", null)');
    await w.jump(2);
    const afterAck = A.faults();
    const stillCw = A.ev('H.ops.cw.active().map((a) => a.code)');
    const legacyEmpty = stillCw.every((c) => c !== 'AUTO_FAIL' && c !== 'IMPACT');
    check('A02 ACK clears the transient annunciations by existing C&W policy (premise of the old view logic)', legacyEmpty && stillCw.includes('TRIP'), stillCw);
    const linkAfter = afterAck.find((x) => x.diags.some((d) => d.code === 'E-LINK-0217'));
    if (legacy) {
      const oldViewShowsLink = A.ev('H.ops.cw.active().some((a) => /E-LINK-0217/.test(a.title))');
      check('LEGACY old view (C&W annunciations only) still shows the Loop B controller condition after ACK', oldViewShowsLink, 'no C&W entry carries E-LINK-0217 after ACK');
    } else {
      check('A02 after ACK the controller condition is still listed (acknowledged is not cleared)', !!linkAfter && linkAfter.state === 'present' && linkAfter.check.reachable === false, afterAck.map((x) => x.key));
      check('A02 the ACKed trip stays listed as Acknowledged while its condition is present', afterAck.some((x) => x.code === 'TRIP' && x.ack === true && x.cond === true && A.ev('H.ops.faults.ackText') && x.state === 'present'), afterAck.map((x) => [x.key, x.ack]));
      check('A02 wording separates Acknowledged from Cleared', !!linkAfter && /cleared after acknowledge/i.test(A.ev('H.ops.faults.ackText')(linkAfter)) && A.ev('H.ops.faults.ackText')(afterAck.find((x) => x.code === 'TRIP')) === 'Acknowledged', linkAfter && linkAfter.annunciationCleared);
    }

    // ---- H0 IDs used by H1-H4 and spec F2 exist in the candidate
    const IDS = 'term.ops.main term.comms.prog term.flight.prog term.computers.prog term.thermal.prog doc.thermal station.thermal term.power.prog panel.power.cb.s4.hull station.board.s4 doc.power term.robotics.prog doc.robotics station.receiver_service station.fab term.stores.vault term.stores term.docking.prog doc.docking panel.bnd.hull_door_4 term.science.prog doc.science info.labs term.garden.prog doc.garden term.water.prog doc.water term.lifesupport.prog doc.lifesupport info.medical info.haven term.ops.alt bind.receiver_b_repair_button bind.receiver_b2_repair_button replace_service_link comms.receiver_b.repair_button comms.receiver_b.repair_backup_button comms.service_connection_b comms.service_connection_b2 stores.locker_a.link_03 stores.service_link_module_b power.cb.s4.hull thermal.controller_b thermal.loop_b records.thermal_loop_b.baseline cw.ack.ops_main'.split(' ');
    const finder = A.ev(`(id) => { const O = H.ops, t = (f) => { try { return !!f(); } catch (e) { return false; } };
      return t(() => O.term.get(id)) || t(() => O.equip.get(id)) || t(() => O.prog.get(id)) || t(() => O.controls.get(id)) || t(() => O.records.get(id)) || t(() => O.entity.get(id)) || t(() => O.panelControls.stations().some((s) => s.id === id)); }`);
    const missingIds = IDS.filter((id) => !finder(id));
    check('H0 all ' + IDS.length + ' IDs used by H1-H4 / F2 exist in the candidate registries', missingIds.length === 0, missingIds);

    // ---- E4 record removal
    const recIds = A.ev('H.ops.records.list().map((r) => r.id)');
    check('E4 neither removed record is registered', REMOVED.every((id) => !recIds.includes(id) && A.ev(`H.ops.records.get(${JSON.stringify(id)})`) === null), REMOVED.filter((id) => recIds.includes(id)));
    check('E4 campaign record index has no removed record and no directory-category notice', REMOVED.every((id) => !A.ev('H.ops.campaign.records()').includes(id)) && !A.ev('H.ops.records.list().some((r) => r.category === "directory")'));
    let hits = [];
    for (const f of fs.readdirSync(JS).filter((n) => n.endsWith('.js'))) {
      const text = fs.readFileSync(path.join(JS, f), 'utf8');
      for (const id of REMOVED) if (text.includes(id)) hits.push(f + ':' + id);
      if (/ · REPORT: OPS · SPOKE A/.test(text)) hits.push(f + ':suffix');
    }
    const html = fs.readFileSync(path.resolve(JS, '../index.html'), 'utf8');
    for (const id of REMOVED) if (html.includes(id)) hits.push('index.html:' + id);
    check('E4 no source refers to the removed records or the REPORT suffix hint', hits.length === 0, hits);

    // ---- E4 save tolerance: a save made before the removal carries copy state for the removed record
    await w.command('save.now', ['opening-check']);
    const storage = w.storage();
    const key = Object.keys(storage).find((k) => /run/.test(k) && typeof storage[k] === 'string' && storage[k].length > 1000);
    const save = JSON.parse(storage[key]);
    const parts = save.ops && save.ops.parts;
    assert.ok(parts && parts.services, 'services part present in the save');
    parts.services.copies = parts.services.copies || {};
    for (const id of REMOVED) parts.services.copies[id] = [{ store: 'store.ops_servers', t: 1, ok: true }, { store: 'store.havend', t: 1, ok: true }];
    parts.services.lost = parts.services.lost || {};
    // Note: an older save may also have marked the removed records as lost; lost() must not list them without a title.
    for (const id of REMOVED) parts.services.lost[id] = 5;
    storage[key] = JSON.stringify(save);
    const before = A.ev('H.ops.clock.t');
    const back = createSimulation({ seed: 731, storage, search: '' });
    try {
      await back.init();
      const B = api(back);
      check('E4 restored legacy save: removed records are not registered, listed or readable', REMOVED.every((id) => B.ev(`H.ops.records.get(${JSON.stringify(id)})`) === null) && REMOVED.every((id) => !B.ev('H.ops.records.list().map((r) => r.id)').includes(id)), B.ev('H.ops.records.list().map((r) => r.id)').filter((id) => REMOVED.includes(id)));
      check('E4 restored legacy save: lost() lists no removed record and every listed record has a title', JSON.stringify(B.ev('H.ops.recordStores.lost()')).length > 0 && B.ev('H.ops.recordStores.lost().every((r) => typeof r.title === "string" && r.title.length > 0)') && REMOVED.every((id) => !B.ev('H.ops.recordStores.lost().map((r) => r.id)').includes(id)), B.ev('H.ops.recordStores.lost()'));
      check('E5 resume neither advances nor repositions the world clock', Math.abs(B.ev('H.ops.clock.t') - before) < 1e-6, { saved: before, restored: B.ev('H.ops.clock.t') });
      check('E5 resumed world keeps the acknowledged state and listed trip (no re-raise, no re-ack)', B.ev('H.ops.cw.active().filter((a) => a.code === "TRIP").every((a) => a.acked === true)'), B.ev('H.ops.cw.active().map((a) => [a.code, a.acked])'));
    } finally { back.close(); }
  } finally { for (const w of Object.values(worlds)) w.close(); }

  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
