import { wrap, speedTarget } from "./sim.js";
import { massProps } from "./physics.js";
const white = "#e5eeee",
  green = "#66ff93",
  cyan = "#56ecff",
  amber = "#ffa53a",
  magenta = "#ff6bf2";
export const pageKeys = [
  "DIR",
  "PROG",
  "PERF",
  "INIT",
  "DATA",
  "F-PLN",
  "RAD",
  "FUEL",
  "SEC",
  "ATC",
  "MENU",
  "ARPT",
];
export const charKeys = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890./",
  "+-",
  "SP",
  "OVFY",
  "CLR",
  "◀",
  "▶",
  "▲",
  "▼",
];
const phases = ["TAKE OFF", "CLB", "CRZ", "DES", "APPR"];
const pad2 = (n) => String(Math.round(n)).padStart(2, "0");
const degrees = (value) => String(wrap(Math.round(value))).padStart(3, "0");
const boxes = (n) => ["□".repeat(n), amber];
function state(f) {
  return (f.mcdu ??= { page: "INIT", sub: 0, pad: "", msg: "", data: {} });
}
// Note: times are hours and minutes since the simulation started.
const clock = (seconds) =>
  pad2(Math.floor(seconds / 3600) % 24) + pad2(Math.floor(seconds / 60) % 60);
