import { add, clamp, cross, dot, flatten, len, lerp, mad, norm, scale, smooth, sub } from "./vec.js";

const WORLD_UP = [0, 1, 0];
const SPACING = 1;
const RAMP_LENGTH = 60;
const RAMP_HEIGHT = 2.4;
/** Largest tilt of a normal curve in radians. Nodes with `bank` go beyond it. */
const BANK = 0.5;
/** Metres behind a gap in which cars may still be in the air. */
const FLIGHT = 150;
const STRETCH = [1.5, 1.2, 1.5];
const LOOP_STRETCH = 1.4;

/** Points of a vertical loop that starts and ends level and shifts sideways. */
function loopPoints(node) {
  const n = Math.ceil(node.length * 4);
  const ds = node.length / n;
  const dir = norm([node.dir[0], 0, node.dir[1]]);
  const side = cross(dir, WORLD_UP);
  const out = [];
  let along = 0;
  let height = 0;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const pitch = 2 * Math.PI * u - Math.sin(2 * Math.PI * u);
    const shift = node.shift * smooth((u - 0.2) / 0.6);
    const p = add(node.p, add(scale(dir, along), scale(side, shift)));
    p[1] += height;
    const up = add(scale(dir, -Math.sin(pitch)), scale(WORLD_UP, Math.cos(pitch)));
    out.push({ p, up });
    along += Math.cos(pitch) * ds;
    height += Math.sin(pitch) * ds;
  }
  return out;
}

/** Points of a corkscrew: the road winds around a level axis above it. */
function rollPoints(node) {
  const n = Math.ceil(node.length * 4);
  const dir = norm([node.dir[0], 0, node.dir[1]]);
  const side = cross(dir, WORLD_UP);
  // Note: the turn starts and ends softly, so the road runs straight into it.
  const pace = [...Array(n)].map((_, i) => smooth((i + 0.5) / n / 0.3) * smooth((1 - (i + 0.5) / n) / 0.3));
  const whole = pace.reduce((a, b) => a + b, 0);
  const out = [];
  let turned = 0;
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * (node.turns ?? 1) * turned) / whole;
    const [lift, shift] = [node.radius * (1 - Math.cos(a)), node.radius * Math.sin(a) * node.roll];
    const p = add(node.p, add(scale(dir, (node.length * i) / n), add(scale(WORLD_UP, lift), scale(side, shift))));
    out.push({ p, up: add(scale(WORLD_UP, Math.cos(a)), scale(side, -Math.sin(a) * node.roll)), roll: true });
    turned += pace[i] ?? 0;
  }
  return out;
}

function densePoints(data) {
  const nodes = data.nodes.map((n) => ({
    kind: "road",
    width: data.width,
    ...n,
    p: n.p.map((v, i) => v * STRETCH[i]),
    length: (n.length ?? 0) * (n.roll ? 1 : LOOP_STRETCH),
  }));
  for (const n of nodes) {
    n.loop = n.kind !== "loop" ? null : n.roll ? rollPoints(n) : loopPoints(n);
    n.exit = n.loop ? n.loop[n.loop.length - 1].p : n.p;
  }
  const at = (i) => nodes[(i + nodes.length) % nodes.length];
  const tangent = (i) => {
    const n = at(i);
    if (n.kind === "loop") return norm([n.dir[0], 0, n.dir[1]]);
    const before = sub(n.p, at(i - 1).exit);
    const after = sub(at(i + 1).p, n.exit);
    return norm(add(scale(norm(before), len(after)), scale(norm(after), len(before))));
  };
  const out = [];
  nodes.forEach((n, i) => {
    if (n.loop) for (const q of n.loop) out.push({ ...q, kind: "loop", node: i, width: n.width });
    const next = at(i + 1);
    const span = len(sub(next.p, n.exit));
    const t0 = scale(tangent(i), span);
    const t1 = scale(tangent(i + 1), span);
    const steps = Math.ceil(span * 4);
    for (let k = n.loop ? 1 : 0; k < steps; k++) {
      const u = k / steps;
      const u2 = u * u;
      const u3 = u2 * u;
      const p = add(
        add(scale(n.exit, 2 * u3 - 3 * u2 + 1), scale(t0, u3 - 2 * u2 + u)),
        add(scale(next.p, 3 * u2 - 2 * u3), scale(t1, u3 - u2)),
      );
      out.push({
        p,
        up: WORLD_UP,
        kind: n.loop ? "road" : n.kind,
        node: i,
        width: n.width + (next.width - n.width) * smooth(u),
      });
    }
  });
  return out;
}

