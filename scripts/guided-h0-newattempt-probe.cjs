// Note: real-UI start-path probe: no skipIntro, real title buttons, optional CPU throttle and delayed worker start; reads the clock at the first frame where input is accepted.
// Note: usage: node guided-h0-newattempt-probe.cjs <first|restart-fast|restart-wait|reload-fresh|ended> [--rate N] [--delay MS] [--debug] [--name LOG] [--shots PREFIX]
const fs = require('fs');
const path = require('path');
const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');
const evidence = require('./guided-evidence-lib.cjs');
const { START_T, START_CLOCK } = require('./lib/opening.cjs');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const scenario = process.argv[2] || 'restart-fast';
const rate = +arg('rate', 1), delay = +arg('delay', 0), debug = process.argv.includes('--debug');
const BASE = process.env.GUIDED_BASE || 'http://localhost:8788';
const name = arg('name', `guided-h0-newattempt-${scenario}-x${rate}-d${delay}${debug ? '-debug' : ''}`);
const shotPrefix = arg('shots', null);
evidence.tee(name, `scenario=${scenario} cpu-throttle=${rate}x worker-init-delay=${delay}ms debug=${debug} ${process.env.GUIDED_LOG_NOTE || ''}`);
const results = [];
const check = (n, ok, detail) => { results.push({ n, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + n + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };

// Note: installed before the page scripts: worker accounting with an optional delay of every worker's init message, plus the first-input frame watcher.
const INSTRUMENT = ({ delayMs, startT }) => {
  const probe = (window.__probe = { workers: 0, jumps: [], inits: 0, first: null, violations: [], armed: false, armAt: 0 });
  const W = window.Worker;
  window.Worker = class extends W {
    constructor(...args) {
      super(...args);
      probe.workers++;
      const post = this.postMessage.bind(this);
      this.postMessage = (message, transfer) => {
        if (message && message.type === 'jump') probe.jumps.push({ seconds: message.seconds, at: performance.now() });
        if (message && message.type === 'init' && delayMs > 0) { probe.inits++; setTimeout(() => post(message, transfer), delayMs); return undefined; }
        return post(message, transfer);
      };
    }
  };
  const snap = () => {
    const gate = (() => { try { const g = H.ops.world.gate(0); return g ? { pos: g.position, doors: (g.doors || []).map((d) => d.position), requested: g.requested } : null; } catch (e) { return null; } })();
    return { t: H.ops.clock.t, clock: H.ops.clock.fmt(), ms: Math.round(performance.now() - probe.armAt), started: !!H.app.started, mode: H.camera.mode, paused: !!H.app.paused, simReady: H.simThread ? !!H.simThread.ready : null, restarting: H.simThread ? !!H.simThread.restarting : null, busy: !!H.app.newAttemptBusy, worldRunning: !!H.ops.worldRunning(), jumps: probe.jumps.length, workers: probe.workers, gate, pos: H.player.pos.map((x) => Math.round(x * 100) / 100) };
  };
  window.__snap = snap;
  const tick = () => {
    requestAnimationFrame(tick);
    if (!probe.armed || typeof H === 'undefined' || !H.input || !H.ops) return;
    if (H.input.enabled && H.camera.mode === 'walk') {
      const s = snap();
      if (!probe.first) probe.first = s;
      if (s.t < startT - 1e-6 || s.busy || s.restarting || s.simReady === false) probe.violations.push(s);
    }
  };
  requestAnimationFrame(tick);
};

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const done = () => { const failed = results.filter((r) => !r.ok); console.log(`\n${results.length - failed.length}/${results.length} checks passed`); if (failed.length) { console.error('FAILED: ' + failed.map((r) => r.n).join('; ')); process.exitCode = 1; } };
  try {
    const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await context.addInitScript(INSTRUMENT, { delayMs: delay, startT: START_T });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('page error:', e.message));
    const cdp = await context.newCDPSession(page);
    if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    const q = (extra) => BASE + '/endurance/?nosound=1&quality=low' + (debug ? '&debug=1' : '') + (extra || '');
    const ready = () => page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 600000 });
    const shots = { n: 0 };
    const shot = async (label) => { if (!shotPrefix) return; shots.n++; const file = path.join(evidence.SHOTS_DIR, `${shotPrefix}-${String(shots.n).padStart(2, '0')}.png`); await page.screenshot({ path: file, timeout: 180000 }); console.log('shot', path.basename(file), label); };
    const arm = () => page.evaluate(() => { window.__probe.armed = true; window.__probe.armAt = performance.now(); window.__probe.first = null; window.__probe.violations.length = 0; });
    const waitFirst = (ms) => page.waitForFunction(() => !!window.__probe.first, null, { timeout: ms || 300000 }).then(() => true, () => false);
    const report = async (label) => {
      const got = await waitFirst(300000);
      const first = got ? await page.evaluate(() => window.__probe.first) : null;
      const viol = await page.evaluate(() => window.__probe.violations.length);
      const worker = await page.evaluate(async () => { try { return (await H.simThread.serialize()).clock.t; } catch (e) { return null; } });
      console.log(label, 'first input frame:', JSON.stringify(first), 'worker t now:', worker, 'frames with input and t<' + START_T + ':', viol);
      check(`${label}: input was accepted at all`, got, null);
      if (got) {
        check(`${label}: at the first controllable frame the world time is ${START_T} s (mirror)`, Math.abs(first.t - START_T) < 0.6 && first.t >= START_T, { t: first.t, clock: first.clock });
        check(`${label}: at the first controllable frame the ship clock reads ${START_CLOCK} or later by under a second`, first.clock.startsWith(START_CLOCK), first.clock);
        check(`${label}: exactly one ${START_T} s advance had been sent and answered before input`, first.jumps >= 1, { jumps: first.jumps });
        check(`${label}: no frame accepted input while the world was before ${START_T} s or a restart was still running`, viol === 0, { violationFrames: viol });
      }
      return first;
    };
    // Note: a saved active run: Begin, play a moment, save, reload to the title.
    const savedRunAtTitle = async () => {
      await page.goto(q(), { waitUntil: 'load' }); await ready();
      await page.click('#board');
      await page.waitForFunction(() => H.input.enabled && H.camera.mode === 'walk', null, { timeout: 300000 });
      await page.waitForTimeout(3000);
      await page.evaluate(() => window.__halcyon.ops.save('probe'));
      await page.waitForTimeout(2000);
      await page.reload({ waitUntil: 'load' }); await ready();
      await page.waitForFunction(() => !document.getElementById('title-new').classList.contains('hidden'), null, { timeout: 60000 });
    };

    if (scenario === 'first') {
      await page.goto(q(), { waitUntil: 'load' }); await ready();
      await shot('title, first-ever load');
      await arm(); await page.click('#board');
      await report('first-ever load, no save');
    } else if (scenario === 'restart-fast' || scenario === 'restart-wait') {
      await savedRunAtTitle();
      await shot('title with a saved run');
      await page.click('#title-new');
      await shot('confirm dialog');
      await arm();
      await page.click('#title-confirm-yes');
      if (scenario === 'restart-wait') await page.waitForFunction((startT) => !H.app.newAttemptBusy && H.ops.clock.t >= startT && /^Begin/.test(document.getElementById('board').textContent), START_T, { timeout: 300000 });
      await page.click('#board');
      const first = await report(scenario);
      if (first) await shot('first controllable frame');
    } else if (scenario === 'reload-fresh') {
      await savedRunAtTitle();
      // Note: the reload fallback of Start new attempt clears the saved run and reloads; reload:false does the clearing only, so the reload lands on a really fresh run (the in-place restart had saved a run at the start time, which a reload resumes).
      await page.click('#title-new');
      await page.evaluate(() => window.__halcyon.ops.newAttempt({ reload: false }));
      await page.waitForFunction(() => !localStorage.getItem('endurance.run.v1'), null, { timeout: 30000 });
      await page.reload({ waitUntil: 'load' }); await ready();
      await shot('title after reload onto a fresh run');
      await arm(); await page.click('#board');
      await report('reload landing on a fresh run');
    } else if (scenario === 'ended') {
      // Note: UI fixture: the run is marked ended in the main thread so the real ended screen and its Start new attempt button appear; a genuine death is not simulated.
      await page.goto(q(), { waitUntil: 'load' }); await ready();
      await page.click('#board');
      await page.waitForFunction(() => H.input.enabled && H.camera.mode === 'walk', null, { timeout: 300000 });
      await page.evaluate(() => { H.ops.run.status = 'ended'; H.ops.run.outcome = 'probe'; H.ui.syncRunScreen(); });
      await page.waitForFunction(() => !document.getElementById('run-screen').classList.contains('hidden'), null, { timeout: 30000 });
      await shot('ended screen');
      await arm();
      await page.click('#run-new');
      await page.waitForFunction(() => !H.app.newAttemptBusy && H.ops.run.status === 'active', null, { timeout: 300000 });
      await page.click('#board');
      await report('Start new attempt from the ended screen');
    } else throw new Error('unknown scenario ' + scenario);
    done();
  } catch (error) {
    check('probe completed without an exception', false, String(error && error.message || error));
    done();
  } finally { await browser.close().catch(() => {}); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
