/** Pixel textures, all drawn in code from one small set of colours. */
import { COLLIDERS } from "./table.js";
import { FIRE, drawBlock, drawText, textWidth } from "./font.js";

const hex = (list) => list.split(" ").map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));

/** Colour ramps from dark to light. */
const RAMPS = {
  steel: hex("0c1018 1a2130 2b364a 42526a 607489 8ea2ae c8d6d8"),
  teal: hex("061a1e 0c3036 164e54 26706e 3f9a8c 76cdac c8f4d0"),
  rust: hex("180a0a 341410 5a2616 863e1e b0602a dc903e fac878"),
  rock: hex("100c1c 221a34 382c50 53456c 74638c 9c8cac ccc2d2"),
  brass: hex("201305 472d0b 755015 a87722 d6a336 f6d062 fff3b0"),
  red: hex("1e0508 480a12 7e1016 b8241c e84c2a ff8c4c ffd09a"),
  bone: hex("26242c 4a4852 74727c a2a0a4 ccc9c4 eae8de fffef6"),
  slime: hex("06180a 0e3414 1a581c 348824 5cba2c 9ee84a e8ffa0"),
  violet: hex("140824 2c1050 4c1c80 782ea4 ac4cc8 dc80e4 f8c8f8"),
  lava: hex("1c0610 3a0a16 78121a c02c18 f46a1c ffb43a fff4a0"),
  plasma: hex("060824 0c1450 182c90 2060d0 2ca8f0 7cecff f0ffff"),
};
const PALETTE = Object.values(RAMPS).flat();
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const bayer = (x, y) => BAYER[(x & 3) + (y & 3) * 4];
const hash = (x, y, seed) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 974711);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const wrapTo = (v, n) => ((v % n) + n) % n;

/** Smooth noise that repeats every `period` cells. */
function noise(x, y, cell, period, seed) {
  const [gx, gy] = [Math.floor(x / cell), Math.floor(y / cell)];
  const [fx, fy] = [x / cell - gx, y / cell - gy];
  const at = (i, k) => hash(wrapTo(gx + i, period), wrapTo(gy + k, period), seed);
  const [sx, sy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * sx;
  return top + (at(0, 1) + (at(1, 1) - at(0, 1)) * sx - top) * sy;
}
const grain = (x, y, size, seed) =>
  noise(x, y, 8, size / 8, seed) * 0.5 + noise(x, y, 4, size / 4, seed + 1) * 0.3 + hash(x % size, y % size, seed + 2) * 0.2;

/** Picks one shade, mixing neighbours with an ordered pattern. */
const shade = (ramp, v, x, y) => {
  const at = Math.max(0, Math.min(ramp.length - 1.001, v * (ramp.length - 1)));
  return ramp[Math.floor(at) + (at % 1 > bayer(x, y) ? 1 : 0)];
};

function pixels(width, height, pick) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  const c = canvas.getContext("2d", { willReadFrequently: true });
  const image = c.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = pick(x, y);
      image.data.set([r, g, b, a], (y * width + x) * 4);
    }
  }
  c.putImageData(image, 0, 0);
  return canvas;
}

/** Riveted plates with seams, scratches and rust. */
function plate(ramp, { size = 64, panel = 32, seed = 1, rust = 0.5, base = 0.42 } = {}) {
  return (x, y) => {
    const [px, py] = [x % panel, y % panel];
    let v = base + hash(Math.floor((x % size) / panel), Math.floor((y % size) / panel), seed) * 0.14 + (grain(x, y, size, seed) - 0.5) * 0.42;
    if (hash(0, (y * 3 + (x >> 3)) % size, seed + 9) > 0.93) v += 0.1;
    if (px === 0 || py === 0) v = 0.05;
    else if (px === 1 || py === 1) v += 0.2;
    else if (px === panel - 1 || py === panel - 1) v -= 0.17;
    const [rx, ry] = [Math.min(px, panel - px), Math.min(py, panel - py)];
    if (rx >= 4 && rx <= 5 && ry >= 4 && ry <= 5) v = rx === 4 ? 0.9 : 0.5;
    if (grain(x + 17, y >> 1, size, seed + 5) + (Math.min(rx, ry) < 4 ? 0.1 : 0) > 1 - rust * 0.42) return shade(RAMPS.rust, v, x, y);
    return shade(ramp, v, x, y);
  };
}

