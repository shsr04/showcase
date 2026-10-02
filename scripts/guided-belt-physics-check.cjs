#!/usr/bin/env node
'use strict';
// Note: A48/A49 (C-031, G15.3/G15.4/G15.12): the player side of the powered middle-lane belts, no browser. Usage: node scripts/guided-belt-physics-check.cjs [--mutate=<name>]. Exit 0 = all PASS, 1 = any FAIL.
// Note: real geometry, ops plant, 08-physics capsule, 20-structure gate leaves and 62-belt-drive in one Node VM (lib/walkgrid.cjs); the belt speed is fed through H.beltDrive.set at the 4 Hz snapshot rate, like the host will.
// Attention: each --mutate name patches the vm copy of one source and must make this check FAIL (runner entries expect exit 1); an unknown name exits 2.
// Warning: evidence class is simulation + geometric; the 22 m/s gate matrix lives in guided-routes-check.cjs (speed22).
const { boot } = require('./lib/walkgrid.cjs');
const mut = require('./lib/mutate.cjs');

const MUTANTS = {
  'speed-own': ['08-physics.js', 'v3.lenSq(P.relVel) - vUp2 * vUp2', 'v3.lenSq(P.vel) - vUp2 * vUp2'],
  'teleport-keeps-drift': ['08-physics.js', '    v3.set(P.drift, 0, 0, 0);\n    driveLanded = false;', '    driveLanded = false;'],
  'no-ground-test': ['62-belt-drive.js', "if (groundId !== 'ring-deck' || Math.abs(groundRho - R) > 0.02) return false;", ''],
  'carry-before-told': ['08-physics.js', '    v3.copy(tOld, P.pos);\n    P.pos[0] += (P.relVel[0] + P.drift[0]) * DT; P.pos[1] += (P.relVel[1] + P.drift[1]) * DT; P.pos[2] += (P.relVel[2] + P.drift[2]) * DT;', '    P.pos[0] += P.drift[0] * DT; P.pos[1] += P.drift[1] * DT; P.pos[2] += P.drift[2] * DT;\n    v3.copy(tOld, P.pos);\n    P.pos[0] += P.relVel[0] * DT; P.pos[1] += P.relVel[1] * DT; P.pos[2] += P.relVel[2] * DT;'],
  'drift-not-cancelled': ['08-physics.js', 'if (intoD < 0) {\n      v3.addScaled(P.drift, P.drift, t, -intoD * nx);', 'if (false) {\n      v3.addScaled(P.drift, P.drift, t, -intoD * nx);'],
  'no-fold': ['08-physics.js', 'if (dr[0] || dr[1] || dr[2]) { v3.add(P.relVel, P.relVel, dr); v3.set(dr, 0, 0, 0); }', 'if (dr[0] || dr[1] || dr[2]) { v3.set(dr, 0, 0, 0); }'],
  'no-transfer': ['08-physics.js', '      v3.addScaled(P.relVel, P.relVel, up, -d);\n      driveLanded = true;', '      v3.addScaled(P.relVel, P.relVel, up, -d);'],
  'no-ease': ['08-physics.js', '(driveOut.ease > 0 ? driveOut.ease : B.driftEase || 6) * DT', '1e6 * DT'],
  'no-exit-decay': ['08-physics.js', 'cut = (B.exitFriction || 18) * DT', 'cut = 0'],
  'stale-hold': ['62-belt-drive.js', 'if (ts[n] !== -Infinity && age <= STALE)', 'if (ts[n] !== -Infinity)'],
  'reach-literal': ['20-structure.js', 'leadTime: gateLead(),', 'leadTime: 0,'],
  'binary-leaf': ['20-structure.js', 'leaf: () => (gateMem[gi] && gateMem[gi].mem > 0.5 ? 0 : st.amt * (w / 2 - LEAF_TRAVEL_INSET)),', 'leaf: () => (st.amt > 0.9 && !(gateMem[gi] && gateMem[gi].mem > 0.5) ? 1e3 : 0),'],
  'no-hysteresis': ['08-physics.js', 'dr.reach + (dr.leadTime > 0 ? 2 : 0)', 'dr.reach + 0'],
  'no-gate-halt': ['89a-ops-belts.js', 'm.blocked = !!(b && (b.blocked ||', 'm.blocked = !!(false && (b.blocked ||'],
  'halt-on-closed': ['89a-ops-belts.js', "b.mode === 'closed' || (mem && mem.position < 0.98)));", "b.mode === 'closed' || b.position === 0 || (mem && mem.position < 0.98)));"],
  'no-door-blocked': ['08-physics.js', "H.events.emit('door-blocked'", "H.events.emit('door-blocked-off'"],
};
const MUTATE = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
// Note: rm16-M2/F1 mutant contract of lib/mutate.cjs: killed = exit 1 + MUTANT-KILLED line, survived = exit 3, unknown name, stale anchor or crash = exit 2.
if (process.argv.some((a) => a.startsWith('--mutate') && !a.startsWith('--mutate=')) || (MUTATE === '' && process.argv.includes('--mutate='))) mut.broken('(none)', 'use --mutate=<name>');
if (MUTATE && !MUTANTS[MUTATE]) mut.unknown(MUTATE, Object.keys(MUTANTS));

