/** The soundtrack: acid techno made live, with resonant bass lines, a phaser and a drum machine. */

const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const BAR = 16;
/** Bars per section: groove, second line, break, full. */
const SECTION = 8;

/**
 * Bass lines of 16 steps. Notes are semitones above the root, `.` rests.
 * Marks: `a` accent, `s` slide into this note, `b` both.
 */
const line = (notes, marks) => notes.trim().split(/\s+/).map((n, i) => (n === "." ? null : { n: Number(n), accent: /[ab]/.test(marks[i]), slide: /[sb]/.test(marks[i]) }));
const LINES = [
  line("0 0 12 .  0 3 0 13  .  0 12 10  0 . 1 0", "a-s--a-s--a-s-b-"),
  line("0 12 0 0  . 15 12 .  0 1 . 13  12 0 10 0", "-as--as--a-bs-a-"),
  line("0 . 0 7  12 . 6 7  0 0 . 19  18 12 . 1", "a--s-a-s-a-a-b-s"),
  line("12 0 0 13  0 0 15 0  12 . 0 18  0 13 12 0", "a--b--a-s--b-as-"),
];
/** The answering line, an octave up and only when things get hot. */
const HIGH = [
  line(". . 12 .  . 15 . .  13 . . 12  . . 10 .", "--a--b--a--s--a-"),
  line("0 . . 12  . . 13 .  . 12 . .  18 . 15 13", "a--b--a--s--a-bs"),
];
/** Root and stab chord for each four bars. */
const ROOTS = [
  { root: 28, chord: [52, 59, 62, 67] }, { root: 28, chord: [52, 59, 62, 67] },
  { root: 31, chord: [55, 58, 62, 69] }, { root: 29, chord: [53, 60, 63, 67] },
];
const STABS = [3, 6, 11];

export class Music {
  /** @param {BaseAudioContext} ctx @param {AudioNode} out @param {AudioBuffer} noise */
  constructor(ctx, out, noise) {
    Object.assign(this, { ctx, noise, heat: 0, step: 0 });
    this.drums = this.gain(0.9, out);
    // Note: everything but the drums ducks under the kick.
    this.pump = this.gain(1, out);
    this.phaser = this.makePhaser(this.pump);
    this.echo = this.makeEcho(this.pump);
    this.low = this.makeAcid("sawtooth", 0.3, 0.35, 0.12);
    this.high = this.makeAcid("square", 0.13, 0.8, 0.5);
    this.sub = this.makeSub();
  }

  get tempo() {
    return 138 + Math.min(8, this.heat) * 1.5;
  }

  gain(value, to) {
    const g = this.ctx.createGain();
    g.gain.value = value;
    if (to) g.connect(to);
    return g;
  }

  filter(type, frequency, q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    return f;
  }

  /** Six all-pass stages swept by a slow wave, with feedback. */
  makePhaser(out) {
    const input = this.gain(1);
    const mix = this.gain(0.7, out);
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.11;
    lfo.start();
    let node = input;
    for (let i = 0; i < 6; i++) {
      const stage = this.filter("allpass", 700 + i * 260, 0.6);
      const depth = this.gain(2300, stage.detune);
      lfo.connect(depth);
      node.connect(stage);
      node = stage;
    }
    const back = this.gain(0.62);
    const wait = this.ctx.createDelay(0.05);
    wait.delayTime.value = 0.003;
    node.connect(back).connect(wait).connect(input);
    input.connect(mix);
    node.connect(mix);
    return input;
  }

  makeEcho(out) {
    const input = this.gain(1);
    const wait = this.ctx.createDelay(1);
    wait.delayTime.value = (60 / 138) * 0.75;
    const tone = this.filter("bandpass", 1500, 0.5);
    input.connect(wait).connect(tone).connect(out);
    tone.connect(this.gain(0.5, wait));
    return input;
  }