/** Cracked ground. With `glow` the cracks burn. */
function cracked(ramp, { size = 64, cell = 16, seed = 3, glow = null } = {}) {
  return (x, y) => {
    let [near, next] = [99, 99];
    const [gx, gy] = [Math.floor(x / cell), Math.floor(y / cell)];
    for (let i = -1; i <= 1; i++) {
      for (let k = -1; k <= 1; k++) {
        const [wx, wy] = [wrapTo(gx + i, size / cell), wrapTo(gy + k, size / cell)];
        const d = Math.hypot((gx + i + hash(wx, wy, seed)) * cell - x, (gy + k + hash(wx, wy, seed + 1)) * cell - y);
        if (d < near) [near, next] = [d, near];
        else if (d < next) next = d;
      }
    }
    const gap = next - near;
    if (glow && gap < 2.6) return shade(glow, 0.95 - gap * 0.2, x, y);
    return shade(ramp, 0.42 + (gap < 1.4 ? -0.3 : gap < 3 ? 0.1 : 0) - near * 0.012 + (grain(x, y, size, seed) - 0.5) * 0.6, x, y);
  };
}

const hazard = (x, y) => {
  const v = 0.66 + (grain(x, y, 32, 5) - 0.5) * 0.6;
  if (grain(x + 9, y + 5, 32, 8) > 0.72) return shade(RAMPS.steel, v - 0.2, x, y);
  return (x + y) % 16 < 8 ? shade(RAMPS.brass, v + 0.1, x, y) : shade(RAMPS.steel, v - 0.55, x, y);
};

/** Long bars for walls: a lit edge, a worn middle and a dark edge. */
const bar = (ramp) => (x, y) => {
  let v = [0.95, 0.7, 0.52, 0.2][y % 4] + (hash(x >> 1, y, 6) - 0.5) * 0.24;
  if (x % 16 === 0) v = 0.1;
  if (x % 16 === 8 && y % 4 === 1) v = 1;
  return shade(ramp, v, x, y);
};
const grate = (x, y) => {
  const [px, py] = [x % 8, y % 8];
  return px > 1 && py > 1 ? [0, 0, 0, 0] : shade(RAMPS.plasma, px === 0 || py === 0 ? 0.85 : 0.5, x, y);
};
const plasma = (ramp, seed) => (x, y) => {
  const t = Math.PI / 32;
  const wave = Math.sin(x * t * 2 + Math.sin(y * t * 2) * 2) + Math.sin(y * t * 3 + Math.sin(x * t + seed) * 2.6);
  return shade(ramp, 0.42 + wave * 0.2 + (grain(x, y, 64, seed) - 0.5) * 0.35, x, y);
};
const tech = (x, y) => {
  const [px, py] = [x % 16, y % 16];
  const kind = hash(x >> 4, (y >> 4) % 4, 77);
  if (px === 0 || py === 0) return shade(RAMPS.steel, 0.08, x, y);
  if (kind > 0.7 && px > 3 && px < 13 && py > 3 && py < 13) return py % 3 ? shade(RAMPS.steel, 0.1, x, y) : shade(hash(x >> 4, y, 3) > 0.5 ? RAMPS.lava : RAMPS.plasma, 0.8, x, y);
  if (kind < 0.25 && px % 4 < 2) return shade(RAMPS.steel, 0.2, x, y);
  return shade(RAMPS.steel, 0.42 + (px === 1 || py === 1 ? 0.22 : 0) + (grain(x, y, 64, 33) - 0.5) * 0.4, x, y);
};
const planet = (x, y) => {
  const land = noise(x, y, 32, 8, 71) * 0.55 + noise(x, y, 16, 16, 72) * 0.28 + noise(x, y, 6, 64, 73) * 0.17;
  if (land > 0.56) return shade(RAMPS.lava, (land - 0.5) * 3.4, x, y);
  return shade(RAMPS.violet, 0.12 + land * 0.75 + (hash(x, y, 4) - 0.5) * 0.1, x, y);
};

/** Fake reflections for the ball: sky above, table below, one hot spot. */
const chrome = (x, y) => {
  const [nx, ny] = [(x - 31.5) / 32, (y - 31.5) / 32];
  if (Math.hypot(nx + 0.34, ny + 0.42) < 0.24) return [255, 255, 255];
  const horizon = ny + nx * nx * 0.45 - 0.12;
  if (horizon < 0) return shade(RAMPS.bone, 1 + horizon * 0.5, x, y);
  if (horizon < 0.12) return shade(RAMPS.steel, 0.05, x, y);
  return shade(RAMPS.plasma, 0.35 + horizon * 0.8, x, y);
};

