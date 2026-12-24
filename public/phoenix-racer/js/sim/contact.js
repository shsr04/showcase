import { add, clamp, dot, len, mad, scale, sub } from "./vec.js";
import { SLAM_WAIT, applyImpulse, carAxes, inverseMass, takeBlow, velocityAt } from "./car.js";

const SPHERES = [1.25, 0, -1.25];
const RADIUS = 0.98;
const SLAM_HURT = 0.22;
const SLAM_LASTS = 0.45;

/** A slam that connects tears at the other hull, once per slam. `n` points at the victim. */
function slamHit(a, b, n, into) {
  if (!a.slamSide || a.slamWait < SLAM_WAIT - SLAM_LASTS || into < 2.5) return;
  if (dot(carAxes(a).right, n) * a.slamSide < 0.3) return;
  a.slamSide = 0;
  const weight = clamp(a.spec.mass / b.spec.mass, 0.6, 1.6);
  b.damage = Math.min(1, b.damage + SLAM_HURT * weight * Math.min(1, into / 7));
  b.slammedBy = a;
}

function touch(a, b, da, db) {
  const armA = scale(carAxes(a).forward, da);
  const armB = scale(carAxes(b).forward, db);
  const gap = sub(add(b.p, armB), add(a.p, armA));
  const dist = len(gap);
  if (dist >= RADIUS * 2 || dist < 1e-6) return;
  const n = scale(gap, 1 / dist);
  const depth = RADIUS * 2 - dist;
  const share = b.spec.mass / (a.spec.mass + b.spec.mass);
  a.p = mad(a.p, n, -depth * 0.4 * share);
  b.p = mad(b.p, n, depth * 0.4 * (1 - share));
  // Note: shorter arms keep a nudge from spinning a car around.
  const ra = scale(armA, 0.45);
  const rb = scale(armB, 0.45);
  const into = dot(sub(velocityAt(b, rb), velocityAt(a, ra)), n);
  if (into >= 0) return;
  const j = (-1.25 * into) / (inverseMass(a, ra, n) + inverseMass(b, rb, n));
  applyImpulse(a, ra, scale(n, -j));
  applyImpulse(b, rb, scale(n, j));
  slamHit(a, b, n, -into);
  slamHit(b, a, scale(n, -1), -into);
  for (const car of [a, b]) {
    car.impact = Math.max(car.impact, -into);
    takeBlow(car, j / car.spec.mass);
  }
}

/** Resolves contact between all cars. */
export function collideCars(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const d = sub(cars[i].p, cars[j].p);
      if (dot(d, d) > 26) continue;
      for (const da of SPHERES) for (const db of SPHERES) touch(cars[i], cars[j], da, db);
    }
  }
}

