'use strict';
/* ==== 89a-ops-belts.js ==== */
window.__halcyonFile = "89a-ops-belts.js";
{ try {
// Note: powered middle-lane belts (C-031, G15): one BELT_CTL unit per row of H.C.BELTS (derived data, never typed here), its BELT_DRV drive, controls, power, persistence and installed programs.
(() => {
  const C = H.C;
  const has = (o, k) => !!(o && typeof o[k] === 'function');
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const O = H.ops;
  if (!O || !O.catalog || !C.BELTS) return;
  const B = C.BELT;
  const CIRC = C.TAU * C.R_FLOOR;
  const units = [];
  const byId = new Map();
  let ctlOk = true, loadsAttached = false;
  const STEP_NAMES = ['quarter', 'half', 'three_quarter', 'full'];
  const STEP_LEGEND = ['25 %', '50 %', '75 %', '100 %'];
  const stepFrac = (name) => { const i = STEP_NAMES.indexOf(name); return i < 0 ? 1 : B.speedSteps[i]; };
  const refs = ['BELT-SERVICE'];
  const refId = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.id || v.ref || v.value : null);
  const valOf = (v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : v && (v.v !== undefined ? v.v : v.value !== undefined ? v.value : v.w !== undefined ? v.w : v.ref));

  // ------------------------------------------------------------ catalogue
  function defineCatalogue() {
    O.catalog.define({
      code: 'BELT_CTL', version: 1,
      title: 'Middle-lane belt unit',
      doc: 'One powered belt unit of the middle lane: one half of the lane between two interruptions (spoke obstacle or sector isolation gate). The controller program decides when it runs; the drive stops by itself on loss of supply, loss of the controller host, a jam, or the hardwired emergency stop (which no program can override or clear: only the local RESET key does).',
      members: {
        start: { kind: 'op', params: {}, result: 'OP<BELT_RUN>', cap: ['routine', 'transport'], doc: 'Release the stop latch and request running (at the requested speed; in remote reference the unit then runs until the controller program stops it).' },
        stop: { kind: 'op', params: {}, result: 'OP<BELT_STOP>', cap: ['routine', 'transport'], doc: 'Latch the unit stopped (service stop): the drive brakes at the service rate and stays stopped until start.' },
        reference: { kind: 'setting', type: 'ENUM', values: ['remote', 'local'], cap: 'transport', doc: 'remote: the controller program decides when the unit runs (run_request); local: the unit runs at the requested speed (hand operation).' },
        run_request: { kind: 'setting', type: 'ENUM', values: ['run', 'stop'], cap: 'transport', doc: 'Remote reference: run or stop request of the controller program. Ignored while the stop latch is set or the unit is tripped.' },
        speed_step: { kind: 'setting', type: 'ENUM', values: STEP_NAMES, cap: 'transport', doc: 'Requested speed as a fraction of the nominal belt speed: quarter, half, three_quarter or full. Limited by the machine; the program cannot exceed nominal.' },
        state: { kind: 'obs', type: 'ENUM', values: ['stopped', 'starting', 'running', 'stopping', 'estop', 'tripped', 'unpowered'], doc: 'Unit state.' },
        speed: { kind: 'obs', type: 'SPEED', unit: 'm/s', doc: 'Belt surface speed relative to the floor.' },
        commanded_speed: { kind: 'obs', type: 'SPEED', unit: 'm/s', doc: 'Speed the drive is asked for (0 while stopped).' },
        direction: { kind: 'obs', type: 'TEXT', doc: 'Travel direction of the unit (toward which spoke); fixed by the lane half, there is no reversal.' },
        supply: { kind: 'obs', type: 'BOOL', doc: 'Drive supply present at the unit.' },
        load: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Drive load, percent of rated.' },
        blocked: { kind: 'obs', type: 'BOOL', doc: 'The downstream gate refuses to open (interlock, membrane, closed mode or no power): the controller program stops the unit.' },
        occupied: { kind: 'obs', type: 'BOOL', doc: 'Motion detector at the unit entry: a person or robot is on the unit or within the detector lead.' },
        idle: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Time since the motion detector last saw anything.' },
        jam: { kind: 'obs', type: 'BOOL', doc: 'The belt is jammed or seized (damage).' },
        tripped: { kind: 'obs', type: 'BOOL', tripTitle: 'BELT TRIP', doc: 'The unit is held stopped by a protective trip: jam, seized drive or emergency stop.' },
        estop: { kind: 'obs', type: 'BOOL', doc: 'The hardwired emergency stop is latched; it is cleared only by the local RESET key.' },
        control_source: { kind: 'obs', type: 'ENUM', values: ['remote', 'local'], doc: 'Reference in force.' },
        latched: { kind: 'obs', type: 'BOOL', doc: 'The service stop latch is set.' },
        run: { kind: 'obs', type: 'BOOL', doc: 'The unit is requested to run (latch released and either local reference or a run request).' },
      },
    });
    O.catalog.define({
      code: 'BELT_DRV', version: 1,
      title: 'Middle-lane belt drive',
      doc: 'Observations of the drive of a belt unit: drive request, spring brake and contactor. The belt moves only through the drive; the spring brake applies when the contactor opens or supply or the controller host is lost.',
      members: {
        drive_request: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Requested drive output, percent of nominal speed.' },
        speed: { kind: 'obs', type: 'SPEED', unit: 'm/s', doc: 'Belt speed.' },
        acceleration: { kind: 'obs', type: 'ACCEL', unit: 'm/s2', doc: 'Belt acceleration (negative while braking).' },
        brake_release: { kind: 'obs', type: 'BOOL', doc: 'The spring brake is lifted.' },
        contactor: { kind: 'obs', type: 'ENUM', values: ['closed', 'open'], doc: 'Motor contactor; opens on loss of supply or host, a trip or the emergency stop.' },
        supply: { kind: 'obs', type: 'BOOL', doc: 'Mains drive supply present.' },
        safety_chain: { kind: 'obs', type: 'BOOL', doc: 'Hardwired chain (emergency stop series contact, drive protection) closed.' },
      },
    });
    const dd = (code, title, semantics, causes) => O.diag.define({ code, owner: 'c31-belts', title, reporter: 'belt unit', semantics, causes, refs });
    dd('E-BLT-0101', 'belt tripped', 'The unit stopped by a protective trip (jam or seized drive).', ['impact or debris in the belt', 'drive damage']);
    dd('E-BLT-0102', 'emergency stop', 'A hardwired emergency stop was pressed; the unit brakes at the emergency rate and stays stopped until the local RESET key is pressed.', ['emergency stop pull station pressed', 'emergency stop key at a unit end']);
    dd('E-BLT-0103', 'belt controller unavailable', 'The transport controller host is not running: the drive brakes natively.', ['ctl.transport unpowered']);
    dd('E-BLT-0104', 'drive supply lost', 'The drive supply was lost while the unit ran: the spring brake stopped it.', ['breaker open, tripped or shed', 'bus dead']);
  }

  // ------------------------------------------------------------ machines
  const posOf = (row) => { const th = row.mid / C.R_FLOOR, r = C.R_FLOOR - 0.5; return [r * Math.cos(th), row.y, r * Math.sin(th)]; };
  const spokeName = (row) => (row.dir > 0 ? C.SPOKE_LABELS[(row.span + 1) % C.N_SPOKES] : C.SPOKE_LABELS[row.span]);
  function mkUnit(row) {
    return {
      id: row.id, row, nominal: B.speed, kW: B.kWperM * row.len,
      m: {
        v: 0, a: 0, brake: 1, supply: true, estop: false, jam: false, cond: 1, nTrips: 0, latch: false, runReq: 'stop', ref: 'remote', step: 'full',
        occupied: false, lastMotion: -1e9, load: 0, blocked: false,
      },
      power: null, estops: [], raised: { trip: false, stop: false, supply: false }, wasRunning: false,
    };
  }
  const runCmd = (m) => !m.latch && !m.estop && !m.jam && (m.ref === 'local' || m.runReq === 'run');
  const target = (U) => (runCmd(U.m) ? U.nominal * stepFrac(U.m.step) : 0);
  const tripped = (m) => m.estop || m.jam;
  // Note: one physics substep (h s): torque-limited acceleration, service, fail-safe and emergency braking; speed never reverses.
  function step(U, h) {
    const m = U.m;
    const enabled = m.supply && ctlOk && !tripped(m) && m.cond > 0;
    const vt = enabled ? target(U) : 0;
    let dv = 0;
    if (m.v < vt) dv = Math.min(B.accelUp * h, vt - m.v);
    else if (m.v > vt) {
      const brake = tripped(m) ? B.brakeEstop : !enabled ? B.brakeFailSafe : B.brakeService;
      dv = -Math.min(brake * h, m.v - vt);
    }
    const v0 = m.v;
    m.v = Math.max(0, m.v + dv);
    m.a = (m.v - v0) / h;
    m.brake = m.v > 0 && enabled && vt > 0 ? 0 : 1;
  }
  const stateOf = (U) => {
    const m = U.m;
    if (m.estop) return 'estop';
    if (m.jam) return 'tripped';
    if (!m.supply && m.v === 0) return 'unpowered';
    const vt = target(U);
    if (m.v > 0 && vt <= 0) return 'stopping';
    if (m.v > 0 && Math.abs(m.v - vt) > 0.05) return vt > m.v ? 'starting' : 'stopping';
    return m.v > 0 ? 'running' : vt > 0 ? 'starting' : 'stopped';
  };

  function readUnit(U, field) {
    const m = U.m, src = U.id + '.' + field, t = O.clock.t;
    switch (field) {
      case 'state': return O.sample(stateOf(U), src);
      case 'speed': return O.sample(O.qty('SPEED', m.v, 'm/s'), src);
      case 'commanded_speed': return O.sample(O.qty('SPEED', m.supply && ctlOk && !tripped(m) ? target(U) : 0, 'm/s'), src);
      case 'direction': return O.sample('toward Spoke ' + spokeName(U.row), src);
      case 'supply': return O.sample(!!m.supply, src);
      case 'load': return O.sample(O.qty('FRACTION', 100 * m.load, '%'), src);
      case 'blocked': return O.sample(!!m.blocked, src);
      case 'occupied': return O.sample(!!m.occupied, src);
      case 'idle': return O.sample(O.qty('DURATION', Math.min(1e4, Math.max(0, t - m.lastMotion)), 's'), src);
      case 'jam': return O.sample(!!m.jam, src);
      case 'tripped': return O.sample(tripped(m), src);
      case 'estop': return O.sample(!!m.estop, src);
      case 'control_source': return O.sample(m.ref, src);
      case 'latched': return O.sample(!!m.latch, src);
      case 'run': return O.sample(runCmd(m), src);
      case 'reference': return O.sample(m.ref, src);
      case 'run_request': return O.sample(m.runReq, src);
      case 'speed_step': return O.sample(m.step, src);
      default: return O.sample(null, src, 'none', -Infinity);
    }
  }
  function readDrive(U, field) {
    const m = U.m, src = U.id + '.drive.' + field;
    switch (field) {
      case 'drive_request': return O.sample(O.qty('FRACTION', 100 * (m.supply && ctlOk && !tripped(m) ? target(U) / U.nominal : 0), '%'), src);
      case 'speed': return O.sample(O.qty('SPEED', m.v, 'm/s'), src);
      case 'acceleration': return O.sample(O.qty('ACCEL', m.a, 'm/s2'), src);
      case 'brake_release': return O.sample(m.brake < 1, src);
      case 'contactor': return O.sample(m.supply && ctlOk && !tripped(m) ? 'closed' : 'open', src);
      case 'supply': return O.sample(!!m.supply, src);
      case 'safety_chain': return O.sample(!m.estop && !m.jam, src);
      default: return O.sample(null, src, 'none', -Infinity);
    }
  }
  function setUnit(U, name, value, op) {
    const m = U.m, v = valOf(value);
    const bad = (detail) => { if (op) O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail } }); };
    const ok = (note) => { if (op) O.op.update(op, { status: 'done', result: v, note }); };
    if (name === 'reference') { if (v !== 'remote' && v !== 'local') return bad('reference must be remote or local'); m.ref = v; return ok('reference ' + v); }
    if (name === 'run_request') { if (v !== 'run' && v !== 'stop') return bad('run_request must be run or stop'); m.runReq = v; return ok('run request ' + v); }
    if (name === 'speed_step') { if (!STEP_NAMES.includes(v)) return bad('speed_step must be one of ' + STEP_NAMES.join(', ')); m.step = v; return ok('speed step ' + v); }
    bad('no setting ' + name);
  }

  // ------------------------------------------------------------ registration
  function registerUnits() {
    for (const row of C.BELTS) {
      const U = mkUnit(row);
      units.push(U); byId.set(row.id, U);
      const area = 'ring.s' + (row.sector + 1), room = row.label;
      const loc = { area, room, pos: posOf(row) };
      O.equip.add({
        id: row.id, label: row.label, kind: 'belt', subsystem: 'transport', host: 'ctl.transport', location: loc,
        interfaces: [{ code: 'BELT_CTL', version: 1 }], groups: ['transport.belts'],
        impl: {
          alive: () => ctlOk,
          read: (field) => readUnit(U, field),
          set(name, value, op) { setUnit(U, name, value, op); },
          call(member, args, op) {
            const m = U.m;
            if (!ctlOk) { const d = O.diag.raise({ code: 'E-BLT-0103', device: row.id, detail: 'transport controller host not running' }); O.op.update(op, { status: 'rejected', error: { code: 'E-BLT-0103', detail: d.detail, diag: d.id } }); return; }
            if (member === 'start') { m.latch = false; m.runReq = 'run'; m.lastMotion = Math.max(m.lastMotion, O.clock.t - 0); O.op.update(op, { status: 'done', note: row.id + ' start requested' }); return; }
            if (member === 'stop') { m.latch = true; m.runReq = 'stop'; O.op.update(op, { status: 'done', note: row.id + ' stop latched' }); return; }
            O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } });
          },
          inspect: () => ({ state: stateOf(U), speed: U.m.v.toFixed(2) + ' m/s', supply: U.m.supply ? 'supplied' : 'no drive supply', reference: U.m.ref, latch: U.m.latch ? 'stop latched' : 'released', estop: U.m.estop ? 'LATCHED (local RESET)' : 'clear', condition: (100 * U.m.cond).toFixed(0) + ' %' }),
          // Note: damage lowers the condition; a hard hit jams or seizes the belt (held stopped until RESET with a repaired drive).
          damage(hit) {
            const sev = +hit || (hit && hit.severity) || 0;
            U.m.cond = Math.max(0, U.m.cond - sev);
            if (sev >= 0.3 || U.m.cond < 0.5) { U.m.jam = true; return 'belt jammed'; }
            return U.m.cond < 1 ? 'belt worn, ' + (100 * U.m.cond).toFixed(0) + ' % condition' : 'no effect';
          },
        },
      });
      O.equip.add({
        id: row.id + '.drive', label: row.label + ' drive', kind: 'drive', subsystem: 'transport', host: 'ctl.transport', location: { area, room: room + ' · drive', pos: loc.pos },
        interfaces: [{ code: 'BELT_DRV', version: 1 }], groups: ['transport.drives'],
        impl: { alive: () => true, read: (f) => readDrive(U, f), set() {}, inspect: () => ({ supply: U.m.supply ? 'mains' : 'none', brake: U.m.brake >= 1 ? 'applied' : 'lifted' }) },
      });
      O.net.edge({ a: row.id, b: 'ctl.transport', kind: 'data' });
      O.net.edge({ a: row.id + '.drive', b: 'ctl.transport', kind: 'data' });
      registerControls(U);
    }
  }

  // Note: pull stations along the lane edge: n = ceil(len / spacing) evenly spaced, so every point of the edge lies within spacing/2 of one.
  const estopCount = (row) => Math.ceil(row.len / B.estopSpacing);
  const estopPos = (row, k) => row.s0 + row.len * (k + 0.5) / estopCount(row);
  // Note: control ids of a unit; 95-ops-controls generates the stations from the same list.
  const ctlIds = (row) => ({
    service: row.id + '.service_switch', start: row.id + '.start_button', stop: row.id + '.stop_button', speed: row.id + '.speed_switch', reset: row.id + '.estop_reset',
    estops: Array.from({ length: estopCount(row) }, (_, k) => row.id + '.estop_' + (k + 1)).concat([row.id + '.estop_end']),
  });
  function registerControls(U) {
    const CT = O.controls;
    if (!CT || typeof CT.add !== 'function') return;
    const row = U.row, ids = ctlIds(row), name = row.label;
    const common = { subsystem: 'transport', docTerminal: 'doc.ops', progTerminal: 'term.transport.prog', area: 'ring.s' + (row.sector + 1), room: name, bus: row.bus };
    const add = (d) => { try { CT.add(Object.assign({}, common, d)); } catch (e) { H.warn('ops-belts: control ' + d.id + ': ' + e.message); } };
    add({ id: ids.service, label: name + ' · service switch', kind: 'selector', values: ['OFF', 'AUTO', 'HAND'], initial: 'AUTO', host: 'ctl.transport' });
    add({ id: ids.start, label: name + ' · start', kind: 'button', host: 'ctl.transport' });
    add({ id: ids.stop, label: name + ' · stop', kind: 'button', host: 'ctl.transport' });
    add({ id: ids.speed, label: name + ' · speed request', kind: 'selector', values: STEP_LEGEND, initial: '100 %', host: 'ctl.transport' });
    // Note: hardwired like the gate release: no host, no supply needed, no program or binding path; a native handler acts on the machine itself.
    add({ id: ids.reset, label: name + ' · emergency stop RESET (local)', kind: 'button', host: null, powered: () => true, guard: true });
    for (const id of ids.estops) add({ id, label: name + ' · EMERGENCY STOP' + (id.endsWith('_end') ? ' (unit end)' : ' pull station'), kind: 'button', host: null, powered: () => true });
    for (const id of ids.estops) {
      O.events.subscribe(id, 'PRESSED', (ev) => estop(U, id, ev), { id: 'native.belt_estop.' + id, kind: 'native', order: 10 });
    }
    O.events.subscribe(ids.reset, 'PRESSED', (ev) => resetUnit(U, ev), { id: 'native.belt_reset.' + ids.reset, kind: 'native', order: 10 });
  }
  function estop(U, cid, ev) {
    const m = U.m;
    if (!m.estop) {
      m.estop = true; m.nTrips++;
      O.diag.raise({ code: 'E-BLT-0102', device: U.id, detail: 'emergency stop pressed at ' + cid.slice(U.id.length + 1) + ' at ' + O.clock.fmt() });
    }
    return null;
  }
  function resetUnit(U, ev) {
    const m = U.m;
    m.estop = false;
    if (m.jam && m.cond >= 0.3) m.jam = false;
    m.runReq = 'stop';
    return null;
  }

  // ------------------------------------------------------------ power
  function attachPower() {
    const P = O.power;
    if (!has(P, 'attach')) return;
    for (const U of units) {
      try { U.power = P.attach(U.id, { bus: U.row.bus, kW: U.kW, priority: B.priority, circuit: 'belts', ratingKW: 1.6 * U.kW }); } catch (e) { H.warn('ops-belts: ' + U.id + ' power attach failed: ' + e.message); }
    }
    loadsAttached = true;
  }
  const pw = (a) => { if (!a || !has(a, 'powered')) return true; try { return !!a.powered(); } catch (e) { return true; } };

  // ------------------------------------------------------------ sense: supply, motion detection, demand
  // Note: detectors: the player (position synced from the main thread) and robots that report a lane position (y, arcS).
  function detectors() {
    const out = [];
    const p = H.player;
    if (p && p.pos && (p.zone === undefined || p.zone === C.ZONE_RING)) {
      const rho = Math.hypot(p.pos[0], p.pos[2]);
      if (Math.abs(rho - C.R_FLOOR) < 2.5) { let th = Math.atan2(p.pos[2], p.pos[0]); if (th < 0) th += C.TAU; out.push({ s: th * C.R_FLOOR, y: p.pos[1] }); }
    }
    const R = O.robots;
    if (R && has(R, 'list')) { try { for (const r of R.list()) if (Number.isFinite(r.arcS) && Number.isFinite(r.laneY)) out.push({ s: r.arcS, y: r.laneY }); } catch (e) { /* Note: no robot positions this tick. */ } }
    return out;
  }
  const wrap = (x) => ((x % CIRC) + CIRC) % CIRC;
  function senseUnits() {
    ctlOk = O.equip.alive ? O.equip.alive('ctl.transport') !== false : true;
    const t = O.clock.t, ds = detectors();
    for (const U of units) {
      const m = U.m, row = U.row;
      m.supply = pw(U.power);
      // Note: lead zone upstream of the entry so a unit is running by the time a fast walker arrives.
      const lo = row.dir > 0 ? row.s0 - B.detectLead : row.s0, hi = row.dir > 0 ? row.s1 : row.s1 + B.detectLead;
      let occ = false;
      for (const d of ds) if (Math.sign(d.y) === Math.sign(row.y) && Math.abs(d.y) < C.LANE.passage && wrap(d.s - lo) <= hi - lo) { occ = true; break; }
      m.occupied = occ;
      if (occ) m.lastMotion = t;
      // Note: G15.4: the downstream gate leaf refuses to open (jam, no power, held closed, sealed, interlock); a healthy closed-but-ready gate is not a refusal, it opens on presence.
      let b = null;
      if (row.gateDown && has(O.atmo, 'boundary')) { try { b = O.atmo.boundary(row.gateDown); } catch (e) { b = null; } }
      // Note: a closed leaf reads sealed in the boundary view, so sealed is no refusal; a deployed membrane cassette is one (the gate collider closes with it).
      let mem = null;
      if (b && row.gateDown) { try { mem = O.atmo.boundary(row.gateDown.replace('_door_' + B.gateLeaf, '_membrane')); } catch (e) { mem = null; } }
      m.blocked = !!(b && (b.blocked || b.powered === false || b.jammed || b.interlockHeld || b.autoClosed || b.mode === 'closed' || (mem && mem.position < 0.98)));
      if (!m.supply && m.v > 0 && !U.raised.supply) { U.raised.supply = true; O.diag.raise({ code: 'E-BLT-0104', device: U.id, detail: 'drive supply lost at ' + m.v.toFixed(1) + ' m/s' }); }
      if (m.supply) U.raised.supply = false;
      if (m.jam && !U.raised.trip) { U.raised.trip = true; O.diag.raise({ code: 'E-BLT-0101', device: U.id, detail: 'belt jammed, condition ' + (100 * m.cond).toFixed(0) + ' %' }); }
      if (!m.jam) U.raised.trip = false;
      // Note: demand: none when stopped (idle belts add no load, C-001 AC3: the opening plant is unchanged), idle fraction plus quadratic in speed when running.
      const f = m.v / U.nominal;
      m.load = m.v > 0 ? B.idleFraction + (1 - B.idleFraction) * f * f : 0;
      if (U.power && has(U.power, 'setDemand')) { try { U.power.setDemand(m.v > 0 ? U.kW * m.load : 0); } catch (e) { /* Note: demand is advisory. */ } }
    }
  }
  function processTick(dt) {
    const n = 20, h = dt / n;
    for (const U of units) {
      const m = U.m;
      // Note: the supply contact is read at the moment of integration, not only in the sense phase.
      m.supply = pw(U.power);
      if (m.v === 0 && (m.estop || m.jam || m.brake >= 1) && target(U) === 0) { m.a = 0; continue; }
      for (let i = 0; i < n; i++) step(U, h);
    }
  }

  // ------------------------------------------------------------ persistence
  function save() {
    return { v: 1, units: units.map((U) => { const q = U.m; return { id: U.id, v: q.v, brake: q.brake, estop: q.estop, jam: q.jam, cond: q.cond, nTrips: q.nTrips, latch: q.latch, runReq: q.runReq, ref: q.ref, step: q.step, idle: O.clock.t - q.lastMotion }; }) };
  }
  function load(d) {
    if (!d || d.v !== 1) return;
    const t = O.clock.t;
    for (const q of d.units || []) {
      const U = byId.get(q.id); if (!U) continue;
      const m = U.m;
      for (const k of ['v', 'brake', 'cond']) if (Number.isFinite(q[k])) m[k] = q[k];
      m.nTrips = q.nTrips | 0; m.estop = !!q.estop; m.jam = !!q.jam; m.latch = !!q.latch;
      if (q.runReq === 'run' || q.runReq === 'stop') m.runReq = q.runReq;
      if (q.ref === 'remote' || q.ref === 'local') m.ref = q.ref;
      if (STEP_NAMES.includes(q.step)) m.step = q.step;
      m.lastMotion = Number.isFinite(q.idle) ? t - q.idle : -1e9;
      m.a = 0;
    }
  }

  // ------------------------------------------------------------ installed programs (the source is authoritative; ctl.transport executes it)
  const SRC = (lines) => lines.join('\n');
  // Note: OFF latches the unit stopped, AUTO follows the controller program (remote reference), HAND runs the unit at the requested speed.
  const serviceSrc = () => SRC([
    'PROCEDURE belt_service_select',
    '',
    'SETTINGS',
    '  belt   : BELT_CTL = ' + C.BELTS[0].id,
    '  choice : TEXT     = "AUTO"',
    '  limit  : DURATION = 20 s',
    '',
    'STEPS',
    '  010  IF choice = "OFF"',
    '  020    belt.stop',
    '           RESULT latch',
    '  030    WAIT  latch.done',
    '           TIMEOUT limit',
    '       ELSE',
    '  040    IF choice = "HAND"',
    '  050      SET  belt.reference',
    '             VALUE local',
    '         ELSE',
    '  060      SET  belt.reference',
    '             VALUE remote',
    '         ENDIF',
    '  070    belt.start',
    '           RESULT release',
    '  080    WAIT  release.done',
    '           TIMEOUT limit',
    '       ENDIF',
    'END',
  ]);
  const startSrc = (name, op) => SRC([
    'PROCEDURE ' + name,
    '',
    'SETTINGS',
    '  belt  : BELT_CTL = ' + C.BELTS[0].id,
    '  limit : DURATION = 20 s',
    '',
    'STEPS',
    '  010  belt.' + op,
    '         RESULT request',
    '  020  WAIT  request.done',
    '         TIMEOUT limit',
    'END',
  ]);
  const speedSrc = () => SRC([
    'PROCEDURE belt_speed_select',
    '',
    'SETTINGS',
    '  belt   : BELT_CTL = ' + C.BELTS[0].id,
    '  choice : TEXT     = "100 %"',
    '',
    'STEPS',
    '  010  IF choice = "25 %"',
    '  020    SET  belt.speed_step',
    '           VALUE quarter',
    '       ENDIF',
    '  030  IF choice = "50 %"',
    '  040    SET  belt.speed_step',
    '           VALUE half',
    '       ENDIF',
    '  050  IF choice = "75 %"',
    '  060    SET  belt.speed_step',
    '           VALUE three_quarter',
    '       ENDIF',
    '  070  IF choice = "100 %"',
    '  080    SET  belt.speed_step',
    '           VALUE full',
    '       ENDIF',
    'END',
  ]);
  // Note: AUTO logic: remote reference, motion detected or a blocked gate decide run and stop; one short step list so 36 controllers stay under the interpreter tick budget.
  const controllerSrc = (U) => SRC([
    'CONTROLLER belt_control_' + U.row.n,
    '  RATE    1 Hz',
    '',
    'SETTINGS',
    '  belt       : BELT_CTL = ' + U.id,
    '  idle_limit : DURATION = ' + B.idleStop + ' s',
    '',
    'STEPS',
    '  010  READ belt.control_source INTO source',
    '  020  READ belt.occupied INTO motion',
    '  030  READ belt.run INTO running',
    '  040  READ belt.idle INTO idle',
    '  045  READ belt.blocked INTO blocked',
    '  047  IF source = remote AND blocked AND running',
    '  048    SET belt.run_request',
    '           VALUE stop',
    '       ENDIF',
    '  050  IF source = remote AND motion AND NOT running AND NOT blocked',
    '  060    SET belt.run_request',
    '           VALUE run',
    '       ENDIF',
    '  070  IF source = remote AND NOT motion AND running AND idle > idle_limit',
    '  080    SET belt.run_request',
    '           VALUE stop',
    '       ENDIF',
    'END',
  ]);
  const bindingSrc = (name, control, event, entry) => SRC([
    'BINDING ' + name,
    '  ON      ' + control + ' ' + event,
    '  RUN     ' + entry[0],
    '            belt = ' + entry[1],
    ...(event === 'SELECTED' ? ['            choice = event.value'] : []),
    '  REPEAT  QUEUE',
    'END',
  ]);
  function installPrograms() {
    const P = O.prog;
    if (!P || typeof P.install !== 'function') return;
    const by = 'installation record (belt commissioning, C-031)';
    const inst = (id, text) => {
      try { const r = P.install({ id, name: id, host: 'ctl.transport', subsystem: 'transport', rev: 1, by, late: true, text }); if (r && r.ok === false) H.warn('ops-belts: install ' + id + ' failed'); } catch (e) { H.warn('ops-belts: install ' + id + ': ' + e.message); }
    };
    inst('belt_service_select', serviceSrc());
    inst('belt_start', startSrc('belt_start', 'start'));
    inst('belt_stop', startSrc('belt_stop', 'stop'));
    inst('belt_speed_select', speedSrc());
    for (const U of units) {
      const x = U.row.n, ids = ctlIds(U.row);
      inst('belt_' + x + '_service', bindingSrc('belt_' + x + '_service', ids.service, 'SELECTED', ['belt_service_select', U.id]));
      inst('belt_' + x + '_start', bindingSrc('belt_' + x + '_start', ids.start, 'PRESSED', ['belt_start', U.id]));
      inst('belt_' + x + '_stop', bindingSrc('belt_' + x + '_stop', ids.stop, 'PRESSED', ['belt_stop', U.id]));
      inst('belt_' + x + '_speed', bindingSrc('belt_' + x + '_speed', ids.speed, 'SELECTED', ['belt_speed_select', U.id]));
      inst('belt_control_' + x, controllerSrc(U));
    }
  }

  // ------------------------------------------------------------ lookups for the main thread (physics, visuals, checks)
  // Note: unit under (s, y): lane half by the sign of y, run by s; speed is signed along +s and extrapolated by the last acceleration.
  function at(s, y) {
    if (Math.abs(y) >= C.LANE.half) return null;
    const ss = wrap(s), sg = Math.sign(y) || -1;
    for (const U of units) if (Math.sign(U.row.y) === sg && ss >= U.row.s0 && ss < U.row.s1) return U;
    return null;
  }
  function speedOf(U, now) {
    const m = U.m, dtS = m.stamp !== undefined && now !== undefined ? Math.max(0, Math.min(0.5, (now - m.stamp) / 1000)) : 0;
    return U.row.dir * clamp(m.v + m.a * dtS, 0, U.nominal);
  }
  // Note: the lane skin (30-ring) and the floor drive read the unit machines through this alias; m.nTrips is a count and kept apart from the boolean m.trips the skin tests.
  if (H.opsBind) H.opsBind.belt = { get: (id) => byId.get(id) || null, list: units };
  H.opsBelts = { units, rows: C.BELTS, get: (id) => byId.get(id) || (Number.isFinite(id) ? units[id] : null) || null, at, speedOf, ctlIds, estopCount, estopPos, step, stateOf, target, runCmd, save, load, controllerSrc, serviceSrc, setCtlOk(v) { ctlOk = !!v; }, get ctlOk() { return ctlOk; } };

  // Note: the machine snapshot channel: the worker mirrors the fields below to the main thread at the ops tick (4 Hz); the main thread extrapolates by m.a.
  const CH = (H.machineChannels = H.machineChannels || []);
  const fields = ['v', 'a', 'brake', 'supply', 'estop', 'jam', 'cond', 'nTrips', 'occupied'];
  CH.push({
    key: 'belts', rows: units, fields, bools: ['supply', 'estop', 'jam', 'occupied'],
    onApply(row, now) { row.m.stamp = now; },
    extrapolate(row, base, h) { if (base.v !== undefined) row.m.v = clamp(base.v + base.a * h, 0, row.nominal); },
  });

  defineCatalogue();
  registerUnits();
  // Note: skipped, never thrown, when 82-ops-lang is absent (RC17-regress-1).
  if (O.prog && typeof O.prog.installer === 'function') O.prog.installer(installPrograms);

  H.addModule({
    name: 'ops-belts',
    order: 96.5,
    headless: true,
    label: 'Starting the belt units',
    init() {
      O.onTick('process', processTick, 46, 'belt-machines');
      O.onTick('sense', senseUnits, 41, 'belt-sense');
      const ND = O.native && O.native.declare;
      if (ND) {
        ND('process:belt-machines', 'physics', 'Integrates belt speed from the drive request (acceleration limit), the service, fail-safe and emergency brake rates and the spring brake; no decisions.', 'c31-belts');
        ND('sense:belt-sense', 'sensor', 'Reads drive supply, the entry motion detectors (player and robots) and the idle timer, and sets the unit power demand; no decisions.', 'c31-belts');
        for (const U of units) {
          const ids = ctlIds(U.row);
          for (const id of ids.estops) ND('event:native.belt_estop.' + id, 'mechanical', 'Hardwired emergency stop contact: latches the unit stopped (series contact in the drive safety chain); no program path.', 'c31-belts');
          ND('event:native.belt_reset.' + ids.reset, 'mechanical', 'Guarded local RESET key: clears the latched emergency stop of this unit; no program path.', 'c31-belts');
        }
      }
      O.persist.register('belts', { save, load });
    },
    lateInit() { attachPower(); },
  });
})();
} catch (e) { __halcyonFileError("89a-ops-belts.js", e); } }
