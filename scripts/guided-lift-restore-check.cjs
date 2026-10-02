#!/usr/bin/env node
'use strict';
// Note: C-033 / RC16-shaders-6: mid-ride save and restore on a SPOKE lift cab and on the CENTRAL lift (the attach-provider rule of 08-physics queryGround/teleport is generic; the level lift A7 table does not cover these cars). Usage: node scripts/guided-lift-restore-check.cjs [--mutate=detach|nopose]. Exit 0 = all PASS, 1 = any FAIL (a mutant must exit 1), 2 = crash/bad usage.
// Note: the real 08-physics capsule, the real 60-elevators cars and the real LIFT_CTL machines run headless (scripts/lib/walkgrid.cjs); simulation evidence, no render, no browser.
// Attention: --mutate=detach drops the lift attachment right after restorePose (rider is left behind); --mutate=nopose skips restorePose. Both must FAIL.
const { boot } = require('./lib/walkgrid.cjs');
const mutate = require('./lib/mutate.cjs');
const MUTATE = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['detach', 'nopose'];
if (MUTATE && !KNOWN.includes(MUTATE)) mutate.unknown(MUTATE, KNOWN);
const DT = 1 / 60;
let failed = 0, firstFailure = '';
// Note: infra = a boot or runtime-error check; under a mutant its failure is a crash (exit 2), never the kill.
const say = (name, ok, detail, infra) => { if (!ok && infra && MUTATE) mutate.broken(MUTATE, name + ' :: ' + JSON.stringify(detail).slice(0, 200)); if (!ok) { failed++; if (!firstFailure) firstFailure = name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)); } console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 300))); };

async function main() {
  const W = await boot({ extra: ['60-elevators.js'] });
  const H = W.H, P = H.player, E = H.elevators, B = H.opsBind.lift;
  say('boot without errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3).map(String), true);
  const frames = (n) => { for (let i = 0; i < n; i++) W.frame(DT, false); };
  const rp = H.phys.restorePose;
  if (MUTATE === 'detach') H.phys.restorePose = (s) => { const w = rp(s); P.attached = null; return w; };
  if (MUTATE === 'nopose') H.phys.restorePose = () => '';
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // Note: both cars: id of the attach platform, the car record (floor point, state), the machine id and the car button that starts the ride from the docked end.
  const cars = [
    { name: 'spoke A', aid: E.cabs[0].id, car: () => E.cabs[0], mid: 0, button: () => 'transport.spoke_a.cab.button_' + (E.cabs[0].at === 'deck' ? 'garden' : 'deck'), at: [8, 30, 60] },
    { name: 'central', aid: 'central-lift', car: () => E.central, mid: 'central', button: () => 'transport.central.cab.button_' + (E.central.at === 0 ? 'b' : 'a'), at: [8, 30, 60] },
  ];
  for (const c of cars) {
    const L = B.get(c.mid), car = c.car();
    const bad = [];
    P.teleport(car.floor.slice(), null);
    frames(60);
    B.press(c.button(), { by: 'player' });
    const snaps = [];
    for (let f = 0, k = 0; f < 60 * 240 && k < c.at.length; f++) {
      W.frame(DT, false);
      if (f / 60 >= c.at[k]) { snaps.push({ t: c.at[k], lsave: B.save(), pose: H.phys.poseState(), state: car.state, att: P.attached }); k++; }
    }
    if (snaps.length !== c.at.length) bad.push('ride reached only ' + snaps.length + ' of ' + c.at.length + ' save points');
    const moving = snaps.filter((s) => s.state === 'riding');
    if (!moving.length) bad.push('car never riding at a save point: states ' + snaps.map((s) => s.state));
    for (const s of moving) if (!s.pose.platform || s.pose.platform.id !== c.aid) bad.push('t=' + s.t + ': saved pose not attached to ' + c.aid + ': ' + JSON.stringify(s.pose.platform));
    // Note: let the ride finish so every restore below starts from a different machine state than the save.
    for (let f = 0; f < 60 * 240 && !(car.state === 'docked' && L.m.v === 0); f++) W.frame(DT, false);
    P.teleport(W.pos(W.CIRC * 0.3, 0, W.R), null); frames(30);
    for (const s of snaps) {
      const tag = c.name + ' t=' + s.t + ': ';
      const mark = bad.length;
      B.load(s.lsave);
      const why = H.phys.restorePose(s.pose);
      if (why) bad.push(tag + 'restorePose: ' + why);
      if (s.state === 'riding' && P.attached !== c.aid) bad.push(tag + 'not attached after restore (attached=' + P.attached + ')');
      frames(120);
      const d = dist(P.pos, car.floor);
      if (s.state === 'riding' && (!P.grounded || d > 1.5)) bad.push(tag + '2 s after restore: grounded=' + P.grounded + ' attached=' + P.attached + ' distance to the car floor ' + d.toFixed(2) + ' m');
      let docked = false;
      for (let f = 0; f < 60 * 240 && !docked; f++) { W.frame(DT, false); if (car.state === 'docked' && L.m.v === 0) docked = true; }
      frames(60);
      const d2 = dist(P.pos, car.floor);
      if (!docked || !P.grounded || d2 > 1.5) bad.push(tag + 'ride after restore did not finish on the car floor: docked=' + docked + ' grounded=' + P.grounded + ' distance ' + d2.toFixed(2) + ' m');
      if (bad.length > mark + 4) break;
      P.teleport(W.pos(W.CIRC * 0.3, 0, W.R), null); frames(30);
    }
    say(c.name + ': mid-ride save at ' + c.at.join('/') + ' s, restore: attached, on the floor, ride finishes', !bad.length, bad);
  }
  H.phys.restorePose = rp;
  say('no runtime errors', H.errors.length === W.errorsBefore, H.errors.slice(W.errorsBefore, W.errorsBefore + 3).map(String), true);
  console.log(failed ? 'FAILED ' + failed : 'ALL PASS');
  if (MUTATE) { if (failed) mutate.killed(MUTATE, firstFailure); mutate.survived(MUTATE, 'all checks passed'); }
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error('lift restore check crashed: ' + (e && e.stack || e)); if (MUTATE) mutate.broken(MUTATE, e); process.exit(2); });
