#!/usr/bin/env node
// Targeted RED/GREEN (C-033, spec G17/H14/A57): the five below-deck level lifts are real lifts of the lift system (machine kind `level`).
// Evidence class: Simulation verified (Node, candidate worker files via scripts/lib/simulation.cjs; the plant is driven through its own API and the installed programs).
// Run: node scripts/guided-level-lift-check.cjs            (suite on the candidate files, then the mutants must FAIL)
//      node scripts/guided-level-lift-check.cjs --no-mutants
//      node scripts/guided-level-lift-check.cjs --mutant <name text>   (only the ride mutants whose name contains the text, no candidate suite)
//      node scripts/guided-level-lift-check.cjs --baseline-only   (fast: former-lift baseline vs commit BASE_COMMIT plus its two mutants)
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const { createSimulation } = require('./lib/simulation.cjs');
const { mutantDir, withMutantDir, MutantAnchorError } = require('./lib/mutate.cjs');

const REAL = path.resolve(__dirname, '../public/endurance/js');
const ROWS = [
  { id: 'core', ringKey: 'core', name: 'Home Core lift', room: 'Home Core · Haven A', sector: 0 },
  { id: 'medical', ringKey: 'medical', name: 'Medical Centre lift', room: 'Home Core · Medical Centre', sector: 0 },
  { id: 'containment', ringKey: 'containment', name: 'Containment Suite lift', room: 'Containment Suite · Deck -2', sector: 1 },
  { id: 'haven_d', ringKey: 'havenD', name: 'Haven D lift', room: 'Haven D · Alt Ops', sector: 3 },
  { id: 'spares', ringKey: 'spares', name: 'Spares Vault lift', room: 'Spares Vault · Deck -2', sector: 5 },
];
const OLD_IDS = ['transport.spoke_a', 'transport.spoke_b', 'transport.spoke_c', 'transport.spoke_d', 'transport.spoke_e', 'transport.spoke_f', 'transport.central', 'transport.pod'];
const D = 10.5, TOL = 0.02, ZONE = 0.2;
const VERBOSE = process.argv.includes('--verbose');
// Note: M-4 the baseline is the last commit before the level lifts exist (Thread 012 checkpoint), never HEAD: a HEAD baseline compares the tree with itself once the work is committed.
const BASE_COMMIT = '03e7f72';
const LEVEL_KIND = /\blevel: \{ rated\b/; // Note: the `level` machine kind line of 89-ops-bind.js exists only from the level-lift work on.

// Note: one named verdict list per suite run; a mutant run must produce at least one FAIL.
function makeSuite(dir, label, quiet) {
  const results = [];
  // Note: a mutant run stops at its first failed check (a killed mutant needs no more evidence, and stuck rides would pile up pending operations).
  const ok = (name, cond, detail) => { results.push({ name, pass: !!cond, detail }); if (quiet && !cond) { const e = new Error('killed by: ' + name); e.killedBy = name; throw e; } if (!quiet && (!cond || VERBOSE)) console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); };
  return { results, ok, dir, label };
}

