/** Rules of Warp Riot: chains, hyperdrive, novas, the black hole, missions and multiball. */
import { DOCK } from "./table.js";

export const BALLS = 3;
export const CHAIN_SECONDS = 3.2;
export const HYPER_SECONDS = 15;
export const MISSION_SECONDS = 60;
const SAVE_SECONDS = 15;
const COMBO_SECONDS = 5;
const CHAOS = 5;
const CHAIN_CAP = 1000;
/** Balls that jackpots may add to one multiball. */
const ADDED_BALLS = 2;
const NOVA_HITS = 10;
const NOVA_TOP = 5;

/** Chain length → score multiplier and name. */
export const TIERS = [
  { from: 0, times: 1, name: "" }, { from: 8, times: 2, name: "Hot" }, { from: 20, times: 3, name: "Wild" },
  { from: 40, times: 5, name: "Insane" }, { from: 70, times: 8, name: "Berserk" }, { from: 120, times: 12, name: "Riot" },
];

/** Every mission counts a kind of shot. `shots` names the lamps that lead there. */
export const MISSIONS = [
  { id: "meteors", name: "Meteor storm", need: 10, on: "bumper", shots: [], text: "Hit the novas" },
  { id: "warp", name: "Warp run", need: 3, on: "alternate", shots: [], text: "Shoot the flashing warp ramp" },
  { id: "swarm", name: "Alien swarm", need: 6, on: "target", shots: ["targetL", "targetR"], text: "Blast the targets" },
  { id: "flare", name: "Solar flare", need: 25, on: "spin", shots: ["orbitL", "orbitR"], text: "Spin the spinners" },
  { id: "sling", name: "Gravity sling", need: 2, on: "orbit", shots: ["orbitL", "orbitR"], text: "Shoot the orbits" },
];

/** What the black hole may throw back, with odds. */
export const PRIZES = [
  { id: "million", name: "1,000,000", odds: 3 },
  { id: "lowgrav", name: "Low gravity", odds: 3 },
  { id: "fire", name: "Fireball x3", odds: 3 },
  { id: "slow", name: "Time warp x4", odds: 2 },
  { id: "balls", name: "2 more balls", odds: 3 },
  { id: "shield", name: "Shield", odds: 2 },
  { id: "nova", name: "Nova boost", odds: 2 },
  { id: "hyper", name: "Hyperdrive", odds: 2 },
  { id: "extra", name: "Extra ball", odds: 1 },
];

const show = (n) => n.toLocaleString("en-US");

export class Game {
  /**
   * @param {import("./physics.js").World} world
   * @param {(cue: string, data?: object) => void} cue notifies sound, light and panel.
   */
  constructor(world, cue = () => {}) {
    this.world = world;
    this.cue = cue;
    this.state = "idle";
    this.reset();
  }

  reset() {
    Object.assign(this, {
      score: 0, ball: 0, extraBalls: 0, extraGiven: 0, done: new Set(), mission: null, nextMission: 0,
      chaos: 0, novaLevel: 1, novaHits: 0, message: "", messageLeft: 0, best: 0, kicks: 0, pending: 0, timers: [],
    });
    this.resetBall();
  }

  resetBall() {
    Object.assign(this, {
      lanes: [false, false, false], bonusTimes: 1, bonus: 0, kickback: true, targets: new Set(),
      chain: 0, chainLeft: 0, tier: 0, combo: 0, comboLeft: 0, heat: 0, hyper: 0,
      effects: { lowgrav: 0, fire: 0, slow: 0 }, roulette: null,
      multiball: false, wizard: false, jackpotStep: 0, added: 0, superLit: false,
      save: 0, saveArmed: true, tilted: false, tiltHeat: 0,
    });
    this.world.dead = false;
    this.tuneWorld();
    // Note: the black hole starts open, so every ball gets wild early.
    for (let i = 0; i < 3; i++) this.world.byId.get(`drop${i}`).active = false;
    this.chaos = Math.max(this.chaos, 2);
  }

  start() {
    this.world.balls = [];
    this.reset();
    this.state = "playing";
    this.cue("start");
    this.nextBall();
  }

  nextBall() {
    this.ball++;
    this.resetBall();
    this.world.addBall();
    this.say(`Ball ${this.ball}. Pull the plunger`, 5);
    this.cue("newball");
  }

