import {
  init,
  step,
  vector,
  selectLateral,
  delta,
  trimFlight,
  leverThrust,
  speedTarget,
} from "../public/a320/sim.js";
import {
  atmosphere,
  airflow,
  aero,
  trim,
  structure,
  massProps,
} from "../public/a320/physics.js";
import { thrustAt, n1For } from "../public/a320/systems.js";
import ports from "../public/a320/ports.json" with { type: "json" };
import assert from "node:assert/strict";

const rad = Math.PI / 180,
  knot = 1.943844;
const limit = (x, a, b) => Math.max(a, Math.min(x, b));
// Pilot model: rotate at 145 kt with half stick, then hold 15 degrees pitch.
const rotate = (f) =>
  f.ias < 145
    ? 0
    : f.pitch < 11
      ? 0.5
      : limit((15 - f.pitch) * 0.06 - f.rb.q * 3.4, -0.3, 0.3);
// Signed position on the runway: metres past the threshold and off the axis.
function onRunway(f) {
  const t = f.target,
    n = vector(t.lat, t.lon, f.lat, f.lon);
  return {
    along: n.r * Math.cos((n.h - t.h) * rad),
    offset: n.r * Math.sin((n.h - t.h) * rad),
  };
}
// Clean aircraft in steady level flight at 3000 m.
function cruising(change = {}) {
  const f = init(ports.KSFO, ports.KLAX, true);
  Object.assign(f, {
    alt: 3000,
    v: 120,
    vs: 0,
    FLAP: 0,
    GEAR: false,
    flapPos: 0,
    slatPos: 0,
    gearPos: 0,
    lever: 0,
    SPD: 230,
    ALT: 9843,
    ARM: false,
    ...change,
  });
  trimFlight(f);
  return f;
}
function fly(f, seconds, x = 0, y = 0, each) {
  for (let i = 0; i < seconds * 100 && !f.end; i++) {
    step(f, 0.01, x, y, 0, 0);
    each?.(f);
  }
}

// Takeoff, automatic landing and braking at airports of different elevation.
for (const dest of ["KLAX", "KJFK", "KMIA", "KDEN", "KLAS", "KSFO"]) {
  const a = ports.KSFO,
    b = ports[dest];
  let f = init(a, b, false);
  Object.assign(f, { PARK: false, THR: 100 });
  const start = [f.lat, f.lon];
  let roll;
  for (let i = 0; i < 6000; i++) {
    step(f, 0.01, 0, rotate(f), a[1], 0);
    if (!roll && !f.ground) roll = vector(...start, f.lat, f.lon).r;
  }
  assert(f.alt > a[1] + 250 && !f.ground && !f.end, "takeoff " + f.end);
  assert(roll > 900 && roll < 1900, "takeoff roll " + roll);
  f = init(a, b, true);
  Object.assign(f, { AP1: true, APPR: true });
  let sink = 0;
  for (let i = 0; i < 25000 && !f.ground; i++) {
    sink = -f.vs;
    step(f, 0.01, 0, 0, b[1], 0);
  }
  assert(f.ground && !f.end, dest + " " + f.end);
  assert(sink < 2.5, dest + " touchdown sink " + sink);
  let p = onRunway(f);
  assert(p.along > 100 && p.along < 900 && Math.abs(p.offset) < 5, dest);
  f.BRK = true;
  for (let i = 0; i < 6000 && !f.end && f.v > 0.5; i++)
    step(f, 0.01, 0, 0, b[1], 0);
  p = onRunway(f);
  assert(f.v < 1 && !f.end && p.along < f.target.r, dest + " stop");
  assert(Math.abs(p.offset) < f.target.w / 2 && f.GSPLR);
}

// Climb, cruise and navigation with a realistic fuel burn.
for (const code of ["KLAX", "KJFK"]) {
  const f = init(ports.KSFO, ports[code], false);
  Object.assign(f, { PARK: false, THR: 100 });
  for (let i = 0; i < 60 * 30; i++) step(f, 1 / 30, 0, rotate(f), 4, 0);
  Object.assign(f, {
    AP1: true,
    NAV: true,
    "A/THR": true,
    GEAR: false,
    FLAP: 0,
    ALT: 31000,
    SPD: 275,
    THR: 55,
  });
  const fuel = f.fuel,
    time = f.elapsed;
  for (let i = 0; i < 30 * 22000 && f.dist > 10 && !f.end; i++)
    step(f, 1 / 30, 0, 0, 0, 0);
  assert(f.dist <= 10 && f.fuel > 0 && !f.end, code + " " + f.end);
  if (code === "KJFK") {
    const hourly = ((fuel - f.fuel) / (f.elapsed - time)) * 3600;
    assert(hourly > 2200 && hourly < 3000, "fuel flow " + hourly);
    assert(Math.abs(f.alt - 31000 * 0.3048) < 30 && Math.abs(f.ias - 275) < 3);
  }
}

