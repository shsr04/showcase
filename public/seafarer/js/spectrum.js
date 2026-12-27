import { G, WIND, SWELL, CASCADES, REPEAT_T, windToward, swellToward, currentVec } from './config.js';
import { hash32, mulberry32, gaussPair } from './rng.js';

// Note: Lanczos approximation of ln(Gamma(x)).
function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

// Note: Normalisation so that the cos^2s(theta/2) spreading integrates to one over the full circle.
function spreadNorm(s) {
  return Math.exp((2 * s - 1) * Math.LN2 + 2 * lgamma(s + 1) - lgamma(2 * s + 1)) / Math.PI;
}

function jonswapShape(w, wp, gamma) {
  if (w <= 0) return 0;
  const sigma = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) * (w - wp)) / (2 * sigma * sigma * wp * wp));
  return (G * G / Math.pow(w, 5)) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(gamma, r);
}

function integrate(f, a, b, n = 6000) {
  const h = (b - a) / n;
  let s = 0;
  for (let i = 0; i < n; i++) s += f(a + (i + 0.5) * h);
  return s * h;
}

// Note: Fetch-limited JONSWAP peak and height (Hasselmann et al. 1973), capped at Pierson-Moskowitz full development.
export function windSeaParams() {
  const U = WIND.u10, F = WIND.fetch;
  const wp = 22 * Math.pow(G * G / (U * F), 1 / 3);
  const hs = Math.min(0.0016 * U * Math.sqrt(F / G), 0.21 * U * U / G);
  const m0unit = integrate((w) => jonswapShape(w, wp, 3.3), 0.05, 40);
  const alpha = (hs / 4) ** 2 / m0unit;
  const sp = 11.5 * Math.pow(G / (wp * U), 2.5);
  return { alpha, wp, gamma: 3.3, sp, hs, tp: 2 * Math.PI / wp };
}

// Note: Swell amplitude is scaled so the spectrum reproduces the chosen significant height.
export function swellParams() {
  const wp = 2 * Math.PI / SWELL.tp;
  const m0unit = integrate((w) => jonswapShape(w, wp, SWELL.gamma), 0.05, 40);
  const alpha = (SWELL.hs / 4) ** 2 / m0unit;
  return { alpha, wp, gamma: SWELL.gamma, s: SWELL.spread };
}

const WS = windSeaParams();
const SW = swellParams();
const WT = windToward();
const ST = swellToward();
const CUR = currentVec();
const W0 = 2 * Math.PI / REPEAT_T;

// Note: Directional frequency spectrum S(w, theta) as sum of wind sea and swell; parts are kept apart for blocking.
function spectrumParts(w, dirX, dirZ) {
  let s = WS.sp * (w <= WS.wp ? Math.pow(w / WS.wp, 5) : Math.pow(w / WS.wp, -2.5));
  s = Math.max(0.6, s);
  const cw = Math.max(-1, Math.min(1, dirX * WT.x + dirZ * WT.z));
  const halfW = Math.sqrt(Math.max(0, (1 + cw) / 2));
  const windPart = WS.alpha * jonswapShape(w, WS.wp, WS.gamma) * spreadNorm(s) * Math.pow(halfW, 2 * s);
  const cs = Math.max(-1, Math.min(1, dirX * ST.x + dirZ * ST.z));
  const halfS = Math.sqrt(Math.max(0, (1 + cs) / 2));
  const swellPart = SW.alpha * jonswapShape(w, SW.wp, SW.gamma) * spreadNorm(SW.s) * Math.pow(halfS, 2 * SW.s);
  return { windPart, swellPart };
}

export function directionalSpectrum(w, dirX, dirZ) {
  const p = spectrumParts(w, dirX, dirZ);
  return p.windPart + p.swellPart;
}

// Note: Short waves sit in local equilibrium with the wind at a saturation level B (Phillips 1958, Elfouhaily et al. 1997),
// Note: whatever the fetch; B is set so resolved plus unresolved slopes approach the Cox and Munk total.
const SAT_B = 0.0075;
const KP = WS.wp * WS.wp / G;
function saturationSpectrum(k, dirX, dirZ) {
  const onset = Math.min(1, Math.max(0, (k / KP - 3) / 3));
  if (onset <= 0) return 0;
  const cw = Math.max(-1, Math.min(1, dirX * WT.x + dirZ * WT.z));
  const halfW = Math.sqrt(Math.max(0, (1 + cw) / 2));
  return onset * onset * (3 - 2 * onset) * SAT_B / (k * k * k * k) * spreadNorm(1) * halfW * halfW;
}

// Note: Wavenumber spectrum Psi(k) = S(w, theta) * dw/dk / k for deep water.
// Note: Only swell, which runs into the current from outside, can be blocked; wind waves are raised in the moving water.
export function waveNumberSpectrum(kx, kz) {
  const k = Math.hypot(kx, kz);
  if (k < 1e-6) return 0;
  const w = Math.sqrt(G * k);
  const dwdk = G / (2 * w);
  const p = spectrumParts(w, kx / k, kz / k);
  const wind = Math.max(p.windPart * dwdk / k, saturationSpectrum(k, kx / k, kz / k));
  return wind + p.swellPart * dwdk / k * blockingFactor(kx, kz, k);
}

