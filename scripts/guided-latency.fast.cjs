// Note: fresh-start latency probe: reference bundle (0 to 301 s advance) against the bundle under test (pre-roll -299 to 2 s), old, new, old, new, one after another in ONE browser.
// Note: usage: node scripts/guided-latency.fast.cjs --no-daemon [--name RUN] [--runs 2]; GUIDED_REF_BUNDLE overrides the reference, GUIDED_BUNDLE the bundle under test.
// Note: times come from the node-side Date.now only; the harness fakes page timers in manual mode, so pages here load with manualAtReady false and no page-side clock is read.
// Note: cold-ready = goto to Ready (includes the first opening advance); advance = in-place Start new attempt (worker restart plus opening advance) awaited in the page; jump = a plain 301 s worker jump on the same page.
// Note: the exit code is 0 when every run reached its start time (reference 301, bundle under test 2) with one worker.
const { probe } = require('./lib/harness.cjs');
const browserLib = require('./lib/browser.cjs');
const evidence = require('./lib/evidence.cjs');
const { START_T, START_JUMP } = require('./lib/opening.cjs');

const REF = process.env.GUIDED_REF_BUNDLE || '/home/simon/PersonalProjects/showcase/tmp/main-dev-loop/guided-exploration/ledger/thread-005/bundle-7685a38b-reference.html';
const REF_START_T = 301; // Note: the reference starts at t=0 and reaches control at t=301.
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; };

probe({ file: __filename, log: (argv) => 'guided-latency' + (argv.includes('--name') ? '-' + argv[argv.indexOf('--name') + 1] : '') }, async (h) => {
  const runs = +h.opt('--runs', 2);
  const NEW = evidence.bundlePath();
  const plan = [];
  for (let i = 0; i < runs; i++) plan.push({ label: 'old', bundle: REF, goal: REF_START_T }, { label: 'new', bundle: NEW, goal: START_T });
  h.log('# bundles: old ' + REF + ' (sha ' + evidence.bundleSha(REF) + '); new ' + NEW + ' (sha ' + evidence.bundleSha(NEW) + '); expected new pre-roll ' + START_JUMP + ' s; order ' + plan.map((p) => p.label).join(', '));
  const browser = await browserLib.launch();
  const rows = [];
  try {
    for (const [i, p] of plan.entries()) {
      const row = { run: i + 1, label: p.label, coldReadyMs: null, advanceMs: null, jumpMs: null };
      let pg = null;
      try {
        // Note: openPage times goto to Ready with Date.now and returns it as loadMs.
        pg = await browserLib.openPage(browser, { bundle: p.bundle, manualAtReady: false });
        row.coldReadyMs = pg.loadMs;
        const start = await pg.page.evaluate(() => ({ t: H.ops.clock.t, workers: window.__probe.workers }));
        row.coldT = start.t; row.workers = start.workers;
        // Note: both bundles use the same fixed seed and the same call, so only the opening advance differs.
        const a0 = Date.now();
        await pg.page.evaluate(() => H.ops.newAttempt({ seed: 12345 }));
        await pg.page.waitForFunction((goal) => !H.app.newAttemptBusy && H.ops.clock.t >= goal - 1e-6, p.goal, { timeout: 600000, polling: 50 });
        row.advanceMs = Date.now() - a0;
        row.advT = await pg.page.evaluate(() => H.ops.clock.t);
        const j0 = Date.now();
        await pg.page.evaluate(() => H.simThread.jump(301));
        row.jumpMs = Date.now() - j0;
        row.errors = pg.errors.length;
      } catch (error) { row.error = String((error && error.message) || error); }
      finally { if (pg) await browserLib.closePage(pg); }
      rows.push(row);
      h.log('run ' + row.run + ' ' + p.label + ': ' + JSON.stringify(row));
      h.check('run ' + row.run + ' (' + p.label + '): cold start at t=' + p.goal + ', in-place advance reached t=' + p.goal + ', no error', !row.error && Math.abs(row.coldT - p.goal) < 1e-6 && Math.abs(row.advT - p.goal) < 1e-6 && row.workers === 1, row);
    }
  } finally { await browser.close().catch(() => {}); }
  for (const label of ['old', 'new']) {
    const r = rows.filter((x) => x.label === label && !x.error);
    h.log('median ' + label + ' (n=' + r.length + '): cold-ready ' + median(r.map((x) => x.coldReadyMs)) + ' ms, advance ' + median(r.map((x) => x.advanceMs)) + ' ms, jump301 ' + median(r.map((x) => x.jumpMs)) + ' ms');
  }
  h.log('table (label, cold-ready ms, advance ms, jump301 ms): ' + rows.map((x) => x.label + ' ' + x.coldReadyMs + ' ' + x.advanceMs + ' ' + x.jumpMs).join(' | '));
});
