/** Sound effects made with two-operator FM, and the clock of the soundtrack. */
import { Music } from "./music.js";

const hz = (note) => 440 * 2 ** ((note - 69) / 12);

const MUSIC_VOLUME = 0.32;

export class Sound {
  constructor() {
    this.context = null;
    this.effectsOn = true;
    this.musicOn = true;
    this.heat = 0;
    this.last = {};
  }

  /** Browsers only allow sound after a key press or click. */
  wake() {
    if (!this.context) {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!Context) return;
      const ctx = (this.context = new Context());
      this.master = ctx.createDynamicsCompressor();
      this.master.connect(ctx.destination);
      this.effects = ctx.createGain();
      this.effects.gain.value = 0.55;
      this.effects.connect(this.master);
      this.fade = ctx.createGain();
      this.fade.gain.value = 0;
      this.fade.connect(this.master);
      const length = ctx.sampleRate * 0.5;
      this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.music = new Music(ctx, this.fade, this.noise);
      this.nextTime = ctx.currentTime + 0.1;
    }
    if (this.context.state === "suspended") this.context.resume();
  }

  /** Plays one FM note. */
  fm(freq, { at = 0, length = 0.2, ratio = 2, depth = 2, volume = 0.3, slide = 1, out = this.effects, type = "sine" } = {}) {
    const ctx = this.context;
    const start = Math.max(ctx.currentTime, at || ctx.currentTime);
    const [carrier, mod, modGain, amp] = [ctx.createOscillator(), ctx.createOscillator(), ctx.createGain(), ctx.createGain()];
    carrier.type = type;
    carrier.frequency.setValueAtTime(freq, start);
    carrier.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), start + length);
    mod.frequency.value = freq * ratio;
    modGain.gain.setValueAtTime(freq * depth, start);
    modGain.gain.exponentialRampToValueAtTime(1, start + length);
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(volume, start + 0.004);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + length);
    mod.connect(modGain).connect(carrier.frequency);
    carrier.connect(amp).connect(out);
    for (const o of [carrier, mod]) {
      o.start(start);
      o.stop(start + length + 0.02);
    }
  }

  hiss(length, cutoff, volume, { at = 0, out = this.effects, type = "lowpass" } = {}) {
    const ctx = this.context;
    const start = Math.max(ctx.currentTime, at || ctx.currentTime);
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = cutoff;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(volume, start);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + length);
    source.connect(filter).connect(amp).connect(out);
    source.start(start, Math.random() * 0.1);
    source.stop(start + length);
  }

  phrase(notes, gap, options = {}) {
    const now = this.context.currentTime;
    notes.forEach((n, i) => this.fm(hz(n), { at: now + i * gap, length: gap * 2.4, ratio: 3, depth: 1.6, volume: 0.24, ...options }));
  }

  play(cue, data = {}) {
    if (!this.context || !this.effectsOn || this.context.state !== "running") return;
    const now = this.context.currentTime;
    if (now - (this.last[cue] ?? -1) < 0.03) return;
    this.last[cue] = now;
    const pitch = 0.95 + Math.random() * 0.1;
    // Note: longer chains sound higher.
    const rise = 2 ** (Math.min(48, data.chain ?? 0) / 40);
    const sounds = {
      flip: () => { this.hiss(0.05, 1800, 0.5); this.fm(120, { length: 0.07, slide: 0.5, volume: 0.5 }); },
      knock: () => {
        const v = Math.min(0.4, data.impact / 3500);
        this.hiss(0.04, 900, v);
        this.fm(210 * pitch, { length: 0.05, ratio: 1.4, depth: 1, volume: v * 0.6 });
      },
      click: () => this.fm(2400, { length: 0.05, ratio: 2.7, depth: 1, volume: 0.2 }),
      bumper: () => {
        const base = [330, 392, 494][Number(data.id?.slice(-1)) || 0];
        this.fm(base * 1.5 * rise, { length: 0.28, ratio: 1.5, depth: 5, slide: 0.45, volume: 0.42 });
        this.hiss(0.06, 1200, 0.4);
      },
      sling: () => { this.fm(480 * rise, { length: 0.12, ratio: 0.5, depth: 5, slide: 0.35, volume: 0.35 }); this.hiss(0.05, 2400, 0.4); },
      spin: () => this.fm(800 * rise, { length: 0.05, ratio: 3.5, depth: 1.5, volume: 0.14 }),
      target: () => this.fm(660 * rise, { length: 0.22, ratio: 3.5, depth: 2.5, volume: 0.32 }),
      drop: () => { this.hiss(0.09, 700, 0.6); this.fm(294 * rise, { length: 0.2, ratio: 2, depth: 3, slide: 0.6, volume: 0.35 }); },
      raise: () => this.hiss(0.08, 500, 0.35),
      lane: () => this.phrase([81, 88], 0.05),
      rampEnter: () => this.fm(180, { length: 0.45, ratio: 1, depth: 3, slide: 2.6, volume: 0.2 }),
      ramp: () => this.phrase([69, 74, 77, 81], 0.06),
      orbit: () => this.phrase([72, 76, 81], 0.06),
      combo: () => this.phrase([74, 78, 81, 86].map((n) => n + Math.min(6, data.count)), 0.05),
      launch: () => { this.hiss(0.18, 1500, 0.5); this.fm(110, { length: 0.5, ratio: 1, depth: 4, slide: 5, volume: 0.25 }); },
      kickback: () => { this.hiss(0.2, 2500, 0.7); this.phrase([57, 64, 69, 76], 0.05); },
      dock: () => this.phrase([62, 57, 50], 0.1, { ratio: 1, depth: 3 }),
      eject: () => { this.hiss(0.12, 1000, 0.7); this.fm(90, { length: 0.2, slide: 2, volume: 0.5 }); },
      mission: () => this.phrase([64, 71, 76, 71, 79, 76], 0.07),
      tick: () => this.fm(1300, { length: 0.04, ratio: 2, depth: 1, volume: 0.2 }),
      prize: () => this.phrase([76, 80, 83, 88, 92, 95], 0.05, { volume: 0.32 }),
      tier: () => this.phrase([64, 71, 76, 83].map((n) => n + data.tier * 2), 0.04, { depth: 4, volume: 0.32 }),
      chainEnd: () => this.phrase([88, 83, 79, 76, 88], 0.05),
      novaUp: () => this.phrase([64, 68, 71, 76, 80].map((n) => n + data.level), 0.05, { depth: 4 }),
      supernova: () => { this.hiss(0.5, 700, 1); this.fm(60, { length: 1.4, ratio: 1.4, depth: 9, slide: 0.4, volume: 0.7 }); this.phrase([88, 92, 95, 100], 0.09); },
      hyper: () => { this.hiss(0.5, 3500, 0.6); this.fm(90, { length: 1.2, ratio: 1.5, depth: 7, slide: 9, volume: 0.4 }); },
      hyperEnd: () => this.fm(700, { length: 0.8, ratio: 1.5, depth: 4, slide: 0.12, volume: 0.35 }),
      award: () => this.phrase([74, 79, 83, 86], 0.07),
      missionDone: () => this.phrase([74, 77, 81, 86, 81, 86, 89], 0.09),
      extra: () => this.phrase([79, 83, 86, 91, 86, 91], 0.08),
      jackpot: () => this.phrase([86, 81, 86, 90, 93, 98].map((n) => n + Math.min(8, data.step ?? 0)), 0.06, { volume: 0.3 }),
      super: () => this.phrase([74, 78, 81, 86, 90, 93, 98, 102], 0.07, { volume: 0.32 }),
      multiball: () => this.phrase([50, 57, 62, 66, 69, 74, 78, 81, 86], 0.08, { volume: 0.3 }),
      saved: () => this.phrase([76, 72, 76, 81], 0.08),
      fail: () => this.phrase([65, 62, 58], 0.13, { ratio: 1 }),
      drain: () => this.phrase([69, 65, 62, 57, 50], 0.14, { ratio: 1, depth: 2 }),
      warn: () => this.fm(196, { length: 0.3, ratio: 1.4, depth: 6, volume: 0.4 }),
      tilt: () => this.fm(147, { length: 1.1, ratio: 1.4, depth: 8, slide: 0.35, volume: 0.5 }),
      start: () => this.phrase([62, 69, 74, 77, 81], 0.08),
      gameover: () => this.phrase([74, 72, 69, 65, 62, 57, 50], 0.16),
    };
    sounds[cue]?.();
  }

  /** Books the next notes of the soundtrack. Call often. */
  tick(playing) {
    const ctx = this.context;
    if (!ctx || ctx.state !== "running") return;
    const on = this.musicOn && playing;
    if (on !== this.playing) {
      this.playing = on;
      this.fade.gain.setTargetAtTime(on ? MUSIC_VOLUME : 0, ctx.currentTime, 0.04);
    }
    if (!on) return;
    this.music.heat = this.heat;
    if (this.nextTime < ctx.currentTime - 0.1) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + 0.12) this.nextTime += this.music.next(this.nextTime);
  }
}
