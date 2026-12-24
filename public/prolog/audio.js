// Tape-loop score. Schedule in audio time so a slow frame can't bend the rhythm.
export function studio(ctx, master, state) {
  const music = ctx.createGain(),
    effects = ctx.createGain(),
    echo = ctx.createDelay(),
    feedback = ctx.createGain();
  music.connect(master);
  effects.connect(master);
  echo.delayTime.value = 0.63;
  feedback.gain.value = 0.29;
  music.connect(echo).connect(feedback);
  feedback.connect(echo);
  feedback.connect(master);
  function mix() {
    music.gain.setTargetAtTime(state.music ?? 0.75, ctx.currentTime, 0.03);
    effects.gain.setTargetAtTime(state.effects ?? 1, ctx.currentTime, 0.03);
  }
  mix();
  function note(
    bus,
    t,
    f,
    d,
    v,
    attack = 0.008,
    end = f,
    type = "sine",
    pan = 0,
  ) {
    const osc = ctx.createOscillator(),
      env = ctx.createGain(),
      stereo = ctx.createStereoPanner();
    osc.type = type;
    stereo.pan.value = pan;
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(end, t + d);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(v, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + d);
    osc.connect(env).connect(stereo).connect(bus);
    osc.start(t);
    osc.stop(t + d);
  }
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  function scrape(t, d, hz, v) {
    const src = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      env = ctx.createGain();
    src.buffer = noise;
    filter.type = "bandpass";
    filter.frequency.value = hz;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(v, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + d);
    src.connect(filter).connect(env).connect(effects);
    src.start(t, Math.random() * 0.5, d);
  }
  const chords = [
    [38, 45, 53, 64],
    [34, 41, 50, 60],
    [41, 48, 55, 57],
    [33, 40, 52, 58],
  ];
  const freq = (n) => 440 * 2 ** ((n - 69) / 12);
  let beat = 0,
    next = ctx.currentTime + 0.05;
  function score() {
    if (ctx.state !== "running") return;
    next = Math.max(next, ctx.currentTime);
    while (next < ctx.currentTime + 0.4) {
      const chord = chords[Math.floor(beat / 8) % 4],
        step = beat % 8;
      if (!step)
        chord.forEach((n, i) =>
          note(
            music,
            next,
            freq(n),
            10,
            i ? 0.09 : 0.18,
            1.3,
            freq(n + 0.055),
            "sine",
            (i - 1.5) * 0.28,
          ),
        );
      if ([0, 3, 6].includes(step) || (state.done.length >= 9 && step === 5)) {
        let f = freq(chord[step === 0 ? 2 : step === 3 ? 3 : 1] + 12);
        note(
          music,
          next,
          f,
          3,
          0.076,
          0.02,
          f * 0.998,
          "triangle",
          Math.sin(beat) * 0.6,
        );
        note(music, next, f * 2.013, 1, 0.022);
      }
      if (state.done.length >= 3 && step % 2 === 0)
        note(music, next, 94, 0.48, 0.12, 0.02, 46);
      beat++;
      next += 0.84;
    }
  }
  score();
  setInterval(score, 120);
  let distance = 0;
  return {
    mix,
    walk(delta) {
      distance += delta;
      if (distance < 1.46) return;
      distance = 0;
      const t = ctx.currentTime;
      note(effects, t, 105 + Math.random() * 10, 0.21, 0.23, 0.008, 42);
      scrape(t, 0.24, 780, 0.23);
      scrape(t + 0.08, 0.14, 2200, 0.052);
    },
    cue(name) {
      const t = ctx.currentTime;
      if (name === "door") {
        scrape(t, 1.45, 390, 0.54);
        note(effects, t, 65, 1.1, 0.24, 0.14, 140, "triangle");
        note(effects, t + 0.86, 132, 0.35, 0.3, 0.004, 36);
      }
      if (name === "paper") {
        scrape(t, 0.28, 3100, 0.21);
        scrape(t + 0.12, 0.32, 1300, 0.24);
      }
      if (name === "deny") {
        for (let i of [0, 0.16])
          note(effects, t + i, 207, 0.17, 0.13, 0.01, 122, "triangle");
      }
      if (name === "key") scrape(t, 0.048, 1600, 0.14);
      if (name === "relay") {
        scrape(t, 0.09, 2500, 0.3);
        note(effects, t + 0.04, 640, 0.06, 0.12, 0.003, 255);
      }
    },
    tone(f, d) {
      note(effects, ctx.currentTime, f, d, 0.21);
    },
  };
}
