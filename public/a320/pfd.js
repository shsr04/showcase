import { D, wrap, delta, clamp, speedTarget } from "./sim.js";
const white = "#e5eeee",
  green = "#66ff93",
  cyan = "#56ecff",
  amber = "#ffa53a",
  magenta = "#ff6bf2",
  yellow = "#ffe033",
  red = "#ff3b30",
  grey = "#414a55",
  CX = 163,
  CY = 186;
const degrees = (value) => String(wrap(Math.round(value))).padStart(3, "0");
/**
 * Paint the primary flight display on a 360 by 360 canvas: mode annunciator,
 * attitude, speed, altitude, vertical speed, heading and landing system.
 */
export function pfd(f, t, r, c) {
  const line = (x1, y1, x2, y2, colour, width = 2) => {
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
  };
  const shape = (points, colour, fill = true, close = true) => {
    c.beginPath();
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    if (close) c.closePath();
    c.lineWidth = 1.6;
    c[fill ? "fillStyle" : "strokeStyle"] = colour;
    c[fill ? "fill" : "stroke"]();
  };
  const clip = (x, y, w, h, draw) => {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    draw();
    c.restore();
  };
  const diamond = (x, y, s = 5) => [
    [x, y - s],
    [x + s * 0.8, y],
    [x, y + s],
    [x - s * 0.8, y],
  ];
  const b = f.rb,
    track = b && f.gs > 2 ? wrap(Math.atan2(b.ve, b.vn) / D) : f.h,
    ra = f.ground ? 0 : Math.max(0, (f.agl - 3.4) * 3.281),
    s = f.speeds;

  // Flight mode annunciator.
  const cols = [38, 112, 184, 255, 325],
    rows = [13, 29, 45];
  for (const x of [76, 148, 220, 290]) line(x, 5, x, 52, "#8a949c", 1);
  const put = (col, row, text, colour = green) =>
    text && t(text, cols[col], rows[row], 13, colour);
  const thr = f.thrustFma ?? "";
  if (thr.startsWith("MAN ")) {
    put(0, 0, "MAN", white);
    put(0, 1, thr.slice(4), white);
  } else {
    put(0, 0, thr);
    if (thr === "A.FLOOR") {
      c.strokeStyle = amber;
      c.strokeRect(5, 4, 66, 18);
    }
  }
  if (f["A/THR"] && !f.ground && f.THR < 55 && f.elapsed % 1 < 0.6)
    put(0, 2, "LVR CLB", white);
  const vert = f.ground ? (f.THR > 55 ? "SRS" : "") : (f.verticalMode ?? "");
  if (["LAND", "FLARE", "ROLL OUT"].includes(f.verticalMode))
    t(f.verticalMode, 148, rows[0], 13, green);
  else {
    if (vert === "V/S" || vert === "FPA") {
      t(vert, 96, rows[0], 13, green);
      const value = vert === "FPA" ? f.FPA.toFixed(1) + "°" : f.VS;
      t((parseFloat(value) >= 0 ? "+" : "") + value, 127, rows[0], 11, cyan);
    } else put(1, 0, vert);
    if (f.APPR && vert !== "G/S") put(1, 1, "G/S", cyan);
    else if (["OP CLB", "OP DES", "V/S", "FPA", "SRS"].includes(vert))
      put(1, 1, "ALT", cyan);
    const loc = f.lateralMode === "LOC";
    put(
      2,
      0,
      f.ground
        ? f.THR > 55
          ? "RWY"
          : ""
        : loc
          ? Math.abs(f.ils?.loc ?? 0) > 0.25
            ? "LOC*"
            : "LOC"
          : f.TRK && f.lateralMode === "HDG"
            ? "TRK"
            : f.lateralMode,
    );
    if ((f.APPR || f.LOC) && !loc) put(2, 1, "LOC", cyan);
    else if (f.ground && f.NAV) put(2, 1, "NAV", cyan);
  }
  if (f.APPR) {
    const n = (f.AP1 ? 1 : 0) + (f.AP2 ? 1 : 0);
    put(3, 0, n ? "CAT 3" : "CAT 1", white);
    if (n) put(3, 1, n === 2 ? "DUAL" : "SINGLE", white);
  }
  put(
    4,
    0,
    f.AP1 && f.AP2 ? "AP1+2" : f.AP1 ? "AP1" : f.AP2 ? "AP2" : "",
    f.apOn ? white : cyan,
  );
  if (f.FD) put(4, 1, "1FD2", white);
  if (f["A/THR"]) put(4, 2, "A/THR", f.athrOn ? white : cyan);

  // Attitude with roll scale and sideslip index.
  c.save();
  c.beginPath();
  if (c.roundRect) c.roundRect(88, 106, 150, 160, 28);
  else c.rect(88, 106, 150, 160);
  c.clip();
  c.translate(CX, CY);
  c.save();
  c.rotate(-f.bank * D);
  c.save();
  c.translate(0, f.pitch * 4);
  r(-400, -800, 800, 800, "#2b8fe2");
  r(-400, 0, 800, 800, "#8b5a2c");
  r(-400, -1, 800, 2, white);
  for (let i = -12; i <= 12; i++)
    if (i) {
      const y = -i * 10,
        w = i % 4 === 0 ? 44 : i % 2 === 0 ? 22 : 10;
      r(-w / 2, y - 1, w, 2, white);
      if (i % 4 === 0)
        for (const side of [-1, 1])
          t(Math.abs(i * 2.5), side * (w / 2 + 11), y, 11);
    }
  c.restore();
  shape(
    [
      [0, -68],
      [-6, -58],
      [6, -58],
    ],
    yellow,
    false,
  );
  const slip = clamp(((f.aero?.beta ?? 0) / D) * 3, -14, 14);
  shape(
    [
      [slip - 6, -55],
      [slip + 6, -55],
      [slip + 8, -50],
      [slip - 8, -50],
    ],
    yellow,
    false,
  );
  c.restore();
  for (const a of [-67, -45, -30, -20, -10, 10, 20, 30, 45, 67]) {
    c.save();
    c.rotate(a * D);
    if (Math.abs(a) === 67)
      for (const x of [-3, 1]) r(x, -77, 2, 7, green);
    else r(-1, Math.abs(a) === 30 ? -80 : -76, 2, Math.abs(a) === 30 ? 11 : 7, white);
    c.restore();
  }
  shape(
    [
      [0, -69],
      [-5, -78],
      [5, -78],
    ],
    yellow,
  );
  c.restore();
  // Flight path vector in TRK FPA, flight director bars otherwise.
  if (!f.ground && f.TRK) {
    const gamma = Math.atan2(f.vs, Math.max(1, f.gs)) / D;
    c.save();
    c.translate(CX, CY);
    c.rotate(-f.bank * D);
    c.translate(delta(track - f.h) * 4, (f.pitch - gamma) * 4);
    c.strokeStyle = green;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, 5, 0, 7);
    c.stroke();
    line(-15, 0, -5, 0, green);
    line(5, 0, 15, 0, green);
    line(0, -5, 0, -11, green);
    c.restore();
  } else if (!f.ground && f.FD && f.fd) {
    const dp = clamp((f.fd.vz - f.vs) / Math.max(60, f.v) / D, -5, 5) * 8,
      dr = clamp(f.fd.bank - f.bank, -30, 30);
    line(CX - 42, CY - dp, CX + 42, CY - dp, green, 2.5);
    line(CX + dr, CY - 42, CX + dr, CY + 42, green, 2.5);
  }
  for (const side of [-1, 1]) {
    const wing = [
      [30, -3],
      [66, -3],
      [66, 3],
      [36, 3],
      [36, 12],
      [30, 12],
    ].map(([x, y]) => [CX + side * x, CY + y]);
    shape(wing, "#000");
    shape(wing, yellow, false);
  }
  r(CX - 3, CY - 3, 6, 6, "#000");
  c.strokeStyle = yellow;
  c.strokeRect(CX - 3, CY - 3, 6, 6);
  if (ra < 2500)
    t(
      ra > 50 ? Math.round(ra / 10) * 10 : Math.round(ra / 5) * 5,
      CX,
      255,
      15,
      ra < 400 ? amber : green,
    );

  // Speed scale: 30 kt minimum, trend, target and protection bands.
  const v = Math.max(30, f.ias),
    sy = (k) => CY - (k - v) * 2,
    target = speedTarget(f),
    managed = f["SPD MAN"] ? magenta : cyan;
  r(6, 106, 52, 160, grey);
  clip(0, 106, 84, 160, () => {
    for (let k = Math.max(30, Math.ceil((v - 45) / 10) * 10); k <= v + 45; k += 10) {
      r(50, sy(k) - 1, 8, 2, white);
      if (k % 20 === 0) t(String(k).padStart(3, "0"), 27, sy(k), 14);
    }
    if (s && !f.ground) {
      for (let y = sy(s.vmax) - 6; y > 100; y -= 12) r(59, y, 6, 6, red);
      line(60, sy(s.vls), 60, sy(s.prot), amber, 2);
      r(58, sy(s.vls) - 1, 7, 2, amber);
      for (let y = sy(s.prot); y < sy(s.max); y += 8) r(59, y, 6, 4, amber);
      r(59, sy(s.max), 6, 400, red);
      if (f.FLAP === 0) {
        c.strokeStyle = green;
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(70, sy(s.greenDot), 3, 0, 7);
        c.stroke();
      } else if (f.FLAP < 4)
        t(f.FLAP === 1 ? "S" : "F", 72, sy(f.FLAP === 1 ? s.S : s.F), 12, green);
      const trend = clamp((f.iasRate ?? 0) * 10, -40, 40);
      if (Math.abs(trend) > 2) {
        const y = CY - trend * 2,
          up = Math.sign(trend);
        line(45, CY, 45, y, yellow, 2);
        shape(
          [
            [45, y - up * 5],
            [41, y],
            [49, y],
          ],
          yellow,
        );
      }
    }
    if (Math.abs(target - v) < 42)
      shape(
        [
          [58, sy(target)],
          [69, sy(target) - 6],
          [69, sy(target) + 6],
        ],
        managed,
        false,
      );
  });
  if (Math.abs(target - v) >= 42)
    t(Math.round(target), 32, target > v ? 97 : 275, 13, managed);
  line(0, CY, 62, CY, yellow, 2);
  shape(
    [
      [57, CY],
      [65, CY - 4],
      [65, CY + 4],
    ],
    yellow,
  );
  if (f.mach > 0.5) t("." + Math.round(f.mach * 100), 30, 293, 14, green);

  // Altitude scale with target, ground reference and baro setting.
  const alt = (f.altInd ?? f.alt) / 0.3048,
    ay = (k) => CY - (k - alt) * 0.14;
  r(264, 106, 44, 160, grey);
  clip(254, 106, 64, 160, () => {
    for (let k = Math.ceil((alt - 600) / 100) * 100; k <= alt + 600; k += 100) {
      r(302, ay(k) - 1, 6, 2, white);
      if (k % 500 === 0)
        t(String(Math.abs(k / 100)).padStart(3, "0"), 283, ay(k), 13);
    }
    if (ra < 570) r(308, ay(alt - ra), 5, 400, red);
    if (Math.abs(f.ALT - alt) < 570) {
      const y = ay(f.ALT);
      shape(
        [
          [264, y - 15],
          [257, y - 15],
          [257, y - 4],
          [261, y],
          [257, y + 4],
          [257, y + 15],
          [264, y + 15],
        ],
        cyan,
        false,
        false,
      );
    }
  });
  if (Math.abs(f.ALT - alt) >= 570)
    t(
      f.STD ? "FL" + Math.round(f.ALT / 100) : f.ALT,
      286,
      f.ALT > alt ? 97 : 275,
      13,
      cyan,
    );
  const shown = Math.round(alt / 20) * 20;
  r(256, CY - 12, 60, 24, "#000");
  c.strokeStyle = yellow;
  c.lineWidth = 1.5;
  c.strokeRect(256, CY - 12, 60, 24);
  t(Math.trunc(shown / 100), 277, CY, 17, green);
  t(String(Math.abs(shown % 100)).padStart(2, "0"), 303, CY, 12, green);
  if (f.STD) {
    t("STD", 288, 293, 14, cyan);
    c.strokeRect(268, 284, 40, 18);
  } else {
    t("QNH", 272, 293, 12, white);
    t(Math.round(f.BARO ?? f.qnh), 304, 293, 13, cyan);
  }

  // Vertical speed: the scale is compressed above 1000 and 2000 ft/min.
  shape(
    [
      [320, 104],
      [338, 104],
      [358, 140],
      [358, 232],
      [338, 268],
      [320, 268],
    ],
    grey,
  );
  const vy = (fpm) => {
    const a = Math.abs(fpm);
    return (
      CY -
      Math.sign(fpm) *
        (a <= 1000
          ? a * 0.044
          : a <= 2000
            ? 44 + (a - 1000) * 0.018
            : 62 + Math.min(a - 2000, 4000) * 0.0025)
    );
  };
  for (const [mark, text] of [[500], [1000, "1"], [1500], [2000, "2"], [6000, "6"]])
    for (const side of [-1, 1]) {
      r(331, vy(side * mark) - 1, text ? 7 : 4, 2, white);
      if (text) t(text, 325, vy(side * mark), 10);
    }
  line(320, CY, 334, CY, yellow, 2);
  const fpm = f.vs * 196.85;
  line(374, CY, 335, vy(fpm), Math.abs(fpm) > 6000 ? amber : green, 2.5);
  if (Math.abs(fpm) > 200) {
    const y = vy(fpm) + (fpm > 0 ? -9 : 9);
    r(335, y - 7, 21, 14, "#000");
    t(Math.round(Math.abs(fpm) / 100), 345, y, 11, green);
  }

  // Heading scale with track, selected heading and landing system course.
  const hy = 288,
    hx = (deg) => CX + delta(deg - f.h) * 3;
  r(88, hy, 150, 24, grey);
  clip(88, hy - 12, 150, 38, () => {
    for (let k = Math.floor(f.h / 5) * 5 - 30; k <= f.h + 30; k += 5) {
      const x = hx(k),
        n = wrap(k);
      r(x - 1, hy, 2, n % 10 === 0 ? 7 : 4, white);
      if (n % 10 === 0) t(n / 10, x, hy + 15, n % 30 === 0 ? 14 : 11);
    }
    shape(diamond(hx(track), hy + 5, 5), green, false);
    if (f.lateralMode === "HDG") {
      const x = hx(f.HDG);
      shape(
        [
          [x, hy],
          [x - 6, hy - 10],
          [x + 6, hy - 10],
        ],
        cyan,
        false,
      );
    }
    if (f.LS && f.ils) {
      const x = hx(f.ils.course);
      line(x, hy - 9, x, hy + 12, magenta, 2);
      line(x - 5, hy - 3, x + 5, hy - 3, magenta, 2);
    }
  });
  const off = delta(f.HDG - f.h);
  if (f.lateralMode === "HDG" && Math.abs(off) > 25)
    t(degrees(f.HDG), off < 0 ? 102 : 224, hy - 7, 12, cyan);
  line(CX, hy - 11, CX, hy + 6, yellow, 3);

  // Landing system deviation: one dot is 0.8 degrees LOC and 0.4 degrees G/S.
  if (f.LS) {
    c.fillStyle = white;
    for (const k of [-2, -1, 1, 2])
      for (const [x, y] of [
        [CX + k * 24, 273],
        [249, CY + k * 24],
      ]) {
        c.beginPath();
        c.arc(x, y, 2.2, 0, 7);
        c.fill();
      }
    r(CX - 1, 268, 2, 10, yellow);
    r(244, CY - 1, 10, 2, yellow);
    if (f.ils) {
      shape(diamond(CX + clamp(f.ils.loc / 0.8, -2.3, 2.3) * 24, 273), magenta, false);
      if (f.ils.gs !== null)
        shape(diamond(249, CY + clamp(f.ils.gs / 0.4, -2.3, 2.3) * 24), magenta, false);
      t("I" + String(f.to ?? "").slice(-3), 30, 318, 12, magenta);
      t(degrees(f.ils.course) + "°", 30, 332, 12, magenta);
      t(f.ils.dme.toFixed(1) + " NM", 34, 346, 12, magenta);
    }
  }
  t(f.warning, 190, 350, 13, amber);
}
