// Note: Turns a mono recording into a voice profile: pitch, vocal tract, timbre, texture, rhythm and a 64-cell identity vector.
import { dct, fft, hamming, levinson, melFilterbank, percentile, polyRoots, resample, yin } from './dsp.js';

export const ANALYSIS_RATE = 16000;
export const HOP_SECONDS = 0.01;
export const MEL_BANDS = 32;
export const MAX_SECONDS = 30;

const SR = ANALYSIS_RATE;
const HOP = 160;
const WIN = 400;
const NFFT = 512;
const LPC_ORDER = 18;
const YIN_WIN = 480;
const PAD = 640;
const F_MIN = 50;
const F_MAX = 500;
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** Identity vector layout: contiguous feature groups and their weight in the overall similarity. */
export const IDENTITY_GROUPS = [
  { id: 'pitch', label: 'Pitch', from: 0, to: 15, weight: 0.25 },
  { id: 'tract', label: 'Vocal tract', from: 15, to: 23, weight: 0.3 },
  { id: 'timbre', label: 'Timbre', from: 23, to: 55, weight: 0.25 },
  { id: 'texture', label: 'Texture', from: 55, to: 60, weight: 0.15 },
  { id: 'rhythm', label: 'Rhythm', from: 60, to: 64, weight: 0.05 },
];

// Note: Cells that follow the words (vowel mix, melody, pacing) weigh little or nothing; cells that follow the anatomy weigh fully.
const CELL_WEIGHTS = [
  1, 0.15, 0.15, ...Array(12).fill(0),
  0.1, 0.1, 1, 1, 1, 0.1, 0.1, 0.1,
  0.5, 0.7, 0.4, 0.4, ...Array(12).fill(0.6), ...Array(12).fill(0.1), 0.7, 0.7, 0.7, 0.7,
  1, 1, 1, 0.2, 0.2,
  1, 1, 1, 1,
];
const TOLERANCE = 0.3;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const norm = (v, lo, hi) => clamp01((v - lo) / (hi - lo));
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
};
const hzToBark = (hz) => 26.81 / (1 + 1960 / hz) - 0.53;

/**
 * Name of the musical note nearest to a frequency.
 * @param {number} hz Frequency in Hz.
 * @returns {string} Note with octave, such as "A2".
 */
export function noteName(hz) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function runsOf(flags, n) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && flags[i];
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      runs.push([start, i]);
      start = -1;
    }
  }
  return runs;
}

function prepare(input, sampleRate) {
  let x = resample(input.subarray(0, Math.min(input.length, Math.floor(MAX_SECONDS * sampleRate))), sampleRate, SR);
  let dc = 0;
  let clipped = 0;
  for (let i = 0; i < x.length; i++) {
    dc += x[i];
    if (Math.abs(x[i]) > 0.985) clipped++;
  }
  dc /= x.length || 1;
  const padded = new Float32Array(x.length + 2 * PAD);
  for (let i = 0; i < x.length; i++) padded[i + PAD] = x[i] - dc;
  return { x: padded, length: x.length, clipRatio: clipped / (x.length || 1) };
}

function frameLevels(x, n) {
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = PAD + i * HOP - WIN / 2;
    let e = 0;
    for (let j = 0; j < WIN; j++) e += x[s + j] * x[s + j];
    db[i] = 10 * Math.log10(e / WIN + 1e-12);
  }
  return db;
}

