import { TRACKS } from "./sim/tracks/index.js";
import { CARS } from "./sim/cars.js";
import { world } from "./sim/race.js";
import { drawMap, formatTime } from "./hud.js";
import { isOver, nextTrack, ROUNDS, standings } from "./sim/season.js";
import { ending, MESSAGES } from "./story.js";
import { label } from "./ui/labels.js";

const TRACK_NOTES = {
  desert: "Two loops and a long jump across a dried-up sea.",
  canyon: "The longest track, on tight roads through a drowned city.",
  ice: "Slick roads and two deep tunnels on the night side.",
  mire: "A corkscrew over a glowing swamp.",
  forge: "Two loops above the lava of the lift cable works.",
  bone: "Two jumps and a road through giant skeletons.",
  orbit: "Three loops in a space harbour with no ground below.",
  zero: "Loops, tunnels and a corkscrew where day meets night.",
};
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const say = (tag, font, text, props = {}) => label(el(tag, props), String(text), font);
const count = (n, thing) => `${n} ${thing}${n === 1 ? "" : "s"}`;
const share = (v, lo, hi) => 0.25 + (0.75 * (v - lo)) / (hi - lo);

const chevron = (step, name) => {
  const button = say("button", "label", step < 0 ? "‹" : "›", { type: "button", className: step < 0 ? "prev" : "next" });
  button.setAttribute("aria-label", `${step < 0 ? "Previous" : "Next"} ${name}`);
  return button;
};

/** One item at a time, with a chevron on each side. */
function picker(root, items, chosen, draw, onPick) {
  const name = root.getAttribute("aria-label").toLowerCase();
  const face = el("div", { className: "face", ariaLive: "polite" });
  const [back, on] = [chevron(-1, name), chevron(1, name)];
  let at = Math.max(0, items.findIndex((item) => item.id === chosen));
  const show = () => face.replaceChildren(...draw(items[at], `${at + 1}/${items.length}`));
  const move = (step) => {
    at = (at + step + items.length) % items.length;
    show();
    onPick(items[at].id);
  };
  back.addEventListener("click", () => move(-1));
  on.addEventListener("click", () => move(1));
  root.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    (step < 0 ? back : on).click();
  });
  root.replaceChildren(back, face, on);
  show();
  return show;
}

/** Shows one page of a panel at a time. The chevrons name the page they lead to. */
export function createPager(root) {
  const pages = [...root.querySelectorAll("[data-page]")];
  const nav = root.querySelector(".pager");
  const slot = (name) => nav.querySelector(`[data-slot=${name}]`);
  let [at, count] = [0, pages.length];
  const name = (i) => pages[(i + count) % count].dataset.page;
  function show(next, total = count) {
    count = total;
    at = (next + count) % count;
    pages.forEach((page, i) => (page.hidden = i !== at));
    nav.hidden = count < 2;
    // Note: with two pages one chevron is enough, both would lead to the same place.
    nav.querySelector("[data-turn='-1']").classList.toggle("is-off", count === 2 && at === 0);
    nav.querySelector("[data-turn='1']").classList.toggle("is-off", count === 2 && at === 1);
    nav.querySelector("[data-turn='-1']").setAttribute("aria-label", `Page ${name(at - 1)}`);
    nav.querySelector("[data-turn='1']").setAttribute("aria-label", `Page ${name(at + 1)}`);
    label(slot("back"), name(at - 1), "dim");
    label(slot("page"), `${name(at)} ${at + 1}/${count}`, "hot");
    label(slot("on"), name(at + 1), "dim");
  }
  for (const button of nav.querySelectorAll("[data-turn]")) button.addEventListener("click", () => show(at + Number(button.dataset.turn)));
  show(0);
  return { show };
}