  after(seconds, run) {
    this.timers.push({ left: seconds, run });
  }

  say(text, seconds = 3) {
    this.message = text;
    this.messageLeft = seconds;
  }

  /** Shouts across the table. */
  shout(text, size = 2, detail = "") {
    this.cue("shout", { text, size, detail });
  }

  /** Everything that multiplies a score right now. */
  get times() {
    return TIERS[this.tier].times * (this.hyper > 0 ? 5 : 1) * (this.effects.fire > 0 ? 3 : 1) * (this.effects.slow > 0 ? 4 : 1);
  }

  add(points) {
    if (this.tilted || this.state !== "playing") return 0;
    this.score += points;
    return points;
  }

  /** Scores a hit: grows the chain and heats the hyperdrive. Returns the points paid. */
  hit(points, links = 1) {
    if (this.tilted || this.state !== "playing") return 0;
    this.chain += links;
    this.best = Math.max(this.best, this.chain);
    this.chainLeft = CHAIN_SECONDS;
    while (TIERS[this.tier + 1] && this.chain >= TIERS[this.tier + 1].from) {
      this.tier++;
      const { name, times } = TIERS[this.tier];
      this.shout(`${name}!`, Math.min(4, 1 + this.tier), `Everything x${times}`);
      this.cue("tier", { tier: this.tier });
    }
    if (this.hyper <= 0) {
      this.heat += 0.011 * links;
      if (this.heat >= 1) this.startHyper();
    }
    return this.add(points * this.times);
  }

  startHyper() {
    this.heat = 0;
    this.hyper = HYPER_SECONDS;
    this.shout("Hyperdrive", 4, "Everything x5");
    this.cue("hyper");
  }

  breakChain() {
    if (this.chain >= TIERS[1].from) {
      const pay = this.add(Math.min(this.chain, CHAIN_CAP) ** 2 * 100);
      this.shout(`${this.chain} hit chain`, 2, `+${show(pay)}`);
      this.cue("chainEnd", { count: this.chain });
    }
    this.chain = 0;
    this.chainLeft = 0;
    this.tier = 0;
  }

  update(dt) {
    const due = [];
    this.timers = this.timers.filter((t) => {
      t.left -= dt;
      if (t.left <= 0) due.push(t);
      return t.left > 0;
    });
    for (const t of due) t.run();
    if (this.state !== "playing") return;
    this.messageLeft = Math.max(0, this.messageLeft - dt);
    this.tiltHeat = Math.max(0, this.tiltHeat - dt * 0.45);
    this.save = Math.max(0, this.save - dt);
    this.updateRoulette(dt);

    // Note: clocks stop while the ball rides a ramp, sits in the hole or waits for launch.
    const { balls } = this.world;
    if (balls.length === 0 || balls.some((b) => b.held || b.rail) || (balls.length === 1 && this.world.ballInLane())) return;
    this.comboLeft = Math.max(0, this.comboLeft - dt);
    if (!this.comboLeft) this.combo = 0;
    if (this.chain > 0) {
      this.chainLeft -= dt;
      if (this.chainLeft <= 0) this.breakChain();
    }
    if (this.hyper > 0) {
      this.hyper = Math.max(0, this.hyper - dt);
      if (!this.hyper) this.cue("hyperEnd");
    } else this.heat = Math.max(0, this.heat - dt * 0.004);
    for (const id in this.effects) this.effects[id] = Math.max(0, this.effects[id] - dt);
    this.tuneWorld();
    if (this.mission) {
      this.mission.left -= dt;
      if (this.mission.left <= 0) {
        this.say(`${this.mission.name}: out of time`);
        this.mission = null;
        this.raiseDrops();
        this.cue("fail");
      }
    }
  }

  tuneWorld() {
    const { lowgrav, slow } = this.effects;
    this.world.gravityScale = lowgrav > 0 ? 0.45 : 1;
    this.world.timeScale = (slow > 0 ? 0.62 : 1) * (this.hyper > 0 ? 1.1 : 1);
    this.world.kick = this.hyper > 0 ? 1.25 : 1;
  }

