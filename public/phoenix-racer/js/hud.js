import { forwardSpeed } from "./sim/car.js";
import { drawPlate, font, measure, sprites, write } from "./ui/sprites.js";
import { pixelSize } from "./ui/labels.js";

export function formatTime(t) {
  if (t === null || t === undefined || !Number.isFinite(t)) return "-:--.--";
  const cents = Math.round(t * 100);
  const s = Math.floor(cents / 100);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.${String(cents % 100).padStart(2, "0")}`;
}

/** Draws a hard-edged track outline that fits its canvas and returns the projection. */
export function drawMap(canvas, track, color, width) {
  const g = canvas.getContext("2d", { willReadFrequently: true });
  const xs = track.samples.map((m) => m.p[0]);
  const zs = track.samples.map((m) => m.p[2]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const k = Math.min((canvas.width - 12) / (x1 - x0), (canvas.height - 12) / (z1 - z0));
  // Note: X is mirrored, so the map matches what the driver sees when heading up.
  const to = (p) => [canvas.width / 2 - (p[0] - (x0 + x1) / 2) * k, canvas.height / 2 - (p[2] - (z0 + z1) / 2) * k];
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.lineJoin = "round";
  for (const [ink, wide] of [["#07060a", width + 2], [color, width]]) {
    g.lineWidth = wide;
    g.strokeStyle = ink;
    g.beginPath();
    track.samples.forEach((m, i) => {
      if (i % 4 === 0) g.lineTo(...to(m.p));
    });
    g.closePath();
    g.stroke();
    const image = g.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = image.data[i] > 110 ? 255 : 0;
    g.putImageData(image, 0, 0);
  }
  return to;
}

/** The race display, drawn from sprites on its own low-res layer. */
export function createHud(canvas, live) {
  const g = canvas.getContext("2d");
  const base = document.createElement("canvas");
  const boxes = {};
  let to = null;
  let mapped = "";
  let message = "";
  let until = 0;
  const say = (text) => {
    if (live.textContent !== text) live.textContent = text;
  };

  function gauge(x, y, cells, value, sprite) {
    const { off } = sprites().cells;
    const lit = Math.ceil(value * cells - 0.02);
    for (let i = 0; i < cells; i++) g.drawImage(i < lit ? sprite : off, x + i * 6, y);
  }
  function frame(name, x, y, w, h) {
    boxes[name] = [x, y, w, h];
    drawPlate(g, sprites().frame, x, y, w, h);
  }
  function middle(names, text, y) {
    const name = names.find((n) => measure(n, text) < canvas.width - 12) ?? names[names.length - 1];
    write(g, name, text, canvas.width / 2, y, "center");
  }

  return {
    /** Areas in CSS pixels, so a check can look for overlaps. */
    boxes: () => Object.entries(boxes).map(([name, b]) => ({ name, box: b.map((v) => v * pixelSize()) })),
    note(text, seconds = 1.6) {
      message = text;
      until = performance.now() + seconds * 1000;
      say(text);
    },
    update(race, best) {
      const px = pixelSize();
      const [W, H] = [Math.floor(innerWidth / px), Math.floor(innerHeight / px)];
      if (canvas.width !== W || canvas.height !== H) [canvas.width, canvas.height] = [W, H];
      canvas.style.width = `${W * px}px`;
      canvas.style.height = `${H * px}px`;
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, W, H);
      const { player, track } = race;
      const { cells, dots } = sprites();
      const touch = matchMedia("(pointer: coarse)").matches;
      const tight = W < 340;
      const trial = race.mode === "trial";
      const { laps } = track.data;

      const digit = tight ? "placeSmall" : "place";
      if (!trial) {
        const w = tight ? 62 : 92;
        frame("place", 6, 6, w, font(digit).height + 8);
        const wide = write(g, digit, String(race.order.indexOf(player) + 1), 14, 12);
        write(g, "label", `/${race.cars.length}`, 14 + wide + (tight ? 9 : 14), font(digit).height - 6);
      }

      const clock = tight ? "label" : "head";
      const tw = tight ? 92 : 116;
      const th = font(clock).height + 34;
      frame("times", W - tw - 6, 6, tw, th);
      const right = W - 16;
      write(g, "text", trial ? `Lap ${player.lap + 1}` : `Lap ${Math.min(player.lap + 1, laps)}/${laps}`, right, 13, "right");
      write(g, clock, formatTime(race.phase === "grid" ? 0 : race.clock - player.lapStart), right, 24, "right");
      write(g, "hot", `Best ${formatTime(best)}`, right, th - 7, "right");

      const [mw, mh] = tight ? [66, 54] : [98, 78];
      const [mx, my] = [6, touch ? font(digit).height + 20 : H - mh - 6];
      if (mapped !== `${race.trackId} ${mw}`) {
        [base.width, base.height] = [mw - 6, mh - 6];
        to = drawMap(base, track, "#8fa2b2", 2);
        mapped = `${race.trackId} ${mw}`;
      }
      frame("map", mx, my, mw, mh);
      g.drawImage(base, mx + 3, my + 3);
      for (const car of [...race.cars.filter((c) => c !== player && !c.gone), player]) {
        const [x, y] = to(car.p);
        const sprite = car === player ? dots.you : dots.rival;
        g.drawImage(sprite, Math.round(mx + 3 + x - sprite.width / 2), Math.round(my + 3 + y - sprite.height / 2));
      }

      const speed = String(Math.max(0, Math.round(Math.abs(forwardSpeed(player)) * 3.6)));
      const numbers = tight ? "digitsSmall" : "digits";
      const count = tight ? 7 : 16;
      const sw = tight ? 86 : 150;
      const sh = font(numbers).height + 38;
      const sx = W - sw - 6;
      const sy = H - sh - 6 - (touch ? Math.ceil(112 / px) : 0);
      frame("speed", sx, sy, sw, sh);
      write(g, numbers, speed, W - 34, sy + 9, "right");
      write(g, "dim", "km/h", W - 13, sy + font(numbers).height - 1, "right");
      const bars = sy + font(numbers).height + 11;
      const left = W - 14 - count * 6;
      write(g, "text", "Turbo", left - 5, bars + 1, "right");
      gauge(left, bars, count, player.turbo, player.burning || player.drafting ? cells.burn : cells.heat);
      write(g, "text", "Hull", left - 5, bars + 13, "right");
      gauge(left, bars + 12, count, 1 - player.damage, player.healing ? cells.heal : player.damage > 0.6 ? cells.bad : cells.hull);

      const top = Math.round(H * (touch ? 0.32 : 0.2));
      if (race.phase === "grid") middle(["count"], String(Math.ceil(race.countdown)), top);
      else if (race.phase === "racing" && race.clock < 0.9) middle(["count"], "Go", top);
      if (player.wrongWay) middle(["headRed", "head"], "Wrong way", top);
      if (performance.now() < until) middle(["head", "label"], message, top - 34);
    },
  };
}
