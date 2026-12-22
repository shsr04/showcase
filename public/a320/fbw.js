// Fly-by-wire control laws. Angles in rad inside, surface positions in deg.
import { A320 } from "./physics.js";
const rad = Math.PI / 180,
  g0 = 9.80665;
const bound = (x, a, b) => Math.max(a, Math.min(x, b));
const KP = 6,
  KI = 5;
const slew = (now, want, step) => now + bound(want - now, -step, step);

/**
 * Angle of attack limits in rad, as fractions of the usable lift range:
 * alpha max near 1.04 and alpha prot near 1.12 times the stall speed.
 */
export function alphaLimits(s) {
  const at = (k) => s.zeroAlpha + k * (s.stallAlpha - s.zeroAlpha);
  return { max: at(0.92), prot: at(0.8), floor: at(0.87) };
}

/**
 * One control step. x and y are the sidestick, s is the state returned by
 * the rigid body, ap carries autopilot targets or is null.
 * Normal law needs an ELAC, direct law a SEC, anything needs hydraulics.
 */
export function control(f, h, x, y, s, ap) {
  const c = (f.fbw ??= { i: 0, bank: 0, air: f.ground ? 0 : 1, trim: 0 });
  const hyd = f.hydG || f.hydB || f.hydY;
  const normal = f.cpu.elac;
  const direct = !normal && f.cpu.sec;
  if (!normal && !direct) x = y = 0;
  if (ap) x = y = 0;
  c.air = slew(c.air, s.wow ? 0 : 1, s.wow ? h / 0.6 : h / 2);
  const V = Math.max(s.V, 45),
    gV = g0 / V;
  const sched = 3000 / Math.max(s.qbar, 600);
  const B = f.rb,
    ct = Math.cos(s.theta),
    cp = Math.cos(s.phi),
    sp = Math.sin(s.phi);
  const lim = alphaLimits(s);
  const high = f.flapPos > 1 || f.slatPos > 1;
  const nzMax = high ? 2 : 2.5,
    nzMin = high ? 0 : -1;

  // Pitch: the stick commands load factor, neutral holds the flight path.
  // Direct stick to elevator gearing is progressive around neutral.
  const ground = -y * (0.4 + 0.6 * Math.abs(y)) * (y > 0 ? 30 : 17);
  let elev = ground;
  c.prot = false;
  if (normal) {
    const level = ct / Math.cos(bound(s.phi, -33 * rad, 33 * rad));
    let nzc =
      level +
      (ap
        ? bound((ap.vz + B.vd) * 0.08, -0.3, 0.3)
        : y > 0
          ? y * (nzMax - 1)
          : y * (1 - nzMin));
    nzc = bound(nzc, nzMin, nzMax);
    let qc = gV * (nzc - ct * cp);
    // Angle of attack protection: full back stick holds alpha max.
    const hold =
      1.5 * (lim.prot + Math.max(y, 0) * (lim.max - lim.prot) - s.alpha);
    const guard = hold < qc;
    if (guard) qc = hold;
    c.prot = guard && s.alpha > lim.prot - 0.5 * rad;
    // Pitch attitude limits +30 and -15 degrees, +25 in CONF FULL.
    qc = Math.min(qc, 1.2 * ((f.flapPos > 30 ? 25 : 30) * rad - s.theta));
    qc = Math.max(qc, 1.2 * (-15 * rad - s.theta));
    // High speed protection: nose-down authority fades towards VMO + 6 kt
    // or MMO + 0.01, beyond that the law pulls up.
    const over =
      Math.max(f.ias - A320.vmo - 6, (f.mach - A320.mmo - 0.01) * 600) -
      10 * Math.max(-y, 0);
    qc = Math.max(qc, over * 0.0012);
    // Flare law: nose-down bias below 30 ft makes the pilot pull to flare.
    if (!ap && !s.wow && f.agl < 9 && c.flare > 0) {
      qc -= 0.25 * rad;
      c.flare -= h;
    } else if (f.agl > 30) c.flare = 8;
    // Normal law tracks the flight path, the protection tracks alpha.
    const path = guard ? qc : gV * (s.nz - ct * cp);
    const drive = guard ? qc : qc - path;
    const raw =
      -(sched * (3.9 * (qc - B.q) + KP * (qc - path) + KI * c.i)) / rad;
    // Stop integrating while the elevator is on its stop.
    if (c.air > 0 && !((raw < -30 && drive > 0) || (raw > 17 && drive < 0)))
      c.i += drive * h;
    if (c.air === 0) c.i = 0;
    elev = ground + (raw - ground) * c.air;
    // Auto trim: the stabiliser slowly takes over a held elevator deflection.
    if (
      hyd &&
      c.air === 1 &&
      !c.prot &&
      Math.abs(s.phi) < 33 * rad &&
      s.nz < 1.25 &&
      f.agl > 15
    ) {
      const move = bound(f.elevator * 0.4, -0.3, 0.3) * h;
      const ths = bound(f.ths + move, -13.5, 4);
      // Hand the moment over so the elevator does not have to wait for it.
      c.i += ((ths - f.ths) * rad) / A320.tau / (KI * sched);
      f.ths = ths;
    }
  }
  // Alpha floor commands takeoff thrust at high angle of attack.
  if (normal && !s.wow && f.agl > 30 && s.alpha > lim.floor) f.aFloor = true;
  else if (s.wow || s.alpha < lim.prot - 1 * rad) f.aFloor = false;

  // Roll: the stick commands roll rate, neutral holds bank up to 33 degrees.
  const roll = s.wow ? 0 : x;
  let ail = roll * 25;
  if (normal) {
    let rate = roll * 15 * rad;
    if (ap) c.bank = slew(c.bank, ap.bank * rad, 5 * rad * h);
    else if (s.wow) c.bank = 0;
    else {
      c.bank += rate * h;
      if (Math.abs(roll) < 0.02 && Math.abs(c.bank) > 33 * rad)
        c.bank -= Math.sign(c.bank) * Math.min(Math.abs(c.bank) - 33 * rad, 4 * rad * h);
      c.bank = bound(c.bank, s.phi - 0.2, s.phi + 0.2);
    }
    const most = (c.prot ? 45 : 67) * rad;
    rate = bound(
      rate + 2 * (c.bank - s.phi),
      Math.max(-15 * rad, 2 * (-most - s.phi)),
      Math.min(15 * rad, 2 * (most - s.phi)),
    );
    const phiDot = B.p + Math.tan(s.theta) * (B.q * sp + B.r * cp);
    ail =
      ((0.48 / 0.11) * (A320.b / (2 * V)) * rate +
        2.8 * sched * (rate - phiDot)) /
      rad;
  }

  // Yaw: damper and turn coordination in flight, pedals and steering on
  // the ground. Without pedals the stick steers on the ground.
  const travel = 25 - 21.6 * bound((f.ias - 160) / 220, 0, 1);
  const pedal = bound((s.wow ? x : 0) + (f.RUD ?? 0) / 100 + (ap?.pedal ?? 0), -1, 1);
  let rud = pedal * travel + (f["RUD TRIM"] ?? 0);
  if (!s.wow && f.cpu.fac) {
    const turn = gV * sp * ct;
    if (ap?.align !== undefined) {
      // Decrab: point the nose down the runway just before touchdown.
      let turnTo = (ap.align * rad - s.psi) % (2 * Math.PI);
      if (turnTo > Math.PI) turnTo -= 2 * Math.PI;
      if (turnTo < -Math.PI) turnTo += 2 * Math.PI;
      rud += (2.5 * turnTo - 1.5 * B.r) / rad;
    } else {
      if (ap) c.trim = bound(c.trim + 0.3 * s.beta * h, -0.3, 0.3);
      // Rudder for the steady yaw rate of the turn, sideslip feedback on top.
      // Pedals command up to 15 degrees of sideslip.
      rud +=
        (3 * (s.beta + pedal * 15 * rad) -
          0.5 * (B.r - turn) +
          (1.67 * turn * A320.b) / (2 * V) +
          c.trim) /
        rad;
    }
  }
  if (hyd) {
    f.elevator = slew(f.elevator, bound(elev, -30, 17), 30 * h);
    f.aileron = slew(f.aileron, bound(ail, -25, 25), 50 * h);
    f.rudder = slew(f.rudder, bound(rud, -travel, travel), 40 * h);
  }
  // Nose wheel steering: pedals up to 6 degrees, fading out between 40 and
  // 130 kt, tiller up to 75 degrees, fading out between 20 and 70 kt.
  const gs = Math.hypot(B.vn, B.ve);
  const steer =
    6 * pedal * bound((67 - gs) / 46, 0, 1) +
    0.75 * bound(f.TILLER ?? 0, -100, 100) * bound((36 - gs) / 26, 0, 1);
  f.castor = !(f.hydY || f.hydG);
  f.nws = f.castor ? 0 : slew(f.nws ?? 0, bound(steer, -75, 75), 40 * h);
}
