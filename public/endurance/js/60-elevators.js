'use strict';
/* ==== 60-elevators.js ==== */
window.__halcyonFile = "60-elevators.js";
{ try {
// Note: ELEVATORS module: six tilting spoke cabs (jerk-limited 88 s ride, attach platform) and the gimbaled central lift with stations.
(() => {
  const C = H.C, geo = H.geo, M = H.M, v3 = H.v3, m4 = H.m4;
  const TAU = C.TAU, DEG = C.DEG, OM = C.OMEGA;
  const CAB_R = C.CAB_R, CAB_H = C.CAB_H, HALF = C.CAB_H / 2;
  const ZS = C.ZONE_SPOKE, ZG = C.ZONE_GARDEN, ZR = C.ZONE_RING;
  // Note: the garden kiosk floor paving sits 0.05 m above GARDEN_RHO0; cabs dock flush with it.
  const KFL = 0.05;
  const RHO_DECK = C.R_FLOOR, RHO_GARDEN = C.GARDEN_RHO0, RHO_KF = RHO_GARDEN - KFL, TRAVEL = RHO_DECK - RHO_KF;
  const DOOR_HA = 0.24, DOOR_H = 2.45, DOOR_TIME = 1.4, DOOR_GAP = 0.9;
  const TDOOR_HA = 1.3 / C.TOWER_R, TDOOR_H = 3.0, TOWER_TOP = 34, WELL_GUARD = 4.2;
  // Note: kiosk cab well, mirrored from 50-garden.js KWELL: opening r 4.3 plus rail slots on lathe angles +-pi/2 out to 5.8.
  const KIOSK_R = CAB_R + 0.3, SLOT_R = 5.8, SLOT_A = 0.16;
  // Note: kiosk shell from 50-garden.js buildKiosks: glass r 7.2, roof underside 3.88, roof top 4.18, eave r 7.8, cap r 3.96 to 4.43.
  const K_RK = 7.2, K_CEIL = 3.88, K_ROOF = 4.18, K_EAVE = 7.8, K_CAPR = 3.96, K_CAPTOP = 4.43;
  const MAX_TILT = 55 * DEG, TILT_W = 1.1, TILT_END = 5, TILT_CLEAR = 16;
  const HOOP_R = 4.6, RAIL_Y = 5.3, WIN_R = 1.7;
  // Note: cab display: angle from the door, radius of the screen quad and centre height.
  const PANEL_A = 0.62, PANEL_R = CAB_R - 0.125, PANEL_Y = 1.55;
  // Note: cab shell collider (local frame): inner glass r, outer roof lip r, floor bottom, ceiling, roof top.
  const RIN = CAB_R - 0.08, ROUT = CAB_R + 0.04, CBOT = -0.14, CCEIL = CAB_H - 0.22, CTOP = CAB_H + 0.24;
  const AQUA = [0.72, 0.92, 0.9];
  const tmpB = [0, 0, 0], lp = [0, 0, 0], push = [0, 0, 0], rotM = m4.create();
  // Note: height of the traffic cupola on the despun spindle (between the hull bands at y -420 and -470).
  const CUP_Y = -445;
  // Note: transfer pod interiors get no daylight: the node dock (hanging under the node at y -13.2..-10.3, so the leaf top and the dock shutter at -10.27..-10.2 still see the node light) and the spindle dock (inside the despun hull at y -420, rho 14.4..17.4).
  {
    const pc = [C.CLIFT_MID[0], C.CLIFT_MID[2]];
    H.mat.addInterior('elev_pod', `
  vec2 dn = wp.xz - vec2(${pc[0].toFixed(3)}, ${pc[1].toFixed(3)});
  float a = step(dot(dn, dn), 1.25) * step(wp.y, -10.3) * step(-13.3, wp.y);
  float b = step(abs(length(wp.xz) - 15.9), 1.55) * step(abs(wp.y - (${CUP_Y.toFixed(1)})), 1.12);
  return max(a, b);`);
    // Note: zero-g room lamps: the interior mask removes daylight and the exterior zone has almost no ambient, so the pods and the cupola light themselves (dock frame: axis ax through the collar top c; the cupola axis turns with the despun spindle, RotY(-spin)).
    H.mat.addLight('elevZeroG', `
  if (zone == ZONE_EXTERIOR ? abs(wp.y - (${CUP_Y.toFixed(1)})) > 3.0 : (zone != ZONE_GARDEN || wp.y > -10.0 || wp.y < -13.4)) return vec3(0.0);
  float s = spinAngle();
  vec3 ax = zone == ZONE_EXTERIOR ? vec3(-sin(s), 0.0, cos(s)) : vec3(0.0, 1.0, 0.0);
  vec3 c = zone == ZONE_EXTERIOR ? vec3(0.0, ${CUP_Y.toFixed(1)}, 0.0) + ax * 18.0 : vec3(${pc[0].toFixed(3)}, -9.6, ${pc[1].toFixed(3)});
  vec3 d = wp - c;
  float h = dot(d, ax), r = length(d - ax * h);
  bool pod = h > -3.7 && h < -0.7 && r < 1.15;
  if (!pod && !(zone == ZONE_EXTERIOR && h >= -0.75 && h < 6.2 && r < 2.95)) return vec3(0.0);
  return vec3(1.0, 0.95, 0.88) * ((pod ? 0.9 : 2.2) * (0.3 + 0.7 * max(dot(n, normalize(c + ax * (pod ? -2.2 : 2.2) - wp)), 0.0)));`);
  }

  // Note: lathe-angle convention of MeshBuilder: a -> (r cos a, y, -r sin a); m4.fromRotY(b) maps angle a to a + b.
  const la = (a, r, y, out = [0, 0, 0]) => { out[0] = Math.cos(a) * r; out[1] = y; out[2] = -Math.sin(a) * r; return out; };
  function toLocalF(f, p, out) {
    const dx = p[0] - f[12], dy = p[1] - f[13], dz = p[2] - f[14];
    out[0] = dx * f[0] + dy * f[1] + dz * f[2]; out[1] = dx * f[4] + dy * f[5] + dz * f[6]; out[2] = dx * f[8] + dy * f[9] + dz * f[10];
    return out;
  }
  // Note: frame-local push (x, y, z) -> world push vector (shared, reused).
  function pushOut(f, x, y, z) {
    if (!x && !y && !z) return null;
    push[0] = x * f[0] + y * f[4] + z * f[8]; push[1] = x * f[1] + y * f[5] + z * f[9]; push[2] = x * f[2] + y * f[6] + z * f[10];
    return push;
  }
  const approach = (x, t, step) => (x < t ? Math.min(t, x + step) : Math.max(t, x - step));
  const ease = (x) => x * x * (3 - 2 * x);
  const lerpM = (o, a, b, t) => { for (let i = 0; i < 16; i++) o[i] = a[i] + (b[i] - a[i]) * t; return o; };

  // ---------------------------------------------------------------- jerk-limited profiles (exact piecewise cubic)
  // Note: S-curve velocity change v0 -> v1 as constant-jerk pieces [duration, jerk]; returns the distance covered.
  function sCurve(pieces, v0, v1, A, J) {
    const m = Math.abs(v1 - v0), sg = Math.sign(v1 - v0);
    if (m < 1e-9) return 0;
    let tj = A / J, ta = m / A - tj;
    if (ta < 0) { tj = Math.sqrt(m / J); ta = 0; }
    if (pieces) { pieces.push([tj, sg * J]); if (ta > 0) pieces.push([ta, 0]); pieces.push([tj, -sg * J]); }
    return ((v0 + v1) / 2) * (2 * tj + ta);
  }
  function makeProfile(pieces, D) {
    const P = [];
    let t = 0, s = 0, v = 0, a = 0;
    for (const [d, j] of pieces) {
      if (d <= 0) continue;
      P.push({ t0: t, d, j, s, v, a });
      s += v * d + (a * d * d) / 2 + (j * d * d * d) / 6; v += a * d + (j * d * d) / 2; a += j * d; t += d;
    }
    const T = t, k = D / s;
    let last = 0;
    const prof = {
      T, D,
      eval(tt, o) {
        if (tt <= 0) { o.s = 0; o.v = 0; o.a = 0; return o; }
        if (tt >= T) { o.s = D; o.v = 0; o.a = 0; return o; }
        let i = Math.min(last, P.length - 1);
        while (i > 0 && tt < P[i].t0) i--;
        while (i < P.length - 1 && tt >= P[i].t0 + P[i].d) i++;
        last = i;
        const p = P[i], x = tt - p.t0;
        o.s = (p.s + p.v * x + (p.a * x * x) / 2 + (p.j * x * x * x) / 6) * k;
        o.v = (p.v + p.a * x + (p.j * x * x) / 2) * k;
        o.a = (p.a + p.j * x) * k;
        return o;
      },
      // Note: ride time at which the profile has covered distance d (monotonic, bisection).
      timeAt(d) {
        if (d <= 0) return 0;
        if (d >= D) return T;
        let lo = 0, hi = T;
        const o = { s: 0, v: 0, a: 0 };
        for (let q = 0; q < 60; q++) { const mid = (lo + hi) / 2; if (prof.eval(mid, o).s < d) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      },
    };
    return prof;
  }
  function spokeProfile(D, P) {
    const A = P.accel, J = P.jerk || 0.5;
    let V = P.vmax;
    while (2 * sCurve(null, 0, V, A, J) > D && V > 0.5) V *= 0.98;
    const pieces = [];
    const r = sCurve(pieces, 0, V, A, J);
    pieces.push([(D - 2 * r) / V, 0]);
    sCurve(pieces, V, 0, A, J);
    return makeProfile(pieces, D);
  }
  const PROF = spokeProfile(TRAVEL, C.SPOKE_LIFT);
  const pe = { s: 0, v: 0, a: 0 };

  // Note: pendulum tilt: critically damped (no overshoot) response to the apparent-gravity angle, soft-clamped to +-55 deg,
  // tabulated once per direction (a pure function of ride time) and faded in/out over TILT_END seconds near the landings.
  const TILT_DT = 0.05;
  function tiltTarget(toGarden, t) {
    PROF.eval(t, pe);
    const vr = toGarden ? pe.v : -pe.v, ar = toGarden ? pe.a : -pe.a, rho = toGarden ? RHO_DECK - pe.s : RHO_KF + pe.s;
    const g = Math.atan2(2 * OM * vr, OM * OM * (rho - HALF) + ar);
    return MAX_TILT * Math.tanh(g / MAX_TILT);
  }
  // Note: C2 smootherstep and its derivative.
  const sst = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (6 * u - 15) + 10));
  const dsst = (u) => (u <= 0 || u >= 1 ? 0 : 30 * u * u * (u - 1) * (u - 1));
  function buildTilt(toGarden) {
    const T = PROF.T, N = Math.ceil(T / TILT_DT) + 2, sub = 12, h = TILT_DT / sub;
    const phi = new Float64Array(N), dphi = new Float64Array(N);
    // Note: the cab stays level within TILT_CLEAR m of either landing (the rails hold it upright through the hull throat, the kiosk floor opening and the tower plinth).
    const t0 = PROF.timeAt(TILT_CLEAR), t1 = PROF.timeAt(PROF.D - TILT_CLEAR);
    let x = 0, xv = 0;
    for (let i = 0; i < N; i++) {
      const t = i * TILT_DT, ua = (t - t0) / TILT_END, ub = (t - (t1 - TILT_END)) / TILT_END;
      const w = sst(ua) * (1 - sst(ub)), dw = (dsst(ua) * (1 - sst(ub)) - sst(ua) * dsst(ub)) / TILT_END;
      phi[i] = x * w; dphi[i] = xv * w + x * dw;
      for (let q = 0; q < sub; q++) {
        const tt = t + (q + 0.5) * h;
        xv += (TILT_W * TILT_W * (tiltTarget(toGarden, tt) - x) - 2 * TILT_W * xv) * h;
        x += xv * h;
      }
    }
    return { phi, dphi, N };
  }
  const TILT = [buildTilt(true), buildTilt(false)];
  function tiltAt(toGarden, t) {
    const tb = TILT[toGarden ? 0 : 1];
    const x = M.clamp(t / TILT_DT, 0, tb.N - 1.0001), i = Math.floor(x), f = x - i;
    const p0 = tb.phi[i], p1 = tb.phi[i + 1], m0 = tb.dphi[i] * TILT_DT, m1 = tb.dphi[i + 1] * TILT_DT;
    const f2 = f * f, f3 = f2 * f;
    return (2 * f3 - 3 * f2 + 1) * p0 + (f3 - 2 * f2 + f) * m0 + (-2 * f3 + 3 * f2) * p1 + (f3 - f2) * m1;
  }

  // ---------------------------------------------------------------- shared meshes
  function buildCabBody(a0, zone, central) {
    const mb = new H.MeshBuilder(8192);
    // Note: floor and roof are metal annuli around a glass floor window and a glass skylight (r < WIN_R).
    mb.setColor(0x8a9198, 0.45).setMat(0.8, 0, 2, zone);
    mb.lathe([[CAB_R, 0], [WIN_R, 0]], 40);
    mb.lathe([[WIN_R, -0.14], [CAB_R, -0.14]], 40);
    mb.lathe([[CAB_R, -0.14], [CAB_R, 0]], 40);
    mb.lathe([[WIN_R, 0], [WIN_R, -0.14]], 40);
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.15, 0, zone);
    mb.lathe([[WIN_R + 0.12, 0.004], [WIN_R, 0.004]], 32);
    // Note: floor window detail seen through the glass: radial steel ribs on a centre boss, dark gasket, rim bolts and an edge LED ring.
    mb.setColor(0x9aa1a8, 0.4).setMat(0.85, 0, 2, zone);
    for (let i = 0; i < 6; i++) { const a = a0 + (i + 0.5) * Math.PI / 3; mb.box([0, 0, 0], [(WIN_R - 0.2) / 2, 0.035, 0.025], m4.multiply(m4.create(), m4.fromRotY(m4.create(), a), m4.fromTranslation(m4.create(), [(WIN_R + 0.2) / 2, -0.085, 0]))); }
    mb.cylinder(0.2, 0.07, 12, { y0: -0.12 });
    mb.setColor(0x3a3f45, 0.5).setMat(0.6, 0, 0, zone);
    mb.cylinder(0.08, 0.012, 10, { y0: -0.05 });
    mb.setColor(0x1c1f22, 0.8).setMat(0, 0, 0, zone);
    mb.lathe([[WIN_R, 0.003], [WIN_R - 0.035, 0.003]], 32);
    mb.lathe([[WIN_R - 0.035, 0.003], [WIN_R - 0.035, -0.02]], 32);
    mb.setColor(0x6d737a, 0.35).setMat(0.9, 0, 0, zone);
    for (let i = 0; i < 12; i++) { const a = a0 + (i + 0.5) * TAU / 12, vc = mb.vertexCount; mb.cylinder(0.018, 0.012, 6, { y0: 0, capBottom: false }); mb.transform(m4.fromTranslation(m4.create(), la(a, WIN_R + 0.06, 0.004)), vc); }
    mb.setColor(0xfff0d8, 0.3).setMat(0, 0.35, 0, zone);
    mb.lathe([[WIN_R - 0.005, -0.03], [WIN_R - 0.005, -0.06]], 32);
    // Note: skylight rim and gasket under the roof window.
    mb.setColor(0x1c1f22, 0.8).setMat(0, 0, 0, zone);
    mb.lathe([[WIN_R - 0.035, CAB_H + 0.095], [WIN_R, CAB_H + 0.095]], 32);
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, zone);
    mb.lathe([[WIN_R, CAB_H - 0.225], [WIN_R + 0.1, CAB_H - 0.225]], 32);
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.25, 0, zone);
    mb.lathe([[CAB_R - 0.06, 0.004], [CAB_R - 0.16, 0.004]], 40);
    mb.setColor(0xe6e9ec, 0.3).setMat(0.6, 0, 3, zone);
    mb.lathe([[CAB_R + 0.04, CAB_H + 0.24], [WIN_R, CAB_H + 0.24]], 40);
    mb.lathe([[CAB_R + 0.04, CAB_H], [CAB_R + 0.04, CAB_H + 0.24]], 40);
    mb.lathe([[WIN_R, CAB_H + 0.24], [WIN_R, CAB_H - 0.22]], 40);
    mb.lathe([[CAB_R - 0.02, CAB_H - 0.22], [CAB_R - 0.02, CAB_H]], 40, { flip: true });
    mb.lathe([[CAB_R - 0.02, CAB_H - 0.22], [WIN_R, CAB_H - 0.22]], 40, { flip: true });
    // Note: warm ceiling light ring and a dim centre disc.
    mb.setColor(0xfff0d8, 0.3).setMat(0, 0.45, 0, zone);
    mb.lathe([[2.5, CAB_H - 0.235], [3.0, CAB_H - 0.235]], 40);
    // Note: posts and door jambs.
    mb.setColor(0xd4d8dc, 0.3).setMat(0.85, 0, 2, zone);
    for (let i = 0; i < 6; i++) { const a = a0 + Math.PI / 6 + (i * Math.PI) / 3; mb.box(la(a, CAB_R - 0.07, CAB_H / 2), [0.06, CAB_H / 2, 0.06]); }
    for (const s of [-1, 1]) mb.box(la(a0 + s * (DOOR_HA + 0.02), CAB_R - 0.05, CAB_H / 2), [0.07, CAB_H / 2, 0.07]);
    mb.lathe([[CAB_R + 0.02, DOOR_H], [CAB_R + 0.02, DOOR_H + 0.12]], 6, { phi0: a0 - DOOR_HA, phiLen: 2 * DOOR_HA });
    // Note: display mount: slim column floor to ceiling behind the cab display (angle a0 + 0.62) and a dark bezel 5 mm behind the screen quad.
    mb.pushTransform(m4.fromRotY(m4.create(), a0 + PANEL_A));
    mb.setColor(0xd4d8dc, 0.3).setMat(0.85, 0, 2, zone);
    mb.box([CAB_R - 0.08, CCEIL / 2, 0], [0.025, CCEIL / 2, 0.05]);
    mb.setColor(0x2a2e33, 0.5).setMat(0.4, 0, 2, zone);
    mb.box([PANEL_R + 0.02, PANEL_Y, 0], [0.015, 0.235, 0.36]);
    mb.popTransform();
    // Note: handrail (open at the door) with brackets.
    const rail = [];
    for (let i = 0; i <= 40; i++) rail.push(la(a0 + DOOR_HA + 0.25 + (i / 40) * (TAU - 2 * DOOR_HA - 0.5), CAB_R - 0.24, 1.0));
    mb.tube(rail, 0.03, 6);
    for (let i = 0; i < 6; i++) { const a = a0 + DOOR_HA + 0.3 + (i / 5) * (TAU - 2 * DOOR_HA - 0.6); mb.box(la(a, CAB_R - 0.14, 1.0), [0.02, 0.02, 0.02]); }
    if (central) {
      // Note: zero-g grab bars just outside the door jambs (node stop, X9), on standoffs from the jamb posts.
      mb.setColor(0xffc21a, 0.35).setMat(0.2, 0.02, 0, zone);
      for (const sg of [-1, 1]) {
        const a = a0 + sg * (DOOR_HA + 0.03);
        mb.tube([la(a, ROUT + 0.09, 0.4), la(a, ROUT + 0.09, 2.25)], 0.025, 6);
        mb.setColor(0x9aa1a8, 0.4).setMat(0.85, 0, 2, zone);
        for (const y of [0.45, 2.2]) mb.tube([la(a, ROUT + 0.09, y), la(a, CAB_R + 0.02, y)], 0.018, 4);
        mb.setColor(0xffc21a, 0.35).setMat(0.2, 0.02, 0, zone);
      }
    }
    // Note: orange outer band, broken at the door.
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.3, 0, zone);
    mb.lathe([[CAB_R + 0.01, 0.9], [CAB_R + 0.01, 1.0]], 40, { phi0: a0 + DOOR_HA + 0.05, phiLen: TAU - 2 * DOOR_HA - 0.1 });
    // Note: fold-down seats on the back half (seat, back pad, hinge bracket).
    for (const off of [-1.25, -0.62, 0.62, 1.25]) {
      mb.pushTransform(m4.fromRotY(m4.create(), a0 + Math.PI + off));
      mb.setColor(0x2f3a44, 0.7).setMat(0, 0, 0, zone);
      mb.box([CAB_R - 0.5, 0.47, 0], [0.24, 0.04, 0.24]);
      mb.box([CAB_R - 0.22, 0.95, 0], [0.04, 0.34, 0.23]);
      mb.setColor(0xd4d8dc, 0.3).setMat(0.85, 0, 2, zone);
      mb.box([CAB_R - 0.3, 0.3, 0], [0.12, 0.17, 0.02]);
      mb.popTransform();
    }
    // Note: car operating panel on the other side of the door (a0 − PANEL_A): destination buttons (spoke: RING DECK white, HUB GARDEN amber; central: STATION A, NODE, STATION B) on a steel plate.
    mb.pushTransform(m4.fromRotY(m4.create(), a0 - PANEL_A));
    mb.setColor(0xd4d8dc, 0.3).setMat(0.85, 0, 2, zone);
    mb.box([CAB_R - 0.08, CCEIL / 2, 0], [0.025, CCEIL / 2, 0.05]);
    mb.setColor(0x2a2e33, 0.5).setMat(0.4, 0, 2, zone);
    mb.box([CAB_R - 0.125, 1.2, 0], [0.012, 0.2, 0.09]);
    const cols = central ? [0xe8ecef, 0x9fd8ff, 0xffb347] : [0xe8ecef, 0xffb347];
    cols.forEach((col, i) => { mb.setColor(col, 0.3).setMat(0.3, 0.12, 0, zone); mb.box([CAB_R - 0.142, 1.08 + i * 0.12, 0], [0.008, 0.032, 0.032]); });
    mb.popTransform();
    return mb.upload();
  }
  function cabGlass(a0) {
    const g = new H.MeshBuilder(512);
    g.lathe([[CAB_R - 0.02, 0], [CAB_R - 0.02, CAB_H]], 36, { phi0: a0 + DOOR_HA, phiLen: TAU - 2 * DOOR_HA });
    g.lathe([[CAB_R - 0.02, DOOR_H + 0.12], [CAB_R - 0.02, CAB_H]], 4, { phi0: a0 - DOOR_HA, phiLen: 2 * DOOR_HA });
    return g.toArrays();
  }
  // Note: floor window and skylight as their own glass item: smoky tint and a 0.3 m anti-slip frit grid (frameUV = cab-local x, z in cells).
  function cabFloorGlass() {
    const g = new H.MeshBuilder(256);
    g.disc(WIN_R, -0.02, 32, false);
    g.disc(WIN_R, CAB_H + 0.1, 32, true);
    const a = g.toArrays(), n = a.positions.length / 3;
    a.frameUV = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { a.frameUV[i * 2] = a.positions[i * 3] / 0.3 + 0.5; a.frameUV[i * 2 + 1] = a.positions[i * 3 + 2] / 0.3 + 0.5; }
    return a;
  }
  const FLOOR_GLASS = { tint: [0.74, 0.84, 0.86], opacity: 0.17, grid: { line: 0.04, radius: 0.1 }, aqua: false };
  function addFloorGlass(fg, zone, model) {
    return H.glass.add(Object.assign({ positions: fg.positions, normals: fg.normals, bounds: fg.bounds, frameUV: fg.frameUV, zone, dynamicModel: model }, FLOOR_GLASS));
  }
  function buildLeaf(R, a0, len, h, zone) {
    const mb = new H.MeshBuilder(512);
    mb.setColor(0xd8dbde, 0.35).setMat(0.85, 0, 2, zone);
    for (const a of [a0, a0 + len]) mb.box(la(a, R, h / 2), [0.045, h / 2, 0.045]);
    for (const [y0, y1] of [[0, 0.1], [h - 0.12, h]]) {
      mb.lathe([[R + 0.035, y0], [R + 0.035, y1]], 6, { phi0: a0, phiLen: len });
      mb.lathe([[R - 0.035, y1], [R - 0.035, y0]], 6, { phi0: a0, phiLen: len });
    }
    const g = new H.MeshBuilder(64);
    g.lathe([[R, 0.1], [R, h - 0.12]], 6, { phi0: a0, phiLen: len });
    return { mesh: mb.upload(), glass: g.toArrays() };
  }
  // Note: a pair of sliding leaves on a circle (dynamic items + glass), models = base frame x RotY(+-slide).
  function addLeafPair(leaves, getBase, getAmt, halfA, zone) {
    const mL = m4.create(), mR = m4.create();
    const upd = (m, sgn) => { const base = getBase(); if (!base) return null; m4.fromRotY(rotM, sgn * halfA * 1.05 * ease(getAmt())); return m4.multiply(m, base, rotM); };
    const gL = () => upd(mL, 1), gR = () => upd(mR, -1);
    return [
      H.render.addDynamic({ mesh: leaves[0].mesh, bounds: leaves[0].mesh.bounds, getModel: gL }),
      H.render.addDynamic({ mesh: leaves[1].mesh, bounds: leaves[1].mesh.bounds, getModel: gR }),
      H.glass.add({ positions: leaves[0].glass.positions, normals: leaves[0].glass.normals, bounds: leaves[0].glass.bounds, opacity: 0.08, zone, dynamicModel: () => mL }),
      H.glass.add({ positions: leaves[1].glass.positions, normals: leaves[1].glass.normals, bounds: leaves[1].glass.bounds, opacity: 0.08, zone, dynamicModel: () => mR }),
    ];
  }
  function leafPair(R, a0, halfA, h, zone) { return [buildLeaf(R, a0, halfA, h, zone), buildLeaf(R, a0 - halfA, halfA, h, zone)]; }

  // ---------------------------------------------------------------- moving status panel (cab display)
  function movingPanel(draw, a, zoneFn) {
    const r = PANEL_R, c = la(a, r, PANEL_Y), nx = -Math.cos(a), nz = Math.sin(a), rx = nz, rz = -nx, hw = 0.33, hh = 0.206;
    return quadPanel(draw, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [c[0] + rx * hw * sx, c[1] + hh * sy, c[2] + rz * hw * sx]), zoneFn);
  }
  // Note: a canvas panel on a quad given by 4 model-local corners (bottom-left, bottom-right, top-right, top-left seen from the front), re-projected by sync(model).
  const panels = [];
  function quadPanel(draw, corners, zoneFn, w = 512, h = 320) {
    const pn = H.panel.create(w, h, draw, { auto: false, brightness: 1.3 });
    const loc = [0, 1, 2, 0, 2, 3].map((i) => corners[i]);
    const uv = [[0, 1], [1, 1], [1, 0], [0, 1], [1, 0], [0, 0]];
    const data = new Float32Array(30);
    for (let i = 0; i < 6; i++) { data[i * 5 + 3] = uv[i][0]; data[i * 5 + 4] = uv[i][1]; }
    const gl = H.gl.ctx, vbo = H.gl.buffer(data, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    const vao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 20, 0);
      g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 20, 12);
    });
    const mesh = { vao, vbo, count: 6, indexType: 0, mode: gl.TRIANGLES, instanceCount: 0 };
    const q = [0, 0, 0];
    const mp = {
      pn, mesh, zone: 0, near: false,
      sync(model, camPos) {
        const dx = model[12] + loc[0][0] - camPos[0], dy = model[13] + loc[0][1] - camPos[1], dz = model[14] + loc[0][2] - camPos[2];
        this.near = dx * dx + dy * dy + dz * dz < 45 * 45;
        if (!this.near) return;
        for (let i = 0; i < 6; i++) { m4.transformPoint(q, model, loc[i]); data[i * 5] = q[0]; data[i * 5 + 1] = q[1]; data[i * 5 + 2] = q[2]; }
        H.gl.updateBuffer(vbo, data, gl.ARRAY_BUFFER);
        this.zone = zoneFn();
        pn.update(false);
      },
    };
    panels.push(mp);
    return mp;
  }

  // ---------------------------------------------------------------- cab shell collider (shared by spoke and central cabs)
  // Note: capsule (feet y0 .. head y1 along the cab normal) vs glass wall, roof and floor; the door gap passes only when open and docked.
  function cabShell(f, l, r, a0, gapOpen) {
    const y0 = l[1], y1 = y0 + H.player.height;
    if (y1 < CBOT || y0 > CTOP - 0.02) return null;
    const d = Math.hypot(l[0], l[2]);
    if (d >= ROUT + r) return null;
    const inGap = gapOpen && d > 1e-4 && y1 < DOOR_H + 0.05 && y0 > CBOT - 0.5 && Math.abs(M.angleDiff(Math.atan2(-l[2], l[0]), a0)) * RIN < DOOR_GAP - r * 0.3;
    let px = 0, py = 0, pz = 0;
    if (d < RIN) {
      if (y0 < CCEIL && y1 > CCEIL) py = CCEIL - y1;
      else if (y0 >= CCEIL) py = y0 > (CCEIL + CTOP) / 2 ? CTOP - y0 : CCEIL - y1;
      if (d > RIN - r && !inGap) { const k = (RIN - r - d) / d; px = l[0] * k; pz = l[2] * k; }
    } else if (!inGap) {
      const k = (ROUT + r - d) / d; px = l[0] * k; pz = l[2] * k;
    }
    return pushOut(f, px, py, pz);
  }
  // Note: floor (or roof top) of a cab frame under p; fills res.rho, returns false outside the footprint.
  function cabFloor(f, n, p, l, riding, res) {
    let y = l[1];
    if (riding) {
      // Note: a rider walking out of an open cab (node stop) leaves the floor plane once clear of the rim.
      if (l[0] * l[0] + l[2] * l[2] > (ROUT + 0.15) ** 2) return false;
      y = 0;
    } else {
      const d2 = l[0] * l[0] + l[2] * l[2];
      if (y > CCEIL + 0.1) { if (d2 > ROUT * ROUT || y > CTOP + 1.5) return false; y -= CTOP; }
      else if (d2 > (CAB_R - 0.25) ** 2 || y < -0.7) return false;
    }
    res.rho = Math.hypot(p[0] - n[0] * y, p[2] - n[2] * y);
    return true;
  }

  // ---------------------------------------------------------------- spoke cabs
  const cabs = [], cabZ = {};
  function makeCab(k) {
    const th = C.SPOKE_THETA[k], ft = geo.frameAt(th);
    const cab = {
      k, L: C.SPOKE_LABELS[k], theta: th, t: ft.t, up: ft.up, id: 'spoke-cab-' + C.SPOKE_LABELS[k],
      state: 'docked', phase: '', at: 'deck', to: 'deck', rhoF: RHO_DECK, time: 0, v: 0, a: 0, s: 0,
      phi: 0, tx: 0, txv: 0, door: 0, doorTarget: 0, towerDoor: 0, hatch: 0, boardT: null, wasInside: false, lastAt: 'deck', evDoor: 'off', evRun: false, evAt: 'deck', queued: false,
      frame: m4.create(), prevFrame: m4.create(), rframe: m4.create(), yoke: m4.create(), prevYoke: m4.create(), ryoke: m4.create(),
      floor: [0, 0, 0], prevFloor: [0, 0, 0], vel: [0, 0, 0], n: [0, 0, 0], X: [0, 0, 0], Z: [0, 0, 0], pivot: [0, 0, 0],
      tower: geo.basis(geo.cyl(th, 0, RHO_DECK), 0, 1, m4.create()), kiosk: geo.basis(geo.cyl(th, 0, RHO_GARDEN), 0, 1, m4.create()),
      hatchL: m4.create(), hatchR: m4.create(), panel: null, doorsOut: { ring: false, garden: false },
    };
    cabs.push(cab);
    return cab;
  }
  for (let k = 0; k < 6; k++) makeCab(k);

  // Note: cab pose from (rhoF, phi): pivot on the spoke axis HALF above the floor, floor normal tilted by phi toward +t.
  function spokePose(c) {
    const pr = c.rhoF - HALF, cs = Math.cos(c.phi), sn = Math.sin(c.phi), up = c.up, t = c.t;
    geo.cyl(c.theta, 0, pr, c.pivot);
    v3.set(c.n, up[0] * cs + t[0] * sn, 0, up[2] * cs + t[2] * sn);
    v3.set(c.X, t[0] * cs - up[0] * sn, 0, t[2] * cs - up[2] * sn);
    v3.cross(c.Z, c.X, c.n);
    v3.addScaled(c.floor, c.pivot, c.n, -HALF);
    m4.fromBasis(c.frame, c.X, c.n, c.Z, c.floor, 1);
    v3.cross(tmpB, c.t, c.up);
    m4.fromBasis(c.yoke, c.t, c.up, tmpB, c.pivot, 1);
  }
  function snapSpoke(c) { c.prevFrame.set(c.frame); c.prevYoke.set(c.yoke); v3.copy(c.prevFloor, c.floor); c.rframe.set(c.frame); c.ryoke.set(c.yoke); }
  function cabInside(cab, p) {
    toLocalF(cab.frame, p, lp);
    return lp[0] * lp[0] + lp[2] * lp[2] < (CAB_R - 0.2) ** 2 && lp[1] > -0.6 && lp[1] < CAB_H;
  }
  // Note: near = the player rides this cab or stands within 30 m of it (audio plays door and chime sounds only then).
  function evt(cab, state, extra) {
    const near = H.player.attached === cab.id || v3.distSq(H.player.pos, cab.floor) < 900;
    H.events.emit('elevator', Object.assign({ state, spoke: cab.L, speed: cab.v, rho: cab.rhoF, at: cab.at, to: cab.to, near }, extra));
  }
  // Note: §12: the car is a machine in 89-ops-bind (H.opsBind.lift): LIFT_DRV torque, brake and door commands from the installed programs; this module poses it, swings its gimbal and turns interactions into button presses.
  const LB = () => (H.opsBind && H.opsBind.lift) || null;
  const liftOf = (k) => { const B = LB(); return B ? B.get(k) : null; };
  function supplied(k) { const L = liftOf(k); return !L || L.m.supply !== false; }
  const liftId = (k) => (k === 'central' ? 'transport.central' : 'transport.spoke_' + C.SPOKE_LABELS[k].toLowerCase());
  const serviceOf = (k) => { const L = liftOf(k); return L ? L.service : 'normal'; };
  // Note: the call lamp of a landing: a call for it is registered in the car controller.
  const called = (k, name) => { const B = H.opsBind, L = liftOf(k); return !!(B && L && B.pending.some((p) => p.lift === L.id && p.name === name)); };
  // Note: a player's press on a lift panel button: the control fires PRESSED and its installed binding decides what happens.
  const pressBtn = (id) => { const B = LB(); if (B) B.press(id, { by: 'player' }); };
  // Note: rail envelope of the gimbal: the rails hold the cab upright within TILT_CLEAR m of either landing and release it gradually (tabulated by shaft position from the reference ride).
  const ENV_N = Math.ceil(TRAVEL) + 1, ENV = new Float32Array(ENV_N + 1);
  {
    const t0 = PROF.timeAt(TILT_CLEAR), t1 = PROF.timeAt(PROF.D - TILT_CLEAR);
    for (let i = 0; i <= ENV_N; i++) { const t = PROF.timeAt(Math.min(i, TRAVEL)); ENV[i] = sst((t - t0) / TILT_END) * (1 - sst((t - (t1 - TILT_END)) / TILT_END)); }
  }
  const envAt = (x) => { const u = M.clamp(x, 0, ENV_N - 1e-6), i = Math.floor(u), f = u - i; return ENV[i] + (ENV[i + 1] - ENV[i]) * f; };
  // Note: gimbal pendulum: critically damped response to the apparent-gravity angle from the car's actual speed and acceleration, soft-clamped to ±55°.
  function swing(c, h, vr, ar) {
    const g = Math.atan2(2 * OM * vr, OM * OM * (c.rhoF - HALF) + ar), tgt = MAX_TILT * Math.tanh(g / MAX_TILT);
    c.txv += (TILT_W * TILT_W * (tgt - c.tx) - 2 * TILT_W * c.txv) * h;
    c.tx += c.txv * h;
  }
  // Note: car state for displays, audio, colliders and tests, derived from the machine and the dispatcher target (docked / riding · closing / moving).
  function carState(c, L, at) {
    const tgt = L.target, m = L.m;
    if (at !== 'between' && (tgt === 'none' || tgt === at)) { c.state = 'docked'; c.phase = ''; c.at = at; c.to = at; return; }
    c.state = 'riding';
    c.phase = m.v !== 0 || m.brake < 0.999 ? 'moving' : 'closing';
    c.to = tgt !== 'none' ? tgt : m.v > 0 ? 'garden' : 'deck';
  }
  // Note: one fixed physics substep of a spoke cab after the machines stepped: pose from shaft position and gimbal swing, floor velocity for the rider.
  function stepSpoke(c, h) {
    c.prevFrame.set(c.frame); c.prevYoke.set(c.yoke); v3.copy(c.prevFloor, c.floor);
    const L = liftOf(c.k);
    if (!L) { v3.set(c.vel, 0, 0, 0); return; }
    const m = L.m, B = LB();
    c.rhoF = RHO_DECK - m.x; c.v = Math.abs(m.v); c.a = m.a; c.s = m.x; c.time = m.time;
    swing(c, h, m.v, m.a);
    c.phi = c.tx * envAt(m.x);
    carState(c, L, B.at(L));
    spokePose(c);
    v3.sub(c.vel, c.floor, c.prevFloor); v3.scale(c.vel, c.vel, 1 / h);
  }
  // Note: which station (deck/garden) the player stands at for spoke k, or null.
  function stationOf(p, k, reach) {
    const rho = Math.hypot(p[0], p[2]);
    const a = M.angleDiff(geo.theta(p), C.SPOKE_THETA[k]) * rho;
    if (Math.hypot(a, p[1]) > reach) return null;
    if (rho > RHO_DECK - 3.5 && rho < RHO_DECK + 1.5) return 'deck';
    if (rho > RHO_GARDEN - 4 && rho < RHO_GARDEN + 2) return 'garden';
    return null;
  }
  // Note: once per frame: presence sensors (car load, landing detectors), landing doors through the door clutch, hatch and pressure door visuals, and car events from actual machine transitions.
  function updateCab(cab, dt, pk, pStation, inside) {
    const L = liftOf(cab.k);
    if (!L) return;
    const m = L.m, B = LB(), at = B.at(L), t = H.ops ? H.ops.clock.t : 0;
    // Note: a rider who arrives aboard does not count as boarding; stepping out and in again does.
    const docked = cab.state === 'docked';
    if (!inside) cab.boardT = null;
    else if (!cab.wasInside && docked) cab.boardT = t;
    if (cab.lastAt !== at && at !== 'between' && inside) cab.boardT = null;
    cab.wasInside = inside; cab.lastAt = at;
    B.sense(cab.k, { inside, boardT: cab.boardT, landing: pk === cab.k && !inside && pStation !== null && pStation === at });
    cab.door = m.door;
    cab.doorTarget = m.cmd.door === 'open' ? 1 : 0;
    cab.towerDoor = m.x < 0.2 ? m.door : 0;
    cab.hatch = m.hatch;
    const ringOpen = m.cmd.ring === 'open', gardenOpen = m.cmd.hub === 'open';
    if (ringOpen !== cab.doorsOut.ring) { cab.doorsOut.ring = ringOpen; H.events.emit('spoke-door', { spoke: cab.L, k: cab.k, end: 'ring', open: ringOpen }); }
    if (gardenOpen !== cab.doorsOut.garden) { cab.doorsOut.garden = gardenOpen; H.events.emit('spoke-door', { spoke: cab.L, k: cab.k, end: 'garden', open: gardenOpen }); }
    carEvents(cab, m, at, (st, x) => evt(cab, st, x));
    // Note: hatch leaves slide apart along the kiosk's local X (+-t, away from the rail slots), drop under the floor and pocket fully outside the shaft.
    const hs = ease(cab.hatch);
    for (const [mm, sg] of [[cab.hatchL, 1], [cab.hatchR, -1]]) {
      m4.copy(mm, cab.kiosk);
      const dx = sg * hs * (SLOT_R + 0.3), dy = -0.2 * Math.min(1, hs * 4);
      mm[12] += cab.kiosk[0] * dx + cab.kiosk[4] * dy; mm[13] += cab.kiosk[1] * dx + cab.kiosk[5] * dy; mm[14] += cab.kiosk[2] * dx + cab.kiosk[6] * dy;
    }
  }
  // Note: elevator events (audio, tests) from what the machine actually did: door operator starts, brake release, docking.
  function carEvents(cab, m, at, emit) {
    const dcmd = m.cmd.door, run = m.brake < 0.999;
    if (dcmd !== cab.evDoor) {
      if (dcmd === 'open' && m.door < 1) emit('doors-open');
      else if (dcmd === 'close' && m.door > 0) emit('doors-close');
      cab.evDoor = dcmd;
    }
    if (run && !cab.evRun) emit('depart');
    cab.evRun = run;
    if (at !== cab.evAt) { if (at !== 'between' && cab.evAt === 'between') emit('arrived'); cab.evAt = at; }
  }

  // Note: spoke cab physics: floor/roof (attach while riding), cab shell, tower wall with door, kiosk floor, shell, slots, hole guard and hatch.
  const cabRes = { rho: 0, normal: [0, 0, 0], surface: 'metal', platformId: '', attach: false, frame: null, up: null, velocity: null };
  function cabGround(p) {
    const cab = cabs[H.zone.nearestSpoke(geo.theta(p))];
    toLocalF(cab.frame, p, lp);
    // Note: an attached rider is carried with the substep's own frame; keep it on the floor whatever the numeric drift.
    const riding = H.player.attached === cab.id;
    if (!cabFloor(cab.frame, cab.n, p, lp, riding, cabRes)) return null;
    v3.copy(cabRes.normal, cab.n);
    // Note: 2 mm higher than the landing floor while riding, so the cab wins the ground tie and the rider attaches.
    if (cab.state === 'riding') cabRes.rho -= 0.002;
    cabRes.platformId = cab.id; cabRes.attach = cab.state === 'riding'; cabRes.frame = cab.frame; cabRes.up = cab.n; cabRes.velocity = cab.vel;
    return cabRes;
  }
  const hatchRes = { rho: RHO_KF, normal: [0, 0, 0], surface: 'metal' };
  function hatchGround(p) {
    const cab = cabs[H.zone.nearestSpoke(geo.theta(p))];
    if (cab.hatch > 0.5) return null;
    toLocalF(cab.kiosk, p, lp);
    if (lp[0] * lp[0] + lp[2] * lp[2] > KIOSK_R * KIOSK_R || lp[1] < -1.5 || lp[1] > 3) return null;
    geo.up(p, hatchRes.normal);
    return hatchRes;
  }
  const inSlot = (l) => { const d = Math.hypot(l[0], l[2]); return d > KIOSK_R - 0.05 && d < SLOT_R + 0.05 && Math.atan2(Math.abs(l[0]), Math.abs(l[2])) < SLOT_A; };
  // Note: kiosk floor paving (flush with a docked cab) and the kiosk roof top; the opening and slots are left to the cab and hatch.
  const kioskRes = { rho: 0, normal: [0, 0, 0], surface: 'stone' };
  function kioskGround(p) {
    const cab = cabs[H.zone.nearestSpoke(geo.theta(p))];
    toLocalF(cab.kiosk, p, lp);
    const d = Math.hypot(lp[0], lp[2]);
    if (d > K_EAVE || lp[1] < -1.5 || lp[1] > K_CAPTOP + 1.5) return null;
    if (lp[1] > (K_CEIL + K_ROOF) / 2) kioskRes.rho = RHO_GARDEN - (d < K_CAPR ? K_CAPTOP : K_ROOF);
    else if (d > K_RK + 0.25 || d < KIOSK_R || inSlot(lp)) return null;
    else kioskRes.rho = RHO_KF;
    geo.up(p, kioskRes.normal);
    return kioskRes;
  }
  function cabWalls(p, r) {
    const cab = cabs[H.zone.nearestSpoke(geo.theta(p))];
    toLocalF(cab.frame, p, lp);
    return cabShell(cab.frame, lp, r, 0, cab.door > 0.85 && cab.state === 'docked');
  }
  function towerWalls(p, r) {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < RHO_DECK - TOWER_TOP || rho > RHO_DECK + 1 || Math.abs(p[1]) > C.TOWER_R + 1) return null;
    const cab = cabs[H.zone.nearestSpoke(geo.theta(p))];
    toLocalF(cab.tower, p, lp);
    const d = Math.hypot(lp[0], lp[2]);
    // Note: deck well guard (ring cuts r 4.12 over the pit): keep walkers out while the cab is away from the deck.
    if (d < WELL_GUARD + r && cab.rhoF < RHO_DECK - 0.3 && !H.player.attached && lp[1] > -1 && lp[1] < TDOOR_H) {
      if (d < 1e-3) return pushOut(cab.tower, WELL_GUARD + r, 0, 0);
      const k = (WELL_GUARD + r - d) / d;
      return pushOut(cab.tower, lp[0] * k, 0, lp[2] * k);
    }
    if (Math.abs(d - C.TOWER_R) >= r || d < 1e-4) return null;
    const open = cab.towerDoor > 0.85 && lp[1] + H.player.height < TDOOR_H + 0.05 && Math.abs(M.angleDiff(Math.atan2(-lp[2], lp[0]), 0)) * C.TOWER_R < 1.3 - r * 0.3;
    if (open) return null;
    const k = ((d < C.TOWER_R ? C.TOWER_R - r : C.TOWER_R + r) - d) / d;
    return pushOut(cab.tower, lp[0] * k, 0, lp[2] * k);
  }
  // Note: kiosk roof slab (ceiling inside, eave and roof edge outside), rail slot guards and the open-hole guard.
  function kioskWalls(p, r, pl) {
    if (pl && pl.attached) return null;
    const cab = cabs[H.zone.nearestSpoke(geo.theta(p))];
    toLocalF(cab.kiosk, p, lp);
    const d = Math.hypot(lp[0], lp[2]), y0 = lp[1], y1 = y0 + H.player.height;
    if (d > K_EAVE + r + 0.5 || y1 < -2 || y0 > K_CAPTOP + 0.5) return null;
    let px = 0, py = 0, pz = 0;
    // Note: roof slab r < K_EAVE between K_CEIL and K_ROOF.
    if (y1 > K_CEIL && y0 < K_ROOF - 0.02) {
      if (d < K_EAVE) py = y0 < K_CEIL ? K_CEIL - y1 : (y0 > (K_CEIL + K_ROOF) / 2 ? K_ROOF - y0 : K_CEIL - y1);
      else if (d < K_EAVE + r) { const k = (K_EAVE + r - d) / d; px = lp[0] * k; pz = lp[2] * k; }
    }
    if (y0 < K_CEIL && y1 > -1.5 && d > ROUT - 0.1) {
      // Note: rail slots on local +-Z: capsule guard from KIOSK_R to SLOT_R, radius 0.6.
      for (const sz of [-1, 1]) {
        const zc = M.clamp(lp[2] * sz, KIOSK_R + 0.1, SLOT_R - 0.2), ex = lp[0] + px, ez = lp[2] + pz - zc * sz, e = Math.hypot(ex, ez), m = 0.6 + r;
        if (e < m && e > 1e-4) { const k = (m - e) / e; px += ex * k; pz += ez * k; }
      }
      // Note: open floor hole without a cab at the kiosk: keep walkers out.
      if (cab.hatch >= 0.3 && cab.rhoF > RHO_KF + 3.7) {
        const lx = lp[0] + px, lz = lp[2] + pz, dd = Math.hypot(lx, lz);
        if (dd < KIOSK_R + r) {
          if (dd < 1e-3) px += KIOSK_R + r;
          else { const k = (KIOSK_R + r - dd) / dd; px += lx * k; pz += lz * k; }
        }
      }
    }
    return pushOut(cab.kiosk, px, py, pz);
  }

  function drawCabPanel(cab) {
    return (ctx, w, h) => {
      const dest = cab.state === 'riding' ? cab.to : cab.at === 'deck' ? 'garden' : 'deck';
      const alt = RHO_DECK - cab.rhoF, g = cab.rhoF / RHO_DECK;
      const eta = cab.state === 'riding' ? (cab.phase === 'moving' ? Math.max(0, PROF.T - cab.time) : PROF.T) : 0;
      H.panel.drawStatus(ctx, w, h, {
        title: 'Spoke ' + cab.L,
        rows: [
          ['TO', dest === 'garden' ? 'HUB GARDEN' : 'RING DECK', '', true],
          ['ALTITUDE', alt.toFixed(0), 'm'],
          ['GRAVITY', g.toFixed(2), 'g'],
          ['SPEED', cab.v.toFixed(1), 'm/s'],
          ['CABIN', H.status.pressureKPa(cab.pivot).toFixed(1), 'kPa'],
          ['ARRIVAL', cab.state === 'riding' ? eta.toFixed(0) : '--', 's'],
        ],
      });
    };
  }

  function buildSpokeStatics(cab) {
    const mb = new H.MeshBuilder(16384);
    const th = cab.theta, t = cab.t;
    const P = (rho, a, y, out) => { geo.cyl(th, y, rho, out); out[0] += t[0] * a; out[2] += t[2] * a; return out; };
    mb.setColor(0xc9cdd2, 0.35).setMat(0.85, 0, 2, ZS);
    // Note: guide rails from the deck up through the kiosk rail slots to the kiosk roof, where a bracket ties them in.
    const rTop = RHO_GARDEN - K_CEIL + 0.02;
    for (const sy of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 24; i++) pts.push(P(RHO_DECK + 0.05 - (i / 24) * (RHO_DECK + 0.05 - rTop), 0, sy * RAIL_Y, [0, 0, 0]));
      mb.tube(pts, 0.11, 6);
      mb.pushTransform(geo.basis(P(rTop + 0.06, 0, sy * RAIL_Y, [0, 0, 0]), 0));
      mb.box([0, 0, 0], [0.3, 0.06, 0.3]);
      mb.popTransform();
    }
    // Note: speed-cue markers every 10 m on both rails (amber, white every 100 m).
    for (let d = 10; d < TRAVEL - 5; d += 10) {
      const rho = RHO_DECK - d, big = d % 100 === 0;
      mb.setColor(big ? 0xeaf4ff : 0xffa640, 0.4).setMat(0, big ? 0.9 : 0.6, 0, ZS);
      for (const sy of [-1, 1]) {
        const c = P(rho, 0, sy * (RAIL_Y - 0.14), [0, 0, 0]);
        mb.pushTransform(geo.basis(c, 0));
        mb.box([0, 0, 0], [big ? 0.5 : 0.25, 0.05, 0.04]);
        mb.popTransform();
      }
    }
    // Note: cab well under the kiosk floor opening, below the garden's yellow lip (top-to-bottom lathe profiles face the shaft axis): inner wall (broken at the slots), slot liners and yellow slot edges.
    mb.pushTransform(cab.kiosk);
    mb.setColor(0x4a5057, 0.45).setMat(0.8, 0, 2, ZG);
    for (const a0 of [-Math.PI / 2, Math.PI / 2]) mb.lathe([[KIOSK_R, -0.58], [KIOSK_R, -1.2]], 20, { phi0: a0 + SLOT_A, phiLen: Math.PI - 2 * SLOT_A });
    for (const sa of [-1, 1]) {
      const ac = sa * Math.PI / 2;
      mb.lathe([[SLOT_R, KFL - 0.02], [SLOT_R, -1.2]], 4, { phi0: ac - SLOT_A, phiLen: 2 * SLOT_A });
      for (const e of [-1, 1]) {
        const a = ac + e * SLOT_A, q0 = la(a, KIOSK_R, KFL - 0.02), q1 = la(a, SLOT_R, KFL - 0.02), q2 = la(a, SLOT_R, -1.2), q3 = la(a, KIOSK_R, -1.2);
        mb.quad(q0, q1, q2, q3); mb.quad(q3, q2, q1, q0);
      }
    }
    // Note: shaft liner from under the floor down through the soil to just past the hull mouth (structure's hull patch, r 5.95 at rho 360).
    const shaftR = SLOT_R + 0.1, shaftBot = -(C.SPHERE_OUTER - RHO_GARDEN) - 0.3;
    mb.setColor(0x3c4248, 0.5).setMat(0.7, 0, 2, ZG);
    mb.lathe([[shaftR, -1.2], [shaftR, shaftBot]], 40);
    for (const a0 of [-Math.PI / 2, Math.PI / 2]) mb.lathe([[KIOSK_R, -1.2], [shaftR, -1.2]], 20, { phi0: a0 + SLOT_A, phiLen: Math.PI - 2 * SLOT_A });
    mb.setColor(0xfff0d8, 0.4).setMat(0, 0.5, 0, ZG);
    for (const y of [-4, -7, -10, -13]) mb.lathe([[shaftR - 0.02, y + 0.06], [shaftR - 0.02, y - 0.06]], 40);
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, ZG);
    for (const sa of [-1, 1]) for (const e of [-1, 1]) {
      const a = sa * Math.PI / 2 + e * (SLOT_A + 0.012);
      mb.pushTransform(m4.fromRotY(m4.create(), a));
      mb.box([(KIOSK_R + SLOT_R) / 2, KFL + 0.004, 0], [(SLOT_R - KIOSK_R) / 2, 0.004, 0.05]);
      mb.popTransform();
    }
    mb.popTransform();
    H.render.addStatic({ mesh: mb.upload(), castShadow: false });
  }
  function buildYoke(ZS) {
    const mb = new H.MeshBuilder(2048);
    mb.setColor(0xbfc4c9, 0.35).setMat(0.85, 0, 2, ZS);
    const pts = [];
    for (let i = 0; i <= 24; i++) { const b = (i / 24) * Math.PI; pts.push([0, -HOOP_R * Math.sin(b), HOOP_R * Math.cos(b)]); }
    mb.tube(pts, 0.1, 8);
    for (const s of [-1, 1]) {
      mb.box([0, 0, s * (HOOP_R - 0.2)], [0.16, 0.16, 0.25]);
      mb.box([0, 0, s * (RAIL_Y - 0.3)], [0.5, 0.22, 0.22]);
      mb.setColor(0xff7a1a, 0.4).setMat(0, 0.2, 0, ZS);
      mb.box([0, 0, s * (HOOP_R + 0.1)], [0.2, 0.2, 0.05]);
      mb.setColor(0xbfc4c9, 0.35).setMat(0.85, 0, 2, ZS);
    }
    return mb.upload();
  }
  function buildHatchLeaf(sg) {
    const mb = new H.MeshBuilder(512);
    mb.setColor(0x6b7178, 0.45).setMat(0.8, 0, 2, ZG);
    // Note: half disc on the local +X (sg = 1) or -X side; lathe angles [-pi/2, pi/2] cover cos a >= 0.
    const phi0 = sg > 0 ? -Math.PI / 2 : Math.PI / 2;
    mb.lathe([[KIOSK_R + 0.02, KFL], [0.02, KFL]], 20, { phi0, phiLen: Math.PI });
    mb.lathe([[KIOSK_R + 0.02, KFL - 0.09], [KIOSK_R + 0.02, KFL]], 20, { phi0, phiLen: Math.PI });
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.05, 0, ZG);
    mb.box([sg * 0.06, KFL + 0.005, 0], [0.05, 0.01, KIOSK_R]);
    return mb.upload();
  }

  // ---------------------------------------------------------------- central lift
  const RIDE = C.CLIFT_RIDE;
  // Note: the station floor plate sits 0.025 m above the ground; the cab docks flush with it.
  const SFL = 0.025;
  const S_DOCK = Math.sqrt((RHO_GARDEN - SFL - HALF) ** 2 - C.CLIFT_OFFSET ** 2);
  const CA0 = -Math.PI / 2;
  // Note: node glass meets the shaft glass where the r = CLIFT_R tube pierces the r = CLIFT_NODE_R sphere.
  const NODE_S = Math.sqrt(C.CLIFT_NODE_R ** 2 - C.CLIFT_R ** 2), SHAFT_END = C.CLIFT_HALF - 3.9;
  const CG = {
    nodeS: NODE_S, shaftEnd: SHAFT_END, shaftR: C.CLIFT_R, nodeR: C.CLIFT_NODE_R, ribR: C.CLIFT_R + 0.08, ribT: 0.14, ribStep: 15,
    endRingR: C.CLIFT_R + 0.15, endRingT: 0.28, orangeR: C.CLIFT_R + 0.3, orangeT: 0.06, railR: C.CLIFT_R - 0.5, railT: 0.1,
    bandR: C.CLIFT_NODE_R + 0.1, eqT: 0.18, merT: 0.14, eqGapSin: 0.66, collarR0: 4.5, collarR1: C.CLIFT_R + 0.15, collarY: 3.45,
  };
  // Note: sightseeing profile: jerk-limited, vmax 8 m/s, 0.8 m/s2, crawl 1.5 m/s within +-40 m of the node.
  function centralProfile() {
    const A = RIDE.accel, J = 0.4, V = RIDE.vmax, Vc = RIDE.crawl, D = 2 * S_DOCK;
    const pieces = [];
    const r1 = sCurve(pieces, 0, V, A, J);
    const r2 = sCurve(null, V, Vc, A, J);
    const cruise = S_DOCK - RIDE.crawlHalf - r1 - r2;
    pieces.push([cruise / V, 0]);
    sCurve(pieces, V, Vc, A, J);
    pieces.push([(2 * RIDE.crawlHalf) / Vc, 0]);
    sCurve(pieces, Vc, V, A, J);
    pieces.push([cruise / V, 0]);
    sCurve(pieces, V, 0, A, J);
    return makeProfile(pieces, D);
  }
  const CPROF = centralProfile();
  const cpe = { s: 0, v: 0, a: 0 };
  // Note: node stop (X9): D_S is the distance a car at crawl speed needs to come to rest (reference start profile); the node-stop button is offered only before that point.
  const START_P = (() => { const pcs = []; const d = sCurve(pcs, 0, RIDE.crawl, RIDE.accel, 0.4); return makeProfile(pcs, d); })(), D_S = START_P.D;
  const spe = { s: 0, v: 0, a: 0 };
  const cab = {
    mode: 'main', nodeStop: false, t2: 0, s: -S_DOCK, v: 0, dir: 1, state: 'docked', phase: '', at: 0, door: 0, doorTarget: 0, queued: false, time: 0,
    boardT: null, wasInside: false, lastAt: 'a', nearT: null, evDoor: 'off', evRun: false, evAt: 'a',
    frame: m4.create(), prevFrame: m4.create(), rframe: m4.create(), up: [0, 1, 0], vel: [0, 0, 0], floor: [0, 0, 0], prevFloor: [0, 0, 0], ax: [0, 0, 0],
  };
  const stations = [0, 1].map(() => ({ basis: m4.create(), pos: [0, 0, 0], door: 0 }));
  const XY = [0, 1, 0], Zc = [0, 0, 0];
  function centralPose() {
    geo.cliftPoint(cab.s, cab.ax);
    geo.up(cab.ax, cab.up);
    v3.addScaled(cab.floor, cab.ax, cab.up, -HALF);
    v3.cross(Zc, XY, cab.up);
    m4.fromBasis(cab.frame, XY, cab.up, Zc, cab.floor, 1);
  }
  function snapCentral() { cab.prevFrame.set(cab.frame); v3.copy(cab.prevFloor, cab.floor); cab.rframe.set(cab.frame); }
  const progressOf = (s, dir) => (dir > 0 ? s + S_DOCK : S_DOCK - s);
  function cevt(state) {
    const near = H.player.attached === 'central-lift' || v3.distSq(H.player.pos, cab.floor) < 900;
    H.events.emit('elevator', { state, spoke: 'central', speed: cab.v, rho: Math.hypot(cab.ax[0], cab.ax[2]), dir: cab.dir, s: cab.s, near });
  }
  // Note: central car state from the machine: docked at a station, holding at the node (doors may open there), or riding.
  function centralState(L, at) {
    const tgt = L.target, m = L.m;
    if (m.v > 0) cab.dir = 1; else if (m.v < 0) cab.dir = -1; else if (tgt === 'b') cab.dir = 1; else if (tgt === 'a') cab.dir = -1;
    if (at === 'node' && (tgt === 'none' || tgt === 'node')) { cab.state = 'riding'; cab.phase = 'hold'; cab.mode = 'hold'; return; }
    if (at !== 'between' && (tgt === 'none' || tgt === at)) { cab.state = 'docked'; cab.phase = ''; cab.mode = 'main'; cab.at = at === 'b' ? 1 : 0; return; }
    cab.state = 'riding'; cab.mode = 'main';
    cab.phase = m.v !== 0 || m.brake < 0.999 ? 'moving' : at === 'node' ? 'holdclose' : 'closing';
  }
  function stepCentral(h) {
    cab.prevFrame.set(cab.frame); v3.copy(cab.prevFloor, cab.floor);
    const L = liftOf('central');
    if (!L) { v3.set(cab.vel, 0, 0, 0); return; }
    const m = L.m;
    cab.s = m.x - S_DOCK; cab.v = Math.abs(m.v); cab.time = m.time;
    cab.nodeStop = L.target === 'node' || called('central', 'node');
    centralState(L, LB().at(L));
    centralPose();
    v3.sub(cab.vel, cab.floor, cab.prevFloor); v3.scale(cab.vel, cab.vel, 1 / h);
  }
  const cres = { rho: 0, normal: [0, 0, 0], surface: 'metal', platformId: 'central-lift', attach: false, frame: cab.frame, up: cab.up, velocity: cab.vel };
  function cliftGround(p) {
    toLocalF(cab.frame, p, lp);
    const riding = H.player.attached === 'central-lift';
    if (!cabFloor(cab.frame, cab.up, p, lp, riding, cres)) return null;
    v3.copy(cres.normal, cab.up);
    cres.attach = cab.state === 'riding';
    if (cres.attach) cres.rho -= 0.002;
    return cres;
  }
  function cliftWalls(p, r) {
    toLocalF(cab.frame, p, lp);
    return cabShell(cab.frame, lp, r, CA0, cab.door > 0.85 && (cab.state === 'docked' || cab.phase === 'hold'));
  }
  const cabNearStation = (e) => (e === 1 ? cab.s > S_DOCK - 6 : cab.s < -S_DOCK + 6);
  // Note: station glass wall (full height, door gap when open), roof slab over the ring and the shaft collar; the cab itself handles r < collarR0.
  function stationWalls(p, r, pl) {
    if (pl && pl.attached) return null;
    for (let e = 0; e < 2; e++) {
      const st = stations[e];
      toLocalF(st.basis, p, lp);
      const d = Math.hypot(lp[0], lp[2]), y0 = lp[1], y1 = y0 + H.player.height;
      if (d > 9.5 || y1 < -1 || y0 > 5) continue;
      let px = 0, py = 0, pz = 0;
      if (y0 < CG.collarY && y1 > -0.3 && Math.abs(d - 7.5) < r && d > 1e-4) {
        const gap = st.door > 0.85 && y1 < 2.95 && Math.abs(M.angleDiff(Math.atan2(-lp[2], lp[0]), 0)) * 7.5 < 1.2 - r * 0.3;
        if (!gap) { const k = ((d < 7.5 ? 7.5 - r : 7.5 + r) - d) / d; px = lp[0] * k; pz = lp[2] * k; }
      }
      if (y1 > CG.collarY && y0 < 3.78 && d < 8.4 + r && !(d < RIN && cabNearStation(e))) {
        if (d < 8.4) py = y0 < CG.collarY ? CG.collarY - y1 : (y0 > (CG.collarY + 3.8) / 2 ? 3.8 - y0 : CG.collarY - y1);
        else { const k = (8.4 + r - d) / d; px += lp[0] * k; pz += lp[2] * k; }
      }
      const w = pushOut(st.basis, px, py, pz);
      if (w) return w;
    }
    return null;
  }
  // Note: station floor plate (flush with the docked cab) and the station roof top.
  const stRes = { rho: 0, normal: [0, 0, 0], surface: 'metal' }, stUp = [0, 0, 0];
  function stationGround(p) {
    for (let e = 0; e < 2; e++) {
      const st = stations[e];
      toLocalF(st.basis, p, lp);
      const d = Math.hypot(lp[0], lp[2]);
      if (d > 8.4 || lp[1] < -1.5 || lp[1] > 5.3) continue;
      const up = stUp; up[0] = st.basis[4]; up[1] = st.basis[5]; up[2] = st.basis[6];
      if (lp[1] > (CG.collarY + 3.8) / 2) { if (d < CG.collarR0) continue; stRes.rho = Math.hypot(p[0] - up[0] * (lp[1] - 3.8), p[2] - up[2] * (lp[1] - 3.8)); }
      else if (d > 7.9 || d < CAB_R + 0.05) continue;
      else stRes.rho = Math.hypot(p[0] - up[0] * (lp[1] - SFL), p[2] - up[2] * (lp[1] - SFL));
      v3.copy(stRes.normal, up);
      return stRes;
    }
    return null;
  }
  // Note: shaft glass (r = CLIFT_R, both sides) and node glass (r = CLIFT_NODE_R outside the two shaft openings).
  const sq = [0, 0, 0];
  function shaftWalls(p, r) {
    const m = C.CLIFT_MID, u = C.CLIFT_DIR;
    const dx = p[0] - m[0], dy = p[1] - m[1], dz = p[2] - m[2];
    const s = dx * u[0] + dy * u[1] + dz * u[2], as = Math.abs(s);
    if (as > SHAFT_END + 0.5) return null;
    sq[0] = dx - u[0] * s; sq[1] = dy - u[1] * s; sq[2] = dz - u[2] * s;
    const q = Math.hypot(sq[0], sq[1], sq[2]);
    if (as >= NODE_S && as <= SHAFT_END && Math.abs(q - C.CLIFT_R) < r && q > 1e-4) {
      const k = ((q < C.CLIFT_R ? C.CLIFT_R - r : C.CLIFT_R + r) - q) / q;
      push[0] = sq[0] * k; push[1] = sq[1] * k; push[2] = sq[2] * k;
      return push;
    }
    const dist = Math.hypot(dx, dy, dz), R = C.CLIFT_NODE_R;
    if (Math.abs(dist - R) < r && q > (C.CLIFT_R / R) * dist && dist > 1e-4) {
      const k = ((dist < R ? R - r : R + r) - dist) / dist;
      push[0] = dx * k; push[1] = dy * k; push[2] = dz * k;
      return push;
    }
    return null;
  }
  function cliftInside(p) {
    toLocalF(cab.frame, p, lp);
    return lp[0] * lp[0] + lp[2] * lp[2] < (CAB_R - 0.2) ** 2 && lp[1] > -0.6 && lp[1] < CAB_H;
  }
  function nearStation(p) {
    for (let e = 0; e < 2; e++) { const q = stations[e].pos; if (v3.dist(p, q) < 14) return e; }
    return -1;
  }
  // Note: once per frame: car load, station and node presence detectors, the zero-g presence and the node-clear timer, station doors through the door clutch, car events.
  function updateClift(dt) {
    const L = liftOf('central');
    if (!L) return;
    const pl = H.player, inside = cliftInside(pl.pos), ne = nearStation(pl.pos), m = L.m, B = LB(), at = B.at(L), t = H.ops ? H.ops.clock.t : 0;
    const docked = cab.state === 'docked' || cab.phase === 'hold';
    if (!inside) cab.boardT = null; else if (!cab.wasInside && docked) cab.boardT = t;
    if (cab.lastAt !== at && at !== 'between' && inside) cab.boardT = null;
    cab.wasInside = inside; cab.lastAt = at;
    const fl = pl.floating, atNode = fl === 'node' || fl === 'pod-node';
    const landing = !inside && ((at === 'a' && ne === 0) || (at === 'b' && ne === 1) || (at === 'node' && atNode));
    if (inside || fl || v3.dist(pl.pos, C.CLIFT_MID) < 30) cab.nearT = t;
    B.sense('central', { inside, boardT: cab.boardT, landing, zeroG: !!fl, nearT: cab.nearT });
    cab.door = m.door;
    cab.doorTarget = m.cmd.door === 'open' ? 1 : 0;
    for (let e = 0; e < 2; e++) stations[e].door = (e === 0 ? m.x < 0.2 : m.x > m.D - 0.2) ? m.door : 0;
    carEvents(cab, m, at, (st) => cevt(st));
  }
  function drawCliftPanel(ctx, w, h) {
    const rho = Math.hypot(cab.ax[0], cab.ax[2]);
    const roll = Math.acos(M.clamp(-cab.s / S_DOCK, -1, 1)) / DEG;
    H.panel.drawStatus(ctx, w, h, {
      title: 'Central lift',
      rows: [
        ['TO', (cab.state === 'riding' ? cab.dir > 0 : cab.at === 0) ? 'STATION B' : 'STATION A', '', true],
        ['NODE', Math.abs(cab.s).toFixed(0), 'm'],
        ['GRAVITY', (rho / RHO_DECK).toFixed(3), 'g'],
        ['SPEED', cab.v.toFixed(1), 'm/s'],
        ['ROLL', (cab.dir > 0 || cab.state !== 'riding' ? roll : 180 - roll).toFixed(0), '°'],
        ['CABIN', H.status.pressureKPa('garden').toFixed(1), 'kPa'],
      ],
    });
  }
  function buildCentralStatics() {
    const h = C.CLIFT_HALF, u = C.CLIFT_DIR, MID = C.CLIFT_MID;
    const side = v3.cross([0, 0, 0], u, XY);
    const ring = (s, a, r, out) => {
      const p = geo.cliftPoint(s, out);
      const c = Math.cos(a) * r, sn = Math.sin(a) * r;
      out[0] = p[0] + side[0] * c; out[1] = sn; out[2] = p[2] + side[2] * c;
      return out;
    };
    const sEnd = SHAFT_END, node = NODE_S;
    for (const [s0, s1] of [[-sEnd, -node], [node, sEnd]]) {
      const g = new H.MeshBuilder(2048);
      g.surface(24, 30, (uu, vv, o) => ring(s0 + (s1 - s0) * vv, uu * TAU, C.CLIFT_R, o), { wrapU: true });
      const a = g.toArrays();
      H.glass.add({ positions: a.positions, normals: a.normals, bounds: a.bounds, tint: AQUA, opacity: 0.06, zone: ZG });
    }
    // Note: node glass sphere with openings where the shaft enters (polar angle from the shaft axis in [a0, pi - a0]).
    const R = C.CLIFT_NODE_R, pa0 = Math.asin(C.CLIFT_R / R), na = nodeGlass(u, side, MID, R, pa0);
    H.glass.add({ positions: na.positions, normals: na.normals, bounds: na.bounds, tint: AQUA, opacity: 0.05, zone: ZG });
    const mb = new H.MeshBuilder(32768);
    mb.setColor(0xd7dade, 0.35).setMat(0.85, 0, 2, ZG);
    for (let s = -Math.floor(sEnd / CG.ribStep) * CG.ribStep; s <= sEnd + 0.01; s += CG.ribStep) {
      if (Math.abs(s) < node + 1 || Math.abs(s) > sEnd) continue;
      const pts = [];
      for (let a = 0; a < 20; a++) pts.push(ring(s, (a / 20) * TAU, CG.ribR, [0, 0, 0]));
      mb.tube(pts, CG.ribT, 5, { closed: true });
    }
    for (const s of [-sEnd, sEnd, -node, node]) {
      const pts = [];
      for (let a = 0; a < 24; a++) pts.push(ring(s, (a / 24) * TAU, CG.endRingR, [0, 0, 0]));
      mb.tube(pts, CG.endRingT, 6, { closed: true });
    }
    // Note: guide rails at 90/210/330 degrees keep the door side of both stations clear.
    for (const a of [Math.PI / 2, Math.PI / 2 + TAU / 3, Math.PI / 2 + 2 * TAU / 3]) mb.tube([ring(-h, a, CG.railR, [0, 0, 0]), ring(h, a, CG.railR, [0, 0, 0])], CG.railT, 5);
    // Note: node equator band (y = 0 plane) in two arcs that stop at the shaft collars, and a meridian band around the axis.
    const b0 = Math.asin(CG.eqGapSin), bR = CG.bandR;
    for (const c0 of [0, Math.PI]) {
      const arc = [];
      for (let i = 0; i <= 20; i++) {
        const b = c0 + b0 + (i / 20) * (Math.PI - 2 * b0);
        arc.push([MID[0] + (u[0] * Math.cos(b) + side[0] * Math.sin(b)) * bR, 0, MID[2] + (u[2] * Math.cos(b) + side[2] * Math.sin(b)) * bR]);
      }
      mb.tube(arc, CG.eqT, 6);
    }
    // Note: the meridian band stops on the pod collar flange at the -Y pole.
    const mer = [], mg = Math.asin(FLANGE_R / bR) + 0.01;
    for (let a = 0; a <= 48; a++) {
      const b = 1.5 * Math.PI + mg + (a / 48) * (TAU - 2 * mg);
      mer.push([MID[0] + side[0] * Math.cos(b) * bR, Math.sin(b) * bR, MID[2] + side[2] * Math.cos(b) * bR]);
    }
    mb.tube(mer, CG.merT, 6);
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.6, 0, ZG);
    for (const s of [-node - 0.6, node + 0.6]) {
      const pts = [];
      for (let a = 0; a < 24; a++) pts.push(ring(s, (a / 24) * TAU, CG.orangeR, [0, 0, 0]));
      mb.tube(pts, CG.orangeT, 5, { closed: true });
    }
    // Note: ground stations (glass wall with a +t door, steel posts, roof annulus, shaft collar ring, floor plate).
    const gs = new H.MeshBuilder(512);
    for (let e = 0; e < 2; e++) {
      const st = stations[e];
      mb.pushTransform(st.basis);
      mb.setColor(0x8e959c, 0.5).setMat(0.7, 0, 2, ZG);
      mb.lathe([[7.9, SFL], [CAB_R + 0.05, SFL]], 48);
      mb.setColor(0xe8ebee, 0.35).setMat(0.6, 0, 3, ZG);
      mb.lathe([[8.4, 3.45], [8.4, 3.8]], 48);
      mb.lathe([[8.4, 3.8], [6.15, 3.8]], 48);
      mb.lathe([[6.15, 3.45], [8.4, 3.45]], 48);
      mb.lathe([[6.15, 3.8], [6.15, 3.45]], 48);
      // Note: collar ring closing the shaft bottom around the cab (clear of the cab rim along the chord, see CG.collarR0).
      mb.setColor(0xd4d8dc, 0.3).setMat(0.85, 0, 2, ZG);
      mb.lathe([[CG.collarR1, CG.collarY + 0.16], [CG.collarR0, CG.collarY + 0.16]], 48);
      mb.lathe([[CG.collarR0, CG.collarY], [CG.collarR1, CG.collarY]], 48);
      mb.lathe([[CG.collarR0, CG.collarY + 0.16], [CG.collarR0, CG.collarY]], 48);
      mb.setColor(0xff7a1a, 0.4).setMat(0, 0.35, 0, ZG);
      mb.lathe([[8.42, 3.52], [8.42, 3.6]], 48);
      mb.lathe([[CG.collarR0 - 0.005, CG.collarY + 0.04], [CG.collarR0 - 0.005, CG.collarY + 0.1]], 48, { flip: true });
      mb.setColor(0xd4d8dc, 0.3).setMat(0.85, 0, 2, ZG);
      for (let i = 0; i < 10; i++) { const a = 0.26 + (i / 10) * (TAU - 0.52); mb.box(la(a, 7.5, 1.73), [0.08, 1.73, 0.08]); }
      for (const sg of [-1, 1]) mb.box(la(sg * 0.175, 7.5, 1.73), [0.1, 1.73, 0.1]);
      mb.lathe([[7.55, 2.9], [7.55, 3.45]], 6, { phi0: -0.17, phiLen: 0.34 });
      mb.popTransform();
      gs.pushTransform(st.basis);
      gs.lathe([[7.5, 0], [7.5, 3.45]], 40, { phi0: 0.165, phiLen: TAU - 0.33 });
      gs.lathe([[7.5, 2.9], [7.5, 3.45]], 4, { phi0: -0.165, phiLen: 0.33 });
      gs.popTransform();
    }
    const ga = gs.toArrays();
    H.glass.add({ positions: ga.positions, normals: ga.normals, bounds: ga.bounds, tint: AQUA, opacity: 0.07, zone: ZG });
    H.render.addStatic({ mesh: mb.upload(), castShadow: true });
  }

  // ---------------------------------------------------------------- zero-g spaces: node handrails (X9), transfer pod and spindle cupola (X2)
  // Note: node frame: s along the chord (CLIFT_DIR), a along NSIDE (= toward the spin axis at the node), b along world Y.
  const NMID = C.CLIFT_MID, NU = C.CLIFT_DIR, NSIDE = v3.cross([0, 0, 0], C.CLIFT_DIR, [0, 1, 0]), NODE_R = C.CLIFT_NODE_R;
  const nodePt = (s, a, b, out = [0, 0, 0]) => { out[0] = NMID[0] + NU[0] * s + NSIDE[0] * a; out[1] = b; out[2] = NMID[2] + NU[2] * s + NSIDE[2] * a; return out; };
  // Note: node rails ride 0.67 m inside the glass; the transfer-pod collar pierces the node's -Y pole (flange out to FLANGE_R).
  const RAIL_RR = 9.3, RAIL_T = 0.035, GLASS_IN = NODE_R - 0.03, FLANGE_R = 2.4, HATCH_RING = 1.45, CAP_S = NODE_S + 1.2;
  // Note: pod-local frame (+Y toward the hatch): floor y 0, hatch plate 2.8..3.0, collar r HATCH_R up to 3.6 (flush with the node glass collar / cupola floor).
  const POD_R = 1.05, POD_RO = 1.22, POD_L = 2.8, HATCH_R = 0.8, COLLAR_TOP = 3.6, POD_B0 = -13.2;
  // Note: cupola-local frame (+Y outward from the spindle axis): floor y 0, drum r CUP_R to CUP_H, dome sphere r CUP_D about (0, CUP_H, 0).
  const CUP_R = 2.8, CUP_H = 3.2, CUP_D = 2.9, CUP_RO = 3.0;
  const CUP_PLACE = m4.fromBasis(m4.create(), [1, 0, 0], [0, 0, 1], [0, -1, 0], [0, CUP_Y, 18]);
  const POD_CUP_PLACE = m4.multiply(m4.create(), CUP_PLACE, m4.fromTranslation(m4.create(), [0, -COLLAR_TOP, 0]));
  const POD_NODE_FRAME = m4.fromBasis(m4.create(), NU, [0, 1, 0], NSIDE, nodePt(0, 0, POD_B0));
  const ZX = C.ZONE_EXTERIOR, NE = H.mat.FLAG.NIGHT_EMISSIVE;

  // Note: rail polylines -> flat segment lists with a bounding sphere; railDist returns the distance from p to the nearest rail and writes that point.
  function makeRail(pts, closed) {
    const n = pts.length + (closed ? 1 : 0), a = new Float64Array(n * 3), c = [0, 0, 0];
    for (let i = 0; i < n; i++) { const q = pts[i % pts.length]; a[i * 3] = q[0]; a[i * 3 + 1] = q[1]; a[i * 3 + 2] = q[2]; v3.addScaled(c, c, q, 1 / n); }
    let r = 0;
    for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(a[i * 3] - c[0], a[i * 3 + 1] - c[1], a[i * 3 + 2] - c[2]));
    return { a, n, c, r, pts, closed };
  }
  function railDist(rails, p, out, best) {
    for (let k = 0; k < rails.length; k++) {
      const R = rails[k];
      if (Math.hypot(p[0] - R.c[0], p[1] - R.c[1], p[2] - R.c[2]) - R.r > best) continue;
      const a = R.a;
      for (let i = 0; i + 1 < R.n; i++) {
        const o = i * 3, ax = a[o], ay = a[o + 1], az = a[o + 2], dx = a[o + 3] - ax, dy = a[o + 4] - ay, dz = a[o + 5] - az;
        const l2 = dx * dx + dy * dy + dz * dz, t = l2 > 0 ? M.clamp(((p[0] - ax) * dx + (p[1] - ay) * dy + (p[2] - az) * dz) / l2, 0, 1) : 0;
        const qx = ax + dx * t, qy = ay + dy * t, qz = az + dz * t, d = Math.hypot(p[0] - qx, p[1] - qy, p[2] - qz);
        if (d < best) { best = d; out[0] = qx; out[1] = qy; out[2] = qz; }
      }
    }
    return best;
  }
  // Note: rail tubes with standoff brackets every `step` points toward foot(p) (a surface point); feet get a small pad.
  function drawRails(mb, rails, foot, step, color) {
    const q = [0, 0, 0];
    for (const R of rails) {
      mb.setColor(color, 0.35).setMat(0.2, 0.02, 0, mb.matb[3]);
      mb.tube(R.pts, RAIL_T, 6, { closed: R.closed });
      if (!foot) continue;
      mb.setColor(0x9aa1a8, 0.4).setMat(0.85, 0, 2, mb.matb[3]);
      for (let i = R.closed ? 0 : 1; i < R.pts.length - (R.closed ? 0 : 1); i += step) {
        const p = R.pts[i];
        if (!foot(p, q)) continue;
        mb.tube([p, q], 0.016, 4);
        const d = v3.sub([0, 0, 0], q, p), l = v3.len(d);
        if (l > 1e-3) mb.tube([v3.addScaled([0, 0, 0], q, d, -0.04 / l), v3.addScaled([0, 0, 0], q, d, 0.005 / l)], 0.045, 8);
      }
    }
  }
  // Note: sphere of radius rs at radial distance d / height y against a floor plate at y = y0 facing `dir` (+1 up, -1 down) with a hole of radius rh (open) and a collar tube below/above it; fills pz[0] radial, pz[1] vertical push.
  function plateHole(d, y, y0, dir, rh, open, rs, pz) {
    pz[0] = 0; pz[1] = 0;
    const h = (y - y0) * dir;
    if (open && d < rh) {
      if (h < 0 && d > rh - rs) pz[0] = rh - rs - d;
      else if (h >= 0 && h < rs && d > rh - rs) {
        const ex = d - rh, e = Math.hypot(ex, h);
        if (ex > 0 && e < rs) { pz[0] = ex / e * (rs - e); pz[1] = h / e * (rs - e) * dir; }
      }
      return;
    }
    if (h < rs && h > -0.5) {
      if (open && d - rh < rs && h < 0) { pz[0] = rh - rs - d; return; }
      if (open && d - rh < rs) { const ex = d - rh, e = Math.hypot(ex, h); if (e < rs) { pz[0] = ex / e * (rs - e); pz[1] = h / e * (rs - e) * dir; } return; }
      pz[1] = (rs - h) * dir;
    }
  }
  // Note: sphere against a solid of revolution given as an annulus [rIn, rOut] x [y0, y1] in the (radial, y) half plane; returns false when clear, else fills pz.
  function annulusPush(d, y, rIn, rOut, y0, y1, rs, pz) {
    const cd = M.clamp(d, rIn, rOut), cy = M.clamp(y, y0, y1), ed = d - cd, ey = y - cy, e = Math.hypot(ed, ey);
    if (e >= rs) return false;
    if (e > 1e-6) { pz[0] = ed / e * (rs - e); pz[1] = ey / e * (rs - e); return true; }
    let best = rOut + rs - d; pz[0] = best; pz[1] = 0;
    if (rIn > 0 && d - rIn + rs < best) { best = d - rIn + rs; pz[0] = -best; }
    if (y - y0 + rs < best) { best = y - y0 + rs; pz[0] = 0; pz[1] = -best; }
    if (y1 - y + rs < best) { pz[0] = 0; pz[1] = y1 - y + rs; }
    return true;
  }

  // ---- node rails (world coordinates)
  const nodeRails = (() => {
    const L = [], ring = (s0, r, a0, a1, n, closed) => { const pts = []; for (let i = 0; i <= n - (closed ? 1 : 0); i++) { const f = a0 + (a1 - a0) * i / n; pts.push(nodePt(s0, r * Math.cos(f), r * Math.sin(f))); } return makeRail(pts, closed); };
    const gap = Math.asin(HATCH_RING / RAIL_RR), sM = Math.sqrt(RAIL_RR * RAIL_RR - 7 * 7), th0 = Math.acos(7 / RAIL_RR);
    // Note: waist ring (s = 0) broken over the pod hatch, two latitude rings and the two shaft-mouth rings.
    const w = ring(0, RAIL_RR, -Math.PI / 2 + gap, 1.5 * Math.PI - gap, 56, false);
    w.pts.unshift(nodePt(0, HATCH_RING, -RAIL_RR)); w.pts.push(nodePt(0, -HATCH_RING, -RAIL_RR)); L.push(makeRail(w.pts, false));
    for (const s0 of [-4.5, 4.5]) L.push(ring(s0, Math.sqrt(RAIL_RR * RAIL_RR - s0 * s0), 0, TAU, 48, true));
    for (const s0 of [-7, 7]) L.push(ring(s0, sM, 0, TAU, 36, true));
    // Note: great-circle arcs mouth to mouth: equator (b = 0) on both sides and the vertical pair (the lower one ends on the hatch ring).
    const arc = (fn, t0, t1, n) => { const pts = []; for (let i = 0; i <= n; i++) pts.push(fn(t0 + (t1 - t0) * i / n)); return pts; };
    for (const sg of [-1, 1]) L.push(makeRail(arc((t) => nodePt(RAIL_RR * Math.cos(t), sg * RAIL_RR * Math.sin(t), 0), th0, Math.PI - th0, 24), false));
    L.push(makeRail(arc((t) => nodePt(RAIL_RR * Math.cos(t), 0, RAIL_RR * Math.sin(t)), th0, Math.PI - th0, 24), false));
    const g2 = Math.asin(HATCH_RING / RAIL_RR);
    for (const [t0, t1, end] of [[th0, Math.PI / 2 - g2, [HATCH_RING, 0, -RAIL_RR]], [Math.PI - th0, Math.PI / 2 + g2, [-HATCH_RING, 0, -RAIL_RR]]]) {
      const pts = arc((t) => nodePt(RAIL_RR * Math.cos(t), 0, -RAIL_RR * Math.sin(t)), t0, t1, 12);
      pts.push(nodePt(end[0], end[1], end[2]));
      L.push(makeRail(pts, false));
    }
    // Note: hatch ring around the pod collar.
    const hr = [];
    for (let i = 0; i < 24; i++) { const f = i / 24 * TAU; hr.push(nodePt(HATCH_RING * Math.cos(f), HATCH_RING * Math.sin(f), -RAIL_RR)); }
    L.push(makeRail(hr, true));
    return L;
  })();
  // Note: the collar coaming (the yellow lip at the collar top) is a handhold too, so a floater can pull into the collar hand over hand (grip only; its collider is the collar annulus).
  const coamingRails = (() => { const pts = []; for (let i = 0; i < 20; i++) { const f = i / 20 * TAU; pts.push(nodePt(0.9 * Math.cos(f), 0.9 * Math.sin(f), POD_B0 + COLLAR_TOP + 0.02)); } return [makeRail(pts, true)]; })();
  // Note: the three cab guide rails where they cross the node double as handholds (their collider is in nodeBars).
  const guideRails = [Math.PI / 2, Math.PI / 2 + TAU / 3, Math.PI / 2 + 2 * TAU / 3].map((a) => makeRail([nodePt(-CAP_S - 0.6, Math.cos(a) * CG.railR, Math.sin(a) * CG.railR), nodePt(CAP_S + 0.6, Math.cos(a) * CG.railR, Math.sin(a) * CG.railR)], false));
  // Note: central cab rails (cab-local): inner handrail and two exterior grab bars beside the door.
  const cabRails = (() => {
    const inner = [];
    for (let i = 0; i <= 40; i++) inner.push(la(CA0 + DOOR_HA + 0.25 + (i / 40) * (TAU - 2 * DOOR_HA - 0.5), CAB_R - 0.24, 1.0));
    const L = [makeRail(inner, false)];
    for (const sg of [-1, 1]) {
      L.push(makeRail([la(CA0 + sg * (DOOR_HA + 0.03), ROUT + 0.09, 0.4), la(CA0 + sg * (DOOR_HA + 0.03), ROUT + 0.09, 2.25)], false));
      L.push(makeRail([la(CA0 + sg * (DOOR_HA + 0.02), CAB_R - 0.05, 0.2), la(CA0 + sg * (DOOR_HA + 0.02), CAB_R - 0.05, 2.35)], false));
    }
    return L;
  })();
  // ---- pod rails (pod-local)
  const podRails = (() => {
    const L = [];
    for (let k = 0; k < 3; k++) { const a = k * TAU / 3; L.push(makeRail([la(a, 0.86, 0.35), la(a, 0.86, 2.45)], false)); }
    for (const y of [0.25, 2.6]) { const pts = []; for (let i = 0; i < 20; i++) pts.push(la(i / 20 * TAU, 0.86, y)); L.push(makeRail(pts, true)); }
    return L;
  })();
  // ---- cupola rails (cupola-local)
  const cupRails = (() => {
    const L = [], RR = 2.5, top = 35 * DEG;
    for (const y of [1.2, 2.7]) { const pts = []; for (let i = 0; i < 36; i++) pts.push(la(i / 36 * TAU, RR, y)); L.push(makeRail(pts, true)); }
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 6 + k * TAU / 3, pts = [la(a, RR, 0.4), la(a, RR, 1.1), la(a, RR, 1.8), la(a, RR, 2.5)];
      for (let i = 0; i <= 10; i++) { const t = Math.PI / 2 - (Math.PI / 2 - top) * i / 10; pts.push(la(a, RR * Math.sin(t), CUP_H + RR * Math.cos(t))); }
      L.push(makeRail(pts, false));
    }
    const pts = [];
    for (let i = 0; i < 24; i++) pts.push(la(i / 24 * TAU, RR * Math.sin(top), CUP_H + RR * Math.cos(top)));
    L.push(makeRail(pts, true));
    // Note: foot bar beside the floor hatch.
    L.push(makeRail([la(-0.5, 1.4, 0.12), la(0.5, 1.4, 0.12)], false));
    return L;
  })();

  // ---- float-mode bar colliders (fix 11:20): rails, bands and rings as capsules; a bar mounted on a wall (out = toward the mount) also fences the gap behind it, so no body part slips between bar and wall.
  // Note: segs stride 10 = [ax, ay, az, bx, by, bz, t, ox, oy, oz]; chunks of <= 8 segments carry a bounding sphere and their polyline group.
  function makeBars(defs) {
    const segs = [], chunks = [];
    defs.forEach((d, g) => {
      const n = d.pts.length, m = d.closed ? n : n - 1, o = [0, 0, 0], mid = [0, 0, 0];
      for (let i0 = 0; i0 < m; i0 += 8) {
        const i1 = Math.min(m, i0 + 8), s0 = segs.length / 10, c = [0, 0, 0];
        for (let i = i0; i < i1; i++) {
          const a = d.pts[i], b = d.pts[(i + 1) % n];
          v3.lerp(mid, a, b, 0.5);
          if (!d.out || !d.out(mid, o)) v3.set(o, 0, 0, 0);
          segs.push(a[0], a[1], a[2], b[0], b[1], b[2], d.t, o[0], o[1], o[2]);
          v3.addScaled(c, c, mid, 1 / (i1 - i0));
        }
        let r = 0;
        for (let i = i0; i <= i1; i++) r = Math.max(r, v3.dist(c, d.pts[i % n]));
        chunks.push({ s0, s1: segs.length / 10, c, r: r + d.t, g });
      }
    });
    return { segs: new Float64Array(segs), chunks };
  }
  // Note: sphere (centre p, radius rs) against a bar set; adds the deepest push per polyline into acc; returns true when anything touched.
  const bq = [0, 0, 0];
  function barPush(B, p, rs, acc) {
    const S = B.segs, CH = B.chunks;
    let hit = false, g = -1, best = 0, bx = 0, by = 0, bz = 0;
    for (let k = 0; k < CH.length; k++) {
      const ch = CH[k];
      if (ch.g !== g) { if (best > 0) { acc[0] += bx; acc[1] += by; acc[2] += bz; hit = true; } g = ch.g; best = 0; }
      const cx = p[0] - ch.c[0], cy = p[1] - ch.c[1], cz = p[2] - ch.c[2], rr = ch.r + rs;
      if (cx * cx + cy * cy + cz * cz > rr * rr) continue;
      for (let i = ch.s0; i < ch.s1; i++) {
        const o = i * 10, ax = S[o], ay = S[o + 1], az = S[o + 2], dx = S[o + 3] - ax, dy = S[o + 4] - ay, dz = S[o + 5] - az, R = rs + S[o + 6];
        const l2 = dx * dx + dy * dy + dz * dz, u = l2 > 0 ? M.clamp(((p[0] - ax) * dx + (p[1] - ay) * dy + (p[2] - az) * dz) / l2, 0, 1) : 0;
        const ex = p[0] - ax - dx * u, ey = p[1] - ay - dy * u, ez = p[2] - az - dz * u;
        const ox = S[o + 7], oy = S[o + 8], oz = S[o + 9], eo = ex * ox + ey * oy + ez * oz;
        if (eo > 0 && (ox || oy || oz)) {
          // Note: behind a wall-mounted bar: out sideways or back in front, whichever is shorter.
          const lx = ex - ox * eo, ly = ey - oy * eo, lz = ez - oz * eo, L = Math.hypot(lx, ly, lz);
          if (L >= R) continue;
          const lat = R - L, inw = eo + Math.sqrt(R * R - L * L);
          if (lat < inw && L > 1e-6) { if (lat > best) { best = lat; bx = lx / L * lat; by = ly / L * lat; bz = lz / L * lat; } }
          else if (inw > best) { best = inw; bx = -ox * inw; by = -oy * inw; bz = -oz * inw; }
          continue;
        }
        const d = Math.hypot(ex, ey, ez);
        if (d < R && d > 1e-9 && R - d > best) { best = R - d; bq[0] = ex / d; bq[1] = ey / d; bq[2] = ez / d; bx = bq[0] * best; by = bq[1] * best; bz = bq[2] * best; }
      }
    }
    if (best > 0) { acc[0] += bx; acc[1] += by; acc[2] += bz; hit = true; }
    return hit;
  }
  const outFrom = (c) => (p, o) => { v3.sub(o, p, c); return v3.len(o) > 1e-6 && !!v3.normalize(o, o); };
  const outHoriz = (p, o) => { const d = Math.hypot(p[0], p[2]); if (d < 1e-6) return false; v3.set(o, p[0] / d, 0, p[2] / d); return true; };
  const BAR_T = RAIL_T + 0.01;
  const nodeBars = (() => {
    const D = [], side = NSIDE, u = NU, sAx = [0, 0, 0];
    for (const R of nodeRails) D.push({ pts: R.pts, closed: R.closed, t: BAR_T, out: outFrom(NMID) });
    // Note: equator band arcs and the meridian band (outside the glass; their inner faces reach a few cm inside it).
    const b0 = Math.asin(CG.eqGapSin), bR = CG.bandR;
    for (const c0 of [0, Math.PI]) {
      const arc = [];
      for (let i = 0; i <= 20; i++) { const b = c0 + b0 + (i / 20) * (Math.PI - 2 * b0); arc.push([NMID[0] + (u[0] * Math.cos(b) + side[0] * Math.sin(b)) * bR, 0, NMID[2] + (u[2] * Math.cos(b) + side[2] * Math.sin(b)) * bR]); }
      D.push({ pts: arc, closed: false, t: CG.eqT, out: outFrom(NMID) });
    }
    const mer = [], mg = Math.asin(FLANGE_R / bR) + 0.01;
    for (let a = 0; a <= 48; a++) { const b = 1.5 * Math.PI + mg + (a / 48) * (TAU - 2 * mg); mer.push([NMID[0] + side[0] * Math.cos(b) * bR, Math.sin(b) * bR, NMID[2] + side[2] * Math.cos(b) * bR]); }
    D.push({ pts: mer, closed: false, t: CG.merT, out: outFrom(NMID) });
    // Note: shaft mouth rings (r 6.15, t 0.28) where the shaft tubes meet the sphere; their mount is the shaft wall (radially out from the chord).
    const outShaft = (p, o) => { const dx = p[0] - NMID[0], dz = p[2] - NMID[2], s = dx * u[0] + dz * u[2]; v3.set(o, dx - u[0] * s, p[1], dz - u[2] * s); return v3.len(o) > 1e-6 && !!v3.normalize(o, o); };
    for (const s0 of [-NODE_S, NODE_S]) {
      const pts = [];
      for (let a = 0; a < 24; a++) { const f = (a / 24) * TAU; pts.push(nodePt(s0, Math.cos(f) * CG.endRingR, Math.sin(f) * CG.endRingR)); }
      D.push({ pts, closed: true, t: CG.endRingT, out: outShaft });
    }
    // Note: the three cab guide rails cross the node (free-standing bars at r 5.5 from the chord), clipped to the reachable stretch.
    for (const a of [Math.PI / 2, Math.PI / 2 + TAU / 3, Math.PI / 2 + 2 * TAU / 3]) {
      const pts = [];
      for (let i = 0; i <= 8; i++) { const s = -CAP_S - 0.6 + (2 * CAP_S + 1.2) * i / 8; pts.push(nodePt(s, Math.cos(a) * CG.railR, Math.sin(a) * CG.railR, sAx.slice())); }
      D.push({ pts, closed: false, t: CG.railT });
    }
    return makeBars(D);
  })();
  const cabBars = makeBars(cabRails.map((R) => ({ pts: R.pts, closed: R.closed, t: BAR_T })));
  const podBars = makeBars(podRails.map((R) => ({ pts: R.pts, closed: R.closed, t: BAR_T, out: outHoriz })));
  const cupBars = (() => {
    const D = [], dc = [0, CUP_H, 0];
    const outCup = (p, o) => { if (p[1] < 0.3) { v3.set(o, 0, -1, 0); return true; } if (p[1] <= CUP_H + 0.01) return outHoriz(p, o); return outFrom(dc)(p, o); };
    for (const R of cupRails) D.push({ pts: R.pts, closed: R.closed, t: BAR_T, out: outCup });
    // Note: dome frame on the glass: six meridian ribs and the top window ring.
    const top = 32 * DEG;
    for (let k = 0; k < 6; k++) { const pts = []; for (let i = 0; i <= 10; i++) { const t = Math.PI / 2 - (Math.PI / 2 - top) * i / 10; pts.push(la(k * TAU / 6, CUP_D * Math.sin(t), CUP_H + CUP_D * Math.cos(t))); } D.push({ pts, closed: false, t: 0.055, out: outFrom(dc) }); }
    const ring = []; for (let i = 0; i < 32; i++) ring.push(la(i / 32 * TAU, CUP_D * Math.sin(top), CUP_H + CUP_D * Math.cos(top)));
    D.push({ pts: ring, closed: true, t: 0.07, out: outFrom(dc) });
    return makeBars(D);
  })();

  // ---- transfer pod state (one pod shuttling between the node dock and the spindle dock)
  const pod = { at: 'node', state: 'idle', t: 0, hatch: 1, dest: 'node', swapped: false, panel: null, hatchM: m4.create(), slideM: m4.create() };
  const cup = { frame: m4.create(), prevFrame: m4.create(), rframe: m4.create(), podFrame: m4.create(), podR: m4.create(), rot: m4.create(), stepped: false, panel: null };
  const POD_CUP_OFF = m4.fromTranslation(m4.create(), [0, -COLLAR_TOP, 0]), IDENT = m4.create();
  function cupolaFrames(out, outPod) {
    m4.fromRotY(cup.rot, -H.time.spin);
    m4.multiply(out, cup.rot, CUP_PLACE);
    if (outPod) m4.multiply(outPod, cup.rot, POD_CUP_PLACE);
  }
  const podOpen = () => pod.hatch > 0.9 && pod.state === 'idle';
  const podHere = (where) => pod.at === where;

  // ---- float volumes (H.phys.addFloatVolume)
  const zA = [0, 0, 0], zB = [0, 0, 0], zP = [0, 0];
  const nodeVol = {
    walls: false,
    near: (p) => v3.distSq(p, NMID) < 26 * 26,
    test(p) {
      const dx = p[0] - NMID[0], dy = p[1], dz = p[2] - NMID[2], dist = Math.hypot(dx, dy, dz);
      if (dist < GLASS_IN) return true;
      const s = dx * NU[0] + dz * NU[2], a = dx * NSIDE[0] + dz * NSIDE[2];
      if (Math.abs(s) < CAP_S + 0.4 && Math.hypot(a, dy) < C.CLIFT_R) return true;
      return Math.hypot(s, a) < HATCH_R && dy < 0 && dy > POD_B0 + POD_L - 0.05;
    },
    // Note: preferred up: the held cab's floor normal (toward the spin axis), turning to +Y over the pod collar so a floater lines up with the tube feet first.
    up(c, out) {
      if (Math.abs(cab.s) < 12) v3.copy(out, cab.up); else v3.copy(out, NSIDE);
      const dx = c[0] - NMID[0], dz = c[2] - NMID[2], hr = Math.hypot(dx * NU[0] + dz * NU[2], dx * NSIDE[0] + dz * NSIDE[2]);
      const w = M.smoothstep(-5.5, -8, c[1]) * (1 - M.smoothstep(2.2, 3.6, hr));
      if (w > 0) { out[0] *= 1 - w; out[1] = out[1] * (1 - w) + w; out[2] *= 1 - w; v3.normalize(out, out); }
      return out;
    },
    // Note: doorway funnel: a floater drifting toward the held cab's open door is eased onto the door axis at chest height, so the floor lip never snags them.
    steer(c, v, h, want) {
      if (cab.door < 0.85 || cab.phase !== 'hold') return;
      const f = cab.frame;
      toLocalF(f, c, zA);
      const d = Math.hypot(zA[0], zA[2]);
      if (d < RIN - 0.6 || d > ROUT + 2.4 || zA[1] < -2 || zA[1] > 3.2 || d < 1e-3) return;
      const ang = M.angleDiff(Math.atan2(-zA[2], zA[0]), CA0), lat = ang * d;
      if (Math.abs(lat) > 1.8) return;
      const ux = zA[0] / d, uz = zA[2] / d, tx = uz, tz = -ux;
      const vx = v[0] * f[0] + v[1] * f[1] + v[2] * f[2], vy = v[0] * f[4] + v[1] * f[5] + v[2] * f[6], vz = v[0] * f[8] + v[1] * f[9] + v[2] * f[10];
      const inward = -(vx * ux + vz * uz), wantIn = want ? -((want[0] * f[0] + want[1] * f[1] + want[2] * f[2]) * ux + (want[0] * f[8] + want[1] * f[9] + want[2] * f[10]) * uz) : 0;
      if (inward < 0.12 && wantIn < 0.3) return;
      const w = Math.min(1, 3 * h) * (1 - M.smoothstep(ROUT + 1.2, ROUT + 2.4, d));
      const dy = ((1.0 - zA[1]) * 1.6 - vy) * w, dl = (-lat * 1.6 - (vx * tx + vz * tz)) * w;
      const lx = tx * dl, lz = tz * dl;
      v[0] += f[0] * lx + f[4] * dy + f[8] * lz; v[1] += f[1] * lx + f[5] * dy + f[9] * lz; v[2] += f[2] * lx + f[6] * dy + f[10] * lz;
    },
    rail(p, out) {
      let d = railDist(nodeRails, p, out, Infinity);
      d = railDist(guideRails, p, out, d);
      d = railDist(coamingRails, p, out, d);
      if (Math.abs(cab.s) < 12) {
        toLocalF(cab.frame, p, zA);
        const dl = railDist(cabRails, zA, zB, d);
        if (dl < d) { d = dl; m4.transformPoint(out, cab.frame, zB); }
      }
      return d;
    },
    collide(p, rs, out) {
      const dx = p[0] - NMID[0], dy = p[1], dz = p[2] - NMID[2];
      const s = dx * NU[0] + dz * NU[2], a = dx * NSIDE[0] + dz * NSIDE[2], b = dy, dist = Math.hypot(dx, dy, dz), q = Math.hypot(a, b), hr = Math.hypot(s, a);
      let ps = 0, pa = 0, pb = 0;
      const cTop = POD_B0 + COLLAR_TOP;
      if (b < -NODE_R + 1.5 && hr < FLANGE_R + 0.3) {
        if (hr < HATCH_R && b < cTop) {
          // Note: inside the pod collar: tube r HATCH_R; the pod leaf (or the dock shutter) closes it unless the pod is docked and open.
          if (hr > HATCH_R - rs && hr > 1e-6) { const k = (HATCH_R - rs - hr) / hr; ps += s * k; pa += a * k; }
          // Note: closed floor = top of the pod leaf (2.94) or of the dock shutter (3.0) when the pod is away, so the body never sinks into either.
          const cFl = POD_B0 + (podHere('node') ? 2.94 : 3.0);
          if (b < cFl + rs && !(podHere('node') && podOpen())) pb += cFl + rs - b;
        } else {
          // Note: collar lip (tube wall r HATCH_R..1.0 standing 0.35 m above the flange, rim included), then the flange on the sphere.
          if (annulusPush(hr, b, HATCH_R, 1.0, cTop - 0.9, cTop, rs, zP) && hr > 1e-6) { ps += s / hr * zP[0]; pa += a / hr * zP[0]; pb += zP[1]; }
          if (dist > GLASS_IN - rs) { const k = (GLASS_IN - rs - dist) / dist; ps += s * k; pa += a * k; pb += b * k; }
        }
      } else if (Math.abs(s) > NODE_S - 0.3 && q < C.CLIFT_R + 0.5) {
        // Note: shaft mouths: the r 6 tube, capped for floaters a little past the mouth.
        if (q > C.CLIFT_R - rs && q > 1e-6) { const k = (C.CLIFT_R - rs - q) / q; pa += a * k; pb += b * k; }
        if (Math.abs(s) > CAP_S - rs) ps += Math.sign(s) * (CAP_S - rs - Math.abs(s));
      } else if (dist > GLASS_IN - rs && q > 0.6 * dist - 0.3) {
        const k = (GLASS_IN - rs - dist) / dist; ps += s * k; pa += a * k; pb += b * k;
      }
      // Note: rails, bands, shaft mouth rings and guide rails (world bars).
      zB[0] = zB[1] = zB[2] = 0;
      if (barPush(nodeBars, p, rs, zB)) { ps += zB[0] * NU[0] + zB[2] * NU[2]; pa += zB[0] * NSIDE[0] + zB[2] * NSIDE[2]; pb += zB[1]; }
      // Note: the central cab as a solid shell (floor slab, roof slab, glass wall with the door gap when open) plus its grab bars.
      if (Math.abs(cab.s) < 14) {
        toLocalF(cab.frame, p, zA);
        const d = Math.hypot(zA[0], zA[2]);
        let lx = 0, ly = 0, lz = 0;
        const acc = (pd, py) => { if (d > 1e-6) { lx += zA[0] / d * pd; lz += zA[2] / d * pd; } else lx += pd; ly += py; };
        const angOK = cab.door > 0.85 && Math.abs(M.angleDiff(Math.atan2(-zA[2], zA[0]), CA0)) * RIN < DOOR_GAP - rs * 0.5, inGap = angOK && zA[1] < DOOR_H;
        // Note: door sill: a body part below the threshold in the doorway steps up onto it instead of snagging on the floor slab edge.
        // Note: only a part already level with the slab steps up, in small increments (a part passing under the sill is pushed down by the slab instead of popping up through it).
        if (angOK && d > RIN - 0.5 && d < ROUT + 0.5 && zA[1] < rs && zA[1] > CBOT * 0.5) acc(0, Math.min(rs - zA[1], 0.03));
        else if (annulusPush(d, zA[1], 0, ROUT, CBOT, 0, rs, zP)) acc(zP[0], zP[1]);
        if (annulusPush(d, zA[1], 0, ROUT, CCEIL, CTOP, rs, zP)) acc(zP[0], zP[1]);
        if (!inGap && annulusPush(d, zA[1], RIN, ROUT, 0, CCEIL, rs, zP)) acc(zP[0], zP[1]);
        zB[0] = zB[1] = zB[2] = 0;
        if (barPush(cabBars, zA, rs, zB)) { lx += zB[0]; ly += zB[1]; lz += zB[2]; }
        if (lx || ly || lz) {
          const f = cab.frame;
          ps += (lx * f[0] + ly * f[4] + lz * f[8]) * NU[0] + (lx * f[2] + ly * f[6] + lz * f[10]) * NU[2];
          pa += (lx * f[0] + ly * f[4] + lz * f[8]) * NSIDE[0] + (lx * f[2] + ly * f[6] + lz * f[10]) * NSIDE[2];
          pb += lx * f[1] + ly * f[5] + lz * f[9];
        }
      }
      if (!ps && !pa && !pb) return false;
      out[0] = NU[0] * ps + NSIDE[0] * pa; out[1] = pb; out[2] = NU[2] * ps + NSIDE[2] * pa;
      return true;
    },
  };
  function podVol(where) {
    return {
      frame: (out) => { if (where === 'node') out.set(POD_NODE_FRAME); else out.set(cup.podFrame); return true; },
      near: where === 'node' ? (p) => v3.distSq(p, NMID) < 20 * 20 : (p) => Math.abs(p[1] - CUP_Y) < 8,
      test: (l) => podHere(where) && ((Math.hypot(l[0], l[2]) < POD_R && l[1] > -0.05 && l[1] < POD_L) || (Math.hypot(l[0], l[2]) < HATCH_R + 0.05 && l[1] >= POD_L && l[1] < COLLAR_TOP + 0.05)),
      inertial: where !== 'node',
      up: (c, out) => v3.set(out, 0, 1, 0),
      rail: (p, out) => railDist(podRails, p, out, Infinity),
      collide(l, rs, out) {
        const d = Math.hypot(l[0], l[2]);
        let pr = 0, py = 0;
        if (l[1] < POD_L && d > POD_R - rs) pr += POD_R - rs - d;
        if (l[1] < rs) py += rs - l[1];
        plateHole(d, l[1], POD_L, -1, HATCH_R, podOpen(), rs, zP);
        pr += zP[0]; py += zP[1];
        zB[0] = zB[1] = zB[2] = 0;
        const hb = barPush(podBars, l, rs, zB);
        if (!pr && !py && !hb) return false;
        out[0] = (d > 1e-6 ? l[0] / d * pr : pr) + zB[0]; out[1] = py + zB[1]; out[2] = (d > 1e-6 ? l[2] / d * pr : 0) + zB[2];
        return true;
      },
    };
  }
  const cupVol = {
    frame: (out) => { out.set(cup.frame); return true; },
    near: (p) => Math.abs(p[1] - CUP_Y) < 8,
    test: (l) => { const d = Math.hypot(l[0], l[2]); return (l[1] >= 0 && l[1] < CUP_H && d < CUP_R + 0.05) || (l[1] >= CUP_H && Math.hypot(d, l[1] - CUP_H) < CUP_D + 0.05) || (l[1] < 0 && l[1] > -0.65 && d < HATCH_R + 0.05); },
    inertial: true,
    up: (c, out) => v3.set(out, 0, 1, 0),
    rail: (p, out) => railDist(cupRails, p, out, Infinity),
    collide(l, rs, out) {
      const d = Math.hypot(l[0], l[2]);
      let pr = 0, py = 0;
      if (l[1] < CUP_H) { if (d > CUP_R - rs) pr += CUP_R - rs - d; }
      else {
        const e = Math.hypot(d, l[1] - CUP_H);
        if (e > CUP_D - rs && e > 1e-6) { const k = (CUP_D - rs - e) / e; pr += d * k; py += (l[1] - CUP_H) * k; }
      }
      plateHole(d, l[1], 0, 1, HATCH_R, true, rs, zP);
      pr += zP[0]; py += zP[1];
      if (l[1] < 0 && l[1] < -0.6 + rs && !(podHere('cupola') && podOpen())) py += -0.6 + rs - l[1];
      zB[0] = zB[1] = zB[2] = 0;
      const hb = barPush(cupBars, l, rs, zB);
      if (!pr && !py && !hb) return false;
      out[0] = (d > 1e-6 ? l[0] / d * pr : pr) + zB[0]; out[1] = py + zB[1]; out[2] = (d > 1e-6 ? l[2] / d * pr : 0) + zB[2];
      return true;
    },
  };

  let cupPlace = null;
  // Note: a teleport starts with up = toward the spin axis (the cupola's -Y), so the entry sits 2.05 m up to put the body centre at 1.2 m before it snaps upright.
  const CUP_ENTRY = [0.9, 2.05, 0], CUP_LOOK = [-1, 0, 0];
  function syncCupPlace() { if (cupPlace) { m4.transformPoint(cupPlace.pos, cup.frame, CUP_ENTRY); m4.transformDir(cupPlace.look, cup.frame, CUP_LOOK); } }

  // ---- pod ride: the pod is the transport.pod machine in 89-ops-bind (linear drive along the spindle, hatch = car door); lift_*_pod programs decide when it goes.
  // Note: rated ride for the panel ETA, brake release to docking (432 m, 40 m/s cruise, 4 m/s², levelling; lift_motion_pod r1, tests/c12-lifts-pod.mjs).
  const POD_RIDE = 25;
  // Note: test and interaction hook: press the pod's car button for dest (the same physical path as E in the pod); false when the pod is already docked there.
  function podStart(dest) {
    const L = liftOf('pod');
    if (!L || (pod.at === dest && pod.state !== 'transit')) return false;
    pressBtn('transport.pod.cab.button_' + dest);
    return true;
  }
  // Note: once per frame: pod sensors (rider aboard, floater at the dock, collar light curtain) and the pod pose derived from the machine; the dock side swaps at mid-track, where the rider's frame changes from rotating to despun.
  function updatePod(dt) {
    const L = liftOf('pod'), B = LB();
    if (!L || !B) return;
    const pl = H.player, fl = pl.floating, m = L.m, at = B.at(L), side = m.x < m.D / 2 ? 'node' : 'cupola';
    if (side !== pod.at) { const from = pod.at; pod.at = side; if (fl === 'pod-' + from) H.phys.floatTransfer('pod-' + side); }
    const inPod = fl === 'pod-' + pod.at;
    B.sense('pod', { inside: inPod, boardT: null, landing: at !== 'between' && fl === at, obstructed: inPod && H.phys.float.c[1] > POD_L - 0.45, zeroG: !!fl });
    pod.hatch = m.door;
    pod.t = m.time;
    if (L.target !== 'none') pod.dest = L.target;
    const prev = pod.state;
    pod.state = at === 'between' ? 'transit' : m.door >= 0.999 ? 'idle' : m.cmd.door === 'open' ? 'opening' : 'closing';
    if (prev !== pod.state) {
      if (pod.state === 'closing' && prev === 'idle') H.events.emit('pod', { state: 'doors-close', at: pod.at, dest: pod.dest });
      else if (pod.state === 'transit') H.events.emit('pod', { state: 'depart', at: pod.at, dest: pod.dest });
      else if (prev === 'transit') H.events.emit('pod', { state: 'arrived', at: pod.at });
    }
  }
  // Note: teleport/restore hook: the pod machine docked at `where` with its hatch open (no call, no ride).
  function placePod(where, hatch = 1) {
    const L = liftOf('pod');
    if (!L) return;
    const m = L.m, B = H.opsBind;
    Object.assign(m, { x: where === 'cupola' ? m.D : 0, v: 0, a: 0, tq: 0, brake: 1, door: hatch, run: false, time: 0 });
    Object.assign(m.cmd, { torque: 0, brake: 'applied', door: hatch > 0.5 ? 'open' : 'close' });
    L.target = 'none';
    if (B && B.pending) for (let i = B.pending.length - 1; i >= 0; i--) if (B.pending[i].lift === L.id) B.pending.splice(i, 1);
    pod.at = where; pod.hatch = hatch; pod.state = hatch >= 0.999 ? 'idle' : 'closing'; pod.t = 0; pod.dest = where;
  }
  function drawPodPanel(ctx, w, h) {
    const tr = pod.state === 'transit', dest = tr ? pod.dest : pod.at === 'node' ? 'cupola' : 'node';
    const eta = tr ? Math.max(0, POD_RIDE - pod.t) : POD_RIDE + 2.4;
    H.panel.drawStatus(ctx, w, h, {
      title: 'Transfer pod',
      rows: [
        ['TO', dest === 'cupola' ? 'SPINDLE CUPOLA' : 'GARDEN NODE', '', true],
        ['STATUS', tr ? 'TRANSIT' : pod.state === 'idle' ? 'DOCKED' : 'HATCH', ''],
        ['TIME', tr ? eta.toFixed(0) : '--', 's'],
        ['FRAME', pod.at === 'cupola' ? 'DESPUN' : 'ROTATING', ''],
        ['GRAVITY', pod.at === 'cupola' ? '0.000' : (C.CLIFT_OFFSET / RHO_DECK).toFixed(3), 'g'],
        ['CABIN', H.status.pressureKPa('garden').toFixed(1), 'kPa'],
      ],
    });
  }
  function drawCupolaPanel(ctx, w, h) {
    const sp = ((H.time.spin % TAU) + TAU) % TAU;
    H.panel.drawStatus(ctx, w, h, {
      title: 'Traffic cupola',
      rows: [
        ['FRAME', 'DESPUN', '', true],
        ['SHIP SPIN', (OM * 60 / TAU).toFixed(3), 'rpm'],
        ['BEARING', (sp / DEG).toFixed(1), '°'],
        ['NEXT TURN', ((TAU - sp) / OM).toFixed(0), 's'],
        ['GRAVITY', '0.000', 'g'],
        ['CABIN', H.status.pressureKPa('garden').toFixed(1), 'kPa'],
      ],
    });
  }

  // ---- meshes
  function buildPodInterior(zone) {
    const mb = new H.MeshBuilder(8192);
    mb.setColor(0xdfe3e6, 0.45).setMat(0.1, 0.012, 3, zone);
    mb.lathe([[POD_R, POD_L], [POD_R, 0]], 28);
    mb.setColor(0x7d858c, 0.5).setMat(0.7, 0, 2, zone);
    mb.disc(POD_R, 0, 28, false);
    mb.setColor(0xc9cdd2, 0.4).setMat(0.6, 0.008, 3, zone);
    mb.lathe([[HATCH_R, POD_L], [POD_R, POD_L]], 28);
    mb.setColor(0x9aa1a8, 0.4).setMat(0.8, 0, 2, zone);
    mb.lathe([[HATCH_R, 3.0], [HATCH_R, POD_L]], 24);
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, zone);
    mb.lathe([[HATCH_R, POD_L - 0.004], [HATCH_R + 0.1, POD_L - 0.004]], 24);
    // Note: light bands at floor and ceiling, an orange mid band, foot grid and wall ribs.
    mb.setColor(0xfff0d8, 0.3).setMat(0, 0.55, 0, zone);
    for (const y of [0.12, POD_L - 0.1]) mb.lathe([[POD_R - 0.01, y + 0.04], [POD_R - 0.01, y - 0.04]], 28);
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.2, 0, zone);
    mb.lathe([[POD_R - 0.005, 1.02], [POD_R - 0.005, 0.96]], 28);
    mb.setColor(0x5c636a, 0.5).setMat(0.8, 0, 2, zone);
    for (let i = -3; i <= 3; i++) mb.box([i * 0.28, 0.012, 0], [0.015, 0.012, Math.sqrt(POD_R * POD_R - (i * 0.28) ** 2) - 0.02]);
    mb.setColor(0xc3c8cd, 0.4).setMat(0.7, 0, 2, zone);
    for (let k = 0; k < 6; k++) mb.box(la(k * TAU / 6 + TAU / 12, POD_R - 0.02, POD_L / 2), [0.03, POD_L / 2 - 0.05, 0.03]);
    // Note: screen bezel (the canvas quad sits 5 mm in front of it) between the rails at angle pi/3.
    mb.pushTransform(m4.fromRotY(m4.create(), Math.PI / 3));
    mb.setColor(0x2a2e33, 0.5).setMat(0.4, 0, 2, zone);
    mb.box([POD_R - 0.06, 1.45, 0], [0.03, 0.26, 0.4]);
    mb.popTransform();
    // Note: leaf guide block on the -x side (the leaf slides out toward +x into the housing).
    mb.setColor(0x6d737a, 0.4).setMat(0.85, 0, 2, zone);
    mb.box([-HATCH_R - 0.1, POD_L - 0.03, 0], [0.12, 0.03, 0.5]);
    drawRails(mb, podRails, (p, q) => { const d = Math.hypot(p[0], p[2]); if (d < 0.5) return false; q[0] = p[0] / d * (POD_R - 0.01); q[1] = p[1]; q[2] = p[2] / d * (POD_R - 0.01); return true; }, 5, 0xffc21a);
    return mb.upload();
  }
  // Note: sliding hatch leaf (pod-local, closed position); it slides +x by HATCH_SLIDE into the housing on the pod roof.
  const HATCH_SLIDE = 1.75;
  function buildPodHatch(zone) {
    const mb = new H.MeshBuilder(1024);
    mb.setColor(0xd4d8dc, 0.35).setMat(0.8, 0, 2, zone);
    mb.cylinder(HATCH_R + 0.06, 0.06, 28, { y0: POD_L + 0.07 });
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, zone);
    mb.box([0, POD_L + 0.065, 0], [0.5, 0.006, 0.04]);
    mb.setColor(0x6d737a, 0.4).setMat(0.85, 0, 2, zone);
    mb.box([-0.45, POD_L + 0.03, 0], [0.04, 0.035, 0.18]);
    // Note: top face markings (seen from the dock side): yellow edge ring, slide arrow stripe and a pull handle, so a closed leaf reads as a door.
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, zone);
    mb.lathe([[HATCH_R - 0.02, POD_L + 0.133], [HATCH_R - 0.1, POD_L + 0.133]], 28);
    mb.box([0.1, POD_L + 0.134, 0], [0.45, 0.004, 0.035]);
    mb.setColor(0x3a3f45, 0.5).setMat(0.6, 0, 2, zone);
    mb.box([-0.5, POD_L + 0.15, 0], [0.03, 0.02, 0.16]);
    return mb.upload();
  }
  // Note: dock shutter (pod-local, top face at y 3.0 = the dock's closed floor for floaters); it covers the node collar or the cupola floor hatch while the pod is at the other dock.
  function buildDockShutter(zone) {
    const mb = new H.MeshBuilder(1024);
    mb.setColor(0xa9b0b7, 0.55).setMat(0.3, 0, 0, zone);
    mb.cylinder(HATCH_R + 0.04, 0.06, 28, { y0: 2.94 });
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, zone);
    mb.lathe([[HATCH_R - 0.12, 3.003], [HATCH_R - 0.04, 3.003]].reverse(), 28);
    mb.setColor(0x3a3f45, 0.5).setMat(0.6, 0, 2, zone);
    for (let k = 0; k < 4; k++) { const a = k * TAU / 4 + TAU / 8; mb.box([Math.cos(a) * 0.4, 3.004, -Math.sin(a) * 0.4], [0.3, 0.004, 0.03]); }
    mb.setColor(0x60ff90, 0.5).setMat(0, 0.6, 0, zone);
    mb.box([0, 3.006, 0], [0.06, 0.006, 0.06]);
    return mb.upload();
  }
  function buildPodExterior() {
    const mb = new H.MeshBuilder(8192), zone = ZG;
    mb.pushTransform(POD_NODE_FRAME);
    mb.setColor(0xe2e5e8, 0.4).setMat(0.3, 0, 3, zone);
    mb.lathe([[POD_RO, -0.2], [POD_RO, 3.0]], 28);
    mb.sphere(POD_RO, 28, 8, { center: [0, -0.2, 0], phiStart: Math.PI / 2, phiLen: Math.PI / 2 });
    mb.lathe([[POD_RO, 3.0], [1.0, 3.0]], 28);
    // Note: hatch leaf housing on the roof (the open leaf parks inside it).
    mb.setColor(0xc9cdd2, 0.4).setMat(0.6, 0, 3, zone);
    mb.box([HATCH_R + HATCH_SLIDE / 2 + 0.15, 2.9, 0], [HATCH_SLIDE / 2 + 0.05, 0.13, HATCH_R + 0.14]);
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.25, 0, zone);
    mb.lathe([[POD_RO + 0.005, 1.6], [POD_RO + 0.005, 1.75]], 28);
    // Note: guide shoes clamping the two transfer rails (pod-local z = +-HATCH_RING).
    mb.setColor(0x8f969d, 0.45).setMat(0.8, 0, 2, zone);
    for (const sz of [-1, 1]) for (const y of [0.3, 2.6]) {
      mb.box([0, y, sz * (POD_RO + HATCH_RING) / 2], [0.1, 0.12, (HATCH_RING - POD_RO) / 2 + 0.02]);
      mb.box([0, y, sz * HATCH_RING], [0.16, 0.2, 0.16]);
    }
    mb.setColor(0x60ff90, 0.5).setMat(0, 0.8, 0, zone);
    mb.sphere(0.07, 6, 4, { center: [POD_RO + 0.02, 2.7, 0] });
    mb.popTransform();
    return mb.upload();
  }
  // Note: node additions in world coordinates: collar flange on the glass at the -Y pole, rails with brackets to glass pads, transfer rails down to the -Y cap.
  function buildNodeStatics() {
    const mb = new H.MeshBuilder(65536);
    mb.setColor(0xffc21a, 0.35).setMat(0, 0, 0, ZG);
    const foot = (p, q) => { const d = v3.dist(p, NMID); if (d < 5) return false; v3.lerp(q, NMID, p, (GLASS_IN - 0.01) / d); return true; };
    drawRails(mb, nodeRails, foot, 4, 0xffc21a);
    mb.pushTransform(m4.fromTranslation(m4.create(), NMID));
    // Note: flange following the sphere (inside and outside faces) plus the collar lip.
    const prof = (R) => { const p = []; for (let i = 0; i <= 6; i++) { const r = 1.0 + (FLANGE_R - 1.0) * i / 6; p.push([r, -Math.sqrt(R * R - r * r)]); } return p; };
    mb.setColor(0xc9cdd2, 0.35).setMat(0.85, 0, 2, ZG);
    mb.lathe(prof(NODE_R - 0.05).reverse(), 32);
    mb.lathe(prof(NODE_R + 0.06), 32);
    mb.lathe([[FLANGE_R, -Math.sqrt((NODE_R + 0.06) ** 2 - FLANGE_R ** 2)], [FLANGE_R, -Math.sqrt((NODE_R - 0.05) ** 2 - FLANGE_R ** 2)]], 32);
    mb.setColor(0x9aa1a8, 0.4).setMat(0.8, 0, 2, ZG);
    mb.lathe([[1.0, POD_B0 + 3.0], [1.0, POD_B0 + COLLAR_TOP]], 24);
    mb.lathe([[HATCH_R, POD_B0 + COLLAR_TOP], [HATCH_R, POD_B0 + 3.0]], 24);
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, ZG);
    mb.lathe([[1.0, POD_B0 + COLLAR_TOP], [HATCH_R, POD_B0 + COLLAR_TOP]], 24);
    // Note: posts from the hatch ring down to the flange.
    mb.setColor(0x9aa1a8, 0.4).setMat(0.85, 0, 2, ZG);
    for (let k = 0; k < 4; k++) { const f = k * TAU / 4 + TAU / 8, x = Math.cos(f) * HATCH_RING, z = Math.sin(f) * HATCH_RING; mb.tube([[0, -RAIL_RR, 0], [0, -Math.sqrt((NODE_R - 0.05) ** 2 - HATCH_RING ** 2), 0]].map((q) => [q[0] + NU[0] * x + NSIDE[0] * z, q[1], q[2] + NU[2] * x + NSIDE[2] * z]), 0.02, 4); }
    mb.popTransform();
    // Note: transfer rails from the flange straight down (-Y) to an anchor beam on the -Y cap lattice.
    const yTop = -Math.sqrt((NODE_R + 0.06) ** 2 - HATCH_RING ** 2), yEnd = -358.0;
    mb.setColor(0xb8bdc2, 0.35).setMat(0.85, 0, 2, ZG);
    for (const sg of [-1, 1]) mb.tube([nodePt(0, sg * HATCH_RING, yTop), nodePt(0, sg * HATCH_RING, yEnd)], 0.09, 8);
    mb.pushTransform(m4.fromBasis(m4.create(), NU, [0, 1, 0], NSIDE, nodePt(0, 0, yEnd)));
    mb.setColor(0x8f969d, 0.45).setMat(0.7, 0, 2, ZG);
    mb.box([0, -0.2, 0], [0.6, 0.25, HATCH_RING + 0.6]);
    for (const sz of [-1, 1]) mb.box([0, 0.35, sz * HATCH_RING], [0.2, 0.35, 0.2]);
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.3, 0, ZG);
    mb.box([0, 0.02, 0], [0.62, 0.03, HATCH_RING + 0.62]);
    mb.popTransform();
    H.render.addStatic({ mesh: mb.upload(), castShadow: false });
  }
  function buildCupola() {
    const mb = new H.MeshBuilder(32768), z = ZX;
    // Note: interior: floor with the hatch well, drum wall, dome base lip, light ring, screen bezel and console.
    mb.setColor(0x8a9198, 0.5).setMat(0.6, 0, 3, z);
    mb.lathe([[CUP_R, 0], [HATCH_R, 0]], 40);
    mb.setColor(0x9aa1a8, 0.4).setMat(0.8, 0, 2, z);
    mb.lathe([[HATCH_R, 0], [HATCH_R, -0.6]], 24);
    mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, z);
    mb.lathe([[HATCH_R + 0.12, 0.003], [HATCH_R, 0.003]], 24);
    mb.setColor(0xe2e5e8, 0.45).setMat(0.1, 0.01, 3, z);
    mb.lathe([[CUP_R, CUP_H], [CUP_R, 0]], 40);
    mb.setColor(0xc3c8cd, 0.4).setMat(0.7, 0, 2, z);
    mb.lathe([[CUP_R, CUP_H], [CUP_D + 0.02, CUP_H]], 40);
    for (let k = 0; k < 12; k++) mb.box(la(k * TAU / 12, CUP_R - 0.02, CUP_H / 2), [0.03, CUP_H / 2 - 0.02, 0.03]);
    mb.setColor(0xfff0d8, 0.3).setMat(0, 0.6, 0, z);
    mb.lathe([[CUP_R - 0.01, CUP_H - 0.1], [CUP_R - 0.01, CUP_H - 0.18]], 40);
    mb.lathe([[CUP_R - 0.01, 0.1], [CUP_R - 0.01, 0.06]], 40);
    mb.setColor(0xff7a1a, 0.4).setMat(0, 0.2, 0, z);
    mb.lathe([[CUP_R - 0.005, 0.95], [CUP_R - 0.005, 0.9]], 40);
    mb.pushTransform(m4.fromRotY(m4.create(), Math.PI / 2));
    mb.setColor(0x2a2e33, 0.5).setMat(0.4, 0, 2, z);
    mb.box([CUP_R - 0.05, 1.6, 0], [0.03, 0.3, 0.48]);
    mb.setColor(0xc9cdd2, 0.4).setMat(0.6, 0, 3, z);
    mb.box([CUP_R - 0.18, 1.05, 0], [0.17, 0.03, 0.5]);
    mb.box([CUP_R - 0.03, 0.72, 0], [0.02, 0.33, 0.45]);
    mb.popTransform();
    // Note: dome frame: base ring, six meridian ribs and the top window ring (on the glass, seen from both sides).
    mb.setColor(0xd4d8dc, 0.35).setMat(0.85, 0, 2, z);
    const ringPts = (r, y, n) => { const p = []; for (let i = 0; i < n; i++) p.push(la(i / n * TAU, r, y)); return p; };
    mb.tube(ringPts(CUP_D + 0.04, CUP_H, 48), 0.1, 8, { closed: true });
    const top = 32 * DEG;
    mb.tube(ringPts(CUP_D * Math.sin(top), CUP_H + CUP_D * Math.cos(top), 32), 0.07, 6, { closed: true });
    for (let k = 0; k < 6; k++) {
      const pts = [];
      for (let i = 0; i <= 10; i++) { const t = Math.PI / 2 - (Math.PI / 2 - top) * i / 10; pts.push(la(k * TAU / 6, CUP_D * Math.sin(t), CUP_H + CUP_D * Math.cos(t))); }
      mb.tube(pts, 0.055, 6);
    }
    drawRails(mb, cupRails, (p, q) => {
      const d = Math.hypot(p[0], p[2]);
      if (p[1] < 0.3) { q[0] = p[0]; q[1] = 0.001; q[2] = p[2]; return true; }
      if (p[1] <= CUP_H + 0.01) { q[0] = p[0] / d * (CUP_R - 0.01); q[1] = p[1]; q[2] = p[2] / d * (CUP_R - 0.01); return true; }
      const e = Math.hypot(d, p[1] - CUP_H), k = (CUP_D - 0.03) / e; q[0] = p[0] * k; q[1] = CUP_H + (p[1] - CUP_H) * k; q[2] = p[2] * k; return true;
    }, 4, 0xffc21a);
    // Note: exterior drum, base flange and skirt on the curved spindle hull, amber night band and a nav light.
    mb.setColor(0xd9dde1, 0.45).setMat(0.2, 0, 3, z);
    mb.lathe([[CUP_RO, -0.3], [CUP_RO, CUP_H]], 40);
    mb.lathe([[CUP_RO + 0.6, -0.55], [CUP_RO + 0.6, 0.12]], 40);
    mb.lathe([[CUP_RO + 0.6, 0.12], [CUP_RO, 0.12]], 40);
    mb.lathe([[CUP_RO, CUP_H], [CUP_D + 0.05, CUP_H]], 40);
    mb.setColor(0xffd9a0, 0.4).setMat(0, 0.25, 0, z | NE);
    mb.lathe([[CUP_RO + 0.005, 2.85], [CUP_RO + 0.005, 2.6]], 40);
    mb.setColor(0xffa020, 0.5).setMat(0, 0.9, 0, z);
    mb.sphere(0.12, 6, 4, { center: [CUP_RO + 0.1, 3.0, 0] });
    // Note: spindle hull patch: the inner part of the two hull facets under the cupola (20-structure leaves it out) with the dock hole r HATCH_R, so the hatch well opens onto the pod instead of the hull skin.
    // Note: covers |x| <= 3.1 of the facets (fully under the skirt; 20-structure draws the outer strips), facet slope from the full facet half-width 4.66.
    const HF = 18 * Math.sin(Math.PI / 12), HX = 3.1, HYE = (18 * Math.cos(Math.PI / 12) - 18) * HX / HF, HZ = 1.6, RH = HATCH_R + 0.01, N = 24;
    mb.setColor(0xd9dde1, 0.45).setMat(0.2, 0, 17, z);
    const hv = (x, zz) => { const y = HYE * Math.abs(x) / HX, l = Math.hypot(x, 18 + y); return mb.pushVertex(x, y, zz, x / l, (18 + y) / l, 0); };
    // Note: ray angles over the half rectangle (x >= 0, mirrored), including the two corner angles so every outer edge between rays is straight.
    const tc = Math.atan2(HZ, HX), angs = [];
    for (let i = 0; i <= N; i++) angs.push(-Math.PI / 2 + Math.PI * i / N);
    angs.push(tc, -tc); angs.sort((p, q) => p - q);
    for (const sx of [1, -1]) {
      const inner = [], outer = [];
      for (const t of angs) {
        const cx = Math.cos(t), cz = Math.sin(t);
        const k = Math.min(cx > 1e-9 ? HX / cx : Infinity, Math.abs(cz) > 1e-9 ? HZ / Math.abs(cz) : Infinity);
        inner.push(hv(sx * RH * cx, RH * cz)); outer.push(hv(sx * k * cx, k * cz));
      }
      for (let i = 0; i + 1 < angs.length; i++) {
        const a = inner[i], b = inner[i + 1], c = outer[i + 1], d = outer[i];
        if (sx > 0) mb.pushTri(a, b, c).pushTri(a, c, d); else mb.pushTri(a, c, b).pushTri(a, d, c);
      }
    }
    return mb.upload();
  }
  function domeGlass() {
    const g = new H.MeshBuilder(2048);
    g.sphere(CUP_D, 36, 12, { center: [0, CUP_H, 0], phiLen: Math.PI / 2 });
    return g.toArrays();
  }
  // Note: node glass sphere without the shaft openings and without the pod collar hole at the -Y pole (cells whose centre lies within 1.7 m of it; the flange covers the ragged edge).
  function nodeGlass(u, side, MID, R, pa0) {
    const NA = 56, NP = 32, pts = [], g = new H.MeshBuilder(8192);
    const P = (i, j) => { const pol = pa0 + (Math.PI - 2 * pa0) * j / NP, az = i / NA * TAU, cr = Math.cos(pol) * R, sr = Math.sin(pol) * R; return [MID[0] + u[0] * cr + side[0] * Math.cos(az) * sr, Math.sin(az) * sr, MID[2] + u[2] * cr + side[2] * Math.cos(az) * sr]; };
    for (let j = 0; j <= NP; j++) for (let i = 0; i <= NA; i++) pts.push(P(i, j));
    const at = (i, j) => pts[j * (NA + 1) + i], nrm = (p) => v3.normalize([0, 0, 0], [p[0] - MID[0], p[1], p[2] - MID[2]]);
    for (let j = 0; j < NP; j++) for (let i = 0; i < NA; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      const cx = (a[0] + c[0]) / 2 - MID[0], cy = (a[1] + c[1]) / 2, cz = (a[2] + c[2]) / 2 - MID[2];
      if (cy < 0 && Math.hypot(cx * u[0] + cz * u[2], cx * side[0] + cz * side[2]) < 1.7) continue;
      const vs = [a, b, c, d].map((p) => { const n = nrm(p); return g.pushVertex(p[0], p[1], p[2], n[0], n[1], n[2]); });
      g.pushTri(vs[0], vs[1], vs[2]).pushTri(vs[0], vs[2], vs[3]);
    }
    return g.toArrays();
  }

  // ---------------------------------------------------------------- substeps and render interpolation
  function stepAll(h) {
    const B = LB();
    if (B && B.clock === 'frames') B.step(h);
    for (let i = 0; i < cabs.length; i++) stepSpoke(cabs[i], h);
    stepCentral(h);
    cup.prevFrame.set(cup.frame); cupolaFrames(cup.frame, cup.podFrame); cup.stepped = true;
    if (cseat.on) pinSeat();
  }

  // ---------------------------------------------------------------- X28 cab seats: attach-based sitting on the fold-down seats (physics keeps running, so the cab keeps moving)
  const SEAT_OFF = [-1.25, -0.62, 0.62, 1.25], SEAT_D = CAB_R - 0.62, SEAT_H = 0.47;
  const cseat = { on: false, id: null, cabRef: null, a0: 0, k: 0, loc: [0, 0, 0], best: -1, bestRef: null, bestA0: 0, bestId: null };
  const _sw = [0, 0, 0], _sl = [0, 0, 0];
  const seatLocal = (a0, k, out) => { const a = a0 + Math.PI + SEAT_OFF[k]; out[0] = Math.cos(a) * SEAT_D; out[1] = 0; out[2] = -Math.sin(a) * SEAT_D; return out; };
  function cabSeatTest(eye, dir) {
    const P = H.player;
    if (cseat.on) return { prompt: 'Stand up', priority: 4 };
    if (!P.grounded || P.floating) return null;
    const k = H.zone.nearestSpoke(geo.theta(P.pos)), sc = cabs[k];
    let ref = null, a0 = 0, id = null;
    if (cabInside(sc, P.pos)) { ref = sc; id = sc.id; } else if (cliftInside(P.pos)) { ref = cab; a0 = CA0; id = 'central-lift'; }
    if (!ref) return null;
    let best = -1, bd = 2.4;
    for (let i = 0; i < 4; i++) {
      seatLocal(a0, i, _sl); _sl[1] = SEAT_H;
      H.m4.transformPoint(_sw, ref.frame, _sl);
      const x = _sw[0] - eye[0], y = _sw[1] - eye[1], z = _sw[2] - eye[2], d = Math.sqrt(x * x + y * y + z * z);
      if (d > bd || d < 1e-3 || (x * dir[0] + y * dir[1] + z * dir[2]) / d < 0.8) continue;
      best = i; bd = d;
    }
    cseat.best = best; cseat.bestRef = ref; cseat.bestA0 = a0; cseat.bestId = id;
    // Note: an aimed seat outranks the cab's ride prompts (priority 3).
    return best >= 0 ? { prompt: 'Sit', priority: 4 } : null;
  }
  function cabSit() {
    const P = H.player;
    cseat.on = true; cseat.cabRef = cseat.bestRef; cseat.a0 = cseat.bestA0; cseat.id = cseat.bestId; cseat.k = cseat.best;
    seatLocal(cseat.a0, cseat.k, cseat.loc);
    // Note: move onto the seat (pinSeat drops a seat whose rider is more than 0.6 m away).
    placeLocal(cseat.loc);
    P.eyeHeight = SEAT_H + 0.74;
    // Note: face the cab axis.
    const f = cseat.cabRef.frame, lx = -cseat.loc[0], lz = -cseat.loc[2];
    _sw[0] = f[0] * lx + f[8] * lz; _sw[1] = f[1] * lx + f[9] * lz; _sw[2] = f[2] * lx + f[10] * lz;
    const up = P.up, d = v3.dot(_sw, up);
    for (let i = 0; i < 3; i++) P.forward[i] = _sw[i] - up[i] * d;
    v3.normalize(P.forward, P.forward);
    P.pitch = -0.05;
    pinSeat();
    H.events.emit('seat', { seated: true, id: cseat.id + ':' + cseat.k, label: 'Cab seat' });
  }
  // Note: puts the rider's feet at a cab-local point (attachment local when attached, else world).
  const _st = [0, 0, 0];
  function placeLocal(l) {
    const P = H.player;
    H.m4.transformPoint(_sw, cseat.cabRef.frame, l);
    if (P.attached === cseat.id) v3.copy(H.phys.attachment.local, l);
    v3.copy(P.pos, _sw); if (P.prevPos) v3.copy(P.prevPos, _sw);
    v3.set(P.relVel, 0, 0, 0);
  }
  function cabStand() {
    if (!cseat.on) return;
    cseat.on = false;
    // Note: stand up 0.75 m in front of the seat, toward the cab axis.
    const k = (SEAT_D - 0.75) / SEAT_D;
    _st[0] = cseat.loc[0] * k; _st[1] = cseat.loc[1]; _st[2] = cseat.loc[2] * k;
    if (!H.player.floating && v3.distSq(H.m4.transformPoint(_sw, cseat.cabRef.frame, cseat.loc), H.player.pos) < 0.36) placeLocal(_st);
    H.player.eyeHeight = C.EYE_HEIGHT;
    H.events.emit('seat', { seated: false, id: cseat.id + ':' + cseat.k });
  }
  function pinSeat() {
    const P = H.player, inp = H.input, ATT = H.phys.attachment;
    if (inp.move[0] || inp.move[1] || inp.jumpQueued || (inp.virtualMove && (inp.virtualMove[0] || inp.virtualMove[1]))) { inp.jumpQueued = false; cabStand(); return; }
    H.m4.transformPoint(_sw, cseat.cabRef.frame, cseat.loc);
    // Note: something else moved the player (teleport, float): drop the seat.
    if (P.floating || v3.distSq(_sw, P.pos) > 0.36) { cabStand(); return; }
    if (P.attached === cseat.id) { v3.copy(ATT.local, cseat.loc); }
    else v3.copy(P.pos, _sw);
    v3.set(P.relVel, 0, 0, 0);
  }
  // Note: render poses blend the last two substep poses with the physics alpha, exactly like the interpolated camera eye.
  function syncRender() {
    const a = H.phys.alpha;
    for (let i = 0; i < cabs.length; i++) { const c = cabs[i]; lerpM(c.rframe, c.prevFrame, c.frame, a); lerpM(c.ryoke, c.prevYoke, c.yoke, a); }
    lerpM(cab.rframe, cab.prevFrame, cab.frame, a);
    const cp = H.camera.pos;
    for (const c of cabs) {
      const z = H.zone.id(c.pivot), zz = z === ZR || z === ZG ? z : ZS;
      if (zz !== c.zoneId && c.zItems) {
        const m = cabZ[zz], it = c.zItems;
        c.zoneId = zz; it.body.mesh = m.body; it.yoke.mesh = m.yoke; it.glass.zone = zz; it.floorGlass.zone = zz;
        it.leaves[0].mesh = m.leaves[0].mesh; it.leaves[1].mesh = m.leaves[1].mesh; it.leaves[2].zone = zz; it.leaves[3].zone = zz;
      }
    }
    for (const c of cabs) if (c.panel) c.panel.sync(c.rframe, cp);
    if (cab.panel) cab.panel.sync(cab.rframe, cp);
    // Note: a floater in the despun rooms sees them interpolated like the eye; otherwise (or with frozen physics) they follow the live spin.
    const fl = H.player.floating;
    if (!cup.stepped) { cupolaFrames(cup.frame, cup.podFrame); cup.prevFrame.set(cup.frame); }
    cup.stepped = false;
    if (fl === 'cupola' || fl === 'pod-cupola') lerpM(cup.rframe, cup.prevFrame, cup.frame, a); else cupolaFrames(cup.rframe, null);
    m4.multiply(cup.podR, cup.rframe, POD_CUP_OFF);
    if (cup.panel) cup.panel.sync(cup.rframe, cp);
    if (pod.panel) pod.panel.sync(pod.at === 'node' ? POD_NODE_FRAME : cup.podR, cp);
    const hs = ease(pod.hatch) * HATCH_SLIDE;
    pod.slideM[12] = hs;
    m4.multiply(pod.hatchM, pod.at === 'node' ? POD_NODE_FRAME : cup.podR, pod.slideM);
  }

  // ---------------------------------------------------------------- public API
  const currentInfo = { spoke: '', state: '', speed: 0, rho: 0, tilt: 0, roll: 0 };
  H.elevators = {
    cabs, central: cab, profile: PROF, centralProfile: CPROF,
    geom: { central: CG, kiosk: { floor: KFL, holeR: KIOSK_R, slotR: SLOT_R, slotA: SLOT_A, rk: K_RK, ceil: K_CEIL, roof: K_ROOF, eave: K_EAVE }, cab: { rin: RIN, rout: ROUT, bot: CBOT, ceil: CCEIL, top: CTOP }, hoopR: HOOP_R, railY: RAIL_Y, stationFloor: SFL },
    // Note: the cab the player rides (attached), or null; reused object (for audio).
    current() {
      const id = H.player.attached;
      if (!id) return null;
      if (id === 'central-lift') {
        currentInfo.spoke = 'central'; currentInfo.state = cab.state; currentInfo.speed = cab.v; currentInfo.rho = Math.hypot(cab.ax[0], cab.ax[2]); currentInfo.tilt = 0;
        currentInfo.roll = Math.acos(M.clamp(-cab.s / S_DOCK, -1, 1));
        return currentInfo;
      }
      const c = cabs.find((q) => q.id === id);
      if (!c) return null;
      currentInfo.spoke = c.L; currentInfo.state = c.state; currentInfo.speed = c.v; currentInfo.rho = c.rhoF; currentInfo.tilt = c.phi; currentInfo.roll = 0;
      return currentInfo;
    },
    // Note: X28 cab seats: seated state, and the world seat point (floor under seat k) of a spoke cab (index 0-5) or the central lift ('central').
    seats: {
      get seated() { return cseat.on ? { id: cseat.id, k: cseat.k } : null; },
      point(which, k, out = [0, 0, 0]) { const c = which === 'central' ? cab : cabs[which]; seatLocal(which === 'central' ? CA0 : 0, k, _sl); return H.m4.transformPoint(out, c.frame, _sl); },
      stand: () => cabStand(),
      // Note: FIX-F6: re-seats a restored rider on seat k of the cab they are attached to (current-run resume).
      sitAt(id, k) {
        const ref = id === 'central-lift' ? cab : cabs.find((q) => q.id === id);
        if (!ref || H.player.attached !== id || !(k >= 0 && k < 4)) return false;
        cseat.best = k | 0; cseat.bestRef = ref; cseat.bestA0 = ref === cab ? CA0 : 0; cseat.bestId = id;
        cabSit();
        return true;
      },
    },
    spokeDoorOpen(k, end) { const c = cabs[k]; return !!(c && c.doorsOut[end]); },
    // Note: calls go into the LIFT_CTL call register exactly as a request procedure's lift.call does; the installed dispatch program decides when the car goes. Returns 'here' | 'registered' | 'refused'.
    call(k, where) { const B = LB(); return B ? B.call(k, where) : 'refused'; },
    callSpoke(k, where) { const B = LB(); return B ? B.call(k, where) : 'refused'; },
    callCentral(e) { const B = LB(); return B ? B.call('central', e === 1 ? 'b' : 'a') : 'refused'; },
    supplied,
    // Note: visual and gimbal state of the cars (the machines persist in 89-ops-bind's 'lifts' part); restore re-poses the cars without events.
    snapshot() {
      return {
        v: 2,
        spokes: cabs.map((c) => ({ tx: c.tx, txv: c.txv })),
        // Note: FIX-F6: the transfer pod machine persists in 89's 'lifts' part (a rider saved in transit resumes at the same track position); this is only the dock side for old readers.
        pod: { at: pod.at },
      };
    },
    restore(d, v2) {
      if (!d) return;
      if (!v2) migrateV1(d);
      cabs.forEach((c, k) => { const q = d.spokes && d.spokes[k]; if (v2 && q) { c.tx = +q.tx || 0; c.txv = +q.txv || 0; } poseSpokeNow(c); });
      poseCentralNow();
      // Note: the pod pose follows the restored machine; a pre-§12 snapshot (native pod state, idle machine) docks the machine on the saved side so the saved rider stays in the same pod.
      const p = d.pod, L = liftOf('pod');
      if (L) {
        const idle = L.m.v === 0 && L.target === 'none', side = L.m.x < L.m.D / 2 ? 'node' : 'cupola';
        if (p && p.state && (p.at === 'node' || p.at === 'cupola') && idle && p.at !== side) placePod(p.at, M.clamp(+p.hatch || 0, 0, 1));
        pod.at = L.m.x < L.m.D / 2 ? 'node' : 'cupola'; pod.hatch = L.m.door; pod.t = L.m.time;
        pod.state = L.m.v !== 0 || L.m.brake < 0.999 ? 'transit' : L.m.door >= 0.999 ? 'idle' : 'closing';
      }
      cupolaFrames(cup.frame, cup.podFrame); cup.prevFrame.set(cup.frame);
    },
    // Note: test hook: put spoke car k where the reference ride is at ride time t (s) toward `to`, moving, carrying an attached rider; the installed motion program takes over from there.
    setRide(k, to, t) {
      const c = cabs[k], L = liftOf(k);
      if (!L) return;
      const tt = M.clamp(t, 0, PROF.T);
      if (tt >= PROF.T) placeSpoke(L, to, null);
      else placeSpoke(L, to, tt);
      const w = envAt(L.m.x);
      c.tx = tt < PROF.T && w > 0.05 ? tiltAt(to === 'garden', tt) / w : 0; c.txv = 0;
      poseSpokeNow(c);
      if (H.player.attached === c.id) { const at = H.phys.attachment; at.frame.set(c.frame); m4.transformPoint(H.player.pos, c.frame, at.local); }
    },
    // Note: test/probe hooks: the rendered (interpolated) model of cab k or 'central', and the render sync done in preDraw.
    renderModel(k) { return k === 'central' ? cab.rframe : cabs[k].rframe; },
    syncRender,
    // Note: zero-g spaces (X9/X2): pod state, frames, rails and test hooks that put the player afloat in the node or the cupola.
    zeroG: {
      pod, cupola: cup, nodeRails, podRails, cupRails, podStart, nodePt, podNodeFrame: POD_NODE_FRAME,
      // Note: float-mode bar colliders (node world, cab-local, pod-local, cupola-local) and the sphere push used by the volumes (tests).
      bars: { node: nodeBars, cab: cabBars, pod: podBars, cup: cupBars }, barPush,
      // Note: test hook: the central car docked at the node stop with its doors open.
      holdAtNode() {
        const L = liftOf('central');
        if (!L) return;
        const m = L.m;
        Object.assign(m, { x: S_DOCK, v: 0, a: 0, tq: 0, brake: 1, door: 1, run: false });
        Object.assign(m.cmd, { torque: 0, brake: 'applied', door: 'open' });
        L.target = 'none';
        poseCentralNow();
      },
      enterNode(s = 0, a = 0, b = 6.5) { this.holdAtNode(); H.player.teleport(nodePt(s, a, b)); },
      // Note: y is the body-centre height above the cupola floor (the teleport starts upside down and snaps upright about the centre).
      enterCupola(x = 0, y = 1.2, z = 0) { cupolaFrames(cup.frame, cup.podFrame); const q = m4.transformPoint([0, 0, 0], cup.frame, [x, y + H.phys.FLOAT.CEN, z]); H.player.teleport(q); },
    },
  };
  // Note: places a spoke machine at a reference-ride state (t = null: docked at `to`); hoistway doors as the installed shaft program would have them.
  function placeSpoke(L, to, t) {
    const m = L.m, toG = to === 'garden';
    if (t === null) {
      Object.assign(m, { x: toG ? TRAVEL : 0, v: 0, a: 0, tq: 0, brake: 1, door: 0, run: false, gear: false });
      Object.assign(m.cmd, { torque: 0, brake: 'applied', door: 'close' });
      L.target = 'none';
    } else {
      PROF.eval(t, pe);
      Object.assign(m, { x: toG ? pe.s : TRAVEL - pe.s, v: toG ? pe.v : -pe.v, a: toG ? pe.a : -pe.a, brake: 0, door: 0, run: true, time: t, gear: false });
      m.tq = M.clamp(m.a / m.P.rated, -1, 1);
      Object.assign(m.cmd, { torque: m.tq, brake: 'released', door: 'close' });
      L.target = to;
    }
    const G = LB().geom, moving = t !== null;
    m.ring = moving && Math.abs(m.x - G.X_RING) < 80 ? 1 : 0; m.hub = moving && Math.abs(m.x - G.X_HUB) < 80 ? 1 : 0;
    m.hatch = m.x > TRAVEL - 30 && (moving || toG) ? 1 : 0;
    m.cmd.ring = m.ring ? 'open' : 'close'; m.cmd.hub = m.hub ? 'open' : 'close'; m.cmd.hatch = m.hatch ? 'open' : 'close';
  }
  // Note: poses a car from its machine without advancing anything, and aligns the event trackers so a restore or a test jump emits no events.
  function poseSpokeNow(c) {
    const L = liftOf(c.k);
    if (!L) return;
    const m = L.m, at = LB().at(L);
    c.rhoF = RHO_DECK - m.x; c.v = Math.abs(m.v); c.a = m.a; c.s = m.x; c.time = m.time;
    c.phi = c.tx * envAt(m.x);
    carState(c, L, at);
    c.door = m.door; c.hatch = m.hatch; c.towerDoor = m.x < 0.2 ? m.door : 0;
    c.evDoor = m.cmd.door; c.evRun = m.brake < 0.999; c.evAt = at; c.lastAt = at;
    spokePose(c); snapSpoke(c);
  }
  function poseCentralNow() {
    const L = liftOf('central');
    if (!L) return;
    const m = L.m, at = LB().at(L);
    cab.s = m.x - S_DOCK; cab.v = Math.abs(m.v); cab.time = m.time;
    centralState(L, at);
    cab.door = m.door;
    cab.evDoor = m.cmd.door; cab.evRun = m.brake < 0.999; cab.evAt = at; cab.lastAt = at;
    centralPose(); snapCentral();
  }
  // Note: schema-1 saves stored car states (profile ride time); they are converted into machine states once.
  function migrateV1(d) {
    const B = LB();
    if (!B) return;
    (d.spokes || []).forEach((q, k) => {
      const L = B.get(k); if (!L || !q) return;
      L.service = q.independent ? 'independent' : 'normal';
      if (q.state === 'riding' && q.phase === 'moving') placeSpoke(L, q.to === 'garden' ? 'garden' : 'deck', M.clamp(+q.time || 0, 0, PROF.T - 1e-3));
      else placeSpoke(L, q.state === 'riding' ? (q.at === 'garden' ? 'garden' : 'deck') : q.at === 'garden' ? 'garden' : 'deck', null);
      if (q.state === 'riding' && q.phase !== 'moving') L.target = q.to === 'garden' ? 'garden' : 'deck';
    });
    const q = d.central, L = B.get('central');
    if (q && L) {
      const m = L.m;
      L.service = q.independent ? 'independent' : 'normal';
      Object.assign(m, { v: 0, a: 0, tq: 0, brake: 1, door: 0, run: false });
      Object.assign(m.cmd, { torque: 0, brake: 'applied', door: 'close' });
      L.target = 'none';
      if (q.state === 'docked') m.x = q.at === 1 ? m.D : 0;
      else if (q.mode === 'hold' || q.phase === 'hold') { m.x = S_DOCK; m.door = 1; m.cmd.door = 'open'; }
      else {
        const dir = q.dir > 0 ? 1 : -1;
        m.x = M.clamp((+q.s || 0) + S_DOCK, 0, m.D);
        L.target = dir > 0 ? 'b' : 'a';
        if (q.phase === 'moving') {
          CPROF.eval(M.clamp(+q.time || 0, 0, CPROF.T), cpe);
          Object.assign(m, { v: dir * (q.mode === 'main' ? cpe.v : RIDE.crawl * 0.5), brake: 0, run: true, time: +q.time || 0 });
          m.cmd.brake = 'released';
        }
      }
    }
  }
  // Note: test hook kept from the stub (tests/smoke.js and tests/physics.js use it): start = press the car button of the far station; setS moves the car along the shaft (a moving car keeps a speed it can still stop from).
  H.clift = {
    cab, S_DOCK,
    start() { const B = LB(); if (B) B.press('transport.central.cab.button_' + (cab.s < 0 ? 'b' : 'a')); return true; },
    setS(s) {
      const L = liftOf('central');
      if (!L) return;
      const m = L.m;
      m.x = M.clamp(s, -S_DOCK, S_DOCK) + S_DOCK;
      if (m.v !== 0) {
        const goal = L.target === 'b' ? m.D : L.target === 'node' ? S_DOCK : 0, rest = Math.max(0, Math.abs(goal - m.x) - 2);
        const vmax = Math.max(0.2, Math.sqrt(2 * 0.6 * rest));
        if (Math.abs(m.v) > vmax) m.v = Math.sign(m.v) * vmax;
      }
      poseCentralNow();
      if (H.player.attached === 'central-lift') H.phys.attachment.frame.set(cab.frame);
    },
  };

  // ---------------------------------------------------------------- landing call stations (CTL_BUTTON controls registered by 89-ops-bind; the lamp shows a registered call)
  const lampItems = [];
  function buildLiftButtons() {
    const lampMesh = {};
    const mkLamp = (zone) => lampMesh[zone] || (lampMesh[zone] = (() => { const mb = new H.MeshBuilder(128); mb.setColor(0xffb347, 0.3).setMat(0, 1, 0, zone); mb.box([0.034, 0, 0], [0.006, 0.042, 0.042]); return mb.upload(); })());
    const byZone = {};
    // Note: F = frame whose +X is the panel's outward normal; x = face offset along +X, y = button height.
    const station = (id, F, x, y, zone, lit) => {
      const mb = byZone[zone] || (byZone[zone] = new H.MeshBuilder(2048));
      mb.pushTransform(F);
      mb.setColor(0x3a3f45, 0.5).setMat(0.6, 0, 0, zone); mb.box([x + 0.015, y, 0], [0.015, 0.14, 0.08]);
      mb.setColor(0x1c1f22, 0.7).setMat(0, 0, 0, zone); mb.box([x + 0.034, y, 0], [0.004, 0.05, 0.05]);
      mb.setColor(0xd8dde2, 0.35).setMat(0.7, 0.05, 0, zone); mb.box([x + 0.045, y, 0], [0.012, 0.03, 0.03]);
      mb.popTransform();
      const M0 = m4.multiply(m4.create(), F, m4.fromTranslation(m4.create(), [x, y, 0]));
      const lamp = mkLamp(zone);
      lampItems.push(H.render.addDynamic({ mesh: lamp, bounds: lamp.bounds, castShadow: false, getModel: () => (lit() ? M0 : null) }));
      const CT = H.ops && H.ops.controls, c = CT && CT.get(id);
      if (c) { c.pos = m4.transformPoint([0, 0, 0], M0, [0.05, 0, 0]); c.normal = m4.transformDir([0, 0, 0], M0, [1, 0, 0]); }
    };
    for (const c of cabs) {
      const id = liftId(c.k);
      const aT = (1.3 + 0.35) / C.TOWER_R;
      station(id + '.landing_deck.call_button', m4.multiply(m4.create(), c.tower, m4.fromRotY(m4.create(), aT)), C.TOWER_R, 1.15, ZR, () => called(c.k, 'deck'));
      // Note: garden call station on the +Z guide rail post inside the kiosk, facing the cab door side.
      station(id + '.landing_garden.call_button', m4.multiply(m4.create(), c.kiosk, m4.fromTranslation(m4.create(), [0, KFL, RAIL_Y])), 0.11, 1.1, ZG, () => called(c.k, 'garden'));
    }
    for (let e = 0; e < 2; e++) {
      const aS = (1.2 + 0.4) / 7.5;
      station('transport.central.landing_' + (e === 1 ? 'b' : 'a') + '.call_button', m4.multiply(m4.create(), stations[e].basis, m4.fromRotY(m4.create(), aS)), 7.52, 1.15, ZG, () => called('central', e === 1 ? 'b' : 'a'));
    }
    for (const z of Object.keys(byZone)) H.render.addStatic({ mesh: byZone[z].upload(), castShadow: false });
  }

  H.addModule({
    name: 'elevators',
    order: 60,
    label: 'Tuning the lifts',
    init() {
      // Note: spoke cabs.
      // Note: cab meshes per lighting zone (ring at the tower, spoke on the ride, garden at the kiosk); preDraw swaps them as the cab moves.
      const ZL = [ZR, ZS, ZG], glassA = cabGlass(0), floorA = cabFloorGlass();
      for (const z of ZL) cabZ[z] = { body: buildCabBody(0, z), yoke: buildYoke(z), leaves: leafPair(CAB_R - 0.1, 0, DOOR_HA, DOOR_H, z) };
      const tLeaves = leafPair(C.TOWER_R - 0.08, 0, TDOOR_HA, TDOOR_H, ZR);
      const hatchA = buildHatchLeaf(1), hatchB = buildHatchLeaf(-1);
      for (const c of cabs) {
        spokePose(c); snapSpoke(c);
        const z0 = cabZ[ZR];
        c.zoneId = ZR;
        c.zItems = {
          body: H.render.addDynamic({ mesh: z0.body, bounds: z0.body.bounds, castShadow: true, getModel: () => c.rframe }),
          yoke: H.render.addDynamic({ mesh: z0.yoke, bounds: z0.yoke.bounds, castShadow: true, getModel: () => c.ryoke }),
          glass: H.glass.add({ positions: glassA.positions, normals: glassA.normals, bounds: glassA.bounds, opacity: 0.06, zone: ZR, dynamicModel: () => c.rframe }),
          floorGlass: addFloorGlass(floorA, ZR, () => c.rframe),
          leaves: addLeafPair(z0.leaves, () => c.rframe, () => c.door, DOOR_HA, ZR),
        };
        addLeafPair(tLeaves, () => c.tower, () => c.towerDoor, TDOOR_HA, ZR);
        H.render.addDynamic({ mesh: hatchA, bounds: hatchA.bounds, getModel: () => (c.hatch > 0.999 ? null : c.hatchL) });
        H.render.addDynamic({ mesh: hatchB, bounds: hatchB.bounds, getModel: () => (c.hatch > 0.999 ? null : c.hatchR) });
        buildSpokeStatics(c);
        c.panel = movingPanel(drawCabPanel(c), PANEL_A, () => H.zone.id(c.pivot));
        updateCab(c, 0, -1, null, false);
      }
      H.phys.addGround('elevator-spoke-cabs', cabGround);
      H.phys.addGround('elevator-kiosk-hatch', hatchGround);
      H.phys.addGround('elevator-kiosk-floor', kioskGround);
      H.phys.addWall('elevator-spoke-cab-walls', cabWalls);
      H.phys.addWall('elevator-tower-walls', towerWalls);
      H.phys.addWall('elevator-kiosk-guard', kioskWalls);
      H.phys.addStepHook('elevators', stepAll);
      if (LB()) LB().useFrameClock();

      H.interact.add({
        id: 'elevator-spoke-ride',
        test(eye) {
          const c = cabs[H.zone.nearestSpoke(geo.theta(eye))];
          if (c.state !== 'docked' || !cabInside(c, H.player.pos)) return null;
          return { prompt: c.at === 'deck' ? 'Hub Garden' : 'Ring Deck', priority: 3 };
        },
        // Note: the car operating panel button of the other landing (CTL_BUTTON; its installed binding decides).
        activate() { const c = cabs[H.zone.nearestSpoke(geo.theta(H.player.pos))]; pressBtn(liftId(c.k) + '.cab.button_' + (c.at === 'deck' ? 'garden' : 'deck')); },
      });
      H.interact.add({ id: 'elevator-cab-seat', test: cabSeatTest, activate: () => { if (cseat.on) cabStand(); else if (cseat.best >= 0) cabSit(); } });
      H.interact.add({
        id: 'elevator-spoke-call',
        test(eye) {
          const p = H.player.pos, k = H.zone.nearestSpoke(geo.theta(p)), c = cabs[k];
          const st = stationOf(p, k, 12);
          if (!st || cabInside(c, p)) return null;
          if (c.state === 'docked' && c.at === st) return null;
          // Note: independent service (LIFT_CTL setting): the landing panel shows its INDEPENDENT lamp; a press still reaches the installed request procedure.
          if (serviceOf(k) === 'independent') return { prompt: 'Lift in independent service', priority: 2 };
          if (c.state === 'riding' && c.to === st) return null;
          if (called(k, st)) return null;
          return { prompt: 'Call elevator', priority: 2 };
        },
        activate() {
          const p = H.player.pos, k = H.zone.nearestSpoke(geo.theta(p)), c = cabs[k], st = stationOf(p, k, 12);
          if (!st) return;
          pressBtn(liftId(k) + '.landing_' + st + '.call_button');
          evt(c, 'called', { from: st });
        },
      });
      const cabA = geo.deckPoint(0, 0, 0);
      H.places.add({ id: 'cab-A', label: 'Spoke A lift cab', pos: cabA.pos, look: cabA.t });
      H.zone.addLabeler((p, zone) => {
        if (zone !== 'spoke') return null;
        const rho = Math.hypot(p[0], p[2]);
        return 'Spoke ' + C.SPOKE_LABELS[H.zone.nearestSpoke(geo.theta(p))] + ' · Elevator · ' + (rho / RHO_DECK).toFixed(2) + ' g';
      });

      // Note: central lift.
      centralPose(); snapCentral();
      for (let e = 0; e < 2; e++) {
        const s = e === 0 ? -S_DOCK : S_DOCK, ax = geo.cliftPoint(s), up = geo.up(ax);
        v3.addScaled(stations[e].pos, ax, up, -HALF - SFL);
        geo.basis(stations[e].pos, 0, 1, stations[e].basis);
      }
      buildCentralStatics();
      const cbody = buildCabBody(CA0, ZG, true), cglass = cabGlass(CA0), cleaves = leafPair(CAB_R - 0.1, CA0, DOOR_HA, DOOR_H, ZG);
      H.render.addDynamic({ mesh: cbody, bounds: cbody.bounds, castShadow: true, getModel: () => cab.rframe });
      H.glass.add({ positions: cglass.positions, normals: cglass.normals, bounds: cglass.bounds, tint: AQUA, opacity: 0.06, zone: ZG, dynamicModel: () => cab.rframe });
      addFloorGlass(floorA, ZG, () => cab.rframe);
      addLeafPair(cleaves, () => cab.rframe, () => cab.door, DOOR_HA, ZG);
      const sLeaves = leafPair(7.44, 0, 0.16, 2.9, ZG);
      for (let e = 0; e < 2; e++) addLeafPair(sLeaves, () => stations[e].basis, () => stations[e].door, 0.16, ZG);
      cab.panel = movingPanel(drawCliftPanel, CA0 + PANEL_A, () => ZG);
      H.phys.addGround('central-lift-cab', cliftGround);
      H.phys.addGround('central-lift-stations', stationGround);
      H.phys.addWall('central-lift-cab-wall', cliftWalls);
      H.phys.addWall('central-lift-stations', stationWalls);
      H.phys.addWall('central-lift-shaft', shaftWalls);
      H.interact.add({
        id: 'central-lift-ride',
        test() {
          if (cab.state !== 'docked' || !cliftInside(H.player.pos)) return null;
          return { prompt: 'Cross to far side', priority: 3 };
        },
        activate() { pressBtn('transport.central.cab.button_' + (cab.at === 0 ? 'b' : 'a')); },
      });
      H.interact.add({
        id: 'central-lift-call',
        test() {
          const p = H.player.pos, e = nearStation(p);
          if (e < 0 || cliftInside(p)) return null;
          if (cab.state === 'docked' && cab.at === e) return null;
          if (serviceOf('central') === 'independent') return { prompt: 'Lift in independent service', priority: 1 };
          if (called('central', e === 1 ? 'b' : 'a')) return null;
          return { prompt: 'Call elevator', priority: 1 };
        },
        activate() {
          const e = nearStation(H.player.pos);
          if (e < 0) return;
          pressBtn('transport.central.landing_' + (e === 1 ? 'b' : 'a') + '.call_button');
          cevt('called');
        },
      });
      H.interact.add({
        id: 'central-lift-node-stop',
        test() {
          if (H.player.attached !== 'central-lift' || cab.state !== 'riding' || cab.mode !== 'main' || !(cab.phase === 'moving' || cab.phase === 'closing')) return null;
          if (progressOf(cab.s, cab.dir) > S_DOCK - D_S - 1 || cab.nodeStop) return null;
          return { prompt: 'Stop at node', priority: 3 };
        },
        activate() { pressBtn('transport.central.cab.button_node'); cevt('node-stop'); },
      });
      H.interact.add({
        id: 'central-lift-continue',
        test() {
          if (cab.phase !== 'hold' || H.player.attached !== 'central-lift') return null;
          return { prompt: 'Continue to ' + (cab.dir > 0 ? 'Station B' : 'Station A'), priority: 3 };
        },
        activate() { pressBtn('transport.central.cab.button_' + (cab.dir > 0 ? 'b' : 'a')); },
      });
      buildLiftButtons();
      const f0 = geo.frameAt(C.CLIFT_END_THETA[0]);
      H.places.add({ id: 'central-lift-cab', label: 'Central lift cab', pos: cab.floor.slice(), look: f0.t });

      // Note: zero-g spaces (X9 node, X2 transfer pod and spindle cupola).
      buildNodeStatics();
      const podIn = buildPodInterior(ZG), podInX = buildPodInterior(ZX), podHatch = buildPodHatch(ZG), podHatchX = buildPodHatch(ZX), podExt = buildPodExterior();
      H.render.addDynamic({ mesh: podIn, bounds: podIn.bounds, castShadow: true, getModel: () => (pod.at === 'node' ? POD_NODE_FRAME : null) });
      H.render.addDynamic({ mesh: podInX, bounds: podInX.bounds, castShadow: true, getModel: () => (pod.at === 'cupola' ? cup.podR : null) });
      H.render.addDynamic({ mesh: podHatch, bounds: podHatch.bounds, castShadow: true, getModel: () => (pod.at === 'node' ? pod.hatchM : null) });
      H.render.addDynamic({ mesh: podHatchX, bounds: podHatchX.bounds, castShadow: true, getModel: () => (pod.at === 'cupola' ? pod.hatchM : null) });
      H.render.addDynamic({ mesh: podExt, bounds: podExt.bounds, castShadow: true, getModel: () => (pod.at === 'node' && pod.state !== 'transit' ? IDENT : null) });
      const shutN = buildDockShutter(ZG), shutX = buildDockShutter(ZX);
      H.render.addDynamic({ mesh: shutN, bounds: shutN.bounds, castShadow: false, getModel: () => (pod.at !== 'node' ? POD_NODE_FRAME : null) });
      H.render.addDynamic({ mesh: shutX, bounds: shutX.bounds, castShadow: false, getModel: () => (pod.at !== 'cupola' ? cup.podR : null) });
      cupolaFrames(cup.frame, cup.podFrame); cup.prevFrame.set(cup.frame); cup.rframe.set(cup.frame); m4.multiply(cup.podR, cup.rframe, POD_CUP_OFF);
      const cupMesh = buildCupola(), dome = domeGlass();
      H.render.addDynamic({ mesh: cupMesh, bounds: cupMesh.bounds, castShadow: true, getModel: () => cup.rframe });
      H.glass.add({ positions: dome.positions, normals: dome.normals, bounds: dome.bounds, tint: [0.86, 0.93, 0.95], opacity: 0.045, zone: ZX, dynamicModel: () => cup.rframe });
      const wallQuad = (a, r, y, hw, hh) => { const c = la(a, r, y), rx = Math.sin(a), rz = Math.cos(a); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [c[0] + rx * hw * sx, c[1] + hh * sy, c[2] + rz * hw * sx]); };
      pod.panel = quadPanel(drawPodPanel, wallQuad(Math.PI / 3, POD_R - 0.095, 1.45, 0.34, 0.2125), () => (pod.at === 'node' ? ZG : ZX));
      cup.panel = quadPanel(drawCupolaPanel, wallQuad(Math.PI / 2, CUP_R - 0.085, 1.6, 0.44, 0.275), () => ZX);
      H.phys.addFloatVolume('node', nodeVol);
      H.phys.addFloatVolume('pod-node', podVol('node'));
      H.phys.addFloatVolume('pod-cupola', podVol('cupola'));
      H.phys.addFloatVolume('cupola', cupVol);
      H.interact.add({
        id: 'transfer-pod-ride',
        test() {
          const fl = H.player.floating;
          if (pod.state !== 'idle' || fl !== 'pod-' + pod.at || H.phys.float.c[1] > POD_L - 0.6) return null;
          return { prompt: pod.at === 'node' ? 'Ride to spindle cupola' : 'Ride to garden node', priority: 3 };
        },
        activate() { pressBtn('transport.pod.cab.button_' + (pod.at === 'node' ? 'cupola' : 'node')); },
      });
      H.interact.add({
        id: 'transfer-pod-call',
        test() {
          const fl = H.player.floating;
          if (pod.state !== 'idle') return null;
          if (fl === 'node' && pod.at !== 'node' && H.player.pos[1] < -5) return { prompt: 'Call transfer pod', priority: 2 };
          if (fl === 'cupola' && pod.at !== 'cupola') return { prompt: 'Call transfer pod', priority: 2 };
          return null;
        },
        activate() { pressBtn('transport.pod.landing_' + (H.player.floating === 'node' ? 'node' : 'cupola') + '.call_button'); },
      });
      // Note: teleport places for the zero-g spaces; the cupola entry follows the despun room every frame (update).
      H.places.add({ id: 'central-lift-node', label: 'Central lift · node', pos: nodePt(0, 0, 6.5), look: NU, zone: 'garden' });
      cupPlace = H.places.add({ id: 'spindle-cupola', label: 'Spindle · traffic cupola', pos: [0, 0, 0], look: [1, 0, 0], zone: 'exterior' });
      syncCupPlace();
      // Note: after a teleport the pod waits wherever the player now is (so the cupola is never left without it).
      H.events.on('teleport', (e) => { if (e && e.resume) return; placePod(e && e.pos && Math.abs(e.pos[1] - CUP_Y) < 40 ? 'cupola' : 'node'); });
    },
    lateInit() {
      // Note: zero-g space labels, registered late so they win over the garden's area labels.
      H.zone.addLabeler((p) => {
        if (Math.abs(p[1] - CUP_Y) < 12 && Math.hypot(p[0], p[2]) < 30) return 'Spindle · Traffic Cupola · 0 g';
        if (v3.distSq(p, C.CLIFT_MID) > 16 * 16) return null;
        if (p[1] < -10.1) return 'Transfer Pod · ' + (C.CLIFT_OFFSET / RHO_DECK).toFixed(2) + ' g';
        return v3.distSq(p, C.CLIFT_MID) < C.CLIFT_NODE_R * C.CLIFT_NODE_R ? 'Central Lift · Node · ' + (Math.hypot(p[0], p[2]) / RHO_DECK).toFixed(2) + ' g' : null;
      });
    },
    update(dt) {
      // Note: rides hold while paused or out of walk mode (player physics, which advances the cabs, is frozen then too).
      if (H.app.paused || H.camera.mode !== 'walk') dt = 0;
      const pl = H.player, p = pl.pos, pk = H.zone.nearestSpoke(geo.theta(p)), st = stationOf(p, pk, 12);
      for (const c of cabs) updateCab(c, dt, pk, st, c.k === pk && cabInside(c, p));
      updateClift(dt);
      updatePod(dt);
      syncCupPlace();
    },
    preDraw() { syncRender(); },
    drawOpaque(f) {
      const prog = H.panel.program();
      if (!prog) return;
      const gl = H.gl.ctx;
      gl.disable(gl.CULL_FACE);
      prog.use();
      for (let i = 0; i < panels.length; i++) {
        const mp = panels[i];
        if (!mp.near) continue;
        prog.tex('uPanel', mp.pn.texture, 0);
        prog.set1f('uBright', mp.pn.brightness);
        prog.set1i('uZone', mp.zone);
        f.drawMesh(mp.mesh);
      }
    },
  });
})();
} catch (e) { __halcyonFileError("60-elevators.js", e); } }
