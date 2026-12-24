// Note: Canvas 2D renderer for sigils; static layers are cached in offscreen canvases, moving layers are drawn per frame.
import { HOP_SECONDS, MEL_BANDS } from './analyze.js';
import { prng } from './dsp.js';
import { RADII, grooveAt } from './sigil.js';

const TAU = 2 * Math.PI;
const BACKGROUND = '#06070c';
const LAYER_ORDER = ['seed', 'kaleido', 'cycle', 'corona', 'groove', 'rhythm', 'code'];
const REVEAL_SECONDS = 3.2;

const smooth = (v) => {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
};
const hsl = (h, s, l, a = 1) => `hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}% / ${a.toFixed(3)})`;
const mixHue = (a, b, t) => a + ((((b - a) % 360) + 540) % 360 - 180) * t;

/** Draws one sigil, animated or still, onto a square canvas. */
export class SigilRenderer {
  /**
   * @param {HTMLCanvasElement} canvas Target canvas; its width is used as the square size.
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sigil = null;
    this.profile = null;
    this.cache = null;
    this.highlight = null;
    this.playTime = null;
    this.revealStart = -Infinity;
    this.dust = [];
  }

  /**
   * Resize the backing store.
   * @param {number} pixels Edge length in device pixels.
   */
  resize(pixels) {
    if (this.canvas.width === pixels && this.canvas.height === pixels) return;
    this.canvas.width = pixels;
    this.canvas.height = pixels;
    this.cache = null;
  }

  /**
   * Show a sigil.
   * @param {object|null} sigil Sigil from buildSigil, or null for the empty stage.
   * @param {object|null} profile Its profile, used for the live spectrum during playback.
   * @param {boolean} animate Whether the layers assemble over a few seconds.
   */
  setSigil(sigil, profile, animate) {
    this.sigil = sigil;
    this.profile = profile;
    this.cache = null;
    this.playTime = null;
    this.revealStart = animate ? null : -Infinity;
    this.dust = [];
    if (!sigil) return;
    const rand = prng(sigil.code.levels.reduce((h, v) => (h * 5 + v) >>> 0, 7));
    for (let i = 0; i < sigil.motion.dust; i++) {
      this.dust.push({ angle: rand() * TAU, offset: rand(), speed: 0.01 + rand() * 0.03, swirl: (rand() - 0.5) * 0.12, size: 0.4 + rand() * 1.1, phase: rand() * TAU });
    }
  }

  /**
   * Draw one frame.
   * @param {number} time Animation clock in seconds.
   */
  draw(time) {
    const { ctx } = this;
    const size = this.canvas.width;
    const R = (size / 2) * 0.97;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, size, size);
    const s = this.sigil;
    const glow = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    glow.addColorStop(0, s ? hsl(s.palette.hue, 60, 14, 0.9) : 'rgba(30, 36, 60, 0.6)');
    glow.addColorStop(1, 'rgba(6, 7, 12, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);
    ctx.setTransform(R, 0, 0, R, size / 2, size / 2);
    this.guides(ctx, R, s ? 0.07 : 0.11);
    if (!s) return;

    if (this.revealStart === null) this.revealStart = time;
    const reveal = Math.min(1, (time - this.revealStart) / REVEAL_SECONDS);
    const alpha = (id) => {
      const shown = smooth((reveal * 1.6 - LAYER_ORDER.indexOf(id) * 0.1) / 0.5);
      return shown * (this.highlight && this.highlight !== id ? 0.12 : 1);
    };
    if (!this.cache) this.cache = this.buildCache(size, R);
    const playing = this.playTime !== null;
    const progress = playing ? Math.max(0, Math.min(1, (this.playTime - s.groove.t0) / s.groove.length)) : 0;
    const image = (canvas, a, turn = 0) => {
      if (a <= 0) return;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = 'lighter';
      ctx.rotate(turn);
      ctx.drawImage(canvas, -size / 2 / R, -size / 2 / R, size / R, size / R);
      ctx.restore();
    };

    image(this.cache.kaleido, alpha('kaleido'), time * s.motion.kaleidoSpin * TAU);
    this.seed(ctx, R, time, alpha('seed'));
    this.cycle(ctx, R, time, alpha('cycle'));
    this.corona(ctx, R, time, alpha('corona'), playing);
    this.floatingDust(ctx, R, time, alpha('corona'));

    // Note: The groove is clipped to the revealed or played part; the rest stays as a faint trace during playback.
    const grooveAlpha = alpha('groove');
    const shown = playing ? progress : smooth(reveal * 1.25 - 0.2);
    if (playing) image(this.cache.groove, grooveAlpha * 0.28);
    if (shown >= 1) image(this.cache.groove, grooveAlpha);
    else if (shown > 0) {
      ctx.save();
      this.grooveClip(ctx, shown);
      image(this.cache.groove, grooveAlpha);
      ctx.restore();
    }
    if (playing) this.playhead(ctx, R, progress, grooveAlpha);
    image(this.cache.rhythm, alpha('rhythm'));
    image(this.cache.code, alpha('code'));
  }