async function suite(dir, label, quiet, opts = {}) {
  const S = makeSuite(dir, label, quiet), ok = S.ok;
  const sim = createSimulation({ seed: 731, directory: dir });
  const ev = (code) => vm.runInContext(code, sim.sandbox);
  const J = (code) => JSON.parse(ev('JSON.stringify(' + code + ')'));
  const sims = [sim];
  try {
    await sim.init();
    const lift = (k) => `H.opsBind.lift.get(${JSON.stringify(k)})`;
    const m = (k) => J(`(() => { const m = ${lift(k)}.m; return { x: m.x, v: m.v, door: m.door, ring: m.ring, hub: m.hub, brake: m.brake, tq: m.tq, trips: m.trips, supply: m.supply, chain: m.chain, time: m.time, run: m.run }; })()`);
    const at = (k) => ev(`H.opsBind.lift.at(${lift(k)})`);
    const diags = (code, dev) => J(`H.ops.diag.log((d) => d.code === ${JSON.stringify(code)} && d.device === ${JSON.stringify(dev)}).map((d) => d.id)`);
    const sense = (k, s) => ev(`H.opsBind.lift.sense(${JSON.stringify(k)}, ${JSON.stringify(s)})`);
    const press = (id) => ev(`!!H.opsBind.lift.press(${JSON.stringify(id)})`);
    const chainOpen = (k) => !ev(`H.opsBind.lift.chain(${lift(k)})`);
    const now = () => ev('H.ops.clock.t');

    // ---------------------------------------------------------------- 1. table, registration, order
    const table = J('H.C.LEVEL_LIFTS.map((r) => ({ id: r.id, ringKey: r.ringKey, name: r.name, room: r.room, sector: r.sector }))');
    ok('C.LEVEL_LIFTS has the five rows (id, ringKey, name, room, sector) of the contract', JSON.stringify(table) === JSON.stringify(ROWS), table);
    ok('ride depth C.LEVEL_RIDE_D = HOME_CORE.floorRho - R_FLOOR = 10.5 m', Math.abs(ev('H.C.LEVEL_RIDE_D') - D) < 1e-9 && Math.abs(ev('H.C.HOME_CORE.floorRho - H.C.R_FLOOR') - D) < 1e-9, ev('H.C.LEVEL_RIDE_D'));
    const ids = J('H.opsBind.lifts.map((L) => L.id)');
    ok('lifts array: the eight former lifts keep indices 0..7, level lifts are appended in table order', JSON.stringify(ids) === JSON.stringify(OLD_IDS.concat(ROWS.map((r) => 'transport.level_' + r.id))), ids);
    for (const r of ROWS) {
      const k = 'level_' + r.id, id = 'transport.' + k, sec = 'ring.s' + (r.sector + 1), area = r.id === 'core' ? 'core' : sec;
      const eq = J(`(() => { const e = H.ops.equip.get(${JSON.stringify(id)}); return e && { kind: e.kind, label: e.label, ifc: e.interfaces.map((i) => i.code), groups: e.groups, programs: e.programs, loc: e.location, host: e.host }; })()`);
      ok(`${k}: equipment kind lift, LIFT_CTL, groups transport.lifts + transport.levels, three programs`, !!eq && eq.kind === 'lift' && eq.label === r.name && eq.ifc.join() === 'LIFT_CTL' && eq.groups.join() === 'transport.lifts,transport.levels' && eq.programs.join() === `lift_dispatch_${k},lift_doors_${k},lift_motion_${k}` && eq.host === 'ctl.transport', eq);
      const dr = J(`(() => { const e = H.ops.equip.get(${JSON.stringify(id + '.drive')}); return e && { ifc: e.interfaces.map((i) => i.code), kind: e.kind }; })()`);
      ok(`${k}.drive: LIFT_DRV`, !!dr && dr.ifc.join() === 'LIFT_DRV' && dr.kind === 'drive', dr);
      const stops = J(`['deck', 'level'].map((n) => H.opsBind.stops.get(${JSON.stringify(id)} + '.stops.' + n))`);
      ok(`${k}: stops deck and level with labels 'Ring deck landing' and '${r.room} landing'`, stops[0] && stops[1] && stops[0].label === 'Ring deck landing' && stops[1].label === r.room + ' landing' && stops[0].lift === id && stops[1].lift === id, stops);
      const ent = J(`['deck', 'level'].map((n) => !!H.ops.entity.get(${JSON.stringify(id)} + '.stops.' + n))`);
      ok(`${k}: stops registered as STOP entities`, ent.every(Boolean), ent);
      const ctl = J(`['landing_deck.call_button', 'landing_level.call_button', 'cab.button_deck', 'cab.button_level'].map((s) => { const c = H.ops.controls.get(${JSON.stringify(id + '.')} + s); return c && { kind: c.kind, area: c.area, drawnBy: c.drawnBy, host: c.host, bus: c.bus }; })`);
      const want = [{ area: sec, bus: 'power.bus.s' + (r.sector + 1) }, { area, bus: 'power.bus.s' + (r.sector + 1) }, { area: sec, bus: null }, { area: sec, bus: null }];
      ok(`${k}: four buttons, landing areas ${sec} / ${area}, car panel ${sec}, drawn by elevators`, ctl.every((c, i) => c && c.kind === 'button' && c.drawnBy === 'elevators' && c.host === 'ctl.transport' && c.area === want[i].area && (c.bus || null) === want[i].bus), ctl);
      const progs = [`lift_dispatch_${k}`, `lift_doors_${k}`, `lift_motion_${k}`, `lift_${k}_deck_call`, `lift_${k}_level_call`, `lift_${k}_car_deck`, `lift_${k}_car_level`];
      const act = J(`${JSON.stringify(progs)}.map((p) => H.ops.prog.activeRev(p))`);
      ok(`${k}: dispatch, doors, motion and four button bindings are installed and active`, act.every((a) => a !== null), act);
      const bound = J(`['landing_deck.call_button', 'landing_level.call_button', 'cab.button_deck', 'cab.button_level'].map((s, i) => { const p = H.ops.prog.get(${JSON.stringify('lift_' + k + '_')} + ['deck_call', 'level_call', 'car_deck', 'car_level'][i]); const rev = p && p.revisions[p.revisions.length - 1]; return !!rev && JSON.stringify(rev).includes(${JSON.stringify(id + '.')} + s); })`);
      ok(`${k}: each binding names its own control`, bound.every(Boolean), bound);
      ok(`${k}: drive supply on the existing transport circuit of sector ${r.sector + 1}`, ev(`H.ops.power.circuitOf(${JSON.stringify(id)})`) === `power.circuit.s${r.sector + 1}.transport` && !!ev(`${lift(k)}.power`), ev(`H.ops.power.circuitOf(${JSON.stringify(id)})`));
      ok(`${k}: motion program carries level_at = ${D} m and the level speed profile`, (() => { const t = ev(`JSON.stringify(H.ops.prog.get(${JSON.stringify('lift_motion_' + k)}).revisions)`); return /level_at\s*:\s*LENGTH\s*=\s*10\.5 m/.test(t) && /top_speed\s*:\s*SPEED\s*=\s*1\.6 m\/s/.test(t) && !/garden_at/.test(t); })(), '');
    }
    const drvObs = J(`['deck_door', 'level_door', 'ring_door', 'hub_door'].map((f) => [H.ops.equip.get('transport.level_core.drive').impl.read(f).quality, H.ops.equip.get('transport.spoke_a.drive').impl.read(f).quality])`);
    ok('LIFT_DRV obs deck_door/level_door read on level lifts only; ring_door/hub_door stay spoke-only', drvObs[0][0] !== 'none' && drvObs[1][0] !== 'none' && drvObs[0][1] === 'none' && drvObs[1][1] === 'none' && drvObs[2][0] === 'none' && drvObs[3][0] === 'none', drvObs);
    ok('level machines are kind level (rated 1.0, trip 2.6) with ring/hub as landing doors', J(`H.opsBind.lifts.slice(8).every((L) => L.m.kind === 'level' && L.m.level === true && L.m.P.rated === 1 && L.m.P.trip === 2.6 && Math.abs(L.m.D - ${D}) < 1e-9)`), '');

    // Note: the very first call of the run (world clock near -300 s) must not wait for a dwell timer that starts at 0.
    {
      const fresh = createSimulation({ seed: 731, directory: dir });
      sims.push(fresh);
      await fresh.init();
      const fe = (code) => vm.runInContext(code, fresh.sandbox);
      fe(`H.opsBind.lift.press('transport.level_spares.landing_level.call_button')`);
      let moved = null;
      for (let i = 0; i < 40 && moved === null; i++) { await fresh.jump(0.5); if (fe(`H.opsBind.lift.get('level_spares').m.brake`) < 0.999) moved = (i + 1) * 0.5; }
      ok(`first call of the run, empty car: brake released within 8 s (${moved} s), no dwell wait of ${Math.round(-fe('H.ops.clock.t'))} s`, moved !== null && moved <= 8, moved);
    }

    // ---------------------------------------------------------------- 2. rides with the doors, all five lifts, all four buttons
    // Note: sample every 0.5 s; `bad` collects landing-door invariant violations (a landing door open while the car is away from that landing).
    const rideLog = {};
    async function trip(k, pressId, name, expectAt, riderIn, waitingAtArrival) {
      const bad = [], samples = [];
      const e105 = diags('E-LFT-0105', 'transport.' + k + '.drive').length;
      sense(k, { inside: riderIn, boardT: riderIn ? now() : null, landing: !!waitingAtArrival && false });
      press(pressId);
      let docked = null, rideT = null, depart = null;
      for (let i = 0; i < 100; i++) {
        await sim.jump(0.5);
        const s = m(k); s.at = at(k); samples.push(s);
        const ring = s.ring > 0.003, hub = s.hub > 0.003;
        if ((ring && Math.abs(s.x) >= ZONE) || (hub && Math.abs(s.x - D) >= ZONE)) bad.push({ i, x: s.x, ring: s.ring, hub: s.hub });
        if (depart === null && s.brake < 0.999) depart = { i, door: s.door };
        if (s.at === expectAt && docked === null) { docked = i; rideT = s.time; if (riderIn) sense(k, { inside: false, boardT: null }); break; }
      }
      ok(`${k}: ${name}: car docks at ${expectAt} (door zone, at rest, brake applied)`, docked !== null, samples[samples.length - 1]);
      if (docked === null) return null;
      const s = m(k);
      ok(`${k}: ${name}: levelled within ${TOL} m of the landing`, Math.abs(s.x - (expectAt === 'level' ? D : 0)) < TOL, s);
      ok(`${k}: ${name}: travel time 8..14 s (brake release to docking, ${rideT.toFixed(1)} s)`, rideT >= 8 && rideT <= 14, rideT);
      ok(`${k}: ${name}: car door closed before the brake released`, depart !== null && depart.door <= 0.003, depart);
      ok(`${k}: ${name}: no landing door open while the car is away from its landing`, bad.length === 0, bad.slice(0, 3));
      ok(`${k}: ${name}: no safety chain trip, no governor`, diags('E-LFT-0105', 'transport.' + k + '.drive').length === e105 && s.trips === 0, s);
      const vmax = Math.max(...samples.map((q) => Math.abs(q.v)));
      ok(`${k}: ${name}: top speed about 1.6 m/s (max ${vmax.toFixed(2)})`, vmax > 1.4 && vmax <= 1.7, vmax);
      rideLog[k + ' ' + name] = +rideT.toFixed(1);
      return s;
    }
    // Note: after a docking the doors open for a waiting person or a rider and the landing door of that landing follows the car door.
    async function doorsAt(k, landing, name) {
      sense(k, { landing: true });
      for (let i = 0; i < 10; i++) await sim.jump(0.5);
      const o = m(k);
      const own = landing === 'level' ? o.hub : o.ring, other = landing === 'level' ? o.ring : o.hub;
      ok(`${k}: ${name}: someone waiting -> car door opens and the ${landing} landing door follows it, the other landing door stays shut`, o.door > 0.99 && Math.abs(own - o.door) < 1e-9 && other === 0, o);
      sense(k, { landing: false });
      for (let i = 0; i < 10; i++) await sim.jump(0.5);
      const c = m(k);
      ok(`${k}: ${name}: nobody waiting -> car door and landing door close together`, c.door === 0 && c.ring === 0 && c.hub === 0, c);
    }
    for (const r of ROWS) {
      const k = 'level_' + r.id, id = 'transport.' + k;
      // 2a. rider presses the car button LEVEL
      await trip(k, id + '.cab.button_level', 'cab.button_level with a rider', 'level', true);
      await doorsAt(k, 'level', 'level landing');
      // 2b. call from the deck landing button while the car is at the level (empty car comes up)
      await trip(k, id + '.landing_deck.call_button', 'landing_deck.call_button, empty car', 'deck', false);
      await doorsAt(k, 'deck', 'deck landing');
      // 2c. call from the level landing button (empty car goes down), then the rider presses RING DECK
      await trip(k, id + '.landing_level.call_button', 'landing_level.call_button, empty car', 'level', false);
      await trip(k, id + '.cab.button_deck', 'cab.button_deck with a rider', 'deck', true);
      rideLog[k + ' idle'] = at(k);
    }
    ok('rides: every lift ended at the deck landing', ROWS.every((r) => at('level_' + r.id) === 'deck'), ROWS.map((r) => at('level_' + r.id)));

    // ---------------------------------------------------------------- 3. safety chain extension: a landing door open away from the car
    {
      const k = 'level_haven_d', id = 'transport.' + k;
      sense(k, { inside: true, boardT: now() });
      press(id + '.cab.button_level');
      for (let i = 0; i < 40 && m(k).x < 4; i++) await sim.jump(0.5);
      const before = diags('E-LFT-0105', id + '.drive').length, s0 = m(k);
      ok('chain: the car is travelling mid-shaft with the chain closed', s0.x >= 4 && s0.x < 8 && Math.abs(s0.v) > 1 && !chainOpen(k), s0);
      ev(`${lift(k)}.m.ring = 0.5`);
      ok('chain: deck landing door 50 % open with the car away from the deck -> chain open at once', chainOpen(k), m(k));
      await sim.jump(0.5);
      const s1 = m(k);
      ok('chain: E-LFT-0105 raised for the drive, trip counted, brake applying', diags('E-LFT-0105', id + '.drive').length === before + 1 && s1.trips === 1 && (s1.brake > 0.5 || s1.v === 0), s1);
      for (let i = 0; i < 6; i++) await sim.jump(0.5);
      const s2 = m(k);
      ok('chain: the landing door closes by itself (coupler released) and the chain recloses', s2.ring === 0 && !chainOpen(k), s2);
      for (let i = 0; i < 80 && at(k) !== 'level'; i++) await sim.jump(0.5);
      ok('chain: the interrupted ride completes and docks at the level', at(k) === 'level' && Math.abs(m(k).x - D) < TOL, m(k));
      // Note: same at the other end, level landing door open while the car is near the deck.
      sense(k, { inside: true, boardT: now() });
      press(id + '.cab.button_deck');
      for (let i = 0; i < 40 && m(k).x > 6; i++) await sim.jump(0.5);
      const b2 = diags('E-LFT-0105', id + '.drive').length;
      ev(`${lift(k)}.m.hub = 0.5`);
      ok('chain: level landing door 50 % open with the car away from the level -> chain open at once', chainOpen(k), m(k));
      await sim.jump(0.5);
      ok('chain: E-LFT-0105 raised again', diags('E-LFT-0105', id + '.drive').length === b2 + 1, m(k));
      for (let i = 0; i < 80 && at(k) !== 'deck'; i++) await sim.jump(0.5);
      sense(k, { inside: false, boardT: null });
      ok('chain: and the car returns to the deck', at(k) === 'deck', m(k));
      // Note: a landing door in its own landing's zone is not a fault.
      ev(`${lift(k)}.m.ring = 0.5`);
      ok('chain: the deck landing door open while the car is AT the deck is not a chain fault by itself (the car door lock still is)', !ev(`H.opsBind.lift.chain(${lift(k)})`) === (m(k).door > 0.003), m(k));
      ev(`${lift(k)}.m.ring = 0`);
    }

    // ---------------------------------------------------------------- 4. power loss mid-ride
    for (const [row, cutX] of [[ROWS[2], 4.5], [ROWS[4], 0.4]]) {
      const k = 'level_' + row.id, id = 'transport.' + k;
      const cid = ev(`H.ops.power.circuitOf(${JSON.stringify(id)})`), fe = ev(`H.ops.power.circuit(${JSON.stringify(cid)}).feeder`);
      sense(k, { inside: true, boardT: now() });
      press(id + '.cab.button_level');
      for (let i = 0; i < 40 && m(k).x < cutX; i++) await sim.jump(0.5);
      const r103 = diags('E-LFT-0103', id).length, r105 = diags('E-LFT-0105', id + '.drive').length;
      ev(`H.ops.plant.S.breakers[${JSON.stringify(fe)}].state = 'open'`);
      const bad = [];
      let rescued = false;
      for (let i = 0; i < 120; i++) {
        await sim.jump(0.5);
        const s = m(k);
        if ((s.ring > 0.003 && Math.abs(s.x) >= ZONE) || (s.hub > 0.003 && Math.abs(s.x - D) >= ZONE)) bad.push({ i, x: s.x, ring: s.ring, hub: s.hub });
        if (!s.supply && s.v !== 0) rescued = true;
        if (s.v === 0 && s.brake >= 0.999 && i > 4) break;
      }
      const e = m(k);
      ok(`power loss (${row.id}, breaker ${fe} open at x ${cutX} m): drive supply lost`, e.supply === false, e);
      ok(`power loss (${row.id}): E-LFT-0103 rescue drive engaged and reported`, diags('E-LFT-0103', id).length === r103 + 1, diags('E-LFT-0103', id).length - r103);
      ok(`power loss (${row.id}): the car comes to rest with the spring brake applied (${at(k)} at x ${e.x.toFixed(2)} m)`, e.v === 0 && e.brake >= 0.999, e);
      ok(`power loss (${row.id}): no overspeed, safety chain closed (no E-LFT-0105)`, e.trips === 0 && diags('E-LFT-0105', id + '.drive').length === r105 && !J(`${lift(k)}.m.gear`), e);
      ok(`power loss (${row.id}): no landing door open away from the car at any sample`, bad.length === 0, bad.slice(0, 3));
      // Note: a call on the dead drive is registered with E-LFT-0102 and the car does not depart until the breaker is closed.
      const r102 = diags('E-LFT-0102', id).length;
      sense(k, { inside: false, boardT: null });
      const here = at(k), other = here === 'level' ? 'deck' : 'level';
      // Note: the car panel is dead without drive supply (brake applied); the landing button sits on the live sector bus.
      press(id + '.cab.button_' + other);
      ok(`power loss (${row.id}): the car panel is dead without drive supply (no call registered by its button)`, ev(`H.opsBind.pending.filter((p) => p.lift === ${JSON.stringify(id)}).length`) === 0, ev('H.opsBind.pending.length'));
      press(id + '.landing_' + other + '.call_button');
      for (let i = 0; i < 16; i++) await sim.jump(0.5);
      const idle = m(k);
      ok(`power loss (${row.id}): a call on the dead drive raises E-LFT-0102 and the car stays put`, diags('E-LFT-0102', id).length > r102 && idle.v === 0 && Math.abs(idle.x - e.x) < 0.01, idle);
      ev(`H.ops.plant.S.breakers[${JSON.stringify(fe)}].state = 'closed'`);
      for (let i = 0; i < 100 && at(k) !== other; i++) await sim.jump(0.5);
      ok(`power loss (${row.id}): breaker closed -> supply back and the pending call is served (${other})`, m(k).supply === true && at(k) === other, m(k));
      void rescued;
      // Note: park every lift at the deck again for the persistence section.
      if (at(k) !== 'deck') { press(id + '.cab.button_deck'); for (let i = 0; i < 100 && at(k) !== 'deck'; i++) await sim.jump(0.5); }
    }

    // ---------------------------------------------------------------- 5. persistence
    {
      const k = 'level_medical', id = 'transport.' + k;
      sense(k, { inside: true, boardT: now() });
      press(id + '.cab.button_level');
      for (let i = 0; i < 40 && m(k).x < 4; i++) await sim.jump(0.5);
      await sim.command('save.now', ['level-lift-check']);
      const snap = J(`H.opsBind.lifts.map((L) => ({ x: L.m.x, v: L.m.v, brake: L.m.brake, door: L.m.door, ring: L.m.ring, hub: L.m.hub, tq: L.m.tq, target: L.target, cmd: L.m.cmd }))`);
      ok('save: the level machine is mid-ride when saved', snap[9].x >= 4 && snap[9].v > 1 && snap[9].target === 'level', snap[9]);
      const restored = createSimulation({ seed: 731, directory: dir, storage: sim.storage(), search: '' });
      sims.push(restored);
      await restored.init();
      const rv = (code) => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', restored.sandbox));
      const back = rv(`H.opsBind.lifts.map((L) => ({ x: L.m.x, v: L.m.v, brake: L.m.brake, door: L.m.door, ring: L.m.ring, hub: L.m.hub, tq: L.m.tq, target: L.target, cmd: L.m.cmd }))`);
      ok('load: same lift count and all 13 machines restored (spokes, central, pod and the five level lifts)', back.length === 13 && JSON.stringify(back) === JSON.stringify(snap), { n: back.length, a: back[9], b: snap[9] });
      let dockedBack = false, bad = [];
      for (let i = 0; i < 60 && !dockedBack; i++) {
        await restored.jump(0.5);
        const q = rv(`(() => { const m = H.opsBind.lift.get('level_medical').m; return { x: m.x, ring: m.ring, hub: m.hub, at: H.opsBind.lift.at(H.opsBind.lift.get('level_medical')) }; })()`);
        if ((q.ring > 0.003 && Math.abs(q.x) >= ZONE) || (q.hub > 0.003 && Math.abs(q.x - D) >= ZONE)) bad.push(q);
        dockedBack = q.at === 'level';
      }
      ok('load: the restored mid-ride machine finishes the ride and docks at the level', dockedBack && bad.length === 0, bad.slice(0, 2));
      // Note: an older save knows only the first eight machines; it must load and leave the level lifts at their defaults.
      let threw = null;
      try { ev(`H.opsBind.lift.load({ v: 2, machines: ${JSON.stringify(snap.slice(0, 8).map((q) => Object.assign({}, q, { cmd: q.cmd })))}, pending: [] })`); } catch (e) { threw = String(e); }
      ok('old save (eight machines, no level lifts): the lift part alone loads without error and level lifts keep their state (the real restore with the programs is guided-legacy-restore-check.cjs, RC16-save-4)', threw === null && ev('H.opsBind.lifts.length') === 13, threw);
    }
    return S.results;
  } finally { for (const s of sims) s.close(); }
}

