import * as THREE from 'three';
import { mulberry32 } from './rng.js';
import { HULL, mainDeckY, railY } from './hull.js';

export const HULL_TEX = { s0: -20, s1: 22, y0: -0.7, y1: 15.5 };
import { LOWER_PORTS, UPPER_PORTS } from './hull.js';
export { LOWER_PORTS, UPPER_PORTS };

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function tex(c, srgb = true, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, ((n >> 16) & 255) * f));
  const g = Math.min(255, Math.max(0, ((n >> 8) & 255) * f));
  const b = Math.min(255, Math.max(0, (n & 255) * f));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

// Note: Planked surface with strakes, butt joints, treenails and grime.
function planks(g, rand, x0, y0, w, h, strake, color, opts = {}) {
  const rows = Math.ceil(h / strake);
  for (let r = 0; r < rows; r++) {
    let x = x0 - rand() * 200;
    const y = y0 + r * strake;
    while (x < x0 + w) {
      const len = 160 + rand() * 260;
      g.fillStyle = shade(color, 0.82 + rand() * 0.32);
      g.fillRect(Math.max(x, x0), y, Math.min(len, x0 + w - x), strake);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(x, y, 1.5, strake);
      if (opts.nails) {
        g.fillStyle = 'rgba(0,0,0,0.25)';
        for (let k = 0; k < 2; k++) g.fillRect(x + 6, y + strake * (0.3 + 0.4 * k), 2, 2);
      }
      x += len;
    }
    g.fillStyle = `rgba(0,0,0,${opts.seam ?? 0.55})`;
    g.fillRect(x0, y, w, Math.max(1, strake * 0.06));
  }
  // Note: Grain streaks.
  for (let i = 0; i < w * h / 900; i++) {
    g.fillStyle = `rgba(${rand() < 0.5 ? '0,0,0' : '255,240,220'},${0.03 + rand() * 0.05})`;
    g.fillRect(x0 + rand() * w, y0 + rand() * h, 20 + rand() * 90, 1);
  }
}

