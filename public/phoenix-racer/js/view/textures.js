import * as THREE from "three";
import { rng } from "../sim/vec.js";
import { WORLDS } from "./worlds.js";
import { canvasOf, crack, fbm, fill, hazard, noise, plate, ramp, rgb, streak, textureOf, tiled } from "./pixels.js";

function road(world) {
  return canvasOf(256, 512, (g, wide, tall) => {
    const [w, h] = [128, 256];
    const base = ramp(world.road);
    const [big, small, frost] = [fbm(11, 3, 3, 6), fbm(12, 40, 3, 80), fbm(19, 4, 4, 8)];
    fill(g, wide, tall, (u, v) => {
      const lanes = Math.max(0, 1 - Math.abs(Math.abs(u - 0.5) - 0.21) / 0.085);
      const c = base(0.2 + big(u, v) * 0.42 + (small(u, v) - 0.5) * 0.42 - lanes * 0.2 + (Math.abs(u - 0.5) > 0.44 ? 0.12 : 0));
      const white = world.icy ? Math.max(0, frost(u, v) - 0.52 + Math.abs(u - 0.5) * 0.36) * 2.4 : 0;
      return c.map((x, i) => x + ([214, 232, 240][i] - x) * Math.min(0.8, white));
    });
    g.scale(2, 2);
    const random = rng(21);
    for (const [x, y, a, b] of [[16, 30, 40, 52], [70, 150, 34, 60], [30, 196, 26, 30]]) {
      g.fillStyle = "rgba(0,0,0,0.26)";
      g.fillRect(x, y, a, b);
      g.strokeStyle = "rgba(0,0,0,0.5)";
      g.strokeRect(x + 0.5, y + 0.5, a, b);
    }
    for (let i = 0; i < 13; i++) crack(g, w, h, random, { steps: 18, size: 9 });
    for (let i = 0; i < 6; i++) {
      const [x, y, r] = [20 + random() * 88, random() * h, 5 + random() * 12];
      tiled(g, w, h, () => {
        const oil = g.createRadialGradient(x, y, 1, x, y, r);
        oil.addColorStop(0, "rgba(0,0,0,0.5)");
        oil.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = oil;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      });
    }
    const worn = noise(31, 32, 64);
    const mark = (x, y, a, b, alpha) => {
      for (let j = y; j < y + b; j++) {
        for (let i = x; i < x + a; i++) {
          const left = alpha * Math.max(0, Math.min(1, worn(i / w, j / h) * 3 - 0.9));
          g.fillStyle = `rgba(${world.line},${left})`;
          g.fillRect(i, j, 1, 1);
        }
      }
    };
    mark(8, 0, 3, h, 0.75);
    mark(117, 0, 3, h, 0.75);
    mark(63, 20, 2, 88, 0.7);
    mark(63, 148, 2, 88, 0.7);
    // Note: a steel joint across the road breaks up the long tile.
    g.fillStyle = `rgb(${rgb(world.metal[1])})`;
    g.fillRect(0, 122, w, 9);
    g.fillStyle = "rgba(0,0,0,0.7)";
    g.fillRect(0, 126, w, 1);
    g.fillRect(0, 131, w, 1);
    g.fillStyle = "rgba(255,255,255,0.22)";
    g.fillRect(0, 122, w, 1);
    for (let x = 4; x < w; x += 12) {
      g.fillStyle = "rgba(0,0,0,0.6)";
      g.fillRect(x, 124, 2, 1);
      g.fillRect(x, 129, 2, 1);
    }
  });
}

function metalBase(g, w, h, world, seed, low = 0.2, high = 0.75) {
  const base = ramp(world.metal);
  const [big, fine] = [fbm(seed, 4, 4), fbm(seed + 5, 32, 2, 8)];
  fill(g, w, h, (u, v) => base(low + (high - low) * big(u, v) + (fine(u, v) - 0.5) * 0.16));
}