// Note: the former lifts' namespace constants (central lift CLIFT_*, SPOKE_LIFT, cab size, garden radius) are taken from the OLD 00-namespace.js as text and evaluated in a bare context, so the old file never runs against the current tree.
const FORMER_LIFT_KEYS = /^(CLIFT_\w+|SPOKE_LIFT|CAB_R|CAB_H|GARDEN_RHO0)$/;
function formerLiftConstants(text) {
  const lines = text.split('\n'), lit = [], der = [];
  for (const ln of lines) {
    const a = /^ {4}(\w+): (.+?),?\s*$/.exec(ln);
    if (a && FORMER_LIFT_KEYS.test(a[1])) lit.push(a[1] + ': ' + a[2] + ',');
    const b = /^ {2}(?:C\.CLIFT_\w+ = .+;|const halfAng = .+;)\s*$/.exec(ln);
    if (b) der.push(ln.trim());
  }
  const dm = /\bDEG = Math\.PI \/ 180\b/.exec(text);
  if (!dm) throw new Error('old 00-namespace.js: DEG definition not found');
  const names = lit.map((l) => l.split(':')[0]).concat(der.filter((l) => l.startsWith('C.')).map((l) => l.slice(2, l.indexOf(' '))));
  const code = 'const DEG = Math.PI / 180; const C = {' + lit.join('\n') + '};\n' + der.join('\n') + '\nJSON.stringify(' + JSON.stringify(names) + '.map((k) => [k, C[k]]))';
  return { names, values: JSON.parse(vm.runInNewContext(code, {}, { timeout: 2000 })) };
}

