// Note: Resolution scale controller aiming at a target frame time: it steps down by the measured overshoot, creeps back
// Note: up while there is headroom, and waits twice as long before each retry that had to be undone.
export class AdaptiveResolution {
  constructor({ target = 1000 / 60, min = 0.4, scale = 1, fixed = false } = {}) {
    this.target = target;
    this.min = min;
    this.scale = Math.max(0.2, Math.min(1, scale));
    this.fixed = fixed;
    this.ema = target;
    this.slow = target;
    this.hold = 1;
    this.upHold = 2.5;
    this.lastUp = false;
  }

  // Note: Feed one frame interval in milliseconds; true when the scale changed.
  update(ms) {
    // Note: A hidden tab or a hitch is not a measure of the GPU.
    if (this.fixed || !(ms > 0) || ms > 250) return false;
    this.ema += (ms - this.ema) * 0.1;
    this.slow += (ms - this.slow) * 0.02;
    this.hold -= ms / 1000;
    if (this.hold > 0) return false;
    // Note: Either a clear overshoot now, or a small one held for a few seconds (frames just missing vsync).
    const over = Math.max(this.ema > this.target * 1.15 ? this.ema : 0, this.slow > this.target * 1.05 ? this.slow : 0);
    if (over > 0 && this.scale > this.min) {
      // Note: Pixel count goes with the square of the scale, so one step takes the overshoot out.
      this.scale = Math.max(this.min, this.scale * Math.sqrt(this.target / over));
      this.slow = this.target;
      this.hold = 1.5;
      // Note: Only a step up that had to be undone lengthens the wait before the next try.
      if (this.lastUp) this.upHold = Math.min(20, this.upHold * 2);
      this.lastUp = false;
      return true;
    }
    if (this.ema < this.target * 1.05 && this.slow < this.target * 1.03 && this.scale < 1) {
      this.scale = Math.min(1, this.scale * 1.06);
      this.hold = this.upHold;
      this.lastUp = true;
      if (this.scale >= 1) this.upHold = 2.5;
      return true;
    }
    return false;
  }
}
