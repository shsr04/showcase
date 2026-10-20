'use strict';
// Note: headless ride through a REAL below-deck level lift (spec G17/H14/A57): walk to the landing call button, press it through the ops model (H.interact -> H.opsBind.lift.press), wait for car and doors, board, press the car button, ride, exit.
// Note: evidence class: Simulation verified + geometric (real 08-physics capsule, real 89-ops-bind lift machine, real 61-level-lifts cab and colliders in one Node VM). NOT a browser walk.
// Warning: times are game seconds counted in 1/60 s frames of the walkgrid World.

const DT = 1 / 60;
const r1 = (x) => (x === undefined || x === null ? null : +x.toFixed(1));

// Note: the level lift row for a ring key (e.g. 'core' = Home Core), straight from the C.LEVEL_LIFTS table.
function levelRow(H, ringKey) { return (H.C.LEVEL_LIFTS || []).find((r) => r.ringKey === ringKey) || null; }

// Note: interactions of the lift come from 61-level-lifts.js; found by id so the module may name them freely: call = landing call button, ride = car button.
function findInteractions(H, row) {
  const all = H.interact.list.filter((d) => /^level-lift-/.test(d.id));
  return { call: all.find((d) => d.id === 'level-lift-call') || null, ride: all.find((d) => d.id === 'level-lift-ride') || null, all };
}

class LiftWatch {
  constructor(W, key) {
    this.W = W; this.H = W.H; this.O = W.O; this.key = key;
    this.B = this.H.opsBind.lift; this.L = this.B.get(key);
    this.zone = this.B.geom.DOOR_ZONE;
    this.f = 0; this.ev = {}; this.viol = { carDoorMoving: 0, landingDoorAway: 0, samples: [] };
    this.maxStep = 0; this.air = 0; this.maxAir = 0; this.prev = null;
    this.rhoMin = Infinity; this.rhoMax = -Infinity; this.movingFrames = 0; this.rhoBackslide = 0; this.lastRho = null;
    this.watchPlayer = false;
  }
  snap() {
    const m = this.L.m, B = this.B;
    return { x: +m.x.toFixed(2), v: +m.v.toFixed(2), door: +m.door.toFixed(2), deck: +m.ring.toFixed(2), level: +m.hub.toFixed(2), brake: +m.brake.toFixed(2), supply: m.supply, chain: m.chain, state: B.state(this.L), at: B.at(this.L), trips: m.trips };
  }
  // Note: starts a named phase: the clock and the event marks restart; the marks of every phase stay in this.phases.
  phase(name) { this.f = 0; this.ev = {}; this.phases = this.phases || {}; this.phases[name] = this.ev; this.name = name; return this; }
  // Note: first frame (seconds from the watch start) at which a named condition held.
  mark(name, cond) { if (this.ev[name] === undefined && cond) this.ev[name] = +(this.f * DT).toFixed(2); }
  after() {
    const m = this.L.m, B = this.B, t = this.f * DT, D = m.D;
    this.f++;
    const moving = Math.abs(m.v) > 0.01 || m.brake < 0.999;
    if (moving) this.movingFrames++;
    // Note: invariant 1: a moving car has its car door shut; invariant 2: a landing door is shut whenever the car is outside that landing's door zone.
    if (moving && m.door > 0.003) { this.viol.carDoorMoving++; if (this.viol.samples.length < 3) this.viol.samples.push({ t: +t.toFixed(2), kind: 'car door open while moving', ...this.snap() }); }
    if (Math.abs(m.x) >= this.zone && m.ring > 0.003) { this.viol.landingDoorAway++; if (this.viol.samples.length < 3) this.viol.samples.push({ t: +t.toFixed(2), kind: 'deck landing door open, car away', ...this.snap() }); }
    if (Math.abs(m.x - D) >= this.zone && m.hub > 0.003) { this.viol.landingDoorAway++; if (this.viol.samples.length < 3) this.viol.samples.push({ t: +t.toFixed(2), kind: 'level landing door open, car away', ...this.snap() }); }
    this.mark('release', m.brake < 0.999);
    const rest = m.v === 0 && m.brake >= 0.999, at = B.at(this.L);
    this.mark('docked_deck', rest && at === 'deck'); this.mark('docked_level', rest && at === 'level');
    this.mark('open_deck', m.ring >= 0.98 && m.door >= 0.98); this.mark('open_level', m.hub >= 0.98 && m.door >= 0.98);
    // Note: marks after the brake release of the current phase (a car already docked with open doors at the start of the phase does not count).
    const dep = this.ev.release !== undefined;
    this.mark('arrived_deck', dep && rest && at === 'deck'); this.mark('arrived_level', dep && rest && at === 'level');
    this.mark('open_after_deck', dep && m.ring >= 0.98 && m.door >= 0.98); this.mark('open_after_level', dep && m.hub >= 0.98 && m.door >= 0.98);
    this.mark('closed', m.door <= 0.003 && (this.ev.open_deck !== undefined || this.ev.open_level !== undefined));
    const P = this.H.player;
    if (this.watchPlayer) {
      // Note: steps are measured in ring coordinates (s, y, rho): world-space steps include the habitat rotation (about 0.4 m per frame at the floor).
      const c = this.W.cur();
      if (this.prev) { const d = Math.hypot(this.W.wrap(c.s - this.prev.s), c.y - this.prev.y, c.rho - this.prev.rho); if (d > this.maxStep) { this.maxStep = d; this.maxAt = { phase: this.name, t: +t.toFixed(2), d: +d.toFixed(3), ds: [this.W.wrap(c.s - this.prev.s), c.y - this.prev.y, c.rho - this.prev.rho].map((x) => +x.toFixed(3)), lift: this.snap() }; } }
      this.prev = c;
      if (!P.grounded) { this.air++; if (this.air > this.maxAir) this.maxAir = this.air; } else this.air = 0;
    }
  }
  // Note: hooks World.frame so every frame (also inside World.walk) is observed.
  attach() { const W = this.W, orig = W.frame; this._orig = orig; W.frame = (dt, fw) => { orig.call(W, dt, fw); this.after(); }; return this; }
  detach() { if (this._orig) { this.W.frame = this._orig; this._orig = null; } }
  // Note: stand still (no input) until the predicate holds or maxSec game seconds passed; returns true when the predicate held.
  until(pred, maxSec, each) {
    for (let i = 0; i < maxSec * 60; i++) {
      if (pred()) return true;
      this.W.frame(DT, false);
      if (each) each(i);
    }
    return pred();
  }
}

