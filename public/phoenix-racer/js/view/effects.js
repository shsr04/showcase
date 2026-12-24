import * as THREE from "three";
import { add, mad, scale } from "../sim/vec.js";
import { carAxes } from "../sim/car.js";
import { pointOn } from "../sim/track.js";

const COUNT = 700;
const MARKS = 900;

/** Sparks, dust, tyre marks and blob shadows. */
export function createEffects(scene, theme, textures) {
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 4);
  const size = new Float32Array(COUNT);
  const parts = [...Array(COUNT)].map(() => ({ life: 0 }));
  let next = 0;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("tint", new THREE.BufferAttribute(col, 4));
  geometry.setAttribute("size", new THREE.BufferAttribute(size, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { scale: { value: 600 } },
    vertexShader: `attribute vec4 tint; attribute float size; uniform float scale; varying vec4 c;
      void main() { c = tint; vec4 q = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = min(size * scale / max(0.1, -q.z), 90.0); gl_Position = projectionMatrix * q; }`,
    fragmentShader: `varying vec4 c; void main() { if (c.a < 0.01) discard;
      float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(c.rgb, c.a * smoothstep(1.0, 0.25, r)); }`,
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  function spawn(p, v, color, life, grow, gravity, start) {
    parts[next] = { p: [...p], v: [...v], color: new THREE.Color(color), life, full: life, grow, gravity, size: start };
    next = (next + 1) % COUNT;
  }
  const wide = (k) => [(Math.random() - 0.5) * k, (Math.random() - 0.5) * k, (Math.random() - 0.5) * k];

  const markPos = new Float32Array(MARKS * 12);
  const markGeometry = new THREE.BufferGeometry();
  markGeometry.setAttribute("position", new THREE.BufferAttribute(markPos, 3));
  markGeometry.setIndex([...Array(MARKS)].flatMap((_, i) => [0, 1, 2, 1, 3, 2].map((k) => k + i * 4)));
  const marks = new THREE.Mesh(markGeometry, new THREE.MeshBasicMaterial({
    color: 0x08070a, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3,
  }));
  marks.frustumCulled = false;
  scene.add(marks);
  let mark = 0;
  const trails = new WeakMap();

  const pools = new Map();
  const pool = (car, p, q) => {
    if (!pools.has(car)) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6, 15).rotateX(-Math.PI / 2).translate(0, -0.42, 9.5), new THREE.MeshBasicMaterial({
        map: textures.glow, color: new THREE.Color(0.3, 0.34, 0.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, polygonOffset: true, polygonOffsetFactor: -8,
      }));
      scene.add(mesh);
      pools.set(car, mesh);
    }
    const mesh = pools.get(car);
    mesh.visible = car.grounded > 1;
    mesh.position.set(...p);
    mesh.quaternion.set(...q);
  };

  const blobs = [];
  const blobGeometry = new THREE.PlaneGeometry(3, 5.4).rotateX(-Math.PI / 2);

  function shadow(i, car, p, surface) {
    blobs[i] ??= scene.add(new THREE.Mesh(blobGeometry, new THREE.MeshBasicMaterial({
      map: textures.blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
    }))) && scene.children[scene.children.length - 1];
    const blob = blobs[i];
    const at = surface.locate(p, car.s);
    const here = car.onRoad && at.frame.kind !== "jump";
    const ground = here ? pointOn(at.frame, at.x, 0.05) : [p[0], surface.terrainHeight(p[0], p[2]) + 0.12, p[2]];
    const up = here ? at.frame.up : [0, 1, 0];
    const height = here ? at.height : p[1] - ground[1];
    const { forward } = carAxes(car);
    blob.position.set(...ground);
    blob.up.set(...up);
    blob.lookAt(...add(ground, mad(forward, up, -(forward[0] * up[0] + forward[1] * up[1] + forward[2] * up[2]))));
    blob.material.opacity = Math.max(0, 1 - height / 14);
    blob.visible = height > -0.5 && height < 14;
  }

  return {
    react(event) {
      const { car } = event;
      if (event.kind === "hit") {
        const n = Math.min(26, 4 + event.force * 1.6);
        for (let i = 0; i < n; i++) spawn(add(car.p, wide(2)), add(scale(car.v, 0.55), wide(11)), i % 3 ? 0xff9a3a : 0xfff0d0, 0.3 + Math.random() * 0.4, 0, -14, 0.09);
      }
      if (event.kind === "wreck") {
        for (let i = 0; i < 70; i++) spawn(add(car.p, wide(2.4)), add(scale(car.v, 0.6), wide(20)), i % 3 ? 0xff7a22 : 0xfff0c0, 0.5 + Math.random() * 0.8, 0, -12, 0.14);
        for (let i = 0; i < 26; i++) spawn(add(car.p, wide(2)), add(scale(car.v, 0.4), add(wide(7), [0, 4, 0])), i % 2 ? 0xff5a14 : 0x2a272c, 0.6 + Math.random() * 0.9, 4, 1.5, 0.8);
      }
      if (event.kind === "land" && event.time > 0.5) {
        for (let i = 0; i < 18; i++) spawn(add(mad(car.p, carAxes(car).up, -0.4), wide(2.4)), add(scale(car.v, 0.35), wide(6)), theme.fog, 0.6, 1.6, 0.6, 0.3);
      }
    },
    update(race, poses, dt) {
      race.cars.forEach((car, i) => {
        shadow(i, car, poses[i].p, race.surface);
        pool(car, poses[i].p, poses[i].q);
        if (car.gone) {
          blobs[i].visible = false;
          pools.get(car).visible = false;
          return;
        }
        if (car.wrecked && Math.random() < dt * 45) {
          spawn(add(car.p, wide(1.4)), [car.v[0] * 0.6, 3 + Math.random() * 3, car.v[2] * 0.6], 0xff6a1a, 0.45, 1.6, 1, 0.5);
          spawn(add(car.p, wide(1.2)), [car.v[0] * 0.4, 4, car.v[2] * 0.4], 0x1c1a1e, 1.6, 2.6, 1, 0.6);
        }
        let trail = trails.get(car);
        if (!trail) trails.set(car, (trail = [null, null, null, null]));
        car.wheels.forEach((w, k) => {
          const hit = w.contact;
          const pace = Math.hypot(...car.v);
          if (!hit || dt === 0) return void (trail[k] = null);
          const { right, up } = carAxes(car);
          const at = mad(mad(mad(car.p, right, k % 2 ? 0.88 : -0.88), carAxes(car).forward, k < 2 ? 1.4 : -1.35), up, -0.15 - hit.dist + 0.05);
          if (hit.kind === "terrain" && pace > 8 && Math.random() < 0.35) spawn(at, add(scale(car.v, 0.3), [0, 1.6, 0]), theme.ground[0], 0.7, 2.2, -1, 0.3);
          if (k < 2 || w.slip < 0.24 || hit.kind !== "road") return void (trail[k] = null);
          if (Math.random() < 0.3) spawn(at, add(scale(car.v, 0.25), wide(1.2)), 0x3a3a42, 0.6, 2.6, 0.8, 0.3);
          const edge = [mad(at, right, -0.17), mad(at, right, 0.17)];
          const last = trail[k];
          if (last && Math.hypot(...last[0].map((v, n) => v - edge[0][n])) < 6) {
            markPos.set([...last[0], ...last[1], ...edge[0], ...edge[1]], mark * 12);
            mark = (mark + 1) % MARKS;
            markGeometry.attributes.position.needsUpdate = true;
          }
          trail[k] = edge;
        });
        if (car.damage > 0.6 && Math.random() < dt * 30 * car.damage) spawn(add(car.p, wide(0.6)), [car.v[0] * 0.5, 2 + car.v[1], car.v[2] * 0.5], 0x2a272c, 0.9, 1.8, 1, 0.3);
      });
      parts.forEach((q, i) => {
        if (q.life > 0) {
          q.life -= dt;
          q.v[1] += q.gravity * dt;
          q.p = mad(q.p, q.v, dt);
          q.size += q.grow * dt;
          pos.set(q.p, i * 3);
          col.set([q.color.r, q.color.g, q.color.b, Math.max(0, q.life / q.full) * (q.grow ? 0.45 : 1)], i * 4);
          size[i] = q.size;
        } else col[i * 4 + 3] = 0;
      });
      for (const name of ["position", "tint", "size"]) geometry.attributes[name].needsUpdate = true;
    },
    resize(height) {
      material.uniforms.scale.value = height;
    },
  };
}

