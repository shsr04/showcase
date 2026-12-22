import { massProps } from "./physics.js";
const white = "#e5eeee",
  green = "#66ff93",
  cyan = "#56ecff",
  amber = "#ffa53a",
  red = "#ff3b30",
  grey = "#8a949c";
export const pages = [
  "ENG",
  "BLEED",
  "PRESS",
  "ELEC",
  "HYD",
  "FUEL",
  "APU",
  "COND",
  "DOOR",
  "WHEEL",
  "F/CTL",
  "STS",
];
/**
 * Active warnings and cautions, most urgent first. Each has a level, a title,
 * the system page it calls up and the crew actions.
 */
export function alerts(f) {
  const y = f.sys,
    out = [],
    add = (level, text, page, ...steps) => out.push({ level, text, page, steps });
  const run = f.engines.map((e) => e.running),
    any = run[0] || run[1],
    air = !f.ground;
  if (f.warning === "EXCESS CAB ALT")
    add("red", "CAB PR EXCESS CAB ALT", "PRESS", "CREW OXY MASKS....ON", "DESCENT.....INITIATE");
  else if (f.warning) add("red", f.warning, null);
  if (air && f.agl < 230 && !f.GEAR && (f.FLAP >= 3 || (f.N1 < 50 && f.vs < 0)))
    add("red", "L/G GEAR NOT DOWN", "WHEEL");
  if (f.ground && (f.THR > 55 || f.toTest > f.elapsed)) {
    if (f.PARK) add("red", "CONFIG PARK BRK ON", null);
    if (f.FLAP === 0 || f.FLAP === 4)
      add("red", "CONFIG FLAPS NOT IN T.O CONFIG", null);
    if (f.SPLR > 0) add("red", "CONFIG SPD BRK NOT RETRACTED", null);
    if (Math.abs(f["RUD TRIM"]) > 3.6)
      add("red", "CONFIG RUD TRIM NOT IN T.O RANGE", null);
  }
  if (air && !any)
    add("red", "ENG DUAL FAILURE", "ENG", "OPT RELIGHT SPD.280 KT", "APU.........START", "ENG MODE SEL..IGN");
  else
    for (const n of [1, 2])
      if (air && f["ENG " + n] && !run[n - 1])
        add("amber", `ENG ${n} FAIL`, "ENG", `ENG MASTER ${n}...OFF`, "X BLEED......OPEN");
  if (y.rat && !y.ac1 && !y.ac2)
    add("red", "ELEC EMER CONFIG", "ELEC", "GEN 1+2..OFF THEN ON", "MIN RAT SPD..140 KT");
  else
    for (const n of [1, 2])
      if (run[n - 1] && !f["ELEC GEN" + n])
        add("amber", `ELEC GEN ${n} OFF`, "ELEC", `GEN ${n}..........ON`);
  if (any || air)
    for (const [k, name] of [
      ["g", "G"],
      ["b", "B"],
      ["y", "Y"],
    ])
      if (y.hyd[k] < 1450)
        add("amber", `HYD ${name} SYS LO PR`, "HYD", k === "b" ? "BLUE ELEC PUMP..ON" : "PTU.........AUTO");
  for (const [side, name] of [
    ["L", "L"],
    ["R", "R"],
  ])
    if (any && !f[`FUEL ${side}1`] && !f[`FUEL ${side}2`])
      add("amber", `FUEL ${name} TK PUMP 1+2 LO PR`, "FUEL", "FUEL X FEED.....ON");
  if (f.fuel < 1500) add("amber", "FUEL L+R WING TK LO LVL", "FUEL");
  if (any || air) {
    if (!f.cpu.elac && !f.cpu.sec) add("red", "F/CTL ELAC+SEC FAULT", "F/CTL");
    else if (!f.cpu.elac)
      add("amber", "F/CTL DIRECT LAW", "F/CTL", "MAN PITCH TRIM..USE", "MAX SPEED...320 KT");
    if (!f.cpu.fac) add("amber", "AUTO FLT FAC 1+2 FAULT", "F/CTL", "RUD WITH CARE");
    if (!f.aligned) add("amber", "NAV IR NOT ALIGNED", null);
  }
  if (f.brakeTemp > 300) add("amber", "BRAKES HOT", "WHEEL");
  return out;
}
/** Which system page the lower display shows when none is selected. */
export function autoPage(f, list = alerts(f)) {
  const called = list.find((a) => a.page);
  if (f.sdPage) return f.sdPage;
  if (called) return called.page;
  const y = f.sys,
    run = f.engines.filter((e) => e.running).length;
  if (f["APU MASTER"] && (!y.apu.avail || run < 2) && !f["IGN/START"]) return "APU";
  if (f["IGN/START"] || f.engines.some((e) => e.start > 0)) return "ENG";
  if (f.ground) return run ? "WHEEL" : "DOOR";
  return f.gearPos > 0.01 ? "WHEEL" : "CRUISE";
}
function tools(t, c) {
  const left = (s, x, y, size = 13, colour = green) => {
    c.textAlign = "left";
    t(s, x, y, size, colour);
    c.textAlign = "center";
  };
  const right = (s, x, y, size = 13, colour = green) => {
    c.textAlign = "right";
    t(s, x, y, size, colour);
    c.textAlign = "center";
  };
  const line = (x1, y1, x2, y2, colour = green, width = 2) => {
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
  };
  const frame = (x, y, w, h, colour = grey) => {
    c.strokeStyle = colour;
    c.lineWidth = 1.5;
    c.strokeRect(x - w / 2, y - h / 2, w, h);
  };
  // Note: a valve shows its line along the duct when open, across when shut.
  const valve = (x, y, open, vertical = true, fault = false) => {
    const colour = fault ? amber : green;
    c.strokeStyle = colour;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(x, y, 8, 0, 7);
    c.stroke();
    if (open === vertical) line(x, y - 8, x, y + 8, colour);
    else line(x - 8, y, x + 8, y, colour);
  };
  const gauge = (x, y, radius, fraction, colour = green) => {
    const from = 0.8 * Math.PI,
      sweep = 1.3 * Math.PI;
    c.lineWidth = 2;
    c.strokeStyle = white;
    c.beginPath();
    c.arc(x, y, radius, from, from + sweep * 0.9);
    c.stroke();
    c.strokeStyle = red;
    c.beginPath();
    c.arc(x, y, radius, from + sweep * 0.9, from + sweep);
    c.stroke();
    const a = from + sweep * Math.max(0, Math.min(1, fraction));
    line(x, y, x + radius * Math.cos(a), y + radius * Math.sin(a), colour, 2.5);
  };
  return { left, right, line, frame, valve, gauge };
}
/** Engine and warning display: primary engine data, fuel, flaps, messages. */
export function ewd(f, t, r, c) {
  const { left, right, line, frame, gauge } = tools(t, c);
  const idle = 20;
  f.engines.forEach((e, i) => {
    const x = 78 + i * 114,
      off = !f.sys.dcEss;
    gauge(x, 58, 38, e.n / 110, f.revPos > 0.05 ? amber : green);
    frame(x + 16, 76, 50, 18);
    t(off ? "XX" : e.n.toFixed(1), x + 16, 77, 15, off ? amber : green);
    if (f.revPos > 0.05) t("REV", x, 40, 12, f.revPos > 0.95 ? green : amber);
    gauge(x, 132, 26, (e.egt ?? 0) / 950, e.egt > 915 ? amber : green);
    t(off ? "XX" : Math.round(e.egt ?? 0), x + 4, 146, 14, off ? amber : green);
    t((e.n2 ?? 0).toFixed(1), x, 184, 14);
    t(Math.round((e.ff ?? 0) / 20) * 20, x, 208, 14);
    if (e.start > 0 && !e.running) frame(x, 184, 46, 16);
  });
  t("N1", 135, 46, 12, white);
  t("%", 135, 60, 11, cyan);
  t("EGT", 135, 124, 12, white);
  t("°C", 135, 138, 11, cyan);
  t("N2", 135, 178, 12, white);
  t("%", 135, 191, 11, cyan);
  t("FF", 135, 202, 12, white);
  t("KG/H", 135, 215, 10, cyan);
  const mode = f.THR >= 100 ? "TOGA" : f.THR >= 80 ? "FLX" : "CL";
  const rating = { TOGA: 100, FLX: 96.5, CL: 93 }[mode];
  t(mode, 280, 22, 14, cyan);
  t((idle + (0.8 * rating)).toFixed(1) + "%", 315, 40, 14, green);
  t("FOB", 262, 82, 12, white);
  right(Math.round(f.fuel / 10) * 10, 330, 82, 15, green);
  t("KG", 345, 83, 10, cyan);
  // Slat and flap position with the configuration name.
  const sx = 296,
    sy = 150,
    moving =
      Math.abs(f.flapPos - [0, f.conf1F ? 10 : 0, 15, 20, 35][f.FLAP]) > 0.5 ||
      Math.abs(f.slatPos - [0, 18, 22, 22, 27][f.FLAP]) > 0.5;
  c.fillStyle = grey;
  c.beginPath();
  c.moveTo(sx - 12, sy - 6);
  c.lineTo(sx + 14, sy - 3);
  c.lineTo(sx + 14, sy + 3);
  c.lineTo(sx - 12, sy + 4);
  c.fill();
  if (f.FLAP || f.slatPos > 0.5 || f.flapPos > 0.5) {
    t("S", sx - 26, sy - 16, 11, white);
    t("F", sx + 30, sy - 16, 11, white);
    for (let i = 1; i <= 3; i++) r(sx - 14 - i * 9, sy + 2 + i * 3, 3, 3, white);
    for (let i = 1; i <= 4; i++) r(sx + 14 + i * 9, sy + 1 + i * 4, 3, 3, white);
    const s = f.slatPos / 27,
      p = f.flapPos / 35;
    line(sx - 12, sy, sx - 14 - s * 27, sy + 2 + s * 9, green, 3);
    line(sx + 14, sy, sx + 14 + p * 36, sy + 1 + p * 16, green, 3);
    t(
      ["0", f.conf1F ? "1+F" : "1", "2", "3", "FULL"][f.FLAP],
      sx,
      sy + 30,
      14,
      moving ? cyan : green,
    );
  }
  t("FLAP", sx, sy - 30, 11, white);
  line(8, 236, 232, 236, grey, 1);
  line(244, 236, 352, 236, grey, 1);
  // Left: warnings with their actions, or the takeoff and landing memo.
  const list = alerts(f);
  let row = 0;
  const put = (s, colour, x = 10) => row < 8 && left(s, x, 250 + row++ * 14.5, 12.5, colour);
  if (!f.sys.dcEss) return;
  for (const a of list) {
    put(a.text, a.level === "red" ? red : amber);
    for (const s of a.steps) put(" -" + s, cyan);
  }
  const run = f.engines.every((e) => e.running);
  const memo = (title, items) =>
    items.forEach(([text, done, doneText], i) =>
      put((i ? "    " : title + " ") + (done ? doneText : text), done ? green : cyan),
    );
  if (!list.length && f.ground && run && f.gs < 40 && !f.landed)
    memo("T.O", [
      ["AUTO BRK.....MAX", f["ABRK MAX"], "AUTO BRK MAX"],
      ["SIGNS.........ON", f["SIGNS BELTS"], "SIGNS ON"],
      ["SPLRS........ARM", f.ARM, "SPLRS ARM"],
      ["FLAPS........T.O", f.FLAP > 0 && f.FLAP < 4, "FLAPS T.O"],
      ["T.O CONFIG..TEST", f.toTest > 0, "T.O CONFIG NORMAL"],
    ]);
  else if (!list.length && !f.ground && f.agl < 610 && f.vs < 1 && f.flown > 60)
    memo("LDG", [
      ["LDG GEAR......DN", f.gearPos > 0.99, "LDG GEAR DN"],
      ["SIGNS.........ON", f["SIGNS BELTS"], "SIGNS ON"],
      ["SPLRS........ARM", f.ARM, "SPLRS ARM"],
      ["FLAPS.......FULL", f.FLAP >= 3, f.FLAP === 3 ? "FLAPS 3" : "FLAPS FULL"],
    ]);
  // Right: status memos.
  row = 0;
  const side = (on, s, colour = green) => on && put(s, colour, 246);
  side(f.GSPLR, "GND SPLRS");
  side(f.SPLR > 0 && !f.GSPLR, "SPEED BRK", f.N1 > 60 ? amber : green);
  side(f.PARK, "PARK BRK");
  side(f.ARM && !f.GSPLR, "GND SPLRS ARMED");
  for (const k of ["LO", "MED", "MAX"]) side(f["ABRK " + k], "AUTO BRK " + k);
  side(f.sys.apu.avail, f.sys.apuBleed ? "APU BLEED" : "APU AVAIL");
  side(f["SIGNS BELTS"], "SEAT BELTS");
  side(f["SIGNS SMOKE"], "NO SMOKING");
  side(f["EXT LT LAND"], "LDG LT");
  side(f["ANTI ICE ENG1"] || f["ANTI ICE ENG2"], "ENG A.ICE");
  side(f["ANTI ICE WING"], "WING A.ICE");
  side(f.sys.rat, "RAT OUT");
}
/** System display: one of the system pages plus the permanent data. */
export function sd(f, t, r, c) {
  const { left, right, line, frame, valve, gauge } = tools(t, c);
  const y = f.sys,
    list = alerts(f),
    page = autoPage(f, list),
    e = f.engines,
    air = f.airData ?? { temperature: 288.15, pressure: 101325 },
    sat = air.temperature - 273.15,
    ok = (v) => (v ? green : amber);
  if (!y.dcBat) return;
  const title = (s) => {
    left(s, 10, 16, 15, white);
    line(10, 26, 10 + s.length * 9, 26, white, 1);
  };
  const num = (v, x, yy, unit, colour = green, size = 14) => {
    right(v, x, yy, size, colour);
    if (unit) left(unit, x + 3, yy + 1, 10, cyan);
  };
  const engineBlock = (top) => {
    t("F.USED", 180, top, 11, white);
    t("KG", 180, top + 13, 10, cyan);
    t("OIL", 180, top + 34, 11, white);
    t("QT", 180, top + 47, 10, cyan);
    t("VIB N1", 180, top + 68, 11, white);
    t("VIB N2", 180, top + 86, 11, white);
    e.forEach((g, i) => {
      const x = 90 + i * 180;
      t(Math.round((g.used ?? 0) / 10) * 10, x, top + 6, 14);
      t((13.5 - 0.02 * (g.n2 ?? 0)).toFixed(1), x, top + 40, 14);
      t(((g.n ?? 0) * 0.008).toFixed(1), x, top + 68, 13);
      t(((g.n2 ?? 0) * 0.011).toFixed(1), x, top + 86, 13);
    });
  };
  const cabin = (top) => {
    left("LDG ELEV", 20, top, 11, white);
    left("AUTO", 96, top, 11, green);
    num(Math.round(((f.elev ?? 0) / 0.3048) / 50) * 50, 190, top, "FT");
    const high = y.cabin > 9550;
    t("ΔP", 60, top + 30, 12, white);
    num(y.deltaP.toFixed(1), 70, top + 50, "PSI", y.deltaP > 8.5 ? amber : green, 16);
    t("V/S", 180, top + 30, 12, white);
    num(Math.round(y.cabinRate / 50) * 50, 195, top + 50, "FT/MIN", green, 16);
    t("CAB ALT", 290, top + 30, 12, white);
    num(Math.round(y.cabin / 50) * 50, 305, top + 50, "FT", high ? red : green, 16);
  };
  if (page === "ENG") {
    title("ENGINE");
    engineBlock(50);
    t("OIL PSI", 180, 164, 11, white);
    t("OIL °C", 180, 186, 11, white);
    t("NAC °C", 180, 208, 11, white);
    e.forEach((g, i) => {
      const x = 90 + i * 180;
      t(Math.round(g.oilP ?? 0), x, 164, 14, g.running && g.oilP < 17 ? red : green);
      t(Math.round(g.oilT ?? sat), x, 186, 14);
      t(Math.round(sat + (g.egt ?? sat) * 0.25), x, 208, 14);
      if (g.start > 0 && !g.running) {
        t("IGN", 180, 240, 11, white);
        t(g.start > 0.3 ? "A" : "", x, 240, 13);
        valve(x, 270, true);
        t(y.bleed[i] ? "34 PSI" : "0 PSI", x + 44, 270, 12, ok(y.bleed[i]));
      }
    });
  } else if (page === "BLEED") {
    title("BLEED");
    for (const i of [0, 1]) {
      const x = 80 + i * 200,
        on = y.bleed[i],
        own = e[i].running && f["AIR COND BLEED" + (i + 1)] && !y.apuBleed;
      t(i + 1, x, 300, 16, e[i].running ? white : amber);
      line(x, 286, x, 250, own ? green : grey);
      valve(x, 240, own);
      line(x, 230, x, 190, on ? green : grey);
      frame(x, 172, 70, 34);
      num(on ? (own ? 44 : 35) : 0, x + 2, 164, "PSI", ok(on));
      num(on ? 180 : Math.round(sat), x + 2, 180, "°C", ok(on));
      line(x, 154, x, 110, y.packs[i] ? green : grey);
      valve(x, 100, !!y.packs[i], true, f["AIR COND PACK" + (i + 1)] && !y.packs[i] && on);
      t("PACK " + (i + 1), x, 60, 12, ok(y.packs[i]));
      num(y.packs[i] ? 15 : Math.round(sat), x + 2, 78, "°C");
    }
    const cross = y.apuBleed || f["AIR COND XBLEED"];
    line(80, 205, 168, 205, y.bleed[0] ? green : grey);
    line(192, 205, 280, 205, y.bleed[1] ? green : grey);
    valve(180, 205, cross, false);
    t("X BLEED", 180, 186, 10, white);
    if (f["APU MASTER"]) {
      t("APU", 140, 290, 12, white);
      valve(140, 262, y.apuBleed);
      line(140, 252, 140, 205, y.apuBleed ? green : grey);
    }
    t("RAM AIR", 180, 60, 11, white);
    valve(180, 84, !!f["AIR COND RAM"], true);
  } else if (page === "PRESS") {
    title("CAB PRESS");
    cabin(60);
    t("SYS 1", 180, 150, 12, green);
    t("SAFETY", 300, 180, 11, white);
    valve(300, 200, false, true);
    const open = f.ground ? 1 : Math.min(1, Math.abs(y.cabinRate) / 1500 + 0.15);
    t("OUTFLOW", 180, 200, 11, white);
    c.strokeStyle = white;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(180, 260, 34, Math.PI, 1.5 * Math.PI);
    c.stroke();
    const a = Math.PI + (open * Math.PI) / 2;
    line(180, 260, 180 + 34 * Math.cos(a), 260 + 34 * Math.sin(a), green, 3);
    for (const i of [0, 1])
      t("PACK " + (i + 1), 60 + i * 240, 290, 12, ok(y.packs[i]));
  } else if (page === "ELEC") {
    title("ELEC");
    const cell = (name, x, yy, live, lines = [], w = 64) => {
      frame(x, yy, w, 18 + lines.length * 14, grey);
      t(name, x, yy - lines.length * 7, 12, live ? white : amber);
      lines.forEach((s, i) => t(s, x, yy - lines.length * 7 + 15 + i * 14, 12, ok(live)));
    };
    const bat = [1, 2].map((n) => f["ELEC BAT" + n] && y.batt[n - 1] > 0);
    cell("BAT 1", 60, 44, bat[0], [bat[0] ? "28 V" : "OFF"]);
    cell("BAT 2", 300, 44, bat[1], [bat[1] ? "28 V" : "OFF"]);
    const bus = (name, x, yy, live) => {
      r(x - 34, yy - 9, 68, 18, "#30373f");
      t(name, x, yy, 12, ok(live));
    };
    bus("DC BAT", 180, 44, y.dcBat);
    bus("DC 1", 60, 96, y.dc1);
    bus("DC ESS", 180, 96, y.dcEss);
    bus("DC 2", 300, 96, y.dc2);
    cell("TR 1", 60, 136, y.ac1, [y.ac1 ? "28 V" : "0 V"]);
    cell("TR 2", 300, 136, y.ac2, [y.ac2 ? "28 V" : "0 V"]);
    if (y.emerGen) cell("EMER GEN", 180, 136, true, ["115 V"], 76);
    bus("AC 1", 60, 186, y.ac1);
    bus("AC ESS", 180, 186, y.acEss);
    bus("AC 2", 300, 186, y.ac2);
    for (const [x, live] of [
      [60, y.ac1],
      [300, y.ac2],
    ]) {
      line(x, 105, x, 120, ok(live));
      line(x, 152, x, 177, ok(live));
    }
    line(94, 186, 146, 186, ok(y.acEss && y.ac1));
    const source = (name, x, key, live, loadOf) => {
      const feeds = y.ac1 === key || y.ac2 === key;
      cell(name, x, 258, live, live ? [loadOf + " %", "115 V", "400 HZ"] : ["OFF"], 62);
      if (feeds) line(x, 230, x, 196, green);
    };
    const load = (key) => 18 + 22 * ((y.ac1 === key) + (y.ac2 === key));
    source("GEN 1", 44, "GEN1", e[0].running && f["ELEC GEN1"], load("GEN1"));
    source("APU GEN", 134, "APU", y.apu.avail && f["ELEC APUGEN"], load("APU"));
    source("EXT PWR", 226, "EXT", y.extAvail, load("EXT"));
    source("GEN 2", 316, "GEN2", e[1].running && f["ELEC GEN2"], load("GEN2"));
    line(44, 196, 316, 196, grey, 1);
  } else if (page === "HYD") {
    title("HYD");
    const col = [
      ["GREEN", "g", 80, f["HYD ENG1"], "1"],
      ["BLUE", "b", 180, f["HYD BLUE"], "ELEC"],
      ["YELLOW", "y", 280, f["HYD ENG2"], "2"],
    ];
    for (const [name, k, x, sw, src] of col) {
      const p = y.hyd[k],
        live = p > 1450;
      t(name, x, 44, 13, ok(live));
      num(Math.round(p / 50) * 50, x + 12, 64, "PSI", ok(live), 15);
      line(x, 78, x, 190, ok(live));
      frame(x, 204, 22, 22, sw ? (live ? green : amber) : amber);
      if (!sw) line(x - 9, 204, x + 9, 204, amber);
      else if (live) line(x, 193, x, 215, green);
      else t("LO", x, 204, 11, amber);
      line(x, 215, x, 252, ok(live));
      t(src, x + 26, 204, 12, white);
      frame(x, 272, 16, 40, green);
      r(x - 6, 262, 12, 28, "#2f7d4a");
    }
    const ptu = f["HYD PTU"];
    line(80, 120, 280, 120, ptu ? green : amber);
    t("PTU", 130, 108, 12, ptu ? white : amber);
    t("RAT", 140, 160, 12, white);
    line(155, 160, 180, 160, y.rat ? green : grey);
    t("ELEC", 320, 160, 12, f["HYD YELLOW"] ? green : white);
  } else if (page === "FUEL") {
    title("FUEL");
    t("F.USED", 180, 36, 11, white);
    t(Math.round(((e[0].used ?? 0) + (e[1].used ?? 0)) / 10) * 10, 180, 52, 14);
    e.forEach((g, i) => {
      const x = 70 + i * 220;
      t(i + 1, x, 30, 15, g.running ? white : amber);
      t(Math.round((g.used ?? 0) / 10) * 10, x, 52, 14);
      valve(x, 82, f["ENG " + (i + 1)] && !f["FIRE ENG" + (i + 1)], true, g.tank < 0);
      line(x, 92, x, 150, g.tank >= 0 ? green : amber);
    });
    line(70, 112, 168, 112, green);
    line(192, 112, 290, 112, green);
    valve(180, 112, !!f["FUEL XFEED"], false);
    const power = y.ac1 || y.ac2;
    [
      ["L1", 56],
      ["L2", 84],
      ["CTR1", 166],
      ["CTR2", 194],
      ["R1", 276],
      ["R2", 304],
    ].forEach(([k, x]) => {
      const on = f["FUEL " + k];
      frame(x, 162, 20, 20, on && power ? green : amber);
      if (on) line(x, 152, x, 172, power ? green : amber);
      else line(x - 8, 162, x + 8, 162, amber);
    });
    [
      [20, 120, y.tanks[0]],
      [130, 230, y.tanks[1]],
      [240, 340, y.tanks[2]],
    ].forEach(([a, b, kg]) => {
      c.strokeStyle = white;
      c.lineWidth = 1.5;
      c.strokeRect(a, 176, b - a, 60);
      t(Math.round(kg / 10) * 10, (a + b) / 2, 208, 15, kg < 750 && a !== 130 ? amber : green);
    });
    t("FOB", 150, 262, 12, white);
    frame(206, 262, 70, 22);
    t(Math.round(f.fuel / 10) * 10, 200, 263, 15);
    t("KG", 256, 264, 10, cyan);
    t("FF " + Math.round(((e[0].ff ?? 0) + (e[1].ff ?? 0)) / 20) * 20 + " KG/H", 180, 292, 12);
  } else if (page === "APU") {
    title("APU");
    const a = y.apu;
    if (a.avail) t("AVAIL", 180, 30, 15, green);
    frame(80, 76, 86, 62);
    t("APU GEN", 80, 54, 12, a.avail && f["ELEC APUGEN"] ? white : amber);
    if (a.avail) {
      t(18 + 22 * ((y.ac1 === "APU") + (y.ac2 === "APU")) + " %", 80, 70, 12);
      t("115 V", 80, 84, 12);
      t("400 HZ", 80, 98, 12);
    }
    frame(280, 76, 70, 40);
    t("BLEED", 280, 66, 12, white);
    num(a.avail ? 35 : 0, 284, 84, "PSI");
    valve(280, 126, y.apuBleed);
    gauge(110, 190, 36, a.n / 110);
    t("N", 170, 180, 12, white);
    t("%", 170, 194, 10, cyan);
    t(Math.round(a.n), 122, 206, 15);
    const egt = a.n > 5 ? (a.avail ? 380 : 300 + 4 * a.n) : sat;
    gauge(110, 276, 30, egt / 1000);
    t("EGT", 170, 266, 12, white);
    t("°C", 170, 280, 10, cyan);
    t(Math.round(egt), 120, 290, 15);
    if (f["APU MASTER"]) t("FLAP OPEN", 280, 220, 12, green);
    if (f["APU MASTER"] && !a.avail && !f["APU START"]) t("MASTER SW ON", 280, 250, 12, cyan);
  } else if (page === "COND") {
    title("COND");
    left("TEMP : °C", 250, 16, 11, cyan);
    const packs = y.packs[0] || y.packs[1],
      room = (base) => Math.round(packs ? base : Math.max(sat, Math.min(30, sat + 12)));
    c.strokeStyle = white;
    c.lineWidth = 1.5;
    c.strokeRect(30, 80, 300, 70);
    [
      ["CKPT", 80, 23],
      ["FWD", 180, 24],
      ["AFT", 280, 24],
    ].forEach(([name, x, base]) => {
      t(name, x, 96, 12, white);
      t(room(base), x, 124, 17);
      t(packs ? base - 6 : room(base), x, 176, 13);
      line(x, 190, x, 230, packs ? green : grey);
    });
    line(80, 230, 280, 230, packs ? green : grey);
    t("HOT AIR", 320, 250, 11, white);
    valve(300, 230, !!f["AIR COND HOT"] && !!packs, false);
    t("FAN", 50, 60, 11, ok(f["VENT FANS"]));
    t("FAN", 310, 60, 11, ok(f["VENT FANS"]));
  } else if (page === "DOOR") {
    title("DOOR/OXY");
    c.strokeStyle = white;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(150, 290);
    c.lineTo(150, 80);
    c.quadraticCurveTo(180, 20, 210, 80);
    c.lineTo(210, 290);
    c.stroke();
    for (const [x, yy, w, h] of [
      [154, 84, 6, 14],
      [200, 84, 6, 14],
      [154, 150, 5, 9],
      [201, 150, 5, 9],
      [154, 268, 6, 14],
      [200, 268, 6, 14],
      [196, 110, 8, 14],
      [196, 230, 8, 14],
    ])
      r(x, yy, w, h, green);
    const armed = e.some((g) => g.running);
    for (const yy of [91, 275])
      for (const x of [120, 240]) t(armed ? "SLIDE" : "", x, yy, 11, white);
    left("OXY", 250, 30, 12, white);
    num(1850, 320, 30, "PSI");
    if (!f.ground) {
      left("V/S", 250, 50, 12, white);
      num(Math.round((f.vs * 196.85) / 50) * 50, 320, 50, "FT/MIN");
    }
  } else if (page === "WHEEL") {
    title("WHEEL");
    const gear = f.gearPos,
      colour = gear > 0.99 ? green : red;
    for (const [x, yy] of [
      [80, 90],
      [180, 60],
      [280, 90],
    ])
      for (const dx of [-11, 11]) {
        if (gear < 0.01) continue;
        c.strokeStyle = colour;
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(x + dx - 9, yy - 8);
        c.lineTo(x + dx + 9, yy - 8);
        c.lineTo(x + dx, yy + 8);
        c.closePath();
        c.stroke();
      }
    for (let i = 0; i < 5; i++)
      for (const s of [-1, 1]) {
        const x = 180 + s * (60 + i * 24),
          up = f.splrPos > 0.05;
        line(x - 7, 30, x + 7, 30, green);
        if (up) {
          line(x, 30, x, 16, green);
          line(x - 4, 21, x, 15, green);
          line(x + 4, 21, x, 15, green);
        }
      }
    t("N/W STEERING", 180, 110, 12, f.castor ? amber : green);
    t("NORM BRK", 180, 134, 12, f.hydG ? green : amber);
    if (!f.hydG && f.hydY) t("ALTN BRK", 180, 150, 12, green);
    for (const k of ["LO", "MED", "MAX"])
      if (f["ABRK " + k]) t("AUTO BRK " + k, 180, 170, 13, green);
    t("°C", 180, 230, 11, cyan);
    [0.96, 1.03, 1, 0.97].forEach((k, i) => {
      const x = [50, 110, 250, 310][i],
        temp = 20 + (f.brakeTemp - 20) * k;
      t(Math.round(temp / 5) * 5, x, 230, 15, temp > 300 ? amber : green);
      c.strokeStyle = temp > 300 ? amber : white;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x, 262, 22, Math.PI * 1.15, Math.PI * 1.85);
      c.stroke();
      t(i + 1, x, 262, 12, white);
      if (f.brakePos > 0.05) line(x - 12, 276, x + 12, 276, green, 3);
    });
  } else if (page === "F/CTL") {
    title("F/CTL");
    for (const [name, x, live] of [
      ["G", 160, f.hydG],
      ["B", 180, f.hydB],
      ["Y", 200, f.hydY],
    ])
      t(name, x, 16, 14, ok(live));
    for (let i = 0; i < 5; i++)
      for (const s of [-1, 1]) {
        const x = 180 + s * (50 + i * 26);
        line(x - 8, 62, x + 8, 62, green);
        if (f.splrPos > 0.05) {
          line(x, 62, x, 62 - 6 - f.splrPos * 16, green);
          line(x - 4, 50 - f.splrPos * 16, x + 4, 50 - f.splrPos * 16, green);
        }
      }
    t("SPD BRK", 180, 60, 11, white);
    const scale = (name, x, yy, value, range) => {
      t(name, x, yy - 52, 11, white);
      line(x, yy - 40, x, yy + 40, white, 1.5);
      for (const k of [-40, 0, 40]) line(x - 5, yy + k, x + 5, yy + k, white, 1.5);
      const p = yy - (Math.max(-1, Math.min(1, value / range))) * 40;
      c.fillStyle = green;
      c.beginPath();
      c.moveTo(x + 6, p);
      c.lineTo(x + 16, p - 6);
      c.lineTo(x + 16, p + 6);
      c.fill();
    };
    scale("L AIL", 40, 150, -f.aileron, 25);
    scale("R AIL", 304, 150, f.aileron, 25);
    scale("L ELEV", 100, 260, -f.elevator, 30);
    scale("R ELEV", 244, 260, -f.elevator, 30);
    [
      ["ELAC", ["ELAC1", "ELAC2"], 130],
      ["SEC", ["SEC1", "SEC2", "SEC3"], 150],
    ].forEach(([name, keys, yy]) => {
      left(name, 132, yy, 11, white);
      keys.forEach((k, i) => {
        const live = f["FLT CTL " + k] && (i ? y.dc2 : y.dcEss);
        frame(184 + i * 20, yy, 16, 16, ok(live));
        t(i + 1, 184 + i * 20, yy, 11, ok(live));
      });
    });
    t("PITCH TRIM", 180, 186, 11, white);
    t(Math.abs(f.ths).toFixed(1) + "° " + (f.ths <= 0 ? "UP" : "DN"), 180, 202, 13);
    t("RUD", 180, 232, 11, white);
    line(140, 270, 220, 270, white, 1.5);
    for (const k of [-40, 0, 40]) line(180 + k, 265, 180 + k, 275, white, 1.5);
    const p = 180 - (f.rudder / 25) * 40;
    line(180, 250, p, 282, green, 3);
    const trim = 180 - ((f["RUD TRIM"] ?? 0) / 25) * 40;
    line(trim, 276, trim, 286, cyan, 2);
  } else if (page === "STS") {
    title("STATUS");
    if (!list.length) t("NORMAL", 180, 150, 16, green);
    else {
      left("INOP SYS", 230, 46, 12, amber);
      line(230, 55, 300, 55, amber, 1);
      let row = 0;
      for (const a of list) {
        right(a.text.split(" ").slice(0, 3).join(" "), 350, 72 + row * 15, 11, amber);
        for (const s of a.steps) left(s, 10, 50 + row++ * 15, 12, cyan);
        row++;
      }
    }
    const aps = (f.AP1 ? 1 : 0) + (f.AP2 ? 1 : 0);
    left(
      f.cpu.elac && f.aligned ? "CAT 3 " + (aps === 2 ? "DUAL" : "SINGLE") : "CAT 1 ONLY",
      10,
      296,
      12,
      green,
    );
  } else {
    left("ENGINE", 10, 16, 15, white);
    engineBlock(40);
    left("AIR", 10, 150, 15, white);
    cabin(172);
    [
      ["CKPT", 90, 23],
      ["FWD", 180, 24],
      ["AFT", 270, 24],
    ].forEach(([name, x, base]) => {
      t(name, x, 258, 11, white);
      t(y.packs[0] || y.packs[1] ? base : Math.round(sat), x, 274, 14);
    });
    t("°C", 320, 274, 10, cyan);
  }
  // Permanent data.
  line(0, 312, 360, 312, grey, 1);
  line(120, 312, 120, 360, grey, 1);
  line(240, 312, 240, 360, grey, 1);
  const signed = (v) => (v >= 0 ? "+" : "") + Math.round(v);
  left("TAT", 8, 326, 11, white);
  num(signed(sat + (air.temperature * 0.2 * f.mach * f.mach)), 84, 326, "°C", green, 13);
  left("SAT", 8, 346, 11, white);
  num(signed(sat), 84, 346, "°C", green, 13);
  if (f.load > 1.4 || f.load < 0.7) t("G LOAD " + f.load.toFixed(1), 180, 326, 12, amber);
  const now = new Date();
  t(
    String(now.getUTCHours()).padStart(2, "0") + " H " + String(now.getUTCMinutes()).padStart(2, "0"),
    180,
    346,
    13,
  );
  left("GW", 248, 336, 11, white);
  num(Math.round(massProps(f).mass / 100) * 100, 332, 336, "KG", green, 13);
}