  /** The text shown on the panel. */
  status() {
    if (this.roulette) return this.roulette.stop ? `Black hole: ${this.roulette.name}` : `Black hole... ${this.roulette.name}`;
    if (this.messageLeft > 0 || this.state !== "playing") return this.message;
    if (this.tilted) return "Tilt";
    if (this.wizard) return "Big Bang! Every shot is a jackpot";
    if (this.multiball) return this.superLit ? "Super jackpot in the black hole" : `Ramps pay ${show(this.jackpotValue())}`;
    if (this.mission) return `${this.mission.text}: ${this.mission.need - this.mission.have} to go`;
    if (this.done.size === MISSIONS.length) return "Shoot the black hole for the Big Bang";
    if (this.chaos >= CHAOS) return "Shoot the black hole for chaos multiball";
    if (this.holeOpen()) return "Shoot the black hole";
    return "Smash the shield in front of the black hole";
  }

  /** Lamps: 0 off, 1 lit, 2 blinking. */
  lamps() {
    const lit = {};
    this.lanes.forEach((on, i) => (lit[`lane${i}`] = on ? 1 : 0));
    for (let i = 0; i < CHAOS; i++) lit[`chaos${i}`] = this.multiball ? 2 : this.chaos > i ? 1 : 0;
    MISSIONS.forEach((m) => (lit[`mission-${m.id}`] = this.done.has(m.id) ? 1 : this.mission?.id === m.id ? 2 : 0));
    for (const side of ["L", "R"]) {
      for (let i = 0; i < 3; i++) lit[`target${side}${i}`] = this.targets.has(`target${side}${i}`) ? 1 : this.mission?.on === "target" ? 2 : 0;
    }
    lit.kickback = this.kickback ? 1 : 0;
    lit.save = this.save > 0 ? 2 : this.saveArmed || this.extraBalls ? 1 : 0;
    [2, 4, 8, 16].forEach((n) => (lit[`x${n}`] = this.bonusTimes >= n ? 1 : 0));
    const arrows = new Set();
    if (this.wizard) ["rampL", "rampR", "orbitL", "orbitR", "dock"].forEach((s) => arrows.add(s));
    else if (this.multiball) ["rampL", "rampR"].forEach((s) => arrows.add(s));
    else if (this.mission?.on === "alternate") arrows.add(this.mission.want);
    else this.mission?.shots.forEach((s) => arrows.add(s));
    const ready = this.chaos >= CHAOS || this.done.size === MISSIONS.length || this.holeOpen();
    if (this.superLit || (!this.multiball && ready)) arrows.add("dock");
    for (const s of ["rampL", "rampR", "orbitL", "orbitR", "dock"]) lit[s] = arrows.has(s) ? 2 : 0;
    return lit;
  }

  holeOpen() {
    return [0, 1, 2].every((i) => !this.world.byId.get(`drop${i}`).active);
  }

  raiseDrops() {
    if (this.holeOpen() === false && [0, 1, 2].every((i) => this.world.byId.get(`drop${i}`).active)) return;
    // Attention: raising a target into a ball would trap it, so retry later.
    if (this.world.balls.some((b) => Math.hypot(b.x - DOCK.x, b.y - 415) < 62)) {
      this.after(0.4, () => this.raiseDrops());
      return;
    }
    for (let i = 0; i < 3; i++) this.world.byId.get(`drop${i}`).active = true;
    this.cue("raise");
  }

  /** Moves lit top lanes, as flipper buttons do on real tables. */
  rotateLanes(dir) {
    if (dir < 0) this.lanes.push(this.lanes.shift());
    else this.lanes.unshift(this.lanes.pop());
  }

  nudge(dx, dy) {
    if (this.state !== "playing" || this.tilted) return;
    this.world.nudge(dx, dy);
    this.tiltHeat += 1;
    this.cue("nudge", { dx, dy });
    if (this.tiltHeat > 3) {
      this.tilted = true;
      this.roulette = null;
      this.world.dead = true;
      this.world.setFlipper("L", false);
      this.world.setFlipper("R", false);
      for (const b of this.world.balls) if (b.held) this.world.releaseDock(b, 1);
      this.save = 0;
      this.saveArmed = false;
      this.shout("Tilt", 4);
      this.cue("tilt");
    } else if (this.tiltHeat > 2) {
      this.say("Careful!", 1.5);
      this.cue("warn");
    }
  }