// Engine start sequence.
const cold = init(ports.KSFO, ports.KLAX, false, true);
function advance(seconds) {
  for (let i = 0; i < seconds * 90; i++)
    step(cold, 1 / 90, 0, 0, ports.KSFO[1], 0);
}
// Cold and dark: no power, no pressure, no alignment.
advance(1);
assert(!cold.sys.dcBat && !cold.hydG && !cold.aligned && !cold.cpu.elac);
cold["ELEC BAT1"] = cold["ELEC BAT2"] = true;
for (const k of ["IR1", "IR2", "IR3"]) cold["ADIRS " + k] = true;
cold["ENG 1"] = true;
cold["IGN/START"] = true;
advance(10);
// Batteries alone give no bleed air: the engine does not crank.
assert(cold.N1 < 0.1 && cold.sys.dcBat && !cold.sys.ac1);
cold["IGN/START"] = false;
cold["APU MASTER"] = cold["APU START"] = true;
advance(30);
assert(!cold.sys.apu.avail && cold.sys.apu.n > 40);
advance(25);
assert(cold.sys.apu.avail && cold.sys.ac1 === "APU" && cold.sys.ac2 === "APU");
assert(!cold.sys.bleed[0]);
cold["AIR COND APU"] = true;
advance(15);
assert(cold.sys.bleed[0] && cold.sys.bleed[1] && cold.aligned);
cold["IGN/START"] = true;
advance(4);
assert(cold.engines[0].start > 0 && !cold.engines[0].running);
cold["IGN/START"] = false;
advance(1);
assert.equal(cold.engines[0].start, 0);
cold["IGN/START"] = true;
advance(40);
assert(cold.engines[0].running && !cold.engines[1].running);
cold["ENG 2"] = true;
advance(40);
cold["IGN/START"] = false;
advance(5);
assert(cold.engines.every((e) => e.running && e.n > 19));
assert(cold.hydG && cold.hydY && cold.hydB && cold.sys.ac1 === "GEN1");
cold["AIR COND APU"] = cold["APU MASTER"] = false;
advance(30);
assert(cold.sys.bleed[0] && cold.sys.packs[1] && cold.sys.apu.n === 0);
assert(cold.v === 0, "parking brake holds at idle");
cold["ENG 1"] = false;
advance(10);
assert(!cold.engines[0].running && cold.engines[1].running);

// Both generators off in flight: the ram air turbine keeps blue hydraulics
// and the essential bus, the autopilot drops out.
{
  const f = cruising({ AP1: true });
  fly(f, 2);
  f["ELEC GEN1"] = f["ELEC GEN2"] = false;
  fly(f, 10);
  assert(f.sys.rat && f.sys.acEss === "EMER GEN" && !f.AP1 && f.cpu.elac);
  assert(!f.sys.ac1 && f.hydB && !f.end);
  // Engine 1 shut down: the PTU keeps green pressure from yellow, without
  // it the windmilling pump does.
  const g = cruising({});
  g["ENG 1"] = false;
  fly(g, 20);
  assert(g.hydG && g.hydY && g.sys.ac1 === "GEN2" && !g.engines[0].running);
  // Pressurisation: packs off lets the cabin climb to the aircraft.
  const h = cruising({ alt: 6000 });
  fly(h, 5);
  assert(h.sys.cabin < 5000 && h.sys.deltaP > 3);
  h["AIR COND PACK1"] = h["AIR COND PACK2"] = false;
  fly(h, 330);
  assert(h.sys.cabin > 9550 && h.warning === "EXCESS CAB ALT", h.warning);
  // Fuel: the centre tank burns first, a wing tank without pumps or gravity
  // feed flames its engine out unless the cross feed is open.
  const k = cruising({ alt: 6000, fuel: 15000 });
  fly(k, 20);
  assert(k.sys.tanks[1] < 2748 && k.sys.tanks[0] === 6126);
  k["FUEL L1"] = k["FUEL L2"] = false;
  fly(k, 5);
  assert(!k.engines[0].running && k.engines[1].running);
}

