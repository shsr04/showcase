// Note: fast port of guided-h0-newattempt-probe.cjs: the same checks at the first controllable frame after a real Begin, run on stepped frames and condition waits instead of wall-clock waits.
// Note: usage: node scripts/guided-h0-newattempt-probe.fast.cjs [all|first|restart|reload-fresh|ended] [--delay MS] [--debug] [--parallel] [--shots PREFIX] [--name LOG] [--realtime] [--no-daemon] [--accept] Attention: default is serial (one browser at a time); --parallel opens three browsers.
// Note: pages stop their free-running loop at Ready; the probe steps frames itself, so the intro-to-walk camera switch of that loop is mirrored in DRIVE below.
const { probe } = require('./lib/harness.cjs');
const browserLib = require('./lib/browser.cjs');
const fixtures = require('./lib/fixtures.cjs');
const { START_T, START_CLOCK, START_JUMP } = require('./lib/opening.cjs');

const SCENARIOS = ['all', 'first', 'restart', 'reload-fresh', 'ended'];
const TIMEOUT_MS = 300000;

// Note: page init script (runs after the harness instrumentation): delays the init message of every worker created while __na.delay > 0; the delay can be changed at run time.
const WORKER_DELAY = ({ delayMs }) => {
  const na = (window.__na = { delay: delayMs, delayed: 0 });
  const W = window.Worker;
  window.Worker = class extends W {
    constructor(...args) {
      super(...args);
      const inner = this.postMessage;
      this.postMessage = (message, transfer) => {
        if (message && message.type === 'init' && na.delay > 0) { na.delayed++; setTimeout(() => inner(message, transfer), na.delay); return undefined; }
        return inner(message, transfer);
      };
    }
  };
};

// Note: steps one frame at a time, snapshots after every frame, and stops on a condition, a frame count or the end of the first controllable frames; real time only passes while the game waits for its worker.
// Note: o = { until: expression over H, frames, track, tail, pressBegin, workersBefore, startT, maxMs }; returns the first controllable snapshot and the violation frames.
const DRIVE = async (o) => {
  const X = window.__halcyon, F = window.__fast, H = X.H, probeData = window.__probe, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = o.until ? new Function('H', 'return (' + o.until + ')') : null;
  const res = { first: null, viol: 0, violations: [], frames: 0, waitedFrames: 0, reason: null, pressedAtFrame: null, sawBusy: false };
  const t0 = F.realNow();
  let schedule = F.realNow(), tailLeft = null;
  const snap = () => {
    const S = H.simThread, pending = F.pending().reduce((a, p) => a + p.requests, 0);
    return { t: H.ops.clock.t, clock: H.ops.clock.fmt(), frame: res.frames, started: !!H.app.started, mode: H.camera.mode, paused: !!H.app.paused, simReady: S ? !!S.ready : null, restarting: S ? !!S.restarting : null, busy: !!H.app.newAttemptBusy, opening: !!H.app.opening, worldRunning: !!H.ops.worldRunning(), run: H.ops.run.status, jumps: probeData.jumps.length, jumpSeconds: probeData.jumps.slice(), workers: probeData.workers, pendingRequests: pending, pos: H.player.pos.map((x) => Math.round(x * 100) / 100) };
  };
  for (;;) {
    if (F.realNow() - t0 > o.maxMs) { res.reason = 'timeout'; break; }
    if (until && until(H)) { res.reason = 'until'; break; }
    if (o.frames !== undefined && res.frames >= o.frames) { res.reason = 'frames'; break; }
    if (tailLeft !== null && tailLeft <= 0) { res.reason = 'control'; break; }
    const S = H.simThread, waiting = !!(H.app.newAttemptBusy || H.app.opening || (S && (!S.ready || S.restarting)));
    if (H.app.newAttemptBusy) res.sawBusy = true;
    if (o.pressBegin && res.pressedAtFrame === null && (o.workersBefore === undefined || probeData.workers > o.workersBefore)) {
      const board = document.getElementById('board');
      if (board && !board.disabled && /^Begin/i.test(board.textContent) && !H.app.started && !H.app.newAttemptBusy && !H.app.opening && H.ops.run.status === 'active') { board.click(); res.pressedAtFrame = res.frames; }
    }
    X.step(1); res.frames++;
    // Warning: this mirrors the intro-to-walk rule of the free-running loop in 99-main.js, which manual mode skips.
    if (H.camera.mode === 'intro' && !H.camera.override && H.time.real - (H.app.introStart || 0) > 1.0) H.camera.setMode('walk');
    if (o.track) {
      const s = snap();
      if (H.input.enabled && H.camera.mode === 'walk') {
        if (!res.first) { res.first = s; tailLeft = o.tail || 0; }
        else if (tailLeft !== null) tailLeft--;
        if (s.t < o.startT - 1e-6 || s.busy || s.restarting || s.simReady === false) { res.viol++; if (res.violations.length < 3) res.violations.push(s); }
      }
    }
    if (waiting) res.waitedFrames++;
    if (waiting || F.pace === 'realtime') {
      schedule += 1000 / 60;
      const now = F.realNow();
      if (schedule > now) await sleep(schedule - now); else schedule = now;
    } else { await F.barrier(); schedule = F.realNow(); }
  }
  res.final = snap();
  return res;
};