// Note: the tree's side runs only the self-contained `H.C = (() => {...})();` block of the given directory's namespace file in a bare context (fast; used for the namespace mutants too).
function namespaceDiff(nsOld, dir) {
  const H = {};
  const t = fs.readFileSync(path.join(dir, '00-namespace.js'), 'utf8'), i = t.indexOf('H.C = (() => {'), j = t.indexOf('\n})();', i);
  if (i < 0 || j < 0) throw new Error('00-namespace.js: the H.C block was not found');
  vm.runInNewContext(t.slice(i, j + 6), { H }, { timeout: 2000 });
  return nsOld.values.filter(([k, v]) => JSON.stringify(H.C[k]) !== JSON.stringify(v)).map(([k, v]) => k + ': old ' + JSON.stringify(v) + ' tree ' + JSON.stringify(H.C[k]));
}

// Note: rm16-W2 every git call is bounded; a hung git is a FAIL of the baseline, not a hang.
const gitOut = (args) => cp.execFileSync('git', args, { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });

// Note: baseline equivalence: spoke, central and pod programs, equipment and controls must be byte-identical to the pre-level-lift commit BASE_COMMIT.
// Note: a failed git lookup or a baseline that already contains the level lifts is a FAIL, never a skip.
async function baseline(dirNew, quiet, baseRef = BASE_COMMIT) {
  const R = [];
  const ok = (name, cond, detail) => { R.push({ name, pass: !!cond, detail }); if (!quiet) console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); };
  let base = null, dirOld = null, nsOld = null;
  try {
    // Note: rm16-D1/D2 the old-tree copy comes from lib/mutate.cjs (no edits) and is removed in every path.
    base = mutantDir({ prefix: 'level-lift-base' });
    dirOld = base.dir;
    const repo = path.resolve(__dirname, '..');
    const top = gitOut(['-C', repo, 'rev-parse', '--show-toplevel']).toString().trim();
    const texts = {};
    // Note: only 89-ops-bind.js is taken from the old commit; the old 00-namespace.js lacks C.BELT (86-ops-content reads it at load), so the current namespace stays.
    for (const f of ['89-ops-bind.js']) {
      const rel = path.relative(top, path.join(REAL, f));
      texts[f] = gitOut(['-C', repo, 'show', baseRef + ':' + rel]);
      fs.writeFileSync(path.join(dirOld, f), texts[f]);
    }
    const old = texts['89-ops-bind.js'].toString(), cur = fs.readFileSync(path.join(REAL, '89-ops-bind.js'), 'utf8');
    ok(`baseline source (${baseRef}) predates the level lifts and differs from the tree`, !LEVEL_KIND.test(old) && old !== cur, { hasLevel: LEVEL_KIND.test(old), same: old === cur });
    const nsText = gitOut(['-C', repo, 'show', baseRef + ':' + path.relative(top, path.join(REAL, '00-namespace.js'))]).toString();
    nsOld = formerLiftConstants(nsText);
    ok(`baseline namespace (${baseRef}) predates C.LEVEL_LIFTS and yields the former lift constants (${nsOld.names.length} keys, need >= 12)`, nsOld.names.length >= 12 && !/\bLEVEL_LIFTS\b/.test(nsText), nsOld.names);
  } catch (e) { ok(`baseline source ${baseRef} available from git (git show failed: ${String(e.message || e).split('\n')[0]})`, false, null); if (base) base.cleanup(); return R; }
  if (R.some((r) => !r.pass)) { base.cleanup(); return R; }
  const dump = async (dir) => {
    const sim = createSimulation({ seed: 731, directory: dir });
    try {
      await sim.init();
      const ev = (code) => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', sim.sandbox));
      return ev(`(() => {
        const old = (id) => !/transport\\.level_|lift_level_|_level_/.test(id) && !/lift_(dispatch|doors|motion)_level_/.test(id);
        const progs = H.ops.prog.list().filter((p) => /^lift_/.test(p.id) && old(p.id)).map((p) => [p.id, H.ops.prog.get(p.id).revisions.map((r) => r.text || r.source || JSON.stringify(r))]);
        const eq = H.ops.equip.list((e) => /^transport\\./.test(e.id) && old(e.id)).map((e) => [e.id, e.label, e.kind, e.groups, e.programs, e.location, e.interfaces]);
        const ctl = H.ops.controls.list().filter((c) => /^transport\\./.test(c.id) && old(c.id)).map((c) => [c.id, c.label, c.room, c.area, c.bus]);
        const lifts = H.opsBind.lifts.slice(0, 8).map((L) => [L.id, L.m.P, L.m.D, L.stopList]);
        return { progs, eq, ctl, lifts, levelRows: H.C.LEVEL_LIFTS.map((r) => r.id) };
      })()`);
    } finally { sim.close(); }
  };
  try {
    const a = await dump(dirOld), b = await dump(dirNew);
    ok(`baseline: ${a.progs.length} former lift programs byte-identical to the committed version`, a.progs.length > 40 && JSON.stringify(a.progs) === JSON.stringify(b.progs), { a: a.progs.length, b: b.progs.length });
    ok(`baseline: ${a.eq.length} former transport equipment rows identical`, a.eq.length > 10 && JSON.stringify(a.eq) === JSON.stringify(b.eq), { a: a.eq.length, b: b.eq.length });
    ok(`baseline: ${a.ctl.length} former lift controls identical`, a.ctl.length > 20 && JSON.stringify(a.ctl) === JSON.stringify(b.ctl), { a: a.ctl.length, b: b.ctl.length });
    ok('baseline: machine data and stop lists of the eight former lifts identical', JSON.stringify(a.lifts) === JSON.stringify(b.lifts), '');
    // Note: the old values come from the old file's text; every former constant must still exist in the tree with the identical value (arrays and objects compared as JSON).
    const diff = namespaceDiff(nsOld, dirNew);
    ok(`baseline: ${nsOld.values.length} namespace constants of the former lifts (CLIFT_*, SPOKE_LIFT, CAB_*, GARDEN_RHO0) equal the old commit's text`, !diff.length, diff);
    ok(`baseline: C.LEVEL_LIFTS rows are additive (${b.levelRows.length} rows, none among the former lift constants)`, b.levelRows.length === 5 && !nsOld.names.some((k) => /LEVEL/.test(k)), b.levelRows);
  } finally { base.cleanup(); }
  return R;
}

