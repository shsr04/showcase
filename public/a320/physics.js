// SI units except headings, indicated knots and QNH in hPa.
// Six-degree-of-freedom rigid body. Body axes: x forward, y right, z down.
// Local frame: north, east, down. See credits.txt for data and assumptions.
const rad = Math.PI / 180,
  g0 = 9.80665,
  R = 287.05;
const bound = (x, a, b) => Math.max(a, Math.min(x, b));
function table(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++)
    if (x <= xs[i])
      return (
        ys[i - 1] +
        ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1])
      );
  return ys[ys.length - 1];
}

/** Airframe reference data for the A320-200 with CFM56-5B4 engines. */
export const A320 = {
  S: 122.6, // wing area
  b: 34.1, // span
  c: 4.19, // mean aerodynamic chord
  Sh: 31, // horizontal tail area
  lt: 16.5, // tail arm from 25 % chord
  at: 3.6, // tail lift slope per rad
  etaT: 0.95, // tail dynamic pressure ratio
  tau: 0.46, // elevator effectiveness
  a: 5.5, // wing-body lift slope per rad
  CL0: 0.2,
  hac: 0.2, // wing-body aerodynamic centre, fraction of chord
  cg: 0.28,
  deda: 0.45, // downwash gradient
  oew: 42600,
  payload: 9000,
  thrust: 120000, // static sea level thrust per engine
  engine: [2.6, 5.75, 1.05], // x, |y|, z of the thrust line
  cgHeight: 3.3, // centre of gravity above the wheel reference at rest
  // x, y, z of the extended wheel, spring rate, damping
  gear: [
    [11.5, 0, 3.48, 2.9e5, 5e4],
    [-1.14, -3.795, 3.5, 1.2e6, 2.4e5],
    [-1.14, 3.795, 3.5, 1.2e6, 2.4e5],
  ],
  stroke: 0.47,
  // Airframe points that must never touch the ground.
  hull: [
    ["tail", -15.9, 0, 0.2],
    ["wing", 1.5, -5.75, 2.75],
    ["wing", 1.5, 5.75, 2.75],
    ["wing", -4.5, -17.05, -1.4],
    ["wing", -4.5, 17.05, -1.4],
    ["belly", 15.5, 0, 1.6],
    ["belly", 6, 0, 2],
    ["belly", -7, 0, 2],
  ],
  vmo: 350,
  mmo: 0.82,
};

export function atmosphere(h, qnh = 1013.25) {
  const t = 288.15 - 0.0065 * Math.min(11000, h);
  const pressure =
    qnh *
    100 *
    Math.pow(t / 288.15, g0 / (R * 0.0065)) *
    Math.exp((-g0 * Math.max(0, h - 11000)) / (R * t));
  return {
    temperature: t,
    density: pressure / (R * t),
    pressure,
    sound: Math.sqrt(1.4 * R * t),
  };
}

/** Wind vector at the aircraft. The reported wind applies at 10 m height. */
export function windAt(f, weather) {
  const time = f.elapsed ?? 0,
    agl = Math.max(0, f.agl ?? 0);
  const from = (weather.from ?? 270) * rad;
  // Neutral boundary layer power law, constant above 1000 m.
  const profile = Math.pow(bound(agl + 3, 1, 1000) / 10, 0.143);
  const fade = 1 - 0.65 * bound((agl - 600) / 2400, 0, 1);
  const gust = (weather.gust ?? 0) * 0.514444 * fade;
  const speed =
    (weather.knots ?? 0) * 0.514444 * profile +
    gust *
      (0.48 * Math.sin(0.63 * time) +
        0.33 * Math.sin(1.93 * time) +
        0.19 * Math.sin(4.31 * time));
  const side =
    gust *
    (0.3 * Math.sin(0.47 * time + 1) +
      0.2 * Math.sin(1.31 * time + 2) +
      0.1 * Math.sin(3.7 * time));
  return {
    east: -speed * Math.sin(from) - side * Math.cos(from),
    north: -speed * Math.cos(from) + side * Math.sin(from),
    up:
      gust *
      (0.32 * Math.sin(time * 1.25) + 0.12 * Math.sin(time * 3.1)) *
      bound(agl / 40, 0, 1),
  };
}