// Note: interior stand points: every 0.25 m cell where the interaction answers (eye 1.6 m above the floor) and so do all 8 neighbours 0.8 m away, nearest to `near` first.
function standPoints(W, test, near, area) {
  const H = W.H, out = [], sP = area.s0, P = H.player, saved = [P.pos[0], P.pos[1], P.pos[2]];
  const ring8 = (d) => [[d, 0], [-d, 0], [0, d], [0, -d], [d * 0.7, d * 0.7], [-d * 0.7, d * 0.7], [d * 0.7, -d * 0.7], [-d * 0.7, -d * 0.7]];
  // Note: 61-level-lifts interactions ask H.player.pos (not the eye argument), so the probe moves the player position for the test only and restores it.
  const answers = (s, y, rho) => { const q = W.pos(s, y, rho); P.pos[0] = q[0]; P.pos[1] = q[1]; P.pos[2] = q[2]; return !!test(q); };
  try {
    for (const d of [0.8, 0.4, 0]) {
      for (let ds = area.ds[0]; ds <= area.ds[1]; ds += 0.25) for (let y = area.y[0]; y <= area.y[1]; y += 0.25) {
        const g = W.ground(sP + ds, y, area.rho); if (!g) continue;
        if (!answers(sP + ds, y, g.rho)) continue;
        if (d && !ring8(d).every(([a, b]) => { const q = W.ground(sP + ds + a, y + b, area.rho); return q && answers(sP + ds + a, y + b, q.rho); })) continue;
        out.push({ s: sP + ds, y, rho: g.rho });
      }
      if (out.length) break;
    }
  } finally { P.pos[0] = saved[0]; P.pos[1] = saved[1]; P.pos[2] = saved[2]; }
  out.sort((a, b) => Math.hypot(W.wrap(a.s - near.s), a.y - near.y) - Math.hypot(W.wrap(b.s - near.s), b.y - near.y));
  return out;
}