// Note: mutants patch a temporary copy of the candidate files; each must make the suite FAIL.
const MUTANTS = [
  { name: 'chain: the landing-door extension of the safety chain removed', file: '89-ops-bind.js', edits: [['if (Math.abs(m.x) >= DOOR_ZONE && m.ring > 0.003) return false;', ''], ['if (Math.abs(m.x - m.D) >= DOOR_ZONE && m.hub > 0.003) return false;', '']] },
  { name: 'coupler: the level landing door never follows the car door', file: '89-ops-bind.js', edits: [['m.hub = Math.abs(m.x - m.D) < DOOR_ZONE ? m.door :', 'm.hub = 0 ? m.door :']] },
  { name: 'coupler: landing doors stay open when the car leaves their zone', file: '89-ops-bind.js', edits: [['m.ring = Math.abs(m.x) < DOOR_ZONE ? m.door : Math.max(0, m.ring - h / P.door);', 'if (Math.abs(m.x) < DOOR_ZONE) m.ring = m.door;']] },
  { name: 'controls: cab.button_level not registered', file: '89-ops-bind.js', edits: [["add('cab.button_level',", "void ('cab.button_level',"]] },
  { name: 'programs: level motion program keeps the garden target (wrong far stop)', file: '89-ops-bind.js', edits: [["far = pod ? 'cupola' : level ? 'level' : 'garden';", "far = pod ? 'cupola' : 'garden';"]] },
];
// Note: rm16-D1 one unique-anchor edit list per mutant, applied by lib/mutate.cjs (a stale or duplicate anchor throws before a directory exists).
const mutDirOpts = (mu) => ({ prefix: 'level-lift-mutant', edits: mu.edits.map(([from, to]) => [mu.file, from, to]) });