const tile = (size, pick) => () => pixels(size, size, pick);
export const TILES = {
  hull: tile(64, plate(RAMPS.steel, { seed: 14, rust: 0.62 })),
  tech: tile(64, tech),
  rock: tile(64, cracked(RAMPS.rock)),
  magma: tile(64, cracked(RAMPS.rock, { glow: RAMPS.lava, seed: 9 })),
  hazard: tile(32, hazard),
  steelBar: tile(32, bar(RAMPS.steel)), brassBar: tile(32, bar(RAMPS.brass)), redBar: tile(32, bar(RAMPS.red)),
  slimeBar: tile(32, bar(RAMPS.slime)), violetBar: tile(32, bar(RAMPS.violet)), boneBar: tile(32, bar(RAMPS.bone)),
  plasmaBar: tile(32, bar(RAMPS.plasma)),
  grate: tile(32, grate),
  plasma: tile(64, plasma(RAMPS.plasma, 2)), lava: tile(64, plasma(RAMPS.lava, 5)),
  planet: () => pixels(256, 128, planet),
  chrome: tile(64, chrome),
};

/** Swirl that turns inside the black hole. */
export const paintVortex = () => pixels(48, 48, (x, y) => {
  const [dx, dy] = [x - 23.5, y - 23.5];
  const r = Math.hypot(dx, dy);
  if (r > 23.5) return [0, 0, 0, 0];
  if (r < 7) return [2, 0, 8];
  const arm = Math.sin(Math.atan2(dy, dx) * 3 + r * 0.55);
  return shade(r > 15 ? RAMPS.lava : RAMPS.violet, 0.5 + arm * 0.32 + (r < 10 ? 0.25 : 0), x, y);
});

/** Forces a picture onto the shared colours. */
function toPalette(c, width, height) {
  const image = c.getImageData(0, 0, width, height);
  const d = image.data;
  const known = new Map();
  for (let i = 0; i < width * height; i++) {
    const push = (bayer(i % width, Math.floor(i / width)) - 0.5) * 20;
    const [r, g, b] = [d[i * 4] + push, d[i * 4 + 1] + push, d[i * 4 + 2] + push];
    const key = `${r >> 2},${g >> 2},${b >> 2}`;
    let best = known.get(key);
    if (!best) {
      let least = Infinity;
      for (const p of PALETTE) {
        const e = (p[0] - r) ** 2 * 0.3 + (p[1] - g) ** 2 * 0.59 + (p[2] - b) ** 2 * 0.25;
        if (e < least) [least, best] = [e, p];
      }
      known.set(key, best);
    }
    [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]] = best;
  }
  c.putImageData(image, 0, 0);
}

