import { canvasOf, fbm, fill, ramp, rgb } from "../view/pixels.js";
import { LARGE, SMALL } from "./font.js";

/** Metal tones from top to bottom: upper half, then lower half. */
const TONES = {
  steel: [[0xffffff, 0xb4c6d2, 0x4c5c6a], [0xf0e6d6, 0xa08a74, 0x5c4a3e]],
  heat: [[0xfff6cc, 0xffb43a, 0xb0380c], [0xffdc88, 0xf0701a, 0x8c1c06]],
  red: [[0xffd8cc, 0xff5a40, 0x9c140c], [0xff9a80, 0xe02a18, 0x6c0806]],
  ice: [[0xffffff, 0x9be4f4, 0x2a7088], [0xd4f6fc, 0x58b4cc, 0x1c4a5c]],
  ink: [[0x3a1206, 0x240a04, 0x180602], [0x2a0c04, 0x1c0803, 0x100402]],
};
/** Every font of the game. `cell` is the size of one grid step in pixels. */
const FONTS = {
  text: { flat: 0xd8e4ee }, dim: { flat: 0x8ea6b8 }, hot: { flat: 0xffa24a }, dark: { flat: 0x1c0a04, bare: true },
  label: { cell: 2, stroke: 2, tone: "steel" }, labelHot: { cell: 2, stroke: 2, tone: "heat" }, labelInk: { cell: 2, stroke: 2, tone: "ink", bare: true },
  head: { cell: 3, stroke: 3, tone: "steel" }, headHot: { cell: 3, stroke: 3, tone: "heat" }, headRed: { cell: 4, stroke: 4, tone: "red", slant: 0.15 },
  digits: { cell: 5, stroke: 5, tone: "steel", slant: 0.12 }, digitsSmall: { cell: 4, stroke: 4, tone: "steel", slant: 0.12 },
  place: { cell: 7, stroke: 7, tone: "heat", slant: 0.12 }, placeSmall: { cell: 4, stroke: 4, tone: "heat", slant: 0.12 },
  titleSmall: { cell: 4, stroke: 4, tone: "heat", slant: 0.22 }, title: { cell: 5, stroke: 5, tone: "heat", slant: 0.22 }, count: { cell: 15, stroke: 14, tone: "heat", slant: 0.12 },
};
const PAD = 2;
const isDigit = (c) => c >= "0" && c <= "9";
const same = { "–": "-", "’": "'", "◀": "←", "▶": "→" };

/** Turns a rough mask into a hard-edged sprite with bevel, outline and shadow. */
function forge(g, w, h, solid, tone, bare) {
  const image = g.createImageData(w, h);
  const [upper, lower] = tone;
  const top = PAD;
  const tall = h - PAD * 2;
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && solid(x, y);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (at(x, y)) {
        const t = (y - top) / tall;
        let c = t < 0.5 ? upper(t * 2) : lower(t * 2 - 1);
        if (!bare && (!at(x, y - 1) || !at(x - 1, y))) c = c.map((v) => v + (255 - v) * 0.55);
        else if (!bare && (!at(x, y + 1) || !at(x + 1, y))) c = c.map((v) => v * 0.5);
        image.data.set([...c, 255], i);
      } else if (!bare && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1) || at(x - 1, y - 1) || at(x - 2, y - 2))) {
        image.data.set([6, 5, 9, 235], i);
      }
    }
  }
  g.putImageData(image, 0, 0);
}