function trackPitch(x, n, active) {
  const scratch = new Float32Array(Math.ceil(SR / F_MIN) + 4);
  const at = (i, lo, hi) => yin(x, PAD + i * HOP - Math.floor((YIN_WIN + SR / lo) / 2), SR, lo, hi, YIN_WIN, scratch);
  // Note: A sparse first pass finds the speaker's register, the second pass searches only around it to avoid octave errors.
  const rough = [];
  for (let i = 0; i < n; i += 3) {
    if (!active[i]) continue;
    const r = at(i, F_MIN, F_MAX);
    if (r.ap < 0.2) rough.push(Math.log2(r.f0));
  }
  const f0 = new Float32Array(n);
  const ap = new Float32Array(n).fill(1);
  if (rough.length < 4) return { f0, ap };
  const centre = 2 ** percentile(rough, 0.5);
  const lo = Math.max(F_MIN, centre / 1.9);
  const hi = Math.min(F_MAX, centre * 2.1);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    const r = at(i, lo, hi);
    ap[i] = r.ap;
    if (r.f0 > lo * 1.02 && r.f0 < hi * 0.98) raw[i] = r.f0;
    if (r.ap < 0.3) f0[i] = raw[i];
  }
  // Note: Hysteresis, clearly periodic frames seed a run that extends over weaker frames while the pitch stays continuous.
  const extend = (i, from) => {
    if (f0[i] || !raw[i] || ap[i] >= 0.5 || Math.abs(Math.log2(raw[i] / f0[from])) > 0.12) return false;
    f0[i] = raw[i];
    return true;
  };
  for (let i = 1; i < n; i++) if (f0[i - 1]) extend(i, i - 1);
  for (let i = n - 2; i >= 0; i--) if (f0[i + 1]) extend(i, i + 1);
  for (const [a, b] of runsOf(f0, n)) if (b - a < 3) f0.fill(0, a, b);
  return { f0, ap };
}

function formantsOf(a) {
  const { re, im } = polyRoots(a);
  const found = [];
  for (let i = 0; i < re.length; i++) {
    if (im[i] <= 0.01) continue;
    const f = (Math.atan2(im[i], re[i]) * SR) / (2 * Math.PI);
    const bw = (-Math.log(Math.hypot(re[i], im[i])) * SR) / Math.PI;
    if (f > 200 && f < 5200 && bw < 500) found.push(f);
  }
  found.sort((p, q) => p - q);
  return found.length >= 3 && found[0] < 1200 ? found : null;
}

function median5(track, n) {
  const out = new Float32Array(n);
  const buf = [];
  for (let i = 0; i < n; i++) {
    if (!track[i]) continue;
    buf.length = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) if (track[j]) buf.push(track[j]);
    buf.sort((p, q) => p - q);
    out[i] = buf[buf.length >> 1];
  }
  return out;
}

function findNuclei(db, active, n, floorDb) {
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
      s += db[j];
      c++;
    }
    env[i] = s / c;
  }
  // Note: Hysteresis peak picking, a peak counts once the envelope drops 3 dB below it.
  const nuclei = [];
  const delta = 3;
  let hi = -Infinity;
  let hiAt = 0;
  let lo = Infinity;
  let rising = true;
  let lastValley = env[0];
  for (let i = 0; i < n; i++) {
    const v = env[i];
    if (rising) {
      if (v > hi) {
        hi = v;
        hiAt = i;
      }
      if (v < hi - delta) {
        if (active[hiAt] && hi > floorDb) nuclei.push({ frame: hiAt, t: hiAt * HOP_SECONDS, prominence: hi - lastValley });
        rising = false;
        lo = v;
      }
    } else {
      if (v < lo) lo = v;
      if (v > lo + delta) {
        lastValley = lo;
        rising = true;
        hi = v;
        hiAt = i;
      }
    }
  }
  return nuclei;
}

function vibratoOf(f0, n) {
  let best = { rate: 0, cents: 0 };
  let weight = 0;
  let rateSum = 0;
  let centsSum = 0;
  for (const [a, b] of runsOf(f0, n)) {
    const len = b - a;
    if (len < 30) continue;
    const cents = new Float32Array(len);
    for (let i = 0; i < len; i++) cents[i] = 1200 * Math.log2(f0[a + i]);
    const dev = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let s = 0;
      let c = 0;
      for (let j = Math.max(0, i - 10); j <= Math.min(len - 1, i + 10); j++) {
        s += cents[j];
        c++;
      }
      dev[i] = cents[i] - s / c;
    }
    let top = 0;
    let topHz = 0;
    for (let hz = 3.5; hz <= 9; hz += 0.25) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < len; i++) {
        const ph = 2 * Math.PI * hz * i * HOP_SECONDS;
        re += dev[i] * Math.cos(ph);
        im += dev[i] * Math.sin(ph);
      }
      const amp = (2 * Math.hypot(re, im)) / len;
      if (amp > top) {
        top = amp;
        topHz = hz;
      }
    }
    weight += len;
    rateSum += topHz * len;
    centsSum += top * len;
  }
  if (weight) best = { rate: rateSum / weight, cents: centsSum / weight };
  return best;
}