const results = [];
const ck = (id, title, pass, detail) => { results.push({ id, pass: !!pass }); console.log((pass ? 'PASS ' : 'FAIL ') + id + ' ' + title + (pass ? '' : ' :: ' + JSON.stringify(detail))); };
const f2 = (v) => +(+v).toFixed(2);

async function main() {
  const W = await boot(MUTATE ? { patch: [MUTANTS[MUTATE]] } : {});
  const H = W.H, O = W.O, P = H.player, C = H.C, R = C.R_FLOOR, rows = C.BELTS, BS = C.BELT.speed, CIRC = W.CIRC;
  const tg = [0, 0, 0], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vt = () => dot(P.vel, H.geo.tangent(P.pos, tg)), rt = () => dot(P.relVel, H.geo.tangent(P.pos, tg)), dt0 = () => dot(P.drift, H.geo.tangent(P.pos, tg));
  const sOf = () => W.cur().s;
  let fed = -1, beltV = BS, beltA = 0, beltT0 = 0;
  // Note: mirror feed at 4 Hz of physics time (belt(0) = unpowered, belt(null) = the mirror stopped updating); accel mode ramps the speed down for the stop test.
  const feed = () => { if (beltV === null) return; if (H.phys.simT - fed >= 0.25 - 1e-9) { fed = H.phys.simT; const v = Math.max(0, beltV + beltA * (H.phys.simT - beltT0)); for (const r of rows) H.beltDrive.set(r.n, v, beltA && v > 0 ? beltA : 0); } };
  const belt = (v, a = 0) => { beltV = v; beltA = a; beltT0 = H.phys.simT; fed = -1; };
  const step = (dt, fwd) => { feed(); W.frame(dt, fwd); };
  const run = (sec, dt, fwd, each) => { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { step(dt, fwd); if (each) each(i * dt); } };
  const sector = rows.find((r) => r.part === 'sector' && r.half === 0), sector1 = rows.find((r) => r.part === 'sector' && r.half === 1);
  const startOn = (row, off, yaw) => { const y = row.y; W.place({ s: row.dir > 0 ? row.s0 + off : row.s1 - off, y, rho: R }, yaw === undefined ? (row.dir > 0 ? 0 : Math.PI) : yaw); H.input.run = false; H.input.sprint = false; };
  const dsw = (a, b) => W.wrap(a - b);
  console.log('belt units: ' + rows.length + '; sector unit ' + sector.id + ' ' + f2(sector.len) + ' m');

  // ---- A1 standing on a powered belt: eased, own speed 0, carried at the belt speed
  belt(BS); startOn(sector, 150);
  let maxSpeed = 0, minVt = Infinity, early = null, ungrounded = 0;
  const samples = [];
  run(5, 1 / 60, false, (t) => { maxSpeed = Math.max(maxSpeed, P.speed); if (!P.grounded) ungrounded++; if (t < 0.26 && t > 0.24) early = vt(); samples.push([t, sOf()]); });
  const sA = sOf(); run(2, 1 / 60, false, (t) => { maxSpeed = Math.max(maxSpeed, P.speed); }); const adv = dsw(sOf(), sA);
  ck('A1a', 'standing on the belt: ground-frame speed ' + f2(vt()) + ' m/s after the ease, own speed (P.speed) stays 0 (max ' + f2(maxSpeed) + ')', Math.abs(vt() - BS) < 0.05 && maxSpeed < 0.01, { vt: vt(), maxSpeed });
  ck('A1b', 'standing: s advances belt speed x time within 1 percent (' + f2(adv) + ' m in 2 s)', Math.abs(adv - 2 * BS) < 0.16, adv);
  ck('A1c', 'ease: 0.25 s after stepping on the belt the speed is a fraction of the target (' + f2(early) + ' m/s), never a jump', early > 0.3 && early < BS * 0.35, early);
  ck('A1d', 'no fall while carried (grounded every frame)', ungrounded === 0, ungrounded);
  const g0 = P.gApp, gSpin = P.gSpin;
  ck('A1e', 'G15.12 apparent g from the ground-frame velocity (' + g0.toFixed(4) + ' vs spin ' + gSpin.toFixed(4) + ')', Math.abs(g0 - H.phys.apparentG(P.pos, P.vel)) < 1e-9 && Math.abs(g0 - gSpin) > 0.003, { g0, gSpin });

  // ---- A2 totals: walk, run, sprint add to the belt
  for (const [name, set, own, total] of [['walk', () => {}, 2.4, 10.4], ['run', () => { H.input.run = true; }, 7, 15], ['sprint', () => { H.input.sprint = true; }, 14, 22]]) {
    belt(BS); startOn(sector, 120); set();
    let sp = 0; const t0 = [];
    run(2.5, 1 / 60, true, (t) => { if (t > 2.4) t0.push(vt()); });
    run(2, 1 / 60, true, () => { sp = Math.max(sp, Math.abs(P.speed - own)); });
    ck('A2-' + name, name + ' on the belt: ground-frame ' + f2(vt()) + ' m/s (want ' + total + ' +-0.2), own speed ' + f2(P.speed) + ' (want ' + own + '), within 2.5 s: ' + f2(t0[0]), Math.abs(vt() - total) < 0.2 && sp < 0.1 && t0[0] > total - 0.3, { vt: vt(), speed: P.speed, t25: t0[0] });
    H.input.run = false; H.input.sprint = false;
  }

  // ---- A3 other half runs the other way
  belt(BS); startOn(sector1, 150, Math.PI);
  run(4, 1 / 60, false); const sB = sOf(); run(2, 1 / 60, false);
  ck('A3', 'the y>0 half carries toward -s (' + f2(dsw(sOf(), sB)) + ' m in 2 s)', Math.abs(dsw(sOf(), sB) + 2 * BS) < 0.16, dsw(sOf(), sB));

  // ---- A4 unpowered / stale mirror: plain floor
  belt(0); startOn(sector, 150);
  run(1, 1 / 60, false); const sC = sOf(); run(3, 1 / 60, false);
  ck('A4a', 'no belt speed: no drift (' + f2(dsw(sOf(), sC)) + ' m in 3 s)', Math.abs(dsw(sOf(), sC)) < 0.02 && Math.hypot(...P.drift) < 1e-6, dsw(sOf(), sC));
  belt(BS); run(4, 1 / 60, false); belt(null);
  run(4, 1 / 60, false); const sD = sOf(); run(2, 1 / 60, false);
  ck('A4b', 'a mirror that stops updating is plain floor after 1.5 s (' + f2(dsw(sOf(), sD)) + ' m in 2 s, speed ' + f2(vt()) + ')', Math.abs(dsw(sOf(), sD)) < 0.02 && Math.abs(vt()) < 0.05, { ds: dsw(sOf(), sD), vt: vt() });

  // ---- A5 braking belt: the standing player follows it down, no fall
  belt(BS); startOn(sector, 150); run(4, 1 / 60, false);
  belt(BS, -C.BELT.brakeEstop);
  let dev = 0, air = 0; const sE = sOf();
  run(5, 1 / 60, false, (t) => { const b = Math.max(0, BS - C.BELT.brakeEstop * t); dev = Math.max(dev, Math.abs(vt() - b)); if (!P.grounded) air++; });
  ck('A5', 'emergency-stop ramp (' + C.BELT.brakeEstop + ' m/s2): the player tracks the belt within ' + f2(dev) + ' m/s, grounded all frames, at rest after ' + f2(dsw(sOf(), sE)) + ' m', dev < 0.5 && air === 0 && Math.abs(vt()) < 0.05, { dev, air, vt: vt() });

  // ---- A6 belt end: no teleport, fall or stall; exit momentum bounded
  const endRow = rows.find((r) => r.spokeEnd[1] && r.half === 0);
  belt(BS); startOn(endRow, 30); // Note: 30 m before the unit end s1.
  W.place({ s: endRow.s1 - 30, y: endRow.y, rho: R }, 0);
  let jump = 0, last = sOf(), grounded = true, maxV = 0;
  run(9, 1 / 60, false, () => { const q = sOf(); jump = Math.max(jump, Math.abs(dsw(q, last))); last = q; if (!P.grounded) grounded = false; maxV = Math.max(maxV, Math.abs(vt())); });
  const out = dsw(sOf(), endRow.s1);
  const stop = BS * BS / (2 * C.BELT.exitFriction);
  ck('A6', 'standing, carried off the unit end: stops ' + f2(out) + ' m beyond it (bound ' + f2(stop) + ' + 0.3), max step ' + f2(jump) + ' m/frame, grounded, at rest', out > 0.5 && out < stop + 0.3 && jump < BS / 60 + 0.05 && grounded && Math.abs(vt()) < 0.05, { out, jump, grounded, vt: vt() });

  // ---- A7 frame-rate independence
  const rate = [];
  for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
    belt(BS); startOn(sector, 150); run(4, dt, false);
    const s0 = sOf(), t0 = H.phys.simT; run(3, dt, false); rate.push(dsw(sOf(), s0) / (H.phys.simT - t0));
  }
  ck('A7', 'frame-rate independent at 30/60/144 fps: ' + rate.map(f2).join(' / ') + ' m/s', Math.max(...rate) - Math.min(...rate) < 0.02 && Math.abs(rate[1] - BS) < 0.05, rate);

  // ---- A8 jump on the belt keeps the momentum, no double count on landing
  belt(BS); startOn(sector, 150); run(4, 1 / 60, false);
  H.input.jumpQueued = true;
  let airMin = Infinity, airMax = -Infinity, airDrift = 0, peak = 0, dip = Infinity, landed = false;
  run(3, 1 / 60, false, (t) => { if (t < 0.05) return; if (!P.grounded) { airMin = Math.min(airMin, vt()); airMax = Math.max(airMax, vt()); airDrift = Math.max(airDrift, Math.hypot(...P.drift)); } else landed = true; if (landed) { peak = Math.max(peak, vt()); dip = Math.min(dip, vt()); } });
  ck('A8a', 'jump on a belt keeps the ground-frame momentum in the air (' + f2(airMin) + '..' + f2(airMax) + ' m/s), drift folded into the own velocity (' + airDrift.toExponential(1) + ')', airMin > BS - 0.4 && airMax < BS + 0.4 && airDrift < 1e-6 && landed, { airMin, airMax, airDrift, landed });
  ck('A8b', 'landing back on the belt does not double count (peak ' + f2(peak) + ', dip ' + f2(dip) + ' m/s, own ' + f2(rt()) + ', drift ' + f2(dt0()) + ')', peak < BS + 0.6 && dip > BS - 0.4 && Math.abs(vt() - BS) < 0.1 && Math.abs(rt()) < 0.3, { peak, dip, vt: vt(), rt: rt() });

  // ---- A9 teleport zeroes the drift
  H.player.teleport(W.pos(sOf(), 6.5, R), null); // Note: off the lane, same s.
  const pAfter = vt(), sF = sOf();
  run(1, 1 / 60, false);
  ck('A9', 'teleport from a moving belt: drift zero (' + Math.hypot(...P.drift).toExponential(1) + '), no slide off the spot (' + f2(dsw(sOf(), sF)) + ' m in 1 s)', Math.hypot(...P.drift) < 1e-6 && Math.abs(pAfter) < 1e-6 && Math.abs(dsw(sOf(), sF)) < 0.03, { pAfter, ds: dsw(sOf(), sF) });

  // ---- A10 pose round trip on the belt
  belt(BS); startOn(sector, 150); run(4, 1 / 60, false);
  const pose = H.phys.poseState(); H.player.teleport(W.pos(sOf(), 6.5, R), null);
  const err = H.phys.restorePose(pose); let pk = 0;
  run(4, 1 / 60, false, () => { pk = Math.max(pk, vt()); });
  ck('A10', 'save round trip while riding: restored (' + (err || 'ok') + '), peak ' + f2(pk) + ' m/s, settled ' + f2(vt()) + ' m/s', err === '' && pk < BS + 0.4 && Math.abs(vt() - BS) < 0.1, { err, pk, vt: vt() });

  // ---- A11 provider eligibility: flat Ring Deck lane inside a unit only
  const out0 = { v: [0, 0, 0], ease: 0 }, probe = (gid, rho, s, y) => { const p = W.pos(s, y, rho); return H.beltDrive.drive({ pos: p }, gid, rho, out0); };
  const sm = sector.mid;
  belt(BS); startOn(sector, 150); run(1, 1 / 60, false);
  ck('A11', 'drive only on the flat deck lane inside a unit: lane yes; lift floor, raised floor, pit, y beyond 3.0, spoke zone no', probe('ring-deck', R, sm, -1.5) && !probe('level-lift-cars', R + C.LEVEL_RIDE_D, sm, -1.5) && !probe('ring-deck', R - 2.5, sm, -1.5) && !probe('ring-deck', R + 5, sm, -1.5) && !probe('ring-deck', R, sm, -3.05) && !probe('ring-deck', R, 5, -1.5), 'provider');

  // ---- A12 a belt cannot carry the player through a step (synthetic raised block on the lane)
  const sBlock = sector.s0 + 400, rowS = sector;
  const inBlock = (p) => { const s = H.geo.theta(p) * R, y = p[1]; return s > sBlock && s < sBlock + 6 && Math.abs(y + 1.5) < 2; };
  const deck = H.phys.getGround('ring-deck'), blk = { rho: R - 1.2, normal: [0, 0, 0], surface: 'stone' };
  H.phys.addGround('ring-deck', (p) => (inBlock(p) ? null : deck(p))); // Note: the deck is cut out where the block stands, so the block is a step higher than STEP_UP.
  H.phys.addGround('test-block', (p) => (inBlock(p) ? blk : null));
  belt(BS); W.place({ s: sBlock - 40, y: -1.5, rho: R }, 0); let maxS = -Infinity;
  run(8, 1 / 60, false, () => { maxS = Math.max(maxS, sOf()); });
  H.phys.removeGround('test-block'); H.phys.addGround('ring-deck', deck);
  ck('A12', 'a belt does not carry the player into a raised block (furthest ' + f2(maxS - sBlock) + ' m past its edge)', maxS < sBlock + 0.01, maxS - sBlock);

  // ---- A12b the real unit machine drives the player (no override sample): HAND runs the unit up at its acceleration limit, the player follows its speed
  belt(null); const U0 = H.opsBelts.get(sector.id); startOn(sector, 150); run(2, 1 / 60, false);
  U0.m.ref = 'local'; let follow = 0, vmax = 0;
  run(14, 1 / 60, false, (t) => { if (t > 3) follow = Math.max(follow, Math.abs(vt() - U0.m.v)); vmax = Math.max(vmax, U0.m.v); });
  ck('A12b', 'the unit machine (HAND) accelerates to ' + f2(vmax) + ' m/s and the player is carried at its speed (max deviation ' + f2(follow) + ' m/s)', vmax > BS - 0.05 && follow < 0.7, { vmax, follow });
  // ---- A12c halt before a refusing gate: the installed controller stops the unit when the downstream leaf is blocked (AUTO), within the service brake bound
  U0.m.ref = 'remote'; U0.m.runReq = 'run'; U0.m.lastMotion = O.clock.t;
  const origB = O.atmo.boundary; O.atmo.boundary = (id) => (id === sector.gateDown ? { blocked: true, powered: false, mode: 'auto' } : origB.call(O.atmo, id));
  let tStop = null; run(30, 1 / 60, false, (t) => { if (tStop === null && U0.m.v === 0) tStop = t; });
  O.atmo.boundary = origB;
  ck('A12c', 'a blocked downstream gate stops the unit (' + (tStop === null ? 'never' : f2(tStop) + ' s') + '; bound ' + f2(BS / C.BELT.brakeService + 3) + ' s) and the player rests with it', tStop !== null && tStop < BS / C.BELT.brakeService + 3 && Math.abs(vt()) < 0.05, { tStop, v: U0.m.v, vt: vt() });
  // Note: R-9 a healthy closed gate (it opens on presence) is not a refusal: with the real boundary the AUTO unit runs up again and keeps running.
  U0.m.runReq = 'run'; U0.m.latch = false; let vlow = Infinity; run(24, 1 / 60, false, (t) => { U0.m.lastMotion = O.clock.t; if (t > 14) vlow = Math.min(vlow, U0.m.v); });
  ck('A12d', 'a healthy closed gate does not halt the unit (AUTO, lowest speed after start-up ' + f2(vlow) + ' m/s)', vlow > BS - 0.1, vlow);
  U0.m.ref = 'remote'; U0.m.runReq = 'stop';
  // ---- A13..A17 gate coupling: closed door under the drive, leaf-following gap, velocity-aware reach, hysteresis, door-blocked
  const gi = 0, sG = C.GATE_THETA[gi] * R, door = H.phys.doors.find((d) => d.id === 'structure-gate-0-1');
  const origGate = O.world.gate, origPres = O.atmo.presence;
  const fake = (pos, mode) => ({ requested: pos > 0.5 ? 1 : 0, position: pos, sealed: false, membrane: 1, blocked: false, powered: true, mode, doors: [0, 1, 2].map(() => ({ requested: pos > 0.5 ? 1 : 0, position: pos, mode, powered: true })) });
  const hold = (pos, mode = 'auto') => { O.world.gate = (i) => (i === gi ? fake(pos, mode) : origGate.call(O.world, i)); O.atmo.presence = () => {}; };
  const unhold = () => { O.world.gate = origGate; O.atmo.presence = origPres; };
  const blocks = [], onB = (e) => { if (e.id === door.id) blocks.push(e); };
  H.events.on('door-blocked', onB);
  // A13 closed leaves, sprint on the belt (22 m/s)
  hold(0, 'closed'); belt(BS); W.place({ s: sG - 80, y: -1.5, rho: R }, 0); H.input.sprint = true;
  const tail = []; run(10, 1 / 60, true, (t) => { if (t > 6) tail.push([sOf(), Math.hypot(...P.vel)]); });
  H.input.sprint = false;
  const faceS = sG - 0.75, ds = dsw(tail[tail.length - 1][0], faceS), jit = Math.max(...tail.map((q) => q[0])) - Math.min(...tail.map((q) => q[0])), tailV = Math.max(...tail.map((q) => q[1]));
  ck('A13a', 'closed leaves at 22 m/s: stops at the leaf face (' + f2(ds) + ' m from the box face), no jitter (' + jit.toExponential(1) + ' m), ground-frame speed ' + f2(tailV) + ' m/s at rest', Math.abs(ds) < 0.08 && jit < 0.01 && tailV < 0.05, { ds, jit, tailV });
  ck('A13b', 'door-blocked raised once for the contact (' + blocks.length + ') with the cancelled speed (' + f2((blocks[0] || {}).speed || 0) + ' m/s) and a cause line', blocks.length >= 1 && blocks.length <= 2 && (blocks[0].speed || 0) > 10, blocks.map((b) => b.speed));
  const sd = H.structure.gateDoors.find((x) => x.id === door.id);
  ck('A13c', 'the status cause names the refusal (' + (sd && sd.blockedCause) + ')', !!(sd && /closed/.test(sd.blockedCause || '')), sd && sd.blockedCause);
  // A14 leaf-following gap: the collider follows the leaves, not a 0.9 threshold
  const probeGap = (pos, y) => { hold(pos); W.structure.update(0.016); W.place({ s: sG - 3, y, rho: R }, 0); belt(0); H.input.run = false; run(2.5, 1 / 60, true); return dsw(sOf(), sG) > 1; };
  const gaps = [[0.6, 1.5, true], [0.6, -1.5, true], [0.3, 1.5, false], [0.3, 0, true], [1, 3.1, true], [0.15, 1.0, false], [0, 0, false]].map(([a, y, want]) => ({ a, y, want, got: probeGap(a, y) }));
  ck('A14', 'leaf-following collider: partial openings pass where the gap is (' + gaps.map((g) => g.a + '@' + g.y + (g.got ? ' pass' : ' stop')).join(', ') + ')', gaps.every((g) => g.got === g.want), gaps.filter((g) => g.got !== g.want));
  // A15 velocity-aware reach: presence request distance grows with the closing speed
  unhold(); const near = []; const onN = (e) => { if (e.id === door.id) near.push(e.dist); };
  H.events.on('door-near', onN);
  const reachRows = [];
  for (const [name, set, v, from] of [['walk', () => {}, 2.4, 30], ['sprint', () => { H.input.sprint = true; }, 14, 90]]) {
    belt(0); near.length = 0; sd.open = false; W.place({ s: sG - 120, y: -1.5, rho: R }, 0); run(0.2, 1 / 60, false); near.length = 0; // Note: far first, so the next door-near is a fresh request.
    W.place({ s: sG - from, y: -1.5, rho: R }, 0); set(); run(8, 1 / 60, true, () => {}); H.input.sprint = false;
    const d = near[0]; reachRows.push({ name, v, d, want: door.nearRadius + 0.8 * v * door.leadTime });
  }
  ck('A15', 'presence reach = nearRadius + closing speed x lead (' + reachRows.map((r) => r.name + ' ' + f2(r.d) + ' m >= ' + f2(r.want)).join(', ') + '; lead ' + f2(door.leadTime) + ' s, cap ' + door.maxReach + ' m)', reachRows.every((r) => r.d >= r.want) && door.leadTime >= 0.5 && reachRows[1].d <= door.maxReach + 1, reachRows);
  // A16 hysteresis: speed wobble at the reach edge does not flap door-near / door-far
  const edge = []; const onE = (e) => { if (e.id === door.id) edge.push(e); };
  H.events.on('door-near', onE); H.events.on('door-far', onE);
  hold(0); W.place({ s: sG - 90, y: -1.5, rho: R }, 0);
  const dEdge = door.nearRadius + 14 * door.leadTime - 0.5; // Note: where a 14 m/s closing speed just opens the door.
  for (let f = 0; f < 600; f++) { P.pos.splice(0, 3, ...W.pos(sG - dEdge - Math.sin(f * 0.3), -1.5, R)); const v = 14; H.geo.tangent(P.pos, tg); for (let k = 0; k < 3; k++) P.relVel[k] = tg[k] * v; W.frame(1 / 60, false); }
  ck('A16', 'hysteresis: wobbling the distance (+-1 m) across the reach edge raised ' + edge.length + ' door-near/far events (<= 3)', edge.length <= 3, edge.map((e) => e.dist));
  unhold();
  const bad = results.filter((r) => !r.pass).length;
  ck('ERR', 'no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3).map(String));
  console.log('\nfailures: ' + results.filter((r) => !r.pass).length + (MUTATE ? ' (mutant ' + MUTATE + ')' : ''));
  const failedRs = results.filter((r) => !r.pass);
  if (MUTATE) { if (failedRs.length) mut.killed(MUTATE, failedRs[0].name || failedRs[0].id); mut.survived(MUTATE, 'no check failed'); }
  process.exit(failedRs.length ? 1 : 0);
}
main().catch((e) => { console.error(e); if (MUTATE) mut.broken(MUTATE, e); process.exit(3); });