function rusty(g, w, h, world, seed, count) {
  const random = rng(seed);
  for (let i = 0; i < count; i++) {
    const [x, y, l, a] = [random() * w, random() * h * 0.7, 12 + random() * 40, 0.25 + random() * 0.45];
    streak(g, x, y, l, 1 + random() * 3, world.rust, a);
  }
  const patch = fbm(seed + 3, 5, 4);
  const image = g.getImageData(0, 0, w, h);
  const [r, gr, b] = world.rust.split(",").map(Number);
  for (let i = 0; i < w * h; i++) {
    const k = Math.min(0.75, Math.max(0, patch((i % w) / w, Math.floor(i / w) / h) - 0.58) * 6);
    [r, gr, b].forEach((c, j) => (image.data[i * 4 + j] += (c * 0.8 - image.data[i * 4 + j]) * k));
  }
  g.putImageData(image, 0, 0);
}

/** Crash barrier seen from the side, then turned so its height runs along x. */
function wall(world) {
  const stripes = world.stripe;
  const face = canvasOf(256, 64, (g, w, h) => {
    metalBase(g, w, h, world, 41);
    for (let x = 0; x < w; x += 64) {
      plate(g, x, 9, 64, 30);
      plate(g, x + 6, 41, 24, 16, { depth: 0.8 });
      plate(g, x + 34, 41, 24, 16, { depth: 0.8 });
      for (let y = 45; y < 55; y += 3) {
        g.fillStyle = "rgba(0,0,0,0.65)";
        g.fillRect(x + 38, y, 16, 1);
      }
    }
    g.fillStyle = "rgba(0,0,0,0.45)";
    g.fillRect(0, 7, w, 2);
    hazard(g, 0, 0, w, 7, stripes);
    hazard(g, 70, 16, 52, 14, stripes, "#15120f", 7);
    rusty(g, w, h, world, 47, 34);
    const random = rng(48);
    for (let i = 0; i < 16; i++) {
      g.fillStyle = `rgba(230,230,230,${0.12 + random() * 0.25})`;
      g.fillRect(random() * w, 12 + random() * 36, 8 + random() * 34, 1);
    }
    const dirt = g.createLinearGradient(0, h - 26, 0, h);
    dirt.addColorStop(0, `rgba(${world.dirt},0)`);
    dirt.addColorStop(1, `rgba(${world.dirt},0.75)`);
    g.fillStyle = dirt;
    g.fillRect(0, h - 26, w, 26);
  });
  return canvasOf(64, 256, (g) => {
    g.setTransform(0, 1, -1, 0, 64, 0);
    g.drawImage(face, 0, 0);
  });
}

function panel(world) {
  return canvasOf(128, 128, (g, w, h) => {
    metalBase(g, w, h, world, 61);
    for (const [x, y, a, b] of [[0, 0, 64, 48], [64, 0, 64, 32], [64, 32, 32, 48], [96, 32, 32, 48], [0, 48, 64, 32], [0, 80, 40, 48], [40, 80, 88, 48]]) plate(g, x, y, a, b);
    for (let y = 40; y < 74; y += 4) {
      g.fillStyle = "rgba(0,0,0,0.7)";
      g.fillRect(100, y, 24, 2);
    }
    g.fillStyle = "rgba(0,0,0,0.5)";
    g.fillRect(50, 92, 66, 22);
    plate(g, 52, 94, 28, 18, { depth: 0.7 });
    plate(g, 84, 94, 28, 18, { depth: 0.7 });
    rusty(g, w, h, world, 67, 26);
  });
}

function tunnel(world) {
  return canvasOf(128, 128, (g, w, h) => {
    metalBase(g, w, h, world, 71, 0.05, 0.6);
    for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 64) plate(g, x + (y % 64 ? 32 : 0), y, 64, 32);
    // Note: x runs up the wall here, so pipes along the tunnel are vertical bars.
    for (const [x, r] of [[22, 5], [34, 3], [92, 7]]) {
      const pipe = g.createLinearGradient(x - r, 0, x + r, 0);
      pipe.addColorStop(0, "#08080a");
      pipe.addColorStop(0.35, `rgb(${rgb(world.metal[3])})`);
      pipe.addColorStop(1, "#050506");
      g.fillStyle = pipe;
      g.fillRect(x - r, 0, r * 2, h);
      g.fillStyle = "rgba(0,0,0,0.6)";
      for (const y of [20, 84]) g.fillRect(x - r - 1, y, r * 2 + 2, 5);
    }
    g.fillStyle = `rgb(${rgb(world.metal[2])})`;
    g.fillRect(0, 56, w, 12);
    g.fillStyle = "rgba(0,0,0,0.7)";
    g.fillRect(0, 68, w, 3);
    g.fillStyle = "rgba(255,255,255,0.25)";
    g.fillRect(0, 56, w, 1);
    rusty(g, w, h, world, 77, 20);
  });
}

