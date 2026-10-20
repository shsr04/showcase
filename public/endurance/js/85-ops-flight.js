'use strict';
/* ==== 85-ops-flight.js ==== */
window.__halcyonFile = "85-ops-flight.js";
{ try {
// Note: FLIGHT: trajectory (two-body Kepler), sun/eclipse geometry, relay contact windows (COM_PLAN), propulsion and manoeuvre planning (FLT_CTL), ballast trim, despun pointing, science observations (SCI_OBS), space environment (GCR/SPE, debris, thermal), detection instruments and the incident engine (OPS-CONTRACT.md §1, §7, §9).
(() => {
  const O = H.ops;
  const C = H.C;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI, TAU = Math.PI * 2;
  const LIGHT = 299792458;

  // ------------------------------------------------------------ declared world parameters (see notes/ops-flight.md "Model")
  // Note: GM from an assumed bulk density of 4,950 kg/m3 for the 6,000 km planet; period at 17,500 km ≈ 7.39 h, central eclipse ≈ 49 min.
  const P = {
    MU: 2.99e14,
    R_PLANET: C.PLANET_R,
    R_ATMO: C.PLANET_R + 100e3,
    R_ORBIT: C.PLANET_DIST,
    SUN_BETA: C.SUN_BETA,
    SUN_ANG: 0.00465,
    // Note: PHASE0_DEG is the D214 10:00 value used at clock boot; RELAY_A0_DEG and GATEWAY_LON0_DEG are 10:00 values rebased to world t=0 below (E-004).
    PHASE0_DEG: 150,
    PLANET_ROT_S: 16 * 3600,
    // Note: relay A: low circular equatorial relay (1,600 km altitude); the equator is the planet XZ plane (spin axis +Y).
    RELAY_R: 7.6e6,
    RELAY_A0_DEG: -150,
    GATEWAY_LAT_DEG: 15,
    GATEWAY_LON0_DEG: 0,
    GATEWAY_MASK_DEG: 15,
    // Note: the despun comms mast sits on the −Y spindle about 600 m below the ring plane; the ring blocks directions more than 110° from −Y.
    MAST_CONE_DEG: 110,
    ACQUIRE_S: 120,
    UPLINK_MBPS: 8,
    CROSSLINK_MBPS_AT_10MM: 60,
    MOON_DIST: C.MOON_DIST,
    MOON_R: C.MOON_R,
    MOON_INCL: C.MOON_INCL,
    // Note: ship mass budget: 1.5 Mt ring (light case) + 0.25 Mt spindle, tail and tank farm structure + propellant.
    DRY_KG: 1.75e9,
    PROP0_KG: 9.0e6,
    // Note: two LOX/LH2 clusters on the spin axis: aft (−Y, pushes +Y) and fore (+Y spindle, pushes −Y), 2 × 250 kN each.
    THRUST_N: 5.0e5,
    ISP_S: 450,
    BURN_KW: 900,
    // Note: without cryocooler power the LH2/LOX tank farm boils off about 0.1 % of its content per day.
    BOILOFF_PER_DAY: 0.001,
    STANDBY_KW: 550,
    MAX_BURN_S: 3 * 3600,
    SETUP_S: 120,
    ACCEL_LIMIT_G: 1e-4,
    TRIM_KW: 400,
    TRIM_RATE_MM_S: 1.5,
    LIFT_CAB_KG: 12000,
    SPINDLE_M: 600,
    MOUNT_KW: 60,
    SLEW_DEG_S: 0.25,
    TELESCOPE_KW: 22,
    DETECTOR_HEAT_KW: 4,
    FOR_DEG: 110,
    SUN_KEEPOUT_DEG: 25,
    // Note: environment: free-space GCR 77 uSv/h (1.84 mSv/d MSL/RAD) scaled by the geomagnetic cutoff 14.5 GV / L^2.
    GCR_FREE_USVH: 77,
    SPE_USVH_PER_PFU: 30,
    RADAR_RANGE_KM: 300,
    RADAR_MIN_MM: 100,
  };
  const V_ORBIT = Math.sqrt(P.MU / P.R_ORBIT);
  const VE = P.ISP_S * 9.80665;

  // ------------------------------------------------------------ vectors
  const v = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    ang: (a, b) => Math.acos(Math.max(-1, Math.min(1, v.dot(v.norm(a), v.norm(b))))),
  };
  const SUN = [Math.cos(P.SUN_BETA), Math.sin(P.SUN_BETA), 0];
  const AXIS = [0, 1, 0];
  const MAST = [0, -1, 0];

  // ------------------------------------------------------------ Kepler two-body propagation
  // Note: elements from a state vector (elliptic only; manoeuvres here are metres per second on a 4.1 km/s orbit).
  function elements(r, vel) {
    const rm = v.len(r), v2 = v.dot(vel, vel);
    const h = v.cross(r, vel);
    let a = 1 / (2 / rm - v2 / P.MU);
    if (!(a > 0)) a = rm;
    const ev = v.sub(v.scale(v.cross(vel, h), 1 / P.MU), v.scale(r, 1 / rm));
    let e = v.len(ev);
    if (e > 0.95) e = 0.95;
    const p = e > 1e-10 ? v.scale(ev, 1 / v.len(ev)) : v.scale(r, 1 / rm);
    const q = v.norm(v.cross(h, p));
    const nu = Math.atan2(v.dot(r, q), v.dot(r, p));
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    return { a, e, p, q, M0: E - e * Math.sin(E), n: Math.sqrt(P.MU / (a * a * a)) };
  }
  function kepler(el, dt) {
    const M = el.M0 + el.n * dt, e = el.e;
    let E = M + e * Math.sin(M);
    for (let i = 0; i < 12; i++) { const f = E - e * Math.sin(E) - M; E -= f / (1 - e * Math.cos(E)); if (Math.abs(f) < 1e-13) break; }
    const cE = Math.cos(E), sE = Math.sin(E), b = el.a * Math.sqrt(1 - e * e);
    const r = v.add(v.scale(el.p, el.a * (cE - e)), v.scale(el.q, b * sE));
    const k = el.n / (1 - e * cE);
    const vel = v.add(v.scale(el.p, -el.a * sE * k), v.scale(el.q, b * cE * k));
    return { r, v: vel };
  }

  // ------------------------------------------------------------ trajectory state
  const traj = {
    t0: 0,
    r0: null,
    v0: null,
    el: null,
    rev: 0,
    massKg: P.DRY_KG + P.PROP0_KG,
    propKg: P.PROP0_KG,
    dvTotal: 0,
  };
  function initTrajectory(phaseDeg) {
    const ph = phaseDeg * D2R, th = ph + Math.PI;
    traj.t0 = O.clock.t;
    traj.r0 = [P.R_ORBIT * Math.cos(th), P.R_ORBIT * Math.sin(th), 0];
    traj.v0 = [-V_ORBIT * Math.sin(th), V_ORBIT * Math.cos(th), 0];
    traj.el = elements(traj.r0, traj.v0);
    traj.rev++;
  }
  function stateAt(t) { return kepler(traj.el, t - traj.t0); }
  function reEpoch(t, r, vel) { traj.t0 = t; traj.r0 = r; traj.v0 = vel; traj.el = elements(r, vel); }
  // Note: orbit phase in the 05-time convention: angle of the planet direction seen from the ship in the orbit (XY) plane.
  const phaseOf = (r) => Math.atan2(-r[1], -r[0]);
  const period = () => TAU / traj.el.n;

  // ------------------------------------------------------------ sun, shadow, moon, relay, gateway
  // Note: conical umbra/penumbra of the planet; returns the sunlit fraction 0..1.
  function sunFrac(r) {
    const d = v.dot(r, SUN);
    if (d >= 0) return 1;
    const perp = v.len(v.sub(r, v.scale(SUN, d)));
    const behind = -d;
    const umbra = P.R_PLANET - behind * Math.tan(P.SUN_ANG), pen = P.R_PLANET + behind * Math.tan(P.SUN_ANG);
    if (perp <= umbra) return 0;
    if (perp >= pen) return 1;
    return (perp - umbra) / (pen - umbra);
  }
  // Note: E-004 epoch shift in seconds (see H.C.RUN_EPOCH_SHIFT_S).
  const EPOCH_SHIFT_S = C.RUN_EPOCH_SHIFT_S;
  const nMoon = Math.sqrt(P.MU / Math.pow(P.MOON_DIST, 3));
  // Note: PLOT: Thalia's initial orbital phase is a scenario parameter (content.scenario.thaliaPhase0, rad); runs without it keep 0.9.
  function moonPh0() { const s = O.content && O.content.scenario; return s && typeof s === 'object' && Number.isFinite(s.thaliaPhase0) ? s.thaliaPhase0 : 0.9; }
  function moonPos(t) {
    // Note: thaliaPhase0 is Thalia's phase at the former D214 10:00 epoch, so world t is offset by the epoch shift.
    const ph = moonPh0() + nMoon * (t + EPOCH_SHIFT_S);
    return [Math.cos(ph) * P.MOON_DIST, Math.sin(ph) * Math.cos(P.MOON_INCL) * P.MOON_DIST, Math.sin(ph) * Math.sin(P.MOON_INCL) * P.MOON_DIST];
  }
  const nRelay = Math.sqrt(P.MU / Math.pow(P.RELAY_R, 3));
  const wPlanet = TAU / P.PLANET_ROT_S;
  // Note: E-004: world t=0 now is D214 10:04:59, so the t=0 phases carry H.C.RUN_EPOCH_SHIFT_S of motion and orbit, eclipses, passes and windows keep their ship-clock times.
  P.RELAY_A0_DEG += nRelay * EPOCH_SHIFT_S * R2D;
  P.GATEWAY_LON0_DEG += wPlanet * EPOCH_SHIFT_S * R2D;
  const relay = { alive: true, damage: 0 };
  function relayPos(t) { const a = P.RELAY_A0_DEG * D2R + nRelay * t; return [P.RELAY_R * Math.cos(a), 0, -P.RELAY_R * Math.sin(a)]; }
  function gatewayPos(t) {
    const la = P.GATEWAY_LAT_DEG * D2R, b = P.GATEWAY_LON0_DEG * D2R + wPlanet * t;
    return [P.R_PLANET * Math.cos(la) * Math.cos(b), P.R_PLANET * Math.sin(la), -P.R_PLANET * Math.cos(la) * Math.sin(b)];
  }
  // Note: true when the straight segment a→b clears the planet plus a 100 km atmosphere margin.
  function lineOfSight(a, b) {
    const d = v.sub(b, a), L = v.len(d), u = v.scale(d, 1 / L);
    const tc = Math.max(0, Math.min(L, -v.dot(a, u)));
    return v.len(v.add(a, v.scale(u, tc))) > P.R_ATMO;
  }
  // Note: instantaneous contact geometry at world time t on the current trajectory.
  function geometry(t, st) {
    const s = st || stateAt(t);
    const rr = relayPos(t), g = gatewayPos(t);
    const rg = v.sub(rr, g), gl = v.len(rg);
    const el = Math.asin(v.dot(rg, g) / (gl * P.R_PLANET)) * R2D;
    const d = v.sub(rr, s.r), range = v.len(d);
    const mast = v.ang(d, MAST) * R2D;
    const los = lineOfSight(s.r, rr);
    const pass = el >= P.GATEWAY_MASK_DEG;
    const up = pass ? P.UPLINK_MBPS * Math.min(1, 0.35 + Math.sin(el * D2R)) : 0;
    const cross = Math.min(80, P.CROSSLINK_MBPS_AT_10MM * Math.pow(1e7 / range, 2));
    const ok = pass && los && mast <= P.MAST_CONE_DEG && relay.alive;
    return { t, pass, los, mastDeg: mast, elevationDeg: el, rangeKm: range / 1000, gatewayRangeKm: gl / 1000, delayMs: ((gl + range) / LIGHT) * 1000, rateMbps: ok ? Math.min(up, cross) : 0, ok };
  }

  // ------------------------------------------------------------ eclipse timing on the current trajectory
  let eclCache = null;
  function eclipseTiming(t) {
    if (eclCache && eclCache.rev === traj.rev && t >= eclCache.t && t < eclCache.validTo) return eclCache;
    const T = period(), step = 20;
    const lit0 = sunFrac(stateAt(t).r) > 0.5;
    const find = (from, wantLit) => {
      let prev = from;
      for (let x = from + step; x <= from + T * 1.05; x += step) {
        if ((sunFrac(stateAt(x).r) > 0.5) === wantLit) {
          let lo = prev, hi = x;
          for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if ((sunFrac(stateAt(m).r) > 0.5) === wantLit) hi = m; else lo = m; }
          return hi;
        }
        prev = x;
      }
      return null;
    };
    let entry, exit;
    if (lit0) { entry = find(t, false); exit = entry !== null ? find(entry, true) : null; } else { exit = find(t, true); entry = exit !== null ? find(exit, false) : null; }
    eclCache = { rev: traj.rev, t, validTo: Math.min(entry === null ? t + 600 : entry, exit === null ? t + 600 : exit), inEclipse: !lit0, entry, exit, lenS: lit0 && entry !== null && exit !== null ? exit - entry : null };
    return eclCache;
  }

  // ------------------------------------------------------------ contact windows (relay A passes over buoy gateway G-2)
  // Note: pass k is centred where the relay's longitude matches the gateway's; its identity does not depend on the ship's trajectory.
  const passRate = nRelay - wPlanet;
  const passCentre = (k) => (TAU * k - (P.RELAY_A0_DEG - P.GATEWAY_LON0_DEG) * D2R) / passRate;
  const passIndexAt = (t) => Math.floor((t * passRate + (P.RELAY_A0_DEG - P.GATEWAY_LON0_DEG) * D2R) / TAU + 0.5);
  // Note: FINAL-INT: pass intervals depend on k only (fixed relay and gateway geometry), so each is computed once.
  const passMemo = new Map();
  function passInterval(k) {
    if (passMemo.has(k)) return passMemo.get(k);
    const r = passIntervalRaw(k);
    if (passMemo.size > 512) passMemo.clear();
    passMemo.set(k, r);
    return r;
  }
  function passIntervalRaw(k) {
    const tc = passCentre(k);
    const elAt = (t) => geometry(t, { r: [P.R_ORBIT, 0, 0] }).elevationDeg;
    if (elAt(tc) < P.GATEWAY_MASK_DEG) return null;
    const edge = (a, b) => { let lo = a, hi = b; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if ((elAt(m) >= P.GATEWAY_MASK_DEG) === (elAt(hi) >= P.GATEWAY_MASK_DEG)) hi = m; else lo = m; } return (lo + hi) / 2; };
    const span = 0.25 * TAU / passRate;
    return { k, centre: tc, start: edge(tc - span, tc), end: edge(tc + span, tc) };
  }
  // Note: G-2 is the expedition's moored buoy gateway (shelf site, lat 15°); its radio reaches relay A only (COMMS-ENDPOINTS).
  const ENDPOINT = 'buoy gateway G-2 (Calliope-3) via relay A';
  // Note: the window of pass k on the current trajectory: the longest interval inside the pass with line of sight and mast clearance.
  // Note: FINAL-INT: a pass's window is a pure function of the trajectory elements (traj.el is replaced on every re-epoch) and relay A's state; memoised per pass, returned as copies.
  const winMemo = new Map();
  let winMemoEl = null, winMemoAlive = null, winMemoRev = null;
  function windowFor(k) {
    if (winMemoEl !== traj.el || winMemoAlive !== relay.alive || winMemoRev !== traj.rev || winMemo.size > 256) { winMemo.clear(); winMemoEl = traj.el; winMemoAlive = relay.alive; winMemoRev = traj.rev; }
    let w = winMemo.get(k);
    if (!w) { w = windowForRaw(k); winMemo.set(k, w); }
    return Object.assign({}, w);
  }
  // Note: sf maps a time to the ship state; the default is the current trajectory, compareManeuver passes the post-burn one.
  function windowForRaw(k, sf) {
    sf = sf || stateAt;
    const ps = passInterval(k);
    if (!ps) return { id: 'CW-' + k, pass: k, open: null, close: null, feasible: false, reason: 'relay does not rise over the gateway', endpoint: ENDPOINT };
    const okAt = (t) => { const g = geometry(t, sf(t)); return g.los && g.mastDeg <= P.MAST_CONE_DEG; };
    let best = null, cur = null, why = { los: 0, mast: 0 };
    const step = 5;
    for (let t = ps.start; t <= ps.end + 1e-6; t += step) {
      const g = geometry(t, sf(t));
      const ok = g.los && g.mastDeg <= P.MAST_CONE_DEG;
      if (!g.los) why.los++;
      else if (g.mastDeg > P.MAST_CONE_DEG) why.mast++;
      if (ok && !cur) cur = { a: t, b: t };
      if (ok && cur) cur.b = t;
      if ((!ok || t + step > ps.end) && cur) { if (!best || cur.b - cur.a > best.b - best.a) best = cur; cur = null; }
    }
    if (!best) return { id: 'CW-' + k, pass: k, open: null, close: null, feasible: false, reason: why.los >= why.mast ? 'relay occulted by Calliope-3' : 'relay outside the comms mast field of regard', endpoint: ENDPOINT, passStart: ps.start, passEnd: ps.end };
    const refine = (inside, outside) => { let a = inside, b = outside; for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (okAt(m)) a = m; else b = m; } return a; };
    const open = best.a > ps.start ? refine(best.a, best.a - step) : ps.start;
    const close = best.b < ps.end - 1e-6 ? refine(best.b, Math.min(ps.end, best.b + step)) : ps.end;
    const mid = geometry((open + close) / 2, sf((open + close) / 2));
    const dur = close - open;
    return {
      id: 'CW-' + k, pass: k, open, close, durationS: dur, feasible: dur >= P.ACQUIRE_S && relay.alive,
      reason: !relay.alive ? 'relay A not responding' : dur < P.ACQUIRE_S ? 'shorter than receiver acquisition (' + P.ACQUIRE_S + ' s)' : null,
      endpoint: ENDPOINT, passStart: ps.start, passEnd: ps.end, rangeKm: mid.rangeKm, delayMs: mid.delayMs, rateMbps: mid.rateMbps, trajRev: traj.rev,
    };
  }
  // Note: windowsUnder is pure: it never touches the memo or the trajectory, so an alternative trajectory can be asked about without writing.
  function windowsUnder(sf, t, n, all) {
    const out = [];
    let k = passIndexAt(t) - 1;
    const horizon = t + 72 * 3600;
    while (out.length < n && passCentre(k) < horizon) {
      const w = windowForRaw(k, sf);
      k++;
      const endT = w.close !== null ? w.close : w.passEnd;
      if (endT !== undefined && endT !== null && endT <= t) continue;
      if (w.feasible || all) out.push(w);
    }
    return out;
  }
  let winCache = { rev: -1, t: -1e9, list: [] };
  function windowsFrom(t, n, all) {
    const out = [];
    let k = passIndexAt(t) - 1;
    const horizon = t + 72 * 3600;
    while (out.length < n && passCentre(k) < horizon) {
      const w = windowFor(k);
      k++;
      const endT = w.close !== null ? w.close : w.passEnd;
      if (endT !== undefined && endT !== null && endT <= t) continue;
      if (w.feasible || all) out.push(w);
    }
    return out;
  }
  function windows(n = 4, opts = {}) {
    const t = O.clock.t;
    if (opts.all) return windowsFrom(t, n, true);
    if (winCache.rev !== traj.rev || t - winCache.t > 60 || winCache.list.length < n || (winCache.list[0] && winCache.list[0].close <= t)) {
      winCache = { rev: traj.rev, t, list: windowsFrom(t, Math.max(n, 4), false) };
    }
    return winCache.list.filter((w) => w.close > t).slice(0, n).map((w) => Object.assign({}, w));
  }

  // ------------------------------------------------------------ opportunity handles (COM_PLAN next_window)
  const opps = new Map(); // Note: op id → {pass, lastRev, lastCheck}
  function oppData(w, state) {
    return { state, pass: w.pass, window: w.id, open: w.open, close: w.close, endpoint: 'comms.relay_a', relay: 'comms.relay_a', source: w.endpoint, rangeKm: w.rangeKm, delayMs: w.delayMs, rateMbps: 0, elevationDeg: null, estimateRev: traj.rev };
  }
  function updateOpportunity(id, rec, t) {
    const o = O.op.get(id);
    if (!o || O.op.finished(o)) { opps.delete(id); return; }
    if (rec.lastRev !== traj.rev || t - rec.lastCheck > 30) {
      rec.lastRev = traj.rev; rec.lastCheck = t;
      const w = windowFor(rec.pass);
      if (!w.feasible && !(o.data.state === 'open' && w.open !== null && t < w.close)) {
        o.data.state = 'unreachable';
        O.op.update(o, { status: 'failed', flags: { open: false, unreachable: true }, error: { code: 'E-PLN-0402', detail: 'contact ' + w.id + ' is no longer feasible on the current trajectory: ' + (w.reason || 'no geometry') }, note: 'unreachable: ' + (w.reason || 'no geometry') });
        O.diag.raise({ code: 'E-PLN-0402', device: 'comms.relay_a', detail: w.id + ': ' + (w.reason || 'no geometry'), op: id });
        opps.delete(id);
        return;
      }
      const dOpen = Math.abs((w.open || 0) - (o.data.open || 0)), dClose = Math.abs((w.close || 0) - (o.data.close || 0));
      if (dOpen > 1 || dClose > 1) O.op.update(o, { note: 'estimate revised: opens ' + O.clock.fmt(w.open) + ', closes ' + O.clock.fmt(w.close) });
      o.data.open = w.open; o.data.close = w.close; o.data.estimateRev = traj.rev; o.data.rangeKm = w.rangeKm; o.data.delayMs = w.delayMs;
    }
    const g = geometry(t);
    o.data.rateMbps = g.rateMbps; o.data.elevationDeg = g.elevationDeg; o.data.rangeKm = g.rangeKm; o.data.delayMs = g.delayMs;
    if (o.data.state === 'forecast' && t >= o.data.open) {
      o.data.state = 'open';
      O.op.update(o, { status: 'running', flags: { open: true, opened: true }, note: 'contact open (' + ENDPOINT + ')' });
    } else if (o.data.state === 'open' && t >= o.data.close) {
      o.data.state = 'closed';
      O.op.update(o, { status: 'done', flags: { open: false, closed: true }, note: 'contact closed' });
      opps.delete(id);
    }
  }

  // ------------------------------------------------------------ power / thermal attachments (PLANT API with fallbacks)
  const links = {};
  function attachPower(id, spec) {
    try { if (O.power && typeof O.power.attach === 'function') { const h = O.power.attach(id, spec); if (h) { links[id] = h; return h; } } } catch (e) { H.warn('ops-flight: power.attach ' + id + ' failed: ' + e.message); }
    const f = { fallback: true, spec, kW: spec.kW, powered: () => true, setDemand(kW) { f.kW = kW; } };
    links[id] = f;
    return f;
  }
  const powered = (id) => { const h = links[id]; try { return !h || !!h.powered(); } catch (e) { return false; } };
  const demand = (id, kW) => { const h = links[id]; if (h && h.setDemand) { try { h.setDemand(kW); } catch (e) { /* Note: PLANT may refuse; the load then stays at its attach value. */ } } };
  const heat = {};
  function attachHeat(id, spec) {
    try { if (O.thermal && typeof O.thermal.attach === 'function') { const h = O.thermal.attach(id, spec); if (h) { heat[id] = h; return h; } } } catch (e) { H.warn('ops-flight: thermal.attach ' + id + ' failed: ' + e.message); }
    return null;
  }

  // ------------------------------------------------------------ equipment state
  const dmg = {}; // Note: id → {severity, notes[]} for FLIGHT-owned equipment.
  const destroyed = (id) => !!(dmg[id] && dmg[id].severity >= 1);
  const alive = (id) => !destroyed(id) && powered(id);
  const settings = { thrust_limit: 100, ballast_mode: 'auto', trim_deadband: 1.0, slew_rate: P.SLEW_DEG_S };
  const burnState = { active: null, thrustN: 0, lastPowerNote: false };
  const plans = new Map(); // Note: plan op id → {burnOp}
  const burns = new Map(); // Note: burn op id → {plan, start, end, grossDv, dv, propUsed, axis}
  // Note: C12-FLIGHT: engine valve drive requests (percent of rated thrust per cluster) written by the installed burn_control program; fault = ignition-failure latch per request episode.
  const eng = { aft: 0, fore: 0, fault: { aft: false, fore: false }, burning: false, lastRev: 0 };
  const trim = { ballast: [0, 0], slosh: 0, flowLs: 0, lifts: [0, 0], req: [0, 0] };
  const mount = { target: 'deep_field', dir: [0, -1, 0], errDeg: 0, settled: true, pointOps: [] };
  const detector = { tempC: -80 };
  const obsJobs = new Map(); // Note: observation op id → job {instr, …}
  // Note: SCI_OBS instruments: the telescope integrates continuously once pointed and cold; the spin-scan imager sees a target ~3 % of each 82 s spin.
  const INSTR = {
    'science.telescope': { label: 'Observatory telescope (spindle)', targets: TARGETS_ALL(), duty: 1, qBase: 1, mbPerS: 0.08, usesMount: true, clock: 'plate' },
    'science.survey_imager': { label: 'Survey imager (spin-scan, lower hull s2)', targets: ['calliope_day', 'calliope_night', 'aurora', 'rings', 'thalia'], duty: 10 / 360, qBase: 0.55, mbPerS: 0.6, usesMount: false, clock: 'plate' },
  };
  function TARGETS_ALL() { return ['calliope_day', 'calliope_night', 'aurora', 'rings', 'thalia', 'relay_a', 'deep_field', 'solar_corona']; }
  let obsSeq = 0;
  const obsRecords = []; // Note: records written by the fallback writer (persisted here; copies live on the record objects).

  // ------------------------------------------------------------ propulsion: planning
  const DIRS = ['prograde', 'retrograde', 'radial_out', 'radial_in'];
  function dirVec(dir, s) {
    const vh = v.norm(s.v), rh = v.norm(s.r);
    return dir === 'prograde' ? vh : dir === 'retrograde' ? v.scale(vh, -1) : dir === 'radial_out' ? rh : v.scale(rh, -1);
  }
  const accel = (mass, limitPct) => (P.THRUST_N * Math.max(0, Math.min(100, limitPct)) / 100) / mass;
  // Note: best alignment of the fixed ±Y thrust axis with the requested direction over the next orbit; returns {tc, sign, cos}.
  function bestAlignment(dir, from) {
    const T = period();
    // Note: the axis aligns twice per orbit (once per cluster); take the earliest sample within 0.2 % of the best.
    const samples = [];
    for (let x = from; x <= from + T; x += 30) { const c = v.dot(AXIS, dirVec(dir, stateAt(x))); samples.push({ tc: x, sign: c >= 0 ? 1 : -1, cos: Math.abs(c) }); }
    const cmax = Math.max(...samples.map((x) => x.cos));
    let best = samples.find((x) => x.cos >= cmax - 0.002);
    // Note: climb to the local maximum from that sample.
    let i = samples.indexOf(best);
    while (i + 1 < samples.length && samples[i + 1].cos >= samples[i].cos) i++;
    best = Object.assign({}, samples[i]);
    let lo = best.tc - 30, hi = best.tc + 30;
    for (let i = 0; i < 30; i++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      const f = (x) => Math.abs(v.dot(AXIS, dirVec(dir, stateAt(x))));
      if (f(m1) < f(m2)) lo = m1; else hi = m2;
    }
    best.tc = (lo + hi) / 2;
    best.cos = Math.abs(v.dot(AXIS, dirVec(dir, stateAt(best.tc))));
    return best;
  }
  // Note: simulate a burn on a copy of the trajectory in 10 s steps; returns effective Δv, propellant and the resulting orbit.
  function simulateBurn(start, dur, sign, dir, limitPct) {
    let t = start, s = stateAt(start), m = traj.massKg, eff = 0, prop = 0;
    const step = 10;
    let el = null;
    while (t < start + dur - 1e-6) {
      const h = Math.min(step, start + dur - t);
      const a = accel(m, limitPct);
      const dvv = v.scale(AXIS, sign * a * h);
      eff += v.dot(dvv, dirVec(dir, s));
      s = { r: s.r, v: v.add(s.v, dvv) };
      m -= (P.THRUST_N * limitPct / 100 / VE) * h;
      prop += (P.THRUST_N * limitPct / 100 / VE) * h;
      el = elements(s.r, s.v);
      s = kepler(el, h);
      t += h;
    }
    el = elements(s.r, s.v);
    return { eff, prop, endState: s, endT: start + dur, periodS: TAU / el.n, periKm: (el.a * (1 - el.e) - P.R_PLANET) / 1000, apoKm: (el.a * (1 + el.e) - P.R_PLANET) / 1000, e: el.e };
  }
  function planBurn(dir, dvReq) {
    const t = O.clock.t, limit = settings.thrust_limit;
    if (!DIRS.includes(dir)) return { ok: false, code: 'E-PLN-0401', detail: 'direction ' + dir + ' cannot be produced by the axial clusters (allowed: ' + DIRS.join(', ') + ')' };
    if (!(dvReq > 0)) return { ok: false, code: 'E-PLN-0401', detail: 'delta_v must be positive' };
    const a = accel(traj.massKg, limit);
    if (!(a > 0)) return { ok: false, code: 'E-PLN-0401', detail: 'thrust_limit is 0 %' };
    // Note: candidate alignment points (each cluster aligns once per orbit); the arc is centred on one unless that would start in the past, then it starts after setup and runs asymmetric. The earliest feasible candidate wins.
    const T = period();
    let al = null, dur = P.MAX_BURN_S + 1, sim = null, startFor = null;
    let from = t + P.SETUP_S;
    for (let c = 0; c < 3; c++) {
      const cand = bestAlignment(dir, from);
      from = cand.tc + T / 4;
      const sf = (D) => Math.max(t + P.SETUP_S, cand.tc - D / 2);
      // Note: effective Δv is not monotonic in arc length (the axis turns away), so step up to the first arc that suffices, then bisect.
      let prev = 0, found = null;
      for (let D = 120; D <= P.MAX_BURN_S; D += 120) {
        if (simulateBurn(sf(D), D, cand.sign, dir, limit).eff >= dvReq) {
          let lo = prev, hi = D;
          for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (simulateBurn(sf(m), m, cand.sign, dir, limit).eff >= dvReq) hi = m; else lo = m; }
          found = hi;
          break;
        }
        prev = D;
      }
      if (found !== null) { al = cand; dur = found; startFor = sf; break; }
      if (!al) { al = cand; startFor = sf; }
    }
    sim = simulateBurn(startFor(Math.min(dur, P.MAX_BURN_S)), Math.min(dur, P.MAX_BURN_S), al.sign, dir, limit);
    if (dur > P.MAX_BURN_S || sim.eff < dvReq * 0.999) return { ok: false, code: 'E-PLN-0401', detail: 'needs ' + Math.round(dur / 60) + ' min of thrust in one arc; the single-burn limit is ' + P.MAX_BURN_S / 60 + ' min (split the manoeuvre)' };
    if (sim.prop > traj.propKg) return { ok: false, code: 'E-FLT-0102', detail: 'needs ' + Math.round(sim.prop / 1000) + ' t of propellant, ' + Math.round(traj.propKg / 1000) + ' t available' };
    return {
      ok: true,
      plan: {
        direction: dir, dvRequested: dvReq, axis: al.sign > 0 ? '+Y (aft cluster)' : '-Y (fore cluster)', sign: al.sign, start: startFor(dur), end: startFor(dur) + dur, durationS: dur, alignedAt: al.tc, grossDv: a * dur,
        efficiency: sim.eff / (a * dur), propellantKg: sim.prop, thrustLimit: limit, trajRev: traj.rev, plannedAt: t,
        predicted: { periodS: sim.periodS, periodChangeS: sim.periodS - period(), periKm: sim.periKm, apoKm: sim.apoKm },
      },
    };
  }

  // ------------------------------------------------------------ read-only manoeuvre alternative (WP-D)
  // Note: compareManeuver writes nothing: it simulates the burn on copies, asks the pure window finder about the post-burn trajectory and returns plain numbers; it never executes or arms.
  const NO_PROPOSAL = 'No validated maneuver proposal';
  const winLine = (w) => ({ id: w.id, open: w.open, close: w.close, durationS: w.durationS, feasible: !!w.feasible });
  function compareManeuver(spec) {
    spec = spec || {};
    let plan = spec.plan || null;
    if (!plan) {
      const r = planBurn(String(spec.direction), Number(spec.delta_v));
      if (!r.ok) return { ok: false, text: NO_PROPOSAL, code: r.code, detail: r.detail };
      plan = r.plan;
    }
    if (plan.trajRev !== traj.rev) return { ok: false, text: NO_PROPOSAL, code: 'stale-plan', detail: 'the trajectory changed since the plan was computed' };
    const t = O.clock.t;
    const sim = simulateBurn(plan.start, plan.durationS, plan.sign, plan.direction, plan.thrustLimit);
    const el1 = elements(sim.endState.r, sim.endState.v);
    const after = (x) => (x <= sim.endT ? stateAt(x) : kepler(el1, x - sim.endT));
    const n = spec.windows || 4;
    const before = windowsUnder(stateAt, t, n).map(winLine);
    const post = windowsUnder(after, t, n).map(winLine);
    const key = (w) => w.id;
    const lost = before.filter((w) => !post.some((x) => key(x) === key(w))).map(key);
    const gained = post.filter((w) => !before.some((x) => key(x) === key(w))).map(key);
    const minDur = (ws) => (ws.length ? Math.min(...ws.map((w) => w.durationS)) : null);
    const mB = minDur(before), mA = minDur(post);
    // Note: eclipse and observation windows come from the same pure scans on the current and the post-burn trajectory; the horizon is two orbital periods.
    const horizon = 2 * period();
    const eclB = eclipsesUnder(stateAt, t, horizon), eclA = eclipsesUnder(after, t, horizon);
    const obs = [];
    for (const m of MODELS.values()) {
      const instr = Object.keys(INSTR).find((k) => INSTR[k].targets.includes(m.id)) || 'science.telescope';
      const b = observationWindowsUnder(stateAt, t, horizon, m.id, instr), a = observationWindowsUnder(after, t, horizon, m.id, instr);
      obs.push({ target: m.id, role: m.role, instrument: instr, before: b, after: a, firstOpenShiftS: b.length && a.length ? a[0].open - b[0].open : null, totalBeforeS: sumDur(b), totalAfterS: sumDur(a) });
    }
    return {
      ok: true, plan: { start: plan.start, end: plan.end, durationS: plan.durationS, propellantKg: plan.propellantKg, periodChangeS: plan.predicted.periodChangeS },
      before, after: post, lost, gained, eclipses: { before: eclB, after: eclA, horizonS: horizon }, observations: obs,
      change: { firstOpenShiftS: before.length && post.length ? post[0].open - before[0].open : null, usableBefore: before.length, usableAfter: post.length, contactMarginS: mA === null ? null : mA - P.ACQUIRE_S, contactMarginBeforeS: mB === null ? null : mB - P.ACQUIRE_S, eclipseFirstShiftS: eclB.length && eclA.length ? eclA[0].open - eclB[0].open : null, eclipseTotalBeforeS: sumDur(eclB), eclipseTotalAfterS: sumDur(eclA) },
    };
  }
  const sumDur = (ws) => ws.reduce((a, w) => a + w.durationS, 0);
  // Note: pure interval finder: samples ok(x) on a fixed step, refines each edge by bisection; an interval open at the start is clipped there.
  function intervalsOf(ok, t, horizon, step) {
    const out = [];
    let cur = null, prev = t;
    const edge = (inside, outside) => { let a = inside, b = outside; for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (ok(m)) a = m; else b = m; } return a; };
    for (let x = t; x <= t + horizon + 1e-6; x += step) {
      const o = ok(x);
      if (o && !cur) cur = { open: x === t ? t : edge(x, prev), clippedOpen: x === t };
      if (!o && cur) { cur.close = edge(prev, x); out.push(cur); cur = null; }
      prev = x;
    }
    if (cur) { cur.close = t + horizon; cur.clippedClose = true; out.push(cur); }
    return out.map((w, i) => Object.assign(w, { durationS: w.close - w.open, n: i + 1 }));
  }
  function eclipsesUnder(sf, t, horizon) { return intervalsOf((x) => sunFrac(sf(x).r) <= 0.5, t, horizon, 20).map((w) => Object.assign({ id: 'EC-' + w.n }, w)); }
  function observationWindowsUnder(sf, t, horizon, target, instr) { return intervalsOf((x) => observable(target, x, instr, sf).ok, t, horizon, 30).map((w) => Object.assign({ id: 'OW-' + target + '-' + w.n }, w)); }
  // Note: planned burns that have not ended yet (read-only list of the plan_burn results).
  function pendingPlans() {
    const out = [];
    for (const [id, pl] of plans) { const o = O.op.get(id); if (o && o.data && o.data.trajRev === traj.rev && (pl.end === undefined || pl.end > O.clock.t)) out.push(Object.assign({ id }, o.data)); }
    return out;
  }

  // ------------------------------------------------------------ propulsion: engine physics and burn records (actuate phase)
  // Note: C12-FLIGHT: thrust follows the valve drive requests (ENG_DRV) written by the installed burn_control program; this code keeps only the physics (thrust, propellant flow, momentum) and the burn records' measured Δv.
  // Note: hardware interlock: the valve drivers close while their commanding host ctl.flight is not operating (loss of command heartbeat).
  const clusterSign = { aft: 1, fore: -1 };
  function engineReq(k, ctlUp) { return (ctlUp === undefined ? alive('ctl.flight') : ctlUp) ? Math.max(0, Math.min(100, eng[k] || 0)) : 0; }
  function execBurns(dt, t) {
    burnState.thrustN = 0;
    // Note: C12-FLIGHT perf: supply and host state are read once per tick.
    const propPowered = powered('flight.propulsion');
    const ctlUp = !!((eng.aft || eng.fore) && alive('ctl.flight'));
    if (!propPowered && traj.propKg > 0) {
      const loss = Math.min(traj.propKg, traj.propKg * P.BOILOFF_PER_DAY * dt / 86400);
      traj.propKg -= loss; traj.massKg -= loss; burnState.boiloffKg = (burnState.boiloffKg || 0) + loss;
    }
    const feed = propPowered && !destroyed('flight.propulsion');
    const thrust = { aft: 0, fore: 0 };
    let Fabs = 0;
    for (const k of ['aft', 'fore']) {
      const req = engineReq(k, ctlUp);
      if (!(req > 0)) { eng.fault[k] = false; continue; }
      const why = !feed ? 'propellant feed system unpowered' : traj.propKg <= 0 ? 'no propellant' : null;
      if (why) {
        if (!eng.fault[k]) { eng.fault[k] = true; O.diag.raise({ code: 'E-FLT-0101', device: 'flight.engines', detail: k + ' cluster: ' + why }); }
        continue;
      }
      eng.fault[k] = false;
      thrust[k] = P.THRUST_N * req / 100;
      Fabs += thrust[k];
    }
    let frac = 0, s = null;
    if (Fabs > 0) {
      const mdot = Fabs / VE;
      const use = Math.min(traj.propKg, mdot * dt);
      frac = use / (mdot * dt);
      const aNet = ((thrust.aft - thrust.fore) * frac) / traj.massKg;
      s = stateAt(t);
      const dvv = v.scale(AXIS, aNet * dt);
      traj.propKg -= use;
      traj.massKg -= use;
      traj.dvTotal += (Fabs * frac / traj.massKg) * dt;
      reEpoch(t, s.r, v.add(s.v, dvv));
      burnState.thrustN = Fabs * frac;
      trim.slosh += 0.02 * (Fabs / P.THRUST_N) * dt;
      if (!eng.burning) { eng.burning = true; eng.lastRev = t; demand('flight.propulsion', P.BURN_KW); }
      if (t - eng.lastRev > 60) { eng.lastRev = t; traj.rev++; }
    } else if (eng.burning) { eng.burning = false; traj.rev++; demand('flight.propulsion', P.STANDBY_KW); }
    // Note: burn records measure the Δv the planned cluster delivered inside the plan's window (accelerometer bookkeeping, no decisions).
    for (const [id, b] of burns) {
      const o = O.op.get(id);
      if (!o || O.op.finished(o)) { burns.delete(id); continue; }
      if (t < b.start) continue;
      const k = b.sign > 0 ? 'aft' : 'fore';
      if (o.status === 'accepted') O.op.update(o, { status: 'running', note: 'window open, ' + b.axis });
      if (t <= b.end + 1e-6) {
        const F = thrust[k] * frac;
        if (!(F > 0)) {
          if (!b.lostNote && t - b.start > 3) { b.lostNote = true; O.op.update(o, { note: 'no thrust from the ' + k + ' cluster at ' + O.clock.fmt(t) + ' (' + (!feed ? 'feed system unpowered' : traj.propKg <= 0 ? 'propellant exhausted' : !alive('ctl.flight') ? 'ctl.flight not operating' : 'valves not commanded') + ')' }); }
          continue;
        }
        if (b.lostNote) { b.lostNote = false; O.op.update(o, { note: 'thrust from the ' + k + ' cluster at ' + O.clock.fmt(t) }); }
        const a = F / traj.massKg;
        const dvv = v.scale(AXIS, b.sign * a * dt);
        b.dv += a * dt;
        b.eff += v.dot(dvv, dirVec(b.direction, s || stateAt(t)));
        b.propUsed += (F / VE) * dt;
        o.progress = Math.min(1, b.dv / Math.max(1e-9, b.grossDv));
      } else {
        traj.rev++;
        const res = { dvGross: b.dv, dvEffective: b.eff, propellantKg: b.propUsed, periodS: period() };
        if (b.disarmed) {
          O.op.update(o, { status: 'failed', result: res, error: { code: 'E-FLT-0104', detail: 'disarmed at ' + O.clock.fmt(b.end) + ' after ' + O.fmtNum(b.dv) + ' of ' + O.fmtNum(b.grossDv) + ' m/s' }, note: 'burn disarmed' });
          O.diag.raise({ code: 'E-FLT-0104', device: 'flight.gnc', detail: 'burn ' + id + ' disarmed after ' + O.fmtNum(b.dv) + ' m/s', op: id });
        } else if (b.dv >= 0.95 * b.grossDv) O.op.update(o, { status: 'done', progress: 1, result: res, note: 'burn complete: ' + O.fmtNum(b.eff) + ' m/s effective, ' + O.fmtNum(b.propUsed / 1000) + ' t used' });
        else {
          O.op.update(o, { status: 'failed', result: res, error: { code: 'E-FLT-0103', detail: 'achieved ' + O.fmtNum(b.dv) + ' of ' + O.fmtNum(b.grossDv) + ' m/s along the axis' }, note: 'burn window ended short of plan' });
          O.diag.raise({ code: 'E-FLT-0103', device: 'flight.gnc', detail: 'achieved ' + O.fmtNum(b.dv) + ' of ' + O.fmtNum(b.grossDv) + ' m/s', op: id });
        }
        burns.delete(id);
      }
    }
  }
  // Note: the cluster of the armed burn whose window contains now (what burn_control reads); none outside windows.
  function burnCluster(t) {
    for (const [id, b] of burns) {
      const o = O.op.get(id);
      if (!o || O.op.finished(o) || t < b.start || t > b.end) continue;
      return b.sign > 0 ? 'aft' : 'fore';
    }
    return 'none';
  }
  // Note: FLT_CTL.disarm: every armed or running burn window ends now; delivered Δv stays applied.
  function disarmBurns(t) {
    let n = 0;
    for (const [id, b] of burns) { const o = O.op.get(id); if (!o || O.op.finished(o)) continue; b.end = Math.min(b.end, t); if (b.start > t) b.start = t; b.disarmed = true; n++; }
    return n;
  }

  // ------------------------------------------------------------ trim (ballast) model
  // Note: centre-of-mass offset (mm) from lift cabs on the spokes (12 t each, real positions when LIFT_CTL is registered), burn slosh, and water ballast correction.
  function liftDisturbance() {
    let x = 0, z = 0;
    for (let k = 0; k < 6; k++) {
      const id = 'transport.spoke_' + 'abcdef'[k];
      const dev = O.equip.get(id);
      if (!dev || !dev.impl || !dev.impl.read) continue;
      let pos = 0;
      try { const s = dev.impl.read('position', {}); pos = s && s.v ? (O.isQty(s.v) ? s.v.v : +s.v) || 0 : 0; } catch (e) { pos = 0; }
      // Note: position is metres travelled up from the deck; the cab radius is R_FLOOR − pos.
      const rad = Math.max(0, C.R_FLOOR - pos), th = C.SPOKE_THETA[k];
      x += P.LIFT_CAB_KG * rad * Math.cos(th);
      z += P.LIFT_CAB_KG * rad * Math.sin(th);
    }
    // Note: six cabs parked at the deck balance; offsets come from asymmetric positions.
    const M = traj.massKg;
    return [(x / M) * 1000, (z / M) * 1000];
  }
  // Note: C12-FLIGHT: ballast transfer follows the pump requests (BAL_DRV, −1..1 per axis) written by the installed trim_regulation program; pump capacity moves the centre of mass at most 1.5 mm/s, the tanks hold ±25 mm.
  // Note: hardware interlock: the transfer pumps stop while their commanding host ctl.flight is not operating.
  function stepTrim(dt) {
    // Note: C12-FLIGHT perf: cab positions are resampled once per second (cabs move metres per second; the ballast loop acts on mm over minutes).
    trim.liftAge = (trim.liftAge || 0) + dt;
    if (!trim.lifts || trim.liftAge >= 1 - 1e-9) { trim.liftAge = 0; trim.lifts = liftDisturbance(); }
    trim.slosh *= Math.exp(-dt / 300);
    trim.flowLs = 0;
    let rx = +trim.req[0] || 0, rz = +trim.req[1] || 0;
    const m = Math.hypot(rx, rz);
    if (!(m > 0) || !alive('flight.trim') || !alive('ctl.flight')) return;
    if (m > 1) { rx /= m; rz /= m; }
    const k = P.TRIM_RATE_MM_S * dt;
    trim.ballast[0] = Math.max(-25, Math.min(25, trim.ballast[0] + rx * k));
    trim.ballast[1] = Math.max(-25, Math.min(25, trim.ballast[1] + rz * k));
    trim.flowLs = 200 * Math.min(1, m);
  }
  const trimAxes = () => { const d = trim.lifts; return [d[0] + trim.ballast[0] + trim.slosh, d[1] + trim.ballast[1]]; };
  const trimOffset = () => { const a = trimAxes(); return Math.hypot(a[0], a[1]); };

  // ------------------------------------------------------------ science targets and the despun mount
  const TARGETS = ['calliope_day', 'calliope_night', 'aurora', 'rings', 'thalia', 'relay_a', 'deep_field', 'solar_corona'];
  function targetDir(name, t, s) {
    s = s || stateAt(t);
    const toPlanet = v.scale(s.r, -1);
    switch (name) {
      case 'calliope_day': case 'calliope_night': case 'aurora': case 'rings': return v.norm(toPlanet);
      case 'thalia': return v.norm(v.sub(moonPos(t), s.r));
      case 'relay_a': return v.norm(v.sub(relayPos(t), s.r));
      case 'solar_corona': return SUN.slice();
      default: return [0, -1, 0];
    }
  }
  // Note: can the instrument see target now? Telescope: despun platform, 110° from −Y. Survey imager: spin-scan camera on the lower hull sweeping the ring plane (±20° across scan). Returns {ok, why}.
  function observable(name, t, instr = 'science.telescope', sf) {
    const s = (sf || stateAt)(t), d = targetDir(name, t, s);
    if (instr === 'science.survey_imager') {
      if (!INSTR[instr].targets.includes(name)) return { ok: false, why: 'not a survey imager target' };
      const el = Math.asin(Math.min(1, Math.abs(d[1]))) * R2D;
      if (el > 20) return { ok: false, why: 'outside the spin-scan swath (' + Math.round(el) + '° from the ring plane, limit 20°)' };
    } else {
      const fr = v.ang(d, MAST) * R2D;
      if (fr > P.FOR_DEG) return { ok: false, why: 'outside the spindle field of regard (' + Math.round(fr) + '° from −Y, limit ' + P.FOR_DEG + '°)' };
    }
    const lit = sunFrac(s.r);
    if (name === 'solar_corona') return lit < 0.05 ? { ok: true } : { ok: false, why: 'needs the planet as occulter (eclipse)' };
    if (v.ang(d, SUN) * R2D < P.SUN_KEEPOUT_DEG && lit > 0.05) return { ok: false, why: 'within the ' + P.SUN_KEEPOUT_DEG + '° sun keep-out' };
    const sub = v.norm(s.r), sunDot = v.dot(sub, SUN);
    if (name === 'calliope_day' && sunDot < 0.2) return { ok: false, why: 'the sub-ship hemisphere is not sunlit' };
    if ((name === 'calliope_night' || name === 'aurora') && sunDot > -0.2) return { ok: false, why: 'the sub-ship hemisphere is not in darkness' };
    if (name === 'thalia' && !lineOfSight(s.r, moonPos(t))) return { ok: false, why: 'Thalia is occulted by Calliope-3' };
    if (name === 'relay_a' && !lineOfSight(s.r, relayPos(t))) return { ok: false, why: 'relay A is occulted by Calliope-3' };
    return { ok: true };
  }
  function stepMount(dt, t) {
    const up = alive('science.despun_mount');
    if (!up) {
      // Note: without the bearing drive the platform is dragged into co-rotation with the ring; the pointing reference is lost.
      mount.errDeg = Math.min(180, mount.errDeg + C.OMEGA * R2D * dt);
      mount.settled = false;
      return;
    }
    const want = targetDir(mount.target, t);
    const err = v.ang(mount.dir, want) * R2D;
    const stepDeg = settings.slew_rate * dt;
    if (err <= stepDeg || err < 1e-6) mount.dir = want;
    else {
      const k = stepDeg / err;
      mount.dir = v.norm(v.add(v.scale(mount.dir, 1 - k), v.scale(want, k)));
    }
    const wobble = Math.atan2(trimOffset() / 1000, P.SPINDLE_M) * R2D;
    mount.errDeg = v.ang(mount.dir, want) * R2D + wobble;
    mount.settled = mount.errDeg < 0.05;
    for (let i = mount.pointOps.length - 1; i >= 0; i--) {
      const o = O.op.get(mount.pointOps[i]);
      if (!o || O.op.finished(o)) { mount.pointOps.splice(i, 1); continue; }
      if (o.args && o.args.target !== mount.target) { O.op.update(o, { status: 'failed', error: { code: 'E-SCI-0304', detail: 'superseded by a new pointing target ' + mount.target } }); mount.pointOps.splice(i, 1); continue; }
      if (mount.settled) { O.op.update(o, { status: 'done', note: 'settled on ' + mount.target + ' (error ' + O.fmtNum(mount.errDeg) + '°)' }); mount.pointOps.splice(i, 1); }
    }
  }
  // Note: detector temperature follows the cryocooler (needs telescope power and a heat sink below 35 degC).
  function stepDetector(dt) {
    const sink = heat['science.telescope'] ? (() => { try { return heat['science.telescope'].tempC(); } catch (e) { return 20; } })() : 20;
    const cooling = alive('science.telescope') && sink < 35;
    const target = cooling ? -80 + Math.max(0, sink - 20) * 1.5 : 15;
    detector.tempC += (target - detector.tempC) * (1 - Math.exp(-dt / 900));
  }

  // ------------------------------------------------------------ record storage (SERVICES API with fallback)
  function storeRecord(dest, rec) {
    const destId = typeof dest === 'string' ? dest : dest && dest.id;
    if (!destId) return { ok: false, error: 'no destination' };
    try {
      if (O.recordStores && typeof O.recordStores.append === 'function') {
        const r = O.recordStores.append(destId, rec);
        if (r) return r;
      }
    } catch (e) { return { ok: false, error: e.message }; }
    // Note: fallback writer: a store equipment gets a record with one copy on it; a record-typed archive shares its copies.
    const d = O.records.get(destId), dev = O.equip.get(destId);
    if (!d && !dev) return { ok: false, error: destId + ' is not a registered record store' };
    if (dev && !O.nodeAlive(destId)) return { ok: false, error: destId + ' is not responding (unpowered or damaged)' };
    if (d && !O.records.available(destId)) return { ok: false, error: destId + ' has no available copy' };
    if (dev && O.recordStores && O.recordStores.list) {
      const info = O.recordStores.list().find((x) => x.id === destId);
      if (info && info.capacityMB - info.usedMB < (rec.sizeMB || 0)) return { ok: false, error: destId + ' full' };
    }
    const id = destId + '.obs_' + String(++obsSeq).padStart(3, '0');
    const r = { id, type: rec.type || 'SCI_REC', title: rec.title, category: 'observatory', copies: dev ? [{ store: destId, ok: true, t: rec.t }] : (d.copies || []).map((c) => ({ store: c.store, ok: true, t: rec.t })), provenance: { source: rec.source, t: rec.t, note: 'stored in ' + destId }, origin: rec.origin, producedAt: rec.producedAt, producedUncertaintyS: rec.producedUncertaintyS, data: Object.assign({ text: rec.body, sizeMB: rec.sizeMB }, rec.data || {}), readAt: d ? d.readAt : undefined };
    O.records.add(r);
    obsRecords.push(JSON.parse(JSON.stringify(Object.assign({}, r, { copies: undefined }))));
    if (d && d.data && Array.isArray(d.data.items)) d.data.items.push(id);
    return { ok: true, id };
  }
  // ------------------------------------------------------------ target source models (what an exposure can measure)
  // Note: a model names what a target is for measurement: role, class, quantity, unit and (targets only) the true value; noise comes from the profile's uncertainty model in ops-analysis.
  const MODELS = new Map();
  const ROLES = { target: 1, calibrator: 1 };
  function addModel(m) {
    const bad = (why) => ({ ok: false, why: 'V-TGT ' + why });
    if (!m || typeof m.id !== 'string' || !m.id) return bad('model needs an id');
    if (!ROLES[m.role]) return bad('role must be target or calibrator');
    for (const k of ['class', 'quantity', 'unit', 'profile', 'title', 'label']) if (typeof m[k] !== 'string' || !m[k]) return bad('model needs ' + k);
    if (m.role === 'target' && !Number.isFinite(m.truth)) return bad('target model needs a finite truth value');
    MODELS.set(m.id, Object.freeze(Object.assign({ truth: null }, m)));
    return { ok: true, id: m.id };
  }
  // Note: SCENARIO DATA begin target-models
  const TARGET_MODEL_SEED = [
    { id: 'thalia', label: 'Plate', title: 'Thalia south limb', role: 'target', class: 'point-source', profile: 'limb-point', quantity: 'limb_point_position', unit: 'px', truth: 1.8 },
    { id: 'deep_field', label: 'Calibration', title: 'star field (deep_field)', role: 'calibrator', class: 'photometric-reference', profile: 'limb-point', quantity: 'photometric_solution', unit: 'mag', truth: null },
  ];
  // Note: SCENARIO DATA end target-models
  const round = (x, n) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : null);
  // Note: typed measurements of one finished exposure; one row per exposure, empty for targets without a model.
  function measureExposure(target, ctx) {
    const m = MODELS.get(String(target));
    if (!m) return [];
    const row = {
      target: m.id, class: m.class, profile: m.profile, quantity: m.quantity, unit: m.unit, calibrationRole: m.role, instrument: ctx.instrument,
      window: { start: ctx.start, end: ctx.t }, durationS: round(ctx.durationS, 3), requestedS: Number.isFinite(ctx.requestedS) ? ctx.requestedS : null,
      pointingDeg: round(ctx.pointingDeg, 4), quality: round(ctx.quality, 3), partial: !!ctx.partial, inEclipse: !!ctx.inEclipse, value: null, sigma: null, detected: false,
    };
    if (m.role === 'target' && O.analysis && typeof O.analysis.measure === 'function') {
      const r = O.analysis.measure(m.profile, { start: ctx.start, durationS: ctx.durationS, pointingDeg: ctx.pointingDeg, quality: ctx.quality, partial: !!ctx.partial, instrument: ctx.instrument }, m.truth);
      if (r) { row.value = r.value; row.sigma = r.sigma; row.detected = !!r.detected; }
    }
    return [row];
  }
  // Note: the record text of a modelled target is generated from its typed measurements; thresholds come from the profile, never from a literal.
  function measurementText(model, ctx, meas) {
    const f = O.fmtNum;
    const lines = [
      'INSTRUMENT  ' + ctx.instrument,
      'TARGET      ' + model.title,
      'START       ' + O.clock.fmt(ctx.start),
      'END         ' + O.clock.fmt(ctx.t),
      'INTEGRATION ' + f(ctx.durationS) + ' s   QUALITY ' + f(ctx.quality * 100) + ' %   DETECTOR ' + f(ctx.detectorC) + ' degC',
      'POINTING    mean error ' + f(ctx.pointingDeg) + ' deg   ORBIT PHASE ' + f(ctx.orbitPhaseDeg) + ' deg' + (ctx.inEclipse ? '   (in eclipse)' : ''),
      'RANGE       ' + f(ctx.rangeKm) + ' km',
    ];
    for (const m of meas) {
      const rows = O.analysis && typeof O.analysis.describe === 'function' ? O.analysis.describe(m.profile, m) : null;
      lines.push(...(rows || ['MEASUREMENT ' + m.quantity + ' recorded, not evaluated (analysis unavailable)']));
    }
    return { title: model.label + ' · ' + model.title + ' · ' + O.clock.fmt(ctx.t), body: lines.join('\n') };
  }
  function observationText(target, ctx, meas) {
    const model = MODELS.get(String(target));
    let legacy = null;
    try {
      if (O.content && typeof O.content.observation === 'function') legacy = O.content.observation(target, ctx);
    } catch (e) { H.warn('ops-flight: content.observation failed: ' + e.message); }
    if (model && meas && meas.length) return measurementText(model, ctx, meas);
    if (legacy && legacy.body) return legacy;
    const f = O.fmtNum;
    const lines = [
      'INSTRUMENT  ' + ctx.instrument,
      'TARGET      ' + target,
      'START       ' + O.clock.fmt(ctx.start),
      'INTEGRATION ' + f(ctx.durationS) + ' s   QUALITY ' + f(ctx.quality * 100) + ' %   DETECTOR ' + f(ctx.detectorC) + ' degC',
      'POINTING    mean error ' + f(ctx.pointingDeg) + ' deg   ORBIT PHASE ' + f(ctx.orbitPhaseDeg) + ' deg' + (ctx.inEclipse ? '   (in eclipse)' : ''),
      'RANGE       ' + f(ctx.rangeKm) + ' km',
    ];
    if (target === 'aurora') lines.push('PARTICLE ENV  GCR ' + f(ctx.gcr) + ' uSv/h  SPE ' + f(ctx.spe) + ' uSv/h (unshielded equivalent)');
    if (target === 'solar_corona') lines.push('X-RAY FLUX  ' + ctx.xray.toExponential(2) + ' W/m2');
    return { title: 'Observation · ' + target + ' · ' + O.clock.fmt(ctx.start), body: lines.join('\n') };
  }
  // Note: C12-FLIGHT: the detector integrates only while its shutter is open (SCI_DET shutter_request, written by the installed observation_control program) and light from the target reaches it (target geometrically observable; telescope boresight on the job's target within its 0.5° field). The exposure counter closes the frame at the requested integration. Starting, gating and ending a job are program decisions.
  const shutter = { 'science.telescope': false, 'science.survey_imager': false };
  const FIELD_DEG = 0.5;
  function jobOf(iid) {
    for (const [id, j] of obsJobs) { if ((j.instr || 'science.telescope') !== iid) continue; const o = O.op.get(id); if (o && !O.op.finished(o)) return { id, j, o }; }
    return null;
  }
  function stepObservations(dt, t) {
    for (const [id, j] of obsJobs) {
      const o = O.op.get(id);
      if (!o || O.op.finished(o)) { obsJobs.delete(id); continue; }
      const iid = j.instr || 'science.telescope', cfg = INSTR[iid];
      if (j.integ >= j.duration) continue;
      const vis = observable(j.target, t, iid);
      const open = !!shutter[iid] && alive(iid);
      const inField = !cfg.usesMount || (alive('science.despun_mount') && mount.target === j.target && mount.errDeg < FIELD_DEG);
      const ok = open && vis.ok && inField;
      if (o.status === 'accepted' && ok) O.op.update(o, { status: 'running', note: 'integration started' });
      if (ok) {
        const eff = Math.min(dt * cfg.duty, j.duration - j.integ);
        j.integ += eff;
        j.errSum += (cfg.usesMount ? mount.errDeg : 0.5) * eff;
        j.qualSum += eff * cfg.qBase * (cfg.usesMount ? Math.max(0.2, Math.min(1, (-detector.tempC - 40) / 40)) : 1) * (sunFrac(stateAt(t).r) < 0.5 || j.target === 'solar_corona' ? 1 : 0.85);
        if (!j.start) j.start = t;
        o.progress = Math.min(1, j.integ / j.duration);
        j.pauseNote = false;
      } else if (o.status === 'running' && !j.pauseNote) {
        j.pauseNote = true;
        O.op.update(o, { note: 'integration paused: ' + (!alive(iid) ? 'instrument unpowered' : !shutter[iid] ? 'shutter closed' : !vis.ok ? vis.why : 'target outside the ' + FIELD_DEG + '° field (pointing error ' + O.fmtNum(mount.errDeg) + '°)') });
      }
    }
  }
  // Note: SCI_DET.finish_job: the instrument reads out what was integrated and writes the record (full, partial or none); which outcome follows from the integration, not from a policy.
  function finishJob(id, j, o, t) {
    const iid = j.instr || 'science.telescope', cfg = INSTR[iid];
    shutter[iid] = false;
    const s = stateAt(t);
    const vis = observable(j.target, t, iid);
    const ctx = {
      t, start: j.start || t, instrument: iid, durationS: j.integ, quality: j.integ > 0 ? j.qualSum / j.integ : 0,
      pointingDeg: j.integ > 0 ? j.errSum / j.integ : 0, snr: Math.sqrt(Math.max(0, j.integ)) * 3, orbitPhaseDeg: ((phaseOf(s.r) * R2D) % 360 + 360) % 360,
      inEclipse: sunFrac(s.r) < 0.5, detectorC: detector.tempC, rangeKm: v.len(v.sub(s.r, j.target === 'thalia' ? moonPos(t) : j.target === 'relay_a' ? relayPos(t) : [0, 0, 0])) / 1000,
      gcr: flux().gcr, spe: flux().spe, xray: spe.xray(t), partial: j.integ < j.duration - 1e-9, requestedS: j.duration,
    };
    obsJobs.delete(id);
    if (j.integ <= 0) {
      O.op.update(o, { status: 'failed', error: { code: 'E-SCI-0303', detail: 'no valid integration before ' + O.clock.fmt(t) + ': ' + (vis.why || 'conditions not met') } });
      O.diag.raise({ code: 'E-SCI-0303', device: iid, detail: j.target + ': ' + (vis.why || 'conditions not met'), op: id });
      return { ok: false, code: 'E-SCI-0303' };
    }
    const measurements = measureExposure(j.target, ctx);
    const text = observationText(j.target, ctx, measurements);
    const clone = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
    const model = MODELS.get(j.target);
    // Note: lineage of the exposure: the operation with its run chain, and the target model it was measured against.
    const origin = {
      kind: 'produced', producer: iid, external: false,
      inputs: [{ ref: 'op:' + id, kind: 'op', device: o.device, member: o.member, args: clone(o.args), lineage: clone(o.origin && o.origin.lineage) }].concat(model ? [{ ref: 'target:' + model.id, kind: 'target-model', contentId: O.ident.contentId({ id: model.id, role: model.role, class: model.class, quantity: model.quantity, unit: model.unit }) }] : []),
    };
    const clockS = O.sources && typeof O.sources.clockClasses === 'function' ? O.sources.clockClasses()[cfg.clock] : null;
    const rec = storeRecord(j.dest, { type: 'SCI_REC', title: text.title, body: text.body, sizeMB: Math.max(1, j.integ * cfg.mbPerS), source: iid, t, origin, producedAt: t, producedUncertaintyS: Number.isFinite(clockS) ? clockS : null, data: { target: j.target, quality: ctx.quality, partial: ctx.partial, measurements } });
    if (!rec.ok) {
      O.op.update(o, { status: 'failed', error: { code: 'E-SCI-0305', detail: rec.error || 'destination unavailable' }, note: 'data not stored' });
      O.diag.raise({ code: 'E-SCI-0305', device: iid, detail: rec.error || 'destination unavailable', op: id });
      return { ok: false, code: 'E-SCI-0305' };
    }
    if (ctx.partial) {
      O.op.update(o, { status: 'failed', result: { record: rec.id, integrationS: j.integ, quality: ctx.quality }, error: { code: 'E-SCI-0304', detail: 'integrated ' + O.fmtNum(j.integ) + ' of ' + O.fmtNum(j.duration) + ' s; partial record stored' } });
      return { ok: true, record: rec.id, partial: true };
    }
    O.op.update(o, { status: 'done', progress: 1, result: { record: rec.id, integrationS: j.integ, quality: ctx.quality }, note: 'record ' + rec.id + ' stored' });
    return { ok: true, record: rec.id };
  }

  // ------------------------------------------------------------ space environment: GCR, SPE, detection instruments
  const envState = {
    spe: null, // Note: {id, tFlare, tOnset, tPeak, decayS, peakPfu, xrayPeak, storm, detectable, notedFlare, notedOnset, doseGy: {}}
    impacts: 0,
    lastImpact: null,
    tracks: [],
    detections: [],
    log: [],
    // Note: E-004: first draw at D214 10:10:00, the same clock grid as before the epoch moved.
    nextRandom: 600 - H.C.RUN_EPOCH_SHIFT_S,
    fired: {},
    detected: {},
    thermal: [],
    radiationDose: {},
    // Note: INTEGRATOR fix: true skips the scenario (opening) events for this run; set from ?opsIncident=0 or flight.disableIncident() on a new run, restored from the save otherwise.
    noIncident: false,
  };
  const cutoffGV = (r) => 14.5 / Math.pow(v.len(r) / P.R_PLANET, 2);
  const spe = {
    xray(t) {
      const e = envState.spe;
      let x = 1.2e-7;
      if (e && e.detectable && t >= e.tFlare) { const d = t - e.tFlare; x += e.xrayPeak * (d < 600 ? d / 600 : Math.exp(-(d - 600) / 1800)); }
      return x;
    },
    pfu(t) {
      const e = envState.spe;
      if (!e || t < e.tOnset) return 0.1;
      // Note: fast initial rise (velocity dispersion of the first protons), saturating towards the peak.
      if (t < e.tPeak) return Math.max(0.1, e.peakPfu * (1 - Math.exp(-3 * (t - e.tOnset) / Math.max(1, e.tPeak - e.tOnset))) / (1 - Math.exp(-3)));
      return Math.max(0.1, e.peakPfu * Math.exp(-(t - e.tPeak) / e.decayS));
    },
  };
  // Note: unshielded-equivalent dose rates (uSv/h) at the ship's position; PLANT applies shielding for compartments and the player.
  function flux(t) {
    t = t === undefined ? O.clock.t : t;
    const s = stateAt(t);
    const rc = cutoffGV(s.r);
    const e = envState.spe;
    const storm = e && t >= e.tOnset ? e.storm * Math.min(1, (t - e.tOnset) / 7200) : 0;
    const rcEff = rc * (1 - 0.5 * storm);
    const gcr = P.GCR_FREE_USVH * Math.exp(-rcEff / 4.3);
    const pf = spe.pfu(t);
    const sp = pf > 0.2 ? P.SPE_USVH_PER_PFU * pf * Math.exp(-rcEff / 0.35) : 0;
    return { gcr, spe: sp, pfu: pf, xray: spe.xray(t), cutoffGV: rcEff, t, src: 'env model' };
  }
  // Note: C12-FLIGHT: monitor readings that cross their detection edge are catalogue events (ENV_MON FLARE, PROTON_ONSET, QUIET, TRACK, IMPACT); installed programs decide what follows.
  function sensorEvent(src, event, payload) {
    if (!O.events || typeof O.events.fire !== 'function') return null;
    try { return O.events.fire(src, event, payload, { source: src, by: 'sensor' }); } catch (e) { H.error('ops-flight: event ' + src + ' ' + event, e); return null; }
  }
  function envLog(entry) { envState.log.push(Object.assign({ t: O.clock.t }, entry)); if (envState.log.length > 200) envState.log.shift(); }

  // ------------------------------------------------------------ exposure geometry and damage
  // Note: hull exposure register: zone, position on the hull [thetaDeg, yM], outward area (m2), fraction stopped by covers, vulnerable area fraction, energy to destroy (J).
  const EXPOSURE_DEFAULTS = {
    // Note: positions are FLIGHT's hull geometry; area/shield/hardness from the owner's `exposure` object win over these defaults.
    'comms.service_connection_b': { zone: 'ext.ring.s4', pos: [212.05, -46], area: 1.6, shield: 0.35, vuln: 1, hardJ: 600, conductors: { cable: 'power.cable.s4.hull', circuit: 'power.cb.s4.hull', bus: 'power.bus.s4', victims: ['thermal.controller_b'] } },
    // Note: backup link slot of controller B sits ~1 m from the main slot in the same conduit bay, so one spray covers both (common-cause loss).
    'comms.service_connection_b2': { zone: 'ext.ring.s4', pos: [212.05, -45], area: 1.6, shield: 0.35, vuln: 1, hardJ: 600 },
    'power.cable.s4.hull': { zone: 'ext.ring.s4', pos: [212.0, -47.5], area: 4, shield: 0.5, hardJ: 4e4 },
    'thermal.radiator_b': { zone: 'ext.ring.s4', pos: [212.45, -55], area: 160, shield: 0, hardJ: 4e5, mechanism: 'puncture' },
    'comms.relay_a': { zone: 'orbit.relay', area: 6, shield: 0.2, vuln: 1, hardJ: 2e4 },
  };
  const exposureReg = {};
  // Note: accepts `location.exposure` or top-level `exposure` as a zone string/array, or `exposure` as a parameter object {zone|zones, pos, area, …}.
  function exposureOf(id, obj) {
    const top = obj ? obj.exposure : null;
    const zoneSpec = (x) => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.filter((z) => typeof z === 'string') : null);
    const loc = zoneSpec(obj && obj.location ? obj.location.exposure : null) || zoneSpec(top);
    const params = top && typeof top === 'object' && !Array.isArray(top) ? top : {};
    const ex = Object.assign({}, EXPOSURE_DEFAULTS[id] || {}, exposureReg[id] || {}, params);
    if (loc && loc.length) ex.zones = loc;
    else if (ex.zones) ex.zones = zoneSpec(ex.zones);
    else if (ex.zone) ex.zones = [ex.zone];
    else return null;
    return Object.assign({ area: 2, shield: 0.3, vuln: 1, hardJ: 2000 }, ex);
  }
  // Note: every entity with an exposure zone and a damage endpoint (equipment impl.damage, or obj.damage for slots/stock).
  function exposedTargets(zone) {
    const out = [];
    for (const e of O.entity.list()) {
      const obj = e.obj;
      if (!obj) continue;
      const fn = obj.impl && typeof obj.impl.damage === 'function' ? obj.impl.damage.bind(obj.impl) : typeof obj.damage === 'function' ? obj.damage.bind(obj) : null;
      const ex = exposureOf(e.id, obj);
      if (!ex || !ex.zones.includes(zone)) continue;
      out.push({ id: e.id, obj, ex, fn });
    }
    // Note: FLIGHT's defaults also cover canonical items whose owner has not declared exposure yet (damage is then only logged).
    for (const [id, ex] of Object.entries(EXPOSURE_DEFAULTS)) if (ex.zone === zone && !out.some((x) => x.id === id)) out.push({ id, obj: null, ex: Object.assign({ zones: [zone] }, ex), fn: null });
    return out;
  }
  const zoneArea = (zone) => (/^ext\.ring\.s\d$/.test(zone) ? (TAU * C.R_OUTER / 6) * (TAU * C.TUBE_R) * 0.55 : 5e4);
  // Note: DMG-SIM: radial tube offset of a footprint (explicit fp.d, else the lower hull at that axial position).
  const footD = (fp) => (Number.isFinite(fp.d) ? fp.d : Math.sqrt(Math.max(0, C.TUBE_R * C.TUBE_R - fp.pos[1] * fp.pos[1])));
  // Note: DMG-SIM: expected hits on a target; large structural targets integrate the footprint themselves (ex.intercept), the convolution overcounts items much larger than the spray.
  function expectedHits(ev, tg) {
    if (typeof tg.ex.intercept === 'function') { try { return Math.max(0, +tg.ex.intercept(ev) || 0); } catch (e) { H.error('ops-flight: intercept ' + tg.id, e); return 0; } }
    return fluenceAt(ev, tg.ex) * tg.ex.area * tg.ex.vuln * (1 - tg.ex.shield);
  }
  // Note: fluence (per m2) at an item: Gaussian spray footprint convolved with the item's own extent; zone-average when no position is known.
  function fluenceAt(ev, ex) {
    const N = ev.fragments || 1;
    const fp = ev.footprint;
    if (!fp || !ex.pos) return N / zoneArea(ev.zone);
    const sig = (fp.radiusM || 6);
    const rItem = Math.sqrt(ex.area / Math.PI);
    const s2 = sig * sig + rItem * rItem / 2;
    const dArc = C.R_OUTER * (ex.pos[0] - fp.pos[0]) * D2R, dy = ex.pos[1] - fp.pos[1];
    // Note: DMG-SIM: items that declare a radial tube offset d (vault glass d < -20, lower hull d > 0) are separated from the footprint face too; items without d keep the 2-D hull metric.
    const dd = Number.isFinite(ex.d) ? ex.d - footD(fp) : 0;
    return (N / (TAU * s2)) * Math.exp(-(dArc * dArc + dy * dy + dd * dd) / (2 * s2));
  }
  // Note: handlers are called as damage(severity, hit); the first argument is a Number that also carries the hit fields, so damage(hit) handlers work too.
  function applyHit(target, hit) {
    let res = null;
    if (target.fn) {
      const sevArg = Object.assign(new Number(hit.severity), hit);
      try { res = target.fn(sevArg, hit); } catch (e) { H.error('ops-flight: damage handler ' + target.id, e); }
    }
    const effect = typeof res === 'string' ? res : res && res.effect ? res.effect : target.fn ? null : 'no damage endpoint registered';
    return { id: target.id, mechanism: hit.mechanism, severity: hit.severity, hits: hit.hits, energyJ: hit.energyJ, effect, destroyed: res && typeof res === 'object' && res.destroyed !== undefined ? !!res.destroyed : hit.severity >= 1 };
  }
  function powerFault(circuit, info, victims) {
    const out = [];
    let handled = false;
    try { if (O.power && typeof O.power.fault === 'function') { const r = O.power.fault(circuit, info); handled = true; out.push({ id: circuit, mechanism: 'short', severity: 1, energyJ: info.energyJ, effect: r && r.effect ? r.effect : 'fault reported to power system' }); } } catch (e) { H.error('ops-flight: power.fault ' + circuit, e); }
    if (!handled) {
      const cb = O.equip.get(circuit);
      out.push(applyHit({ id: circuit, fn: cb && cb.impl && cb.impl.damage ? cb.impl.damage.bind(cb.impl) : null }, Object.assign({}, info, { kind: 'transient', mechanism: 'short', severity: 0.5, hits: 0 })));
      for (const vId of victims || []) {
        const d = O.equip.get(vId);
        out.push(applyHit({ id: vId, fn: d && d.impl && d.impl.damage ? d.impl.damage.bind(d.impl) : null }, Object.assign({}, info, { kind: 'transient', mechanism: 'brownout', severity: 0.2, hits: 0 })));
      }
    }
    return out;
  }
  // ------------------------------------------------------------ VAL-DEBRIS: impact geometry and energy partition
  // Note: VAL-DEBRIS: meteoroid environment (research structure F4: SP-413 ≥ 0.1 g ≈ 10 per year on the ship, SP-8013 mass slope m^−1.21, 11–72 km/s with mean ≈ 22 km/s, bulk density ≈ 1 g/cm3); NASA standard breakup model size slope 1.71.
  const MMOD = { m0Kg: 1e-4, perYear: 10, slope: 1.21, mMaxKg: 1, vMin: 11, vMax: 72, vLogMed: Math.log(8), vLogSig: 0.8, rhoMet: 1000, rhoDeb: 2700, sbmB: 1.71, castL: 4500 };
  const vnorm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
  // Note: VAL-DEBRIS: exact signed distance to the ring tube (centre radius R_TUBE, tube radius TUBE_R).
  const tubeSdf = (p) => Math.hypot(Math.hypot(p[0], p[2]) - C.R_TUBE, p[1]) - C.TUBE_R;
  // Note: PENETRATE: exterior hub surfaces solved analytically (existing geometry, 92 capGeo/spokeGeo/hull.hub): hub shell r SPHERE_OUTER for |y| ≤ POLAR_CAP_Y, polar cap glazing r 356 beyond, the cap-ring ledge at |y| = POLAR_CAP_Y between them, spoke glass tubes r SPOKE_R along ρ SPHERE_OUTER…CEIL_RHO.
  const CAP_R = 356, L6F = ['a', 'b', 'c', 'd', 'e', 'f'];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function hubHit(o, u) {
    let best = null;
    const P = (t) => [o[0] + u[0] * t, o[1] + u[1] * t, o[2] + u[2] * t];
    const take = (t, surf, k, n) => { if (t > 0 && (!best || t < best.t)) best = { t, surf, k, n }; };
    const sph = (R) => { const b = dot3(o, u), c = dot3(o, o) - R * R, D = b * b - c; return D > 0 ? -b - Math.sqrt(D) : null; };
    const t1 = sph(C.SPHERE_OUTER);
    if (t1 !== null && Math.abs(P(t1)[1]) <= C.POLAR_CAP_Y) take(t1, 'hub', -1, vnorm(P(t1)));
    const t2 = sph(CAP_R);
    if (t2 !== null && Math.abs(P(t2)[1]) >= C.POLAR_CAP_Y) take(t2, 'cap', P(t2)[1] > 0 ? 0 : 1, vnorm(P(t2)));
    const rCap = Math.sqrt(CAP_R * CAP_R - C.POLAR_CAP_Y ** 2), rHub = Math.sqrt(C.SPHERE_OUTER ** 2 - C.POLAR_CAP_Y ** 2);
    for (const sg of [1, -1]) {
      if (!(sg * u[1] < -1e-9)) continue;
      const t = (sg * C.POLAR_CAP_Y - o[1]) / u[1], p = P(t), r = Math.hypot(p[0], p[2]);
      if (r >= rCap && r <= rHub) take(t, 'hub', -1, [0, sg, 0]);
    }
    for (let k = 0; k < 6; k++) {
      const a = [Math.cos(C.SPOKE_THETA[k]), 0, Math.sin(C.SPOKE_THETA[k])], oa = dot3(o, a), ua = dot3(u, a);
      const w = [o[0] - a[0] * oa, o[1], o[2] - a[2] * oa], d = [u[0] - a[0] * ua, u[1], u[2] - a[2] * ua];
      const A = dot3(d, d), B = dot3(w, d), D = B * B - A * (dot3(w, w) - C.SPOKE_R * C.SPOKE_R);
      if (A < 1e-12 || D <= 0) continue;
      const t = (-B - Math.sqrt(D)) / A, s = oa + ua * t;
      if (s >= C.SPHERE_OUTER && s <= C.CEIL_RHO) { const p = P(t); take(t, 'spoke', k, vnorm([p[0] - a[0] * s, p[1], p[2] - a[2] * s])); }
    }
    if (best) best.p = P(best.t);
    return best;
  }
  // Note: VAL-DEBRIS: first surface along a ray by sphere tracing the tube; PENETRATE: the hub shell, caps and spokes are exact first surfaces too (hub: true with the struck part).
  function castRay(o, u) {
    const hh = hubHit(o, u), tHub = hh ? hh.t : Infinity;
    const hubRes = () => ({ hub: true, p: hh.p, surf: hh.surf, k: hh.k, n: hh.n });
    let t = 0;
    for (let i = 0; i < 800 && t < 3 * MMOD.castL && t < tHub; i++) {
      const p = [o[0] + u[0] * t, o[1] + u[1] * t, o[2] + u[2] * t];
      const s = tubeSdf(p);
      if (s < 0.02) return t > tHub ? hubRes() : { p };
      t += Math.max(s, 0.02);
    }
    return hh ? hubRes() : null;
  }
  // Note: VAL-DEBRIS: outward tube normal at footprint (thetaDeg, y) with radial offset d.
  function faceNormal(fp) { const th = fp.pos[0] * D2R, d = footD(fp), y = fp.pos[1]; return vnorm([d * Math.cos(th), y, d * Math.sin(th)]) || [Math.cos(th), 0, Math.sin(th)]; }
  function isoDir(R) { const z = 2 * R.next() - 1, a = TAU * R.next(), s = Math.sqrt(Math.max(0, 1 - z * z)); return [s * Math.cos(a), z, s * Math.sin(a)]; }
  // Note: VAL-DEBRIS: the struck surface follows from the arrival direction: explicit fp.d wins; with `dir` the ray through the aim line (or a uniform point of the silhouette) hits the first tube face; neither keeps the legacy outer-hull aim.
  // Note: PENETRATE: hub shell, caps and spokes are struck by the same ray (fp.p3 / fp.n3 = 3-D point and outward normal, zone ext.hub or ext.spoke.x); an event aimed at those zones samples that body's silhouette; a ray that meets nothing is a miss.
  function resolveImpact(ev) {
    const fp0 = ev.footprint && Array.isArray(ev.footprint.pos) ? ev.footprint : null;
    let u = Array.isArray(ev.dir) ? vnorm(ev.dir) : null;
    const ring = !ev.zone || /^ext\.ring\.s\d$/.test(ev.zone), hm = /^ext\.(hub|spoke\.([a-f]))$/.exec(ev.zone || '');
    if (ev.footprint && Array.isArray(ev.footprint.p3)) {
      const p3 = ev.footprint.p3, n3 = vnorm(ev.footprint.n3 || p3) || [1, 0, 0], deg = ((Math.atan2(p3[2], p3[0]) * R2D) % 360 + 360) % 360;
      return { fp: Object.assign({ radiusM: 0.5 }, ev.footprint, { pos: fp0 ? fp0.pos : [deg, p3[1]], n3 }), zone: ev.zone || 'ext.hub', dir: u || n3.map((x) => -x), hub: true };
    }
    if ((!ring && !hm) || (ring && fp0 && (Number.isFinite(fp0.d) || !u))) return { fp: fp0, zone: ev.zone, dir: u || (fp0 && ring ? faceNormal(fp0).map((x) => -x) : null) };
    if (!u) u = isoDir(O.rng);
    const e1 = vnorm(Math.abs(u[1]) < 0.9 ? [u[2], 0, -u[0]] : [1, 0, 0].map((x, i) => x - u[0] * u[i])), e2 = [u[1] * e1[2] - u[2] * e1[1], u[2] * e1[0] - u[0] * e1[2], u[0] * e1[1] - u[1] * e1[0]];
    let hit = null;
    const from = (c) => castRay([c[0] - u[0] * MMOD.castL, c[1] - u[1] * MMOD.castL, c[2] - u[2] * MMOD.castL], u);
    if (hm) {
      // Note: PENETRATE: aim uniform over the named body's silhouette: the hub as a disc of r SPHERE_OUTER, a spoke as its projected rectangle (axis ρ SPHERE_OUTER…CEIL_RHO × 2·SPOKE_R across); a nearer surface on the way takes the hit.
      const k = hm[2] ? L6F.indexOf(hm[2]) : -1;
      for (let q = 0; q < 64 && !(hit && hit.p); q++) {
        let c;
        if (k < 0) { const r = C.SPHERE_OUTER * Math.sqrt(O.rng.next()), g = TAU * O.rng.next(); c = [e1[0] * r * Math.cos(g) + e2[0] * r * Math.sin(g), e1[1] * r * Math.cos(g) + e2[1] * r * Math.sin(g), e1[2] * r * Math.cos(g) + e2[2] * r * Math.sin(g)]; }
        else { const a = [Math.cos(C.SPOKE_THETA[k]), 0, Math.sin(C.SPOKE_THETA[k])], s = C.SPHERE_OUTER + (C.CEIL_RHO - C.SPHERE_OUTER) * O.rng.next(), w = vnorm([u[1] * a[2] - u[2] * a[1], u[2] * a[0] - u[0] * a[2], u[0] * a[1] - u[1] * a[0]]) || e1, l = C.SPOKE_R * (2 * O.rng.next() - 1); c = [a[0] * s + w[0] * l, w[1] * l, a[2] * s + w[2] * l]; }
        hit = from(c);
      }
    } else if (fp0) {
      const th = fp0.pos[0] * D2R, y = Math.max(-C.TUBE_R + 0.5, Math.min(C.TUBE_R - 0.5, fp0.pos[1]));
      hit = from([C.R_TUBE * Math.cos(th), y, C.R_TUBE * Math.sin(th)]);
    } else {
      // Note: VAL-DEBRIS: uniform aim over the disc covering the station, rejection on misses: impacts follow the projected cross-section (PENETRATE: hub, caps and spokes included).
      const Rb = C.R_TUBE + C.TUBE_R;
      for (let k = 0; k < 64 && !(hit && hit.p); k++) {
        const r = Rb * Math.sqrt(O.rng.next()), g = TAU * O.rng.next(), a = r * Math.cos(g), b = r * Math.sin(g);
        hit = from([e1[0] * a + e2[0] * b, e1[1] * a + e2[1] * b, e1[2] * a + e2[2] * b]);
      }
    }
    if (!hit || !hit.p) return { fp: null, zone: ev.zone || null, dir: u, miss: true };
    const p = hit.p, deg = ((Math.atan2(p[2], p[0]) * R2D) % 360 + 360) % 360;
    if (hit.hub) {
      const fp = Object.assign({}, fp0 || {}, { pos: [deg, p[1]], p3: p.slice(), n3: hit.n, part: hit.surf, radiusM: (fp0 && fp0.radiusM) || 0.5 });
      delete fp.d;
      return { fp, zone: hit.surf === 'spoke' ? 'ext.spoke.' + L6F[hit.k] : 'ext.hub', dir: u, hub: true, aim: fp0 ? fp0.pos : null };
    }
    const fp = Object.assign({}, fp0 || {}, { pos: [deg, p[1]], d: Math.hypot(p[0], p[2]) - C.R_TUBE, radiusM: (fp0 && fp0.radiusM) || 0.5 });
    return { fp, zone: 'ext.ring.s' + ((Math.floor(deg / 60) % 6) + 1), dir: u, aim: fp0 ? fp0.pos : null };
  }
  // Note: VAL-DEBRIS: energy partition: an intact body (1 fragment) delivers everything at one point; a cloud of independent pieces follows the breakup-model rank-size law (energy ∝ d³, d_i ∝ i^(−1/1.71)), its next 12 pieces placed individually; a spray from an upstream breakup (breakup: true, or > 50 fragments without a stated largest piece) keeps its largest piece at min(10 %, 20 × mean).
  function partition(ev) {
    const v = Math.max(0.5, ev.velocityKms || 10) * 1000;
    const N = Math.max(1, Math.round(ev.fragments || 1));
    const rho = Number.isFinite(ev.densityKgM3) ? ev.densityKgM3 : Number.isFinite(ev.densityGcc) ? ev.densityGcc * 1000 : ev.source === 'meteoroid' ? MMOD.rhoMet : MMOD.rhoDeb;
    const dL = ev.largestMm || (ev.sizeMm ? ev.sizeMm[1] : 0);
    const eL = dL > 0 ? 0.5 * rho * (Math.PI / 6) * Math.pow(dL / 1000, 3) * v * v : 0;
    // Note: VAL-DEBRIS: a stated largest piece means a measured cloud (rank-size); a breakup spray names its parent with breakup: true.
    const breakup = ev.breakup === true || (ev.breakup === undefined && N > 50 && !(ev.largestMm > 0));
    const dMin3 = ev.sizeMm && dL > 0 ? Math.pow(Math.min(1, ev.sizeMm[0] / dL), 3) : 0;
    const w = (i) => Math.max(Math.pow(i, -3 / MMOD.sbmB), dMin3);
    let wSum = 1;
    if (!breakup && N > 1) { wSum = 0; for (let i = 1; i <= N; i++) wSum += w(i); }
    const given = Number.isFinite(ev.energyJ) && ev.energyJ > 0;
    const total = given ? ev.energyJ : breakup || N === 1 ? eL : eL * wSum;
    let primaryJ;
    if (N === 1) primaryJ = total;
    else if (breakup) primaryJ = Math.min(0.1 * total, (20 * total) / N);
    else primaryJ = Math.min(total, eL > 0 ? eL : total / wSum);
    const rest = Math.max(0, total - primaryJ);
    const pieces = [];
    let sprayN = N - 1, perJ = sprayN > 0 ? rest / sprayN : 0;
    let unplacedJ = 0;
    if (!breakup && N > 1 && rest > 0) {
      // Note: VAL-DEBRIS: no piece may exceed the stated largest; energy beyond what the size distribution holds is reported as unplaced (inconsistent input), never inflated into pieces.
      const K = Math.min(N - 1, 12), scale = Math.min(rest / (wSum - w(1)), primaryJ / w(1));
      for (let i = 2; i <= K + 1; i++) pieces.push(w(i) * scale);
      sprayN = N - 1 - K;
      const left = Math.max(0, rest - pieces.reduce((x, y) => x + y, 0));
      let wTail = wSum; for (let i = 1; i <= K + 1; i++) wTail -= w(i);
      perJ = sprayN > 0 ? Math.min(left, Math.max(0, wTail) * scale) / sprayN : 0;
      unplacedJ = left - perJ * sprayN;
    }
    if (!(perJ > 0)) sprayN = 0;
    return { total, primaryJ, sprayN, perJ, pieces, unplacedJ, v, rho, dL, massKg: dL > 0 ? rho * (Math.PI / 6) * Math.pow(dL / 1000, 3) : (2 * primaryJ) / (v * v), mode: N === 1 ? 'intact' : breakup ? 'breakup' : 'cloud' };
  }
  // Note: VAL-DEBRIS: footprint moved by ds along the ring and du across the tube surface (FLIGHT's metric: arc at R_OUTER, tube arc at TUBE_R).
  function offsetFoot(fp, ds, du) {
    // Note: PENETRATE: a 3-D footprint (hub, caps, spokes) moves in its tangent plane; the struck surface projects it back.
    if (Array.isArray(fp.p3)) { const n = vnorm(fp.n3 || fp.p3) || [1, 0, 0], e1 = vnorm(Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]), e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]]; return Object.assign({}, fp, { p3: fp.p3.map((x, i) => x + e1[i] * ds + e2[i] * du) }); }
    return offsetFootTube(fp, ds, du);
  }
  function offsetFootTube(fp, ds, du) { const a = Math.atan2(fp.pos[1], -footD(fp)) + du / C.TUBE_R; return Object.assign({}, fp, { pos: [(((fp.pos[0] + (ds / C.R_OUTER) * R2D) % 360) + 360) % 360, C.TUBE_R * Math.sin(a)], d: -C.TUBE_R * Math.cos(a) }); }
  // Note: VAL-DEBRIS: exposed targets of the struck sector and its neighbours (a footprint near a sector edge reaches both); compartment exposure stand-ins are left out where DMG's per-cell glass and hull model exists (one breach model, no double count).
  function debrisTargets(zone) {
    const m = /^ext\.ring\.s(\d)$/.exec(zone || '');
    // Note: PENETRATE: hub and spoke zones: compartment stand-ins are left out where the per-cell glass/hull model covers the surface (as for the ring).
    if (!m) { const L = exposedTargets(zone); return /^ext\.(hub|spoke\.)/.test(zone || '') && L.some((tg) => typeof tg.ex.intercept === 'function') ? L.filter((tg) => !/^atm\./.test(tg.id)) : L; }
    const k = +m[1] - 1, out = [], seen = new Set();
    for (const z of [zone, 'ext.ring.s' + (((k + 5) % 6) + 1), 'ext.ring.s' + (((k + 1) % 6) + 1)]) {
      for (const tg of exposedTargets(z)) {
        if (seen.has(tg.id)) continue;
        if (z !== zone && typeof tg.ex.intercept !== 'function' && !tg.ex.pos) continue;
        seen.add(tg.id); out.push(tg);
      }
    }
    return out.some((tg) => typeof tg.ex.intercept === 'function') ? out.filter((tg) => !/^atm\./.test(tg.id)) : out;
  }
  // Note: VAL-DEBRIS: the largest body lands on the one item covering the footprint centre, else on the structural surface containing it, else (no geometry) on the zone's largest item.
  function primaryTarget(targets, fp, noCover) {
    if (!fp || !fp.pos) { let best = null; for (const tg of targets) if (!best || tg.ex.area * (1 - tg.ex.shield) > best.ex.area * (1 - best.ex.shield)) best = tg; return best ? { tg: best, cover: null } : null; }
    let cover = null, cd = Infinity;
    for (const tg of targets) {
      if (noCover || typeof tg.ex.intercept === 'function' || !tg.ex.pos) continue;
      const dArc = C.R_OUTER * (((tg.ex.pos[0] - fp.pos[0] + 540) % 360) - 180) * D2R, dy = tg.ex.pos[1] - fp.pos[1];
      const dd = Number.isFinite(tg.ex.d) ? tg.ex.d - footD(fp) : 0, dist = Math.hypot(dArc, dy, dd);
      if (dist <= Math.sqrt(tg.ex.area / Math.PI) && dist < cd) { cd = dist; cover = tg; }
    }
    let surf = null, sm = 0.3;
    const probe = { footprint: Object.assign({}, fp, { radiusM: 0.05 }), fragments: 1 };
    for (const tg of targets) {
      if (typeof tg.ex.intercept !== 'function') continue;
      const mm = expectedHits(probe, tg);
      if (mm > sm) { sm = mm; surf = tg; }
    }
    return cover || surf ? { tg: cover || surf, cover: cover ? surf : null } : null;
  }
  function debrisEvent(ev) {
    const t = O.clock.t;
    const imp = resolveImpact(ev);
    const pt = partition(ev);
    const fp = imp.fp;
    const zone = imp.zone || ev.zone;
    ev.resolved = { zone, footprint: fp, dir: imp.dir, hub: !!imp.hub, miss: !!imp.miss, mode: pt.mode, totalJ: pt.total - pt.unplacedJ, unplacedJ: pt.unplacedJ, primaryJ: pt.primaryJ, sprayN: pt.sprayN, perJ: pt.perJ, massKg: pt.massKg };
    const damage = [];
    if (imp.miss) return damage;
    const targets = debrisTargets(zone);
    // Note: VAL-DEBRIS: loads = bodies placed at one point each: the largest at the centre, a cloud's next pieces at Gaussian offsets (H.ops.rng); a covering item takes a body up to its destruction energy, the rest passes into the surface below.
    const loads = [];
    const place = (pfp, e, noCover) => {
      const p = primaryTarget(targets, pfp, noCover);
      if (!p || !(e > 0)) return;
      const onTop = p.cover ? Math.min(e, p.tg.ex.hardJ) : e;
      loads.push({ tg: p.tg, fp: pfp, e: onTop });
      if (p.cover && e > onTop) loads.push({ tg: p.cover, fp: pfp, e: e - onTop });
    };
    // Note: VAL-DEBRIS: after an upstream breakup the covering item was the breakup site, so the largest piece rides in the spray onto the structure.
    place(fp, pt.primaryJ, pt.mode === 'breakup');
    if (fp && pt.pieces.length) {
      const sg = Math.max(0.5, fp.radiusM || 6), R = O.rng;
      for (const e of pt.pieces) { const g1 = Math.sqrt(-2 * Math.log(Math.max(1e-9, R.next()))), g2 = TAU * R.next(); place(offsetFoot(fp, sg * g1 * Math.cos(g2), sg * g1 * Math.sin(g2)), e, false); }
    }
    const sprayEv = Object.assign({}, ev, { footprint: fp, zone, fragments: pt.sprayN });
    // Note: VAL-DEBRIS: a spray reaches a structural face only if that face (at its point nearest the footprint) looks toward the arrival direction; the far side of the tube is shadowed.
    const faces = (tg) => {
      if (!fp || !imp.dir || typeof tg.ex.intercept !== 'function' || !Number.isFinite(tg.ex.d)) return true;
      const A0 = Math.acos(20 / C.TUBE_R), af = Math.atan2(fp.pos[1], -footD(fp));
      const a = tg.ex.d < 0 ? Math.max(-A0, Math.min(A0, af)) : Math.abs(af) < A0 ? (af < 0 ? -A0 : A0) : af, th = fp.pos[0] * D2R;
      const n = [-Math.cos(a) * Math.cos(th), Math.sin(a), -Math.cos(a) * Math.sin(th)];
      return n[0] * imp.dir[0] + n[1] * imp.dir[1] + n[2] * imp.dir[2] < 0.02;
    };
    const hitOf = (tg, pfp, expHits, prim) => {
      const E = expHits * pt.perJ + prim;
      const severity = E / tg.ex.hardJ;
      if (severity < 0.01) return;
      // Note: DMG-SIM: the spray geometry travels with the hit (additive fields) so structural models can place cells and fragment sizes.
      // Note: VAL-DEBRIS: fragments/perJ describe the spray only; primaryJ is one body at the footprint centre (energy conserved: Σ primaryJ + fragments × perJ = totalJ).
      const hit = { event: ev.id, kind: 'debris', mechanism: tg.ex.mechanism || 'impact', zone, t, hits: Math.round(expHits) + (prim > 0 ? 1 : 0) || 1, energyJ: E, severity, expHits, perJ: pt.perJ, fragments: expHits > 0 ? pt.sprayN : 0, primaryJ: prim, footprint: pfp || null, dir: imp.dir || null, largestMm: pt.dL || null, velocityKms: pt.v / 1000, densityKgM3: pt.rho, totalJ: pt.total, mode: pt.mode };
      damage.push(applyHit(tg, hit));
      if (tg.id === 'comms.relay_a') { relay.damage = Math.max(relay.damage, severity); if (severity >= 1) relay.alive = false; }
      // Note: fallback when the conduit's feeder cable is not registered as its own exposed item.
      if (tg.ex.conductors && severity >= 0.5 && !O.entity.has(tg.ex.conductors.cable)) damage.push(...powerFault(tg.ex.conductors.circuit, { event: ev.id, kind: 'transient', t, energyJ: E, source: tg.id, bus: tg.ex.conductors.bus }, tg.ex.conductors.victims));
    };
    for (const tg of targets) {
      const expHits = pt.sprayN > 0 && faces(tg) ? expectedHits(sprayEv, tg) : 0;
      const prim = loads.filter((l) => l.tg === tg && l.fp === fp).reduce((x, l) => x + l.e, 0);
      hitOf(tg, fp, expHits, prim);
    }
    for (const l of loads) if (l.fp !== fp) hitOf(l.tg, l.fp, 0, l.e);
    // Note: the hull acoustic network registers the impacts after the fact (it cannot see them coming).
    if (alive('env.hull_monitor')) {
      envState.impacts += Math.max(1, Math.round((ev.fragments || 1) * 0.1));
      envState.lastImpact = { t, zone, energyJ: pt.total, event: ev.id };
      O.diag.raise({ code: 'E-EVT-0501', device: 'env.hull_monitor', detail: 'impact signature in ' + zone + ', acoustic energy estimate ' + O.fmtNum(pt.total / 1000) + ' kJ' });
    }
    return damage;
  }
  function radiationStart(ev) {
    const t = O.clock.t;
    const delay = ev.delayS || 1500;
    envState.spe = {
      id: ev.id, tFlare: t, tOnset: t + delay, tPeak: t + delay + (ev.riseS || 4 * 3600), decayS: ev.decayS || 12 * 3600, peakPfu: ev.peakPfu || 800,
      xrayPeak: ev.xrayWm2 || 1e-4, storm: ev.storm !== undefined ? ev.storm : 0.5, detectable: ev.detectable !== false, notedFlare: false, notedOnset: false, dose: {}, zones: ev.zones || ['ext.ring.s1', 'ext.ring.s2', 'ext.ring.s3', 'ext.ring.s4', 'ext.ring.s5', 'ext.ring.s6'],
    };
    return [];
  }
  function thermalStart(ev) {
    envState.thermal.push({ id: ev.id, zone: ev.zone, footprint: ev.footprint, fluxWm2: ev.fluxWm2 || 4000, until: O.clock.t + (ev.durationS || 1200), durationS: ev.durationS || 1200, heat: {} });
    if (alive('env.hull_monitor')) O.diag.raise({ code: 'E-EVT-0530', device: 'env.hull_monitor', detail: 'skin temperature rise in ' + ev.zone + ' (absorbed flux ' + O.fmtNum(ev.fluxWm2 || 4000) + ' W/m2)' });
    return [];
  }
  function stepRadiation(dt, t) {
    const e = envState.spe;
    if (!e) return;
    if (e.detectable && !e.notedFlare && t >= e.tFlare && alive('env.solar_monitor')) {
      e.notedFlare = true;
      const est = Math.round((e.tOnset - t) / 60);
      envState.detections.push({ t, kind: 'flare', instrument: 'env.solar_monitor', text: 'X-ray flare ' + spe.xray(t + 600).toExponential(1) + ' W/m2; proton arrival typically 15–40 min after onset' });
      O.diag.raise({ code: 'E-EVT-0510', device: 'env.solar_monitor', detail: 'solar X-ray flare registered; energetic protons typically follow within 15–40 min (est. ' + est + ' min from velocity dispersion)' });
      sensorEvent('env.solar_monitor', 'FLARE', { xray_flux: spe.xray(t), estimate: O.qty('DURATION', est, 'min') });
    }
    const pf = spe.pfu(t);
    if (!e.notedOnset && pf >= 10 && alive('env.solar_monitor')) {
      e.notedOnset = true;
      envState.detections.push({ t, kind: 'proton', instrument: 'env.solar_monitor', text: 'proton flux above 10 pfu' });
      O.diag.raise({ code: 'E-EVT-0511', device: 'env.solar_monitor', detail: 'energetic proton flux above 10 pfu (>10 MeV)' });
      sensorEvent('env.solar_monitor', 'PROTON_ONSET', { proton_flux: pf });
    }
    // Note: exterior electronics integrate dose while the event lasts; owners receive it once at the end.
    const f = flux(t);
    const gyPerS = (f.spe * 1e-6 / 3600);
    e.accum = (e.accum || 0) + gyPerS * dt;
    if (t > e.tPeak && pf < 1) {
      const damage = [];
      for (const z of e.zones) for (const tg of exposedTargets(z)) {
        if (damage.some((d) => d.id === tg.id)) continue;
        const doseGy = e.accum * (1 - tg.ex.shield) * 5;
        const sev = doseGy / (tg.ex.hardGy || 50);
        if (sev < 0.05) continue;
        damage.push(applyHit(tg, { event: e.id, kind: 'radiation', mechanism: 'dose', zone: z, t, hits: 0, energyJ: 0, doseGy, severity: sev }));
      }
      emitEvent({ id: e.id, kind: 'radiation', t: e.tFlare, detected: e.notedFlare, zones: e.zones, damage, peakPfu: e.peakPfu });
      envState.spe = null;
      if ((e.notedFlare || e.notedOnset) && alive('env.solar_monitor')) sensorEvent('env.solar_monitor', 'QUIET', { proton_flux: pf });
    }
  }
  function stepThermal(dt, t) {
    for (let i = envState.thermal.length - 1; i >= 0; i--) {
      const th = envState.thermal[i];
      for (const tg of exposedTargets(th.zone)) {
        // Note: fraction of the item's area inside the heated spot (zone-average share for items without a hull position).
        const spot = { fragments: TAU * Math.pow((th.footprint && th.footprint.radiusM) || 20, 2), footprint: th.footprint, zone: th.zone };
        // Note: DMG-SIM: an intercept hook returns the heated area (m2) directly.
        if (typeof tg.ex.intercept === 'function') { th.heat[tg.id] = (th.heat[tg.id] || 0) + th.fluxWm2 * expectedHits(spot, tg) * dt; continue; }
        const frac = th.footprint ? Math.min(1, fluenceAt(spot, tg.ex)) : 1;
        th.heat[tg.id] = (th.heat[tg.id] || 0) + th.fluxWm2 * tg.ex.area * (1 - tg.ex.shield) * frac * dt;
      }
      // Note: VAL-THERMAL: structures (intercept) and owners that opt in (exposure liveHeat) get the exposure while it lasts, every 10 s, so heating acts in time.
      if (t < th.until && t >= (th.nextLive || 0)) {
        th.nextLive = t + 10;
        const e0 = th.until - th.durationS;
        for (const tg of exposedTargets(th.zone)) {
          if (typeof tg.ex.intercept !== 'function' && !tg.ex.liveHeat) continue;
          const spot = { fragments: TAU * Math.pow((th.footprint && th.footprint.radiusM) || 20, 2), footprint: th.footprint, zone: th.zone };
          const areaM2 = typeof tg.ex.intercept === 'function' ? expectedHits(spot, tg) : tg.ex.area * (1 - tg.ex.shield) * (th.footprint ? Math.min(1, fluenceAt(spot, tg.ex)) : 1);
          if (!(areaM2 > 1e-3) || !tg.fn) continue;
          const sevArg = Object.assign(new Number(0), { event: th.id, kind: 'thermal', mechanism: 'heat', live: true, zone: th.zone, t, hits: 0, energyJ: 0, severity: 0, fluxWm2: th.fluxWm2, areaM2, elapsedS: t - e0, durationS: th.durationS, footprint: th.footprint || null, redirectedLight: true });
          try { tg.fn(sevArg, sevArg); } catch (err) { H.error('ops-flight: live heat ' + tg.id, err); }
        }
      }
      if (t >= th.until) {
        const damage = [];
        for (const tg of exposedTargets(th.zone)) {
          const q = th.heat[tg.id] || 0;
          const sev = q / (tg.ex.hardHeatJ || 2e8);
          if (sev < 0.01) continue;
          damage.push(applyHit(tg, { event: th.id, kind: 'thermal', mechanism: 'heat', zone: th.zone, t, hits: 0, energyJ: q, heatJ: q, severity: sev, fluxWm2: th.fluxWm2, durationS: th.durationS || null, elapsedS: th.durationS || null, footprint: th.footprint || null, redirectedLight: true }));
        }
        emitEvent({ id: th.id, kind: 'thermal', t: th.until, detected: false, zones: [th.zone], damage });
        envState.thermal.splice(i, 1);
      }
    }
  }
  function emitEvent(e) {
    envLog({ event: e.id, kind: e.kind, detected: e.detected, zones: e.zones, damage: e.damage.map((d) => d.id + ':' + (d.mechanism || '') + ':' + O.fmtNum(d.severity)) });
    H.events.emit('ops-event', e);
  }

  // ------------------------------------------------------------ incident engine: scenario + seeded random events
  // Note: built-in copy of the contract §7 opening incident: a 30 mm fragment (≈40 g, 10 km/s, 2.2 MJ, below the ≈10 cm tracking threshold) breaks up on the s4 service conduit bumper; its spray covers both control-link slots, the feeder cable and radiator B.
  const OPENING = {
    id: 'scn.opening_debris', seed: 1847,
    events: [{ id: 'evt.opening_debris', t: 1, kind: 'debris', zone: 'ext.ring.s4', footprint: { pos: [212.0, -47], d: 28.566, radiusM: 6 }, fragments: 520, sizeMm: [0.5, 30], largestMm: 30, breakup: true, velocityKms: 10, energyJ: 2.16e6, detectable: false, expect: ['mod.link_b', 'mod.link_b2', 'thermal.radiator_b', 'power.cb.s4.hull', 'thermal.controller_b'] }],
  };
  // Note: C12-FLIGHT perf: the merged scenario is rebuilt only when CONTENT's scenario object, its event list or the list length changes.
  const scnMemo = { s: null, evs: null, n: -1, out: null };
  function scenario() {
    let s = null;
    try { const c = O.content && O.content.scenario; s = typeof c === 'function' ? c() : c; } catch (e) { s = null; }
    if (!s || !Array.isArray(s.events) || !s.events.length) return OPENING;
    if (scnMemo.s === s && scnMemo.evs === s.events && scnMemo.n === s.events.length) return scnMemo.out;
    scnMemo.s = s; scnMemo.evs = s.events; scnMemo.n = s.events.length; scnMemo.out = scenarioMerge(s);
    return scnMemo.out;
  }
  function scenarioMerge(s) {
    // Note: CONTENT's data wins field by field; missing geometry falls back to the built-in encounter.
    // Attention: for the canonical opening encounter FLIGHT's tuned impact geometry (footprint, fragments, energy) overrides CONTENT's values (logged in notes/ops-flight.md).
    const events = s.events.map((ev) => {
      // Note: E-004: the canonical opening impact is at world t=1 (D214 10:05:00).
      const canon = ev.kind === 'debris' && ev.zone === 'ext.ring.s4' && Math.abs((ev.t || 0) - 1) < 1;
      const base = OPENING.events.find((b) => b.id === ev.id) || (canon ? OPENING.events[0] : {});
      const geo = canon ? { footprint: base.footprint, fragments: base.fragments, energyJ: base.energyJ, sizeMm: base.sizeMm, largestMm: base.largestMm, breakup: base.breakup, velocityKms: base.velocityKms } : { footprint: ev.footprint || base.footprint };
      return Object.assign({}, base, ev, geo, { contentGeometry: canon ? { footprint: ev.footprint, fragments: ev.fragments, energyJ: ev.energyJ } : undefined });
    });
    return Object.assign({}, s, { events });
  }
  function fireEvent(ev) {
    let damage = [];
    if (ev.kind === 'debris') damage = debrisEvent(ev);
    else if (ev.kind === 'radiation') { radiationStart(ev); return; }
    else if (ev.kind === 'thermal') { thermalStart(ev); return; }
    const rs = ev.resolved || {};
    emitEvent({ id: ev.id, kind: ev.kind, t: O.clock.t, detected: !!envState.detected[ev.id], zones: [rs.zone || ev.zone], damage, fragments: ev.fragments, energyJ: Number.isFinite(rs.totalJ) ? rs.totalJ : ev.energyJ, footprint: rs.footprint || ev.footprint || null, dir: rs.dir || null, mode: rs.mode || null, primaryJ: rs.primaryJ, massKg: rs.massKg });
  }
  // Note: an instrument can only report what it can see: the proximity radar tracks objects ≥ 10 cm inside 300 km (≈30 s at 10 km/s).
  function lookahead(ev, t) {
    if (envState.detected[ev.id] || ev.kind !== 'debris' || !ev.detectable) return;
    const largest = ev.largestMm || (ev.sizeMm ? ev.sizeMm[1] : 0);
    if (largest < P.RADAR_MIN_MM) return;
    const lead = P.RADAR_RANGE_KM / Math.max(0.5, ev.velocityKms || 10);
    if (t >= ev.t - lead && t < ev.t && alive('env.proximity_radar')) {
      envState.detected[ev.id] = t;
      const tr = { t, id: 'TRK-' + String(envState.tracks.length + 1).padStart(3, '0'), zone: ev.zone, sizeMm: largest, rangeKm: (ev.t - t) * (ev.velocityKms || 10), tca: ev.t };
      envState.tracks.push(tr);
      envState.detections.push({ t, kind: 'track', instrument: 'env.proximity_radar', text: tr.id + ' closing object ~' + Math.round(largest / 10) + ' cm, closest approach ' + O.clock.fmt(ev.t) + ' near ' + ev.zone });
      O.diag.raise({ code: 'E-EVT-0520', device: 'env.proximity_radar', detail: tr.id + ': closing object ~' + Math.round(largest / 10) + ' cm, time to closest approach ' + Math.round(ev.t - t) + ' s, predicted sector ' + ev.zone });
      sensorEvent('env.proximity_radar', 'TRACK', { track: tr.id, size: O.qty('LENGTH', largest, 'mm'), time_to_approach: O.qty('DURATION', Math.round(ev.t - t), 's'), zone: ev.zone || 'unknown' });
    }
  }
  const randomEvents = [];
  // Note: Poisson draws every 10 min: damaging meteoroids (≥ 0.1 g) ~10 per year, registered micro-impacts (≥ ~0.2 mg, ≥ ~50 J) ~2 per hour, solar proton events ~1 per 25 days (no fixed cadence).
  // Note: VAL-DEBRIS: sporadic meteoroids ≥ 0.1 g (≈ 10 per year on the ship, research F4): mass from the cumulative slope m^−1.21, speed log-normal 11–72 km/s (mean ≈ 22), isotropic arrival; the impact point is fixed at once (uniform over the silhouette seen from that direction), so a radar track names the true sector and saves replay it; PENETRATE: hub, caps and spokes are part of that silhouette.
  function drawMeteoroid(R, t) {
    const m = Math.min(MMOD.mMaxKg, MMOD.m0Kg * Math.pow(Math.max(1e-12, R.next()), -1 / MMOD.slope));
    const g = Math.sqrt(-2 * Math.log(Math.max(1e-12, R.next()))) * Math.cos(TAU * R.next());
    const vk = Math.min(MMOD.vMax, MMOD.vMin + Math.exp(MMOD.vLogMed + MMOD.vLogSig * g));
    const dMm = 1000 * Math.cbrt((6 * m) / (Math.PI * MMOD.rhoMet));
    const ev = { id: 'evt.rnd_debris_' + Math.round(t), t: t + 60, kind: 'debris', source: 'meteoroid', zone: null, dir: isoDir(R), fragments: 1, largestMm: dMm, velocityKms: vk, densityKgM3: MMOD.rhoMet, energyJ: 0.5 * m * vk * vk * 1e6, detectable: dMm >= P.RADAR_MIN_MM };
    const imp = resolveImpact(ev);
    ev.zone = imp.zone; ev.footprint = imp.fp; ev.dir = imp.dir;
    return imp.miss ? null : ev;
  }
  function stepRandom(t) {
    if (t < envState.nextRandom) return;
    envState.nextRandom = t + 600;
    const R = O.rng;
    const pMicro = 1 - Math.exp(-600 / 1800);
    if (R.next() < pMicro && alive('env.hull_monitor')) { envState.impacts++; envState.lastImpact = { t, zone: 'ext.ring.s' + (Math.floor(R.next() * 6) + 1), energyJ: 50 * Math.pow(Math.max(1e-6, R.next()), -1 / MMOD.slope), event: 'micro' }; }
    // Note: the 6 h meteoroid gate counts from the clock boot (world t = -H.C.RUN_EPOCH_SHIFT_S, E-005), so the first draw stays at D214 16:00.
    if (t < 6 * 3600 - H.C.RUN_EPOCH_SHIFT_S) return;
    // Note: VAL-DEBRIS: Poisson occurrence of a ≥ 0.1 g meteoroid (drawMeteoroid).
    if (R.next() < 1 - Math.exp((-600 * MMOD.perYear) / (365.25 * 86400))) { const ev = drawMeteoroid(R, t); if (ev) randomEvents.push(ev); }
    if (!envState.spe && R.next() < 1 - Math.exp(-600 / (25 * 86400))) {
      const severe = R.next() < 0.1;
      randomEvents.push({ id: 'evt.rnd_spe_' + Math.round(t), t: t + 1, kind: 'radiation', peakPfu: severe ? R.range(2000, 20000) : R.range(10, 500), xrayWm2: R.range(2e-5, 5e-4), delayS: R.range(900, 2400), storm: R.range(0.1, 0.8), detectable: R.next() < 0.85 });
    }
    // Note: exceptional thermal exposure ~1 per 30 days: a ring-mirror facet drive fault throws concentrated sunlight (2–4 suns) onto a lower-hull spot until the facet recovers or eclipse begins; seen only by the hull skin sensors once it happens.
    if (!envState.thermal.length && R.next() < 1 - Math.exp(-600 / (30 * 86400))) {
      const k = Math.floor(R.next() * 6), suns = R.range(2, 4), dur = R.range(900, 3600), lat = R.range(-50, 50), rad = R.range(8, 25), lon = k * 60 + R.range(3, 57);
      const st = sunNow(t);
      // Note: DMG-SIM: the ring mirror sits inboard on −Y, so a mispointed facet lands on the −Y side glass or the −Y lower hull (side from the drawn latitude, rng sequence unchanged).
      if (!st.inEclipse) randomEvents.push({ id: 'evt.rnd_thermal_' + Math.round(t), t: t + 1, kind: 'thermal', zone: 'ext.ring.s' + (k + 1), footprint: { pos: [lon, lat], radiusM: rad, d: lat < 10 ? -Math.sqrt(Math.max(400, C.TUBE_R * C.TUBE_R - lat * lat)) : Math.sqrt(Math.max(0, C.TUBE_R * C.TUBE_R - lat * lat)) }, fluxWm2: Math.round(1361 * suns), durationS: Math.round(st.eclipseIn !== null ? Math.max(120, Math.min(dur, st.eclipseIn)) : dur), cause: 'mirror facet mispointing' });
    }
  }
  function sunNow(t) {
    try { const s = O.flight.state(); return { inEclipse: !!s.inEclipse, eclipseIn: Number.isFinite(s.eclipseIn) ? s.eclipseIn : null }; } catch (e) { return { inEclipse: false, eclipseIn: null }; }
  }
  function stepEvents(dt, t) {
    // Note: C12-FLIGHT perf: both lists are walked in place (no per-tick copies); events appended while firing wait for the next tick.
    const lists = [envState.noIncident ? null : scenario().events, randomEvents];
    for (const lst of lists) {
      if (!lst) continue;
      for (let i = 0, n = lst.length; i < n; i++) {
        const ev = lst[i];
        if (!ev || envState.fired[ev.id]) continue;
        lookahead(ev, t);
        if (t >= ev.t) { envState.fired[ev.id] = t; fireEvent(ev); }
      }
    }
    for (let i = randomEvents.length - 1; i >= 0; i--) if (envState.fired[randomEvents[i].id]) randomEvents.splice(i, 1);
    stepRandom(t);
    stepRadiation(dt, t);
    stepThermal(dt, t);
  }

  // ------------------------------------------------------------ catalogue, types, diagnostics
  const qS = (dim, val, unit, src, quality) => O.sample(O.qty(dim, val, unit), src, quality || 'good');
  function defineCatalogue() {
    O.catalog.define({
      code: 'COM_PLAN', version: 1, title: 'Contact planning interface', manual: 'IF-COM-PLAN-001', manualRev: 1,
      doc: 'Forecasts contact opportunities with moored buoy gateway G-2 on Calliope-3 through relay A from the current trajectory, relay ephemeris and comms-mast field of regard.',
      members: {
        next_window: { kind: 'op', cap: 'comms', params: {}, result: 'OP<OPPORTUNITY>', errors: ['E-PLN-0402', 'E-PLN-0405'], doc: 'Returns a handle that follows one physical contact opportunity (the next feasible relay pass). Status forecast → open → closed, or unreachable when the current trajectory no longer permits it. Flags: open (true only while the contact is open), opened, closed. Estimated open/close times are revised after manoeuvres; the handle never preserves an obsolete timer.' },
        range: { kind: 'obs', type: 'LENGTH', unit: 'km', doc: 'Current ship–relay A range.' },
        elevation: { kind: 'obs', type: 'ANGLE', unit: 'deg', doc: 'Relay A elevation above the buoy gateway horizon; the buoy links only above 15°.' },
        window_open: { kind: 'obs', type: 'BOOL', doc: 'True while contact geometry exists now.' },
        next_open: { kind: 'obs', type: 'DURATION', unit: 'min', doc: 'Time until the next feasible window opens (0 while open).' },
        delay: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'One-way propagation delay buoy gateway → relay → ship.' },
        link_rate: { kind: 'obs', type: 'DATARATE', unit: 'Mbit/s', doc: 'Instantaneous link capacity (uplink or crosslink limited); 0 without geometry.' },
        mast_angle: { kind: 'obs', type: 'ANGLE', unit: 'deg', doc: 'Angle between the relay direction and the −Y mast axis; the ring blocks beyond 110°.' },
        line_of_sight: { kind: 'obs', type: 'BOOL', doc: 'True when Calliope-3 does not occult relay A.' },
      },
    });
    O.catalog.define({
      code: 'FLT_CTL', version: 1, title: 'Flight control interface', manual: 'IF-FLT-CTL-001', manualRev: 1,
      doc: 'Guidance, navigation and main propulsion. Thrust acts only along the spin axis (aft cluster +Y, fore cluster −Y); burns are placed where that axis best matches the requested direction.',
      members: {
        plan_burn: { kind: 'op', cap: 'flight', params: { direction: { type: 'ENUM', values: DIRS.slice(), required: true, doc: 'Orbital direction of the change.' }, delta_v: { type: 'SPEED', required: true, unit: 'm/s', doc: 'Requested effective velocity change.' } }, result: 'OP<PLAN>', errors: ['E-PLN-0401', 'E-FLT-0102'], doc: 'Computes a burn (start, duration, cluster, propellant, predicted period) on the current trajectory. Does not fire anything.' },
        execute: { kind: 'op', cap: 'flight', params: { plan: { type: 'OP<PLAN>', required: true, doc: 'A completed plan on the current trajectory.' } }, result: 'OP<BURN>', errors: ['E-PLN-0403', 'E-PLN-0404', 'E-PLN-0406', 'E-FLT-0101', 'E-FLT-0103', 'E-FLT-0104'], doc: 'Arms the plan: its window and cluster become burn_cluster for the installed burn_control program, which commands the engine valves (ENG_DRV). The burn record measures the Δv the planned cluster delivers inside the window; a window that ends short reports E-FLT-0103.' },
        disarm: { kind: 'op', cap: 'flight', params: {}, result: 'OP<BURN>', errors: [], doc: 'Ends every armed or running burn window now (E-FLT-0104 on those burns). Delivered Δv stays applied; the engines stop when burn_control sees burn_cluster none.' },
        burn_cluster: { kind: 'obs', type: 'ENUM', values: ['none', 'aft', 'fore'], doc: 'Cluster of the armed burn whose window contains the present time; none outside burn windows.' },
        propellant: { kind: 'obs', type: 'MASS', unit: 't', doc: 'Usable LOX/LH2 in the tank farm.' },
        thrust: { kind: 'obs', type: 'FORCE', unit: 'kN', doc: 'Current total thrust.' },
        period: { kind: 'obs', type: 'DURATION', unit: 'min', doc: 'Osculating orbital period.' },
        attitude_error: { kind: 'obs', type: 'ANGLE', unit: 'deg', doc: 'Spin-axis wobble from the centre-of-mass offset over the 600 m spindle.' },
        periapsis: { kind: 'obs', type: 'LENGTH', unit: 'km', doc: 'Periapsis altitude.' },
        apoapsis: { kind: 'obs', type: 'LENGTH', unit: 'km', doc: 'Apoapsis altitude.' },
        mass: { kind: 'obs', type: 'MASS', unit: 't', doc: 'Current ship mass estimate.' },
        delta_v_used: { kind: 'obs', type: 'SPEED', unit: 'm/s', doc: 'Total axial Δv delivered this run.' },
        eclipse_in: { kind: 'obs', type: 'DURATION', unit: 'min', doc: 'Time to the next umbra entry (0 in eclipse).' },
        burn_state: { kind: 'obs', type: 'ENUM', values: ['idle', 'armed', 'burning'], doc: 'Main propulsion state.' },
        thrust_limit: { kind: 'setting', cap: 'flight', type: 'FRACTION', unit: '%', doc: 'Throttle limit for both clusters (software). Lower thrust lengthens burns; an armed plan keeps its window.' },
        ballast_mode: { kind: 'setting', cap: 'flight', type: 'ENUM', values: ['auto', 'hold'], doc: 'Register read by the installed trim_regulation program (auto: null the centre-of-mass offset; hold: keep the ballast where it is).' },
      },
    });
    // Note: C12-FLIGHT primitives: the physical drives the installed programs command.
    O.catalog.define({
      code: 'ENG_DRV', version: 1, title: 'Main engine valve drive interface', manual: 'IF-FLT-CTL-001', manualRev: 1, primitive: true,
      doc: 'Propellant valve drives of the two axial LOX/LH2 clusters (aft pushes +Y, fore pushes −Y, 250 kN each at 100 %). Thrust follows the request while the feed system has power and propellant; the valves close while the commanding host ctl.flight is not operating.',
      members: {
        aft_request: { kind: 'setting', cap: 'flight', type: 'FRACTION', unit: '%', primitive: true, doc: 'Aft cluster valve request, 0–100 % of rated thrust (holds until changed).' },
        fore_request: { kind: 'setting', cap: 'flight', type: 'FRACTION', unit: '%', primitive: true, doc: 'Fore cluster valve request, 0–100 % of rated thrust (holds until changed).' },
        aft_thrust: { kind: 'obs', type: 'FORCE', unit: 'kN', doc: 'Measured aft cluster thrust.' },
        fore_thrust: { kind: 'obs', type: 'FORCE', unit: 'kN', doc: 'Measured fore cluster thrust.' },
        feed: { kind: 'obs', type: 'ENUM', values: ['ready', 'unpowered', 'empty'], doc: 'Propellant feed state.' },
      },
    });
    O.catalog.define({
      code: 'BAL_DRV', version: 1, title: 'Ballast transfer pump interface', manual: 'IF-TRM-CTL-001', manualRev: 1, primitive: true,
      doc: 'Water-ballast transfer pumps between the lower-hull trim tanks. At full request they move the centre of mass 1.5 mm/s along an axis; the tanks hold ±25 mm; the pumps stop while ctl.flight is not operating.',
      members: {
        offset_x: { kind: 'obs', type: 'LENGTH', unit: 'mm', doc: 'Centre-of-mass offset along x (spoke A direction), measured.' },
        offset_z: { kind: 'obs', type: 'LENGTH', unit: 'mm', doc: 'Centre-of-mass offset along z, measured.' },
        transfer_x_request: { kind: 'setting', cap: 'flight', type: 'NUM', primitive: true, doc: 'Transfer request along x, −1 … 1 (positive moves the centre of mass towards +x); holds until changed.' },
        transfer_z_request: { kind: 'setting', cap: 'flight', type: 'NUM', primitive: true, doc: 'Transfer request along z, −1 … 1; holds until changed.' },
        pump_flow: { kind: 'obs', type: 'FLOW', unit: 'L/s', doc: 'Transfer flow.' },
      },
    });
    O.catalog.define({
      code: 'TRM_CTL', version: 1, title: 'Ballast trim interface', manual: 'IF-TRM-CTL-001', manualRev: 1,
      doc: 'Water-ballast trim stations in the lower hull keep the centre of mass on the spin axis.',
      members: {
        offset: { kind: 'obs', type: 'LENGTH', unit: 'mm', doc: 'Measured centre-of-mass offset from the spin axis.' },
        pump_flow: { kind: 'obs', type: 'FLOW', unit: 'L/s', doc: 'Trim transfer flow.' },
        mode: { kind: 'setting', cap: 'flight', type: 'ENUM', values: ['auto', 'hold'], doc: 'Same as FLT_CTL ballast_mode; a register read by the installed trim_regulation program.' },
        deadband: { kind: 'setting', cap: 'flight', type: 'LENGTH', unit: 'mm', doc: 'Offset tolerated before pumping; a register read by trim_regulation.' },
      },
    });
    O.catalog.define({
      code: 'PNT_CTL', version: 1, title: 'Despun platform pointing interface', manual: 'IF-PNT-CTL-001', manualRev: 1,
      doc: 'Counter-rotating platform on the −Y spindle carrying the observatory telescope. Field of regard 110° from −Y.',
      members: {
        point: { kind: 'op', cap: 'science', params: { target: { type: 'ENUM', values: TARGETS.slice(), required: true } }, result: 'OP<POINTING>', errors: ['E-SCI-0303'], doc: 'Slews to and tracks a target; done when settled below 0.05°.' },
        pointing_error: { kind: 'obs', type: 'ANGLE', unit: 'deg', doc: 'Angle between the platform boresight and the target, including wobble.' },
        target: { kind: 'obs', type: 'TEXT', doc: 'Current tracking target.' },
        counter_rate: { kind: 'obs', type: 'RATE', unit: 'deg/s', doc: 'Platform rate against the ring (equals the spin rate when despun).' },
        slew_rate: { kind: 'setting', cap: 'science', type: 'RATE', unit: 'deg/s', doc: 'Slew speed (0.05–1 deg/s).' },
      },
    });
    O.catalog.define({
      code: 'PNT_DRV', version: 1, title: 'Despun platform drive interface', manual: 'IF-PNT-CTL-001', manualRev: 1, primitive: true,
      doc: 'Bearing drive of the despun platform: it counter-rotates against the spin and slews the boresight towards the commanded target at slew_rate, tracking its ephemeris. Without power the platform is dragged into co-rotation.',
      members: {
        target_request: { kind: 'setting', cap: 'science', type: 'ENUM', values: TARGETS.concat(['none']), primitive: true, doc: 'Target the drive tracks (none keeps the present one).' },
        pointing_error: { kind: 'obs', type: 'ANGLE', unit: 'deg', doc: 'Boresight error to the tracked target, including wobble.' },
        target: { kind: 'obs', type: 'TEXT', doc: 'Target the drive tracks now.' },
      },
    });
    O.catalog.define({
      code: 'SCI_OBS', version: 1, title: 'Science observation interface', manual: 'IF-SCI-OBS-001', manualRev: 2,
      doc: 'Observatory telescope on the despun platform. Needs pointing, power, a cold detector and a destination archive.',
      members: {
        observe: { kind: 'op', cap: 'science', params: { target: { type: 'ENUM', values: TARGETS.slice(), required: true }, duration: { type: 'DURATION', required: true, unit: 's' }, destination: { type: 'RX_STORE', required: true } }, result: 'OP<OBSERVATION>', errors: ['E-SCI-0301', 'E-SCI-0302', 'E-SCI-0303', 'E-SCI-0304', 'E-SCI-0305'], doc: 'Integrates for duration seconds of valid conditions (pointing settled, target observable, detector below −40 degC) within 3 × duration + 30 min, then stores a record. Partial integrations store a partial record and report E-SCI-0304.' },
        detector_temperature: { kind: 'obs', type: 'TEMPERATURE', unit: 'degC', doc: 'Detector temperature.' },
        observable: { kind: 'obs', type: 'TEXT', doc: 'Which targets are observable now.' },
        state: { kind: 'obs', type: 'ENUM', values: ['idle', 'waiting', 'integrating'], doc: 'Instrument state.' },
      },
    });
    O.catalog.define({
      code: 'SCI_DET', version: 1, title: 'Science detector interface', manual: 'IF-SCI-OBS-001', manualRev: 2, primitive: true,
      doc: 'Detector, shutter and job register of an observing instrument. SCI_OBS.observe registers one job (a new one supersedes the old); the detector integrates while the shutter is open and light from the target reaches it, up to the requested integration. finish_job reads out and writes the record.',
      members: {
        shutter_request: { kind: 'setting', cap: 'science', type: 'BOOL', primitive: true, doc: 'Open (TRUE) or close the shutter.' },
        shutter: { kind: 'obs', type: 'BOOL', doc: 'Shutter open.' },
        job_state: { kind: 'obs', type: 'ENUM', values: ['none', 'waiting', 'integrating'], doc: 'Registered job: none, waiting (not integrating now) or integrating.' },
        job_target: { kind: 'obs', type: 'ENUM', values: TARGETS.concat(['none']), doc: 'Target of the registered job.' },
        job_integrated: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Valid integration collected for the job.' },
        job_duration: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Integration the job requested.' },
        job_age: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Time since the job was registered.' },
        job_allowance: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Documented allowance for the job: 3 × duration ÷ duty cycle + 30 min.' },
        target_visible: { kind: 'obs', type: 'BOOL', doc: 'The job target is observable by this instrument now (field of regard, sun keep-out, illumination, occultation).' },
        detector_temperature: { kind: 'obs', type: 'TEMPERATURE', unit: 'degC', doc: 'Detector temperature (cooled telescope only; the survey imager reports none).' },
        finish_job: { kind: 'op', cap: 'science', params: {}, result: 'OP<OBSERVATION>', errors: ['E-SCI-0303', 'E-SCI-0304', 'E-SCI-0305'], doc: 'Closes the shutter, reads out and stores the job record in its destination: full, partial (E-SCI-0304) or none (E-SCI-0303); ends the job.' },
      },
    });
    O.catalog.define({
      code: 'ENV_MON', version: 1, title: 'Space environment monitor interface', manual: 'IF-ENV-MON-001', manualRev: 1,
      doc: 'Solar X-ray/particle monitor, proximity radar and hull acoustic impact network. Each instrument reports only the quantities it measures.',
      members: {
        xray_flux: { kind: 'obs', type: 'NUM', unit: 'W/m2', doc: 'Solar soft X-ray flux (solar monitor).' },
        proton_flux: { kind: 'obs', type: 'NUM', unit: 'pfu', doc: 'Proton flux >10 MeV (solar monitor).' },
        cutoff_rigidity: { kind: 'obs', type: 'NUM', unit: 'GV', doc: 'Estimated geomagnetic cutoff at the ship (solar monitor).' },
        status: { kind: 'obs', type: 'ENUM', values: ['quiet', 'flare', 'proton_event'], doc: 'Solar activity state from measurements.' },
        tracks: { kind: 'obs', type: 'INT', doc: 'Radar tracks recorded (proximity radar; objects ≥ 10 cm within 300 km).' },
        last_track: { kind: 'obs', type: 'TEXT', doc: 'Most recent radar track.' },
        impact_count: { kind: 'obs', type: 'INT', doc: 'Impacts registered by the hull acoustic network.' },
        last_impact: { kind: 'obs', type: 'TEXT', doc: 'Most recent impact: zone, time, acoustic energy estimate.' },
        FLARE: { kind: 'event', doc: 'Solar monitor: soft X-ray flare registered.', params: { xray_flux: { type: 'NUM', unit: 'W/m2', doc: 'X-ray flux at registration.' }, estimate: { type: 'DURATION', unit: 'min', doc: 'Proton arrival estimate from velocity dispersion.' } } },
        PROTON_ONSET: { kind: 'event', doc: 'Solar monitor: proton flux above 10 MeV exceeds 10 pfu.', params: { proton_flux: { type: 'NUM', unit: 'pfu', doc: 'Flux at onset.' } } },
        QUIET: { kind: 'event', doc: 'Solar monitor: a registered event has decayed below 1 pfu.', params: { proton_flux: { type: 'NUM', unit: 'pfu', doc: 'Flux when quiet.' } } },
        TRACK: { kind: 'event', doc: 'Proximity radar: a closing object ≥ 10 cm tracked.', params: { track: { type: 'TEXT', doc: 'Track id.' }, size: { type: 'LENGTH', unit: 'mm', doc: 'Estimated size.' }, time_to_approach: { type: 'DURATION', unit: 's', doc: 'Time to closest approach.' }, zone: { type: 'TEXT', doc: 'Predicted exposure zone.' } } },
        IMPACT: { kind: 'event', doc: 'Hull acoustic network: impact signature registered after the fact.', params: { zone: { type: 'TEXT', doc: 'Hull zone.' }, energy: { type: 'NUM', unit: 'kJ', doc: 'Acoustic energy estimate.' } } },
      },
    });
    O.types.define('OPPORTUNITY', { title: 'Contact opportunity handle', doc: 'Operation handle following one relay pass; see COM_PLAN.' });
    O.types.define('PLAN', { title: 'Manoeuvre plan', doc: 'Result of FLT_CTL.plan_burn.' });
    O.types.define('BURN', { title: 'Burn operation', doc: 'Result of FLT_CTL.execute.' });
    O.types.define('OBSERVATION', { title: 'Observation operation', doc: 'Result of SCI_OBS.observe.' });
    O.types.define('SCI_REC', { title: 'Science record', doc: 'An observation stored in an RX_STORE.' });

    const D = (code, title, reporter, semantics, causes, refs) => O.diag.define({ code, owner: 'flight', title, reporter, semantics, causes, refs });
    D('E-FLT-0101', 'ignition not achieved', 'flight.engines', 'A cluster valve was commanded open but the cluster produced no thrust.', ['propellant feed system unpowered', 'no usable propellant'], ['FLIGHT-OPS §3']);
    D('E-FLT-0102', 'propellant insufficient', 'flight.gnc', 'The requested manoeuvre needs more usable propellant than the tank farm reports.', ['propellant already spent', 'request larger than intended'], ['FLIGHT-OPS §3']);
    D('E-FLT-0104', 'burn disarmed', 'flight.gnc', 'The burn window was ended early by FLT_CTL.disarm (for example the burn arm key turned to SAFE). The Δv already delivered remains applied.', ['burn arm key turned off', 'installed procedure disarmed the burn'], ['FLIGHT-OPS §3']);
    D('E-FLT-0103', 'burn ended short of plan', 'flight.gnc', 'The planned burn window ended with less axial Δv than planned. The Δv that was delivered remains applied.', ['thrust lost during the window (feed power, computer)', 'thrust_limit lowered after planning', 'propellant exhausted'], ['FLIGHT-OPS §3']);
    D('E-PLN-0401', 'manoeuvre not plannable', 'flight.gnc', 'No single burn arc on the current trajectory produces the requested change within the planning limits.', ['Δv larger than one 180-min arc', 'thrust_limit too low', 'direction not producible by the axial clusters'], ['FLIGHT-OPS §3']);
    D('E-PLN-0402', 'contact opportunity unreachable', 'comms.relay_a', 'The contact opportunity this handle followed no longer has geometry on the current trajectory.', ['manoeuvre changed the ship\'s timing', 'relay A not responding', 'relay occulted or outside the mast field of regard'], ['COMMS-SERVICE §5']);
    D('E-PLN-0403', 'plan superseded', 'flight.gnc', 'The plan was computed on an earlier trajectory estimate; the trajectory has changed since.', ['another burn', 'a trajectory update after planning'], ['FLIGHT-OPS §3']);
    D('E-PLN-0404', 'plan window passed', 'flight.gnc', 'The plan\'s burn window has already ended.', ['execute issued too late'], ['FLIGHT-OPS §3']);
    D('E-PLN-0405', 'no contact within forecast horizon', 'comms.relay_a', 'No feasible contact was found within 72 h of the current trajectory.', ['relay A not responding', 'geometry'], ['COMMS-SERVICE §5']);
    D('E-PLN-0406', 'plan already executed', 'flight.gnc', 'This plan already has a burn operation; a plan fires once.', ['re-applied procedure', 'duplicate execute'], ['FLIGHT-OPS §3']);
    D('E-SCI-0301', 'instrument not ready', 'science.telescope', 'The telescope did not accept the observation.', ['telescope unpowered', 'despun platform unpowered'], ['OBS-OPS §2']);
    D('E-SCI-0302', 'detector warm', 'science.telescope', 'The detector temperature is above the −40 degC integration limit.', ['cryocooler unpowered', 'heat-sink loop too warm'], ['OBS-OPS §2']);
    D('E-SCI-0303', 'target not observable', 'science.telescope', 'The target could not be observed in the allowed time.', ['outside the field of regard', 'sun keep-out', 'occulted', 'wrong illumination'], ['OBS-OPS §2']);
    D('E-SCI-0304', 'integration incomplete', 'science.telescope', 'Less valid integration than requested was collected; a partial record may have been stored.', ['pointing lost', 'target set', 'detector warmed'], ['OBS-OPS §2']);
    D('E-SCI-0305', 'destination unavailable', 'science.telescope', 'The observation could not be written to the destination archive.', ['store unpowered or destroyed', 'store full'], ['OBS-OPS §2']);
    D('E-EVT-0501', 'hull impact registered', 'env.hull_monitor', 'The hull acoustic network registered an impact signature in the named zone. It does not identify damaged equipment.', ['micrometeoroid or debris impact'], ['FLIGHT-OPS §4']);
    D('E-EVT-0510', 'solar X-ray flare registered', 'env.solar_monitor', 'Soft X-ray flux rose sharply. Energetic protons may follow; arrival and intensity are not certain.', ['solar flare'], ['RAD-REFUGE §2']);
    D('E-EVT-0511', 'proton event in progress', 'env.solar_monitor', 'Proton flux above 10 MeV exceeds 10 pfu.', ['solar particle event'], ['RAD-REFUGE §2']);
    D('E-EVT-0520', 'proximity radar track', 'env.proximity_radar', 'A closing object large enough for radar (≥ 10 cm) was tracked with the given time to closest approach.', ['debris', 'fragment cloud'], ['FLIGHT-OPS §4']);
    D('E-EVT-0530', 'exterior thermal exceedance', 'env.hull_monitor', 'Exterior skin temperature in the zone rose beyond the design envelope.', ['exceptional absorbed flux'], ['FLIGHT-OPS §4']);
  }

  // ------------------------------------------------------------ equipment registration
  const qtyVal = (x, dim) => (O.isQty(x) ? x.v : typeof x === 'number' ? x : x && typeof x === 'object' && 'v' in x ? +x.v : parseFloat(x));
  function readWith(id, map) {
    return (field) => {
      const f = map[field];
      if (!f) return O.sample(null, id, 'none', O.clock.t, 'not measured by this instrument');
      if (!alive(id)) return O.sample(null, id, 'none', O.clock.t, 'no response');
      try { return f(); } catch (e) { return O.sample(null, id, 'bad', O.clock.t, e.message); }
    };
  }
  function damageHandler(id) {
    return (sevArg, info) => {
      const hit = info || sevArg || {};
      const d = dmg[id] || (dmg[id] = { severity: 0, notes: [] });
      if (hit.event && d.notes.some((n) => n.event === hit.event)) return { effect: 'already applied' };
      d.severity = Math.min(1, d.severity + (+sevArg || 0));
      d.notes.push({ t: hit.t, event: hit.event, mechanism: hit.mechanism, severity: +sevArg || 0 });
      return { effect: d.severity >= 1 ? id + ' destroyed' : id + ' damaged (' + Math.round(d.severity * 100) + ' %)', destroyed: d.severity >= 1 };
    };
  }
  function registerEquipment() {
    const E = (d) => O.equip.add(d);
    // Note: host controllers for supervisory programs.
    E({ id: 'ctl.flight', label: 'Flight supervisory controller', kind: 'controller', subsystem: 'flight', location: { area: 'Operations Centre', room: 'FLIGHT DIRECTOR' }, impl: { alive: () => alive('ctl.flight') } });
    E({ id: 'ctl.science', label: 'Observatory supervisory controller', kind: 'controller', subsystem: 'science', location: { area: 'Observatory', room: 'CONTROL ROOM' }, impl: { alive: () => alive('ctl.science') } });

    E({
      id: 'comms.relay_a', label: 'Relay A contact planner', kind: 'planner', subsystem: 'comms', host: 'ctl.comms', interfaces: [{ code: 'COM_PLAN', version: 1 }], manual: null,
      location: { area: 'Operations Centre', room: 'COMMS', exposure: null },
      impl: {
        alive: () => alive('comms.relay_a'),
        read: readWith('comms.relay_a', {
          range: () => qS('LENGTH', geometry(O.clock.t).rangeKm, 'km', 'comms.relay_a'),
          elevation: () => qS('ANGLE', geometry(O.clock.t).elevationDeg, 'deg', 'comms.relay_a'),
          window_open: () => O.sample(geometry(O.clock.t).ok, 'comms.relay_a'),
          next_open: () => { const w = windows(1)[0]; return w ? qS('DURATION', Math.max(0, w.open - O.clock.t) / 60, 'min', 'comms.relay_a') : O.sample(null, 'comms.relay_a', 'none'); },
          delay: () => qS('DURATION', geometry(O.clock.t).delayMs / 1000, 's', 'comms.relay_a'),
          link_rate: () => qS('DATARATE', geometry(O.clock.t).rateMbps, 'Mbit/s', 'comms.relay_a'),
          mast_angle: () => qS('ANGLE', geometry(O.clock.t).mastDeg, 'deg', 'comms.relay_a'),
          line_of_sight: () => O.sample(geometry(O.clock.t).los, 'comms.relay_a'),
        }),
        call(member, args, op) {
          if (member !== 'next_window') return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } });
          const w = windows(1)[0];
          if (!w) { O.op.update(op, { status: 'rejected', error: { code: 'E-PLN-0405', detail: 'no feasible contact within 72 h' } }); O.diag.raise({ code: 'E-PLN-0405', device: 'comms.relay_a', op: op.id }); return; }
          const t = O.clock.t;
          const state = t >= w.open ? 'open' : 'forecast';
          op.data = oppData(w, state);
          O.op.update(op, { status: state === 'open' ? 'running' : 'accepted', flags: { open: state === 'open', opened: state === 'open' }, result: { window: w.id, open: w.open, close: w.close }, note: 'forecast ' + w.id + ': opens ' + O.clock.fmt(w.open) + ', closes ' + O.clock.fmt(w.close) + ' (' + ENDPOINT + ')' });
          opps.set(op.id, { pass: w.pass, lastRev: traj.rev, lastCheck: t });
        },
        inspect: () => ({ endpoint: ENDPOINT, relay: relay.alive ? 'tracking' : 'not responding' }),
      },
    });

    E({
      id: 'flight.gnc', label: 'Guidance, navigation and main propulsion', kind: 'gnc', subsystem: 'flight', host: 'ctl.flight', interfaces: [{ code: 'FLT_CTL', version: 1 }],
      location: { area: 'Operations Centre', room: 'FLIGHT DIRECTOR' },
      impl: {
        alive: () => alive('flight.gnc'),
        damage: damageHandler('flight.gnc'),
        read: readWith('flight.gnc', {
          propellant: () => qS('MASS', traj.propKg / 1000, 't', 'flight.gnc'),
          thrust: () => qS('FORCE', burnState.thrustN / 1000, 'kN', 'flight.gnc'),
          period: () => qS('DURATION', period() / 60, 'min', 'flight.gnc'),
          attitude_error: () => qS('ANGLE', Math.atan2(trimOffset() / 1000, P.SPINDLE_M) * R2D, 'deg', 'flight.gnc'),
          periapsis: () => qS('LENGTH', (traj.el.a * (1 - traj.el.e) - P.R_PLANET) / 1000, 'km', 'flight.gnc'),
          apoapsis: () => qS('LENGTH', (traj.el.a * (1 + traj.el.e) - P.R_PLANET) / 1000, 'km', 'flight.gnc'),
          mass: () => qS('MASS', traj.massKg / 1000, 't', 'flight.gnc'),
          delta_v_used: () => qS('SPEED', traj.dvTotal, 'm/s', 'flight.gnc'),
          eclipse_in: () => { const e = eclipseTiming(O.clock.t); return qS('DURATION', e.inEclipse ? 0 : Math.max(0, (e.entry || O.clock.t) - O.clock.t) / 60, 'min', 'flight.gnc'); },
          burn_state: () => O.sample(burnState.thrustN > 0 ? 'burning' : burns.size ? 'armed' : 'idle', 'flight.gnc'),
          burn_cluster: () => O.sample(burnCluster(O.clock.t), 'flight.gnc'),
          thrust_limit: () => qS('FRACTION', settings.thrust_limit, '%', 'flight.gnc'),
          ballast_mode: () => O.sample(settings.ballast_mode, 'flight.gnc'),
        }),
        set(name, value, op) {
          if (name === 'thrust_limit') { const x = qtyVal(value); if (!(x >= 0 && x <= 100)) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'thrust_limit outside 0–100 %' } }); settings.thrust_limit = x; }
          else if (name === 'ballast_mode') { if (!['auto', 'hold'].includes(String(value))) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'ballast_mode must be auto or hold' } }); settings.ballast_mode = String(value); }
          else return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no setting ' + name } });
          O.op.update(op, { status: 'done', note: name + ' = ' + (O.isQty(value) ? O.qtyFormat(value) : String(value)) });
        },
        call(member, args, op) {
          if (member === 'plan_burn') {
            const dv = qtyVal(args.delta_v);
            const r = planBurn(String(args.direction), dv);
            if (!r.ok) { O.op.update(op, { status: 'rejected', error: { code: r.code, detail: r.detail } }); O.diag.raise({ code: r.code, device: 'flight.gnc', detail: r.detail, op: op.id }); return; }
            op.data = r.plan;
            // Note: a plan stays executable until its window ends, so core pruning must keep it.
            op.keep = true;
            plans.set(op.id, { burnOp: null, end: r.plan.end });
            for (const [pid, pl] of plans) if (pl.end !== undefined && O.clock.t - pl.end > 86400) { const po = O.op.get(pid); if (po) po.keep = false; plans.delete(pid); }
            O.op.update(op, { status: 'done', result: r.plan, note: 'plan: ' + r.plan.axis + ', start ' + O.clock.fmt(r.plan.start) + ', ' + Math.round(r.plan.durationS / 60) + ' min, ' + O.fmtNum(r.plan.propellantKg / 1000) + ' t, period ' + (r.plan.predicted.periodChangeS >= 0 ? '+' : '') + O.fmtNum(r.plan.predicted.periodChangeS) + ' s' });
            return;
          }
          if (member === 'disarm') {
            const n = disarmBurns(O.clock.t);
            O.op.update(op, { status: 'done', result: n, note: n ? n + ' burn window(s) ended' : 'no armed burn' });
            return;
          }
          if (member === 'execute') {
            const pid = typeof args.plan === 'string' ? args.plan : args.plan && args.plan.id;
            const po = pid ? O.op.get(pid) : null;
            const rej = (code, detail) => { O.op.update(op, { status: 'rejected', error: { code, detail } }); O.diag.raise({ code, device: 'flight.gnc', detail, op: op.id }); };
            if (!po || po.kind !== 'PLAN' || po.status !== 'done' || !po.data || !po.data.start) return rej('E-PLN-0403', 'no completed plan ' + (pid || ''));
            const pl = plans.get(po.id) || { burnOp: null };
            if (pl.burnOp) return rej('E-PLN-0406', 'plan ' + po.id + ' already executed by ' + pl.burnOp);
            if (po.data.trajRev !== traj.rev) return rej('E-PLN-0403', 'plan ' + po.id + ' was computed on trajectory revision ' + po.data.trajRev + ', current is ' + traj.rev);
            if (O.clock.t > po.data.end) return rej('E-PLN-0404', 'window ended ' + O.clock.fmt(po.data.end));
            const d = po.data;
            pl.burnOp = op.id;
            plans.set(po.id, pl);
            // Note: a late execute keeps the planned window; thrust only runs inside it.
            burns.set(op.id, { plan: po.id, start: Math.max(d.start, O.clock.t), end: d.end, grossDv: d.grossDv * Math.max(0, (d.end - Math.max(d.start, O.clock.t))) / d.durationS, sign: d.sign, axis: d.axis, direction: d.direction, dv: 0, eff: 0, propUsed: 0, lastRev: O.clock.t, lostNote: false });
            op.data = { plan: po.id, start: d.start, end: d.end, axis: d.axis };
            O.op.update(op, { status: 'accepted', note: 'armed: ignition ' + O.clock.fmt(Math.max(d.start, O.clock.t)) + ', cutoff ' + O.clock.fmt(d.end) });
            return;
          }
          O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } });
        },
      },
    });
    E({ id: 'flight.propulsion', label: 'Main propulsion feed system (aft and fore clusters)', kind: 'propulsion', subsystem: 'flight', location: { area: 'Spindle', room: 'Tank farm', exposure: null }, impl: { alive: () => alive('flight.propulsion'), damage: damageHandler('flight.propulsion') } });
    // Note: C12-FLIGHT: engine valve drives (ENG_DRV); commanded only by the installed burn_control program on ctl.flight.
    const pct = (x) => qS('FRACTION', x, '%', 'flight.engines');
    E({
      id: 'flight.engines', label: 'Main engine valve drives (aft and fore clusters)', kind: 'actuator', subsystem: 'flight', host: 'ctl.flight', interfaces: [{ code: 'ENG_DRV', version: 1 }],
      location: { area: 'Spindle', room: 'Tank farm · engine bay' },
      impl: {
        alive: () => alive('flight.propulsion'),
        read: readWith('flight.propulsion', {
          aft_request: () => pct(eng.aft), fore_request: () => pct(eng.fore),
          aft_thrust: () => qS('FORCE', burnState.thrustN > 0 ? (P.THRUST_N * engineReq('aft') / 100) / 1000 : 0, 'kN', 'flight.engines'),
          fore_thrust: () => qS('FORCE', burnState.thrustN > 0 ? (P.THRUST_N * engineReq('fore') / 100) / 1000 : 0, 'kN', 'flight.engines'),
          feed: () => O.sample(!powered('flight.propulsion') ? 'unpowered' : traj.propKg <= 0 ? 'empty' : 'ready', 'flight.engines'),
        }),
        set(name, value, op) {
          if (name !== 'aft_request' && name !== 'fore_request') return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no setting ' + name } });
          const x = qtyVal(value);
          if (!(x >= 0 && x <= 100)) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: name + ' outside 0–100 %' } });
          eng[name === 'aft_request' ? 'aft' : 'fore'] = x;
          O.op.update(op, { status: 'done', note: name + ' = ' + O.fmtNum(x) + ' %' });
        },
      },
    });

    E({
      id: 'flight.trim', label: 'Ballast trim stations', kind: 'trim', subsystem: 'flight', host: 'ctl.flight', interfaces: [{ code: 'TRM_CTL', version: 1 }, { code: 'BAL_DRV', version: 1 }],
      location: { area: 'Lower hull', room: 'Trim stations' },
      impl: {
        alive: () => alive('flight.trim'),
        damage: damageHandler('flight.trim'),
        read: readWith('flight.trim', {
          offset: () => qS('LENGTH', trimOffset(), 'mm', 'flight.trim'),
          pump_flow: () => qS('FLOW', trim.flowLs, 'L/s', 'flight.trim'),
          mode: () => O.sample(settings.ballast_mode, 'flight.trim'),
          deadband: () => qS('LENGTH', settings.trim_deadband, 'mm', 'flight.trim'),
          offset_x: () => qS('LENGTH', trimAxes()[0], 'mm', 'flight.trim'),
          offset_z: () => qS('LENGTH', trimAxes()[1], 'mm', 'flight.trim'),
          transfer_x_request: () => O.sample(trim.req[0], 'flight.trim'),
          transfer_z_request: () => O.sample(trim.req[1], 'flight.trim'),
        }),
        set(name, value, op) {
          if (name === 'transfer_x_request' || name === 'transfer_z_request') {
            const x = qtyVal(value);
            if (!(x >= -1 && x <= 1)) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: name + ' outside −1 … 1' } });
            trim.req[name === 'transfer_x_request' ? 0 : 1] = x;
            return O.op.update(op, { status: 'done' });
          }
          if (name === 'mode') { if (!['auto', 'hold'].includes(String(value))) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'mode must be auto or hold' } }); settings.ballast_mode = String(value); }
          else if (name === 'deadband') { const x = qtyVal(value) * (O.isQty(value) ? 1000 : 1); if (!(x > 0)) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'deadband must be positive' } }); settings.trim_deadband = x; }
          else return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no setting ' + name } });
          O.op.update(op, { status: 'done' });
        },
      },
    });

    E({
      id: 'science.despun_mount', label: 'Spindle despun platform', kind: 'mount', subsystem: 'science', host: 'ctl.science', interfaces: [{ code: 'PNT_CTL', version: 1 }, { code: 'PNT_DRV', version: 1 }],
      location: { area: 'Spindle', room: '−Y platform' },
      impl: {
        alive: () => alive('science.despun_mount'),
        damage: damageHandler('science.despun_mount'),
        read: (field) => {
          if (field === 'pointing_error') return qS('ANGLE', mount.errDeg, 'deg', 'science.despun_mount', alive('science.despun_mount') ? 'good' : 'suspect');
          if (!alive('science.despun_mount')) return O.sample(null, 'science.despun_mount', 'none');
          if (field === 'target') return O.sample(mount.target, 'science.despun_mount');
          if (field === 'counter_rate') return qS('RATE', C.OMEGA * R2D, 'deg/s', 'science.despun_mount');
          if (field === 'slew_rate') return qS('RATE', settings.slew_rate, 'deg/s', 'science.despun_mount');
          if (field === 'target_request') return O.sample(mount.target, 'science.despun_mount');
          return O.sample(null, 'science.despun_mount', 'none');
        },
        set(name, value, op) {
          if (name === 'target_request') {
            const tg = String(value);
            if (tg !== 'none' && !TARGETS.includes(tg)) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'unknown target ' + tg } });
            if (tg !== 'none' && tg !== mount.target) { mount.target = tg; mount.settled = false; }
            return O.op.update(op, { status: 'done', note: 'tracking ' + mount.target });
          }
          if (name !== 'slew_rate') return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no setting ' + name } });
          const x = qtyVal(value);
          if (!(x >= 0.05 && x <= 1)) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'slew_rate outside 0.05–1 deg/s (drive limit)' } });
          settings.slew_rate = x;
          O.op.update(op, { status: 'done' });
        },
        call(member, args, op) {
          if (member !== 'point') return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } });
          const tg = String(args.target);
          if (!TARGETS.includes(tg)) return O.op.update(op, { status: 'rejected', error: { code: 'E-SCI-0303', detail: 'unknown target ' + tg } });
          const vis = observable(tg, O.clock.t);
          mount.target = tg; mount.settled = false;
          mount.pointOps.push(op.id);
          O.op.update(op, { status: 'running', note: 'slewing to ' + tg + (vis.ok ? '' : ' (not observable now: ' + vis.why + ')') });
        },
      },
    });

    // Note: SCI_DET job register readings (the installed observation_control program reads these).
    const DET_FIELDS = {
      shutter: (iid) => O.sample(!!shutter[iid], iid),
      shutter_request: (iid) => O.sample(!!shutter[iid], iid),
      job_state: (iid, c) => O.sample(!c ? 'none' : c.o.status === 'running' && !c.j.pauseNote && c.j.integ < c.j.duration ? 'integrating' : 'waiting', iid),
      job_target: (iid, c) => O.sample(c ? c.j.target : 'none', iid),
      job_integrated: (iid, c) => qS('DURATION', c ? c.j.integ : 0, 's', iid),
      job_duration: (iid, c) => qS('DURATION', c ? c.j.duration : 0, 's', iid),
      job_age: (iid, c) => qS('DURATION', c ? O.clock.t - (c.j.created !== undefined ? c.j.created : c.j.deadline - c.j.allowance || O.clock.t) : 0, 's', iid),
      job_allowance: (iid, c) => qS('DURATION', c ? (c.j.allowance !== undefined ? c.j.allowance : Math.max(0, c.j.deadline - O.clock.t)) : 0, 's', iid),
      target_visible: (iid, c) => O.sample(!!c && observable(c.j.target, O.clock.t, iid).ok, iid),
    };
    const instrument = (iid, extra) => E(Object.assign({
      id: iid, label: INSTR[iid].label, kind: 'instrument', subsystem: 'science', host: 'ctl.science', interfaces: [{ code: 'SCI_OBS', version: 1 }, { code: 'SCI_DET', version: 1 }],
      location: { area: 'Observatory', room: 'CONTROL ROOM' },
      impl: {
        alive: () => alive(iid),
        damage: damageHandler(iid),
        read: (field) => {
          if (field === 'detector_temperature') return INSTR[iid].usesMount ? qS('TEMPERATURE', detector.tempC, 'degC', iid, alive(iid) ? 'good' : 'stale') : O.sample(null, iid, 'none', O.clock.t, 'uncooled detector');
          if (!alive(iid)) return O.sample(null, iid, 'none');
          if (DET_FIELDS[field]) return DET_FIELDS[field](iid, jobOf(iid));
          if (field === 'observable') return O.sample(INSTR[iid].targets.filter((x) => observable(x, O.clock.t, iid).ok).join(', ') || 'none', iid);
          const mine = [...obsJobs.entries()].filter(([, j]) => (j.instr || 'science.telescope') === iid);
          if (field === 'state') return O.sample(mine.length ? (mine.some(([id]) => (O.op.get(id) || {}).status === 'running') ? 'integrating' : 'waiting') : 'idle', iid);
          return O.sample(null, iid, 'none');
        },
        set(name, value, op) {
          if (name !== 'shutter_request') return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no setting ' + name } });
          shutter[iid] = value === true || value === 'TRUE' || value === 'true' || value === 1;
          O.op.update(op, { status: 'done', note: 'shutter ' + (shutter[iid] ? 'open' : 'closed') });
        },
        call(member, args, op) {
          if (member === 'finish_job') {
            const cur = jobOf(iid);
            if (!cur) return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no job registered on ' + iid } });
            const r = finishJob(cur.id, cur.j, cur.o, O.clock.t);
            return O.op.update(op, r.ok ? { status: 'done', result: r.record, note: 'job ' + cur.id + (r.partial ? ' partial record ' : ' record ') + r.record } : { status: 'done', result: null, note: 'job ' + cur.id + ' ended without a record (' + r.code + ')' });
          }
          if (member !== 'observe') return O.op.update(op, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } });
          const cfg = INSTR[iid];
          const rej = (code, detail) => { O.op.update(op, { status: 'rejected', error: { code, detail } }); O.diag.raise({ code, device: iid, detail, op: op.id }); };
          const tg = String(args.target);
          if (!cfg.targets.includes(tg)) return rej('E-SCI-0303', 'target ' + tg + ' is not observable with this instrument (targets: ' + cfg.targets.join(', ') + ')');
          const dur = qtyVal(args.duration);
          if (!(dur > 0)) return rej('E-SCI-0304', 'duration must be positive');
          const dest = typeof args.destination === 'string' ? args.destination : args.destination && args.destination.id;
          if (!dest || !(O.records.get(dest) || O.equip.get(dest))) return rej('E-SCI-0305', 'destination ' + (dest || '(none)') + ' is not a registered archive');
          if (!alive(iid)) return rej('E-SCI-0301', cfg.label + ' unpowered or damaged');
          if (cfg.usesMount && !alive('science.despun_mount')) return rej('E-SCI-0301', 'despun platform unpowered');
          for (const [id, j] of obsJobs) { if ((j.instr || 'science.telescope') !== iid) continue; const o2 = O.op.get(id); if (o2 && !O.op.finished(o2)) { O.op.update(o2, { status: 'failed', error: { code: 'E-SCI-0304', detail: 'superseded by ' + op.id } }); obsJobs.delete(id); } }
          // Note: wall-time allowance scales with the instrument's duty cycle (spin scan sees the target a few % of the time).
          const allow = dur / cfg.duty * 3 + 1800;
          obsJobs.set(op.id, { instr: iid, target: tg, duration: dur, dest, integ: 0, errSum: 0, qualSum: 0, start: null, created: O.clock.t, allowance: allow, deadline: O.clock.t + allow, pauseNote: false });
          const vis = observable(tg, O.clock.t, iid);
          op.data = { instrument: iid, target: tg, durationS: dur, destination: dest, deadline: O.clock.t + allow };
          O.op.update(op, { status: 'accepted', note: 'queued; ' + (vis.ok ? 'target observable' + (cfg.usesMount ? ', slewing' : '') : 'waiting: ' + vis.why) + (cfg.usesMount && detector.tempC > -40 ? '; detector warm (' + O.fmtNum(detector.tempC) + ' degC)' : '') });
          if (cfg.usesMount && detector.tempC > -40) O.diag.raise({ code: 'E-SCI-0302', device: iid, detail: 'detector ' + O.fmtNum(detector.tempC) + ' degC; integration waits for −40 degC', op: op.id });
        },
      },
    }, extra || {}));
    instrument('science.telescope');
    instrument('science.survey_imager', { location: { area: 'Lower hull', room: 'Survey imager bay · sector 2', exposure: 'ext.ring.s2' }, exposure: { pos: [95, -52], area: 0.6, shield: 0.1, hardJ: 900 } });

    const envRead = (id, map) => ({ alive: () => alive(id), damage: damageHandler(id), read: readWith(id, map) });
    E({ id: 'env.solar_monitor', label: 'Solar X-ray and particle monitor', kind: 'instrument', subsystem: 'radiation', interfaces: [{ code: 'ENV_MON', version: 1 }], location: { area: 'Spindle', room: 'Sun-tracking mast' }, impl: envRead('env.solar_monitor', {
      xray_flux: () => O.sample(spe.xray(O.clock.t), 'env.solar_monitor'),
      proton_flux: () => O.sample(spe.pfu(O.clock.t), 'env.solar_monitor'),
      cutoff_rigidity: () => O.sample(flux().cutoffGV, 'env.solar_monitor'),
      status: () => { const t = O.clock.t; return O.sample(spe.pfu(t) >= 10 ? 'proton_event' : spe.xray(t) > 1e-5 ? 'flare' : 'quiet', 'env.solar_monitor'); },
    }) });
    E({ id: 'env.proximity_radar', label: 'Spindle proximity radar', kind: 'instrument', subsystem: 'flight', interfaces: [{ code: 'ENV_MON', version: 1 }], location: { area: 'Spindle', room: 'Docking radar' }, impl: envRead('env.proximity_radar', {
      tracks: () => O.sample(envState.tracks.length, 'env.proximity_radar'),
      last_track: () => { const tr = envState.tracks[envState.tracks.length - 1]; return O.sample(tr ? tr.id + ' ' + O.clock.fmt(tr.t) + ' ~' + Math.round(tr.sizeMm / 10) + ' cm → ' + tr.zone + ' at ' + O.clock.fmt(tr.tca) : 'none', 'env.proximity_radar'); },
    }) });
    E({ id: 'env.hull_monitor', label: 'Hull acoustic impact network', kind: 'instrument', subsystem: 'flight', interfaces: [{ code: 'ENV_MON', version: 1 }], location: { area: 'Lower hull', room: 'Structural monitoring' }, impl: envRead('env.hull_monitor', {
      impact_count: () => O.sample(envState.impacts, 'env.hull_monitor'),
      last_impact: () => { const i = envState.lastImpact; return O.sample(i ? i.zone + ' ' + O.clock.fmt(i.t) + ' ~' + O.fmtNum((i.energyJ || 0) / 1000) + ' kJ' : 'none', 'env.hull_monitor'); },
    }) });
  }
  // Note: power and network attachments; network sectors follow the ring segment of each room (Ops Centre s1, Observatory s2, machinery s4).
  const NET = { 'ctl.flight': 0, 'ctl.science': 1, 'comms.relay_a': 0, 'flight.gnc': 0, 'flight.propulsion': 3, 'flight.engines': 3, 'flight.trim': 3, 'science.despun_mount': 1, 'science.telescope': 1, 'science.survey_imager': 1, 'env.solar_monitor': 0, 'env.proximity_radar': 0, 'env.hull_monitor': 0 };
  // Note: [bus sector, kW, priority, circuit]; the circuit groups loads behind one breaker.
  const PWR = { 'ctl.flight': [0, 4, 1, 'flight'], 'ctl.science': [1, 4, 2, 'science'], 'comms.relay_a': [0, 3, 2, 'flight'], 'flight.gnc': [0, 12, 1, 'flight'], 'flight.propulsion': [3, P.STANDBY_KW, 2, 'propulsion'], 'flight.trim': [3, P.TRIM_KW, 2, 'trim'], 'science.despun_mount': [1, P.MOUNT_KW, 3, 'science'], 'science.telescope': [1, P.TELESCOPE_KW, 3, 'science'], 'science.survey_imager': [1, 3, 3, 'science'], 'env.solar_monitor': [0, 2, 1, 'flight'], 'env.proximity_radar': [0, 8, 2, 'flight'], 'env.hull_monitor': [0, 3, 1, 'flight'] };
  const PEAK = { 'flight.propulsion': P.BURN_KW };
  function attachAll() {
    for (const [id, [bus, kW, pri, circuit]] of Object.entries(PWR)) if (!links[id] || links[id].fallback) attachPower(id, { bus: 'power.bus.s' + (bus + 1), kW, priority: pri, circuit, peakKW: PEAK[id] || kW, ratingKW: 1.6 * (PEAK[id] || kW) });
    if (!heat['science.telescope']) attachHeat('science.telescope', { loop: 'thermal.loop_a', heatKW: P.DETECTOR_HEAT_KW });
  }
  function linkAll() { for (const [id, k] of Object.entries(NET)) O.net.edge({ a: id, b: 'net.sector.' + (k + 1) }); }
  // Note: host controllers answer NET_CTL over their sector uplink and a pre-cabled alternate (Ops Centre core switch, Spoke B hub).
  const HOST_NET = { 'ctl.flight': { up: 'net.sector.1', alt: 'net.core', sector: 0 }, 'ctl.science': { up: 'net.sector.2', alt: 'net.spoke.B', sector: 1 } };
  function linkHosts() {
    if (!O.services || typeof O.services.addNetCtl !== 'function') return;
    for (const [id, n] of Object.entries(HOST_NET)) { try { O.services.addNetCtl(id, n); } catch (e) { H.warn('flight: addNetCtl ' + id + ' failed'); } }
  }


  // ------------------------------------------------------------ C12-FLIGHT: installed programs (§12: the station's flight and observatory software)
  // Note: baseline revisions of the programs that decide thrust, ballast transfer, pointing and exposure; the native code above only moves mass, light and momentum.
  const L = (lines) => lines.join('\n');
  const PROGRAMS = [
    { id: 'flight.burn_control', name: 'burn_control', kind: 'controller', host: 'ctl.flight', subsystem: 'flight', terminals: ['term.flight.prog'], text: L([
      'CONTROLLER burn_control',
      '  RATE    1 Hz',
      '',
      'SETTINGS',
      '  gnc     : FLT_CTL  = flight.gnc',
      '  engines : ENG_DRV  = flight.engines',
      '  closed  : FRACTION = 0 %',
      '',
      'STEPS',
      '  010  READ gnc.burn_cluster INTO cluster',
      '  020  IF cluster = none',
      '  030    SET engines.aft_request VALUE closed',
      '  040    SET engines.fore_request VALUE closed',
      '  050  ELSE',
      '  060    READ gnc.thrust_limit INTO limit',
      '  070    IF cluster = aft',
      '  080      SET engines.aft_request VALUE limit',
      '  090      SET engines.fore_request VALUE closed',
      '  100    ELSE',
      '  110      SET engines.fore_request VALUE limit',
      '  120      SET engines.aft_request VALUE closed',
      '  130    ENDIF',
      '  140  ENDIF',
      'END',
    ]) },
    { id: 'flight.trim_regulation', name: 'trim_regulation', kind: 'controller', host: 'ctl.flight', subsystem: 'flight', terminals: ['term.flight.prog'], text: L([
      'CONTROLLER trim_regulation',
      '  RATE    2 s',
      '',
      'SETTINGS',
      '  station   : TRM_CTL = flight.trim',
      '  pumps     : BAL_DRV = flight.trim',
      '  full_step : LENGTH  = 3 mm          -- offset removed by one 2 s cycle at full transfer',
      '',
      'STEPS',
      '  010  READ station.mode INTO mode',
      '  020  READ station.deadband INTO band',
      '  030  READ pumps.offset_x INTO ox',
      '  040  READ pumps.offset_z INTO oz',
      '  050  IF mode = auto AND (abs(ox) > band / 2 OR abs(oz) > band / 2)',
      '  060    SET pumps.transfer_x_request VALUE clamp(0 - ox / full_step, -1, 1)',
      '  070    SET pumps.transfer_z_request VALUE clamp(0 - oz / full_step, -1, 1)',
      '  080  ELSE',
      '  090    SET pumps.transfer_x_request VALUE 0',
      '  100    SET pumps.transfer_z_request VALUE 0',
      '  110  ENDIF',
      'END',
    ]) },
    { id: 'science.observation_control', name: 'observation_control', kind: 'controller', host: 'ctl.science', subsystem: 'science', terminals: ['term.science.prog'], text: L([
      'CONTROLLER observation_control',
      '  RATE    1 Hz',
      '',
      'SETTINGS',
      '  scope      : SCI_DET     = science.telescope',
      '  mount      : PNT_DRV     = science.despun_mount',
      '  imager     : SCI_DET     = science.survey_imager',
      '  cold_limit : TEMPERATURE = -40 degC',
      '  settle     : ANGLE       = 0.05 deg',
      '',
      'STEPS',
      '  010  READ scope.job_target INTO target',
      '  020  IF target <> none',
      '  030    READ scope.job_integrated INTO collected',
      '  040    READ scope.job_duration INTO wanted',
      '  050    READ scope.job_age INTO age',
      '  060    READ scope.job_allowance INTO allowance',
      '  070    IF collected >= wanted OR age > allowance',
      '  080      scope.finish_job',
      '  090    ELSE',
      '  100      SET mount.target_request VALUE target',
      '  110      READ scope.target_visible INTO visible',
      '  120      READ mount.pointing_error INTO aim',
      '  130      READ scope.detector_temperature INTO detector',
      '  140      SET scope.shutter_request VALUE visible AND aim < settle AND detector < cold_limit',
      '  150    ENDIF',
      '  160  ENDIF',
      '  170  READ imager.job_target INTO swath_target',
      '  180  IF swath_target <> none',
      '  190    READ imager.job_integrated INTO swath_collected',
      '  200    READ imager.job_duration INTO swath_wanted',
      '  210    READ imager.job_age INTO swath_age',
      '  220    READ imager.job_allowance INTO swath_allowance',
      '  230    IF swath_collected >= swath_wanted OR swath_age > swath_allowance',
      '  240      imager.finish_job',
      '  250    ELSE',
      '  260      READ imager.target_visible INTO in_swath',
      '  270      SET imager.shutter_request VALUE in_swath',
      '  280    ENDIF',
      '  290  ENDIF',
      'END',
    ]) },
    // Note: Q18: one generic burn procedure; the EXECUTE button's binding passes direction and delta_v.
    { id: 'flight.execute_burn', name: 'execute_burn', kind: 'procedure', host: 'ctl.flight', subsystem: 'flight', terminals: ['term.flight.prog'], text: L([
      'PROCEDURE execute_burn',
      '',
      'SETTINGS',
      '  gnc       : FLT_CTL = flight.gnc',
      '  arm_key   : CTL_KEY = flight.gnc.burn_arm_key',
      '  direction : ENUM    = prograde',
      '  delta_v   : SPEED   = 0.4 m/s',
      '',
      'STEPS',
      '  010  READ arm_key.position INTO key',
      '  020  IF key = on',
      '  030    gnc.plan_burn',
      '           direction = direction',
      '           delta_v = delta_v',
      '           RESULT plan',
      '  040    WAIT  plan.done',
      '           TIMEOUT 60 s',
      '  050    gnc.execute',
      '           plan = plan',
      '           RESULT burn',
      '  060    WAIT  burn.done',
      '           TIMEOUT 12 h',
      '  070  ELSE',
      '  080    LOG "burn arm key at SAFE: no burn planned"',
      '  090  ENDIF',
      'END',
    ]) },
    { id: 'burn_safe', name: 'burn_safe', kind: 'procedure', host: 'ctl.flight', subsystem: 'flight', terminals: ['term.flight.prog'], text: L([
      'PROCEDURE burn_safe',
      '',
      'SETTINGS',
      '  gnc : FLT_CTL = flight.gnc',
      '',
      'STEPS',
      '  010  gnc.disarm',
      '         RESULT safed',
      'END',
    ]) },
    { id: 'flight.bind_burn_execute', name: 'bind_burn_execute', kind: 'binding', host: 'ctl.flight', subsystem: 'flight', terminals: ['term.flight.prog'], text: L([
      'BINDING bind_burn_execute',
      '  ON      flight.gnc.burn_execute_button PRESSED',
      '  RUN     execute_burn',
      '          direction = prograde',
      '          delta_v = 0.4 m/s',
      '  REPEAT  BUSY',
      'END',
    ]) },
    { id: 'flight.bind_burn_safe', name: 'bind_burn_safe', kind: 'binding', host: 'ctl.flight', subsystem: 'flight', terminals: ['term.flight.prog'], text: L([
      'BINDING bind_burn_safe',
      '  ON      flight.gnc.burn_arm_key OFF',
      '  RUN     burn_safe',
      '  REPEAT  IGNORE',
      'END',
    ]) },
    { id: 'observation_abort', name: 'observation_abort', kind: 'procedure', host: 'ctl.science', subsystem: 'science', terminals: ['term.science.prog'], text: L([
      'PROCEDURE observation_abort',
      '',
      'SETTINGS',
      '  scope : SCI_DET = science.telescope',
      '',
      'STEPS',
      '  010  READ scope.job_state INTO job',
      '  020  IF job <> none',
      '  030    scope.finish_job',
      '           RESULT readout',
      '  040  ENDIF',
      'END',
    ]) },
    { id: 'science.bind_telescope_stop', name: 'bind_telescope_stop', kind: 'binding', host: 'ctl.science', subsystem: 'science', terminals: ['term.science.prog'], text: L([
      'BINDING bind_telescope_stop',
      '  ON      science.telescope.stop_button PRESSED',
      '  RUN     observation_abort',
      '  REPEAT  IGNORE',
      'END',
    ]) },
    { id: 'science.bind_imager_stop', name: 'bind_imager_stop', kind: 'binding', host: 'ctl.science', subsystem: 'science', terminals: ['term.science.prog'], text: L([
      'BINDING bind_imager_stop',
      '  ON      science.survey_imager.stop_button PRESSED',
      '  RUN     observation_abort',
      '          scope = science.survey_imager',
      '  REPEAT  IGNORE',
      'END',
    ]) },
  ];
  function installPrograms() {
    if (!O.prog || typeof O.prog.install !== 'function') return;
    for (const d of PROGRAMS) {
      if (O.prog.get(d.id)) { if (typeof O.prog.upgradeFactory === 'function') O.prog.upgradeFactory(Object.assign({ by: 'installation record' }, d)); continue; }
      try { const r = O.prog.install(Object.assign({ rev: 1, by: 'installation record' }, d)); if (r && r.ok === false) H.warn('ops-flight: install ' + d.id + ' refused'); } catch (e) { H.warn('ops-flight: install ' + d.id + ' threw ' + e.message); }
    }
  }

  // ------------------------------------------------------------ persistence
  function save() {
    return {
      traj: { t0: traj.t0, r0: traj.r0, v0: traj.v0, rev: traj.rev, massKg: traj.massKg, propKg: traj.propKg, dvTotal: traj.dvTotal },
      settings: Object.assign({}, settings),
      opps: [...opps.entries()],
      plans: [...plans.entries()],
      burns: [...burns.entries()],
      eng: { aft: eng.aft, fore: eng.fore, fault: Object.assign({}, eng.fault), burning: eng.burning, lastRev: eng.lastRev },
      shutter: Object.assign({}, shutter),
      trim: JSON.parse(JSON.stringify(trim)),
      mount: { target: mount.target, dir: mount.dir, errDeg: mount.errDeg, settled: mount.settled, pointOps: mount.pointOps.slice() },
      detector: Object.assign({}, detector),
      obsJobs: [...obsJobs.entries()],
      obsSeq,
      obsRecords: obsRecords.map((r) => { const cur = O.records.get(r.id); return Object.assign({}, r, { copies: cur ? JSON.parse(JSON.stringify(cur.copies || [])) : [] }); }),
      dmg: JSON.parse(JSON.stringify(dmg)),
      relay: Object.assign({}, relay),
      env: JSON.parse(JSON.stringify(envState)),
      random: JSON.parse(JSON.stringify(randomEvents)),
    };
  }
  function load(d) {
    if (!d || !d.traj) return;
    Object.assign(traj, d.traj);
    traj.el = elements(traj.r0, traj.v0);
    Object.assign(settings, d.settings || {});
    opps.clear(); for (const [k, x] of d.opps || []) opps.set(k, x);
    plans.clear(); for (const [k, x] of d.plans || []) plans.set(k, x);
    burns.clear(); for (const [k, x] of d.burns || []) burns.set(k, x);
    Object.assign(trim, d.trim || {});
    if (!Array.isArray(trim.req)) trim.req = [0, 0];
    const de = d.eng || {};
    eng.aft = +de.aft || 0; eng.fore = +de.fore || 0; eng.fault = Object.assign({ aft: false, fore: false }, de.fault || {}); eng.burning = !!de.burning; eng.lastRev = +de.lastRev || 0;
    for (const k of Object.keys(shutter)) shutter[k] = !!(d.shutter && d.shutter[k]);
    Object.assign(mount, d.mount || {});
    Object.assign(detector, d.detector || {});
    obsJobs.clear();
    for (const [k, x] of d.obsJobs || []) {
      // Note: jobs saved before C12 carry only a deadline; the register's age and allowance are derived from it.
      if (!Number.isFinite(x.allowance)) { const cfg = INSTR[x.instr || 'science.telescope']; x.allowance = x.duration / cfg.duty * 3 + 1800; }
      if (!Number.isFinite(x.created)) x.created = (Number.isFinite(x.deadline) ? x.deadline : O.clock.t + x.allowance) - x.allowance;
      obsJobs.set(k, x);
    }
    obsSeq = d.obsSeq || 0;
    obsRecords.length = 0;
    for (const r of d.obsRecords || []) { const copies = r.copies || []; obsRecords.push(Object.assign({}, r, { copies: undefined })); O.records.add(Object.assign({}, r, { copies })); }
    for (const k of Object.keys(dmg)) delete dmg[k];
    Object.assign(dmg, d.dmg || {});
    Object.assign(relay, d.relay || {});
    const e = d.env || {};
    for (const k of Object.keys(envState)) if (e[k] !== undefined) envState[k] = e[k];
    envState.noIncident = !!e.noIncident;
    randomEvents.length = 0; randomEvents.push(...(d.random || []));
    eclCache = null; winCache = { rev: -1, t: -1e9, list: [] };
  }

  // ------------------------------------------------------------ public API
  O.flight = {
    P,
    compareManeuver,
    pendingPlans,
    NO_PROPOSAL,
    // Note: INTEGRATOR fix: run without the scenario incident (acceptance baseline, playtesting); scenario events that already fired stay fired.
    disableIncident() { envState.noIncident = true; return true; },
    incidentDisabled: () => !!envState.noIncident,
    state() {
      const t = O.clock.t, s = stateAt(t), e = eclipseTiming(t);
      const ph = phaseOf(s.r);
      return {
        t, r: s.r, v: s.v, period: period(), orbitPhaseDeg: ((ph * R2D) % 360 + 360) % 360, sunDir: SUN.slice(), sunFrac: sunFrac(s.r),
        inEclipse: e.inEclipse, eclipseIn: e.inEclipse ? 0 : e.entry !== null ? e.entry - t : null, eclipseLeft: e.inEclipse && e.exit !== null ? e.exit - t : 0, eclipseLen: e.lenS,
        altitudeKm: (v.len(s.r) - P.R_PLANET) / 1000, a: traj.el.a, e: traj.el.e, massKg: traj.massKg, propellantKg: traj.propKg, dvTotal: traj.dvTotal, trajRev: traj.rev,
        planetSpinRad: (wPlanet * t) % TAU, moonPos: moonPos(t), relayPos: relayPos(t), thrustN: burnState.thrustN,
      };
    },
    orbitPhase() { return phaseOf(stateAt(O.clock.t).r); },
    propagate: (t) => stateAt(t),
    windows,
    link: (t) => { const g = geometry(t === undefined ? O.clock.t : t); return Object.assign({ pointingDeg: g.mastDeg }, g); },
    eclipse: () => Object.assign({}, eclipseTiming(O.clock.t)),
    trimMm: () => trimOffset(),
    moonPos, relayPos, gatewayPos, sunFrac,
    observable: (target, instr) => observable(target, O.clock.t, instr),
    targets: () => TARGETS.slice(),
    models: () => [...MODELS.values()],
    model: (id) => MODELS.get(String(id)) || null,
    addModel,
    measure: measureExposure,
    burns: () => [...burns.entries()].map(([id, b]) => Object.assign({ id }, b)),
    detections: () => envState.detections.slice(),
    events: () => envState.log.slice(),
    exposure: { register(id, spec) { exposureReg[id] = Object.assign({}, exposureReg[id] || {}, spec); }, get: (id) => exposureOf(id, (O.entity.get(id) || {}).obj) },
    scenario,
    // Note: development facilities (tests, dev overlay): not station operations.
    debugSetPhase(deg) {
      const t = O.clock.t, s = stateAt(t), cur = phaseOf(s.r), d = deg * D2R - cur;
      const c = Math.cos(d), sn = Math.sin(d);
      const rot = (a) => [a[0] * c - a[1] * sn, a[0] * sn + a[1] * c, a[2]];
      reEpoch(t, rot(s.r), rot(s.v));
      traj.rev++;
    },
    // Note: VAL-DEBRIS: resolves an event's struck face and energy partition without firing it (consumes H.ops.rng when a direction or aim is drawn).
    debugMeteoroid: () => drawMeteoroid(O.rng, O.clock.t),
    debugImpact(ev) { const e = Object.assign({ kind: 'debris' }, ev); const imp = resolveImpact(e); const pt = partition(e); return { zone: imp.zone, footprint: imp.fp, dir: imp.dir, hub: !!imp.hub, miss: !!imp.miss, mode: pt.mode, totalJ: pt.total, primaryJ: pt.primaryJ, pieces: pt.pieces.slice(), sprayN: pt.sprayN, perJ: pt.perJ, unplacedJ: pt.unplacedJ, massKg: pt.massKg }; },
    debugFire(ev) { const e = Object.assign({ id: 'evt.debug_' + Math.round(O.clock.t) + '_' + randomEvents.length, t: O.clock.t }, ev); randomEvents.push(e); return e.id; },
    debugState: () => ({ traj: Object.assign({}, traj, { el: undefined }), settings, dmg, relay, env: envState, mount, detector, trim }),
  };
  O.env = O.env || {};
  O.env.flux = (t) => flux(t);
  O.env.solar = () => ({ xray: spe.xray(O.clock.t), pfu: spe.pfu(O.clock.t), event: envState.spe ? { id: envState.spe.id, onset: envState.spe.tOnset } : null });
  O.env.zones = () => ['ext.ring.s1', 'ext.ring.s2', 'ext.ring.s3', 'ext.ring.s4', 'ext.ring.s5', 'ext.ring.s6'];

  // ------------------------------------------------------------ module
  H.addModule({
    name: 'ops-flight',
    order: 92,
    headless: true,
    init() {
      // Note: PHASE0_DEG is the 10:00 phase; the trajectory starts at the boot clock, which is 10:00 (t = -EPOCH_SHIFT_S) unless a save restores it.
      initTrajectory(H.url.num('phase', P.PHASE0_DEG + (V_ORBIT / P.R_ORBIT) * (O.clock.t + EPOCH_SHIFT_S) * R2D));
      for (const m of TARGET_MODEL_SEED) { const r = addModel(m); if (!r.ok) H.error('target model ' + m.id + ': ' + r.why); }
      defineCatalogue();
      registerEquipment();
      attachAll();
      linkAll();
      O.persist.register('flight', { save, load });
      if (H.url.num('opsIncident', 1) === 0) envState.noIncident = true;
      O.onTick('actuate', (dt, t) => { execBurns(dt, t); stepTrim(dt); }, 40, 'flight-actuate');
      // Note: the hull network's registration (E-EVT-0501, raised in the debris section) is also its IMPACT event.
      H.events.on('ops-diag', (d) => { if (d && d.code === 'E-EVT-0501' && d.device === 'env.hull_monitor') { const m = /in (\S+), acoustic energy estimate ([\d.,]+) kJ/.exec(d.detail || ''); sensorEvent('env.hull_monitor', 'IMPACT', { zone: m ? m[1] : 'unknown', energy: m ? parseFloat(m[2].replace(/,/g, '')) : 0 }); } });
      O.onTick('process', (dt, t) => { stepMount(dt, t); stepDetector(dt); }, 40, 'flight-process');
      O.onTick('environment', (dt, t) => stepEvents(dt, t), 40, 'flight-environment');
      O.onTick('sense', (dt, t) => { for (const [id, rec] of [...opps]) updateOpportunity(id, rec, t); stepObservations(dt, t); }, 40, 'flight-sense');
      // Note: C12 META-02: what each native FLIGHT handler still owns (no policy; programs command the drives).
      if (O.native && typeof O.native.declare === 'function') {
        O.native.declare('actuate:flight-actuate', 'physics', 'Integrates engine thrust into trajectory, propellant and mass and ballast transfer into the centre of mass; the valve and pump requests come from burn_control and trim_regulation, burn records only measure delivered Δv.', 'flight');
        O.native.declare('process:flight-process', 'physics', 'Despun platform bearing drive slews at its drive rate towards the commanded target (servo and co-rotation physics) and the detector cryocooler follows its power and heat sink.', 'flight');
        O.native.declare('environment:flight-environment', 'physics', 'Space environment and incident engine: meteoroid, debris, radiation and thermal exposure events and their damage.', 'flight');
        O.native.declare('sense:flight-sense', 'sensor', 'Contact planner estimates relay passes from the trajectory; detectors integrate light while their shutter is open (shutter commanded by observation_control).', 'flight');
      }
    },
    lateInit() {
      attachAll();
      linkHosts();
      // Note: registered so a restore that lacks installed programs installs the missing ones again.
      if (O.prog && typeof O.prog.installer === 'function') O.prog.installer(installPrograms);
    },
  });
})();
} catch (e) { __halcyonFileError("85-ops-flight.js", e); } }
