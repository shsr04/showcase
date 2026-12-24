import * as THREE from "three";
import { dot, norm, rng } from "../sim/vec.js";
import { pointOn } from "../sim/track.js";
import { mesher } from "./trackmesh.js";
import { boulder, prism } from "./solids.js";

/** Free places beside the road, never closer than `gap` to any part of it. */
export function spots(track, surface, seed, count, gap, reach) {
  const random = rng(seed);
  const out = [];
  for (let tries = 0; out.length < count && tries < count * 12; tries++) {
    const m = track.samples[Math.floor(random() * track.samples.length)];
    const side = random() < 0.5 ? -1 : 1;
    const x = side * (m.width / 2 + gap + random() ** 1.6 * reach);
    const p = pointOn(m, x, 0);
    let free = true;
    for (let i = 0; i < track.samples.length && free; i += 5) {
      const q = track.samples[i];
      free = Math.hypot(q.p[0] - p[0], q.p[2] - p[2]) > q.width / 2 + gap;
    }
    if (free) out.push({ x: p[0], z: p[2], y: surface.terrainHeight(p[0], p[2]), road: m.p[1], r: random(), r2: random(), turn: random() * 6.28 });
  }
  return out;
}

export function scatter(group, places, geometry, material, shape) {
  if (!places.length) return;
  const mesh = new THREE.InstancedMesh(geometry, material, places.length);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  places.forEach((spot, i) => {
    dummy.position.set(spot.x, spot.y, spot.z);
    dummy.rotation.set(0, spot.turn, 0);
    dummy.scale.set(1, 1, 1);
    const c = shape(dummy, spot);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (typeof c === "number") mesh.setColorAt(i, tint.setHex(c));
  });
  mesh.computeBoundingSphere();
  group.add(mesh);
}

export const block = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

export function boulders(group, places, theme, textures, size) {
  const random = rng(33);
  const stone = new THREE.MeshLambertMaterial({ map: textures.rock, color: theme.rock });
  for (let k = 0; k < 3; k++) {
    scatter(group, places.filter((_, i) => i % 3 === k), boulder(random), stone, (o, r) => {
      const s = size(r);
      o.scale.set(s * (0.8 + r.r2 * 0.7), s * (0.5 + r.r * 0.6), s);
      o.position.y -= s * 0.12;
    });
  }
}

/** City blocks with setbacks, roof machinery and wall signs. */
export function city(group, track, surface, theme, textures) {
  const random = rng(44);
  const walls = textures.facades.map(() => mesher());
  const metal = mesher();
  const boards = textures.signs.map(() => mesher());
  const tint = [0xf0f2ff, 0xffeee4, 0xe4fbff];
  for (const r of spots(track, surface, 4, 240, 12, 90)) {
    const style = Math.floor(random() * walls.length);
    const mesh = walls[style];
    const turn = Math.round(r.turn) * 0.8;
    const paint = (normal, up) => [tint[style], (0.85 + 0.45 * Math.max(0, normal[0] * -0.6 + normal[2] * 0.7) + (normal[1] ? 0.1 : 0)) * (0.75 + up * 0.5)];
    const n = random() < 0.2 ? 8 : random() < 0.15 ? 6 : 4;
    let [rx, rz, y] = [5 + r.r * 5, 5 + r.r2 * 5, r.y - 3];
    const floors = 1 + Math.floor(random() * 3);
    const total = 16 + r.r2 ** 2 * 62;
    for (let k = 0; k < floors; k++) {
      const h = Math.max(8, Math.round(((total / floors) * (1.2 - k * 0.2)) / 4) * 4);
      prism(mesh, { x: r.x, y, z: r.z, rx, rz, h, n, turn, top: random() < 0.25 ? 0.86 : 1 }, 16, paint);
      y += h;
      prism(metal, { x: r.x, y: y - 0.4, z: r.z, rx: rx + 0.5, rz: rz + 0.5, h: 1, n, turn }, 6, (normal, up) => [theme.wall, 0.7 + up * 0.4]);
      rx *= 0.6 + random() * 0.2;
      rz *= 0.6 + random() * 0.2;
    }
    const steel = (normal, up) => [theme.wall, 0.55 + 0.3 * Math.max(0, normal[2]) + up * 0.2];
    prism(metal, { x: r.x + rx * 0.4, y, z: r.z, rx: 1.4, h: 3 + random() * 3, n: 8, turn }, 6, steel);
    prism(metal, { x: r.x - rx * 0.4, y, z: r.z - rz * 0.3, rx: 0.16, h: 7 + random() * 12, n: 4, top: 0.3 }, 6, steel);
    if (random() < 0.5) {
      // Note: a tall board that sticks out from the wall, as on a crowded street.
      const [c, d] = [Math.cos(turn), Math.sin(turn)];
      const [near, far, low] = [5 + r.r * 5, 9 + r.r * 5, r.y + 5 + random() * 8];
      const spot = (out, up) => [r.x + c * out, low + up, r.z + d * out];
      const board = boards[Math.floor(random() * boards.length)];
      const corners = [[near, 0, 0, 0], [far, 0, 0, 1], [near, 8, 1, 0], [far, 8, 1, 1]];
      board.quad(...corners.map(([out, up, u, v]) => board.vertex(spot(out, up), u, v, 0xffffff, 1.5)));
    }
  }
  const unlit = (map) => new THREE.MeshBasicMaterial({ map, vertexColors: true, side: THREE.DoubleSide });
  walls.forEach((m, i) => group.add(m.build(unlit(textures.facades[i]))));
  boards.forEach((m, i) => group.add(m.build(unlit(textures.signs[i]))));
  group.add(metal.build(unlit(textures.panel)));
}

/** Rusting plants beside the road: tanks, stacks and pipes. */
export function plants(group, track, surface, theme, textures, seed, count, flame = 9) {
  const random = rng(seed);
  const metal = mesher();
  const lights = [];
  const sun = norm(theme.sun.dir);
  const paint = (normal, up) => [theme.wall, theme.ambient * 0.9 + theme.sunlight * Math.max(0, dot(normal, sun)) + up * 0.12];
  for (const r of spots(track, surface, seed, count, 16, 80)) {
    const put = (dx, dz, options) => prism(metal, { x: r.x + dx, y: r.y - 3, z: r.z + dz, turn: r.turn, ...options }, 8, paint);
    const tank = 4 + r.r * 4;
    put(0, 0, { rx: tank, h: 9 + r.r2 * 9, n: 10 });
    put(0, 0, { rx: tank * 0.7, y: r.y + 6 + r.r2 * 9, h: 3, n: 10, top: 0.4 });
    const high = 22 + random() * 26;
    put(tank + 3, 1, { rx: 1.6, h: high, n: 8, top: 0.7 });
    put(tank + 3, 1, { rx: 2, y: r.y + high - 5, h: 1.4, n: 8 });
    if (random() < 0.6) put(-tank - 4, 2, { rx: 3.2, rz: 5, h: 6 + random() * 9 });
    if (random() < 0.5) put(tank + 7, -2, { rx: 1.2, h: high * 0.7, n: 8, top: 0.7, lean: [4 * random(), 0] });
    lights.push(r.x + tank + 3, r.y + high - 1.5, r.z + 1);
  }
  group.add(metal.build(new THREE.MeshBasicMaterial({ map: textures.panel, vertexColors: true, side: THREE.DoubleSide })));
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(lights, 3));
  group.add(new THREE.Points(g, new THREE.PointsMaterial({ map: textures.glow, color: theme.lamp, size: flame, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
}
