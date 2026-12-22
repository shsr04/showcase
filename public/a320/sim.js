import {
  A320,
  airflow,
  windAt,
  atmosphere,
  advance,
  structure,
  trim,
  fromEuler,
  toEuler,
  highLift,
  massProps,
} from "./physics.js";
import { setupSystems, systems, engines, idleN1, n1For } from "./systems.js";
import { control } from "./fbw.js";
export const D = Math.PI / 180,
  clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
  wrap = (a) => ((a % 360) + 360) % 360,
  delta = (a) => wrap(a + 180) - 180;
const slew = (now, want, step) => now + clamp(want - now, -step, step);
export function vector(lat, lon, a, b) {
  let x = (b - lon) * 111195 * Math.cos(((lat + a) * D) / 2),
    z = (lat - a) * 111195;
  return { x, z, h: wrap(Math.atan2(x, -z) / D), r: Math.hypot(x, z) };
}
export function runway(p) {
  return p[2]
    .flatMap(([i, j, a, b, c, d, w]) =>
      [
        [i, a, b, c, d],
        [j, c, d, a, b],
      ].map(([id, lat, lon, u, v]) => ({
        id,
        lat,
        lon,
        w,
        ...vector(lat, lon, u, v),
      })),
    )
    .sort((a, b) => b.r - a.r)[0];
}
export function init(a, b, approach, cold = false) {
  let t = runway(approach ? b : a),
    s = approach ? -12000 : 100;
  const f = setupSystems(
    {
      lat: t.lat + (s * Math.cos(t.h * D)) / 111195,
      lon: t.lon + (s * Math.sin(t.h * D)) / 111195 / Math.cos(t.lat * D),
      h: t.h,
      alt: approach ? b[1] + 645 : a[1],
      target: runway(b),
      elev: b[1],
      pitch: 0,
      bank: 0,
      v: approach ? 72 : 0,
      vs: approach ? -3 : 0,
      ground: !approach,
      THR: approach ? 55 : 0,
      N1: approach ? 47 : 22,
      FLAP: approach ? 4 : 1,
      GEAR: true,
      PARK: !approach,
      ARM: approach,
      SPD: approach ? 140 : 250,
      ALT: approach ? Math.round((b[1] + 645) / 30.48) * 100 : 16000,
      HDG: Math.round(t.h),
      VS: 0,
      FPA: 0,
      MACH: 0.78,
      VMODE: "OP",
      FD: true,
      LS: approach,

      elapsed: 0,
      flex: 0,
      flexRate: 0,
      damage: 0,
      fuel: approach ? 7000 : 17000,
      air: approach,
      "A/THR": approach,
      range: 40,
      RUD: 0,
      "RUD TRIM": 0,
      TILLER: 0,
      GSPLR: false,
    },
    cold,
  );
  rig(f);
  if (approach) trimFlight(f);
  return f;
}
// Lateral modes share a single steering reference. Leaving managed guidance
// captures the current heading instead of an old pre-takeoff selection.
export function selectLateral(f, mode, increment = 0) {
  if (mode === "HDG") {
    const base = f.NAV || f.captured ? Math.round(f.h) : f.HDG;
    f.HDG = wrap(base + increment);
  }
  f.NAV = mode === "NAV";
  f.APPR = f.LOC = false;
  f.captured = false;
}


