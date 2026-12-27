import { WIND, DEG, windToward } from './config.js';
import { gaussPair, mulberry32 } from './rng.js';

const fract = (x) => x - Math.floor(x);
// Note: Same hash and value noise as the GLSL skyNoise, so gust patches on the water match the wind felt by the sails.
function hash(x, y) {
  let px = fract(x * 0.1031), py = fract(y * 0.1030);
  const d = px * (py + 33.33) + py * (px + 33.33);
  px += d; py += d;
  return fract((px + py) * px);
}
export function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
}

export class Wind {
  constructor() {
    this.dir = windToward();
    this.u10 = WIND.u10;
    // Note: Charnock roughness length for the logarithmic marine boundary layer.
    const ustar = Math.sqrt(1.2e-3 * this.u10 * this.u10);
    this.z0 = 0.011 * ustar * ustar / 9.81;
    this.logRef = Math.log(10 / this.z0);
    this.t = 0;
    this.turb = 0;
    this.rand = mulberry32(42);
    this.gustAmp = WIND.gustiness * 1.25;
    this.shift = { x: 0, z: 0 };
    this.cosA = 1; this.sinA = 0;
  }

  update(t, dt) {
    this.t = t;
    // Note: Ornstein-Uhlenbeck turbulence with an 8 s integral time scale.
    const tau = 8, sigma = 0.045;
    const [g] = gaussPair(this.rand);
    this.turb += -this.turb / tau * dt + sigma * Math.sqrt(2 * dt / tau) * g;
    const wob = WIND.dirWobbleDeg * DEG * (0.6 * Math.sin(t * 0.021 + 1.3) + 0.3 * Math.sin(t * 0.057 + 0.4) + 0.1 * Math.sin(t * 0.13));
    this.cosA = Math.cos(wob); this.sinA = Math.sin(wob);
    // Note: Gust patches advect downwind at about the mean wind speed.
    const adv = this.u10 * 0.85 * t;
    this.shift.x = this.dir.x * adv; this.shift.z = this.dir.z * adv;
  }

  gust(x, z) {
    const px = (x - this.shift.x) / 220, pz = (z - this.shift.z) / 220;
    return 1 + this.gustAmp * (noise2(px, pz) * 2 - 1 + 0.5 * (noise2(px * 2.3 + 5.1, pz * 2.3 + 5.1) - 0.5));
  }

  speedAt(x, y, z) {
    const prof = Math.log(Math.max(y, 0.5) / this.z0) / this.logRef;
    return this.u10 * prof * this.gust(x, z) * (1 + this.turb);
  }

  at(x, y, z) {
    const s = this.speedAt(x, y, z);
    const dx = this.dir.x * this.cosA - this.dir.z * this.sinA;
    const dz = this.dir.x * this.sinA + this.dir.z * this.cosA;
    return { x: dx * s, y: 0, z: dz * s };
  }
}
