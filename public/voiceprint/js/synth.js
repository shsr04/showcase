// Note: Deterministic source-filter synthesiser for demo voices, so the showcase works without a microphone.
import { prng } from './dsp.js';

const SR = 16000;

const VOWELS = {
  a: [730, 1090, 2440, 3400],
  e: [530, 1840, 2480, 3500],
  i: [270, 2290, 3010, 3700],
  o: [570, 840, 2410, 3300],
  u: [300, 870, 2240, 3300],
};

const SONORANTS = { m: 1100, n: 1500, l: 1300, r: 1400 };
const BANDWIDTHS = [70, 100, 140, 200];

/** Demo phrases as consonant-vowel syllables; `_` is a pause, upper case marks stress. */
export const DEMO_PHRASES = [
  { id: 'marino', label: 'Phrase A', syllables: 'MA ri no SU le ta _ SO mi la NE tu' },
  { id: 'lonati', label: 'Phrase B', syllables: 'lo NA ti me SU _ ra LI mo te NA su li' },
];

/** Demo voices; `tract` scales all formants (shorter vocal tract = higher value). */
export const DEMO_VOICES = [
  { id: 'baritone', name: 'Baritone', f0: 108, tract: 1.0, range: 5, rate: 4.4, jitter: 0.005, shimmer: 0.03, breath: 0.02, vibrato: 0.1, seed: 11 },
  { id: 'alto', name: 'Alto', f0: 196, tract: 1.16, range: 7, rate: 5.0, jitter: 0.004, shimmer: 0.025, breath: 0.04, vibrato: 0.15, seed: 23 },
  { id: 'treble', name: 'Treble', f0: 285, tract: 1.34, range: 9, rate: 5.6, jitter: 0.006, shimmer: 0.03, breath: 0.05, vibrato: 0.2, seed: 37 },
  { id: 'husky', name: 'Husky', f0: 142, tract: 1.06, range: 3.5, rate: 3.6, jitter: 0.022, shimmer: 0.12, breath: 0.3, vibrato: 0.05, seed: 41 },
];

const track = () => ({ t: [], v: [] });
const key = (tr, t, v) => { tr.t.push(t); tr.v.push(v); };

function sampler(tr) {
  let i = 0;
  return (t) => {
    while (i + 1 < tr.t.length && tr.t[i + 1] <= t) i++;
    if (i + 1 >= tr.t.length) return tr.v[tr.v.length - 1];
    if (t <= tr.t[i]) return tr.v[i];
    const f = (t - tr.t[i]) / (tr.t[i + 1] - tr.t[i]);
    return tr.v[i] + (tr.v[i + 1] - tr.v[i]) * f;
  };
}

