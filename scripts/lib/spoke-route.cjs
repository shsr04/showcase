'use strict';
// Note: headless ride through the REAL Spoke lift (C-004 Garden and return): approach, door wait, board, press, ride (about 96 s), walk out; normal controls only, no teleport.
// Note: evidence class: Simulation verified + geometric (real 08-physics capsule, real 89-ops-bind lift machine, real 60-elevators cab, tower, kiosk colliders in one Node VM). NOT a browser walk.
// Warning: the ring grid planner is metric only at the deck radius; inside the Garden every step is steered in real metres (walkLocal).
const DT = 1 / 60;

// Note: adds the elevators module to the frame loop (walkgrid only updates modules named like lifts), so landing sensors, doors and cab poses run.
function enableElevators(W) {
  const m = W.H.modules.find((x) => x.name === 'elevators');
  if (m && !W.liftMods.includes(m)) W.liftMods.push(m);
  return !!m;
}

// Note: steers the real capsule in real metres (tangent metres = ring arc * rho / R) to a goal point; returns {ok, sec, stalls}.
function walkLocal(W, goal, o = {}) {
  const P = W.H.player, R = W.R, res = { ok: false, frames: 0, stalls: 0 };
  let last = W.cur();
  for (let f = 0; f < (o.maxSec || 60) * 60; f++) {
    const c = W.cur(), k = c.rho / R, da = W.wrap(goal.s - c.s) * k, dy = goal.y - c.y;
    if (Math.hypot(da, dy) < (o.tol || 0.6)) { res.ok = true; break; }
    P.setLook(Math.atan2(dy, da), 0);
    W.frame(DT, true); res.frames++;
    if (f % 120 === 119) { const q = W.cur(); if (Math.hypot(W.wrap(q.s - last.s) * k, q.y - last.y) < 0.3) { res.stalls++; if (res.stalls >= 2) break; } last = q; }
  }
  res.sec = +(res.frames * DT).toFixed(1); res.end = W.cur();
  return res;
}

// Note: the spoke cab of a spoke key ('A'..'F') as the ops lift machine.
function machine(W, spoke) { const B = W.H.opsBind.lift; return { B, L: B.get('transport.spoke_' + spoke.toLowerCase()) }; }