  handle(event, data) {
    if (event === "drain") {
      this.onDrain();
      return;
    }
    if (this.state !== "playing" || this.tilted) return;
    const handler = this[`on_${event}`];
    if (handler) handler.call(this, data);
  }

  on_launch() {
    this.cue("launch");
  }

  on_bumper({ id }) {
    this.hit(1000 * this.novaLevel ** 2);
    this.bonus += 200 * this.novaLevel;
    this.cue("bumper", { id, chain: this.chain });
    this.progress("bumper");
    this.novaHits++;
    if (this.novaHits < NOVA_HITS) return;
    this.novaHits = 0;
    if (this.novaLevel < NOVA_TOP) {
      this.novaLevel++;
      this.say(`Novas at level ${this.novaLevel}`);
      this.cue("novaUp", { level: this.novaLevel });
    } else this.supernova();
  }

  supernova() {
    this.novaLevel = 1;
    const pay = this.hit(1000000, 10);
    this.world.blast(251, 245, 1150);
    this.shout("Supernova", 4, `+${show(pay)}`);
    this.cue("supernova");
  }

  on_sling({ id }) {
    this.hit(500);
    this.cue("sling", { id, chain: this.chain });
  }

  on_spin({ id }) {
    this.hit(800);
    this.bonus += 50;
    this.progress("spin");
    this.cue("spin", { id, chain: this.chain });
  }

  on_target({ id }) {
    this.hit(5000, 2);
    this.bonus += 500;
    this.cue("target", { id, chain: this.chain });
    this.targets.add(id);
    this.progress("target");
    const side = id.slice(0, 7);
    if (![0, 1, 2].every((i) => this.targets.has(`${side}${i}`))) return;
    for (let i = 0; i < 3; i++) this.targets.delete(`${side}${i}`);
    const pay = this.hit(50000, 5);
    this.shout("Wipeout", 2, `+${show(pay)}`);
    this.kickback = true;
    this.cue("award");
  }

  on_drop({ id }) {
    this.hit(8000, 2);
    this.bonus += 500;
    this.cue("drop", { id, chain: this.chain });
    this.progress("target");
    if (!this.holeOpen()) return;
    this.hit(25000, 3);
    this.say("Shield down! The black hole is open");
    this.cue("award");
  }

  on_rampEnter({ id }) {
    this.cue("rampEnter", { id });
  }

  on_ramp({ id }) {
    this.cue("ramp", { id });
    this.bigShot(20000);
    if (this.multiball) this.jackpot();
    else if (this.chaos < CHAOS) {
      this.chaos++;
      if (this.chaos === CHAOS) {
        this.shout("Chaos ready", 3, "Shoot the black hole");
        this.cue("award");
      }
    }
    this.progress("ramp");
    if (this.mission?.on === "alternate" && this.mission.want === id) {
      this.mission.want = id === "rampL" ? "rampR" : "rampL";
      this.progress("alternate");
    }
  }

  on_sensor({ id, ball, up }) {
    if (id === "field" && this.saveArmed) {
      this.saveArmed = false;
      this.save = SAVE_SECONDS;
      this.messageLeft = 0;
    }
    if (id.startsWith("lane")) this.onLane(Number(id[4]), ball);
    if (id === "inL" || id === "inR") {
      this.hit(4000);
      this.cue("lane");
    }
    if (id === "outR") this.hit(15000);
    if (id === "outL") {
      this.hit(15000);
      if (this.kickback) {
        this.kickback = false;
        Object.assign(ball, { x: 36, vx: 0, vy: -1750 });
        this.shout("Blast off", 2);
        this.cue("kickback");
      }
    }
    if ((id === "orbitL" || id === "orbitR") && up && ball.vy < -250) {
      this.cue("orbit", { id });
      this.bigShot(15000);
      this.progress("orbit");
      if (this.wizard) this.jackpot();
    }
  }

  onLane(i, ball) {
    if (!ball.skillDone) {
      ball.skillDone = true;
      if (!this.multiball && this.save === 0 && this.saveArmed) this.shout("Skill shot", 2, `+${show(this.hit(100000, 5))}`);
    }
    this.hit(5000);
    this.cue("lane");
    this.lanes[i] = true;
    if (!this.lanes.every(Boolean)) return;
    this.lanes = [false, false, false];
    this.hit(30000, 3);
    if (this.bonusTimes < 16) this.bonusTimes *= 2;
    this.shout("S-U-N", 2, `End bonus x${this.bonusTimes}`);
    this.cue("award");
  }

