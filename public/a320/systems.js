import { atmosphere } from "./physics.js";

/**
 * Overhead panel: group, id, label, x in metres, row, kind, warm, cold.
 * Kinds: "off" is normally in and shows OFF when released, "on" is normally
 * out and shows ON, "sw" is a toggle switch, "fire" is a guarded red button.
 */
const L = (i) => -0.39 + i * 0.066,
  C = (i) => -0.16 + i * 0.064,
  R = (i) => 0.258 + i * 0.066,
  B = (i) => -0.39 + i * 0.052;
export const overhead = [
  ["ADIRS", "IR1", "IR 1", L(0), 0, "off", 1, 0],
  ["ADIRS", "IR2", "IR 2", L(1), 0, "off", 1, 0],
  ["ADIRS", "IR3", "IR 3", L(2), 0, "off", 1, 0],
  ["FIRE", "ENG1", "ENG 1", C(1), 0, "fire", 0, 0],
  ["FIRE", "APU", "APU", C(2.5), 0, "fire", 0, 0],
  ["FIRE", "ENG2", "ENG 2", C(4), 0, "fire", 0, 0],
  ["FLT CTL", "ELAC2", "ELAC 2", R(0), 0, "off", 1, 1],
  ["FLT CTL", "SEC2", "SEC 2", R(1), 0, "off", 1, 1],
  ["FLT CTL", "SEC3", "SEC 3", R(2), 0, "off", 1, 1],
  ["ADIRS", "ADR1", "ADR 1", L(0), 1, "off", 1, 1],
  ["ADIRS", "ADR2", "ADR 2", L(1), 1, "off", 1, 1],
  ["ADIRS", "ADR3", "ADR 3", L(2), 1, "off", 1, 1],
  ["HYD", "RAT", "RAT MAN ON", C(0), 1, "on", 0, 0],
  ["HYD", "ENG1", "ENG 1 PUMP", C(1), 1, "off", 1, 1],
  ["HYD", "BLUE", "BLUE ELEC", C(2), 1, "off", 1, 1],
  ["HYD", "PTU", "PTU", C(3), 1, "off", 1, 1],
  ["HYD", "ENG2", "ENG 2 PUMP", C(4), 1, "off", 1, 1],
  ["HYD", "YELLOW", "YELLOW ELEC", C(5), 1, "on", 0, 0],
  ["FLT CTL", "FAC2", "FAC 2", R(0), 1, "off", 1, 1],
  ["CARGO", "HEAT", "HOT AIR", R(2), 1, "off", 1, 1],
  ["FLT CTL", "ELAC1", "ELAC 1", L(0), 2, "off", 1, 1],
  ["FLT CTL", "SEC1", "SEC 1", L(1), 2, "off", 1, 1],
  ["FLT CTL", "FAC1", "FAC 1", L(2), 2, "off", 1, 1],
  ["FUEL", "L1", "L TK 1", C(0), 2, "off", 1, 0],
  ["FUEL", "L2", "L TK 2", C(1), 2, "off", 1, 0],
  ["FUEL", "CTR1", "CTR TK 1", C(2), 2, "off", 1, 0],
  ["FUEL", "CTR2", "CTR TK 2", C(3), 2, "off", 1, 0],
  ["FUEL", "R1", "R TK 1", C(4), 2, "off", 1, 0],
  ["FUEL", "R2", "R TK 2", C(5), 2, "off", 1, 0],
  ["VENT", "BLOWER", "BLOWER", R(0), 2, "off", 1, 1],
  ["VENT", "EXTRACT", "EXTRACT", R(1), 2, "off", 1, 1],
  ["VENT", "FANS", "CAB FANS", R(2), 2, "off", 1, 1],
  ["EVAC", "CMD", "COMMAND", L(0), 3, "on", 0, 0],
  ["ELEC", "EMER", "EMER GEN", L(2), 3, "on", 0, 0],
  ["FUEL", "XFEED", "X FEED", C(2), 3, "on", 0, 0],
  ["FUEL", "MODE", "MODE SEL", C(3), 3, "off", 1, 1],
  ["ENG MAN", "START1", "START 1", R(0), 3, "on", 0, 0],
  ["ENG MAN", "START2", "START 2", R(1), 3, "on", 0, 0],
  ["GPWS", "SYS", "SYS", L(0), 4, "off", 1, 1],
  ["GPWS", "TERR", "TERR", L(1), 4, "off", 1, 1],
  ["GPWS", "FLAP", "FLAP MODE", L(2), 4, "off", 1, 1],
  ["ELEC", "BAT1", "BAT 1", C(0), 4, "off", 1, 0],
  ["ELEC", "BAT2", "BAT 2", C(1), 4, "off", 1, 0],
  ["ELEC", "EXT", "EXT PWR", C(2), 4, "on", 0, 0],
  ["ELEC", "BUSTIE", "BUS TIE", C(3), 4, "off", 1, 1],
  ["ELEC", "ESSFEED", "AC ESS FEED", C(4), 4, "off", 1, 1],
  ["ELEC", "GALY", "GALY & CAB", C(5), 4, "off", 1, 1],
  ["OXYGEN", "CREW", "CREW SUPPLY", L(0), 5, "off", 1, 1],
  ["RCDR", "GND", "GND CTL", L(2), 5, "on", 0, 0],
  ["ELEC", "GEN1", "GEN 1", C(1), 5, "off", 1, 1],
  ["ELEC", "APUGEN", "APU GEN", C(2.5), 5, "off", 1, 1],
  ["ELEC", "GEN2", "GEN 2", C(4), 5, "off", 1, 1],
  ["AIR COND", "PACK1", "PACK 1", C(0), 6, "off", 1, 1],
  ["AIR COND", "HOT", "HOT AIR", C(1.5), 6, "off", 1, 1],
  ["AIR COND", "RAM", "RAM AIR", C(2.5), 6, "on", 0, 0],
  ["AIR COND", "XBLEED", "X BLEED", C(3.5), 6, "on", 0, 0],
  ["AIR COND", "PACK2", "PACK 2", C(5), 6, "off", 1, 1],
  ["AIR COND", "BLEED1", "ENG 1 BLEED", C(1), 7, "off", 1, 1],
  ["AIR COND", "APU", "APU BLEED", C(2.5), 7, "on", 0, 0],
  ["AIR COND", "BLEED2", "ENG 2 BLEED", C(4), 7, "off", 1, 1],
  ["ANTI ICE", "WING", "WING", C(0), 8, "on", 0, 0],
  ["ANTI ICE", "ENG1", "ENG 1", C(1), 8, "on", 0, 0],
  ["ANTI ICE", "ENG2", "ENG 2", C(2), 8, "on", 0, 0],
  ["ANTI ICE", "PROBE", "PROBE HEAT", C(3), 8, "on", 0, 0],
  ["PRESS", "MODE", "MODE SEL", C(4), 8, "off", 1, 1],
  ["PRESS", "DITCH", "DITCHING", C(5), 8, "on", 0, 0],
  ...["STROBE", "BEACON", "WING", "NAV", "RWY", "LAND", "TAXI", "NOSE"].map(
    (k, i) => ["EXT LT", k, k === "RWY" ? "RWY TURN" : k, B(i), 9, "sw", 0, 0],
  ),
  ["APU", "MASTER", "MASTER SW", C(4.5), 9, "on", 0, 0],
  ["APU", "START", "START", C(5.5), 9, "on", 0, 0],
  ...[
    ["BELTS", "SEAT BELTS"],
    ["SMOKE", "NO SMOKING"],
    ["EXIT", "EMER EXIT"],
    ["DOME", "DOME"],
    ["FLOOD", "FLOOD"],
    ["PANEL", "INTEG LT"],
    ["ANN", "ANN LT"],
  ].map(([k, text], i) => [
    "SIGNS",
    k,
    text,
    B(i + 9),
    10,
    "sw",
    +["PANEL", "EXIT", "SMOKE"].includes(k),
    +["PANEL", "EXIT", "SMOKE"].includes(k),
  ]),
];
export const banks = [];
for (const [group, id] of overhead) {
  let bank = banks.find(([name]) => name === group);
  if (!bank) banks.push((bank = [group, []]));
  bank[1].push(id);
}
const WING = 6126,
  CENTRE = 6476;
