/** A simple player for demo mode and soak tests. */
export class Bot {
  /** `slip` is the share of balls that the player misses. */
  constructor(world, random = Math.random, slip = 0.15) {
    this.slip = slip;
    this.world = world;
    this.random = random;
    this.wait = 1;
    this.hold = { L: 0, R: 0 };
    this.aim = { L: 0.6, R: 0.6 };
  }

  update(dt) {
    if (this.world.ballInLane()) {
      this.wait -= dt;
      if (this.wait <= 0) {
        this.world.launch(0.3 + this.random() * 0.7);
        this.wait = 1;
      }
    }
    for (const f of this.world.flippers) {
      this.hold[f.id] = Math.max(0, this.hold[f.id] - dt);
      if (this.hold[f.id] > 0) continue;
      const near = this.world.balls.some((b) => {
        if (b.rail || b.held) return false;
        const x = b.x + b.vx * 0.035;
        const y = b.y + b.vy * 0.035;
        const along = (x - f.x) * Math.cos(f.angle) + (y - f.y) * Math.sin(f.angle);
        const above = Math.abs(-(x - f.x) * Math.sin(f.angle) + (y - f.y) * Math.cos(f.angle));
        return along > f.len * this.aim[f.id] && along < f.len + 12 && above < 27 && b.vy > -50;
      });
      if (near && this.random() < this.slip) {
        this.hold[f.id] = 0.4;
        continue;
      }
      if (near) {
        this.hold[f.id] = 0.16;
        this.aim[f.id] = 0.3 + this.random() * 0.6;
      }
      this.world.setFlipper(f.id, near);
    }
  }
}