  /**
   * Draw the listening stage: the live waveform bent into a ring.
   * @param {Float32Array} wave Time-domain samples from an AnalyserNode.
   * @param {number} time Animation clock in seconds.
   */
  drawListening(wave, time) {
    const { ctx } = this;
    const size = this.canvas.width;
    const R = (size / 2) * 0.97;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, size, size);
    ctx.setTransform(R, 0, 0, R, size / 2, size / 2);
    this.guides(ctx, R, 0.09);
    ctx.globalCompositeOperation = 'lighter';
    let level = 0;
    for (let i = 0; i < wave.length; i++) level += wave[i] * wave[i];
    level = Math.sqrt(level / wave.length);
    for (let ring = 0; ring < 3; ring++) {
      ctx.beginPath();
      for (let i = 0; i <= wave.length; i++) {
        const a = (i / wave.length) * TAU + time * 0.3 + ring * 0.9;
        const r = 0.42 + ring * 0.14 + wave[i % wave.length] * (0.5 - ring * 0.12);
        if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.strokeStyle = hsl(350 + ring * 25, 85, 62, 0.75 - ring * 0.2);
      ctx.lineWidth = (1.6 - ring * 0.4) / R * (size / 700);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 0.03 + Math.min(0.2, level * 1.2), 0, TAU);
    ctx.fillStyle = hsl(350, 90, 62, 0.85);
    ctx.fill();
  }

  guides(ctx, R, a) {
    ctx.lineWidth = 1 / R;
    ctx.strokeStyle = `rgba(190, 205, 255, ${a})`;
    for (const r of [RADII.kaleido[1], RADII.corona[0], RADII.groove[0], RADII.groove[1], RADII.code[0], RADII.code[1]]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
    }
  }

