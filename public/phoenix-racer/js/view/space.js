import * as THREE from "three";
import { norm, rng } from "../sim/vec.js";
import { fbm } from "./pixels.js";

/** Stars all around. Something below the horizon usually hides the lower half. */
export function stars(count) {
  const random = rng(77);
  const pos = [];
  for (let i = 0; i < count; i++) {
    const turn = random() * Math.PI * 2;
    const rise = random() * 1.9 - 0.4;
    pos.push(2050 * Math.cos(rise) * Math.cos(turn), 2050 * Math.sin(rise), 2050 * Math.cos(rise) * Math.sin(turn));
  }
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const points = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xd8efff, size: 1.8, sizeAttenuation: false, fog: false, depthWrite: false }));
  points.renderOrder = -3;
  return points;
}

/** Gamma Thetys-3 from above: a burnt day side, a dark side with city lights, and the line between them. */
export function planet(sun) {
  const [radius, below, cap] = [1900, 2010, 0.62];
  const wide = Math.sin(cap) * radius;
  const group = new THREE.Group();
  const day = norm([sun[0], 0, sun[2]]);
  const size = 900;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  const image = g.createImageData(size, size);
  const [land, fine, towns] = [fbm(301, 5, 5), fbm(302, 30, 3), fbm(305, 11, 3)];
  const random = rng(303);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size];
      const ground = land(u, v) * 0.75 + fine(u, v) * 0.3;
      const light = ((u - 0.5) * 2 * wide * day[0] + (0.5 - v) * 2 * wide * day[2]) / radius + (ground - 0.5) * 0.07;
      const lit = Math.min(1, Math.max(0, light * 5 + 0.1));
      const line = Math.exp(-((light / 0.025) ** 2));
      const dark = Math.max(0, 1 - lit * 4);
      const town = Math.max(0, towns(u, v) - 0.5) * dark;
      const lamp = random() < town * 1.3 ? 0.4 + random() * 0.6 : 0;
      const k = (y * size + x) * 4;
      const tone = 0.16 + ground * 0.75;
      image.data[k] = 255 * (0.86 * lit * tone + line * 0.75 + lamp + dark * ground * 0.05 + town * 0.35);
      image.data[k + 1] = 255 * (0.45 * lit * tone + line * 0.24 + lamp * 0.72 + dark * ground * 0.1 + town * 0.18);
      image.data[k + 2] = 255 * (0.24 * lit * tone + line * 0.06 + lamp * 0.38 + dark * ground * 0.17 + town * 0.05);
      image.data[k + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const shape = new THREE.SphereGeometry(radius, 96, 40, 0, Math.PI * 2, 0, cap);
  const p = shape.attributes.position;
  for (let i = 0; i < p.count; i++) shape.attributes.uv.setXY(i, 0.5 + p.getX(i) / wide / 2, 0.5 + p.getZ(i) / wide / 2);
  const ball = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ map, fog: false, depthWrite: false }));
  ball.renderOrder = -1.5;
  group.add(ball);
  // Note: thin shells fade out above the edge like air.
  for (let i = 0; i < 10; i++) {
    const glow = new THREE.Color(0.1, 0.42, 1).multiplyScalar(0.75 * (1 - i / 10) ** 2.2);
    const air = new THREE.Mesh(new THREE.SphereGeometry(radius * (1.001 + i * 0.0022), 96, 24, 0, Math.PI * 2, 0, cap), new THREE.MeshBasicMaterial({ color: glow, side: THREE.BackSide, fog: false, depthWrite: false }));
    air.renderOrder = -1.6 - i * 0.05;
    group.add(air);
  }
  group.position.y = -below;
  return group;
}
