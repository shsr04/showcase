/**
 * Synthesized sounds (WebAudio, no assets): a stone clicking on kaya wood,
 * captured stones dropping into the lid, and a soft chime for game end.
 */

let ctx = null;
let master = null;
let noiseBuf = null;
let muted = false;

function ensure() {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.7;
  master.connect(ctx.destination);
  const len = Math.floor(ctx.sampleRate * 0.25);
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return ctx;
}

/** Resumes the audio context; call from a user gesture. */
export function unlockAudio() {
  if (muted) return;
  const c = ensure();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}

/** @param {boolean} m */
export function setMuted(m) { muted = m; }
/** @returns {boolean} */
export function isMuted() { return muted; }

function ready() {
  if (muted) return null;
  // Note: the context is only created by unlockAudio, inside a user gesture.
  const c = ctx;
  return c && c.state === 'running' ? c : null;
}

/**
 * One hard, short click: filtered noise transient plus a damped wooden body tone.
 * @param {number} t start time
 * @param {number} gain
 * @param {number} pitch body frequency in Hz
 */
function click(c, t, gain, pitch) {
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = pitch * 6;
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
  src.connect(bp).connect(g).connect(master);
  src.start(t, Math.random() * 0.1, 0.06);

  const osc = c.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(pitch * 1.3, t);
  osc.frequency.exponentialRampToValueAtTime(pitch, t + 0.03);
  const og = c.createGain();
  og.gain.setValueAtTime(gain * 0.55, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  osc.connect(og).connect(master);
  osc.start(t);
  osc.stop(t + 0.14);
}

/** Stone placed on the board. */
export function playStone() {
  const c = ready();
  if (!c) return;
  click(c, c.currentTime + 0.005, 0.9, 420 + Math.random() * 40);
}

/**
 * Captured stones rattling into the lid.
 * @param {number} count number of stones captured
 */
export function playCapture(count) {
  const c = ready();
  if (!c) return;
  const n = Math.min(6, Math.max(1, count));
  let t = c.currentTime + 0.16;
  for (let i = 0; i < n; i++) {
    click(c, t, 0.35 + Math.random() * 0.15, 900 + Math.random() * 300);
    t += 0.045 + Math.random() * 0.05;
  }
}

/** Quiet two-note chime for the end of the game or a pass. */
export function playChime(low = false) {
  const c = ready();
  if (!c) return;
  const base = low ? 392 : 523.25;
  [base, base * 1.5].forEach((f, i) => {
    const t = c.currentTime + i * 0.12;
    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + 1);
  });
}