export function airflow(f, weather) {
  const air = atmosphere(f.alt, weather.qnh);
  const wind = windAt(f, weather);
  const heading = f.h * rad,
    b = f.rb;
  let vn, ve, vd;
  if (b) {
    vn = b.vn;
    ve = b.ve;
    vd = b.vd;
  } else {
    // Public v is ground speed on wheels and horizontal airspeed in flight.
    const k = f.ground ? 0 : 1;
    vn = f.v * Math.cos(heading) + k * wind.north;
    ve = f.v * Math.sin(heading) + k * wind.east;
    vd = -f.vs;
  }
  const an = vn - wind.north,
    ae = ve - wind.east,
    ad = vd + wind.up;
  const tas = Math.hypot(an, ae, ad);
  const mach = tas / air.sound;
  const impact = air.pressure * ((1 + 0.2 * mach * mach) ** 3.5 - 1);
  const ias =
    340.294 * Math.sqrt(5 * ((impact / 101325 + 1) ** (2 / 7) - 1)) * 1.943844;
  return {
    ...air,
    ...wind,
    along: wind.north * Math.cos(heading) + wind.east * Math.sin(heading),
    cross: wind.east * Math.cos(heading) - wind.north * Math.sin(heading),
    forward: an * Math.cos(heading) + ae * Math.sin(heading),
    tas,
    ias,
    mach,
    q: 0.5 * air.density * tas * tas,
  };
}

export function massProps(f) {
  const fuel = f.fuel ?? 0;
  return {
    mass: A320.oew + A320.payload + fuel,
    // Wing tanks sit far from the roll axis and close to the pitch axis.
    Ixx: 0.95e6 + 30 * fuel,
    Iyy: 3.6e6 + 8 * fuel,
    Izz: 4.4e6 + 36 * fuel,
  };
}

/** Slat and flap contributions for surface angles in degrees. */
export function highLift(flap, slat) {
  const F = [0, 10, 15, 20, 35],
    S = [0, 18, 22, 27];
  return {
    cl0: table(F, [0, 0.35, 0.5, 0.63, 0.95], flap),
    clmax:
      1.45 +
      table(F, [0, 0.22, 0.37, 0.5, 0.7], flap) +
      table(S, [0, 0.5, 0.54, 0.58], slat),
    cd:
      table(F, [0, 0.006, 0.016, 0.028, 0.052], flap) +
      table(S, [0, 0.006, 0.007, 0.008], slat),
  };
}

/**
 * Aerodynamic forces and moments about the centre of gravity, body axes.
 * Input: air-relative body velocity u v w, body rates p q r, rho, sound,
 * flap and slat degrees, gear and spoiler fractions, surface angles de da dr
 * and stabiliser ih in rad, wheel height agl.
 */