// Note: baseline mutants: HEAD (already contains the level lifts, i.e. a tree-versus-tree baseline) and an unreachable commit must both FAIL the baseline.
async function baselineMutants() {
  let bad = 0;
  for (const [name, ref] of [['baseline taken from HEAD (tree compared with itself)', 'HEAD'], ['baseline commit unreachable (git show fails)', '0000000000000000000000000000000000000000']]) {
    const f = (await baseline(REAL, true, ref)).filter((x) => !x.pass);
    console.log((f.length ? 'PASS ' : 'FAIL ') + `mutant killed: ${name} (${f.length} check(s) failed${f[0] ? ', e.g. "' + f[0].name + '"' : ''})`);
    if (!f.length) bad++;
  }
  const nsOldMut = formerLiftConstants(gitOut(['-C', path.resolve(__dirname, '..'), 'show', BASE_COMMIT + ':public/endurance/js/00-namespace.js']).toString());
  // Note: namespace mutants: one changed former-lift constant in the tree must fail the namespace comparison itself (not only a derived check).
  for (const [name, from, to] of [['SPOKE_LIFT.vmax 20 -> 21', 'SPOKE_LIFT: { vmax: 20,', 'SPOKE_LIFT: { vmax: 21,'], ['CLIFT_RIDE.vmax 8 -> 9', 'CLIFT_RIDE: { vmax: 8,', 'CLIFT_RIDE: { vmax: 9,'], ['CLIFT_OFFSET 16 -> 17 (derived chord moves)', 'CLIFT_OFFSET: 16,', 'CLIFT_OFFSET: 17,'], ['C.CLIFT_HALF derivation changed', 'C.CLIFT_HALF = Math.sqrt(', 'C.CLIFT_HALF = 1 + Math.sqrt(']]) {
    try {
      const diff = await withMutantDir({ prefix: 'level-lift-nsmut', edits: [['00-namespace.js', from, to]] }, (dir) => namespaceDiff(nsOldMut, dir));
      console.log((diff.length ? 'PASS ' : 'FAIL ') + `mutant killed: namespace ${name} (${diff.length ? 'namespace comparison reports ' + diff[0] : 'namespace comparison did not fail'})`);
      if (!diff.length) bad++;
    } catch (e) { console.log('FAIL namespace mutant ' + name + ' is broken, not killed: ' + String(e.message).split('\n')[0]); bad++; }
  }
  return bad;
}