/** Fill the wing tanks first, the rest goes to the centre tank. */
function distribute(fuel) {
  const wing = Math.min(WING, fuel / 2);
  return [wing, Math.min(CENTRE, Math.max(0, fuel - 2 * wing)), wing];
}
export function setupSystems(f, cold = false) {
  for (const [group, id, , , , , warm, dark] of overhead)
    f[group + " " + id] = !!(cold ? dark : warm);
  for (const k of ["VOL", "PFD", "ND", "FLOOD", "PANEL", "ECAM"]) f[k] = 80;
  f.scratch = "";
  f.engines = [1, 2].map((n) => {
    f["ENG " + n] = !cold;
    return { running: !cold, start: 0, n: cold ? 0 : f.N1 };
  });
  f["IGN/START"] = false;
  if (cold) f.N1 = 0;
  const p = cold ? 0 : 3000;
  f.sys = {
    apu: { n: 0, avail: false },
    batt: [1, 1],
    hyd: { g: p, b: p, y: p },
    ir: cold ? [0, 0, 0] : [1, 1, 1],
    tanks: distribute(f.fuel ?? 0),
    cabin: (f.alt ?? 0) / 0.3048,
    cabinRate: 0,
    bleed: [!cold, !cold],
    packs: [!cold, !cold],
    rat: false,
  };
  systems(f, 0);
  return f;
}
const slew = (now, want, step) =>
  now + Math.max(-step, Math.min(step, want - now));
