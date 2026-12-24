import { add, clamp, cross, dot, flatten, len, mad, norm, qconj, qlook, qmul, qnorm, qrot, scale, sub } from "./vec.js";
import { pointOn } from "./track.js";

/** Heavier than on Earth, so cars land hard and fast. */
export const GRAVITY = 16;
export const DOWNFORCE = 0.0042;
export const DOWNFORCE_LIMIT = 1.3;
export const WHEEL_RADIUS = 0.38;
const REST = 0.62;
const SAG = 0.13;
/** Hardens the springs near their end, so the hull stays off the road in steep curves. */
const STOP = 45;
const RIDE = REST - SAG + 0.15;
const WHEELS = [
  [0.88, -0.15, 1.4],
  [-0.88, -0.15, 1.4],
  [0.88, -0.15, -1.35],
  [-0.88, -0.15, -1.35],
];
const BODY = [
  { at: [0.62, 0.05, 1.65], r: 0.42 },
  { at: [-0.62, 0.05, 1.65], r: 0.42 },
  { at: [0.62, 0.05, -1.65], r: 0.42 },
  { at: [-0.62, 0.05, -1.65], r: 0.42 },
  { at: [0, 0.45, 0.4], r: 0.45 },
  { at: [0, 0.45, -0.7], r: 0.45 },
];
const WHEELBASE = 2.75;
/** Speed change in m/s that the hull takes without harm. */
export const TOUGH = 18;
const HURT = 0.012;
/** Seconds until the next slam. */
export const SLAM_WAIT = 1.1;

/** Largest front wheel angle at a given speed. */
export const steerLimit = (speed) => 0.5 / (1 + (speed / 21) ** 1.6) + 0.035;
export const STEER_WHEELBASE = WHEELBASE;

export function carAxes(car) {
  const up = qrot(car.q, [0, 1, 0]);
  const forward = qrot(car.q, [0, 0, 1]);
  return { up, forward, right: cross(forward, up) };
}

export function createCar(spec, sample, offsetX) {
  return {
    spec,
    p: pointOn(sample, offsetX, RIDE),
    v: [0, 0, 0],
    q: qlook(sample.t, sample.up),
    w: [0, 0, 0],
    wheels: WHEELS.map(() => ({ travel: SAG, spin: 0, steer: 0, slip: 0, contact: null })),
    steer: 0,
    damage: 0,
    boost: 0,
    turbo: 0.35,
    burning: false,
    slam: 0,
    slamWait: 0,
    slamSide: 0,
    s: sample.s,
    onRoad: true,
    grounded: 4,
    drift: 0,
    impact: 0,
    blow: 0,
    felt: TOUGH,
    wrecked: false,
    airTime: 0,
    resetTimer: 0,
  };
}

/** Puts a car back on the road at rest and keeps its damage. */
export function resetCar(car, sample, offsetX = 0) {
  const fresh = createCar(car.spec, sample, offsetX);
  Object.assign(car, fresh, { damage: car.damage, turbo: car.turbo });
}

function inertia(spec) {
  const k = spec.mass / 12;
  return [k * (1.2 ** 2 + 4.1 ** 2) * 1.1, k * (1.9 ** 2 + 4.1 ** 2), k * (1.9 ** 2 + 1.2 ** 2) * 2.2];
}

/** Applies the inverse inertia of the car to a world-space vector. */
export function spinFrom(car, torque) {
  const i = inertia(car.spec);
  const local = qrot(qconj(car.q), torque);
  return qrot(car.q, [local[0] / i[0], local[1] / i[1], local[2] / i[2]]);
}

export const velocityAt = (car, r) => add(car.v, cross(car.w, r));

export function applyImpulse(car, r, impulse) {
  car.v = mad(car.v, impulse, 1 / car.spec.mass);
  car.w = add(car.w, spinFrom(car, cross(r, impulse)));
}