/** Spreads closed points evenly and keeps their labels. */
function resample(points) {
  const starts = [0];
  for (let i = 0; i < points.length; i++) {
    starts.push(starts[i] + len(sub(points[(i + 1) % points.length].p, points[i].p)));
  }
  const total = starts[points.length];
  const count = Math.round(total / SPACING);
  const out = [];
  let i = 0;
  for (let k = 0; k < count; k++) {
    const s = (k * total) / count;
    while (starts[i + 1] <= s) i++;
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const u = (s - starts[i]) / (starts[i + 1] - starts[i]);
    out.push({
      ...a,
      p: lerp(a.p, b.p, u),
      up: norm(lerp(a.up, b.up, u)),
      width: a.width + (b.width - a.width) * u,
    });
  }
  return { points: out, total };
}

function relax(points, passes) {
  const n = points.length;
  const fixed = points.map((_, i) =>
    [-2, -1, 0, 1, 2].some((d) => points[(i + d + n) % n].kind === "loop"),
  );
  let now = points.map((m) => m.p);
  for (let k = 0; k < passes; k++) {
    now = now.map((p, i) =>
      fixed[i] ? p : lerp(p, lerp(now[(i + n - 1) % n], now[(i + 1) % n], 0.5), 0.5),
    );
  }
  points.forEach((m, i) => (m.p = now[i]));
}

function sectionsOf(samples) {
  const out = [];
  samples.forEach((m, i) => {
    const last = out[out.length - 1];
    if (last && last.kind === m.kind) last.to = i;
    else out.push({ kind: m.kind, from: i, to: i });
  });
  return out;
}

/** Lifts the road before each gap so that cars take off upwards. */
function addRamps(samples, nodes) {
  const n = samples.length;
  for (const gap of sectionsOf(samples).filter((x) => x.kind === "jump")) {
    const height = nodes[samples[gap.from].node].ramp ?? RAMP_HEIGHT;
    for (let d = 0; d < RAMP_LENGTH; d++) {
      const m = samples[(gap.from - 1 - d + n) % n];
      m.p = add(m.p, [0, height * (1 - d / RAMP_LENGTH) ** 2, 0]);
      m.ramp = true;
    }
    const size = gap.to - gap.from + 1;
    for (let i = gap.from; i <= gap.to; i++) {
      const u = (i - gap.from) / size;
      const slope = ((2 * height) / RAMP_LENGTH) * size;
      const lift = height * (2 * u ** 3 - 3 * u ** 2 + 1) + slope * (u ** 3 - 2 * u ** 2 + u);
      samples[i].p = add(samples[i].p, [0, lift, 0]);
    }
  }
}