async function main() {
  const withMutants = !process.argv.includes('--no-mutants');
  if (process.argv.includes('--baseline-only')) { // Note: fast path (about 10 s): baseline equivalence plus its two mutants, no ride suite.
    const r = await baseline(REAL, false), bad = r.filter((x) => !x.pass).length + (await baselineMutants());
    if (bad) { console.error(bad + ' problem(s)'); process.exitCode = 1; } else console.log('baseline checks passed');
    return;
  }
  const t0 = Date.now();
  const targeted = process.argv.includes('--mutant'); // Note: targeted mutant run: no candidate suite.
  const res = targeted ? [] : (await suite(REAL, 'candidate', false)).concat(await baseline(REAL, false));
  const fails = res.filter((r) => !r.pass);
  console.log(`candidate: ${res.length - fails.length}/${res.length} pass (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  const sections = {};
  for (const r of res) { const key = (/^(chain|power loss|save|load|old save|baseline|rides)/.exec(r.name) || ['ride/registration'])[0]; sections[key] = (sections[key] || 0) + 1; }
  console.log('checks by section: ' + JSON.stringify(sections));
  let bad = fails.length;
  if (withMutants) {
    // Note: --mutant <text> runs only the ride mutants whose name contains the text (targeted RED/GREEN); no match is a FAIL.
    const only = process.argv.includes('--mutant') ? process.argv[process.argv.indexOf('--mutant') + 1] : null;
    const picked = MUTANTS.filter((mu) => !only || mu.name.includes(only));
    if (!picked.length) { console.log('FAIL --mutant ' + only + ' matches no mutant'); bad++; }
    for (const mu of picked) {
      try {
        // Note: only a failed check (killedBy) is a kill; an anchor error or a crash of the suite is a broken mutant, counted as FAIL.
        const f = await withMutantDir(mutDirOpts(mu), async (dir) => {
          try { return (await suite(dir, mu.name, true)).filter((x) => !x.pass); } catch (e) { if (e.killedBy) return [{ name: e.killedBy, pass: false }]; throw e; }
        });
        console.log((f.length ? 'PASS ' : 'FAIL ') + `mutant killed: ${mu.name} (${f.length} check(s) failed, e.g. "${f[0] ? f[0].name : '-'}")`);
        if (!f.length) bad++;
      } catch (e) { console.log('FAIL mutant is broken, not killed: ' + mu.name + ' :: ' + String(e instanceof MutantAnchorError ? e.message : e.stack).split('\n').slice(0, 2).join(' | ')); bad++; }
    }
  }
  if (withMutants && !process.argv.includes('--mutant')) bad += await baselineMutants();
  if (bad) { console.error(bad + ' problem(s)'); process.exitCode = 1; } else console.log('level lift checks passed' + (withMutants ? ' (all mutants killed)' : ''));
}
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
