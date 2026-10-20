'use strict';
/* ==== 36-screens.js ==== */
window.__halcyonFile = "36-screens.js";
{ try {
// Note: SCREENS library (round 3): area-specific live monitor content drawn into two shared canvas-texture atlases and rendered with the existing core-panel program.
(() => {
  const C = H.C, M = H.M, v3 = H.v3, geo = H.geo, TAU = Math.PI * 2, DEG = Math.PI / 180;
  // Note: atlas = 5 × 5 slots of 360 × 204 px (content 356 × 200 plus a 2 px gutter); two atlases hold every layout permanently (no theme swapping).
  const CW = 360, CH = 204, PAD = 2, IW = CW - 2 * PAD, IH = CH - 2 * PAD, COLS = 5, ROWS = 5, AW = CW * COLS, AH = CH * ROWS, PER = COLS * ROWS, NATLAS = 2;
  const MAX_PER_FRAME = 2, MAX_HZ = 2, NEAR = 32, DRAW_RANGE = 80, MIP_INTERVAL = 0.5, RATE = 8;
  const AREAS = ['ops', 'medical', 'labs', 'containment', 'crops', 'power', 'lifesupport', 'fab', 'haven', 'lobby', 'cab'];

  // ------------------------------------------------------------------ style kit (utilitarian white / orange ship UI; dark variant for instruments)
  const LIGHT = { bg: '#eef1f3', card: '#ffffff', ink: '#1b2127', dim: '#6a747d', faint: '#9aa3ab', rule: '#d3d9de', grid: '#e4e8eb', acc: '#ff7a1a', ok: '#2e9a68', warn: '#d9961c', alert: '#d93a2b', blue: '#3a78b5', teal: '#2a9d9a' };
  const DARK = { bg: '#0a1014', card: '#10191f', ink: '#d7e3ea', dim: '#71848f', faint: '#415058', rule: '#1e2b33', grid: '#15212a', acc: '#ff8a33', ok: '#4fd08a', warn: '#f0c040', alert: '#ff5a4a', blue: '#5fc8ff', teal: '#5fe0d0' };
  const SANS = H.panel.STYLE.sans, MONO = H.panel.STYLE.mono;
  let c = null, P = LIGHT;
  const font = (px, wt = 400, mono = false) => { c.font = wt + ' ' + px + 'px ' + (mono ? MONO : SANS); };
  function text(s, x, y, px, col = P.ink, wt = 400, align = 'left', mono = false) { font(px, wt, mono); c.fillStyle = col; c.textAlign = align; c.fillText(s, x, y); }
  const rect = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  function frame(x, y, w, h, col, lw = 1) { c.strokeStyle = col; c.lineWidth = lw; c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); }
  function spaced(on) { if ('letterSpacing' in c) c.letterSpacing = on ? '1px' : '0px'; }
  function head(title, right) {
    rect(0, 0, IW, IH, P.bg);
    rect(0, 0, IW, 21, P.card); rect(0, 21, IW, 1, P.rule); rect(6, 5, 3, 11, P.acc);
    spaced(true); text(title.toUpperCase(), 14, 15, 10.5, P.ink, 600); spaced(false);
    text(right === undefined ? 'SHIP ' + H.time.clock() : right, IW - 6, 15, 8.5, P.dim, 400, 'right', true);
  }
  function card(x, y, w, h, label) {
    rect(x, y, w, h, P.card); frame(x, y, w, h, P.rule);
    if (label) { spaced(true); text(label, x + 5, y + 10, 6.8, P.dim, 600); spaced(false); }
  }
  function bar(x, y, w, h, f, col) { rect(x, y, w, h, P.grid); rect(x, y, Math.max(0, Math.min(1, f)) * w, h, col); }
  function spark(x, y, w, h, n, fn, col, lw = 1.2) {
    c.beginPath();
    for (let i = 0; i < n; i++) { const u = i / (n - 1), v = M.saturate(fn(u)); const X = x + u * w, Y = y + (1 - v) * h; if (i) c.lineTo(X, Y); else c.moveTo(X, Y); }
    c.strokeStyle = col; c.lineWidth = lw; c.stroke();
  }
  const dot = (x, y, r, col) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = col; c.fill(); };
  function ring(x, y, r, col, lw = 1, a0 = 0, a1 = TAU) { c.beginPath(); c.arc(x, y, r, a0, a1); c.strokeStyle = col; c.lineWidth = lw; c.stroke(); }
  function badge(s, x, y, col) { font(6.8, 700); const w = c.measureText(s).width + 8; rect(x, y - 8, w, 11, col); text(s, x + 4, y, 6.8, '#ffffff', 700); return w; }
  function kv(label, value, unit, x, y, w, col = P.ink) {
    text(label, x, y, 7.5, P.dim, 500);
    text(value, x + w - (unit ? 22 : 0), y, 9, col, 500, 'right', true);
    if (unit) text(unit, x + w - 20, y, 6.8, P.dim, 400, 'left', true);
  }
  const foot = (s) => text(s, 6, IH - 5, 6.8, P.faint, 400, 'left', true);
  function line(pts, col, lw = 1) { c.beginPath(); for (let i = 0; i < pts.length; i += 2) { if (i) c.lineTo(pts[i], pts[i + 1]); else c.moveTo(pts[i], pts[i + 1]); } c.strokeStyle = col; c.lineWidth = lw; c.stroke(); }
  function arrow(x0, y0, x1, y1, col) {
    line([x0, y0, x1, y1], col, 1.2);
    const a = Math.atan2(y1 - y0, x1 - x0);
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x1 - 5 * Math.cos(a - 0.45), y1 - 5 * Math.sin(a - 0.45)); c.lineTo(x1 - 5 * Math.cos(a + 0.45), y1 - 5 * Math.sin(a + 0.45)); c.closePath(); c.fillStyle = col; c.fill();
  }

  // ------------------------------------------------------------------ live data helpers (deterministic: H.time, ST, H.env only)
  const tR = () => H.time.real;
  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  const mmss = (s) => { s = Math.max(0, Math.floor(s)); return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60); };
  const hhmm = (h) => { h = ((h % 24) + 24) % 24; const a = Math.floor(h), b = Math.floor((h - a) * 60); return pad2(a) + ':' + pad2(b); };
  const drift = (seed, p1, p2) => 0.6 * Math.sin((TAU * tR()) / p1 + seed * 1.7) + 0.4 * Math.sin((TAU * tR()) / p2 + seed * 3.1);
  const fr = (x) => x - Math.floor(x);
  const hsh = (n) => H.hash(n | 0);
  const phase360 = () => (((H.time.orbitPhase / DEG) % 360) + 360) % 360;
  // Note: eclipse timing and power come from 05-time (H.env / ST.power), so every panel agrees with the lamps, audio and ring boards.
  const ECL0 = H.env.ECLIPSE_PHASE ? H.env.ECLIPSE_PHASE[0] : -5.55, ECL1 = H.env.ECLIPSE_PHASE ? H.env.ECLIPSE_PHASE[1] : 35.55;
  const inEclipse = () => (H.env.inEclipse === undefined ? H.env.sunVis < 0.5 : H.env.inEclipse);
  // Note: before the first env update (lateInit draws every cell once) eclipseIn is still 0, so fall back to the orbit geometry.
  const toEclipse = () => (H.env.eclipseIn > 0 || H.env.inEclipse ? H.env.eclipseIn : ((((ECL0 - phase360()) % 360) + 360) % 360) / 360 * TORB());
  const eclipseLeft = () => (H.env.eclipseLeft === undefined ? ((((ECL1 - phase360()) % 360) + 360) % 360) / 360 * TORB() : H.env.eclipseLeft);
  // Note: mission day from the ops world clock (1:1 time) when present.
  // Note: physical orbit period (1:1 world time) from 05-time when present.
  const TORB = () => H.time.orbitPeriod || C.T_ORBIT;
  const missionDay = () => (H.ops && H.ops.clock ? 1070 + H.ops.clock.dayIndex() : 1284 + Math.floor(tR() / C.SHIP_DAY_S + C.SHIP_HOUR0 / 24));
  const hr = () => H.time.shipHour;
  const CREW = ['A. Okafor', 'M. Lindqvist', 'R. Tanaka', 'S. Haddad', 'J. Moreau', 'L. Castillo', 'K. Nakamura', 'E. Brandt', 'P. Ionescu', 'D. Mensah', 'T. Varga', 'N. Petrova', 'H. Kowalski', 'Y. Chen', 'F. Ribeiro',
    'I. Sorensen', 'B. Adeyemi', 'C. Duval', 'G. Rossi', 'V. Kaur', 'O. Walsh', 'Z. Aziz', 'U. Kimura', 'W. Hale', 'Q. Laurent', 'X. Novak', 'A. Silva', 'M. Farouk', 'R. Eriksen', 'S. Obi'];
  const deckG = () => (C.OMEGA * C.OMEGA * C.R_FLOOR) / C.G0;
  // Note: the cab to show on cab screens: the ridden one, else the spoke nearest the camera.
  function cabNow() {
    const E = H.elevators;
    if (!E || !E.cabs || !E.cabs.length) return null;
    const cur = E.current && E.current();
    if (cur && cur.spoke !== 'central') { const k = C.SPOKE_LABELS.indexOf(cur.spoke); if (k >= 0) return E.cabs[k]; }
    const k = H.zone.nearestSpoke(geo.theta(H.camera.pos));
    return E.cabs[k] || E.cabs[0];
  }
  const TRAVEL = C.R_FLOOR - C.GARDEN_RHO0;
  const cabFrac = (cb) => M.saturate((cb.rhoF - C.GARDEN_RHO0) / TRAVEL);
  function cabState(cb) {
    const T = H.elevators && H.elevators.profile ? H.elevators.profile.T : 88;
    // Note: the car controller knows its drive supply; without it a docked car is out of service and a travelling car is on its rescue drive.
    const sup = !(H.elevators && H.elevators.supplied) || H.elevators.supplied(cb.k);
    if (cb.state !== 'riding') return { txt: sup ? 'DOCKED ' + (cb.at === 'garden' ? 'HUB' : 'DECK') : 'NO DRIVE SUPPLY', eta: 0, riding: false };
    return { txt: sup ? (cb.to === 'garden' ? 'UP TO HUB' : 'DOWN TO DECK') : 'RESCUE DRIVE', eta: Math.max(0, T - (cb.time || 0)) / (sup ? 1 : 0.3), riding: true };
  }

  // ------------------------------------------------------------------ sourced telemetry (ops model first; 05-time H.status only when the ops model does not publish a value)
  // Note: readings come from H.ops.atmo.reading(where) (source, time, quality); a stale/absent sample keeps the last value and marks the screen's source line.
  const OPSF = (o, k) => !!(o && typeof o[k] === 'function');
  const HSTAT = () => H.status;
  const rdCache = new Map();
  let rdFrame = -1;
  function reading(where) {
    const A = H.ops && H.ops.atmo;
    if (!OPSF(A, 'reading')) return null;
    if (rdFrame !== H.time.frame) { rdCache.clear(); rdFrame = H.time.frame; }
    const key = typeof where === 'string' ? where : where && where.join ? where.map((x) => Math.round(x)).join(',') : String(where);
    if (rdCache.has(key)) return rdCache.get(key);
    let r = null;
    try { r = A.reading(where) || null; } catch (e) { r = null; }
    rdCache.set(key, r);
    return r;
  }
  const rv = (where, k, fb) => { const r = reading(where); const v = r ? r[k] : undefined; return Number.isFinite(v) ? v : fb(); };
  // Note: gate state from the boundary model: the arch (membrane) state — open, moving, closed, sealed or blocked.
  function gateStatesNow() {
    const W = H.ops && H.ops.world, hs = HSTAT();
    if (!OPSF(W, 'gate')) return hs.gateStates;
    const out = [];
    for (let i = 0; i < 12; i++) {
      let g = null;
      try { g = W.gate(i); } catch (e) { g = null; }
      // Note: arch state (membrane open fraction), not the pedestrian leaves, which close on their own whenever nobody is near.
      const mem = g && Number.isFinite(g.membrane) ? g.membrane : 1;
      out.push(!g ? hs.gateStates[i] || 'open' : g.sealed ? 'sealed' : g.blocked ? 'blocked' : mem > 0.98 ? 'open' : mem < 0.02 ? 'closed' : 'moving');
    }
    return out;
  }
  const ST = {
    pressureKPa: (w) => rv(w, 'pressureKPa', () => HSTAT().pressureKPa(w)),
    o2Pct: (w) => rv(w, 'o2Pct', () => HSTAT().o2Pct(w)),
    ppO2kPa: (w) => { const r = reading(w); return r && Number.isFinite(r.pressureKPa) && Number.isFinite(r.o2Pct) ? (r.pressureKPa * r.o2Pct) / 100 : HSTAT().ppO2kPa(w); },
    co2kPa: (w) => rv(w, 'co2kPa', () => HSTAT().co2kPa(w)),
    rhPct: (w) => rv(w, 'rhPct', () => HSTAT().rhPct(w)),
    doseRate: (w) => rv(w, 'doseRate', () => HSTAT().doseRate(w)),
    tempC: (w) => rv(w, 'tempC', () => (w === 'garden' ? 23 : 21.5)),
    quality: (w) => { const r = reading(w); return r ? r.quality || 'good' : 'model'; },
    trimMm: () => HSTAT().trimMm(),
    shipTime: () => HSTAT().shipTime(),
    get gateStates() { return gateStatesNow(); },
    get power() { return PW(); },
  };
  // Note: power from the plant model (same fields as the old H.env.power).
  function PW() {
    const P0 = H.ops && H.ops.power;
    if (OPSF(P0, 'summary')) { try { const s = P0.summary(); if (s) return s; } catch (e) { /* Note: fall back to 05-time. */ } }
    return H.env.power || null;
  }
  // Note: world-time timestamp of a record (H.ops.clock.fmt), '—' without the ops clock.
  const stamp = (t) => (H.ops && H.ops.clock && Number.isFinite(t) ? H.ops.clock.fmt(t) : '—');
  const nowT = () => (H.ops && H.ops.clock ? H.ops.clock.t : tR());
  // Note: last crew-entered data (world seconds, before the run); CONTENT's scenario may set it.
  const lastCrewT = () => { const sc = H.ops && H.ops.content && H.ops.content.scenario; return sc && Number.isFinite(sc.lastCrewT) ? sc.lastCrewT : -(2 * 86400 + 7.5 * 3600); };
  // Note: records CONTENT publishes for a category (roster, medical, schedule, message …), newest first.
  function recordsOf(cat) {
    const R = H.ops && H.ops.records;
    if (!OPSF(R, 'list')) return [];
    try { return R.list((r) => r.category === cat && (!OPSF(R, 'available') || R.available(r.id))).sort((a, b) => ((b.provenance && b.provenance.t) || 0) - ((a.provenance && a.provenance.t) || 0)); } catch (e) { return []; }
  }
  // Note: contact windows from the flight model; [] when absent.
  function windows(n) {
    const F = H.ops && H.ops.flight;
    if (!OPSF(F, 'windows')) return [];
    try { return F.windows(n) || []; } catch (e) { return []; }
  }
  function flux() { const E = H.ops && H.ops.env; if (!OPSF(E, 'flux')) return null; try { return E.flux(); } catch (e) { return null; } }
  // Note: live equipment observation through its declared interface (no terminal: local instrument wiring); null when unavailable.
  function obs(id, field) {
    const O = H.ops;
    const d = O && O.equip ? O.equip.get(id) : null;
    // Note: reads the device endpoint directly (no dispatch: a display must not raise diagnostics); a dead device yields no sample.
    if (!d || !d.impl || typeof d.impl.read !== 'function' || !O.memberOf(id, field)) return null;
    if (!O.equip.alive(id)) return { v: null, quality: 'none' };
    try { return d.impl.read(field, {}) || null; } catch (e) { return null; }
  }
  const qv = (s) => (s && s.v !== null && s.v !== undefined ? (typeof s.v === 'object' && Number.isFinite(s.v.v) ? s.v.v : s.v) : null);

  // ------------------------------------------------------------------ layouts
  const LAYOUTS = {};
  const CELLS = [];
  function L(area, name, hz, dark, draw) { (LAYOUTS[area] = LAYOUTS[area] || []).push({ area, name, hz: Math.min(MAX_HZ, hz), dark, draw, cell: -1, last: -1e9 }); }

  // ---- operations
  L('ops', 'schematic', 1, false, (w, h) => {
    head('Ship schematic');
    const cx = 92, cy = 112, R0 = 74, Rh = 20;
    ring(cx, cy, R0, P.rule, 11);
    for (let k = 0; k < 6; k++) {
      const a0 = (k * 60 + 3) * DEG, a1 = (k * 60 + 57) * DEG;
      ring(cx, cy, R0, k === 0 ? P.acc : '#b9c2c9', 3, -a1, -a0);
      const am = (k * 60 + 30) * DEG;
      text(String(k + 1), cx + Math.cos(am) * (R0 + 12), cy - Math.sin(am) * (R0 + 12) + 3, 7.5, P.dim, 600, 'center');
    }
    C.GATE_THETA.forEach((th, i) => {
      const ok = (ST.gateStates[i] || 'open') === 'open';
      line([cx + Math.cos(th) * (R0 - 7), cy - Math.sin(th) * (R0 - 7), cx + Math.cos(th) * (R0 + 7), cy - Math.sin(th) * (R0 + 7)], ok ? P.ok : P.alert, 2);
    });
    dot(cx, cy, Rh, '#dcebdc'); ring(cx, cy, Rh, '#9cc39c', 1);
    const e = C.CLIFT_END_THETA;
    line([cx + Math.cos(e[0]) * Rh, cy - Math.sin(e[0]) * Rh, cx + Math.cos(e[1]) * Rh, cy - Math.sin(e[1]) * Rh], P.blue, 1.2);
    const cabs = H.elevators && H.elevators.cabs;
    for (let k = 0; k < 6; k++) {
      const th = C.SPOKE_THETA[k], x0 = cx + Math.cos(th) * Rh, y0 = cy - Math.sin(th) * Rh, x1 = cx + Math.cos(th) * (R0 - 6), y1 = cy - Math.sin(th) * (R0 - 6);
      line([x0, y0, x1, y1], P.faint, 1.5);
      const cb = cabs && cabs[k];
      const f = cb ? cabFrac(cb) : 1, rr = Rh + (R0 - 6 - Rh) * f;
      dot(cx + Math.cos(th) * rr, cy - Math.sin(th) * rr, 3, cb && cb.state === 'riding' ? P.acc : P.ink);
      text(C.SPOKE_LABELS[k], cx + Math.cos(th) * (Rh + 26) + 5, cy - Math.sin(th) * (Rh + 26) - 3, 6.5, P.dim, 600);
    }
    const st = ST, X = 184;
    const zones = [['RING', 'ring'], ['CORE', 'core'], ['HUB GARDEN', 'garden']];
    zones.forEach(([lab, wz], i) => {
      const y = 28 + i * 40;
      card(X, y, 166, 36, lab);
      text(st.pressureKPa(wz).toFixed(1), X + 8, y + 28, 11, P.ink, 400, 'left', true); text('kPa', X + 44, y + 28, 6.5, P.dim);
      text(st.o2Pct(wz).toFixed(1), X + 66, y + 28, 11, P.ink, 400, 'left', true); text('% O2', X + 94, y + 28, 6.5, P.dim);
      text(st.co2kPa(wz).toFixed(2), X + 118, y + 28, 11, P.ink, 400, 'left', true); text('CO2', X + 148, y + 28, 6.5, P.dim);
    });
    card(X, 150, 166, 44, 'SPOKE LIFTS');
    for (let k = 0; k < 6; k++) {
      const cb = cabs && cabs[k], s = cb ? cabState(cb) : { txt: '—', riding: false };
      const x = X + 6 + (k % 3) * 54, y = 172 + Math.floor(k / 3) * 12;
      text(C.SPOKE_LABELS[k], x, y, 7.5, P.acc, 700);
      text(s.riding ? (cb.to === 'garden' ? '▲ ' : '▼ ') + mmss(s.eta) : (cb && cb.at === 'garden' ? 'HUB' : 'DECK'), x + 8, y, 7, s.riding ? P.ink : P.dim, 400, 'left', true);
    }
    foot('SPIN ' + (60 / C.SPIN_PERIOD).toFixed(2) + ' RPM · GATES ' + ST.gateStates.filter((g) => g === 'open').length + '/12 OPEN');
  });
  L('ops', 'orbit', 1, false, (w, h) => {
    head('Orbit · Calliope-3');
    const cx = 96, cy = 108, pr = 34, orx = 76, ory = 56;
    rect(cx - 150, cy - pr, 150, pr * 2, '#e2e7ea');
    const g = c.createRadialGradient(cx - 10, cy - 12, 4, cx, cy, pr);
    g.addColorStop(0, '#6fa9d6'); g.addColorStop(1, '#1f4f7a');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, pr, 0, TAU); c.fill();
    for (let i = 0; i < 4; i++) line([cx - pr * 0.8, cy - 16 + i * 10 + Math.sin(tR() * 0.05 + i) * 2, cx + pr * 0.8, cy - 12 + i * 10], 'rgba(255,255,255,0.35)', 1.2);
    c.beginPath(); c.ellipse(cx, cy, orx, ory, 0, 0, TAU); c.strokeStyle = P.faint; c.lineWidth = 1; c.setLineDash([3, 3]); c.stroke(); c.setLineDash([]);
    const a = H.time.orbitPhase + Math.PI;
    const sx = cx + Math.cos(a) * orx, sy = cy - Math.sin(a) * ory;
    dot(sx, sy, 4, inEclipse() ? P.dim : P.acc); ring(sx, sy, 7, P.acc, 1);
    // Note: E-004: the screen's moon marker keeps its ship-clock position across the epoch shift.
    const ma = ((H.time.orbitTime + C.RUN_EPOCH_SHIFT_S) / (H.time.orbitPeriod ? H.time.orbitPeriod * Math.pow(C.MOON_DIST / C.PLANET_DIST, 1.5) : C.T_MOON)) * TAU + 1.1, mx = cx + Math.cos(ma) * 84, my = cy - Math.sin(ma) * 20 + 60;
    dot(Math.min(170, Math.max(20, mx)), Math.min(190, my), 3, '#9aa3ab');
    arrow(172, 40, 150, 40, P.warn); text('SUN', 176, 43, 7, P.warn, 700);
    const X = 196;
    card(X, 28, 154, 76, 'ORBIT');
    kv('PERIOD', '20:00', 'min', X + 6, 50, 142); kv('PHASE', phase360().toFixed(1), 'deg', X + 6, 63, 142);
    kv('ALTITUDE', '11 500', 'km', X + 6, 76, 142); kv('THALIA', (Math.sin(ma) * 40 + 12).toFixed(0), 'deg', X + 6, 89, 142);
    card(X, 108, 154, 50, inEclipse() ? 'IN ECLIPSE' : 'NEXT ECLIPSE');
    text(mmss(inEclipse() ? eclipseLeft() : toEclipse()), X + 8, 145, 22, inEclipse() ? P.blue : P.acc, 300, 'left', true);
    text(inEclipse() ? 'LEFT' : 'SUN ✓', X + 100, 145, 8, P.dim, 600);
    spark(8, 166, 180, 22, 60, (u) => 0.5 + 0.42 * Math.sin(u * TAU * 1.5 + H.time.orbitPhase * 1.5), P.blue);
    dot(8 + fr(phase360() / 360 + 0.25) * 180, 166 + 11, 2.5, P.acc);
    foot('GROUND TRACK · MISSION DAY ' + missionDay());
  });
  L('ops', 'comms', 0.5, false, (w, h) => {
    head('Comms windows');
    // Note: contact windows, link and receiver state come from the flight and comms models; nothing here is invented.
    const t = nowT(), span = 6 * 3600, t0 = t - 3600, x0 = 86, x1 = IW - 10;
    const X = (tt) => x0 + ((tt - t0) / span) * (x1 - x0);
    const sh = H.ops && H.ops.clock ? H.ops.clock.shipHour() : hr();
    for (let i = -1; i <= 5; i++) { const tk = t + (Math.ceil(sh) - sh + i) * 3600, xx = X(tk); if (xx < x0 || xx > x1) continue; rect(xx, 30, 1, 88, P.grid); text(pad2(((Math.ceil(sh) + i) % 24 + 24) % 24), xx, 126, 6.5, P.dim, 400, 'center', true); }
    const ws = windows(6);
    const eps = [];
    for (const wv of ws) if (eps.indexOf(wv.endpoint) < 0 && eps.length < 3) eps.push(wv.endpoint);
    if (!ws.length) text('NO FORECAST SOURCE', x0 + 6, 70, 8, P.dim, 700);
    eps.forEach((ep, i) => {
      const y = 38 + i * 26;
      const lab = String(ep || 'relay'), via = / via (.+)$/.exec(lab);
      text((via ? via[1] : lab.replace(/\s*\(.*?\)/, '')).toUpperCase().slice(0, 14), 6, y + 8, 7.2, P.ink, 600);
      for (const wv of ws) {
        if (wv.endpoint !== ep || !(wv.close > t0) || !(wv.open < t0 + span)) continue;
        const live = t >= wv.open && t <= wv.close;
        const a = Math.max(x0, X(wv.open)), b = Math.min(x1, X(wv.close));
        rect(a, y, Math.max(1, b - a), 12, wv.feasible === false ? P.faint : live ? P.acc : P.blue);
      }
    });
    rect(X(t), 28, 1.5, 92, P.alert);
    const nx = ws.find((wv) => wv.close > t);
    card(6, 134, 170, 58, 'NEXT CONTACT');
    if (nx) {
      const open = t >= nx.open;
      text(open ? 'OPEN · CLOSES ' + mmss(nx.close - t) : 'OPENS IN ' + (nx.open - t > 5940 ? Math.round((nx.open - t) / 60) + ' MIN' : mmss(nx.open - t)), 12, 156, 8, open ? P.acc : P.ink, 600, 'left', true);
      text(stamp(nx.open).slice(-8, -3) + '–' + stamp(nx.close).slice(-8, -3) + ' · ' + String(nx.endpoint || '').replace(/\s*\(.*?\)/, '').replace(/ via .*$/, '').toUpperCase().slice(0, 20), 12, 170, 6.5, P.dim, 500, 'left', true);
      text(nx.feasible === false ? 'GEOMETRY: NOT FEASIBLE' : 'FORECAST FROM CURRENT TRAJECTORY', 12, 184, 6.3, P.faint, 600);
    } else text('—', 12, 164, 12, P.dim, 300, 'left', true);
    card(182, 134, 168, 58, 'RECEIVER B');
    const rt = obs('comms.receiver_b', 'temperature'), rl = obs('comms.receiver_b', 'lock'), rr = obs('comms.receiver_b', 'ready');
    const tv = qv(rt);
    kv('TEMP', Number.isFinite(tv) ? tv.toFixed(1) : '—', '°C', 188, 152, 156, rt && rt.quality !== 'good' ? P.faint : P.ink);
    kv('LOCK', rl && rl.v !== null ? (rl.v ? 'YES' : 'NO') : '—', '', 188, 166, 156);
    kv('READY', rr && rr.v !== null ? (rr.v ? 'YES' : 'NO') : '—', '', 188, 180, 156, rr && rr.v ? P.ok : P.ink);
    // Note: reception store occupancy from the record stores (SERVICES).
    const RS = H.ops && H.ops.recordStores;
    let st = null;
    if (OPSF(RS, 'list')) { try { st = RS.list().find((q) => /incoming/.test(q.id)) || null; } catch (e) { st = null; } }
    if (st) text('RX STORE ' + st.records + ' REC · ' + ops0(st.usedMB) + '/' + ops0(st.capacityMB) + ' MB · ' + String(st.status || '').toUpperCase(), 6, 131, 5.8, P.dim, 600, 'left', true);
  });
  const ops0 = (x) => (Number.isFinite(x) ? (x >= 100 ? x.toFixed(0) : x.toFixed(1)) : '—');
  L('ops', 'watch', 0.1, false, (w, h) => {
    head('Watch schedule', 'DAY ' + missionDay());
    const cur = Math.floor(hr() / 6);
    for (let k = 0; k < 4; k++) {
      const x = 6 + k * 87, y = 28, on = k === cur;
      card(x, y, 83, 118, pad2(k * 6) + '–' + pad2(k * 6 + 6));
      if (on) rect(x, y, 83, 2, P.acc);
      // Note: a two-person ops watch (research: 24/7 two-person watch) plus four on call per 6 h block.
      for (let i = 0; i < 2; i++) text(CREW[(k * 6 + i) % 30], x + 6, y + 24 + i * 12, 7.5, on ? P.ink : P.dim, 700);
      text('ON CALL', x + 6, y + 56, 5.8, P.faint, 700);
      for (let i = 2; i < 6; i++) text(CREW[(k * 6 + i) % 30], x + 6, y + 68 + (i - 2) * 12, 7, P.dim, 400);
    }
    card(6, 150, 344, 44, 'WATCH TASKS');
    // Note: the abandoned schedule still assigns tasks; sign-offs are recorded only by people, so nothing is ticked after the last crew entry.
    const due = Math.floor(hr() / 6) * 6;
    [['ECLSS WALKDOWN', 0.2], ['FILTER SWAP Q-B', 0.5], ['DOSE LOG', 0.75], ['HULL SURVEY', 0.95]].forEach(([s, tt], i) => {
      const x = 12 + (i % 2) * 170, y = 170 + Math.floor(i / 2) * 13, past = fr(hr() / 6) > tt;
      rect(x, y - 7, 7, 7, P.card); frame(x, y - 7, 7, 7, past ? P.acc : P.faint);
      text(s, x + 12, y, 7.5, P.ink, 500);
      text(past ? 'NOT SIGNED' : 'DUE ' + hhmm(due + tt * 6), x + 150, y, 6.3, past ? P.acc : P.dim, 600, 'right', true);
    });
    text('SIGN-ON 0/2', IW - 12, 160, 8, P.acc, 700, 'right');
  });

  // ---- medical
  function ecg(t, hrate) {
    const p = fr(t * hrate / 60);
    return 0.12 * Math.exp(-((p - 0.12) ** 2) / 0.0012) - 0.12 * Math.exp(-((p - 0.235) ** 2) / 0.00005) + 1.0 * Math.exp(-((p - 0.25) ** 2) / 0.00009)
      - 0.25 * Math.exp(-((p - 0.268) ** 2) / 0.00006) + 0.26 * Math.exp(-((p - 0.46) ** 2) / 0.0035);
  }
  L('medical', 'vitals', 1, true, (w, h) => {
    head('Bed 2 · monitor');
    // Note: no patient is connected: the monitor shows flat traces and its last stored parameter set with the time it was taken.
    const x0 = 8, x1 = 250;
    for (let i = 0; i < 12; i++) rect(x0 + i * 20, 26, 1, 146, P.grid);
    line([x0, 58, x1, 58], P.ok, 1.2); line([x0, 118, x1, 118], P.blue, 1.2); line([x0, 158, x1, 158], P.warn, 1.2);
    text('II · LEADS OFF', x0 + 2, 38, 7, P.ok); text('PLETH · NO SENSOR', x0 + 2, 100, 7, P.blue); text('RESP · —', x0 + 2, 148, 7, P.warn);
    const rec = recordsOf('medical')[0];
    const tS = rec && rec.provenance && Number.isFinite(rec.provenance.t) ? rec.provenance.t : lastCrewT() - 3.2 * 3600;
    const X = 258;
    text('LAST STORED SET', X, 38, 6.5, P.dim, 700);
    text('HR', X, 56, 7, P.ok, 600); text('64', X + 90, 74, 18, P.ok, 300, 'right', true);
    text('SPO2', X, 92, 7, P.blue, 600); text('97', X + 90, 110, 18, P.blue, 300, 'right', true);
    text('NIBP', X, 128, 7, P.ink, 600); text('118/76', X + 90, 142, 12, P.ink, 400, 'right', true);
    text(stamp(tS), X, 160, 7, P.dim, 500, 'left', true);
    text(rec ? String(rec.title || '').slice(0, 18).toUpperCase() : 'PATIENT DISCHARGED', X, 174, 6.3, P.faint, 600);
    foot('ALARMS SUSPENDED · NO PATIENT · ' + H.time.clock());
  });
  L('medical', 'roster', 0.2, false, (w, h) => {
    head('Crew health records');
    // Note: historical examination records (dose and fitness as recorded at the last exam); only the age of each record advances.
    const tNow = nowT(), tL = lastCrewT();
    for (let i = 0; i < 30; i++) {
      const x = 6 + (i % 6) * 58, y = 26 + Math.floor(i / 6) * 33, s = hsh(i * 7 + 1), tE = tL - Math.floor(s * 26) * 86400 - (i % 5) * 3600, days = Math.floor((tNow - tE) / 86400);
      card(x, y, 55, 30);
      const stc = s < 0.8 ? P.ok : s < 0.93 ? P.warn : P.blue;
      dot(x + 6, y + 8, 2.5, stc);
      text(CREW[i], x + 11, y + 10.5, 6.6, P.ink, 600);
      text((4 + s * 9).toFixed(1) + ' mSv', x + 5, y + 24, 6.3, P.dim, 400, 'left', true);
      text(days + 'd', x + 51, y + 24, 6.3, days > 28 ? P.acc : P.dim, 600, 'right', true);
    }
    const n = recordsOf('medical').length + recordsOf('roster').length;
    foot('AS RECORDED · LAST ENTRY ' + stamp(tL) + (n ? ' · ' + n + ' FILES' : '') + ' · AGE OF RECORD');
  });
  L('medical', 'pharmacy', 0.2, false, (w, h) => {
    head('Pharmacy · shelf life');
    const rows = [['AMOXICILLIN 500', 212, 0.62], ['IBUPROFEN 400', 480, 0.71], ['EPINEPHRINE 1MG', 24, 0.22], ['PROMETHAZINE 25', 96, 0.48], ['POTASSIUM IODIDE', 300, 0.81], ['FILGRASTIM', 18, 0.35], ['ONDANSETRON 4', 140, 0.55], ['LIDOCAINE 1%', 60, 0.18]];
    text('ITEM', 8, 34, 6.5, P.dim, 600); text('STOCK', 132, 34, 6.5, P.dim, 600, 'right'); text('SHELF LIFE LEFT', 142, 34, 6.5, P.dim, 600);
    rows.forEach(([n, s, f], i) => {
      const y = 46 + i * 16;
      rect(6, y - 10, 222, 15, i % 2 ? P.bg : P.card);
      text(n, 8, y, 7.5, P.ink, 500); text(String(s), 132, y, 7.5, P.ink, 400, 'right', true);
      bar(142, y - 6, 60, 5, f, f < 0.25 ? P.acc : P.teal);
      text(Math.round(f * 100) + '%', 224, y, 6.5, P.dim, 400, 'right', true);
    });
    card(236, 28, 114, 64, 'RAD-ADJUSTED');
    text('−35 %', 244, 70, 20, P.acc, 300, 'left', true); text('SHELF LIFE VS EARTH', 244, 84, 6.3, P.dim);
    card(236, 98, 114, 76, 'COMPOUNDING · CHEM LAB');
    text('EPINEPHRINE · HELD', 242, 122, 7.3, P.ink, 600); bar(242, 127, 100, 4, 0.4, P.faint);
    text('LIDOCAINE', 242, 146, 7.3, P.ink, 600); bar(242, 151, 100, 4, 0.1, P.faint);
    text('BATCH 44 · QA HOLD', 242, 167, 6.3, P.dim);
    foot('LAST AUDIT DAY ' + (missionDay() - 6));
  });
  // Note: dose history sampled from the instruments on world time (5 min), so the trend shows only what was actually measured this run.
  const doseHist = [];
  function doseTrend() {
    const t = nowT(), last = doseHist[doseHist.length - 1];
    if (!last || t - last.t >= 300 || t < last.t) { if (last && t < last.t) doseHist.length = 0; doseHist.push({ t, v: ST.doseRate('ring') }); if (doseHist.length > 288) doseHist.shift(); }
    return doseHist;
  }
  // Note: SPE level S0–S5 from the particle flux the ship's monitor reports (NOAA-style decades above 10 pfu); null without a monitor source.
  function speLevel() { const f = flux(); if (!f || !Number.isFinite(f.spe)) return null; return Math.max(0, Math.min(5, Math.floor(Math.log10(Math.max(1, f.spe))))); }
  function speCard(x, y, wd) {
    const lv = speLevel();
    for (let s = 0; s <= 5; s++) rect(x + s * 16, y, 13, 28, lv !== null && s <= lv ? (s === 0 ? P.ok : P.acc) : P.grid);
    for (let s = 0; s <= 5; s++) text('S' + s, x + 6 + s * 16, y + 38, 6.3, lv === s ? P.ink : P.dim, 600, 'center');
    badge(lv === null ? 'NO MONITOR DATA' : lv === 0 ? 'S0 · QUIET' : 'S' + lv + ' · PROTON FLUX ELEVATED', x - 2, y + 64, lv === null ? P.faint : lv === 0 ? P.ok : P.acc);
  }
  L('medical', 'dosimetry', 0.5, false, (w, h) => {
    head('Radiation dosimetry');
    const st = ST, vals = [['HALL', st.doseRate('ring')], ['CORE', st.doseRate('core')], ['EXTERIOR', st.doseRate('exterior')]];
    vals.forEach(([n, v], i) => {
      const x = 6 + i * 116;
      card(x, 28, 112, 56, n);
      text(v.toFixed(1), x + 8, 68, 22, i === 1 ? P.ok : P.ink, 300, 'left', true); text('µSv/h', x + 70, 68, 7, P.dim);
    });
    card(6, 90, 226, 104, 'HALL · MEASURED THIS RUN');
    for (let i = 0; i < 5; i++) rect(12, 104 + i * 18, 214, 1, P.grid);
    const hs = doseTrend(), vmax = Math.max(60, ...hs.map((q) => q.v));
    if (hs.length > 1) spark(12, 104, 214, 72, hs.length, (u) => hs[Math.min(hs.length - 1, Math.round(u * (hs.length - 1)))].v / vmax, P.blue);
    text(hs.length ? stamp(hs[0].t).slice(-8, -3) : '—', 12, 188, 6.3, P.dim, 400, 'left', true); text('NOW', 226, 188, 6.3, P.dim, 400, 'right', true);
    card(238, 90, 112, 104, 'SPE MONITOR');
    speCard(246, 108, 100);
  });

  // Note: secondary process displays: live values only where a model source exists (fab jobs, stores, ECLSS stages, tanks, record stores); the rest is the last logged state with its timestamp, never animated.
  const histT = (hBefore) => lastCrewT() - hBefore * 3600;
  const stampM = (t) => stamp(t).replace(/:\d\d$/, '');
  const logFoot = (what, hBefore) => foot(what + ' · ' + stampM(histT(hBefore)));
  function fabJobs() { const F = H.ops && H.ops.fab; if (!OPSF(F, 'jobs')) return null; try { return F.jobs() || []; } catch (e) { return null; } }
  function opProg(id) { const O = H.ops; const o = O && O.op && typeof O.op.get === 'function' ? O.op.get(id) : null; return o && Number.isFinite(o.progress) ? o.progress : 0; }
  function storeItems() { const S = H.ops && H.ops.stores; if (!OPSF(S, 'search')) return null; try { return S.search('') || []; } catch (e) { return null; } }
  function recStore(re) { const R = H.ops && H.ops.recordStores; if (!OPSF(R, 'list')) return null; try { return (R.list() || []).find((s) => re.test(s.id) || re.test(s.label || '')) || null; } catch (e) { return null; } }
  const bool = (s) => { const v = qv(s); return v === null || v === undefined ? null : !!v; };
  const num1 = (s) => { const v = qv(s); return Number.isFinite(v) ? v : null; };
  // Note: gas trend history sampled on world time (1 min) from the cabin reading, so the plot shows only what was measured this run.
  const gasHist = [];
  function gasTrend() {
    const t = nowT(), last = gasHist[gasHist.length - 1];
    if (!last || t - last.t >= 60 || t < last.t) { if (last && t < last.t) gasHist.length = 0; gasHist.push({ t, o2: ST.ppO2kPa('ring'), co2: ST.co2kPa('ring') }); if (gasHist.length > 60) gasHist.shift(); }
    return gasHist;
  }
  function histSpark(x, y, w, h, arr, key, lo, hi, col) {
    if (arr.length < 2) { text('MEASURING · ' + arr.length + ' SAMPLE', x + w / 2, y + h / 2 + 3, 6.5, P.faint, 600, 'center'); return; }
    spark(x, y, w, h, arr.length, (u) => (arr[Math.round(u * (arr.length - 1))][key] - lo) / (hi - lo), col);
  }

  // ---- labs
  function raman(x) {
    const pk = (c0, wd, a) => a / (1 + ((x - c0) / wd) ** 2);
    return 0.08 + 0.00003 * x + pk(824, 9, 0.45) + pk(856, 8, 0.28) + pk(981, 6, 0.95) + pk(1085, 8, 0.25) + pk(1450, 25, 0.12) + pk(2900, 30, 0.3);
  }
  L('labs', 'spectrum', 0.1, true, (w, h) => {
    head('Raman · C3-OC-0412', 'STORED');
    const x0 = 22, x1 = 346, y0 = 30, y1 = 162;
    for (let i = 0; i <= 6; i++) { const X = x0 + (i / 6) * (x1 - x0); rect(X, y0, 1, y1 - y0, P.grid); text(String(200 + i * 500), X, y1 + 10, 6.3, P.dim, 400, 'center', true); }
    c.beginPath();
    for (let i = 0; i <= 320; i++) {
      const u = i / 320, cm = 200 + u * 3000, v = raman(cm) + 0.02 * (hsh(i * 13) - 0.5);
      const X = x0 + u * (x1 - x0), Y = y1 - M.saturate(v) * (y1 - y0);
      if (i) c.lineTo(X, Y); else c.moveTo(X, Y);
    }
    c.strokeStyle = P.teal; c.lineWidth = 1.1; c.stroke();
    const lab = (cm, s) => { const X = x0 + ((cm - 200) / 3000) * (x1 - x0), Y = y1 - M.saturate(raman(cm)) * (y1 - y0) - 6; text(s, X, Y, 6.5, P.ink, 600, 'center'); };
    lab(824, 'OLIVINE 824'); lab(981, 'SO4 981'); lab(2900, 'C–H 2900 ?');
    text('cm⁻¹', x1, y1 + 20, 6.5, P.dim, 400, 'right');
    text('ACQUIRED ' + stampM(histT(30)) + ' · SNR 48 · INSTRUMENT IDLE', x0, 189, 7, P.dim, 500, 'left', true);
  });
  L('labs', 'microscope', 0.1, true, (w, h) => {
    head('Microscope · 400×', 'STORED IMAGE');
    const cx = 100, cy = 110, R0 = 80;
    c.save(); c.beginPath(); c.arc(cx, cy, R0, 0, TAU); c.clip();
    const g = c.createRadialGradient(cx, cy, 10, cx, cy, R0); g.addColorStop(0, '#20343d'); g.addColorStop(1, '#0c171c');
    c.fillStyle = g; c.fillRect(cx - R0, cy - R0, R0 * 2, R0 * 2);
    for (let i = 0; i < 9; i++) {
      const x = cx - R0 + hsh(i * 3) * R0 * 2, y = cy - R0 + hsh(i * 5 + 1) * R0 * 2, a = hsh(i * 7) * Math.PI, L0 = 10 + hsh(i * 11) * 16;
      c.save(); c.translate(x, y); c.rotate(a);
      c.beginPath(); c.ellipse(0, 0, L0, L0 * 0.32, 0, 0, TAU); c.strokeStyle = 'rgba(160,230,220,0.8)'; c.lineWidth = 1.2; c.stroke();
      for (let k = -3; k <= 3; k++) line([k * L0 * 0.22, -L0 * 0.25, k * L0 * 0.22, L0 * 0.25], 'rgba(160,230,220,0.35)', 0.8);
      c.restore();
    }
    c.save(); c.translate(cx + 30, cy - 20); c.rotate(0.4);
    c.beginPath(); for (let k = 0; k <= 6; k++) { const a = (k / 6) * TAU; if (k) c.lineTo(Math.cos(a) * 18, Math.sin(a) * 18); else c.moveTo(18, 0); }
    c.strokeStyle = 'rgba(210,235,255,0.55)'; c.lineWidth = 1; c.stroke(); c.restore();
    c.restore();
    ring(cx, cy, R0, P.rule, 3);
    rect(cx + 20, cy + 62, 40, 2, P.ink); text('50 µm', cx + 40, cy + 58, 6.5, P.ink, 500, 'center');
    const X = 196;
    kv('SAMPLE', 'C3-OC-0412', '', X, 44, 154); kv('DEPTH', '140 m', '', X, 58, 154);
    kv('FOCUS Z', '12.40', 'µm', X, 76, 154); kv('STAGE X', '3.21', 'mm', X, 90, 154); kv('STAGE Y', '7.88', 'mm', X, 104, 154);
    kv('OBJECTS', '9', '', X, 122, 154);
    text('DIATOM-LIKE FRUSTULES', X, 146, 7, P.acc, 700); text('ICE CRYSTAL · HEX', X, 158, 7, P.dim, 600);
    text('CAPTURED ' + stampM(histT(29)), X, 176, 6.8, P.dim, 500, 'left', true);
  });
  L('labs', 'samples', 0.1, false, (w, h) => {
    head('Sample queue', 'HELD');
    const rows = [['C3-OC-0412', 'OCEAN CORE 140 m', 'RAMAN', 'DONE'], ['C3-PL-0077', 'PLUME ICE', 'GC-MS', 'HELD'], ['TH-RG-0019', 'THALIA REGOLITH', 'XRD', 'QUEUED'], ['C3-OC-0413', 'OCEAN CORE 160 m', 'MICRO', 'QUEUED'], ['C3-BR-0102', 'BRINE VENT', 'ICP-MS', 'QUEUED'], ['TH-RG-0020', 'THALIA REGOLITH', 'SEM', 'DONE'], ['C3-PL-0078', 'PLUME ICE', 'DNA SEQ', 'QUEUED']];
    text('ID', 8, 34, 6.5, P.dim, 600); text('ORIGIN', 76, 34, 6.5, P.dim, 600); text('INSTR', 196, 34, 6.5, P.dim, 600); text('STATUS', 244, 34, 6.5, P.dim, 600);
    rows.forEach((r, i) => {
      const y = 48 + i * 20, stt = r[3];
      rect(6, y - 12, 344, 18, i % 2 ? P.bg : P.card);
      text(r[0], 8, y, 7.3, P.ink, 600, 'left', true); text(r[1], 76, y, 7.3, P.ink); text(r[2], 196, y, 7.3, P.dim, 600);
      const col = stt === 'HELD' ? P.acc : stt === 'DONE' ? P.ok : P.faint;
      rect(244, y - 7, 5, 5, col); text(stt, 252, y, 7, col, 700);
    });
    logFoot('NO OPERATOR SIGNED ON · LAST ENTRY', 26);
  });
  L('labs', 'probe', 0.1, false, (w, h) => {
    head('Nereid-2 ocean probe', 'LAST PACKAGE');
    const depth = 3412;
    card(6, 28, 118, 166, 'PROFILE');
    for (let i = 0; i <= 4; i++) { rect(12, 44 + i * 34, 106, 1, P.grid); text(String(i * 1000), 118, 42 + i * 34, 6, P.dim, 400, 'right', true); }
    spark(12, 44, 106, 136, 40, (u) => 0.1 + 0.8 * Math.exp(-u * 4) + 0.05 * Math.sin(u * 20), P.blue);
    const yy = 44 + (depth / 4000) * 136;
    rect(12, yy, 106, 1, P.acc); dot(30, yy, 3, P.acc);
    const X = 132;
    card(X, 28, 218, 110, 'TELEMETRY · ' + stampM(histT(40)));
    kv('DEPTH', '3 412', 'm', X + 8, 50, 202, P.acc);
    kv('TEMP', '-1.80', '°C', X + 8, 64, 202); kv('SALINITY', '34.91', 'PSU', X + 8, 78, 202);
    kv('PRESSURE', (depth * 0.01014).toFixed(1), 'MPa', X + 8, 92, 202); kv('BATTERY', '71.2', '%', X + 8, 106, 202); kv('ACOUSTIC RTT', '4.6', 's', X + 8, 120, 202);
    card(X, 142, 218, 52, 'FLUORESCENCE 470 nm · STORED');
    spark(X + 8, 154, 202, 32, 80, (u) => 0.4 + 0.25 * Math.sin(u * 17) + 0.15 * Math.sin(u * 41), P.teal);
    const Cm = H.ops && H.ops.comms;
    let n = null;
    if (OPSF(Cm, 'packages')) { try { n = Cm.packages().filter((p) => p.t >= 0).length; } catch (e) { n = null; } }
    foot('PROBE DATA ARRIVES WITH COMMS PACKAGES' + (n === null ? '' : ' · THIS RUN ' + n));
  });

  // ---- containment
  L('containment', 'cascade', 0.1, false, (w, h) => {
    head('ΔP cascade', 'SETPOINTS');
    const rooms = [['CORRIDOR', 0], ['SUIT', -15], ['STEP 1', -30], ['STEP 2', -45], ['LAB', -60]];
    rooms.forEach(([n, p], i) => {
      const x = 6 + i * 70;
      card(x, 30, 62, 50, n); if (i === 4) rect(x, 30, 62, 2, P.acc);
      text(p.toFixed(0), x + 44, 66, 16, i === 4 ? P.acc : P.ink, 300, 'right', true); text('Pa', x + 46, 66, 6.5, P.dim);
      if (i < 4) arrow(x + 62, 55, x + 70, 55, P.blue);
    });
    card(6, 88, 170, 106, 'HEPA ΔP · LAST CHECK');
    [['SUPPLY', 180], ['EXHAUST A', 240], ['EXHAUST B', 236], ['BSC-2', 118]].forEach(([n, v], i) => {
      const y = 112 + i * 20;
      text(n, 12, y, 7, P.dim, 500); bar(64, y - 6, 70, 6, v / 400, v > 300 ? P.warn : P.ok); text(String(v), 170, y, 7.3, P.ink, 400, 'right', true);
    });
    card(182, 88, 168, 106, 'DOOR INTERLOCKS');
    for (let i = 0; i < 4; i++) {
      const y = 112 + i * 20;
      rect(190, y - 8, 9, 10, P.ok);
      text('D' + (i + 1) + ' ' + rooms[i][0] + '→' + rooms[i + 1][0], 204, y, 6.8, P.ink, 500);
      text('SEALED', 344, y, 6.8, P.dim, 700, 'right');
    }
    logFoot('SUITE CLOSED · CHECK', 50);
  });
  L('containment', 'glovebox', 0.1, false, (w, h) => {
    head('Glovebox GB-2', 'LAST CHECK');
    for (let i = 0; i < 4; i++) {
      const x = 46 + i * 76;
      ring(x, 62, 22, P.rule, 5); ring(x, 62, 16, P.faint, 1.5);
      badge('PASS', x - 13, 100, P.ok);
      text('PORT ' + (i + 1), x, 116, 7, P.dim, 600, 'center');
    }
    card(6, 124, 112, 62, 'BOX PRESSURE');
    text('-250', 14, 166, 22, P.ink, 300, 'left', true); text('Pa', 78, 166, 7, P.dim);
    card(122, 124, 112, 62, 'O2 (N2 INERT)');
    text('12', 130, 166, 22, P.ink, 300, 'left', true); text('ppm', 170, 166, 7, P.dim);
    card(238, 124, 112, 62, 'GLOVE HOURS');
    [310, 122, 455, 88].forEach((v, i) => { const y = 144 + i * 10.5; text('P' + (i + 1), 244, y, 6.3, P.dim, 600); bar(258, y - 5, 70, 4, v / 500, v > 400 ? P.acc : P.teal); text(String(v), 346, y, 6.3, P.ink, 400, 'right', true); });
    logFoot('BREACH TEST', 52);
  });
  L('containment', 'quarantine', 0.1, false, (w, h) => {
    head('Quarantine', 'DAY ' + missionDay());
    [['Q1', 12, 21, 'PLUME ICE HANDLER'], ['Q2', 4, 14, 'SAMPLE RECEIPT'], ['Q3', 19, 21, 'EVA RETURN']].forEach(([n, d0, tot, why], i) => {
      const x = 6 + i * 116, d = Math.min(tot, d0 + Math.floor(H.ops && H.ops.clock ? H.ops.clock.t / 86400 : tR() / C.SHIP_DAY_S));
      card(x, 28, 112, 80, n);
      text('DAY ' + d, x + 8, 64, 16, d >= tot - 2 ? P.ok : P.ink, 300); text('/ ' + tot, x + 80, 64, 8, P.dim);
      bar(x + 8, 74, 96, 5, d / tot, d >= tot - 2 ? P.ok : P.acc);
      text(why, x + 8, 98, 6.3, P.dim, 600);
    });
    card(6, 114, 170, 80, 'RELEASE CRITERIA');
    ['PCR PANEL ×3 NEGATIVE', 'CULTURE 14 D CLEAR', 'SEROLOGY BASELINE', 'MED OFFICER SIGN-OFF'].forEach((s, i) => {
      const y = 136 + i * 14, ok = i < 3; rect(12, y - 7, 7, 7, ok ? P.ok : P.card); frame(12, y - 7, 7, 7, ok ? P.ok : P.faint); text(s, 24, y, 7, P.ink, 500);
    });
    card(182, 114, 168, 80, 'ASSAYS');
    [['PCR-16S', 'NEG'], ['ATP SWAB', '42 RLU'], ['LAL ENDOTOX', 'NEG'], ['CULTURE', 'PEND']].forEach(([a, b], i) => { const y = 136 + i * 14; text(a, 188, y, 7, P.dim, 500); text(b, 344, y, 7, b === 'PEND' ? P.acc : P.ink, 600, 'right', true); });
  });
  L('containment', 'autoclave', 0.1, false, (w, h) => {
    head('Autoclave AC-1', 'IDLE');
    const T = 45 * 60, x0 = 12, x1 = 226, y0 = 34, y1 = 150;
    const temp = (s) => (s < 600 ? 22 + (99 * s) / 600 : s < 1800 ? 121 : s < 2400 ? 121 - (60 * (s - 1800)) / 600 : 61 - (30 * (s - 2400)) / 300);
    for (let i = 0; i <= 4; i++) rect(x0, y0 + i * 29, x1 - x0, 1, P.grid);
    rect(x0 + (600 / T) * (x1 - x0), y0, (1200 / T) * (x1 - x0), y1 - y0, '#fde9d9');
    spark(x0, y0, x1 - x0, y1 - y0, 90, (u) => Math.max(20, temp(u * T)) / 130, P.acc, 1.4);
    text('HEAT-UP', x0 + 4, y1 + 12, 6.5, P.dim, 600); text('STERILISE 20:00', x0 + 70, y1 + 12, 6.5, P.acc, 600); text('EXHAUST · DRY', x0 + 160, y1 + 12, 6.5, P.dim, 600);
    const X = 234;
    card(X, 28, 116, 58, 'CHAMBER');
    text('DOOR CLOSED', X + 8, 56, 10, P.ink, 500, 'left', true); text('VENTED', X + 8, 76, 9, P.dim, 400, 'left', true);
    card(X, 92, 116, 50, 'LAST CYCLE');
    text('#4410', X + 8, 118, 13, P.ink, 400, 'left', true);
    text(stampM(histT(54)), X + 8, 132, 7, P.dim, 500, 'left', true);
    card(X, 148, 116, 46, 'BIO INDICATOR');
    badge('PASS', X + 8, 180, P.ok);
  });

  // ---- crops
  L('crops', 'grow', 0.2, false, (w, h) => {
    // Note: LED state from the crop-bay lighting model when present, else the published photoperiod.
    const W = H.ops && H.ops.world;
    let lamp = null;
    if (OPSF(W, 'lamp')) { try { const v = W.lamp('crop'); lamp = Number.isFinite(v) ? v : null; } catch (e) { lamp = null; } }
    const on = lamp === null ? hr() >= 6 && hr() < 22 : lamp > 0.05;
    head('Grow schedule', 'LED ' + (on ? 'ON' + (lamp !== null ? ' ' + Math.round(lamp * 100) + '%' : '') : 'OFF') + ' · ' + H.time.clock());
    const x0 = 34, x1 = 348, days = 70, today = (missionDay() % 7) + 30;
    const X = (d) => x0 + (d / days) * (x1 - x0);
    const stages = [['#b8d8a8', 'GERM'], ['#6fb36a', 'VEG'], ['#e6b54a', 'FLOWER'], [P.acc, 'HARVEST']];
    'ABCDEF'.split('').forEach((b, i) => {
      const y = 32 + i * 21, off = hsh(i * 9) * 30;
      text('BAY ' + b, 6, y + 10, 7, P.ink, 700);
      let d = -off;
      for (let k = 0; d < days; k = (k + 1) % 4) { const len = [7, 18, 14, 4][k]; const a = Math.max(0, d), e = Math.min(days, d + len); if (e > a) rect(X(a), y, X(e) - X(a) - 1, 13, stages[k][0]); d += len; }
    });
    rect(X(today), 28, 1.5, 132, P.alert);
    stages.forEach(([cc, n], i) => { rect(34 + i * 62, 168, 8, 8, cc); text(n, 46 + i * 62, 175, 6.8, P.dim, 600); });
    foot('PHOTOPERIOD 16/8 · DLI 17 mol/m²/d · DAY ' + today);
  });
  L('crops', 'nutrient', 0.1, false, (w, h) => {
    head('Nutrient loop · A', 'LAST LOG');
    card(6, 28, 226, 80, 'EC  mS/cm · 24 H BEFORE LOG');
    spark(12, 42, 214, 58, 90, (u) => 0.5 + 0.15 * Math.sin(u * 9) - 0.1 * fr(u * 3), P.blue);
    card(6, 112, 226, 82, 'pH · 24 H BEFORE LOG');
    spark(12, 126, 214, 60, 90, (u) => 0.5 + 0.12 * Math.sin(u * 7) + 0.15 * (fr(u * 2.5) > 0.9 ? -1 : 0), P.teal);
    const X = 238;
    card(X, 28, 112, 104, 'LOGGED');
    kv('EC', '1.81', '', X + 6, 48, 100); kv('pH', '5.92', '', X + 6, 62, 100); kv('DO', '8.1', 'mg/L', X + 6, 76, 100);
    kv('WATER', '21.1', '°C', X + 6, 90, 100); kv('FLOW', '42', 'L/min', X + 6, 104, 100);
    card(X, 136, 112, 58, 'LOGGED AT');
    text(stampM(histT(8)), X + 6, 160, 8, P.ink, 500, 'left', true);
    text('DOSING LOOP LOCAL', X + 6, 176, 6.8, P.dim, 600); text('NOT ON PLANT NETWORK', X + 6, 186, 6.8, P.dim, 600);
  });
  L('crops', 'harvest', 0.1, false, (w, h) => {
    head('Harvest forecast · kg/week', 'FORECAST');
    const crops = [['LETTUCE', 38], ['DWARF WHEAT', 71], ['POTATO', 96], ['SOYBEAN', 44], ['TOMATO', 29], ['STRAWBERRY', 12], ['KALE', 18]];
    crops.forEach(([n, v], i) => {
      const y = 38 + i * 17;
      text(n, 8, y, 7.3, P.ink, 500); bar(84, y - 8, 180, 10, v / 110, i % 2 ? '#6fb36a' : '#8cc47a'); text(String(v), 300, y, 7.5, P.ink, 400, 'right', true);
    });
    // Note: coverage follows the listed harvest (kcal/kg per crop), so the crop bays feed the crew as the research sizing says.
    let kcal = 0;
    crops.forEach(([, v], i) => { kcal += v * [150, 3400, 770, 4460, 180, 320, 490][i]; });
    const cov = kcal / (7 * 30 * 2500);
    card(6, 158, 344, 36, 'KCAL COVERAGE · 30 CREW × 2 500 kcal/d · ' + stampM(histT(30)));
    rect(12, 178, 331, 8, P.grid); rect(12, 178, 331 * Math.min(1, cov), 8, '#6fb36a');
    text('CROP BAYS ' + Math.round(Math.min(1, cov) * 100) + ' %', 16, 192, 6.8, P.ink, 700);
    text(cov >= 1 ? 'SURPLUS +' + Math.round((cov - 1) * 100) + ' % → STORES' : 'FROM STORES ' + Math.round((1 - cov) * 100) + ' %', 340, 192, 6.8, P.dim, 700, 'right');
  });
  L('crops', 'aquaponics', 0.1, false, (w, h) => {
    head('Aquaponics · seed vault', 'LAST LOG');
    card(6, 28, 170, 166, 'TILAPIA LOOP');
    text('214.6 kg', 14, 62, 18, P.ink, 300, 'left', true); text('BIOMASS · ' + stampM(histT(55)), 14, 74, 6.5, P.dim, 600);
    [['NH3', 0.02, 0.05], ['NO2', 0.08, 0.5], ['NO3', 38, 80]].forEach(([n, v, lim], i) => { const y = 96 + i * 16; text(n, 14, y, 7, P.dim, 600); bar(44, y - 6, 90, 6, v / lim, v / lim > 0.8 ? P.warn : P.ok); text(v.toFixed(2), 170, y, 7, P.ink, 400, 'right', true); });
    text('AUTO FEEDER 07:00 · 12:00 · 18:00', 14, 158, 7, P.ink, 500);
    text('WATER LOG ' + stampM(histT(8)), 14, 172, 7, P.dim, 600);
    card(182, 28, 168, 166, 'SEED VAULT');
    kv('TEMP', '-18.0', '°C', 188, 50, 156); kv('RH', '15.2', '%', 188, 64, 156); kv('ACCESSIONS', '4 812', '', 188, 78, 156);
    for (let i = 0; i < 48; i++) rect(190 + (i % 12) * 13, 90 + Math.floor(i / 12) * 13, 11, 11, hsh(i * 3) < 0.12 ? P.acc : '#cfe3c8');
    text('GERMINATION TEST DUE 12 D', 188, 186, 6.8, P.acc, 700);
  });

  // ---- power
  const pvMW = () => (PW() ? PW().pvMW : 12 * H.env.sunVis);
  const loadMW = () => (PW() ? PW().loadMW : 7.4 + 0.3 * drift(60, 45, 12));
  // Note: sector bus loads from the PWR_BUS observations (normalised to the largest); null without the plant model.
  function busLoads() {
    const out = [];
    for (let k = 0; k < 6; k++) { const v = qv(obs('power.bus.s' + (k + 1), 'load')); if (!Number.isFinite(v)) return null; out.push(v); }
    const m = Math.max(1e-6, ...out);
    return out.map((v) => 0.85 * v / m);
  }
  L('power', 'bus', 1, false, (w, h) => {
    head('Power · single line');
    const pv = pvMW(), load = loadMW(), bat = PW() ? PW().batteryMW : load - pv * 0.93, fc = PW() ? PW().fuelCellMW : 0;
    card(6, 28, 96, 70, 'PV ARRAYS'); text(pv.toFixed(pv >= 10 ? 1 : 2), 14, 72, 18, pv > 0.1 ? P.acc : P.dim, 300, 'left', true); text('MW', 80, 72, 7, P.dim);
    card(6, 104, 96, 70, 'BATTERY'); text((bat > 0 ? '−' : '+') + Math.abs(bat).toFixed(2), 14, 148, 18, bat > 0 ? P.blue : P.ok, 300, 'left', true); text('MW', 80, 148, 7, P.dim);
    line([102, 63, 124, 63, 124, 139, 102, 139], P.ink, 1.5);
    rect(124, 60, 4, 84, P.ink);
    ['MAIN A', 'MAIN B'].forEach((n, i) => { const y = 70 + i * 60; line([128, y, 350, y], P.ink, 2); text(n, 350, y - 4, 6.8, P.dim, 700, 'right'); });
    C.SEGMENT_PROGRAMS.forEach((p, i) => {
      const bl = busLoads(), x = 150 + i * 33, y = i % 2 ? 130 : 70, v = bl ? bl[i] : (0.3 + 0.25 * hsh(i * 5)) * (1 + 0.05 * drift(61 + i, 20 + i, 7));
      line([x, y, x, y + 14], P.ink, 1); rect(x - 7, y + 14, 14, 30, P.grid); rect(x - 7, y + 44 - v * 50, 14, v * 50, P.acc);
      text('S' + (i + 1), x, y + 54, 6.3, P.dim, 600, 'center');
    });
    foot('LOAD ' + load.toFixed(2) + ' MW · ' + (inEclipse() ? 'ECLIPSE · BATTERY + FC ' + fc.toFixed(2) + ' MW' : 'SUN · CHARGING'));
  });
  function soc(p) { const a = ((p - ECL0 + 360) % 360) / 360, e = (ECL1 - ECL0) / 360; return a < e ? 0.95 - 0.23 * (a / e) : Math.min(0.95, 0.72 + 0.23 * ((a - e) / 0.35)); }
  L('power', 'battery', 1, false, (w, h) => {
    head('Battery state of charge');
    const x0 = 12, x1 = 236, y0 = 32, y1 = 160;
    for (let i = 0; i <= 4; i++) { rect(x0, y0 + i * 32, x1 - x0, 1, P.grid); text((100 - i * 10) + '%', x1 + 20, y0 + 3 + i * 32, 6.3, P.dim, 400, 'right', true); }
    const ea = ((ECL0 + 180) % 360) / 360, eb = ((ECL1 + 180) % 360) / 360;
    rect(x0 + ea * (x1 - x0), y0, (eb - ea) * (x1 - x0), y1 - y0, '#dde6ee');
    text('ECLIPSE', x0 + ((ea + eb) / 2) * (x1 - x0), y0 + 10, 6.5, P.blue, 700, 'center');
    spark(x0, y0, x1 - x0, y1 - y0, 120, (u) => (soc(u * 360 - 180) - 0.6) / 0.4, P.ok, 1.6);
    const u = ((phase360() + 180) % 360) / 360, s = PW() ? PW().socPct / 100 : soc(phase360());
    dot(x0 + u * (x1 - x0), y0 + (1 - (s - 0.6) / 0.4) * (y1 - y0), 3.5, P.acc);
    text('ORBIT PHASE', x0, y1 + 12, 6.5, P.dim, 600);
    const X = 262;
    card(X, 28, 88, 60, 'SOC'); text(Math.round(s * 100) + '%', X + 8, 70, 22, P.ink, 300, 'left', true);
    card(X, 94, 88, 46, 'DOD / ORBIT'); text('23 %', X + 8, 128, 13, P.ink, 400, 'left', true);
    card(X, 146, 88, 48, inEclipse() ? 'SUN IN' : 'ECLIPSE IN'); text(mmss(inEclipse() ? eclipseLeft() : toEclipse()), X + 8, 182, 13, P.acc, 400, 'left', true);
  });
  L('power', 'thermal', 0.5, false, (w, h) => {
    head('Radiators · thermal loops');
    const ecl = 1 - H.env.sunVis, q = loadMW() * 1000;
    // Note: loop A (power conversion and machinery) from its THM_LOOP observations; '—' when not reporting.
    const la = (f) => { const x = qv(obs('thermal.loop_a', f)); return Number.isFinite(x) ? x : null; };
    const laIn = la('inlet_temperature'), laOut = la('outlet_temperature'), laF = la('flow');
    card(6, 28, 170, 80, 'LOOP A · THM_LOOP');
    kv('INLET', laIn === null ? '—' : laIn.toFixed(1), '°C', 12, 50, 158); kv('OUTLET', laOut === null ? '—' : laOut.toFixed(1), '°C', 12, 64, 158);
    kv('PUMP', PW() && Number.isFinite(PW().pumpRpm) ? PW().pumpRpm.toFixed(0) : '—', 'rpm', 12, 78, 158); kv('FLOW', laF === null ? '—' : laF.toFixed(1), 'L/s', 12, 92, 158);
    // Note: loop B (THM_LOOP observations) replaces the internal-water card when the plant publishes it: the loop the opening incident concerns.
    const lb = (f) => { const x = qv(obs('thermal.loop_b', f)); return Number.isFinite(x) ? x : null; };
    const lbIn = lb('inlet_temperature'), lbOut = lb('outlet_temperature'), lbF = lb('flow'), lbQ = lb('heat_load');
    if (lbIn !== null || lbOut !== null) {
      card(182, 28, 168, 80, 'LOOP B · THM_LOOP');
      kv('INLET', lbIn === null ? '—' : lbIn.toFixed(1), '°C', 188, 50, 156); kv('OUTLET', lbOut === null ? '—' : lbOut.toFixed(1), '°C', 188, 64, 156);
      kv('FLOW', lbF === null ? '—' : lbF.toFixed(2), 'L/s', 188, 78, 156); kv('HEAT', lbQ === null ? '—' : lbQ.toFixed(0), 'kW', 188, 92, 156);
    } else {
    card(182, 28, 168, 80, 'LOOP B · NOT REPORTING');
    kv('INLET', '—', '°C', 188, 50, 156); kv('OUTLET', '—', '°C', 188, 64, 156); kv('FLOW', '—', 'L/s', 188, 78, 156); kv('HEAT', '—', 'kW', 188, 92, 156);
    }
    card(6, 112, 344, 82, 'RADIATOR PANELS · HEAT MAP');
    for (let i = 0; i < 24; i++) for (let j = 0; j < 4; j++) {
      const v = M.saturate(0.65 - ecl * 0.4 + 0.25 * Math.sin(i * 0.5 + j) * 0.5 - (i / 24) * 0.25);
      c.fillStyle = 'rgb(' + Math.round(80 + 175 * v) + ',' + Math.round(120 + 60 * v) + ',' + Math.round(220 - 180 * v) + ')';
      c.fillRect(12 + i * 13.8, 128 + j * 14, 12.8, 13);
    }
  });
  L('power', 'datahall', 0.2, false, (w, h) => {
    head('Data hall');
    for (let r = 0; r < 4; r++) {
      text('ROW ' + 'ABCD'[r], 8, 44 + r * 30, 7, P.dim, 700);
      for (let k = 0; k < 10; k++) {
        const v = M.saturate(0.3 + 0.5 * hsh(r * 17 + k * 3));
        c.fillStyle = 'rgb(' + Math.round(230 * v + 25) + ',' + Math.round(200 - 110 * v) + ',' + Math.round(120 - 80 * v) + ')';
        c.fillRect(48 + k * 20, 30 + r * 30, 18, 24);
      }
    }
    text('RACK HEAT · COMMISSIONING SURVEY', 48, 150, 6.3, P.faint, 600);
    const X = 254, st = recStore(/data_?hall_?a|data hall a/i);
    card(X, 28, 96, 56, 'RECORD STORE');
    if (st && st.capacityMB > 0) { const f = st.usedMB / st.capacityMB; text(st.usedMB.toFixed(0) + ' MB', X + 8, 62, 14, P.ink, 300, 'left', true); bar(X + 8, 68, 80, 4, Math.max(0.01, f), P.blue); text('OF ' + (st.capacityMB >= 1e6 ? (st.capacityMB / 1e6).toFixed(0) + ' TB' : (st.capacityMB / 1e3).toFixed(0) + ' GB'), X + 8, 80, 6.5, P.dim, 600, 'left', true); }
    else text('—', X + 8, 66, 18, P.faint, 300, 'left', true);
    card(X, 90, 96, 56, 'HALL AIR');
    text(ST.tempC('ring').toFixed(1) + '°', X + 8, 128, 18, P.ink, 300, 'left', true);
    card(6, 158, 344, 36, 'ARCHIVE TO HAVEN D');
    text(st ? String(st.status || '').toUpperCase() + ' · ' + st.records + ' RECORDS · WEEKLY RUN SUNDAYS 03:00' : 'NO STORE DATA', 12, 182, 7.5, P.ink, 500, 'left', true);
  });

  // ---- life support
  L('lifesupport', 'gas', 1, false, (w, h) => {
    head('ECLSS · gas balance');
    const st = ST, p = st.pressureKPa('ring'), o2 = st.ppO2kPa('ring'), co2 = st.co2kPa('ring'), n2 = p - o2 - co2;
    card(6, 28, 108, 166, 'CABIN ' + p.toFixed(1) + ' kPa');
    const y0 = 44, hh = 140, sc = hh / p;
    rect(30, y0 + hh - n2 * sc, 40, n2 * sc, '#c9d6df'); rect(30, y0 + hh - (n2 + o2) * sc, 40, o2 * sc, P.blue); rect(30, y0, 40, co2 * sc + 1, P.acc);
    text('N2 ' + n2.toFixed(1), 74, y0 + hh - 40, 6.8, P.dim, 600); text('O2 ' + o2.toFixed(1), 74, y0 + 30, 6.8, P.blue, 700); text('CO2 ' + co2.toFixed(2), 74, y0 + 8, 6.8, P.acc, 700);
    const hist = gasTrend();
    card(120, 28, 230, 70, 'TRENDS · THIS RUN · 1 MIN');
    text('ppO2', 126, 50, 6.3, P.blue, 700); text('ppCO2', 126, 76, 6.3, P.acc, 700);
    histSpark(156, 40, 188, 22, hist, 'o2', 19, 23, P.blue);
    histSpark(156, 66, 188, 22, hist, 'co2', 0, 1, P.acc);
    // Note: stage switches and processing state of ECLSS-A (ATM_CTL); '—' when the unit or its sensor is not reporting.
    const U = 'lss.eclss_a', proc = bool(obs(U, 'processing'));
    const stg = [['N2 MAKEUP', bool(obs(U, 'n2_makeup'))], ['O2 MAKEUP', bool(obs(U, 'o2_makeup'))], ['CO2 REMOVAL', bool(obs(U, 'co2_removal'))], ['HUMIDITY', bool(obs(U, 'humidity_control'))]];
    card(120, 102, 230, 92, 'ECLSS-A STAGES');
    stg.forEach(([n, v], i) => {
      const y = 124 + i * 15, col = v === null ? P.faint : v ? P.ok : P.acc;
      rect(126, y - 7, 7, 7, col); text(n, 138, y, 7.3, P.ink, 600); text(v === null ? '—' : v ? 'ENABLED' : 'DISABLED', 250, y, 7, col, 700, 'right');
    });
    const fan = num1(obs(U, 'fan_speed'));
    kv('FAN', fan === null ? '—' : fan.toFixed(0), '%', 262, 124, 84);
    badge(proc === null ? 'NO DATA' : proc ? 'PROCESSING' : 'NOT PROCESSING', 262, 182, proc === null ? P.faint : proc ? P.ok : P.alert);
  });
  L('lifesupport', 'water', 0.5, false, (w, h) => {
    head('Water recovery');
    // Note: water processor state from its WTR_VLV endpoint (enabled setting, processed flow).
    const en = bool(obs('water.treatment', 'enabled')), flow = num1(obs('water.treatment', 'flow'));
    const alive = H.ops && H.ops.equip && typeof H.ops.equip.alive === 'function' ? H.ops.equip.alive('water.treatment') : null;
    card(6, 28, 130, 70, 'WATER PROCESSOR');
    const stt = alive === false ? 'NO SUPPLY' : en === false ? 'DISABLED' : en === null ? '—' : 'ENABLED';
    text(stt, 14, 66, 14, stt === 'ENABLED' ? P.ok : stt === '—' ? P.faint : P.alert, 400, 'left', true);
    text('FLOW ' + (flow === null ? '—' : flow.toFixed(3)), 14, 86, 7.5, P.dim, 600, 'left', true);
    const tanks = [['POTABLE', 'water.potable', P.blue], ['GREY', 'water.grey', '#a58a5a'], ['CONDENSATE', 'water.condensate', P.teal], ['RESERVE', 'water.reserve', P.faint]];
    tanks.forEach(([n, id, cc], i) => {
      const x = 150 + i * 50, v = num1(obs(id, 'fill')), vv = v === null ? 0 : M.saturate(v / 100);
      rect(x, 32, 34, 110, P.grid); rect(x, 32 + 110 * (1 - vv), 34, 110 * vv, cc); frame(x, 32, 34, 110, P.rule);
      text(v === null ? '—' : Math.round(v) + '%', x + 17, 154, 7.5, P.ink, 600, 'center', true); text(n, x + 17, 166, 5.8, P.dim, 700, 'center');
    });
    card(6, 104, 130, 82, 'QUALITY · LAST SAMPLE');
    kv('COND', '1.21', 'µS', 12, 124, 118); kv('TOC', '182', 'ppb', 12, 138, 118); kv('IODINE', '1.92', 'mg/L', 12, 152, 118);
    text(stampM(histT(20)), 12, 174, 7, P.dim, 600, 'left', true);
    foot('TANK LEVELS LIVE · QUALITY FROM LAB SAMPLES');
  });
  L('lifesupport', 'filters', 0.2, false, (w, h) => {
    head('Filter hours');
    // Note: hours logged at the last swap audit plus world time elapsed since (the units run continuously).
    const f = [['HEPA Q-A1', 1840, 4000], ['HEPA Q-B2', 3720, 4000], ['CHARCOAL C-1', 2210, 3000], ['PRE-FILTER P-4', 610, 1000], ['CATALYTIC OX', 5100, 8760], ['BACTERIA FILTER', 800, 2000], ['GARDEN INTAKE G-2', 1450, 2000]];
    const since = (nowT() - histT(6 * 24)) / 3600;
    f.forEach(([n, u, lim], i) => {
      const y = 40 + i * 19, uu = u + since, fr0 = uu / lim;
      rect(6, y - 12, 344, 17, i % 2 ? P.bg : P.card);
      text(n, 10, y, 7.5, P.ink, 500); bar(130, y - 6, 140, 6, fr0, fr0 > 0.9 ? P.acc : P.teal);
      text(Math.round(uu) + ' / ' + lim + ' h', 346, y, 7, P.ink, 400, 'right', true);
    });
    logFoot('SWAP AUDIT', 6 * 24);
  });
  L('lifesupport', 'humidity', 0.5, false, (w, h) => {
    head('Humidity · trace gases');
    const rh = ST.rhPct('ring');
    card(6, 28, 110, 70, 'CABIN RH'); text(rh.toFixed(1) + '%', 14, 74, 22, P.ink, 300, 'left', true);
    const cd = num1(obs('water.condensate', 'fill'));
    card(122, 28, 110, 70, 'CONDENSATE TANK'); text(cd === null ? '—' : cd.toFixed(1), 130, 74, 22, P.ink, 300, 'left', true); text('%', 188, 74, 7, P.dim);
    const U = 'lss.eclss_a', proc = bool(obs(U, 'processing')), fan = num1(obs(U, 'fan_speed'));
    card(238, 28, 112, 70, 'FAN ARRAY' + (fan === null ? '' : ' · ' + fan.toFixed(0) + '%'));
    const run = proc === true && (fan === null || fan > 0);
    for (let i = 0; i < 8; i++) { const x = 256 + (i % 4) * 24, y = 58 + Math.floor(i / 4) * 22; ring(x, y, 8, run ? P.ok : P.faint, 2); c.save(); c.translate(x, y); c.rotate(run ? tR() * 3 + i : i); line([-6, 0, 6, 0], run ? P.ok : P.faint, 1.5); c.restore(); }
    card(6, 104, 344, 90, 'TRACE CONTAMINANTS · LAST GC-MS ' + stampM(histT(14)) + ' · SMAC 180 D');
    [['NH3', 0.8, 3], ['CO', 1.1, 15], ['HCHO', 0.012, 0.04], ['C2H5OH', 12, 1000], ['H2', 30, 340]].forEach(([n, v, lim], i) => {
      const y = 126 + i * 13;
      text(n, 12, y, 7, P.dim, 700); bar(70, y - 6, 200, 6, v / lim, v / lim > 0.5 ? P.warn : P.ok); text(v.toFixed(2) + ' ppm', 344, y, 7, P.ink, 400, 'right', true);
    });
  });

  // ---- fabrication
  L('fab', 'queue', 0.5, false, (w, h) => {
    const jobs = fabJobs();
    head('Fabrication queue', jobs ? jobs.filter((j) => j.state === 'running' || j.state === 'accepted' || j.state === 'queued').length + ' ACTIVE' : 'NO DATA');
    const fs = num1(obs('fab.printer_a', 'feedstock'));
    if (!jobs) { text('FABRICATOR NOT REPORTING', 178, 110, 9, P.faint, 600, 'center'); return; }
    const list = jobs.slice().sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 5);
    if (!list.length) { text('NO JOBS · FABRICATOR IDLE', 178, 100, 10, P.faint, 600, 'center'); text('Orders are placed with FAB_CTL.fabricate at the robotics terminal.', 178, 116, 7, P.dim, 400, 'center'); }
    list.forEach((j, i) => {
      const y = 42 + i * 30, run = j.state === 'running' || j.state === 'accepted', p = run ? opProg(j.id) : j.state === 'done' ? 1 : 0;
      card(6, y - 12, 344, 26);
      text(String(j.title || j.job).toUpperCase().slice(0, 40), 12, y, 7.5, P.ink, 600); text(j.id + ' · ' + j.done + ' / ' + j.qty + ' UNITS' + (j.failedQA ? ' · QA FAIL ' + j.failedQA : ''), 12, y + 9, 6.3, P.dim, 500, 'left', true);
      const col = j.state === 'failed' || j.state === 'rejected' ? P.alert : j.state === 'done' ? P.ok : P.acc;
      if (run) { bar(206, y - 4, 90, 6, p, P.acc); text(Math.round(p * 100) + ' %', 344, y + 2, 7.5, P.ink, 400, 'right', true); } else text(String(j.state).toUpperCase(), 344, y + 2, 7, col, 700, 'right');
    });
    foot('FAB.PRINTER_A · FEEDSTOCK ' + (fs === null ? '—' : fs.toFixed(1) + ' kg'));
  });
  L('fab', 'toolpath', 0.5, true, (w, h) => {
    const jobs = fabJobs() || [], j = jobs.find((q) => q.state === 'running' || q.state === 'accepted');
    const prog = j ? opProg(j.id) : 1;
    head('Toolpath', j ? 'RUNNING' : 'LAST BUILD');
    const cx = 100, cy = 110, s = 70;
    c.strokeStyle = P.faint; c.lineWidth = 1;
    c.beginPath(); c.moveTo(cx - s, cy - s * 0.6); c.lineTo(cx + s, cy - s * 0.6); c.lineTo(cx + s, cy + s * 0.6); c.lineTo(cx - s, cy + s * 0.6); c.closePath(); c.stroke();
    ring(cx - s * 0.45, cy, 14, P.faint, 1); ring(cx + s * 0.45, cy, 14, P.faint, 1); ring(cx, cy, 22, P.faint, 1);
    c.save(); c.beginPath(); c.rect(cx - s, cy - s * 0.6, s * 2, s * 1.2); c.clip();
    const n = 40, m = Math.floor(prog * n);
    for (let i = 0; i < m; i++) { const x = cx - s + (i / n) * s * 2; line([x, cy - s * 0.6, x + s * 0.3, cy + s * 0.6], j && i === m - 1 ? P.acc : 'rgba(95,200,255,0.55)', j && i === m - 1 ? 1.6 : 0.8); }
    c.restore();
    const X = 200;
    if (j) {
      kv('JOB', j.id, '', X, 44, 150); kv('UNIT', (j.done + 1) + ' / ' + j.qty, '', X, 58, 150); kv('PROGRESS', Math.round(prog * 100) + '', '%', X, 76, 150);
      bar(X, 124, 150, 5, prog, P.acc);
      text(String(j.title || j.job).toUpperCase().slice(0, 30), X, 146, 7, P.ink, 600);
    } else {
      kv('LAYERS', '480 / 480', '', X, 44, 150); kv('HEIGHT', '14.40', 'mm', X, 58, 150); kv('RESULT', 'QA PASS', '', X, 76, 150);
      bar(X, 124, 150, 5, 1, P.faint);
      text('VALVE BODY V-212 · ' + stampM(histT(70)), X, 146, 7, P.dim, 600);
      text('FABRICATOR IDLE', X, 162, 7, P.faint, 700);
    }
  });
  L('fab', 'spares', 0.2, false, (w, h) => {
    const items = storeItems();
    head('Spares inventory', items ? 'STORES · LIVE' : 'NO DATA');
    if (!items) { text('STORES INVENTORY NOT REPORTING', 178, 110, 9, P.faint, 600, 'center'); return; }
    // Note: lowest stock first among stocked spare parts (not feedstock or consumables).
    const rows = items.filter((it) => Number.isFinite(it.qty) && !/feed|consumable|kit/i.test(it.category || '')).sort((a, b) => a.qty - b.qty || String(a.name).localeCompare(String(b.name))).slice(0, 7);
    text('PART', 8, 34, 6.5, P.dim, 600); text('STOCK', 196, 34, 6.5, P.dim, 600, 'right'); text('LOCATION', 206, 34, 6.5, P.dim, 600);
    rows.forEach((it, i) => {
      const y = 48 + i * 20, res = it.reservation && it.reservation.length;
      rect(6, y - 12, 344, 18, i % 2 ? P.bg : P.card);
      text(String(it.name).toUpperCase().slice(0, 34), 8, y, 7, P.ink, 500); text(String(it.qty), 196, y, 8, it.qty < 2 ? P.acc : P.ink, 500, 'right', true);
      text(String(it.location && (it.location.where || it.location.store) || it.location || '').toUpperCase().slice(0, 22), 206, y, 6.5, P.dim, 600);
      if (res) badge('RESERVED', 300, y + 1, P.acc);
    });
  });
  L('fab', 'laminate', 0.1, false, (w, h) => {
    head('Laminating line · glass cells', 'LINE IDLE');
    card(6, 28, 110, 70, 'LAST RUN'); text('6.1', 14, 74, 22, P.ink, 300, 'left', true); text('cells/day', 60, 74, 7, P.dim);
    card(122, 28, 110, 70, 'YIELD'); text('97.1%', 130, 74, 22, P.ok, 300, 'left', true);
    card(238, 28, 112, 70, 'AUTOCLAVE'); text('VENTED', 246, 70, 13, P.dim, 400, 'left', true);
    card(6, 104, 344, 90, 'INSPECTION · CELL 2.0 × 2.2 m · PANE 047 · ' + stampM(histT(96)));
    for (let i = 0; i < 24; i++) for (let j = 0; j < 5; j++) { const bad = hsh(i * 7 + j * 131) < 0.04; rect(12 + i * 13.8, 118 + j * 14, 12.5, 12.5, bad ? P.acc : '#c8d4de'); }
  });

  // ---- haven (home core shelter)
  L('haven', 'dose', 1, false, (w, h) => {
    head('Haven · dose rate');
    const st = ST, core = st.doseRate('core');
    card(6, 28, 150, 110, 'SHELTER CORE');
    text(core.toFixed(1), 14, 96, 38, P.ok, 300, 'left', true); text('µSv/h', 100, 96, 8, P.dim);
    [['HALL', st.doseRate('ring')], ['EXTERIOR', st.doseRate('exterior')], ['CORE', core]].forEach(([n, v], i) => { const y = 50 + i * 30; text(n, 166, y, 7, P.dim, 700); bar(166, y + 5, 150, 7, v / 60, i === 2 ? P.ok : P.acc); text(v.toFixed(1), 348, y + 12, 7.5, P.ink, 400, 'right', true); });
    card(6, 144, 344, 50, 'SPE MONITOR');
    const lv = speLevel();
    for (let s = 0; s <= 5; s++) rect(14 + s * 26, 164, 22, 18, lv !== null && s <= lv ? (s === 0 ? P.ok : P.acc) : P.grid);
    badge(lv === null ? 'NO MONITOR DATA' : 'LEVEL S' + lv, 190, 178, lv === null ? P.faint : lv === 0 ? P.ok : P.acc);
  });
  L('haven', 'checklist', 0.2, false, (w, h) => {
    head('Shelter readiness');
    // Note: the board shows the last recorded inspection; check-ins come only from people.
    const tI = lastCrewT() - 5 * 86400 - 4 * 3600;
    const items = ['CREW CHECK-IN BOARD', 'WATER RESERVE SEALED', 'FOOD RESERVE ROTATED', 'SCRUBBER SELF-TEST', 'COMMS TEST TO OPS', 'DOSIMETERS CHARGED', 'HATCH SEALS INSPECTED'];
    items.forEach((s, i) => { const y = 40 + i * 17, ok = i !== 4; rect(10, y - 8, 8, 8, ok ? P.ok : P.card); frame(10, y - 8, 8, 8, ok ? P.ok : P.faint); text(s, 24, y, 7.5, P.ink, 500); });
    text('INSPECTED ' + stamp(tI), 24, 164, 6.8, P.dim, 600, 'left', true);
    const X = 214;
    card(X, 28, 136, 44, 'CHECK-IN'); text('0/30', X + 8, 62, 18, P.acc, 300, 'left', true);
    card(X, 76, 136, 58, 'RESERVES · RECORDED'); kv('WATER', '2.9', 't', X + 6, 98, 124); kv('FOOD', '1.6', 't', X + 6, 112, 124); kv('O2', '0.8', 't', X + 6, 126, 124);
    card(X, 138, 136, 56, 'LAST DRILL'); text(stamp(lastCrewT() - 11 * 86400).slice(0, 4), X + 8, 168, 13, P.ink, 400, 'left', true); text('4 MIN 12 S TO SEAL', X + 8, 184, 6.8, P.dim, 600);
  });
  L('haven', 'messages', 0.1, false, (w, h) => {
    head('Family board');
    const note = (x, y, ww, hh, col, lines) => { rect(x + 2, y + 2, ww, hh, 'rgba(0,0,0,0.08)'); rect(x, y, ww, hh, col); lines.forEach((s, i) => text(s, x + 6, y + 13 + i * 11, i ? 7 : 7.5, P.ink, i ? 400 : 700)); };
    note(8, 28, 110, 58, '#fff4c9', ['HAPPY BIRTHDAY INES!', 'Cake in the mess', 'at 19:00 · bring', 'a song idea']);
    note(124, 30, 106, 60, '#e2f1e4', ['CLASS TODAY', '10:00 orbital mech.', '14:00 hydroponics', '16:00 piano (mess)']);
    note(236, 28, 112, 56, '#e6eef8', ['MOVIE NIGHT', 'Garden amphitheatre', 'Friday 20:30', 'blankets provided']);
    note(8, 94, 110, 50, '#fde3d3', ['LOST: BLUE MITTEN', 'Probably spoke C', 'cab · ask Luca']);
    rect(126, 98, 104, 92, '#ffffff'); frame(126, 98, 104, 92, P.rule);
    dot(170, 140, 22, '#6fa9d6'); ring(170, 140, 34, '#ff7a1a', 3); line([140, 175, 210, 175], '#6fb36a', 4);
    for (let i = 0; i < 5; i++) dot(140 + i * 16, 108 + (i % 2) * 6, 1.6, '#e0b020');
    text('by Mira, 7', 222, 186, 6.5, P.dim, 500, 'right');
    note(236, 90, 112, 54, '#f1e6f5', ['GARDEN SWAP', 'Tomato seedlings for', 'strawberry runners', 'allotment 14']);
    const nx = windows(4).find((wv) => wv.close > nowT() && wv.feasible !== false);
    text('NEXT CONTACT ' + (nx ? stamp(nx.open).slice(-8, -3) : '—'), 238, 160, 6.5, P.dim, 600);
    text(H.time.clock(), 238, 176, 13, P.ink, 300, 'left', true);
  });
  L('haven', 'daynight', 0.2, false, (w, h) => {
    head('Ship day', 'DAY ' + missionDay());
    const cx = 86, cy = 116, R0 = 60, a = (hr() / 24) * TAU - Math.PI / 2;
    ring(cx, cy, R0, P.grid, 10);
    ring(cx, cy, R0, '#ffd9b8', 10, (6 / 24) * TAU - Math.PI / 2, (21 / 24) * TAU - Math.PI / 2);
    dot(cx + Math.cos(a) * R0, cy + Math.sin(a) * R0, 6, P.acc);
    text(H.time.clock(), cx, cy + 6, 20, P.ink, 300, 'center', true);
    text(H.env.shipLight > 0.5 ? 'DAY LIGHTING' : 'NIGHT LIGHTING', cx, cy + 20, 6.5, P.dim, 700, 'center');
    const X = 172;
    card(X, 28, 178, 56, inEclipse() ? 'ECLIPSE · SUN IN' : 'NEXT ECLIPSE');
    text(mmss(inEclipse() ? eclipseLeft() : toEclipse()), X + 8, 70, 20, P.blue, 300, 'left', true);
    card(X, 90, 178, 104, 'TODAY');
    [['06:00', 'LIGHTS RISE'], ['07:30', 'FULL DAY'], ['12:30', 'MESS · LUNCH'], ['19:30', 'EVENING DIM'], ['21:00', 'NIGHT']].forEach(([t0, s], i) => {
      const y = 110 + i * 16, past = hr() >= parseInt(t0, 10) + parseInt(t0.slice(3), 10) / 60;
      text(t0, X + 8, y, 7.5, past ? P.faint : P.acc, 600, 'left', true); text(s, X + 48, y, 7.5, past ? P.faint : P.ink, 500);
    });
  });

  // ---- lobby
  L('lobby', 'departures', 1, false, (w, h) => {
    head('Spoke lifts · departures');
    const cabs = H.elevators && H.elevators.cabs;
    text('LIFT', 8, 36, 6.5, P.dim, 700); text('STATUS', 50, 36, 6.5, P.dim, 700); text('POSITION', 170, 36, 6.5, P.dim, 700); text('ETA', 348, 36, 6.5, P.dim, 700, 'right');
    for (let k = 0; k < 6; k++) {
      const y = 52 + k * 20, cb = cabs && cabs[k], s = cb ? cabState(cb) : { txt: 'OFFLINE', eta: 0, riding: false };
      rect(6, y - 12, 344, 18, k % 2 ? P.bg : P.card);
      rect(8, y - 10, 14, 14, P.acc); text(C.SPOKE_LABELS[k], 15, y + 1, 9, '#ffffff', 700, 'center');
      text(s.txt, 50, y, 7.5, s.riding ? P.acc : P.ink, 600);
      bar(170, y - 5, 120, 4, cb ? cabFrac(cb) : 1, P.blue);
      text('HUB', 170, y + 6, 5.5, P.faint, 600); text('DECK', 290, y + 6, 5.5, P.faint, 600, 'right');
      text(s.riding ? mmss(s.eta) : '—', 348, y + 1, 8, P.ink, 400, 'right', true);
    }
    const cl = H.clift && H.clift.cab;
    const E = H.elevators, tS = E && E.profile ? E.profile.T : 88, tC = E && E.centralProfile ? E.centralProfile.T : 140;
    foot('SPOKE RIDE ' + Math.round(tS) + ' S · CENTRAL LIFT ' + (cl ? (cl.state === 'riding' ? 'CROSSING' : 'DOCKED') : '—') + ' · ' + Math.round(tC) + ' S · HUB 0.2 G');
  });
  L('lobby', 'directory', 0.05, false, (w, h) => {
    head('Ring directory');
    const cx = 80, cy = 112, R0 = 64;
    for (let k = 0; k < 6; k++) {
      c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R0, -(k + 1) * 60 * DEG, -k * 60 * DEG); c.closePath();
      c.fillStyle = k % 2 ? '#e4e9ed' : '#d6dde3'; c.fill();
      const am = (k * 60 + 30) * DEG;
      text(String(k + 1), cx + Math.cos(am) * R0 * 0.62, cy - Math.sin(am) * R0 * 0.62 + 4, 11, P.ink, 300, 'center');
    }
    dot(cx, cy, 18, P.bg); ring(cx, cy, 18, P.rule, 1);
    for (let k = 0; k < 6; k++) { const th = C.SPOKE_THETA[k]; dot(cx + Math.cos(th) * R0, cy - Math.sin(th) * R0, 6, P.acc); text(C.SPOKE_LABELS[k], cx + Math.cos(th) * R0, cy - Math.sin(th) * R0 + 3, 7, '#fff', 700, 'center'); }
    // Note: general six-sector program list as in the original directory, plus one Operations row.
    C.SEGMENT_PROGRAMS.forEach((p, i) => { const y = 34 + i * 21; text(String(i + 1), 164, y + 4, 12, P.acc, 300, 'left', true); text(p.toUpperCase(), 182, y, 7.3, P.ink, 600); text('SPOKE ' + C.SPOKE_LABELS[i] + ' → ' + C.SPOKE_LABELS[(i + 1) % 6], 182, y + 9, 6.1, P.dim, 500); });
    text('OPS', 164, 34 + 6 * 21 + 3, 8, P.acc, 700, 'left', true); text('OPERATIONS CENTRE', 182, 34 + 6 * 21, 7.3, P.ink, 600); text('SECTOR 1 · SPOKE A · RING DECK', 182, 34 + 6 * 21 + 9, 6.1, P.dim, 500);
    foot('HOME CORE BELOW SECTOR 1 · PORTAL LIFTS');
  });
  L('lobby', 'status', 0.5, false, (w, h) => {
    head('Station status');
    const st = ST;
    [['RING DECK', 'ring'], ['HUB GARDEN', 'garden'], ['HOME CORE', 'core']].forEach(([n, wz], i) => {
      const x = 6 + i * 116;
      card(x, 28, 112, 124, n);
      kv('PRESS', st.pressureKPa(wz).toFixed(1), 'kPa', x + 5, 50, 102); kv('O2', st.o2Pct(wz).toFixed(1), '%', x + 5, 66, 102);
      kv('CO2', st.co2kPa(wz).toFixed(2), 'kPa', x + 5, 82, 102); kv('RH', st.rhPct(wz).toFixed(0), '%', x + 5, 98, 102);
      kv('DOSE', st.doseRate(wz).toFixed(1), 'µSv', x + 5, 114, 102);
      const q = st.quality(wz), pk = st.pressureKPa(wz), o2 = st.o2Pct(wz), nom = pk > 70 && pk < 105 && o2 > 19 && o2 < 25.5;
      badge(q === 'none' ? 'NO DATA' : q === 'stale' ? 'STALE' : nom ? 'NOMINAL' : 'OFF-NOMINAL', x + 5, 140, q === 'none' || q === 'stale' ? P.faint : nom ? P.ok : P.acc);
    });
    card(6, 158, 344, 36, 'GRAVITY');
    text('DECK ' + deckG().toFixed(2) + ' G  ·  HUB 0.20 G  ·  SPIN ' + (60 / C.SPIN_PERIOD).toFixed(2) + ' RPM', 12, 184, 8, P.ink, 500, 'left', true);
  });
  L('lobby', 'notices', 0.2, false, (w, h) => {
    head('Commons notices');
    const menus = [['LENTIL DAL', 'FLATBREAD', 'MANGO LASSI'], ['TOMATO RISOTTO', 'HERB SALAD', 'STRAWBERRIES'], ['TILAPIA TACOS', 'SLAW', 'LIME BAR'], ['POTATO GNOCCHI', 'KALE PESTO', 'OAT COOKIE']];
    const mn = menus[missionDay() % menus.length];
    card(6, 28, 170, 86, 'MESS · TODAY');
    mn.forEach((s, i) => text(s, 12, 52 + i * 16, 8, P.ink, 500));
    card(182, 28, 168, 86, 'LAUNDRY');
    // Note: machines report their own state; nobody has started a cycle since the crew left.
    for (let i = 0; i < 4; i++) { const y = 50 + i * 15; text('M' + (i + 1), 188, y, 7, P.dim, 700); bar(206, y - 5, 90, 5, 0, P.acc); text('FREE', 344, y, 7, P.ok, 600, 'right', true); }
    card(6, 120, 170, 74, 'COMM BOOTHS · EARTH LINK');
    text('DELAY 41 MIN ONE-WAY', 12, 142, 7, P.acc, 700);
    [['BOOTH 1', 'FREE'], ['BOOTH 2', 'FREE'], ['QUEUE', '0']].forEach(([a, b], i) => { text(a, 12, 158 + i * 12, 7, P.dim, 600); text(b, 170, 158 + i * 12, 7, P.ink, 600, 'right'); });
    card(182, 120, 168, 74, 'LIBRARY');
    ['ORBITAL MECHANICS · DUE D+2', 'SEED SAVING HANDBOOK', 'PIANO: SATIE, GYMNOPÉDIES'].forEach((s, i) => text(s, 188, 142 + i * 14, 6.8, P.ink, 500));
  });

  // ---- elevator cab
  L('cab', 'ride', 2, false, (w, h) => {
    const cb = cabNow();
    head('Spoke ' + (cb ? cb.L || C.SPOKE_LABELS[cabs0(cb)] : '–') + ' lift');
    const x = 40, y0 = 34, y1 = 184, f = cb ? cabFrac(cb) : 1, s = cb ? cabState(cb) : { txt: '—', eta: 0, riding: false };
    rect(x - 2, y0, 4, y1 - y0, P.grid);
    text('HUB', x + 10, y0 + 6, 7, P.dim, 700); text('DECK', x + 10, y1, 7, P.dim, 700);
    const yy = y0 + f * (y1 - y0);
    rect(x - 10, yy - 6, 20, 12, P.acc);
    rect(x - 10, y0 + 22, 20, 1, P.faint); rect(x - 10, y1 - 22, 20, 1, P.faint);
    const X = 96;
    card(X, 28, 124, 60, s.riding ? 'ARRIVAL IN' : 'STATUS');
    text(s.riding ? mmss(s.eta) : s.txt, X + 8, 66, s.riding ? 22 : 11, P.ink, 300, 'left', true);
    const rho = cb ? cb.rhoF : C.R_FLOOR, g = deckG() * (rho / C.R_FLOOR);
    card(226, 28, 124, 60, 'GRAVITY');
    text(g.toFixed(2) + ' g', 234, 66, 20, P.ink, 300, 'left', true);
    card(X, 94, 124, 60, 'SPEED');
    text(Math.abs(cb ? cb.v || 0 : 0).toFixed(1) + ' m/s', X + 8, 132, 16, P.ink, 300, 'left', true);
    const phi = cb ? (cb.phi || 0) / DEG : 0;
    card(226, 94, 124, 60, 'CAB TILT');
    c.save(); c.translate(262, 130); c.rotate(-phi * DEG); rect(-14, -2, 28, 4, P.ink); c.restore();
    text(phi.toFixed(1) + '°', 344, 136, 12, P.ink, 400, 'right', true);
    const lev = cb && s.riding && (rho > C.R_FLOOR - 20 || rho < C.GARDEN_RHO0 + 20);
    card(X, 160, 254, 34);
    if (lev) text('HULL THROAT — CAB LEVELLING', X + 8, 181, 8, P.acc, 700);
    else if (s.riding) { arrow(X + 12, 178, X + 40, 178, P.blue); text('CORIOLIS SPINWARD · HOLD RAIL', X + 48, 181, 7.5, P.ink, 600); }
    else text('DOORS ' + (cb && cb.door > 0.5 ? 'OPEN' : 'CLOSED'), X + 8, 181, 8, P.ink, 600);
  });
  const cabs0 = (cb) => Math.max(0, (H.elevators.cabs || []).indexOf(cb));
  L('cab', 'gravity', 1, false, (w, h) => {
    head('Apparent gravity');
    const cb = cabNow(), rho = cb ? cb.rhoF : C.R_FLOOR, gd = deckG(), g = gd * (rho / C.R_FLOOR), gh = gd * (C.GARDEN_RHO0 / C.R_FLOOR);
    const cx = 100, cy = 140, R0 = 80;
    ring(cx, cy, R0, P.grid, 12, Math.PI, TAU);
    const fg = M.saturate((g - gh) / (gd - gh));
    ring(cx, cy, R0, P.acc, 12, Math.PI, Math.PI + fg * Math.PI);
    text(g.toFixed(2), cx, cy - 12, 26, P.ink, 300, 'center', true); text('g', cx + 38, cy - 12, 10, P.dim);
    text(gh.toFixed(2) + ' HUB', cx - R0, cy + 16, 7, P.dim, 600, 'center'); text(gd.toFixed(2) + ' DECK', cx + R0, cy + 16, 7, P.dim, 600, 'center');
    const X = 200;
    card(X, 28, 150, 80, 'RADIUS');
    text(Math.round(rho) + ' m', X + 8, 66, 18, P.ink, 300, 'left', true); text('FROM SPIN AXIS', X + 8, 80, 6.5, P.dim, 600);
    card(X, 114, 150, 80, 'SPIN');
    text((60 / C.SPIN_PERIOD).toFixed(2) + ' rpm', X + 8, 150, 14, P.ink, 300, 'left', true); text('Ω²r GRADIENT ' + ((gd / C.R_FLOOR) * 1000).toFixed(2) + ' mg/m', X + 8, 168, 6.5, P.dim, 600);
  });
  L('cab', 'central', 1, false, (w, h) => {
    head('Central lift · crossing');
    const cl = H.clift && H.clift.cab, sd = H.clift ? H.clift.S_DOCK : 300, s = cl ? cl.s : -sd, u = M.saturate((s + sd) / (2 * sd));
    const x0 = 20, x1 = 336, y = 90;
    c.beginPath(); c.arc((x0 + x1) / 2, y + 150, 190, Math.PI * 1.25, Math.PI * 1.75); c.strokeStyle = P.grid; c.lineWidth = 8; c.stroke();
    line([x0 + 18, y + 16, x1 - 18, y + 16], P.blue, 2);
    dot(x0 + 18 + u * (x1 - x0 - 36), y + 16, 6, P.acc);
    text('STATION A', x0, y + 36, 7, P.dim, 700); text('STATION B', x1, y + 36, 7, P.dim, 700, 'right'); text('NODE 0.01 g', (x0 + x1) / 2, y + 36, 7, P.blue, 700, 'center');
    card(6, 138, 110, 56, 'PROGRESS'); text(Math.round(u * 100) + '%', 14, 176, 18, P.ink, 300, 'left', true);
    card(122, 138, 110, 56, 'SPEED'); text(Math.abs(cl ? cl.v || 0 : 0).toFixed(1) + ' m/s', 130, 176, 14, P.ink, 300, 'left', true);
    const roll = Math.acos(M.clamp(-s / sd, -1, 1)) / DEG;
    card(238, 138, 112, 56, 'CAB ROLL'); text(roll.toFixed(0) + '°', 246, 176, 18, P.ink, 300, 'left', true);
  });

  // ---- haven: cabin screen (G22.2): the C-09 wall screen shows live ship clock, caution state, the cabin's own air and the Haven A shelter log
  L('haven', 'cabin', 1, false, (w, h) => {
    head('Cabin C-09 · Haven A');
    const cw = SOURCES['cw.state'].read(), air = SOURCES['atmo.core'].read(), rec = SOURCES['records.haven_a'].read();
    card(6, 28, 170, 56, 'SHIP CLOCK'); text(H.time.clock(), 14, 68, 24, P.ink, 300, 'left', true);
    card(182, 28, 168, 56, 'CAUTION & WARNING'); text(cw.value, 190, 62, 12, cw.alert ? P.alert : P.ok, 600, 'left', true);
    card(6, 90, 170, 56, 'CABIN AIR'); text(ST.pressureKPa('core').toFixed(1) + ' kPa', 14, 120, 14, P.ink, 400, 'left', true); text('O2 ' + ST.o2Pct('core').toFixed(1) + ' %', 14, 138, 8, P.dim, 500, 'left', true);
    card(182, 90, 168, 56, 'HAVEN A SHELTER LOG'); text(rec.value, 190, 120, 8, P.ink, 500);
    card(6, 150, 344, 40, 'SOURCES');
    text(['ship clock', cw.source, air.source, rec.source].join(' · '), 12, 176, 6.8, P.dim, 500, 'left', true);
  });

  // ------------------------------------------------------------------ data sources (G22.2): every layout is bound to one registered source; the strip shows source, time and quality
  // Note: a source read returns {source, t (world seconds), quality good|stale|none|model|simulated, value?, alert?}; it never throws.
  const safeRead = (id, fn) => { try { return fn(); } catch (e) { return { source: id, t: nowT(), quality: 'none', value: '—' }; } };
  const ok = (source, extra) => Object.assign({ source, t: nowT(), quality: 'good' }, extra);
  const hasOps = (k) => !!(H.ops && H.ops[k]);
  const SOURCES = {
    'ship.clock': { read: () => safeRead('ship.clock', () => ok('ship clock', { quality: hasOps('clock') ? 'good' : 'model', value: H.time.clock() })) },
    'cw.state': { read: () => safeRead('cw.state', () => { if (!OPSF(H.ops && H.ops.cw, 'line')) return { source: 'caution & warning', t: nowT(), quality: 'none', value: 'NO C&W DATA' }; const l = H.ops.cw.line(); return ok('caution & warning', { value: l ? l.count + ' ACTIVE · ' + l.text.slice(0, 26) : 'NO ACTIVE CAUTION', alert: !!l }); }) },
    'atmo.core': { read: () => safeRead('atmo.core', () => ok('atmosphere model · core', { quality: ST.quality('core') })) },
    'atmo.ring': { read: () => safeRead('atmo.ring', () => ok('atmosphere model · ring', { quality: ST.quality('ring') })) },
    'atmo.garden': { read: () => safeRead('atmo.garden', () => ok('atmosphere model · garden', { quality: ST.quality('garden') })) },
    'boundary.gates': { read: () => safeRead('boundary.gates', () => ok('boundary model · gates', { quality: OPSF(H.ops && H.ops.world, 'gate') ? 'good' : 'model' })) },
    'flight.windows': { read: () => safeRead('flight.windows', () => ok('flight model · contact windows', { quality: windows(1).length ? 'good' : 'none' })) },
    'power.summary': { read: () => safeRead('power.summary', () => ok('power plant model', { quality: PW() ? 'good' : 'none' })) },
    'cab.state': { read: () => safeRead('cab.state', () => ok('elevator controller', { quality: cabNow() ? 'good' : 'none' })) },
    'records.medical': { read: () => safeRead('records.medical', () => { const n = recordsOf('roster').length + recordsOf('medical').length; return ok('records · medical', { quality: n ? 'good' : 'none', value: n + ' records' }); }) },
    'records.notices': { read: () => safeRead('records.notices', () => { const n = recordsOf('notice').length; return ok('records · notices', { quality: n ? 'good' : 'none', value: n + ' notices' }); }) },
    'records.haven_a': { read: () => safeRead('records.haven_a', () => {
      const R = H.ops && H.ops.records; if (!OPSF(R, 'list')) return { source: 'records · store.haven_a', t: nowT(), quality: 'none', value: 'NO RECORD DATA' };
      const own = R.list((r) => (r.copies || []).some((q) => q.store === 'store.haven_a')).sort((a, b) => ((b.provenance && b.provenance.t) || 0) - ((a.provenance && a.provenance.t) || 0));
      return ok('records · store.haven_a', { quality: own.length ? 'good' : 'none', value: own.length ? own.length + ' kept · ' + String(own[0].title || own[0].id).slice(0, 24) : 'EMPTY LOG' });
    }) },
    'registry.directory': { read: () => safeRead('registry.directory', () => ok('place registry', { value: H.places.list().length + ' places' })) },
    // Note: purely illustrative instrument pages say so in their quality field instead of posing as measurements.
    'sim.instrument': { read: () => safeRead('sim.instrument', () => ok('instrument simulation', { quality: 'simulated' })) },
  };
  const BIND = {
    'ops/schematic': 'boundary.gates', 'ops/orbit': 'ship.clock', 'ops/comms': 'flight.windows', 'ops/watch': 'cw.state',
    'medical/vitals': 'records.medical', 'medical/roster': 'records.medical', 'medical/pharmacy': 'records.medical', 'medical/dosimetry': 'atmo.ring',
    'labs/spectrum': 'sim.instrument', 'labs/microscope': 'sim.instrument', 'labs/samples': 'sim.instrument', 'labs/probe': 'sim.instrument',
    'containment/cascade': 'atmo.ring', 'containment/glovebox': 'sim.instrument', 'containment/quarantine': 'records.medical', 'containment/autoclave': 'sim.instrument',
    'crops/grow': 'atmo.garden', 'crops/nutrient': 'sim.instrument', 'crops/harvest': 'sim.instrument', 'crops/aquaponics': 'sim.instrument',
    'power/bus': 'power.summary', 'power/battery': 'power.summary', 'power/thermal': 'power.summary', 'power/datahall': 'power.summary',
    'lifesupport/gas': 'atmo.ring', 'lifesupport/water': 'sim.instrument', 'lifesupport/filters': 'atmo.ring', 'lifesupport/humidity': 'atmo.ring',
    'fab/queue': 'sim.instrument', 'fab/toolpath': 'sim.instrument', 'fab/spares': 'sim.instrument', 'fab/laminate': 'sim.instrument',
    'haven/dose': 'atmo.core', 'haven/checklist': 'records.haven_a', 'haven/messages': 'flight.windows', 'haven/daynight': 'ship.clock', 'haven/cabin': 'records.haven_a',
    'lobby/departures': 'cab.state', 'lobby/directory': 'registry.directory', 'lobby/status': 'boundary.gates', 'lobby/notices': 'records.notices',
    'cab/ride': 'cab.state', 'cab/gravity': 'cab.state', 'cab/central': 'cab.state',
  };
  for (const a of AREAS) for (const lay of LAYOUTS[a] || []) lay.src = BIND[a + '/' + lay.name] || null;
  // Note: source reading of a layout: {id, source, t, quality}; id null and quality 'none' when the layout has no binding (a check failure).
  function sourceOf(area, name) {
    const lay = (LAYOUTS[area] || []).find((l) => l.name === name);
    const src = lay && lay.src && SOURCES[lay.src];
    return src ? Object.assign({ id: lay.src }, src.read()) : { id: null, source: null, t: null, quality: 'none' };
  }
  // Note: strip along the cell bottom, drawn after every layout: source · world time · quality.
  function srcStrip(lay) {
    const r = lay.src && SOURCES[lay.src] ? SOURCES[lay.src].read() : { source: 'NO SOURCE', t: NaN, quality: 'none' };
    rect(0, IH - 8, IW, 8, P.bg); rect(0, IH - 8, IW, 1, P.rule);
    text('SRC ' + r.source + ' · ' + stamp(r.t) + ' · ' + String(r.quality).toUpperCase(), 4, IH - 2, 5.6, r.quality === 'good' ? P.dim : P.warn, 500, 'left', true);
  }

  // Note: fixed cell order (area by area) so every layout owns one atlas cell for the whole session.
  for (const a of AREAS) for (const lay of LAYOUTS[a] || []) { lay.cell = CELLS.length; CELLS.push(lay); }
  if (CELLS.length > NATLAS * PER) H.error('screens: ' + CELLS.length + ' layouts exceed ' + NATLAS * PER + ' atlas cells');

  // ------------------------------------------------------------------ registration
  const quads = [];
  const rr = {};
  let dirty = false, nextId = 1;
  function areaList(area) {
    if (LAYOUTS[area]) return LAYOUTS[area];
    H.warn('screens: unknown area ' + area + ' (using lobby)');
    return LAYOUTS.lobby;
  }
  function resolve(area, layout, offset, peek) {
    const list = areaList(area), n = list.length, a = list[0].area;
    if (typeof layout === 'string') return list.find((l) => l.name === layout) || list[0];
    if (typeof layout === 'number' && isFinite(layout)) return list[(((layout | 0) + (offset | 0)) % n + n) % n];
    const i = ((rr[a] || 0) + (offset | 0)) % n;
    if (!peek) rr[a] = ((rr[a] || 0) + 1) % n;
    return list[i];
  }
  // Note: fallback face colour for displays that show this area/layout (far screens and before the first draw).
  function tint(area, layout, offset = 0) {
    const lay = resolve(area, layout, offset, true);
    return lay.dark ? { col: 0x16222b, e: 0.03, rough: 0.15 } : { col: 0xdfe4e8, e: 0.11, rough: 0.3 };
  }
  // Note: register({pos, up, Y (facing, toward the viewer), w, h, area, layout?, t?, zone?, model?}) → handle; with model() the frame is model-local and follows it every frame.
  function register(o) {
    if (!o || !o.pos || !(o.w > 0) || !(o.h > 0)) { H.error('screens.register: needs pos, w, h'); return null; }
    const lay = resolve(o.area, o.layout, 0, false);
    const Y = v3.normalize([0, 0, 0], o.Y || [0, 1, 0]);
    const up0 = o.up || (o.model ? [0, 1, 0] : geo.up(o.pos)), d = v3.dot(up0, Y);
    const up = v3.normalize([0, 0, 0], [up0[0] - Y[0] * d, up0[1] - Y[1] * d, up0[2] - Y[2] * d]);
    const right = v3.cross([0, 0, 0], up, Y);
    const q = { id: nextId++, pos: o.pos.slice(), right, up, Y, w: o.w, h: o.h, lay, zone: o.zone === undefined ? (o.model ? -1 : H.zone.id(o.pos)) : o.zone, model: o.model || null, visible: true, removed: false, world: [0, 0, 0] };
    quads.push(q); dirty = true;
    return {
      id: q.id, area: lay.area, name: lay.name, cell: lay.cell, layout: LAYOUTS[lay.area].indexOf(lay),
      get visible() { return q.visible; }, set visible(b) { if (q.visible !== !!b) { q.visible = !!b; dirty = true; } },
      remove() { if (!q.removed) { q.removed = true; dirty = true; } },
    };
  }

  // ------------------------------------------------------------------ GPU: atlases, quad buffers, scheduler
  let atlas = [], staging = null, sctx = null, ready = false;
  let sVbo = null, sVao = null, ranges = [], dVbo = null, dVao = null, dList = [], dData = null;
  const atlasDirty = [false, false], lastMip = [-1e9, -1e9], cellDist = new Float32Array(NATLAS * PER).fill(1e12);
  const stats = { rate: RATE, atlases: NATLAS, cellW: CW, cellH: CH, layouts: CELLS.length, quads: 0, dynamic: 0, ranges: 0, redraws: 0, uploads: 0, mipmaps: 0, drawn: 0, drawCalls: 0 };
  let brightness = 1.25, powT = -1e9;
  const powMap = new Map();
  function uvOf(q) {
    const cell = q.lay.cell % PER, sx = (cell % COLS) * CW + PAD, sy = Math.floor(cell / COLS) * CH + PAD;
    let u0 = sx / AW, u1 = (sx + IW) / AW, v0 = sy / AH, v1 = (sy + IH) / AH;
    const ratio = q.w / q.h / (IW / IH);
    if (ratio < 0.8) u1 = u0 + (u1 - u0) * (ratio / 0.8);
    else if (ratio > 1.25) v1 = v0 + (v1 - v0) * (1.25 / ratio);
    return [u0, u1, v0, v1];
  }
  function writeQuad(arr, o, p, q) {
    const [u0, u1, v0, v1] = uvOf(q), R = q.rightW || q.right, U = q.upW || q.up, hw = q.w / 2, hh = q.h / 2;
    const cr = (sx, sy, u, v) => { arr[o++] = p[0] + R[0] * hw * sx + U[0] * hh * sy; arr[o++] = p[1] + R[1] * hw * sx + U[1] * hh * sy; arr[o++] = p[2] + R[2] * hw * sx + U[2] * hh * sy; arr[o++] = u; arr[o++] = v; };
    cr(-1, -1, u0, v1); cr(1, -1, u1, v1); cr(1, 1, u1, v0); cr(-1, -1, u0, v1); cr(1, 1, u1, v0); cr(-1, 1, u0, v0);
    return o;
  }
  function makeVao(vbo) {
    return H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 20, 0);
      g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 20, 12);
    });
  }
  function rebuild() {
    const gl = H.gl.ctx;
    dirty = false;
    const live = quads.filter((q) => !q.removed && q.visible);
    const st = live.filter((q) => !q.model), dy = live.filter((q) => q.model);
    const groups = new Map();
    for (const q of st) {
      const a = Math.floor(q.lay.cell / PER), key = a + '|' + q.zone + '|' + Math.floor(q.pos[0] / 24) + '|' + Math.floor(q.pos[1] / 24) + '|' + Math.floor(q.pos[2] / 24);
      if (!groups.has(key)) groups.set(key, { atlas: a, zone: q.zone, list: [] });
      groups.get(key).list.push(q);
    }
    const data = new Float32Array(Math.max(1, st.length) * 30);
    ranges = [];
    let o = 0;
    for (const g of [...groups.values()].sort((x, y) => x.atlas - y.atlas)) {
      const first = o / 5;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, rmax = 0;
      for (const q of g.list) {
        o = writeQuad(data, o, q.pos, q);
        x0 = Math.min(x0, q.pos[0]); y0 = Math.min(y0, q.pos[1]); z0 = Math.min(z0, q.pos[2]); x1 = Math.max(x1, q.pos[0]); y1 = Math.max(y1, q.pos[1]); z1 = Math.max(z1, q.pos[2]);
        rmax = Math.max(rmax, Math.hypot(q.w, q.h) / 2);
      }
      const cc = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
      ranges.push({ atlas: g.atlas, zone: g.zone, first, count: o / 5 - first, c: cc, r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + rmax, area: H.opsBind ? H.opsBind.areaAt(cc) : null });
    }
    if (sVbo) gl.deleteBuffer(sVbo);
    sVbo = H.gl.buffer(data);
    sVao = makeVao(sVbo);
    dList = dy;
    dData = new Float32Array(Math.max(1, dy.length) * 30);
    if (dVbo) gl.deleteBuffer(dVbo);
    dVbo = H.gl.buffer(dData.byteLength, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    dVao = makeVao(dVbo);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    stats.quads = live.length; stats.dynamic = dy.length; stats.ranges = ranges.length;
  }
  const xp = (m, p, out) => { out[0] = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]; out[1] = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]; out[2] = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]; return out; };
  const xd = (m, d, out) => { out[0] = m[0] * d[0] + m[4] * d[1] + m[8] * d[2]; out[1] = m[1] * d[0] + m[5] * d[1] + m[9] * d[2]; out[2] = m[2] * d[0] + m[6] * d[1] + m[10] * d[2]; return out; };
  // Note: moving screens: model-local frame → world corners, one small buffer upload per frame.
  function updateDynamic() {
    if (!dList.length) return;
    let o = 0;
    for (const q of dList) {
      const m = q.model();
      if (!m) { q.hidden = true; for (let k = 0; k < 30; k++) dData[o + k] = 0; o += 30; continue; }
      q.hidden = false;
      if (!q.rightW) { q.rightW = [0, 0, 0]; q.upW = [0, 0, 0]; }
      xp(m, q.pos, q.world); xd(m, q.right, q.rightW); xd(m, q.up, q.upW);
      o = writeQuad(dData, o, q.world, q);
    }
    const gl = H.gl.ctx;
    gl.bindBuffer(gl.ARRAY_BUFFER, dVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, dData);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  function drawCellNow(lay) {
    const gl = H.gl.ctx, a = Math.floor(lay.cell / PER), cell = lay.cell % PER;
    P = lay.dark ? DARK : LIGHT; c = sctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = P.bg; c.fillRect(0, 0, CW, CH);
    c.save(); c.translate(PAD, PAD); c.beginPath(); c.rect(0, 0, IW, IH); c.clip();
    c.textBaseline = 'alphabetic';
    try { lay.draw(IW, IH); srcStrip(lay); } catch (e) { H.error('screens draw ' + lay.area + '/' + lay.name, e); }
    c.restore();
    spaced(false);
    gl.bindTexture(gl.TEXTURE_2D, atlas[a].tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, (cell % COLS) * CW, Math.floor(cell / COLS) * CH, gl.RGBA, gl.UNSIGNED_BYTE, staging);
    gl.bindTexture(gl.TEXTURE_2D, null);
    lay.last = H.time.real;
    atlasDirty[a] = true;
    stats.redraws++; stats.uploads++;
  }
  function mips(force) {
    const gl = H.gl.ctx, now = H.time.real;
    for (let a = 0; a < NATLAS; a++) {
      if (!atlasDirty[a] || (!force && now - lastMip[a] < MIP_INTERVAL)) continue;
      gl.bindTexture(gl.TEXTURE_2D, atlas[a].tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      atlasDirty[a] = false; lastMip[a] = now; stats.mipmaps++;
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  let distFrame = 0, tokens = RATE, lastT = 0;
  // Note: at most MAX_PER_FRAME cells per frame and RATE cells per second overall (token bucket); nearer and more overdue cells first.
  function schedule(cam) {
    if ((distFrame++ % 6) === 0) {
      cellDist.fill(1e12);
      for (const q of quads) {
        if (q.removed || !q.visible || (q.model && q.hidden)) continue;
        const p = q.model ? q.world : q.pos, dx = p[0] - cam[0], dy = p[1] - cam[1], dz = p[2] - cam[2], d = dx * dx + dy * dy + dz * dz;
        if (d < cellDist[q.lay.cell]) cellDist[q.lay.cell] = d;
      }
    }
    const now = H.time.real;
    tokens = Math.min(RATE, tokens + Math.max(0, now - lastT) * RATE); lastT = now;
    for (let k = 0; k < MAX_PER_FRAME && tokens >= 1; k++) {
      let best = null, bs = 0;
      for (let i = 0; i < CELLS.length; i++) {
        const lay = CELLS[i];
        if (cellDist[i] > NEAR * NEAR) continue;
        const hz = lay.hz > 0 ? lay.hz : 0.02, od = (now - lay.last) * hz;
        if (od < 1) continue;
        const s = od * (1 + 20 / (4 + Math.sqrt(cellDist[i])));
        if (s > bs) { bs = s; best = lay; }
      }
      if (!best) break;
      drawCellNow(best);
      tokens -= 1;
    }
    mips(false);
  }

  H.screens = {
    AREAS, CELL: { w: IW, h: IH }, MAX_PER_FRAME, MAX_HZ, stats,
    register, tint,
    get brightness() { return brightness; }, set brightness(b) { brightness = b; },
    layouts(area) { return (LAYOUTS[area] || []).map((l) => ({ name: l.name, hz: l.hz, dark: l.dark, cell: l.cell, src: l.src })); },
    sourceOf, SOURCES: () => Object.keys(SOURCES),
    atlasTextures() { return atlas.slice(); },
    // Note: test hook: every registered quad as {id, area, name, pos, Y, w, h, moving}.
    list() { return quads.filter((q) => !q.removed).map((q) => ({ id: q.id, area: q.lay.area, name: q.lay.name, src: q.lay.src, pos: q.pos.slice(), Y: q.Y.slice(), w: q.w, h: q.h, moving: !!q.model })); },
    // Note: draws one layout into any 2D context (e.g. an elevator cab's own H.panel), scaled to w × h.
    drawCell(area, layout, ctx, w, h) {
      const lay = resolve(area, layout === undefined ? 0 : layout, 0, true), pc = c, pp = P;
      P = lay.dark ? DARK : LIGHT; c = ctx;
      ctx.save(); ctx.scale(w / IW, h / IH); ctx.beginPath(); ctx.rect(0, 0, IW, IH); ctx.clip(); ctx.textBaseline = 'alphabetic';
      try { lay.draw(IW, IH); srcStrip(lay); } catch (e) { H.error('screens drawCell ' + area, e); }
      ctx.restore(); spaced(false); c = pc; P = pp;
    },
    // Note: test hook: redraw every layout now (ignores the per-frame budget).
    redrawAll() { if (!ready) return; for (const l of CELLS) drawCellNow(l); mips(true); },
  };

  H.addModule({
    name: 'screens',
    order: 36,
    init() {
      const gl = H.gl.ctx;
      staging = document.createElement('canvas'); staging.width = CW; staging.height = CH;
      sctx = staging.getContext('2d');
      // Note: no initial fill upload: lateInit draws every layout slot (gutters included); unused slots are never sampled.
      for (let a = 0; a < NATLAS; a++) atlas.push(H.gl.texture2D({ w: AW, h: AH, minFilter: gl.LINEAR_MIPMAP_LINEAR, magFilter: gl.LINEAR, aniso: 4 }));
      H.panel.program();
    },
    lateInit() {
      ready = true;
      H.screens.redrawAll();
    },
    preDraw(f) {
      if (!ready) return;
      if (dirty) rebuild();
      updateDynamic();
      schedule(f.camPos);
    },
    drawOpaque(f) {
      if (!ready || (!ranges.length && !dList.length)) return;
      const gl = H.gl.ctx, prog = H.panel.program(), cam = f.camPos;
      prog.use();
      const b0 = brightness * (1 - 0.65 * (H.env.artificial || 0));
      prog.set1f('uBright', b0);
      // Note: screens in an unpowered area are dark (area supply cached twice a second).
      if (H.time.real - powT > 0.5 || H.time.real < powT) { powT = H.time.real; powMap.clear(); }
      let lastB = b0;
      let boundA = -1, boundZ = -99, n = 0, tris = 0;
      const bindAZ = (a, z) => { if (a !== boundA) { prog.tex('uPanel', atlas[a], 0); boundA = a; } if (z !== boundZ) { prog.set1i('uZone', z); boundZ = z; } };
      if (ranges.length) {
        gl.bindVertexArray(sVao);
        for (const r of ranges) {
          const dx = r.c[0] - cam[0], dy = r.c[1] - cam[1], dz = r.c[2] - cam[2];
          if (Math.sqrt(dx * dx + dy * dy + dz * dz) - r.r > DRAW_RANGE || !f.isVisible(r.c, r.r)) continue;
          bindAZ(r.atlas, r.zone);
          let on = powMap.get(r.area);
          if (on === undefined) { on = !H.opsBind || H.opsBind.powered(r.area); powMap.set(r.area, on); }
          const bb = on ? b0 : 0.015;
          if (bb !== lastB) { prog.set1f('uBright', bb); lastB = bb; }
          gl.drawArrays(gl.TRIANGLES, r.first, r.count);
          H.render.countDraw(r.count / 3);
          n++; tris += r.count / 3;
        }
      }
      if (lastB !== b0) prog.set1f('uBright', b0);
      if (dList.length) {
        gl.bindVertexArray(dVao);
        for (let i = 0; i < dList.length; i++) {
          const q = dList[i];
          if (q.hidden) continue;
          const dx = q.world[0] - cam[0], dy = q.world[1] - cam[1], dz = q.world[2] - cam[2];
          if (dx * dx + dy * dy + dz * dz > DRAW_RANGE * DRAW_RANGE) continue;
          bindAZ(Math.floor(q.lay.cell / PER), q.zone >= 0 ? q.zone : H.zone.id(q.world));
          gl.drawArrays(gl.TRIANGLES, i * 6, 6);
          H.render.countDraw(2);
          n++; tris += 2;
        }
      }
      gl.bindVertexArray(null);
      stats.drawn = tris; stats.drawCalls = n;
    },
  });
})();
} catch (e) { __halcyonFileError("36-screens.js", e); } }
