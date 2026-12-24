import { clamp, dot, len, mad, norm, scale, sub } from "./vec.js";
import { sampleAt } from "./track.js";

/** Height of a tunnel roof above the road. */
export const ROOF = 6.5;
const CELL = 24;
const GRID = 8;
const MARGIN = 420;
const THICK = 3;

function hash(x, z, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed) * (1 - u) + hash(ix + 1, iz, seed) * u;
  const b = hash(ix, iz + 1, seed) * (1 - u) + hash(ix + 1, iz + 1, seed) * u;
  return a * (1 - v) + b * v;
}

/** Bare ground height per world, before the road is cut into it. */
const GROUND = {
  day: (x, z) => {
    const dune = Math.abs(noise(x / 90 + z / 260, z / 120, 11) * 2 - 1);
    return 16 * (1 - dune) + 8 * noise(x / 40, z / 40, 12) - 8;
  },
  dusk: (x, z) => {
    const step = Math.floor(noise(x / 95, z / 95, 21) * 6) / 6;
    return 58 * step + 5 * noise(x / 22, z / 22, 22) - 8;
  },
  night: (x, z) => {
    const ridge = 1 - Math.abs(noise(x / 120, z / 120, 31) * 2 - 1);
    return 46 * ridge ** 3 + 9 * noise(x / 30, z / 30, 32) - 20;
  },
  mire: (x, z) => 17 * noise(x / 60, z / 60, 41) + 5 * noise(x / 18, z / 18, 42) - 15,
  forge: (x, z) => {
    const step = Math.floor(noise(x / 80, z / 80, 51) * 5) / 5;
    return 95 * step + 6 * noise(x / 20, z / 20, 52) - 58;
  },
  bone: (x, z) => 13 * noise(x / 130, z / 70, 61) + 2 * noise(x / 25, z / 25, 62) - 9,
  // Note: the dock hangs in space, so its ground is only the haze far below.
  orbit: (x, z) => 20 * noise(x / 200, z / 200, 71) - 320,
  zero: (x, z) => {
    const step = Math.floor(noise(x / 70, z / 110, 81) * 5) / 5;
    return 44 * step + 2 * noise(x / 30, z / 30, 82) - 10;
  },
};

const STEEP = { dusk: 2.4, forge: 2.2, zero: 1.6 };

function buildTerrain(track) {
  const xs = track.samples.map((m) => m.p[0]);
  const zs = track.samples.map((m) => m.p[2]);
  const x0 = Math.floor((Math.min(...xs) - MARGIN) / GRID) * GRID;
  const z0 = Math.floor((Math.min(...zs) - MARGIN) / GRID) * GRID;
  const nx = Math.ceil((Math.max(...xs) + MARGIN - x0) / GRID) + 1;
  const nz = Math.ceil((Math.max(...zs) + MARGIN - z0) / GRID) + 1;
  const ground = GROUND[track.data.side];
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) heights[j * nx + i] = ground(x0 + i * GRID, z0 + j * GRID);
  }
  const steep = STEEP[track.data.side] ?? 0.7;
  const reach = 48;
  for (let k = 0; k < track.samples.length; k += 2) {
    const m = track.samples[k];
    const half = m.width / 2;
    const drop = Math.abs(m.right[1]) * half + 2.2;
    const flat = half + GRID * 1.5;
    for (let j = Math.ceil((m.p[2] - reach - z0) / GRID); z0 + j * GRID <= m.p[2] + reach; j++) {
      for (let i = Math.ceil((m.p[0] - reach - x0) / GRID); x0 + i * GRID <= m.p[0] + reach; i++) {
        const d = Math.hypot(x0 + i * GRID - m.p[0], z0 + j * GRID - m.p[2]);
        const cap = m.p[1] - drop + Math.max(0, d - flat) * steep;
        const at = j * nx + i;
        if (d < reach && cap < heights[at]) heights[at] = cap;
      }
    }
  }
  return { x0, z0, nx, nz, step: GRID, heights };
}

/** Normal of the road `x` metres off its middle. A twisting road leans forward or back there. */
const roadNormal = (m, x) => (m.twist ? norm(mad(m.up, m.t, -m.twist * x)) : m.up);