function cyclePerturbation(x, f0, runs) {
  // Note: Walks cycle by cycle, each period is the lag that best correlates a cycle with its successor.
  let jitterSum = 0;
  let periodSum = 0;
  let shimmerSum = 0;
  let pairs = 0;
  let cycles = 0;
  for (const [a, b] of runs) {
    if (b - a < 5) continue;
    const end = PAD + b * HOP;
    let pos = PAD + a * HOP;
    let prevPeriod = 0;
    let prevAmp = 0;
    while (true) {
      const frame = Math.min(b - 1, Math.floor((pos - PAD) / HOP));
      const guess = SR / f0[frame];
      const len = Math.round(guess);
      const lagLo = Math.floor(guess * 0.8);
      const lagHi = Math.ceil(guess * 1.2);
      if (pos + lagHi + len + 2 >= end) break;
      let bestLag = lagLo;
      let bestCorr = -Infinity;
      const corrAt = (lag) => {
        let xy = 0;
        let yy = 0;
        for (let j = 0; j < len; j++) {
          xy += x[pos + j] * x[pos + lag + j];
          yy += x[pos + lag + j] * x[pos + lag + j];
        }
        return xy / Math.sqrt(yy + 1e-12);
      };
      const corr = [];
      for (let lag = lagLo - 1; lag <= lagHi + 1; lag++) corr.push(corrAt(lag));
      for (let k = 1; k < corr.length - 1; k++) {
        if (corr[k] > bestCorr) {
          bestCorr = corr[k];
          bestLag = k;
        }
      }
      const den = corr[bestLag - 1] - 2 * corr[bestLag] + corr[bestLag + 1];
      const shift = den < -1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (corr[bestLag - 1] - corr[bestLag + 1])) / den)) : 0;
      const period = lagLo - 1 + bestLag + shift;
      let lo = Infinity;
      let hi = -Infinity;
      for (let j = 0; j < len; j++) {
        lo = Math.min(lo, x[pos + j]);
        hi = Math.max(hi, x[pos + j]);
      }
      const amp = hi - lo;
      if (prevPeriod && amp > 0 && prevAmp > 0) {
        jitterSum += Math.abs(period - prevPeriod);
        shimmerSum += Math.abs(20 * Math.log10(amp / prevAmp));
        pairs++;
      }
      periodSum += period;
      cycles++;
      prevPeriod = period;
      prevAmp = amp;
      pos += Math.round(period);
    }
  }
  if (!pairs) return { jitter: 0, shimmer: 0 };
  return { jitter: (100 * (jitterSum / pairs)) / (periodSum / cycles), shimmer: shimmerSum / pairs };
}

/**
 * Analyse a voice sample.
 * @param {Float32Array} input Mono samples in [-1, 1].
 * @param {number} sampleRate Sample rate of `input` in Hz.
 * @returns {object} Voice profile; `ok` is false with a `reason` when no voice was found.
 */
