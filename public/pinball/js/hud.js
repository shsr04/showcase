/** The instrument panel and the big shouts across the table. */
import { CHAIN_SECONDS, HYPER_SECONDS, MISSIONS, MISSION_SECONDS, TIERS } from "./rules.js";
import { FIRE, ICE, drawBlock, drawText, textWidth, wrap } from "./font.js";
import { TILES } from "./textures.js";

const WIDTH = 150;
const HEAT = ["#8ea2ae", "#35e0ff", "#9ee84a", "#ffd02e", "#ff6a20", "#ff50d0"];

/** Text as a small canvas for use in the page. */
export function pixelText(text, scale = 1, color = "#c8d6d8", block = false) {
  const canvas = document.createElement("canvas");
  canvas.width = textWidth(text, scale) + scale + 4;
  canvas.height = 8 * scale + 4;
  const c = canvas.getContext("2d");
  if (block) drawBlock(c, text, 1, 1, color, scale);
  else drawText(c, text, 1, 1, color, scale);
  canvas.style.width = `calc(var(--px) * ${canvas.width})`;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", text);
  return canvas;
}

export class Hud {
  constructor(canvas, shoutBox, live) {
    Object.assign(this, { canvas, shoutBox, live, c: canvas.getContext("2d"), tile: TILES.tech() });
  }

