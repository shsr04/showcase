// Note: H0 candidate probe: fresh start, debug=1, in-place Start new attempt, resume and view link, with worker-message and WebGL accounting.
const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

const evidence = require('./guided-evidence-lib.cjs');

const BASE = process.env.GUIDED_BASE || 'http://localhost:8788';
// Note: output is teed into the ledger evidence directory; GUIDED_LOG_NAME picks the stem (default guided-h0-start-run).
evidence.tee(process.env.GUIDED_LOG_NAME || 'guided-h0-start-run', process.env.GUIDED_LOG_NOTE);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };

// Note: installed before page scripts; counts worker creations, posted jump/advance seconds and WebGL texture creations.
const INSTRUMENT = () => {
  const probe = (window.__probe = { workers: 0, jumps: [], advances: [], textures: 0, programs: 0, marker: 'first-page' });
  const W = window.Worker;
  window.Worker = class extends W {
    constructor(...args) {
      super(...args);
      probe.workers++;
      const post = this.postMessage.bind(this);
      this.postMessage = (message, transfer) => {
        if (message && message.type === 'jump') probe.jumps.push(message.seconds);
        if (message && message.type === 'advance') probe.advances.push(message.dt);
        return post(message, transfer);
      };
    }
  };
  const tex = WebGL2RenderingContext.prototype.createTexture;
  WebGL2RenderingContext.prototype.createTexture = function (...a) { probe.textures++; return tex.apply(this, a); };
  const prog = WebGL2RenderingContext.prototype.createProgram;
  WebGL2RenderingContext.prototype.createProgram = function (...a) { probe.programs++; return prog.apply(this, a); };
};

async function launch() {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  await context.addInitScript(INSTRUMENT);
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('browser exception:', error.message));
  return { browser, context, page };
}
const ready = (page) => page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
const snap = (page) => page.evaluate(async () => {
  const R = H.C.R_FLOOR, SPORT = H.C.HOME_CORE.portal.theta * R, c = H.geo.toCyl(H.player.pos), w = await H.simThread.serialize().catch(() => null);
  return {
    t: +H.ops.clock.t.toFixed(2), workerT: w ? w.clock.t : null, clock: H.ops.clock.fmt(), fresh: !!H.ops.save.fresh, restored: !!H.ops.save.restored, started: H.app.started, mode: H.camera.mode,
    u: +(((c.theta * R) - SPORT)).toFixed(2), y: +c.y.toFixed(2), rho: +c.rho.toFixed(2), floorRho: H.C.HOME_CORE.floorRho, fwdY: +H.player.forward[1].toFixed(3),
    probe: JSON.parse(JSON.stringify(window.__probe)),
    impact: H.ops.cw.history ? H.ops.cw.history(50).filter((e) => e.code === 'IMPACT').length : null,
  };
});
const inCabin = (s) => Math.abs(s.u - -28) < 0.06 && Math.abs(s.y - 6.5) < 0.06 && Math.abs(s.rho - s.floorRho) < 0.6 && s.fwdY < -0.95;

// Note: seeded-incident signature read from the authoritative worker: caution history, hull feeder trip, radiator B damage; normal and debug=1 must match.
const incidentSignature = (page) => page.evaluate(async () => {
  const [history, active, breaker, radiator, linkB] = await Promise.all([
    H.simThread.read('cw.history', [100]), H.simThread.read('cw.active', []), H.simThread.read('power.breaker', ['power.cb.s4.hull']),
    H.simThread.read('damage.stateOf', ['thermal.radiator_b']), H.simThread.read('damage.stateOf', ['mod.link_b']),
  ]);
  return {
    history: history.map((e) => `${e.code}:${e.cls}:${e.t}`).sort(), active: active.map((a) => `${a.code}:${a.cls}:${a.t}`).sort(),
    breaker: { state: breaker.state, trips: breaker.trips, lastTrip: breaker.lastTrip }, radiator: { state: radiator.state, marks: radiator.marks.length }, linkB: linkB.state,
  };
});
const signatures = {};