  /** Ramps and orbits chain into combos that double each time. */
  bigShot(points) {
    this.combo = this.comboLeft > 0 ? this.combo + 1 : 1;
    this.comboLeft = COMBO_SECONDS;
    this.bonus += 2000;
    const pay = this.hit(points * 2 ** Math.min(6, this.combo - 1), 3 + this.combo);
    if (this.combo > 1) {
      this.shout(`Combo x${2 ** Math.min(6, this.combo - 1)}`, Math.min(4, this.combo), `+${show(pay)}`);
      this.cue("combo", { count: this.combo });
    }
    if (this.combo === 5) this.giveExtraBall();
  }

  giveExtraBall() {
    if (this.extraGiven >= 2) {
      this.hit(500000, 5);
      return;
    }
    this.extraGiven++;
    this.extraBalls++;
    this.shout("Extra ball", 3);
    this.cue("extra");
  }

  progress(kind) {
    const m = this.mission;
    if (!m || m.on !== kind) return;
    m.have++;
    if (m.have < m.need) return;
    this.mission = null;
    this.done.add(m.id);
    const pay = this.hit(500000 + Math.ceil(m.left) * 10000, 10);
    this.bonus += 20000;
    this.shout("Mission done", 3, `+${show(pay)}`);
    this.cue("missionDone");
    if (this.done.size === 3) this.after(2, () => this.giveExtraBall());
    this.raiseDrops();
  }

  on_dock({ ball }) {
    this.hit(10000, 2);
    this.cue("dock");
    if (this.wizard) this.jackpot();
    else if (this.superLit) {
      this.superLit = false;
      const pay = this.hit(this.jackpotValue() * 5, 15);
      this.shout("Super jackpot", 4, `+${show(pay)}`);
      this.cue("super");
    } else if (!this.multiball && this.done.size === MISSIONS.length) {
      this.startMultiball(5, true);
      this.after(2.2, () => this.eject(ball));
      return;
    } else if (!this.multiball && this.chaos >= CHAOS) {
      this.startMultiball(3, false);
      this.after(2.2, () => this.eject(ball));
      return;
    } else if (!this.roulette) {
      this.roulette = { ball, left: 1.7, next: 0, index: 0, name: PRIZES[0].name, stop: false };
      return;
    }
    this.after(0.9, () => this.eject(ball));
  }

  updateRoulette(dt) {
    const r = this.roulette;
    if (!r) return;
    r.left -= dt;
    r.next -= dt;
    if (!r.stop && r.next <= 0) {
      r.index = (r.index + 1) % PRIZES.length;
      r.name = PRIZES[r.index].name;
      r.next = 0.07 + Math.max(0, 0.9 - r.left) * 0.16;
      this.cue("tick");
    }
    if (!r.stop && r.left <= 0) {
      let pick = this.world.random() * PRIZES.reduce((sum, p) => sum + p.odds, 0);
      const prize = PRIZES.find((p) => (pick -= p.odds) < 0) ?? PRIZES[0];
      Object.assign(r, { stop: true, name: prize.name, left: 0.9 });
      this.shout(prize.name, 3);
      this.win(prize.id);
    } else if (r.stop && r.left <= 0) {
      this.roulette = null;
      if (!this.mission && !this.wizard) this.startMission();
      this.eject(r.ball);
    }
  }

  win(id) {
    this.cue("prize", { id });
    if (id === "million") this.hit(1000000, 5);
    else if (id === "lowgrav") this.effects.lowgrav = 18;
    else if (id === "fire") this.effects.fire = 16;
    else if (id === "slow") this.effects.slow = 10;
    else if (id === "balls") this.startMultiball(2, false);
    else if (id === "shield") this.save = 25;
    else if (id === "nova") this.novaLevel = Math.min(NOVA_TOP, this.novaLevel + 2);
    else if (id === "hyper") this.startHyper();
    else this.giveExtraBall();
  }

  eject(ball) {
    if (!ball.held) return;
    this.kicks++;
    this.world.releaseDock(ball, this.kicks % 2 ? 1 : -1);
    this.cue("eject");
    if (!this.multiball && !this.mission) this.after(1, () => this.raiseDrops());
  }