function rock(world) {
  return canvasOf(128, 128, (g, w, h) => {
    const base = ramp(world.rock);
    const [warp, body, fine] = [fbm(81, 3, 3), fbm(82, 5, 4), fbm(83, 24, 3)];
    fill(g, w, h, (u, v) => {
      const layer = 0.5 + 0.5 * Math.sin((v * world.strata + warp(u, v) * 1.6) * Math.PI * 2);
      const ridge = Math.abs(body(u, v) - 0.5) * 2.6;
      return base(0.1 + layer * 0.22 + ridge * 0.4 + (fine(u, v) - 0.4) * 0.5);
    });
    const random = rng(84);
    for (let i = 0; i < 12; i++) crack(g, w, h, random, { steps: 16, size: 11, width: 1 + random() });
    for (let i = 0; i < 9; i++) crack(g, w, h, random, { steps: 9, size: 8, color: "rgba(255,240,225,0.2)" });
  });
}

function ground(world) {
  const { cracks, stones, ripple = 0, veins, blots } = world.soil;
  return canvasOf(128, 128, (g, w, h) => {
    const base = ramp(world.ground);
    const [big, mid, fine] = [fbm(91, 3, 3), fbm(92, 9, 3), fbm(93, 40, 2)];
    fill(g, w, h, (u, v) => {
      const wave = ripple * Math.sin((v * 9 + big(u, v) * 3) * Math.PI * 2);
      return base(0.08 + big(u, v) * 0.4 + mid(u, v) * 0.34 + (fine(u, v) - 0.5) * 0.4 + wave);
    });
    const random = rng(94);
    for (let i = 0; i < cracks; i++) crack(g, w, h, random, { steps: 12, size: 10, color: "rgba(0,0,0,0.5)" });
    for (let i = 0; i < stones; i++) {
      const [x, y, r] = [random() * w, random() * h, 0.8 + random() * 2.4];
      tiled(g, w, h, () => {
        g.fillStyle = "rgba(0,0,0,0.5)";
        g.beginPath();
        g.ellipse(x + 1, y + 1, r * 1.3, r, 0, 0, 7);
        g.fill();
        g.fillStyle = `rgb(${ramp(world.rock)(0.5 + random() * 0.05).map(Math.round)})`;
        g.beginPath();
        g.ellipse(x, y, r * 1.2, r * 0.9, 0, 0, 7);
        g.fill();
      });
    }
    for (let i = 0; blots && i < 16; i++) {
      g.fillStyle = `rgba(${blots},${0.15 + random() * 0.3})`;
      g.fillRect(random() * w, random() * h, 1 + random() * 4, 1 + random() * 3);
    }
    // Note: a wide dull line under a thin bright one looks like light from below.
    for (let i = 0; veins && i < 7; i++) {
      const path = { steps: 13, size: 10 };
      const seed = 400 + i;
      crack(g, w, h, rng(seed), { ...path, color: veins[0], width: 5 });
      crack(g, w, h, rng(seed), { ...path, color: veins[1], width: 1.2 });
    }
  });
}

/** Lava or poisoned water with a drifting skin. */
function liquid(world) {
  return canvasOf(128, 128, (g, w, h) => {
    const base = ramp(world.liquid);
    const [warp, body, fine] = [fbm(181, 3, 3), fbm(182, 4, 4), fbm(183, 16, 2)];
    fill(g, w, h, (u, v) => {
      const seam = 1 - Math.min(1, Math.abs(body(u + warp(u, v) * 0.3, v + warp(v, u) * 0.3) - 0.5) * 9);
      return base(0.08 + warp(u, v) * 0.3 + seam * 0.6 + (fine(u, v) - 0.5) * 0.2);
    });
  });
}

