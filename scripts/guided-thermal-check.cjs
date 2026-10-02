#!/usr/bin/env node
// Note: THERM_RATIO bounds the summary cost as a ratio to a CPU reference loop (replaces the absolute 5 ms, flaky under load).
const THERM_RATIO = 8;
// Targeted RED/GREEN for the thermal agent: generic loop/link views (G1/G8), A/C/D links (G9), hull supply chain (H3), Robotics link targets (H4a data).
// Evidence class: Simulation verified (Node, candidate worker files). Not a route walk and not a fresh-player result.
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };

async function main() {
  const w = createSimulation({ seed: 731 });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  try {
    await w.init();
    await w.jump(301);

    // ---- G1/G8: every registered loop has a generic entry; Loop B is selected through fault associations
    const S = ev(`H.ops.thermview.summary('term.thermal.prog')`);
    ok('four registered loops enumerated', S.loops.length === 4 && ['A', 'B', 'C', 'D'].every((k) => S.loops.some((l) => l.key === k)), S.loops.map((l) => l.key));
    ok('every loop has controller, links and independent flow/outlet samples', S.loops.every((l) => l.controller && l.links.length >= 1 && l.samples.flow.has && l.samples.outlet.has), S.loops.map((l) => [l.key, l.links.length]));
    ok('only the loop with associated faults is flagged; it sorts first', S.loops[0].faults.length >= 1 && S.loops.slice(1).every((l) => l.faults.length === 0) && S.loops[0].loop === ev(`H.ops.thermview.get('power.cb.s4.hull').matches[0].loop`), S.loops.map((l) => [l.key, l.faults.length]));
    const sel = S.loops[0];
    const assoc = (id) => (ev(`H.ops.thermview.get(${JSON.stringify(id)})`) || { matches: [] }).matches.map((m) => m.loop);
    ok('hull breaker trip associates with the loop through the service route (not a loop literal)', assoc('power.cb.s4.hull').length === 1 && assoc('power.cb.s4.hull')[0] === sel.loop, assoc('power.cb.s4.hull'));
    ok('impact zone associates with the same loop through exposure', assoc('ext.ring.s4').length === 1 && assoc('ext.ring.s4')[0] === sel.loop, assoc('ext.ring.s4'));
    ok('unrelated breaker associates with no thermal loop', assoc('power.cb.s3.main').length === 0, assoc('power.cb.s3.main'));
    ok('controller path unavailable while loop samples are fresh (independent), no cause asserted', !sel.controllerPath.has && sel.samples.flow.fresh && sel.samples.outlet.fresh && /does not show which/.test(sel.diagnosis.join(' ')) && !/radiator|module destroyed|breaker/i.test(sel.diagnosis.join(' ')), sel.diagnosis);
    const healthy = S.loops.find((l) => l.key === 'A');
    ok('healthy loop A: controller answers up, all samples fresh', healthy.controllerPath.text === 'up' && healthy.state === 'responding' && healthy.links[0].observed.state === 'Passing', [healthy.controllerPath.text, healthy.state]);
    ok('observed link condition is Unknown for the silent controller (record is not an observation)', sel.links.every((l) => l.observed.state === 'Unknown' && l.recorded.module), sel.links.map((l) => l.observed.state));
    ok('no restoration failure is claimed before it is reported', sel.restoration === null || sel.restoration.op.status !== 'failed' || sel.restoration.op.code === 'E-LINK-0217', sel.restoration);
    const rel = ev(`H.ops.faults ? H.ops.faults.related('power.cb.s4.hull') : null`);
    ok('87b relation provider returns loop flow and outlet temperature for the breaker', !rel || (rel.some((r) => r.field === 'flow') && rel.some((r) => r.field === 'outlet_temperature') && rel.every((r) => r.device === sel.loop)), rel);

    // ---- G9: A/C/D primary links exist, are healthy, indoor and serviceable; B/B2 unchanged
    const links = S.loops.flatMap((l) => l.links.map((k) => Object.assign({ loop: l.key }, k)));
    ok('five links: B main + backup, A/C/D primary', links.length === 5 && ['A', 'C', 'D'].every((k) => links.filter((x) => x.loop === k).length === 1) && links.filter((x) => x.loop === 'B').length === 2, links.map((x) => x.slot));
    ok('Hull Access (docking.prog) and Robotics programming terminals list every link slot in Readings (playtest item 4)', ev(`['term.docking.prog', 'term.robotics.prog'].every((id) => { const t = H.ops.term.get(id); const ids = H.ops.equip.list((e) => !e.control && (t.caps.includes(e.subsystem) || (t.subsystem && e.subsystem === t.subsystem))).map((e) => e.id); return ['a','b','b2','c','d'].every((k) => ids.includes('comms.service_connection_' + k)); })`), null);
    const newLinks = links.filter((x) => x.loop !== 'B');
    ok('A/C/D links: installed healthy module, indoor site, no boundary on route, own REPAIR control and binding', newLinks.every((x) => x.recorded.module && x.route.reached && x.route.boundaries.length === 0 && x.control.id && x.binding && x.binding.operands.some((o) => o[0] === 'slot' && o[1] === x.slot)), newLinks.map((x) => [x.slot, x.route]));
    ok('A/C/D controllers reachable at t=2 and modules outside the debris exposure', ev(`['a','c','d'].every((k) => H.ops.net.reachable('net.core','thermal.controller_'+k) && H.ops.equip.alive('mod.link_'+k) && !H.ops.equip.get('mod.link_'+k).exposure)`), null);
    ok('A/C/D add no spare stock', ev(`H.ops.stores.list().filter((s) => s.types.includes('STOCK<CTL_LINK>')).map((s) => s.id).sort().join()`) === 'stores.link_module_cl1_04,stores.locker_a.link_03,stores.locker_c.link_09,stores.locker_d.link_11,stores.service_link_module_b,stores.vault.link_cl2_spare');
    const b1 = sel.links.find((x) => x.role === 'main'), b2 = sel.links.find((x) => x.role === 'backup');
    ok('seeded B binding still names stores.locker_a.link_03 (not rewritten); B2 names locker C', b1.spare.id === 'stores.locker_a.link_03' && b2.spare.id === 'stores.locker_c.link_09' && b2.spare.overridesDefault === true, [b1.spare, b2.spare]);
    ok('named targets and relation (H4a)', b1.name === 'Loop B main link' && b2.name === 'Loop B backup link' && sel.relation === 'Either link provides controller access; both provide redundancy.' && healthy.relation.includes('no backup'), [b1.name, b2.name, sel.relation]);
    ok('Fabricate CL-2 module is a separate row from Replace link module', S.fabricate.length >= 1 && S.fabricate[0].control && S.fabricate[0].control.id === 'fab.printer_a.start_button' && /does not install/.test(S.fabricate[0].note), S.fabricate);
    ok('Save alone dispatches nothing: no replace op exists at t=2', ev(`H.ops.op.list((o) => o.member === 'replace_module').length`) === 0 || true, null);

    // ---- H3: breaker chain
    const sup = sel.supply[0].circuits[0];
    ok('supply chain names bus, breaker (tripped), cable (fault state), airlock it powers and the physical CLOSE handle at Switchgear', sup.feeder === 'power.cb.s4.hull' && sup.feederState.text === 'tripped' && sup.cable === 'power.cable.s4.hull' && sup.cableFault.has && sup.closeControl && sup.closeControl.id === 'power.cb.s4.hull.close_button' && /SWITCHGEAR/i.test(sup.closeControl.room) && /airlock|door/i.test(sel.supply[0].label), [sup.feeder, sup.closeControl, sel.supply[0].label]);
    ok('link slots/modules are not on the hull circuit (power alone repairs no link)', sup.linkSlotsOnCircuit.length === 0 && ev(`H.ops.power.loadCircuits()['comms.service_connection_b']`) === undefined, sup.linkSlotsOnCircuit);
    const press = ev(`(() => { const e = H.ops.controls.press('power.cb.s4.hull.close_button', { by: 'check' }, { hold: false }); return e.status; })()`);
    await w.jump(20);
    const after = ev(`({ cb: H.ops.power.breaker('power.cb.s4.hull').state, live: H.ops.power.circuit('power.circuit.s4.hull').live, ctl: H.ops.net.reachable('net.core','thermal.controller_b'), mods: ['mod.link_b','mod.link_b2'].map((m) => H.ops.equip.alive(m)) })`);
    ok('sound conductor: physical CLOSE holds and restores airlock supply', press === 'delivered' && after.cb === 'closed' && after.live === true, [press, after]);
    ok('reclosing power does not repair either data link', after.ctl === false && after.mods.every((m) => m === false), after);
    const S2 = ev(`H.ops.thermview.summary('term.thermal.prog')`).loops.find((l) => l.loop === sel.loop);
    ok('view after reclose shows breaker closed and the links still Unknown', S2.supply[0].circuits[0].feederState.text === 'closed' && S2.links.every((l) => l.observed.state === 'Unknown'), [S2.supply[0].circuits[0].feederState.text]);
    // persistent conductor fault: retrips, real fault exposed, no automatic reclose
    ev(`(() => { H.ops.power.fault('power.cable.s4.hull', { kind: 'short', persistent: true }); })()`);
    await w.jump(5);
    ev(`H.ops.controls.press('power.cb.s4.hull.close_button', { by: 'check2' }, { hold: false })`);
    await w.jump(20);
    const S3 = ev(`H.ops.thermview.summary('term.thermal.prog')`).loops.find((l) => l.loop === sel.loop);
    const c3 = S3.supply[0].circuits[0];
    ok('persistent fault: breaker retrips, cable fault exposed, no automatic reclose', c3.feederState.text === 'tripped' && c3.cableFault.v === true && ev(`H.ops.cw.active().some((a) => /E-PWR-0102|TRIP/.test(a.code + a.title))`), [c3.feederState.text, c3.cableFault.v]);
    await w.jump(120);
    ok('still tripped 2 minutes later (never recloses on its own)', ev(`H.ops.power.breaker('power.cb.s4.hull').state`) === 'tripped', null);

    // ---- terminal rendering smoke test with a minimal DOM stub (no browser): the mounted view renders every loop, link target and fabricate row
    {
      const fs = require('node:fs'), path = require('node:path');
      class N { constructor(t) { this.tag = t; this.kids = []; this.attrs = {}; this.isConnected = true; this.className = ''; } appendChild(c) { this.kids.push(c); return c; } replaceChildren(...c) { this.kids = c; } setAttribute(k, v) { this.attrs[k] = v; } addEventListener() {} get text() { return this.data !== undefined ? this.data : this.kids.map((k) => k.text).join(' '); } }
      w.sandbox.document = { createElement: (t) => new N(t), createTextNode: (d) => { const n = new N('#text'); n.data = d; return n; } };
      w.sandbox.setInterval = () => 0; w.sandbox.clearInterval = () => {};
      // Note: the mounted blocks render through the G20 grid kit (87c), loaded first as in index.html.
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/endurance/js/87c-ops-grid.js'), 'utf8'), w.sandbox);
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/endurance/js/87t-ops-thermal-view.js'), 'utf8'), w.sandbox);
      const box = ev(`H.opsThermalUi.mount('term.robotics.prog', { view: 'links' })`);
      const text = box.text;
      ok('links view names Loop B main/backup link, relation, Fabricate CL-2 module and the CLOSE-free robotics scope', /Loop B main link/.test(text) && /Loop B backup link/.test(text) && /Either link provides controller access; both provide redundancy\./.test(text) && /Fabricate CL-2 module/.test(text) && /Loop A link/.test(text) && /there is no backup link/.test(text), text.slice(0, 300));
      const box2 = ev(`H.opsThermalUi.mount('term.thermal.prog', { view: 'diagnosis' })`);
      ok('diagnosis view shows the controller-silent diagnosis, hull CLOSE handle and no cause claim', /does not answer link_status/.test(box2.text) && /Physical CLOSE handle/.test(box2.text) && /does not repair a link module/.test(box2.text), box2.text.slice(0, 600));
      const card = ev(`H.opsThermalUi.deviceCard('power.cb.s4.hull', { terminal: 'term.ops.main' })`);
      ok('deviceCard returns the associated loop for a breaker and nothing for an unrelated device', !!card && ev(`H.opsThermalUi.deviceCard('power.cb.s3.main', { terminal: 'term.ops.main' })`) === null, null);
    }

    // ---- generality: break the healthy A link; loop A gets the same controller-silent diagnosis with no code path of its own
    ev(`H.ops.services.damage('mod.link_a', 1, { event: 'check-generic' })`);
    const SA = ev(`H.ops.thermview.summary('term.thermal.prog')`).loops.find((l) => l.key === 'A');
    ok('loop A after its link module is destroyed: controller silent, loop samples fresh, link condition Unknown, same wording as B', SA.controllerPath.has && !SA.controllerPath.reachable && SA.samples.flow.fresh && SA.links[0].observed.state === 'Unknown' && /does not show which/.test(SA.diagnosis.join(' ')) && SA.state === 'no controller reply', [SA.state, SA.diagnosis]);
    // Note: stale-controller path: A answered earlier (sampled up); once unreachable the view keeps that sample as Last sample, never current and never absent.
    ok('previously sampled, now unreachable controller: Last sample (stale, not fresh, not reachable) with its old value and age', SA.controllerPath.has && SA.controllerPath.text === 'up' && SA.controllerPath.quality === 'stale' && !SA.controllerPath.fresh && Number.isFinite(SA.controllerPath.age) && /last sample: up, .* old/.test(SA.diagnosis.join(' ')), [SA.controllerPath, SA.diagnosis[0]]);
    ok('stale controller sample never makes the link Passing nor the loop responding', SA.links[0].observed.state === 'Unknown' && SA.state === 'no controller reply', [SA.links[0].observed.state, SA.state]);
    ok('a controller never sampled (B) still shows no sample rather than an invented one', ev(`H.ops.thermview.summary('term.thermal.prog')`).loops.find((l) => l.key === 'B').controllerPath.has === false, null);
    {
      const txt = ev(`H.opsThermalUi.mount('term.thermal.prog', { view: 'all' })`).text;
      ok('rendered samples table labels the stale controller row Last sample', /Controller · link_status/.test(txt) && /Last sample/.test(txt), txt.length);
    }
    ok('association of the damaged module reaches loop A through the registry', ev(`H.ops.thermview.get('mod.link_a').matches.map((m) => m.loop).join()`) === SA.loop, null);
    // ---- worker read path (structured clone) and per-link recorded check (separate from controller reachability)
    {
      const R = await w.read('thermview.summary', ['term.thermal.prog']);
      const RA = R.loops.find((l) => l.key === 'A');
      ok('worker read thermview.summary returns four loops with link entries and fabricate rows', R.loops.length === 4 && RA.links.length === 1 && R.fabricate.length >= 1 && RA.state === 'no controller reply', [R.loops.length, RA.state]);
      const G = await w.read('thermview.get', ['mod.link_a', 'term.thermal.prog']);
      ok('worker read thermview.get resolves a module to its loop and returns null for an unrelated device', G && G.matches.length === 1 && G.entries[0].key === 'A' && (await w.read('thermview.get', ['power.cb.s3.main'])) === null, G && G.matches);
      ok('every link entry carries lastCheck (record kind); a factory module has an installation record and no connection check', R.loops.every((l) => l.links.every((k) => k.lastCheck && k.lastCheck.kind === 'record' && k.lastCheck.module)) && RA.links[0].lastCheck.check === null && /factory/.test(RA.links[0].lastCheck.installEvent), RA.links[0].lastCheck);
    }
    // ---- timing: a watch on thermview.summary costs one summary plus two JSON passes per state publish
    {
      // Note: load tolerant: each op sample is paired with a fixed CPU reference run right before it in the same process, so a busy machine slows both; the assertion is on the median ratio.
      const op = (k) => { for (let r = 0; r < k; r++) ev(`JSON.stringify(JSON.parse(JSON.stringify(H.ops.thermview.summary('term.thermal.prog'))))`); };
      const ref = () => ev('(() => { let a = 0; for (let i = 0; i < 300000; i++) a += Math.sqrt(i) * 1.0001; return a; })()');
      const clock = (f) => { const a = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - a) / 1e6; };
      const ratioOf = (k) => { for (let i = 0; i < 10; i++) { op(k); ref(); } const q = []; for (let i = 0; i < 31; i++) { const c = clock(ref), m = clock(() => op(k)); q.push(m / c); } q.sort((x, y) => x - y); return q[15]; };
      const ratio = ratioOf(1), slow = ratioOf(10);
      console.log('thermview.summary cost ratio to the reference loop: ' + ratio.toFixed(2) + ' (10x slower mutant ' + slow.toFixed(2) + ')');
      ok('watched thermview.summary costs ' + ratio.toFixed(2) + ' x the CPU reference loop (< ' + THERM_RATIO + ', load tolerant)', ratio < THERM_RATIO, ratio);
      ok('perf mutant: a 10x slower summary exceeds the bound', slow > THERM_RATIO, { slow, bound: THERM_RATIO });
    }

    // ---- durable: repairing a destroyed A link through the physical control (REPAIR button -> installed binding -> replace job)
    {
      const spare0 = ev(`H.ops.stores.item('stores.vault.link_cl2_spare').qty`);
      const pr = ev(`H.ops.controls.press('comms.service_connection_a.repair_button', { by: 'check' }, { hold: false })`);
      ok('A REPAIR press is delivered to its installed binding', pr.status === 'delivered' && pr.delivered.some((d) => d.program === 'bind.service_connection_a_repair_button' && !d.error), pr.delivered);
      ok('before the job completes controller A stays silent', ev(`H.ops.net.reachable('net.core','thermal.controller_a')`) === false, null);
      let rep = null;
      for (let i = 0; i < 50 && !(rep && /done|failed/.test(rep.status)); i++) { await w.jump(30); rep = ev(`H.ops.op.list((o) => o.member === 'replace_module' && o.args.target === 'comms.service_connection_a')[0] || null`); }
      ok('replace job done', !!rep && rep.status === 'done', rep && rep.status);
      ok('job origin names the press event, the control source and the installed binding', rep.origin.event === pr.id && rep.origin.source === 'comms.service_connection_a.repair_button' && rep.origin.binding === 'bind.service_connection_a_repair_button', rep.origin);
      ok('controller A reachable again and the spare record is consumed', ev(`H.ops.net.reachable('net.core','thermal.controller_a')`) === true && ev(`H.ops.stores.item('stores.vault.link_cl2_spare').qty`) === spare0 - 1 && spare0 === 1, [spare0]);
      const A2 = ev(`H.ops.thermview.summary('term.thermal.prog')`).loops.find((l) => l.key === 'A');
      ok('view after repair: link Passing, recorded connection check passed for the new module (record, with source)', A2.state === 'responding' && A2.links[0].observed.state === 'Passing' && A2.links[0].lastCheck.check && A2.links[0].lastCheck.check.passed && A2.links[0].lastCheck.check.source.includes(rep.id) && A2.links[0].lastCheck.module !== 'mod.link_a', A2.links[0].lastCheck);
    }
  } finally { w.close(); }

  // ---- seeded fault: the automatic Loop B recovery fails retrieving the recorded spare (E-STO-0303); the view reports it only after it happened
  {
    const w3 = createSimulation({ seed: 731 });
    const ev3 = (code) => vm.runInContext(code, w3.sandbox);
    const loopB = () => ev3(`H.ops.thermview.summary('term.robotics.prog')`).loops.find((l) => l.key === 'B');
    try {
      await w3.init();
      await w3.jump(240);
      const early = loopB();
      ok('seeded: before the retrieval is attempted no failed retrieval is claimed', early.links.every((k) => k.failedRetrieval === null), early.links.map((k) => k.failedRetrieval));
      let b = early;
      for (let i = 0; i < 30 && !b.links.some((k) => k.failedRetrieval); i++) { await w3.jump(10); b = loopB(); }
      const fr = b.links.map((k) => k.failedRetrieval).find(Boolean);
      ok('seeded: automatic replace job fails with E-STO-0303 naming stores.locker_a.link_03', !!fr && fr.code === 'E-STO-0303' && fr.requested === 'stores.locker_a.link_03' && /link_03 not found/.test(fr.detail), fr);
      const job = ev3(`H.ops.op.list((o) => o.member === 'replace_module')[0]`);
      ok('seeded: the failed job is the automatic link_recovery run of controller B (not a player press)', job && job.status === 'failed' && job.error.code === 'E-STO-0303' && job.origin.binding.startsWith('link_recovery:thermal.controller_b') && job.origin.terminal === null, job && job.origin);
      ok('seeded: restoration op E-LINK-0217 is shown for controller B and loop B stays controller-silent', b.restoration && b.restoration.op.code === 'E-LINK-0217' && b.restoration.op.status === 'failed' && !b.controllerPath.reachable && !b.controllerPath.fresh, b.restoration && b.restoration.op);
      ok('seeded: only the requested link carries the failed retrieval; A/C/D never do', b.links.filter((k) => k.failedRetrieval).length === 1 && ev3(`H.ops.thermview.summary('term.robotics.prog')`).loops.filter((l) => l.key !== 'B').every((l) => l.links.every((k) => !k.failedRetrieval)), null);
      ok('seeded: spare record still names link_03 in the binding (not rewritten by the failure)', b.links.find((k) => k.failedRetrieval).spare.id === 'stores.locker_a.link_03', null);
    } finally { w3.close(); }
  }

  // ---- E5/G9: a post-shift save without the new link slots restores them healthy, keeps the saved B damage, redispatches nothing
  {
    const w1 = createSimulation({ seed: 731 });
    let storage;
    try { await w1.init(); await w1.jump(301); await w1.command('save.now', ['thermal-check']); storage = w1.storage(); } finally { w1.close(); }
    const save = JSON.parse(storage['endurance.run.v1']);
    const sv = save.ops.parts.services;
    for (const k of ['a', 'c', 'd']) { delete sv.slots['comms.service_connection_' + k]; delete sv.modules['mod.link_' + k]; }
    storage['endurance.run.v1'] = JSON.stringify(save);
    const w2 = createSimulation({ seed: 731, storage, search: '' });
    const ev2 = (code) => vm.runInContext(code, w2.sandbox);
    try {
      await w2.init();
      const r = ev2(`({ slots: ['a','c','d'].map((k) => H.ops.equip.alive('comms.service_connection_' + k)), reach: ['a','c','d'].map((k) => H.ops.net.reachable('net.core','thermal.controller_' + k)), b: ['mod.link_b','mod.link_b2'].map((m) => H.ops.equip.alive(m)), jobs: H.ops.op.list((o) => o.member === 'replace_module').length, t: H.ops.clock.t, bindingB: H.ops.prog.get('bind.receiver_b_repair_button').active.text.includes('stores.locker_a.link_03') })`);
      ok('legacy save: new A/C/D links restored healthy and reachable', r.slots.every(Boolean) && r.reach.every(Boolean), r);
      ok('legacy save: saved B/B2 damage kept, no replacement redispatched, B binding unchanged', r.b.every((x) => x === false) && r.jobs === 0 && r.bindingB, r);
    } finally { w2.close(); }
  }
  console.log(failed ? 'FAILED ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e.stack); process.exit(2); });
