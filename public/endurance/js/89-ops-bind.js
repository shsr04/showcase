'use strict';
/* ==== 89-ops-bind.js ==== */
window.__halcyonFile = "89-ops-bind.js";
{ try {
// Note: OPS-BIND module (WORLD-B): binds the visible world to the ops model: LIFT_CTL equipment around the real elevators, drive supply, lighting by area, rain from the water plant, and helpers the world modules read.
(() => {
  const C = H.C, m4 = H.m4;
  const L6 = ['a', 'b', 'c', 'd', 'e', 'f'];
  const has = (o, k) => !!(o && typeof o[k] === 'function');
  const num = (x, d) => (Number.isFinite(x) ? x : d);

  // ------------------------------------------------------------ areas (lighting / power)
  // Note: ring sector k runs from spoke k's lobby to spoke k+1 (chunk = round(θ / CHUNK_DTHETA), k = floor(chunk / 16)).
  function sectorOf(th) {
    let t = th % C.TAU; if (t < 0) t += C.TAU;
    const chunk = Math.floor((t + C.CHUNK_DTHETA / 2) / C.CHUNK_DTHETA) % C.N_CHUNKS;
    return Math.floor(chunk / 16);
  }
  // Note: area id of a station position: ring.s1..s6, core (Home Core lower level), garden, spoke.a..f, or null outside.
  function areaAt(p) {
    if (!p) return null;
    const z = H.zone && H.zone.at ? H.zone.at(p) : null;
    let th = Math.atan2(p[2], p[0]); if (th < 0) th += C.TAU;
    if (z === 'ring') {
      const hc = C.HOME_CORE;
      if (Math.hypot(p[0], p[2]) > C.R_FLOOR + 1 && hc && th >= hc.theta[0] && th <= hc.theta[1]) return 'core';
      return 'ring.s' + (sectorOf(th) + 1);
    }
    if (z === 'garden') return 'garden';
    if (z === 'spoke') return 'spoke.' + L6[H.zone.nearestSpoke(th)];
    return null;
  }
  // Note: artificial-light factor of an area relative to its normal schedule (1 = normal, 0 = dark); 1 when the plant model is absent.
  function lightOf(area) {
    const W = H.ops && H.ops.world;
    if (!area || !W) return 1;
    try {
      if (has(W, 'lighting')) { const v = W.lighting(area); if (Number.isFinite(v)) return Math.max(0, Math.min(1, v)); }
      if (has(W, 'areaPowered')) { const v = W.areaPowered(area); if (v === false) return 0; }
    } catch (e) { /* Note: a faulty binding must not break rendering. */ }
    return 1;
  }
  function poweredArea(area) {
    const W = H.ops && H.ops.world;
    if (!area || !W || !has(W, 'areaPowered')) return true;
    try { return W.areaPowered(area) !== false; } catch (e) { return true; }
  }

  // ------------------------------------------------------------ lifts (§12 META-01): machines (LIFT_DRV v1), car controller registers (LIFT_CTL v1), physical controls, installed programs
  // Note: travel x runs from landing A (spoke lifts: ring deck; central lift: Station A) to landing B (hub garden kiosk floor; Station B); speed and torque are positive toward B.
  const CAB_HALF = C.CAB_H / 2;
  const SPOKE_D = C.R_FLOOR - (C.GARDEN_RHO0 - 0.05);
  const CL_S = Math.sqrt((C.GARDEN_RHO0 - 0.025 - CAB_HALF) ** 2 - C.CLIFT_OFFSET ** 2);
  const X_RING = C.R_FLOOR - C.CEIL_RHO, X_HUB = C.R_FLOOR - C.SPHERE_OUTER;
  // Note: transfer pod track along the despun spindle, node dock (y −13.2) to the traffic cupola dock (y −445).
  const POD_D = 432;
  // Note: machine data: rated = car acceleration at 100 % motor torque, slew = fastest torque rise of the drive, friction/stiction = rail and rope losses, brake = lining deceleration, rescue = battery rescue drive power per kg of car, trip = overspeed governor speed.
  const MACH = {
    spoke: { rated: 1.5, slew: 3, friction: 0.05, stiction: 0.08, brake: 2.5, brakeOn: 0.15, brakeOff: 0.3, door: 1.4, rescue: 0.3, trip: 23, gear: 6, hatch: 1.5, pdOpen: 0.4, pdClose: 0.24, kW: 180 },
    central: { rated: 1.2, slew: 2.4, friction: 0.05, stiction: 0.08, brake: 2.0, brakeOn: 0.15, brakeOff: 0.3, door: 1.4, rescue: 0.12, trip: 9.6, gear: 5, kW: 60 },
    pod: { rated: 6, slew: 10, friction: 0.05, stiction: 0.08, brake: 4, brakeOn: 0.15, brakeOff: 0.3, door: 1.2, rescue: 0.3, trip: 50, gear: 8, kW: 30 },
    // Note: below-deck level lift: short slow ride (top 1.6 m/s), car door with coupled landing doors, small motor.
    level: { rated: 1.0, slew: 2, friction: 0.05, stiction: 0.08, brake: 2.0, brakeOn: 0.15, brakeOff: 0.3, door: 1.4, rescue: 0.3, trip: 2.6, gear: 3, kW: 8 },
  };
  const DOOR_ZONE = 0.2, LEVEL_TOL = 0.02;
  // Note: ride depth of the level lifts (ring deck landing to level landing).
  const LEVEL_D = C.LEVEL_RIDE_D;
  const LEVEL_ROWS = C.LEVEL_LIFTS || [];
  // Note: level cars were parked at the deck long before the run epoch (t starts near -300 s), so their dwell timer already exceeds the minimum dwell.
  const LEVEL_PARKED_T = -1000;
  // Note: seconds a call at the already-docked landing holds the landing presence (the doors open and wait for the caller).
  const HERE_CALL_HOLD = 10;
  const AT_VALUES = ['deck', 'garden', 'a', 'b', 'node', 'cupola', 'level', 'between'], TARGET_VALUES = ['deck', 'garden', 'a', 'b', 'node', 'cupola', 'level', 'none'];
  const lifts = [];
  const stops = new Map();
  const pending = [];
  let ctlPower = null, ctlOk = true, physicsClock = 'ops';
  const liftId = (k) => (k === 'central' ? 'transport.central' : k === 'pod' ? 'transport.pod' : typeof k === 'string' ? 'transport.' + k : 'transport.spoke_' + L6[k]);
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  function defineCatalogue() {
    const O = H.ops;
    O.types.define('STOP', { title: 'Lift landing', doc: 'A landing served by one lift (transport.<lift>.stops.<name>).' });
    const refs = ['LIFT-OPS §3'];
    O.catalog.define({
      code: 'LIFT_CTL', version: 1, title: 'Lift controller', manual: 'IF-LIFT-CTL-001', manualRev: 2,
      doc: 'Car controller registers of a station lift: the call register, the dispatcher target and the car sensors. The dispatch, door and motion programs of each lift (ctl.transport) read and write them; the car moves only through LIFT_DRV.',
      members: {
        call: { kind: 'op', params: { stop: { type: 'STOP', doc: 'landing to serve (a stop of this lift)' } }, result: 'OP<ARRIVAL>', cap: ['routine', 'transport'], doc: 'Register a call to a landing in the call register. Done when the car is docked there (door zone, stopped, brake applied). Which call is served when is decided by the lift\'s dispatch program.' },
        cancel: { kind: 'op', params: { stop: { type: 'STOP', doc: 'landing whose registered calls are cancelled' } }, result: 'OP<CANCEL>', cap: 'transport', doc: 'Remove the registered calls of a landing; their ARRIVAL operations fail with E-LFT-0106. A car already travelling keeps the target its dispatch program gave it.' },
        target: { kind: 'setting', type: 'ENUM', values: TARGET_VALUES, cap: 'transport', doc: 'Dispatcher output: the landing the car is to travel to, or none. Written by the lift\'s dispatch program, read by its door and motion programs.' },
        service: { kind: 'setting', type: 'ENUM', values: ['normal', 'independent'], cap: 'transport', doc: 'normal or independent service. The landing-request procedure refuses landing calls in independent service; car calls and LIFT_CTL calls still register.' },
        position: { kind: 'obs', type: 'LENGTH', unit: 'm', doc: 'Car travel from the upper landing (deck landing for spoke lifts, Station A for the central lift).' },
        state: { kind: 'obs', type: 'ENUM', values: ['docked', 'closing', 'moving', 'rescue', 'holding', 'stopped'], doc: 'Car state: docked at a landing, closing (target set, not yet moving), moving, rescue (moving on the battery rescue drive), holding (central lift docked at the node), stopped (at rest between landings).' },
        doors: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Car door opening.' },
        power: { kind: 'obs', type: 'BOOL', doc: 'Drive supply present at the lift machine.' },
        speed: { kind: 'obs', type: 'SPEED', unit: 'm/s', doc: 'Car speed along the shaft.' },
        landing: { kind: 'obs', type: 'TEXT', doc: 'Stop id of the landing the car is docked at, or "between".' },
        destination: { kind: 'obs', type: 'TEXT', doc: 'Stop id of the current target (empty without a target).' },
        at: { kind: 'obs', type: 'ENUM', values: AT_VALUES, doc: 'Landing where the car is docked (door zone sensor, car at rest, brake applied), or between.' },
        call_deck: { kind: 'obs', type: 'BOOL', doc: 'Spoke lifts: a call for the ring deck landing is registered.' },
        call_garden: { kind: 'obs', type: 'BOOL', doc: 'Spoke lifts: a call for the hub garden landing is registered.' },
        call_level: { kind: 'obs', type: 'BOOL', doc: 'Level lifts: a call for the level landing (the room below the deck) is registered; the deck landing uses call_deck.' },
        call_a: { kind: 'obs', type: 'BOOL', doc: 'Central lift: a call for Station A is registered.' },
        call_b: { kind: 'obs', type: 'BOOL', doc: 'Central lift: a call for Station B is registered.' },
        call_node: { kind: 'obs', type: 'BOOL', doc: 'Central lift: a call for the node stop is registered; transfer pod: a call for the node dock.' },
        call_cupola: { kind: 'obs', type: 'BOOL', doc: 'Transfer pod: a call for the spindle cupola dock is registered.' },
        door_obstructed: { kind: 'obs', type: 'BOOL', doc: 'Doorway sensor (transfer pod collar light curtain): someone is in the doorway.' },
        calls: { kind: 'obs', type: 'INT', doc: 'Registered calls (all landings).' },
        occupied: { kind: 'obs', type: 'BOOL', doc: 'Car load sensor: someone is aboard.' },
        boarded: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Time since a rider stepped into the docked car (0 when nobody boarded here; a rider who arrived aboard does not count).' },
        landing_presence: { kind: 'obs', type: 'BOOL', doc: 'Landing presence detector where the car is docked: someone is waiting in front of the landing doors.' },
        dwell: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Time since the car docked at its current landing (0 between landings).' },
        zero_g: { kind: 'obs', type: 'BOOL', doc: 'Central lift: someone is floating in the node, the transfer pod or the spindle cupola.' },
        node_clear: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Central lift: time since anyone was aboard, afloat in the zero-g spaces or within 30 m of the node.' },
      },
    });
    O.catalog.define({
      code: 'LIFT_DRV', version: 1, title: 'Lift machine drive', manual: 'IF-LIFT-DRV-001', manualRev: 1,
      doc: 'Primitives of a lift machine: motor torque request, spring brake, car door operator and (spoke lifts) the hoistway doors. The car moves as its torque, inertia, friction and brake allow. The hardware safety chain (car door lock, hoistway doors in the car\'s path, overspeed governor, controller watchdog) drops the motor contactor and the brake whenever it opens.',
      members: {
        motor_torque_request: { kind: 'setting', type: 'FRACTION', unit: '%', cap: 'transport', doc: 'Requested motor torque, −100 … 100 % of rated torque; positive drives the car toward landing B (hub garden, Station B). The drive raises torque at its slew limit; without mains supply the battery rescue drive limits motoring power.' },
        brake: { kind: 'setting', type: 'ENUM', values: ['applied', 'released'], cap: 'transport', doc: 'Brake solenoid command. The brake is spring-applied: it engages in 0.15 s when applied, when the safety chain opens or when control power is lost.' },
        door_motor: { kind: 'setting', type: 'ENUM', values: ['open', 'close', 'off'], cap: 'transport', doc: 'Car door operator. Landing doors follow through the door clutch at a landing. The door restrictor holds the car door shut outside the door zone.' },
        hatch_motor: { kind: 'setting', type: 'ENUM', values: ['open', 'close'], cap: 'transport', doc: 'Spoke lifts: garden kiosk floor hatch over the shaft. It cannot close on a car in the opening.' },
        ring_door_motor: { kind: 'setting', type: 'ENUM', values: ['open', 'close'], cap: 'transport', doc: 'Spoke lifts: shaft pressure door under the ring ceiling (35 m above the deck landing).' },
        hub_door_motor: { kind: 'setting', type: 'ENUM', values: ['open', 'close'], cap: 'transport', doc: 'Spoke lifts: shaft pressure door at the garden sphere (14 m below the garden landing).' },
        position: { kind: 'obs', type: 'LENGTH', unit: 'm', doc: 'Shaft encoder: car travel from landing A.' },
        speed: { kind: 'obs', type: 'SPEED', unit: 'm/s', doc: 'Car speed, positive toward landing B.' },
        acceleration: { kind: 'obs', type: 'ACCEL', unit: 'm/s2', doc: 'Car acceleration, positive toward landing B.' },
        torque: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Actual motor torque, % of rated.' },
        brake_state: { kind: 'obs', type: 'ENUM', values: ['applied', 'released', 'moving'], doc: 'Brake shoe position.' },
        door: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Car door opening.' },
        door_locked: { kind: 'obs', type: 'BOOL', doc: 'Car door closed and locked (door contact in the safety chain).' },
        door_zone: { kind: 'obs', type: 'BOOL', doc: 'Door zone vane: the car is within 0.2 m of a landing.' },
        safety_chain: { kind: 'obs', type: 'BOOL', doc: 'Hardware safety chain closed (door lock, hoistway doors in the car path, governor, watchdog).' },
        safety_gear: { kind: 'obs', type: 'BOOL', doc: 'Overspeed governor tripped the safety gear (released once the car has been at rest for 5 s).' },
        supply: { kind: 'obs', type: 'BOOL', doc: 'Mains drive supply present.' },
        rescue: { kind: 'obs', type: 'BOOL', doc: 'The battery rescue drive is feeding the motor (no mains supply).' },
        hatch: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Spoke lifts: kiosk floor hatch opening.' },
        ring_door: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Spoke lifts: ring pressure door opening.' },
        hub_door: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Spoke lifts: hub pressure door opening.' },
        deck_door: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Level lifts: ring deck landing door opening; it follows the car door only while the car is in the deck landing\'s door zone.' },
        level_door: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Level lifts: level landing door opening; it follows the car door only while the car is in the level landing\'s door zone.' },
      },
    });
    O.diag.define({ code: 'E-LFT-0101', owner: 'c12-lifts', title: 'landing not served', reporter: 'lift controller', semantics: 'The requested stop is not a landing of this lift. No call was registered.', causes: ['stop of another lift passed', 'misspelt stop'], refs });
    O.diag.define({ code: 'E-LFT-0102', owner: 'c12-lifts', title: 'drive supply absent', reporter: 'lift controller', semantics: 'A call was registered while the lift machine reports no drive supply. The call stays registered; the dispatch program decides whether the car may travel.', causes: ['feeding bus unpowered', 'breaker open', 'circuit shed by load priority'], refs: ['LIFT-OPS §5', 'PWR-DIST §2'] });
    O.diag.define({ code: 'E-LFT-0103', owner: 'c12-lifts', title: 'rescue drive engaged', reporter: 'lift machine', semantics: 'Drive supply was lost while the car was travelling. The battery rescue drive feeds the motor at limited power; the motion program decides where the car stops.', causes: ['feeding bus lost supply during travel', 'breaker tripped'], refs: ['LIFT-OPS §5'] });
    O.diag.define({ code: 'E-LFT-0104', owner: 'c12-lifts', title: 'lift controller unavailable', reporter: 'transport host', semantics: 'The car controller did not accept the request because the lift controller host is not running.', causes: ['ctl.transport unpowered'], refs: ['LIFT-OPS §2'] });
    O.diag.define({ code: 'E-LFT-0105', owner: 'c12-lifts', title: 'safety chain opened', reporter: 'lift machine', semantics: 'The hardware safety chain opened while the brake was released: the motor contactor dropped and the spring brake stopped the car.', causes: ['car door opened', 'hoistway door not open in the car path', 'level lifts: a landing door not closed while the car is away from that landing', 'overspeed governor tripped', 'controller watchdog'], refs: ['LIFT-OPS §6'] });
    O.diag.define({ code: 'E-LFT-0106', owner: 'c12-lifts', title: 'call cancelled', reporter: 'lift controller', semantics: 'The registered call was removed by LIFT_CTL.cancel before the car docked there.', causes: ['cancel(stop) issued by a program'], refs });
  }

  // Note: accepts an entity id string or an object carrying one (the interpreter may pass a reference object).
  function refId(v) {
    if (typeof v === 'string') return v;
    if (v && typeof v === 'object') return v.id || v.ref || v.entity || v.value || null;
    return null;
  }
  const valOf = (v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : v && (v.v !== undefined ? v.v : v.value !== undefined ? v.value : v.w !== undefined ? v.w : v.ref));

  // Note: kind 'spoke' | 'central' | 'pod' | 'level'; only spoke lifts have hoistway doors with hatch and pressure doors (the others: `central` true); level lifts use ring/hub as the deck/level landing doors.
  function mkMachine(kind) {
    const central = kind !== 'spoke';
    return {
      P: MACH[kind], D: kind === 'central' ? 2 * CL_S : kind === 'pod' ? POD_D : kind === 'level' ? LEVEL_D : SPOKE_D, central, kind, level: kind === 'level',
      x: 0, v: 0, a: 0, tq: 0, brake: 1, door: 0, hatch: 0, ring: 0, hub: 0, gear: false, gearRest: 0, chain: true, time: 0, run: false, supply: true, trips: 0,
      cmd: { torque: 0, brake: 'applied', door: 'off', hatch: 'close', ring: 'close', hub: 'close' },
    };
  }
  const stopX = (L, name) => { const s = L.stopList.find((q) => q.name === name); return s ? s.x : null; };
  // Note: hardware safety chain: car door lock, the hoistway doors in the car's path, overspeed governor and the controller watchdog; it is wiring, not software.
  function chainOf(L) {
    const m = L.m;
    if (!ctlOk || m.gear || m.door > 0.003) return false;
    if (!m.central) {
      if (m.x > m.D - 6 && m.hatch < 0.98) return false;
      if (Math.abs(m.x - X_RING) < 12 && m.ring < 0.98) return false;
      if (Math.abs(m.x - X_HUB) < 12 && m.hub < 0.98) return false;
    }
    // Note: level lifts: a landing door that is not closed while the car is away from that landing opens the chain.
    if (m.level) {
      if (Math.abs(m.x) >= DOOR_ZONE && m.ring > 0.003) return false;
      if (Math.abs(m.x - m.D) >= DOOR_ZONE && m.hub > 0.003) return false;
    }
    return true;
  }
  const inDoorZone = (L) => L.stopList.some((s) => Math.abs(L.m.x - s.x) < DOOR_ZONE);
  // Note: one physics substep of a lift machine (h s): brake, torque slew, rescue power limit, friction, buffers, governor, doors and hoistway doors.
  function stepMachine(L, h) {
    const m = L.m, P = m.P;
    const chain = chainOf(L);
    if (!chain && m.chain && m.brake < 0.999 && H.ops.diag) { m.trips++; H.ops.diag.raise({ code: 'E-LFT-0105', device: L.id + '.drive', detail: 'safety chain opened at ' + m.x.toFixed(1) + ' m, ' + Math.abs(m.v).toFixed(2) + ' m/s' }); }
    m.chain = chain;
    const release = chain && m.cmd.brake === 'released';
    m.brake = release ? Math.max(0, m.brake - h / P.brakeOff) : Math.min(1, m.brake + h / P.brakeOn);
    const want = chain ? clamp(m.cmd.torque, -1, 1) : 0, ds = (P.slew * h) / P.rated;
    m.tq += clamp(want - m.tq, -ds, ds);
    let am = m.tq * P.rated;
    // Note: the battery rescue drive cannot motor above its power; braking torque goes to the resistor and stays available.
    if (!m.supply && am * m.v > 0) { const lim = P.rescue / Math.max(0.05, Math.abs(m.v)); if (Math.abs(am) > lim) am = Math.sign(am) * lim; }
    const v0 = m.v, fr = P.friction + m.brake * P.brake + (m.gear ? P.gear : 0);
    let v1;
    if (v0 === 0) {
      const hold = m.brake > 0.5 ? P.brake * 1.5 : P.stiction;
      if (Math.abs(am) <= hold) { m.a = 0; v1 = 0; }
      else v1 = (am - Math.sign(am) * fr) * h;
    } else {
      v1 = v0 + (am - Math.sign(v0) * fr) * h;
      // Note: friction and brake stop a car; they never reverse it.
      if (Math.sign(v1) !== Math.sign(v0) && Math.abs(am) <= fr) v1 = 0;
    }
    m.x += ((v0 + v1) / 2) * h;
    m.a = (v1 - v0) / h; m.v = v1;
    // Note: buffers at both ends of the shaft.
    if (m.x < -0.3) { m.x = -0.3; m.v = Math.max(0, m.v); }
    if (m.x > m.D + 0.3) { m.x = m.D + 0.3; m.v = Math.min(0, m.v); }
    if (Math.abs(m.v) > P.trip) m.gear = true;
    if (m.gear) { m.gearRest = m.v === 0 ? m.gearRest + h : 0; if (m.gearRest > 5) { m.gear = false; m.gearRest = 0; } }
    if (m.run) m.time += h;
    // Note: car door operator; the door restrictor holds it shut outside the door zone.
    const dz = inDoorZone(L) && m.v === 0;
    if (m.cmd.door === 'open' && dz) m.door = Math.min(1, m.door + h / P.door);
    else if (m.cmd.door === 'close') m.door = Math.max(0, m.door - h / P.door);
    if (m.level) {
      // Note: the landing doors are coupled to the car door inside their landing's door zone and close at the operator speed elsewhere.
      m.ring = Math.abs(m.x) < DOOR_ZONE ? m.door : Math.max(0, m.ring - h / P.door);
      m.hub = Math.abs(m.x - m.D) < DOOR_ZONE ? m.door : Math.max(0, m.hub - h / P.door);
    } else if (!m.central) {
      // Note: the hatch and the pressure doors cannot close on a car in their opening.
      const inHatch = m.x > m.D - 6, atRing = Math.abs(m.x - X_RING) < 3, atHub = Math.abs(m.x - X_HUB) < 3;
      if (m.cmd.hatch === 'open') m.hatch = Math.min(1, m.hatch + h / P.hatch); else if (!inHatch) m.hatch = Math.max(0, m.hatch - h / P.hatch);
      if (m.cmd.ring === 'open') m.ring = Math.min(1, m.ring + h * P.pdOpen); else if (!atRing) m.ring = Math.max(0, m.ring - h * P.pdClose);
      if (m.cmd.hub === 'open') m.hub = Math.min(1, m.hub + h * P.pdOpen); else if (!atHub) m.hub = Math.max(0, m.hub - h * P.pdClose);
    }
  }
  // Note: landing where the car is docked: door zone vane within levelling tolerance, car at rest, brake applied.
  function atOf(L) {
    const m = L.m;
    if (m.v !== 0 || m.brake < 0.999) return 'between';
    for (const s of L.stopList) if (Math.abs(m.x - s.x) < LEVEL_TOL) return s.name;
    return 'between';
  }
  function stateOf(L) {
    const m = L.m, at = atOf(L);
    if (at !== 'between') {
      if (L.target !== 'none' && L.target !== at) return 'closing';
      return at === 'node' ? 'holding' : 'docked';
    }
    if (m.v === 0 && m.brake >= 0.999) return 'stopped';
    return m.supply ? 'moving' : 'rescue';
  }
  const docked = (L) => { const a = atOf(L); return a === 'between' ? null : a; };
  const destination = (L) => (L.target === 'none' ? '' : L.id + '.stops.' + L.target);
  const callsAt = (L, name) => pending.some((p) => p.lift === L.id && p.name === name);

  function readLift(L, field) {
    const O = H.ops, m = L.m, src = L.id + '.' + field, t = O.clock.t;
    switch (field) {
      case 'position': return O.sample(O.qty('LENGTH', m.x, 'm'), src);
      case 'state': return O.sample(stateOf(L), src);
      case 'doors': return O.sample(O.qty('FRACTION', 100 * m.door, '%'), src);
      case 'power': return O.sample(!!m.supply, src);
      case 'speed': return O.sample(O.qty('SPEED', Math.abs(m.v), 'm/s'), src);
      case 'landing': { const d = docked(L); return O.sample(d ? L.id + '.stops.' + d : 'between', src); }
      case 'destination': return O.sample(destination(L), src);
      case 'service': return O.sample(L.service, src);
      case 'target': return O.sample(L.target, src);
      case 'at': return O.sample(atOf(L), src);
      case 'call_deck': case 'call_garden': case 'call_level': case 'call_a': case 'call_b': case 'call_node': case 'call_cupola': return O.sample(callsAt(L, field.slice(5)), src);
      case 'door_obstructed': return O.sample(!!L.sense.obstructed, src);
      case 'calls': return O.sample(pending.filter((p) => p.lift === L.id).length, src);
      case 'occupied': return O.sample(!!L.sense.inside, src);
      case 'boarded': return O.sample(O.qty('DURATION', L.sense.inside && L.sense.boardT !== null ? Math.max(0, t - L.sense.boardT) : 0, 's'), src);
      case 'landing_presence': return O.sample((!!L.sense.landing || H.ops.clock.t - L.hereCall < HERE_CALL_HOLD) && atOf(L) !== 'between', src);
      case 'dwell': return O.sample(O.qty('DURATION', L.dockedAt !== null && atOf(L) !== 'between' ? Math.max(0, t - L.dockedAt) : 0, 's'), src);
      case 'zero_g': return O.sample(!!L.sense.zeroG, src);
      case 'node_clear': return O.sample(O.qty('DURATION', Math.max(0, t - (L.sense.nearT === null ? -1e9 : L.sense.nearT)), 's'), src);
      default: return O.sample(null, src, 'none', -Infinity);
    }
  }
  const CMD_OF = { motor_torque_request: 'torque', brake: 'brake', door_motor: 'door', hatch_motor: 'hatch', ring_door_motor: 'ring', hub_door_motor: 'hub' };
  function readDrive(L, field) {
    const O = H.ops, m = L.m, src = L.id + '.drive.' + field;
    const pct = (x) => O.sample(O.qty('FRACTION', 100 * x, '%'), src);
    switch (field) {
      case 'position': return O.sample(O.qty('LENGTH', m.x, 'm'), src);
      case 'speed': return O.sample(O.qty('SPEED', m.v, 'm/s'), src);
      case 'acceleration': return O.sample(O.qty('ACCEL', m.a, 'm/s2'), src);
      case 'torque': return pct(m.tq);
      case 'brake_state': return O.sample(m.brake >= 0.999 ? 'applied' : m.brake <= 0.001 ? 'released' : 'moving', src);
      case 'door': return pct(m.door);
      case 'door_locked': return O.sample(m.door <= 0.003, src);
      case 'door_zone': return O.sample(inDoorZone(L), src);
      case 'safety_chain': return O.sample(chainOf(L), src);
      case 'safety_gear': return O.sample(!!m.gear, src);
      case 'supply': return O.sample(!!m.supply, src);
      case 'rescue': return O.sample(!m.supply && m.brake < 0.999, src);
      case 'hatch': return L.central || L.level ? O.sample(null, src, 'none', -Infinity) : pct(m.hatch);
      case 'ring_door': return L.central || L.level ? O.sample(null, src, 'none', -Infinity) : pct(m.ring);
      case 'hub_door': return L.central || L.level ? O.sample(null, src, 'none', -Infinity) : pct(m.hub);
      case 'deck_door': return L.level ? pct(m.ring) : O.sample(null, src, 'none', -Infinity);
      case 'level_door': return L.level ? pct(m.hub) : O.sample(null, src, 'none', -Infinity);
      case 'motor_torque_request': return pct(m.cmd.torque);
      default: return CMD_OF[field] ? O.sample(m.cmd[CMD_OF[field]], src) : O.sample(null, src, 'none', -Infinity);
    }
  }
  // Note: settings are latched commands; op may be null when the interpreter writes a controller output without an operation record.
  function setDrive(L, name, value, op) {
    const O = H.ops, m = L.m, v = valOf(value);
    const bad = (detail) => { if (op) O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail } }); return { ok: false, detail }; };
    const ok = (note) => { if (op) O.op.update(op, { status: 'done', result: v, note }); return { ok: true }; };
    if (name === 'motor_torque_request') {
      const f = value && value.q === 'FRACTION' ? value.v / 100 : typeof v === 'number' ? v / 100 : NaN;
      if (!Number.isFinite(f)) return bad('motor_torque_request needs a FRACTION');
      m.cmd.torque = clamp(f, -1, 1);
      return ok('torque request ' + (100 * m.cmd.torque).toFixed(0) + ' %');
    }
    const key = CMD_OF[name];
    if (!key) return bad('no setting ' + name);
    if ((L.central || L.level) && (key === 'hatch' || key === 'ring' || key === 'hub')) return bad(name + ' belongs to the spoke lifts');
    const allowed = key === 'brake' ? ['applied', 'released'] : key === 'door' ? ['open', 'close', 'off'] : ['open', 'close'];
    if (!allowed.includes(v)) return bad(name + ' must be ' + allowed.join(' or '));
    m.cmd[key] = v;
    return ok(name + ' ' + v);
  }

  function registerLifts() {
    const O = H.ops;
    O.equip.add({ id: 'ctl.transport', label: 'Transport controller host', kind: 'controller', subsystem: 'transport', location: { area: 'ring.s1', room: 'Spoke A Lobby · lift machine room' }, interfaces: [], impl: { alive: () => ctlOk } });
    const mk = (k, row) => {
      const id = liftId(k), pod = k === 'pod', central = k === 'central' || pod, U = central || row ? '' : L6[k].toUpperCase();
      const m = mkMachine(row ? 'level' : pod ? 'pod' : central ? 'central' : 'spoke');
      const stopList = row ? [{ name: 'deck', x: 0 }, { name: 'level', x: LEVEL_D }] : pod ? [{ name: 'node', x: 0 }, { name: 'cupola', x: POD_D }] : central ? [{ name: 'a', x: 0 }, { name: 'node', x: CL_S }, { name: 'b', x: 2 * CL_S }] : [{ name: 'deck', x: 0 }, { name: 'garden', x: SPOKE_D }];
      const L = { k, id, central, pod, level: row || null, m, stopList, stopNames: stopList.map((s) => s.name), target: 'none', service: 'normal', dockedAt: row ? LEVEL_PARKED_T : 0, hereCall: -Infinity, lastAt: stopList[0].name, power: null, rideRaised: false, noSupplyRaised: false, sense: { inside: false, boardT: null, landing: false, zeroG: false, nearT: null, obstructed: false } };
      lifts.push(L);
      const room = row ? row.room : pod ? 'Central lift node · transfer pod dock' : central ? 'Central lift · Station A' : 'Spoke ' + U + ' Lobby';
      const name = row ? row.name : pod ? 'Transfer pod' : central ? 'Central lift' : 'Spoke ' + U + ' lift', px = row ? k : pod ? 'pod' : central ? 'central' : L6[k];
      const secArea = row ? 'ring.s' + (row.sector + 1) : null;
      O.equip.add({
        id, label: name, kind: 'lift', subsystem: 'transport', host: 'ctl.transport',
        location: row ? { area: secArea, room } : central ? { area: 'garden', room } : { area: 'ring.s' + (k + 1), room },
        interfaces: [{ code: 'LIFT_CTL', version: 1 }], groups: row ? ['transport.lifts', 'transport.levels'] : central ? ['transport.lifts'] : ['transport.lifts', 'transport.spokes'],
        programs: ['lift_dispatch_' + px, 'lift_doors_' + px, 'lift_motion_' + px],
        impl: {
          alive: () => ctlOk,
          read: (field) => readLift(L, field),
          set(name, value, op) {
            const v = valOf(value);
            const fail = (detail) => { if (op) O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail } }); };
            if (name === 'service') { if (v !== 'normal' && v !== 'independent') return fail('service must be normal or independent'); L.service = v; if (op) O.op.update(op, { status: 'done', result: v, note: 'service mode ' + v }); return; }
            if (name === 'target') { if (v !== 'none' && !L.stopNames.includes(v)) return fail(v + ' is not a landing of ' + id); L.target = v; if (op) O.op.update(op, { status: 'done', result: v, note: 'target ' + v }); return; }
            fail('no setting ' + name);
          },
          call(member, args, op) {
            if (member !== 'call' && member !== 'cancel') { O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } }); return; }
            const sid = refId(args && args.stop), st = stops.get(sid);
            if (!st || st.lift !== id) { const d = O.diag.raise({ code: 'E-LFT-0101', device: id, detail: (sid || 'no stop') + ' is not a landing of ' + id }); O.op.update(op, { status: 'rejected', error: { code: 'E-LFT-0101', detail: d.detail, diag: d.id } }); return; }
            if (!ctlOk) { const d = O.diag.raise({ code: 'E-LFT-0104', device: id, detail: 'transport controller host not running' }); O.op.update(op, { status: 'rejected', error: { code: 'E-LFT-0104', detail: d.detail, diag: d.id } }); return; }
            if (member === 'cancel') {
              let n = 0;
              for (const p of pending.slice()) if (p.lift === id && p.name === st.name) { finish(p, 'failed', { error: { code: 'E-LFT-0106', detail: 'call to ' + st.id + ' cancelled' }, note: 'call cancelled' }); n++; }
              O.op.update(op, { status: 'done', result: n, note: n + ' call' + (n === 1 ? '' : 's') + ' cancelled at ' + st.id });
              return;
            }
            pending.push({ op: op.id, lift: id, stop: st.id, name: st.name, t: O.clock.t, issued: true });
            // Note: RC-S8: a call at the landing where the car already stands holds the landing presence, so the door program opens the doors.
            if (atOf(L) === st.name && L.target === 'none') L.hereCall = O.clock.t;
            if (!L.m.supply) O.diag.raise({ code: 'E-LFT-0102', device: id, detail: 'call to ' + st.id + ' registered without drive supply at the machine' });
            O.op.update(op, { status: 'running', note: 'call registered for ' + st.id });
          },
          inspect: () => ({ drive: L.m.supply ? 'supplied' : 'no drive supply', car: stateOf(L), landing: docked(L) ? id + '.stops.' + docked(L) : 'between landings', target: L.target, programs: 'lift_dispatch / lift_doors / lift_motion on ctl.transport' }),
        },
      });
      O.equip.add({
        id: id + '.drive', label: name + ' machine drive', kind: 'drive', subsystem: 'transport', host: 'ctl.transport',
        location: row ? { area: secArea, room: row.room + ' · lift machine' } : pod ? { area: 'garden', room: 'Central lift node · pod linear drive' } : central ? { area: 'garden', room: 'Central lift · machine room under Station A' } : { area: 'ring.s' + (k + 1), room: 'Spoke ' + U + ' Lobby · lift machine room' },
        interfaces: [{ code: 'LIFT_DRV', version: 1 }], groups: ['transport.drives'],
        impl: {
          alive: () => true,
          read: (field) => readDrive(L, field),
          set: (name, value, op) => { setDrive(L, name, value, op); },
          inspect: () => ({ supply: L.m.supply ? 'mains' : 'battery rescue drive', chain: chainOf(L) ? 'closed' : 'open', brake: L.m.brake >= 0.999 ? 'applied' : 'released', torque: (100 * L.m.tq).toFixed(0) + ' %' }),
        },
      });
      for (const s of stopList) {
        const sid = id + '.stops.' + s.name;
        const obj = { id: sid, lift: id, name: s.name, label: row ? (s.name === 'deck' ? 'Ring deck landing' : row.room + ' landing') : pod ? (s.name === 'node' ? 'Node dock' : 'Spindle cupola dock') : central ? (s.name === 'node' ? 'Node stop' : 'Station ' + s.name.toUpperCase()) : s.name === 'deck' ? 'Ring deck landing' : 'Hub garden landing' };
        stops.set(sid, obj);
        O.entity.add(sid, 'stop', ['STOP'], obj);
      }
      O.net.edge({ a: id, b: 'ctl.transport', kind: 'data' });
      O.net.edge({ a: id + '.drive', b: 'ctl.transport', kind: 'data' });
      registerControls(L);
    };
    for (let k = 0; k < 6; k++) mk(k);
    mk('central');
    mk('pod');
    // Note: level lifts are appended after the pod: persistence and the worker mirror index the lifts array.
    for (const row of LEVEL_ROWS) mk('level_' + row.id, row);
    O.net.edge({ a: 'ctl.transport', b: 'net.sector.1', kind: 'data' });
  }

  // Note: landing call buttons and car operating panel buttons (CTL_BUTTON); 60-elevators draws them and turns interactions into presses.
  function registerControls(L) {
    const CT = H.ops.controls;
    if (!CT || typeof CT.add !== 'function') return;
    const U = L.central || L.level ? '' : L6[L.k].toUpperCase();
    const liftSup = () => pw(L.power) || L.m.brake < 0.999;
    const add = (suffix, label, room, area, bus, powered) => {
      const id = L.id + '.' + suffix;
      try { CT.add({ id, label, kind: 'button', host: 'ctl.transport', subsystem: 'transport', room, area, bus, powered, pos: null, drawnBy: 'elevators', progTerminal: 'term.transport.prog', docTerminal: 'doc.ops' }); } catch (e) { H.warn('ops-bind: control ' + id + ': ' + e.message); }
    };
    if (L.level) {
      const R = L.level, sec = 'ring.s' + (R.sector + 1), bus = 'power.bus.s' + (R.sector + 1);
      add('landing_deck.call_button', R.name + ' · deck landing call button', R.name + ' · ring deck landing', sec, bus);
      add('landing_level.call_button', R.name + ' · level landing call button', R.room, R.levelArea || sec, bus);
      add('cab.button_deck', R.name + ' · car panel RING DECK', R.name + ' car', sec, null, liftSup);
      add('cab.button_level', R.name + ' · car panel LEVEL', R.name + ' car', sec, null, liftSup);
    } else if (L.pod) {
      add('landing_node.call_button', 'Transfer pod · node dock call button', 'Central lift node', 'garden', 'power.bus.garden');
      add('landing_cupola.call_button', 'Transfer pod · cupola dock call button', 'Spindle traffic cupola', 'garden', 'power.bus.garden');
      add('cab.button_node', 'Transfer pod · car panel GARDEN NODE', 'Transfer pod', 'garden', null, liftSup);
      add('cab.button_cupola', 'Transfer pod · car panel SPINDLE CUPOLA', 'Transfer pod', 'garden', null, liftSup);
    } else if (!L.central) {
      const lobby = 'Spoke ' + U + ' Lobby', bus = 'power.bus.s' + (L.k + 1);
      add('landing_deck.call_button', 'Spoke ' + U + ' lift · deck landing call button', lobby, 'ring.s' + (L.k + 1), bus);
      add('landing_garden.call_button', 'Spoke ' + U + ' lift · garden kiosk call button', 'Garden kiosk ' + U, 'garden', 'power.bus.garden');
      add('cab.button_deck', 'Spoke ' + U + ' lift · car panel RING DECK', 'Spoke ' + U + ' lift car', 'spoke.' + L6[L.k], null, liftSup);
      add('cab.button_garden', 'Spoke ' + U + ' lift · car panel HUB GARDEN', 'Spoke ' + U + ' lift car', 'spoke.' + L6[L.k], null, liftSup);
    } else {
      add('landing_a.call_button', 'Central lift · Station A call button', 'Central lift · Station A', 'garden', 'power.bus.garden');
      add('landing_b.call_button', 'Central lift · Station B call button', 'Central lift · Station B', 'garden', 'power.bus.garden');
      add('cab.button_a', 'Central lift · car panel STATION A', 'Central lift car', 'garden', null, liftSup);
      add('cab.button_b', 'Central lift · car panel STATION B', 'Central lift car', 'garden', null, liftSup);
      add('cab.button_node', 'Central lift · car panel NODE', 'Central lift car', 'garden', null, liftSup);
    }
  }

  // Note: drive supply via the plant's power model; spoke k's machine sits in sector k, the central lift on the garden bus.
  function attachPower() {
    const P = H.ops.power;
    if (!has(P, 'attach')) return;
    try { ctlPower = P.attach('ctl.transport', { bus: 'power.bus.s1', kW: 1.5, priority: 1, circuit: 'controls' }); } catch (e) { H.warn('ops-bind: ctl.transport power attach failed: ' + e.message); }
    for (const L of lifts) {
      try { L.power = P.attach(L.id, { bus: L.level ? 'power.bus.s' + (L.level.sector + 1) : L.central ? 'power.bus.garden' : 'power.bus.s' + (L.k + 1), kW: 2, priority: 2, circuit: 'transport' }); } catch (e) { H.warn('ops-bind: ' + L.id + ' power attach failed: ' + e.message); }
    }
  }
  const pw = (a) => { if (!a || !has(a, 'powered')) return true; try { return !!a.powered(); } catch (e) { return true; } };

  function finish(p, status, patch) {
    const o = H.ops.op.get(p.op);
    if (o) H.ops.op.update(o, Object.assign({ status }, patch || {}));
    const i = pending.indexOf(p); if (i >= 0) pending.splice(i, 1);
  }
  // Note: physics clock: 60-elevators steps the machines in its fixed physics substeps; without it (headless) the ops tick steps them in 20 substeps.
  function stepAll(h) { for (const L of lifts) stepMachine(L, h); }
  function processTick(dt) {
    if (physicsClock !== 'ops') return;
    const n = 20, h = dt / n;
    for (const L of lifts) {
      const m = L.m;
      // Note: a parked car (brake applied, at rest, nothing moving) has nothing to integrate.
      if (m.v === 0 && m.brake >= 1 && m.cmd.brake === 'applied' && m.tq === 0 && m.cmd.torque === 0 && !doorsMoving(L)) continue;
      for (let i = 0; i < n; i++) stepMachine(L, h);
    }
  }
  function doorsMoving(L) {
    const m = L.m;
    const tgt = (c) => (c === 'open' ? 1 : c === 'close' ? 0 : null);
    const d = tgt(m.cmd.door);
    if (d !== null && m.door !== d && (d === 0 || inDoorZone(L))) return true;
    if (m.level) return m.ring !== (Math.abs(m.x) < DOOR_ZONE ? m.door : 0) || m.hub !== (Math.abs(m.x - m.D) < DOOR_ZONE ? m.door : 0);
    if (m.central) return false;
    return m.hatch !== tgt(m.cmd.hatch) || m.ring !== tgt(m.cmd.ring) || m.hub !== tgt(m.cmd.hub);
  }
  // Note: sense phase: supply, docking, dwell timers, arrival of registered calls and the machine's power draw.
  function senseLifts() {
    ctlOk = pw(ctlPower);
    const t = H.ops.clock.t;
    for (const L of lifts) {
      const m = L.m;
      m.supply = pw(L.power);
      const at = atOf(L);
      if (at !== L.lastAt) { if (at !== 'between') L.dockedAt = t; L.lastAt = at; }
      // Note: ride time runs from brake release to docking (displays and ETA).
      if (!m.run && m.brake < 0.999) { m.run = true; m.time = 0; }
      else if (m.run && at !== 'between') m.run = false;
      const moving = m.v !== 0 || m.brake < 0.999;
      if (moving && !m.supply && !L.rideRaised) { L.rideRaised = true; H.ops.diag.raise({ code: 'E-LFT-0103', device: L.id, detail: 'drive supply lost during travel at ' + m.x.toFixed(0) + ' m; battery rescue drive' }); }
      if (!moving) L.rideRaised = false;
      if (L.power && has(L.power, 'setDemand')) { try { L.power.setDemand(2 + m.P.kW * Math.min(1, Math.abs(m.tq * m.v) / (m.P.rated * 20)) + (doorsMoving(L) ? 2 : 0)); } catch (e) { /* Note: demand is advisory. */ } }
    }
    for (const p of pending.slice()) {
      const L = lifts.find((q) => q.id === p.lift);
      if (!L) continue;
      if (atOf(L) === p.name) { finish(p, 'done', { progress: 1, result: { stop: p.stop, t }, note: 'car docked at ' + p.stop }); continue; }
      const o = H.ops.op.get(p.op);
      const x = stopX(L, p.name);
      if (o && x !== null) o.progress = Math.max(0, Math.min(0.99, 1 - Math.abs(x - L.m.x) / L.m.D));
    }
  }

  // ------------------------------------------------------------ installed lift programs (the source is authoritative; ctl.transport executes it)
  // Note: request procedures, one BINDING per button, and per lift a dispatch, a door and a motion CONTROLLER (spoke lifts add the hoistway door controller).
  const SRC = (lines) => lines.join('\n');
  const fmtM = (x) => String(+x.toFixed(2));
  function landingRequestSrc() {
    return SRC([
      'PROCEDURE lift_landing_request',
      '',
      'SETTINGS',
      '  lift : LIFT_CTL = transport.spoke_a',
      '  stop : STOP     = transport.spoke_a.stops.deck',
      '',
      'STEPS',
      '  010  READ lift.service INTO mode',
      '',
      '  020  IF mode = normal',
      '  030    lift.call',
      '           stop = stop',
      '           RESULT arrival',
      '       ELSE',
      '  040    LOG "landing call refused: lift in independent service"',
      '       ENDIF',
      'END',
    ]);
  }
  function carRequestSrc() {
    return SRC([
      'PROCEDURE lift_car_request',
      '',
      'SETTINGS',
      '  lift : LIFT_CTL = transport.spoke_a',
      '  stop : STOP     = transport.spoke_a.stops.garden',
      '',
      'STEPS',
      '  010  lift.call',
      '         stop = stop',
      '         RESULT arrival',
      'END',
    ]);
  }
  function bindingSrc(name, control, entry, lift, stop) {
    return SRC([
      'BINDING ' + name,
      '  ON      ' + control + ' PRESSED',
      '  RUN     ' + entry,
      '            lift = ' + lift,
      '            stop = ' + stop,
      '  REPEAT  QUEUE',
      'END',
    ]);
  }
  // Note: two-landing dispatcher (spoke lifts: deck/garden with the rider auto-departure; transfer pod: node/cupola, rides only on a call).
  function dispatchSrc(x, id, lo, hi, riderGo) {
    const go = (from, to) => riderGo ? `((call_${to} AND dwell >= min_dwell) OR boarded >= rider_delay)` : `call_${to} AND dwell >= min_dwell`;
    return SRC([
      'CONTROLLER lift_dispatch_' + x,
      '  RATE    1 Hz',
      '',
      'SETTINGS',
      '  lift        : LIFT_CTL = ' + id,
      '  drive       : LIFT_DRV = ' + id + '.drive',
      '  min_dwell   : DURATION = ' + (riderGo ? '3 s' : '1 s'),
      ...(riderGo ? ['  rider_delay : DURATION = 4 s'] : []),
      '',
      'STEPS',
      '  010  READ lift.target INTO target',
      '  020  READ lift.at INTO at',
      '  030  READ lift.calls INTO calls',
      '  040  READ lift.occupied INTO rider',
      '',
      '  050  IF target <> none OR calls > 0 OR rider OR at = between',
      '  060    READ lift.call_' + lo + ' INTO call_' + lo,
      '  070    READ lift.call_' + hi + ' INTO call_' + hi,
      '  080    READ lift.dwell INTO dwell',
      ...(riderGo ? ['  090    READ lift.boarded INTO boarded'] : []),
      '  100    READ drive.supply INTO supply',
      '',
      '  110    IF target <> none AND at = target',
      '  120      SET lift.target',
      '             VALUE none',
      '         ENDIF',
      '  130    IF target = none AND at = between',
      '  140      SET lift.target',
      '             VALUE ' + lo,
      '         ENDIF',
      '  150    IF target = none AND supply AND at = ' + lo + ' AND ' + go(lo, hi),
      '  160      SET lift.target',
      '             VALUE ' + hi,
      '         ENDIF',
      '  170    IF target = none AND supply AND at = ' + hi + ' AND ' + go(hi, lo),
      '  180      SET lift.target',
      '             VALUE ' + lo,
      '         ENDIF',
      '       ENDIF',
      'END',
    ]);
  }
  // Note: central lift: the car holds at the node (doors open) until a call newer than the node arrival (e.g. Continue) or until the node has been clear for node_wait; calls registered before the stop wait.
  function centralDispatchSrc() {
    const id = 'transport.central';
    return SRC([
      'CONTROLLER lift_dispatch_central',
      '  RATE    1 Hz',
      '',
      'SETTINGS',
      '  lift      : LIFT_CTL = ' + id,
      '  drive     : LIFT_DRV = ' + id + '.drive',
      '  node_at   : LENGTH   = ' + fmtM(CL_S) + ' m',
      '  min_dwell : DURATION = 3 s',
      '  node_wait : DURATION = 8 s',
      '',
      'STATE',
      '  onward : INT = 2',
      '  held   : INT = 0',
      '',
      'STEPS',
      '  010  READ lift.target INTO target',
      '  020  READ lift.at INTO at',
      '  030  READ lift.calls INTO calls',
      '  040  READ lift.zero_g INTO zero_g',
      '',
      '  050  IF target <> none OR calls > 0 OR zero_g OR at = node OR at = between',
      '  060    READ lift.call_a INTO call_a',
      '  070    READ lift.call_b INTO call_b',
      '  080    READ lift.call_node INTO call_node',
      '  090    READ lift.dwell INTO dwell',
      '  100    READ lift.node_clear INTO clear',
      '  110    READ drive.supply INTO supply',
      '  120    READ drive.position INTO x',
      '',
      '  130    IF target <> none AND at = target',
      '  140      SET lift.target',
      '             VALUE none',
      '  145      IF at = node',
      '  146        LET held = calls',
      '           ENDIF',
      '         ENDIF',
      '  150    IF (zero_g OR call_node) AND supply AND target <> node AND at <> node AND (at = a OR at = b OR (target = b AND x < node_at - 5 m) OR (target = a AND x > node_at + 5 m))',
      '  160      IF target = b OR at = a',
      '  170        LET onward = 2',
      '           ELSE',
      '  180        LET onward = 1',
      '           ENDIF',
      '  190      SET lift.target',
      '             VALUE node',
      '         ENDIF',
      '  200    IF at = node AND target = none AND NOT zero_g AND (((call_a OR call_b) AND calls > held) OR clear >= node_wait)',
      '  210      IF call_a OR (NOT call_b AND onward = 1)',
      '  220        SET lift.target',
      '               VALUE a',
      '           ELSE',
      '  230        SET lift.target',
      '               VALUE b',
      '           ENDIF',
      '         ENDIF',
      '  240    IF target = none AND supply AND at = a AND call_b AND dwell >= min_dwell',
      '  250      SET lift.target',
      '             VALUE b',
      '         ENDIF',
      '  260    IF target = none AND supply AND at = b AND call_a AND dwell >= min_dwell',
      '  270      SET lift.target',
      '             VALUE a',
      '         ENDIF',
      '  280    IF target = none AND at = between',
      '  290      SET lift.target',
      '             VALUE a',
      '         ENDIF',
      '       ENDIF',
      'END',
    ]);
  }
  // Note: car doors open at the landing the car serves when someone is aboard or waiting; the transfer pod keeps its hatch open at a dock and reopens for a floater in the collar (2 Hz there, 1 Hz elsewhere for the world-hour budget).
  function doorsSrc(x, id, pod) {
    return SRC([
      'CONTROLLER lift_doors_' + x,
      '  RATE    ' + (pod ? '2' : '1') + ' Hz',
      '',
      'SETTINGS',
      '  lift  : LIFT_CTL = ' + id,
      '  drive : LIFT_DRV = ' + id + '.drive',
      '',
      'STEPS',
      '  010  READ lift.at INTO at',
      '  015  IF at <> between',
      '  020  READ lift.target INTO target',
      '  030  READ lift.occupied INTO rider',
      '  040  READ lift.landing_presence INTO waiting',
      '  050  READ drive.door_motor INTO door',
      ...(pod ? ['  055  READ lift.door_obstructed INTO obstructed'] : []),
      '',
      pod ? '  060  LET wanted = at <> between AND (target = none OR target = at OR obstructed)' : '  060  LET wanted = at <> between AND (target = none OR target = at) AND (rider OR waiting)',
      '  070  IF wanted AND door <> open',
      '  080    SET drive.door_motor',
      '           VALUE open',
      '       ENDIF',
      '  090  IF NOT wanted AND door = open',
      '  100    SET drive.door_motor',
      '           VALUE close',
      '       ENDIF',
      '       ENDIF',
      'END',
    ]);
  }
  function shaftSrc(x) {
    const id = 'transport.spoke_' + x;
    return SRC([
      'CONTROLLER lift_shaft_' + x,
      '  RATE    1 Hz',
      '',
      'SETTINGS',
      '  lift         : LIFT_CTL = ' + id,
      '  drive        : LIFT_DRV = ' + id + '.drive',
      '  garden_at    : LENGTH   = ' + fmtM(SPOKE_D) + ' m',
      '  ring_door_at : LENGTH   = ' + fmtM(X_RING) + ' m',
      '  hub_door_at  : LENGTH   = ' + fmtM(X_HUB) + ' m',
      '  door_window  : LENGTH   = 80 m',
      '  hatch_window : LENGTH   = 30 m',
      '',
      'STATE',
      '  settled : BOOL = FALSE',
      '',
      'STEPS',
      '  010  READ lift.at INTO at',
      '  020  READ lift.target INTO target',
      '  025  LET travel = target <> none AND target <> at',
      '  027  IF travel OR at = between OR NOT settled',
      '  030  READ drive.position INTO x',
      '  040  READ drive.ring_door_motor INTO ring',
      '  050  READ drive.hub_door_motor INTO hub',
      '  060  READ drive.hatch_motor INTO hatch',
      '  080  LET ring_open = travel AND abs(x - ring_door_at) < door_window',
      '  090  IF ring_open <> (ring = open)',
      '  100    IF ring_open',
      '  110      SET drive.ring_door_motor',
      '             VALUE open',
      '         ELSE',
      '  120      SET drive.ring_door_motor',
      '             VALUE close',
      '         ENDIF',
      '       ENDIF',
      '  130  LET hub_open = travel AND abs(x - hub_door_at) < door_window',
      '  140  IF hub_open <> (hub = open)',
      '  150    IF hub_open',
      '  160      SET drive.hub_door_motor',
      '             VALUE open',
      '         ELSE',
      '  170      SET drive.hub_door_motor',
      '             VALUE close',
      '         ENDIF',
      '       ENDIF',
      '  180  LET hatch_open = at = garden OR (travel AND x > garden_at - hatch_window)',
      '  190  IF hatch_open <> (hatch = open)',
      '  200    IF hatch_open',
      '  210      SET drive.hatch_motor',
      '             VALUE open',
      '         ELSE',
      '  220      SET drive.hatch_motor',
      '             VALUE close',
      '         ENDIF',
      '       ENDIF',
      '  230    LET settled = NOT travel AND at <> between',
      '       ENDIF',
      'END',
    ]);
  }
  // Note: motion law in the direction of travel (plain SI numbers): speed loop to the limit, braking curve (u² − v_level²)/2d with a taper, levelling creep, brake at the floor; the request moves one jerk step per period; it closes the car door only while the car still has to travel (the door program owns it at the landing).
  function motionSrc(x, kind) {
    const central = kind === 'central', pod = kind === 'pod', level = kind === 'level';
    const id = central ? 'transport.central' : pod ? 'transport.pod' : level ? 'transport.' + x : 'transport.spoke_' + x, far = pod ? 'cupola' : level ? 'level' : 'garden';
    const goal = central
      ? ['  080    LET goal = 0 m',
        '  090    IF target = node',
        '  100      LET goal = node_at',
        '         ENDIF',
        '  110    IF target = b',
        '  120      LET goal = b_at',
        '         ENDIF',
        '  130    LET dir = 1',
        '  140    IF goal < x',
        '  150      LET dir = -1',
        '         ENDIF']
      : ['  080    LET goal = 0 m',
        '  090    IF target = ' + far,
        '  100      LET goal = ' + far + '_at',
        '         ENDIF',
        '  130    LET dir = 1',
        '  140    IF goal < x',
        '  150      LET dir = -1',
        '         ENDIF'];
    const limit = central
      ? ['  180    LET limit = top_speed / (1 m/s)',
        '  190    IF abs(x - node_at) < crawl_zone OR ((node_at - x) * dir > 0 m AND (abs(x - node_at) - crawl_zone) / (1 m) < (u * u - (crawl / (1 m/s)) * (crawl / (1 m/s))) / (2 * accel / (1 m/s2)) + u * ramp / (2 s))',
        '  195      LET limit = crawl / (1 m/s)',
        '         ENDIF']
      : ['  180    LET limit = top_speed / (1 m/s)'];
    return SRC([
      'CONTROLLER lift_motion_' + x,
      '  RATE    4 Hz',
      '',
      'SETTINGS',
      '  lift        : LIFT_CTL = ' + id,
      '  drive       : LIFT_DRV = ' + id + '.drive',
      ...(central
        ? ['  node_at     : LENGTH   = ' + fmtM(CL_S) + ' m', '  b_at        : LENGTH   = ' + fmtM(2 * CL_S) + ' m', '  top_speed   : SPEED    = 8 m/s', '  crawl       : SPEED    = 1.5 m/s', '  crawl_zone  : LENGTH   = 40 m', '  accel       : ACCEL    = 0.8 m/s2', '  rated       : ACCEL    = 1.2 m/s2']
        : pod ? ['  cupola_at   : LENGTH   = ' + fmtM(POD_D) + ' m', '  top_speed   : SPEED    = 40 m/s', '  accel       : ACCEL    = 4 m/s2', '  rated       : ACCEL    = 6 m/s2']
          : level ? ['  level_at    : LENGTH   = ' + fmtM(LEVEL_D) + ' m', '  top_speed   : SPEED    = 1.6 m/s', '  accel       : ACCEL    = 0.8 m/s2', '  rated       : ACCEL    = 1 m/s2']
          : ['  garden_at   : LENGTH   = ' + fmtM(SPOKE_D) + ' m', '  top_speed   : SPEED    = 20 m/s', '  accel       : ACCEL    = 1 m/s2', '  rated       : ACCEL    = 1.5 m/s2']),
      '  ramp        : DURATION = ' + (level ? '1.2 s' : pod ? '1.5 s' : '2 s'),
      '  friction    : ACCEL    = 0.05 m/s2',
      '  speed_gain  : NUM      = 1',
      '  level_speed : SPEED    = ' + (level ? '0.1' : pod ? '0.12' : '0.06') + ' m/s',
      '  level_zone  : LENGTH   = ' + (level ? '0.15' : pod ? '0.3' : '0.2') + ' m',
      '  period      : DURATION = 0.25 s',
      '',
      'STATE',
      '  phase   : INT = 0',
      '  request : NUM = 0',
      '',
      'STEPS',
      '  010  READ lift.target INTO target',
      '  020  IF target <> none OR phase <> 0',
      '  030    READ drive.position INTO x',
      '  040    READ drive.speed INTO v',
      '  050    READ drive.door_locked INTO locked',
      '  060    READ drive.supply INTO supply',
      ...goal,
      '  160    LET d = (goal - x) * dir / (1 m)',
      '  170    LET u = v * dir / (1 m/s)',
      ...limit,
      '',
      '  200    IF target = none OR (phase = 0 AND NOT (locked AND supply AND d > 0.01))',
      '  210      IF phase <> 0',
      '  220        SET drive.brake',
      '               VALUE applied',
      '           ENDIF',
      '  230      LET phase = 0',
      '  240      LET request = 0',
      '  250      IF target <> none AND d > 0.05 AND NOT locked',
      '  260        READ drive.door_motor INTO door',
      '  265        READ lift.door_obstructed INTO obstructed',
      '  270        IF door <> close AND NOT obstructed',
      '  280          SET drive.door_motor',
      '                 VALUE close',
      '             ENDIF',
      '           ENDIF',
      '         ELSE',
      '  300      IF phase = 0',
      '  310        LET phase = 1',
      '  320        SET drive.brake',
      '               VALUE released',
      '           ENDIF',
      '  330      LET want = friction / (1 m/s2) + speed_gain * (limit - u)',
      '  340      IF phase = 1 AND d - level_zone / (1 m) <= u * u / (2 * accel / (1 m/s2)) + u * ramp / (2 s) * (1 + max(0, request) / (accel / (1 m/s2))) + u * period / (1 s)',
      '  350        LET phase = 2',
      '           ENDIF',
      '  360      IF phase = 2',
      '  370        LET want = -max(0, min(min((u * u - (level_speed / (1 m/s)) * (level_speed / (1 m/s))) / (2 * max(d - level_zone / (1 m), 0.02)), 2 * (u - level_speed / (1 m/s)) / (ramp / (1 s))), 1.3 * accel / (1 m/s2)))',
      '  380        IF d < level_zone / (1 m) + 0.02 OR u <= 2 * level_speed / (1 m/s) + (accel / (1 m/s2)) * (period / (1 s))',
      '  390          LET phase = 3',
      '             ENDIF',
      '           ENDIF',
      '  400      IF phase = 3',
      '  410        LET want = friction / (1 m/s2) + 2 * (level_speed / (1 m/s) - u)',
      '  420        IF d <= u * (period / (2 s) + 0.1)',
      '  430          LET phase = 0',
      '  440          SET drive.brake',
      '                 VALUE applied',
      '             ENDIF',
      '           ENDIF',
      '  450      IF phase = 0',
      '  460        LET request = 0',
      '           ELSE',
      '  470        LET request = clamp(clamp(want, -1.3 * accel / (1 m/s2), accel / (1 m/s2)), request - accel / (1 m/s2) * period / ramp, request + accel / (1 m/s2) * period / ramp)',
      '           ENDIF',
      '         ENDIF',
      '  480    SET drive.motor_torque_request',
      '           VALUE clamp(dir * request / (rated / (1 m/s2)), -1, 1) * 100 %',
      '       ENDIF',
      'END',
    ]);
  }
  function installLiftPrograms() {
    const P = H.ops.prog;
    if (!P || typeof P.install !== 'function') return;
    const by = 'installation record (lift commissioning, D118)';
    const inst = (id, text) => {
      try { const r = P.install({ id, name: id, host: 'ctl.transport', subsystem: 'transport', rev: 1, by, text }); if (r && r.ok === false) H.warn('ops-bind: install ' + id + ' failed'); } catch (e) { H.warn('ops-bind: install ' + id + ': ' + e.message); }
    };
    inst('lift_landing_request', landingRequestSrc());
    inst('lift_car_request', carRequestSrc());
    for (const L of lifts) {
      const x = L.level ? L.k : L.pod ? 'pod' : L.central ? 'central' : L6[L.k], id = L.id;
      if (L.level) {
        inst('lift_' + x + '_deck_call', bindingSrc('lift_' + x + '_deck_call', id + '.landing_deck.call_button', 'lift_landing_request', id, id + '.stops.deck'));
        inst('lift_' + x + '_level_call', bindingSrc('lift_' + x + '_level_call', id + '.landing_level.call_button', 'lift_landing_request', id, id + '.stops.level'));
        inst('lift_' + x + '_car_deck', bindingSrc('lift_' + x + '_car_deck', id + '.cab.button_deck', 'lift_car_request', id, id + '.stops.deck'));
        inst('lift_' + x + '_car_level', bindingSrc('lift_' + x + '_car_level', id + '.cab.button_level', 'lift_car_request', id, id + '.stops.level'));
        inst('lift_dispatch_' + x, dispatchSrc(x, id, 'deck', 'level', true));
      } else if (L.pod) {
        for (const s2 of ['node', 'cupola']) inst('lift_pod_' + s2 + '_call', bindingSrc('lift_pod_' + s2 + '_call', id + '.landing_' + s2 + '.call_button', 'lift_landing_request', id, id + '.stops.' + s2));
        for (const s2 of ['node', 'cupola']) inst('lift_pod_car_' + s2, bindingSrc('lift_pod_car_' + s2, id + '.cab.button_' + s2, 'lift_car_request', id, id + '.stops.' + s2));
        inst('lift_dispatch_pod', dispatchSrc('pod', id, 'node', 'cupola', false));
      } else if (!L.central) {
        inst('lift_' + x + '_deck_call', bindingSrc('lift_' + x + '_deck_call', id + '.landing_deck.call_button', 'lift_landing_request', id, id + '.stops.deck'));
        inst('lift_' + x + '_garden_call', bindingSrc('lift_' + x + '_garden_call', id + '.landing_garden.call_button', 'lift_landing_request', id, id + '.stops.garden'));
        inst('lift_' + x + '_car_deck', bindingSrc('lift_' + x + '_car_deck', id + '.cab.button_deck', 'lift_car_request', id, id + '.stops.deck'));
        inst('lift_' + x + '_car_garden', bindingSrc('lift_' + x + '_car_garden', id + '.cab.button_garden', 'lift_car_request', id, id + '.stops.garden'));
        // Note: Ops desk "send to garden" buttons (95, C12-CONTROLS Q15); spoke A's binding is CONTENT's bind.ops_garden_call_button to the same procedure.
        if (x !== 'a') inst('lift_' + x + '_ops_garden_call', bindingSrc('lift_' + x + '_ops_garden_call', id + '.garden_call_button', 'lift_landing_request', id, id + '.stops.garden'));
        inst('lift_dispatch_' + x, dispatchSrc(x, id, 'deck', 'garden', true));
        inst('lift_shaft_' + x, shaftSrc(x));
      } else {
        for (const s of ['a', 'b']) inst('lift_central_' + s + '_call', bindingSrc('lift_central_' + s + '_call', id + '.landing_' + s + '.call_button', 'lift_landing_request', id, id + '.stops.' + s));
        for (const s of ['a', 'b', 'node']) inst('lift_central_car_' + s, bindingSrc('lift_central_car_' + s, id + '.cab.button_' + s, 'lift_car_request', id, id + '.stops.' + s));
        inst('lift_dispatch_central', centralDispatchSrc());
      }
      inst('lift_doors_' + x, doorsSrc(x, id, L.pod));
      inst('lift_motion_' + x, motionSrc(x, L.level ? 'level' : L.pod ? 'pod' : L.central ? 'central' : 'spoke'));
    }
  }

  // ------------------------------------------------------------ lighting and rain applied to H.env after 05-time computes it
  const bind = { light: 1, area: null, rain: null, wet: 0, lastT: null, wrapped: null, areaAcc: Infinity };
  // Note: shader slot order of env.areaLight (03-glsl areaIndex); slot 14 = crop grow lights, slot 15 = the air around the viewer (fog in-scatter).
  const AREA_SLOTS = ['ring.s1', 'ring.s2', 'ring.s3', 'ring.s4', 'ring.s5', 'ring.s6', 'core', 'garden', 'spoke.a', 'spoke.b', 'spoke.c', 'spoke.d', 'spoke.e', 'spoke.f', 'crop'];
  const areaLight = new Float32Array(16).fill(1);
  function applyEnv(dt) {
    const env = H.env;
    if (!env) return;
    const cam = H.camera && H.camera.pos;
    const area = areaAt(cam);
    // Note: each fixture takes its own area's factor in the shaders; refreshed at 4 Hz, the plant's lighting tick rate.
    bind.areaAcc += Number.isFinite(dt) ? dt : 0;
    if (bind.areaAcc >= 0.25 || area !== bind.area) {
      bind.areaAcc = 0;
      for (let i = 0; i < AREA_SLOTS.length; i++) areaLight[i] = lightOf(AREA_SLOTS[i]);
      areaLight[15] = lightOf(area);
      bind.area = area; bind.light = areaLight[15];
    }
    env.areaLight = areaLight;
    env.opsLight = bind.light;
    // Note: garden rain is the misting masts' actual output (mean over masts) when the water plant publishes it.
    const W = H.ops && H.ops.world;
    if (W && has(W, 'misting') && env.rainForce == null) {
      const n = (H.garden && H.garden.MASTS && H.garden.MASTS.length) || 12;
      let s = 0, ok = 0;
      for (let i = 0; i < n; i++) { let v; try { v = W.misting(i); } catch (e) { v = NaN; } if (Number.isFinite(v)) { s += Math.max(0, Math.min(1, v)); ok++; } }
      if (ok) {
        const r = s / ok, t = H.ops.clock.t;
        const hdt = bind.lastT === null ? 0 : Math.max(0, Math.min(3600, t - bind.lastT)) / 3600;
        bind.lastT = t;
        // Note: soil irrigation (drip) keeps paths slightly damp in proportion to the plant's actual irrigation delivery.
        const irr = Number.isFinite(W.irrigation) ? Math.max(0, Math.min(1, W.irrigation)) : 0;
        const target = Math.max(r > 0.05 ? Math.min(1, 0.4 + r) : 0, 0.25 * irr);
        if (bind.rain === null) bind.wet = env.wet || 0;
        bind.wet += (target - bind.wet) * (1 - Math.exp(-hdt / (target > bind.wet ? 0.1 : 1.2)));
        bind.rain = r;
        env.rain = r; env.wet = bind.wet;
      }
    }
  }
  function wrapEnv() {
    const env = H.env;
    if (!env || typeof env.update !== 'function' || env.update === bind.wrapped) return;
    const orig = env.update;
    bind.wrapped = function (dt) { const r = orig.apply(this, arguments); try { applyEnv(dt); } catch (e) { H.error('ops-bind env', e); } return r; };
    env.update = bind.wrapped;
  }

  // Note: in-world H.panel displays go dark when their area has no supply (checked at 1 Hz of world time, not per frame).
  let panelAcc = 0;
  function panelPower(dt) {
    panelAcc += dt;
    if (panelAcc < 1) return;
    panelAcc = 0;
    const list = H.panel && H.panel.placed;
    if (!list) return;
    const cache = new Map();
    for (const e of list) {
      const pn = e.panel;
      if (!pn || !pn.center) continue;
      if (pn._b0 === undefined) pn._b0 = pn.brightness;
      if (pn._area === undefined) pn._area = areaAt(pn.center);
      const a = pn._area;
      let on = cache.get(a);
      if (on === undefined) { on = poweredArea(a); cache.set(a, on); }
      pn.brightness = on ? pn._b0 : 0.02;
      pn.unpowered = !on;
    }
  }

  // ------------------------------------------------------------ visible service robots (positions from SERVICES' robots.list, never a decorative loop)
  // Note: ring service lane on the −Y glass side: clear of deck props all round and it crosses each gate through the −Y pedestrian leaf (y −47.7…−42.3), as SERVICES routes it.
  const LANE_Y = { 'robots.service_unit_a': -45.6, 'robots.service_unit_b': -44.4 };
  const laneNode = (n) => !!n && (n.kind === 'track' || n.kind === 'gate');
  const ROB_DRAW = 150, HATCH_SHOW = 4;
  const rob = { nodes: null, byLabel: null, list: [], meshes: null, hatches: [], stats: { visible: 0, samples: 0 } };
  function robNodes() {
    if (rob.nodes) return rob.nodes;
    const R = H.ops && H.ops.robots;
    if (!R || !has(R, 'nodes')) return null;
    rob.nodes = new Map(); rob.byLabel = new Map();
    for (const n of R.nodes()) { rob.nodes.set(n.id, n); rob.byLabel.set(n.label, n.id); }
    return rob.nodes;
  }
  // Note: the robot's current edge {from, to, pos, len}: SERVICES' edge field when present, else parsed from its location text ("between A and B (pos / len m)").
  const LOC_RE = /^between (.+) and (.+) \((\d+) \/ (\d+) m\)$/;
  function robEdge(r) {
    if (r.edge && r.edge.from) return r.edge;
    const m = LOC_RE.exec(r.location || '');
    if (!m) return null;
    const a = rob.byLabel.get(m[1]), b = rob.byLabel.get(m[2]);
    return a && b ? { from: a, to: b, pos: +m[3], len: Math.max(1, +m[4]) } : null;
  }
  // Note: visible pose on the ring deck: track legs on the lane; indoor legs only for the first metres out of a lane junction (the robot drops into the junction's service hatch); bays, lifts, stores and exterior legs are out of sight.
  function robPose(r) {
    const N = robNodes();
    if (!N || !Number.isFinite(r.arcS)) return null;
    const e = robEdge(r);
    if (!e) { const n = N.get(r.node); return laneNode(n) ? { s: r.arcS, sink: 0, dir: 0 } : null; }
    const a = N.get(e.from), b = N.get(e.to);
    if (!a || !b) return null;
    const CIRC = C.TAU * C.R_FLOOR;
    let d = b.s - a.s; if (d > CIRC / 2) d -= CIRC; if (d < -CIRC / 2) d += CIRC;
    const dir = Math.sign(d);
    if (laneNode(a) && laneNode(b)) return { s: r.arcS, sink: 0, dir };
    const fromTrack = laneNode(a) ? e.pos : laneNode(b) ? e.len - e.pos : Infinity;
    if (fromTrack > HATCH_SHOW) return null;
    return { s: (laneNode(a) ? a.s : b.s), sink: Math.min(1.6, fromTrack * 0.4), dir: 0 };
  }
  // Note: record phase: one sample per 0.25 s tick; frames interpolate between the last two samples.
  function sampleRobots() {
    const R = H.ops && H.ops.robots;
    if (!R || !has(R, 'list') || !robNodes()) return;
    let list;
    try { list = R.list(); } catch (e) { return; }
    rob.stats.samples++;
    for (const r of list) {
      let it = rob.list.find((q) => q.id === r.id);
      if (!it) { it = { id: r.id, prev: null, cur: null, yaw: 0, pos: [0, 0, 0], M: m4.create(), shown: false, emitter: null, cargo: false, moving: false }; rob.list.push(it); }
      it.prev = it.cur;
      it.cur = robPose(r);
      it.cargo = !!(r.cargo && r.cargo.length);
      it.moving = r.state === 'travelling';
      if (it.cur && it.cur.dir) it.yaw = it.cur.dir > 0 ? 0 : Math.PI;
    }
  }
  function mkRobotMeshes() {
    if (!H.MeshBuilder || !H.render || !H.render.addDynamic) return null;
    const Z = C.ZONE_RING, RB = H.props && H.props.roundedBox;
    const box = (mb, c, sz, col, mat, r = 0.02) => { if (RB) RB(mb, c, null, sz, r, col, mat || [0, 0, 0], 1); else { mb.setColor(col, 0.5).setMat(mat ? mat[0] : 0, mat ? mat[1] : 0, 0, Z); mb.box(c, [sz[0] / 2, sz[1] / 2, sz[2] / 2]); } };
    // Note: tracked service crawler, 1.5 × 0.9 m, local +X = direction of travel.
    const mb = new H.MeshBuilder(4096);
    mb.setColor(0xffffff, 0.5).setMat(0, 0, 0, Z);
    for (const z of [-0.36, 0.36]) {
      box(mb, [0, 0.16, z], [1.5, 0.3, 0.2], 0x23262a, [0.2, 0, 0], 0.1);
      for (const x of [-0.55, 0, 0.55]) box(mb, [x, 0.16, z * 1.04], [0.22, 0.22, 0.2], 0x4a5058, [0.6, 0, 0], 0.1);
    }
    box(mb, [0, 0.42, 0], [1.3, 0.28, 0.72], 0xd9dde0, [0.1, 0, 0], 0.05);
    box(mb, [0, 0.42, 0.365], [1.1, 0.07, 0.01], 0xff7a1a, null, 0.004);
    box(mb, [0, 0.42, -0.365], [1.1, 0.07, 0.01], 0xff7a1a, null, 0.004);
    box(mb, [0.66, 0.36, 0], [0.04, 0.12, 0.66], 0xe0b020, null, 0.01);
    box(mb, [-0.66, 0.36, 0], [0.04, 0.12, 0.66], 0xe0b020, null, 0.01);
    // Note: folded two-link manipulator with a tool head, sensor mast and amber beacon.
    box(mb, [-0.35, 0.62, -0.2], [0.18, 0.14, 0.18], 0x3a3f45, [0.5, 0, 0], 0.02);
    box(mb, [0.05, 0.66, -0.2], [0.8, 0.08, 0.09], 0x8d949b, [0.7, 0, 0], 0.02);
    box(mb, [0.42, 0.62, -0.2], [0.14, 0.16, 0.16], 0x2a2e33, [0.4, 0, 0], 0.02);
    box(mb, [0.55, 0.78, 0.22], [0.05, 0.4, 0.05], 0x8d949b, [0.7, 0, 0], 0.01);
    box(mb, [0.58, 0.98, 0.22], [0.14, 0.1, 0.22], 0x2a2e33, [0.2, 0, 0], 0.02);
    mb.setColor(0x9fd8ff, 0.1).setMat(0, 0.35, 0, Z); mb.box([0.655, 0.98, 0.22], [0.004, 0.03, 0.08]);
    mb.setColor(0xff9a1a, 0.3).setMat(0, 0.9, 0, Z);
    mb.pushTransform(m4.fromTranslation(m4.create(), [-0.5, 0.56, 0.25])); mb.cylinder(0.05, 0.09, 10); mb.popTransform();
    box(mb, [-0.05, 0.575, 0.2], [0.5, 0.03, 0.26], 0x2a2e33, [0.3, 0, 0], 0.01);
    const body = mb.upload();
    // Note: cargo tote strapped on the deck plate, drawn only while the model reports cargo aboard.
    const cb = new H.MeshBuilder(512);
    cb.setColor(0xffffff, 0.5).setMat(0, 0, 0, Z);
    box(cb, [-0.05, 0.72, 0.2], [0.46, 0.26, 0.28], 0x3f6e9a, null, 0.02);
    box(cb, [-0.05, 0.72, 0.2], [0.05, 0.27, 0.29], 0xe0b020, null, 0.005);
    const cargo = cb.upload();
    return { body, cargo };
  }
  // Note: service hatches at the lane junctions that have indoor links (where robots leave or join the lane).
  function mkHatches() {
    const N = robNodes();
    if (!N || !H.MeshBuilder || !H.render || !H.render.addStatic) return;
    const Z = C.ZONE_RING, mb = new H.MeshBuilder(2048), geo = H.geo;
    let n = 0;
    for (const nd of N.values()) {
      if (nd.kind !== 'track') continue;
      const th = nd.s / C.R_FLOOR, B = geo.basis(geo.cyl(th, -45, C.R_FLOOR), 0);
      mb.pushTransform(B);
      mb.setColor(0x2b3036, 0.6).setMat(0.4, 0, 2, Z); mb.box([0, 0.012, 0], [1.3, 0.012, 1.5]);
      mb.setColor(0xe0b020, 0.5).setMat(0, 0, 0, Z);
      for (const x of [-1.34, 1.34]) mb.box([x, 0.016, 0], [0.06, 0.016, 1.56]);
      for (const z of [-1.54, 1.54]) mb.box([0, 0.016, z], [1.4, 0.016, 0.06]);
      mb.setColor(0x6a7178, 0.5).setMat(0.6, 0, 2, Z); mb.box([0, 0.026, 0], [1.1, 0.004, 0.04]);
      mb.popTransform();
      rob.hatches.push(nd.id); n++;
    }
    if (n) H.render.addStatic({ mesh: mb.upload(), castShadow: false });
  }
  // Note: the model robot does not stop for the player, so the deck pushes the player out of its footprint (circle 0.9 m) instead.
  const _rw = [0, 0, 0];
  function robotWall(feet, radius) {
    if (!rob.list.length) return null;
    let px = 0, py = 0, pz = 0, hit = false;
    for (const it of rob.list) {
      if (!it.cur || it.cur.sink > 0.3) continue;
      const dx = feet[0] - it.pos[0], dy = feet[1] - it.pos[1], dz = feet[2] - it.pos[2], d = Math.hypot(dx, dy, dz), min = 0.9 + radius;
      if (d >= min || d < 1e-4) continue;
      const k = (min - d) / d; px += dx * k; py += dy * k; pz += dz * k; hit = true;
    }
    if (!hit) return null;
    _rw[0] = px; _rw[1] = py; _rw[2] = pz;
    return _rw;
  }
  function drawRobots() {
    if (!rob.meshes) return;
    const O = H.ops, cam = H.camera && H.camera.pos;
    const a = O && O.clock ? Math.max(0, Math.min(1, O.clock.acc / O.clock.DT)) : 1;
    const CIRC = C.TAU * C.R_FLOOR;
    let vis = 0;
    for (const it of rob.list) {
      const p = it.cur, q = it.prev || it.cur;
      it.shown = false;
      if (p && q) {
        let d = p.s - q.s; if (d > CIRC / 2) d -= CIRC; if (d < -CIRC / 2) d += CIRC;
        const s = q.s + d * a, sink = q.sink + (p.sink - q.sink) * a, y = LANE_Y[it.id] || -45;
        H.geo.cyl(s / C.R_FLOOR, y, C.R_FLOOR + sink, it.pos);
        if (cam) { const dx = it.pos[0] - cam[0], dy = it.pos[1] - cam[1], dz = it.pos[2] - cam[2]; it.shown = dx * dx + dy * dy + dz * dz < ROB_DRAW * ROB_DRAW; }
        if (it.shown) { H.geo.basis(it.pos, it.yaw, 1, it.M); vis++; }
      }
      if (!it.emitter && H.emitters) it.emitter = H.emitters.add({ type: 'robot', pos: [0, 0, 0], radius: 30, gain: 0 });
      if (it.emitter) {
        it.emitter.pos[0] = it.pos[0]; it.emitter.pos[1] = it.pos[1]; it.emitter.pos[2] = it.pos[2];
        it.emitter.gain = it.shown ? (it.moving ? 0.7 : 0.15) : 0;
      }
      if (!it.item) {
        const ref = it;
        it.item = H.render.addDynamic({ mesh: rob.meshes.body, castShadow: true, getModel: () => (ref.shown ? ref.M : null) });
        it.cargoItem = H.render.addDynamic({ mesh: rob.meshes.cargo, castShadow: false, getModel: () => (ref.shown && ref.cargo ? ref.M : null) });
      }
    }
    rob.stats.visible = vis;
  }

  // Note: test and 60-elevators hook: register a call through LIFT_CTL.call exactly as a program would; 'here' when docked there already.
  function callLift(k, name, ctx) {
    const L = lifts.find((q) => q.k === k || q.id === k);
    const O = H.ops;
    if (!L || !O || !O.dispatch) return 'refused';
    if (atOf(L) === name && L.target === 'none') { L.hereCall = O.clock.t; return 'here'; }
    if (!L.m.supply) return 'refused';
    const r = O.dispatch.call(L.id, 'call', { stop: L.id + '.stops.' + name }, Object.assign({ local: 'lift test hook', host: 'ctl.transport' }, ctx || {}));
    return r && r.ok ? 'registered' : 'refused';
  }
  function liftSave() {
    return {
      v: 2,
      machines: lifts.map((L) => { const m = L.m; return { x: m.x, v: m.v, a: m.a, tq: m.tq, brake: m.brake, door: m.door, hatch: m.hatch, ring: m.ring, hub: m.hub, gear: m.gear, gearRest: m.gearRest, time: m.time, run: m.run, trips: m.trips, cmd: Object.assign({}, m.cmd), target: L.target, service: L.service, dockedAt: L.dockedAt, lastAt: L.lastAt, rideRaised: L.rideRaised }; }),
      pending: pending.map((p) => Object.assign({}, p)),
      elev: H.elevators && H.elevators.snapshot ? H.elevators.snapshot() : null,
    };
  }
  function liftLoad(d) {
    if (!d) return;
    if (d.v === 2) {
      (d.machines || []).forEach((q, i) => {
        const L = lifts[i]; if (!L || !q) return;
        const m = L.m;
        for (const k of ['x', 'v', 'a', 'tq', 'brake', 'door', 'hatch', 'ring', 'hub', 'gearRest', 'time', 'trips']) if (Number.isFinite(q[k])) m[k] = q[k];
        m.gear = !!q.gear; m.run = !!q.run;
        if (q.cmd) Object.assign(m.cmd, q.cmd);
        L.target = TARGET_VALUES.includes(q.target) && (q.target === 'none' || L.stopNames.includes(q.target)) ? q.target : 'none';
        L.service = q.service === 'independent' ? 'independent' : 'normal';
        L.dockedAt = Number.isFinite(q.dockedAt) ? q.dockedAt : 0; L.lastAt = q.lastAt || atOf(L); L.rideRaised = !!q.rideRaised;
      });
    }
    pending.length = 0;
    for (const p of d.pending || []) {
      const st = stops.get(p.stop);
      if (st) pending.push(Object.assign({}, p, { name: st.name, lift: st.lift }));
    }
    // Note: 60-elevators re-poses the cars from the machines (and migrates a schema-1 car snapshot into them).
    if (d.elev && H.elevators && H.elevators.restore) H.elevators.restore(d.elev, d.v === 2);
    // Note: RR-1: the level cars are re-posed from the restored machines too, so a rider saved mid-ride resumes aboard.
    if (H.levelLifts && H.levelLifts.poseNow) H.levelLifts.poseNow();
  }

  H.opsBind = {
    areaAt, sectorOf, light: lightOf, powered: poweredArea, lifts, stops, pending, bind, robots: rob, sampleRobots, applyEnv, AREA_SLOTS,
    liftState: (k) => { const L = lifts.find((q) => q.k === k || q.id === k); return L ? { id: L.id, state: stateOf(L), supply: L.m.supply, landing: docked(L), destination: destination(L), position: L.m.x, target: L.target, at: atOf(L) } : null; },
    // Note: the lift plant for 60-elevators: machines (L.m), physics stepping, presence sensors and control presses.
    lift: {
      get: (k) => lifts.find((q) => q.k === k || q.id === k) || null,
      step: stepAll,
      useFrameClock() { physicsClock = 'frames'; },
      get clock() { return physicsClock; },
      sense(k, s) { const L = lifts.find((q) => q.k === k || q.id === k); if (L) Object.assign(L.sense, s); },
      at: (L) => atOf(L), state: (L) => stateOf(L), chain: (L) => chainOf(L), doorZone: (L) => inDoorZone(L),
      call: callLift,
      press(id, ctx) { const CT = H.ops && H.ops.controls; return CT && CT.get(id) ? CT.press(id, Object.assign({ by: 'player' }, ctx || {}), { hold: false }) : null; },
      save: liftSave, load: liftLoad,
      geom: { SPOKE_D, CL_S, X_RING, X_HUB, POD_D, LEVEL_D, DOOR_ZONE, LEVEL_TOL },
      sources: { landingRequestSrc, carRequestSrc, bindingSrc, dispatchSrc, centralDispatchSrc, doorsSrc, shaftSrc, motionSrc },
    },
  };

  if (H.ops && H.ops.catalog) { defineCatalogue(); registerLifts(); if (H.ops.prog && typeof H.ops.prog.installer === 'function') H.ops.prog.installer(installLiftPrograms); }
  // Note: machine snapshot channel: the worker mirrors these rows' m fields to the main thread at the 4 Hz ops tick; every machine family registers one entry (key, rows, fields, bools, pack/unpack for row extras, extrapolate, onApply).
  (H.machineChannels = H.machineChannels || []).push({
    key: 'lifts', rows: lifts, fields: ['x', 'v', 'a', 'tq', 'brake', 'door', 'hatch', 'ring', 'hub', 'time', 'trips', 'supply', 'gear'], bools: ['supply', 'gear'],
    pack: () => ({ target: lifts.map((L) => L.target), service: lifts.map((L) => L.service), pending: pending.map((p) => Object.assign({}, p)) }),
    unpack(x) {
      if (x.target) lifts.forEach((L, i) => { L.target = x.target[i]; });
      if (x.service) lifts.forEach((L, i) => { L.service = x.service[i]; });
      if (x.pending) pending.splice(0, pending.length, ...x.pending);
    },
    extrapolate(row, base, h) { if (base.x !== undefined) row.m.x = base.x + base.v * h + 0.5 * base.a * h * h; },
  });

  H.addModule({
    name: 'ops-bind',
    order: 97,
    label: 'Binding station equipment',
    init() {
      if (!H.ops) return;
      H.ops.onTick('record', panelPower, 80, 'panel-power');
      H.ops.onTick('record', sampleRobots, 85, 'robot-sample');
      if (H.ops.native && H.ops.native.declare) {
        H.ops.native.declare('record:panel-power', 'runtime', 'Dims in-world display panels whose area has no supply (rendering of the power model).', 'c12-lifts');
        H.ops.native.declare('record:robot-sample', 'runtime', 'Samples robot positions from the services model for rendering; no decisions.', 'c12-lifts');
      }
      try { rob.meshes = mkRobotMeshes(); mkHatches(); if (rob.meshes && H.phys && H.phys.addWall) H.phys.addWall('ops-robots', robotWall); } catch (e) { H.error('ops-bind robots', e); }
      wrapEnv();
    },
    lateInit() {
      if (!H.ops) return;
      // Note: the transport host declares NET_CTL through SERVICES (link status, path, reconnect) so CONTENT's network manual applies to it.
      const SV = H.ops.services;
      if (SV && typeof SV.addNetCtl === 'function') { try { SV.addNetCtl('ctl.transport', { up: 'net.sector.1', sector: 0 }); } catch (e) { H.warn('ops-bind: addNetCtl failed: ' + e.message); } }
      wrapEnv();
    },
    update() { wrapEnv(); drawRobots(); },
  });
  // Note: the lift plant runs headless too: machine physics (unless 60-elevators clocks it in physics substeps), sensors, arrivals, supply and persistence.
  H.addModule({
    name: 'ops-lifts',
    order: 96,
    headless: true,
    label: 'Starting the lift machines',
    init() {
      if (!H.ops) return;
      H.ops.onTick('process', processTick, 45, 'lift-machines');
      H.ops.onTick('sense', senseLifts, 40, 'lift-sense');
      const ND = H.ops.native && H.ops.native.declare;
      if (ND) {
        ND('process:lift-machines', 'physics', 'Integrates lift car travel from motor torque (slew-limited), inertia, friction, spring brake, buffers and the overspeed governor, and moves car doors, hatches and pressure doors at their operator speeds; headless only (60-elevators clocks it in physics substeps).', 'c12-lifts');
        ND('sense:lift-sense', 'sensor', 'Reads drive supply, the door-zone docking sensor and dwell timer, reports ARRIVAL completion when the car is docked at the called landing, rescue-drive diagnostics and the machine power draw; no decisions.', 'c12-lifts');
      }
      H.ops.persist.register('lifts', { save: liftSave, load: liftLoad });
    },
    lateInit() { if (H.ops) attachPower(); },
  });
})();
} catch (e) { __halcyonFileError("89-ops-bind.js", e); } }
