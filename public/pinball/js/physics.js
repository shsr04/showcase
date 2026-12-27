/** Pinball physics: rolling balls, moving flippers, kickers, sensors and wire rails. */
import { BALL_R, COLLIDERS, DOCK, FLIPPERS, PLUNGER, RAILS, SENSORS, SHOTS, SPINNERS, railAt } from "./table.js";

const STEP = 1 / 1200;
const GRAVITY = 980;
const RAIL_GRAVITY = 3800;
const MAX_SPEED = 2500;
const FLIP_SPEED = 19;
const FLIP_ACCEL = 1500;
const DROP_SPEED = 12;
const AIM_TIP = (64 * Math.PI) / 180;
const AIM_SPREAD = (63 * Math.PI) / 180;
const AIM_HELP = (3.6 * Math.PI) / 180;
const MIN_SHOT = 1550;

export class World {
  /**
   * @param {(event: string, data: object) => void} emit receives every table event.
   * @param {() => number} random source of chance, seeded in tests.
   */
  constructor(emit = () => {}, random = Math.random) {
    this.random = random;
    this.emit = emit;
    this.balls = [];
    this.colliders = COLLIDERS.map((c) => ({ ...c, active: true }));
    this.byId = new Map(this.colliders.filter((c) => c.id).map((c) => [c.id, c]));
    this.flippers = FLIPPERS.map((f) => ({ ...f, angle: f.rest, omega: 0, pressed: false }));
    this.spinners = SPINNERS.map((s) => ({ ...s, angle: 0, speed: 0 }));
    this.dead = false;
    this.pull = 0;
    this.clock = 0;
    this.timeScale = 1;
    this.gravityScale = 1;
    this.kick = 1;
    this.rest = 0;
    this.nextId = 1;
  }

  addBall(x = PLUNGER.x, y = PLUNGER.y) {
    const ball = {
      id: this.nextId++, x, y, z: 0, vx: 0, vy: 0, rail: null, held: false,
      inside: new Set(), still: 0, cooldown: 0,
    };
    this.balls.push(ball);
    return ball;
  }

  removeBall(ball) {
    this.balls = this.balls.filter((b) => b !== ball);
  }

  setFlipper(id, pressed) {
    const f = this.flippers.find((x) => x.id === id);
    const next = pressed && !this.dead;
    if (next && !f.pressed) this.emit("flip", { id });
    f.pressed = next;
  }

  /** Balls that sit on the plunger and wait for a launch. */
  ballInLane() {
    return this.balls.find((b) => !b.rail && !b.held && b.x > 446 && b.y > 860 && Math.abs(b.vy) < 60);
  }

  launch(power) {
    const ball = this.ballInLane();
    if (!ball) return false;
    ball.vy = -(540 + 1460 * Math.max(0, Math.min(1, power)));
    this.emit("launch", { ball, power });
    return true;
  }

  nudge(dx, dy) {
    for (const b of this.balls) {
      if (b.held || b.rail) continue;
      b.vx += dx;
      b.vy += dy;
    }
  }

  /** Throws every loose ball away from a point. */
  blast(x, y, speed) {
    for (const b of this.balls) {
      if (b.held || b.rail || b.x > 446) continue;
      const d = Math.hypot(b.x - x, b.y - y) || 1;
      const push = speed * Math.max(0.35, 1 - d / 700);
      b.vx += ((b.x - x) / d) * push;
      b.vy += ((b.y - y) / d) * push * 0.7;
    }
  }

  /** Throws a held ball out of the dock toward one flipper. */
  releaseDock(ball, dir) {
    ball.held = false;
    ball.cooldown = 0.8;
    ball.vx = 82 * dir;
    ball.vy = 360;
    this.emit("eject", { ball });
  }

  advance(seconds) {
    this.rest += Math.min(seconds, 0.05) * this.timeScale;
    while (this.rest >= STEP) {
      this.rest -= STEP;
      this.step(STEP);
    }
  }

