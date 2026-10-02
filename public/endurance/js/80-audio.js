'use strict';
/* ==== 80-audio.js ==== */
window.__halcyonFile = "80-audio.js";
{ try {
// Note: generative audio: beds, pads + felt piano, SFX from H.events, pooled emitter voices; Engine also runs in OfflineAudioContext.
H.audio = (() => {
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  const LOOP_X = 2048;
  function noiseBuffer(ctx, seconds, kind, seed) {
    const r = rng(seed), n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, br = 0;
      for (let i = 0; i < n; i++) {
        const w = r() * 2 - 1;
        if (kind === 'brown') { br = (br + 0.02 * w) * 0.995; d[i] = br * 3.2; }
        else if (kind === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + w * 0.5362) * 0.11;
        } else d[i] = w * 0.5;
      }
      // Note: blend the tail into the head so a loop from the end back to LOOP_X is seamless.
      for (let i = 0; i < LOOP_X; i++) { const a = i / LOOP_X; d[n - LOOP_X + i] = d[n - LOOP_X + i] * (1 - a) + d[i] * a; }
    }
    return buf;
  }

  // Note: acoustic spaces: RT60 s, tail pre-delay s, HF damping, early taps ([t s, gain] or {n, t0, t1, g}), return gain, footstep send.
  const ACOUSTIC = {
    vault: { rt: 5.2, pre: 0.04, damp: 0.3, er: [[0.052, 0.3], [0.118, 0.24], [0.176, 0.18], [0.281, 0.22], [0.334, 0.12], [0.462, 0.1], [0.607, 0.09]], ret: 0.55, step: 0.34 },
    hall: { rt: 1.6, pre: 0.014, damp: 0.42, er: { n: 9, t0: 0.006, t1: 0.05, g: 0.45 }, ret: 0.5, step: 0.3 },
    room: { rt: 0.7, pre: 0.006, damp: 0.5, er: { n: 12, t0: 0.003, t1: 0.024, g: 0.5 }, ret: 0.42, step: 0.28 },
    tiles: { rt: 1.25, pre: 0.004, damp: 0.88, er: { n: 16, t0: 0.002, t1: 0.03, g: 0.75 }, ret: 0.55, step: 0.55 },
    core: { rt: 0.38, pre: 0.003, damp: 0.3, er: { n: 8, t0: 0.002, t1: 0.011, g: 0.3 }, ret: 0.32, step: 0.12 },
    cab: { rt: 0.24, pre: 0.002, damp: 0.6, er: { n: 10, t0: 0.0018, t1: 0.009, g: 0.6 }, ret: 0.42, step: 0.4 },
    garden: { rt: 2.8, pre: 0.07, damp: 0.22, er: [[0.16, 0.14], [0.27, 0.1], [0.41, 0.07]], ret: 0.38, step: 0.18 },
  };
  const ACOUSTIC_KEYS = Object.keys(ACOUSTIC);
  // Note: stereo IR of one space: jittered broadband early taps plus a diffuse tail whose highs die faster than its lows.
  function zoneIR(ctx, P, seed) {
    const r = rng(seed), sr = ctx.sampleRate, n = Math.floor(sr * (P.pre + P.rt * 1.05)), buf = ctx.createBuffer(2, n, sr);
    let taps = P.er;
    if (!Array.isArray(taps)) {
      const list = [];
      for (let i = 0; i < taps.n; i++) { const u = (i + 0.2 + 0.6 * r()) / taps.n; list.push([taps.t0 + (taps.t1 - taps.t0) * u, taps.g * Math.pow(0.82, i) * (0.7 + 0.3 * r())]); }
      taps = list;
    }
    const fadeIn = Math.min(0.05, 0.012 + 0.008 * P.rt), hfRate = 1.6 * 4.5 / Math.max(0.2, P.rt);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr - P.pre;
        if (t <= 0) continue;
        const env = Math.exp(-6.9 * t / P.rt) * Math.min(1, t / fadeIn);
        const k = clamp(P.damp * Math.exp(-t * hfRate), 0.04, 0.95);
        lp += k * ((r() * 2 - 1) - lp);
        // Note: the lowpass output power k/(2-k) is compensated so the broadband decay follows rt while the tail darkens.
        d[i] = lp * env * 0.6 * Math.sqrt((2 - k) / k * P.damp / (2 - P.damp));
      }
      for (const [tt, gn] of taps) {
        const at = Math.floor((tt + (c ? 0.00031 : 0) * (r() * 2 - 1)) * sr), len = Math.max(24, Math.floor(sr * 0.0012)), sg = r() < 0.5 ? -1 : 1;
        let lq = 0;
        const kq = clamp(P.damp + 0.1, 0.1, 0.97), gc = gn * (0.75 + 0.25 * r());
        for (let j = 0; j < len && at + j < n; j++) { lq += kq * ((r() * 2 - 1) - lq); d[at + j] += sg * gc * lq * Math.exp(-j / (sr * 0.0004)); }
      }
    }
    return buf;
  }
  // Note: rain on leaves: thousands of tiny soft ticks per second with a few larger ones, wrapped so the loop is seamless.
  function patterBuffer(ctx, seconds, seed) {
    const r = rng(seed), sr = ctx.sampleRate, n = Math.floor(sr * seconds), buf = ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c), count = Math.floor(seconds * 2400);
      for (let g = 0; g < count; g++) {
        const at = Math.floor(r() * n), a = (0.03 + 0.5 * Math.pow(r(), 7)) * (r() < 0.5 ? -1 : 1), tau = sr * (0.0006 + 0.0022 * r()), len = Math.floor(tau * 5);
        for (let j = 0; j < len; j++) d[(at + j) % n] += a * (r() * 2 - 1) * Math.exp(-j / tau);
      }
      let lp = 0, hp = 0, prev = 0, pk = 1e-6;
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
        lp += 0.34 * (d[i] - lp);
        hp = 0.985 * (hp + lp - prev); prev = lp;
        if (pass) { d[i] = hp; pk = Math.max(pk, Math.abs(hp)); }
      }
      for (let i = 0; i < n; i++) d[i] *= 0.5 / pk;
    }
    return buf;
  }

  // Note: level per zone for each bed/music group.
  const MIX = {
    ring: { hum: 0.3, air: 0.35, mach: 0.28, elec: 0.1, rumble: 0, wind: 0, fan: 0, gust: 0, pad: 1, piano: 0.45 },
    core: { hum: 0.25, air: 0.3, mach: 0.12, elec: 0.07, rumble: 0, wind: 0, fan: 0.12, gust: 0, pad: 0.8, piano: 0.6 },
    garden: { hum: 0.12, air: 0.18, mach: 0, elec: 0, rumble: 0, wind: 0, fan: 0.22, gust: 0.45, pad: 0.6, piano: 1 },
    spoke: { hum: 0.2, air: 0.25, mach: 0.06, elec: 0.04, rumble: 0.25, wind: 0.05, fan: 0, gust: 0, pad: 0.85, piano: 0.3 },
    exterior: { hum: 0.08, air: 0.04, mach: 0, elec: 0, rumble: 0, wind: 0, fan: 0, gust: 0, pad: 0.9, piano: 0.4 },
  };
  // Note: emitter voice profiles; noise filter, tremolo [Hz, depth], optional warm oscillator [Hz, level].
  const EMIT = {
    water: { f: 'bandpass', fr: 650, q: 0.7, lvl: 0.55, trem: [4.3, 0.35], bubbles: 1 },
    waterfall: { f: 'lowpass', fr: 1300, q: 0.5, lvl: 0.95, trem: [0.3, 0.1], distLP: 1 },
    fountain: { f: 'bandpass', fr: 1000, q: 0.5, lvl: 0.5, trem: [6.1, 0.25] },
    machinery: { f: 'lowpass', fr: 220, q: 0.7, lvl: 0.8, trem: [1.1, 0.4], osc: [50, 0.18], bubbles: 0.4 },
    wind: { f: 'bandpass', fr: 500, q: 0.6, lvl: 0.5, trem: [0.15, 0.5] },
    leaves: { f: 'bandpass', fr: 1400, q: 0.6, lvl: 0.3, trem: [0.21, 0.6] },
    bees: { f: 'bandpass', fr: 420, q: 0.8, lvl: 0.08, trem: [5.3, 0.3], osc: [205, 0.55], buzz: 1 },
    fan: { f: 'lowpass', fr: 480, q: 0.5, lvl: 0.45, trem: [0, 0], osc: [72, 0.25] },
    hens: { f: 'lowpass', fr: 300, q: 0.5, lvl: 0.02, trem: [0, 0], clucks: 1 },
    reactor: { f: 'lowpass', fr: 120, q: 0.6, lvl: 0.4, trem: [0.4, 0.2], osc: [45, 0.3] },
    // Note: service robot drive: low geared motor grumble with track clatter (no high tones).
    robot: { f: 'bandpass', fr: 260, q: 0.8, lvl: 0.6, trem: [6.5, 0.3], osc: [92, 0.14], bubbles: 0.25 },
    // Note: HAZ-FX fire: low turbulent roar with a slow flicker, plus sparse crackle clusters (noise only, no tones).
    fire: { f: 'lowpass', fr: 420, q: 0.6, lvl: 1.0, trem: [0.7, 0.35], crackle: 1, distLP: 1 },
    // Note: HAZ-FX water mist (fixed nozzles or a portable extinguisher): a soft broadband hiss, no whistle.
    mist: { f: 'bandpass', fr: 1500, q: 0.4, lvl: 0.4, trem: [0.2, 0.12], distLP: 1 },
  };
  const STEP = {
    stone: { f: 'bandpass', fr: 1100, q: 0.9, dur: 0.07, lvl: 0.32, thump: 95 },
    grass: { f: 'bandpass', fr: 1900, q: 0.5, dur: 0.11, lvl: 0.14 },
    soil: { f: 'lowpass', fr: 600, q: 0.7, dur: 0.09, lvl: 0.34, thump: 80 },
    water: { f: 'bandpass', fr: 900, q: 0.5, dur: 0.26, lvl: 0.3, splash: 1 },
    metal: { f: 'bandpass', fr: 1200, q: 0.8, dur: 0.05, lvl: 0.2, ring: [300, 2.31], thump: 110 },
    wood: { f: 'bandpass', fr: 600, q: 1.1, dur: 0.06, lvl: 0.3, thump: 140 },
    glass: { f: 'bandpass', fr: 1400, q: 1.0, dur: 0.04, lvl: 0.14, ring: [420, 1.58] },
  };
  const MODES = { day: { root: 53, steps: [0, 2, 4, 6, 7, 9, 11], prog: [0, 1, 5, 4, 0, 3] }, night: { root: 50, steps: [0, 2, 3, 5, 7, 9, 10], prog: [0, 3, 6, 4] } };
  const MAX_LIVE = 48;
  const CUES = [120, 60, 10];

  class Engine {
    constructor(ctx, seed = 1) {
      this.ctx = ctx; this.seed = seed; this.r = rng(seed); this.live = 0; this.maxLive = 0; this.t = 0;
      const g = (v, to) => { const n = ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
      this.g = g;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20; comp.ratio.value = 3; comp.knee.value = 12; comp.attack.value = 0.03; comp.release.value = 0.4;
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -4; lim.ratio.value = 20; lim.knee.value = 2; lim.attack.value = 0.002; lim.release.value = 0.15;
      comp.connect(lim); lim.connect(ctx.destination);
      this.out = g(0, comp);
      this.master = g(0.8, this.out);
      this.noise = { white: noiseBuffer(ctx, 3, 'white', seed + 1), pink: noiseBuffer(ctx, 5, 'pink', seed + 2), brown: noiseBuffer(ctx, 5, 'brown', seed + 3) };
      // Note: one convolver per acoustic space; silent inputs let idle ones stop, the vault also carries the music hall.
      this.wet = g(1);
      this.zones = {};
      ACOUSTIC_KEYS.forEach((k, i) => {
        const P = ACOUSTIC[k], cv = ctx.createConvolver();
        cv.buffer = zoneIR(ctx, P, seed + 10 + i);
        const inG = g(k === 'vault' ? 1 : 0, cv);
        if (k === 'vault') this.wet.connect(inG);
        cv.connect(g(P.ret, this.master));
        this.zones[k] = { cv, inG, P, on: k === 'vault', offAt: 0 };
      });
      this.acoustic = 'vault';
      this.musicSend = g(0.5, this.zones.vault.cv);
      const bus = (v, send) => { const b = g(v, this.master); b.connect(g(send, this.wet)); return b; };
      this.bed = bus(0.5, 0.15); this.emit = bus(0.55, 0.2); this.sfx = bus(0.6, 0.12);
      this.music = g(0.4, this.master); this.music.connect(this.musicSend);
      this.padBus = g(1, this.music); this.pianoBus = g(0.9, this.music);
      this.sfxWet = g(1, this.wet); // Note: direct reverb send for chimes and clanks.
      // Note: footsteps, jumps and landings get an extra per-space send so their reflections match the room.
      this.stepBus = g(1, this.sfx); this.stepSend = g(ACOUSTIC.vault.step, this.wet); this.stepBus.connect(this.stepSend);
      this.lv = {};
      this.buildBeds();
      this.pool = [];
      for (let i = 0; i < 4; i++) this.pool.push(this.makeEmitVoice(i));
      this.mode = 'day'; this.chordIdx = 0; this.chord = null; this.nextChord = 0; this.nextPhrase = 3; this.nextClank = 6; this.nextGust = 2; this.nextBubble = 1; this.nextCluck = 2; this.nextCreak = 1; this.nextCrackle = 0.5; this.nextBreath = 0; this.breathOn = false;
      this.nextPlip = 0; this.lastPump = 1; this.acousticSet = null;
      this.lastNight = false; this.lastEclipse = false; this.state = { zone: 'ring', night: 0, eclipse: 0, cabSpeed: 0, inCore: false, emitters: [] };
      // Note: caution and warning tones: own bus straight to the master (heard everywhere, no zone mix or local-power dip), a little room send.
      this.alarmBus = g(1.3, this.master); this.alarmBus.connect(g(0.1, this.wet));
      this.alarm = { tone: null, next: 0, voices: [], chime: null };
      // Note: HAZ-FX mask breathing: dry and close (inside the mask), no room send.
      this.maskBus = g(0.9, this.master);
    }
    src(kind, loop = true) { const s = this.ctx.createBufferSource(); s.buffer = this.noise[kind]; s.loop = loop; if (loop) { s.loopStart = LOOP_X / this.ctx.sampleRate; s.loopEnd = s.buffer.duration; } return s; }
    osc(type, f, to) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f; if (to) o.connect(to); return o; }
    filt(type, f, q, to) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (to) b.connect(to); return b; }
    lfo(f, depth, param) { const o = this.osc('sine', f); const d = this.g(depth); o.connect(d); d.connect(param); o.start(); return o; }
    level(name, v, tc = 0.8) { const n = this.lv[name]; if (n) n.gain.setTargetAtTime(v, this.ctx.currentTime, tc); }

    buildBeds() {
      const { g } = this, lv = this.lv;
      // Note: hum, machines and mains pass a shared dip gain that drops out briefly at a power bus transfer.
      this.dip = g(1, this.bed);
      // Note: station hum, detuned saw/triangle stack 45–90 Hz under a slowly moving lowpass.
      lv.hum = g(0, this.dip);
      const humLP = this.filt('lowpass', 170, 0.6, lv.hum);
      [['sawtooth', 45, 0.25], ['sawtooth', 45.35, 0.25], ['triangle', 90.2, 0.5], ['triangle', 67.6, 0.35]].forEach(([t, f, a]) => this.osc(t, f, g(a, humLP)).start());
      this.lfo(0.061, 45, humLP.frequency);
      // Note: air handling, pink noise band.
      lv.air = g(0, this.bed);
      const airMod = g(0.8, lv.air); this.lfo(0.047, 0.2, airMod.gain);
      const air = this.src('pink'); air.connect(this.filt('bandpass', 380, 0.6, airMod)); air.start(0, 1.3);
      // Note: ring machine bed: brown-noise pumps with a slow throb, plus a low electrical hum.
      lv.mach = g(0, this.dip);
      const throb = g(0.7, lv.mach); this.machLfo = this.lfo(0.9, 0.28, throb.gain);
      this.machLP = this.filt('lowpass', 150, 0.7, throb);
      const mach = this.src('brown'); mach.connect(this.machLP); mach.start(0, 0.7);
      lv.elec = g(0, this.dip);
      const elecLP = this.filt('lowpass', 240, 0.5, lv.elec);
      this.osc('triangle', 100, g(0.5, elecLP)).start(); this.osc('sawtooth', 50, g(0.25, elecLP)).start();
      // Note: spoke rumble, wind rush and motor tone (scaled by cab speed).
      lv.rumble = g(0, this.bed);
      const rum = this.src('brown'); rum.connect(this.filt('lowpass', 70, 0.7, lv.rumble)); rum.start(0, 2.1);
      lv.wind = g(0, this.bed);
      this.windBP = this.filt('bandpass', 600, 0.7, lv.wind);
      const wind = this.src('pink'); wind.connect(this.windBP); wind.start(0, 3.1);
      lv.motor = g(0, this.bed);
      const motLP = this.filt('lowpass', 260, 0.7, lv.motor);
      this.motorOsc = [this.osc('sawtooth', 55, g(0.4, motLP)), this.osc('sawtooth', 82.4, g(0.25, motLP))];
      this.motorOsc.forEach((o) => o.start());
      // Note: garden circulation fans and leaf-rustle gusts.
      lv.fan = g(0, this.bed);
      const fanLP = this.filt('lowpass', 420, 0.5, lv.fan);
      const fanN = this.src('pink'); fanN.connect(fanLP); fanN.start(0, 0.4);
      this.osc('triangle', 72, g(0.2, fanLP)).start();
      lv.gust = g(0, this.bed);
      this.gustAmp = g(0, lv.gust);
      const gust = this.src('pink'); gust.connect(this.filt('bandpass', 1300, 0.6, this.gustAmp)); gust.start(0, 4.2);
      // Note: garden misting rain: soft patter on leaves (own seamless loop) over a faint low wash.
      lv.rain = g(0, this.bed);
      const pat = this.ctx.createBufferSource(); pat.buffer = patterBuffer(this.ctx, 4, this.seed + 21); pat.loop = true;
      pat.connect(this.filt('highpass', 320, 0.5, this.filt('lowpass', 2200, 0.5, lv.rain))); pat.start(0, 0.9);
      lv.rainWash = g(0, this.bed);
      const wash = this.src('pink'); wash.connect(this.filt('bandpass', 850, 0.5, lv.rainWash)); wash.start(0, 2.6);
      this.lv.pad = this.padBus; this.lv.piano = this.pianoBus;
    }

    makeEmitVoice(i) {
      const { g } = this;
      const pan = this.ctx.createStereoPanner(); pan.connect(this.emit);
      const amp = g(0, pan), trem = g(1, amp);
      const tremLfo = this.osc('sine', 1); const tremD = g(0); tremLfo.connect(tremD); tremD.connect(trem.gain); tremLfo.start();
      const filter = this.filt('bandpass', 600, 0.7, trem);
      const n = this.src('pink'); n.connect(filter); n.start(0, i * 1.1 + 0.3);
      const oscLP = this.filt('lowpass', 900, 0.7, trem), oscG = g(0, oscLP);
      const o1 = this.osc('sawtooth', 100, oscG), o2 = this.osc('triangle', 100.6, oscG); o1.start(); o2.start();
      return { em: null, type: null, pending: null, pan, amp, trem, tremLfo, tremD, filter, oscG, oscLP, o1, o2, a: 0 };
    }

    applyProfile(v, type) {
      const p = EMIT[type] || EMIT.water, t = this.ctx.currentTime;
      v.type = type; v.p = p;
      v.filter.type = p.f; v.filter.frequency.setValueAtTime(p.fr, t); v.filter.Q.setValueAtTime(p.q, t);
      v.tremLfo.frequency.setValueAtTime(p.trem[0] || 0.1, t); v.tremD.gain.setValueAtTime(p.trem[1], t);
      v.trem.gain.setValueAtTime(1 - p.trem[1], t);
      const f = p.osc ? p.osc[0] : 100;
      v.o1.frequency.setValueAtTime(f, t); v.o2.frequency.setValueAtTime(f * 1.006, t);
      v.oscLP.frequency.setValueAtTime(p.buzz ? 1100 : 300, t);
      v.oscG.gain.setValueAtTime(p.osc ? p.osc[1] : 0, t);
    }

    updateEmitters(list, now) {
      const top = list.filter((e) => e.a > 0.004).sort((a, b) => b.a - a.a).slice(0, this.pool.length);
      const ids = new Set(top.map((e) => e.id));
      for (const v of this.pool) if (v.em && !ids.has(v.em.id)) { v.em = null; v.pending = null; v.amp.gain.setTargetAtTime(0, now, 0.25); v.freeAt = now + 1; }
      for (const e of top) {
        let v = this.pool.find((x) => x.em && x.em.id === e.id) || this.pool.find((x) => x.pending && x.pending.id === e.id);
        if (!v) { v = this.pool.find((x) => !x.em && !x.pending && (!x.freeAt || now >= x.freeAt)); if (!v) continue; v.pending = e; v.amp.gain.setTargetAtTime(0, now, 0.05); v.readyAt = now + 0.3; continue; }
        if (v.pending && now >= v.readyAt) { this.applyProfile(v, v.pending.type); v.em = v.pending; v.pending = null; }
        if (!v.em) continue;
        v.em = e; const p = v.p;
        v.amp.gain.setTargetAtTime(clamp(e.a * p.lvl, 0, 1.2), now, 0.3);
        v.pan.pan.setTargetAtTime(clamp(e.pan || 0, -0.85, 0.85), now, 0.3);
        if (p.distLP) v.filter.frequency.setTargetAtTime(p.fr * (0.3 + 0.7 * clamp(e.near || 0, 0, 1)), now, 0.4);
        if (p.buzz) { const f = p.osc[0] * (0.9 + this.r() * 0.2); v.o1.frequency.setTargetAtTime(f, now, 0.25); v.o2.frequency.setTargetAtTime(f * 1.012, now, 0.25); }
        if (p.clucks && now > this.nextCluck) { this.cluck(now + 0.05, e); this.nextCluck = now + 2 + this.r() * 5; }
        if (p.bubbles && now > this.nextBubble) { this.bubble(now + 0.02, e, p.bubbles); this.nextBubble = now + 0.4 + this.r() * 1.6 / p.bubbles; }
        if (p.crackle && now > this.nextCrackle) { this.crackle(now + 0.02, e); this.nextCrackle = now + (0.08 + this.r() * 0.5) / Math.max(0.3, clamp(e.a * 2, 0, 1.5)); }
      }
    }

    // Note: transient voice bookkeeping; returns false when the voice budget is spent.
    reap(now) { if (!this.pendingRelease) return; const keep = this.pendingRelease.filter((t) => t > now); this.liveCount = keep.length; this.maxLive = Math.max(this.maxLive, keep.length); this.pendingRelease = keep; }
    busy() { return (this.pendingRelease ? this.pendingRelease.length : 0) >= MAX_LIVE; }
    track(until) { (this.pendingRelease = this.pendingRelease || []).push(until); this.maxLive = Math.max(this.maxLive, this.pendingRelease.length); }

    env(param, t, peak, att, decay) {
      param.setValueAtTime(0, t); param.linearRampToValueAtTime(peak, t + att); param.setTargetAtTime(0, t + att, decay);
    }
    burst(t, to, { f, fr, q, dur, lvl, att = 0.004, kind = 'white', pan = 0 }) {
      const s = this.src(kind, false), b = this.filt(f, fr, q), a = this.g(0), p = this.ctx.createStereoPanner();
      p.pan.value = pan; s.connect(b); b.connect(a); a.connect(p); p.connect(to);
      this.env(a.gain, t, lvl, att, dur / 3);
      s.start(t, this.r() * (s.buffer.duration - 1)); s.stop(t + dur * 4 + 0.05); this.track(t + dur * 4 + 0.05);
      return b;
    }
    tone(t, to, { type = 'triangle', f, lvl, att = 0.005, decay = 0.2, glide = 0, lp = 0 }) {
      const o = this.osc(type, f), a = this.g(0);
      if (lp) { const b = this.filt('lowpass', lp, 0.5, a); o.connect(b); } else o.connect(a);
      a.connect(to);
      if (glide) o.frequency.setTargetAtTime(f * glide, t, decay);
      this.env(a.gain, t, lvl, att, decay);
      o.start(t); o.stop(t + att + decay * 7); this.track(t + att + decay * 7);
    }

    // Note: felt piano: soft hammer noise + slightly inharmonic partials under a closing lowpass.
    piano(t, midi, vel, to = this.pianoBus) {
      if (this.busy()) return;
      const f = mtof(midi), lp = this.filt('lowpass', 2200, 0.4), a = this.g(0);
      lp.connect(a); a.connect(to);
      lp.frequency.setValueAtTime(2200, t); lp.frequency.setTargetAtTime(650, t + 0.01, 0.35);
      const decay = 1.4 - (midi - 55) * 0.02;
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(vel, t + 0.012); a.gain.setTargetAtTime(vel * 0.35, t + 0.012, 0.25); a.gain.setTargetAtTime(0, t + 0.5, decay);
      const end = t + 0.5 + decay * 7;
      for (let k = 1; k <= 6; k++) {
        const fk = f * k * Math.sqrt(1 + 0.00035 * k * k);
        if (fk > 1900) break;
        const o = this.osc(k === 1 ? 'triangle' : 'sine', fk), pg = this.g(0.5 / Math.pow(k, 1.5));
        if (k > 1) pg.gain.setTargetAtTime(0, t, 0.25 / k);
        o.connect(pg); pg.connect(lp); o.start(t); o.stop(end);
      }
      this.burst(t, to, { f: 'bandpass', fr: 800, q: 0.7, dur: 0.03, lvl: vel * 0.2, att: 0.003, kind: 'pink' });
      this.track(end);
    }

    padChord(now, swell = 1) {
      const m = MODES[this.mode];
      const deg = m.prog[this.chordIdx++ % m.prog.length];
      const note = (d) => m.root + m.steps[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
      const notes = [note(deg) - 12, note(deg + 2), note(deg + 4), note(deg + (this.mode === 'day' ? 6 : 5))];
      const night = this.mode === 'night';
      const att = night ? 5 : 4, hold = night ? 13 : 10, rel = 7, end = now + att + hold + rel * 4;
      this.chord = notes;
      for (let i = 0; i < 4; i++) {
        const f = mtof(notes[i]), vg = this.g(0);
        const lp = this.filt('lowpass', night ? 380 : 560, 0.6, vg);
        lp.frequency.setTargetAtTime((night ? 520 : 820) * (1 + 0.2 * this.r()), now, att + 3);
        lp.frequency.setTargetAtTime(night ? 300 : 420, now + att + hold * 0.6, 5);
        vg.connect(this.padBus);
        const o1 = this.osc('sawtooth', f, this.g(0.5, lp)), o2 = this.osc('triangle', f, this.g(0.7, lp));
        o1.detune.value = -7 + this.r() * 3; o2.detune.value = 6 + this.r() * 3;
        const lvl = (i === 0 ? 0.13 : 0.09) * swell;
        vg.gain.setValueAtTime(0, now); vg.gain.setTargetAtTime(lvl, now, att / 3); vg.gain.setTargetAtTime(0, now + att + hold, rel / 3);
        o1.start(now); o2.start(now); o1.stop(end); o2.stop(end);
      }
      this.track(end);
      this.nextChord = now + att + hold - 1;
    }

    phrase(now, density) {
      const m = MODES[this.mode], ch = this.chord || [m.root + 12];
      const pool = ch.slice(1).map((n) => n + (n < 57 ? 12 : 0)).concat([m.root + 12 + m.steps[1], m.root + 12 + m.steps[4]]);
      const count = 2 + Math.floor(this.r() * (this.mode === 'night' ? 2 : 3));
      let t = now + 0.1;
      for (let i = 0; i < count; i++) {
        const n = clamp(pool[Math.floor(this.r() * pool.length)], 50, 72);
        this.piano(t, n, 0.16 + this.r() * 0.12);
        t += 0.55 + this.r() * 0.7;
      }
      this.nextPhrase = t + (8 + this.r() * 9) / Math.max(0.15, density);
    }

    // Note: SFX entry point, names match H.events.
    fx(name, d = {}, when) {
      const t = (when !== undefined ? when : this.ctx.currentTime) + 0.01;
      if (this.busy()) return;
      if (name === 'step') {
        const p = STEP[d.surface] || STEP.stone, sp = clamp((d.speed || 3) / 6, 0.3, 1.3), v = 0.8 + this.r() * 0.3, to = this.stepBus;
        const pan = (this.stepSide = -(this.stepSide || 0.12)) || 0.12;
        this.burst(t, to, { f: p.f, fr: p.fr * v, q: p.q, dur: p.dur, lvl: p.lvl * sp, pan });
        if (p.thump) this.tone(t, to, { type: 'triangle', f: p.thump * v, lvl: p.lvl * 0.5 * sp, decay: 0.04, glide: 0.7 });
        if (p.ring) for (const k of [1, p.ring[1]]) this.tone(t, to, { type: 'triangle', f: p.ring[0] * k * v, lvl: p.lvl * 0.12 / k, decay: 0.08, lp: 1200 });
        if (p.splash) this.burst(t + 0.07, to, { f: 'bandpass', fr: 700, q: 0.6, dur: 0.3, lvl: p.lvl * 0.6 * sp, att: 0.02, kind: 'pink', pan: -pan });
        // Note: wet garden paths and grass add a small squelch after the footfall.
        const wet = this.state.zone === 'garden' ? this.state.wet || 0 : 0;
        if (wet > 0.2 && !p.splash && d.surface !== 'metal' && d.surface !== 'glass') this.burst(t + 0.03, to, { f: 'bandpass', fr: 950 + this.r() * 300, q: 0.7, dur: 0.09, lvl: 0.1 * wet * sp, att: 0.01, kind: 'pink', pan: -pan });
      } else if (name === 'jump') {
        this.burst(t, this.stepBus, { f: 'bandpass', fr: 700, q: 0.7, dur: 0.12, lvl: 0.12, att: 0.03, kind: 'pink' });
      } else if (name === 'land') {
        const k = clamp((d.impact || 3) / 8, 0.2, 1.4);
        this.burst(t, this.stepBus, { f: 'lowpass', fr: 320, q: 0.6, dur: 0.12, lvl: 0.4 * k, kind: 'brown' });
        this.tone(t, this.stepBus, { type: 'triangle', f: 70, lvl: 0.3 * k, decay: 0.07, glide: 0.6 });
        this.fx('step', { surface: d.surface, speed: 4 + k * 3 }, t);
      } else if (name === 'transfer') {
        // Note: contactor transfer: a low felt thunk, two soft relay clicks in step with the lamp flicker, and a brief dropout of the machine beds.
        const k = d.level === undefined ? 1 : d.level;
        this.burst(t, this.sfx, { f: 'lowpass', fr: 380, q: 0.6, dur: 0.07, lvl: 0.22 * k, kind: 'brown' });
        this.tone(t, this.sfx, { type: 'triangle', f: 58, lvl: 0.24 * k, decay: 0.09, glide: 0.7 });
        for (const dt of [0.045, 0.155]) this.burst(t + dt, this.sfxWet, { f: 'bandpass', fr: 1500, q: 1.1, dur: 0.008, lvl: 0.07 * k, att: 0.001 });
        const dg = this.dip.gain;
        dg.cancelScheduledValues(t); dg.setValueAtTime(dg.value, t);
        dg.setTargetAtTime(0.35, t + 0.045, 0.012); dg.setTargetAtTime(0.9, t + 0.09, 0.025); dg.setTargetAtTime(0.5, t + 0.155, 0.012); dg.setTargetAtTime(1, t + 0.21, 0.09);
      } else if (name === 'impact') {
        // Note: debris strike carried through the structure: a felt thud, a slow low shudder of the frame and a dull metallic settling; level scales with distance to the struck zone.
        const k = clamp(d.level === undefined ? 1 : d.level, 0.05, 1.5);
        this.burst(t, this.sfx, { f: 'lowpass', fr: 240, q: 0.6, dur: 0.22, lvl: 0.42 * k, kind: 'brown' });
        this.tone(t, this.sfx, { type: 'triangle', f: 44, lvl: 0.36 * k, decay: 0.45, glide: 0.6 });
        this.tone(t + 0.06, this.sfxWet, { type: 'triangle', f: 31, lvl: 0.2 * k, att: 0.25, decay: 1.6, lp: 150 });
        this.burst(t + 0.08, this.sfxWet, { f: 'lowpass', fr: 150, q: 0.5, dur: 2.4, lvl: 0.16 * k, att: 0.35, kind: 'brown' });
        for (const [f, a, dl] of [[164, 0.04, 0.3], [452, 0.014, 0.42], [97, 0.03, 0.9]]) this.tone(t + dl, this.sfxWet, { type: 'triangle', f, lvl: a * k, decay: 1.1, lp: 600 });
        const dg = this.dip.gain;
        dg.cancelScheduledValues(t); dg.setValueAtTime(dg.value, t);
        dg.setTargetAtTime(0.55, t + 0.02, 0.02); dg.setTargetAtTime(1, t + 0.4, 0.3);
      } else if (name === 'podhum') {
        // Note: transfer pod transit: a low felt swell (two soft triangles a fifth apart) under a slow brown-noise rush; nothing above ~400 Hz.
        const k = d.level === undefined ? 1 : d.level, dur = d.dur || 12;
        this.tone(t, this.sfxWet, { type: 'triangle', f: 49, lvl: 0.09 * k, att: 2.2, decay: dur / 5, lp: 300 });
        this.tone(t + 0.4, this.sfxWet, { type: 'triangle', f: 73.4, lvl: 0.05 * k, att: 2.6, decay: dur / 6, lp: 300 });
        this.burst(t, this.sfx, { f: 'lowpass', fr: 260, q: 0.5, dur: dur / 3, lvl: 0.08 * k, att: 1.8, kind: 'brown' });
      } else if (name === 'float') {
        // Note: entering or leaving zero-g: a soft breath of air (pink noise, low band), gentler on the way out.
        this.burst(t, this.sfxWet, { f: 'bandpass', fr: d.on ? 520 : 380, q: 0.6, dur: 0.5, lvl: d.on ? 0.08 : 0.05, att: 0.18, kind: 'pink' });
      } else if (name === 'cue') {
        this.cue(t, d.at);
      } else if (name === 'door') {
        // Note: soft pneumatic slide: broad noise swept downward, then a low felt thunk.
        const b = this.burst(t, this.sfx, { f: 'bandpass', fr: 900, q: 0.8, dur: 0.9, lvl: 0.22, att: 0.08, kind: 'pink' });
        b.frequency.setTargetAtTime(320, t, 0.35);
        this.tone(t + 0.85, this.sfx, { type: 'triangle', f: 68, lvl: 0.22, decay: 0.08, glide: 0.8 });
      } else if (name === 'chime') {
        this.piano(t, 57, 0.3, this.sfxWet); this.piano(t, 57, 0.18, this.sfx);
        this.piano(t + 0.45, 64, 0.26, this.sfxWet); this.piano(t + 0.45, 64, 0.16, this.sfx);
      } else if (name === 'creak') {
        const b = this.burst(t, this.sfx, { f: 'bandpass', fr: 230 + this.r() * 80, q: 2, dur: 0.5, lvl: 0.1, att: 0.15, kind: 'brown' });
        b.frequency.setTargetAtTime(180, t, 0.4);
      } else if (name === 'clank') {
        const f = 110 + this.r() * 70, pan = this.r() * 1.4 - 0.7;
        const p = this.ctx.createStereoPanner(); p.pan.value = pan; p.connect(this.sfxWet); p.connect(this.sfx);
        this.track(t + 6);
        for (const [k, a] of [[1, 0.06], [2.76, 0.03], [5.4, 0.012]]) this.tone(t, p, { type: 'triangle', f: f * k, lvl: a, decay: 0.35 / Math.sqrt(k), lp: 900 });
      }
    }
    cluck(t, e) {
      const n = 2 + Math.floor(this.r() * 2), lvl = clamp(e.a, 0, 1) * 0.12;
      for (let i = 0; i < n; i++) {
        const tt = t + i * (0.12 + this.r() * 0.08), f = 330 + this.r() * 60;
        this.tone(tt, this.emit, { type: 'sawtooth', f, lvl, att: 0.01, decay: 0.03, glide: 0.75, lp: 850 });
        this.burst(tt, this.emit, { f: 'bandpass', fr: 700, q: 0.8, dur: 0.05, lvl: lvl * 0.5, kind: 'pink', pan: e.pan || 0 });
      }
    }
    plip(t, k) {
      const f = 330 + this.r() * 380, pan = this.r() * 1.6 - 0.8, lvl = k * (0.012 + 0.03 * this.r() * this.r());
      const p = this.ctx.createStereoPanner(); p.pan.value = pan; p.connect(this.emit);
      this.tone(t, p, { type: 'triangle', f, lvl, att: 0.002, decay: 0.018, glide: 1.12, lp: 1100 });
      this.burst(t, this.emit, { f: 'bandpass', fr: 1700, q: 0.9, dur: 0.012, lvl: lvl * 0.7, att: 0.001, pan });
    }
    // Note: fire crackle: a cluster of 1–4 very short band-limited noise ticks (burning cable insulation and plastics), level with the emitter, panned with it.
    crackle(t, e) {
      if (this.busy()) return;
      const n = 1 + Math.floor(this.r() * 4), lvl = clamp(e.a, 0, 1.2) * 0.16;
      for (let i = 0; i < n; i++) this.burst(t + i * (0.012 + this.r() * 0.05), this.emit, { f: 'bandpass', fr: 700 + this.r() * 1400, q: 0.9, dur: 0.006 + this.r() * 0.014, lvl: lvl * (0.4 + this.r() * 0.6), att: 0.001, pan: clamp((e.pan || 0) + (this.r() - 0.5) * 0.2, -0.9, 0.9) });
    }
    // Note: mask breathing: PBA = regulator inhale (soft mid hiss) + exhale valve flutter; FFR = muffled draw through the filter canister + exhale valve; nothing tonal.
    breath(t, kind, period) {
      if (this.busy()) return;
      const inh = Math.min(1.4, period * 0.36), exh = Math.min(1.6, period * 0.4), ex0 = t + inh + Math.min(0.5, period * 0.08);
      if (kind === 'ffr') this.burst(t, this.maskBus, { f: 'bandpass', fr: 620, q: 0.6, dur: inh, lvl: 0.05, att: inh * 0.45, kind: 'pink' });
      else { const b = this.burst(t, this.maskBus, { f: 'bandpass', fr: 1100, q: 0.7, dur: inh, lvl: 0.045, att: 0.05, kind: 'pink' }); b.frequency.setTargetAtTime(900, t, inh); }
      this.burst(ex0, this.maskBus, { f: 'lowpass', fr: 420, q: 0.6, dur: exh, lvl: 0.07, att: exh * 0.3, kind: 'brown' });
      this.burst(ex0 + 0.02, this.maskBus, { f: 'bandpass', fr: 260, q: 1.2, dur: 0.05, lvl: 0.035, att: 0.004, kind: 'brown' });
    }
    breathTick(now, m) {
      const on = !!(m && m.worn);
      if (!on) { this.breathOn = false; return; }
      const period = clamp(1 / Math.max(0.1, m.rate || 0.25), 1.4, 6);
      if (!this.breathOn) { this.breathOn = true; this.nextBreath = now + 0.3; }
      if (now >= this.nextBreath - 0.12) { const t0 = Math.max(this.nextBreath, now + 0.02); this.breath(t0, m.kind === 'ffr' ? 'ffr' : 'pba', period); this.nextBreath = t0 + period; }
    }
    bubble(t, e, k) {
      const lvl = clamp(e.a, 0, 1) * 0.05 * k, f = (e.type === 'machinery' ? 160 : 260) + this.r() * 180;
      this.tone(t, this.emit, { type: 'triangle', f, lvl, att: 0.004, decay: 0.03, glide: 1.25, lp: 900 });
    }

    // Note: eclipse staging cues on the music bus: a low drone bloom at T−120 s, a falling felt-piano figure at T−60 s, a soft low chime at T−10 s, a rising pair at sun-in.
    cue(t, at) {
      const m = MODES[this.mode], R = m.root, st = m.steps;
      if (at === 120) this.drone(t, clamp(this.state.eclipseIn || 120, 20, 130) / Math.max(1, this.state.timeScale || 1));
      else if (at === 60) { this.piano(t, R + st[4], 0.2); this.piano(t + 0.8, R + st[2], 0.17); this.piano(t + 1.7, R, 0.19); }
      else if (at === 10) { this.piano(t, R + st[4] - 12, 0.17); this.piano(t + 0.6, R, 0.15); }
      else if (at === 0) { this.piano(t, R + 12, 0.14); this.piano(t + 0.7, R + 12 + st[4], 0.13); }
    }
    drone(t, dur) {
      const m = MODES[this.mode], vg = this.g(0), lp = this.filt('lowpass', 200, 0.5, vg), end = t + dur + 12;
      vg.connect(this.padBus);
      lp.frequency.setTargetAtTime(340, t, dur * 0.5);
      for (const [n, a] of [[m.root - 12, 0.09], [m.root - 5, 0.06]]) {
        const o1 = this.osc('sawtooth', mtof(n), this.g(a * 0.5, lp)), o2 = this.osc('triangle', mtof(n) * 1.003, this.g(a, lp));
        o1.start(t); o2.start(t); o1.stop(end); o2.stop(end);
      }
      vg.gain.setValueAtTime(0, t); vg.gain.setTargetAtTime(1, t, Math.max(3, dur * 0.3)); vg.gain.setTargetAtTime(0, t + dur, 3);
      this.track(end);
    }

    // Note: one rounded voice for C&W tones: sawtooth + triangle under two gentle lowpasses (no bright harmonics), soft attack and release.
    alarmVoice(t, to, f, dur, lvl, lp) {
      const a = this.g(0), f1 = this.filt('lowpass', lp, 0.5, a), f2 = this.filt('lowpass', lp * 1.3, 0.5); f2.connect(f1); a.connect(to);
      const o1 = this.osc('sawtooth', f, this.g(0.45, f2)), o2 = this.osc('triangle', f * 1.004, this.g(0.8, f2));
      a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(lvl, t + Math.min(0.06, dur * 0.3)); a.gain.setValueAtTime(lvl, t + dur * 0.75); a.gain.linearRampToValueAtTime(0, t + dur);
      o1.start(t); o2.start(t); o1.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
      this.track(t + dur + 0.05);
      return [o1, o2];
    }
    // Note: one repeat of a C&W tone: EMERGENCY = filtered two-tone horn A3/D4 ×4 then a pause; WARNING = three slow pulses of a low G-minor chord (D3 G3 B♭3) then a longer pause.
    alarmCycle(t, tone) {
      const cg = this.g(1, this.alarmBus), oscs = [];
      let len;
      if (tone === 'emergency') {
        // Note: HAZ-FX level fix: ×2.2 so the horn sits ~+9 dB over the ambience in its band and above the overall ambience (tests/hazfx-cw-levels.js).
        for (let i = 0; i < 4; i++) { oscs.push(...this.alarmVoice(t + i * 0.84, cg, 293.7, 0.4, 0.19, 1000)); oscs.push(...this.alarmVoice(t + i * 0.84 + 0.42, cg, 220, 0.4, 0.2, 950)); }
        len = 4 * 0.84 + 1.1;
      } else {
        // Note: HAZ-FX level fix: ×2.35 so the warning chord sits ~+5 dB over the ambience in its band.
        for (let i = 0; i < 3; i++) for (const [f, a] of [[146.8, 0.165], [196, 0.13], [233.1, 0.106]]) oscs.push(...this.alarmVoice(t + i * 0.8, cg, f, 0.62, a, 700));
        len = 3 * 0.8 + 2.2;
      }
      this.alarm.voices.push({ cg, oscs, end: t + len });
      return len;
    }
    // Note: C&W annunciator state {tone: 'emergency'|'warning'|null, chime: counter}; the tone repeats until acknowledged, each counter step plays one soft descending felt-piano chime.
    alarmTick(now, a) {
      const A = this.alarm, tone = a && a.tone ? a.tone : null, chime = a && Number.isFinite(a.chime) ? a.chime : null;
      if (chime !== null) {
        if (A.chime === null) A.chime = chime;
        else if (chime > A.chime) { A.chime = chime; const t = now + 0.05; this.piano(t, 67, 0.2, this.alarmBus); this.piano(t + 0.34, 60, 0.19, this.alarmBus); }
        else if (chime < A.chime) A.chime = chime;
      }
      A.voices = A.voices.filter((v) => v.end > now);
      if (tone !== A.tone) {
        for (const v of A.voices) { v.cg.gain.cancelScheduledValues(now); v.cg.gain.setTargetAtTime(0, now, 0.04); for (const o of v.oscs) { try { o.stop(now + 0.3); } catch (e) { /* Note: already stopped. */ } } }
        A.voices = []; A.tone = tone; A.next = now + 0.05;
      }
      if (A.tone && now >= A.next - 0.25) { const t0 = Math.max(A.next, now + 0.02); A.next = t0 + this.alarmCycle(t0, A.tone); }
    }

    setVolume(v) { this.master.gain.setTargetAtTime(clamp(v, 0, 1) * 0.8, this.ctx.currentTime, 0.1); }
    fade(on, tc = 1.2) { this.out.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, tc); }

    // Note: called at ~10 Hz with the listener state {zone, night, eclipse, cabSpeed, inCore, emitters}.
    tick(now, s) {
      this.reap(now);
      this.state = s;
      const key = s.inCore && s.zone === 'ring' ? 'core' : (MIX[s.zone] ? s.zone : 'ring'), m = MIX[key];
      const night = s.night > 0.5, spd = clamp((s.cabSpeed || 0) / 20, 0, 1);
      const nightK = 1 - 0.3 * s.night;
      // Note: local supply (ops model): without power in the listener's area its fans and machines stop; only structure-borne hum from elsewhere remains.
      const loc = s.power && s.power.local !== undefined ? clamp(s.power.local, 0, 1) : 1;
      this.level('hum', m.hum * (1 + 0.15 * s.night) * (0.3 + 0.7 * loc)); this.level('air', m.air * nightK * (0.08 + 0.92 * loc));
      // Note: X15 power swing: inverters and fuel cells lift the machine beds in eclipse while the radiator pumps slow down.
      const pwr = s.power, hum = pwr ? pwr.hum : 1, pump = pwr ? pwr.pump : 1;
      this.level('mach', m.mach * clamp(1 + 2.2 * (hum - 1), 0, 1.6) * loc); this.level('elec', m.elec * clamp(1 + 4 * (hum - 1), 0, 2) * loc);
      if (Math.abs(pump - this.lastPump) > 0.002) {
        this.lastPump = pump;
        this.machLfo.frequency.setTargetAtTime(0.9 * pump, now, 1.5); this.machLP.frequency.setTargetAtTime(150 * (0.8 + 0.2 * pump), now, 1.5);
        for (const v of this.pool) if (v.type === 'machinery') { v.o1.frequency.setTargetAtTime(50 * (0.82 + 0.18 * pump), now, 2); v.o2.frequency.setTargetAtTime(50.3 * (0.82 + 0.18 * pump), now, 2); v.tremLfo.frequency.setTargetAtTime(1.1 * pump, now, 2); }
      }
      this.level('rumble', m.rumble * (0.4 + spd) + spd * 0.3); this.level('wind', m.wind + spd * 0.55, 0.5);
      this.level('motor', spd > 0.01 ? 0.08 + spd * 0.2 : 0, 0.5); this.level('fan', m.fan);
      this.windBP.frequency.setTargetAtTime(450 + spd * 500, now, 0.5);
      this.motorOsc[0].frequency.setTargetAtTime(48 + spd * 20, now, 0.5); this.motorOsc[1].frequency.setTargetAtTime(72 + spd * 30, now, 0.5);
      const ride = s.zone === 'spoke' || spd > 0.05 ? 0.25 * spd : 0;
      this.level('pad', m.pad * (1 + ride) * (night ? 1.1 : 1), 2); this.level('piano', m.piano * (night ? 0.8 : 1), 2);
      // Note: X49 acoustic zones: the diegetic send crossfades between the space convolvers; music keeps the vault hall.
      const ak = s.acoustic || (s.zone === 'exterior' ? 'open' : s.zone === 'garden' ? 'garden' : s.zone === 'spoke' ? 'cab' : s.inCore ? 'core' : 'vault');
      if (ak !== this.acousticSet) {
        this.acousticSet = ak; this.acoustic = ak;
        for (const k of ACOUSTIC_KEYS) {
          const z = this.zones[k];
          if (k === ak && !z.on) { z.on = true; z.inG.gain.cancelScheduledValues(now); z.inG.gain.setValueAtTime(0, now); this.wet.connect(z.inG); }
          if (k !== ak && z.on) z.offAt = now + 3;
          z.inG.gain.setTargetAtTime(k === ak ? 1 : 0, now, 0.45);
        }
        this.stepSend.gain.setTargetAtTime(ACOUSTIC[ak] ? ACOUSTIC[ak].step : 0, now, 0.3);
      }
      // Note: a faded-out space is unplugged from the send so its convolver goes silent and stops costing CPU once its tail ends.
      for (const k of ACOUSTIC_KEYS) {
        const z = this.zones[k];
        if (z.on && k !== ak && z.offAt && now >= z.offAt) { z.on = false; z.offAt = 0; try { this.wet.disconnect(z.inG); } catch (e) { /* Note: already unplugged. */ } }
      }
      this.musicSend.gain.setTargetAtTime(0.5 * (1 + 0.5 * s.night), now, 1.5);
      // Note: X43 misting rain on the garden leaves: patter, a faint wash and sparse leaf drips.
      const rainK = s.zone === 'garden' ? clamp(s.rain || 0, 0, 1) : 0;
      this.level('rain', 1.3 * Math.sqrt(rainK), 1.5); this.level('rainWash', 0.3 * rainK, 2);
      if (rainK > 0.05) {
        if (this.nextPlip < now) this.nextPlip = now + 0.05;
        while (this.nextPlip < now + 0.1) { this.plip(this.nextPlip, rainK); this.nextPlip += (0.06 + this.r() * 0.45) / rainK; }
      }
      // Note: gusts through the garden leaves.
      if (m.gust > 0 && now > this.nextGust) {
        const a = m.gust * (0.3 + this.r() * 0.7), len = 2 + this.r() * 4;
        this.gustAmp.gain.setTargetAtTime(a, now, len / 3); this.gustAmp.gain.setTargetAtTime(0, now + len, len / 2);
        this.nextGust = now + len * 2 + this.r() * 6;
      } else if (m.gust === 0) this.gustAmp.gain.setTargetAtTime(0, now, 1);
      if ((key === 'ring' || key === 'core') && now > this.nextClank) { this.fx('clank', {}, now); this.nextClank = now + 7 + this.r() * 14; }
      if (spd > 0.1 && s.attached && now > this.nextCreak) { this.fx('creak', {}, now); this.nextCreak = now + 3 + this.r() * 6; }
      // Note: harmony follows ship night and eclipses; an eclipse change brings a slow swell.
      const mode = night ? 'night' : 'day';
      const eclipse = s.eclipse > 0.5;
      const calm = (s.timeScale || 1) <= 4;
      if (eclipse !== this.lastEclipse) {
        this.lastEclipse = eclipse; this.mode = mode; this.chordIdx = 0; this.padChord(now + 0.05, 1.6);
        if (!eclipse && calm && this.ticked) this.fx('cue', { at: 0 }, now + 2.5);
      }
      // Note: X31 countdown cues fire only when continuous time crosses T−120/60/10 s (not on jumps or while warping).
      const eIn = s.eclipseIn;
      if (typeof eIn === 'number' && typeof this.lastEIn === 'number' && calm) {
        for (const X of CUES) if (this.lastEIn > X && eIn <= X && this.lastEIn - eIn < 12) this.fx('cue', { at: X }, now);
      }
      this.lastEIn = eIn;
      this.ticked = true;
      if (mode !== this.mode) { this.mode = mode; this.chordIdx = 0; this.nextChord = Math.min(this.nextChord, now + 1); }
      if (now >= this.nextChord) this.padChord(now + 0.05);
      const density = m.piano * (night ? 0.6 : 1);
      if (now >= this.nextPhrase) this.phrase(now, density);
      this.updateEmitters(s.emitters || [], now);
      this.breathTick(now, s.mask);
      this.alarmTick(now, s.alarm);
    }
  }

  // Note: offline scenarios for tests: fixed listener states, optional timed events.
  const em = (id, type, a, pan = 0, near = 0.5) => ({ id, type, a, pan, near });
  const SCENARIOS = {
    'ring-day': { zone: 'ring', night: 0, emitters: [em(1, 'machinery', 0.6, -0.4)] },
    'ring-night': { zone: 'ring', night: 1, emitters: [em(1, 'machinery', 0.4, 0.3)] },
    'core': { zone: 'ring', inCore: true, night: 0, emitters: [] },
    'garden-day': { zone: 'garden', night: 0, emitters: [em(1, 'water', 0.7, 0.3), em(2, 'waterfall', 0.4, -0.5, 0.3), em(3, 'fountain', 0.3, 0.6), em(4, 'bees', 0.4, -0.2), em(5, 'hens', 0.5, 0.4)] },
    'garden-night': { zone: 'garden', night: 1, emitters: [em(1, 'water', 0.6, -0.3), em(2, 'leaves', 0.5, 0.4), em(6, 'fan', 0.3)] },
    'spoke-ride': { zone: 'spoke', night: 0, attached: true, cab: (t, T) => 20 * Math.sin(Math.PI * clamp(t / T, 0, 1)), emitters: [],
      events: [[0.3, 'elevator', { state: 'depart' }], [-1.2, 'elevator', { state: 'arrived' }]] },
    'eclipse': { zone: 'ring', night: 0, eclipseAt: 2, emitters: [] },
    'rain': { zone: 'garden', night: 0, rain: 1, wet: 1, emitters: [em(2, 'leaves', 0.4, 0.4)],
      events: Array.from({ length: 12 }, (_, i) => [0.6 + i * 0.55, 'step', { surface: i % 3 ? 'grass' : 'stone', speed: 3 }]) },
    'acoustics': { zone: 'ring', night: 0, emitters: [], acoustic: [[0, 'vault'], [2, 'hall'], [3.5, 'room'], [5, 'tiles'], [6.5, 'core'], [8, 'cab'], [9.5, 'garden']],
      events: Array.from({ length: 21 }, (_, i) => [0.3 + i * 0.5, 'step', { surface: i >= 16 && i < 19 ? 'metal' : 'stone', speed: 3 }]) },
    'eclipse-staging': { zone: 'ring', night: 0, eclipseAt: 11.2, eclipseIn: (t) => Math.max(0, 122 - t * 11), emitters: [em(1, 'machinery', 0.5, -0.3)],
      power: (t) => { const k = clamp((t - 11.2) / 1.5, 0, 1); return { hum: 1 + 0.12 * k, pump: 1 - 0.24 * k }; }, events: [[11.5, 'transfer', {}]] },
    // Note: C&W tones: emergency horn, warning chord, then silence (acknowledged) and one caution chime.
    'alarms': { zone: 'ring', night: 0, emitters: [], alarm: (t) => ({ tone: t < 5 ? 'emergency' : t < 10 ? 'warning' : null, chime: t > 10.5 ? 1 : 0 }) },
    // Note: HAZ-FX: a fire close by with the zone water mist running, and the player's breathing mask (PBA, then FFR).
    'fire': { zone: 'ring', night: 0, emitters: [em(1, 'fire', 0.8, 0.2, 0.8), em(2, 'mist', 0.5, -0.4, 0.6)] },
    'mask': { zone: 'ring', night: 0, emitters: [], mask: (t) => ({ worn: true, kind: t < 4 ? 'pba' : 'ffr', rate: 0.3 }) },
    'sfx': { zone: 'exterior', night: 0, emitters: [], events: ['stone', 'grass', 'soil', 'water', 'metal', 'wood', 'glass'].map((s, i) => [0.5 + i * 0.4, 'step', { surface: s, speed: 4 }])
      .concat([[3.5, 'jump', {}], [4, 'land', { impact: 6, surface: 'stone' }], [4.6, 'door', {}], [6, 'elevator', { state: 'arrived' }]]) },
  };

  function fireEvent(eng, name, d, t) {
    if (name === 'elevator') { eng.fx('door', {}, t); if (d.state === 'arrived') eng.fx('chime', {}, t + 0.8); }
    else eng.fx(name, d, t);
  }

  async function renderOffline(seconds = 8, scenario = 'ring-day', opts = {}) {
    const sc = typeof scenario === 'string' ? SCENARIOS[scenario] : scenario;
    if (!sc) throw new Error('unknown scenario ' + scenario);
    const sr = opts.sampleRate || 48000, TICK = 0.1, n = Math.round(seconds / TICK);
    const ctx = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
    const eng = new Engine(ctx, opts.seed || 7);
    eng.out.gain.value = 1;
    const evs = (sc.events || []).map(([t, name, d]) => ({ t: t < 0 ? seconds + t : t, name, d })).sort((a, b) => a.t - b.t);
    const val = (v, t) => (typeof v === 'function' ? v(t, seconds) : v);
    const acousticAt = (t) => { if (!Array.isArray(sc.acoustic)) return val(sc.acoustic, t); let k; for (const [t0, name] of sc.acoustic) if (t >= t0) k = name; return k; };
    const state = (t) => ({ zone: sc.zone, night: sc.night || 0, eclipse: sc.eclipseAt !== undefined && t >= sc.eclipseAt ? 1 : 0, inCore: !!sc.inCore, attached: !!sc.attached,
      cabSpeed: sc.cab ? sc.cab(t, seconds) : 0, emitters: sc.emitters || [], acoustic: acousticAt(t), rain: val(sc.rain, t) || 0, wet: val(sc.wet, t) || 0,
      eclipseIn: val(sc.eclipseIn, t), power: val(sc.power, t), timeScale: sc.timeScale || 1, alarm: val(sc.alarm, t) || null, mask: val(sc.mask, t) || null });
    eng.tick(0, state(0));
    let susp = ctx.suspend(TICK);
    const rendering = ctx.startRendering();
    for (let i = 1; i < n; i++) {
      await susp;
      const now = ctx.currentTime;
      while (evs.length && evs[0].t <= now + 1e-6) { const e = evs.shift(); fireEvent(eng, e.name, e.d, now); }
      eng.tick(now, state(now));
      if (i < n - 1) susp = ctx.suspend((i + 1) * TICK);
      await ctx.resume();
    }
    const buffer = await rendering;
    return { buffer, maxLive: eng.maxLive, stats: analyze(buffer, { skip: opts.skip === undefined ? 1 : opts.skip }) };
  }

  function fftPow(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  // Note: offline checks: NaN/Inf, peak, click steps, and narrow sustained peaks above 2 kHz.
  function analyze(buffer, { skip = 1 } = {}) {
    const sr = buffer.sampleRate, chans = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
    let bad = 0, peak = 0, sq = 0, stepPeak = 0, curv = 0;
    for (const d of chans) for (let i = 0; i < d.length; i++) {
      const x = d[i];
      if (!Number.isFinite(x)) { bad++; continue; }
      const ax = Math.abs(x); if (ax > peak) peak = ax; sq += x * x;
      if (i) stepPeak = Math.max(stepPeak, Math.abs(x - d[i - 1]));
      if (i > 1) curv = Math.max(curv, Math.abs(x - 2 * d[i - 1] + d[i - 2]));
    }
    const N = 4096, pow = new Float64Array(N / 2), win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let frames = 0;
    for (let s = Math.floor(skip * sr); s + N <= chans[0].length; s += N) {
      const re = new Float64Array(N), im = new Float64Array(N);
      for (let i = 0; i < N; i++) re[i] = (chans[0][s + i] + (chans[1] ? chans[1][s + i] : 0)) * 0.5 * win[i];
      fftPow(re, im);
      for (let k = 0; k < N / 2; k++) pow[k] += re[k] * re[k] + im[k] * im[k];
      frames++;
    }
    let maxPow = 0, hfWorst = { freq: 0, ratio: 0, rel: 0 }, hfEnergy = 0, total = 0;
    for (let k = 1; k < N / 2; k++) { maxPow = Math.max(maxPow, pow[k]); total += pow[k]; }
    const k0 = Math.ceil(2000 * N / sr);
    for (let k = k0; k < N / 2 - 1; k++) {
      hfEnergy += pow[k];
      const nb = [];
      for (let j = Math.max(1, k - 32); j < Math.min(N / 2, k + 33); j++) if (Math.abs(j - k) > 2) nb.push(pow[j]);
      nb.sort((a, b) => a - b);
      const med = nb[nb.length >> 1] || 1e-30, ratio = pow[k] / med, rel = pow[k] / (maxPow || 1);
      // Note: a peak counts only if it is both narrow (vs neighbours) and not negligible (vs the loudest bin).
      if (rel > 1e-3 && ratio > hfWorst.ratio) hfWorst = { freq: Math.round(k * sr / N), ratio: +ratio.toFixed(1), rel: +rel.toExponential(2) };
    }
    const bands = {};
    for (const [a, b] of [[0, 60], [60, 150], [150, 400], [400, 1000], [1000, 2000], [2000, 24000]]) {
      let e = 0; for (let k = Math.ceil(a * N / sr); k < Math.min(N / 2, b * N / sr); k++) e += pow[k];
      bands[a + '-' + b] = +(100 * e / (total || 1)).toFixed(1);
    }
    const rms = Math.sqrt(sq / (chans[0].length * chans.length));
    const hfFrac = total ? hfEnergy / total : 0;
    const narrowHF = hfWorst.ratio > 25;
    const pass = !bad && peak < 0.9 && peak > 0.005 && stepPeak <= Math.max(0.05, peak * 0.4) && !narrowHF;
    return { pass, bad, peak: +peak.toFixed(4), rms: +rms.toFixed(4), stepPeak: +stepPeak.toFixed(4), curvature: +curv.toFixed(4), hfFrac: +hfFrac.toFixed(4), hfWorst, bands, frames };
  }

  function toWav(buffer) {
    const ch = buffer.numberOfChannels, n = buffer.length, sr = buffer.sampleRate, dv = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * ch * 2, true);
    const data = []; for (let c = 0; c < ch; c++) data.push(buffer.getChannelData(c));
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) dv.setInt16(o, clamp(data[c][i], -1, 1) * 32767, true);
    return new Blob([dv.buffer], { type: 'audio/wav' });
  }

  // Note: live wiring against H state.
  const A = {
    muted: H.url.flag('nosound'), volume: 0.8, ctx: null, engine: null, Engine, SCENARIOS, renderOffline, analyze, toWav, acousticHook: null,
    setMuted(b) {
      A.muted = !!b;
      if (!A.muted && !A.engine) A.start();
      if (A.engine) A.engine.fade(!A.muted && !(H.app && H.app.paused), A.muted ? 0.15 : 1.2);
      return A.muted;
    },
    mute(b) { return A.setMuted(b === undefined ? true : b); },
    toggle() { return A.setMuted(!A.muted); },
    setVolume(v) { A.volume = clamp(+v || 0, 0, 1); if (A.engine) A.engine.setVolume(A.volume); return A.volume; },
    // Note: must run from a user gesture (click/key); creates the context once.
    start() {
      if (A.muted) return false;
      try {
        if (!A.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return false;
          A.ctx = new AC({ latencyHint: 'playback' });
          A.engine = new Engine(A.ctx, (Math.random() * 1e9) | 0);
          A.engine.setVolume(A.volume);
          A.engine.fade(true, 1.5);
          tick(true);
        }
        if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
        return true;
      } catch (e) { H.warn('audio: ' + (e && e.message)); return false; }
    },
  };

  const lastDoor = {};
  let acc = 0;
  const tmp = [0, 0, 0];
  // Note: acoustic space of the listener: cab, garden, home core / lower levels, tiled hygiene rooms, deck rooms, building halls, the open vault.
  const HYG = /HYGIENE|LAUNDRY|SAUNA|GOWNING|OPERATING|MORGUE|GALLEY|AUTOCLAVE|DENTAL/;
  let rooms = null, bldLabels = null;
  function buildRooms() {
    const R = H.ring;
    if (!R || !R.wings) return;
    rooms = []; bldLabels = new Set();
    if (R.deck) for (const k in R.deck) bldLabels.add(R.deck[k].label);
    for (const key in R.wings) {
      const w = R.wings[key];
      for (const r of w.rooms || []) {
        if (!(r.s0 !== undefined && r.yc !== undefined && r.y1 !== undefined)) continue;
        const yw = r.y1 - (r.inw || 0) * 1.5, yf = 2 * r.yc - yw;
        rooms.push({ deck: !!w.deck, sc: (r.s0 + r.s1) / 2, hs: Math.abs(r.s1 - r.s0) / 2, y0: Math.min(yw, yf), y1: Math.max(yw, yf), tiles: HYG.test(r.label || ''), label: r.label });
      }
    }
  }
  function roomAt(s, y, deck) {
    const CIRC = H.C.TAU * H.C.R_FLOOR;
    for (const q of rooms) {
      if (q.deck !== deck) continue;
      let ds = s - q.sc; ds -= CIRC * Math.round(ds / CIRC);
      if (Math.abs(ds) < q.hs && y > q.y0 && y < q.y1) return q;
    }
    return null;
  }
  function acousticKey(pos, zone) {
    const cam = H.camera, pl = H.player, C = H.C;
    if (cam && cam.mode !== 'walk') return 'open';
    // Note: other modules may claim a space (e.g. a glass node or cupola) by returning an ACOUSTIC key or 'open'.
    if (A.acousticHook) { const k = A.acousticHook(pos, zone); if (k === 'open' || ACOUSTIC[k]) return k; }
    if (pl.attached || /cab/.test(pl.groundId || '') || zone === 'spoke') return 'cab';
    if (zone === 'garden') return 'garden';
    if (zone !== 'ring') return 'open';
    if (!rooms) buildRooms();
    const rho = Math.hypot(pos[0], pos[2]), deck = rho <= C.R_FLOOR + 1;
    let th = Math.atan2(pos[2], pos[0]); if (th < 0) th += C.TAU;
    const q = rooms ? roomAt(th * C.R_FLOOR, pos[1], deck) : null;
    if (q) return q.tiles ? 'tiles' : deck ? 'room' : 'core';
    if (!deck) return 'core';
    const lab = bldLabels ? H.zone.label(pos, 'ring') : null, i = lab ? lab.indexOf(' · ') : -1;
    if (i > 0 && bldLabels.has(lab.slice(i + 3))) return 'hall';
    return 'vault';
  }
  const LS = { zone: 'ring', inCore: false, night: 0, eclipse: 0, cabSpeed: 0, attached: false, emitters: [], acoustic: 'vault', rain: 0, wet: 0, eclipseIn: 0, timeScale: 1, power: { hum: 1, pump: 1 }, alarm: null, mask: { worn: false, kind: null, rate: 0.25 } };
  function listenerState() {
    const cam = H.camera, pl = H.player, pos = cam && cam.pos ? cam.pos : pl.pos;
    const zone = (cam && cam.zone) || pl.zone || 'ring';
    const rho = Math.hypot(pos[0], pos[2]);
    const pv = pl.platVel;
    const right = (cam && cam.right) || [1, 0, 0];
    const emitters = LS.emitters;
    emitters.length = 0;
    for (const e of H.emitters.list) {
      // Note: FIX-F5: a silent source (dry waterfall, still river, stopped pump) frees its voice.
      if (e.gain !== undefined && !(e.gain > 0.002)) continue;
      tmp[0] = e.pos[0] - pos[0]; tmp[1] = e.pos[1] - pos[1]; tmp[2] = e.pos[2] - pos[2];
      const d = Math.hypot(tmp[0], tmp[1], tmp[2]), r = e.radius || 20;
      if (d >= r) continue;
      const near = 1 - d / r, pan = d > 0.5 ? (tmp[0] * right[0] + tmp[1] * right[1] + tmp[2] * right[2]) / d * 0.8 : 0;
      emitters.push({ id: e.id, type: e.type, a: (e.gain === undefined ? 1 : e.gain) * near * near, pan, near });
    }
    const env = H.env || {}, pw = env.power;
    LS.zone = zone; LS.inCore = zone === 'ring' && rho > H.C.R_FLOOR + 1;
    LS.night = Math.max(env.eclipseNight || 0, env.shipNight || 0); LS.eclipse = env.eclipseNight || 0;
    LS.cabSpeed = (pl.platform || pl.attached) && pv ? Math.hypot(pv[0], pv[1], pv[2]) : 0; LS.attached = !!pl.attached;
    LS.acoustic = acousticKey(cam && cam.mode === 'walk' ? pl.pos : pos, zone);
    LS.rain = env.rain || 0; LS.wet = env.wet || 0; LS.eclipseIn = env.eclipseIn || 0; LS.timeScale = H.time.timeScale || 1;
    // Note: machinery beds follow the ops model's actual equipment state (H.ops.world hum/pumpRpm), else the plant summary, else 05-time.
    const W = H.ops && H.ops.world, P0 = H.ops && H.ops.power;
    let ps = null;
    if (!(W && Number.isFinite(W.hum)) && P0 && typeof P0.summary === 'function') { try { ps = P0.summary(); } catch (e) { ps = null; } }
    const src = ps || pw;
    LS.power.hum = W && Number.isFinite(W.hum) ? W.hum : src ? src.hum : 1;
    LS.power.pump = W && Number.isFinite(W.pumpRpm) ? W.pumpRpm / 3400 : src ? src.pumpRpm / 3400 : 1;
    if (!Number.isFinite(LS.power.hum)) LS.power.hum = 1;
    if (!Number.isFinite(LS.power.pump)) LS.power.pump = 1;
    const B = H.opsBind;
    LS.power.local = B ? (B.powered(B.areaAt(pos)) ? 1 : 0) : 1;
    if (LS.power.local < 1) for (const e of emitters) if (e.type === 'machinery' || e.type === 'fan' || e.type === 'reactor') e.a = 0;
    // Note: ship-wide C&W annunciator (90-ops-cw); tones play wherever the listener is.
    const CW = H.ops && H.ops.cw;
    try { LS.alarm = CW && CW.annunciator ? CW.annunciator() : null; } catch (e) { LS.alarm = null; }
    // Note: HAZ-FX: the player's mask (91-ops-fx) sets the breathing cadence; only in first person.
    const FX = H.opsFx, mk = FX && FX.mask, br = FX && FX.breath;
    LS.mask.worn = !!(mk && mk.worn && (!cam || cam.mode === 'walk')); LS.mask.kind = mk ? mk.kind : null; LS.mask.rate = br && Number.isFinite(br.rate) ? br.rate : 0.25;
    return LS;
  }
  A.acousticKey = (pos, zone) => acousticKey(pos || H.player.pos, zone || H.player.zone);
  A.listenerState = listenerState;
  A.ACOUSTIC = ACOUSTIC;
  A.zoneIR = zoneIR;
  // Note: loudness of a hull strike at the listener: same ring sector 1, neighbours 0.5, rest of the ring 0.25, spokes/garden 0.15 (structure-borne).
  function impactLevel(e) {
    const zones = [].concat(e.zones || e.zone || []);
    const pos = H.camera && H.camera.pos ? H.camera.pos : H.player.pos;
    const B = H.opsBind, area = B ? B.areaAt(pos) : null;
    let best = zones.length ? 0.15 : 0.4;
    for (const z of zones) {
      const m = /s(\d)/.exec(String(z));
      if (!m) { best = Math.max(best, 0.3); continue; }
      const k = +m[1];
      if (area && area.indexOf('ring.s') === 0) { const a = +area.slice(6), d = Math.min((a - k + 6) % 6, (k - a + 6) % 6); best = Math.max(best, d === 0 ? 1 : d === 1 ? 0.5 : 0.25); }
      else if (area === 'core') best = Math.max(best, k === 1 ? 0.8 : 0.3);
      else best = Math.max(best, 0.15);
    }
    return best * (e.severity ? clamp(0.6 + 0.4 * e.severity, 0.6, 1.4) : 1);
  }
  function tick(force) {
    if (!A.engine || (A.ctx.state !== 'running' && !force)) return;
    try { A.engine.tick(A.ctx.currentTime, listenerState()); } catch (e) { H.error('audio.tick', e); }
  }
  const fx = (name, d) => { if (A.engine && !A.muted && A.ctx.state === 'running') A.engine.fx(name, d); };

  H.addModule({
    name: 'audio',
    order: 80,
    label: 'Tuning the ambience',
    init() {
      const on = H.events.on;
      on('mute', () => A.toggle());
      on('start', (e) => { if (e && e.gesture) A.start(); });
      const gesture = () => { if (H.app && H.app.started) A.start(); };
      window.addEventListener('pointerdown', gesture, true);
      window.addEventListener('keydown', gesture, true);
      document.addEventListener('visibilitychange', () => { if (A.ctx) { if (document.hidden) A.ctx.suspend().catch(() => {}); else A.ctx.resume().catch(() => {}); } });
      on('pause', (e) => { if (A.engine) A.engine.fade(!e.paused && !A.muted, 0.4); });
      on('step', (e) => fx('step', e));
      on('jump', (e) => fx('jump', e));
      on('land', (e) => { if ((e.impact || 0) > 1.5) fx('land', e); });
      const doorFx = (e) => { const now = performance.now(); if (!lastDoor[e.id] || now - lastDoor[e.id] > 2500) { lastDoor[e.id] = now; fx('door', e); } };
      // Note: quiet doors (room doors that open only when approached head-on) sound on door-open, not on door-near.
      on('door-near', (e) => { if (!e.quiet) doorFx(e); });
      on('door-open', doorFx);
      // Note: G15.4: a closed gate leaf stops a fast walker: a soft metal thud scaled by the cancelled speed.
      on('door-blocked', (e) => fx('land', { impact: Math.min(4, 1.6 + (e.speed || 0) * 0.15), surface: 'metal' }));
      // Note: X9/X2 zero-g spaces: the glass node rings like a hall, the cupola like a small room, the pod like a cab (other modules may override the hook).
      if (!A.acousticHook) A.acousticHook = () => { const f = H.player && H.player.floating; return !f ? null : f === 'node' ? 'hall' : f === 'cupola' ? 'room' : 'cab'; };
      on('float', (e) => { if (e && !e.from) fx('float', { on: !!e.on }); });
      on('pod', (e) => {
        if (!e) return;
        if (e.state === 'doors-close') doorFx({ id: 'pod' });
        else if (e.state === 'depart') fx('podhum', { dur: 14 });
        else if (e.state === 'arrived') { doorFx({ id: 'pod-arrive' }); setTimeout(() => fx('chime', e), 700); }
      });
      // Note: a debris strike is a physical event: the hull transmits a thud and shudder whether or not anything detected it (no notification, only sound).
      on('ops-event', (e) => {
        if (!e || (e.kind !== 'debris' && e.kind !== 'impact')) return;
        fx('impact', { level: impactLevel(e) });
      });
      on('power-transfer', () => { const k = LS.acoustic; fx('transfer', { level: k === 'garden' ? 0.35 : k === 'open' ? 0.15 : 1 }); });
      // Note: cab doors whoosh (once per 2.5 s per lift), the chime marks arrival; far cabs stay silent.
      on('elevator', (e) => {
        if (e.near === false) return;
        const st = e.state, id = 'elevator-' + e.spoke;
        if (st === 'arrived') { doorFx({ id }); setTimeout(() => fx('chime', e), 700); }
        else if (st === 'depart' || st === 'doors-open' || st === 'doors-close') doorFx({ id });
      });
    },
    update(dt) {
      acc += dt;
      if (acc < 0.1) return;
      acc = 0;
      tick(false);
    },
  });
  return A;
})();
} catch (e) { __halcyonFileError("80-audio.js", e); } }