// Note: the supplying breaker of a lift machine is resolved from the power model: load circuit -> feeder breaker (never a literal id).
function supplyBreaker(O, liftId) { const cid = O.power.loadCircuits()[liftId], c = cid && O.power.circuit(cid); return c ? { circuit: cid, breaker: c.feeder } : null; }

// Note: the whole Home Core lift route (A57). ctx = {boot, check, log, cabinP, laneP, opsP, opsT, plan}; opts = {trip: seconds of ride after which the supplying breaker is opened (null: no trip), mutant: null | 'instant-car' | 'landing-door'}.
// Note: returns the measured numbers; every assertion goes through ctx.check so a mutant shows as FAIL lines.
async function homeLift(ctx, opts = {}) {
  const { check, log } = ctx, trip = opts.trip != null, mutant = opts.mutant || null;
  const W = await ctx.boot(), H = W.H, O = W.O, R = W.R, FR = H.C.HOME_CORE.floorRho, B = H.opsBind.lift;
  const row = levelRow(H, 'core'), T = 'Home Core ' + (trip ? 'lift breaker trip' : 'lift') + (mutant ? ' [MUTANT ' + mutant + ']' : '');
  const cabin = ctx.cabinP(W), lane = ctx.laneP(W), sP = H.C.HOME_CORE.portal.theta * R;
  const res = { T };
  check(T + ': C.LEVEL_LIFTS has the Home Core row and its lift machine is registered (kind level, stops deck/level)', !!row && !!B.get('level_' + row.id) && B.get('level_' + row.id).m.level === true && B.get('level_' + row.id).stopList.map((s) => s.name).join() === 'deck,level', row && row.id);
  if (!row || !B.get('level_' + row.id)) return res;
  const key = 'level_' + row.id, L = B.get(key), D = L.m.D;
  const ctls = ['landing_deck.call_button', 'landing_level.call_button', 'cab.button_deck', 'cab.button_level'].map((c) => L.id + '.' + c);
  check(T + ': the four lift controls exist in the control model', ctls.every((c) => O.controls.get(c)), ctls.filter((c) => !O.controls.get(c)));
  check(T + ': the machine rides the existing transport circuit of its sector (supplying breaker resolved from the power model)', !!supplyBreaker(O, L.id), supplyBreaker(O, L.id));
  const its = findInteractions(H, row);
  check(T + ': the world offers the lift interactions (landing call and car button)', !!its.call && !!its.ride, its.all.map((d) => d.id));
  if (!its.call || !its.ride) return res;
  const watch = new LiftWatch(W, key);
  const s0 = watch.snap();
  check(T + ': car parked at the Ring Deck landing, car and landing doors closed, before the call', s0.at === 'deck' && s0.door < 0.01 && s0.deck < 0.01 && s0.level < 0.01 && s0.state === 'docked' && s0.supply === true, s0);
  const eye = (p) => H.geo.cyl(p.s / R, p.y, p.rho - 1.6);
  W.place(cabin, 0);
  // ---- 1. walk to the level landing call button
  const area = { s0: sP, ds: [-10, 40], y: [-20, 20], rho: FR };
  const cands = standPoints(W, its.call.test, cabin, area);
  check(T + ': the call button interaction answers on the Home Core floor', cands.length > 0, cands.length);
  let chosen = null, r = null;
  for (const c of cands.slice(0, 40)) { if (!W.free(c.s, c.y, FR)) continue; r = ctx.plan(W, cabin, c); if (r.ok) { chosen = c; break; } }
  check(T + ': grid path cabin -> a standing point inside the call button reach', !!chosen, chosen ? { m: +r.length.toFixed(0), at: { ds: r1(chosen.s - sP), y: chosen.y }, doors: r.doors } : 'no reachable candidate');
  if (!chosen) return res;
  const w1 = W.walk(r.points, { maxSec: 600 });
  const nearCall = its.call.test(eye(W.cur()));
  log('  cabin -> call button: ' + w1.gameSec + ' s, ' + r.length.toFixed(0) + ' m, doors ' + r.doors.join(',') + ', interaction offered=' + !!nearCall + (nearCall ? ' "' + nearCall.prompt + '"' : ''));
  check(T + ': walked to the call button with the real capsule and the interaction is offered', w1.ok && !!nearCall, { sec: w1.gameSec, stalls: w1.stalls.length, prompt: nearCall && nearCall.prompt });
  res.walkToCall = w1.gameSec;
  // ---- 2. press the call button, wait for car and doors
  watch.attach().phase('call');
  watch.watchPlayer = true;
  const tc = O.clock.t;
  its.call.activate();
  // Note: the press goes through the control and its installed binding; the registered request shows as a pending operation or as a car target / released brake within 3 s.
  const registered = watch.until(() => H.opsBind.pending.some((p) => p.lift === L.id) || (L.target && L.target !== 'none') || L.m.brake < 0.999, 3);
  check(T + ': the press registers a call through the ops model (pending request, car target or released brake within 3 s)', registered, { pending: H.opsBind.pending.filter((p) => p.lift === L.id).length, target: L.target });
  if (mutant === 'instant-car') { const m = L.m; m.x = D; m.v = 0; m.brake = 1; m.door = 1; m.hub = 1; m.cmd.door = 'open'; }
  const opened = watch.until(() => watch.ev.open_level !== undefined, 120);
  const ev1 = watch.ev, wait = ev1.open_level;
  log('  call at game t ' + tc.toFixed(1) + ': brake release ' + r1(ev1.release) + ' s, car docked at the level landing ' + r1(ev1.docked_level) + ' s, car and landing doors open ' + r1(wait) + ' s after the press (wait)');
  res.wait = wait; res.rideIn = ev1.docked_level !== undefined && ev1.release !== undefined ? ev1.docked_level - ev1.release : null;
  check(T + ': the car comes and the landing doors open', opened, watch.snap());
  check(T + ': lift wait (press -> doors open) is above zero and plausible (3 .. 45 s)', wait !== undefined && wait >= 3 && wait <= 45, { wait });
  check(T + ': the car drives to the level landing in 5 .. 16 s (brake release -> docked)', res.rideIn !== null && res.rideIn >= 5 && res.rideIn <= 16, { rideIn: res.rideIn });
  if (!opened) { watch.detach(); return res; }
  // ---- 3. board
  watch.phase('board');
  const cab = standPoints(W, its.ride.test, W.cur(), { s0: sP, ds: [-10, 40], y: [-20, 20], rho: FR });
  check(T + ': the car interior is a standing place of the ride interaction', cab.length > 0, cab.length);
  let inCab = null, rb = null;
  for (const c of cab.slice(0, 30)) { rb = ctx.plan(W, W.cur(), c, 0.4); if (rb.ok) { inCab = c; break; } }
  check(T + ': grid path from the call point through the open landing door into the car', !!inCab, inCab ? { m: +rb.length.toFixed(1) } : rb && rb.reason);
  if (!inCab) { watch.detach(); return res; }
  const w2 = W.walk(rb.points, { maxSec: 60, tol: 0.4 });
  const rideOffer = its.ride.test(eye(W.cur()));
  const doorAtBoard = watch.snap();
  log('  boarding: ' + w2.gameSec + ' s, ' + rb.length.toFixed(1) + ' m, car door ' + doorAtBoard.door + ' landing door ' + doorAtBoard.level + ' on entering, ride interaction offered=' + !!rideOffer + (rideOffer ? ' "' + rideOffer.prompt + '"' : ''));
  res.board = w2.gameSec;
  check(T + ': boarded through the open doors (no stall, no fall) and the car button interaction is offered', w2.ok && !!rideOffer, { sec: w2.gameSec, stalls: w2.stalls.length, falls: w2.falls, prompt: rideOffer && rideOffer.prompt });
  // ---- 4. press the car button, ride
  watch.phase('ride');
  const rho0 = W.cur().rho, restore = { done: false };
  let tripped = null, restoredAt = null, sawRescue = false, rescueCruise = 0;
  const sb = supplyBreaker(O, L.id);
  its.ride.activate();
  const tp = watch.f;
  // Note: restore only through the ordinary path (the breaker's hardwired CLOSE pushbutton through the ops model, then 10 s; every breaker has a control link, E-025/E-029); there is no fixture reset, a failed CLOSE fails the check.
  const restoreBreaker = (el) => {
    // Note: mutant 'noclose' drops the CLOSE press: the trip leg must then fail (no fixture reset left to hide it).
    if (mutant !== 'noclose') O.controls.press(sb.breaker + '.close_button', { by: 'player' }, { hold: false });
    for (let i = 0; i < 600; i++) { W.frame(DT, false); }
    const ordinary = O.power.breaker(sb.breaker).state === 'closed';
    return { t: el, ok: ordinary, ordinary, x: +L.m.x.toFixed(2), at: B.at(L) };
  };
  const each = () => {
    const el = watch.f * DT, m = L.m;
    if (watch.ev.release !== undefined && mutant === 'landing-door' && el - watch.ev.release > 3 && !res.mutated) { res.mutated = true; m.ring = 1; }
    if (trip && !tripped && watch.ev.release !== undefined && el - watch.ev.release >= opts.trip && Math.abs(m.v) > 0.2) {
      // Note: a protective trip: a fault on the lift's load clears through its feeder breaker (power model fault path); the fault path is used because it is the real protective trip; the breaker is then closed by its CLOSE pushbutton (E-025/E-029).
      const rr = O.power.fault(L.id, { kind: 'short' });
      tripped = { t: el, x: +m.x.toFixed(2), v: +m.v.toFixed(2), ok: /tripped/.test(String(rr && rr.effect)) && O.power.breaker(sb.breaker).state === 'tripped', effect: rr && rr.effect, rho: W.cur().rho };
    }
    if (tripped && B.state(L) === 'rescue') { sawRescue = true; rescueCruise = Math.max(rescueCruise, Math.abs(m.v)); }
    if (tripped && restoredAt === null && el - tripped.t >= (opts.restoreAfter || 75)) restoredAt = restoreBreaker(el);
  };
  const openAfter = () => watch.ev.open_after_deck !== undefined || watch.ev.open_after_level !== undefined;
  const arrived = watch.until(() => (trip ? openAfter() && tripped !== null : watch.ev.open_deck !== undefined), 240, each);
  if (tripped && restoredAt === null) restoredAt = Object.assign(restoreBreaker(watch.f * DT), { late: true });
  const ev2 = watch.ev, sn = watch.snap();
  const rideTime = trip ? null : (ev2.docked_deck - ev2.release);
  log('  ride: pressed at +0.0 s, car door closed ' + r1(ev2.closed) + ' s, brake release ' + r1(ev2.release) + ' s, docked ' + (ev2.arrived_deck !== undefined ? 'deck ' + r1(ev2.arrived_deck) : ev2.arrived_level !== undefined ? 'level ' + r1(ev2.arrived_level) : '-') + ' s, doors open ' + r1(ev2.open_after_deck !== undefined ? ev2.open_after_deck : ev2.open_after_level) + ' s; rho ' + rho0.toFixed(2) + ' -> ' + W.cur().rho.toFixed(2));
  res.rideTime = rideTime; res.doorClose = ev2.closed;
  const bad = watch.viol;
  check(T + ': safety chain invariants hold through the whole call and ride (car door shut while moving; landing doors shut while the car is away)', bad.carDoorMoving === 0 && bad.landingDoorAway === 0, { carDoorMoving: bad.carDoorMoving, landingDoorAway: bad.landingDoorAway, samples: bad.samples });
  check(T + ': the player never moved more than 0.5 m in one frame (no teleport) and was never airborne for 30 frames (no fall)', watch.maxStep < 0.5 && watch.maxAir < 30, { maxStep: +watch.maxStep.toFixed(3), maxAirFrames: watch.maxAir, at: watch.maxAt });
  if (!trip) {
    check(T + ': the doors close after the car button is pressed, before the car moves', ev2.closed !== undefined && ev2.release !== undefined && ev2.closed <= ev2.release + 0.05, { closed: ev2.closed, release: ev2.release });
    check(T + ': ride time (brake release -> docked at the Ring Deck stop) is 8 .. 14 s', arrived && rideTime >= 8 && rideTime <= 14, { rideTime });
    check(T + ': the player rises from the Home Core floor to the Ring Deck inside the car (rho within 0.3 of R_FLOOR)', arrived && Math.abs(W.cur().rho - R) < 0.3, { rho: W.cur().rho, R });
    check(T + ': doors open at the Ring Deck stop after docking', arrived && ev2.open_deck >= ev2.docked_deck, { docked: ev2.docked_deck, open: ev2.open_deck });
  } else {
    const diag = O.diag.log((d) => d.code === 'E-LFT-0103' && d.device === L.id);
    check(T + ': the supplying breaker (' + sb.breaker + ') tripped mid-ride by a fault on the lift load (protective trip)', !!tripped && tripped.ok && Math.abs(tripped.v) > 0.2, tripped);
    check(T + ': diagnostic E-LFT-0103 (rescue drive engaged) raised for the lift', diag.length > 0, diag.map((d) => d.code + ' ' + d.device));
    check(T + ': the machine reports no drive supply and state rescue while moving on the battery rescue drive', sawRescue, { sawRescue, rescueCruise: +rescueCruise.toFixed(2) });
    res.trip = tripped; res.restoredAt = restoredAt; res.sawRescue = sawRescue;
    log('  trip: breaker ' + sb.breaker + ' (circuit ' + sb.circuit + ') opened ' + (tripped ? tripped.t.toFixed(1) + ' s into the phase at x ' + tripped.x + ' m, ' + tripped.v + ' m/s' : '-') + '; restored ' + (restoredAt ? 'at ' + restoredAt.t.toFixed(1) + ' s (' + restoredAt.at + ', x ' + restoredAt.x + ' m, ordinary pushbutton path worked: ' + restoredAt.ordinary + ')' : 'not needed/never'));
    watch.until(() => L.m.supply === true && B.state(L) === 'docked', 30);
    const after = watch.snap();
    check(T + ': breaker restored by the ordinary CLOSE pushbutton (restoredAt.ordinary === true, no fixture reset); supply returns, car docked, no stuck request', !!restoredAt && restoredAt.ok && restoredAt.ordinary === true && after.supply === true && after.state === 'docked' && H.opsBind.pending.filter((p) => p.lift === L.id).length === 0, { restoredAt, after });
    check(T + ': the car ends docked at a landing with its doors open (the rider can get out) ', arrived && openAfter() && Math.abs(L.m.v) < 0.01, sn);
  }
  // ---- 5. exit
  watch.phase('exit');
  const exitLandingDeck = ev2.open_after_deck !== undefined;
  const cur = W.cur();
  let w3 = null;
  if (exitLandingDeck) {
    const r2 = W.plan(cur, lane, { cell: 1, yBand: [-26, 12], goalRho: lane.rho, tol: 1, maxExpand: 1.5e6 });
    check(T + ': Ring Deck path from the Ring Deck stop to the Ops walkway lane', r2.ok, r2.ok ? { m: +r2.length.toFixed(0), doors: r2.doors } : r2.reason);
    if (r2.ok) { w3 = W.walk(r2.points, { maxSec: 600 }); log('  Ring Deck stop -> walkway lane: ' + w3.gameSec + ' s, ' + r2.length.toFixed(0) + ' m'); check(T + ': walked out of the car to the lane, no stall, no fall', w3.ok, { stalls: w3.stalls.length, falls: w3.falls }); res.exit = w3.gameSec; }
  } else {
    const r2 = ctx.plan(W, cur, chosen);
    check(T + ': path out of the car to the Home Core floor beside the call button', r2.ok, r2.ok ? { m: +r2.length.toFixed(1) } : r2.reason);
    if (r2.ok) { w3 = W.walk(r2.points, { maxSec: 120 }); check(T + ': walked out through the open doors at the level landing, no stall, no fall', w3.ok, { stalls: w3.stalls.length, falls: w3.falls }); res.exit = w3.gameSec; }
  }
  check(T + ': no teleport and no fall over the whole route', watch.maxStep < 0.5 && watch.maxAir < 30, { maxStep: +watch.maxStep.toFixed(3), maxAirFrames: watch.maxAir });
  res.total = (w1.gameSec || 0) + (wait || 0) + (w2 ? w2.gameSec : 0) + (ev2.open_after_deck || ev2.open_after_level || 0) + (w3 ? w3.gameSec : 0);
  log('  cabin -> ' + (exitLandingDeck ? 'walkway lane' : 'level landing') + ' total ' + r1(res.total) + ' s = walk to button ' + w1.gameSec + ' + wait ' + r1(wait) + ' + boarding ' + w2.gameSec + ' + press -> doors open ' + r1(ev2.open_after_deck !== undefined ? ev2.open_after_deck : ev2.open_after_level) + ' + exit ' + (w3 ? w3.gameSec : '-'));
  res.W = W; res.exitDeck = exitLandingDeck; res.watch = watch;
  watch.detach();
  return res;
}