/** Mass that a hit at `r` along `n` has to move, as an inverse. */
export const inverseMass = (car, r, n) =>
  1 / car.spec.mass + dot(cross(spinFrom(car, cross(r, n)), r), n);

/** Counts a hit. Only the part of a blow above the limit hurts, and only once per crash. */
export function takeBlow(car, change) {
  car.blow += change;
  if (car.blow <= car.felt) return;
  car.damage = Math.min(1, car.damage + ((car.blow - car.felt) * HURT * 1150) / car.spec.mass);
  car.felt = car.blow;
}

/** A crash is over after a moment, then the next one counts in full. */
function settle(car, dt) {
  car.blow *= Math.exp(-dt / 0.1);
  car.felt = TOUGH + (car.felt - TOUGH) * Math.exp(-dt / 0.6);
}

function wheelForces(car, input, surface, axes) {
  const { spec } = car;
  const { up, forward, right } = axes;
  const speed = dot(car.v, forward);
  const pace = Math.abs(speed);
  const rate = (spec.mass * GRAVITY) / 4 / SAG;
  const damper = 2 * 0.42 * Math.sqrt((rate * spec.mass) / 4);
  const health = 1 - 0.25 * car.damage;
  const top = spec.topSpeed * health * (car.boost > 0 ? 1.25 : 1);
  const push = car.boost > 0 ? 1.7 : 1;
  const drive = spec.mass * spec.accel * push * input.throttle * clamp(1 - (speed / top) ** 3, -0.6, 1);
  const reverse = input.brake > 0 && speed < 1.5;
  let force = [0, 0, 0];
  let torque = [0, 0, 0];
  car.grounded = 0;
  car.drift = 0;

  WHEELS.forEach((mount, i) => {
    const wheel = car.wheels[i];
    const front = i < 2;
    const r = qrot(car.q, mount);
    const hit = surface.ray(add(car.p, r), scale(up, -1), REST, car.s, car.onRoad);
    wheel.steer = front ? car.steer : 0;
    wheel.contact = hit;
    if (!hit) {
      wheel.travel = Math.max(0, wheel.travel - 0.02);
      wheel.slip = 0;
      return;
    }
    car.grounded++;
    const n = hit.normal;
    const x = REST - hit.dist;
    wheel.travel = Math.min(x, 0.4);
    const arm = add(r, scale(up, -hit.dist));
    const vel = velocityAt(car, arm);
    const stop = clamp(x - 0.27, 0, 0.2);
    const load = Math.max(0, rate * x + rate * STOP * stop * stop - damper * dot(vel, n));
    const limit = Math.min(load, spec.mass * GRAVITY * 2.5);

    const turn = -wheel.steer;
    const heading = add(scale(forward, Math.cos(turn)), scale(right, -Math.sin(turn)));
    const along = norm(flatten(heading, n));
    const side = cross(along, n);
    const vAlong = dot(vel, along);
    const vSide = dot(vel, side);
    const loose = car.wrecked ? 0.3 : car.slam > 0 ? 0.12 : input.handbrake && !front ? 0.42 : 1;
    const grip = spec.grip * hit.grip * loose * limit;

    let fx = (drive / 4) * (front ? 0.8 : 1.2);
    if (reverse) fx -= (input.brake * spec.mass * 6 * clamp(1 + speed / 12, 0, 1)) / 4;
    else fx -= input.brake * grip * 0.85 * clamp(vAlong, -1, 1);
    if (input.handbrake && !front) fx -= grip * 0.35 * clamp(vAlong, -1, 1);
    if (input.throttle < 0.05 && !reverse) fx -= (spec.mass / 4) * clamp(vAlong * 2, -0.9, 0.9);

    const angle = vSide / Math.max(Math.abs(vAlong), 4);
    let fy = -grip * Math.tanh(angle / (front ? 0.085 : 0.07));
    const total = Math.hypot(fx, fy);
    if (total > grip && total > 0) {
      fx *= grip / total;
      fy *= grip / total;
    }
    wheel.slip = Math.min(1, Math.abs(vSide) / 9 + (loose < 1 ? Math.min(0.5, pace / 40) : 0));
    wheel.spin += (vAlong / WHEEL_RADIUS) / 120;
    if (!front) car.drift = Math.max(car.drift, wheel.slip);

    // Note: tyre forces act close to the center of mass, which keeps the car from rolling over.
    const tyreArm = mad(arm, up, -dot(arm, up) * 0.82);
    const lift = scale(n, load);
    const tyre = add(scale(along, fx), scale(side, fy));
    force = add(force, add(lift, tyre));
    torque = add(torque, add(cross(arm, lift), cross(tyreArm, tyre)));
  });

  if (car.grounded > 1) {
    const downforce = Math.min(spec.mass * GRAVITY * DOWNFORCE_LIMIT, spec.mass * DOWNFORCE * speed * speed);
    force = mad(force, up, -downforce);
  }
  return { force, torque };
}

