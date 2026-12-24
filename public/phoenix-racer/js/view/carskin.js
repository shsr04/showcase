import { rng } from "../sim/vec.js";
import { canvasOf, fbm, fill, hazard, noise, ramp, rgb, streak, textureOf } from "./pixels.js";

const SIZE = 512;
const S = SIZE / 256;
/** Areas of the skin: seen from above, from both sides, and from the ends. */
const AREA = { top: [0, 112], left: [112, 56], right: [168, 56], ends: [224, 32] };
const ZU = (z) => ((z + 2.9) / 5.9) * 256;

const uv = (x, y) => [x / 256, 1 - y / 256];

/** Projects a point of the body onto the painted skin. */
export function skinMap([x, y, z], n, mid) {
  const height = (from, size) => from + 1 + (size - 2) * (1 - Math.min(1, Math.max(0, (y + 0.45) / 2)));
  if (n[2] > 0.8) return uv((mid[2] > 0 ? 0 : 128) + 64 + x * 48, height(...AREA.ends));
  if (n[0] > n[1] * 0.9) return uv(ZU(z), height(...(mid[0] > 0 ? AREA.left : AREA.right)));
  return uv(ZU(z), 56 + x * 43);
}

/** Machinery has no fixed front, so its texture just repeats. */
export function mechMap([x, y, z], n) {
  if (n[0] > n[1] && n[0] > n[2]) return [z * 0.62, y * 0.62];
  if (n[1] > n[2]) return [x * 0.62, z * 0.62];
  return [x * 0.62, y * 0.62];
}

let wear = null;
/** Dirt and bare metal, painted once and laid over every skin. */
function wearLayers() {
  if (wear) return wear;
  const [big, chips, fine] = [fbm(201, 5, 4), fbm(202, 26, 3), noise(203, 128)];
  const steel = ramp([0x3a3c42, 0x9a9ea6]);
  wear = {
    metal: canvasOf(SIZE, SIZE, (g, w, h) => fill(g, w, h, (u, v) => {
      const bare = Math.min(1, Math.max(0, chips(u, v) * 0.7 + big(v, u) * 0.5 - 0.71) * 22);
      return [...steel(fine(v, u)), bare * 255];
    })),
    dirt: canvasOf(SIZE, SIZE, (g, w, h) => fill(g, w, h, (u, v) => {
      const low = v < 0.4375 ? 0 : ((v * 256 - 112) % 56) / 56;
      const shade = 255 * (0.62 + big(u, v) * 0.55 + (fine(u, v) - 0.5) * 0.14 - low * 0.32);
      return [shade, shade, shade];
    })),
  };
  return wear;
}

const css = (c, k = 1) => `rgb(${c.map((v) => Math.round(Math.min(255, v * k))).join(",")})`;