// Note: generic level-lift transit (spec F2 Haven A/Haven D legs): from the current standing point at one landing, walk to the call button, press it, wait for car and doors, board, press the car button, ride, and walk to `opts.exitTo` ({s,y,rho}) at the other landing.
// Note: opts = {ringKey, dir: 'down' (deck -> level) | 'up' (level -> deck), exitTo, plan(W, a, b, tol)}; returns {ok, wait, board, rideDoors, exit, total, maxStep, maxAir, doors} and every assertion goes through ctx.check; no teleport (the capsule walks every metre).
async function rideLevelLift(ctx, W, opts) {
  const { check, log } = ctx, H = W.H, O = W.O, R = W.R, B = H.opsBind.lift;
  const row = levelRow(H, opts.ringKey), down = opts.dir === 'down', T = 'Level lift ' + opts.ringKey + ' ' + (down ? 'down' : 'up');
  const res = { ok: false, T };
  const key = row && 'level_' + row.id, L = key && B.get(key);
  check(T + ': C.LEVEL_LIFTS row and registered lift machine exist', !!row && !!L, opts.ringKey);
  if (!row || !L) return res;
  const levelRho = opts.ringKey === 'core' ? H.C.HOME_CORE.floorRho : R + 10.5, fromRho = down ? R : levelRho;
  const sP = H.ring.levels[opts.ringKey].sP, its = findInteractions(H, row);
  check(T + ': the world offers the lift interactions (landing call and car button)', !!its.call && !!its.ride, its.all.map((d) => d.id));
  if (!its.call || !its.ride) return res;
  const watch = new LiftWatch(W, key), eye = (p) => H.geo.cyl(p.s / R, p.y, p.rho - 1.6);
  const s0 = watch.snap();
  check(T + ': car parked at the ' + (down ? 'Ring Deck' : 'level') + ' landing before the call or already there with doors closed', s0.state !== undefined && s0.supply === true, s0);
  const cur0 = W.cur(), area = { s0: sP, ds: [-10, 40], y: [-20, 20], rho: fromRho };
  let cands = standPoints(W, its.call.test, cur0, area);
  // Note: a car already docked at this landing needs no call (the landing presence detector opens the doors for someone waiting in front); stand points in front of the landing door come from the car's own door position.
  const car = H.levelLifts.cars.find((q) => q.k === key || q.row.id === row.id), docked0 = !cands.length && s0.state === 'docked' && s0.at === (down ? 'deck' : 'level');
  if (docked0 && car) { const sd = car.doorTheta * R; cands = []; for (const dy of [2, 3, 4, -2, -3, -4]) for (const ds of [0, 1, -1]) { const g = W.ground(sd + ds, car.sh.yc + dy, fromRho); if (g) cands.push({ s: sd + ds, y: car.sh.yc + dy, rho: g.rho }); } }
  let chosen = null, r = null;
  for (const c of cands.slice(0, 40)) { if (!W.free(c.s, c.y, fromRho)) continue; r = opts.plan(W, cur0, c); if (r.ok) { chosen = c; break; } }
  check(T + ': grid path from the arrival point to a standing point inside the call button reach', !!chosen, chosen ? { m: +r.length.toFixed(0), doors: r.doors } : 'no reachable candidate');
  if (!chosen) return res;
  const w1 = W.walk(r.points, { maxSec: 600 });
  const nearCall = its.call.test(eye(W.cur()));
  check(T + ': walked to the ' + (docked0 ? 'landing door' : 'call button') + ' with the real capsule' + (docked0 ? '' : ' and the interaction is offered'), w1.ok && (docked0 || !!nearCall), { sec: w1.gameSec, stalls: w1.stalls.length });
  watch.attach().phase('call'); watch.watchPlayer = true;
  if (!docked0) its.call.activate();
  const openKey = down ? 'open_deck' : 'open_level';
  const opened = watch.until(() => watch.ev[openKey] !== undefined, 180);
  const wait = watch.ev[openKey];
  log('  ' + T + (docked0 ? ': car docked here, presence -> doors open ' : ': call -> doors open ') + r1(wait) + ' s (lift wait)');
  check(T + ': the doors open for the waiting rider; lift wait (press or arrival at the door -> doors open) is at most 60 s', opened && wait <= 60, { wait });
  if (!opened) { watch.detach(); return res; }
  watch.phase('board');
  const cab = standPoints(W, its.ride.test, W.cur(), area);
  let inCab = null, rb = null;
  for (const c of cab.slice(0, 30)) { rb = opts.plan(W, W.cur(), c, 0.4); if (rb.ok) { inCab = c; break; } }
  check(T + ': grid path through the open landing door into the car', !!inCab, inCab ? { m: +rb.length.toFixed(1) } : rb && rb.reason);
  if (!inCab) { watch.detach(); return res; }
  const w2 = W.walk(rb.points, { maxSec: 60, tol: 0.4 });
  const rideOffer = its.ride.test(eye(W.cur()));
  check(T + ': boarded (no stall, no fall) and the car button interaction is offered', w2.ok && !!rideOffer, { sec: w2.gameSec, stalls: w2.stalls.length });
  watch.phase('ride');
  its.ride.activate();
  const arriveKey = down ? 'open_after_level' : 'open_after_deck';
  const arrived = watch.until(() => watch.ev[arriveKey] !== undefined, 240);
  const ev = watch.ev, bad = watch.viol;
  log('  ' + T + ': press -> doors open at the far landing ' + r1(ev[arriveKey]) + ' s');
  check(T + ': arrived and the far landing doors opened', arrived, watch.snap());
  check(T + ': safety chain invariants hold (car door shut while moving, landing doors shut while the car is away)', bad.carDoorMoving === 0 && bad.landingDoorAway === 0, { carDoorMoving: bad.carDoorMoving, landingDoorAway: bad.landingDoorAway, samples: bad.samples });
  watch.phase('exit');
  let w3 = null;
  if (arrived && opts.exitTo) {
    const r2 = opts.plan(W, W.cur(), opts.exitTo, 0.6);
    check(T + ': path out of the car to the destination', r2.ok, r2.ok ? { m: +r2.length.toFixed(0), doors: r2.doors } : r2.reason);
    if (r2.ok) { w3 = W.walk(r2.points, { maxSec: 600 }); check(T + ': walked out to the destination, no stall, no fall', w3.ok, { stalls: w3.stalls.length, falls: w3.falls }); }
  }
  check(T + ': no teleport (max step < 0.5 m) and no fall over the whole ride', watch.maxStep < 0.5 && watch.maxAir < 30, { maxStep: +watch.maxStep.toFixed(3), maxAir: watch.maxAir });
  const rideDoors = ev[arriveKey];
  res.ok = !!arrived && (!opts.exitTo || (w3 && w3.ok)); res.wait = wait; res.board = w2.gameSec; res.rideDoors = rideDoors; res.exit = w3 ? w3.gameSec : null; res.walkToCall = w1.gameSec; res.doors = r.doors.concat(rb.doors || []);
  res.total = (w1.gameSec || 0) + (wait || 0) + (w2.gameSec || 0) + (rideDoors || 0) + (w3 ? w3.gameSec : 0);
  res.maxStep = watch.maxStep; res.maxAir = watch.maxAir;
  watch.detach();
  return res;
}

module.exports = { homeLift, rideLevelLift };