// Note: ctx = {check, log}; opts = {spoke:'A', dir:'up' (Ring Deck -> Garden) | 'down' (Garden -> Ring Deck), plan(W,a,b,tol), exitTo:{s,y,rho}, garden:{s,y,rho} (anchor for 'up')}.
// Note: the walker must stand within the landing reach (12 m) of the tower (up) or kiosk (down) when this starts; the call is pressed only when the interaction is offered (a car already parked at the landing needs none).
async function rideSpokeLift(ctx, W, opts) {
  const { check, log } = ctx, H = W.H, R = W.R, up = opts.dir === 'up', T = 'Spoke ' + opts.spoke + (up ? ' lift up' : ' lift down');
  const res = { ok: false, T, teleports: 0 };
  check(T + ': elevators module is in the frame loop', enableElevators(W), 'no elevators module');
  const { B, L } = machine(W, opts.spoke);
  const call = H.interact.list.find((d) => d.id === 'elevator-spoke-call'), ride = H.interact.list.find((d) => d.id === 'elevator-spoke-ride');
  check(T + ': spoke lift machine and its call and ride interactions exist', !!L && !!call && !!ride, { L: !!L });
  if (!L || !call || !ride) return res;
  const P = H.player, here = up ? 'deck' : 'garden', far = up ? 'garden' : 'deck';
  let maxStep = 0, maxAir = 0, air = 0, prev = W.cur();
  const frame = () => {
    W.frame(DT, false);
    const c = W.cur(), d = Math.hypot(W.wrap(c.s - prev.s) * (c.rho / R), c.y - prev.y, c.rho - prev.rho); if (d > maxStep) maxStep = d; prev = c;
    if (!P.grounded) { air++; if (air > maxAir) maxAir = air; } else air = 0;
  };
  const until = (pred, sec) => { for (let i = 0; i < sec * 60; i++) { if (pred()) return true; frame(); } return pred(); };
  // ---- 1. call (only when offered) and wait for the car door
  let t = 0; const tick = () => { t++; };
  const offered = call.test(P.pos);
  if (offered) call.activate();
  const t0 = W.O.clock.t; let f0 = 0;
  const doorOpen = () => L.m.door > 0.98 && B.at(L) === here;
  const w0 = (() => { let i = 0; for (; i < 600 * 60 && !doorOpen(); i++) frame(); return i * DT; })();
  res.wait = +w0.toFixed(1); res.called = !!offered;
  log('  ' + T + ': call offered=' + !!offered + ', car door open ' + res.wait + ' s after the approach');
  check(T + ': the car comes (or is parked) and its door opens for the waiting rider', doorOpen(), { at: B.at(L), door: L.m.door });
  if (!doorOpen()) return res;
  // ---- 2. board
  let w1;
  if (up) {
    const to = { s: 0.9, y: 0, rho: R }, r = opts.plan(W, W.cur(), to, 0.4);
    check(T + ': grid path through the tower door into the cab', r.ok, r.ok ? { m: +r.length.toFixed(1) } : r.reason);
    if (!r.ok) return res;
    w1 = W.walk(r.points, { maxSec: 60, tol: 0.4 });
    res.doors = r.doors;
  } else {
    w1 = walkLocal(W, { s: 0.9, y: 0, rho: H.C.GARDEN_RHO0 }, { maxSec: 60, tol: 0.4 });
    res.doors = [];
  }
  res.board = w1.gameSec !== undefined ? w1.gameSec : w1.sec;
  const offer = ride.test(P.pos);
  check(T + ': boarded (no stall) and the ride interaction is offered', !!w1.ok && !!offer, { sec: res.board, offer });
  if (!offer) return res;
  // ---- 3. press and ride
  prev = W.cur();
  ride.activate();
  const rideT0 = W.O.clock.t;
  let att = false;
  const arrived = until(() => { if (P.attached) att = true; return L.m.door > 0.98 && B.at(L) === far && L.target === 'none'; }, 400);
  res.ride = +(W.O.clock.t - rideT0).toFixed(1);
  log('  ' + T + ': press -> doors open at the far landing ' + res.ride + ' s, rider attached to the cab=' + att + ', max step ' + maxStep.toFixed(3) + ' m');
  check(T + ': the cab arrived and its door opened at the far landing', arrived, { at: B.at(L), door: L.m.door });
  check(T + ': ride time is 80 .. 130 s (about 88 s profile)', arrived && res.ride >= 80 && res.ride <= 130, res.ride);
  check(T + ': the rider was carried by the cab (attached) and never teleported (max step < 0.5 m, never airborne 30 frames)', att && maxStep < 0.5 && maxAir < 30, { att, maxStep: +maxStep.toFixed(3), maxAir });
  if (!arrived) return res;
  // ---- 4. exit
  let w2;
  if (up) w2 = walkLocal(W, opts.garden, { maxSec: 90 });
  else {
    const r2 = opts.plan(W, W.cur(), opts.exitTo, 0.6);
    check(T + ': path out of the tower to the Ring Deck lane', r2.ok, r2.ok ? { m: +r2.length.toFixed(0) } : r2.reason);
    if (!r2.ok) return res;
    w2 = W.walk(r2.points, { maxSec: 600 }); res.doors = (res.doors || []).concat(r2.doors);
  }
  res.exit = w2.gameSec !== undefined ? w2.gameSec : w2.sec;
  check(T + ': walked out of the cab to the ' + (up ? 'Garden anchor' : 'Ring Deck lane') + ', no stall', !!w2.ok, { sec: res.exit, end: w2.end });
  check(T + ': no teleport over the whole route', maxStep < 0.5, +maxStep.toFixed(3));
  res.maxStep = maxStep; res.maxAir = maxAir; res.ok = !!w2.ok;
  res.total = +(res.wait + res.board + res.ride + res.exit).toFixed(1);
  return res;
}

module.exports = { rideSpokeLift, walkLocal, enableElevators };
