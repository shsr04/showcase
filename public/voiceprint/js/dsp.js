// Note: Dependency-free signal processing primitives shared by the analyser and the tests.

/**
 * In-place radix-2 FFT.
 * @param {Float32Array|Float64Array} re Real part, length must be a power of two.
 * @param {Float32Array|Float64Array} im Imaginary part, same length.
 */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/**
 * Hamming window.
 * @param {number} n Window length.
 * @returns {Float32Array}
 */
export function hamming(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

/**
 * Band-limited resampling with a Hann-windowed sinc kernel.
 * @param {Float32Array} x Input samples.
 * @param {number} fromRate Input sample rate in Hz.
 * @param {number} toRate Output sample rate in Hz.
 * @returns {Float32Array}
 */
export function resample(x, fromRate, toRate) {
  if (fromRate === toRate) return Float32Array.from(x);
  const step = fromRate / toRate;
  const fc = Math.min(1, toRate / fromRate) * 0.94;
  const half = Math.ceil(10 / fc);
  const outLen = Math.floor(x.length / step);
  const y = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const p = i * step;
    const n0 = Math.max(0, Math.ceil(p - half));
    const n1 = Math.min(x.length - 1, Math.floor(p + half));
    let acc = 0;
    for (let n = n0; n <= n1; n++) {
      const t = p - n;
      const a = Math.PI * fc * t;
      const s = Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a;
      acc += x[n] * fc * s * (0.5 + 0.5 * Math.cos((Math.PI * t) / half));
    }
    y[i] = acc;
  }
  return y;
}

/**
 * YIN fundamental frequency estimate for one frame.
 * @param {Float32Array} x Signal.
 * @param {number} start First sample of the frame; needs `win + sr / fmin + 2` samples.
 * @param {number} sr Sample rate in Hz.
 * @param {number} fmin Lowest pitch searched, Hz.
 * @param {number} fmax Highest pitch searched, Hz.
 * @param {number} win Integration window in samples.
 * @param {Float32Array} scratch Work buffer of at least `sr / fmin + 3` entries.
 * @returns {{f0: number, ap: number}} Pitch in Hz and aperiodicity (0 periodic, 1 noise).
 */
export function yin(x, start, sr, fmin, fmax, win, scratch) {
  const tauMin = Math.max(2, Math.floor(sr / fmax));
  const tauMax = Math.ceil(sr / fmin);
  const cm = scratch;
  cm[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let d = 0;
    for (let j = 0; j < win; j++) {
      const diff = x[start + j] - x[start + j + tau];
      d += diff * diff;
    }
    running += d;
    cm[tau] = running > 0 ? (d * tau) / running : 1;
  }
  // Note: The first dip nearly as deep as the deepest one wins, which rejects both octave-up and octave-down candidates.
  let deepest = tauMin;
  for (let t = tauMin; t <= tauMax; t++) if (cm[t] < cm[deepest]) deepest = t;
  let best = deepest;
  for (let t = tauMin; t < deepest; t++) {
    if (cm[t] < cm[deepest] + 0.04) {
      while (t + 1 <= tauMax && cm[t + 1] < cm[t]) t++;
      best = t;
      break;
    }
  }
  const a = cm[best - 1];
  const b = cm[best];
  const c = cm[best + 1];
  const den = a - 2 * b + c;
  let shift = 0;
  if (best > tauMin && best < tauMax && den > 1e-12) shift = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
  return { f0: sr / (best + shift), ap: Math.max(0, Math.min(1, b - 0.25 * (a - c) * shift)) };
}

/**
 * Levinson-Durbin recursion.
 * @param {ArrayLike<number>} r Autocorrelation, lags 0..order.
 * @param {number} order Predictor order.
 * @returns {Float64Array} Coefficients a[0..order] of A(z) with a[0] = 1.
 */
export function levinson(r, order) {
  const a = new Float64Array(order + 1);
  const tmp = new Float64Array(order + 1);
  a[0] = 1;
  let err = r[0];
  if (!(err > 0)) return a;
  for (let i = 1; i <= order; i++) {
    let acc = r[i];
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
    const k = -acc / err;
    tmp.set(a);
    for (let j = 1; j < i; j++) a[j] = tmp[j] + k * tmp[i - j];
    a[i] = k;
    err *= 1 - k * k;
    if (!(err > 1e-12)) break;
  }
  return a;
}