function predictions(f) {
  const speed = Math.max(f.gs, f.ground ? 220 : 60),
    time = (f.dist * 1852) / speed,
    burn = f.ground ? 900 + f.dist * 5.6 : time * Math.max(0.35, f.fuelFlow ?? 0.7);
  return { time, eta: clock(f.elapsed + time), efob: Math.max(0, f.fuel - burn), burn };
}
/** Build the shown page: title, six left and right fields, key actions. */
function build(f, direct) {
  const m = state(f),
    d = m.data,
    p = predictions(f),
    tons = (kg) => (kg / 1000).toFixed(1),
    mass = massProps(f).mass,
    v = f.speeds ?? {},
    kt = (x) => Math.round(x ?? 0),
    dest = f.to + f.target.id,
    L = [],
    R = [],
    act = {};
  const number = (key, low, high, done) => (text) => {
    const n = Number(text);
    if (text === "CLR") delete d[key];
    else if (!text || Number.isNaN(n)) return "FORMAT ERROR";
    else if (n < low || n > high) return "ENTRY OUT OF RANGE";
    else d[key] = n;
    done?.(n);
  };
  const entry = (key, size, colour = cyan) =>
    d[key] === undefined ? boxes(size) : [String(d[key]), colour];
  let title = m.page;
  if (m.page === "INIT" && !m.sub) {
    title = "INIT           →";
    L[0] = ["CO RTE", "NONE", cyan];
    R[0] = ["FROM/TO", f.from + "/" + f.to, cyan];
    act.R1 = (text) => {
      const code = text.split("/").pop();
      if (!direct(code)) return "NOT IN DATA BASE";
    };
    L[1] = ["ALTN/CO RTE", "NONE", cyan];
    L[2] = ["FLT NBR", ...(d.flt ? [d.flt, cyan] : boxes(8))];
    act.L3 = (text) => {
      if (!text) return "FORMAT ERROR";
      d.flt = text === "CLR" ? "" : text.slice(0, 8);
    };
    L[3] = ["LAT", Math.abs(f.lat).toFixed(2) + (f.lat < 0 ? "S" : "N"), green];
    R[3] = ["LONG", Math.abs(f.lon).toFixed(2) + (f.lon < 0 ? "W" : "E"), green];
    L[4] = ["COST INDEX", ...(d.ci === undefined ? ["---", white] : [String(d.ci), cyan])];
    act.L5 = number("ci", 0, 999);
    L[5] = ["CRZ FL/TEMP", ...(d.crz ? ["FL" + d.crz + " /" + Math.round(15 - d.crz * 0.198) + "°", cyan] : boxes(5))];
    act.L6 = number("crz", 10, 390);
    R[4] = ["TROPO", "36090", cyan];
    R[5] = ["GND TEMP", "---°", cyan];
  } else if (m.page === "INIT") {
    title = "INIT FUEL PRED ←";
    L[0] = ["TAXI", "0.2", cyan];
    R[0] = ["ZFW/ZFWCG", tons(mass - f.fuel) + "/25.0", cyan];
    L[1] = ["TRIP/TIME", tons(p.burn) + "/" + clock(p.time), green];
    R[1] = ["BLOCK", tons(f.fuel), cyan];
    L[2] = ["RTE RSV/%", tons(p.burn * 0.05) + "/5.0", green];
    L[3] = ["ALTN/TIME", "0.0/0000", green];
    R[3] = ["TOW/LW", tons(mass) + "/" + tons(mass - p.burn), green];
    L[4] = ["FINAL/TIME", "1.2/0030", green];
    L[5] = ["MIN DEST FOB", "1.2", green];
    R[5] = ["EXTRA/TIME", tons(p.efob - 1200) + "/" + clock(((p.efob - 1200) / 2400) * 3600), p.efob < 1200 ? amber : green];
  } else if (m.page === "F-PLN" || m.page === "ARPT") {
    title = " FROM       " + (d.flt ?? "");
    const here = f.origin ? f.from + f.origin.id : f.from;
    L[0] = ["       TIME  SPD/ALT", here.padEnd(8) + "0000  ---/" + String(Math.round((f.origin?.elev ?? 0) / 0.3048)).padStart(6), green];
    L[1] = ["", "(SPD)   ----  250/ FL100", white];
    L[2] = ["", "(T/C)   ----  ---/ FL" + (d.crz ?? Math.round(f.ALT / 100)), white];
    L[3] = ["BRG" + degrees(f.course) + "°  " + Math.round(f.dist) + "NM", dest.padEnd(8) + p.eta + "  " + kt(f.speeds?.vls + 5) + "/" + String(Math.round(f.elev / 0.3048 + 50)).padStart(6), green];
    L[4] = ["", "------END OF F-PLN------", white];
    L[5] = [" DEST   TIME  DIST  EFOB", dest.padEnd(8) + p.eta + String(Math.round(f.dist)).padStart(6) + tons(p.efob).padStart(6), white];
  } else if (m.page === "PERF") {
    const phase = phases[m.sub];
    title = phase;
    if (m.sub === 0) {
      L[0] = ["V1    FLP RETR", ...entry("v1", 3)];
      L[1] = ["VR    SLT RETR", ...entry("vr", 3)];
      L[2] = ["V2       CLEAN", ...entry("v2", 3)];
      for (const [i, k] of ["v1", "vr", "v2"].entries()) act["L" + (i + 1)] = number(k, 100, 200);
      R[0] = ["RWY", f.origin?.id ?? "---", green];
      R[1] = ["F/S/O", kt(v.F) + "/" + kt(v.S) + "/" + kt(v.greenDot), green];
      R[2] = ["FLAPS/THS", f.FLAP + "/UP" + Math.abs(f.ths ?? 0).toFixed(1), cyan];
      L[3] = ["TRANS ALT", "18000", cyan];
      R[3] = ["FLEX TO TEMP", ...(d.flex === undefined ? ["[ ]°", cyan] : [d.flex + "°", cyan])];
      act.R4 = number("flex", 30, 75);
      L[4] = ["THR RED/ACC", "1500/1500", cyan];
      R[4] = ["ENG OUT ACC", "1500", cyan];
    } else if (m.sub === 4) {
      const a = f.airData ?? { north: 0, east: 0 };
      L[0] = ["QNH", String(Math.round(f.qnh)), cyan];
      L[1] = ["TEMP", Math.round((a.temperature ?? 288) - 273) + "°", cyan];
      L[2] = ["MAG WIND", degrees(Math.atan2(-a.east, -a.north) * 57.3) + "°/" + pad2(Math.hypot(a.north, a.east) * 1.944), cyan];
      L[3] = ["TRANS ALT", "18000", cyan];
      L[4] = ["VAPP", String(kt(v.vls + 5)), cyan];
      R[0] = ["FINAL", "ILS" + f.target.id, green];
      R[1] = ["MDA", "[   ]", cyan];
      R[2] = ["DH", "[  ]", cyan];
      R[3] = ["LDG CONF", f.FLAP === 3 ? "CONF3" : "FULL", cyan];
      R[4] = ["VLS", String(kt(v.vls)), green];
    } else {
      L[0] = ["ACT MODE", f["SPD MAN"] ? "MANAGED" : "SELECTED", green];
      L[1] = ["CI", String(d.ci ?? "---"), cyan];
      L[2] = ["MANAGED", m.sub === 2 ? ".78" : "250/.78", f["SPD MAN"] ? green : white];
      L[3] = ["SELECTED", f["SPD MAN"] ? "[ ]" : String(kt(speedTarget(f))), cyan];
      R[0] = ["DEST EFOB", tons(p.efob), green];
      R[1] = ["TIME  DIST", clock(p.time) + " " + String(Math.round(f.dist)).padStart(5), green];
    }
    L[5] = m.sub ? ["PREV", "<PHASE", white] : L[5];
    R[5] = m.sub < 4 ? ["NEXT", "PHASE>", white] : R[5];
    act.L6 = () => void (m.sub = Math.max(0, m.sub - 1));
    act.R6 = () => void (m.sub = Math.min(4, m.sub + 1));
  } else if (m.page === "PROG") {
    const opt = Math.min(390, Math.round(390 - (mass / 1000 - 60) * 2.4));
    title = (f.ground ? "TAKE OFF" : f.agl < 600 && f.vs < 0 ? "APPR" : "CRZ") + " " + (d.flt ?? "");
    L[0] = ["CRZ       OPT", (d.crz ? "FL" + d.crz : "-----") + "     FL" + opt, cyan];
    R[0] = ["REC MAX", "FL" + Math.min(398, opt + 20), magenta];
    L[1] = ["", "<REPORT", white];
    L[3] = ["BRG /DIST", degrees(f.course) + "° /" + f.dist.toFixed(1), green];
    R[3] = ["TO", dest, cyan];
    L[4] = ["PREDICTIVE", "<GPS", white];
    R[4] = ["", f.aligned ? "GPS PRIMARY" : "", green];
    L[5] = ["REQUIRED", "2.0NM", cyan];
    R[5] = ["ACCUR     ESTIMATED", "HIGH      0.05NM", green];
  } else if (m.page === "DIR") {
    title = "DIR TO";
    L[0] = ["WAYPOINT", "[       ]", cyan];
    act.L1 = (text) => {
      if (!direct(text)) return "NOT IN DATA BASE";
    };
    L[1] = ["F-PLN WPTS", "←" + dest, cyan];
    act.L2 = () => void direct(f.to);
    R[0] = ["UTC   DIST", p.eta + " " + String(Math.round(f.dist)).padStart(5), green];
  } else if (m.page === "FUEL") {
    title = "FUEL PRED";
    L[0] = ["AT     UTC   EFOB", f.to + "   " + p.eta + "  " + tons(p.efob), green];
    L[2] = ["RTE RSV/%", tons(p.burn * 0.05) + "/5.0", green];
    R[2] = ["ZFW/ZFWCG", tons(mass - f.fuel) + "/25.0", cyan];
    L[3] = ["ALTN/TIME", "0.0/0000", green];
    R[3] = ["FOB", tons(f.fuel) + "/FF+FQ", cyan];
    L[4] = ["FINAL/TIME", "1.2/0030", green];
    R[4] = ["GW/   CG", tons(mass) + "/25.0", green];
    L[5] = ["MIN DEST FOB", "1.2", green];
    R[5] = ["EXTRA/TIME", tons(p.efob - 1200) + "/" + clock(((p.efob - 1200) / 2400) * 3600), p.efob < 1200 ? amber : green];
  } else if (m.page === "RAD") {
    title = "RADIO NAV";
    L[0] = ["VOR1/FREQ", "[  ]/[  . ]", cyan];
    R[0] = ["FREQ/VOR2", "[  . ]/[  ]", cyan];
    L[1] = ["CRS", "[ ]", cyan];
    R[1] = ["CRS", "[ ]", cyan];
    L[2] = ["LS /FREQ", "I" + f.to.slice(-3) + "/109.50", cyan];
    L[3] = ["CRS", degrees(f.target.h), cyan];
    L[4] = ["ADF1/FREQ", "[  ]/[  . ]", cyan];
    R[4] = ["FREQ/ADF2", "[  . ]/[  ]", cyan];
  } else if (m.page === "DATA") {
    title = "DATA INDEX";
    L[0] = ["POSITION", "<MONITOR", white];
    L[1] = ["IRS", "<MONITOR", white];
    L[2] = ["GPS", "<MONITOR", white];
    L[3] = ["", "<A/C STATUS", white];
    R[0] = ["", "A320-214", green];
    R[1] = ["ENG", "CFM56-5B4", green];
    L[4] = ["FMGC POS", Math.abs(f.lat).toFixed(3) + (f.lat < 0 ? "S" : "N") + "/" + Math.abs(f.lon).toFixed(3) + (f.lon < 0 ? "W" : "E"), green];
    L[5] = ["IRS", f.sys.ir.map((x) => (x >= 1 ? "NAV" : x > 0 ? "ALIGN" : "OFF")).join(" "), green];
  } else if (m.page === "MENU") {
    title = "MCDU MENU";
    L[0] = ["", "<FMGC (ACT)", green];
    L[1] = ["", "<ATSU", white];
    L[2] = ["", "<AIDS", white];
    L[3] = ["", "<CFDS", white];
    act.L1 = () => void (m.page = "INIT");
  } else if (m.page === "SEC") {
    title = "SEC INDEX";
    L[0] = ["", "←COPY ACTIVE", cyan];
    L[1] = ["", "<INIT", white];
  } else {
    title = "ATC MENU";
    L[0] = ["", "<LAT REQ", white];
    L[1] = ["", "<WHEN CAN WE", white];
    R[5] = ["ATSU DLK", "RETURN>", white];
  }
  return { title, L, R, act };
}
/** Paint the MCDU screen: title, six label and data lines, scratchpad. */
export function mcduPaint(f, t, r, c) {
  r(0, 0, 360, 306, "#050a0c");
  if (!f.sys.dcBat) return;
  const m = state(f),
    { title, L, R } = build(f, () => true),
    h = 306 / 14;
  t(title, 180, h * 0.5, 18, white);
  const draw = (cell, right, i) => {
    if (!cell) return;
    const [label, value, colour] = cell;
    c.textAlign = right ? "right" : "left";
    const x = right ? 355 : 5;
    t(label, x, h * (1.5 + 2 * i), 13, white);
    t(value, x, h * (2.5 + 2 * i), 18, colour);
  };
  for (let i = 0; i < 6; i++) {
    draw(L[i], false, i);
    draw(R[i], true, i);
  }
  c.textAlign = "left";
  t(m.msg || m.pad, 5, h * 13.5, 18, m.msg ? amber : white);
  c.textAlign = "center";
}
/**
 * One key press. direct(code) changes the destination and reports whether
 * the airport exists.
 */
export function mcduKey(f, key, direct) {
  const m = state(f);
  if (pageKeys.includes(key)) {
    m.page = key;
    m.sub = 0;
  } else if (/^[LR][1-6]$/.test(key)) {
    const run = build(f, direct).act[key];
    const error = run ? run(m.pad) : "NOT ALLOWED";
    if (error) m.msg = error;
    else m.pad = "";
  } else if (key === "CLR") {
    if (m.msg) m.msg = "";
    else m.pad = m.pad === "CLR" ? "" : m.pad ? m.pad.slice(0, -1) : "CLR";
  } else if (key === "◀" || key === "▶") {
    const count = m.page === "INIT" ? 2 : m.page === "PERF" ? 5 : 1;
    m.sub = (m.sub + (key === "▶" ? 1 : count - 1)) % count;
  } else if (key === "▲" || key === "▼" || key === "OVFY") return;
  else {
    if (m.pad === "CLR") m.pad = "";
    m.msg = "";
    const ch = key === "SP" ? " " : key === "+-" ? "-" : key;
    if (m.pad.length < 22) m.pad += ch;
  }
}
