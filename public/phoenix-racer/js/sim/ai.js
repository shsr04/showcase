import { clamp, cross, dot, len, mad, rng, scale, sub } from "./vec.js";
import { along, sampleAt, wrap } from "./track.js";
import { DOWNFORCE, DOWNFORCE_LIMIT, GRAVITY, STEER_WHEELBASE, carAxes, steerLimit } from "./car.js";

const STEP = 4;
const EDGE = 2.1;

/**
 * Highest speed at which the tyres hold the line. `side` and `lift` are the bend of the
 * line to the right and upwards: a dip presses the car down, a crest takes its weight.
 */
function holds(m, side, lift, spec) {
  const loop = m.kind === "loop";
  const mu = spec.grip * m.grip * 0.84;
  const top = spec.topSpeed * 1.25;
  // Note: cars are meant to fly here, so a missing road is no reason to brake.
  const flies = m.ramp || m.flight;
  for (let v = 14; v < top; v += 1.5) {
    const press = Math.min(GRAVITY * DOWNFORCE_LIMIT, DOWNFORCE * v * v);
    const load = loop ? GRAVITY + press : GRAVITY * m.up[1] + press + (flies ? 0 : Math.min(v * v * lift, GRAVITY));
    const pull = v * v * side + (loop ? 0 : GRAVITY * m.right[1]);
    // Note: at speed the wheels turn only a little, which limits the grip that steering can use.
    const steer = Math.tanh(Math.max(0, steerLimit(v) - STEER_WHEELBASE * Math.abs(side)) / 0.085);
    if (Math.abs(pull) > mu * load * Math.min(1, steer * 1.15) || load < GRAVITY * 0.3) return v;
  }
  return top;
}

/** Racing line: a side offset and a speed limit every few metres. */
export function buildLine(track, spec) {
  const count = Math.floor(track.length / STEP);
  const ds = track.length / count;
  const marks = [...Array(count)].map((_, i) => sampleAt(track, i * ds));
  const x = new Float64Array(count);
  const at = (i) => (i + count) % count;
  const point = (i) => mad(marks[at(i)].p, marks[at(i)].right, x[at(i)]);
  for (let pass = 0; pass < 260; pass++) {
    const reach = pass < 160 ? 5 : 2;
    for (let i = 0; i < count; i++) {
      const m = marks[i];
      const middle = scale(mad(point(i - reach), point(i + reach), 1), 0.5);
      const want = dot(sub(middle, m.p), m.right);
      const room = m.width / 2 - EDGE;
      x[i] = clamp(x[i] + (want - x[i]) * 0.6, -room, room);
    }
  }
  const speed = marks.map((m, i) => {
    const a = point(i - 3);
    const b = point(i);
    const c = point(i + 3);
    const ab = sub(b, a);
    const bc = sub(c, b);
    const turn = sub(scale(bc, 1 / len(bc)), scale(ab, 1 / len(ab)));
    const bend = scale(turn, 2 / (len(ab) + len(bc)));
    return holds(m, dot(bend, m.right), dot(bend, m.up), spec);
  });
  for (let i = count * 2; i > 0; i--) {
    const m = marks[at(i - 1)];
    const decel = spec.grip * m.grip * GRAVITY * 0.55;
    speed[at(i - 1)] = Math.min(speed[at(i - 1)], Math.sqrt(speed[at(i)] ** 2 + 2 * decel * ds));
  }
  const jumps = marks.map((m) => m.kind === "jump");
  const before = Math.ceil(90 / ds);
  return marks.map((m, i) => {
    let steady = false;
    for (let d = 0; d <= before && !steady; d++) steady = jumps[at(i + d)];
    return { s: m.s, x: x[i], speed: speed[i], steady };
  });
}

function onLine(line, track, s) {
  const k = (wrap(track, s) / track.length) * line.length;
  const i = Math.floor(k) % line.length;
  const a = line[i];
  const b = line[(i + 1) % line.length];
  const u = k - Math.floor(k);
  return { x: a.x + (b.x - a.x) * u, speed: a.speed + (b.speed - a.speed) * u, steady: a.steady };
}

export function createDriver(line, skill, seed) {
  return { line, skill, random: rng(seed), shift: 0, wander: 0, wanderTo: 0, clock: 0, stuck: 0, backing: 0, lane: null };
}

