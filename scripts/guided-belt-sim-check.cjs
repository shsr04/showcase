#!/usr/bin/env node
'use strict';
// Note: A50-A52 belt equipment core on the real worker files (Node vm, no browser): registry, power, fail-safe braking, hardwired emergency stop and RESET, C&W trip, damage, persistence, motion-detect AUTO.
// Note: mutants run the same checks on a copied source tree with one deliberate edit each; every mutant must fail the check named for it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');

const SRC = path.join(__dirname, '../public/endurance/js');
let failed = 0;
const ok = (name, cond, detail, sink) => { if (sink) { sink.push([name, !!cond, detail]); return; } console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };

async function runChecks(dir, sink) {
  const w = createSimulation({ seed: 731, directory: dir });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  const T = (name, cond, detail) => ok(name, cond, detail, sink);
  try {
    await w.init();
    await w.jump(5);
    const C = ev('H.C'), N = ev('H.opsBelts.units.length'), DT = ev('H.ops.clock.DT');
    const adv = (s) => ev(`for (let i = 0; i < ${Math.round(s / DT)}; i++) H.ops.advance(${DT}, 1)`);
    const rows = JSON.parse(ev('JSON.stringify(H.C.BELTS)'));
    const R = 1675;
    const place = (s, y) => w.send('player', { value: { pos: [R * Math.cos(s / R), y, R * Math.sin(s / R)], zone: 1 } });
    const away = () => place(0.9 * R, -1.5);
    const U = (i) => `H.opsBelts.units[${i}]`;
    const V = (i) => ev(`${U(i)}.m.v`);
    const press = (id) => ev(`JSON.stringify(H.ops.controls.press(${JSON.stringify(id)}, { by: 'player' }, { hold: false }) ? 1 : 0)`);
    const idx = rows.findIndex((r) => r.part === 'sector' && r.dir > 0);
    const r0 = rows[idx];
    const ids = JSON.parse(ev(`JSON.stringify(H.opsBelts.ctlIds(H.C.BELTS[${idx}]))`));

    // ---- registry: every unit has equipment, drive, the full control set with terminals, installed bindings and a controller
    const missing = [];
    for (let i = 0; i < rows.length; i++) {
      const id = rows[i].id, cid = JSON.parse(ev(`JSON.stringify(H.opsBelts.ctlIds(H.C.BELTS[${i}]))`));
      const all = [cid.service, cid.start, cid.stop, cid.speed, cid.reset, ...cid.estops];
      if (!ev(`!!H.ops.equip.get('${id}') && !!H.ops.equip.get('${id}.drive')`)) missing.push(id + ':equipment');
      for (const c of all) if (!ev(`(() => { const c = H.ops.controls.get('${c}'); return !!c && c.progTerminal === 'term.transport.prog' && c.docTerminal === 'doc.ops'; })()`)) missing.push(c);
      for (const k of ['service', 'start', 'stop', 'speed']) if (!ev(`!!H.ops.prog.get('belt_${rows[i].n}_${k}')`)) missing.push('binding ' + k + ' ' + id);
      if (!ev(`!!H.ops.prog.get('belt_control_${rows[i].n}')`)) missing.push('controller ' + id);
      if (cid.estops.length - 1 < Math.ceil(rows[i].len / 250)) missing.push('estop count ' + id);
    }
    T('every unit has equipment, drive, full control set, bindings and controller', N === 36 && missing.length === 0, missing.slice(0, 4));
    T('shared procedures installed on ctl.transport', ['belt_service_select', 'belt_start', 'belt_stop', 'belt_speed_select'].every((p) => ev(`(() => { const p = H.ops.prog.get('${p}'); return !!p && p.host === 'ctl.transport'; })()`)), {});
    // Note: 250 m pull-station spacing: the maximum distance from any point of the lane edge to an E-stop of the same unit is 125 m.
    T('E-stop pull stations: every point within 125 m of one of the unit', rows.every((r, i) => { const n = JSON.parse(ev(`H.opsBelts.estopCount(H.C.BELTS[${i}])`)); const pos = Array.from({ length: n }, (_, k) => ev(`H.opsBelts.estopPos(H.C.BELTS[${i}], ${k})`)); return pos[0] - r.s0 <= 125 && r.s1 - pos[n - 1] <= 125 && pos.every((p, k) => k === 0 || p - pos[k - 1] <= 250); }), {});
    // Note: the emergency stop and reset are hardwired: no host, always powered, only native subscribers.
    const hard = (c) => ev(`(() => { const c = H.ops.controls.get('${c}'); const subs = H.ops.events.subscribers('${c}', 'PRESSED'); return c.host === null && c.powered() === true && subs.length >= 1 && subs.every((s) => s.kind === 'native'); })()`);
    T('emergency stop pulls and RESET are hardwired native (no host, no program or binding path)', [...ids.estops, ids.reset].every(hard), {});
    // ---- power: breaker per bus, shed priority 4, honest kW
    const buses = [...new Set(rows.map((r) => r.bus.split('.')[2]))];
    T('breaker power.cb.s<N>.belts exists on every bus that carries units', buses.length === 6 && buses.every((b) => ev(`!!H.ops.equip.get('power.cb.${b}.belts')`)), buses);
    T('belt loads shed first (priority 4) and carry 0.06 kW/m', rows.every((r) => { const l = ev(`(() => { const L = H.ops.plant.S.loads['${r.id}']; return L ? [L.priority, L.kW] : null; })()`); return l && l[0] === 4 && Math.abs(l[1] - 0.06 * r.len) < 1e-6; }), {});
    // ---- motion-detect AUTO: idle and armed, starts on presence, stops after the idle time
    T('armed and idle at game start: every unit stopped, selector AUTO', rows.every((r, i) => ev(`${U(i)}.m.v`) === 0 && ev(`H.ops.controls.state('${r.id}.service_switch').position`) === 'AUTO'), {});
    await place(r0.mid, r0.y);
    adv(12);
    T('AUTO: player at the unit starts it through the installed controller', V(idx) > 1 && ev(`H.opsBelts.stateOf(${U(idx)})`) !== 'stopped', V(idx));
    adv(20);
    T('unit reaches nominal speed 8 m/s', Math.abs(V(idx) - C.BELT.speed) < 1e-6, V(idx));
    const opp = rows.findIndex((r) => r.part === 'sector' && r.dir < 0);
    T('only the unit of the occupied half runs', V(opp) === 0, V(opp));
    // ---- E-stop with a program running and a player present
    const ctlDown = (v) => ev(`H.ops.controls.state('${v}')`);
    press(ids.estops[1]);
    adv(DT);
    T('emergency stop latches the unit with the controller still requesting run', ev(`${U(idx)}.m.estop`) === true && ev(`H.opsBelts.runCmd(${U(idx)}.m)`) === false, {});
    let dist = 0, v0 = V(idx), vp = v0, n = 0;
    for (; n < 200 && V(idx) > 0; n++) { adv(DT); dist += (vp + V(idx)) / 2 * DT; vp = V(idx); }
    const bound = v0 * v0 / (2 * C.BELT.brakeEstop);
    T('emergency stop distance within the declared bound (+ one tick)', V(idx) === 0 && dist <= bound + v0 * DT + 0.01, { dist, bound });
    adv(10);
    const viaProgram = ev(`JSON.stringify([H.ops.dispatch.call('${r0.id}', 'start', {}, { by: 'check' }).ok, H.ops.dispatch.set('${r0.id}', 'run_request', 'run', { by: 'check' }).ok, H.ops.dispatch.set('${r0.id}', 'reference', 'local', { by: 'check' }).ok])`);
    adv(10);
    T('no program path restarts or clears an emergency stop (controller present, start, run_request, local reference)', V(idx) === 0 && ev(`${U(idx)}.m.estop`) === true, { viaProgram, v: V(idx) });
    ev(`H.ops.dispatch.set('${r0.id}', 'reference', 'remote', { by: 'check' })`);
    T('C&W annunciates TRIP for the stopped unit', ev(`H.ops.cw.active().some((a) => a.key === 'TRIP:${r0.id}' || a.src === '${r0.id}')`), ev(`JSON.stringify(H.ops.cw.active().map((a) => a.key || a.src))`).slice(0, 200));
    press(ids.reset);
    adv(2 * DT);
    T('local RESET clears the emergency stop', ev(`${U(idx)}.m.estop`) === false, {});
    adv(20);
    T('after RESET the controller runs the unit again (player present)', V(idx) > 1, V(idx));
    // ---- E-stop without supply and without the controller host
    ev(`H.ops.dispatch.call('power.cb.s1.controls', 'open', {}, { by: 'check' })`);
    adv(5);
    const hostDown = ev(`H.ops.equip.alive('ctl.transport')`) === false;
    T('controller host loss (controls circuit open): the unit brakes natively', hostDown && V(idx) < C.BELT.speed - 1, { hostDown, v: V(idx) });
    press(ids.estops[0]);
    adv(DT);
    T('emergency stop works with the host dead', ev(`${U(idx)}.m.estop`) === true, {});
    adv(10);
    T('stopped after host loss and emergency stop', V(idx) === 0, V(idx));
    press(ids.reset);
    adv(DT);
    T('RESET works without the controller host', ev(`${U(idx)}.m.estop`) === false, {});
    ev(`H.ops.dispatch.call('power.cb.s1.controls', 'close', {}, { by: 'check' })`);
    adv(5);
    // ---- fail-safe stop distances on loss of supply (belt breaker open)
    await place(r0.mid, r0.y);
    adv(40);
    const run8 = V(idx);
    ev(`H.ops.dispatch.call('power.cb.s${r0.bus.split('.')[2].slice(1)}.belts', 'open', {}, { by: 'check' })`);
    let d2 = 0, vq = run8;
    for (let k = 0; k < 200 && V(idx) > 0; k++) { adv(DT); d2 += (vq + V(idx)) / 2 * DT; vq = V(idx); }
    const b2 = run8 * run8 / (2 * C.BELT.brakeFailSafe);
    T('breaker open: unit brakes fail-safe within the declared bound', run8 > 7 && V(idx) === 0 && d2 <= b2 + run8 * 2 * DT + 0.1 && d2 > 0.5 * b2, { run8, d2, b2 });
    T('unpowered unit reads unpowered and stopped', ev(`H.opsBelts.stateOf(${U(idx)})`) === 'unpowered', ev(`H.opsBelts.stateOf(${U(idx)})`));
    ev(`H.ops.dispatch.call('power.cb.s${r0.bus.split('.')[2].slice(1)}.belts', 'close', {}, { by: 'check' })`);
    // ---- damage, jam and C&W
    adv(20);
    ev(`H.ops.equip.get('${r0.id}').impl.damage(Object.assign(new Number(0.6), { mechanism: 'impact', severity: 0.6 }))`);
    adv(2);
    T('impact jams the unit and it brakes at the emergency rate', ev(`${U(idx)}.m.jam`) === true, {});
    adv(20);
    T('jammed unit is stopped and annunciates TRIP', V(idx) === 0 && ev(`H.ops.cw.active().some((a) => (a.key || '') === 'TRIP:${r0.id}' || a.src === '${r0.id}')`), {});
    // ---- persistence
    const snap = ev(`JSON.stringify(H.opsBelts.save())`);
    ev(`${U(idx)}.m.jam = false; ${U(idx)}.m.cond = 1; ${U(idx)}.m.estop = true;`);
    ev(`H.opsBelts.load(JSON.parse(${JSON.stringify(snap)}))`);
    T('persistence round trip restores jam, condition and trips', ev(`${U(idx)}.m.jam`) === true && Math.abs(ev(`${U(idx)}.m.cond`) - 0.4) < 1e-9 && ev(`${U(idx)}.m.estop`) === false, {});
    // ---- Save installs only: saving a program text of the controller does not start any unit
    await away();
    ev(`H.opsBelts.units.forEach((u) => { u.m.jam = false; u.m.cond = 1; u.m.estop = false; })`);
    adv(120);
    const before = ev(`H.opsBelts.units.map((u) => u.m.v).join()`);
    const saved = ev(`(() => { try { const p = H.ops.prog.get('belt_control_${r0.n}'); const r = H.ops.prog.install({ id: p.id, name: p.name, host: p.host, subsystem: p.subsystem, rev: 99, by: 'player', text: H.opsBelts.controllerSrc(${U(idx)}) }); return JSON.stringify(r && r.ok !== undefined ? r.ok : 'saved'); } catch (e) { return 'err ' + e.message; } })()`);
    adv(3);
    T('Save of a belt program installs only: no unit moves', ev(`H.opsBelts.units.map((u) => u.m.v).join()`) === before && !/^"?err/.test(saved), { saved });
    T('stale controller: with the host dead the unit reads not alive', (() => { ev(`H.ops.dispatch.call('power.cb.s1.controls', 'open', {}, { by: 'check' })`); adv(2); const a = ev(`H.ops.equip.alive('${r0.id}')`); ev(`H.ops.dispatch.call('power.cb.s1.controls', 'close', {}, { by: 'check' })`); adv(2); return a === false; })(), {});
  } finally { w.close && w.close(); }
}

// Note: real placed stations (headless ship): pull stations at <= 250 m per unit, control stations at both unit ends, every station beside its own lane half, none on a belt or within 8 m of a gate plane.
async function stationChecks(patch) {
  const { loadShip } = require('./lib/ship-headless.cjs');
  const { H } = await loadShip({ patch });
  const C = H.C, CIRC = 2 * Math.PI * C.R_FLOOR;
  const sts = H.ops.panelControls.stations();
  const res = [], T = (n, c, d) => res.push([n, !!c, d]);
  const wrapD = (a, b) => { let d = a - b; d = ((d + CIRC / 2) % CIRC + CIRC) % CIRC - CIRC / 2; return d; };
  const posOf = (id) => { const e = H.ops.controls.get(id); const q = e && e.pos; return q; };
  const bad = [];
  let nPull = 0, nEnd = 0;
  for (const row of C.BELTS) {
    const ids = H.opsBelts.ctlIds(row);
    const mine = sts.filter((s) => s.id.startsWith('station.' + row.id.replace('transport.', '') + '.'));
    const pulls = mine.filter((s) => /\.pull_\d+$/.test(s.id)), ups = mine.filter((s) => /\.up$/.test(s.id)), downs = mine.filter((s) => /\.down$/.test(s.id));
    nPull += pulls.length; nEnd += ups.length + downs.length;
    if (mine.some((s) => !s.placed) || pulls.length < Math.ceil(row.len / 250) || ups.length !== 1 || downs.length !== 1) { bad.push(row.id + ':count/placed'); continue; }
    const geo = (list) => list.map((s) => { const q = H.ops.panelControls.stations().find((x) => x.id === s.id); return q; });
    const pos = (id) => { const st = H.ops.panelControls.stations().find((x) => x.id === id); return st; };
    const arc = (id) => { const c = H.ops.controls.get(id); const p = c && c.pos; if (!p) return null; let th = Math.atan2(p[2], p[0]); if (th < 0) th += 2 * Math.PI; return { s: th * C.R_FLOOR, y: p[1] }; };
    const pa = ids.estops.slice(0, -1).map(arc), ua = arc(ids.service), da = arc(ids.stop);
    if (pa.some((x) => !x) || !ua || !da) { bad.push(row.id + ':pos'); continue; }
    const ss = pa.map((x) => wrapD(x.s, row.s0)).sort((a, b) => a - b);
    const gaps = [ss[0] + 0, ...ss.slice(1).map((v, i) => v - ss[i]), row.len - ss[ss.length - 1]];
    if (ss[0] > 125 || row.len - ss[ss.length - 1] > 125 || gaps.slice(1, -1).some((g) => g > 250)) bad.push(row.id + ':spacing ' + JSON.stringify(gaps.map((g) => Math.round(g))));
    const side = Math.sign(row.y);
    for (const x of [...pa, ua, da]) { if (Math.sign(x.y) !== side || Math.abs(x.y) < C.LANE.passage) bad.push(row.id + ':side/belt y=' + x.y.toFixed(2)); }
    const gates = C.GATE_THETA.map((t) => t * C.R_FLOOR);
    for (const x of [ua, da]) if (gates.some((g) => Math.abs(wrapD(x.s, g)) < 8)) bad.push(row.id + ':gate-clear');
    const endNear = (x, e) => Math.abs(wrapD(x.s, e)) <= 18;
    if (!endNear(ua, row.dir > 0 ? row.s0 : row.s1) || !endNear(da, row.dir > 0 ? row.s1 : row.s0)) bad.push(row.id + ':ends');
  }
  T('real stations: all 168 belt stations placed beside their lane half, pull spacing <= 250 m and 125 m to the ends, control stations at both unit ends, none on a belt or within 8 m of a gate plane', bad.length === 0 && nPull === 96 && nEnd === 72, { bad: bad.slice(0, 4), nPull, nEnd });
  return res;
}

// Note: copies the source tree and applies one text edit; returns the directory.
function mutantDir(file, from, to) {
  const dir = fs.mkdtempSync(path.join(process.env.BELT_CHECK_TMP || os.tmpdir(), 'belt-mutant-'));
  for (const f of fs.readdirSync(SRC)) fs.copyFileSync(path.join(SRC, f), path.join(dir, f));
  const p = path.join(dir, file), s = fs.readFileSync(p, 'utf8');
  if (!s.includes(from)) throw new Error('mutant anchor missing in ' + file + ': ' + from.slice(0, 60));
  fs.writeFileSync(p, s.replace(from, to));
  return dir;
}

const MUTANTS = [
  ['E-stop through a program path (host-bound, supply-dependent control)', '89a-ops-belts.js', "' pull station'), kind: 'button', host: null, powered: () => true });", "' pull station'), kind: 'button', host: 'ctl.transport' });", 'emergency stop works with the host dead'],
  ['C&W list back to thermal-only', '90-ops-cw.js', "all.filter((e) => !e.control && (e.interfaces", "all.filter((e) => !e.control && /^thermal\\./.test(e.id) && (e.interfaces", 'C&W annunciates TRIP for the stopped unit'],
  ['no shed priority (priority 1)', '89a-ops-belts.js', 'priority: B.priority,', 'priority: 1,', 'belt loads shed first (priority 4) and carry 0.06 kW/m'],
  ['no fail-safe brake (coasts)', '00-namespace.js', 'brakeFailSafe: 1.5', 'brakeFailSafe: 0.05', 'breaker open: unit brakes fail-safe within the declared bound'],
  ['a start request clears the emergency stop (program override)', '89a-ops-belts.js', "if (member === 'start') { m.latch = false;", "if (member === 'start') { m.estop = false; m.latch = false;", 'no program path restarts or clears an emergency stop (controller present, start, run_request, local reference)'],
  ['no RESET path', '89a-ops-belts.js', 'm.estop = false;\n    if (m.jam && m.cond', 'if (m.jam && m.cond', 'local RESET clears the emergency stop'],
  ['spacing 300 m', '00-namespace.js', 'estopSpacing: 250', 'estopSpacing: 300', 'E-stop pull stations: every point within 125 m of one of the unit'],
];

(async () => {
  if (process.argv.includes('--stations')) {
    for (const [n, c, d] of await stationChecks()) ok(n, c, d);
    if (!process.argv.includes('--no-mutants')) {
      // Note: mutant: the pull stations stand on the belt (lateral offset -1.9 m): the placed check must fail.
      const res = await stationChecks((f, src) => (f === '95-ops-controls.js' ? src.replace('const BELT_Y = 0.55,', 'const BELT_Y = -1.9,') : src));
      ok('mutant "stations placed on the belt" is caught by the placed-station check', res.some((x) => !x[1]), res);
    }
    console.log(failed ? 'FAIL belt-stations: ' + failed + ' failure(s)' : 'ALL PASS belt-stations');
    process.exit(failed ? 1 : 0);
  }
  const only = process.argv.includes('--mutants-only'), noMut = process.argv.includes('--no-mutants');
  if (!only) await runChecks(SRC, null);
  if (!noMut) {
    for (const [name, file, from, to, expectFail] of MUTANTS) {
      if (process.argv.includes('--mutant') && !name.includes(process.argv[process.argv.indexOf('--mutant') + 1])) continue;
      let dir;
      try { dir = mutantDir(file, from, to); } catch (e) { ok('mutant "' + name + '" applies', false, e.message); continue; }
      const sink = [];
      try { await runChecks(dir, sink); } catch (e) { sink.push(['run', false, String(e.message).slice(0, 120)]); }
      const bad = sink.filter((x) => !x[1]).map((x) => x[0]);
      ok('mutant "' + name + '" is caught by "' + expectFail + '"', bad.includes(expectFail), { caught: bad });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log(failed ? 'FAIL belt-sim: ' + failed + ' failure(s)' : 'ALL PASS belt-sim');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