probe({
  file: __filename,
  log: (argv) => { const i = argv.indexOf('--name'); return i >= 0 && argv[i + 1] ? argv[i + 1] : 'guided-h0-newattempt-fast-' + (argv.find((a) => SCENARIOS.includes(a)) || 'all'); },
}, async (h) => {
  const scenario = h.args.find((a) => SCENARIOS.includes(a)) || 'all';
  const delay = +h.opt('--delay', 3000), debug = h.flag('--debug'), shotPrefix = h.opt('--shots', null), serial = !h.flag('--parallel');
  const QUERY = 'nosound=1&quality=low' + (debug ? '&debug=1' : '');
  h.log(`# scenario=${scenario} worker-init-delay=${delay}ms debug=${debug} ${serial ? 'serial' : 'parallel'} ${process.env.GUIDED_LOG_NOTE || ''}`);

  // Note: each scenario buffers its lines and prints them in a fixed order at the end, so logs stay readable with parallel pages.
  const buffers = {};
  const scoped = (name) => { const lines = (buffers[name] = []); return { log: (...a) => lines.push(['log', a]), check: (n, ok, d) => lines.push(['check', [n, ok, d]]), shots: 0, name }; };
  const open = (query, delayMs) => h.page({ query, walker: false, settle: 0, initScripts: [{ fn: WORKER_DELAY, arg: { delayMs } }] });
  const drive = (page, o) => page.evaluate(DRIVE, Object.assign({ maxMs: TIMEOUT_MS, startT: START_T }, o));
  // Note: after a navigation the page runs in realtime pacing again, so the pace is set once more.
  const afterLoad = async (page) => { await browserLib.ready(page); await browserLib.setPace(page, h.mode.pace); };
  const shot = async (S, page, label) => {
    if (!shotPrefix) return;
    S.shots++;
    const file = `${shotPrefix}-${S.name}-${String(S.shots).padStart(2, '0')}.png`;
    const r = await h.shot(page, { file });
    S.log('shot', file, label, JSON.stringify({ gameT: r.gameT, clock: r.clock }));
  };
  const injected = async (S, page, label, expectDelayed) => {
    if (delay <= 0) return;
    const n = await page.evaluate(() => window.__na.delayed);
    S.check(`${label}: the delayed worker init was injected (probe premise)`, n >= expectDelayed, { delayed: n });
  };

  // Note: base = number of jump messages already sent before the arm point; first load and fresh reload have the pre-roll inside boot, so their base is 0.
  const report = (S, label, r, base) => {
    const first = r.first;
    S.log(label, 'first controllable frame:', JSON.stringify(first), 'frames driven:', r.frames, 'frames spent waiting for the worker:', r.waitedFrames, 'violation frames:', r.viol, 'stopped:', r.reason);
    S.check(`${label}: input was accepted at all`, !!first, { reason: r.reason, final: r.final });
    if (!first) return null;
    const jumps = first.jumpSeconds.slice(base);
    S.check(`${label}: at the first controllable frame the world time is ${START_T} s (mirror)`, Math.abs(first.t - START_T) < 0.6 && first.t >= START_T, { t: first.t, clock: first.clock });
    S.check(`${label}: at the first controllable frame the ship clock reads ${START_CLOCK} or later by under a second`, first.clock.startsWith(START_CLOCK), first.clock);
    S.check(`${label}: exactly one ${START_JUMP} s pre-roll had been sent and answered before input`, jumps.length === 1 && jumps[0] === START_JUMP && first.pendingRequests === 0, { jumps, pendingRequests: first.pendingRequests, workers: first.workers });
    S.check(`${label}: no frame accepted input while the world was before ${START_T} s or a restart was still running`, r.viol === 0, { violationFrames: r.viol, examples: r.violations });
    return first;
  };

  // Note: a saved active run at the title: Begin on a skipIntro page, play a moment, save, then load the plain title page; only the second page has a real intro.
  async function savedRunAtTitle() {
    const pg = await open(QUERY + '&skipIntro=1', 0);
    const page = pg.page;
    await browserLib.setPace(page, h.mode.pace);
    await page.click('#board');
    const a = await drive(page, { until: 'H.input.enabled && H.camera.mode === "walk"' });
    if (a.reason !== 'until') throw new Error('setup: no control after Begin (' + a.reason + ')');
    await drive(page, { frames: 60 });
    await page.evaluate(() => { window.__saved = false; window.__halcyon.ops.save('probe').then(() => { window.__saved = true; }, (e) => { window.__saved = String(e); }); });
    const b = await drive(page, { until: 'window.__saved !== false', maxMs: 60000 });
    if (b.reason !== 'until') throw new Error('setup: the save did not finish (' + b.reason + ')');
    await page.waitForFunction((k) => !!localStorage.getItem(k), fixtures.SAVE_KEY, { timeout: 30000 });
    await page.goto(browserLib.ORIGIN + '/endurance/?' + QUERY, { waitUntil: 'commit', timeout: TIMEOUT_MS });
    await afterLoad(page);
    const c = await drive(page, { until: '!document.getElementById("title-new").classList.contains("hidden")', maxMs: 60000 });
    if (c.reason !== 'until') throw new Error('setup: the title offers no Start new attempt (' + c.reason + ')');
    return pg;
  }

  async function scenarioFirst() {
    const S = scoped('first');
    try {
      const pg = await open(QUERY, delay);
      await browserLib.setPace(pg.page, h.mode.pace);
      await injected(S, pg.page, 'first-ever load', 1);
      await shot(S, pg.page, 'title, first-ever load');
      await pg.page.click('#board');
      const r = await drive(pg.page, { track: true, tail: shotPrefix ? 0 : 30 });
      const first = report(S, 'first-ever load, no save', r, 0);
      if (first) await shot(S, pg.page, 'first controllable frame');
      for (const e of pg.errors) S.log('browser exception:', e);
    } catch (error) { S.check('first-ever load: scenario completed', false, error.message); }
  }

  // Note: in-place restart; Begin is pressed by the drive loop as soon as the title offers it, which is the earliest a real player can press it (the button is disabled while preparing).
  async function restartOn(S, pg) {
    const page = pg.page, label = `in-place restart (worker init +${delay} ms)`;
    await shot(S, page, 'title with a saved run');
    const { base, workers } = await page.evaluate(() => ({ base: window.__probe.jumps.length, workers: window.__probe.workers }));
    await page.evaluate((d) => { window.__na.delay = d; }, delay);
    await page.click('#title-new');
    await shot(S, page, 'confirm dialog');
    await page.click('#title-confirm-yes');
    const r = await drive(page, { track: true, tail: shotPrefix ? 0 : 30, pressBegin: true, workersBefore: workers });
    S.log(label, 'Begin pressed at frame', r.pressedAtFrame, 'saw newAttemptBusy:', r.sawBusy);
    const first = report(S, label, r, base);
    await injected(S, page, label, 1);
    if (first) await shot(S, page, 'first controllable frame');
  }

  // Note: the product's own newAttempt({reload:false}) clears the saved run only, so the reload lands on a really fresh run (an in-place restart leaves a save at the start time, which a reload would resume).
  async function reloadFreshOn(S, pg) {
    const page = pg.page, label = 'reload landing on a fresh run';
    await page.evaluate(() => window.__halcyon.ops.newAttempt({ reload: false }));
    await page.evaluate(() => { window.__idle = false; H.simThread.storageIdle().then(() => { window.__idle = true; }, () => { window.__idle = true; }); });
    const i = await drive(page, { until: 'window.__idle === true', maxMs: 60000 });
    if (i.reason !== 'until') throw new Error('storage did not go idle (' + i.reason + ')');
    await page.waitForFunction((k) => !localStorage.getItem(k), fixtures.SAVE_KEY, { timeout: 30000 });
    await page.reload({ waitUntil: 'commit', timeout: TIMEOUT_MS });
    await afterLoad(page);
    await shot(S, page, 'title after reload onto a fresh run');
    await page.click('#board');
    const r = await drive(page, { track: true, tail: shotPrefix ? 0 : 30 });
    const first = report(S, label, r, 0);
    if (first) await shot(S, page, 'first controllable frame');
  }

  async function scenarioSaved(withRestart, withReload) {
    const S = scoped(withRestart ? 'restart' : 'reload-fresh');
    try {
      const pg = await savedRunAtTitle();
      if (withRestart) await restartOn(S, pg);
      if (withReload) { S.name = 'reload-fresh'; S.shots = 0; await reloadFreshOn(S, pg); }
      for (const e of pg.errors) S.log('browser exception:', e);
    } catch (error) { S.check(`${withRestart ? 'in-place restart' : 'reload-fresh'}: scenario completed`, false, error.message); }
  }

  // Note: UI fixture: the run is marked ended in the main thread so the real ended screen and its Start new attempt button appear; a genuine death is not simulated.
  async function scenarioEnded() {
    const S = scoped('ended');
    try {
      const pg = await open(QUERY, 0);
      const page = pg.page, label = 'Start new attempt from the ended screen';
      await browserLib.setPace(page, h.mode.pace);
      await page.click('#board');
      const a = await drive(page, { until: 'H.input.enabled && H.camera.mode === "walk"' });
      if (a.reason !== 'until') throw new Error('no control after Begin (' + a.reason + ')');
      await page.evaluate(() => { H.ops.run.status = 'ended'; H.ops.run.outcome = 'probe'; H.ui.syncRunScreen(); });
      await page.waitForFunction(() => !document.getElementById('run-screen').classList.contains('hidden'), null, { timeout: 30000 });
      await shot(S, page, 'ended screen');
      const { base, workers } = await page.evaluate(() => ({ base: window.__probe.jumps.length, workers: window.__probe.workers }));
      await page.evaluate((d) => { window.__na.delay = d; }, delay);
      await page.click('#run-new');
      const r = await drive(page, { track: true, tail: shotPrefix ? 0 : 30, pressBegin: true, workersBefore: workers });
      S.log(label, 'Begin pressed at frame', r.pressedAtFrame, 'saw newAttemptBusy:', r.sawBusy);
      const first = report(S, label, r, base);
      await injected(S, page, label, 1);
      if (first) await shot(S, page, 'first controllable frame');
      for (const e of pg.errors) S.log('browser exception:', e);
    } catch (error) { S.check('ended: scenario completed', false, error.message); }
  }

  // Note: the saved-run page serves both in-place restart and reload-fresh in an all run, which saves one cold load plus one setup load.
  const jobs = [];
  if (scenario === 'all' || scenario === 'first') jobs.push(scenarioFirst);
  if (scenario === 'all') jobs.push(() => scenarioSaved(true, true));
  if (scenario === 'restart') jobs.push(() => scenarioSaved(true, false));
  if (scenario === 'reload-fresh') jobs.push(() => scenarioSaved(false, true));
  if (scenario === 'all' || scenario === 'ended') jobs.push(scenarioEnded);
  if (serial) for (const j of jobs) await j(); else await Promise.all(jobs.map((j) => j()));
  for (const k of ['first', 'restart', 'reload-fresh', 'ended']) for (const [kind, a] of buffers[k] || []) kind === 'log' ? h.log(...a) : h.check(...a);
});
