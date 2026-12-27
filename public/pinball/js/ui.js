/** In-game menus, high scores, key bindings and saved settings. */
import { FIRE, ICE } from "./font.js";
import { pixelText } from "./hud.js";
import { tileUrl } from "./textures.js";

const STORE = "warp-riot";
const SCORES = 8;
const DEFAULT_KEYS = {
  left: ["ArrowLeft", "KeyF"], right: ["ArrowRight", "KeyJ"], plunger: ["Space", "ArrowDown"],
  nudgeL: ["KeyA"], nudgeR: ["KeyL"], nudgeU: ["ArrowUp"],
};
const ACTIONS = { left: "Left flipper", right: "Right flipper", plunger: "Plunger", nudgeL: "Nudge left", nudgeR: "Nudge right", nudgeU: "Nudge up" };
const OPTIONS = { effects: "Sound", music: "Music", pixels: "Chunky pixels", flashes: "Flashes and shakes" };
const HELP = [
  "Every hit grows your chain. Longer chains multiply everything, up to x12.",
  "A broken chain pays out: hits x hits x 100.",
  "Hits fill the hyperdrive. When it fires, all scores are x5.",
  "Hit the novas to level them up. At level 5 they go supernova.",
  "Smash the shield, then shoot the black hole for a prize and a mission.",
  "Ramps spell C-H-A-O-S. Then the black hole starts multiball.",
  "Jackpots double each time. Every third one can add a ball.",
  "Finish all 5 missions for the Big Bang.",
];

const NAMES = { Space: "Space", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
let layout = null;
navigator.keyboard?.getLayoutMap?.().then((map) => (layout = map), () => {});
const keyName = (code) => NAMES[code] ?? layout?.get(code) ?? code.replace(/^Key|^Digit/, "");

export function load() {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const base = { keys: DEFAULT_KEYS, scores: [], effects: true, music: true, pixels: true, flashes: !calm, name: "" };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE)) ?? {};
    return { ...base, ...saved, keys: { ...DEFAULT_KEYS, ...saved.keys } };
  } catch {
    return base;
  }
}

export class Menu {
  /** @param {object} settings @param {Record<string, () => void>} commands */
  constructor(root, settings, commands) {
    Object.assign(this, { root, settings, commands, open: null, home: "main" });
    root.style.setProperty("--tile", tileUrl("hull"));
    root.addEventListener("keydown", (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      const all = [...root.querySelectorAll("button, input")];
      all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus();
      e.preventDefault();
    });
  }

