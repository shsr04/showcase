/** Checks the diskette drawers on the start page in headless Chromium, without a listening port. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const ROOT = new URL("../public/", import.meta.url).pathname;
const OUT = new URL("../output/drawers/", import.meta.url).pathname;
const FONT_DIR = join(tmpdir(), "drawers-fonts");
const ORIGIN = "http://showcase.test";
const FONTS = ["fonts.googleapis.com", "fonts.gstatic.com"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const SIZES = [[1440, 900], [1366, 768], [1024, 768], [800, 1000], [390, 844]];
const SWEEP = [
  [1920, 950], [1536, 730], [1440, 780], [1366, 650], [1280, 800], [1280, 720], [1280, 650], [1200, 800],
  [1100, 700], [1024, 700], [1000, 760], [960, 700], [900, 1000], [900, 700], [899, 1000], [700, 1000],
];
const LANES = Math.max(1, Math.min(5, Math.floor(availableParallelism() / 4)));
const fontCache = new Map();

async function findPlaywright() {
  const base = join(homedir(), ".npm/_npx");
  for (const dir of await readdir(base)) {
    try {
      return createRequire(join(base, dir, "node_modules/"))("playwright");
    } catch {
      continue;
    }
  }
  throw new Error("Playwright was not found in the npx cache.");
}

/** Loads a web font file once and keeps it on disk, because titles are measured with the real fonts. */
async function loadFont(route) {
  const file = join(FONT_DIR, createHash("sha1").update(route.request().url()).digest("hex"));
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    const answer = await route.fetch({ timeout: 6000 });
    const font = { contentType: answer.headers()["content-type"], body: (await answer.body()).toString("base64") };
    if (answer.ok()) await writeFile(file, JSON.stringify(font));
    return font;
  }
}

async function serveFont(route) {
  const url = route.request().url();
  if (!fontCache.has(url)) {
    fontCache.set(url, loadFont(route).catch(() => {
      console.log(`note  web font not reachable, using a fallback: ${url.slice(0, 60)}`);
      return { contentType: "text/css", body: "" };
    }));
  }
  const { contentType, body } = await fontCache.get(url);
  return route.fulfill({ contentType, body: Buffer.from(body, "base64"), headers: { "access-control-allow-origin": "*" } });
}

async function serve(route) {
  const url = new URL(route.request().url());
  if (FONTS.includes(url.hostname)) return serveFont(route);
  if (url.origin !== ORIGIN) return route.abort();
  if (url.pathname !== "/" && !extname(url.pathname)) {
    return route.fulfill({ contentType: "text/html", body: "<title>game</title>" });
  }
  const path = normalize(join(ROOT, url.pathname === "/" ? "index.html" : url.pathname));
  if (!path.startsWith(ROOT)) return route.abort();
  try {
    return await route.fulfill({ contentType: TYPES[extname(path)] ?? "application/octet-stream", body: await readFile(path) });
  } catch {
    return route.fulfill({ status: url.pathname.endsWith("favicon.ico") ? 204 : 404 });
  }
}

const idle = (page) => page.waitForSelector("#desk.is-ready:not(.is-busy)", { state: "attached", timeout: 20000 });
const tab = (page, n) => page.getByRole("tab", { name: `Drawer ${n}`, exact: true });
const visibleTitles = (page) => page.$$eval(".diskette", (els) => els.filter((e) => e.checkVisibility()).map((e) => e.dataset.title));

async function choose(page, n) {
  await tab(page, n).click();
  await idle(page);
}

/** Returns every layout problem of the open drawer as text. */
const layoutProblems = (page) => page.evaluate(() => {
  const problems = [];
  const reader = document.getElementById("reader").getBoundingClientRect();
  const doc = document.documentElement;
  if (doc.scrollWidth > doc.clientWidth) problems.push(`page scrolls sideways: ${doc.scrollWidth} > ${doc.clientWidth}`);
  if (reader.top < 0 || reader.bottom > innerHeight) problems.push(`reader off screen: ${reader.top}..${reader.bottom}`);
  for (const disk of document.querySelectorAll(".diskette")) {
    if (!disk.checkVisibility()) continue;
    const name = disk.dataset.title;
    const r = disk.getBoundingClientRect();
    if (r.left < reader.right && r.right > reader.left && r.top < reader.bottom && r.bottom > reader.top) problems.push(`${name} overlaps the reader`);
    if (r.left < 0 || r.right > doc.clientWidth || r.top < 0) problems.push(`${name} leaves the page`);
    const range = document.createRange();
    range.selectNodeContents(disk.querySelector("strong"));
    if (range.getClientRects().length > name.split(" ").length) problems.push(`title of ${name} breaks inside a word`);
    for (const line of range.getClientRects()) {
      for (const part of [0.05, 0.5, 0.95]) {
        const hit = document.elementFromPoint(line.left + line.width * part, line.top + line.height / 2);
        if (hit?.closest(".diskette") !== disk) problems.push(`title of ${name} is covered at ${part} by ${hit?.closest(".diskette")?.dataset.title ?? hit?.className}`);
      }
    }
  }
  return problems;
});