// Accident causes. A crashed state stays frozen.
for (const [cause, config, runway] of [
  ["Gear-up impact", { GEAR: false, gearPos: 0 }, true],
  ["Hard landing", { vs: -12 }, true],
  ["Wing strike", { bank: 30 }, true],
  ["Nose impact", { pitch: -12 }, true],
  ["Tail strike", { pitch: 18 }, true],
  ["Terrain impact", {}, false],
  ["Runway excursion", { ground: true }, false],
]) {
  const state = init(ports.KSFO, ports.KLAX, true);
  Object.assign(state, { alt: 0, vs: -2, ...config });
  for (let i = 0; i < 200 && !state.end; i++)
    step(state, 0.01, 0, 0, 0, 0, () => ({ runway, floor: 0 }));
  assert.equal(state.crash?.cause, cause);
  const frozen = JSON.stringify(state);
  step(state, 0.1, 1, 1, 0, 0);
  assert.equal(JSON.stringify(state), frozen);
}

// Atmosphere.
const sea = atmosphere(0),
  tropopause = atmosphere(11000);
assert(Math.abs(sea.density - 1.225) < 0.001);
assert(Math.abs(tropopause.pressure - 22632) < 3);
assert(atmosphere(12000).pressure < tropopause.pressure);
assert(atmosphere(0, 980).density < sea.density);

// Wind: the reported wind applies at 10 m and grows with height.
const roll = init(ports.KSFO, ports.KLAX, false);
Object.assign(roll, { h: 0, v: 55, agl: 0 });
const head = airflow(roll, { from: 0, knots: 20 }),
  tail = airflow(roll, { from: 180, knots: 20 });
assert(Math.abs(head.ias - tail.ias - 40 * 0.3 ** 0.143) < 0.3);
roll.agl = 300;
assert(airflow(roll, { from: 0, knots: 20 }).ias > head.ias + 10);
// A wind change leaves the inertial speed alone and shifts the airspeed.
const gust = init(ports.KSFO, ports.KLAX, true);
Object.assign(gust, { h: 0 });
step(gust, 0.01, 0, 0, 0, 0);
const before = gust.gs;
step(gust, 0.01, 0, 0, 0, { from: 0, knots: 15 });
assert(Math.abs(gust.gs - before) < 0.1 && gust.v > before + 7);

// Aerodynamics: one g stall speeds at 64.5 t against typical A320 values.
function stallSpeed(flap, slat) {
  let best = 0;
  for (let a = 0; a < 25; a += 0.1)
    best = Math.max(
      best,
      aero({
        u: 60 * Math.cos(a * rad),
        v: 0,
        w: 60 * Math.sin(a * rad),
        p: 0,
        q: 0,
        r: 0,
        rho: 1.225,
        sound: 340.3,
        flap,
        slat,
        gear: 0,
        de: 0,
        da: 0,
        dr: 0,
        ih: 0,
      }).CL,
    );
  return Math.sqrt((64500 * 9.80665) / (0.6125 * 122.6 * best)) * knot;
}
for (const [flap, slat, speed] of [
  [0, 0, 150],
  [10, 18, 122],
  [20, 22, 114],
  [35, 27, 109],
])
  assert(Math.abs(stallSpeed(flap, slat) - speed) < 4, "stall " + flap);
// Trimmed flight: approach attitude and thrust, cruise glide ratio.
function steady(fuel, alt, tas, gamma, flap, slat, gear) {
  const f = { fuel, flapPos: flap, slatPos: slat, gearPos: gear, splrPos: 0 };
  const air = atmosphere(alt);
  const t = trim(f, air, tas, gamma * rad);
  const state = { ...air, mach: tas / air.sound, tas };
  state.q = 0.5 * air.density * tas * tas;
  return {
    pitch: t.alpha / rad + gamma,
    ths: t.ths,
    n1: n1For(t.thrust / 2, state),
    glide: (massProps(f).mass * 9.80665) / t.thrust,
    max: thrustAt(100, state),
  };
}
const final = steady(12900, 0, 137 / knot, -3, 35, 27, 1);
assert(final.pitch > 1.5 && final.pitch < 4.5 && final.n1 > 50 && final.n1 < 65);
assert(final.ths > -6 && final.ths < 2);
const high = atmosphere(10668);
const level = steady(10400, 10668, 0.78 * high.sound, 0, 0, 0, 0);
assert(level.glide > 15 && level.glide < 17.5 && level.pitch > 1 && level.pitch < 3.5);
// Ground effect: more lift and less drag close to the runway.
const wing = (agl) =>
  aero({
    u: 70,
    v: 0,
    w: 7,
    p: 0,
    q: 0,
    r: 0,
    rho: 1.225,
    sound: 340.3,
    flap: 35,
    slat: 27,
    gear: 1,
    de: 0,
    da: 0,
    dr: 0,
    ih: 0,
    agl,
  });
