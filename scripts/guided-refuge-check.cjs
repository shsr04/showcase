#!/usr/bin/env node
'use strict';
// Note: C-019 (A26/A27) check: an unknown or stale dose reading is never safe, the refuge seals automatically and by button, release needs a good sample below 100 uSv/h, entry stays feasible up to and at closure, and abandoning the watch resets nothing (headless world + real capsule walk, no browser).
// Note: Usage: node scripts/guided-refuge-check.cjs [--mutate=NAME]; mutants patch the vm copy of one source file and exit 1 with MUTANT-KILLED (lib/mutate.cjs contract).
// Note: Mutants: release-ignores-stale (release_refuge no longer compares the reading), monitor-quality-ignored, closure-delay-zero (delayS 1: the engine reads 0 as its 1500 s default), ring-rate-no-quality.
// Note: evidence class: Simulation verified + Route walked (E-045 scripted headless walk, normal walking speed, real 08-physics capsule); NOT a browser walk, NOT a fresh-player result.
const { boot } = require('./lib/walkgrid.cjs');
const { checkName, mutantArg } = require('./lib/mutate.cjs');
const MUT = mutantArg(process.argv);
let failed = 0, firstFail = '';
const ok = (name, cond, info) => { if (!cond) { if (!failed) firstFail = name + (info === undefined ? '' : ' ' + JSON.stringify(info).slice(0, 200)); failed++; } console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' ' + JSON.stringify(info))); };
// Note: each mutant is one exact-string edit of one product file; a missing anchor is a crash (exit 2), never a silent pass.
const PATCH = {
  'release-ignores-stale': [['94-ops-campaign.js', "'  030  IF ring_rate < ring_safe',", "'  030  IF TRUE',"]],
  'monitor-quality-ignored': [['83-ops-plant.js', "dose_rate: () => derivedFrom('rad.mon.core', 'dose_rate') }", "dose_rate: () => S.radmon['rad.mon.core'].rate }"]],
  'ring-rate-no-quality': [['83-ops-plant.js', 'alive: () => REG.get(id).load.powered() && S.radmon[id].cond > 0,', 'alive: () => true,']],
  'closure-delay-zero': [['94-ops-campaign.js', 'delayS: 1800,', 'delayS: 1,']],
};
if (MUT) checkName(MUT, Object.keys(PATCH));
const MARGIN_S = 600; // Note: the player must be inside the refuge this long before the automatic closure.
const STAND = 'info.haven', FROM = 'term.ops.main';
const HOLD = (O) => { if (O.save) O.save.hold = true; };

// Note: one headless world per scenario; adv() steps the plant without a player.
async function world(patch) {
  const W = await boot(patch ? { patch } : {});
  const H = W.H, O = W.O, R = W.R;
  const adv = (s) => { HOLD(O); O.advance(s, Math.ceil(s / O.clock.DT) + 2); };
  const read = (id, f) => { const d = O.equip.get(id); return d && d.impl && d.impl.read ? d.impl.read(f) : null; };
  const press = (id) => O.controls.press(id, { by: 'player' }, { hold: false });
  const mode = () => read('rad.refuge.home_core', 'mode').v;
  const sealed = () => read('rad.refuge.home_core', 'sealed').v === true;
  return { W, H, O, R, adv, read, press, mode, sealed };
}
// Note: walk plan Ops -> Haven A with the same stops as the 'Ops -> Haven A (SHELTER COMMONS)' leg of guided-routes-check.
function plan(c) {
  const { W, H, O, R } = c;
  const stop = (s) => { const t = O.term.get(s); const q = H.geo.toCyl(t.stand); return { p: { s: q.theta * R, y: q.y, rho: q.rho } }; };
  const lane = (s) => ({ p: { s: stop(s).p.s, y: 0, rho: R } });
  const stops = [{ ...stop(FROM), kind: 'fine' }, { ...lane(FROM), kind: 'fine' }, { ...lane(STAND), kind: 'walk' }, { ...stop(STAND), kind: 'fine' }];
  let pts = [], len = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1], coarse = b.kind === 'walk';
    const r = W.plan(a.p, b.p, { cell: coarse ? 1 : 0.2, yBand: coarse ? [-12, 12] : undefined, goalRho: b.p.rho, tol: coarse ? 1 : 0.6, maxExpand: 1.5e6 });
    if (!r.ok) return { ok: false, reason: r.reason };
    pts = pts.concat(r.points); len += r.length;
  }
  return { ok: true, pts, len, start: stops[0].p, goal: stops[3].p };
}
// Note: moves the flare of the real campaign event (same data, same delay) to `lead` seconds from now; the event object is the merged scenario copy the engine fires.
function shiftFlare(c, lead) {
  const { O } = c;
  const src = O.campaign && O.campaign.SPE;
  const ev = O.flight.scenario().events.find((e) => e.id === src.id);
  ev.t = O.clock.t + lead;
  return ev;
}