/** One facade tile covers 16 by 16 metres. */
function facade(style) {
  return canvasOf(128, 128, (g, w, h) => {
    const random = rng(100 + style);
    const base = ramp([[0x14161c, 0x2c2f38, 0x444853], [0x1a1518, 0x352b2e, 0x4e4042], [0x10181b, 0x25333a, 0x3c4d54]][style]);
    const [big, fine] = [fbm(101 + style, 3, 4), fbm(104 + style, 30, 2)];
    fill(g, w, h, (u, v) => base(big(u, v) * 0.7 + fine(u, v) * 0.35));
    const lit = () => (random() < 0.2 ? ["#ffb052", "#ffd89a", "#6fe0f4", "#ff7a4a", "#e8f0c0"][Math.floor(random() * 5)] : null);
    if (style === 0) {
      for (let y = 0; y < h; y += 32) {
        g.fillStyle = "rgba(0,0,0,0.5)";
        g.fillRect(0, y + 29, w, 3);
        g.fillStyle = "rgba(255,255,255,0.12)";
        g.fillRect(0, y + 28, w, 1);
        for (let x = 5; x < w; x += 25) {
          g.fillStyle = "#050609";
          g.fillRect(x, y + 6, 16, 17);
          const c = lit();
          g.fillStyle = c ?? "#10151d";
          g.fillRect(x + 1, y + 7, 14, 15);
          if (c) {
            g.fillStyle = "rgba(0,0,0,0.45)";
            g.fillRect(x + 1, y + 7, 14, 3 + random() * 9);
          }
          g.fillStyle = "#07080b";
          g.fillRect(x + 7, y + 7, 1, 15);
          if (random() < 0.45) {
            plate(g, x + 3, y + 20, 11, 7, { tone: "#5a5f68", bolts: false });
            streak(g, x + 5, y + 27, 18, 5, "8,6,6", 0.6);
          }
        }
      }
    } else if (style === 1) {
      for (let x = 0; x < w; x += 16) {
        plate(g, x, 0, 5, h, { tone: "rgba(120,104,104,0.4)", bolts: false });
        for (let y = 4; y < h; y += 16) {
          g.fillStyle = "#07060a";
          g.fillRect(x + 6, y, 9, 11);
          const c = lit();
          g.fillStyle = c ?? "#151219";
          g.fillRect(x + 6, y + 1, 9, 9);
          g.fillStyle = "rgba(0,0,0,0.5)";
          g.fillRect(x + 6, y + 5, 9, 1);
        }
      }
      for (const x of [35, 100]) {
        const pipe = g.createLinearGradient(x, 0, x + 6, 0);
        pipe.addColorStop(0, "#0c0a0c");
        pipe.addColorStop(0.4, "#7d6a66");
        pipe.addColorStop(1, "#080608");
        g.fillStyle = pipe;
        g.fillRect(x, 0, 6, h);
      }
    } else {
      for (const [x, y, a, b] of [[0, 0, 80, 40], [80, 0, 48, 64], [0, 40, 40, 56], [40, 40, 40, 56], [0, 96, 128, 32], [80, 64, 48, 32]]) plate(g, x, y, a, b);
      for (const [x, y] of [[88, 8], [46, 48]]) {
        g.fillStyle = "#040608";
        g.fillRect(x, y, 28, 40);
        for (let k = 0; k < 40; k += 5) {
          g.fillStyle = "#33444c";
          g.fillRect(x, y + k, 28, 2);
        }
      }
      for (let x = 6; x < 122; x += 10) {
        g.fillStyle = random() < 0.4 ? "#ff8b3a" : "#0b1216";
        g.fillRect(x, 106, 6, 5);
      }
      g.fillStyle = "#ff3a26";
      g.fillRect(8, 50, 3, 3);
      g.fillRect(8, 60, 3, 3);
    }
    for (let i = 0; i < 26; i++) streak(g, random() * w, random() * h, 20 + random() * 60, 1 + random() * 4, "4,4,6", 0.2 + random() * 0.4);
  });
}