  /** Chooses the pixel size and returns the screen space that the panel covers. */
  resize(width, height) {
    this.wide = width > height * 0.95;
    this.px = this.wide ? Math.max(1, Math.floor((height / 322) * 2) / 2) : width / 200;
    this.w = this.wide ? WIDTH : 200;
    this.h = this.wide ? Math.ceil(height / this.px) : 62;
    [this.canvas.width, this.canvas.height] = [this.w, this.h];
    this.canvas.style.width = `${this.w * this.px}px`;
    this.canvas.style.height = `${this.h * this.px}px`;
    document.documentElement.style.setProperty("--px", `${Math.max(1.5, Math.min(this.px, width / 230))}px`);
    const covered = this.wide ? { right: this.w * this.px, top: 0 } : { right: 0, top: this.h * this.px };
    this.shoutBox.style.left = `${(width - covered.right) / 2}px`;
    this.shoutBox.style.top = `${covered.top + (height - covered.top) * 0.42}px`;
    this.room = (width - covered.right) / (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--px")) || 2);
    this.back = document.createElement("canvas");
    [this.back.width, this.back.height] = [this.w, this.h];
    const c = this.back.getContext("2d");
    c.fillStyle = c.createPattern(this.tile, "repeat");
    c.fillRect(0, 0, this.w, this.h);
    this.frame(c, 0, 0, this.w, this.h, true);
    return covered;
  }

  frame(c, x, y, w, h, raised) {
    c.fillStyle = raised ? "#8ea2ae" : "#0c1018";
    c.fillRect(x, y, w, 1);
    c.fillRect(x, y, 1, h);
    c.fillStyle = raised ? "#0c1018" : "#8ea2ae";
    c.fillRect(x, y + h - 1, w, 1);
    c.fillRect(x + w - 1, y, 1, h);
  }

  box(x, y, w, h) {
    this.c.fillStyle = "#080614";
    this.c.fillRect(x, y, w, h);
    this.frame(this.c, x, y, w, h, false);
  }

  bar(x, y, w, h, value, color) {
    this.box(x, y, w, h);
    this.c.fillStyle = color;
    const filled = Math.round((w - 4) * Math.max(0, Math.min(1, value)));
    for (let i = 0; i < filled; i += 4) this.c.fillRect(x + 2 + i, y + 2, Math.min(3, filled - i), h - 4);
  }

  draw(game, score, time) {
    const { c, w } = this;
    c.drawImage(this.back, 0, 0);
    const digits = score.toLocaleString("en-US");
    const heat = HEAT[game.tier];
    const status = game.status();
    if (this.live.textContent !== status) this.live.textContent = status;
    const blink = time % 0.4 < 0.2;
    if (!this.wide) {
      this.box(4, 4, w - 8, 20);
      const s = textWidth(digits, 2) > w - 16 ? 1 : 2;
      drawText(c, digits, w - 8 - textWidth(digits, s), 7, FIRE, s);
      drawText(c, `X${game.times}`, 6, 29, heat, 2);
      this.bar(60, 28, w - 64, 7, game.chainLeft / CHAIN_SECONDS, heat);
      this.bar(60, 37, w - 64, 7, game.hyper > 0 ? game.hyper / HYPER_SECONDS : game.heat, "#ff50d0");
      drawText(c, status.slice(0, 32), 5, 50, "#ffb43a");
      return;
    }
    drawBlock(c, "WARP", 14, 8, FIRE, 3);
    drawBlock(c, "RIOT", 62, 32, ICE, 3);

    this.box(6, 62, w - 12, 21);
    const s = textWidth(digits, 2) > w - 20 ? 1 : 2;
    drawText(c, digits, w - 10 - textWidth(digits, s), s === 2 ? 66 : 69, FIRE, s);

    this.box(6, 87, w - 12, 48);
    const times = `X${game.times}`;
    drawBlock(c, times, 11, 92, game.hyper > 0 && blink ? "#ffffff" : heat, times.length > 4 ? 2 : 3);
    drawText(c, "Chain", w - 12 - textWidth("Chain"), 92, "#607489");
    drawText(c, String(game.chain), w - 12 - textWidth(String(game.chain), 2), 102, heat, 2);
    drawText(c, TIERS[game.tier].name, 11, 118, heat);
    this.bar(9, 127, w - 18, 6, game.chainLeft / CHAIN_SECONDS, heat);

    this.box(4, 137, w - 8, 13);
    this.box(4, 200, w - 8, 98);
    drawText(c, game.hyper > 0 ? `Hyper ${Math.ceil(game.hyper)}` : "Hyperdrive", 8, 140, blink && game.hyper > 0 ? "#ffffff" : "#ff80e4");
    this.bar(72, 139, w - 78, 9, game.hyper > 0 ? game.hyper / HYPER_SECONDS : game.heat, "#ff50d0");

    this.box(6, 152, w - 12, 46);
    wrap(status, 21).slice(0, 4).forEach((line, i) => drawText(c, line, 11, 157 + i * 10, "#ffb43a"));

    MISSIONS.forEach((m, i) => {
      const now = game.mission?.id === m.id;
      const y = 204 + i * 11;
      c.fillStyle = game.done.has(m.id) ? "#9ee84a" : now && blink ? "#ffb43a" : "#1a2130";
      c.fillRect(8, y, 7, 7);
      drawText(c, m.name, 20, y, now ? "#fff3b0" : game.done.has(m.id) ? "#9ee84a" : "#8ea2ae");
      if (now) drawText(c, `${m.need - game.mission.have}`, w - 10 - textWidth(`${m.need - game.mission.have}`), y, "#ffb43a");
    });
    this.bar(6, 261, w - 12, 7, game.mission ? game.mission.left / MISSION_SECONDS : 0, "#ffb43a");

    const active = [["lowgrav", "Low grav"], ["fire", "Fire"], ["slow", "Slow"]].filter(([id]) => game.effects[id] > 0)
      .map(([id, name]) => `${name} ${Math.ceil(game.effects[id])}`);
    drawText(c, active.slice(0, 2).join(" ") || `Novas lv ${game.novaLevel}`, 8, 274, active.length ? "#ff8c4c" : "#7cecff");
    drawText(c, `Ball ${Math.max(1, game.ball)}/3`, 8, 286, "#c8d6d8");
    const bonus = `Bonus x${game.bonusTimes}`;
    drawText(c, bonus, w - 8 - textWidth(bonus), 286, "#f8c8f8");
    if (this.h > 315) {
      this.box(4, 301, w - 8, 13);
      drawText(c, "Esc: menu", 8, 304, "#8ea2ae");
    }
  }

  shout({ text, size = 2, detail = "" }) {
    const node = document.createElement("div");
    const fit = (t, wanted) => Math.max(1, Math.min(wanted, Math.floor((this.room - 20) / (t.length * 6))));
    node.append(pixelText(text, fit(text, size + 1), size > 2 ? FIRE : ICE, true));
    if (detail) node.append(pixelText(detail, fit(detail, 2), "#ffffff", true));
    // Note: only the newest shout stays, so the table remains readable.
    this.shoutBox.replaceChildren(node);
    node.addEventListener("animationend", () => node.remove());
  }
}
