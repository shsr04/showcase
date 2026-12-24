import { forwardSpeed } from "./sim/car.js";
import { len, sub } from "./sim/vec.js";
import { createMusic } from "./music.js";

const LOUD = 1.5;
const GEARS = [0, 16, 31, 47, 65, 300];

/** All sound is made here from oscillators and noise. */
export function createAudio(settings) {
  let ctx = null;
  let nodes = null;
  let lastHit = 0;
  let song = null;
  let playing = null;

  function build() {
    ctx = new AudioContext();
    const master = ctx.createDynamicsCompressor();
    master.connect(ctx.destination);
    const music = ctx.createGain();
    const effects = ctx.createGain();
    const engines = ctx.createGain();
    music.connect(master);
    effects.connect(master);
    engines.gain.value = 0;
    const drive = ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 3.5));
    // Note: the driven engine is loud by itself and must leave room for the music.
    const engineOut = ctx.createGain();
    engineOut.gain.value = 0.28;
    engines.connect(drive).connect(engineOut).connect(effects);

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const engine = (gain) => {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 2;
      const amp = ctx.createGain();
      amp.gain.value = gain;
      filter.connect(amp).connect(engines);
      const oscs = [["sawtooth", 1], ["square", 0.5], ["sawtooth", 1.013], ["sawtooth", 0.25]].map(([type, ratio]) => {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.connect(filter);
        osc.start();
        return { osc, ratio };
      });
      return {
        set(freq, cutoff, level) {
          const t = ctx.currentTime;
          for (const { osc, ratio } of oscs) osc.frequency.setTargetAtTime(freq * ratio, t, 0.03);
          filter.frequency.setTargetAtTime(cutoff, t, 0.05);
          amp.gain.setTargetAtTime(level, t, 0.05);
        },
      };
    };
    const hiss = (type, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const amp = ctx.createGain();
      amp.gain.value = 0;
      src.connect(filter).connect(amp).connect(engines);
      src.start();
      return { filter, amp };
    };
    nodes = {
      music, effects, engines, noise,
      own: engine(0.1), rival: engine(0),
      wind: hiss("bandpass", 500, 0.6), skid: hiss("bandpass", 1500, 3), turbo: hiss("bandpass", 700, 5),
      player: createMusic(ctx, music),
    };
    music.gain.value = settings.music * LOUD;
    effects.gain.value = settings.effects;
  }

  function burst(length, gain, from, to, type = "lowpass") {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = nodes.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + length);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    src.connect(filter).connect(amp).connect(nodes.effects);
    src.start(t, Math.random() * 0.3, length);
  }
  /** Starts the chosen song unless it is playing already. */
  function sing() {
    if (!ctx || !song || song === playing) return;
    try {
      nodes.player.start(song);
      playing = song;
    } catch (error) {
      // Note: the next click or key press tries again.
      playing = null;
      console.error(error);
    }
  }
  function beep(freq, length, gain = 0.16) {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.connect(amp).connect(nodes.effects);
    osc.start(t);
    osc.stop(t + length);
  }

  return {
    /** Browsers allow sound only after a click or key press. */
    start() {
      if (!ctx) build();
      if (ctx.state === "suspended") ctx.resume();
      sing();
    },
    /** Sounds of the menus: "move" for chevrons, "go", "back" and "tick". */
    ui(kind) {
      if (!ctx) return;
      if (kind === "move") {
        beep(620, 0.07, 0.3);
        burst(0.06, 0.6, 4200, 900);
      }
      if (kind === "tick") beep(980, 0.04, 0.16);
      if (kind === "back") [520, 350].forEach((f, i) => setTimeout(() => beep(f, 0.1, 0.28), i * 60));
      if (kind === "go") {
        [330, 495, 660].forEach((f, i) => setTimeout(() => beep(f, 0.13, 0.28), i * 55));
        burst(0.35, 0.5, 700, 60);
      }
    },
    playSong(id) {
      song = id;
      sing();
    },
    setVolume(kind, value) {
      settings[kind] = value;
      if (ctx) nodes[kind].gain.setTargetAtTime(kind === "music" ? value * LOUD : value, ctx.currentTime, 0.03);
    },
    setRunning(on) {
      if (ctx) nodes.engines.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.06);
    },
    setHidden(hidden) {
      if (ctx) (hidden ? ctx.suspend() : ctx.resume()).catch(() => {});
    },
    update(race, input) {
      if (!ctx) return;
      const { player } = race;
      const speed = Math.abs(forwardSpeed(player));
      const gear = GEARS.findIndex((g) => speed < g);
      const low = GEARS[gear - 1] ?? 0;
      const high = Math.min(GEARS[gear], 108);
      const revs = 0.42 + 0.58 * Math.min(1, (speed - low * 0.55) / (high - low * 0.55));
      const load = race.phase === "grid" ? 0.35 + 0.65 * input.throttle : input.throttle;
      const rpm = race.phase === "grid" ? 0.35 + input.throttle * 0.4 : revs;
      nodes.own.set(34 + rpm * 128, 300 + rpm * 1300 + load * 1700, 0.09 + 0.11 * load);
      const whine = player.boost > 0 ? 1 : 0;
      nodes.turbo.filter.frequency.setTargetAtTime(whine ? 2600 : 700, ctx.currentTime, 0.25);
      nodes.turbo.amp.gain.setTargetAtTime(whine * 0.4, ctx.currentTime, 0.08);
      let near = null;
      let gap = 45;
      for (const car of race.cars) {
        if (car === player) continue;
        const d = len(sub(car.p, player.p));
        if (d < gap) [near, gap] = [car, d];
      }
      const pass = near ? Math.abs(forwardSpeed(near)) : 0;
      nodes.rival.set(45 + pass * 1.7, 1100, near ? 0.07 * (1 - gap / 45) ** 2 : 0);
      const t = ctx.currentTime;
      nodes.wind.amp.gain.setTargetAtTime(Math.min(0.16, (speed / 100) ** 2 * 0.22), t, 0.1);
      nodes.wind.filter.frequency.setTargetAtTime(350 + speed * 11, t, 0.1);
      nodes.skid.amp.gain.setTargetAtTime(player.grounded && player.drift > 0.18 ? Math.min(0.2, player.drift * 0.3) : 0, t, 0.04);
    },
    event(e, race) {
      if (!ctx) return;
      if (e.kind === "count") {
        beep(e.left ? 440 : 880, e.left ? 0.16 : 0.5);
        return;
      }
      if (e.kind === "slammed" && (e.by === race.player || e.car === race.player)) burst(0.45, 0.8, 1400, 60);
      if (e.car !== race.player) return;
      if (e.kind === "wreck") {
        burst(1.4, 1, 3200, 45);
        burst(0.5, 0.8, 900, 40);
      }
      if (e.kind === "hit" && ctx.currentTime - lastHit > 0.09) {
        lastHit = ctx.currentTime;
        burst(0.28, Math.min(0.9, 0.12 + e.force * 0.045), 2600, 120);
      }
      if (e.kind === "slam") burst(0.2, 0.5, 3200, 300, "bandpass");
      if (e.kind === "land") burst(0.22, Math.min(0.6, e.time * 0.4), 500, 60);
      if (e.kind === "boost") burst(0.8, 0.4, 500, 5200, "bandpass");
      if (e.kind === "lap") [660, 880].forEach((f, i) => setTimeout(() => beep(f, 0.18, 0.12), i * 110));
      if (e.kind === "finish") [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.3, 0.12), i * 130));
    },
  };
}
