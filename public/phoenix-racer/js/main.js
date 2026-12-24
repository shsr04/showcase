import { COUNTDOWN, createRace, requestReset, stepRace } from "./sim/race.js";
import { drive } from "./sim/ai.js";
import { createRecorder, ghostAt } from "./sim/ghost.js";
import { isOver, newSeason, nextTrack, score } from "./sim/season.js";
import { createStore } from "./store.js";
import { createInput } from "./input.js";
import { createHud, formatTime } from "./hud.js";
import { createAudio } from "./audio.js";
import { createMenu, createPager, showResults, showStory } from "./menu.js";
import { dressPage, label } from "./ui/labels.js";
import { createView } from "./view/scene.js";
import { CAMERAS } from "./view/camera.js";

const DT = 1 / 120;
const SKILL = { easy: 0.15, medium: 0.6, hard: 1 };
const byId = (id) => document.getElementById(id);

let storage = null;
try {
  storage = window.localStorage;
} catch {
  storage = null;
}
const store = createStore(storage);
const { settings } = store;
dressPage();
const hud = createHud(byId("hud"), byId("say"));
const input = createInput(window, byId("touch"));
const audio = createAudio(settings);
const resultPages = createPager(byId("results"));

let view = null;
let race = null;
let state = "menu";
// Note: the season as it was before the race that is on now.
let before = null;
let recorder = createRecorder();
let ghost = null;
let left = 0;
let last = performance.now();
let endAt = 0;
let slam = 0;
let waiting = 0;
let sure = false;

function show(next) {
  state = next;
  sure = false;
  byId("menu").hidden = next !== "menu";
  byId("pause").hidden = next !== "pause";
  byId("results").hidden = next !== "results";
  byId("story").hidden = next !== "story";
  byId("hud").hidden = next === "menu" || next === "results" || next === "story";
  byId("touch").hidden = next !== "race";
  document.body.dataset.state = next;
  input.setActive(next === "race");
  audio.setRunning(next === "race");
  const focus = { menu: "[data-mode=single]", pause: "[data-do=resume]", results: "[data-do=next]", story: "button:not([hidden])" }[next];
  if (focus) byId(next).querySelector(focus)?.focus({ preventScroll: true });
  else document.activeElement?.blur();
}

function load(trackId, mode) {
  race = createRace({ trackId, carId: settings.car, mode, skill: SKILL[settings.difficulty] ?? 0.6, seed: 1 + Math.floor(Math.random() * 900) });
  recorder = createRecorder();
  ghost = mode === "trial" ? store.best(trackId)?.ghost ?? null : null;
  left = 0;
  endAt = 0;
  view.load(race);
}

/** Lets a car lap a track behind a panel. */
function backdrop(trackId = settings.track) {
  load(trackId, "trial");
  ghost = null;
  race.countdown = 0;
}

function start(mode) {
  audio.start();
  if (mode === "season") return tellStory();
  before = null;
  begin(settings.track, mode);
}

function begin(trackId, mode) {
  clearTimeout(waiting);
  load(trackId, mode);
  audio.playSong(trackId);
  show("race");
  hud.note(race.track.name, COUNTDOWN);
}

/** Opens the card for the next championship race, or for the ending. */
function tellStory() {
  if (!store.season) store.saveSeason(newSeason());
  before = store.season;
  clearTimeout(waiting);
  if (race?.trackId !== nextTrack(before) || race.mode !== "trial" || race.player.spec.id !== settings.car) backdrop(nextTrack(before));
  showStory(byId("story"), before, settings.car);
  show("story");
}

/** Shows how the race stands. Rivals still on the road can change it, so this runs again and again. */
function tellResults() {
  const season = before && score(before, race.results());
  if (season && JSON.stringify(season) !== JSON.stringify(store.season)) store.saveSeason(season);
  showResults(byId("results"), race, season);
}

function finish() {
  endAt = 0;
  tellResults();
  label(byId("results").querySelector("[data-do=next]"), before ? "Continue" : "Race again");
  resultPages.show(0, before ? 2 : 1);
  show("results");
}

const actions = {
  resume: () => show("race"),
  restart() {
    // Note: a championship race is scored at its end, so a restart costs nothing.
    load(race.trackId, race.mode);
    show("race");
  },
  quit() {
    before = null;
    menu.refresh();
    backdrop();
    show("menu");
    audio.playSong("menu");
  },
  next() {
    if (!before) return actions.restart();
    audio.playSong("menu");
    tellStory();
  },
  go: () => begin(nextTrack(before), "season"),
  renew() {
    // Note: throwing away a running season needs a second tap.
    if (!isOver(before) && !sure) {
      sure = true;
      label(byId("story").querySelector("[data-do=renew]"), "Start over?", "hot");
      return;
    }
    store.saveSeason(newSeason());
    tellStory();
  },
};
audio.playSong("menu");
for (const kind of ["pointerdown", "keydown", "click"]) window.addEventListener(kind, () => audio.start(), { capture: true });
document.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (button && !button.closest("#touch")) audio.ui(button.matches(".main, [data-mode], [data-do=restart], [data-do=renew]") ? "go" : button.dataset.do === "quit" ? "back" : "move");
  const name = e.target.closest("[data-do]")?.dataset.do;
  if (name) actions[name]();
});