function mega(world) {
  return canvasOf(128, 128, (g, w, h) => {
    metalBase(g, w, h, world, 121, 0, 0.55);
    const random = rng(122);
    for (let i = 0; i < 40; i++) plate(g, Math.floor(random() * 14) * 8, Math.floor(random() * 14) * 8, 16 + Math.floor(random() * 4) * 8, 8 + Math.floor(random() * 4) * 8, { bolts: false, depth: 0.9 });
    for (let i = 0; i < 60; i++) {
      g.fillStyle = ["#ffb45a", "#ffb45a", "#ff5a30", "#9fdcf0"][Math.floor(random() * 4)];
      g.fillRect(random() * w, Math.floor(random() * 32) * 4, 1 + random() * 2, 1);
    }
    for (let i = 0; i < 20; i++) streak(g, random() * w, random() * h, 30 + random() * 50, 2 + random() * 5, "0,0,0", 0.5);
  });
}

const ADS = [
  { word: "NULLWERK", small: "LIMBS ON CREDIT", ink: "#ff3d74", back: "#1a0410" },
  { word: "OSTRA 9", small: "LAST WATER", ink: "#35e4ff", back: "#03141c" },
  { word: "RAIN TAX", small: "PAY OR DROWN", ink: "#ffb02e", back: "#1c0e02" },
  { word: "SLEEPLESS", small: "24 H / DAY / NIGHT", ink: "#b6ff4a", back: "#0a1504" },
  { word: "GAMMA CORP", small: "WE HOLD THE LINE", ink: "#f4f0e4", back: "#14100c" },
  { word: "DRYLAND", small: "BUY NOW. BUILD LATER", ink: "#ffd84a", back: "#1a1404" },
  { word: "KASK", small: "WORK IS WARMTH", ink: "#ff6a2a", back: "#1a0702" },
  { word: "SEAT 0001", small: "WIN IT. LEAVE.", ink: "#c88aff", back: "#0e0418" },
];

function sign({ word, small, ink, back }, seed) {
  return canvasOf(256, 128, (g, w, h) => {
    const random = rng(seed);
    g.fillStyle = back;
    g.fillRect(0, 0, w, h);
    g.fillStyle = ink;
    g.globalAlpha = 0.24;
    for (let i = 0; i < 9; i++) g.fillRect(random() * w, random() * h, 10 + random() * 90, 2 + random() * 14);
    g.globalAlpha = 1;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `900 ${Math.min(64, 380 / word.length)}px Impact, "Arial Black", sans-serif`;
    g.fillText(word, w / 2, 52, w - 24);
    g.font = "700 18px Arial, sans-serif";
    g.fillStyle = "#e8eef2";
    g.fillText(small, w / 2, 98);
    g.strokeStyle = ink;
    g.lineWidth = 4;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = "rgba(0,0,0,0.4)";
    for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
    for (let i = 0; i < 5; i++) g.fillRect(Math.floor(random() * 15) * 16, Math.floor(random() * 7) * 16, 16, 16);
  });
}

const truss = (world) => canvasOf(64, 64, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  const line = (color, width, off) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    for (const [a, b, c, d] of [[0, 0, w, h], [w, 0, 0, h]]) {
      g.moveTo(a, b + off);
      g.lineTo(c, d + off);
    }
    g.stroke();
  };
  line(`rgb(${rgb(world.metal[1])})`, 8, 0);
  line(`rgb(${rgb(world.metal[3])})`, 2, -2);
  for (const [x, y, a, b] of [[0, 0, 9, h], [w - 9, 0, 9, h], [0, 0, w, 6], [0, h - 6, w, 6]]) plate(g, x, y, a, b, { tone: `rgb(${rgb(world.metal[2])})`, bolts: false });
});