/** Collision queries. Positions near the road are handled in road space. */
export function createSurface(track) {
  const { samples } = track;
  const n = samples.length;
  const terrain = buildTerrain(track);
  const cells = new Map();
  const key = (x, z) => Math.floor(x / CELL) * 4096 + Math.floor(z / CELL);
  for (let i = 0; i < n; i += 2) {
    const id = key(samples[i].p[0], samples[i].p[2]);
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push(i);
  }

  function terrainHeight(x, z) {
    const gx = clamp((x - terrain.x0) / GRID, 0, terrain.nx - 1.001);
    const gz = clamp((z - terrain.z0) / GRID, 0, terrain.nz - 1.001);
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const u = gx - i;
    const v = gz - j;
    const h = (a, b) => terrain.heights[(j + b) * terrain.nx + i + a];
    return u + v < 1
      ? h(0, 0) + (h(1, 0) - h(0, 0)) * u + (h(0, 1) - h(0, 0)) * v
      : h(1, 1) + (h(0, 1) - h(1, 1)) * (1 - u) + (h(1, 0) - h(1, 1)) * (1 - v);
  }

  function terrainNormal(x, z) {
    const e = 1.5;
    return norm([
      terrainHeight(x - e, z) - terrainHeight(x + e, z),
      2 * e,
      terrainHeight(x, z - e) - terrainHeight(x, z + e),
    ]);
  }

  function nearest(p) {
    let best = -1;
    let bestCost = Infinity;
    for (let r = 1; r <= 40 && best < 0; r *= 3) {
      for (let a = -r; a <= r; a++) {
        for (let b = -r; b <= r; b++) {
          for (const i of cells.get(key(p[0] + a * CELL, p[2] + b * CELL)) ?? []) {
            const m = samples[i];
            const d = sub(p, m.p);
            const h = dot(d, m.up);
            const cost = len(d) + (h < -1 ? 12 : 0);
            if (cost < bestCost) {
              bestCost = cost;
              best = i;
            }
          }
        }
      }
    }
    return best < 0 ? 0 : best;
  }

  function locate(p, hintS) {
    let i = hintS === undefined ? nearest(p) : Math.floor(hintS / track.spacing);
    i = ((i % n) + n) % n;
    let offset = 0;
    for (let k = 0; k < 12; k++) {
      const m = samples[i];
      offset = dot(sub(p, m.p), m.t);
      const jump = clamp(Math.round(offset / track.spacing), -8, 8);
      if (jump === 0) break;
      i = (i + jump + n) % n;
    }
    const m = sampleAt(track, samples[i].s + clamp(offset, -1, 1));
    const d = sub(p, m.p);
    return { s: m.s, x: dot(d, m.right), height: dot(d, m.up), frame: m };
  }

  function roadRay(origin, dir, maxDist, hintS) {
    let at = locate(origin, hintS);
    let dist = 0;
    for (let k = 0; k < 3; k++) {
      const m = at.frame;
      const slope = dot(dir, m.up);
      if (slope > -0.05) return null;
      dist = -dot(sub(origin, m.p), m.up) / slope;
      if (dist < -1 || dist > maxDist) return null;
      if (k < 2) at = locate(mad(origin, dir, dist), at.s);
    }
    const m = at.frame;
    if (m.kind === "jump" || Math.abs(at.x) > m.width / 2 + 0.3) return null;
    return { dist, normal: roadNormal(m, at.x), grip: m.grip, kind: "road", s: at.s, x: at.x };
  }

  function terrainRay(origin, dir, maxDist) {
    if (dir[1] > -0.05) return null;
    let dist = 0;
    for (let k = 0; k < 10; k++) {
      const p = mad(origin, dir, dist);
      const gap = p[1] - terrainHeight(p[0], p[2]);
      dist += (gap / -dir[1]) * 0.9;
      if (Math.abs(gap) < 0.01) break;
    }
    if (dist < -1 || dist > maxDist) return null;
    const p = mad(origin, dir, dist);
    return { dist, normal: terrainNormal(p[0], p[2]), grip: 0.55, kind: "terrain", s: null, x: null };
  }

  /** Nearest ground along a ray. Pass `onRoad` false to test terrain only. */
  function ray(origin, dir, maxDist, hintS, onRoad = true) {
    const a = onRoad ? roadRay(origin, dir, maxDist, hintS) : null;
    // Note: ground that pokes through a tilted road does not count.
    return a ?? terrainRay(origin, dir, maxDist);
  }

  /** Surfaces that a sphere touches. Walls count only for cars on the road. */
  function contacts(p, radius, hintS, onRoad) {
    const out = [];
    let paved = false;
    if (onRoad) {
      const at = locate(p, hintS);
      const m = at.frame;
      const half = m.width / 2;
      const { x, height } = at;
      if (m.kind !== "jump" && height > -THICK) {
        paved = Math.abs(x) < half + 1 && height < 3;
        if (height < radius && Math.abs(x) < half + THICK) {
          out.push({ depth: radius - height, normal: roadNormal(m, x), kind: "road", grip: m.grip });
        }
        const side = Math.abs(x) + radius - half;
        if (side > 0 && side < THICK + radius && height < m.wall) {
          out.push({ depth: side, normal: scale(m.right, -Math.sign(x)), kind: "wall", grip: 0.4 });
        }
        if (m.kind === "tunnel" && height + radius > ROOF) {
          out.push({ depth: height + radius - ROOF, normal: scale(m.up, -1), kind: "roof", grip: 0.4 });
        }
      }
    }
    const gap = p[1] - terrainHeight(p[0], p[2]);
    if (!paved && gap < radius) {
      const normal = terrainNormal(p[0], p[2]);
      out.push({ depth: (radius - gap) * normal[1], normal, kind: "terrain", grip: 0.55 });
    }
    return out;
  }

  return { track, terrain, terrainHeight, locate, ray, contacts };
}