  step(dt) {
    this.clock += dt;
    this.moveFlippers(dt);
    this.moveSpinners(dt);
    for (const ball of [...this.balls]) {
      ball.cooldown = Math.max(0, ball.cooldown - dt);
      if (ball.held) continue;
      if (ball.rail) this.rideRail(ball, dt);
      else this.rollBall(ball, dt);
    }
    this.collideBalls();
  }

  moveFlippers(dt) {
    for (const f of this.flippers) {
      const goal = f.pressed ? f.up : f.rest;
      const sign = Math.sign(goal - f.angle);
      if (!sign) {
        f.omega = 0;
        continue;
      }
      const top = f.pressed ? FLIP_SPEED : DROP_SPEED;
      f.omega = Math.max(-top, Math.min(top, f.omega + sign * FLIP_ACCEL * dt));
      const next = f.angle + f.omega * dt;
      if ((goal - next) * sign <= 0) {
        f.angle = goal;
        f.omega = 0;
      } else {
        f.angle = next;
      }
    }
  }

  moveSpinners(dt) {
    for (const s of this.spinners) {
      if (Math.abs(s.speed) < 1.5) {
        s.speed = 0;
        continue;
      }
      const before = Math.floor(s.angle / Math.PI);
      s.angle += s.speed * dt;
      s.speed *= 1 - 0.9 * dt;
      if (Math.floor(s.angle / Math.PI) !== before) this.emit("spin", { id: s.id });
    }
  }

  rollBall(ball, dt) {
    const oldY = ball.y;
    ball.vy += GRAVITY * this.gravityScale * dt;
    const drag = 1 - 0.07 * dt;
    ball.vx *= drag;
    ball.vy *= drag;
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > MAX_SPEED) {
      ball.vx *= MAX_SPEED / speed;
      ball.vy *= MAX_SPEED / speed;
    }
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    for (const c of this.colliders) if (c.active) this.collide(ball, c);
    for (const f of this.flippers) this.collideFlipper(ball, f);

    // Note: the plunger tip holds a waiting ball and gives way when pulled.
    if (ball.x > 446) {
      const floor = PLUNGER.y + this.pull * 34;
      if (ball.y > floor) {
        ball.y = floor;
        if (ball.vy > 0) ball.vy *= -0.2;
        if (Math.abs(ball.vy) < 25) ball.vy = 0;
      }
    } else if (ball.y > 990) {
      this.removeBall(ball);
      this.emit("drain", { ball });
      return;
    }

