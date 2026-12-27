// Note: Every sound is synthesised at runtime with WebAudio; no samples are loaded.
const SPEED_OF_SOUND = 343;

function noiseBuffer(ctx, seconds, color) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (color === 'pink') {
        // Note: Paul Kellet's pink noise filter.
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else if (color === 'brown') {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
  }
  return buf;
}

export class SeaAudio {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.nextBreak = 0;
    this.nextCreak = 0;
    this.lastRollSign = 0;
    this.slamCooldown = 0;
    this.bellTimer = 25;
  }

  start() {
    if (this.started) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC({ latencyHint: 'playback' });
    this.started = true;
    this.white = noiseBuffer(ctx, 4, 'white');
    this.pink = noiseBuffer(ctx, 6, 'pink');
    this.brown = noiseBuffer(ctx, 8, 'brown');
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -10; this.comp.ratio.value = 2.5; this.comp.attack.value = 0.01; this.comp.release.value = 0.4;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.gain.setTargetAtTime(0.9, ctx.currentTime, 2.5);
    // Note: Gentle bus compression followed by a fast brick-wall limiter so broadsides never clip.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3; this.limiter.knee.value = 0; this.limiter.ratio.value = 20; this.limiter.attack.value = 0.002; this.limiter.release.value = 0.2;
    this.master.connect(this.comp).connect(this.limiter).connect(ctx.destination);
    this.voices = 0;
    // Note: Open-air reverb: diffuse decaying noise, no early reflections at sea.
    this.reverb = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 3.2);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) { const t = i / ctx.sampleRate; d[i] = (Math.random() * 2 - 1) * Math.exp(-t * 2.1) * Math.min(1, t * 30); }
    }
    this.reverb.buffer = ir;
    this.revGain = ctx.createGain(); this.revGain.gain.value = 0.35;
    this.reverb.connect(this.revGain).connect(this.master);
    // Note: Sea, wind and rigging share one bus about 20 dB below full scale, so gunfire can stand far above it.
    this.ambientLevel = 0.48;
    this.ambient = ctx.createGain();
    this.ambient.gain.value = this.ambientLevel;
    this.ambient.connect(this.master);
    this.buildBeds();
  }

  loop(buf, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.loopStart = 0; s.start(this.ctx.currentTime, Math.random() * buf.duration * 0.9);
    return s;
  }

  filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    return f;
  }

  gain(v = 0) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  buildBeds() {
    const ctx = this.ctx;
    // Note: Deep surge of the open ocean.
    this.seaLow = this.gain(0.0);
    this.loop(this.brown, 0.7).connect(this.filter('lowpass', 380, 0.5)).connect(this.seaLow).connect(this.ambient);
    // Note: Broadband wash of countless small breakers.
    this.seaMid = this.gain(0.0);
    this.seaMidF = this.filter('bandpass', 900, 0.4);
    this.loop(this.pink, 1).connect(this.seaMidF).connect(this.seaMid).connect(this.ambient);
    // Note: Water rushing along the hull and the bow wave.
    this.hullWash = this.gain(0);
    this.hullWashF = this.filter('bandpass', 650, 0.8);
    this.loop(this.white, 0.9).connect(this.hullWashF).connect(this.hullWash).connect(this.ambient);
    this.bowHiss = this.gain(0);
    this.loop(this.white, 1.1).connect(this.filter('highpass', 1800, 0.5)).connect(this.filter('lowpass', 7000, 0.5)).connect(this.bowHiss).connect(this.ambient);
    // Note: Wind: a low roar, a gusting howl and aeolian tones from ropes of several diameters.
    this.windRoar = this.gain(0);
    this.windRoarF = this.filter('bandpass', 300, 0.5);
    this.loop(this.pink, 0.8).connect(this.windRoarF).connect(this.windRoar).connect(this.ambient);
    this.windHowl = this.gain(0);
    this.windHowlF = this.filter('bandpass', 700, 2.2);
    this.loop(this.white, 1).connect(this.windHowlF).connect(this.windHowl).connect(this.ambient);
    this.ropes = [];
    const diam = [0.011, 0.016, 0.022, 0.03, 0.045];
    for (let i = 0; i < diam.length; i++) {
      const f = this.filter('bandpass', 200, 45);
      const g = this.gain(0);
      const pan = ctx.createStereoPanner(); pan.pan.value = (i / (diam.length - 1)) * 1.4 - 0.7;
      this.loop(this.white, 1).connect(f).connect(g).connect(pan).connect(this.ambient);
      g.connect(this.reverb);
      this.ropes.push({ d: diam[i], f, g, ph: Math.random() * 10, rate: 0.05 + Math.random() * 0.12 });
    }
    // Note: Flogging canvas: lowpassed noise chopped by a fluttering square wave.
    this.flog = this.gain(0);
    const flogAM = this.gain(0);
    this.flogOsc = ctx.createOscillator(); this.flogOsc.type = 'square'; this.flogOsc.frequency.value = 4.5;
    const flogDepth = this.gain(0.5);
    this.flogOsc.connect(flogDepth).connect(flogAM.gain);
    this.flogOsc.start();
    this.loop(this.white, 1).connect(this.filter('lowpass', 520, 0.9)).connect(flogAM).connect(this.flog).connect(this.ambient);
    // Note: Green water pouring in through open gunports.
    this.rush = this.gain(0);
    this.loop(this.white, 0.8).connect(this.filter('lowpass', 1400, 0.6)).connect(this.filter('highpass', 120, 0.5)).connect(this.rush).connect(this.ambient);
    // Note: Pressure of the sails humming through the rigging under load.
    this.strain = this.gain(0);
    this.loop(this.brown, 1.4).connect(this.filter('bandpass', 140, 3)).connect(this.strain).connect(this.ambient);
  }

  // Note: One-shot voice: spatial chain plus every node it creates, all disconnected when its sources end.
  voice(pos, { delayed = true, hrtf = false, maxVoices = 64, ref = 12, bus = null } = {}) {
    if (this.voices >= maxVoices) return null;
    const ctx = this.ctx;
    if (Array.isArray(pos) || ArrayBuffer.isView(pos)) pos = { x: pos[0], y: pos[1], z: pos[2] };
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) pos = this.listener || { x: 0, y: 0, z: 0 };
    const p = ctx.createPanner();
    // Note: Equal-power panning everywhere; HRTF convolution per voice overloads the audio thread during a broadside.
    p.panningModel = 'equalpower';
    void hrtf;
    p.distanceModel = 'inverse'; p.refDistance = ref; p.maxDistance = 20000; p.rolloffFactor = 1.0;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    const L = this.listener;
    const dist = L ? Math.hypot(pos.x - L.x, pos.y - L.y, pos.z - L.z) : 0;
    // Note: Air absorbs high frequencies over distance.
    const air = this.filter('lowpass', Math.max(600, 18000 / (1 + dist / 400)), 0.5);
    const send = this.gain(0.5 + Math.min(1.2, dist / 500));
    air.connect(p).connect(bus || this.master);
    p.connect(send).connect(this.reverb);
    const v = { input: air, t0: ctx.currentTime + 0.03 + (delayed ? dist / SPEED_OF_SOUND : 0), dist, nodes: [air, p, send], open: 0 };
    this.voices++;
    return v;
  }

  // Note: Registers a source on a voice; when the last one ends the whole chain is released.
  play(v, src, start, stop, offset = 0) {
    v.open++;
    v.nodes.push(src);
    src.onended = () => {
      if (--v.open > 0) return;
      for (const n of v.nodes) { try { n.disconnect(); } catch (e) { /* Note: Already disconnected. */ } }
      this.voices--;
    };
    src.start(start, offset);
    src.stop(stop);
  }

  node(v, n) { v.nodes.push(n); return n; }

  // Note: Random read position that always leaves enough buffer for the requested duration.
  offset(buf, dur) { return Math.random() * Math.max(0, buf.duration - dur - 0.1); }

  noise(v, buf, chainHead, t, dur) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.connect(chainHead);
    this.play(v, s, t, t + dur, this.offset(buf, dur));
  }

  cannon(pos) {
    if (!this.started) return;
    // Note: Full scale within 60 m, then the inverse-distance law (-6 dB per doubling).
    const v = this.voice(pos, { hrtf: true, maxVoices: 96, ref: 60 });
    if (!v) return;
    const ctx = this.ctx, t = v.t0;
    this.duck(t, Math.min(1, 60 / Math.max(60, v.dist)));
    // Note: Muzzle crack.
    const crack = this.node(v, this.gain(0));
    crack.gain.setValueAtTime(0, t); crack.gain.linearRampToValueAtTime(1.4, t + 0.002); crack.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    const hp = this.node(v, this.filter('highpass', 900, 0.6));
    hp.connect(crack).connect(v.input);
    this.noise(v, this.white, hp, t, 0.15);
    // Note: Blast body: noise through a sweeping lowpass.
    const body = this.node(v, this.gain(0));
    const lp = this.node(v, this.filter('lowpass', 3000, 0.8));
    lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(120, t + 1.2);
    body.gain.setValueAtTime(0, t); body.gain.linearRampToValueAtTime(2.2, t + 0.01); body.gain.exponentialRampToValueAtTime(0.001, t + 3.0);
    lp.connect(body).connect(v.input);
    this.noise(v, this.pink, lp, t, 3.1);
    // Note: Sub-bass thump felt in the chest.
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(72, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.7);
    const og = this.node(v, this.gain(0));
    og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(2.0, t + 0.008); og.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    o.connect(og).connect(v.input);
    this.play(v, o, t, t + 1.2);
  }

  // Note: Ears and the limiter both pull the ambience down for a moment after a nearby blast.
  duck(t, strength) {
    // Note: Never cancel running ramps (that steps the gain and clicks); only deepen the dip, then recover smoothly.
    const now = this.ctx.currentTime;
    if (this.duckUntil && t < this.duckUntil && strength <= (this.duckDepth || 0)) return;
    this.duckDepth = strength;
    this.duckUntil = t + 0.6;
    const g = this.ambient.gain;
    g.setTargetAtTime(this.ambientLevel * (1 - 0.5 * strength), Math.max(t, now), 0.03);
    g.setTargetAtTime(this.ambientLevel, Math.max(t, now) + 0.4, 1.0);
  }

  splash(power, pos) {
    if (!this.started) return;
    const v = this.voice(pos, { maxVoices: 48 });
    if (!v) return;
    const t = v.t0;
    const g = this.node(v, this.gain(0));
    const bp = this.node(v, this.filter('bandpass', 1400, 0.9));
    bp.frequency.setValueAtTime(2200, t); bp.frequency.exponentialRampToValueAtTime(400, t + 0.8);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.7 * power + 0.15, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    bp.connect(g).connect(v.input);
    this.noise(v, this.white, bp, t, 1.3);
  }

  slam(power, pos) {
    if (!this.started || this.slamCooldown > 0) return;
    const v = this.voice(pos, { delayed: false, hrtf: true });
    if (!v) return;
    this.slamCooldown = 0.9;
    const ctx = this.ctx, t = v.t0;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(58, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.5);
    const og = this.node(v, this.gain(0));
    og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(1.1 * power, t + 0.02); og.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(og).connect(v.input);
    this.play(v, o, t, t + 1);
    const g = this.node(v, this.gain(0));
    g.gain.setValueAtTime(0, t + 0.03); g.gain.linearRampToValueAtTime(1.1 * power, t + 0.12); g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    const lp = this.node(v, this.filter('lowpass', 1800, 0.6));
    lp.frequency.setValueAtTime(2600, t); lp.frequency.exponentialRampToValueAtTime(500, t + 2.0);
    lp.connect(g).connect(v.input);
    this.noise(v, this.pink, lp, t, 2.6);
  }

  // Note: Wood under load: stick-slip pulse trains through hull plank resonances.
  creak(intensity, pos, pitch = 1, dur = 0.6 + Math.random() * 0.9) {
    if (!this.started) return;
    const v = this.voice(pos, { delayed: false, maxVoices: 40 });
    if (!v) return;
    const ctx = this.ctx, t = v.t0;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const n = 24;
    const curve = new Float32Array(n);
    let f = (18 + Math.random() * 40) * pitch;
    for (let i = 0; i < n; i++) { f *= 1 + (Math.random() - 0.45) * 0.18; curve[i] = Math.max(8, f); }
    o.frequency.setValueCurveAtTime(curve, t, dur);
    const r1 = this.node(v, this.filter('bandpass', (380 + Math.random() * 500) * pitch, 6));
    const r2 = this.node(v, this.filter('bandpass', (1100 + Math.random() * 900) * pitch, 9));
    const g = this.node(v, this.gain(0));
    const peak = 0.5 * intensity;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + dur * 0.25); g.gain.linearRampToValueAtTime(peak * 0.6, t + dur * 0.7); g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(r1).connect(g); o.connect(r2).connect(g);
    g.connect(v.input);
    this.play(v, o, t, t + dur + 0.05);
  }

  breaker(pos, power) {
    const v = this.voice(pos, { maxVoices: 32, bus: this.ambient });
    if (!v) return;
    const t = v.t0;
    const dur = 1.2 + Math.random() * 2.0;
    const g = this.node(v, this.gain(0));
    const bp = this.node(v, this.filter('bandpass', 500 + Math.random() * 900, 0.5));
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(power, t + 0.35); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    bp.connect(g).connect(v.input);
    this.noise(v, this.pink, bp, t, dur + 0.1);
  }

  // Note: Ship's bell struck by the boy who turns the half-hour glass; inharmonic partials of a cast bronze bell.
  bell(pos, strikes = 2) {
    if (!this.started) return;
    const partials = [[0.5, 0.35, 4.0], [1.0, 0.6, 3.0], [1.19, 0.35, 2.4], [1.5, 0.25, 2.0], [2.0, 0.3, 1.6], [2.51, 0.15, 1.1], [2.66, 0.12, 1.0], [3.01, 0.1, 0.8], [4.1, 0.06, 0.5]];
    const f0 = 640;
    const v = this.voice(pos, { delayed: false, hrtf: true, maxVoices: 96 });
    if (!v) return;
    for (let k = 0; k < strikes; k++) {
      const t = v.t0 + (k >> 1) * 1.6 + (k & 1) * 0.42;
      for (const [r, a, d] of partials) {
        const o = this.ctx.createOscillator(); o.frequency.value = f0 * r * (1 + (Math.random() - 0.5) * 0.002);
        const g = this.node(v, this.gain(0));
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a * 0.35, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0005, t + d);
        o.connect(g).connect(v.input);
        this.play(v, o, t, t + d + 0.05);
      }
    }
  }

  setListener(cam) {
    if (!this.started) return;
    const L = this.ctx.listener;
    const p = cam.position;
    this.listener = { x: p.x, y: p.y, z: p.z };
    const f = cam.getWorldDirection(this._f || (this._f = cam.position.clone()));
    const u = this._u || (this._u = cam.up.clone());
    u.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const t = this.ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(p.x, t, 0.03); L.positionY.setTargetAtTime(p.y, t, 0.03); L.positionZ.setTargetAtTime(p.z, t, 0.03);
      L.forwardX.setTargetAtTime(f.x, t, 0.03); L.forwardY.setTargetAtTime(f.y, t, 0.03); L.forwardZ.setTargetAtTime(f.z, t, 0.03);
      L.upX.setTargetAtTime(u.x, t, 0.03); L.upY.setTargetAtTime(u.y, t, 0.03); L.upZ.setTargetAtTime(u.z, t, 0.03);
    } else {
      L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
    }
  }

  update(dt, s) {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const k = 0.25;
    this.slamCooldown -= dt;
    // Note: Distance from the ship scales the ship-borne sounds; distance from the sea surface scales the sea bed.
    const near = Math.max(0, Math.min(1, 1.4 - s.camDist / 90));
    const sea = Math.max(0.25, Math.min(1, 1.2 - s.camHeight / 80));
    this.seaLow.gain.setTargetAtTime(0.5 * sea * (0.7 + 0.5 * Math.min(1, Math.abs(s.heaveRate) / 2)), t, k);
    this.seaMid.gain.setTargetAtTime(0.22 * sea, t, k);
    this.seaMidF.frequency.setTargetAtTime(700 + 400 * Math.min(1, Math.abs(s.heaveRate) / 2), t, 0.5);
    const wash = Math.min(1, Math.abs(s.wetRate) / 120 + Math.max(0, s.speed) / 9);
    this.hullWash.gain.setTargetAtTime(0.55 * wash * near, t, 0.12);
    this.hullWashF.frequency.setTargetAtTime(450 + 600 * wash, t, 0.2);
    this.bowHiss.gain.setTargetAtTime(0.12 * Math.min(1, (Math.max(0, s.speed) / 5) ** 2) * near, t, 0.3);
    const aw = s.apparent;
    const w = Math.min(1.6, (aw / 13) ** 2);
    this.windRoar.gain.setTargetAtTime(0.35 * w, t, 0.4);
    this.windRoarF.frequency.setTargetAtTime(180 + aw * 14, t, 0.6);
    this.windHowl.gain.setTargetAtTime(0.05 * w * w, t, 0.5);
    this.windHowlF.frequency.setTargetAtTime(420 + aw * 38, t, 0.8);
    // Note: Aeolian tones follow the Strouhal relation f = 0.2 U / d.
    for (const r of this.ropes) {
      r.ph += dt * r.rate;
      const f = 0.2 * aw / r.d;
      r.f.frequency.setTargetAtTime(Math.min(4000, f * (1 + 0.04 * Math.sin(r.ph * 3.1))), t, 0.4);
      const g = Math.max(0, Math.sin(r.ph) * 0.6 + 0.4) * Math.min(1, (aw / 12) ** 3) * 0.55 * Math.max(0.35, near);
      r.g.gain.setTargetAtTime(g, t, 0.6);
    }
    const luff = Math.min(1, s.luff / 400);
    this.flog.gain.setTargetAtTime(0.9 * luff * Math.max(0.3, near), t, 0.15);
    this.flogOsc.frequency.setTargetAtTime(3 + aw * 0.35 + Math.random(), t, 0.3);
    this.rush.gain.setTargetAtTime(Math.min(0.8, Math.sqrt(s.inflow || 0) * 0.9) * Math.max(0.3, near), t, 0.15);
    this.strain.gain.setTargetAtTime(0.2 * Math.min(1, s.sailLoad / 60000) * near, t, 0.5);
    // Note: Hull creaks at the ends of rolls and under helm or brace changes.
    const rs = Math.sign(s.rollRate);
    if (rs !== this.lastRollSign && Math.abs(s.heel) > 0.04) {
      this.lastRollSign = rs;
      if (near > 0.05) this.creak(near * Math.min(1, Math.abs(s.heel) * 6), s.creakPos(), 0.8 + Math.random() * 0.5);
    }
    this.nextCreak -= dt * (0.4 + Math.abs(s.rollRate) * 6 + Math.abs(s.pitchRate) * 6);
    if (this.nextCreak <= 0) {
      this.nextCreak = 1 + Math.random() * 3;
      if (near > 0.05) this.creak(near * 0.5, s.creakPos(), 0.7 + Math.random() * 0.9);
    }
    if (Math.abs(s.rudderRate) > 0.01 && Math.random() < dt * 3 && near > 0.05) this.creak(near * 0.6, s.rudderPos, 0.6, 0.5);
    // Note: Distant whitecaps; about 3 percent of the sea surface is breaking at this wind speed.
    this.nextBreak -= dt;
    if (this.nextBreak <= 0) {
      this.nextBreak = 0.25 + Math.random() * 0.9;
      const a = Math.random() * Math.PI * 2, d = 25 + Math.random() * 250;
      this.breaker({ x: s.camPos.x + Math.cos(a) * d, y: 0, z: s.camPos.z + Math.sin(a) * d }, (0.15 + Math.random() * 0.45) * sea);
    }
    this.bellTimer -= dt;
    if (this.bellTimer <= 0) { this.bellTimer = 1800; this.bell(s.bellPos, 2); }
  }
}