function buildFont({ flat, bare, cell, stroke, tone, slant = 0 }) {
  const glyphs = new Map();
  const tones = flat === undefined ? TONES[tone].map(ramp) : [() => rgb(flat), () => rgb(flat).map((v) => v * 0.86)];
  const tall = flat === undefined ? cell * 6 + stroke : 8;
  const h = tall + PAD * 2;
  const items = Object.entries(flat === undefined ? LARGE : SMALL);
  for (const [char, shape] of items) {
    if (flat !== undefined) {
      const w = shape.length + PAD * 2;
      glyphs.set(char, { w: shape.length, canvas: canvasOf(w, h, (g) => forge(g, w, h, (x, y) => y >= PAD && y < PAD + 8 && ((shape[x - PAD] ?? 0) >> (y - PAD)) & 1, [tones[0], tones[1]], bare)) });
      continue;
    }
    const paths = shape.split("|").map((p) => p.split(" ").map((q) => [Number(q[0]), Number(q[1])]));
    const units = isDigit(char) ? 4 : Math.max(...paths.flat().map((p) => p[0]));
    const lean = Math.ceil(tall * slant);
    const [wide, w] = [units * cell + stroke, units * cell + stroke + lean + PAD * 2];
    const mask = canvasOf(w, h, (g) => {
      g.setTransform(1, 0, -slant, 1, PAD + lean, PAD);
      g.lineWidth = stroke;
      g.lineCap = "square";
      g.lineJoin = "miter";
      g.miterLimit = 1.5;
      for (const path of paths) {
        g.beginPath();
        path.forEach(([x, y]) => g.lineTo(x * cell + stroke / 2, y * cell + stroke / 2));
        g.stroke();
      }
    });
    const alpha = mask.getContext("2d").getImageData(0, 0, w, h).data;
    glyphs.set(char, { w: wide, canvas: canvasOf(w, h, (g) => forge(g, w, h, (x, y) => alpha[(y * w + x) * 4 + 3] > 120, tones, bare)) });
  }
  const gap = flat === undefined ? Math.max(2, Math.round(stroke * 0.6)) : 1;
  return { glyphs, height: h, gap, space: flat === undefined ? cell * 3 : 3, upper: flat === undefined };
}

const built = new Map();
export function font(name) {
  if (!built.has(name)) built.set(name, buildFont(FONTS[name]));
  return built.get(name);
}

function each(name, text, use) {
  const f = font(name);
  let x = 0;
  for (const raw of f.upper ? text.toUpperCase() : text) {
    const glyph = f.glyphs.get(same[raw] ?? raw);
    if (glyph) use?.(glyph.canvas, x);
    x += (glyph ? glyph.w : f.space) + f.gap;
  }
  return Math.max(0, x - f.gap);
}

/** Width of a text in sprite pixels, without outline. */
export const measure = (name, text) => each(name, text);

/** Draws text from glyph sprites. x is the left, middle or right end. */
export function write(g, name, text, x, y, align = "left") {
  const w = measure(name, text);
  const from = Math.round(x - (align === "right" ? w : align === "center" ? w / 2 : 0));
  each(name, text, (sprite, dx) => g.drawImage(sprite, from + dx - PAD, Math.round(y) - PAD));
  return w;
}

/** Beveled plate with cut corners and rivets, made to be stretched from its corners. */
function plate({ face, edge, rivet = true, alpha = 255, size = 24 }) {
  return canvasOf(size, size, (g, w, h) => {
    const [f, e] = [rgb(face), rgb(edge)];
    const cut = 4;
    fill(g, w, h, (u, v) => {
      const [x, y] = [Math.floor(u * w), Math.floor(v * h)];
      const [l, t, r, b] = [x, y, w - 1 - x, h - 1 - y];
      if (l + t < cut || r + b < cut) return [0, 0, 0, 0];
      const rim = Math.min(l, t, r, b, l + t - cut, r + b - cut);
      if (rim === 0) return [6, 6, 9, 255];
      if (rim === 1) return [...e.map((c) => (t < b && l < w - 3 ? c : c * 0.45)), 255];
      if (rim === 2) return [...f.map((c) => c * 0.5), 255];
      return [...f.map((c) => c * (1.12 - v * 0.24)), alpha];
    });
    if (!rivet) return;
    for (const [x, y] of [[w - 6, 4], [4, h - 6]]) {
      g.fillStyle = "#060609";
      g.fillRect(x, y, 2, 2);
      g.fillStyle = `rgb(${e})`;
      g.fillRect(x, y, 1, 1);
    }
  });
}

const key = () => plate({ face: 0x39424e, edge: 0xa8b8c6, rivet: false, size: 14 });