/** The playfield at half scale: burning planet crust above, ship deck below, a galaxy in the middle. */
export function paintField() {
  const [W, H] = [250, 505];
  const deck = plate(RAMPS.steel, { size: 128, panel: 32, seed: 31, rust: 0.4, base: 0.27 });
  const crust = cracked(RAMPS.rock, { glow: RAMPS.lava, seed: 9, cell: 16 });
  const canvas = pixels(W, H, (x, y) => {
    const shore = 176 + (noise(x, 0, 16, 32, 41) - 0.5) * 40 + (noise(x, 3, 5, 64, 42) - 0.5) * 14;
    if (x >= 223 && x <= 240 && y > 120) return shade(RAMPS.steel, 0.1 + (y % 8 === 0 ? 0.24 : 0) + hash(x, y, 2) * 0.08, x, y);
    const [dx, dy] = [x - 115, (y - 306) * 1.04];
    const r = Math.hypot(dx, dy);
    if (r < 58) {
      const arm = Math.sin(Math.atan2(dy, dx) * 2 - r * 0.17);
      const v = 0.5 - r / 90 + arm * 0.2 + (hash(x, y, 12) > 0.975 ? 0.7 : 0) + (hash(x, y, 13) - 0.5) * 0.14;
      if (r > 56) return shade(RAMPS.plasma, 0.85, x, y);
      if (r > 54) return shade(RAMPS.steel, 0.05, x, y);
      return shade(r < 14 ? RAMPS.lava : arm > 0.1 ? RAMPS.violet : RAMPS.plasma, r < 14 ? 1 - r / 28 : v, x, y);
    }
    if (y < shore - 3) return crust(x, y);
    if (y < shore) return shade(RAMPS.lava, 0.9 - (shore - y) * 0.15, x, y);
    // Note: glowing circuit lines run through the plates.
    const [cx, cy] = [Math.floor(x / 16), Math.floor(y / 16)];
    if ((x % 16 === 8 && hash(cx, cy >> 1, 91) > 0.68) || (y % 16 === 8 && hash(cx >> 1, cy, 92) > 0.72)) return shade(RAMPS.plasma, 0.5 + hash(x >> 2, y >> 2, 5) * 0.4, x, y);
    return deck(x, y);
  });
  const c = canvas.getContext("2d");
  for (const m of [(x) => x, (x) => 230 - x]) {
    for (const [from, bend, to, color, width] of [[[142, 420], [98, 330], [62, 256], "#ffb43a", 4], [[150, 420], [48, 340], [22, 242], "#dc80e4", 3]]) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.setLineDash([7, 5]);
      c.globalAlpha = 0.75;
      c.beginPath();
      c.moveTo(m(from[0]), from[1]);
      c.quadraticCurveTo(m(bend[0]), bend[1], m(to[0]), to[1]);
      c.stroke();
    }
  }
  c.globalAlpha = 1;
  c.setLineDash([]);
  c.drawImage(pixels(48, 6, hazard), 91, 222);
  const label = (text, x, y, color) => {
    drawText(c, text, x - textWidth(text) / 2 + 1, y + 1, "#060410");
    drawText(c, text, x - textWidth(text) / 2, y, color);
  };
  label("WARP", 62, 257, "#ffd09a");
  label("WARP", 168, 257, "#ffd09a");
  label("BONUS", 115, 373, "#f8c8f8");
  for (let y = 452; y > 165; y -= 18) {
    c.fillStyle = y > 330 ? "#ff8c4c" : "#7cecff";
    for (let k = 0; k < 6; k++) {
      c.fillRect(231 - k, y + k, 2, 2);
      c.fillRect(231 + k, y + k, 2, 2);
    }
  }
  // Note: painted shade where walls meet the floor.
  c.lineCap = "round";
  for (const [grow, alpha] of [[13, 0.16], [7, 0.24], [3, 0.4]]) {
    c.strokeStyle = `rgba(4,2,14,${alpha})`;
    for (const k of COLLIDERS) {
      if (k.kind === "gate" || k.kind === "drop") continue;
      c.lineWidth = (k.r ?? 4) + grow;
      c.beginPath();
      if (k.shape === "seg") {
        c.moveTo(k.x1 / 2, k.y1 / 2);
        c.lineTo(k.x2 / 2, k.y2 / 2);
      } else if (k.shape === "arc") c.arc(k.x / 2, k.y / 2, k.R / 2, k.from, k.to);
      else c.arc(k.x / 2, k.y / 2, 6, 0, Math.PI * 2);
      c.stroke();
    }
  }
  toPalette(c, W, H);
  return canvas;
}

/** Grey lamp art that the renderer tints. */
export function paintLamp(glyph, shape) {
  const S = glyph.length > 2 ? 34 : 18;
  const canvas = pixels(S, S, (x, y) => {
    const [dx, dy] = [x - (S - 1) / 2, y - (S - 1) / 2];
    const depth = shape === "arrow"
      ? Math.max(Math.min(y - Math.abs(dx) * 1.05 + 0.5, 10 - y), Math.min(4 - Math.abs(dx), y - 6, S - 1 - y))
      : S / 2 - Math.hypot(dx, dy);
    if (depth < 0) return [0, 0, 0, 0];
    if (depth < 1.3) return [20, 18, 30];
    const v = 200 + (dx + dy < -S * 0.28 ? 55 : 0) - (dx + dy > S * 0.32 ? 60 : 0) - ((x + y) % 2) * 14;
    return [v, v, v];
  });
  if (glyph) drawText(canvas.getContext("2d"), glyph, S / 2 - textWidth(glyph) / 2 + (glyph.length === 1 ? 0.5 : 0), S / 2 - 3.5, "#100c1a");
  return canvas;
}

/** The plate over the drain, with the name in raised letters. */
export function paintApron() {
  const canvas = pixels(209, 38, plate(RAMPS.violet, { panel: 38, seed: 61, rust: 0.4, base: 0.25 }));
  const c = canvas.getContext("2d");
  c.drawImage(pixels(209, 5, hazard), 0, 0);
  drawBlock(c, "WARP RIOT", 104 - textWidth("WARP RIOT", 3) / 2, 11, FIRE, 3);
  return canvas;
}

export const tileUrl = (name) => `url(${TILES[name]().toDataURL()})`;