/** Turns track data into evenly spaced road samples. */
export function buildTrack(data) {
  const first = resample(densePoints(data)).points;
  relax(first, 120);
  const { points, total } = resample(first);
  addRamps(points, data.nodes);
  const n = points.length;
  const ds = total / n;
  const at = (i) => points[(i + n) % n];

  points.forEach((m, i) => (m.t = norm(sub(at(i + 1).p, at(i - 1).p))));
  const bends = points.map((m, i) => scale(sub(at(i + 3).t, at(i - 3).t), 1 / (6 * ds)));
  const special = points.map((m) => m.kind === "loop" || m.kind === "jump" || m.ramp);
  const calm = points.map((_, i) => {
    let d = 0;
    while (d < 60 && !special[(i + d) % n] && !special[(i - d + n) % n]) d++;
    return smooth((d - 8) / 50);
  });
  const rawBank = points.map((m, i) => {
    const side = norm(cross(m.t, WORLD_UP));
    const { bank } = data.nodes[m.node];
    const most = bank ?? BANK;
    return clamp(dot(bends[i], side) * (bank ? 170 : 30), -most, most) * calm[i];
  });
  const even = (values, reach) => values.map((_, i) => {
    let sum = 0;
    for (let d = -reach; d <= reach; d++) sum += values[(i + d + n) % n];
    return sum / (reach * 2 + 1);
  });
  // Note: a second pass rounds the tilt, so the road rolls over instead of folding.
  const banks = even(even(rawBank, 16), 16);

  const samples = points.map((m, i) => {
    let up = norm(flatten(m.up, m.t));
    if (m.kind !== "loop") {
      const bank = banks[i];
      const side = cross(m.t, up);
      up = norm(add(scale(up, Math.cos(bank)), scale(side, Math.sin(bank))));
    }
    const right = norm(cross(m.t, up));
    const node = data.nodes[m.node];
    return {
      s: i * ds,
      p: m.p,
      t: m.t,
      up,
      right,
      width: m.width,
      wall: m.kind === "tunnel" ? Infinity : m.kind === "jump" ? 0 : node.wall ?? data.wall,
      grip: node.grip ?? data.grip,
      kind: m.kind,
      roll: Boolean(m.roll),
      ramp: Boolean(m.ramp),
      node: m.node,
      curvature: len(bends[i]),
      bend: bends[i],
    };
  });

  samples.forEach((m, i) => {
    const turn = sub(samples[(i + 1) % n].right, samples[(i - 1 + n) % n].right);
    m.twist = dot(turn, m.up) / (2 * ds);
  });

  // Note: a guide field holds flying cars over the road here, see car.js.
  for (const gap of sectionsOf(samples).filter((x) => x.kind === "jump")) {
    for (let i = gap.from; i < gap.to + FLIGHT / ds; i++) samples[i % n].flight = true;
  }

  const startOf = (node) => samples.find((m) => m.node === node).s;
  const checkpoints = [];
  for (let k = 0; k < 12; k++) checkpoints.push((k * total) / 12);
  return {
    id: data.id,
    name: data.name,
    data,
    length: total,
    spacing: ds,
    samples,
    checkpoints,
    boosts: data.boosts.map((b) => ({ s: startOf(b.node) + b.d, x: b.x })),
    sections: sectionsOf(samples),
  };
}

export function wrap(track, s) {
  const r = s % track.length;
  return r < 0 ? r + track.length : r;
}

/** Signed distance from `a` to `b` along the shorter way round. */
export function along(track, a, b) {
  let d = wrap(track, b) - wrap(track, a);
  if (d > track.length / 2) d -= track.length;
  if (d < -track.length / 2) d += track.length;
  return d;
}

export function sampleAt(track, s) {
  const x = wrap(track, s) / track.spacing;
  const i = Math.floor(x) % track.samples.length;
  const u = x - Math.floor(x);
  const a = track.samples[i];
  const b = track.samples[(i + 1) % track.samples.length];
  const t = norm(lerp(a.t, b.t, u));
  const up = norm(flatten(lerp(a.up, b.up, u), t));
  return {
    ...a,
    s: wrap(track, s),
    p: lerp(a.p, b.p, u),
    t,
    up,
    right: cross(t, up),
    width: a.width + (b.width - a.width) * u,
  };
}

/** Point on the road, `x` metres to the right and `h` metres above it. */
export const pointOn = (m, x, h) => mad(mad(m.p, m.right, x), m.up, h);
