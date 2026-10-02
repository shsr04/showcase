#!/usr/bin/env node
// Note: THERM_RATIO bounds the summary cost as a ratio to a CPU reference loop (replaces the absolute 5 ms, flaky under load).
const THERM_RATIO = 8;
// Note: THERMAL_MUTANT=save-dispatch|restore-redispatch|restore-stock|timing-shift|a-link-exposed must make this check fail (exit 1).
const MUTANT = process.env.THERMAL_MUTANT || '';
// Targeted RED/GREEN for the thermal agent: generic loop/link views (G1/G8), A/C/D links (G9), hull supply chain (H3), Robotics link targets (H4a data).
// Evidence class: Simulation verified (Node, candidate worker files). Not a route walk and not a fresh-player result.
const vm = require('node:vm');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };

// ---- AC2 (C-025): contact/hazard timing of the opening is preserved by G9. REF_G9 was recorded by running this signature on the pre-G9 tree (git 5ac612f, public/endurance/js).
// Note: regenerate with `node guided-thermal-check.cjs --signature <js-dir>`; the pre-G9 tree comes from `git archive 5ac612f public/endurance/js`.
async function timingSignature(directory) {
  const sim = createSimulation({ seed: 731, directory });
  const J = (c) => JSON.parse(vm.runInContext('JSON.stringify((() => {' + c + '})())', sim.sandbox));
  try {
    await sim.init();
    const samples = []; let last = '';
    await sim.jump(2);
    for (let t = 2; t <= 1802; t += 10) {
      const s = J(`return [H.ops.clock.t, H.ops.cw.active().map((a) => a.code).sort().join(), H.ops.net.reachable('net.core','thermal.controller_b'), H.ops.power.breaker('power.cb.s4.hull').state, ['mod.link_b','mod.link_b2'].map((m) => H.ops.equip.alive(m)).join()]`);
      const key = JSON.stringify(s.slice(1));
      if (key !== last) { samples.push(s); last = key; }
      await sim.jump(10);
    }
    return {
      samples,
      windows: J(`return H.ops.flight.windows(6, { all: true }).map((x) => [x.id, x.feasible, x.open === null ? null : Math.round(x.open * 1000) / 1000, x.close === null ? null : Math.round(x.close * 1000) / 1000, x.reason])`),
      damage: J(`return H.ops.flight.events().map((e) => [e.t, e.event, e.zones, e.damage])`),
      events: J(`return H.ops.events.history({ limit: 5000 }).map((e) => [e.t, e.source, e.event])`),
      ops: J(`return H.ops.op.list(() => true).filter((o) => /restore_configuration|replace_module|retrieve/.test(o.member)).map((o) => [o.member, o.status, o.created, o.error && o.error.code])`),
    };
  } finally { sim.close(); }
}
const REF_G9 = {"samples":[[-297,"",true,"closed","true,true"],[3,"IMPACT,TRIP",false,"tripped","false,false"],[123,"AUTO_FAIL,IMPACT,TRIP",false,"tripped","false,false"]],"windows":[["CW-0",true,2853.691,3858.861,null],["CW-1",true,11898.214,12631.523,null],["CW-2",false,null,null,"relay outside the comms mast field of regard"],["CW-3",false,null,null,"relay occulted by Calliope-3"],["CW-4",true,37944.341,38949.51,null],["CW-5",false,null,null,"relay outside the comms mast field of regard"]],"damage":[[1,"evt.debris_s4",["ext.ring.s4"],["power.cable.s4.hull:impact:0.45","thermal.radiator_b:puncture:0.275","comms.service_connection_b:impact:15.09","comms.service_connection_b2:impact:14.48","hull.ring.s4:impact:21600"]]],"events":[[1,"env.hull_monitor","IMPACT"],[121,"thermal.controller_b.restore_configuration","FAILED"],[121,"robots.service_unit_a","REPLACE_MODULE"],[231.25,"robots.service_unit_a.replace_module","FAILED"]],"ops":[["restore_configuration","failed",31,"E-LINK-0217"],["replace_module","failed",121,"E-STO-0303"],["retrieve","failed",206.25,"E-STO-0303"]]};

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
    {
      // Note: a real Save (changed binding text) must install and dispatch nothing: no new op, no op on the A slot, no new run of the saved program.
      const opsBefore = ev(`H.ops.op.list((o) => !o.lite).map((o) => o.id)`);
      const runsBefore = ev(`H.ops.runs.list().length`);
      const BIND = 'bind.service_connection_a_repair_button';
      if (MUTANT === 'save-dispatch') ev(`(() => { const orig = H.ops.prog.save; H.ops.prog.save = function (...a) { const r = orig.apply(this, a); H.ops.controls.press('comms.service_connection_a.repair_button', { by: 'mutant' }, { hold: false }); return r; }; })()`);
      const sv = ev(`H.ops.prog.save(${JSON.stringify(BIND)}, H.ops.prog.get(${JSON.stringify(BIND)}).active.text.split('stores.vault.link_cl2_spare').join('stores.link_module_cl1_04'), 'term.robotics.prog')`);
      ok('binding Save installs (changed text, spare reference moved)', sv.ok && sv.installed, sv);
      await w.jump(5);
      const newOps = ev(`H.ops.op.list((o) => !o.lite).filter((o) => ${JSON.stringify(opsBefore)}.indexOf(o.id) < 0).map((o) => [o.id, o.member, o.args && o.args.target])`);
      const aOps = ev(`H.ops.op.list((o) => o.args && o.args.target === 'comms.service_connection_a').length`);
      ok('Save alone dispatches nothing: no new op, no op on the A slot, no new run', newOps.length === 0 && aOps === 0 && ev(`H.ops.runs.list().length`) === runsBefore, [newOps, aOps, runsBefore, ev(`H.ops.runs.list().length`)]);
      // Note: undo the test edit so later steps see the seeded binding.
      ev(`H.ops.prog.save(${JSON.stringify(BIND)}, H.ops.prog.get(${JSON.stringify(BIND)}).active.text.split('stores.link_module_cl1_04').join('stores.vault.link_cl2_spare'), 'term.robotics.prog')`);
    }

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

  // ---- E5/G9: a post-shift save without the new link slots restores them healthy, keeps the saved B damage, and redispatches nothing (first tick, +60 s, after the B job failed)
  {
    // Note: world snapshot = every replace job (id, status, error), stock quantity and reservations of every store, installed program revisions.
    const snapOf = (e) => e(`JSON.stringify({ jobs: H.ops.op.list((o) => o.member === 'replace_module').map((o) => [o.id, o.status, o.error && o.error.code, o.args && o.args.target, o.origin && o.origin.binding]), stock: H.ops.stores.list().map((s) => [s.id, s.qty, (s.reservation || []).length]), progs: H.ops.prog.list().map((p) => [p.id, p.rev]) })`);
    const w1 = createSimulation({ seed: 731 });
    const ev1 = (code) => vm.runInContext(code, w1.sandbox);
    let storage, saved, savedJob;
    try {
      await w1.init(); await w1.jump(301);
      // Note: the automatic Loop B recovery must have run and failed before the save, so the save holds a finished B job.
      for (let i = 0; i < 40 && !ev1(`H.ops.op.list((o) => o.member === 'replace_module' && o.status === 'failed').length`); i++) await w1.jump(30);
      savedJob = ev1(`H.ops.op.list((o) => o.member === 'replace_module' && o.status === 'failed')[0] || null`);
      await w1.command('save.now', ['thermal-check']); storage = w1.storage(); saved = JSON.parse(snapOf(ev1));
    } finally { w1.close(); }
    ok('legacy save precondition: the saved world holds the failed B recovery job and the stock records', !!savedJob && savedJob.error.code === 'E-STO-0303' && saved.jobs.length === 1 && saved.stock.length > 20, [savedJob && savedJob.error, saved.jobs, saved.stock.length]);
    const save = JSON.parse(storage['endurance.run.v1']);
    const sv = save.ops.parts.services;
    for (const k of ['a', 'c', 'd']) { delete sv.slots['comms.service_connection_' + k]; delete sv.modules['mod.link_' + k]; }
    storage['endurance.run.v1'] = JSON.stringify(save);
    const w2 = createSimulation({ seed: 731, storage, search: '' });
    const ev2 = (code) => vm.runInContext(code, w2.sandbox);
    try {
      await w2.init();
      const r = ev2(`({ slots: ['a','c','d'].map((k) => H.ops.equip.alive('comms.service_connection_' + k)), reach: ['a','c','d'].map((k) => H.ops.net.reachable('net.core','thermal.controller_' + k)), b: ['mod.link_b','mod.link_b2'].map((m) => H.ops.equip.alive(m)), t: H.ops.clock.t, bindingB: H.ops.prog.get('bind.receiver_b_repair_button').active.text.includes('stores.locker_a.link_03') })`);
      ok('legacy save: new A/C/D links restored healthy and reachable', r.slots.every(Boolean) && r.reach.every(Boolean), r);
      ok('legacy save: saved B/B2 damage kept, B binding unchanged', r.b.every((x) => x === false) && r.bindingB, r);
      const at0 = JSON.parse(snapOf(ev2));
      ok('legacy save: at restore the jobs, stock and reservations equal the saved world (no redispatch, no stock change)', JSON.stringify(at0.jobs) === JSON.stringify(saved.jobs) && JSON.stringify(at0.stock) === JSON.stringify(saved.stock), [at0.jobs, saved.jobs]);
      // Note: a redispatch that happens on the first tick or later is only visible after the world runs.
      if (MUTANT === 'restore-redispatch') ev2(`H.ops.controls.press('comms.service_connection_a.repair_button', { by: 'mutant' }, { hold: false })`);
      await w2.jump(1);
      const t1 = JSON.parse(snapOf(ev2));
      await w2.jump(60);
      const t60 = JSON.parse(snapOf(ev2));
      if (MUTANT === 'restore-stock') t60.stock[0][1] += 1;
      ok('legacy save: first tick and +60 s after restore change no job (finished B job stays failed, none added)', JSON.stringify(t1.jobs) === JSON.stringify(saved.jobs) && JSON.stringify(t60.jobs) === JSON.stringify(saved.jobs), [t1.jobs, t60.jobs, saved.jobs]);
      ok('legacy save: +60 s after restore the stock quantities and reservations still equal the saved world; the A/C/D additions use none', JSON.stringify(t60.stock) === JSON.stringify(saved.stock), t60.stock.filter((x, i) => JSON.stringify(x) !== JSON.stringify(saved.stock[i])));
      ok('legacy save: installed program revisions unchanged by the restore', JSON.stringify(t60.progs) === JSON.stringify(saved.progs) || t60.progs.length >= saved.progs.length && saved.progs.every((x) => t60.progs.some((y) => y[0] === x[0] && y[1] === x[1])), [t60.progs.length, saved.progs.length]);
    } finally { w2.close(); }
  }

  // ---- AC2 (C-025): G9 leaves the opening's contact windows, hazard damage, caution times, B controller loss and B recovery failure times unchanged vs the pre-G9 reference
  {
    let dir;
    const jsDir = path.join(__dirname, '../public/endurance/js');
    // Note: timing mutants run the candidate against a patched copy of the JS tree; they must differ from the pre-G9 reference.
    if (MUTANT === 'timing-shift' || MUTANT === 'a-link-exposed') {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thermal-g9-'));
      fs.cpSync(jsDir, dir, { recursive: true });
      const patch = (file, from, to) => { const f = path.join(dir, file), t = fs.readFileSync(f, 'utf8'); if (!t.includes(from)) throw new Error('mutant anchor missing in ' + file); fs.writeFileSync(f, t.replace(from, to)); };
      if (MUTANT === 'timing-shift') patch('85-ops-flight.js', "'comms.service_connection_b2': { zone: 'ext.ring.s4', pos: [212.05, -45], area: 1.6, shield: 0.35, vuln: 1, hardJ: 600 }", "'comms.service_connection_b2': { zone: 'ext.ring.s4', pos: [212.05, -45], area: 1.6, shield: 0.35, vuln: 1, hardJ: 600 }, 'comms.service_connection_c': { zone: 'ext.ring.s4', pos: [212.05, -44], area: 1.6, shield: 0.35, vuln: 1, hardJ: 600 }");
      else patch('85-ops-flight.js', "'comms.service_connection_b': { zone: 'ext.ring.s4'", "'comms.service_connection_a': { zone: 'ext.ring.s4', pos: [212.05, -46.5], area: 1.6, shield: 0.35, vuln: 1, hardJ: 600 }, 'comms.service_connection_b': { zone: 'ext.ring.s4'");
    }
    let cand;
    try { cand = await timingSignature(dir); } finally { if (dir) fs.rmSync(dir, { recursive: true, force: true }); }
    for (const k of Object.keys(REF_G9)) ok('AC2 pre-G9 vs candidate: ' + k + ' identical (git 5ac612f reference)', JSON.stringify(cand[k]) === JSON.stringify(REF_G9[k]), { ref: REF_G9[k], now: cand[k] });
  }
  console.log(failed ? 'FAILED ' + failed : 'ALL PASS');
  if (failed && MUTANT) console.log('MUTANT-KILLED thermal ' + MUTANT + ': ' + failed + ' assertion(s) failed');
  process.exit(failed ? 1 : 0);
}
if (process.argv[2] === '--signature') timingSignature(process.argv[3] || undefined).then((x) => console.log(JSON.stringify(x)));
else main().catch((e) => { console.error(e.stack); process.exit(2); });
