import * as THREE from "three";

/** Building blocks for car bodies. All results are plain triangle lists. */

const fromPoints = (pos) => new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));

function plain(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  return fromPoints(Array.from(g.attributes.position.array));
}

/** One cross-section: half width, bottom, shoulder, top, half roof, sideways shift. */
export const sec = (z, w, b, s, t, r, x = 0) => {
  const belt = b + (s - b) * 0.35;
  return [[x - w * 0.78, b, z], [x - w, belt, z], [x - w * 0.94, s, z], [x - r, t, z], [x + r, t, z], [x + w * 0.94, s, z], [x + w, belt, z], [x + w * 0.78, b, z]];
};

/** Skin stretched over cross-sections with the same number of points. */
export function hull(...rings) {
  const pos = [];
  const n = rings[0].length;
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let k = 0; k < n; k++) {
      const next = (k + 1) % n;
      tri(rings[i][k], rings[i][next], rings[i + 1][k]);
      tri(rings[i][next], rings[i + 1][next], rings[i + 1][k]);
    }
  }
  const [first, last] = [rings[0], rings[rings.length - 1]];
  for (let k = 1; k + 1 < n; k++) {
    tri(first[0], first[k + 1], first[k]);
    tri(last[0], last[k], last[k + 1]);
  }
  return fromPoints(pos);
}

/** Flat armor cut from an outline. Views: side [z, y], top [x, z], front [x, y]. */
export function cut(outline, thick, view = "side", at = [0, 0, 0]) {
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(...p)));
  const g = plain(new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false }).translate(0, 0, -thick / 2));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [a, b, t] = [p.getX(i), p.getY(i), p.getZ(i)];
    if (view === "side") p.setXYZ(i, t, b, a);
    if (view === "top") p.setXYZ(i, a, t, b);
  }
  return g.translate(...at);
}

export const block = (w, h, d, x, y, z, turn = [0, 0, 0]) =>
  plain(new THREE.BoxGeometry(w, h, d).rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]).translate(x, y, z));

/** Round part along the car. The first radius is the rear end. */
export const drum = (rear, front, length, x, y, z, seg = 10, open = false) =>
  plain(new THREE.CylinderGeometry(front, rear, length, seg, 1, open).rotateX(Math.PI / 2).translate(x, y, z));

export const post = (low, high, height, x, y, z, seg = 7) =>
  plain(new THREE.CylinderGeometry(high, low, height, seg).translate(x, y, z));

export const ring = (radius, thick, x, y, z, seg = 14) =>
  plain(new THREE.TorusGeometry(radius, thick, 5, seg).translate(x, y, z));

export const ball = (radius, x, y, z, stretch = [1, 1, 1]) =>
  plain(new THREE.IcosahedronGeometry(radius, 1).scale(...stretch).translate(x, y, z));

export function pipe(points, radius, seg = 10) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return plain(new THREE.TubeGeometry(curve, seg, radius, 5));
}

/** Curved guard over a wheel, angles in degrees from the front. */
export function guard(x, y, z, radius, width, from, to, thick = 0.07) {
  const rings = [];
  for (let i = 0; i <= 6; i++) {
    const a = ((from + ((to - from) * i) / 6) * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const [o, n] = [radius + thick, radius];
    rings.push([
      [x - width / 2, y + s * n, z + c * n], [x - width / 2, y + s * (o - 0.03), z + c * (o - 0.03)], [x - width * 0.3, y + s * o, z + c * o],
      [x + width * 0.3, y + s * o, z + c * o], [x + width / 2, y + s * (o - 0.03), z + c * (o - 0.03)], [x + width / 2, y + s * n, z + c * n],
    ]);
  }
  return hull(...rings);
}

export const flip = (g) => g.clone().scale(-1, 1, 1);
export const both = (g) => [g, flip(g)];

/** Smooth across soft edges, sharp across hard ones. */
export function crease(geometry, limit = 0.72) {
  const p = geometry.attributes.position.array;
  const faces = [];
  const shared = new Map();
  const key = (i) => `${Math.round(p[i] * 500)},${Math.round(p[i + 1] * 500)},${Math.round(p[i + 2] * 500)}`;
  for (let i = 0; i < p.length; i += 9) {
    const a = new THREE.Vector3(p[i], p[i + 1], p[i + 2]);
    const n = new THREE.Vector3(p[i + 3], p[i + 4], p[i + 5]).sub(a).cross(new THREE.Vector3(p[i + 6], p[i + 7], p[i + 8]).sub(a));
    const face = { n, unit: n.clone().normalize() };
    faces.push(face);
    for (const k of [i, i + 3, i + 6]) shared.set(key(k), [...(shared.get(key(k)) ?? []), face]);
  }
  const out = new Float32Array(p.length);
  const sum = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 3) {
    const own = faces[Math.floor(i / 9)].unit;
    sum.set(0, 0, 0);
    for (const f of shared.get(key(i))) if (f.unit.dot(own) > limit) sum.add(f.n);
    (sum.lengthSq() ? sum.normalize() : sum.copy(own)).toArray(out, i);
  }
  return geometry.setAttribute("normal", new THREE.BufferAttribute(out, 3));
}

/** Joins parts into one mesh. `map(point, face)` returns the texture position. */
export function join(parts, map) {
  const pos = [];
  const normal = [];
  const uv = [];
  for (const part of parts) {
    const g = crease(part);
    const p = g.attributes.position.array;
    pos.push(...p);
    normal.push(...g.attributes.normal.array);
    if (!map) continue;
    for (let i = 0; i < p.length; i += 9) {
      const corners = [0, 3, 6].map((k) => [p[i + k], p[i + k + 1], p[i + k + 2]]);
      const [a, b, c] = corners;
      const [e, f] = [b.map((v, k) => v - a[k]), c.map((v, k) => v - a[k])];
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      const l = Math.hypot(...n) || 1;
      const mid = a.map((v, k) => (v + b[k] + c[k]) / 3);
      for (const q of corners) uv.push(...map(q, n.map((v) => Math.abs(v) / l), mid));
    }
  }
  const g = fromPoints(pos);
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  if (map) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