/**
 * Advance the aircraft systems behind the overhead panel and publish what the
 * rest of the simulation needs: bus power, hydraulic pressure, bleed air,
 * computers, aligned inertial references and the cabin altitude.
 */
export function systems(f, dt) {
  const y = f.sys,
    on = (key) => !!f[key];
  const [e1, e2] = f.engines.map(
    (e, i) => e.running && e.n > 15 && !on("FIRE ENG" + (i + 1)),
  );
  const gs = f.gs ?? 0,
    ias = f.ias ?? 0,
    parked = f.ground && gs < 0.5;
  // Electrical network. Each AC bus takes its own generator first, then
  // external power, the APU generator and the other engine through the tie.
  const bat = [0, 1].map((i) => on("ELEC BAT" + (i + 1)) && y.batt[i] > 0);
  const battery = bat[0] || bat[1];
  y.extAvail = parked && on("PARK");
  const gen1 = e1 && on("ELEC GEN1"),
    gen2 = e2 && on("ELEC GEN2"),
    tie = on("ELEC BUSTIE"),
    ext = tie && y.extAvail && on("ELEC EXT") && "EXT",
    apuGen = tie && y.apu.avail && on("ELEC APUGEN") && "APU";
  y.ac1 = (gen1 && "GEN1") || ext || apuGen || (tie && gen2 && "GEN2") || null;
  y.ac2 = (gen2 && "GEN2") || ext || apuGen || (tie && gen1 && "GEN1") || null;
  const lost = !y.ac1 && !y.ac2;
  // The ram air turbine drops out when both buses are lost in flight.
  if ((lost && !f.ground && ias > 100) || on("HYD RAT") || on("ELEC EMER"))
    y.rat = true;
  y.emerGen = y.rat && lost && y.hyd.b > 2000 && ias > 125;
  y.acEss =
    (on("ELEC ESSFEED") ? y.ac1 : y.ac2) ||
    (y.emerGen && "EMER GEN") ||
    (battery && ias > 50 && "STAT INV") ||
    null;
  y.dc1 = !!(y.ac1 || (tie && y.ac2));
  y.dc2 = !!(y.ac2 || (tie && y.ac1));
  y.dcEss = !!(y.acEss || y.dc1 || y.dc2 || battery);
  y.dcBat = !!(y.dc1 || y.dc2 || battery);
  for (const i of [0, 1])
    y.batt[i] = Math.max(
      0,
      Math.min(1, y.batt[i] + (lost ? (bat[i] ? -dt / 1800 : 0) : dt / 1200)),
    );
  // Auxiliary power unit: about 50 s from start to available.
  const a = y.apu;
  if (on("APU MASTER") && !on("FIRE APU") && f.fuel > 0 && (a.avail || y.dcBat)) {
    if (on("APU START") || a.avail) a.n = Math.min(100, a.n + dt * 2);
    a.avail = a.n >= 95;
  } else {
    a.n = Math.max(0, a.n - dt * 4);
    a.avail = false;
    f["APU START"] = false;
  }
  if (a.n > 20) f.fuel = Math.max(0, f.fuel - 0.036 * dt);
  // Hydraulics: green on engine 1, yellow on engine 2 or its electric pump,
  // blue on its electric pump or the ram air turbine, PTU between G and Y.
  const windmill = (i) => f.engines[i].n > 10 && !on("FIRE ENG" + (i + 1));
  let green = on("HYD ENG1") && windmill(0),
    yellow =
      (on("HYD ENG2") && windmill(1)) || (on("HYD YELLOW") && !!y.ac2);
  const inhibit = f.ground && on("PARK") && e1 !== e2;
  if (on("HYD PTU") && !inhibit && green !== yellow) green = yellow = true;
  const blue =
    (on("HYD BLUE") && !!y.ac1 && (e1 || e2 || !f.ground)) ||
    (y.rat && ias > 100);
  for (const [k, run] of [
    ["g", green],
    ["y", yellow],
    ["b", blue],
  ])
    y.hyd[k] = slew(y.hyd[k], run ? 3000 : 0, (run ? 1000 : 250) * dt);
  f.hydG = y.hyd.g > 1450;
  f.hydB = y.hyd.b > 1450;
  f.hydY = y.hyd.y > 1450;
  // Bleed air: the APU feeds the left duct and opens the cross bleed valve.
  const apuBleed = a.avail && on("AIR COND APU") && (f.alt ?? 0) < 6100;
  const b1 = e1 && on("AIR COND BLEED1") && !apuBleed,
    b2 = e2 && on("AIR COND BLEED2") && !apuBleed,
    cross = apuBleed || on("AIR COND XBLEED");
  y.apuBleed = apuBleed;
  y.bleed = [apuBleed || b1 || (cross && b2), b2 || (cross && (apuBleed || b1))];
  y.packs = [0, 1].map(
    (i) => y.bleed[i] && on("AIR COND PACK" + (i + 1)) && y.dcBat,
  );
  // Cabin pressure: 8000 ft cabin at FL390, never below the landing field.
  const alt = (f.alt ?? 0) / 0.3048;
  const auto =
    (y.packs[0] || y.packs[1]) &&
    on("PRESS MODE") &&
    !on("AIR COND RAM") &&
    !on("PRESS DITCH");
  const want =
    f.ground || !auto
      ? alt
      : Math.min(alt, Math.max(alt * 0.205, (f.elev ?? 0) / 0.3048));
  const rate = f.ground ? 99999 : auto ? (want > y.cabin ? 750 : 500) : 1500;
  const before = y.cabin;
  y.cabin = slew(y.cabin, want, (rate * dt) / 60);
  if (dt > 0) y.cabinRate = ((y.cabin - before) / dt) * 60;
  y.deltaP =
    (atmosphere(y.cabin * 0.3048).pressure - atmosphere(f.alt ?? 0).pressure) /
    6895;
  // Inertial references align in one minute, standing still on the ground.
  for (const i of [0, 1, 2])
    y.ir[i] = !on("ADIRS IR" + (i + 1)) || !y.dcBat
      ? 0
      : y.ir[i] >= 1
        ? 1
        : parked
          ? Math.min(1, y.ir[i] + dt / 60)
          : 0;
  f.aligned = y.ir.some((v, i) => v >= 1 && on("ADIRS ADR" + (i + 1)));
  // Flight control computers: number 1 on the essential bus, the others on bus 2.
  const cpu = (name, bus) => on("FLT CTL " + name) && bus;
  f.cpu = {
    elac: cpu("ELAC1", y.dcEss) || cpu("ELAC2", y.dc2),
    sec: cpu("SEC1", y.dcEss) || cpu("SEC2", y.dc2) || cpu("SEC3", y.dc2),
    fac: cpu("FAC1", y.dcEss) || cpu("FAC2", y.dc2),
  };
  // Tanks follow the total when it was set from outside.
  if (Math.abs(y.tanks[0] + y.tanks[1] + y.tanks[2] - f.fuel) > 0.5)
    y.tanks = distribute(f.fuel);
}
/** Lamp colours of an overhead button: upper and lower legend, 0 is dark. */
export function lamps(f, group, id, kind) {
  const y = f.sys,
    key = group + " " + id,
    amber = 0xffa020,
    white = 0xe8f0ff,
    blue = 0x40b8ff,
    green = 0x48ff96;
  if (!y.dcBat) return [0, 0];
  if (kind === "fire") return [f[key] ? 0xff2a1a : 0x501512, 0];
  let top = 0;
  const engine = (n) => f.engines[n - 1].running;
  if (key === "ELEC GEN1" || key === "ELEC GEN2")
    top = f[key] && !engine(+id.at(-1)) ? amber : 0;
  else if (key === "HYD ENG1" || key === "HYD ENG2")
    top = f[key] && y.hyd[id === "ENG1" ? "g" : "y"] < 1450 ? amber : 0;
  else if (key === "ELEC EXT") top = y.extAvail && !f[key] ? green : 0;
  else if (key === "APU START") top = y.apu.avail ? green : 0;
  else if (group === "ADIRS" && id.startsWith("IR"))
    top = f[key] && y.ir[+id.at(-1) - 1] < 1 ? white : 0;
  else if (key === "ELEC EMER") top = y.rat ? amber : 0;
  if (key === "APU START") return [top, f[key] && !y.apu.avail ? blue : 0];
  return [top, kind === "on" ? (f[key] ? blue : 0) : f[key] ? 0 : white];
}
/** One status line per system for the lower ECAM. */
export function status(f, group) {
  const y = f.sys,
    psi = (v) => Math.round(v / 50) * 50;
  return (
    {
      HYD: `G ${psi(y.hyd.g)}  B ${psi(y.hyd.b)}  Y ${psi(y.hyd.y)} PSI`,
      ELEC: `AC1 ${y.ac1 ?? "--"}  AC2 ${y.ac2 ?? "--"}  ESS ${y.acEss ?? "--"}`,
      APU: `N ${Math.round(y.apu.n)} %  ${y.apu.avail ? "AVAIL" : ""}`,
      "AIR COND": `BLEED ${y.bleed.map((b) => (b ? "ON" : "--")).join(" ")}  CAB ${Math.round(y.cabin / 50) * 50} FT`,
      PRESS: `CAB ${Math.round(y.cabin / 50) * 50} FT  DP ${y.deltaP.toFixed(1)} PSI`,
      ADIRS: `ALIGN ${y.ir.map((v) => Math.round(v * 100) + "%").join(" ")}`,
      FUEL: `L ${Math.round(y.tanks[0])}  C ${Math.round(y.tanks[1])}  R ${Math.round(y.tanks[2])}`,
    }[group] ?? ""
  );
}

