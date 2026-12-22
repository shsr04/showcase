import { D, wrap, delta, vector } from "./sim.js";
const white = "#e5eeee",
  green = "#66ff93",
  cyan = "#56ecff",
  magenta = "#ff6bf2",
  yellow = "#ffe033";
export const modes = ["ROSE", "ARC", "PLAN"];
const degrees = (value) => String(wrap(Math.round(value))).padStart(3, "0");
/**
 * Navigation display. ROSE centres the aircraft in a full compass, ARC shows
 * the sector ahead, PLAN is a north-up map centred on the destination.
 */
export function nd(f, t, r, c) {
  const mode = f.ndMode ?? "ARC",
    plan = mode === "PLAN",
    arc = mode === "ARC";
  const cx = 180,
    cy = arc ? 300 : 186,
    radius = arc ? 236 : 130,
    scale = radius / (arc ? f.range : f.range / 2) / 1852;
  const line = (x1, y1, x2, y2, colour, width = 2, dash = []) => {
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.setLineDash(dash);
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    c.setLineDash([]);
  };
  const ring = (rad, colour = white, dash = [], from = 0, to = 7) => {
    c.strokeStyle = colour;
    c.lineWidth = 1.5;
    c.setLineDash(dash);
    c.beginPath();
    c.arc(0, 0, rad, from, to);
    c.stroke();
    c.setLineDash([]);
  };
  const b = f.rb,
    track = b && f.gs > 2 ? wrap(Math.atan2(b.ve, b.vn) / D) : f.h,
    a = f.airData ?? { north: 0, east: 0, tas: 0 },
    wind = Math.hypot(a.north, a.east) * 1.944,
    from = wrap(Math.atan2(-a.east, -a.north) / D);
  const target = f.target,
    centre = plan ? target : f,
    up = plan ? 0 : f.h;
  // Map position of a point in metres east and north of the map centre.
  const place = (lat, lon) => {
    const v = vector(centre.lat, centre.lon, lat, lon);
    return [v.x * scale, v.z * scale];
  };
  c.save();
  c.beginPath();
  c.rect(0, 50, 360, arc ? 262 : 280);
  c.clip();
  c.translate(cx, cy);
  // Compass.
  c.save();
  c.rotate(-up * D);
  if (!plan) {
    for (let i = 0; i < 72; i++) {
      r(-1, -radius, 2, i % 2 ? 5 : 9, white);
      if (i % 6 === 0) t(i / 2, 0, -radius - 12, i % 18 === 0 ? 14 : 11);
      c.rotate(5 * D);
    }
  } else
    for (const [k, s] of ["N", "E", "S", "W"].entries()) {
      c.save();
      c.rotate(k * 90 * D);
      t(s, 0, -radius + 2, 13, white);
      c.restore();
    }
  // Route from the departure airport to the runway threshold.
  const [tx, ty] = place(target.lat, target.lon);
  if (f.origin) {
    const [ox, oy] = place(f.origin.lat, f.origin.lon);
    line(ox, oy, tx, ty, green, 2, f.lateralMode === "NAV" ? [] : [7, 5]);
  }
  if (!plan && f.lateralMode === "NAV") {
    const [px, py] = place(f.lat, f.lon);
    line(px, py, tx, ty, green, 2);
  }
  const label = (s, x, y, colour) => {
    c.save();
    c.translate(x, y);
    c.rotate(up * D);
    t(s, 22, -8, 11, colour);
    c.restore();
  };
  for (const [code, lat, lon] of f.airports ?? []) {
    const [x, y] = place(lat, lon);
    if (Math.hypot(x, y) > radius * 1.5 || code === f.to || code === f.from) continue;
    t("✱", x, y, 11, magenta);
    if (f.range <= 80) label(code, x, y, magenta);
  }
  if (f.origin) {
    const [ox, oy] = place(f.origin.lat, f.origin.lon);
    t("✱", ox, oy, 14, white);
    label(f.from, ox, oy, white);
  }
  // Runway to scale at short range, a symbol otherwise.
  c.save();
  c.translate(tx, ty);
  c.rotate(target.h * D);
  const length = target.r * scale;
  if (length > 6) {
    c.strokeStyle = white;
    c.lineWidth = 1.5;
    c.strokeRect(-3, -length, 6, length);
    line(0, 0, 0, Math.min(18520 * scale, 400), magenta, 1, [5, 4]);
  } else t("✱", 0, 0, 15, white);
  c.restore();
  label(f.to + target.id, tx, ty, white);
  if (plan) {
    const [px, py] = place(f.lat, f.lon);
    c.save();
    c.translate(px, py);
    c.rotate(f.h * D);
    r(-1.5, -12, 3, 24, yellow);
    r(-11, -3, 22, 3, yellow);
    r(-5, 9, 10, 2, yellow);
    c.restore();
  }
  c.restore();
  // Range rings and fixed symbols.
  if (arc) {
    for (let i = 1; i <= 4; i++)
      ring((radius * i) / 4, white, i < 4 ? [4, 5] : [], Math.PI * 1.1, Math.PI * 1.9);
    for (const i of [1, 2, 3])
      t((f.range * i) / 4, -radius * (i / 4) * Math.cos(0.38) - 2, -radius * (i / 4) * Math.sin(0.38), 11, cyan);
  } else {
    ring(radius, white, plan ? [] : []);
    ring(radius / 2, white, [4, 5]);
    t(f.range / 2, -radius * 0.71 - 12, radius * 0.71 + 4, 11, cyan);
    t(f.range / 4, -radius * 0.36 - 8, radius * 0.36 + 6, 11, cyan);
  }
  if (!plan) {
    c.save();
    c.rotate(delta(track - f.h) * D);
    c.strokeStyle = green;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(0, -radius);
    c.lineTo(4, -radius + 7);
    c.lineTo(0, -radius + 14);
    c.lineTo(-4, -radius + 7);
    c.closePath();
    c.stroke();
    if (f.lateralMode === "HDG") line(0, -radius + 14, 0, -24, green, 1.5);
    c.restore();
    if (f.lateralMode === "HDG") {
      c.save();
      c.rotate(delta(f.HDG - f.h) * D);
      c.strokeStyle = cyan;
      c.beginPath();
      c.moveTo(0, -radius);
      c.lineTo(-6, -radius - 11);
      c.lineTo(6, -radius - 11);
      c.closePath();
      c.stroke();
      c.restore();
    }
    line(0, -radius - 12, 0, -radius + 2, yellow, 3);
    r(-1.5, -12, 3, 26, yellow);
    r(-14, -3, 28, 3, yellow);
    r(-6, 10, 12, 2, yellow);
  }
  c.restore();
  // Speeds and wind, then the active waypoint.
  c.textAlign = "left";
  t("GS", 6, 14, 11, white);
  t(Math.round(f.gs * 1.944), 26, 14, 14, green);
  t("TAS", 62, 14, 11, white);
  t(Math.round((a.tas ?? 0) * 1.944), 88, 14, 14, green);
  t(wind < 2 ? "---/--" : degrees(from) + "/" + Math.round(wind), 6, 32, 13, green);
  c.textAlign = "right";
  t(f.to + target.id, 354, 14, 14, white);
  t(degrees(f.course) + "°", 354, 30, 13, green);
  t(f.dist.toFixed(1), 334, 46, 13, green);
  t("NM", 354, 47, 10, cyan);
  c.textAlign = "center";
  if (wind >= 2) {
    c.save();
    c.translate(22, 52);
    c.rotate((from + 180 - up) * D);
    line(0, 9, 0, -9, green, 1.5);
    line(-4, -4, 0, -9, green, 1.5);
    line(4, -4, 0, -9, green, 1.5);
    c.restore();
  }
  const minutes = f.gs > 20 ? (f.dist * 1852) / f.gs / 60 : 0;
  if (minutes) t(Math.floor(minutes / 60) + ":" + String(Math.round(minutes % 60)).padStart(2, "0"), 300, 46, 12, green);
  t(mode === "ROSE" ? "ROSE NAV" : mode, 180, 14, 11, cyan);
  t("GPS PRIMARY", 180, 350, 11, f.aligned ? white : "#ffa53a");
}
