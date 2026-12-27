/**
 * Geometry of the Warp Riot table.
 * Units: the playfield is 500 wide and 1000 long, y grows toward the player.
 */

export const BALL_R = 11.5;
export const ARC = { x: 251, y: 251, r: 231 };
export const PLUNGER = { x: 461, y: 930 };
export const DOCK = { x: 230, y: 388 };

const rad = (deg) => (deg * Math.PI) / 180;
const mirror = (x) => 460 - x;

const seg = (x1, y1, x2, y2, extra = {}) => ({
  shape: "seg", x1, y1, x2, y2, r: 4, e: 0.42, kind: "wall", ...extra,
});
const arc = (x, y, r, from, to, extra = {}) => ({
  shape: "arc", x, y, R: r, from: rad(from), to: rad(to), r: 4, e: 0.3, kind: "wall", ...extra,
});
const post = (x, y, r, extra = {}) => ({ shape: "circle", x, y, r, e: 0.6, kind: "post", ...extra });

/** Draws a run of connected wall segments. */
const run = (points, extra) =>
  points.slice(1).map((p, i) => seg(points[i][0], points[i][1], p[0], p[1], extra));

/** Returns the parts that exist once per side, mirrored for the right one. */
function side(name, m) {
  const flip = (points) => points.map(([x, y]) => [m(x), y]);
  const S = name === "L" ? 1 : -1;
  const sling = flip([[92, 716], [92, 786], [136, 815]]);
  return [
    ...run(flip([[50, 706], [50, 804], [136, 860]]), { kind: "guide" }),
    ...run(sling, { kind: "slingwall" }),
    seg(m(92), 716, m(136), 815, { kind: "sling", id: `sling${name}`, e: 0.5 }),
    ...run(flip([[20, 508], [48, 540]]), { kind: "block" }),
    ...run(flip([[48, 640], [20, 680]]), { kind: "block" }),
    ...[0, 1, 2].map((i) =>
      seg(m(48), 542 + i * 33, m(48), 571 + i * 33, { kind: "target", id: `target${name}${i}`, r: 5, e: 0.5, face: S })),
    ...run(flip([[103, 458], [103, 384], [125, 358], [147, 384], [147, 458]]), { kind: "ramp" }),
  ];
}

export const COLLIDERS = [
  // Note: outer cabinet.
  arc(ARC.x, ARC.y, ARC.r + 4, 180, 360, { kind: "rim" }),
  seg(16, 251, 16, 1010, { kind: "rim" }),
  seg(486, 251, 486, 1010, { kind: "rim" }),
  seg(442, 304, 442, 1010, { kind: "divider" }),
  // Note: orbit guides.
  arc(ARC.x, ARC.y, 187, 180, 236, { kind: "guide" }),
  arc(ARC.x, ARC.y, 187, 304, 316, { kind: "guide" }),
  seg(64, 251, 64, 430, { kind: "guide" }),
  seg(396, 335, 396, 430, { kind: "guide" }),
  seg(444, 300, 482, 232, { kind: "gate", id: "gate", oneWay: true, r: 2, e: 0.2 }),
  // Note: top lanes.
  ...[191, 231, 271, 311].map((x) => seg(x, 112, x, 146, { kind: "lane", r: 4.5 })),
  // Note: novas.
  post(195, 222, 25, { kind: "bumper", id: "bumper0" }),
  post(307, 222, 25, { kind: "bumper", id: "bumper1" }),
  post(251, 290, 25, { kind: "bumper", id: "bumper2" }),
  // Note: black hole housing and its shield of drop targets.
  ...run([[190, 432], [190, 392], [230, 352], [270, 392], [270, 432]], { kind: "dock", e: 0.25 }),
  ...[0, 1, 2].map((i) =>
    seg(198 + i * 24, 436, 214 + i * 24, 436, { kind: "drop", id: `drop${i}`, r: 5, e: 0.4 })),
  ...side("L", (x) => x),
  ...side("R", mirror),
];

export const FLIPPERS = [
  { id: "L", x: 142, y: 868, len: 77, r0: 10, r1: 6, rest: rad(29), up: rad(-27), dir: 1 },
  { id: "R", x: 318, y: 868, len: 77, r0: 10, r1: 6, rest: rad(180 - 29), up: rad(180 + 27), dir: -1 },
];

/** Sensors report a ball once each time it enters. */
export const SENSORS = [
  { id: "lane0", x: 211, y: 130, r: 13 },
  { id: "lane1", x: 251, y: 130, r: 13 },
  { id: "lane2", x: 291, y: 130, r: 13 },
  { id: "inL", x: 73, y: 762, r: 14 },
  { id: "inR", x: 387, y: 762, r: 14 },
  { id: "outL", x: 36, y: 810, r: 16 },
  { id: "outR", x: 424, y: 810, r: 16 },
  { id: "orbitL", x: 53, y: 190, r: 22 },
  { id: "orbitR", x: 418, y: 345, r: 20 },
  { id: "field", x: 230, y: 560, r: 210 },
];

export const SPINNERS = [
  { id: "spinL", x: 42, y: 350, w: 36 },
  { id: "spinR", x: 419, y: 385, w: 36 },
];

/** Shots worth aiming for: the flippers help a near miss a little. */
export const SHOTS = [[418, 440], [335, 446], [230, 436], [125, 446], [42, 440]];

/** Elevated wire rails: points are [x, y, height]. */
function rail(id, m) {
  const control = [
    [125, 446, 0], [125, 410, 18], [125, 370, 40], [125, 325, 58], [122, 285, 64], [106, 256, 66],
    [80, 250, 66], [56, 268, 64], [46, 305, 62], [44, 380, 57], [44, 470, 50], [46, 560, 41],
    [56, 630, 30], [68, 680, 17], [73, 716, 4],
  ];
  const points = smooth(control.map(([x, y, z]) => [m(x), y, z]), 8);
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    lengths.push(lengths[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  return { id, points, lengths, total: lengths[lengths.length - 1], mouth: { x: m(125), y: 446, w: 18 } };
}

/** Catmull-Rom subdivision. */
function smooth(p, steps) {
  const out = [];
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(p.length - 1, i + 2)]];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push(b.map((_, n) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t +
        (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t +
        (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t)));
    }
  }
  out.push(p[p.length - 1]);
  return out;
}

export const RAILS = [rail("rampL", (x) => x), rail("rampR", mirror)];

/** Position and unit direction at a distance along a rail. */
export function railAt(path, s) {
  const { points, lengths } = path;
  let lo = 0;
  let hi = lengths.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lengths[mid] <= s) lo = mid;
    else hi = mid;
  }
  const span = lengths[hi] - lengths[lo];
  const t = Math.max(0, Math.min(1, (s - lengths[lo]) / span));
  const [a, b] = [points[lo], points[hi]];
  const lerp = (n) => a[n] + (b[n] - a[n]) * t;
  return {
    x: lerp(0), y: lerp(1), z: lerp(2),
    tx: (b[0] - a[0]) / span, ty: (b[1] - a[1]) / span, tz: (b[2] - a[2]) / span,
  };
}