assert(wing(0).L > wing(100).L * 1.03 && wing(0).D < wing(100).D);

// Engines: static rating, lapse with speed and altitude, idle thrust.
const still = { ...sea, mach: 0, q: 0 };
assert(Math.abs(thrustAt(100, still) - 120000) < 100);
assert(thrustAt(20, still) > 2000 && thrustAt(20, still) < 4500);
const run = { ...sea, mach: 0.25, q: 0.5 * 1.225 * 85 ** 2 };
assert(thrustAt(100, run) / 120000 > 0.74 && thrustAt(100, run) / 120000 < 0.86);
assert(level.max > 20000 && level.max < 34000);

// Structure.
const bend = { load: 1, damage: 0, ias: 220, mach: 0.4, flex: 0, flexRate: 0 };
for (let i = 0; i < 500; i++) structure(bend, 0.01);
assert(Math.abs(bend.flex - 0.55) < 0.001 && bend.damage === 0);
bend.load = 4;
for (let i = 0; i < 200; i++) structure(bend, 0.01);
assert.equal(bend.damage, 1);

// Automatic landing in gusty tailwind, crosswind and on a wet runway.
for (const weather of [
  { knots: 10, from: 270, gust: 5, qnh: 998 },
  { knots: 17, from: 270, gust: 8.5, qnh: 998 },
  { knots: 25, from: 0, gust: 10 },
  { knots: 15, from: 173, gust: 5, wet: true },
]) {
  const state = init(ports.KSFO, ports.KLAX, true);
  Object.assign(state, { AP1: true, APPR: true });
  let sink = 0;
  for (let i = 0; i < 25000 && !state.ground && !state.end; i++) {
    sink = -state.vs;
    step(state, 0.01, 0, 0, state.elev, weather);
  }
  assert(state.ground && !state.end, state.end);
  assert(sink < 3 && Math.abs(onRunway(state).offset) < state.target.w / 2);
  state.BRK = true;
  state.THR = -20;
  const from = onRunway(state).along;
  for (let i = 0; i < 9000 && !state.end && state.gs > 0.5; i++)
    step(state, 0.01, 0, 0, state.elev, weather);
  const stop = onRunway(state);
  assert(!state.end && state.gs < 1, "rollout " + state.end);
  assert(Math.abs(stop.offset) < state.target.w / 2 && stop.along < state.target.r);
  const distance = stop.along - from;
  assert(distance > 350 && distance < (weather.wet ? 1500 : 1000), "" + distance);
}

// Normal law protections. Full back stick at idle must not stall.
let f = cruising({ "A/THR": false });
f.THR = 0;
fly(f, 60, 0, 1, (s) => assert(!s.stall, "stall in normal law"));
assert(!f.end && f.aero.alpha < f.aero.stallAlpha && f.pitch <= 31);
// Full stick roll stops at 67 degrees and returns to 33 when released.
f = cruising({ "A/THR": true });
fly(f, 2, 1);
assert(f.bank > 20 && f.bank < 32, "roll rate " + f.bank);
fly(f, 8, 1, 0, (s) => assert(s.bank < 69));
assert(f.bank > 64);
fly(f, 12);
assert(Math.abs(f.bank - 33) < 1.5 && Math.abs(f.aero.beta) < 2 * rad);
// Direct law has no protection: the same pull stalls the wing.
f = cruising({ "A/THR": false, "FLT CTL ELAC1": false, "FLT CTL ELAC2": false });
f.THR = 0;
let stalled = false;
fly(f, 40, 0, 0.6, (s) => (stalled ||= s.stall));
assert(stalled);
// Without flight control computers the stick does nothing.
f = cruising({});
for (const k of ["ELAC1", "ELAC2", "SEC1", "SEC2", "SEC3"]) f["FLT CTL " + k] = false;
fly(f, 3, 1, 1);
assert(Math.abs(f.bank) < 1 && Math.abs(f.elevator) < 0.01);