export function hullTextures() {
  const W = 4096, H = 1600;
  const [c, g] = canvas(W, H);
  const rand = mulberry32(1535);
  const { s0, s1, y0, y1 } = HULL_TEX;
  const px = (s) => (s - s0) / (s1 - s0) * W;
  const py = (y) => (1 - (y - y0) / (y1 - y0)) * H;
  const ppm = W / (s1 - s0);
  // Note: Oak planking above the boot-top, tarred dark.
  planks(g, rand, 0, 0, W, H, 0.27 * ppm, '#3d2b1d', { nails: true });
  // Note: Castle sides painted in red ochre panels with yellow-ochre borders, after period illuminations.
  const panel = (sa, sb, ya, yb) => {
    const step = 1.15;
    for (let s = sa; s < sb - 0.3; s += step) {
      const x = px(s + 0.12), w = px(s + step - 0.12) - x;
      const y = py(yb - 0.15), h = py(ya + 0.15) - y;
      g.fillStyle = '#7d2417'; g.fillRect(x, y, w, h);
      g.strokeStyle = '#c99a3b'; g.lineWidth = 5; g.strokeRect(x + 6, y + 6, w - 12, h - 12);
      g.fillStyle = 'rgba(255,230,180,0.08)';
      for (let i = 0; i < 30; i++) g.fillRect(x + rand() * w, y + rand() * h, 30 * rand(), 1);
    }
  };
  panel(-17.2, HULL.sterncastleFront, 10.15, HULL.tolda);
  panel(-17.6, HULL.poopFront, 12.2, HULL.poop);
  panel(HULL.forecastleBack, 19.5, 9.9, HULL.forecastle);
  // Note: Waist bulwark band with a painted frieze of white and black triangles.
  for (let s = -5; s < 11; s += 0.5) {
    const y = railY(s) - 0.18;
    g.fillStyle = (Math.round(s * 2) % 2) ? '#d9cfb4' : '#1b1410';
    g.beginPath();
    g.moveTo(px(s), py(y)); g.lineTo(px(s + 0.5), py(y)); g.lineTo(px(s + 0.25), py(y - 0.22)); g.fill();
  }
  // Note: Galagala, the tallow and lime antifouling coat below the boot-top.
  const wl = py(HULL.draft - 0.05);
  g.fillStyle = '#d6cfbd';
  g.fillRect(0, wl, W, H - wl);
  planks(g, rand, 0, wl, W, H - wl, 0.27 * ppm, '#cfc7b2', { seam: 0.12 });
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(70,80,60,${0.04 + rand() * 0.08})`;
    const x = rand() * W, y = wl + rand() * 160;
    g.fillRect(x, y, 2 + rand() * 6, 20 + rand() * 120);
  }
  g.fillStyle = '#15100c';
  g.fillRect(0, py(HULL.draft + 0.3), W, py(HULL.draft - 0.05) - py(HULL.draft + 0.3));
  // Note: Lower-deck gunports and bulwark ports as dark openings with heavy frames.
  const port = (s, y, size) => {
    const x = px(s - size / 2), yy = py(y + size / 2), w = size * ppm;
    g.fillStyle = '#2a1d13'; g.fillRect(x - 10, yy - 10, w + 20, w + 20);
    g.fillStyle = '#070504'; g.fillRect(x, yy, w, w);
  };
  for (const s of LOWER_PORTS.s) port(s, LOWER_PORTS.y, LOWER_PORTS.size);
  for (const s of UPPER_PORTS.s) port(s, mainDeckY(s) + 0.55, UPPER_PORTS.size);
  // Note: Loopholes and small windows in the castles.
  for (let s = -16; s < HULL.sterncastleFront - 0.5; s += 2.3) port(s, 11.0, 0.32);
  for (let s = -16.6; s < HULL.poopFront - 0.5; s += 2.0) port(s, 13.35, 0.3);
  for (let s = 11.2; s < 18.5; s += 2.0) port(s, 10.75, 0.3);
  // Note: Weathering streaks running down from scuppers and ports.
  for (let i = 0; i < 260; i++) {
    const x = rand() * W, y = rand() * wl * 0.9;
    const grd = g.createLinearGradient(0, y, 0, y + 140);
    grd.addColorStop(0, `rgba(0,0,0,${0.15 + rand() * 0.15})`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(x, y, 3 + rand() * 6, 140);
  }
  const map = tex(c);
  // Note: Bump map from luminance, giving relief to the planking seams.
  const [bc, bg] = canvas(W / 2, H / 2);
  bg.filter = 'grayscale(1) contrast(1.4)';
  bg.drawImage(c, 0, 0, W / 2, H / 2);
  return { map, bump: tex(bc, false) };
}

export function deckTexture() {
  const [c, g] = canvas(1024, 1024);
  const rand = mulberry32(77);
  planks(g, rand, 0, 0, 1024, 1024, 1024 / 16, '#8a7457', { nails: true, seam: 0.7 });
  g.fillStyle = 'rgba(40,30,20,0.18)';
  for (let i = 0; i < 90; i++) { g.beginPath(); g.arc(rand() * 1024, rand() * 1024, 10 + rand() * 50, 0, 7); g.fill(); }
  const t = tex(c, true, true);
  t.rotation = Math.PI / 2;
  return t;
}

export function woodTexture(base = '#5b3f27', seed = 9) {
  const [c, g] = canvas(256, 512);
  const rand = mulberry32(seed);
  g.fillStyle = base; g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(${rand() < 0.5 ? '0,0,0' : '255,230,200'},${0.04 + rand() * 0.06})`;
    g.fillRect(rand() * 256, rand() * 512, 1 + rand() * 2, 40 + rand() * 200);
  }
  return tex(c, true, true);
}

