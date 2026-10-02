#!/usr/bin/env node
'use strict';
// Note: Belts integration join (C-031): worker equipment -> 4 Hz snapshot -> real host mirror (96-ops-sim-host) -> lane skin step (30-ring) and player floor drive (62-belt-drive), Node only, no browser.
// Note: Usage: node scripts/guided-belts-join-check.cjs [--no-mutants | --mutants-only | --mutate=<name>]. Exit 0 = all PASS (mutants: every one caught), 1 = any FAIL.
// Note: the worker world (createSimulation) runs the scenario once and records every message per tick; each main-thread world replays that stream through the real host onMessage, so mutants only rebuild the cheap main world.
// Attention: evidence class is simulation + geometric; the main world is the walkgrid boot (real ring + lane module, 08-physics, 62-belt-drive, ops replica) with a fake Worker for 96-ops-sim-host.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const { boot } = require('./lib/walkgrid.cjs');

const JS = path.join(__dirname, '../public/endurance/js');
const FRAMES = 15; // Note: frames per 0.25 s tick (60 fps).
const MUTANTS = {
  'skin-wrong-field': { patch: [['30-ring.js', 'return { v: Math.max(0, +m.v || 0), on: true };', 'return { v: Math.max(0, +m.a || 0), on: true };']], expect: ['skin', 'speed'] },
  'skin-gates-on-flags': { patch: [['30-ring.js', 'return { v: Math.max(0, +m.v || 0), on: true };', 'return { v: Math.max(0, +m.v || 0), on: m.supply !== false && !m.jam && !m.estop && !m.trips };']], expect: ['skin'] },
  'drive-stale-row': { patch: [['62-belt-drive.js', 'const U = H.opsBelts && H.opsBelts.units ? H.opsBelts.units[n] : null;', 'const U = H.opsBelts && H.opsBelts.units ? (api.old || (api.old = H.opsBelts.units.map((u) => ({ nominal: u.nominal, m: Object.assign({}, u.m) }))))[n] : null;']], expect: ['speed', 'drive'] },
  'shader-index-off-by-one': { patch: [['30-ring.js', "float bph = ring_pick(${beltSel('uBeltPh')}, bu & 3);", "float bph = ring_pick(${beltSel('uBeltPh')}, (bu + 1) & 3);"]], expect: ['lookup'] },
  'drive-index-off-by-one': { patch: [['62-belt-drive.js', 'return list[i].n;', 'return list[i].n + 1;']], expect: ['lookup', 'drive'] },
  'alias-missing': { patch: [['89a-ops-belts.js', 'if (H.opsBind) H.opsBind.belt = {', 'if (false) H.opsBind.belt = {']], expect: ['alias', 'skin'] },
};
const argv = process.argv.slice(2);
const ONE = (argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
if (ONE && !MUTANTS[ONE]) { console.error('unknown --mutate=' + ONE + ' (known: ' + Object.keys(MUTANTS).join(', ') + ')'); process.exit(2); }

// ---------------------------------------------------------------- worker side: record the scenario
async function recordScenario(log) {
  const w = createSimulation({ seed: 731 });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  try {
    await w.init();
    await w.jump(5);
    const rows = JSON.parse(ev('JSON.stringify(H.C.BELTS)')), DT = ev('H.ops.clock.DT'), R = ev('H.C.R_FLOOR'), N = rows.length;
    const idx = rows.findIndex((r) => r.part === 'sector' && r.dir > 0), r0 = rows[idx];
    const ids = JSON.parse(ev(`JSON.stringify(H.opsBelts.ctlIds(H.C.BELTS[${idx}]))`));
    const ticks = [], marks = {};
    const place = (s, y) => w.send('player', { value: { pos: [R * Math.cos(s / R), y, R * Math.sin(s / R)], zone: 1 } });
    const truth = () => JSON.parse(ev('JSON.stringify(H.opsBelts.units.map((u) => [u.m.v, u.m.a, u.m.supply === false ? 0 : 1, u.m.estop ? 1 : 0, u.m.jam ? 1 : 0, u.nominal]))'));
    const adv = async (sec) => {
      for (let i = 0; i < Math.round(sec / DT); i++) {
        const from = w.messages.length;
        await w.send('advance', { dt: DT, maxTicks: 1, requestId: undefined });
        ticks.push({ msgs: w.messages.slice(from), t: truth() });
      }
    };
    const mark = (name) => { marks[name] = ticks.length - 1; };
    const press = (id) => ev(`H.ops.controls.press(${JSON.stringify(id)}, { by: 'player' }, { hold: false }) ? 1 : 0`);
    const bus = r0.bus.split('.')[2].slice(1);
    const cb = (verb) => ev(`H.ops.dispatch.call('power.cb.s${bus}.belts', '${verb}', {}, { by: 'check' })`);
    await place(0.9 * R, -9);
    await adv(8); mark('idle');
    await place(r0.mid, r0.y);
    await adv(32); mark('nominal');
    marks.estopAt = ticks.length; press(ids.estops[1]); await adv(14); mark('estopped');
    marks.resetAt = ticks.length; press(ids.reset); await adv(30); mark('resumed');
    marks.unpowerAt = ticks.length; cb('open'); await adv(14); mark('unpowered');
    cb('close'); await adv(30); mark('repowered');
    ev(`H.ops.equip.get('${r0.id}').impl.damage(Object.assign(new Number(0.6), { mechanism: 'impact', severity: 0.6 }))`);
    marks.jamAt = ticks.length; await adv(14); mark('jammed');
    ev(`H.opsBelts.units[${idx}].m.jam = false; H.opsBelts.units[${idx}].m.cond = 1;`);
    await adv(30); mark('unjammed');
    ev(`globalThis.__origB = H.ops.atmo.boundary; H.ops.atmo.boundary = (id) => (id === ${JSON.stringify(r0.gateDown)} ? { blocked: true, powered: false, mode: 'auto' } : __origB.call(H.ops.atmo, id));`);
    marks.blockAt = ticks.length; await adv(16); mark('blocked');
    ev('H.ops.atmo.boundary = __origB;');
    await adv(30); mark('unblocked');
    await place(0.9 * R, -9);
    await adv(130); mark('stopped');
    log('worker scenario: ' + ticks.length + ' ticks, unit ' + r0.id + ' (n ' + idx + ') of ' + N);
    return { rows, idx, ticks, marks, DT, R, types: [...new Set(w.messages.map((m) => m.type))], all: w.messages };
  } finally { w.close(); }
}

// ---------------------------------------------------------------- bound (e): pure function over a message list
function bounds(messages, DT, perSecond = 4) {
  const snaps = messages.filter((m) => m.type === 'snapshot'), seconds = snaps.length * DT;
  const types = [...new Set(messages.map((m) => m.type))];
  const channels = new Set();
  for (const m of snaps) for (const k of Object.keys((m.data && m.data.machines) || {})) channels.add(k);
  const perWorldSecond = new Map();
  for (const m of snaps) { const k = Math.floor((m.data.clock && m.data.clock.t || 0)); perWorldSecond.set(k, (perWorldSecond.get(k) || 0) + 1); }
  const maxPerSecond = Math.max(0, ...perWorldSecond.values());
  return { snaps: snaps.length, seconds, maxPerSecond, types, channels: [...channels], pushOk: maxPerSecond <= perSecond + 1e-9 && snaps.length > 0, typeOk: !types.some((t) => /belt|machine|lane|drive/i.test(t)) && types.every((t) => ['ready', 'snapshot', 'advanced', 'event', 'storage-write', 'state', 'response', 'frame-done'].includes(t)), channelOk: channels.has('belts') && [...channels].every((c) => ['lifts', 'belts'].includes(c)) };
}

// ---------------------------------------------------------------- main thread: replay through the real host
async function playback(S, opts, log) {
  const { rows, idx, ticks, marks, DT, R } = S;
  const W = await boot(Object.assign({ settle: false }, opts.patch ? { patch: opts.patch } : {}));
  const H = W.H, sb = W.w.sandbox, P = H.player, N = rows.length, B = H.C.BELT;
  let listener = null, clock = 0;
  const posted = [];
  sb.Worker = function () { this.addEventListener = (t, f) => { if (t === 'message') listener = f; }; this.postMessage = (m) => posted.push(m); };
  sb.URL = URL; sb.document.baseURI = 'http://offline/endurance/'; sb.__HALCYON_WORKER_FILES = ['sim-worker.js'];
  sb.performance.now = () => clock;
  W.w.run('96-ops-sim-host.js');
  H.simThread.start();
  const mirror = H.modules.find((m) => m.name === 'sim-mirror');
  const res = [];
  const T = (group, name, cond, detail) => res.push({ group, name, ok: !!cond, detail });
  const lane = H.ring.lane, tg = [0, 0, 0], out = { v: [0, 0, 0] };
  const pos = (s, y) => [R * Math.cos(s / R), y, R * Math.sin(s / R)];
  const tangentDot = (v, p) => { H.geo.tangent(p, tg); return v[0] * tg[0] + v[1] * tg[1] + v[2] * tg[2]; };
  const fail = {}, noteFail = (key, d) => { fail[key] = fail[key] || { n: 0, first: d }; fail[key].n++; };
  const rec = [];
  const clean = (m) => m.supply !== false && !m.jam && !m.estop;
  // Note: one sample of both consumers for every unit: the skin as the lane step computed it, the drive as 62-belt-drive applies it.
  const sample = (t, j) => {
    const r = new Array(N);
    for (let n = 0; n < N; n++) {
      const row = rows[n], b = H.opsBind.belt && H.opsBind.belt.get(row.id), m = b && b.m, U = H.opsBelts.units[n];
      const wv = t.t[n];
      const mv = U.m.v, spd = H.beltDrive.speed(n);
      const p = pos(row.mid, row.y); out.v[0] = out.v[1] = out.v[2] = 0;
      let on = false; try { on = H.beltDrive.drive({ pos: p }, 'ring-deck', R, out); } catch (e) { noteFail('drive-vector', { n, crash: e.message }); }
      const dv = on ? tangentDot(out.v, p) : 0;
      const live = lane.live ? lane.live[n] : NaN, amt = lane.amount ? lane.amount[n] : NaN;
      r[n] = { mv, spd, dv, live, amt, ph: lane.phase ? lane.phase[n] : NaN, flags: m ? clean(m) : null };
      // (a) mirror equals the worker: exact right after the snapshot, within the extrapolation otherwise
      const tol = j === 0 ? 1e-9 : Math.abs(wv[1]) * DT + 1e-6;
      if (!(Math.abs(mv - wv[0]) <= tol)) noteFail('mirror', { n, mv, wv: wv[0], j });
      if (j === 0 && (U.m.estop !== !!wv[3] || U.m.jam !== !!wv[4] || (U.m.supply === false) !== !wv[2])) noteFail('mirror-flags', { n });
      if (!m || m !== U.m) noteFail('alias', { n, has: !!m });
      // skin: reads the mirrored row: live speed equals m.v while powered and healthy, plain (0) otherwise
      // Note: the skin follows the mirrored speed continuously (G15.10): a braking unit keeps moving chevrons until it stops, a stopped unit is plain.
      if (!m || !(Math.abs(live - mv) < 1e-9)) noteFail('skin-speed', { n, live, mv, flags: m && clean(m) });
      const wantAmt = Math.min(1, mv / (0.25 * B.speed));
      if (!(Math.abs(amt - wantAmt) < 1e-6)) noteFail('skin-amount', { n, amt, wantAmt, mv });
      // drive: floor drive equals the mirrored speed, along the row direction
      if (!(Math.abs(spd - Math.min(mv, B.speed)) < 1e-9)) noteFail('drive-speed', { n, spd, mv });
      if (!(Math.abs(dv - row.dir * spd) < 1e-6)) noteFail('drive-vector', { n, dv, dir: row.dir, spd });
    }
    return r;
  };
  const frame = () => { if (mirror) mirror.update(1 / 60); W.frame(1 / 60, false); };
  const placeOn = (row) => W.place({ s: row.dir > 0 ? row.s0 + 40 : row.s1 - 40, y: row.y, rho: R }, row.dir > 0 ? 0 : Math.PI);
  const phys = {};
  const window = (name, row, n, then) => {
    placeOn(row);
    for (let i = 0; i < 150; i++) frame();
    const v = []; for (let i = 0; i < 30; i++) { frame(); v.push(tangentDot(P.vel, P.pos)); }
    phys[name] = { vt: v.reduce((a, b) => a + b, 0) / v.length, mv: H.opsBelts.units[n].m.v, s: W.cur().s };
    if (then) then();
  };
  const at = {}; // sample at the end of tick k (frame FRAMES-1) and at frame 0
  let maxCoast = { v: 0 };
  for (let k = 0; k < ticks.length; k++) {
    for (const m of ticks[k].msgs) listener({ data: m });
    for (let j = 0; j < FRAMES; j++) {
      clock += 1000 / 60 * (j === 0 ? 0 : 1);
      frame();
      const r = sample(ticks[k], j);
      if (j === 0) at[k] = { first: r };
      if (j === FRAMES - 1) { at[k].last = r; }
      // transient: skin plain while the floor still carries (documented, not asserted)
      const ru = r[idx];
      if (ru.amt === 0 && ru.spd > maxCoast.v) maxCoast = { v: ru.spd, k };
    }
    for (const [name, mk] of Object.entries(marks)) if (mk === k && opts.physics && ['nominal', 'estopped', 'resumed', 'unpowered', 'jammed', 'blocked', 'idle'].includes(name)) window(name, rows[idx], idx);
  }
  const A = (k, n) => at[k].last[n], F = (k, n) => at[k].first[n];
  const dir = rows[idx].dir, nominal = B.speed;
  // (a) agreement at nominal (all three read the same row)
  const nm = A(marks.nominal, idx);
  T('mirror', 'mirrored rows equal the worker rows after every snapshot (all units, all ticks, extrapolation bounded by |a| x 0.25 s)', !fail.mirror && !fail['mirror-flags'], fail.mirror || fail['mirror-flags']);
  T('alias', 'H.opsBind.belt.get(id).m is the mirrored unit row (all units)', !fail.alias, fail.alias);
  T('skin', 'lane skin speed equals the mirrored m.v (all units, all frames, also while braking after E-stop, jam or loss of supply)', !fail['skin-speed'], fail['skin-speed']);
  T('skin', 'lane skin amount follows min(1, v / 2 m/s) continuously: plain only when the unit is (nearly) stopped', !fail['skin-amount'], fail['skin-amount']);
  T('speed', 'floor-drive speed equals the mirrored m.v capped at nominal (all units, all frames)', !fail['drive-speed'], fail['drive-speed']);
  T('drive', 'floor-drive vector at the unit middle equals dir x speed along the tangent (all units, all frames)', !fail['drive-vector'], fail['drive-vector']);
  T('nominal', 'nominal: worker m.v = mirrored m.v = skin live = floor drive = ' + nominal + ' m/s, skin amount 1', Math.abs(S.ticks[marks.nominal].t[idx][0] - nominal) < 1e-9 && Math.abs(nm.mv - nominal) < 1e-9 && Math.abs(nm.live - nominal) < 1e-9 && Math.abs(nm.spd - nominal) < 1e-9 && Math.abs(nm.dv - dir * nominal) < 1e-6 && nm.amt === 1, nm);
  if (opts.physics) T('nominal', 'real capsule on the unit rides at the belt speed: ground-frame ' + (phys.nominal && phys.nominal.vt.toFixed(2)) + ' m/s', phys.nominal && Math.abs(phys.nominal.vt - dir * nominal) < 0.15, phys.nominal);
  // (b) settled non-running conditions read plain floor and zero drive in both consumers
  const plain = (name, flagOk) => {
    const x = A(marks[name], idx), f = F(marks[name], idx), m = H.opsBelts.units[idx].m;
    const ok = x.mv === 0 && x.live === 0 && x.amt === 0 && x.spd === 0 && x.dv === 0;
    T('plain', name + ': unit stopped, skin amount 0 (plain floor), floor drive 0 in both consumers', ok && flagOk(S.ticks[marks[name]].t[idx]), { x, f, t: S.ticks[marks[name]].t[idx] });
    if (opts.physics) T('plain', name + ': real capsule on the unit is not carried (ground-frame ' + (phys[name] && phys[name].vt.toFixed(3)) + ' m/s)', phys[name] && Math.abs(phys[name].vt) < 0.05, phys[name]);
  };
  plain('idle', (t) => t[0] === 0);
  plain('estopped', (t) => t[3] === 1);
  plain('unpowered', (t) => t[2] === 0);
  plain('jammed', (t) => t[4] === 1);
  // Note: blocked has no flag in the channel: the controller halts the unit, so both consumers read the stopped row.
  plain('blocked', (t) => t[0] === 0 && t[2] === 1 && t[3] === 0 && t[4] === 0);
  const stopped = at[marks.stopped].last, allStopped = stopped.every((x) => x.mv === 0 && x.amt === 0 && x.spd === 0 && x.dv === 0 && x.live === 0);
  T('plain', 'idle stop after 130 s without presence: all 36 units plain and zero drive in both consumers', allStopped, stopped.filter((x) => x.mv !== 0 || x.amt !== 0 || x.spd !== 0).slice(0, 2));
  const idle = at[marks.idle].last.every((x) => x.mv === 0 && x.amt === 0 && x.spd === 0 && x.dv === 0);
  T('plain', 'game start: all 36 units idle, plain and zero drive in both consumers', idle, null);
  // (d) E-stop and RESET change both consumers
  const kE = marks.estopAt, kR = marks.resetAt, e0 = A(kE - 1, idx), e1 = F(kE, idx), e2 = A(kE + 4, idx);
  const e3 = A(marks.estopAt + 12, idx);
  T('estop', 'E-stop changes both consumers: floor drive decays (' + e0.spd + ' -> ' + e2.spd.toFixed(2) + ' m/s after 1 s), skin amount follows it (' + e0.amt + ' -> ' + e2.amt.toFixed(2) + ' -> ' + e3.amt.toFixed(2) + ' after 3 s) and both are 0 when stopped', e0.amt === 1 && Math.abs(e0.spd - nominal) < 1e-9 && e2.spd < e0.spd - 1 && e3.spd < e2.spd && e3.amt < e0.amt && Math.abs(e2.amt - Math.min(1, e2.spd / 2)) < 1e-6 && A(marks.estopped, idx).spd === 0 && A(marks.estopped, idx).amt === 0 && F(kE, idx).spd > 0, { e0, e1, e2, e3 });
  const r0 = A(kR - 1, idx), r1 = A(marks.resumed, idx);
  T('estop', 'RESET: both consumers return from plain/0 (' + r0.amt + '/' + r0.spd + ') to skin 1 / drive ' + nominal + ' m/s once the controller runs the unit', r0.amt === 0 && r0.spd === 0 && r1.amt === 1 && Math.abs(r1.spd - nominal) < 1e-9 && Math.abs(r1.dv - dir * nominal) < 1e-6, { r0, r1 });
  if (opts.physics) T('estop', 'real capsule: carried again after RESET (' + phys.resumed.vt.toFixed(2) + ' m/s)', Math.abs(phys.resumed.vt - dir * nominal) < 0.15, phys.resumed);
  // Note: plain floor and carrying floor never disagree: wherever the floor drive is above 0.5 m/s the skin shows (amount > 0), at every frame of the braking runs.
  let lies = 0; for (let k = 0; k < ticks.length; k++) for (const x of at[k].last) if (x.spd > 0.5 && !(x.amt > 0)) lies++;
  T('skin', 'never plain floor while the floor drive carries (> 0.5 m/s): ' + lies + ' contradicting samples', lies === 0, { lies });
  const rp = A(marks.repowered, idx), uj = A(marks.unjammed, idx), ub = A(marks.unblocked, idx);
  T('estop', 'recovery after loss of supply, jam and blocked gate: both consumers back to nominal', [rp, uj, ub].every((x) => x.amt === 1 && Math.abs(x.spd - nominal) < 1e-9), { rp, uj, ub });
  // transient between the two consumers (design finding, recorded)
  S.coast = maxCoast;
  // (c) unit index / phase lookup of the shader code equals C.BELTS for all units
  const SPK = (2 * Math.PI / H.C.N_SPOKES) * R, mod = (x, y) => x - y * Math.floor(x / y);
  const glsl = lane.idxGlsl, pickSrc = /float ring_pick\(vec4 q, int c\) \{ return ([^;]+); \}/.exec(fs.readFileSync(path.join(JS, '30-ring.js'), 'utf8'));
  const ring_pick = new Function('q', 'c', 'return ' + pickSrc[1].replace(/q\.x/g, 'q[0]').replace(/q\.y/g, 'q[1]').replace(/q\.z/g, 'q[2]').replace(/q\.w/g, 'q[3]').replace(/==/g, '===') + ';');
  const body = glsl.split('\n').filter((l) => /^\s*(int bspan|int bu|float bin|float bph|float bam)/.test(l)).join('\n').replace(/\bint (\w+) =/g, 'const $1 =').replace(/\bfloat (\w+) =/g, 'const $1 =').replace(/\bint\(/g, 'Math.trunc(').replace(/\bfloor\(/g, 'Math.floor(').replace(/\bclamp\(/g, 'clampf(');
  const gl = new Function('sa', 'ms', 'y', 'RING_SPK', 'step', 'clampf', 'ring_pick', 'uBeltPh', 'uBeltAmt', body + '; return { bu, bin, bph, bam };');
  const q4 = (a) => Array.from({ length: Math.ceil(a.length / 4) }, (_, q) => [a[4 * q], a[4 * q + 1], a[4 * q + 2], a[4 * q + 3]]);
  // Note: distinct synthetic phases per unit so a wrong index cannot hide behind equal values.
  const phSyn = new Float32Array(lane.phase.length).map((_, i) => i + 0.25), amSyn = new Float32Array(lane.amount.length).map((_, i) => 0.5 + i / 100);
  const bad = { js: [], gl: [], drive: [], pick: [], pattern: [] };
  for (const r of rows) for (const sv of [r.s0 + 0.01, r.mid, r.s1 - 0.01]) {
    if (lane.unitAt(sv, r.y) !== r.n) bad.js.push([r.id, 'lane.unitAt', lane.unitAt(sv, r.y)]);
    let g = null; try { g = gl(sv, mod(sv, SPK), r.y, SPK, (e, x) => (x < e ? 0 : 1), (v, lo, hi) => Math.min(hi, Math.max(lo, v)), ring_pick, q4(phSyn), q4(amSyn)); } catch (e) { g = { bu: -2, bin: 0, bph: NaN, bam: NaN }; }
    if (g.bu !== r.n || g.bin !== 1) bad.gl.push([r.id, 'bu', g.bu]);
    if (g.bph !== phSyn[r.n] || !(Math.abs(g.bam - amSyn[r.n]) <= 1e-6)) bad.pick.push([r.id, 'bph', g.bph, 'want', phSyn[r.n]]);
    if (H.beltDrive.at(sv, r.y) !== r.n) bad.drive.push([r.id, 'beltDrive.at', H.beltDrive.at(sv, r.y)]);
  }
  T('lookup', 'JS lane lookup returns the C.BELTS row for all ' + N + ' units (start, middle, end)', bad.js.length === 0, bad.js.slice(0, 3));
  T('lookup', 'generated GLSL unit index equals the C.BELTS row for all ' + N + ' units, evaluated from the shader text', bad.gl.length === 0, bad.gl.slice(0, 3));
  T('lookup', 'shader phase and amount pick (uBeltPh/uBeltAmt packed 4 per vec4) reads the slot of the unit n for all ' + N + ' units', bad.pick.length === 0, bad.pick.slice(0, 3));
  T('lookup', 'player drive lookup H.beltDrive.at returns the C.BELTS row for all ' + N + ' units', bad.drive.length === 0, bad.drive.slice(0, 3));
  // RC16-shaders-1: the unrolled select (constant slot index, ANGLE/D3D11) equals the former runtime index uBeltPh[bu >> 2] for every pixel input; the generated text has no runtime index.
  const mkGl = (g) => new Function('sa', 'ms', 'y', 'RING_SPK', 'step', 'clampf', 'ring_pick', 'uBeltPh', 'uBeltAmt', g.split('\n').filter((l) => /^\s*(int bspan|int bu|float bin|float bph|float bam)/.test(l)).join('\n').replace(/\bint (\w+) =/g, 'const $1 =').replace(/\bfloat (\w+) =/g, 'const $1 =').replace(/\bint\(/g, 'Math.trunc(').replace(/\bfloor\(/g, 'Math.floor(').replace(/\bclamp\(/g, 'clampf(') + '; return { bu, bin, bph, bam };');
  const oldGlsl = glsl.split('\n').map((l) => /^\s*float bph =/.test(l) ? '  float bph = ring_pick(uBeltPh[bu >> 2], bu & 3);' : /^\s*float bam =/.test(l) ? '  float bam = ring_pick(uBeltAmt[bu >> 2], bu & 3) * bin;' : l).join('\n');
  const glOld = mkGl(oldGlsl), glNew = mkGl(glsl), stepF = (e, x) => (x < e ? 0 : 1), clampF = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), P4 = q4(phSyn), A4 = q4(amSyn);
  const eqBad = []; let eqN = 0;
  for (let sa = -0.37; sa < 6 * SPK + 1; sa += 1.13) for (let yy = -4; yy <= 4.001; yy += 0.5) {
    eqN++;
    const a = glOld(sa, mod(sa, SPK), yy, SPK, stepF, clampF, ring_pick, P4, A4), b = glNew(sa, mod(sa, SPK), yy, SPK, stepF, clampF, ring_pick, P4, A4);
    if (a.bu !== b.bu || a.bin !== b.bin || !Object.is(a.bph, b.bph) || !Object.is(a.bam, b.bam)) { if (eqBad.length < 3) eqBad.push([sa, yy, a, b]); }
  }
  const nq2 = Math.ceil(N / 4);
  const idxAll = [...glsl.matchAll(/uBelt(?:Ph|Amt)\s*\[([^\]]*)\]/g)].map((m) => m[1].trim());
  T('lookup', 'unrolled slot select equals the former runtime index for ' + eqN + ' (arc, lateral) samples over every spoke and unit, and the generated text indexes uBeltPh/uBeltAmt only by literals 0..' + (nq2 - 1) + ' (' + idxAll.length + ' reads)', eqBad.length === 0 && idxAll.length === 2 * nq2 && idxAll.every((x) => /^\d+$/.test(x) && +x < nq2) && new Set(idxAll).size === nq2 && !/uBelt\w*\s*\[[^\]]*[a-z]/.test(glsl), { eqBad, idxAll });
  const src = fs.readFileSync(path.join(JS, '30-ring.js'), 'utf8');
  T('lookup', 'shader pattern uses the looked-up phase and amount (bph in the chevron arc, bam in the skin)', /float a = mod\(sa - bph, 30\.0\) - 15\.0/.test(lane.pattern) && /float bsk = bam \*/.test(lane.pattern), null);
  // UBO packing: flat Float32Array index n is slot (n >> 2, n & 3) of the vec4 array
  const render = fs.readFileSync(path.join(JS, '09-render.js'), 'utf8'), glslSrc = fs.readFileSync(path.join(JS, '03-glsl.js'), 'utf8');
  const q = Math.ceil(N / 4);
  T('lookup', 'Frame UBO: ' + q + ' vec4 per array, filled from env.beltPhase / env.beltAmt at consecutive offsets, declared in 03-glsl', lane.phase.length === 4 * q && lane.amount.length === 4 * q && H.env.beltPhase === lane.phase && H.env.beltAmt === lane.amount && /BELT_Q = Math\.max\(1, Math\.ceil\(C\.BELTS\.length \/ 4\)\)/.test(render) && /beltPhase: 188, beltAmt: 188 \+ 4 \* BELT_Q/.test(render) && /d\.set\(env\.beltPhase, OFF\.beltPhase\)/.test(render) && /d\.set\(env\.beltAmt, OFF\.beltAmt\)/.test(render) && /vec4 uBeltPh\[\$\{Math\.max\(1, Math\.ceil\(C\.BELTS\.length \/ 4\)\)\}\];\s*\n\s*vec4 uBeltAmt\[/.test(glslSrc), { pl: lane.phase.length, q });
  // (e) 4 Hz bound
  const bd = bounds(S.all, DT);
  T('bound', 'snapshots <= 4 per world second (' + bd.maxPerSecond + ' max), belts ride the existing snapshot (channels ' + bd.channels.join() + ') and no new message type (' + bd.types.join() + ')', bd.pushOk && bd.typeOk && bd.channelOk, bd);
  T('bound', 'host posted no belt-specific message to the worker (' + [...new Set(posted.map((m) => m.type))].join() + ')', !posted.some((m) => /belt|machine|lane/i.test(m.type)), [...new Set(posted.map((m) => m.type))]);
  // detector mutants: a separate belt push and a doubled snapshot rate are both flagged
  const extra = S.all.concat(S.ticks.slice(0, 40).map((t, i) => ({ type: 'belt-push', data: {}, i })));
  const dbl = S.all.concat(S.all.filter((m) => m.type === 'snapshot'));
  T('bound', 'detector: a separate belt push type is flagged, a doubled snapshot rate is flagged', !bounds(extra, DT).typeOk && !bounds(dbl, DT).pushOk, null);
  return { res, phys, coast: maxCoast, fail };
}

// ---------------------------------------------------------------- driver
function print(group, res) { for (const r of res) console.log((r.ok ? 'PASS ' : 'FAIL ') + '[' + r.group + '] ' + r.name + (r.ok ? '' : ' :: ' + JSON.stringify(r.detail).slice(0, 400))); }
(async () => {
  const log = (s) => console.log(s);
  const t0 = Date.now();
  const S = await recordScenario(log);
  let failed = 0;
  if (!argv.includes('--mutants-only') && !ONE) {
    const B = await playback(S, { physics: true }, log);
    print('base', B.res); failed += B.res.filter((r) => !r.ok).length;
    console.log('INFO physics windows: ' + JSON.stringify(Object.fromEntries(Object.entries(B.phys).map(([k, v]) => [k, +v.vt.toFixed(2)]))));
  }
  if (!argv.includes('--no-mutants')) {
    for (const [name, mu] of Object.entries(MUTANTS)) {
      if (ONE && ONE !== name) continue;
      let r;
      try { r = await playback(S, { patch: mu.patch, physics: false }, log); } catch (e) { r = { res: [{ group: 'crash', name: 'mutant crashed: ' + e.message.split('\n')[0], ok: false }] }; }
      const bad = r.res.filter((x) => !x.ok), groups = [...new Set(bad.map((x) => x.group))], hit = mu.expect.some((g) => groups.includes(g));
      console.log((bad.length && hit ? 'PASS ' : 'FAIL ') + '[mutant] ' + name + ' caught by ' + (groups.join(',') || 'nothing') + ' (expected one of ' + mu.expect.join(',') + ')');
      if (!(bad.length && hit)) failed++;
    }
  }
  console.log((failed ? 'FAIL: ' + failed : 'ALL PASS') + ' (' + Math.round((Date.now() - t0) / 1000) + ' s)');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('ERR', e.stack); process.exit(2); });