// Slat and flap targets in degrees for the lever position. CONF 1 gives 1+F
// on the ground and below 210 kt when coming from CONF 2, else slats only.
function highLiftTarget(f) {
  const ias = f.ias ?? 0;
  if (f.FLAP !== f.lever) {
    if (f.FLAP === 1) f.conf1F = f.lever === 0 ? ias <= 100 : ias < 210;
    f.lever = f.FLAP;
  }
  if (ias >= 210) f.conf1F = false;
  return [
    [0, 0],
    [18, f.conf1F ? 10 : 0],
    [22, 15],
    [22, 20],
    [27, 35],
  ][f.FLAP];
}
// Create the actuator and contact state behind the cockpit levers.
function rig(f) {
  if (f.gearPos !== undefined) return;
  f.lever = f.FLAP;
  f.conf1F = f.FLAP === 1 && f.ground;
  [f.slatPos, f.flapPos] = highLiftTarget(f);
  f.gearPos = f.GEAR ? 1 : 0;
  f.splrPos = 0.55 * (+f.SPLR || 0);
  f.brakePos = f.PARK ? 1 : 0;
  f.revPos = 0;
  f.elevator = f.aileron = f.rudder = f.nws = 0;
  f.ths ??= 0;
  f.gearN = f.ground ? [1, 1, 1] : [0, 0, 0];
  f.load = 1;
  f.wing = f.drag = 0;
  f.stall = false;
  f.warning = "";
  f.out = {};
}
/** Put an airborne state into steady flight at its speed and climb rate. */
export function trimFlight(f) {
  rig(f);
  const air = atmosphere(f.alt);
  const tas = Math.hypot(f.v, f.vs);
  const t = trim(f, air, tas, Math.asin(f.vs / tas));
  const state = { ...air, mach: tas / air.sound, tas };
  state.q = 0.5 * air.density * tas * tas;
  const idle = idleN1(f, state);
  const n = n1For(t.thrust / 2, state, idle);
  f.pitch = (t.alpha + Math.asin(f.vs / tas)) / D;
  f.ths = t.ths;
  for (const e of f.engines) if (e.running) e.n = n;
  f.N1 = n;
  f.athr = (100 * (n - idle)) / (100 - idle);
  if (!f["A/THR"]) f.THR = Math.round((f.athr * 55) / 93);
}
// Rebuild the rigid body when the public state was set from outside.
function sync(f, weather) {
  const o = f.out;
  if (
    f.rb &&
    o.pitch === f.pitch &&
    o.bank === f.bank &&
    o.h === f.h &&
    o.v === f.v &&
    o.vs === f.vs
  )
    return;
  const w = windAt(f, weather),
    k = f.ground ? 0 : 1,
    hd = f.h * D;
  const [q0, q1, q2, q3] = fromEuler(f.h, f.pitch, f.bank);
  f.rb = {
    q0,
    q1,
    q2,
    q3,
    vn: f.v * Math.cos(hd) + k * w.north,
    ve: f.v * Math.sin(hd) + k * w.east,
    vd: -f.vs,
    p: 0,
    q: 0,
    r: 0,
  };
  if (f.fbw) f.fbw.bank = f.bank * D;
  f.aero = null;
}
function publish(f, air) {
  const b = f.rb,
    e = toEuler(b);
  f.pitch = e.pitch;
  f.bank = e.bank;
  f.h = wrap(e.h);
  f.vs = -b.vd;
  f.gs = Math.hypot(b.vn, b.ve);
  f.v = f.ground
    ? Math.max(0, b.vn * Math.cos(e.h * D) + b.ve * Math.sin(e.h * D))
    : Math.hypot(b.vn - air.north, b.ve - air.east);
  f.out = { pitch: f.pitch, bank: f.bank, h: f.h, v: f.v, vs: f.vs };
  f.airData = air;
  f.ias = air.ias;
  f.mach = air.mach;
}
function crash(f, cause) {
  f.crash = {
    cause,
    speed: Math.round(f.ias),
    sink: Math.round(-f.rb.vd * 197),
    bank: Math.round(toEuler(f.rb).bank),
  };
  f.end = cause;
  f.AP1 = f.AP2 = f["A/THR"] = false;
}
/** Characteristic speeds in knots for the present weight and configuration. */
function speeds(f) {
  const { mass } = massProps(f);
  const flap = f.flapPos ?? 0,
    slat = f.slatPos ?? 0;
  const stall = (cl) =>
    Math.sqrt((2 * mass * 9.81) / (1.225 * A320.S * cl)) * 1.944;
  const vs = stall(highLift(flap, slat).clmax),
    clean = stall(highLift(0, 0).clmax);
  const vfe =
    flap > 21 ? 177 : flap > 16 ? 185 : flap > 11 ? 200 : flap > 1 ? 215 : 230;
  return {
    vs,
    vls: (f.ground ? 1.13 : 1.23) * vs,
    prot: vs / Math.sqrt(0.8),
    max: vs / Math.sqrt(0.92),
    vmax: Math.min(
      A320.vmo,
      (f.ias * A320.mmo) / Math.max(0.1, f.mach),
      flap > 1 || slat > 1 ? vfe : 999,
      f.gearPos > 0.05 ? 280 : 999,
    ),
    greenDot: (2 * mass) / 1000 + 85,
    S: 1.23 * clean,
    F: 1.26 * stall(highLift(15, 22).clmax),
  };
}
/** Speed target in knots: expedite, managed, Mach or the FCU selection. */
export function speedTarget(f) {
  const v = f.speeds ?? speeds(f);
  if (f.EXPED && f.verticalMode === "OP CLB") return v.greenDot;
  if (f.EXPED && f.verticalMode === "OP DES") return 340;
  const mach = (m) => (f.ias * m) / Math.max(0.1, f.mach);
  if (f["SPD MAN"])
    return Math.max(
      v.vls + 5,
      f.FLAP === 0
        ? Math.min(f.alt < 3048 ? 250 : 300, mach(0.78))
        : [0, v.S, v.F, 0, 0][f.FLAP],
    );
  return f["SPD MACH"] ? mach(f.MACH) : f.SPD;
}
// Lateral and vertical guidance. Returns autopilot targets or null.
function guidance(f, air, x, dt) {
  const t = f.target,
    n = vector(f.lat, f.lon, t.lat, t.lon),
    b = f.rb;
  f.dist = n.r / 1852;
  f.course = n.h;
  const err = delta(n.h - t.h);
  const armed = f.APPR || f.LOC;
  let path = armed && Math.abs(err) < 35 && n.r < 35000;
  if (path) f.captured = true;
  if (f.captured && armed && n.r < 2000) path = true;
  if (!armed) f.captured = false;
  const glide = path && f.APPR;
  const along = n.r * Math.cos(err * D),
    offset = n.r * Math.sin(err * D);
  // Note: localizer aerial at the far runway end, glide aerial by the aim point.
  const far = along + t.r,
    beam = Math.atan2(offset, far) / D;
  f.ils =
    far > 0 && Math.abs(beam) < 35 && n.r < 46000
      ? {
          loc: beam,
          gs: along > -200 ? Math.atan2(f.alt - f.elev, along + 267) / D - 3 : null,
          course: t.h,
          dme: n.r / 1852,
        }
      : null;
  let hd = path
    ? t.h +
      clamp((Math.atan2(offset, Math.max(along, 600)) / D) * 2, -25, 25)
    : f.NAV
      ? n.h
      : f.HDG;
  if (path || f.NAV || f.TRK) {
    const lateral = air.east * Math.cos(hd * D) - air.north * Math.sin(hd * D);
    hd -= Math.asin(clamp(lateral / Math.max(1, air.tas), -0.7, 0.7)) / D;
  }
  f.lateralMode = path ? "LOC" : f.NAV ? "NAV" : "HDG";
  f.headingTarget = wrap(hd);
  const gs = Math.hypot(b.vn, b.ve);
  const any = f.AP1 || f.AP2;
  if (f.rollout && (gs < 3 || Math.abs(x) > 0.3 || !any)) {
    f.rollout = f.AP1 = f.AP2 = f.APPR = false;
  }
  // The autopilot takes over above 100 ft and keeps control until rollout.
  f.apOn = any && (f.rollout || (!f.ground && (f.apOn || f.agl > 30)));
  let vz;
  f.thrustMode = null;
  if (glide) {
    // Three degree path crossing the threshold at 14 m, then the flare.
    vz = clamp(
      (f.elev + 14 + along * 0.0524 - f.alt) * 0.15 - gs * 0.0524,
      -9,
      4,
    );
    vz = Math.max(vz, -0.6 - 0.22 * Math.max(0, f.agl - 0.3));
    f.verticalMode = f.rollout
      ? "ROLL OUT"
      : f.agl < 12
        ? "FLARE"
        : f.agl < 120
          ? "LAND"
          : "G/S";
    f.altLatch = null;
  } else {
    const error = f.ALT * 0.3048 - (f.altInd ?? f.alt),
      cap = error * 0.12;
    const open = f.VMODE !== "VS";
    let own;
    if (open) {
      // Open climb and descent: pitch holds the speed at fixed thrust.
      if (f.altLatch === f.ALT || !f.opOn) f.opVz = -b.vd;
      const up = error > 0;
      f.opVz = clamp(
        f.opVz +
          (0.26 * (air.ias - speedTarget(f)) + 2.8 * (f.iasRate ?? 0)) * dt,
        up ? 0 : -35,
        up ? 35 : 0,
      );
      own = f.opVz;
      if (Math.abs(error) < 30) f.altLatch = f.ALT;
    } else {
      own = f.TRK ? gs * Math.tan(f.FPA * D) : f.VS / 196.85;
    }
    f.opOn = open;
    if (own * error > 0 && Math.abs(cap) <= Math.abs(own)) f.altLatch = f.ALT;
    if (f.altLatch === f.ALT) {
      vz = clamp(cap, -15, 15);
      f.verticalMode = Math.abs(error) < 15 ? "ALT" : "ALT*";
      f.EXPED = false;
    } else {
      vz = own;
      f.verticalMode = open
        ? error > 0
          ? "OP CLB"
          : "OP DES"
        : f.TRK
          ? "FPA"
          : "V/S";
      if (open && f.apOn) f.thrustMode = error > 0 ? "CLB" : "IDLE";
    }
    // V/S mode gives up vertical speed to protect the selected speed.
    if (!f.thrustMode && f["A/THR"]) {
      const speed = speedTarget(f);
      if (vz > 0) vz = Math.max(0, vz - 0.5 * Math.max(0, speed - 8 - f.ias));
      if (vz < 0) vz = Math.min(0, vz + 0.5 * Math.max(0, f.ias - speed - 15));
    }
  }
  const low = glide && f.agl < 9;
  f.fd = {
    bank: f.rollout
      ? 0
      : clamp(delta(f.headingTarget - f.h) * 1.6, low ? -5 : -25, low ? 5 : 25),
    vz,
    align: low && !f.ground ? t.h : undefined,
    pedal: f.rollout
      ? clamp(0.03 * offset + 0.08 * delta(t.h - f.h), -1, 1)
      : 0,
    retard: low,
  };
  return f.apOn ? f.fd : null;
}
/**
 * Thrust command for a lever position. The quadrant runs from idle at 0 over
 * the CL detent at 55 and FLX/MCT at 80 to TOGA at 100, reverse is below 0.
 */