/** Paint schemes, drawn in 256 units. `side` draws on both flanks. */
const SCHEMES = {
  marl(g, { main, dark, side }) {
    g.fillStyle = css(dark);
    g.fillRect(0, 0, 256, 34);
    g.beginPath();
    g.moveTo(150, 34);
    g.lineTo(256, 34);
    g.lineTo(256, 112);
    g.lineTo(196, 112);
    g.fill();
    g.fillStyle = "#e6ded0";
    for (const x of [176, 186]) {
      g.beginPath();
      g.moveTo(x - 38, 34);
      g.lineTo(x - 32, 34);
      g.lineTo(x + 8, 112);
      g.lineTo(x + 2, 112);
      g.fill();
    }
    hazard(g, 0, 92, 60, 20, css(main, 1.2), "#111114", 7);
    side((x, y) => {
      g.fillStyle = css(dark);
      g.fillRect(x, y + 40, 256, 16);
      g.fillStyle = "#e6ded0";
      g.fillRect(x + 70, y + 36, 120, 2);
    });
  },
  osprey(g, { main, dark, side }) {
    g.fillStyle = css(dark);
    for (let x = 0; x < 256; x += 32) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 18, 0);
      g.lineTo(x + 30, 56);
      g.lineTo(x + 18, 112);
      g.lineTo(x, 112);
      g.lineTo(x + 12, 56);
      g.fill();
    }
    g.fillStyle = "#d9d2bc";
    g.fillRect(0, 52, 256, 8);
    g.fillStyle = css(main, 1.5);
    g.fillRect(196, 0, 8, 112);
    side((x, y) => {
      g.fillStyle = "#d9d2bc";
      g.fillRect(x, y, 66, 30);
      g.fillStyle = css(dark);
      for (let k = 0; k < 5; k++) g.fillRect(x + 6 + k * 12, y, 5, 30);
      g.fillRect(x + 110, y + 32, 146, 5);
    });
  },
  tinder(g, { main, dark, side }) {
    const random = rng(5);
    g.fillStyle = css(dark);
    for (let i = 0; i < 17; i++) {
      const x = 6 + i * 15;
      g.beginPath();
      g.moveTo(x, 0);
      g.quadraticCurveTo(x + 10 + random() * 12, 28, x + 4, 50);
      g.lineTo(x + 9, 54);
      g.quadraticCurveTo(x + 22, 28, x + 9, 0);
      g.moveTo(x, 112);
      g.quadraticCurveTo(x + 10 + random() * 12, 84, x + 4, 62);
      g.lineTo(x + 9, 58);
      g.quadraticCurveTo(x + 22, 84, x + 9, 112);
      g.fill();
    }
    g.fillStyle = css(main, 0.55);
    g.fillRect(0, 50, 256, 12);
    side((x, y) => {
      g.fillStyle = css(dark);
      for (let i = 0; i < 14; i++) {
        g.beginPath();
        g.moveTo(x + i * 19, y);
        g.lineTo(x + i * 19 + 8, y);
        g.lineTo(x + i * 19 + 2, y + 44);
        g.fill();
      }
    });
  },
  bastion(g, { main, dark, side }) {
    const patch = fbm(207, 6, 3);
    for (let y = 0; y < 224; y += 4) {
      for (let x = 0; x < 256; x += 4) {
        const v = patch(x / 256, y / 256);
        if (v > 0.44 && v < 0.6) continue;
        g.fillStyle = v < 0.44 ? css(dark, 1.3) : css(main, 0.6);
        g.fillRect(x, y, 4, 4);
      }
    }
    hazard(g, 232, 0, 24, 112, "#d49a1c", "#141210", 9);
    side((x, y) => {
      hazard(g, x + 28, y + 26, 74, 6, "#d49a1c", "#141210", 6);
      hazard(g, x + 164, y + 28, 52, 6, "#d49a1c", "#141210", 6);
    });
  },
  vanta(g, { main, dark, side }) {
    // Note: triangles in three close tones look like folded sheets.
    const random = rng(8);
    g.fillStyle = css(dark, 0.8);
    g.fillRect(0, 0, 256, 224);
    for (let i = 0; i < 46; i++) {
      const [x, y, r] = [random() * 256, random() * 224, 14 + random() * 30];
      g.fillStyle = css(dark, 0.55 + random() * 1.3);
      g.beginPath();
      for (let k = 0; k < 3; k++) g.lineTo(x + (random() - 0.5) * r * 2.4, y + (random() - 0.5) * r * 1.6);
      g.fill();
    }
    g.fillStyle = css(main, 1.35);
    for (const y of [40, 70]) g.fillRect(0, y, 256, 2);
    g.beginPath();
    g.moveTo(256, 56);
    g.lineTo(150, 50);
    g.lineTo(150, 62);
    g.fill();
    side((x, y) => {
      g.fillStyle = css(main, 1.35);
      g.fillRect(x + 20, y + 34, 200, 1.5);
      g.beginPath();
      g.moveTo(x + 14, y + 20);
      g.lineTo(x + 60, y + 30);
      g.lineTo(x + 14, y + 30);
      g.fill();
    });
  },
  lockjaw(g, { main, dark, side }) {
    // Note: flames lick back from the mouth, pale belly below like on a shark.
    const flame = (y, dir, color, reach) => {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(256, y);
      for (let i = 0; i < 6; i++) {
        const tip = 256 - reach * (0.55 + 0.45 * Math.sin(i * 2.3 + 1) ** 2);
        g.quadraticCurveTo(230, y + dir * (i * 9 + 3), tip, y + dir * (i * 9 + 5));
        g.quadraticCurveTo(215, y + dir * (i * 9 + 8), 228, y + dir * (i * 9 + 9));
      }
      g.lineTo(256, y + dir * 54);
      g.fill();
    };
    for (const [color, reach] of [["#f0a020", 176], ["#f6dc70", 128], [css(dark), 84]]) {
      flame(0, 1, color, reach);
      flame(112, -1, color, reach);
    }
    g.fillStyle = css(dark);
    g.fillRect(0, 48, 256, 16);
    side((x, y) => {
      g.fillStyle = "#d8d0c0";
      g.beginPath();
      g.moveTo(x, y + 44);
      g.quadraticCurveTo(x + 160, y + 40, x + 256, y + 32);
      g.lineTo(x + 256, y + 56);
      g.lineTo(x, y + 56);
      g.fill();
      for (const [color, reach] of [["#f0a020", 90], ["#f6dc70", 56]]) {
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(x + 226, y + 8);
        for (let i = 0; i < 3; i++) {
          g.quadraticCurveTo(x + 190, y + 12 + i * 8, x + 216 - reach * (1 - i * 0.22), y + 14 + i * 8);
          g.quadraticCurveTo(x + 180, y + 18 + i * 8, x + 196, y + 19 + i * 8);
        }
        g.lineTo(x + 226, y + 34);
        g.fill();
      }
    });
  },
  gyre(g, { main, dark, side }) {
    g.fillStyle = "#d4d8d8";
    g.fillRect(0, 0, 256, 224);
    for (let x = 0; x < 256; x += 64) {
      g.fillStyle = css(main, 1.1);
      g.fillRect(x, 0, 26, 224);
      g.fillStyle = css(dark);
      g.fillRect(x + 30, 0, 5, 224);
    }
    g.fillStyle = css(dark);
    g.fillRect(0, 50, 256, 12);
    side((x, y) => {
      hazard(g, x + 40, y + 42, 150, 6, css(main, 1.2), "#101416", 7);
      g.strokeStyle = css(dark);
      g.lineWidth = 3;
      for (const k of [30, 150, 210]) {
        g.beginPath();
        g.arc(x + k, y + 22, 9, 0, 7);
        g.stroke();
      }
    });
  },
  requiem(g, { main, dark, side }) {
    const gold = css(main, 1.05);
    g.fillStyle = css(dark, 0.7);
    g.fillRect(0, 0, 256, 224);
    g.strokeStyle = gold;
    g.lineWidth = 1.2;
    for (const y of [8, 11, 101, 104]) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(256, y);
      g.stroke();
    }
    // Note: rows of pointed arches, as on an old church.
    const arches = (x, y, w, h, n) => {
      for (let i = 0; i < n; i++) {
        const a = x + i * w;
        g.beginPath();
        g.moveTo(a + 2, y + h);
        g.lineTo(a + 2, y + h * 0.45);
        g.quadraticCurveTo(a + 2, y + h * 0.15, a + w / 2, y);
        g.quadraticCurveTo(a + w - 2, y + h * 0.15, a + w - 2, y + h * 0.45);
        g.lineTo(a + w - 2, y + h);
        g.stroke();
      }
    };
    arches(4, 30, 20, 52, 12);
    side((x, y) => {
      arches(x + 8, y + 24, 17, 26, 14);
      g.fillStyle = gold;
      g.fillRect(x, y + 20, 256, 1.4);
      g.fillRect(x, y + 51, 256, 1.4);
    });
  },
};