const cases = {
  async "three drawers, the first one open"({ page }) {
    assert.deepEqual(await page.getByRole("tab").evaluateAll((t) => t.map((e) => e.getAttribute("aria-label"))), ["Drawer I", "Drawer II", "Drawer III"]);
    assert.equal(await tab(page, "I").getAttribute("aria-selected"), "true");
    assert.equal((await visibleTitles(page)).length, 8);
  },
  async "each drawer shows its own diskettes and the last one is remembered"({ page }) {
    const first = await visibleTitles(page);
    await choose(page, "II");
    const second = await visibleTitles(page);
    assert.equal(second.length, 8);
    assert.ok(second.every((t) => !first.includes(t)));
    await choose(page, "III");
    const third = await visibleTitles(page);
    assert.equal(third.length, 7);
    assert.ok(third.includes("PHOENIX RACER"));
    assert.ok(third.includes("Seafarer"));
    assert.equal(await page.getAttribute('.diskette[data-title="PHOENIX RACER"]', "href"), "./phoenix-racer/");
    await page.reload();
    await idle(page);
    assert.deepEqual(await visibleTitles(page), third);
  },
  async "number keys switch, but not with Ctrl"({ page }) {
    await page.keyboard.press("2");
    await idle(page);
    assert.equal(await tab(page, "II").getAttribute("aria-selected"), "true");
    await page.keyboard.press("Control+1");
    await page.keyboard.press("9");
    assert.equal(await tab(page, "II").getAttribute("aria-selected"), "true");
  },
  async "arrow keys move between the drawers"({ page }) {
    await tab(page, "I").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Drawer II");
    await page.keyboard.press("Enter");
    await idle(page);
    assert.equal(await tab(page, "II").getAttribute("aria-selected"), "true");
  },
  async "nothing switches during a drag"({ page }) {
    const before = await visibleTitles(page);
    await page.locator(".diskette:visible").first().hover();
    await page.mouse.down();
    await page.keyboard.press("2");
    await page.waitForTimeout(200);
    assert.deepEqual(await visibleTitles(page), before);
    await page.mouse.up();
  },
  async "fast clicks end on the last choice"({ page }) {
    await page.evaluate(() => {
      const tabs = document.querySelectorAll("[role=tab]");
      tabs[1].click();
      tabs[2].click();
    });
    await idle(page);
    assert.equal((await visibleTitles(page)).length, 7);
    assert.equal(await page.locator('[role=tab][aria-selected="true"]').count(), 1);
  },
  async "focus moves to the new drawer's button"({ page }) {
    await page.locator(".diskette:visible").nth(2).focus();
    await page.keyboard.press("2");
    await idle(page);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Drawer II");
  },
  async "Tab never reaches a closed drawer's diskette"({ page }) {
    const open = await visibleTitles(page);
    const reached = [];
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Tab");
      reached.push(await page.evaluate(() => document.activeElement.dataset.title));
    }
    const titles = [...new Set(reached.filter(Boolean))];
    assert.deepEqual(titles.sort(), open.sort());
  },
  async "the spread follows a window resize"({ page }) {
    await choose(page, "II");
    await page.setViewportSize({ width: 800, height: 1000 });
    const end = Date.now() + 3000;
    let problems;
    do {
      await page.waitForTimeout(150);
      problems = await layoutProblems(page);
    } while (problems.length && Date.now() < end);
    assert.deepEqual(problems, []);
  },
  async "dragging a diskette into the reader opens the game"({ page }) {
    const disk = await page.locator(".diskette:visible").first();
    const href = await disk.evaluate((e) => e.href);
    const reader = await page.locator("#reader").boundingBox();
    await disk.hover();
    await page.mouse.down();
    await page.mouse.move(reader.x + reader.width / 2, reader.y + reader.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForURL(href, { timeout: 20000 });
  },
  async "Enter opens the game"({ page }) {
    const disk = page.locator(".diskette:visible").nth(1);
    const href = await disk.evaluate((e) => e.href);
    await disk.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(href, { timeout: 20000 });
  },
};

/** Samples the desk canvas on a small grid as [r, g, b, a] values. */
const deskPixels = (page) => page.evaluate(() => {
  const source = document.getElementById("deskCanvas");
  const copy = new OffscreenCanvas(150, 24);
  const context = copy.getContext("2d");
  context.drawImage(source, 0, 0, 150, 24);
  return [...context.getImageData(0, 0, 150, 24).data];
});
const modelled = (page) => page.waitForSelector("#desk.is-modelled", { timeout: 20000 });