export function aero(s) {
  const { S, b, c, Sh, at, etaT, tau, a, CL0, hac, cg, deda } = A320;
  const V = Math.hypot(s.u, s.v, s.w),
    Vs = Math.max(V, 15);
  const alpha = V > 0.3 ? Math.atan2(s.w, s.u) : 0;
  const sb = V > 0.3 ? bound(s.v / V, -1, 1) : 0;
  const qbar = 0.5 * s.rho * V * V,
    mach = V / s.sound;
  const hl = highLift(s.flap, s.slat);
  // Compressibility raises the lift slope and lowers the buffet boundary.
  const pg = 1 / Math.sqrt(1 - 0.82 * Math.min(mach, 0.85) ** 2);
  const fM = 1 - 0.45 * bound((mach - 0.25) / 0.57, 0, 1) ** 1.5;
  const clmax = hl.clmax * fM,
    clmin = -0.9 * fM;
  const linear = pg * (CL0 + a * alpha) + hl.cl0;
  const stallAlpha = ((clmax - hl.cl0) / pg - CL0) / a;
  const negAlpha = ((clmin - hl.cl0) / pg - CL0) / a;
  const width = 1.3 * rad;
  const sig = Math.min(
    1,
    1 / (1 + Math.exp(-(alpha - stallAlpha - 2 * width) / width)) +
      1 / (1 + Math.exp(-(negAlpha - 2 * width - alpha) / width)),
  );
  const post = 1.05 * Math.sin(2 * alpha) + 0.35 * hl.cl0 * Math.cos(alpha);
  // Ground effect after McCormick, wing about 3 m above the wheels.
  const hb = Math.max(0.5, (s.agl ?? 1e4) + 3) / b;
  const ge = 1 / (1 + (16 * hb) ** 2);
  let clw =
    (bound(linear, clmin, clmax) * (1 - sig) + post * sig) * (1 + 0.2 * ge);
  // Close to the ground the downwash at the tail drops sharply.
  const eps = (deda / a) * clw * Math.max(0, 1 - 1.3 * ge);
  const sp = s.splr ?? 0;
  clw -= sp * (0.1 + 0.5 * Math.max(clw, 0));
  const lt = A320.lt - (cg - 0.25) * c;
  const alphaT = alpha - eps + s.ih + (s.q * lt) / Vs;
  const clt = bound(at * pg * (alphaT + tau * s.de), -1.15, 1.15);
  const L = qbar * (S * clw + etaT * Sh * clt);
  const CL = clw + (etaT * Sh * clt) / S;
  const wave = Math.min(
    0.3,
    20 * Math.max(0, mach - (0.76 - 0.12 * bound(CL, 0, 1))) ** 4,
  );
  const CD =
    0.02 +
    0.017 * (s.gear ?? 0) +
    hl.cd +
    0.09 * sp ** 1.5 +
    (0.04 + 0.006 * (s.flap / 35)) * CL * CL * (1 - ge) +
    wave +
    sig * 1.9 * Math.sin(alpha) ** 2 +
    2 * Math.max(0, alpha - stallAlpha + 4 * rad) ** 2 * (1 - sig) +
    0.5 * sb * sb;
  const D = qbar * S * CD;
  const ca = Math.cos(alpha),
    sa = Math.sin(alpha);
  const ph = (s.p * b) / (2 * Vs),
    qh = (s.q * c) / (2 * Vs),
    rh = (s.r * b) / (2 * Vs);
  // A stalled wing carries its load further aft and loses roll damping.
  const arm = (cg - hac) * (1 - sig) + (cg - 0.42) * sig;
  const cm =
    -0.05 -
    0.3 * hl.cl0 +
    clw * arm -
    3 * qh +
    0.04 * sp -
    0.01 * (s.gear ?? 0);
  const clc = bound(CL, 0, 2);
  return {
    X: -D * ca + L * sa,
    Y: qbar * S * (-0.9 * sb - 0.32 * s.dr),
    Z: -D * sa - L * ca,
    Mx:
      qbar *
      S *
      b *
      ((-0.08 - 0.06 * clc) * sb -
        0.48 * (1 - 1.25 * sig) * ph +
        (0.08 + 0.22 * clc) * rh +
        0.11 * s.da -
        0.012 * s.dr),
    My: qbar * S * c * cm - qbar * etaT * Sh * clt * lt,
    Mz:
      qbar *
      S *
      b *
      (0.2 * sb - 0.1 * clc * ph - 0.25 * rh + 0.15 * s.dr - 0.004 * s.da),
    alpha,
    beta: Math.asin(sb),
    V,
    qbar,
    mach,
    L,
    D,
    CL,
    sig,
    stallAlpha,
    zeroAlpha: (-hl.cl0 / pg - CL0) / a,
  };
}