const TAGS = { marl: "M-7", osprey: "009", tinder: "XII", bastion: "404", vanta: "V-0", lockjaw: "BITE", gyre: "8 G", requiem: "RIP" };

const cache = new Map();
/** Keeps finished paint, so a new race starts without painting again. */
const once = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};
export const skinFor = (id, hex, seed) => once(`${id} ${hex} ${seed}`, () => paintSkin(id, hex, seed));
export const tyre = () => once("tyre", paintTyre);
export const rimFor = (id, hex) => once(`rim ${id} ${hex}`, () => paintRim(id, hex));

/** Paints one weathered body skin in the driver's color. */
function paintSkin(id, hex, seed) {
  const main = rgb(hex).map((v) => v * 0.86);
  const dark = main.map((v, i) => v * 0.16 + [16, 17, 22][i]);
  const canvas = canvasOf(SIZE, SIZE, (g) => {
    g.scale(S, S);
    g.fillStyle = css(main);
    g.fillRect(0, 0, 256, 256);
    const side = (draw) => {
      draw(0, AREA.left[0]);
      draw(0, AREA.right[0]);
    };
    SCHEMES[id](g, { main, dark, side });

    const random = rng(300 + seed);
    const seam = (x, y, a, b) => {
      g.fillStyle = "rgba(0,0,0,0.72)";
      g.fillRect(x, y, a, b);
      g.fillStyle = "rgba(255,255,255,0.22)";
      g.fillRect(x + (a < b ? 1 : 0), y + (a < b ? 0 : 1), a < b ? 0.5 : a, a < b ? b : 0.5);
    };
    for (const x of [30, 58, 92, 128, 166, 206]) seam(x, 0, 1, 224);
    for (const y of [22, 44, 68, 90]) seam(random() * 60, y, 90 + random() * 100, 1);
    side((x, y) => seam(20, y + 30, 210, 1));
    for (let i = 0; i < 16; i++) {
      const [x, y] = [4 + random() * 236, 4 + random() * 206];
      g.fillStyle = "rgba(0,0,0,0.55)";
      g.fillRect(x, y, 11, 6);
      g.fillStyle = "rgba(255,255,255,0.16)";
      for (let k = 1; k < 6; k += 2) g.fillRect(x + 1, y + k, 9, 0.6);
    }
    for (let i = 0; i < 90; i++) {
      g.fillStyle = "rgba(0,0,0,0.6)";
      const [x, y] = [Math.round(random() * 63) * 4, Math.round(random() * 55) * 4];
      g.fillRect(x, y, 1.2, 1.2);
    }
    // Note: each flank has its own lettering, because one side is seen mirrored.
    const letter = (x, y, turn, size, mirror, text = TAGS[id]) => {
      g.save();
      g.translate(x, y);
      g.rotate(turn);
      if (mirror) g.scale(-1, 1);
      g.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineWidth = 2;
      g.strokeStyle = "rgba(0,0,0,0.8)";
      g.strokeText(text, 0, 0);
      g.fillStyle = "#ece6d8";
      g.fillText(text, 0, 0);
      g.restore();
    };
    letter(178, 56, -Math.PI / 2, 26, true);
    letter(62, AREA.left[0] + 36, 0, 15, false);
    letter(62, AREA.right[0] + 36, 0, 15, true);
    g.fillStyle = css(dark, 1.4);
    g.fillRect(128, 224, 128, 32);
    for (let i = 0; i < 26; i++) streak(g, random() * 256, 112 + random() * 100, 14 + random() * 26, 0.6 + random() * 2.4, i % 3 ? "10,8,8" : "120,60,28", 0.5);

    const { metal, dirt } = wearLayers();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(metal, 0, 0);
    g.globalCompositeOperation = "multiply";
    g.drawImage(dirt, 0, 0);
  });
  return textureOf(canvas, { repeat: false });
}