  startMission() {
    while (this.done.has(MISSIONS[this.nextMission % MISSIONS.length].id)) {
      if (this.done.size === MISSIONS.length) return;
      this.nextMission++;
    }
    const mission = MISSIONS[this.nextMission % MISSIONS.length];
    this.nextMission++;
    this.mission = { ...mission, have: 0, left: MISSION_SECONDS, want: "rampL" };
    this.shout(mission.name, 3, mission.text);
    this.cue("mission");
  }

  /** Adds balls and lights the jackpots. */
  startMultiball(extra, wizard) {
    this.multiball = true;
    this.wizard = wizard;
    if (wizard) this.mission = null;
    this.jackpotStep = 0;
    this.added = 0;
    this.superLit = false;
    this.save = Math.max(this.save, 10);
    this.saveArmed = false;
    if (extra > 2) {
      this.chaos = 0;
      this.shout(wizard ? "Big Bang" : "Chaos", 5, wizard ? "Every shot is a jackpot" : "Shoot the ramps");
    }
    this.cue("multiball");
    this.pending += extra;
    for (let i = 1; i <= extra; i++) this.after(0.9 * i, () => this.autoLaunch());
  }

  jackpotValue() {
    return (this.wizard ? 250000 : 100000) * 2 ** Math.min(5, this.jackpotStep);
  }

  jackpot() {
    const pay = this.hit(this.jackpotValue(), 8);
    this.jackpotStep++;
    this.shout("Jackpot", Math.min(5, 2 + this.jackpotStep), `+${show(pay)}`);
    this.cue("jackpot", { step: this.jackpotStep });
    if (this.jackpotStep % 3 === 0) {
      if (!this.wizard) this.superLit = true;
      if (this.added < ADDED_BALLS && this.world.balls.length + this.pending < 6) {
        this.added++;
        this.pending++;
        this.after(1, () => this.autoLaunch());
        this.say("Ball added");
      }
    }
  }

  /** Feeds one promised ball that the machine launches by itself. */
  autoLaunch() {
    if (this.state !== "playing" || this.tilted) {
      this.pending = 0;
      return;
    }
    if (this.world.balls.some((b) => b.x > 446 && b.y > 600)) {
      this.after(0.4, () => this.autoLaunch());
      return;
    }
    this.pending--;
    const ball = this.world.addBall();
    ball.skillDone = true;
    this.after(0.3, () => this.world.launch(0.86 + this.world.random() * 0.14));
  }

  onDrain() {
    if (this.state !== "playing") return;
    if (this.save > 0 && !this.tilted) {
      this.shout("Saved", 1);
      this.cue("saved");
      this.pending++;
      this.after(0.4, () => this.autoLaunch());
      return;
    }
    const left = this.world.balls.length + (this.tilted ? 0 : this.pending);
    if (left > 1) return;
    if (left === 1) {
      if (!this.multiball) return;
      if (this.wizard) this.done.clear();
      this.multiball = false;
      this.wizard = false;
      this.superLit = false;
      this.raiseDrops();
      this.cue("multiballEnd");
      return;
    }
    this.endBall();
  }

  endBall() {
    this.timers = [];
    this.pending = 0;
    this.roulette = null;
    if (!this.tilted) {
      this.breakChain();
      const total = this.add(this.bonus * this.bonusTimes);
      this.shout("Bonus", 3, `${show(this.bonus)} x${this.bonusTimes} = ${show(total)}`);
      this.say(`Bonus ${show(total)}`, 3);
    }
    Object.assign(this, { multiball: false, wizard: false, mission: null, tilted: false, hyper: 0, effects: { lowgrav: 0, fire: 0, slow: 0 } });
    this.tuneWorld();
    this.cue("drain");
    this.after(2.6, () => {
      if (this.extraBalls > 0) {
        this.extraBalls--;
        this.ball--;
        this.nextBall();
        this.shout("Shoot again", 2);
      } else if (this.ball >= BALLS) this.gameOver();
      else this.nextBall();
    });
  }

  gameOver() {
    this.state = "over";
    this.say("Game over", 99);
    this.shout("Game over", 4, show(this.score));
    this.cue("gameover", { score: this.score });
  }
}