const mech = () => canvasOf(128, 128, (g, w, h) => {
  const base = ramp([0x101116, 0x2c2e36, 0x50535d, 0x868a94]);
  const [big, fine] = [fbm(131, 6, 3), fbm(132, 40, 2, 10)];
  fill(g, w, h, (u, v) => base(0.12 + big(u, v) * 0.5 + (fine(u, v) - 0.4) * 0.4));
  for (const [x, y, a, b] of [[0, 0, 40, 40], [40, 0, 24, 64], [64, 0, 64, 24], [64, 24, 40, 40], [104, 24, 24, 72], [0, 40, 40, 24], [0, 64, 64, 32], [64, 64, 40, 32], [0, 96, 32, 32], [32, 96, 96, 32]]) plate(g, x, y, a, b, { depth: 1.2 });
  for (let y = 6; y < 60; y += 4) {
    g.fillStyle = "rgba(0,0,0,0.75)";
    g.fillRect(44, y, 16, 2);
  }
  for (const [x, y, r] of [[20, 20, 13], [84, 44, 13], [16, 112, 10]]) {
    for (const [k, c] of [[1, "#0a0a0d"], [0.8, "#6c707a"], [0.62, "#1a1b20"], [0.3, "#9298a2"]]) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(x, y, r * k, 0, 7);
      g.fill();
    }
  }
  for (let i = 0; i < 6; i++) {
    g.fillStyle = ["#a03018", "#b88a20", "#24282e"][i % 3];
    g.fillRect(36, 101 + i * 4, 88, 2);
  }
  g.fillStyle = "#c98a18";
  g.fillRect(68, 6, 30, 6);
  const random = rng(133);
  for (let i = 0; i < 24; i++) streak(g, random() * w, random() * h, 10 + random() * 26, 1 + random() * 3, i % 2 ? "110,56,26" : "0,0,0", 0.45);
});

const ice = () => canvasOf(128, 128, (g, w, h) => {
  const base = ramp([0x0c2c3c, 0x2a6478, 0x6cacbf, 0xd4f2f8]);
  const [big, fine] = [fbm(141, 4, 4, 2), fbm(142, 20, 3, 5)];
  fill(g, w, h, (u, v) => base(big(u, v) * 0.75 + (fine(u, v) - 0.4) * 0.5));
  const random = rng(143);
  for (let i = 0; i < 14; i++) crack(g, w, h, random, { steps: 10, size: 14, color: "rgba(235,252,255,0.55)" });
  for (let i = 0; i < 6; i++) crack(g, w, h, random, { steps: 10, size: 14, color: "rgba(0,20,34,0.5)", width: 2 });
});

/** Fake surroundings for shiny paint and glass. */
const surroundings = (world) => canvasOf(128, 64, (g, w, h) => {
  const [top, high, band, low] = world.env.map(rgb);
  const streaks = noise(151, 14, 2);
  fill(g, w, h, (u, v) => {
    const glow = Math.exp(-(((v - 0.47) / 0.045) ** 2)) * (0.25 + streaks(u, 0) * 1.1);
    const lamp = v < 0.4 && streaks(u * 2 + 0.3, 0.5) > 0.78 ? 0.7 : 0;
    const from = v < 0.5 ? top.map((c, i) => c + (high[i] - c) * (v / 0.5) ** 2) : low;
    return from.map((c, i) => c + (band[i] - c) * Math.min(1, glow + lamp));
  });
});

const soft = (stops, size = 64) => canvasOf(size, size, (g, w, h) => {
  const fade = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
  for (const [at, c] of stops) fade.addColorStop(at, c);
  g.fillStyle = fade;
  g.fillRect(0, 0, w, h);
});

const cache = new Map();