const model = {
  async "the desk is modelled and the buttons sit on the drawer fronts"({ page }) {
    await modelled(page);
    const spots = await page.evaluate(() => {
      const canvas = document.getElementById("deskCanvas");
      const box = canvas.getBoundingClientRect();
      const copy = new OffscreenCanvas(canvas.width, canvas.height);
      const context = copy.getContext("2d");
      context.drawImage(canvas, 0, 0);
      const alpha = (x, y) => context.getImageData((x - box.left) / box.width * canvas.width, (y - box.top) / box.height * canvas.height, 1, 1).data[3];
      return [...document.querySelectorAll("[role=tab]")].map((tab) => {
        const r = tab.getBoundingClientRect();
        const dx = r.width * 0.06;
        const dy = r.height * 0.12;
        return {
          width: r.width, height: r.height, left: r.left, right: r.right,
          corners: [[r.left + dx, r.top + dy], [r.right - dx, r.top + dy], [r.left + dx, r.bottom - dy], [r.right - dx, r.bottom - dy]].map(([x, y]) => alpha(x, y)),
        };
      });
    });
    assert.equal(spots.length, 3);
    for (const spot of spots) {
      assert.ok(spot.width > 200 && spot.height > 50, JSON.stringify(spot));
      assert.ok(spot.corners.every((a) => a > 240), JSON.stringify(spot));
    }
    assert.ok(spots[0].right <= spots[1].left + 12 && spots[1].right <= spots[2].left + 12);
  },
  async "an opened drawer changes the picture where it stands"({ page }) {
    await modelled(page);
    const before = await deskPixels(page);
    await choose(page, "III");
    const after = await deskPixels(page);
    const change = (from, to) => {
      let sum = 0;
      for (let y = 0; y < 24; y++) for (let x = from; x < to; x++) for (let c = 0; c < 4; c++) sum += Math.abs(before[(y * 150 + x) * 4 + c] - after[(y * 150 + x) * 4 + c]);
      return sum / ((to - from) * 24 * 4);
    };
    assert.ok(change(105, 145) > 12, `drawer III changed by ${change(105, 145)}`);
    assert.ok(change(5, 45) > 12, `drawer I changed by ${change(5, 45)}`);
    assert.ok(change(60, 90) < 8, `drawer II changed by ${change(60, 90)}`);
  },
  async "the desk draws nothing while idle"({ page }) {
    await modelled(page);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(700);
    const draws = () => page.evaluate(() => window.deskDraws);
    const before = await draws();
    assert.ok(before > 0);
    await page.waitForTimeout(1000);
    assert.equal(await draws(), before);
  },
  async "a lost WebGL context brings the plain buttons back"({ page }) {
    await modelled(page);
    await page.evaluate(() => window.deskGl.getExtension("WEBGL_lose_context").loseContext());
    await page.waitForSelector("#desk:not(.is-modelled)");
    await choose(page, "II");
    assert.equal((await visibleTitles(page)).length, 8);
    assert.ok((await tab(page, "II").boundingBox()).height > 40);
  },
};

const watchDesk = (page) => page.addInitScript(() => {
  window.deskDraws = 0;
  for (const name of ["drawElements", "drawArrays"]) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) {
      if (this.canvas.id === "deskCanvas") {
        window.deskDraws += 1;
        window.deskGl = this;
      }
      return draw.apply(this, args);
    };
  }
});
const withoutWebgl = (page) => page.addInitScript(() => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    return type.startsWith("webgl") ? null : getContext.call(this, type, ...args);
  };
});
const withoutLibrary = (page) => page.route("**/vendor/three.*", (route) => route.fulfill({ status: 404 }));

const reduced = {
  async "reduced motion switches at once"({ page }) {
    const moving = await page.evaluate(async () => {
      document.querySelectorAll("[role=tab]")[1].click();
      await new Promise((done) => setTimeout(done, 100));
      return document.querySelector("#desk").classList.contains("is-busy")
        || [...document.querySelectorAll(".diskette")].some((e) => e.checkVisibility() && e.getAnimations().length > 0);
    });
    assert.equal(moving, false);
    assert.equal(await tab(page, "II").getAttribute("aria-selected"), "true");
  },
};

const { chromium } = await findPlaywright();
const args = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const launch = (options) => chromium.launch(options).catch(() => chromium.launch({ ...options, executablePath: "/usr/bin/google-chrome" }));
// Note: One browser per lane, because pages of one browser share a single graphics process.
const browsers = await Promise.all(Array.from({ length: LANES }, () => launch({ args })));
await mkdir(OUT, { recursive: true });
await mkdir(FONT_DIR, { recursive: true });
let failed = 0;