/**
 * Roots of the monic polynomial z^p + a[1] z^(p-1) + ... + a[p] (Durand-Kerner).
 * @param {ArrayLike<number>} a Coefficients with a[0] = 1.
 * @returns {{re: Float64Array, im: Float64Array}}
 */
export function polyRoots(a) {
  const p = a.length - 1;
  const re = new Float64Array(p);
  const im = new Float64Array(p);
  for (let i = 0; i < p; i++) {
    const ang = (2 * Math.PI * i) / p + 0.4;
    re[i] = 0.9 * Math.cos(ang);
    im[i] = 0.9 * Math.sin(ang);
  }
  for (let iter = 0; iter < 80; iter++) {
    let move = 0;
    for (let i = 0; i < p; i++) {
      let pr = 1;
      let pi = 0;
      for (let k = 1; k <= p; k++) {
        const t = pr * re[i] - pi * im[i] + a[k];
        pi = pr * im[i] + pi * re[i];
        pr = t;
      }
      let qr = 1;
      let qi = 0;
      for (let j = 0; j < p; j++) {
        if (j === i) continue;
        const dr = re[i] - re[j];
        const di = im[i] - im[j];
        const t = qr * dr - qi * di;
        qi = qr * di + qi * dr;
        qr = t;
      }
      const den = qr * qr + qi * qi || 1e-30;
      const sr = (pr * qr + pi * qi) / den;
      const si = (pi * qr - pr * qi) / den;
      re[i] -= sr;
      im[i] -= si;
      move += Math.abs(sr) + Math.abs(si);
    }
    if (move < 1e-9 * p) break;
  }
  return { re, im };
}

const hzToMel = (hz) => 2595 * Math.log10(1 + hz / 700);
const melToHz = (mel) => 700 * (10 ** (mel / 2595) - 1);

/**
 * Triangular mel filterbank over a power spectrum of `nfft / 2 + 1` bins.
 * @param {number} nfft FFT size.
 * @param {number} sr Sample rate in Hz.
 * @param {number} bands Number of filters.
 * @param {number} fmin Lower edge in Hz.
 * @param {number} fmax Upper edge in Hz.
 * @returns {{filters: {start: number, weights: Float32Array}[], centres: Float32Array}}
 */
export function melFilterbank(nfft, sr, bands, fmin, fmax) {
  const m0 = hzToMel(fmin);
  const m1 = hzToMel(fmax);
  const edges = [];
  for (let i = 0; i < bands + 2; i++) edges.push((melToHz(m0 + ((m1 - m0) * i) / (bands + 1)) * nfft) / sr);
  const filters = [];
  const centres = new Float32Array(bands);
  for (let b = 0; b < bands; b++) {
    const lo = edges[b];
    const mid = edges[b + 1];
    const hi = edges[b + 2];
    const start = Math.max(0, Math.ceil(lo));
    const end = Math.min(nfft / 2, Math.floor(hi));
    const weights = new Float32Array(Math.max(0, end - start + 1));
    for (let k = start; k <= end; k++) weights[k - start] = k <= mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid);
    filters.push({ start, weights });
    centres[b] = (mid * sr) / nfft;
  }
  return { filters, centres };
}

/**
 * Orthonormal DCT-II, first `count` coefficients.
 * @param {ArrayLike<number>} x Input vector.
 * @param {number} count Number of coefficients returned.
 * @returns {Float32Array}
 */
export function dct(x, count) {
  const n = x.length;
  const out = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    let acc = 0;
    for (let i = 0; i < n; i++) acc += x[i] * Math.cos((Math.PI * k * (i + 0.5)) / n);
    out[k] = acc * Math.sqrt((k === 0 ? 1 : 2) / n);
  }
  return out;
}

/**
 * Deterministic 32-bit PRNG (mulberry32).
 * @param {number} seed Integer seed.
 * @returns {() => number} Generator of uniform values in [0, 1).
 */
export function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Linear-interpolated percentile of an unsorted list.
 * @param {ArrayLike<number>} values Samples.
 * @param {number} q Fraction in [0, 1].
 * @returns {number} Percentile, or 0 for an empty list.
 */
export function percentile(values, q) {
  if (!values.length) return 0;
  const s = Float64Array.from(values).sort();
  const p = q * (s.length - 1);
  const i = Math.floor(p);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (p - i) : s[i];
}
