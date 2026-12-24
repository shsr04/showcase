import { add, dot, len, mad, scale, sub } from "./vec.js";
import { along, buildTrack, sampleAt } from "./track.js";
import { createSurface } from "./surface.js";
import { CARS } from "./cars.js";
import { RIVALS } from "./rivals.js";
import { SLAM_WAIT, carAxes, createCar, resetCar, stepCar } from "./car.js";
import { buildLine, createDriver, drive } from "./ai.js";
import { collideCars } from "./contact.js";
import { recover, safeSpot } from "./recover.js";
import { TRACKS } from "./tracks/index.js";

export const COUNTDOWN = 3;
const IDLE = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
const GIVE_UP = 45;
const DEAD = { throttle: 0, brake: 1, steer: 0, handbrake: false };
const WRECK_STAYS = 4;
const NEW_CAR = 3;
const worlds = new Map();

/** Track and collision surface, built once per track. */
export function world(trackId) {
  if (!worlds.has(trackId)) {
    const track = buildTrack(TRACKS.find((t) => t.id === trackId));
    worlds.set(trackId, { track, surface: createSurface(track) });
  }
  return worlds.get(trackId);
}

export const pointsFor = (place) => POINTS[place - 1] ?? 0;

function gridCar(track, spec, slot) {
  const m = sampleAt(track, 60 - slot * 7);
  const car = createCar(spec, m, slot % 2 ? 2.2 : -2.2);
  return Object.assign(car, {
    lap: 0,
    laps: [],
    lapStart: 0,
    next: 1,
    progress: along(track, 0, car.s),
    before: car.s,
    finished: null,
    resets: 0,
    wrongWay: false,
    wrongTime: 0,
    onPad: false,
    healing: false,
    wreckTime: 0,
    gone: false,
  });
}

/** Sets up a race. Mode is "single", "season" or "trial". */
export function createRace({ trackId, carId, mode, skill, seed }) {
  const { track, surface } = world(trackId);
  const cars = [];
  const drivers = new Map();
  const count = mode === "trial" ? 1 : RIVALS.length + 1;
  for (let i = 0; i < count - 1; i++) {
    // Note: every rival keeps car and color, only the grid order changes.
    const who = (i + seed) % RIVALS.length;
    const { name, car: carType, edge } = RIVALS[who];
    const spec = CARS.find((c) => c.id === carType);
    const car = Object.assign(gridCar(track, spec, i), { name, paint: who });
    drivers.set(car, createDriver(buildLine(track, spec), Math.min(1, Math.max(0, skill + edge)), seed * 31 + i));
    cars.push(car);
  }
  const player = gridCar(track, CARS.find((c) => c.id === carId) ?? CARS[0], count - 1);
  player.name = "You";
  player.paint = -1;
  cars.push(player);
  const race = {
    mode, trackId, track, surface, cars, drivers, player,
    phase: "grid",
    countdown: COUNTDOWN,
    clock: 0,
    order: [...cars],
    events: [],
    auto: createDriver(buildLine(track, player.spec), 0.6, seed + 5),
  };
  race.results = () =>
    race.order.map((car, i) => ({
      place: i + 1,
      car,
      time: car.finished,
      best: car.laps.length ? Math.min(...car.laps) : null,
      points: car.wrecked ? 0 : pointsFor(i + 1),
    }));
  return race;
}

function countLap(race, car) {
  const { track } = race;
  const step = along(track, car.before, car.s);
  car.before = car.s;
  car.progress += step;
  const marks = track.checkpoints.length;
  const zone = Math.floor((car.s / track.length) * marks) % marks;
  if (zone !== car.next) return;
  car.next = (car.next + 1) % marks;
  if (zone !== 0 || car.finished !== null) return;
  car.lap++;
  const time = race.clock - car.lapStart;
  car.lapStart = race.clock;
  car.laps.push(time);
  race.events.push({ kind: "lap", car, time });
  if (race.mode !== "trial" && car.lap >= track.data.laps && car.finished === null) {
    car.finished = race.clock;
    race.events.push({ kind: "finish", car });
  }
}

function usePads(race, car, dt) {
  const m = sampleAt(race.track, car.s);
  const x = dot(sub(car.p, m.p), m.right);
  const pad = car.grounded > 0 && race.track.boosts.some(
    (b) => Math.abs(along(race.track, b.s, car.s)) < 4 && Math.abs(x - b.x) < 2.4,
  );
  if (pad && !car.onPad) {
    car.boost = 1.1;
    race.events.push({ kind: "boost", car });
  }
  car.onPad = pad;
  car.healing = car.onRoad && m.kind === "repair" && x > 0.4 && car.damage > 0;
  if (car.healing) car.damage = Math.max(0, car.damage - 0.22 * dt);
}

