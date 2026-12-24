import { lerp, qnorm } from "./vec.js";

const RATE = 10;
const round = (v) => Math.round(v * 1000) / 1000;

/** Records a lap as flat rows of position and rotation. */
export function createRecorder() {
  let rows = [];
  return {
    push(clock, car) {
      if (clock * RATE >= rows.length - 1e-6) rows.push([...car.p, ...car.q].map(round));
    },
    finish() {
      const out = rows;
      rows = [];
      return out;
    },
  };
}

function bend(a, b, c, d, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (3 * b - a - 3 * c + d) * u3);
}

/** Pose of a recorded lap at a given time, or null without a recording. */
export function ghostAt(ghost, clock) {
  if (!ghost?.length) return null;
  const last = ghost.length - 1;
  const k = Math.min(Math.max(clock * RATE, 0), last);
  const i = Math.min(Math.floor(k), Math.max(0, last - 1));
  const u = k - i;
  const mirror = (edge, inner) => edge.map((v, n) => 2 * v - inner[n]);
  const row = (j) => {
    if (j < 0) return mirror(ghost[0], ghost[Math.min(1, last)]);
    if (j > last) return mirror(ghost[last], ghost[Math.max(0, last - 1)]);
    return ghost[j];
  };
  const [a, b, c, d] = [row(i - 1), row(i), row(i + 1), row(i + 2)];
  const p = [0, 1, 2].map((n) => bend(a[n], b[n], c[n], d[n], u));
  const qa = b.slice(3);
  let qb = c.slice(3);
  if (qa.reduce((n, v, j) => n + v * qb[j], 0) < 0) qb = qb.map((v) => -v);
  const [x, y, z] = lerp(qa, qb, u);
  return { p, q: qnorm([x, y, z, qa[3] + (qb[3] - qa[3]) * u]) };
}