/** Runs in a browser of its own, because Playwright turns the back/forward cache off by default. */
const back = {
  async "the page works again after a game and the Back button"({ page }) {
    await page.evaluate(() => addEventListener("pageshow", (event) => { window.restored = event.persisted; }));
    const disk = page.locator(".diskette:visible").first();
    const href = await disk.evaluate((e) => e.href);
    await disk.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(href);
    await page.goBack({ waitUntil: "commit" });
    await page.waitForFunction(() => window.restored !== undefined);
    assert.equal(await page.evaluate(() => window.restored), true, "the page did not come from the cache");
    assert.equal(await page.locator("#reader.is-loading, body.launch-flash, body.warp-active").count(), 0);
    assert.match(await page.locator("#reader").innerText(), /no disk/i);
    await choose(page, "II");
    assert.equal((await visibleTitles(page)).length, 8);
    await page.locator(".diskette:visible").first().focus();
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname !== "/");
  },
};

async function check(browser, name, run, options = {}, prepare = async () => {}, expected = null) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  const warnings = [];
  page.on("console", (m) => (m.type() === "error" ? errors : m.type() === "warning" ? warnings : []).push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", serve);
  // Note: The full-screen background is not tested here and starves the software renderer.
  await page.addInitScript(() => {
    const draw = WebGLRenderingContext.prototype.drawArrays;
    WebGLRenderingContext.prototype.drawArrays = function (...args) {
      if (this.canvas.id !== "bgCanvas") draw.apply(this, args);
    };
  });
  await prepare(page);
  try {
    await page.goto(`${ORIGIN}/`);
    await idle(page);
    await run({ page });
    assert.deepEqual(errors.filter((text) => !expected?.test(text)), []);
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${error.message.split("\n").slice(0, 90).join("\n      ")}${errors.length ? `\n      console: ${errors.slice(0, 3)}` : ""}${warnings.length ? `\n      warnings: ${[...new Set(warnings)].slice(0, 4).join("\n        ").slice(0, 900)}` : ""}`);
  }
  await context.close();
}

const only = process.argv[2];
const wanted = (name) => !only || name.includes(only);

const jobs = [];
const SMALL = { viewport: { width: 1000, height: 760 } };
for (const plain of [false, true]) for (const [width, height] of SIZES) {
  jobs.push([`layout at ${width}x${height}${plain ? " without WebGL" : ""}`, async ({ page }) => {
    const problems = [];
    for (const n of ["I", "II", "III"]) {
      if (!plain) await modelled(page);
      await choose(page, n);
      await page.mouse.move(2, 2);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${OUT}${width}x${height}-${n}${plain ? "-plain" : ""}.png` });
      problems.push(...(await layoutProblems(page)).map((p) => `${n}: ${p}`));
    }
    assert.deepEqual(problems, []);
  }, { viewport: { width, height } }, plain ? withoutWebgl : undefined]);
}

// Note: Reduced motion switches at once, so many sizes fit into one short case.
for (const part of [0, 1]) {
  jobs.push([`titles stay readable in many window sizes, part ${part + 1}`, async ({ page }) => {
    const problems = [];
    for (const [width, height] of SWEEP.filter((_, i) => i % 2 === part)) {
      await page.setViewportSize({ width, height });
      for (const n of ["I", "II", "III"]) {
        await choose(page, n);
        await page.mouse.move(2, 2);
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${OUT}sweep-${width}x${height}-${n}.png` });
        problems.push(...(await layoutProblems(page)).map((p) => `${width}x${height} ${n}: ${p}`));
      }
    }
    assert.deepEqual(problems, []);
  }, { reducedMotion: "reduce" }, withoutWebgl]);
}
for (const [name, run] of Object.entries(model)) jobs.push([name, run, {}, watchDesk]);
for (const [name, run] of Object.entries(cases)) {
  jobs.push([name, run, name.includes("resize") ? {} : SMALL]);
  jobs.push([`${name} without WebGL`, run, {}, withoutWebgl]);
}
for (const name of Object.keys(cases).slice(0, 2)) {
  jobs.push([`${name} when the 3D library is missing`, cases[name], SMALL, withoutLibrary, /404/]);
}

const queue = jobs.filter(([name]) => wanted(name));
await Promise.all(browsers.map(async (browser) => {
  while (queue.length) await check(browser, ...queue.shift());
}));
for (const [name, run] of Object.entries(back)) if (wanted(name)) {
  const browser = await launch({ args, ignoreDefaultArgs: ["--disable-back-forward-cache"] });
  await check(browser, name, run, SMALL, withoutWebgl);
  await browser.close();
}
// Note: Measures time, so it runs alone.
for (const [name, run] of Object.entries(reduced)) if (wanted(name)) await check(browsers[0], name, run, { reducedMotion: "reduce" });

await Promise.all(browsers.map((browser) => browser.close()));
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