/** Close behind a fast rival the turbo fills up. */
function slipstream(race, car, dt) {
  const speed = len(car.v);
  car.drafting = speed > 40 && race.cars.some((other) => {
    if (other === car) return false;
    const gap = along(race.track, car.s, other.s);
    if (gap < 4 || gap > 28) return false;
    const d = sub(other.p, car.p);
    return Math.abs(dot(d, carAxes(car).right)) < 2.4 && len(other.v) > 35;
  });
  if (car.drafting) car.turbo = Math.min(1, car.turbo + 0.24 * dt);
}

function watchDirection(race, car, dt) {
  const m = sampleAt(race.track, car.s);
  const back = dot(carAxes(car).forward, m.t) < -0.3 && dot(car.v, m.t) < -2;
  car.wrongTime = back ? car.wrongTime + dt : 0;
  car.wrongWay = car.wrongTime > 0.8;
}

function rank(race) {
  // Note: progress alone would let a shortcut win, so passed checkpoints come first.
  const marks = race.track.checkpoints.length;
  const passed = (c) => c.lap * marks + ((c.next + marks - 1) % marks);
  race.order.sort((a, b) => {
    if (a.wrecked !== b.wrecked) return a.wrecked ? 1 : -1;
    if (a.finished !== null || b.finished !== null) return (a.finished ?? Infinity) - (b.finished ?? Infinity);
    return passed(b) - passed(a) || along(race.track, a.s, b.s);
  });
}

/** An empty hull ends the drive: the car is thrown up and burns out. */
function wreck(race, car) {
  const { up, forward, right } = carAxes(car);
  car.wrecked = true;
  car.turbo = 0;
  car.boost = 0;
  car.v = mad(car.v, up, 6);
  car.w = add(car.w, add(scale(forward, 4.5), scale(right, -1.5)));
  race.events.push({ kind: "wreck", car });
}

/** Rivals' wrecks are cleared away, a time trial hands out a new car. */
function burnOut(race, car, dt) {
  car.wreckTime += dt;
  if (race.mode !== "trial") {
    if (car !== race.player && car.wreckTime > WRECK_STAYS) car.gone = true;
    return;
  }
  if (car.wreckTime < NEW_CAR) return;
  resetCar(car, safeSpot(race.track, car.s));
  Object.assign(car, { damage: 0, wreckTime: 0, resets: car.resets + 1 });
  race.events.push({ kind: "reset", car });
}

/** Asks for the player's car to be put back on the road. */
export function requestReset(race) {
  const car = race.player;
  if (race.phase !== "racing" || car.finished !== null || car.wrecked) return;
  resetCar(car, safeSpot(race.track, car.s));
  car.resets++;
  race.events.push({ kind: "reset", car });
}

/** Advances the whole race by one fixed step. */
export function stepRace(race, playerInput, dt) {
  const { cars, track, surface } = race;
  race.events.length = 0;
  if (race.phase === "grid") {
    const second = Math.ceil(race.countdown);
    race.countdown -= dt;
    if (Math.ceil(race.countdown) !== second) race.events.push({ kind: "count", left: Math.ceil(race.countdown) });
    for (const car of cars) {
      stepCar(car, { ...IDLE, brake: 0 }, surface, dt);
      car.before = car.s;
    }
    if (race.countdown <= 0) race.phase = "racing";
    return race;
  }

  race.clock += dt;
  const active = cars.filter((c) => !c.gone);
  for (const car of active) {
    const flying = car.airTime;
    const driver = car === race.player ? (car.finished === null ? null : race.auto) : race.drivers.get(car);
    const input = car.wrecked ? DEAD : driver ? drive(driver, car, active, track, dt) : playerInput;
    stepCar(car, input, surface, dt);
    if (car.slamWait === SLAM_WAIT) race.events.push({ kind: "slam", car });
    if (flying > 0.35 && car.airTime === 0) race.events.push({ kind: "land", car, time: flying });
  }
  collideCars(active);
  for (const car of active) {
    if (car.impact > 3) race.events.push({ kind: "hit", car, force: car.impact });
    if (car.slammedBy) race.events.push({ kind: "slammed", car, by: car.slammedBy });
    car.slammedBy = null;
    if (car.finished !== null) car.damage = Math.min(car.damage, 0.99);
    if (car.damage >= 1 && !car.wrecked) wreck(race, car);
    if (car.wrecked) {
      burnOut(race, car, dt);
      continue;
    }
    if (recover(car, track, surface, dt)) {
      car.resets++;
      race.events.push({ kind: "reset", car });
    }
    countLap(race, car);
    usePads(race, car, dt);
    slipstream(race, car, dt);
    watchDirection(race, car, dt);
  }
  rank(race);
  if (race.phase === "racing" && race.mode !== "trial") {
    const first = race.order[0].finished;
    const late = first !== null && race.clock > first + GIVE_UP && (race.player.finished !== null || race.player.wrecked);
    if (cars.every((c) => c.finished !== null || c.wrecked) || late) race.phase = "done";
  }
  return race;
}