// Engine failure with autopilot: heading, altitude and speed stay under control.
f = cruising({ AP1: true, "A/THR": true, HDG: 83 });
fly(f, 10);
f["ENG 2"] = false;
fly(f, 90);
assert(!f.end && !f.engines[1].running && f.engines[1].n > 5);
assert(Math.abs(delta(f.h - 83)) < 3 && Math.abs(f.alt - 3000) < 30);
assert(Math.abs(f.ias - 230) < 8 && f.rudder < -1 && Math.abs(f.aero.beta) < rad);

// Rejected takeoff from 130 kt: spoilers deploy, the aircraft stops.
f = init(ports.KSFO, ports.KLAX, false);
Object.assign(f, { PARK: false, THR: 100, ARM: true });
let reject;
for (let i = 0; i < 9000 && !(reject && f.gs < 0.2); i++) {
  if (!reject && f.ias > 130) {
    Object.assign(f, { THR: -20, BRK: true });
    reject = [f.lat, f.lon];
  }
  step(f, 0.01, 0, 0, 4, 0);
}
const braking = vector(...reject, f.lat, f.lon).r;
assert(f.GSPLR && f.REV && !f.end && braking > 350 && braking < 800, "RTO " + braking);

// Thrust levers: CL detent gives climb rating, autothrust never exceeds
// the lever position and disconnects at idle.
assert(leverThrust(55) === 93 && leverThrust(100) === 100 && !leverThrust(-20));
f = cruising({ SPD: 300 });
f.THR = 20;
fly(f, 40);
assert(f["A/THR"] && f.N1 < 60 && f.ias < 240, "lever limit " + f.N1);
f.THR = 0;
fly(f, 1);
assert(!f["A/THR"]);
// Autobrake MED holds about 3 m/s2 after an automatic landing.
f = init(ports.KSFO, ports.KLAX, true);
Object.assign(f, { AP1: true, APPR: true, "ABRK MED": true });
for (let i = 0; i < 25000 && !f.ground; i++) step(f, 0.01, 0, 0, f.elev, 0);
for (let i = 0; i < 1200; i++) step(f, 0.01, 0, 0, f.elev, 0);
assert(f.GSPLR && Math.abs(f.decel - 3) < 0.4, "autobrake " + f.decel);
for (let i = 0; i < 4000 && f.gs > 0.5; i++) step(f, 0.01, 0, 0, f.elev, 0);
assert(!f.end && f.gs < 1 && onRunway(f).along < 1800);
// Rudder trim and pedals yaw the aircraft, the tiller turns it on the ground.
f = cruising({});
f["RUD TRIM"] = 5;
fly(f, 10);
assert(f.rudder > 1 && f.aero.beta < -0.5 * rad);
f = init(ports.KSFO, ports.KLAX, false);
Object.assign(f, { PARK: false, THR: 15, TILLER: 60 });
const taxi = f.h;
for (let i = 0; i < 1200; i++) step(f, 0.01, 0, 0, 4, 0);
assert(f.nws > 40 && delta(f.h - taxi) > 30 && !f.end, "tiller " + f.nws);