async function scenarioFresh(label, query) {
  const { browser, page } = await launch();
  try {
    await page.goto(BASE + '/endurance/?' + query, { waitUntil: 'load' });
    await ready(page);
    const s = await snap(page);
    console.log(label, JSON.stringify(s));
    check(label + ': exactly one 301 s advance', s.probe.jumps.length === 1 && s.probe.jumps[0] === 301 && s.probe.advances.length === 0, s.probe);
    check(label + ': world time is 301 s in mirror and worker', s.t === 301 && s.workerT === 301, { t: s.t, workerT: s.workerT, clockText: s.clock });
    check(label + ': ship clock reads D214 10:05:01 (impact at 10:05, control one second later)', s.clock === 'D214 10:05:01', s.clock);
    check(label + ': player in C-09 (u=-28, y=6.5) aimed through the doorway toward y=4', inCabin(s), s);
    check(label + ': one simulation worker', s.probe.workers === 1, s.probe.workers);
    const sig = (signatures[label] = await incidentSignature(page));
    console.log(label + ' incident signature', JSON.stringify(sig));
    check(label + ': the seeded incident is present (IMPACT and TRIP cautions, hull feeder tripped once at 300 s, radiator B punctured)', sig.history.some((h) => h.startsWith('IMPACT:caution:300')) && sig.history.some((h) => h.startsWith('TRIP:caution:300')) && sig.breaker.state === 'tripped' && sig.breaker.trips === 1 && sig.breaker.lastTrip === 300 && sig.radiator.state === 'punctured', sig);
  } finally { await browser.close(); }
}