export function analyzeVoice(input, sampleRate) {
  const { x, length, clipRatio } = prepare(input, sampleRate);
  const n = Math.max(0, Math.floor(length / HOP));
  const duration = length / SR;
  if (n < 30) return { ok: false, reason: 'The sample is shorter than a third of a second.', duration };

  // Note: Level normalisation makes every later measure independent of recording gain.
  let db = frameLevels(x, n);
  const gainDb = -20 - percentile(db, 0.95);
  const gain = 10 ** (gainDb / 20);
  if (!Number.isFinite(gain) || gainDb > 90) return { ok: false, reason: 'The sample is silent.', duration };
  for (let i = 0; i < x.length; i++) x[i] *= gain;
  db = db.map((v) => v + gainDb);
  const floorDb = percentile(db, 0.1);
  const threshold = Math.max(-55, Math.min(floorDb + 10, -32));
  const active = new Uint8Array(n);
  for (let i = 0; i < n; i++) active[i] = db[i] > threshold ? 1 : 0;

  const { f0, ap } = trackPitch(x, n, active);
  const voicedRuns = runsOf(f0, n);
  const voicedIdx = [];
  for (let i = 0; i < n; i++) if (f0[i]) voicedIdx.push(i);
  const activeCount = active.reduce((s, v) => s + v, 0);
  if (voicedIdx.length < 12) return { ok: false, reason: 'No voiced speech was found. Speak or sing a few words.', duration };

  // Note: Spectral pass over all active frames, LPC pass over voiced frames only.
  const window = hamming(WIN);
  const bank = melFilterbank(NFFT, SR, MEL_BANDS, 60, 7600);
  const re = new Float32Array(NFFT);
  const im = new Float32Array(NFFT);
  const power = new Float32Array(NFFT / 2 + 1);
  const mel = new Float32Array(n * MEL_BANDS).fill(-12);
  const centroid = new Float32Array(n);
  const flatness = new Float32Array(n);
  const rolloffs = [];
  const mfccs = [];
  const ltas = new Float64Array(MEL_BANDS);
  const f1 = new Float32Array(n);
  const f2 = new Float32Array(n);
  const f3 = new Float32Array(n);
  const f4 = new Float32Array(n);
  const acf = new Float64Array(LPC_ORDER + 1);
  const acfMean = new Float64Array(LPC_ORDER + 1);
  const pre = new Float32Array(WIN);
  const logMel = new Float32Array(MEL_BANDS);
  const binHz = SR / NFFT;
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    const s = PAD + i * HOP - WIN / 2;
    re.fill(0);
    im.fill(0);
    for (let j = 0; j < WIN; j++) re[j] = x[s + j] * window[j];
    fft(re, im);
    let total = 0;
    let moment = 0;
    let logSum = 0;
    let linSum = 0;
    let bins = 0;
    for (let k = 0; k <= NFFT / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      power[k] = p;
      total += p;
      moment += p * k;
      const hz = k * binHz;
      if (hz >= 100 && hz <= 7000) {
        logSum += Math.log(p + 1e-12);
        linSum += p;
        bins++;
      }
    }
    centroid[i] = (moment / (total || 1)) * binHz;
    flatness[i] = Math.exp(logSum / bins) / (linSum / bins + 1e-12);
    let acc = 0;
    let roll = 0;
    while (roll < NFFT / 2 && acc < 0.85 * total) acc += power[roll++];
    for (let b = 0; b < MEL_BANDS; b++) {
      const { start, weights } = bank.filters[b];
      let e = 0;
      for (let k = 0; k < weights.length; k++) e += power[start + k] * weights[k];
      logMel[b] = Math.log(e + 1e-9);
      mel[i * MEL_BANDS + b] = logMel[b];
      if (f0[i]) ltas[b] += e;
    }
    if (!f0[i]) continue;
    rolloffs.push(roll * binHz);
    mfccs.push(dct(logMel, 13));
    for (let j = 0; j < WIN; j++) pre[j] = (x[s + j] - 0.97 * x[s + j - 1]) * window[j];
    for (let lag = 0; lag <= LPC_ORDER; lag++) {
      let r = 0;
      for (let j = lag; j < WIN; j++) r += pre[j] * pre[j - lag];
      acf[lag] = r;
    }
    if (!(acf[0] > 0)) continue;
    for (let lag = 0; lag <= LPC_ORDER; lag++) acfMean[lag] += acf[lag] / acf[0];
    acf[0] *= 1.0001;
    const found = formantsOf(levinson(acf, LPC_ORDER));
    if (found) {
      f1[i] = found[0];
      f2[i] = found[1];
      f3[i] = found[2];
      f4[i] = found[3] || 0;
    }
  }
  const tracks = [f1, f2, f3, f4].map((t) => median5(t, n));
  const pick = (t) => Array.from(t).filter((v) => v > 0);
  const F = tracks.map((t) => percentile(pick(t), 0.5));

  // Note: Pitch statistics in semitones relative to the median.
  const voicedF0 = voicedIdx.map((i) => f0[i]);
  const f0Median = percentile(voicedF0, 0.5);
  const semis = voicedF0.map((v) => 12 * Math.log2(v / f0Median));
  // Note: The baseline (mean minus 1.43 standard deviations) moves far less between utterances than the median does.
  const baseline = f0Median * 2 ** ((mean(semis) - 1.43 * std(semis)) / 12);
  const p5 = percentile(voicedF0, 0.05);
  const p95 = percentile(voicedF0, 0.95);
  const chroma = new Float32Array(12);
  for (const v of voicedF0) chroma[(((Math.round(69 + 12 * Math.log2(v / 440)) % 12) + 12) % 12)]++;
  const chromaMax = Math.max(...chroma);
  for (let i = 0; i < 12; i++) chroma[i] /= chromaMax;
  let slopeSum = 0;
  let slopeAbs = 0;
  let slopeCount = 0;
  for (const [a, b] of voicedRuns) {
    for (let i = a + 1; i < b; i++) {
      const d = (12 * Math.log2(f0[i] / f0[i - 1])) / HOP_SECONDS;
      slopeSum += d;
      slopeAbs += Math.abs(d);
      slopeCount++;
    }
  }

  // Note: Jitter and shimmer are cycle-to-cycle measures, HNR is estimated from YIN aperiodicity.
  const { jitter, shimmer } = cyclePerturbation(x, f0, voicedRuns);
  const hnr = mean(voicedIdx.map((i) => Math.max(0, Math.min(35, 10 * Math.log10((1 - ap[i] + 1e-4) / (ap[i] + 1e-4))))));
  const vibrato = vibratoOf(f0, n);

  // Note: Rhythm from syllable nuclei and pauses inside the spoken span.
  let first = 0;
  let last = n - 1;
  while (first < n && !active[first]) first++;
  while (last > first && !active[last]) last--;
  const nuclei = findNuclei(db, active, n, -45);
  const silent = Uint8Array.from(active, (v) => 1 - v);
  const pauses = runsOf(silent, n)
    .filter(([a, b]) => a > first && b <= last && b - a >= 18)
    .map(([a, b]) => ({ t0: a * HOP_SECONDS, t1: b * HOP_SECONDS }));
  const span = Math.max(0.3, (last - first + 1) * HOP_SECONDS);
  const pauseTime = pauses.reduce((s, p) => s + p.t1 - p.t0, 0);
  const gaps = [];
  for (let i = 1; i < nuclei.length; i++) {
    const d = nuclei[i].t - nuclei[i - 1].t;
    if (!pauses.some((p) => p.t0 > nuclei[i - 1].t && p.t1 < nuclei[i].t)) gaps.push(d);
  }
  let npvi = 0;
  for (let i = 1; i < gaps.length; i++) npvi += Math.abs(gaps[i] - gaps[i - 1]) / ((gaps[i] + gaps[i - 1]) / 2);
  npvi = gaps.length > 1 ? (100 * npvi) / (gaps.length - 1) : 0;

  // Note: Long-term spectrum, tilt and cepstral timbre over voiced frames.
  const ltasDb = Float32Array.from(ltas, (v) => 10 * Math.log10(v / voicedIdx.length + 1e-12));
  const ltasPeak = Math.max(...ltasDb);
  for (let b = 0; b < MEL_BANDS; b++) ltasDb[b] -= ltasPeak;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let sn = 0;
  for (let b = 0; b < MEL_BANDS; b++) {
    if (bank.centres[b] < 100 || bank.centres[b] > 5000) continue;
    const ox = Math.log2(bank.centres[b]);
    sx += ox;
    sy += ltasDb[b];
    sxx += ox * ox;
    sxy += ox * ltasDb[b];
    sn++;
  }
  const tilt = (sn * sxy - sx * sy) / (sn * sxx - sx * sx);
  const mfccMean = new Float32Array(13);
  const mfccStd = new Float32Array(13);
  for (let k = 0; k < 13; k++) {
    const col = mfccs.map((m) => m[k]);
    mfccMean[k] = mean(col);
    mfccStd[k] = std(col);
  }
  const bandStd = new Float32Array(MEL_BANDS);
  for (let b = 0; b < MEL_BANDS; b++) bandStd[b] = std(voicedIdx.map((i) => mel[i * MEL_BANDS + b]));
  const coarse = [0, 1, 2, 3].map((q) => mean(Array.from(ltasDb.subarray(q * 8, q * 8 + 8))));

  // Note: The average cycle is the mean vocal tract response sampled at the harmonics of the median pitch.
  const avgLpc = levinson(acfMean, LPC_ORDER);
  const harmonics = [];
  const count = Math.max(3, Math.min(40, Math.floor(5000 / f0Median)));
  for (let k = 1; k <= count; k++) {
    const w = (2 * Math.PI * k * f0Median) / SR;
    let ar = 0;
    let ai = 0;
    for (let j = 0; j <= LPC_ORDER; j++) {
      ar += avgLpc[j] * Math.cos(w * j);
      ai -= avgLpc[j] * Math.sin(w * j);
    }
    harmonics.push({ amp: 1 / (Math.hypot(ar, ai) * k), phase: -Math.atan2(ai, ar) });
  }
  const wave = new Float32Array(720);
  let wavePeak = 0;
  for (let i = 0; i < wave.length; i++) {
    const th = (2 * Math.PI * i) / wave.length;
    let v = 0;
    for (let k = 0; k < harmonics.length; k++) v += harmonics[k].amp * Math.cos((k + 1) * th + harmonics[k].phase);
    wave[i] = v;
    wavePeak = Math.max(wavePeak, Math.abs(v));
  }
  // Note: Square-root compression keeps the quiet part of the cycle visible next to the glottal pulse.
  for (let i = 0; i < wave.length; i++) wave[i] = Math.sign(wave[i]) * Math.sqrt(Math.abs(wave[i]) / (wavePeak || 1));

  const sd1 = std(pick(tracks[0]));
  const sd2 = std(pick(tracks[1]));
  const spread = Math.hypot(std(pick(tracks[0]).map(hzToBark)), std(pick(tracks[1]).map(hzToBark)));
  // Note: Tract length from the upper formants of a uniform tube; F1 and F2 follow the vowels too much to be used.
  const tube = [5 / F[2], 7 / F[3]].filter((v) => Number.isFinite(v));
  const vtl = (35000 / 4) * mean(tube);
  const voicedCentroid = mean(voicedIdx.map((i) => centroid[i]));
  const voicedFlatness = mean(voicedIdx.map((i) => flatness[i]));
  const rolloff = mean(rolloffs);
  const voicedFraction = voicedIdx.length / Math.max(1, activeCount);
  const rangeSt = 12 * Math.log2(p95 / p5);
  const stdSt = std(semis);
  const rate = nuclei.length / span;
  const liveliness = slopeCount ? slopeAbs / slopeCount : 0;

  const identity = new Float32Array(64);
  identity[0] = norm(Math.log2(baseline), Math.log2(50), Math.log2(260));
  identity[1] = norm(rangeSt, 0, 16);
  identity[2] = norm(stdSt, 0, 5);
  identity.set(chroma, 3);
  identity[15] = norm(F[0], 350, 850);
  identity[16] = norm(F[1], 1000, 2300);
  identity[17] = norm(F[2], 2200, 3300);
  identity[18] = norm(F[3] || 3600, 3200, 4500);
  identity[19] = norm(vtl, 11, 19);
  identity[20] = norm(spread, 0, 4);
  identity[21] = norm(sd1, 0, 250);
  identity[22] = norm(sd2, 0, 600);
  identity[23] = norm(Math.log2(voicedCentroid), Math.log2(300), Math.log2(3500));
  identity[24] = norm(tilt, -14, 0);
  identity[25] = norm(rolloff, 800, 6500);
  identity[26] = norm(voicedFlatness, 0, 0.4);
  const mfccScale = [14, 9, 7, 6, 6, 5, 5, 4, 4, 4, 3, 3];
  for (let k = 1; k <= 12; k++) {
    identity[26 + k] = 0.5 + 0.5 * Math.tanh(mfccMean[k] / mfccScale[k - 1]);
    identity[38 + k] = norm(mfccStd[k], 0, mfccScale[k - 1]);
  }
  for (let q = 0; q < 4; q++) identity[51 + q] = norm(coarse[q], -45, 0);
  identity[55] = norm(jitter, 0, 3);
  identity[56] = norm(shimmer, 0, 1.6);
  identity[57] = norm(hnr, 0, 28);
  identity[58] = clamp01(voicedFraction);
  identity[59] = norm(vibrato.cents, 0, 60);
  identity[60] = norm(rate, 1.5, 8);
  identity[61] = norm(pauseTime / span, 0, 0.5);
  identity[62] = norm(npvi, 0, 90);
  identity[63] = norm(liveliness, 0, 40);

  const warnings = [];
  const voicedSeconds = voicedIdx.length * HOP_SECONDS;
  if (voicedSeconds < 2) warnings.push(`Only ${voicedSeconds.toFixed(1)} s of voiced sound: speak for longer to get a stable figure.`);
  if (voicedFraction < 0.25) warnings.push('Little voiced sound was found.');
  if (clipRatio > 0.005) warnings.push('The recording clips.');
  if (-20 - floorDb < 15) warnings.push('High background noise.');
  if (length >= MAX_SECONDS * SR - HOP) warnings.push(`Only the first ${MAX_SECONDS} s were analysed.`);

  return {
    ok: true,
    duration,
    voicedSeconds,
    warnings,
    span: { t0: first * HOP_SECONDS, t1: (last + 1) * HOP_SECONDS },
    frames: { n, db, active, f0, centroid, flatness, f1: tracks[0], f2: tracks[1], f3: tracks[2], mel },
    pitch: {
      median: f0Median, baseline, low: p5, high: p95, rangeSt, stdSt, note: noteName(f0Median), chroma,
      drift: slopeCount ? slopeSum / slopeCount : 0, liveliness,
    },
    formants: { f1: F[0], f2: F[1], f3: F[2], f4: F[3], sd1, sd2, spread, vtl },
    spectrum: {
      ltas: ltasDb, ref: ltasPeak, bandStd, centres: bank.centres, centroid: voicedCentroid, rolloff, flatness: voicedFlatness, tilt,
      mfccMean, mfccStd,
    },
    texture: { jitter, shimmer, hnr, voicedFraction, vibratoRate: vibrato.rate, vibratoCents: vibrato.cents },
    rhythm: { nuclei, pauses, rate, articulationRate: nuclei.length / Math.max(0.3, span - pauseTime), pauseRatio: pauseTime / span, npvi },
    cycle: { harmonics, wave },
    identity,
  };
}

/**
 * Compare two profiles by their identity vectors.
 * @param {object} a Profile from analyzeVoice.
 * @param {object} b Profile from analyzeVoice.
 * @returns {{overall: number, groups: {id: string, label: string, similarity: number}[]}} Similarities in [0, 1].
 */
export function compareProfiles(a, b) {
  let overall = 0;
  const groups = IDENTITY_GROUPS.map((g) => {
    let diff = 0;
    let weight = 0;
    for (let i = g.from; i < g.to; i++) {
      diff += CELL_WEIGHTS[i] * Math.abs(a.identity[i] - b.identity[i]);
      weight += CELL_WEIGHTS[i];
    }
    const similarity = clamp01(1 - diff / weight / TOLERANCE);
    overall += similarity * g.weight;
    return { id: g.id, label: g.label, similarity };
  });
  return { overall, groups };
}