function bodyContacts(car, surface) {
  for (const { at, r: radius } of BODY) {
    const arm = qrot(car.q, at);
    for (const hit of surface.contacts(add(car.p, arm), radius, car.s, car.onRoad)) {
      const n = hit.normal;
      const r = mad(arm, n, -radius);
      const vel = velocityAt(car, r);
      const into = dot(vel, n);
      car.p = mad(car.p, n, Math.min(hit.depth, 3) * (hit.kind === "road" ? 0.35 : 0.6));
      if (into >= 0) continue;
      const bounce = hit.kind === "wall" ? 0.2 : 0.05;
      const j = (-(1 + bounce) * into) / inverseMass(car, r, n);
      applyImpulse(car, r, scale(n, j));
      const rough = hit.kind === "road" ? 0.015 : 0.1;
      const slide = flatten(vel, n);
      const pace = len(slide);
      if (pace > 0.05) {
        const dir = scale(slide, -1 / pace);
        const rub = Math.min(j * rough, pace / inverseMass(car, r, dir));
        applyImpulse(car, r, scale(dir, rub));
      }
      if (hit.kind !== "road" || into < -7) car.impact = Math.max(car.impact, -into);
      // Note: landing a jump on the road is part of the race and never hurts.
      if (hit.kind !== "road") takeBlow(car, j / car.spec.mass);
    }
  }
}

/** Turns a flying or overturned car wheels down and nose ahead. */
function level(car, frame, dt) {
  const { up, forward } = carAxes(car);
  const upright = dot(up, frame.up);
  // Note: upside down there is no shortest way back, so the car rolls over its long side.
  const lift = upright < -0.2 ? scale(forward, dot(cross(up, frame.up), forward) < 0 ? -1 : 1) : cross(up, frame.up);
  const ahead = dot(forward, frame.t) > 0 && upright > 0 ? dot(cross(forward, frame.t), frame.up) : 0;
  car.w = scale(add(car.w, scale(add(scale(lift, 16), scale(frame.up, ahead * 9)), dt)), 1 - 3 * dt);
}

/** In the air a guide field pulls the car back above the road. */
function guide(car, { frame, x, height }, dt) {
  if (frame.kind === "loop" || car.wrecked || car.grounded > 0 || car.airTime < 0.05 || height < 0.3) return;
  const drift = dot(car.v, frame.right);
  const room = frame.width / 2 - 3;
  const off = Math.sign(x) * Math.max(0, Math.abs(x) - room);
  car.v = mad(car.v, frame.right, -(drift * 5 + off * 14) * dt);
  level(car, frame, dt);
}