async function scenarioRestartAndResume() {
  const { browser, page } = await launch();
  try {
    await page.goto(BASE + '/endurance/?skipIntro=1', { waitUntil: 'load' });
    await ready(page);
    await page.click('#board');
    await page.waitForTimeout(1500);
    // Note: moves the player and runs the world a little so a resume differs visibly from a fresh start.
    await page.evaluate(() => { const X = window.__halcyon; X.look(-90, 0); X.key('KeyW', true); X.step(100); X.key('KeyW', false); X.step(60); });
    await page.evaluate(() => window.__halcyon.ops.save('probe'));
    await page.waitForTimeout(1500);
    const before = await snap(page);
    console.log('before reload', JSON.stringify(before));
    await page.reload({ waitUntil: 'load' });
    await ready(page);
    const resumed = await snap(page);
    console.log('resumed', JSON.stringify(resumed));
    check('resume: no jump or reposition to cabin', resumed.probe.jumps.length === 0 && !inCabin(resumed) && resumed.restored && !resumed.fresh, resumed.probe);
    check('resume: world time continues from the save', resumed.t >= before.t - 0.3 && resumed.t < before.t + 5, { before: before.t, after: resumed.t });
    check('resume: player stays where saved', Math.abs(resumed.y - before.y) < 0.3 && Math.abs(resumed.u - before.u) < 0.3, { before: { u: before.u, y: before.y }, after: { u: resumed.u, y: resumed.y } });

    // Note: the deferred console screens and plates build lazily after Ready; flushing them first makes the texture count a fair baseline for the restart.
    await page.evaluate(() => { for (const flush of H.app.flushDeferred || []) { try { flush(); } catch (e) { /* Note: a failed deferred build is reported by the game itself. */ } } });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { window.__probe.marker = 'survives-in-place'; window.__pre = { textures: window.__probe.textures, programs: window.__probe.programs, workers: window.__probe.workers }; });
    const preCounts = await page.evaluate(() => window.__pre);
    await page.click('#title-new');
    await page.waitForTimeout(300);
    await page.click('#title-confirm-yes');
    // Note: a reload-based new attempt loses the page marker, so the wait accepts either an in-place restart or a fresh page that became ready.
    await page.waitForFunction(() => document.body.classList.contains('ready') && window.__probe.jumps.length === 1 && !H.app.newAttemptBusy && H.ops.clock.t >= 301, null, { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const fresh = await snap(page).catch((error) => ({ probe: { marker: 'unreadable: ' + error.message, jumps: [], workers: 0, textures: 0, programs: 0 }, t: -1, workerT: -1, clock: '', fresh: false, restored: false, u: 0, y: 0, rho: 0, floorRho: 1, fwdY: 0 }));
    const pre = preCounts;
    console.log('after in-place new attempt', JSON.stringify(fresh));
    check('new attempt: same page (no reload, no second texture/program load)', fresh.probe.marker === 'survives-in-place' && fresh.probe.textures === pre.textures && fresh.probe.programs === pre.programs, { pre, now: { textures: fresh.probe.textures, programs: fresh.probe.programs } });
    check('new attempt: one new worker and exactly one 301 s advance', fresh.probe.workers === pre.workers + 1 && fresh.probe.jumps.length === 1 && fresh.probe.jumps[0] === 301, fresh.probe);
    check('new attempt: world time is 301 s (mirror and worker), fresh run, ship clock D214 10:05:01', fresh.t === 301 && fresh.workerT === 301 && fresh.clock === 'D214 10:05:01' && fresh.fresh && !fresh.restored, { t: fresh.t, workerT: fresh.workerT, clockText: fresh.clock });
    check('new attempt: player in C-09 aimed through the doorway', inCabin(fresh), fresh);
    const sigRestart = await incidentSignature(page).catch((error) => ({ error: error.message }));
    check('new attempt: the same seeded incident as a cold start (history, feeder trip, radiator damage)', !!signatures['cold normal'] && JSON.stringify(sigRestart) === JSON.stringify(signatures['cold normal']), { cold: signatures['cold normal'], restart: sigRestart });
    await page.click('#board');
    await page.waitForTimeout(2500);
    const begun = await snap(page).catch(() => ({ probe: { jumps: [] }, t: -1, u: 0, y: 0 }));
    check('new attempt then Begin: no second advance, still in cabin', begun.probe.jumps.length === 1 && begun.t >= 301 && begun.t < 304 && Math.abs(begun.u - -28) < 1.2, { jumps: begun.probe.jumps, t: begun.t, u: begun.u, y: begun.y });
    // Note: a second restart in the same page must repeat the same opening.
    await page.evaluate(() => { window.__probe.jumps.length = 0; return window.__halcyon.ops.newAttempt(); }).catch(() => {});
    await page.waitForFunction(() => document.body.classList.contains('ready') && window.__probe.jumps.length === 1 && !H.app.newAttemptBusy && H.ops.clock.t >= 301, null, { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(1000);
    const again = await snap(page).catch(() => ({ probe: { jumps: [], marker: 'unreadable' }, t: -1, u: 0, y: 0, rho: 0, floorRho: 1, fwdY: 0 }));
    check('second new attempt: same opening, single advance, same page', again.t === 301 && again.probe.jumps.length === 1 && again.probe.jumps[0] === 301 && again.probe.marker === 'survives-in-place' && inCabin(again), { t: again.t, jumps: again.probe.jumps, u: again.u, y: again.y });
  } finally { await browser.close(); }
}

async function scenarioViewLink() {
  const { browser, page } = await launch();
  try {
    await page.goto(BASE + '/endurance/?pos=1674.7,4,32&look=0,0&skipIntro=1', { waitUntil: 'load' });
    await ready(page);
    const s = await snap(page);
    console.log('view link', JSON.stringify(s));
    check('view link: no fresh-start advance and no cabin placement', s.probe.jumps.length === 0 && !inCabin(s) && s.t < 301, { jumps: s.probe.jumps, t: s.t, u: s.u, y: s.y });
  } finally { await browser.close(); }
}

async function scenarioMainThread() {
  const { browser, page } = await launch();
  try {
    await page.goto(BASE + '/endurance/?simThread=main', { waitUntil: 'load' });
    await ready(page);
    const s = await page.evaluate(() => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), mode: H.simThread.mode, workers: window.__probe.workers, pos: H.player.pos.map((x) => +x.toFixed(2)), cabin: H.places.get('home-cabin').pos.map((x) => +x.toFixed(2)) }));
    console.log('main-thread mode', JSON.stringify(s));
    check('main-thread mode: t=301, in cabin, no worker', s.mode === 'main' && s.t >= 301 && s.t < 301.3 && s.workers === 0 && s.pos.every((v, i) => Math.abs(v - s.cabin[i]) < 0.05), s);
  } finally { await browser.close(); }
}

const guarded = async (name, fn) => { try { await fn(); } catch (error) { check(name + ': scenario completed', false, error.message); } };
(async () => {
  await guarded('cold normal', () => scenarioFresh('cold normal', 'skipIntro=1'));
  await guarded('cold debug=1', () => scenarioFresh('cold debug=1', 'skipIntro=1&debug=1'));
  check('normal and debug=1 produce the same seeded incident', !!signatures['cold normal'] && JSON.stringify(signatures['cold normal']) === JSON.stringify(signatures['cold debug=1']), { normal: signatures['cold normal'], debug: signatures['cold debug=1'] });
  await guarded('restart and resume', scenarioRestartAndResume);
  await guarded('view link', scenarioViewLink);
  await guarded('main thread', scenarioMainThread);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.error('FAILED: ' + failed.map((r) => r.name).join('; ')); process.exitCode = 1; }
})().catch((error) => { console.error(error); process.exitCode = 1; });