  /** One oscillator that never stops, so notes can slide into each other. */
  makeAcid(type, volume, toPhaser, toEcho) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.start();
    const first = this.filter("lowpass", 200, 1);
    const second = this.filter("lowpass", 200, 14);
    const amp = this.gain(0);
    const drive = this.ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 513 }, (_, i) => Math.tanh((i / 256 - 1) * 3.2));
    drive.oversample = "2x";
    const level = this.gain(volume);
    osc.connect(first).connect(second).connect(amp).connect(drive).connect(level);
    level.connect(this.gain(1 - toPhaser, this.pump));
    level.connect(this.gain(toPhaser, this.phaser));
    level.connect(this.gain(toEcho, this.echo));
    return { osc, first, second, amp };
  }

  makeSub() {
    const osc = this.ctx.createOscillator();
    osc.start();
    const amp = this.gain(0, this.pump);
    osc.connect(amp);
    return { osc, amp };
  }

  acid(voice, note, { accent, slide }, open, at, length) {
    const { osc, first, second, amp } = voice;
    if (slide) osc.frequency.setTargetAtTime(hz(note), at, 0.022);
    else osc.frequency.setValueAtTime(hz(note), at);
    const base = 130 + open * 900;
    const peak = Math.min(9000, base * (accent ? 7 : 3.6) + open * 1400);
    for (const f of [first, second]) {
      if (!slide) f.frequency.setValueAtTime(peak, at);
      f.frequency.setTargetAtTime(base, at + 0.002, accent ? 0.05 : 0.09 + open * 0.05);
    }
    second.Q.setValueAtTime(12 + open * 6 + (accent ? 3 : 0), at);
    amp.gain.setTargetAtTime(accent ? 0.75 : 0.45, at, 0.002);
    amp.gain.setTargetAtTime(0, at + length * (slide ? 1.05 : 0.62), 0.012);
  }

  tone(from, to, length, volume, at, out, { type = "sine", drop = 0.03 } = {}) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.setTargetAtTime(to, at, drop);
    const amp = this.gain(0, out);
    amp.gain.setValueAtTime(volume, at);
    amp.gain.setTargetAtTime(0, at + length * 0.35, length * 0.2);
    osc.connect(amp);
    osc.start(at);
    osc.stop(at + length * 1.6);
  }

  hiss(type, cutoff, length, volume, at, { q = 1, out = this.drums, rise = 0 } = {}) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = this.filter(type, cutoff, q);
    const amp = this.gain(0, out);
    if (rise) {
      filter.frequency.setValueAtTime(cutoff, at);
      filter.frequency.exponentialRampToValueAtTime(rise, at + length);
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.exponentialRampToValueAtTime(volume, at + length);
    } else {
      amp.gain.setValueAtTime(volume, at);
      amp.gain.exponentialRampToValueAtTime(0.0001, at + length);
    }
    source.connect(filter).connect(amp);
    source.start(at, Math.random() * 0.3);
    source.stop(at + length + 0.01);
  }

  kick(at) {
    this.tone(210, 47, 0.3, 0.95, at, this.drums, { drop: 0.022 });
    this.hiss("highpass", 2500, 0.012, 0.35, at);
    this.pump.gain.setValueAtTime(0.28, at);
    this.pump.gain.setTargetAtTime(1, at + 0.03, 0.07);
  }

  stab(chord, length, volume, at) {
    const filter = this.filter("lowpass", 500, 5);
    filter.frequency.setValueAtTime(700 + this.heat * 350, at);
    filter.frequency.setTargetAtTime(300, at, length * 0.3);
    filter.connect(this.phaser);
    filter.connect(this.gain(0.5, this.echo));
    for (const n of chord) for (const cents of [-0.09, 0.09]) this.tone(hz(n + cents), hz(n + cents), length, volume, at, filter, { type: "sawtooth" });
  }

  /** Plays the next sixteenth and returns its length in seconds. */
  next(at) {
    const sixteenth = 60 / this.tempo / 4;
    const beat = this.step % BAR;
    const bar = Math.floor(this.step / BAR);
    const section = Math.floor(bar / SECTION) % 4;
    const { heat } = this;
    const hot = heat >= 3;
    // Note: a hot game skips the quiet break.
    const quiet = section === 2 && !hot;
    const { root, chord } = ROOTS[Math.floor(bar / 4) % ROOTS.length];
    const fill = bar % SECTION === SECTION - 1;
    // Note: the filter opens slowly over sixteen bars and further with the chain.
    const sweep = 0.5 - 0.5 * Math.cos((this.step / (BAR * 16)) * Math.PI * 2);
    const open = Math.min(1, 0.08 + sweep * 0.45 + heat * 0.08);

    const low = LINES[Math.floor(bar / 2) % LINES.length][beat];
    if (low) this.acid(this.low, root + 12 + low.n, low, open, at, sixteenth);
    const high = HIGH[bar % HIGH.length][beat];
    if (high && (hot || section === 1 || section === 3)) this.acid(this.high, root + 24 + high.n, high, Math.min(1, open + 0.2), at, sixteenth);

    if (!quiet) {
      if (beat % 4 === 0 || (fill && hot && beat > 11)) this.kick(at);
      if (beat % 4 === 2) {
        this.sub.osc.frequency.setValueAtTime(hz(root + 12), at);
        this.sub.amp.gain.setTargetAtTime(0.42, at, 0.004);
        this.sub.amp.gain.setTargetAtTime(0, at + sixteenth * 1.4, 0.02);
        this.hiss("highpass", 7500, 0.16, 0.24, at);
      }
      if (beat % 8 === 4) for (const [late, v] of [[0, 0.4], [0.011, 0.3], [0.022, 0.5]]) this.hiss("bandpass", 1500, late === 0.022 ? 0.17 : 0.02, v, at + late, { q: 0.8 });
    }
    this.hiss("highpass", 9500, 0.03, beat % 2 ? 0.07 : 0.12, at);
    if (heat >= 1 && [2, 5, 7, 10, 13, 15].includes(beat)) this.tone(beat % 5 ? 420 : 560, 300, 0.07, 0.16, at, this.drums, { type: "triangle" });
    if (heat >= 4 && beat % 2 === 0) this.hiss("bandpass", 6200, 0.22, 0.16, at, { q: 2.5 });
    if (fill && beat >= 8) this.hiss("bandpass", 2100, 0.07, 0.1 + (beat - 8) * 0.045, at, { q: 0.7 });

    if (quiet && beat === 0) this.stab(chord, sixteenth * 15, 0.045, at);
    else if (!quiet && section !== 0 && STABS.includes(beat)) this.stab(chord, 0.24, 0.05, at);
    if (section === 2 && bar % SECTION === SECTION - 2 && beat === 0) this.hiss("bandpass", 400, sixteenth * 32, 0.3, at, { q: 3, out: this.phaser, rise: 8000 });

    this.step++;
    return sixteenth;
  }
}
