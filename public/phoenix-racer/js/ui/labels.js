import { font, measure, sprites, write } from "./sprites.js";

const LINES = 480;
const COLUMNS = 300;

/** Size of one interface pixel in CSS pixels. Whole device pixels keep it crisp. */
export function pixelSize() {
  const screen = devicePixelRatio || 1;
  const least = matchMedia("(pointer: coarse)").matches ? Math.ceil(screen * 1.3) : 1;
  return Math.max(least, Math.round(screen * Math.min(innerHeight / LINES, innerWidth / COLUMNS))) / screen;
}

const shown = new WeakMap();

/** Shows text as glyph sprites, one image per word. The real text stays for screen readers. */
export function label(node, text, name = node.dataset.font ?? "text") {
  const stamp = `${name}|${text}`;
  if (shown.get(node) === stamp) return node;
  shown.set(node, stamp);
  node.classList.add("sprite-text");
  const spoken = document.createElement("span");
  spoken.className = "spoken";
  spoken.textContent = text;
  const words = text.split(" ").filter(Boolean).map((word) => {
    const canvas = document.createElement("canvas");
    canvas.width = measure(name, word) + 4 + Math.ceil(font(name).height * 0.22);
    canvas.height = font(name).height;
    canvas.style.setProperty("--w", canvas.width);
    canvas.style.setProperty("--h", canvas.height);
    canvas.setAttribute("aria-hidden", "true");
    write(canvas.getContext("2d"), name, word, 2, 2);
    return canvas;
  });
  node.replaceChildren(spoken, ...words);
  return node;
}

/** Hands the sprites to the style sheet and turns all marked text into glyphs. */
export function dressPage() {
  const root = document.documentElement;
  const size = () => {
    const px = pixelSize();
    const [w, h] = [innerWidth / px, innerHeight / px];
    root.style.setProperty("--px", `${px}px`);
    root.classList.toggle("is-low", h < 340);
    root.classList.toggle("is-narrow", w < 360);
    const title = document.querySelector("h1");
    label(title, title.textContent.trim() || "PHOENIX RACER", w < 360 ? "titleSmall" : "title");
    root.classList.toggle("is-tall", h >= 420 && w >= 640);
  };
  size();
  addEventListener("resize", size);
  for (const [name, sprite] of Object.entries(sprites())) {
    if (sprite instanceof HTMLCanvasElement) root.style.setProperty(`--${name}`, `url(${sprite.toDataURL()})`);
  }
  for (const node of document.querySelectorAll("[data-font]")) label(node, node.textContent.trim().replace(/\s+/g, " "));
}