  seed(ctx, R, time, a) {
    if (a <= 0) return;
    const s = this.sigil;
    const { order, step } = s.seed;
    const r = RADII.seed * (1 + s.motion.pulse * Math.sin(time * s.motion.pulseHz * TAU));
    const turn = -Math.PI / 2 - time * s.motion.kaleidoSpin * TAU;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    for (let i = 0; i < order; i++) {
      const p = turn + (i * TAU) / order;
      const q = turn + ((i + step) * TAU) / order;
      ctx.moveTo(Math.cos(p) * r, Math.sin(p) * r);
      ctx.lineTo(Math.cos(q) * r, Math.sin(q) * r);
    }
    ctx.strokeStyle = hsl(s.palette.hue, s.palette.sat, 78, 0.95);
    ctx.lineWidth = 1.4 / R * (this.canvas.width / 700);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.25, 0, TAU);
    ctx.strokeStyle = hsl(s.palette.hue, s.palette.sat, 70, 0.4);
    ctx.stroke();
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.2);
    core.addColorStop(0, hsl(s.palette.hue, s.palette.sat, 85, 0.9));
    core.addColorStop(1, hsl(s.palette.hue, s.palette.sat, 50, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  cycle(ctx, R, time, a) {
    if (a <= 0) return;
    const s = this.sigil;
    const { wave } = s.cycle;
    const m = s.motion;
    const turn = -Math.PI / 2 + time * m.cycleSpin * TAU;
    const breathe = 1 + 0.35 * m.shimmer * Math.sin(time * 2.3) * Math.sin(time * 0.7 + 1);
    const scale = this.canvas.width / 700 / R;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let echo = 0; echo < 4; echo++) {
      const depth = 1 - echo * 0.24;
      ctx.beginPath();
      for (let i = 0; i <= wave.length; i++) {
        const k = i % wave.length;
        const th = (k / wave.length) * TAU;
        const tremble = m.wobble * 0.006 * (Math.sin(th * 41 + time * 11 + echo) + Math.sin(th * 67 - time * 17));
        const r = RADII.cycle + RADII.cycleAmp * depth * breathe * wave[k] + tremble;
        const x = Math.cos(th + turn) * r;
        const y = Math.sin(th + turn) * r;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
      ctx.globalAlpha = a * (0.95 - echo * 0.2);
      ctx.strokeStyle = hsl(mixHue(s.palette.hue, s.palette.hue2, echo / 3), s.palette.sat, 72 - echo * 6);
      ctx.lineWidth = (1.7 - echo * 0.3) * scale;
      ctx.stroke();
    }
    ctx.restore();
  }

  corona(ctx, R, time, a, playing) {
    if (a <= 0) return;
    const s = this.sigil;
    const [r0, r1] = RADII.corona;
    const scale = this.canvas.width / 700 / R;
    let live = null;
    if (playing && this.profile) {
      const frame = Math.max(0, Math.min(this.profile.frames.n - 1, Math.round(this.playTime / HOP_SECONDS)));
      live = this.profile.frames.mel.subarray(frame * MEL_BANDS, (frame + 1) * MEL_BANDS);
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const half = (Math.PI / MEL_BANDS) * 0.36;
    for (let b = 0; b < MEL_BANDS; b++) {
      let level = s.corona.levels[b] * (1 + 0.16 * s.corona.flicker[b] * Math.sin(time * s.motion.coronaHz * TAU + b * 0.9));
      if (live) level = 0.3 * level + 0.7 * Math.max(0, Math.min(1.1, (4.343 * live[b] - s.corona.ref + 50) / 50));
      const r = r0 + (r1 - r0) * Math.max(0.02, Math.min(1.1, level));
      ctx.fillStyle = hsl(mixHue(s.palette.hue, s.palette.hue2, b / (MEL_BANDS - 1)), s.palette.sat, 48 + 22 * level, a * (0.5 + 0.4 * level));
      for (const side of [1, -1]) {
        const mid = Math.PI / 2 - side * ((b + 0.5) / MEL_BANDS) * Math.PI;
        ctx.beginPath();
        ctx.arc(0, 0, r0, mid - half, mid + half);
        ctx.arc(0, 0, r, mid + half, mid - half, true);
        ctx.closePath();
        ctx.fill();
      }
    }
    // Note: Timbre polygon, MFCC 1-12 clockwise from the top.
    ctx.beginPath();
    const dots = [];
    for (let k = 0; k < 12; k++) {
      const th = -Math.PI / 2 + (k * TAU) / 12;
      const r = r0 + (r1 - r0) * s.corona.timbre[k];
      dots.push([Math.cos(th) * r, Math.sin(th) * r]);
      if (k) ctx.lineTo(dots[k][0], dots[k][1]);
      else ctx.moveTo(dots[k][0], dots[k][1]);
    }
    ctx.closePath();
    ctx.globalAlpha = a * 0.85;
    ctx.strokeStyle = 'rgba(245, 248, 255, 0.9)';
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    for (const [x, y] of dots) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2 * scale, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  floatingDust(ctx, R, time, a) {
    if (a <= 0) return;
    const s = this.sigil;
    const scale = this.canvas.width / 700 / R;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const d of this.dust) {
      const travel = (d.offset + time * d.speed) % 1;
      const r = RADII.kaleido[1] + travel * (RADII.groove[0] - RADII.kaleido[1]);
      const th = d.angle + time * d.swirl;
      ctx.globalAlpha = a * Math.sin(travel * Math.PI) * (0.35 + 0.3 * Math.sin(time * 3 + d.phase));
      ctx.fillStyle = hsl(s.palette.hue2, 40, 80);
      ctx.beginPath();
      ctx.arc(Math.cos(th) * r, Math.sin(th) * r, d.size * scale, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  grooveClip(ctx, progress) {
    const g = this.sigil.groove;
    const steps = Math.max(8, Math.ceil(progress * g.revolutions * 180));
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const at = grooveAt(g, (progress * i) / steps);
      const r = at.centre + at.lane / 2 + 0.004;
      if (i) ctx.lineTo(Math.cos(at.angle) * r, Math.sin(at.angle) * r);
      else ctx.moveTo(Math.cos(at.angle) * r, Math.sin(at.angle) * r);
    }
    for (let i = steps; i >= 0; i--) {
      const at = grooveAt(g, (progress * i) / steps);
      const r = at.centre - at.lane / 2 - 0.004;
      ctx.lineTo(Math.cos(at.angle) * r, Math.sin(at.angle) * r);
    }
    ctx.closePath();
    ctx.clip();
  }

  playhead(ctx, R, progress, a) {
    const s = this.sigil;
    const at = grooveAt(s.groove, progress);
    const scale = this.canvas.width / 700 / R;
    const cos = Math.cos(at.angle);
    const sin = Math.sin(at.angle);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.moveTo(cos * (at.centre - at.lane / 2), sin * (at.centre - at.lane / 2));
    ctx.lineTo(cos * (at.centre + at.lane / 2), sin * (at.centre + at.lane / 2));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.beginPath();
    ctx.moveTo(cos * RADII.seed * 1.4, sin * RADII.seed * 1.4);
    ctx.lineTo(cos * RADII.code[1], sin * RADII.code[1]);
    ctx.stroke();
    ctx.restore();
  }

  buildCache(size, R) {
    const s = this.sigil;
    const scale = size / 700 / R;
    const layer = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(R, 0, 0, R, size / 2, size / 2);
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      return { canvas, ctx };
    };
    const { hue, hue2, sat } = s.palette;

    // Note: Kaleidoscope, the wedge is drawn mirrored so that neighbouring copies meet seamlessly.
    const kaleido = layer();
    const { order, points } = s.kaleido;
    const [k0, k1] = RADII.kaleido;
    const wedge = Math.PI / order;
    const buckets = 5;
    for (let bucket = 0; bucket < buckets; bucket++) {
      const lines = new Path2D();
      const dots = new Path2D();
      for (let copy = 0; copy < order * 2; copy++) {
        const base = -Math.PI / 2 + Math.floor((copy + 1) / 2) * 2 * wedge;
        const sign = copy % 2 ? -1 : 1;
        let px = 0;
        let py = 0;
        for (const p of points) {
          const th = base + sign * p.u * wedge;
          const r = k0 + (k1 - k0) * p.v;
          const x = Math.cos(th) * r;
          const y = Math.sin(th) * r;
          if (Math.min(buckets - 1, Math.floor(p.c * buckets)) === bucket) {
            if (p.join) {
              lines.moveTo(px, py);
              lines.lineTo(x, y);
            }
            const d = (0.5 + 1.3 * p.w) * scale;
            dots.rect(x - d / 2, y - d / 2, d, d);
          }
          px = x;
          py = y;
        }
      }
      const tint = mixHue(hue, hue2, bucket / (buckets - 1));
      kaleido.ctx.strokeStyle = hsl(tint, sat, 62, 0.3);
      kaleido.ctx.lineWidth = 0.8 * scale;
      kaleido.ctx.stroke(lines);
      kaleido.ctx.fillStyle = hsl(tint, sat, 74, 0.55);
      kaleido.ctx.fill(dots);
    }

    // Note: Groove, one stroke per 10 ms frame so that width and colour can vary along the trace.
    const groove = layer();
    const g = s.groove;
    let prev = null;
    for (const p of g.trace) {
      const x = Math.cos(p.angle) * p.radius;
      const y = Math.sin(p.angle) * p.radius;
      groove.ctx.strokeStyle = hsl(mixHue(hue, hue2, p.tone), sat, 58 + 20 * p.width, 0.9);
      groove.ctx.lineWidth = (0.7 + 3.4 * p.width) * scale;
      groove.ctx.beginPath();
      if (p.join && prev) groove.ctx.moveTo(prev[0], prev[1]);
      else groove.ctx.moveTo(x, y);
      groove.ctx.lineTo(x, y);
      groove.ctx.stroke();
      prev = [x, y];
    }
    groove.ctx.fillStyle = hsl(hue2, 25, 82, 0.6);
    for (const d of g.dust) {
      groove.ctx.beginPath();
      groove.ctx.arc(Math.cos(d.angle) * d.radius, Math.sin(d.angle) * d.radius, d.size * scale, 0, TAU);
      groove.ctx.fill();
    }
    // Note: Median-pitch reference line through the middle of the lane.
    groove.ctx.strokeStyle = 'rgba(200, 215, 255, 0.16)';
    groove.ctx.lineWidth = 0.6 * scale;
    groove.ctx.setLineDash([0.004, 0.012]);
    groove.ctx.beginPath();
    for (let i = 0; i <= 360 * g.revolutions; i++) {
      const at = grooveAt(g, i / (360 * g.revolutions));
      if (i) groove.ctx.lineTo(Math.cos(at.angle) * at.centre, Math.sin(at.angle) * at.centre);
      else groove.ctx.moveTo(Math.cos(at.angle) * at.centre, Math.sin(at.angle) * at.centre);
    }
    groove.ctx.stroke();

    const rhythm = layer();
    const [t0, t1] = RADII.rhythm;
    const angleOf = (progress) => -Math.PI / 2 + TAU * g.revolutions * progress;
    rhythm.ctx.strokeStyle = hsl(hue2, sat, 76, 0.95);
    rhythm.ctx.lineWidth = 2.6 * scale;
    for (const tick of s.rhythm.ticks) {
      const th = angleOf(tick.progress);
      const r = t0 + (t1 - t0) * (0.45 + 0.55 * tick.strength);
      rhythm.ctx.beginPath();
      rhythm.ctx.moveTo(Math.cos(th) * t0, Math.sin(th) * t0);
      rhythm.ctx.lineTo(Math.cos(th) * r, Math.sin(th) * r);
      rhythm.ctx.stroke();
    }
    rhythm.ctx.strokeStyle = 'rgba(200, 215, 255, 0.45)';
    rhythm.ctx.lineWidth = 1 * scale;
    rhythm.ctx.lineCap = 'butt';
    for (const pause of s.rhythm.pauses) {
      rhythm.ctx.beginPath();
      rhythm.ctx.arc(0, 0, (t0 + t1) / 2, angleOf(pause.from), angleOf(pause.to));
      rhythm.ctx.stroke();
    }

    // Note: Code ring, 64 cells clockwise from the top; fill height is the quantised feature value.
    const code = layer();
    const [c0, c1] = RADII.code;
    const cell = TAU / 64;
    s.code.groups.forEach((group, gi) => {
      const tint = mixHue(hue, hue2, gi / (s.code.groups.length - 1));
      for (let i = group.from; i < group.to; i++) {
        const from = -Math.PI / 2 + i * cell + cell * 0.12;
        const to = -Math.PI / 2 + (i + 1) * cell - cell * 0.12;
        const r = c0 + ((c1 - c0) * (s.code.levels[i] + 1)) / 4;
        code.ctx.fillStyle = hsl(tint, sat, 40 + 12 * s.code.levels[i], 0.9);
        code.ctx.beginPath();
        code.ctx.arc(0, 0, c0, from, to);
        code.ctx.arc(0, 0, r, to, from, true);
        code.ctx.closePath();
        code.ctx.fill();
      }
      const edge = -Math.PI / 2 + group.from * cell;
      code.ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      code.ctx.lineWidth = 1.2 * scale;
      code.ctx.beginPath();
      code.ctx.moveTo(Math.cos(edge) * (c0 - 0.012), Math.sin(edge) * (c0 - 0.012));
      code.ctx.lineTo(Math.cos(edge) * (c1 + 0.008), Math.sin(edge) * (c1 + 0.008));
      code.ctx.stroke();
    });

    return { kaleido: kaleido.canvas, groove: groove.canvas, rhythm: rhythm.canvas, code: code.canvas };
  }
}

/**
 * Render a finished, motionless sigil.
 * @param {object} sigil Sigil from buildSigil.
 * @param {object} profile Its profile.
 * @param {number} pixels Edge length in pixels.
 * @returns {HTMLCanvasElement}
 */
export function renderStill(sigil, profile, pixels) {
  const canvas = document.createElement('canvas');
  canvas.width = pixels;
  canvas.height = pixels;
  const renderer = new SigilRenderer(canvas);
  renderer.setSigil(sigil, profile, false);
  renderer.draw(0);
  return canvas;
}
