import { G, CASCADES, CPU_N, CHOP, REPEAT_T, currentVec } from './config.js';
import { modeAt } from './spectrum.js';
import { FFT } from './fft.js';

// Note: Shortest waves the hull feels; anything shorter averages out over its length and beam.
const NEAR_LAMBDA_MIN = 12;

// Note: CPU twin of the two largest cascades; feeds hull buoyancy, water velocity and camera clearance.
// Note: The object itself holds the swell and long wind sea (cascade 0), and `near` the 12-48 m waves of cascade 1.
export class OceanCPU {
  constructor(ci = 0, lambdaMin = 0) {
    const c = CASCADES[ci];
    this.L = c.L;
    this.N = CPU_N;
    this.dx = this.L / this.N;
    this.fft = new FFT(this.N);
    const N = this.N;
    const modes = [];
    this.colMask = new Uint8Array(N);
    for (let m = -N / 2; m < N / 2; m++) {
      for (let n = -N / 2; n < N / 2; n++) {
        if (lambdaMin > 0 && Math.hypot(n, m) * lambdaMin > this.L) continue;
        const md = modeAt(ci, n, m);
        if (md.h0re === 0 && md.h0im === 0 && md.hmre === 0 && md.hmim === 0) continue;
        const col = (n + N) % N, row = (m + N) % N;
        modes.push({ ...md, idx: row * N + col });
        this.colMask[col] = 1;
      }
    }
    this.modes = modes;
    const sz = N * N;
    this.re = [new Float64Array(sz), new Float64Array(sz), new Float64Array(sz)];
    this.im = [new Float64Array(sz), new Float64Array(sz), new Float64Array(sz)];
    this.eta = new Float32Array(sz);
    this.dispX = new Float32Array(sz);
    this.dispZ = new Float32Array(sz);
    this.velX = new Float32Array(sz);
    this.velY = new Float32Array(sz);
    this.velZ = new Float32Array(sz);
    this.accY = new Float32Array(sz);
    this.jac = new Float32Array(sz);
    this.jacPrev = new Float32Array(sz);
    this.breakJ = undefined;
    this.current = currentVec();
    this.time = 0;
    this._s = { h: 0, vx: 0, vy: 0, vz: 0, ay: 0, hs: 0, vsx: 0, vsy: 0, vsz: 0 };
    this.near = ci === 0 ? new OceanCPU(1, NEAR_LAMBDA_MIN) : null;
  }

  update(time) {
    this.time = time;
    const t = time % REPEAT_T;
    const [r0, r1, r2] = this.re, [i0, i1, i2] = this.im;
    r0.fill(0); r1.fill(0); r2.fill(0); i0.fill(0); i1.fill(0); i2.fill(0);
    for (const md of this.modes) {
      const c = Math.cos(md.omega * t), s = Math.sin(md.omega * t);
      const c2 = Math.cos(md.omegaM * t), s2 = Math.sin(md.omegaM * t);
      // Note: h(k,t) = h0 e^{-iw(k)t} + conj(h0(-k)) e^{+iw(-k)t}.
      const ar = md.h0re * c + md.h0im * s, ai = md.h0im * c - md.h0re * s;
      const br = md.hmre * c2 - md.hmim * s2, bi = md.hmim * c2 + md.hmre * s2;
      const hr = ar + br, hi = ai + bi;
      // Note: Orbital time derivative uses the intrinsic frequency; the current is added separately.
      const sg = md.sigma;
      const dr = sg * (ai - bi), di = sg * (br - ar);
      const k = md.k;
      const ux = CHOP * md.kx / k, uz = CHOP * md.kz / k;
      // Note: i*ux*h gives the choppy horizontal displacement spectrum.
      const dxr = -ux * hi, dxi = ux * hr;
      const dzr = -uz * hi, dzi = uz * hr;
      const vxr = -ux * di, vxi = ux * dr;
      const vzr = -uz * di, vzi = uz * dr;
      const o = md.idx;
      r0[o] = hr - dxi; i0[o] = hi + dxr;
      r1[o] = dzr - vxi; i1[o] = dzi + vxr;
      r2[o] = dr - vzi; i2[o] = di + vzr;
    }
    for (let f = 0; f < 3; f++) this.fft.run2D(this.re[f], this.im[f], this.colMask);
    const n = this.N * this.N;
    for (let i = 0; i < n; i++) {
      this.eta[i] = r0[i]; this.dispX[i] = i0[i];
      this.dispZ[i] = r1[i]; this.velX[i] = i1[i];
      this.velY[i] = r2[i]; this.velZ[i] = i2[i];
    }
    // Note: Only the long band's breaking and acceleration are used.
    if (this.near) { this.jacobian(); this.near.update(time); }
  }