function resonator(bw) {
  const c = -Math.exp((-2 * Math.PI * bw) / SR);
  const r = Math.exp((-Math.PI * bw) / SR);
  let y1 = 0;
  let y2 = 0;
  return (x, f) => {
    const b = 2 * r * Math.cos((2 * Math.PI * f) / SR);
    const y = (1 - b - c) * x + b * y1 + c * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
}

/**
 * Synthesise a demo utterance.
 * @param {object} voice Entry of DEMO_VOICES.
 * @param {object} phrase Entry of DEMO_PHRASES.
 * @returns {{samples: Float32Array, sampleRate: number}}
 */
export function synthVoice(voice, phrase) {
  const rand = prng(voice.seed);
  const formants = [track(), track(), track(), track()];
  const voicing = track();
  const frication = track();
  const accent = track();
  const groups = [];
  const setF = (t, f) => f.forEach((hz, k) => key(formants[k], t, hz * voice.tract));
  const ramp = 0.015;
  let t = 0.12;
  let groupStart = t;
  key(voicing, 0, 0);
  key(voicing, t - 0.01, 0);
  key(frication, 0, 0);
  key(accent, 0, 0);
  for (const syl of phrase.syllables.split(' ')) {
    if (syl === '_') {
      groups.push([groupStart, t]);
      key(voicing, t + 0.05, 0);
      t += 0.38;
      key(voicing, t, 0);
      groupStart = t;
      continue;
    }
    const stressed = syl === syl.toUpperCase();
    const cons = syl[0].toLowerCase();
    const vowel = VOWELS[syl[1].toLowerCase()];
    const dur = (stressed ? 1.3 : 0.92) / voice.rate;
    let lead = 0;
    if (SONORANTS[cons]) {
      lead = 0.065;
      setF(t, [280, SONORANTS[cons], 2500, 3400]);
      setF(t + lead - 0.01, [280, SONORANTS[cons], 2500, 3400]);
      key(voicing, t, 0.35);
      key(voicing, t + lead - 0.01, 0.35);
    } else if (cons === 's') {
      lead = 0.09;
      key(voicing, t, 0);
      key(voicing, t + lead - ramp, 0);
      key(frication, t, 0);
      key(frication, t + ramp, 0.5);
      key(frication, t + lead - ramp, 0.5);
      key(frication, t + lead, 0);
    } else {
      lead = 0.06;
      key(voicing, t, 0);
      key(voicing, t + lead, 0);
      key(frication, t + lead - 0.016, 0);
      key(frication, t + lead - 0.012, 0.6);
      key(frication, t + lead, 0);
    }
    const level = stressed ? 1 : 0.78;
    setF(t + lead + 0.03, vowel);
    setF(t + dur - 0.02, vowel);
    key(voicing, t + lead + ramp, level);
    key(voicing, t + dur - ramp, level * 0.9);
    key(voicing, t + dur, 0.3);
    key(accent, t, 0);
    key(accent, t + dur * 0.5, stressed ? 1 : 0.15);
    key(accent, t + dur, 0);
    t += dur;
  }
  groups.push([groupStart, t]);
  key(voicing, t + 0.05, 0);
  const total = t + 0.2;

  const n = Math.round(total * SR);
  const out = new Float32Array(n);
  const fAt = formants.map(sampler);
  const avAt = sampler(voicing);
  const afAt = sampler(frication);
  const accAt = sampler(accent);
  const filters = BANDWIDTHS.map(resonator);
  const hiss = resonator(1800);
  let phase = 0;
  let jit = 0;
  let shim = 1;
  let prevFlow = 0;
  let group = 0;
  for (let i = 0; i < n; i++) {
    const time = i / SR;
    while (group + 1 < groups.length && time >= groups[group + 1][0]) group++;
    const [g0, g1] = groups[group];
    const pos = Math.max(0, Math.min(1, (time - g0) / (g1 - g0)));
    const st = voice.range * (0.3 - 0.6 * pos) + voice.range * 0.4 * accAt(time) + voice.vibrato * Math.sin(2 * Math.PI * 5.2 * time);
    const f0 = voice.f0 * 2 ** (st / 12) * (1 + jit);
    phase += f0 / SR;
    if (phase >= 1) {
      phase -= 1;
      jit = (rand() * 2 - 1) * voice.jitter * 1.7;
      shim = 1 + (rand() * 2 - 1) * voice.shimmer * 1.7;
    }
    // Note: Rosenberg glottal flow, differentiated to model lip radiation.
    let flow = 0;
    if (phase < 0.4) flow = 0.5 * (1 - Math.cos((Math.PI * phase) / 0.4));
    else if (phase < 0.56) flow = Math.cos((0.5 * Math.PI * (phase - 0.4)) / 0.16);
    const av = avAt(time);
    const noise = rand() * 2 - 1;
    let s = ((flow - prevFlow) * 12 * shim + noise * voice.breath * (0.4 + flow)) * av;
    prevFlow = flow;
    for (let k = 0; k < 4; k++) s = filters[k](s, fAt[k](time));
    out[i] = s + hiss(noise, 5200) * afAt(time) * 0.5;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < n; i++) out[i] *= 0.8 / (peak || 1);
  return { samples: out, sampleRate: SR };
}