/** Fills the start menu and reports every change. */
export function createMenu(root, store, { onChange, onStart, onVolume, portrait }) {
  const { settings } = store;
  const slot = (name) => root.querySelector(`[data-slot="${name}"]`);
  const pick = (key) => (value) => {
    store.saveSettings({ [key]: value });
    onChange(key, value);
  };
  const pictures = new Map();
  const picture = (id) => {
    if (!pictures.has(id)) pictures.set(id, portrait(id));
    return pictures.get(id);
  };
  const face = (pic, kind, count, item, note, extra) => {
    pic.classList.add("pic");
    return [say("small", "dim", `${kind} ${count}`, { className: "count" }), pic,
      el("div", { className: "text" }, say("strong", "label", item.name), say("p", "text", note), extra)];
  };

  const showTrack = picker(slot("track"), TRACKS, settings.track, (t, count) => {
    const map = el("canvas", { width: 100, height: 62 });
    drawMap(map, world(t.id).track, "#ffa24a", 2);
    const best = store.best(t.id);
    return face(map, "Track", count, t, TRACK_NOTES[t.id], say("small", "hot", best ? `Best lap ${formatTime(best.time)}` : "No lap yet"));
  }, pick("track"));
  picker(slot("car"), CARS, settings.car, (c, count) => {
    const bars = [["Speed", share(c.topSpeed, 87, 101)], ["Launch", share(c.accel, 18.5, 25)], ["Grip", share(c.grip, 2.4, 2.6)], ["Mass", share(c.mass, 900, 1650)]];
    const stats = el("div", { className: "stats" }, ...bars.map(([name, v]) => {
      const bar = el("i");
      bar.style.setProperty("--v", v);
      return el("span", {}, say("span", "dim", name), bar);
    }));
    return face(el("img", { src: picture(c.id), alt: "", width: 300, height: 170 }), "Car", count, c, c.note, stats);
  }, pick("car"));
  const levels = ["easy", "medium", "hard"].map((id) => ({ id }));
  picker(slot("difficulty"), levels, settings.difficulty, (d) => [say("small", "dim", "Rivals"), say("strong", "label", d.id)], pick("difficulty"));
  /** Says on the button whether a championship starts, goes on or is over. */
  function showSeason() {
    const { season } = store;
    const fresh = !season || season.round === 1;
    label(slot("season"), fresh ? "New season" : isOver(season) ? "See the ending" : `Continue, race ${season.round} of ${ROUNDS}`, "hot");
  }
  showSeason();
  createPager(root);

  for (const kind of ["music", "effects"]) {
    for (const range of document.querySelectorAll(`[data-volume="${kind}"]`)) {
      range.value = settings[kind];
      range.addEventListener("input", () => {
        store.saveSettings({ [kind]: Number(range.value) });
        onVolume(kind, Number(range.value));
      });
    }
  }
  const retro = root.querySelector("[data-retro]");
  retro.checked = settings.retro;
  retro.addEventListener("change", () => pick("retro")(retro.checked));
  for (const button of root.querySelectorAll("[data-mode]")) button.addEventListener("click", () => onStart(button.dataset.mode));
  // Note: the other car pictures are drawn one by one, so the menu opens without waiting for them.
  const rest = CARS.filter((c) => !pictures.has(c.id));
  const next = () => {
    if (!rest.length) return;
    if (!root.hidden) picture(rest.shift().id);
    setTimeout(next, 400);
  };
  setTimeout(next, 1200);
  return {
    refresh() {
      showTrack();
      showSeason();
    },
  };
}

const line = (mine, cells) => el("tr", { className: mine ? "is-you" : "" }, ...cells.map((text) => say("td", mine ? "hot" : "text", text)));

/** Fills the results panel for a race. `season` already holds the points of this race. */
export function showResults(root, race, season) {
  const rows = race.results();
  const data = rows.map((r) => [r.place, r.car.name, r.car.spec.name, r.car.wrecked ? "Wrecked" : r.time === null ? "Racing" : formatTime(r.time), formatTime(r.best)]);
  const stamp = JSON.stringify([data, season]);
  if (root.dataset.stamp === stamp) return;
  root.dataset.stamp = stamp;
  label(root.querySelector("[data-slot=title]"), race.player.wrecked ? "Wrecked" : `You finished ${ordinal(rows.find((r) => r.car === race.player).place)}`);
  root.querySelector("[data-slot=rows]").replaceChildren(...data.map((cells, i) => line(rows[i].car === race.player, cells)));
  if (!season) return;
  const table = root.querySelector("[data-slot=table]");
  label(table.querySelector("caption"), isOver(season) ? "Final table" : `Table after race ${season.round - 1} of ${ROUNDS}`);
  table.querySelector("tbody").replaceChildren(...standings(season).map((r) => line(r.name === "You", [r.place, r.name, `${r.points} pts`, r.wins ? count(r.wins, "win") : ""])));
}

/** Fills the card before a championship race, or the ending after the last one. */
export function showStory(root, season, carId) {
  const slot = (name) => root.querySelector(`[data-slot=${name}]`);
  const table = standings(season);
  const you = table.find((r) => r.name === "You");
  const over = isOver(season);
  const track = TRACKS.find((t) => t.id === nextTrack(season));
  const map = slot("map");
  map.hidden = over;
  if (!over) drawMap(map, world(track.id).track, "#ffa24a", 2);
  label(slot("count"), over ? "Championship over" : `Championship race ${season.round} of ${ROUNDS}`);
  label(root.querySelector("h2"), over ? (you.place === 1 ? "Champion" : `${ordinal(you.place)} place`) : track.name);
  label(slot("message"), over ? ending(you.place, table[0].name) : MESSAGES[track.id]);
  const car = CARS.find((c) => c.id === carId).name;
  label(slot("standing"), over ? `You scored ${count(you.points, "point")}.` : season.round === 1 ? `Car: ${car}. You can change it in the main menu.` : `You are ${ordinal(you.place)} with ${count(you.points, "point")}. Car: ${car}.`);
  root.querySelector("[data-do=go]").hidden = over;
  const again = root.querySelector("[data-do=renew]");
  again.hidden = season.round === 1;
  again.classList.toggle("main", over);
  label(again, "New season", over ? "labelInk" : "text");
}

export const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n] ?? "th"}`;