export function leverThrust(position) {
  const p = clamp(position, 0, 100);
  return p <= 55 ? (p * 93) / 55 : p <= 80 ? 93 + (p - 55) * 0.14 : 96.5 + (p - 80) * 0.175;
}
// Thrust command in percent between idle and takeoff rating.
function autothrust(f, dt, air, ap) {
  // Levers at idle disconnect autothrust, above CL they command thrust
  // directly and autothrust stays armed.
  if (f.THR <= 0 && !f.ground) f["A/THR"] = false;
  const manual = leverThrust(f.THR);
  const on = f["A/THR"] && !f.ground && f.THR <= 55;
  let lever = manual;
  f.iasRate ??= 0;
  if (dt > 0 && f.iasPrev !== undefined) {
    const rate = (air.ias - f.iasPrev) / dt;
    f.iasRate = (f.iasRate ?? 0) + (rate - (f.iasRate ?? 0)) * Math.min(1, dt / 1.5);
  }
  if (on) {
    const idle = idleN1(f, air);
    if (!f.athrOn || f.athr === undefined)
      f.athr = clamp((100 * (f.N1 - idle)) / (100 - idle), 0, 93);
    if (dt > 0) {
      const want = clamp((speedTarget(f) - air.ias) * 0.12, -1.5, 1.5);
      // Climb rating is the upper limit, RETARD closes the thrust in the flare.
      f.athr = ap?.retard
        ? Math.max(0, f.athr - 35 * dt)
        : f.thrustMode
          ? slew(f.athr, f.thrustMode === "CLB" ? manual : 0, 12 * dt)
          : clamp(f.athr + (want - f.iasRate) * 3 * dt, 0, manual);
    }
    lever = f.athr;
  }
  f.athrOn = on;
  f.iasPrev = air.ias;
  f.thrustFma = f.aFloor
    ? "A.FLOOR"
    : !on
      ? f.THR >= 100
        ? "MAN TOGA"
        : f.THR >= 80
          ? "MAN FLX"
          : f.THR > 55
            ? "MAN MCT"
            : f.ground
              ? ""
              : "MAN THR"
      : f.thrustMode || ap?.retard
        ? "THR " + (f.thrustMode ?? "IDLE")
        : f["SPD MACH"]
          ? "MACH"
          : "SPEED";
  return f.aFloor ? 100 : lever;
}
function actuators(f, h, s) {
  const [slat, flap] = highLiftTarget(f);
  // Note: slats run on green or blue, flaps on green or yellow.
  {
    // Alpha lock keeps the slats out at high angle of attack or low speed.
    const lock =
      !slat && !f.ground && (s.alpha > 8.5 * D || f.ias < 148) && f.slatPos > 0;
    if (!lock && (f.hydG || f.hydB)) f.slatPos = slew(f.slatPos, slat, 1.8 * h);
    if (f.hydG || f.hydY) f.flapPos = slew(f.flapPos, flap, 1.7 * h);
    // Speed brake lever in flight, all panels as ground spoilers.
    const lever = +f.SPLR || 0;
    if (f.hydG || f.hydB || f.hydY)
      f.splrPos = slew(
        f.splrPos,
        f.GSPLR ? 1 : s.wow ? lever : 0.55 * lever,
        2 * h,
      );
  }
  // The gear falls by gravity, retraction needs hydraulic pressure.
  if (f.GEAR || f.hydG)
    f.gearPos = slew(f.gearPos, f.GEAR ? 1 : 0, h / 9);
  // Autobrake holds a deceleration once the ground spoilers are out:
  // LO 1.7 and MED 3 m/s2, MAX applies full pressure.
  const gs = Math.hypot(f.rb.vn, f.rb.ve);
  if (h > 0) {
    const decel = ((f.gsLast ?? gs) - gs) / h;
    f.decel = (f.decel ?? 0) + (decel - (f.decel ?? 0)) * Math.min(1, h / 0.3);
  }
  f.gsLast = gs;
  const rate = f["ABRK MAX"] ? 9 : f["ABRK MED"] ? 3 : f["ABRK LO"] ? 1.7 : 0;
  if (rate && f.GSPLR && s.wow && (f.hydG || f.hydY))
    f.autoBrake =
      rate > 8 ? 1 : clamp((f.autoBrake ?? 0) + (rate - f.decel) * 0.4 * h, 0, 1);
  else f.autoBrake = 0;
  // Note: brake energy heats the discs, they cool over a quarter of an hour.
  f.brakeTemp =
    (f.brakeTemp ?? 20) +
    (s.wow ? 0.6 * f.brakePos * gs * h : 0) -
    (((f.brakeTemp ?? 20) - 20) * h) / 900;
  f.brakePos = slew(
    f.brakePos,
    f.PARK || (f.BRK && (f.hydG || f.hydY)) ? 1 : f.autoBrake,
    3 * h,
  );
  f.revPos = slew(f.revPos, f.REV && s.wow ? 1 : 0, h / 1.5);
}
// Ground contact: crash causes, touchdown logic and air/ground state.
function settle(f, s, runwayUnder) {
  const b = f.rb,
    was = f.ground,
    gs = Math.hypot(b.vn, b.ve);
  if (s.contact || s.hull) {
    const sink = Math.max(s.sinks[1], s.sinks[2]);
    const cause =
      !runwayUnder && (!was || gs > 12)
        ? was
          ? "Runway excursion"
          : "Terrain impact"
        : s.hull && f.gearPos < 0.98
          ? "Gear-up impact"
          : s.hull === "wing"
            ? "Wing strike"
            : s.hull === "tail"
              ? "Tail strike"
              : (s.hull && s.theta < 0) || s.bottomed === 0 || s.sinks[0] > 3.5
                ? "Nose impact"
                : s.hull || s.bottomed > 0 || sink > 4.2
                  ? "Hard landing"
                  : null;
    if (cause) {
      crash(f, cause);
      return true;
    }
    // Between the 600 ft/min limit load and collapse the gear takes damage.
    if (sink > 3) f.damage = Math.min(0.95, f.damage + (sink - 3) * 0.3);
  }
  if (s.contact) {
    f.ground = true;
    if (f.air) {
      if (f["A/THR"]) f.THR = 0;
      f["A/THR"] = false;
      if ((f.AP1 || f.AP2) && f.captured && f.APPR) f.rollout = true;
      else if (!f.rollout) f.AP1 = f.AP2 = f.APPR = f.LOC = false;
      if (gs < 1) f.air = false;
    }
    // Ground spoilers: armed, main wheels down, thrust at idle.
    if (s.wow && (f.ARM || f.THR < 0) && gs > 37 && f.THR < 5) f.GSPLR = true;
    if (f.THR > 15 || (!f.ARM && f.THR >= 0 && gs < 37)) f.GSPLR = false;
    // Set brakes hold a stopped aircraft against wind and idle thrust.
    f.hold = f.brakePos > 0.9 && gs < 0.2 && f.N1 < 45;
  } else {
    f.ground = f.hold = f.GSPLR = false;
    f.air = true;
  }
  return false;
}