// FCU vertical modes: open climb at climb thrust captures the altitude,
// open descent at idle, V/S flies the selected rate.
f = cruising({ AP1: true, ALT: 12000, SPD: 250 });
fly(f, 30);
assert(f.verticalMode === "OP CLB" && f.thrustFma === "THR CLB" && f.N1 > 85);
fly(f, 120);
assert(f.verticalMode === "ALT" && f.thrustFma === "SPEED");
assert(Math.abs(f.altInd / 0.3048 - 12000) < 40 && Math.abs(f.ias - 250) < 4);
f.ALT = 10000;
fly(f, 40);
assert(f.verticalMode === "OP DES" && f.N1 < 40 && Math.abs(f.ias - 250) < 6);
Object.assign(f, { VMODE: "VS", VS: -700, altLatch: null });
fly(f, 30);
assert(f.verticalMode === "V/S" && Math.abs(f.vs * 196.85 + 700) < 80);
// A wrong baro setting shifts the indicated and the captured altitude.
f = cruising({ AP1: true });
fly(f, 1);
f.BARO = f.qnh + 10;
fly(f, 90);
assert(Math.abs(f.altInd - 3000) < 15 && Math.abs(f.alt - 3000 + 82) < 15);
// LOC alone follows the localizer and keeps the FCU altitude.
f = init(ports.KSFO, ports.KLAX, true);
Object.assign(f, { AP1: true, LOC: true });
const held = f.ALT;
fly(f, 60);
assert(f.lateralMode === "LOC" && f.verticalMode.startsWith("ALT"));
assert(Math.abs(f.altInd / 0.3048 - held) < 60 && Math.abs(f.ils.loc) < 0.2);
// Managed speed: 250 kt below FL100, approach speed with full flap.
f = cruising({ AP1: true, "SPD MAN": true });
fly(f, 90);
assert(Math.abs(f.ias - 250) < 5, "managed " + f.ias);
f = init(ports.KSFO, ports.KLAX, true);
assert(Math.abs(speedTarget(f) - (f.speeds?.vls ?? 0) - 5) > 1);
f["SPD MAN"] = true;
step(f, 0.01, 0, 0, f.elev, 0);
assert(Math.abs(speedTarget(f) - f.speeds.vls - 5) < 0.1 && speedTarget(f) < 145);

// Crosswind takeoff roll: the aircraft weathervanes unless it is steered.
for (const steered of [false, true]) {
  f = init(ports.KSFO, ports.KLAX, false);
  Object.assign(f, { PARK: false, THR: 100 });
  const runwayHeading = f.h;
  let most = 0;
  for (let i = 0; i < 2800; i++) {
    const off = delta(f.h - runwayHeading);
    most = Math.max(most, Math.abs(off));
    const pedal = limit(-off * 0.3 - (f.rb?.r ?? 0) * 11, -1, 1);
    step(f, 0.01, steered ? pedal : 0, 0, 4, {
      knots: 20,
      from: runwayHeading + 90,
    });
  }
  assert(steered ? most < 3 : most > 5, "crosswind " + most);
}

// Parked in a storm: the parking brake holds position and heading.
f = init(ports.KSFO, ports.KLAX, false);
const parked = [f.lat, f.lon, f.h];
for (let i = 0; i < 6000; i++)
  step(f, 0.01, 0, 0, 4, { knots: 30, from: f.h + 70, gust: 12 });
assert(vector(parked[0], parked[1], f.lat, f.lon).r < 0.01);
assert(Math.abs(delta(f.h - parked[2])) < 0.01 && f.damage === 0 && !f.warning);
assert(Math.abs(f.alt - 4) < 0.05 && Math.abs(f.pitch) < 0.5);

// A NAV selection must replace approach capture and follow the same heading
// reference shown on the instruments, including wind correction.
for (const offset of [-80, 75]) {
  const f = init(ports.KSFO, ports.KLAX, true);
  Object.assign(f, {
    AP1: true,
    APPR: true,
    ALT: 4500,
    h: f.h + offset,
    alt: 1400,
  });
  const advanceNav = (seconds) => {
    for (let i = 0; i < 90 * seconds; i++)
      step(f, 1 / 90, 0, 0, 0, { from: 0, knots: 10 });
  };
  advanceNav(1);
  assert.equal(f.lateralMode, "LOC");
  selectLateral(f, "NAV");
  advanceNav(4);
  assert.equal(f.lateralMode, "NAV");
  assert(!f.APPR && !f.captured);
  assert(f.bank * offset < 0);
  advanceNav(52);
  assert(Math.abs(delta(f.headingTarget - f.h)) < 1);
  assert(Math.abs(delta(f.course - f.h)) > 1);
  const heading = Math.round(f.h);
  selectLateral(f, "HDG", 15);
  advanceNav(22);
  assert.equal(f.lateralMode, "HDG");
  assert.equal(f.headingTarget, heading + 15);
  assert(Math.abs(delta(f.headingTarget - f.h)) < 1);
  assert(!f.end);
}
const north = init(ports.KSFO, ports.KLAX, true);
Object.assign(north, { AP1: true, h: 358, HDG: 358 });
selectLateral(north, "HDG", 5);
for (let i = 0; i < 100; i++) step(north, 0.01, 0, 0, 0, 0);
assert.equal(north.headingTarget, 3);
assert(north.bank > 0);
console.log("a320 physics ok");