/** Tread and rim. The rim carries a light ring in the driver's color. */
function paintTyre() {
  return textureOf(canvasOf(64, 32, (g, w, h) => {
    const n = fbm(211, 8, 3);
    fill(g, w, h, (u, v) => ramp([0x0a0a0c, 0x2c2b2e])(n(u, v)));
    for (let x = 0; x < w; x += 8) {
      g.fillStyle = "#050506";
      g.fillRect(x, 0, 3, 13);
      g.fillRect(x + 4, 19, 3, 13);
      g.fillStyle = "#4a4a50";
      g.fillRect(x + 3, 0, 1, 13);
      g.fillRect(x + 7, 19, 1, 13);
    }
    g.fillStyle = "#08080a";
    g.fillRect(0, 14, w, 4);
  }));
}

function paintRim(id, hex) {
  const blades = { marl: 5, osprey: 9, tinder: 3, bastion: 6, vanta: 7, lockjaw: 5, gyre: 8, requiem: 12 }[id];
  return textureOf(canvasOf(128, 128, (g, w) => {
    const disc = (r, c) => {
      g.fillStyle = c;
      g.beginPath();
      g.arc(w / 2, w / 2, r, 0, 7);
      g.fill();
    };
    disc(64, "#141417");
    disc(58, "#1d1d21");
    disc(46, "#8a8f98");
    disc(43, "#0b0b0e");
    g.translate(w / 2, w / 2);
    for (let i = 0; i < blades; i++) {
      g.rotate((Math.PI * 2) / blades);
      const metal = g.createLinearGradient(-9, 0, 9, 0);
      metal.addColorStop(0, "#2c2f36");
      metal.addColorStop(0.5, "#a4a9b2");
      metal.addColorStop(1, "#33363e");
      g.fillStyle = metal;
      g.beginPath();
      g.moveTo(-5, -8);
      g.lineTo(-10 + (blades === 9 ? 5 : 0), -42);
      g.lineTo(blades === 9 ? 4 : 12, -42);
      g.lineTo(5, -8);
      g.fill();
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.strokeStyle = css(rgb(hex), 1.25);
    g.lineWidth = 4;
    g.beginPath();
    g.arc(w / 2, w / 2, 50, 0, 7);
    g.stroke();
    disc(11, "#5c616a");
    disc(7, "#17181c");
    const random = rng(215);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = "rgba(20,12,8,0.35)";
      g.fillRect(random() * w, random() * w, 2 + random() * 9, 2 + random() * 5);
    }
  }), { repeat: false });
}
