// Note: Pure mapping from a voice profile to sigil geometry, motion parameters and a legend.
import { HOP_SECONDS, IDENTITY_GROUPS, MEL_BANDS } from './analyze.js';
import { prng } from './dsp.js';

/** Radial layout of the sigil in unit-circle coordinates, centre to rim. */
export const RADII = {
  seed: 0.05,
  kaleido: [0.075, 0.3],
  cycle: 0.385,
  cycleAmp: 0.06,
  corona: [0.47, 0.63],
  groove: [0.66, 0.86],
  rhythm: [0.875, 0.915],
  code: [0.935, 0.985],
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const norm = (v, lo, hi) => clamp01((v - lo) / (hi - lo));
const bark = (hz) => 26.81 / (1 + 1960 / hz) - 0.53;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/**
 * Position of the pitch groove at a point in time.
 * @param {object} groove Groove layer of a sigil.
 * @param {number} progress Fraction of the spoken span, 0..1.
 * @returns {{angle: number, centre: number, lane: number}} Angle in radians, lane centre radius and lane width.
 */
export function grooveAt(groove, progress) {
  const lane = (RADII.groove[1] - RADII.groove[0]) / groove.revolutions;
  return {
    angle: -Math.PI / 2 + 2 * Math.PI * groove.revolutions * progress,
    centre: RADII.groove[0] + lane / 2 + (RADII.groove[1] - RADII.groove[0] - lane) * progress,
    lane,
  };
}

/**
 * Build the sigil for a profile.
 * @param {object} p Profile from analyzeVoice with `ok === true`.
 * @returns {object} Sigil: palette, one entry per layer, motion parameters.
 */
export function buildSigil(p) {
  const f = p.frames;
  const pitchPos = norm(Math.log2(p.pitch.baseline), Math.log2(50), Math.log2(260));
  const order = Math.max(3, Math.min(12, Math.round(3 + 9 * pitchPos)));
  let step = 1 + Math.round(norm(p.pitch.stdSt, 0, 5) * (Math.floor((order - 1) / 2) - 1));
  while (step > 1 && gcd(order, step) !== 1) step--;
  const brightness = norm(Math.log2(p.spectrum.centroid), Math.log2(300), Math.log2(3500));
  const hue = (((255 - 300 * pitchPos) % 360) + 360) % 360;
  const palette = {
    hue,
    hue2: (hue + 40 + 120 * brightness) % 360,
    sat: 55 + 40 * norm(p.texture.hnr, 5, 25),
  };

  // Note: Kaleidoscope, every voiced frame becomes a point (F2 = angle inside a mirror wedge, F1 = radius).
  const points = [];
  let prevValid = false;
  for (let i = 0; i < f.n; i++) {
    const valid = f.f1[i] > 0 && f.f2[i] > 0;
    if (valid) {
      points.push({
        u: norm(bark(f.f2[i]), bark(700), bark(3000)),
        v: norm(bark(f.f1[i]), bark(220), bark(1050)),
        c: norm(f.f3[i], 2000, 3600),
        w: norm(f.db[i], -40, -12),
        join: prevValid,
      });
    }
    prevValid = valid;
  }

  // Note: Groove, time runs clockwise from the top and pitch pushes the trace in or out of its lane.
  const t0 = p.span.t0;
  const length = Math.max(0.1, p.span.t1 - p.span.t0);
  const groove = { revolutions: Math.max(1, Math.min(4, Math.ceil(length / 8))), trace: [], dust: [], t0, length };
  const lowSt = 12 * Math.log2(p.pitch.low / p.pitch.median);
  const highSt = 12 * Math.log2(p.pitch.high / p.pitch.median);
  groove.semitones = Math.max(3, 1.25 * Math.max(-lowSt, highSt));
  const rand = prng(Math.round(p.pitch.median * 100) + f.n);
  const first = Math.round(t0 / HOP_SECONDS);
  const last = Math.min(f.n, Math.round(p.span.t1 / HOP_SECONDS));
  for (let i = first; i < last; i++) {
    if (!f.active[i]) continue;
    const progress = (i * HOP_SECONDS - t0) / length;
    const at = grooveAt(groove, progress);
    const loud = norm(f.db[i], -45, -12);
    if (f.f0[i]) {
      const st = 12 * Math.log2(f.f0[i] / p.pitch.median);
      groove.trace.push({
        angle: at.angle,
        radius: at.centre + Math.max(-1, Math.min(1, st / groove.semitones)) * at.lane * 0.42,
        width: loud,
        tone: norm(Math.log2(f.centroid[i] || 300), Math.log2(300), Math.log2(3500)),
        join: i > first && f.f0[i - 1] > 0,
        progress,
      });
    } else {
      const spread = at.lane * (0.12 + 0.3 * norm(f.flatness[i], 0, 0.5));
      for (let k = 0; k < 1 + Math.round(3 * loud); k++) {
        groove.dust.push({
          angle: at.angle + (rand() - 0.5) * 0.02,
          radius: at.centre + (rand() * 2 - 1) * spread,
          size: 0.4 + loud * rand(),
          progress,
        });
      }
    }
  }

  const levels = Array.from(p.identity, (v) => Math.min(3, Math.floor(v * 4)));
  const rate = p.rhythm.rate;
  return {
    palette,
    seed: { order, step },
    kaleido: { order, points },
    cycle: { wave: p.cycle.wave, harmonics: p.cycle.harmonics.length },
    corona: {
      levels: Array.from(p.spectrum.ltas, (v) => norm(v, -50, 0)),
      flicker: Array.from(p.spectrum.bandStd, (v) => norm(v, 0.5, 3.5)),
      timbre: Array.from(p.identity.subarray(27, 39)),
      ref: p.spectrum.ref,
    },
    groove,
    rhythm: {
      ticks: p.rhythm.nuclei.map((nu) => ({ progress: clamp01((nu.t - t0) / length), strength: norm(nu.prominence, 3, 30) })),
      pauses: p.rhythm.pauses.map((pa) => ({ from: (pa.t0 - t0) / length, to: (pa.t1 - t0) / length })),
    },
    code: { levels, groups: IDENTITY_GROUPS },
    motion: {
      kaleidoSpin: (p.pitch.drift >= 0 ? 1 : -1) * (0.004 + 0.003 * rate),
      cycleSpin: 0.02 * (p.pitch.median / 150),
      wobble: norm(p.texture.jitter, 0, 3),
      shimmer: norm(p.texture.shimmer, 0, 1.6),
      pulseHz: p.texture.vibratoRate || 5,
      pulse: 0.06 + 0.3 * norm(p.texture.vibratoCents, 0, 80),
      coronaHz: Math.max(0.3, rate / 4),
      dust: Math.round(12 + 220 * clamp01(1 - (p.texture.hnr - 6) / 16)),
    },
  };
}

/**
 * Legend of a sigil: what each layer shows and the measured values behind it.
 * @param {object} p Profile from analyzeVoice.
 * @param {object} s Sigil from buildSigil.
 * @returns {{id: string, title: string, value: string, rule: string, facts: string[]}[]}
 */
export function describeSigil(p, s) {
  const n = (v, d = 0) => Number(v).toFixed(d);
  const kHz = (v) => `${n(v / 1000, 2)} kHz`;
  return [
    {
      id: 'seed',
      title: 'Seed',
      value: `baseline ${n(p.pitch.baseline)} Hz · ${s.seed.order}-point star`,
      rule: 'The pitch baseline, the floor a voice keeps returning to, sets the number of points (50–260 Hz → 3–12) and the base colour. Pitch spread sets the star step. It pulses at the vibrato rate.',
      facts: [
        `Median ${n(p.pitch.median)} Hz (${p.pitch.note})`,
        `Range ${n(p.pitch.low)}–${n(p.pitch.high)} Hz (${n(p.pitch.rangeSt, 1)} semitones)`,
        `Spread ${n(p.pitch.stdSt, 2)} semitones`,
        `Vibrato ${n(p.texture.vibratoRate, 1)} Hz, ±${n(p.texture.vibratoCents)} cents`,
      ],
    },
    {
      id: 'kaleido',
      title: 'Vowel kaleidoscope',
      value: `F1 ${n(p.formants.f1)} · F2 ${n(p.formants.f2)} · F3 ${n(p.formants.f3)} Hz`,
      rule: `Each voiced 10 ms frame is one point: F2 is the angle inside a mirror wedge, F1 the distance from the centre, F3 the tint. The wedge repeats ${s.kaleido.order}× around the seed. It turns with the speech rate, clockwise for rising intonation.`,
      facts: [
        `F4 ${p.formants.f4 ? `${n(p.formants.f4)} Hz` : 'not resolved'}`,
        `Vocal tract length ≈ ${n(p.formants.vtl, 1)} cm`,
        `Vowel spread ${n(p.formants.spread, 2)} Bark`,
        `${s.kaleido.points.length} frames plotted`,
      ],
    },
    {
      id: 'cycle',
      title: 'Cycle ring',
      value: `${s.cycle.harmonics} harmonics · jitter ${n(p.texture.jitter, 2)} %`,
      rule: 'One average glottal cycle wrapped around a circle: the mean vocal tract response sampled at the harmonics of the median pitch. Jitter makes it tremble, shimmer makes it breathe.',
      facts: [
        `Shimmer ${n(p.texture.shimmer, 2)} dB`,
        `Harmonics-to-noise ≈ ${n(p.texture.hnr, 1)} dB`,
        `Voiced ${n(p.texture.voicedFraction * 100)} % of speech (${n(p.voicedSeconds, 1)} s)`,
      ],
    },
    {
      id: 'corona',
      title: 'Spectral corona',
      value: `centroid ${kHz(p.spectrum.centroid)} · tilt ${n(p.spectrum.tilt, 1)} dB/oct`,
      rule: `${MEL_BANDS} mel bands of the long-term spectrum, low at the bottom, high at the top, mirrored. Bars flicker by how much each band varies and follow the live spectrum during playback. The white polygon is the cepstral timbre (MFCC 1–12).`,
      facts: [
        `85 % roll-off ${kHz(p.spectrum.rolloff)}`,
        `Flatness ${n(p.spectrum.flatness, 3)}`,
        `Floating dust ∝ breathiness (low HNR)`,
      ],
    },
    {
      id: 'groove',
      title: 'Pitch groove',
      value: `${n(s.groove.length, 1)} s · ${s.groove.revolutions} turn${s.groove.revolutions > 1 ? 's' : ''} · ±${n(s.groove.semitones, 1)} st`,
      rule: 'The utterance over time, clockwise from the top. Pitch moves the trace outward (higher) or inward (lower) around the median, loudness sets the width, brightness the colour. Unvoiced sounds scatter as dust, silence leaves a gap.',
      facts: [
        `Intonation drift ${p.pitch.drift >= 0 ? '+' : ''}${n(p.pitch.drift, 1)} st/s`,
        `Liveliness ${n(p.pitch.liveliness, 1)} st/s`,
      ],
    },
    {
      id: 'rhythm',
      title: 'Rhythm ticks',
      value: `${p.rhythm.nuclei.length} syllables · ${n(p.rhythm.rate, 1)} /s`,
      rule: 'One tick per syllable nucleus at its moment in time, longer for stronger syllables. Arcs mark pauses.',
      facts: [
        `Articulation rate ${n(p.rhythm.articulationRate, 1)} /s`,
        `${p.rhythm.pauses.length} pause${p.rhythm.pauses.length === 1 ? '' : 's'}, ${n(p.rhythm.pauseRatio * 100)} % of the time`,
        `Rhythm variability (nPVI) ${n(p.rhythm.npvi)}`,
      ],
    },
    {
      id: 'code',
      title: 'Code ring',
      value: '64 cells · 4 levels',
      rule: 'The identity vector: 15 pitch, 8 vocal tract, 32 timbre, 5 texture and 4 rhythm measures, each quantised to four fill levels. Similar voices give similar rings.',
      facts: IDENTITY_GROUPS.map((g) => `${g.label}: cells ${g.from + 1}–${g.to}`),
    },
  ];
}