/** Tracks where the car is and whether the road's walls apply to it. */
function follow(car, surface, dt) {
  const at = surface.locate(car.p, car.onRoad ? car.s : undefined);
  const half = at.frame.width / 2;
  if (car.onRoad) {
    car.s = at.s;
    const tunnel = at.frame.kind === "tunnel";
    const out = Math.abs(at.x) > half + 0.6 && !tunnel;
    if (out || at.height < -0.8 || (at.height > (at.frame.flight ? 40 : 14) && at.frame.kind !== "loop")) car.onRoad = false;
    if (at.frame.kind === "loop" && at.height > 5) car.onRoad = false;
    guide(car, at, dt);
  } else if (at.frame.kind !== "jump" && at.height > 0 && at.height < 4 && Math.abs(at.x) < half - 0.3) {
    car.s = at.s;
    car.onRoad = true;
  }
}

/** Drifts and jumps fill the turbo, holding the button burns it. */
function useTurbo(car, input, speed, dt) {
  if (speed > 22 && car.grounded > 1 && car.drift > 0.22) car.turbo += 0.34 * dt;
  if (car.airTime > 0.25) car.turbo += 0.22 * dt;
  car.burning = Boolean(input.turbo) && (car.turbo > 0.12 || (car.burning && car.turbo > 0));
  if (car.burning) {
    car.turbo -= 0.42 * dt;
    car.boost = Math.max(car.boost, 0.12);
  }
  car.turbo = clamp(car.turbo, 0, 1);
}

/** A short sideways jolt that shoves rivals. */
function useSlam(car, input, axes, dt) {
  car.slam = Math.max(0, car.slam - dt);
  car.slamWait = Math.max(0, car.slamWait - dt);
  if (!input.slam || car.slamWait > 0 || car.grounded < 3) return;
  car.v = mad(car.v, axes.right, Math.sign(input.slam) * 10.8);
  car.slam = 0.2;
  car.slamWait = SLAM_WAIT;
  car.slamSide = Math.sign(input.slam);
}

/** Advances one car by one fixed step. */
export function stepCar(car, input, surface, dt) {
  const { spec } = car;
  const axes = carAxes(car);
  const speed = len(car.v);
  const want = clamp(input.steer, -1, 1) * steerLimit(speed) * (input.handbrake ? 1.5 : 1);
  car.steer += clamp(want - car.steer, -2.6 * dt, 2.6 * dt);
  car.impact = 0;
  settle(car, dt);
  if (car.boost > 0) car.boost -= dt;
  useTurbo(car, input, speed, dt);
  useSlam(car, input, axes, dt);

  const { force, torque } = wheelForces(car, input, surface, axes);
  car.v = mad(car.v, force, dt / spec.mass);
  car.v[1] -= GRAVITY * dt;
  car.w = add(car.w, scale(spinFrom(car, torque), dt));

  if (car.grounded === 0) {
    car.airTime += dt;
    const pitch = scale(axes.right, (input.brake - input.throttle * 0.25) * 0.9 * dt);
    const roll = scale(axes.forward, input.steer * 0.9 * dt);
    car.w = scale(add(car.w, add(pitch, roll)), 1 - 1.1 * dt);
  } else {
    car.airTime = 0;
    const yaw = dot(car.w, axes.up);
    const calm = input.handbrake ? 1.4 : 3.2;
    const ahead = dot(car.v, axes.forward);
    const slip = ahead > 4 ? Math.atan2(dot(car.v, axes.right), ahead) : 0;
    const excess = Math.sign(slip) * Math.max(0, Math.abs(slip) - (input.handbrake ? 0.45 : 0.04));
    const assist = excess * (input.handbrake ? 26 : 14);
    car.w = mad(car.w, axes.up, -(yaw * calm + assist) * dt);
  }
  const spin = len(car.w);
  if (spin > 9) car.w = scale(car.w, 9 / spin);

  car.p = mad(car.p, car.v, dt);
  const turn = qmul([car.w[0], car.w[1], car.w[2], 0], car.q);
  car.q = qnorm(car.q.map((c, i) => c + turn[i] * 0.5 * dt));

  bodyContacts(car, surface);
  follow(car, surface, dt);
  return car;
}

export const forwardSpeed = (car) => dot(car.v, carAxes(car).forward);
export const distance = (a, b) => len(sub(a.p, b.p));