    this.sense(ball, oldY);
    this.unstick(ball, dt);
  }

  collide(ball, c) {
    let px;
    let py;
    if (c.shape === "circle") {
      px = c.x;
      py = c.y;
    } else if (c.shape === "seg") {
      const dx = c.x2 - c.x1;
      const dy = c.y2 - c.y1;
      const t = Math.max(0, Math.min(1, ((ball.x - c.x1) * dx + (ball.y - c.y1) * dy) / (dx * dx + dy * dy)));
      px = c.x1 + dx * t;
      py = c.y1 + dy * t;
    } else {
      let a = Math.atan2(ball.y - c.y, ball.x - c.x);
      if (a < 0) a += Math.PI * 2;
      if (a < c.from || a > c.to) {
        const toFrom = Math.min(Math.abs(a - c.from), Math.PI * 2 - Math.abs(a - c.from));
        const toTo = Math.min(Math.abs(a - c.to), Math.PI * 2 - Math.abs(a - c.to));
        a = toFrom < toTo ? c.from : c.to;
      }
      px = c.x + Math.cos(a) * c.R;
      py = c.y + Math.sin(a) * c.R;
    }
    let nx = ball.x - px;
    let ny = ball.y - py;
    const reach = c.r + BALL_R;
    const d2 = nx * nx + ny * ny;
    if (d2 >= reach * reach || d2 === 0) return;
    const d = Math.sqrt(d2);
    nx /= d;
    ny /= d;
    // Note: the gate lets balls out of the launch lane, never back in.
    if (c.oneWay && (nx > 0 || ny > 0 || ball.vy < -30)) return;
    ball.x = px + nx * reach;
    ball.y = py + ny * reach;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn >= 0) return;
    this.bounce(ball, c, nx, ny, -vn);
  }

  bounce(ball, c, nx, ny, impact) {
    const tx = -ny;
    const ty = nx;
    const vt = (ball.vx * tx + ball.vy * ty) * (impact > 40 ? 0.985 : 1);
    let out = impact > 40 ? impact * c.e : 0;
    if (!this.dead) {
      if (c.kind === "bumper") {
        out = Math.max(780, impact * 0.85) * this.kick;
        this.emit("bumper", { id: c.id, ball });
      } else if (c.kind === "sling" && impact > 60) {
        out = Math.max(450, impact * 0.6);
        this.emit("sling", { id: c.id, ball });
      } else if (c.kind === "target" && impact > 50) {
        this.emit("target", { id: c.id, ball });
      } else if (c.kind === "drop" && impact > 50) {
        c.active = false;
        this.emit("drop", { id: c.id, ball });
      }
    }
    if (impact > 160) this.emit("knock", { impact, kind: c.kind });
    ball.vx = tx * vt + nx * out;
    ball.vy = ty * vt + ny * out;
  }

  collideFlipper(ball, f) {
    const dx = Math.cos(f.angle);
    const dy = Math.sin(f.angle);
    const along = Math.max(0, Math.min(f.len, (ball.x - f.x) * dx + (ball.y - f.y) * dy));
    const px = f.x + dx * along;
    const py = f.y + dy * along;
    let nx = ball.x - px;
    let ny = ball.y - py;
    const d = Math.hypot(nx, ny);
    const reach = f.r0 + (f.r1 - f.r0) * (along / f.len) + BALL_R;
    if (d >= reach || d === 0) return;
    nx /= d;
    ny /= d;
    ball.x = px + nx * reach;
    ball.y = py + ny * reach;
    const sx = -f.omega * (py - f.y);
    const sy = f.omega * (px - f.x);
    const vn = (ball.vx - sx) * nx + (ball.vy - sy) * ny;
    if (vn >= 0) return;
    const out = -vn > 45 ? -vn * (Math.abs(f.omega) > 1 ? 0.45 : 0.3) : 0;
    ball.vx += (out - vn) * nx;
    ball.vy += (out - vn) * ny;
    this.aimShot(ball, f, along / f.len);
  }

  /** Lets the contact point choose the shot: the tip shoots across, the base shoots straight. */
  aimShot(ball, f, contact) {
    const speed = Math.hypot(ball.vx, ball.vy);
    if (!f.pressed || Math.abs(f.omega) < 8 || ball.vy > -300) return;
    let wanted = AIM_TIP + (1 - contact) * AIM_SPREAD;
    for (const [x, y] of SHOTS) {
      const time = Math.hypot(x - ball.x, y - ball.y) / Math.max(speed, MIN_SHOT);
      const drop = (GRAVITY * time * time) / 2;
      const exact = Math.atan2(ball.y - y + drop, (x - ball.x) * f.dir);
      if (Math.abs(exact - wanted) < AIM_HELP) {
        wanted += (exact - wanted) * 0.8;
        break;
      }
    }
    const now = Math.atan2(-ball.vy, ball.vx * f.dir);
    const angle = now + (wanted - now) * 0.95;
    const v = Math.max(speed, MIN_SHOT);
    ball.vx = Math.cos(angle) * v * f.dir;
    ball.vy = -Math.sin(angle) * v;
  }

  sense(ball, oldY) {
    for (const s of SENSORS) {
      const inside = Math.hypot(ball.x - s.x, ball.y - s.y) < s.r;
      if (inside && !ball.inside.has(s.id)) {
        ball.inside.add(s.id);
        this.emit("sensor", { id: s.id, ball, up: ball.vy < 0 });
      } else if (!inside) {
        ball.inside.delete(s.id);
      }
    }
    for (const s of this.spinners) {
      if (Math.abs(ball.x - s.x) < s.w / 2 && (oldY - s.y) * (ball.y - s.y) < 0) {
        s.speed = Math.max(-45, Math.min(45, -ball.vy / 28));
      }
    }
    if (this.dead) return;
    if (ball.cooldown === 0 && Math.hypot(ball.x - DOCK.x, ball.y - DOCK.y) < 17) {
      if (Math.hypot(ball.vx, ball.vy) < 1300) {
        Object.assign(ball, { held: true, x: DOCK.x, y: DOCK.y, vx: 0, vy: 0 });
        this.emit("dock", { ball });
        return;
      }
    }
    for (const path of RAILS) {
      const m = path.mouth;
      if (Math.abs(ball.x - m.x) < m.w && oldY >= m.y && ball.y < m.y && ball.vy < 0) {
        ball.rail = { path, s: 0, v: Math.hypot(ball.vx, ball.vy) * 0.97, made: false };
        ball.vx = 0;
        this.emit("rampEnter", { id: path.id, ball });
      }
    }
  }

  rideRail(ball, dt) {
    const ride = ball.rail;
    const at = railAt(ride.path, Math.max(0, ride.s));
    ride.v += (GRAVITY * at.ty - RAIL_GRAVITY * at.tz) * dt;
    ride.v *= 1 - 0.35 * dt;
    if (ride.made) ride.v = Math.max(120, Math.min(780, ride.v));
    ride.s += ride.v * dt;
    if (!ride.made && ride.s > ride.path.total * 0.36) {
      ride.made = true;
      this.emit("ramp", { id: ride.path.id, ball });
    }
    const now = railAt(ride.path, Math.max(0, Math.min(ride.path.total, ride.s)));
    ball.x = now.x;
    ball.y = now.y;
    ball.z = now.z;
    if (ride.s <= 0 || ride.s >= ride.path.total) {
      const v = ride.s <= 0 ? ride.v : Math.min(ride.v, 330);
      ball.vx = now.tx * v;
      ball.vy = now.ty * v;
      if (ride.s <= 0) ball.y += 1;
      ball.z = 0;
      ball.rail = null;
      this.emit("railEnd", { ball });
    }
  }

  collideBalls() {
    for (let i = 0; i < this.balls.length; i++) {
      for (let k = i + 1; k < this.balls.length; k++) {
        const [a, b] = [this.balls[i], this.balls[k]];
        if (a.held || b.held || a.rail || b.rail) continue;
        let nx = b.x - a.x;
        let ny = b.y - a.y;
        const d = Math.hypot(nx, ny);
        if (d >= BALL_R * 2 || d === 0) continue;
        nx /= d;
        ny /= d;
        const push = (BALL_R * 2 - d) / 2;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel >= 0) continue;
        const j = rel * 0.95;
        a.vx += j * nx;
        a.vy += j * ny;
        b.vx -= j * nx;
        b.vy -= j * ny;
        if (rel < -120) this.emit("click", { impact: -rel });
      }
    }
  }

  /** Shoves a ball that came to rest anywhere but on a raised flipper or the plunger. */
  unstick(ball, dt) {
    const resting = Math.hypot(ball.vx, ball.vy) < 14 && ball.x < 446 && !this.flippers.some((f) => f.pressed);
    ball.still = resting ? ball.still + dt : 0;
    if (ball.still > 1.6) {
      ball.still = 0;
      ball.vx += (this.random() - 0.5) * 300;
      ball.vy -= 180;
    }
  }
}