export function step(f, dt, x, y, floor, wind, contact) {
  if (f.end) return;
  const weather =
    typeof wind === "number" ? { knots: wind * 1.944, from: 270 } : wind;
  const surface = contact?.(f);
  if (surface) floor = surface.floor;
  const runwayUnder = surface ? surface.runway : true;
  f.REV = f.THR < 0;
  rig(f);
  // Rolling follows the surface when its elevation data changes underneath.
  if (f.ground && f.floor !== undefined) f.alt += floor - f.floor;
  f.floor = floor;
  f.agl = f.alt - floor;
  sync(f, weather);
  f.elapsed += dt;
  let air = airflow(f, weather);
  f.ias = air.ias;
  f.mach = air.mach;
  f.qnh = weather.qnh ?? 1013.25;
  f.BARO ??= f.qnh;
  f.speeds = speeds(f);
  // Note: one hPa of wrong setting shifts the altimeter by 8.2 m.
  const baro = () => f.alt + ((f.STD ? 1013.25 : f.BARO) - f.qnh) * 8.23;
  f.altInd = baro();
  simulate(f, dt, x, y, floor, weather, runwayUnder, air);
  // Note: instruments need a complete state after a crash as well.
  publish(f, airflow(f, weather));
  f.altInd = baro();
  if (!f.ground) f.flown = (f.flown ?? 0) + dt;
  f.landed = f.ground && f.flown > 60;
  if (!f.warning && f.sys.cabin > 9550) f.warning = "EXCESS CAB ALT";
}
function simulate(f, dt, x, y, floor, weather, runwayUnder, air) {
  if (!f.aero) {
    f.aero = advance(f, 0, air, [0, 0], floor, weather.wet);
    if (settle(f, f.aero, runwayUnder)) return;
  }
  systems(f, dt);
  // Note: the autopilot needs normal law, an aligned IR and a powered AC bus.
  if (!f.cpu.elac || !f.aligned || !(f.sys.ac1 || f.sys.ac2))
    f.AP1 = f.AP2 = false;
  const ap = guidance(f, air, x, dt);
  const lever = autothrust(f, dt, air, ap);
  const n = Math.max(1, Math.ceil(dt * 85 - 1e-9)),
    h = dt / n;
  for (let i = 0; i < n; i++) {
    const thrust = engines(f, h, lever, air);
    actuators(f, h, f.aero);
    control(f, h, x, y, f.aero, ap);
    const s = (f.aero = advance(f, h, air, thrust, floor, weather.wet));
    f.agl = f.alt - floor;
    if (settle(f, s, runwayUnder)) return;
    f.load = s.nz;
    f.wing = s.wing;
    f.drag = s.D;
    f.stall = !s.wow && (s.sig > 0.25 || s.alpha > s.stallAlpha);
    structure(f, h);
    if (f.damage >= 1) {
      crash(f, "Structural failure");
      return;
    }
  }
}