/** Steady flight solution: angle of attack, stabiliser angle and thrust. */
export function trim(f, air, tas, gamma) {
  const W = massProps(f).mass * g0;
  let alpha = 0.05,
    ih = 0,
    thrust = 0;
  for (let i = 0; i < 80; i++) {
    const r = aero({
      u: tas * Math.cos(alpha),
      v: 0,
      w: tas * Math.sin(alpha),
      p: 0,
      q: 0,
      r: 0,
      rho: air.density,
      sound: air.sound,
      flap: f.flapPos,
      slat: f.slatPos,
      gear: f.gearPos,
      splr: f.splrPos,
      de: 0,
      da: 0,
      dr: 0,
      ih,
    });
    thrust = (r.D + W * Math.sin(gamma)) / Math.cos(alpha);
    alpha +=
      (0.6 * (W * Math.cos(gamma) - r.L - thrust * Math.sin(alpha))) /
      (r.qbar * A320.S * A320.a);
    ih +=
      (0.6 * (r.My + thrust * A320.engine[2])) /
      (r.qbar * A320.etaT * A320.Sh * A320.at * A320.lt);
  }
  return { alpha, ths: ih / rad, thrust };
}

export function fromEuler(h, pitch, bank) {
  const a = (bank * rad) / 2,
    b = (pitch * rad) / 2,
    c = (h * rad) / 2;
  const ca = Math.cos(a),
    sa = Math.sin(a),
    cb = Math.cos(b),
    sb = Math.sin(b),
    cc = Math.cos(c),
    sc = Math.sin(c);
  return [
    ca * cb * cc + sa * sb * sc,
    sa * cb * cc - ca * sb * sc,
    ca * sb * cc + sa * cb * sc,
    ca * cb * sc - sa * sb * cc,
  ];
}
export function toEuler(b) {
  const { q0, q1, q2, q3 } = b;
  return {
    pitch: -Math.asin(bound(2 * (q1 * q3 - q0 * q2), -1, 1)) / rad,
    bank: Math.atan2(2 * (q2 * q3 + q0 * q1), 1 - 2 * (q1 * q1 + q2 * q2)) / rad,
    h: Math.atan2(2 * (q1 * q2 + q0 * q3), 1 - 2 * (q2 * q2 + q3 * q3)) / rad,
  };
}

/**
 * Advance the rigid body by h seconds. thrust holds one signed force per
 * engine. Returns the aerodynamic state, gear loads and ground contacts.
 */
