import { arrange, CHORDS, PARTS, pitch, SONGS } from "./songs.js";

const hz = (note) => 440 * 2 ** ((note - 69) / 12);

/** Plays the songs with oscillators and noise. */
export function createMusic(ctx, out) {
  const mix = ctx.createGain();
  mix.connect(out);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const echo = ctx.createDelay(1);
  const feedback = ctx.createGain();
  feedback.gain.value = 0.36;
  echo.connect(feedback).connect(echo);
  echo.connect(mix);
  const grit = ctx.createWaveShaper();
  grit.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 5));
  const gritOut = ctx.createGain();
  gritOut.gain.value = 0.42;
  grit.connect(gritOut).connect(mix);
  let song = null;
  let parts = {};
  let step = 0;
  let next = 0;
  let timer = 0;

  /** One oscillator with a filter that moves from `from` to `to` and a volume that rises and fades. */
  function tone(freq, at, length, gain, { type = "sawtooth", from = 1700, to = from * 0.25, attack = 0.004, detune = 0, q = 5, send = 0, into = mix, wave = 0 } = {}) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = detune;
    if (wave) {
      // Note: a slow bend in pitch makes long notes sound sung.
      osc.detune.setValueAtTime(detune, at);
      for (let t = 0.12, k = 1; t < length; t += 0.09, k = -k) osc.detune.linearRampToValueAtTime(detune + k * wave, at + t);
    }
    filter.type = "lowpass";
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, to), at + length);
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.linearRampToValueAtTime(gain, at + Math.min(attack, length * 0.5));
    amp.gain.exponentialRampToValueAtTime(0.001, at + length);
    osc.connect(filter).connect(amp).connect(into);
    if (send) amp.connect(echo);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }
  /** A sine that shakes another sine: bells, glass and steel. */
  function ringing(freq, at, length, gain, ratio, depth, send = 1) {
    const [body, shake] = [ctx.createOscillator(), ctx.createOscillator()];
    const [amp, much] = [ctx.createGain(), ctx.createGain()];
    body.frequency.value = freq;
    shake.frequency.value = freq * ratio;
    much.gain.setValueAtTime(freq * depth, at);
    much.gain.exponentialRampToValueAtTime(1, at + length * 0.7);
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.001, at + length);
    shake.connect(much).connect(body.frequency);
    body.connect(amp).connect(mix);
    if (send) amp.connect(echo);
    for (const osc of [body, shake]) {
      osc.start(at);
      osc.stop(at + length + 0.02);
    }
  }
  function hiss(at, length, gain, freq, type = "highpass") {
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    src.buffer = noise;
    filter.type = type;
    filter.frequency.value = freq;
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.001, at + length);
    src.connect(filter).connect(amp).connect(mix);
    src.start(at);
    src.stop(at + length);
  }
  function thump(at, from, to, length, gain) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length * 0.45);
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.001, at + length);
    osc.connect(amp).connect(mix);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  const DRUMS = {
    kick: (at, k) => thump(at, 150, 42, 0.26, 0.85 * k),
    snare(at, k) {
      hiss(at, 0.17, 0.32 * k, 1400);
      thump(at, 260, 150, 0.1, 0.25 * k);
    },
    hat: (at, k) => hiss(at, 0.045, 0.15 * k, 7000),
    tom(at, k, i) {
      const low = [92, 110, 74, 128][Math.floor(i / 4)];
      thump(at, low * 1.7, low, 0.3, 0.55 * k);
      hiss(at, 0.05, 0.1 * k, 900, "bandpass");
    },
    anvil: (at, k) => ringing(620, at, 0.32, 0.13 * k, 2.76, 3.2, 0),
  };
  const VOICES = {
    saw: (f, at, n, g) => tone(f, at, n, 0.5 * g, { from: 300 + 1300 * ((step % 128) / 128), into: grit, q: 7 }),
    sub(f, at, n, g) {
      tone(f, at, n * 1.5, 0.5 * g, { type: "triangle", from: 900, to: 300, q: 1 });
      tone(f * 2, at, n, 0.13 * g, { type: "square", from: 700 });
    },
    wobble: (f, at, n, g) => tone(f, at, n * 1.2, 0.55 * g, { from: step % 3 ? 260 : 1500, to: step % 3 ? 1500 : 220, q: 11, into: grit }),
    square: (f, at, n, g) => tone(f, at, n, 0.2 * g, { type: "square", from: 2600, send: 1 }),
    pluck: (f, at, n, g) => tone(f, at, Math.min(n, 0.24), 0.17 * g, { from: 3200, to: 300, q: 3, send: 1 }),
    guitar(f, at, n, g) {
      for (const [k, detune] of [[1, -5], [1.5, 4], [2, 6]]) tone(f * k, at, n * 1.05, 0.2 * g, { from: 2600, to: 1300, detune, q: 1, into: grit, wave: n > 0.4 ? 9 : 0 });
    },
    reed(f, at, n, g) {
      tone(f, at, n, 0.12 * g, { type: "square", from: 700, to: 1900, attack: 0.03, q: 8, wave: 28, send: 1 });
      tone(f / 2, at, n, 0.1 * g, { from: 500, to: 900, attack: 0.03, q: 4 });
    },
    horn(f, at, n, g) {
      for (const [k, detune] of [[1, -8], [1, 8], [2, 0]]) tone(f * k, at, n * 1.1, 0.13 * g, { from: 420, to: 2100, attack: 0.05, detune, q: 1, send: k === 2 });
    },
    choir(f, at, n, g) {
      for (const detune of [-14, 0, 13]) tone(f, at, n * 1.25, 0.095 * g, { from: 1500, to: 1100, attack: 0.09, detune, q: 1, wave: 7, send: !detune });
    },
    bell: (f, at, n, g) => ringing(f, at, Math.max(0.5, n * 1.6), 0.24 * g, 3.5, 2.2),
    glass: (f, at, n, g) => ringing(f, at, Math.max(0.35, n * 1.5), 0.2 * g, 2, 1.1),
  };

  function play(at) {
    const bar = Math.floor(step / 16);
    const part = PARTS[Math.floor(bar / 8) % PARTS.length];
    const i = step % 16;
    const sixteenth = 15 / song.tempo;
    const late = i % 2 ? at + song.swing * sixteenth : at;
    const place = (step * song.rate) % 128;
    const chord = CHORDS[Math.floor(place / 16)];

    // Note: in the quiet part the drums come back over the last two bars.
    const rising = part.rise && bar % 8 > 5;
    if (part.drums || rising) {
      for (const [name, line] of Object.entries(song.drums)) {
        if (line[i] !== ".") DRUMS[name](late, (line[i] === "x" ? 1 : 0.5) * (part.drums ?? 0.6), i);
      }
      if (part.drums && bar % 8 === 7 && i > 11) DRUMS.snare(late, 0.35 + (i - 11) * 0.13);
      if (rising && bar % 8 === 7 && i % 2 === 0) DRUMS.snare(at, 0.2 + i * 0.04);
      if (bar % 8 === 0 && i === 0) hiss(at, 0.39, 0.22, 4200);
    }
    const deep = song.bass.line[i];
    if (part.bass && deep !== ".") VOICES[song.bass.voice](hz(pitch(song, chord + Number(deep))), late, sixteenth * 1.4, 1);
    if (Number.isInteger(place)) {
      for (const name of ["lead", "side", "spark"]) {
        const loud = part[name];
        if (!loud || !song[name]) continue;
        const { voice, octave } = song[name];
        for (const [degree, length, k] of parts[name][place]) VOICES[voice](hz(pitch(song, degree, octave)), late, (length * sixteenth) / song.rate, loud * k * (name === "spark" ? 0.5 : 1));
      }
      if (part.pad && place % 16 === 0) {
        for (const d of [0, 2, 4]) for (const detune of [-9, 9]) tone(hz(pitch(song, chord + d, 1)), at, (15.5 * sixteenth) / song.rate, 0.03 * part.pad * song.pad, { from: 700, to: 1500, attack: 0.3, detune, q: 1, send: detune > 0 });
      }
    }
  }
  function open(id) {
    song = SONGS[id] ?? SONGS.menu;
    parts = Object.fromEntries(["lead", "side", "spark"].filter((name) => song[name]).map((name) => [name, arrange(song[name])]));
    mix.gain.value = song.gain;
    // Note: a dotted eighth fits between the beats of every song.
    echo.delayTime.value = 45 / song.tempo;
    step = 64;
    next = ctx.currentTime + 0.08;
  }
  function fill(until) {
    while (next < until) {
      play(next);
      step++;
      next += 15 / song.tempo;
    }
  }

  return {
    start(id) {
      this.stop();
      open(id);
      timer = setInterval(() => {
        // Note: after a stall the song resumes instead of rushing through missed steps.
        if (next < ctx.currentTime - 0.2) next = ctx.currentTime + 0.05;
        fill(ctx.currentTime + 0.3);
      }, 30);
    },
    stop() {
      clearInterval(timer);
      timer = 0;
    },
    /** For a context that renders to a file: loads a song, then writes its notes up to a time. */
    open,
    fill,
  };
}
