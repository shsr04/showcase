import * as THREE from "three";

/**
 * Adds an upright tower with a polygon footprint to a mesher.
 * `rx` and `rz` are half sizes, `top` shrinks the upper end,
 * `tile` is the size of one texture tile in metres.
 */
export function prism(mesh, { x, y, z, rx, rz = rx, h, top = 1, n = 4, turn = 0, lean = [0, 0] }, tile, paint) {
  const reach = 1 / Math.cos(Math.PI / n);
  const corner = (k, up) => {
    const a = ((k + 0.5) / n) * Math.PI * 2;
    const s = reach * (up ? top : 1);
    const [a1, b1] = [Math.cos(a) * rx * s, Math.sin(a) * rz * s];
    return [x + a1 * Math.cos(turn) - b1 * Math.sin(turn) + (up ? lean[0] : 0), y + (up ? h : 0), z + a1 * Math.sin(turn) + b1 * Math.cos(turn) + (up ? lean[1] : 0)];
  };
  let run = 0;
  for (let k = 0; k < n; k++) {
    const [a, b, c, d] = [corner(k, 0), corner(k + 1, 0), corner(k, 1), corner(k + 1, 1)];
    const wide = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const mid = ((k + 1) / n) * Math.PI * 2 + turn;
    const normal = [Math.cos(mid), 0, Math.sin(mid)];
    const [low, high] = [paint(normal, 0), paint(normal, 1)];
    const at = [run / tile, (run + wide) / tile, h / tile];
    mesh.quad(mesh.vertex(a, at[0], 0, ...low), mesh.vertex(b, at[1], 0, ...low), mesh.vertex(c, at[0], at[2], ...high), mesh.vertex(d, at[1], at[2], ...high));
    run += wide;
  }
  const roof = paint([0, 1, 0], 1);
  const flat = (p) => mesh.vertex(p, 0.02, 0.02, roof[0], roof[1] * 0.6);
  const centre = flat([x + lean[0], y + h, z + lean[1]]);
  for (let k = 0; k < n; k++) {
    const next = flat(corner(k + 1, 1));
    mesh.quad(centre, flat(corner(k, 1)), next, next);
  }
}

/** Uneven boulder with smooth shading and even texture density. */
export function boulder(random, rough = 0.34) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const moved = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 50)).join();
    if (!moved.has(key)) moved.set(key, 1 - rough + random() * rough * 2);
    const k = moved.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
    uv.setXY(i, p.getX(i) * 0.8 + p.getZ(i) * 0.5, p.getY(i) * 0.8 + p.getZ(i) * 0.3);
  }
  g.computeVertexNormals();
  return g;
}

/** Jagged crystal or shard that leans a little. */
export function shard(random, n = 6) {
  const pos = [];
  const uv = [];
  const rings = [0, 0.45, 0.78].map((y, i) => [...Array(n)].map((_, k) => {
    const a = (k / n) * Math.PI * 2;
    const r = [1, 0.8, 0.5][i] * (0.75 + random() * 0.5);
    return [Math.cos(a) * r, y + (i ? (random() - 0.5) * 0.16 : 0), Math.sin(a) * r];
  }));
  const tip = [(random() - 0.5) * 0.4, 1, (random() - 0.5) * 0.4];
  const tri = (...corners) => corners.forEach(([p, u]) => {
    pos.push(...p);
    uv.push(u / 3, p[1] * 2);
  });
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    for (let i = 0; i < 2; i++) {
      tri([rings[i][k], k], [rings[i + 1][k], k], [rings[i][next], k + 1]);
      tri([rings[i][next], k + 1], [rings[i + 1][k], k], [rings[i + 1][next], k + 1]);
    }
    tri([rings[2][k], k], [tip, k + 0.5], [rings[2][next], k + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Bent, tapered tube, for bones, tusks and stalks. Radii belong to the points. */
export function horn(points, radii, sides = 6) {
  const pos = [];
  const uv = [];
  const at = (i) => new THREE.Vector3(...points[Math.min(points.length - 1, Math.max(0, i))]);
  const rings = points.map((_, i) => {
    const dir = at(i + 1).sub(at(i - 1)).normalize();
    const side = new THREE.Vector3(0, 0, 1).cross(dir);
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);
    side.normalize();
    const other = dir.clone().cross(side);
    return [...Array(sides + 1)].map((_, k) => {
      const a = (k / sides) * Math.PI * 2;
      return at(i).addScaledVector(side, Math.cos(a) * radii[i]).addScaledVector(other, Math.sin(a) * radii[i]).toArray();
    });
  });
  const put = (i, k) => {
    pos.push(...rings[i][k]);
    uv.push(k / sides, i / 2);
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let k = 0; k < sides; k++) for (const [a, b] of [[i, k], [i, k + 1], [i + 1, k], [i, k + 1], [i + 1, k + 1], [i + 1, k]]) put(a, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