export function advance(f, h, air, thrust, floor, wet) {
  const B = f.rb,
    mp = massProps(f);
  const { q0, q1, q2, q3 } = B;
  const r11 = 1 - 2 * (q2 * q2 + q3 * q3),
    r12 = 2 * (q1 * q2 - q0 * q3),
    r13 = 2 * (q1 * q3 + q0 * q2),
    r21 = 2 * (q1 * q2 + q0 * q3),
    r22 = 1 - 2 * (q1 * q1 + q3 * q3),
    r23 = 2 * (q2 * q3 - q0 * q1),
    r31 = 2 * (q1 * q3 - q0 * q2),
    r32 = 2 * (q2 * q3 + q0 * q1),
    r33 = 1 - 2 * (q1 * q1 + q2 * q2);
  const an = B.vn - air.north,
    ae = B.ve - air.east,
    ad = B.vd + air.up;
  const A = aero({
    u: r11 * an + r21 * ae + r31 * ad,
    v: r12 * an + r22 * ae + r32 * ad,
    w: r13 * an + r23 * ae + r33 * ad,
    p: B.p,
    q: B.q,
    r: B.r,
    rho: air.density,
    sound: air.sound,
    flap: f.flapPos,
    slat: f.slatPos,
    gear: f.gearPos,
    splr: f.splrPos,
    de: f.elevator * rad,
    da: f.aileron * rad,
    dr: f.rudder * rad,
    ih: f.ths * rad,
    agl: f.alt - floor,
  });
  const [ex, ey, ez] = A320.engine;
  let Fx = A.X + thrust[0] + thrust[1],
    Fy = A.Y,
    Fz = A.Z;
  let Mx = A.Mx,
    // Wheel friction acts at the ground, below the centre of gravity.
    My = A.My + (thrust[0] + thrust[1]) * ez + (f.fricX ?? 0) * A320.cgHeight,
    Mz = A.Mz + (thrust[0] - thrust[1]) * ey;
  // Landing gear: strut force along the vertical, tyre side force by slip.
  const altCG = f.alt + A320.cgHeight;
  const heading = Math.atan2(r21, r11);
  const loads = [0, 0, 0],
    sinks = [0, 0, 0];
  let Gn = 0,
    Ge = 0,
    Gd = 0,
    Tn = 0,
    Te = 0,
    Td = 0,
    grip = 0,
    bottomed = -1;
  const down = f.gearPos > 0.98;
  const muSide = wet ? 0.4 : 0.7,
    muBrake = (wet ? 0.3 : 0.5) * (f.brakePos ?? 0);
  if (down)
    for (let i = 0; i < 3; i++) {
      const [x, y, z, k, c] = A320.gear[i];
      const pn = r11 * x + r12 * y + r13 * z,
        pe = r21 * x + r22 * y + r23 * z,
        pd = r31 * x + r32 * y + r33 * z;
      const pen = floor - altCG + pd;
      if (pen <= 0) continue;
      const wx = B.q * z - B.r * y,
        wy = B.r * x - B.p * z,
        wz = B.p * y - B.q * x;
      const un = B.vn + r11 * wx + r12 * wy + r13 * wz,
        ue = B.ve + r21 * wx + r22 * wy + r23 * wz,
        ud = B.vd + r31 * wx + r32 * wy + r33 * wz;
      const N = Math.max(
        0,
        // Gas spring: the oleo stiffens towards the end of its stroke.
        k * pen * (1 + 2.5 * (pen / A320.stroke) ** 3) +
          c * ud * (ud > 0 ? 1 : 1.6),
      );
      if (!f.gearN[i]) sinks[i] = ud;
      if (pen > A320.stroke) bottomed = Math.max(bottomed, i);
      loads[i] = N;
      if (!N) continue;
      const steer = heading + (i ? 0 : (f.nws ?? 0) * rad);
      const fn = Math.cos(steer),
        fe = Math.sin(steer);
      const roll = un * fn + ue * fe,
        slide = ue * fn - un * fe;
      const castor = !i && f.castor;
      const side =
        -N *
        (castor ? 0.05 : muSide) *
        bound(slide / Math.max(Math.abs(roll), 2.5) / 0.12, -1, 1);
      grip += N * (0.008 + (i ? muBrake : 0));
      const sn = -side * fe,
        se = side * fn;
      Gn += sn;
      Ge += se;
      Gd -= N;
      const qd = pd - pen;
      Tn += pe * -N - qd * se;
      Te += qd * sn - pn * -N;
      Td += pn * se - pe * sn;
    }
  Mx += r11 * Tn + r21 * Te + r31 * Td;
  My += r12 * Tn + r22 * Te + r32 * Td;
  Mz += r13 * Tn + r23 * Te + r33 * Td;
  const g = g0 * (6371000 / (6371000 + f.alt)) ** 2;
  B.vn += (h * (r11 * Fx + r12 * Fy + r13 * Fz + Gn)) / mp.mass;
  B.ve += (h * (r21 * Fx + r22 * Fy + r23 * Fz + Ge)) / mp.mass;
  B.vd += h * ((r31 * Fx + r32 * Fy + r33 * Fz + Gd) / mp.mass + g);
  // Set brakes keep a stopped aircraft in place.
  const held = f.hold && grip > 0;
  if (held) B.vn = B.ve = 0;
  // Rolling and brake friction can stop the aircraft but never reverse it.
  f.fricX = 0;
  if (grip && h > 0) {
    const cn = Math.cos(heading),
      se = Math.sin(heading);
    const along = B.vn * cn + B.ve * se;
    const cut = Math.sign(along) * Math.min(Math.abs(along), (h * grip) / mp.mass);
    B.vn -= cut * cn;
    B.ve -= cut * se;
    f.fricX = (-cut * mp.mass) / h;
  }
  const pd = (Mx - (mp.Izz - mp.Iyy) * B.q * B.r) / mp.Ixx,
    qd = (My - (mp.Ixx - mp.Izz) * B.p * B.r) / mp.Iyy,
    rd = (Mz - (mp.Iyy - mp.Ixx) * B.p * B.q) / mp.Izz;
  B.p += h * pd;
  B.q += h * qd;
  B.r = held ? 0 : B.r + h * rd;
  const k = h / 2;
  let n0 = q0 - k * (q1 * B.p + q2 * B.q + q3 * B.r),
    n1 = q1 + k * (q0 * B.p + q2 * B.r - q3 * B.q),
    n2 = q2 + k * (q0 * B.q + q3 * B.p - q1 * B.r),
    n3 = q3 + k * (q0 * B.r + q1 * B.q - q2 * B.p);
  const norm = Math.hypot(n0, n1, n2, n3);
  B.q0 = n0 / norm;
  B.q1 = n1 / norm;
  B.q2 = n2 / norm;
  B.q3 = n3 / norm;
  f.lat += (B.vn * h) / 111195;
  f.lon += (B.ve * h) / 111195 / Math.cos(f.lat * rad);
  f.alt -= B.vd * h;
  f.gearN = loads;
  // Airframe contact, evaluated with the attitude used for the forces.
  let hull = "";
  for (const [name, x, y, z] of A320.hull)
    if (floor - altCG + r31 * x + r32 * y + r33 * z > 0) {
      hull = name;
      break;
    }
  return {
    ...A,
    mass: mp.mass,
    nz: -(Fz + r13 * Gn + r23 * Ge + r33 * Gd) / (mp.mass * g0),
    wing: A.L / (mp.mass * g0),
    loads,
    sinks,
    bottomed,
    hull,
    wow: loads[1] > 0 || loads[2] > 0,
    contact: loads[0] > 0 || loads[1] > 0 || loads[2] > 0,
    theta: -Math.asin(bound(r31, -1, 1)),
    phi: Math.atan2(r32, r33),
    psi: heading,
  };
}