function steel() {
  return canvasOf(64, 64, (g, w, h) => {
    const [n, fine] = [fbm(401, 4, 4), fbm(402, 24, 2, 6)];
    const tone = ramp([0x0c0d12, 0x171a21, 0x242832]);
    fill(g, w, h, (u, v) => tone(n(u, v) * 0.7 + (fine(u, v) - 0.4) * 0.5));
    g.fillStyle = "rgba(0,0,0,0.5)";
    g.fillRect(0, 63, 64, 1);
    g.fillRect(63, 0, 1, 64);
    g.fillStyle = "rgba(255,255,255,0.07)";
    g.fillRect(0, 0, 64, 1);
    g.fillRect(0, 0, 1, 64);
  });
}

const box = (on) => canvasOf(14, 14, (g) => {
  g.drawImage(plate({ face: 0x10131a, edge: 0x8ea0ae, rivet: false, size: 14 }), 0, 0);
  if (!on) return;
  g.fillStyle = "#ff7a22";
  g.fillRect(4, 4, 6, 6);
  g.fillStyle = "#ffd890";
  g.fillRect(4, 4, 6, 2);
});

const cursor = () => canvasOf(26, 26, (g) => {
  for (const [color, points] of [["#07060a", [[0, 0], [22, 12], [12, 14], [8, 24]]], ["#ff7a22", [[2, 3], [17, 11], [10, 12], [8, 19]]], ["#ffe0a0", [[2, 3], [17, 11], [9, 10]]]]) {
    g.fillStyle = color;
    g.beginPath();
    points.forEach((p) => g.lineTo(...p));
    g.fill();
  }
});

/** One slanted cell of a gauge. */
const gaugeCell = (hex) => canvasOf(8, 9, (g, w, h) => {
  for (let y = 0; y < h; y++) {
    const c = rgb(hex).map((v) => Math.min(255, v * (y < 2 ? 1.5 : y > 6 ? 0.55 : 1)));
    g.fillStyle = `rgb(${c.map(Math.round)})`;
    g.fillRect(Math.floor((h - 1 - y) / 3), y, 5, 1);
  }
});

const dot = (hex, r) => canvasOf(r * 2 + 1, r * 2 + 1, (g) => {
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = Math.abs(x) + Math.abs(y);
      if (d > r) continue;
      g.fillStyle = d === r ? "#07060a" : `rgb(${rgb(hex)})`;
      g.fillRect(x + r, y + r, 1, 1);
    }
  }
});

let sheet = null;
export function sprites() {
  sheet ??= {
    frame: plate({ face: 0x151a22, edge: 0x7c8e9c, alpha: 205 }),
    button: plate({ face: 0x2b333e, edge: 0x9aacba }),
    buttonOn: plate({ face: 0x46525f, edge: 0xe0ecf4 }),
    main: plate({ face: 0xf0701a, edge: 0xffdc88 }),
    mainOn: plate({ face: 0xffa040, edge: 0xfff2cc }),
    card: plate({ face: 0x161b23, edge: 0x4a5866 }),
    cardOn: plate({ face: 0x4a1e0c, edge: 0xff9a3a }),
    key: key(),
    steel: steel(),
    slot: plate({ face: 0x07080c, edge: 0x4a5866, rivet: false, size: 14 }),
    knob: plate({ face: 0xf0701a, edge: 0xffdc88, rivet: false, size: 14 }),
    boxOff: box(false),
    boxOn: box(true),
    cursor: cursor(),
    cells: { off: gaugeCell(0x1c222b), heat: gaugeCell(0xff7a1c), burn: gaugeCell(0x86dcff), hull: gaugeCell(0xa9bccb), bad: gaugeCell(0xff3020), heal: gaugeCell(0x3cf07c) },
    dots: { you: dot(0xff8a2a, 4), rival: dot(0xc8d6e2, 3) },
  };
  return sheet;
}

/** Stretches a plate sprite to a size, keeping its corners. */
export function drawPlate(g, sprite, x, y, w, h) {
  const s = 8;
  const m = sprite.width - s * 2;
  for (const [sx, sw, dx, dw] of [[0, s, x, s], [s, m, x + s, w - s * 2], [s + m, s, x + w - s, s]]) {
    for (const [sy, sh, dy, dh] of [[0, s, y, s], [s, m, y + s, h - s * 2], [s + m, s, y + h - s, s]]) g.drawImage(sprite, sx, sy, sw, sh, dx, dy, dw, dh);
  }
}