/** Idle fan speed in percent. Flight idle rises with altitude and flaps. */
export function idleN1(f, air) {
  return f.ground
    ? 20
    : 20 + 26 * (1 - air.density / 1.225) + (f.FLAP ? 8 : 0);
}

/**
 * Net forward thrust of one CFM56-5B4 at fan speed n percent. Thrust lapses
 * with Mach number and density, intake momentum drag remains at low power.
 */
export function thrustAt(n, air, running = true) {
  if (!running) return -air.q * 0.35;
  const x = n / 100,
    m = air.mach;
  const rated =
    120000 * (1 - 0.99 * m + 0.6 * m * m) * (air.density / 1.225) ** 0.7;
  return rated * (0.6 * x * x + 0.4 * x ** 3.5) - air.q * 0.25 * (1 - x) ** 2;
}

/** Fan speed that delivers the requested thrust per engine. */
export function n1For(thrust, air, idle = 20) {
  let low = idle,
    high = 100;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (thrustAt(mid, air) < thrust) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/**
 * Advance both engines. lever is the thrust command in percent between idle
 * and takeoff rating. Returns the signed thrust per engine in newtons.
 */
export function engines(f, dt, lever, air) {
  const idle = idleN1(f, air);
  const reverse = f.revPos ?? 0;
  let burn = 0;
  const thrust = f.engines.map((e, i) => {
    const num = i + 1,
      y = f.sys,
      tank = i ? 2 : 0;
    // Wing pumps need AC power, below 15000 ft the engine feeds by gravity.
    const pumps = (t) =>
      y.tanks[t] > 0 &&
      (((f["FUEL " + "LCR"[t] + "1"] || f["FUEL " + "LCR"[t] + "2"]) &&
        (y.ac1 || y.ac2)) ||
        f.alt < 4600);
    const from = pumps(tank)
      ? tank
      : f["FUEL XFEED"] && pumps(2 - tank)
        ? 2 - tank
        : -1;
    e.tank = from;
    if (!f["ENG " + num] || f["FIRE ENG" + num] || from < 0) {
      e.running = false;
      e.start = 0;
    } else if (!e.running) {
      // Starter crank, light-off and acceleration to idle take about 35 s.
      if (f["IGN/START"] && y.bleed[i] && y.dcEss) {
        e.start = Math.min(1, e.start + dt / 35);
        if (e.start >= 1) e.running = true;
      } else e.start = 0;
    }
    if (e.running) {
      const target =
        f.REV && f.ground
          ? idle + 52 * reverse * Math.min(1, -f.THR / 20)
          : idle + ((100 - idle) * lever) / 100;
      // Spool-up is slow near idle and fast at high power.
      const up = Math.min(16, Math.max(3, 3 + 0.35 * (e.n - 20)));
      e.n += Math.max(-12, Math.min((target - e.n) * 1.5, up)) * dt;
    } else {
      const target = e.start ? 20 * e.start : Math.min(22, air.tas * 0.13);
      e.n += (target - e.n) * Math.min(1, dt * 0.5);
    }
    // Core speed, exhaust temperature and oil follow the fan with a lag.
    const lag = (now, want, tau) => now + (want - now) * Math.min(1, dt / tau);
    const ambient = air.temperature - 273.15;
    e.n2 = lag(e.n2 ?? 0, e.running ? 50 + 0.5 * e.n : e.start ? 58 * e.start : e.n * 0.9, 1.5);
    e.egt = lag(
      e.egt ?? ambient,
      e.running ? 395 + 5.6 * (e.n - 20) : e.start > 0.45 ? 520 : ambient,
      e.running ? 2.5 : 12,
    );
    e.oilP = lag(e.oilP ?? 0, e.n2 > 5 ? 12 + 0.45 * e.n2 : 0, 2);
    e.oilT = lag(e.oilT ?? ambient, e.running ? 75 + 0.35 * e.n : ambient, 120);
    e.ff = 0;
    let force = thrustAt(e.n, air, e.running);
    if (e.running) {
      const gross = Math.max(0, force);
      const flow =
        0.075 * Math.sqrt(air.density / 1.225) +
        (10.2 + 9.8 * air.mach) *
          1e-6 *
          Math.sqrt(air.temperature / 288.15) *
          gross;
      burn += flow;
      e.ff = flow * 3600;
      e.used = (e.used ?? 0) + flow * dt;
      // Note: the centre tank empties first while its pumps run.
      const y = f.sys,
        centre =
          y.tanks[1] > 0 &&
          f["FUEL MODE"] &&
          f["FUEL CTR" + (i + 1)] &&
          (y.ac1 || y.ac2);
      const t = centre ? 1 : e.tank;
      y.tanks[t] = Math.max(0, y.tanks[t] - flow * dt);
      force *= 1 - 1.45 * reverse;
    }
    return force;
  });
  f.N1 = (f.engines[0].n + f.engines[1].n) / 2;
  f.fuelFlow = burn;
  f.fuel = f.sys.tanks[0] + f.sys.tanks[1] + f.sys.tanks[2];
  return thrust;
}