export function structure(f, dt) {
  // First wing bending mode as a damped oscillator driven by wing lift.
  // Limit loads follow the certified envelope, ultimate is 1.5 times limit.
  const omega = 16;
  const wing = f.wing ?? f.load;
  f.flexRate +=
    dt * (omega * omega * (0.55 * wing - f.flex) - 0.3 * omega * f.flexRate);
  f.flex += dt * f.flexRate;
  const high = (f.flapPos ?? (f.FLAP ? 10 : 0)) > 1 || (f.slatPos ?? 0) > 1;
  const top = high ? 2 : 2.5,
    bottom = high ? 0 : -1;
  const excess = Math.max(
    0,
    wing - top,
    bottom - 0.1 - wing,
    Math.abs(f.flex) / 0.55 - 3,
  );
  const overspeed = Math.max(0, f.ias / A320.vmo - 1, f.mach / A320.mmo - 1);
  // Placard speeds: slats only 230, 1+F 215, CONF 2 200, CONF 3 185, FULL 177.
  const flap = f.flapPos ?? [0, 10, 15, 20, 35][f.FLAP ?? 0],
    slat = f.slatPos ?? (f.FLAP ? 18 : 0);
  const vfe =
    flap > 21 ? 177 : flap > 16 ? 185 : flap > 11 ? 200 : flap > 1 ? 215 : 230;
  const flapExcess = flap > 1 || slat > 1 ? Math.max(0, f.ias / vfe - 1) : 0;
  const gearExcess =
    (f.gearPos ?? 0) > 0.05
      ? Math.max(0, f.ias / 280 - 1, f.mach / 0.67 - 1)
      : 0;
  f.damage = Math.min(
    1,
    f.damage +
      dt *
        (excess ** 2 * 0.35 +
          (wing > 1.5 * top || wing < 1.5 * bottom - 0.5 ? 4 : 0) +
          overspeed ** 2 * 6 +
          flapExcess ** 2 * 0.16 +
          gearExcess ** 2 * 0.3),
  );
  f.warning = f.stall
    ? "STALL"
    : overspeed || flapExcess || gearExcess
      ? "OVERSPEED"
      : excess
        ? "OVERLOAD"
        : f.damage > 0.3
          ? "AIRFRAME DAMAGE"
          : "";
}
