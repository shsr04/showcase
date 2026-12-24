import * as THREE from "three";

const BOX = [44, 22, 44];

/** Embers, rain or snow that stretch into streaks at speed. */
export function createWeather(scene, { color, count, fall, drift, length }) {
  const points = [...Array(count)].map(() => BOX.map((b) => (Math.random() - 0.5) * 2 * b));
  const pos = new Float32Array(count * 6);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  scene.add(lines);
  let clock = 0;
  return {
    update(eye, velocity, dt) {
      clock += dt;
      const own = [Math.sin(clock * 0.7) * drift, -fall, Math.cos(clock * 0.5) * drift];
      points.forEach((p, i) => {
        for (let k = 0; k < 3; k++) {
          p[k] += own[k] * dt;
          // Note: wrapping around the camera keeps the air filled at any speed.
          const d = p[k] - eye[k];
          if (Math.abs(d) > BOX[k]) p[k] = eye[k] + ((((d + BOX[k]) % (2 * BOX[k])) + 2 * BOX[k]) % (2 * BOX[k])) - BOX[k];
          pos[i * 6 + k] = p[k];
          pos[i * 6 + 3 + k] = p[k] + (velocity[k] - own[k]) * length + (k === 1 ? 0.04 : 0);
        }
      });
      geometry.attributes.position.needsUpdate = true;
    },
  };
}