/** Side shift that takes the car around slower traffic ahead. */
function passing(driver, car, cars, track, base, speed) {
  let shift = 0;
  let nearest = 16 + speed * 0.4;
  const me = driver.offset;
  for (const other of cars) {
    if (other === car || !other.onRoad) continue;
    const gap = along(track, car.s, other.s);
    if (gap < -3 || gap > nearest) continue;
    const m = sampleAt(track, other.s);
    const x = dot(sub(other.p, m.p), m.right);
    const closing = speed - dot(other.v, m.t);
    if (gap > 6 && closing < 0.5) continue;
    if (Math.abs(x - base) > 2.6) continue;
    nearest = gap;
    const room = m.width / 2 - 1.5;
    const left = x - 2.7;
    const right = x + 2.7;
    const goLeft = left > -room && (right > room || Math.abs(left - me) < Math.abs(right - me));
    shift = clamp(goLeft ? left : right, -room, room) - base;
  }
  return shift;
}

/** Inputs of a rival. Uses only what a player could press. */
export function drive(driver, car, cars, track, dt = 1 / 120) {
  const { forward, right, up } = carAxes(car);
  const speed = dot(car.v, forward);
  const here = sampleAt(track, car.s);
  driver.offset = dot(sub(car.p, here.p), here.right);

  driver.clock -= dt;
  if (driver.clock <= 0) {
    driver.clock = 1.2 + driver.random() * 2;
    driver.wanderTo = (driver.random() * 2 - 1) * (1.25 - driver.skill) * 1.3;
  }
  driver.wander += (driver.wanderTo - driver.wander) * dt;

  // Note: a corkscrew twists away quickly, so there the car aims at a closer point.
  const look = here.roll ? 12 : 6 + Math.abs(speed) * 0.32;
  const ahead = sampleAt(track, car.s + look);
  const base = onLine(driver.line, track, car.s + look).x + driver.wander;
  const want = here.kind === "loop" ? 0 : passing(driver, car, cars, track, base, speed);
  driver.shift += clamp(want - driver.shift, -4.5 * dt, 4.5 * dt);
  const room = ahead.width / 2 - 1.5;
  // Note: around a jump the car keeps its lane, because it cannot steer in the air.
  if (!onLine(driver.line, track, car.s).steady && car.airTime === 0) driver.lane = null;
  else driver.lane ??= clamp(driver.offset, -room * 0.55, room * 0.55);
  const target = mad(ahead.p, ahead.right, clamp(driver.lane ?? base + driver.shift, -room, room));
  const d = sub(target, car.p);
  const reach = Math.max(4, len(d));
  const curve = (2 * dot(d, right)) / (reach * reach);
  let steer = clamp((Math.atan(STEER_WHEELBASE * curve) * 1.25) / steerLimit(len(car.v)), -1, 1);

  const pace = 0.86 + 0.14 * driver.skill;
  const limit = Math.min(
    onLine(driver.line, track, car.s + 3).speed,
    onLine(driver.line, track, car.s + 3 + speed * 0.12).speed,
  ) * pace;
  const over = speed - limit;
  let throttle = clamp(1 - over * 0.6, 0, 1);
  let brake = over > 1.2 ? clamp(over * 0.22, 0, 1) : 0;
  if (car.grounded === 0) {
    // Note: in the air the pedals tilt the car, so aim for a level landing.
    const tilt = dot(forward, ahead.up) - dot(ahead.t, ahead.up);
    const rate = dot(car.w, right);
    throttle = 0;
    brake = clamp(-tilt * 2 - rate, 0, 1);
    steer = clamp(dot(cross(up, ahead.up), forward) * 2 - dot(car.w, forward), -1, 1);
  }

  if (driver.backing > 0) {
    driver.backing -= dt;
    return { throttle: 0, brake: 1, steer: -steer, handbrake: false };
  }
  driver.stuck = Math.abs(speed) < 1.5 && throttle > 0.5 ? driver.stuck + dt : 0;
  if (driver.stuck > 1.5) {
    driver.stuck = 0;
    driver.backing = 1.1;
  }
  const open = onLine(driver.line, track, car.s + speed * 0.9).speed > car.spec.topSpeed * 1.1;
  const turbo = open && here.kind !== "loop" && throttle === 1 && (car.burning || car.turbo > 0.95 - driver.skill * 0.6);
  return { throttle, brake, steer, handbrake: false, turbo };
}