/** All textures of one world, painted once. */
export function makeTextures(side) {
  if (cache.has(side)) return cache.get(side);
  const world = WORLDS[side];
  const once = { repeat: false };
  const env = textureOf(surroundings(world), once);
  env.mapping = THREE.EquirectangularReflectionMapping;
  const set = {
    road: textureOf(road(world)),
    wall: textureOf(wall(world)),
    panel: textureOf(panel(world)),
    tunnel: textureOf(tunnel(world)),
    rock: textureOf(rock(world)),
    ground: textureOf(ground(world)),
    mega: textureOf(mega(world)),
    truss: textureOf(truss(world)),
    facades: world.city ? [0, 1, 2].map((i) => textureOf(facade(i))) : [],
    signs: world.ads.map((i) => textureOf(sign(ADS[i], 160 + i), once)),
    ice: world.icy ? textureOf(ice()) : null,
    liquid: world.liquid ? textureOf(liquid(world)) : null,
    mech: textureOf(mech()),
    env,
    blob: textureOf(soft([[0, "rgba(0,0,0,0.8)"], [0.6, "rgba(0,0,0,0.5)"], [1, "rgba(0,0,0,0)"]]), once),
    glow: textureOf(soft([[0, "rgba(255,255,255,1)"], [0.1, "rgba(255,255,255,0.55)"], [0.3, "rgba(255,255,255,0.16)"], [0.6, "rgba(255,255,255,0.03)"], [1, "rgba(255,255,255,0)"]]), once),
    disc: textureOf(soft([[0, "rgba(255,255,255,1)"], [0.38, "rgba(255,255,255,0.9)"], [0.5, "rgba(255,255,255,0.3)"], [1, "rgba(255,255,255,0)"]], 128), once),
    edge: textureOf(canvasOf(64, 4, (g, w, h) => {
      const fade = g.createLinearGradient(0, 0, w, 0);
      fade.addColorStop(0, "#ffffff");
      fade.addColorStop(0.25, "#4a4a4a");
      fade.addColorStop(1, "#000000");
      g.fillStyle = fade;
      g.fillRect(0, 0, w, h);
    }), once),
  };
  cache.set(side, set);
  return set;
}

/** Painted sky with layered smoke clouds that are lit from the horizon. */
export function skyTexture({ sky, dawn = sky, aurora }) {
  const key = [...sky, ...dawn].join();
  if (!cache.has(key)) cache.set(key, paintSky(sky, dawn, aurora));
  return cache.get(key);
}

function paintSky(sky, dawn, aurora) {
  const [night, day] = [sky, dawn].map((list) => list.map((c) => rgb(parseInt(c.slice(1), 16))));
  const at = [0, 0.3, 0.46, 0.51];
  const [low, high] = [fbm(171, 5, 5, 10), fbm(172, 3, 4, 7)];
  return textureOf(canvasOf(512, 256, (g, w, h) => {
    fill(g, w, h, (u, v) => {
      // Note: a quarter into the sky image is where +Z lies, and there the day begins.
      const side = 0.5 + 0.5 * Math.sin(u * Math.PI * 2);
      const lit = side * side * (3 - 2 * side);
      const stops = dawn === sky ? night : night.map((c, k) => c.map((x, j) => x + (day[k][j] - x) * lit));
      let i = 0;
      while (i < 2 && v > at[i + 1]) i++;
      const k = Math.min(1, Math.max(0, (v - at[i]) / (at[i + 1] - at[i])));
      const base = stops[i].map((c, j) => c + (stops[i + 1][j] - c) * k);
      const near = Math.max(0, 1 - Math.abs(v - 0.47) / 0.3);
      const cloud = Math.max(0, low(u, v * 1.6 + high(u, v) * 0.12) - 0.44) * 3.2;
      const under = Math.max(0, low(u, (v + 0.012) * 1.6 + high(u, v) * 0.12) - 0.44) * 3.2;
      const rim = Math.max(0, cloud - under) * near * 2.6;
      let out = base.map((c, j) => c * (1 - Math.min(0.8, cloud) * 0.75) + stops[3][j] * (rim + cloud * near * 0.16));
      if (aurora) {
        const y = 0.36 + 0.035 * Math.sin(u * Math.PI * 4) + 0.02 * Math.sin(u * Math.PI * 10);
        const d = y - v;
        const curtain = d > 0 ? Math.exp(-d * 15) * (0.4 + 0.6 * high(u * 4, 0.3)) : Math.exp(d * 90);
        out = out.map((c, j) => c + [30, 190, 130][j] * curtain * 0.5 * (1 - Math.min(0.7, cloud)));
      }
      return out;
    });
  }));
}