function handleEvents() {
  for (const e of race.events) {
    if (state === "race") audio.event(e, race);
    if (state !== "race") continue;
    if (e.kind === "wreck") {
      hud.note(e.car === race.player ? "Wrecked" : `${e.car.name} wrecked`, 3);
      if (e.car === race.player && race.mode !== "trial") endAt = race.clock + 3.5;
    }
    if (e.kind === "slammed" && e.by === race.player && !e.car.wrecked) hud.note(`Slammed ${e.car.name}`, 1.2);
    if (e.car !== race.player) continue;
    if (e.kind === "lap") {
      if (race.mode === "trial") {
        const lap = { time: e.time, carId: race.player.spec.id, ghost: recorder.finish() };
        const record = store.saveBest(race.trackId, lap);
        if (record) ghost = lap.ghost;
        hud.note(`${formatTime(e.time)}${record ? " New best" : ""}`, 3);
      } else {
        const old = store.best(race.trackId);
        store.saveBest(race.trackId, { time: e.time, carId: race.player.spec.id, ghost: recorder.finish() });
        const isLast = race.player.lap === race.track.data.laps - 1;
        hud.note(isLast ? "Final lap" : `${formatTime(e.time)}${old && e.time < old.time ? " New best" : ""}`, 2.5);
      }
    }
    if (e.kind === "finish") {
      hud.note("Finished", 3);
      endAt = race.clock + 3;
    }
  }
}

function step(controls) {
  for (const car of race.cars) car.was = { p: car.p, q: car.q };
  stepRace(race, controls, DT);
  if (state === "race" && race.phase === "racing") recorder.push(race.clock - race.player.lapStart, race.player);
  view.react(race);
  handleEvents();
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  if (!race || document.hidden) return;
  const controls = input.read();
  if (input.pressed("pause")) {
    if (state === "race") show("pause");
    else if (state === "pause") show("race");
    audio.ui("move");
  }
  if (state === "race") {
    if (input.pressed("camera")) {
      const next = CAMERAS[(CAMERAS.indexOf(settings.camera) + 1) % CAMERAS.length];
      store.saveSettings({ camera: next });
      view.setCamera(next);
    }
    if (input.pressed("slamLeft")) slam = -1;
    if (input.pressed("slamRight")) slam = 1;
    if (input.pressed("reset")) requestReset(race);
  }
  const moving = state !== "pause";
  if (moving) {
    left += dt;
    while (left >= DT) {
      left -= DT;
      step(state === "menu" || state === "story" ? drive(race.auto, race.player, race.cars, race.track, DT) : { ...controls, slam });
      slam = 0;
    }
  }
  const lapClock = race.clock - race.player.lapStart;
  const pose = ghost && race.phase === "racing" && state === "race" ? ghostAt(ghost, lapClock) : null;
  view.render(race, moving ? left / DT : 1, pose, moving ? dt : 0);
  if (state === "race" || state === "pause") hud.update(race, store.best(race.trackId)?.time);
  audio.update(race, controls);
  if (state === "race" && endAt && race.clock > endAt) finish();
  if (state === "results" && Math.floor(now / 500) !== Math.floor((now - dt * 1000) / 500)) tellResults();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "race") show("pause");
  audio.setHidden(document.hidden);
});
document.addEventListener("input", () => audio.ui("tick"));
window.addEventListener("blur", () => {
  if (state === "race") show("pause");
});
window.addEventListener("resize", () => view?.resize());

let menu = null;
try {
  view = createView(byId("view"), settings);
  menu = createMenu(byId("menu"), store, {
    onStart: start,
    portrait(carId) {
      const { player } = createRace({ trackId: "desert", carId, mode: "trial", skill: 0, seed: 1 });
      for (const wheel of player.wheels) wheel.travel = 0.32;
      return view.portrait(player);
    },
    onVolume: (kind, value) => audio.setVolume(kind, value),
    onChange(key) {
      if (key === "track" || key === "car") {
        // Note: flipping quickly through the cards loads only the last choice.
        clearTimeout(waiting);
        waiting = setTimeout(() => state === "menu" && backdrop(), 250);
      }
      if (key === "retro") view.resize();
    },
  });
  backdrop();
  show("menu");
  requestAnimationFrame(frame);
} catch (error) {
  console.error(error);
  byId("broken").hidden = false;
}
window.__phoenix = {
  get race() { return race; },
  get view() { return view; },
  get state() { return state; },
  store,
  input,
  hud,
};
