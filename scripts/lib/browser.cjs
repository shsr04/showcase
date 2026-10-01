// Note: browser launch, page serving from disk (no TCP listener), readiness, settling and the in-page stepper.
const fs = require('fs');
const path = require('path');
const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');
const evidence = require('./evidence.cjs');
const PAGE_INIT = require('./page-init.cjs');

const ARGS = ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
// Note: a localhost origin (intercepted by the route below, nothing listens) keeps the page a secure context like the old probes on localhost:8788.
exports.ORIGIN = process.env.GUIDED_FAST_ORIGIN || 'http://localhost:48999';
exports.WALK_QUERY = 'autostart=1&skipIntro=1&nosound=1&quality=low';

exports.launch = () => chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ARGS });

// Note: /endurance/ is the bundle under test (GUIDED_BUNDLE or the worktree file); other paths come from public/ like the static server.
async function route(context, bundle) {
  const pub = path.join(evidence.REPO, 'public');
  await context.route(exports.ORIGIN + '/**', (r) => {
    const url = new URL(r.request().url());
    if (url.pathname === '/endurance/' || url.pathname === '/endurance/index.html') return r.fulfill({ path: bundle, contentType: 'text/html', headers: { 'cache-control': 'no-store' } });
    const file = url.pathname.startsWith('/endurance/js/') ? path.resolve(path.dirname(bundle), '.' + decodeURIComponent(url.pathname.slice('/endurance'.length))) : path.join(pub, decodeURIComponent(url.pathname));
    if ((file.startsWith(pub + path.sep) || file.startsWith(path.resolve(path.dirname(bundle)) + path.sep)) && fs.existsSync(file) && fs.statSync(file).isFile()) return r.fulfill({ path: file });
    return r.fulfill({ status: 404, body: '' });
  });
}

// Note: opens a new context and page, installs the instrumentation, optionally seeds localStorage with a saved run, loads and waits for Ready.
// Note: recipe = { query, viewport, manualAtReady, storage: {key: value}, bundle, timeout, initScripts }.
// Note: without a browser argument the page gets its own browser: pages of one browser share one software-GL GPU process, which serialises their loads and renders.
exports.openPage = async (browser, recipe) => {
  const own = !browser;
  if (own) browser = await exports.launch();
  try { return Object.assign(await openIn(browser, recipe), { own, browser }); } catch (e) { if (own) await browser.close().catch(() => {}); throw e; }
};
exports.closePage = (pg) => (pg.own ? pg.browser.close() : pg.context.close()).catch(() => {});

async function openIn(browser, recipe) {
  const bundle = recipe.bundle || evidence.bundlePath();
  const storageState = recipe.storage ? { cookies: [], origins: [{ origin: exports.ORIGIN, localStorage: Object.entries(recipe.storage).map(([name, value]) => ({ name, value })) }] } : undefined;
  const context = await browser.newContext({ viewport: recipe.viewport || { width: 960, height: 540 }, storageState });
  await route(context, bundle);
  await context.addInitScript(PAGE_INIT, { manualAtReady: recipe.manualAtReady !== false });
  // Note: probe-specific init scripts run after PAGE_INIT, so they can wrap the Worker class it installed; recipe.initScripts = [{ fn, arg }].
  for (const s of recipe.initScripts || []) await context.addInitScript(s.fn, s.arg);
  const page = await context.newPage();
  // Note: navigation timeouts are raised from 30 s because loads run beside other loads; they are not assertions.
  page.setDefaultNavigationTimeout(recipe.timeout || 300000);
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  const t0 = Date.now();
  await page.goto(exports.ORIGIN + '/endurance/?' + (recipe.query === undefined ? exports.WALK_QUERY : recipe.query), { waitUntil: 'commit', timeout: recipe.timeout || 300000 });
  await exports.ready(page, recipe.timeout);
  return { context, page, errors, loadMs: Date.now() - t0, bundle, bundleSha: evidence.bundleSha(bundle) };
}

exports.ready = (page, timeout) => page.waitForFunction(() => document.body && document.body.classList.contains('ready'), null, { timeout: timeout || 300000, polling: 100 });

// Note: switches the page between unpaced stepping (game-time clock, worker barrier) and realtime pacing (wall clock, sleeps).
exports.setPace = (page, pace) => page.evaluate((pace) => { window.__fast.setVirtual(pace === 'unpaced'); window.__fast.pace = pace; return pace; }, pace);

// Note: advances n frames through __halcyon.step in 3-frame chunks, the same granularity as the walker; unpaced waits for the worker, realtime sleeps to the wall clock.
exports.STEP_SRC = `async (n) => {
  const X = window.__halcyon, F = window.__fast, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = F.realNow();
  let f = 0;
  while (f < n) {
    const k = Math.min(3, n - f);
    X.step(k); f += k;
    if (window.__walk) window.__walk.frames += k;
    if (F.pace === 'realtime') { const want = t0 + (f / 60) * 1000, now = F.realNow(); if (want > now) await sleep(want - now); }
    else await F.barrier();
  }
  return f;
}`;
exports.step = (page, n) => page.evaluate(`(${exports.STEP_SRC})(${+n})`);

// Note: replaces the old probes' 1.5 s wall-clock wait after Ready with 90 game frames through the same step path.
exports.settle = (page, frames) => exports.step(page, frames === undefined ? 90 : frames);
