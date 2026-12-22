import * as T from "./vendor/three.module.js";
const geometry = new Map();
export function shell(w, h, d) {
  const key = [w, h, d].join();
  if (geometry.has(key)) return geometry.get(key);
  const radius = Math.min(0.006, w * 0.11, h * 0.11, d * 0.21);
  const g = new T.BoxGeometry(w, h, d, 5, 5, 5),
    { position: p, normal: n } = g.attributes;
  const size = new T.Vector3(w, h, d).multiplyScalar(0.5);
  const core = size.clone().subScalar(radius);
  const point = new T.Vector3(),
    center = new T.Vector3();
  for (let i = 0; i < p.count; i++) {
    point.fromBufferAttribute(p, i);
    for (const k of ["x", "y", "z"])
      point[k] =
        Math.sign(point[k]) *
        (core[k] + (radius * (Math.abs(point[k]) / size[k] - 0.2)) / 0.8);
    center.copy(point).clamp(core.clone().negate(), core);
    point.sub(center).normalize();
    n.setXYZ(i, ...point);
    point.multiplyScalar(radius).add(center);
    p.setXYZ(i, ...point);
  }
  geometry.set(key, g);
  return g;
}
const grain = new Uint8Array(256 * 256 * 4);
for (let i = 0; i < grain.length; i += 4) {
  const v = 205 + Math.random() * 50;
  grain.set([v, v, v, 255], i);
}
const texture = new T.DataTexture(grain, 256, 256);
texture.wrapS = texture.wrapT = T.RepeatWrapping;
texture.minFilter = T.LinearMipmapLinearFilter;
texture.magFilter = T.LinearFilter;
texture.generateMipmaps = true;
texture.needsUpdate = true;
export function finish(c) {
  return new T.MeshStandardMaterial({
    color: c,
    map: texture,
    roughness: 0.48,
    metalness: 0.12,
    bumpMap: texture,
    bumpScale: 0.001,
  });
}
