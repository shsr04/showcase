import * as THREE from "three";
import { rng } from "../sim/vec.js";

const ease = (t) => t * t * (3 - 2 * t);

/** Smooth noise that repeats after 1 in both directions. */
export function noise(seed, cells, tall = cells) {
  const random = rng(seed);
  const grid = Float32Array.from({ length: cells * tall }, random);
  return (u, v) => {
    const x = (u - Math.floor(u)) * cells;
    const y = (v - Math.floor(v)) * tall;
    const i = Math.floor(x) % cells;
    const j = Math.floor(y) % tall;
    const a = ease(x - Math.floor(x));
    const b = ease(y - Math.floor(y));
    const r = i + 1 === cells ? 0 : i + 1;
    const row = j * cells;
    const below = j + 1 === tall ? 0 : row + cells;
    const up = grid[row + i] * (1 - a) + grid[row + r] * a;
    const down = grid[below + i] * (1 - a) + grid[below + r] * a;
    return up * (1 - b) + down * b;
  };
}

/** Layered noise from 0 to 1. */
export function fbm(seed, cells, layers = 4, tall = cells) {
  const all = [...Array(layers)].map((_, i) => noise(seed + i * 31, cells * 2 ** i, tall * 2 ** i));
  const total = 2 - 2 ** (1 - layers);
  return (u, v) => {
    let sum = 0;
    let k = 1;
    for (let i = 0; i < layers; i++) {
      sum += all[i](u, v) * k;
      k /= 2;
    }
    return sum / total;
  };
}

export const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

/** Color from a palette of hex numbers, t from 0 to 1. */
export function ramp(palette) {
  const stops = palette.map(rgb);
  return (t) => {
    const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
    const i = Math.floor(x);
    return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * (x - i));
  };
}

export function fill(g, w, h, color) {
  const image = g.createImageData(w, h);
  const { data } = image;
  let at = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = color(x / w, y / h);
      data[at] = c[0];
      data[at + 1] = c[1];
      data[at + 2] = c[2];
      data[at + 3] = c[3] ?? 255;
      at += 4;
    }
  }
  g.putImageData(image, 0, 0);
}

export function canvasOf(w, h, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d", { willReadFrequently: true }), w, h);
  return canvas;
}

/** Texture with the smooth, slightly blurry filtering of early 3D cards. */
export function textureOf(canvas, { repeat = true, keep = true } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.userData.keep = keep;
  return texture;
}

/** Repeats a drawing across the borders, so the tile has no seams. */
export function tiled(g, w, h, draw) {
  for (const x of [-w, 0, w]) {
    for (const y of [-h, 0, h]) {
      g.save();
      g.translate(x, y);
      draw(g);
      g.restore();
    }
  }
}

export function crack(g, w, h, random, { steps = 14, size = 7, color = "rgba(0,0,0,0.6)", width = 1 } = {}) {
  let [x, y, turn] = [random() * w, random() * h, random() * 6.28];
  const path = [[x, y]];
  for (let i = 0; i < steps; i++) {
    turn += (random() - 0.5) * 1.5;
    x += Math.cos(turn) * size * random();
    y += Math.sin(turn) * size * random();
    path.push([x, y]);
  }
  tiled(g, w, h, () => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    path.forEach((p) => g.lineTo(...p));
    g.stroke();
  });
}

/** A metal plate with a lit upper edge, a dark lower edge and bolts. */
export function plate(g, x, y, w, h, { tone = null, bolts = true, depth = 1 } = {}) {
  if (tone) {
    g.fillStyle = tone;
    g.fillRect(x, y, w, h);
  }
  g.fillStyle = `rgba(255,255,255,${0.2 * depth})`;
  g.fillRect(x, y, w, 1);
  g.fillRect(x, y, 1, h);
  g.fillStyle = `rgba(0,0,0,${0.55 * depth})`;
  g.fillRect(x, y + h - 1, w, 1);
  g.fillRect(x + w - 1, y, 1, h);
  if (!bolts || w < 10 || h < 10) return;
  for (const [a, b] of [[3, 3], [w - 5, 3], [3, h - 5], [w - 5, h - 5]]) {
    g.fillStyle = "rgba(0,0,0,0.6)";
    g.fillRect(x + a, y + b, 2, 2);
    g.fillStyle = "rgba(255,255,255,0.35)";
    g.fillRect(x + a, y + b, 1, 1);
  }
}

/** Dirt running down from a point. */
export function streak(g, x, y, length, width, color, alpha) {
  const fade = g.createLinearGradient(0, y, 0, y + length);
  fade.addColorStop(0, `rgba(${color},${alpha})`);
  fade.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = fade;
  g.fillRect(x, y, width, length);
}

export function hazard(g, x, y, w, h, a = "#c98a18", b = "#15120f", step = 8) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = b;
  g.fillRect(x, y, w, h);
  g.fillStyle = a;
  for (let k = -h; k < w + h; k += step * 2) {
    g.beginPath();
    g.moveTo(x + k, y + h);
    g.lineTo(x + k + step, y + h);
    g.lineTo(x + k + step + h, y);
    g.lineTo(x + k + h, y);
    g.fill();
  }
  g.restore();
}