export function paintedPanelTexture() {
  const [c, g] = canvas(512, 256);
  const rand = mulberry32(5);
  g.fillStyle = '#3a291b'; g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 4; i++) {
    g.fillStyle = '#7d2417'; g.fillRect(14 + i * 125, 20, 105, 216);
    g.strokeStyle = '#c99a3b'; g.lineWidth = 4; g.strokeRect(22 + i * 125, 28, 89, 200);
  }
  for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(0,0,0,${rand() * 0.1})`; g.fillRect(rand() * 512, rand() * 256, 2, 30); }
  return tex(c, true, true);
}

// Note: Cross of the Order of Christ: red cross pattée with a white cross inside.
function orderOfChrist(g, cx, cy, r) {
  g.fillStyle = '#a3161a';
  const arm = (ang) => {
    g.save(); g.translate(cx, cy); g.rotate(ang);
    g.beginPath();
    g.moveTo(-r * 0.16, 0); g.lineTo(-r * 0.42, -r); g.quadraticCurveTo(0, -r * 0.9, r * 0.42, -r); g.lineTo(r * 0.16, 0);
    g.fill(); g.restore();
  };
  for (let i = 0; i < 4; i++) arm(i * Math.PI / 2);
  g.fillStyle = '#f2eee2';
  g.fillRect(cx - r * 0.07, cy - r * 0.78, r * 0.14, r * 1.56);
  g.fillRect(cx - r * 0.78, cy - r * 0.07, r * 1.56, r * 0.14);
}

export function sailTexture(kind, seed) {
  const W = 512, H = 512;
  const [c, g] = canvas(W, H);
  const rand = mulberry32(seed);
  g.fillStyle = '#ddd2b8'; g.fillRect(0, 0, W, H);
  // Note: Vertical cloths about 0.6 m wide, each a slightly different bolt of linen.
  const cloths = kind === 'lateen' ? 26 : 30;
  for (let i = 0; i < cloths; i++) {
    g.fillStyle = `rgba(${120 + rand() * 40},${100 + rand() * 30},${70},${0.05 + rand() * 0.07})`;
    g.fillRect(i * W / cloths, 0, W / cloths, H);
    g.fillStyle = 'rgba(80,60,40,0.35)';
    g.fillRect(i * W / cloths, 0, 1.5, H);
  }
  // Note: Weather stains collect toward the foot.
  for (let i = 0; i < 70; i++) {
    const y = H * (0.4 + rand() * 0.6);
    g.fillStyle = `rgba(90,80,60,${0.03 + rand() * 0.05})`;
    g.beginPath(); g.ellipse(rand() * W, y, 20 + rand() * 60, 8 + rand() * 30, 0, 0, 7); g.fill();
  }
  if (kind === 'course' || kind === 'top') {
    g.fillStyle = 'rgba(80,60,40,0.35)';
    for (let r = 1; r <= (kind === 'course' ? 2 : 1); r++) g.fillRect(0, r * 38, W, 2);
    orderOfChrist(g, W / 2, H * (kind === 'course' ? 0.52 : 0.55), H * (kind === 'course' ? 0.3 : 0.27));
  } else if (kind === 'lateen') {
    orderOfChrist(g, W * 0.42, H * 0.58, H * 0.17);
  }
  // Note: Bolt ropes along the edges.
  g.strokeStyle = 'rgba(70,52,34,0.8)'; g.lineWidth = 6; g.strokeRect(0, 0, W, H);
  return tex(c);
}

// Note: Royal standard of John III: the arms of Portugal on white.
export function flagTexture() {
  const [c, g] = canvas(512, 384);
  g.fillStyle = '#f1ede2'; g.fillRect(0, 0, 512, 384);
  const cx = 256, cy = 205;
  g.fillStyle = '#b5161b';
  g.beginPath(); g.moveTo(cx - 95, cy - 110); g.lineTo(cx + 95, cy - 110); g.lineTo(cx + 95, cy + 30); g.quadraticCurveTo(cx + 95, cy + 120, cx, cy + 135); g.quadraticCurveTo(cx - 95, cy + 120, cx - 95, cy + 30); g.closePath(); g.fill();
  g.fillStyle = '#f4f1e8';
  g.beginPath(); g.moveTo(cx - 70, cy - 85); g.lineTo(cx + 70, cy - 85); g.lineTo(cx + 70, cy + 25); g.quadraticCurveTo(cx + 70, cy + 92, cx, cy + 105); g.quadraticCurveTo(cx - 70, cy + 92, cx - 70, cy + 25); g.closePath(); g.fill();
  const quina = (x, y) => {
    g.fillStyle = '#1f3f9a';
    g.beginPath(); g.moveTo(x - 14, y - 18); g.lineTo(x + 14, y - 18); g.lineTo(x + 14, y + 6); g.quadraticCurveTo(x, y + 22, x - 14, y + 6); g.closePath(); g.fill();
    g.fillStyle = '#f4f1e8';
    for (const [dx, dy] of [[-6, -10], [6, -10], [0, -3], [-6, 4], [6, 4]]) { g.beginPath(); g.arc(x + dx, y + dy, 2.6, 0, 7); g.fill(); }
  };
  quina(cx, cy - 50); quina(cx - 38, cy); quina(cx, cy); quina(cx + 38, cy); quina(cx, cy + 50);
  g.fillStyle = '#e0b43a';
  const castles = [[-82, -88], [0, -98], [82, -88], [-84, -10], [84, -10], [-62, 82], [62, 82]];
  for (const [dx, dy] of castles) { g.fillRect(cx + dx - 7, cy + dy - 6, 14, 12); g.fillRect(cx + dx - 3, cy + dy - 11, 6, 6); }
  // Note: Open royal crown above the shield.
  g.fillStyle = '#d9a92c';
  g.fillRect(cx - 70, cy - 140, 140, 18);
  for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(cx + i * 30 - 9, cy - 140); g.lineTo(cx + i * 30, cy - 165); g.lineTo(cx + i * 30 + 9, cy - 140); g.fill(); }
  return tex(c);
}

export function pennantTexture() {
  const [c, g] = canvas(512, 64);
  g.fillStyle = '#f1ede2'; g.fillRect(0, 0, 512, 64);
  g.fillStyle = '#a3161a'; g.fillRect(0, 0, 512, 10); g.fillRect(0, 54, 512, 10);
  orderOfChrist(g, 40, 32, 26);
  return tex(c);
}

export function christFlagTexture() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#f1ede2'; g.fillRect(0, 0, 256, 256);
  orderOfChrist(g, 128, 128, 110);
  return tex(c);
}

export function transomTexture() {
  const [c, g] = canvas(512, 512);
  const rand = mulberry32(31);
  planks(g, rand, 0, 0, 512, 512, 20, '#3d2b1d', { nails: true });
  // Note: Stern windows of the great cabin with leaded panes.
  const win = (x, y, w, h) => {
    g.fillStyle = '#2b1d12'; g.fillRect(x - 6, y - 6, w + 12, h + 12);
    g.fillStyle = '#1a2630'; g.fillRect(x, y, w, h);
    g.strokeStyle = 'rgba(160,140,90,0.6)'; g.lineWidth = 1.5;
    for (let i = 0; i < w; i += 8) { g.beginPath(); g.moveTo(x + i, y); g.lineTo(x + i + h * 0.5, y + h); g.stroke(); g.beginPath(); g.moveTo(x + i + h * 0.5, y); g.lineTo(x + i, y + h); g.stroke(); }
  };
  win(150, 150, 50, 60); win(312, 150, 50, 60);
  win(170, 50, 40, 46); win(302, 50, 40, 46);
  // Note: Painted royal arms between the windows.
  g.fillStyle = '#7d2417'; g.fillRect(222, 120, 68, 110);
  g.fillStyle = '#f1ede2'; g.fillRect(232, 132, 48, 70);
  g.fillStyle = '#1f3f9a';
  for (const [x, y] of [[256, 145], [242, 165], [256, 165], [270, 165], [256, 185]]) g.fillRect(x - 5, y - 6, 10, 12);
  g.fillStyle = '#c99a3b'; g.fillRect(0, 262, 512, 10); g.fillRect(0, 100, 512, 6);
  g.font = 'bold 26px serif'; g.fillStyle = '#d6b25a'; g.textAlign = 'center';
  g.fillText('S. JOAM BAPTISTA', 256, 300);
  return tex(c);
}

export function gratingTexture() {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#6e5940'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#0d0a07';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) g.fillRect(x * 16 + 4, y * 16 + 4, 9, 9);
  return tex(c, true, true);
}
