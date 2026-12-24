import { dot, len } from "./vec.js";
import { carAxes, resetCar } from "./car.js";
import { sampleAt } from "./track.js";

const RUN_UP = 130;

/** A place on the road from which the car can continue. */
export function safeSpot(track, s) {
  const n = track.samples.length;
  let i = Math.floor(s / track.spacing) % n;
  for (const section of track.sections) {
    const ahead = (section.from - i + n) % n;
    const inside = i >= section.from && i <= section.to;
    if (section.kind === "loop" && (inside || ahead < RUN_UP)) i = (section.from - RUN_UP + n) % n;
    else if (section.kind === "jump" && (inside || ahead < 80)) i = (section.to + 6) % n;
  }
  return sampleAt(track, i * track.spacing);
}

/** Puts lost or overturned cars back. Returns true when it did. */
export function recover(car, track, surface, dt) {
  const at = sampleAt(track, car.s);
  const tipped = dot(carAxes(car).up, at.up) < 0.3 && len(car.v) < 4;
  const { terrain } = surface;
  const outside =
    car.p[0] < terrain.x0 + 30 || car.p[0] > terrain.x0 + (terrain.nx - 1) * terrain.step - 30 ||
    car.p[2] < terrain.z0 + 30 || car.p[2] > terrain.z0 + (terrain.nz - 1) * terrain.step - 30 ||
    !Number.isFinite(car.p[0] + car.p[1] + car.p[2]);
  if (!car.onRoad) car.resetTimer += dt;
  else if (tipped) car.resetTimer += dt * 1.5;
  else car.resetTimer = 0;
  if (!outside && car.resetTimer < 3) return false;
  resetCar(car, safeSpot(track, car.s));
  return true;
}