async function scenario() {
  // ---------------------------------------------------------------- A: dose quality, release, abandon (no flare)
  const A = await world(MUT ? PATCH[MUT] : null);
  {
    const { O, adv, read, press, mode, sealed } = A;
    const mon = read('rad.mon.core', 'dose_rate'), ref = read('rad.refuge.home_core', 'dose_rate');
    ok('A26: a healthy refuge dose reading is good and equals its monitor', ref && mon && ref.quality === 'good' && mon.quality === 'good' && ref.v.v === mon.v.v, [ref, mon]);
    const progs = () => JSON.stringify([...new Map(O.term.list().flatMap((t) => O.prog.list(t.id)).map((p) => [p.id || p.name, p.activeRev === undefined ? p.rev : p.activeRev])).entries()].sort());
    const pumps = () => JSON.stringify([0, 1, 2, 3, 4, 5].map((k) => O.plant.S.pumps['water.fountain_' + k].actual.toFixed(2)));
    const gl = () => O.plant.S.lights['lighting.garden'].out.toFixed(3);
    const snap = () => ({ progs: progs(), pumps: pumps(), garden: gl(), stock: JSON.stringify(O.stores.list ? O.stores.list().length : 0) });
    const s0 = snap();
    press('rad.refuge.home_core.shelter_button');
    adv(120);
    ok('shelter press: the refuge mode is shelter and the shield door is sealed', mode() === 'shelter' && sealed(), [mode(), sealed()]);
    press('rad.refuge.home_core.release_button');
    adv(90);
    ok('release with a good sample below 100 uSv/h returns the refuge to normal (existing criterion)', mode() === 'normal', mode());
    const s1 = snap();
    ok('A27: shelter and release leave programs, fountain pumps, garden lights and stock unchanged', JSON.stringify(s0) === JSON.stringify(s1), [s0, s1]);
    press('rad.refuge.home_core.shelter_button');
    adv(120);
    // Note: destroy the ring monitor the release routine reads, then ask for release.
    const kill = (id) => O.equip.get(id).impl.damage({ mechanism: 'impact', severity: 0.95 }, { id: 'refuge-check-' + id });
    read('rad.mon.s1', 'dose_rate');
    kill('rad.mon.s1');
    adv(30);
    const ring = read('rad.mon.s1', 'dose_rate');
    ok('A26: a destroyed ring monitor reads stale or none, never good', ring && ring.quality !== 'good', ring);
    press('rad.refuge.home_core.release_button');
    adv(90);
    ok('A26: release with a stale ring dose keeps the refuge in shelter (unknown is not safe)', mode() === 'shelter' && sealed(), [mode(), sealed()]);
    read('rad.mon.core', 'dose_rate');
    kill('rad.mon.core');
    adv(30);
    const rd = read('rad.refuge.home_core', 'dose_rate');
    ok('A26: with its monitor destroyed the refuge dose reading is not good', rd && rd.quality !== 'good', rd);
  }
  if (MUT && MUT !== 'closure-delay-zero') return;

  // ---------------------------------------------------------------- B1: walk before the automatic closure
  let walkSec = null, sealedRel = null;
  const B = await world(MUT ? PATCH[MUT] : null);
  {
    const { W, O, adv, read, press, mode, sealed } = B;
    const pl = plan(B);
    ok('B1: a grid path exists Operations -> Haven A over every doorway', pl.ok, pl.reason);
    if (!pl.ok) return;
    const ev = shiftFlare(B, 30);
    const t0 = O.clock.t, flare = ev.t, delay = ev.delayS;
    W.place(pl.start, 0);
    const w = W.walk(pl.pts, { maxSec: 3000 });
    walkSec = w.gameSec;
    const tArrive = O.clock.t - t0;
    ok('B1: the normal walk Operations -> Haven A completes with the real capsule, no stall, no fall', w.ok, { gameSec: w.gameSec, stalls: w.stalls.length, falls: w.falls });
    let tSealed = null;
    for (let k = 0; k < 400 && tSealed === null; k++) { adv(10); if (sealed()) tSealed = O.clock.t - t0; }
    sealedRel = tSealed;
    ok('B1: the shield door closes by itself after the proton onset (automatic rule, no press)', tSealed !== null && mode() === 'shelter', [tSealed, mode()]);
    ok('B1: the player is inside at least ' + MARGIN_S + ' s before the closure (walk ' + w.gameSec + ' s, closure after ' + (tSealed === null ? '-' : tSealed.toFixed(0)) + ' s, flare + ' + (flare - t0) + ' s, delay ' + delay + ' s)', tSealed !== null && tSealed - tArrive >= MARGIN_S, { tArrive, tSealed });
    const ref = read('rad.refuge.home_core', 'dose_rate'), ring = read('rad.mon.s1', 'dose_rate');
    ok('B1: sealed refuge dose is below the ring dose during the event (unsafe shielding intact)', ref && ring && ref.quality === 'good' && ring.quality === 'good' && ref.v.v < ring.v.v, [ref && ref.v, ring && ring.v]);
    // Note: wait until the ring monitor itself reads at or above the 100 uSv/h release criterion, then press RELEASE in the same instant.
    let rr = read('rad.mon.s1', 'dose_rate');
    for (let k = 0; k < 200 && !(rr && rr.v.v >= 100); k++) { adv(30); rr = read('rad.mon.s1', 'dose_rate'); }
    ok('B1: the ring dose reaches the 100 uSv/h criterion during the event while the refuge is sealed', rr && rr.v.v >= 100 && sealed(), [rr && rr.v, sealed()]);
    press('rad.refuge.home_core.release_button');
    adv(60);
    ok('B1: release while the ring dose is at or above 100 uSv/h keeps the refuge sealed (existing criterion)', mode() === 'shelter' && sealed(), [mode(), sealed()]);
  }
  if (walkSec === null || sealedRel === null) return;

  // ---------------------------------------------------------------- B2: arrive while the door is closing
  const C = await world(MUT ? PATCH[MUT] : null);
  {
    const { W, O, adv, sealed, H } = C;
    const pl = plan(C);
    if (!pl.ok) { ok('B2: a grid path exists', false, pl.reason); return; }
    const ev = shiftFlare(C, 30);
    const t0 = O.clock.t;
    const idle = sealedRel - walkSec - 4;
    ok('B2: the idle wait before the late start is positive (closure after the walk time)', idle > 0, { sealedRel, walkSec });
    if (idle > 0) adv(idle);
    W.place(pl.start, 0);
    const w = W.walk(pl.pts, { maxSec: 3000 });
    const tArrive = O.clock.t - t0, c = W.cur();
    const near = Math.abs(W.wrap(c.s - pl.goal.s)) < 2 && Math.abs(c.y - pl.goal.y) < 2;
    ok('B2: entry near closure: the walk starting ' + walkSec + ' s before the door seals still reaches the Haven A stand', w.ok && near, { ok: w.ok, stalls: w.stalls.length, end: c, goal: pl.goal });
    ok('B2: the arrival is within 10 s of the closure', Math.abs(tArrive - sealedRel) < 10, { tArrive, sealedRel });
    const blockers = H.phys.doors.filter((d) => /home.?core.*(portal|shield)|shield/i.test(d.id));
    ok('B2: no player-blocking leaf exists on the shield door (nothing to trap the player outside)', blockers.length === 0, blockers.map((d) => d.id));
    adv(40);
    ok('B2: the door is sealed afterwards (the closure is real, not skipped)', sealed(), sealed());
  }
}

(async () => {
  try { await scenario(); } catch (e) { console.error(e.stack); if (MUT) { const m = require('./lib/mutate.cjs'); m.broken(MUT, e); } process.exit(2); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
  if (MUT) { const m = require('./lib/mutate.cjs'); if (failed) m.killed(MUT, firstFail); m.survived(MUT, ''); }
  process.exit(failed ? 1 : 0);
})();