  // Note: Jacobian of the choppy map at each grid point; it folds toward zero where a crest breaks.
  // Note: The map's divergence is -CHOP |k| h per wave, so it also gives the water's vertical acceleration -g |k| h.
  // Note: The breaking threshold is the 1.5 percent quantile, as for the GPU whitecaps of this band.
  jacobian() {
    const N = this.N, m = N - 1, s = 1 / (2 * this.dx), X = this.dispX, Z = this.dispZ;
    const t = this.jacPrev; this.jacPrev = this.jac; this.jac = t;
    for (let j = 0; j < N; j++) {
      const up = ((j + 1) & m) * N, dn = ((j - 1) & m) * N, row = j * N;
      for (let i = 0; i < N; i++) {
        const r = row + ((i + 1) & m), l = row + ((i - 1) & m);
        const xx = (X[r] - X[l]) * s, zz = (Z[up + i] - Z[dn + i]) * s;
        const xz = (X[up + i] - X[dn + i]) * s, zx = (Z[r] - Z[l]) * s;
        this.jac[row + i] = (1 + xx) * (1 + zz) - xz * zx;
        this.accY[row + i] = G * (xx + zz) / CHOP;
      }
    }
    if (this.breakJ === undefined) {
      const a = Float32Array.from(this.jac).sort();
      this.breakJ = a[Math.floor(0.015 * a.length)];
      this.jacPrev.set(this.jac);
    }
  }

  // Note: Catmull-Rom bicubic sample of a periodic grid at world position (x, z).
  _bicubic(arr, x, z) {
    const N = this.N, mask = N - 1, inv = 1 / this.dx;
    const gx = x * inv, gz = z * inv;
    const ix = Math.floor(gx), iz = Math.floor(gz);
    crInto(gx - ix, WX);
    crInto(gz - iz, WZ);
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const row = ((iz + j - 1) & mask) * N;
      const b = ix - 1;
      sum += WZ[j] * (WX[0] * arr[row + (b & mask)] + WX[1] * arr[row + ((b + 1) & mask)]
        + WX[2] * arr[row + ((b + 2) & mask)] + WX[3] * arr[row + ((b + 3) & mask)]);
    }
    return sum;
  }

  // Note: Inverts the horizontal displacement by fixed-point iteration, then reads height and particle velocity.
  // Note: Totals are in h, vx, vy, vz; the short waves' own share is in hs, vsx, vsy, vsz, and ay is the long waves' alone.
  sample(x, z, out = this._s) {
    const b = this.near;
    let x0 = x, z0 = z;
    for (let it = 0; it < 4; it++) {
      const dx = this._bicubic(this.dispX, x0, z0) + b._bicubic(b.dispX, x0, z0);
      const dz = this._bicubic(this.dispZ, x0, z0) + b._bicubic(b.dispZ, x0, z0);
      x0 = x - dx;
      z0 = z - dz;
    }
    out.hs = b._bicubic(b.eta, x0, z0);
    out.vsx = b._bicubic(b.velX, x0, z0);
    out.vsy = b._bicubic(b.velY, x0, z0);
    out.vsz = b._bicubic(b.velZ, x0, z0);
    out.h = this._bicubic(this.eta, x0, z0) + out.hs;
    out.vx = this._bicubic(this.velX, x0, z0) + this.current.x + out.vsx;
    out.vy = this._bicubic(this.velY, x0, z0) + out.vsy;
    out.ay = this._bicubic(this.accY, x0, z0);
    out.vz = this._bicubic(this.velZ, x0, z0) + this.current.z + out.vsz;
    return out;
  }

  height(x, z) { return this.sample(x, z).h; }
}

const WX = new Float64Array(4), WZ = new Float64Array(4);
function crInto(t, w) {
  const t2 = t * t, t3 = t2 * t;
  w[0] = 0.5 * (-t3 + 2 * t2 - t);
  w[1] = 0.5 * (3 * t3 - 5 * t2 + 2);
  w[2] = 0.5 * (-3 * t3 + 4 * t2 + t);
  w[3] = 0.5 * (t3 - t2);
}
