/** Starts Warp Riot and runs the frame loop. */
import { World } from "./physics.js";
import { Game } from "./rules.js";
import { View } from "./render.js";
import { Sound } from "./audio.js";
import { Bot } from "./bot.js";
import { Hud } from "./hud.js";
import { Menu, load } from "./ui.js";

const NUDGE = 160;
/** Short freezes that give big hits weight, in seconds. */
const FREEZE = { jackpot: 0.09, super: 0.16, supernova: 0.18, hyper: 0.14, missionDone: 0.1, prize: 0.08 };

const $ = (id) => document.getElementById(id);
const settings = load();
const sound = new Sound();
const view = new View($("table"));
const hud = new Hud($("panel"), $("shout"), $("radio"));

let game;
let demo = true;
let pulling = false;
let shown = 0;
let freeze = 0;
const flips = { L: new Set(), R: new Set() };

const world = new World((event, data) => {
  if (event === "flip" || event === "knock" || event === "click") {
    if (!demo) sound.play(event, data);
    if (event === "flip" && !demo) game.rotateLanes(data.id === "L" ? -1 : 1);
  } else game.handle(event, data);
});

game = new Game(world, (cue, data) => {
  if (cue === "shout") {
    if (!demo) hud.shout(data);
    return;
  }
  view.react(cue, data);
  if (demo) {
    if (cue === "gameover") setTimeout(() => demo && begin(true), 2500);
    return;
  }
  sound.play(cue, data);
  freeze = Math.max(freeze, FREEZE[cue] ?? 0);
  if (cue === "gameover") setTimeout(() => {
    if (game.state !== "over" || demo) return;
    menu.offer(data.score);
    begin(true);
  }, 2200);
});
let bot = new Bot(world);

function begin(asDemo) {
  demo = asDemo;
  pulling = false;
  world.pull = 0;
  shown = 0;
  for (const id of ["L", "R"]) flips[id].clear();
  for (const f of world.flippers) f.pressed = false;
  bot = new Bot(world);
  game.start();
}

function apply() {
  sound.effectsOn = settings.effects;
  sound.musicOn = settings.music;
  view.flashes = settings.flashes;
  resize();
}

const menu = new Menu($("menu"), settings, {
  play: () => {
    sound.wake();
    menu.close();
    begin(false);
  },
  resume: () => menu.close(),
  leave: () => {
    menu.offer(game.score);
    begin(true);
  },
  quit: () => (location.href = "../"),
  full: () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  },
  apply,
});

function resize() {
  const covered = hud.resize(innerWidth, innerHeight);
  view.resize(innerWidth, innerHeight, settings.pixels ? Math.max(1, innerHeight / 540) : 1 / Math.min(2, devicePixelRatio), covered);
}
addEventListener("resize", resize);

function pause() {
  if (!demo && !menu.open && game.state === "playing") menu.show("pause");
}

function flip(id, source, down) {
  if (down) flips[id].add(source);
  else flips[id].delete(source);
  if (!demo) world.setFlipper(id, flips[id].size > 0);
}

function pull(down) {
  if (down) pulling = !demo;
  else if (pulling) {
    pulling = false;
    world.launch(world.pull);
    world.pull = 0;
  }
}

const actionOf = (code) => Object.keys(settings.keys).find((id) => settings.keys[id].includes(code));

addEventListener("keydown", (e) => {
  sound.wake();
  if (e.code === "Escape" || (e.code === "KeyP" && !menu.open)) {
    if (menu.open) menu.back();
    else pause();
    return;
  }
  if (menu.open || e.ctrlKey || e.metaKey || e.altKey) return;
  const action = actionOf(e.code);
  if (!action) return;
  e.preventDefault();
  if (e.repeat) return;
  if (action === "left") flip("L", e.code, true);
  else if (action === "right") flip("R", e.code, true);
  else if (action === "plunger") pull(true);
  else game.nudge(...{ nudgeL: [-NUDGE, -40], nudgeR: [NUDGE, -40], nudgeU: [0, -NUDGE] }[action]);
});

addEventListener("keyup", (e) => {
  const action = actionOf(e.code);
  if (action === "left") flip("L", e.code, false);
  else if (action === "right") flip("R", e.code, false);
  else if (action === "plunger") pull(false);
});

const touches = new Map();
$("table").addEventListener("pointerdown", (e) => {
  sound.wake();
  if (demo) return;
  const id = e.clientX < parseFloat($("shout").style.left) ? "L" : "R";
  const launch = Boolean(world.ballInLane()) && world.balls.length === 1;
  touches.set(e.pointerId, { id, launch });
  if (launch) pull(true);
  else flip(id, `touch${e.pointerId}`, true);
});
for (const type of ["pointerup", "pointercancel"]) {
  addEventListener(type, (e) => {
    const touch = touches.get(e.pointerId);
    touches.delete(e.pointerId);
    if (touch?.launch) pull(false);
    else if (touch) flip(touch.id, `touch${e.pointerId}`, false);
  });
}

addEventListener("blur", () => {
  for (const id of ["L", "R"]) {
    flips[id].clear();
    if (!demo) world.setFlipper(id, false);
  }
  pulling = false;
  world.pull = 0;
  pause();
});

let before = performance.now();
let drawn = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - before) / 1000);
  before = now;
  const running = demo || !menu.open;
  freeze = Math.max(0, freeze - dt);
  if (running && !freeze) {
    if (demo) bot.update(dt);
    if (pulling) world.pull = Math.min(1, world.pull + dt * 0.9);
    world.advance(dt);
    game.update(dt);
  }
  shown = game.score - shown < 10 ? game.score : Math.round(shown + (game.score - shown) * Math.min(1, dt * 14));
  sound.heat = game.tier + (game.hyper > 0 ? 3 : 0);
  sound.tick(running && !demo);
  view.sync(world, game, running ? dt : 0);
  view.draw();
  if (now - drawn > 40) {
    drawn = now;
    hud.draw(game, shown, now / 1000);
  }
}

apply();
begin(true);
menu.show("main");
requestAnimationFrame(frame);

// Note: lets scripts/pinball-browser.mjs inspect a running game.
window.riot = { world, game, view, menu };