  save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.settings));
    } catch {
      // Note: private windows may refuse storage, the game still works.
    }
  }

  close() {
    this.open = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  back() {
    if (this.open === "pause") this.commands.resume();
    else if (this.open !== "main") this.show(this.home);
  }

  button(text, run, small = false) {
    const b = document.createElement("button");
    b.type = "button";
    b.classList.toggle("small", small);
    b.append(pixelText(text, small ? 1 : 2, "#ffd09a"));
    b.addEventListener("click", run);
    return b;
  }

  lines(rows, color = "#c8d6d8") {
    const box = document.createElement("div");
    box.className = "dark";
    box.append(...rows.map((r) => pixelText(r, 1, color)));
    return box;
  }

  show(name) {
    if (name === "main" || name === "pause") this.home = name;
    this.open = name;
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.append(...this[name]());
    this.root.replaceChildren(sheet);
    this.root.hidden = false;
    (sheet.querySelector("input") ?? sheet.querySelector("button"))?.focus();
  }

  goto(name) {
    return () => this.show(name);
  }

  main() {
    return [
      pixelText("WARP", 7, FIRE, true), pixelText("RIOT", 7, ICE, true),
      this.button("Play", this.commands.play), this.button("High scores", this.goto("scores")), this.button("Options", this.goto("options")),
      this.button("Controls", this.goto("controls")), this.button("How to play", this.goto("help")), this.button("Quit", this.commands.quit),
    ];
  }

  pause() {
    return [
      pixelText("Paused", 4, ICE, true),
      this.button("Resume", this.commands.resume), this.button("Restart", this.commands.play), this.button("Options", this.goto("options")),
      this.button("Controls", this.goto("controls")), this.button("How to play", this.goto("help")), this.button("End game", this.commands.leave),
    ];
  }

  options() {
    return [
      pixelText("Options", 3, ICE, true),
      ...Object.entries(OPTIONS).map(([id, text]) => {
        const b = this.button(`${text}: ${this.settings[id] ? "on" : "off"}`, () => {
          this.settings[id] = !this.settings[id];
          this.save();
          this.commands.apply();
          b.replaceChildren(pixelText(`${text}: ${this.settings[id] ? "on" : "off"}`, 2, "#ffd09a"));
        });
        return b;
      }),
      this.button("Full screen", this.commands.full), this.button("Back", () => this.back()),
    ];
  }

  help() {
    const rows = HELP.flatMap((line) => {
      const words = line.split(" ");
      const out = [""];
      for (const word of words) {
        if (out.at(-1).length + word.length > 36) out.push(`  ${word}`);
        else out[out.length - 1] += `${out.at(-1) ? " " : "- "}${word}`;
      }
      return out;
    });
    return [pixelText("How to play", 2, ICE, true), this.lines(rows), this.button("Back", () => this.back())];
  }

  scores() {
    const rows = Array.from({ length: SCORES }, (_, i) => {
      const e = this.settings.scores[i];
      return `${i + 1} ${(e?.name ?? "---").slice(0, 10).padEnd(11)}${(e?.score ?? 0).toLocaleString("en-US").padStart(18)}`;
    });
    return [pixelText("High scores", 3, FIRE, true), this.lines(rows, "#ffb43a"), this.button("Back", () => this.back())];
  }

  controls() {
    const note = document.createElement("div");
    const tell = (text) => note.replaceChildren(pixelText(text, 1, "#7cecff"));
    tell("Pick a key, then press the new one");
    const rows = Object.entries(ACTIONS).map(([id, text]) => {
      const row = document.createElement("div");
      row.className = "row";
      row.append(pixelText(text), ...this.settings.keys[id].map((code, i) => {
        const b = this.button(keyName(code), () => {
          b.replaceChildren(pixelText("...", 1, "#ffffff"));
          b.addEventListener("keydown", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const taken = Object.values(this.settings.keys).flat().includes(e.code) || ["Escape", "KeyP", "Enter", "Tab"].includes(e.code);
            if (!taken) {
              this.settings.keys = { ...this.settings.keys, [id]: this.settings.keys[id].with(i, e.code) };
              this.save();
            }
            tell(taken ? "That key is in use" : "Saved");
            b.replaceChildren(pixelText(keyName(this.settings.keys[id][i]), 1, "#ffd09a"));
          }, { once: true });
        }, true);
        return b;
      }));
      return row;
    });
    return [pixelText("Controls", 3, ICE, true), note, ...rows, this.button("Defaults", () => {
      this.settings.keys = structuredClone(DEFAULT_KEYS);
      this.save();
      this.show("controls");
    }), this.button("Back", () => this.back())];
  }

  /** Asks for a name if the score is good enough, then shows the list. */
  offer(score) {
    const { scores } = this.settings;
    this.home = "main";
    this.pending = score;
    this.show(score > 0 && (scores.length < SCORES || score > scores.at(-1).score) ? "name" : "scores");
  }

  name() {
    const input = Object.assign(document.createElement("input"), { maxLength: 10, value: this.settings.name });
    input.setAttribute("aria-label", "Your name");
    const done = () => {
      const name = input.value.trim() || "Pilot";
      this.settings.name = name;
      this.settings.scores = [...this.settings.scores, { name, score: this.pending }].sort((a, b) => b.score - a.score).slice(0, SCORES);
      this.save();
      this.show("scores");
    };
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      done();
    });
    return [pixelText("New high score", 2, FIRE, true), pixelText(this.pending.toLocaleString("en-US"), 2, "#ffffff", true), pixelText("Your name"), input, this.button("Save", done)];
  }
}