// Note: Waves travelling against the current faster than their group speed are blocked.
function blockingFactor(kx, kz, k) {
  const cg = 0.5 * Math.sqrt(G / k);
  const along = (kx * CUR.x + kz * CUR.z) / k;
  const x = (cg + along) / (0.25 * cg);
  return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
}

function bandAmplitude(ci, n, m) {
  const c = CASCADES[ci];
  const dk = 2 * Math.PI / c.L;
  const kx = n * dk, kz = m * dk;
  const k = Math.hypot(kx, kz);
  const kmin = 2 * Math.PI / c.lambdaMax, kmax = 2 * Math.PI / c.lambdaMin;
  if (k < 1e-9 || k < kmin || k >= kmax) return 0;
  const psi = waveNumberSpectrum(kx, kz);
  return Math.sqrt(Math.max(0, psi) * dk * dk / 2);
}

function gaussAt(ci, n, m) {
  const rand = mulberry32(hash32(ci * 7919 + 13, n + 4096, m + 4096));
  return gaussPair(rand);
}

// Note: Complex amplitude h0(k) and its partner conj(h0(-k)) plus dispersion data for one frequency bin.
export function modeAt(ci, n, m) {
  const c = CASCADES[ci];
  const dk = 2 * Math.PI / c.L;
  const kx = n * dk, kz = m * dk;
  const k = Math.hypot(kx, kz);
  const a = bandAmplitude(ci, n, m) / Math.SQRT2;
  const b = bandAmplitude(ci, -n, -m) / Math.SQRT2;
  const [g1, g2] = gaussAt(ci, n, m);
  const [g3, g4] = gaussAt(ci, -n, -m);
  const sigma = k > 0 ? Math.sqrt(G * k) : 0;
  // Note: Doppler shift breaks the k/-k symmetry, so both frequencies are kept to stay Hermitian.
  const kU = kx * CUR.x + kz * CUR.z;
  const omega = Math.floor((sigma + kU) / W0) * W0;
  const omegaM = Math.floor((sigma - kU) / W0) * W0;
  return {
    kx, kz, k, sigma, omega, omegaM,
    h0re: a * g1, h0im: a * g2,
    hmre: b * g3, hmim: -b * g4,
    psiVar: (a * a + b * b) * 2,
  };
}

// Note: Packs a cascade into two RGBA float arrays for GPU upload.
export function cascadeTextures(ci) {
  const c = CASCADES[ci], N = c.N;
  const amp = new Float32Array(N * N * 4);
  const disp = new Float32Array(N * N * 4);
  for (let row = 0; row < N; row++) {
    const m = row < N / 2 ? row : row - N;
    for (let col = 0; col < N; col++) {
      const n = col < N / 2 ? col : col - N;
      const md = modeAt(ci, n, m);
      const o = (row * N + col) * 4;
      amp[o] = md.h0re; amp[o + 1] = md.h0im; amp[o + 2] = md.hmre; amp[o + 3] = md.hmim;
      disp[o] = Math.round(md.omega / W0); disp[o + 1] = Math.round(md.omegaM / W0); disp[o + 2] = md.sigma; disp[o + 3] = 0;
    }
  }
  return { amp, disp };
}

// Note: Expected variance and slope variances of the resolved spectrum, from the continuous Psi(k).
export function spectrumStats() {
  let m0 = 0, sxx = 0, szz = 0;
  const per = [];
  for (let ci = 0; ci < CASCADES.length; ci++) {
    const c = CASCADES[ci], N = c.N;
    const dk = 2 * Math.PI / c.L;
    let v = 0, a = 0, b = 0;
    for (let m = -N / 2; m < N / 2; m++) {
      for (let n = -N / 2; n < N / 2; n++) {
        const amp = bandAmplitude(ci, n, m);
        const e = amp * amp * 2;
        v += e; a += e * (n * dk) ** 2; b += e * (m * dk) ** 2;
      }
    }
    per.push({ variance: v, hs: 4 * Math.sqrt(v), slopeX: a, slopeZ: b });
    m0 += v; sxx += a; szz += b;
  }
  // Note: Cox and Munk (1954) clean-surface mean square slopes give the unresolved remainder.
  const U = WIND.u10;
  const up = 3.16e-3 * U, cross = 0.003 + 1.92e-3 * U;
  const totX = up * WT.x * WT.x + cross * WT.z * WT.z;
  const totZ = up * WT.z * WT.z + cross * WT.x * WT.x;
  return {
    hs: 4 * Math.sqrt(m0), per, slopeX: sxx, slopeZ: szz,
    unresolvedX: Math.max(0.004, totX - sxx), unresolvedZ: Math.max(0.004, totZ - szz),
    windSea: WS, swell: SW,
  };
}
