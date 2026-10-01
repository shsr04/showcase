'use strict';
/* ==== 05-time.js ==== */
window.__halcyonFile = "05-time.js";
{ try {
// Note: world time view: H.ops.clock is the one elapsed-time basis (1 s play = 1 s station, 24 h ship day); orbit phase follows the trajectory (H.ops.flight).
H.time = {
  real: 0,
  dt: 0,
  frame: 0,
  spin: 0,
  orbitPhase: 150 * H.C.DEG,
  orbitTime: 0,
  // Note: E-004: the ship clock reads D214 10:04:59 at world t=0.
  shipHour: 10 + H.C.RUN_EPOCH_SHIFT_S / 3600,
  // Note: fallback Kepler orbit (r = PLANET_DIST, GM 3.0e14 m3/s2 → ≈ 7.4 h) used until FLIGHT provides H.ops.flight.orbitPhase().
  GM_FALLBACK: 3.0e14,
  orbitPeriod: 2 * Math.PI * Math.sqrt(Math.pow(H.C.PLANET_DIST, 3) / 3.0e14),
  SHIP_DAY_S: 86400,
  // Note: E-004: fallback phase at world t=0 is 150 deg plus the epoch shift of fallback-orbit motion.
  phase0: H.url.num('phase', 150 + (360 * H.C.RUN_EPOCH_SHIFT_S) / (2 * Math.PI * Math.sqrt(Math.pow(H.C.PLANET_DIST, 3) / 3.0e14))) * H.C.DEG,
  baseTimeScale: 1,
  timeScale: 1,
  warp: false,
  // Note: world seconds since run epoch (0 before the ops core exists).
  worldT() { return H.ops && H.ops.clock ? H.ops.clock.t + (H.ops.clock.acc || 0) : this.real; },
  sync() {
    const C = H.C, O = H.ops;
    const t = this.worldT();
    this.orbitTime = t;
    this.shipHour = O && O.clock ? O.clock.shipHour() : (((10 + (H.C.RUN_EPOCH_SHIFT_S + t) / 3600) % 24) + 24) % 24;
    const F = O && O.flight;
    let ph = null;
    if (F && typeof F.orbitPhase === 'function') { try { ph = F.orbitPhase(); } catch (e) { ph = null; } }
    this.flightEcl = null;
    if (F && typeof F.state === 'function') {
      try {
        const st = F.state();
        if (st && st.period > 0) this.orbitPeriod = st.period;
        if (st && typeof st.inEclipse === 'boolean') this.flightEcl = { inEclipse: st.inEclipse, eclipseIn: st.eclipseIn, eclipseLeft: st.eclipseLeft, lenS: st.eclipseLen };
      } catch (e) { /* Note: keep last period. */ }
    }
    this.orbitPhase = Number.isFinite(ph) ? H.M.wrapAngle(ph) : H.M.wrapAngle(this.phase0 + (C.TAU / this.orbitPeriod) * t);
  },
  advance(dt) {
    const C = H.C;
    this.dt = dt;
    this.real += dt;
    this.frame++;
    this.spin = (C.OMEGA * this.real) % C.TAU;
    this.timeScale = this.baseTimeScale;
    // Note: development time scale (debug API only): extra world ticks while the world runs; 0 freezes it (see 99-main).
    if (this.baseTimeScale > 1 && H.ops && H.ops.worldRunning && H.ops.worldRunning()) H.ops.advance(dt * (this.baseTimeScale - 1), 4000);
    this.sync();
  },
  // Note: development facility: moves the trajectory (FLIGHT debugSetPhase) or the fallback phase offset; world time does not change.
  setPhase(deg) {
    // Note: development input may be empty or NaN; a non-finite value is ignored at the source.
    if (!Number.isFinite(+deg)) return;
    const O = H.ops;
    if (O && O.flight && typeof O.flight.debugSetPhase === 'function') O.flight.debugSetPhase(+deg);
    else this.phase0 = H.M.wrapAngle(this.phase0 + (+deg * H.C.DEG - this.orbitPhase));
    this.sync();
    if (!(O && O.flight && typeof O.flight.debugSetPhase === 'function')) this.orbitPhase = H.M.wrapAngle(+deg * H.C.DEG);
    H.env.snapNext = true;
    H.env.jumpNext = true;
  },
  // Note: development facility: shifts the calendar epoch (H.ops.clock.epochHour) so the ship clock reads h; elapsed world time is unchanged.
  setShipHour(h) {
    if (!Number.isFinite(+h)) return;
    h = ((+h % 24) + 24) % 24;
    const O = H.ops;
    if (O && O.clock) {
      const cur = O.clock.shipHour();
      // Note: the calendar only moves forward, like a clock set ahead.
      const d = ((h - cur) % 24 + 24) % 24;
      O.clock.epochHour += d;
    }
    this.sync();
    this.shipHour = h;
    H.env.snapNext = true;
    H.env.jumpNext = true;
  },
  setTimeScale(x) { this.baseTimeScale = Math.max(0, +x || 0); },
  phaseDeg() { let d = this.orbitPhase / H.C.DEG; if (d > 180) d -= 360; return d; },
  // Note: ship clock as "HH:MM".
  clock() {
    const m = Math.floor(this.shipHour * 60 + 1e-6) % 1440;
    const hh = Math.floor(m / 60), mm = m % 60;
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  },
  // Note: ship calendar as "D214 10:00".
  dayClock() { return (H.ops && H.ops.clock ? 'D' + H.ops.clock.dayIndex() + ' ' : '') + this.clock(); },
};
H.env = (() => {
  const C = H.C, M = H.M, v3 = H.v3;
  const LAMP_DAY = [1.0, 0.708, 0.491];
  const LAMP_NIGHT = [1.0, 0.397, 0.095];
  const env = {
    sunDir: [Math.cos(C.SUN_BETA), Math.sin(C.SUN_BETA), 0],
    sunDirInertial: [Math.cos(C.SUN_BETA), Math.sin(C.SUN_BETA), 0],
    planetDir: [1, 0, 0],
    planetAng: C.PLANET_ANG,
    moonDir: [0, 0, 1],
    moonAng: C.MOON_ANG,
    sunSep: Math.PI,
    sunVis: 1,
    limb: 0,
    sunColor: [1, 1, 1],
    night: 0,
    eclipseNight: 0,
    shipLight: 1,
    shipNight: 0,
    daylight: 1,
    artificial: 0,
    lampColor: LAMP_DAY.slice(),
    lampLevel: 0,
    starRot: H.m4.create(),
    ambientSky: [0, 0, 0],
    ambientGround: [0, 0, 0],
    fogColor: [0, 0, 0],
    fogDensity: 9e-4,
    exposure: 0.62,
    autoExposure: true,
    exposureTarget: 0.62,
    snapNext: true,
    jumpNext: true,
    lightDir: [0, 1, 0],
    lightColor: [1, 1, 1],
    camZoneId: 1,
    // Note: eclipse staging in world seconds from the physical orbit period (H.time.orbitPeriod), see updateEclipse.
    inEclipse: false,
    eclipseIn: 0,
    eclipseLeft: 0,
    eclipseSince: 0,
    eclipseStage: 'sun',
    eclipsePrep: 0,
    flicker: 0,
    // Note: garden misting rain (0..1) from rainSchedule [[startHour, endHour, peak], ...]; rainForce (0..1 or null) overrides it.
    rain: 0,
    wet: 0,
    rainForce: H.url.has('rain') ? M.saturate(H.url.num('rain', 1)) : null,
    rainSchedule: [[4.6, 5.5, 0.85], [12.2, 12.7, 0.5], [16.8, 17.6, 1.0]],
  };
  const tmp = [0, 0, 0], pp = [0, 0, 0];

  // Note: umbra entry/exit phases where sunVis = 0.5 (planet centre at 15°, half-angle PLANET_ANG + 0.5°).
  const ECL_HALF = C.PLANET_ANG / C.DEG + 0.5;
  env.ECLIPSE_PHASE = [15 - ECL_HALF, 15 + ECL_HALF];
  env.ECLIPSE_LEN = (2 * ECL_HALF / 360) * H.time.orbitPeriod;
  env.PREP_S = 120;
  env.RECOVER_S = 90;
  // Note: bus transfer (fuel cells onto the bus / PV back) lags umbra entry and exit by these orbit seconds.
  env.TRANSFER_LAG = [6, 4];
  const FLICKER = [[0, 0], [0.05, 0.75], [0.09, 0.15], [0.16, 0.55], [0.21, 0.05], [0.34, 0]];
  let flickerT = -1, lastSince = -1, lastStage = 'sun';
  function flickerAt(t) {
    if (t < 0 || t >= FLICKER[FLICKER.length - 1][0]) return 0;
    for (let i = 1; i < FLICKER.length; i++) {
      const a = FLICKER[i - 1], b = FLICKER[i];
      if (t < b[0]) return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
    }
    return 0;
  }
  function updateEclipse(dt, snap) {
    const T = H.time.orbitPeriod, deg = ((H.time.orbitPhase / C.DEG) % 360 + 360) % 360;
    env.ECLIPSE_LEN = (2 * ECL_HALF / 360) * T;
    let since = (((deg - env.ECLIPSE_PHASE[0]) % 360 + 360) % 360) / 360 * T;
    // Note: FLIGHT's conical-umbra timing (trajectory-aware) replaces the phase estimate when present.
    const fe = H.time.flightEcl;
    if (fe) {
      if (fe.lenS > 0) env.ECLIPSE_LEN = fe.lenS;
      if (fe.inEclipse) since = Math.max(0, env.ECLIPSE_LEN - (fe.eclipseLeft || 0));
      else if (Number.isFinite(fe.eclipseIn)) since = Math.max(env.ECLIPSE_LEN, T - fe.eclipseIn);
      else since = Math.max(env.ECLIPSE_LEN, since);
    }
    const L = env.ECLIPSE_LEN;
    env.eclipseSince = since;
    env.inEclipse = since < L;
    env.eclipseIn = env.inEclipse ? 0 : T - since;
    env.eclipseLeft = env.inEclipse ? L - since : 0;
    const after = since - L;
    const stage = env.inEclipse ? 'eclipse' : env.eclipseIn <= env.PREP_S ? 'prep' : after <= env.RECOVER_S ? 'recover' : 'sun';
    env.eclipsePrep = env.inEclipse ? 1 : stage === 'prep' ? M.smoothstep(env.PREP_S, 0, env.eclipseIn) : stage === 'recover' ? M.smoothstep(env.RECOVER_S, 0, after) : 0;
    env.eclipseStage = stage;
    // Note: only continuous time crosses a transfer; setPhase jumps (snap) and large warps skip the flicker.
    const step = since - lastSince;
    const cont = !snap && lastSince >= 0 && step >= 0 && step < 30;
    if (plantPower()) { /* Note: the ops power model owns the bus mode; see updatePower. */ } else if (cont) {
      const lagIn = env.TRANSFER_LAG[0], lagOut = L + env.TRANSFER_LAG[1];
      if (lastSince < lagIn && since >= lagIn) transfer('ECLIPSE');
      else if (lastSince < lagOut && since >= lagOut) transfer('SUN');
    } else if (snap || lastSince < 0) {
      pw.mode = since >= env.TRANSFER_LAG[0] && since < L + env.TRANSFER_LAG[1] ? 'ECLIPSE' : 'SUN';
    }
    if (stage !== lastStage) { const prev = lastStage; lastStage = stage; if (!snap) H.events.emit('eclipse-stage', { stage, prev }); }
    lastSince = since;
    if (flickerT >= 0) { flickerT += dt; env.flicker = flickerAt(flickerT); if (flickerT > 1) flickerT = -1; } else env.flicker = 0;
  }
  function transfer(mode) {
    pw.mode = mode;
    pw.transfers++;
    pw.lastTransfer = H.time.real;
    flickerT = 0;
    H.events.emit('power-transfer', { mode, to: mode === 'ECLIPSE' ? 'battery' : 'pv' });
  }
  env.testFlicker = () => { flickerT = 0; };

  // Note: rain envelope for the current ship hour (6-minute ship-time ramps at both ends of each window).
  env.rainAt = (h) => {
    let r = 0;
    for (const w of env.rainSchedule) {
      const a = w[0], b = w[1], k = w[2] === undefined ? 1 : w[2];
      const x = b >= a ? (h >= a && h <= b ? Math.min(h - a, b - h) : -1) : (h >= a ? Math.min(h - a, b + 24 - h) : h <= b ? Math.min(h + 24 - a, b - h) : -1);
      if (x >= 0) r = Math.max(r, k * M.smoothstep(0, 0.1, x));
    }
    return r;
  };
  function updateRain(dt, snap) {
    const r = env.rainForce === null || env.rainForce === undefined ? env.rainAt(H.time.shipHour) : M.saturate(+env.rainForce || 0);
    env.rain = r;
    // Note: wetness follows world time: wets in ~6 minutes, dries in ~70.
    const hdt = (H.time.timeScale * dt) / 3600;
    const target = r > 0.05 ? Math.min(1, 0.4 + r) : 0;
    if (snap) env.wet = target;
    else env.wet += (target - env.wet) * (1 - Math.exp(-hdt / (target > env.wet ? 0.1 : 1.2)));
  }

  // Note: GEN/LOAD/STORE model (MW), sized to the research hotel load (5–10 MWe): PV 12 MW at the bus, load ~7.4 MW, fuel cells 2.4 MW in eclipse, SOC curve over the orbit.
  const LOAD0 = 7.4;
  const pw = {
    mode: 'SUN', pvMW: 12, loadMW: LOAD0, batteryMW: 0, fuelCellMW: 0, socPct: 80, pumpRpm: 3400, hum: 1,
    transfer: 0, transfers: 0, lastTransfer: -1e9, nextTransferIn: 0,
  };
  env.power = pw;
  function socAt(deg) {
    const E0 = env.ECLIPSE_PHASE[0], E1 = env.ECLIPSE_PHASE[1];
    const a = ((deg - E0 + 360) % 360) / 360, e = (E1 - E0) / 360;
    return a < e ? 0.95 - 0.23 * (a / e) : Math.min(0.95, 0.72 + 0.23 * ((a - e) / 0.35));
  }
  // Note: H.ops.power.summary() (PLANT) is authoritative when present; the orbit-derived model below is only a fallback without the ops plant.
  const plantPower = () => !!(H.ops && H.ops.power && typeof H.ops.power.summary === 'function');
  let modeInit = false;
  function updatePower(dt, snap) {
    const t = H.time.real, L = env.ECLIPSE_LEN, since = env.eclipseSince;
    const lagIn = env.TRANSFER_LAG[0], lagOut = L + env.TRANSFER_LAG[1];
    if (plantPower()) {
      let sm = null;
      try { sm = H.ops.power.summary(); } catch (e) { sm = null; }
      if (sm) {
        if (sm.mode && sm.mode !== pw.mode) { if (modeInit && !snap) transfer(sm.mode); else pw.mode = sm.mode; }
        modeInit = true;
        for (const k of ['pvMW', 'loadMW', 'batteryMW', 'fuelCellMW', 'socPct', 'pumpRpm', 'hum']) if (Number.isFinite(sm[k])) pw[k] = sm[k];
        pw.transfer = Math.exp(-(t - pw.lastTransfer) / 1.5);
        pw.nextTransferIn = since < lagIn ? lagIn - since : since < lagOut ? lagOut - since : H.time.orbitPeriod - since + lagIn;
        pw.src = 'ops';
        return;
      }
    }
    pw.src = 'fallback';
    const drift = 0.6 * Math.sin((C.TAU * t) / 45 + 3.1) + 0.4 * Math.sin((C.TAU * t) / 12 + 1.7);
    pw.pvMW = 12 * env.sunVis;
    pw.loadMW = LOAD0 + 0.35 * drift + 0.65 * env.eclipsePrep + 0.3 * env.lampLevel;
    const onFc = pw.mode === 'ECLIPSE' ? M.saturate((since - env.TRANSFER_LAG[0]) / 20) : 0;
    const k = snap ? 1 : 1 - Math.exp(-dt * H.time.timeScale / 6);
    pw.fuelCellMW += (2.4 * onFc - pw.fuelCellMW) * k;
    pw.batteryMW = Math.max(-3.2, pw.loadMW - 0.93 * pw.pvMW - pw.fuelCellMW);
    pw.socPct = 100 * socAt(((H.time.orbitPhase / C.DEG) % 360 + 360) % 360);
    const rpm = pw.mode === 'ECLIPSE' ? 2600 : 3400, kr = snap ? 1 : 1 - Math.exp(-dt * H.time.timeScale / 10);
    pw.pumpRpm += (rpm - pw.pumpRpm) * kr;
    pw.hum = pw.loadMW / LOAD0;
    pw.transfer = Math.exp(-(t - pw.lastTransfer) / 1.5);
    pw.nextTransferIn = since < lagIn ? lagIn - since : since < lagOut ? lagOut - since : H.time.orbitPeriod - since + lagIn;
  }

  // Note: 1 by ship day, 0 by ship night; ramps 06:00-07:30 up and 19:30-21:00 down.
  env.shipLightAt = (h) => {
    h = ((h % 24) + 24) % 24;
    return M.smoothstep(6, 7.5, h) * (1 - M.smoothstep(19.5, 21, h));
  };

  env.update = (dt) => {
    const t = H.time;
    const th = t.orbitPhase;
    v3.rotateY(env.sunDir, env.sunDirInertial, -t.spin);
    v3.rotateY(env.planetDir, v3.set(tmp, Math.cos(th), Math.sin(th), 0), -t.spin);
    H.m4.fromRotY(env.starRot, -t.spin);
    // Note: Thalia orbits the planet in a plane inclined to the station orbit; offsets are inertial, relative to the station.
    // Note: Thalia's period follows Kepler's third law from the station period (same planet GM).
    const tMoon = t.orbitPeriod * Math.pow(C.MOON_DIST / C.PLANET_DIST, 1.5);
    // Note: E-004: the visual moon phase keeps its ship-clock position across the epoch shift.
    const ph = 0.9 + (C.TAU * (t.orbitTime + C.RUN_EPOCH_SHIFT_S)) / tMoon;
    pp[0] = Math.cos(th) * C.PLANET_DIST + Math.cos(ph) * C.MOON_DIST;
    pp[1] = Math.sin(th) * C.PLANET_DIST + Math.sin(ph) * Math.cos(C.MOON_INCL) * C.MOON_DIST;
    pp[2] = Math.sin(ph) * Math.sin(C.MOON_INCL) * C.MOON_DIST;
    const md = v3.len(pp);
    env.moonAng = Math.asin(Math.min(1, C.MOON_R / md));
    v3.rotateY(env.moonDir, v3.scale(pp, pp, 1 / md), -t.spin);
    // Note: eclipse from the true angular separation between sun and planet centre (both in the orbit plane).
    const sep = Math.acos(M.clamp(v3.dot(env.sunDir, env.planetDir), -1, 1));
    env.sunSep = sep;
    const ang = C.PLANET_ANG;
    env.sunVis = M.smoothstep(ang - 0.5 * C.DEG, ang + 1.5 * C.DEG, sep);
    env.limb = 1 - M.smoothstep(ang, ang + 8 * C.DEG, sep);
    const S = H.SUN_S * env.sunVis;
    const l = env.limb * 0.85;
    env.sunColor[0] = S;
    env.sunColor[1] = M.lerp(0.96, 0.52, l) * S;
    env.sunColor[2] = M.lerp(0.9, 0.24, l) * S;
    const e = M.smoothstep(0, 1, env.sunVis);
    env.night = 1 - e;
    env.shipLight = env.shipLightAt(t.shipHour);
    env.shipNight = 1 - env.shipLight;
    env.daylight = e * env.shipLight;
    const eclTarget = M.smoothstep(0.65, 0.2, env.sunVis);
    // Note: jumpNext (setPhase/setShipHour) snaps staging and rain; snapNext stays set until the next render and only snaps lighting.
    const snap = env.jumpNext;
    env.jumpNext = false;
    if (env.snapNext) env.eclipseNight = eclTarget;
    else env.eclipseNight += (eclTarget - env.eclipseNight) * (1 - Math.exp(-dt / 6.0));
    updateEclipse(dt, snap);
    updateRain(dt, snap);
    // Note: the bus-transfer flicker dips lamps and fixture glow for about 0.3 s.
    const fk = 1 - env.flicker;
    env.artificial = Math.max(env.eclipseNight, env.shipNight) * fk;
    env.lampLevel = Math.max(env.eclipseNight, env.shipNight) * (1 - 0.6 * env.shipNight) * fk;
    updatePower(dt, snap);
    for (let i = 0; i < 3; i++) env.lampColor[i] = M.lerp(LAMP_DAY[i], LAMP_NIGHT[i], env.shipNight);
    const a = env.lampLevel, s = H.SUN_S, d = env.daylight, lc = env.lampColor;
    env.ambientSky[0] = 0.60 * 0.28 * s * d + 0.012 + 0.05 * a * lc[0];
    env.ambientSky[1] = 0.68 * 0.28 * s * d + 0.015 + 0.05 * a * lc[1];
    env.ambientSky[2] = 0.80 * 0.28 * s * d + 0.028 + 0.05 * a * lc[2];
    env.ambientGround[0] = 0.52 * 0.13 * s * d + 0.004 + 0.035 * a * lc[0];
    env.ambientGround[1] = 0.45 * 0.13 * s * d + 0.004 + 0.035 * a * lc[1];
    env.ambientGround[2] = 0.36 * 0.13 * s * d + 0.006 + 0.035 * a * lc[2];
  };

  env.zoneLightDir = (zone, p, out) => {
    out = out || [0, 0, 0];
    if (zone === 1 || zone === 2) {
      const up = H.geo.up(p, tmp);
      const su = zone === 1 ? Math.sin(C.SUN_ELEV_RING) : 0.55, sy = zone === 1 ? -Math.cos(C.SUN_ELEV_RING) : 0.83;
      out[0] = up[0] * su; out[1] = sy; out[2] = up[2] * su;
      return v3.normalize(out, out);
    }
    return v3.copy(out, env.sunDir);
  };
  env.zoneLightColor = (zone, out) => {
    out = out || [0, 0, 0];
    const k = zone === 1 ? 0.85 * env.shipLight : zone === 2 ? 0.75 * env.shipLight : 1.0;
    out[0] = env.sunColor[0] * k; out[1] = env.sunColor[1] * k; out[2] = env.sunColor[2] * k;
    if (zone === 2) { const m = 0.04 * H.SUN_S * (1 - env.daylight); out[0] += 0.45 * m; out[1] += 0.62 * m; out[2] += 1.0 * m; }
    return out;
  };

  // Note: camera-dependent values (zone light at the camera, fog, exposure); called by render before the UBO upload.
  env.forCamera = (camPos, zoneId, dt) => {
    env.camZoneId = zoneId;
    env.zoneLightDir(zoneId, camPos, env.lightDir);
    env.zoneLightColor(zoneId, env.lightColor);
    const e = zoneId === 0 || zoneId === 3 ? 1 - env.night : env.daylight, a = env.lampLevel, s = H.SUN_S, lc = env.lampColor;
    let fr = 0.60, fg = 0.68, fb = 0.80, amt = 0.2, dens = 9e-4;
    if (zoneId === 2) { fr = 0.62; fg = 0.74; fb = 0.72; amt = 0.18; dens = 1.1e-3; }
    else if (zoneId === 3) { amt = 0.12; dens = 6e-4; }
    env.fogColor[0] = fr * amt * s * e + 0.010 + 0.035 * a * lc[0];
    env.fogColor[1] = fg * amt * s * e + 0.012 + 0.035 * a * lc[1];
    env.fogColor[2] = fb * amt * s * e + 0.020 + 0.035 * a * lc[2];
    env.fogDensity = dens;
    if (env.autoExposure) {
      let target;
      if (zoneId === 0) target = M.lerp(1.4, 0.55, e);
      else if (zoneId === 3) target = M.lerp(1.6, 0.75, e);
      else target = M.lerp(1.5, 0.62, e);
      env.exposureTarget = target;
      if (env.snapNext || !(dt > 0)) env.exposure = target;
      else env.exposure = Math.exp(M.lerp(Math.log(target), Math.log(env.exposure), Math.exp(-dt / 1.2)));
    }
    env.snapNext = false;
  };
  return env;
})();

// Note: ship readouts for in-world panels; values come from the ops model (H.ops.atmo, H.ops.world, H.ops.flight) with a static fallback before those exist.
H.status = (() => {
  const C = H.C, M = H.M;
  // Note: fallback only (no ops plant): nominal design values, no invented drift.
  const BASE = {
    ring: { kPa: 88.0, o2: 24.0, co2: 0.22, rh: 42.5, dose: 29 },
    core: { kPa: 88.0, o2: 24.0, co2: 0.25, rh: 45.0, dose: 2 },
    garden: { kPa: 80.0, o2: 23.8, co2: 0.15, rh: 70.0, dose: 20 },
    spoke: { kPa: 84.0, o2: 23.9, co2: 0.20, rh: 50.0, dose: 34 },
    exterior: { kPa: 0, o2: 0, co2: 0, rh: 0, dose: 53 },
  };
  const KEY = { kPa: 'pressureKPa', o2: 'o2Pct', co2: 'co2kPa', rh: 'rhPct', dose: 'doseRate' };
  // Note: where = zone name ('ring' | 'core' | 'garden' | 'spoke' | 'cab' | 'exterior') or a station position.
  function zoneOf(where) {
    if (typeof where === 'string') return where;
    if (!where || where.length < 3) return 'ring';
    const z = H.zone.at(where);
    if (z === 'ring' && Math.hypot(where[0], where[2]) > C.R_FLOOR + 1) return 'core';
    return z;
  }
  // Note: 0 at the garden (rho <= 360) .. 1 at the ring (rho >= 1640), for spoke and cab readouts.
  function spokeMix(where) {
    if (!where || typeof where === 'string') return 0.5;
    return M.saturate((Math.hypot(where[0], where[2]) - C.SPHERE_OUTER) / (C.CEIL_RHO - C.SPHERE_OUTER));
  }
  function fallback(where, key) {
    const z = zoneOf(where);
    if (z === 'spoke' || z === 'cab') return key === 'dose' ? BASE.spoke.dose : M.lerp(BASE.garden[key], BASE.ring[key], spokeMix(where));
    return (BASE[z] || BASE.ring)[key];
  }
  // Note: zone-name readings are cached per ops tick; positions are read directly.
  const cache = new Map();
  let cacheTick = -1;
  function reading(where) {
    const A = H.ops && H.ops.atmo;
    if (!A || typeof A.reading !== 'function') return null;
    const str = typeof where === 'string';
    if (str) {
      const tk = H.ops.clock.tick;
      if (tk !== cacheTick) { cache.clear(); cacheTick = tk; }
      if (cache.has(where)) return cache.get(where);
    }
    let r = null;
    // Note: generic zone names map to the player's own compartment when the player is in that zone, else a representative one; 'exterior' is vacuum.
    let q = where;
    if (str) {
      const P = H.player && H.player.pos;
      const pz = P ? zoneOf(P) : null;
      if (where === 'exterior') q = null;
      else if (where === 'ring') q = pz === 'ring' ? P : 'ring.s1';
      else if (where === 'spoke' || where === 'cab') q = pz === 'spoke' ? P : 'spoke.a';
      else if (where === 'core') q = pz === 'core' ? P : 'core';
    }
    if (q !== null) { try { r = A.reading(q); } catch (e) { r = null; } }
    if (str) cache.set(where, r);
    return r;
  }
  function field(where, key) {
    const r = reading(where);
    const v = r && r.quality !== 'none' ? r[KEY[key]] : undefined;
    return Number.isFinite(v) ? v : fallback(where, key);
  }
  // Note: gate i as a string view of the boundary model: 'open' | 'closed' | 'sealed' | 'moving' | 'blocked'.
  function gateState(i) {
    const W = H.ops && H.ops.world;
    let g = null;
    if (W && typeof W.gate === 'function') { try { g = W.gate(i); } catch (e) { g = null; } }
    if (!g) return 'open';
    if (g.blocked) return 'blocked';
    if (g.sealed) return 'sealed';
    // Note: the gate arch state follows its membrane cassette (1 = stowed, open); pedestrian leaves cycle on presence and do not close the gate.
    const p = Number.isFinite(g.membrane) ? g.membrane : Number.isFinite(g.position) ? g.position : 1;
    if (p >= 0.98) return 'open';
    if (p <= 0.02) return 'closed';
    return 'moving';
  }
  let gateCache = null, gateTick = -3, gateFrame = -1;
  const api = {
    get gateStates() {
      const tk = H.ops && H.ops.clock ? H.ops.clock.tick : -2;
      if (tk !== gateTick || H.time.frame !== gateFrame) { gateTick = tk; gateFrame = H.time.frame; gateCache = C.GATE_CHUNKS.map((_, i) => gateState(i)); }
      return gateCache;
    },
    gateState,
    zoneOf,
    reading,
    pressureKPa: (w) => field(w, 'kPa'),
    o2Pct: (w) => field(w, 'o2'),
    ppO2kPa: (w) => (api.pressureKPa(w) * api.o2Pct(w)) / 100,
    co2kPa: (w) => field(w, 'co2'),
    rhPct: (w) => field(w, 'rh'),
    doseRate: (w) => field(w, 'dose'),
    tempC: (w) => { const r = reading(w); return r && Number.isFinite(r.tempC) ? r.tempC : 21; },
    // Note: ballast trim from FLIGHT when it reports one; otherwise the design value.
    trimMm: () => {
      const F = H.ops && H.ops.flight;
      if (F && typeof F.trimMm === 'function') { try { const v = F.trimMm(); if (Number.isFinite(v)) return v; } catch (e) { /* Note: fall through. */ } }
      return 2.4;
    },
    shipTime: () => H.time.clock(),
    power: H.env.power,
    // Note: "mm:ss" to the next umbra entry, or to sun-in while in eclipse (world time; hh:mm:ss beyond an hour).
    eclipseCountdown: () => {
      const s = Math.max(0, Math.ceil(H.env.inEclipse ? H.env.eclipseLeft : H.env.eclipseIn));
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
      const p2 = (x) => (x < 10 ? '0' : '') + x;
      return (h ? h + ':' : '') + p2(m) + ':' + p2(r);
    },
    // Note: requests gate i through its boundary controller (BND_CTL open/close); no display-only state exists.
    setGate(i, state) {
      const W = H.ops && H.ops.world;
      const want = /^(open|opening)$/i.test(String(state)) ? 'open' : 'close';
      if (W && typeof W.requestGate === 'function') { try { return W.requestGate(i, want === 'open' ? 'open' : 'closed'); } catch (e) { H.warn('setGate: ' + e.message); return null; } }
      let g = null;
      if (W && typeof W.gate === 'function') { try { g = W.gate(i); } catch (e) { g = null; } }
      const id = (g && g.id) || (H.ops && H.ops.equip && H.ops.equip.get('bnd.gate_' + H.C.GATE_TAGS[i]) ? 'bnd.gate_' + H.C.GATE_TAGS[i] : null);
      if (id && H.ops.dispatch) { const r = H.ops.dispatch.call(id, want, {}, { terminal: null, origin: 'status.setGate' }); return r && r.op ? r.op : null; }
      return null;
    },
    snapshot(where, out) {
      out = out || {};
      out.zone = zoneOf(where); out.pressureKPa = api.pressureKPa(where); out.o2Pct = api.o2Pct(where); out.co2kPa = api.co2kPa(where);
      out.rhPct = api.rhPct(where); out.doseRate = api.doseRate(where); out.trimMm = api.trimMm(); out.shipTime = api.shipTime();
      const r = reading(where);
      out.src = r ? r.src || 'ops' : 'design';
      out.quality = r ? r.quality || 'good' : 'none';
      return out;
    },
  };
  return api;
})();
} catch (e) { __halcyonFileError("05-time.js", e); } }
