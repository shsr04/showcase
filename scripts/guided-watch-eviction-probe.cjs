// Note: simulation-host regression probe: position-keyed view watches (one per frame of walking) must not evict the gate views, or the main thread keeps a stale closed gate while the worker has it open.
const lib = require('./guided-walk-lib.cjs');
const evidence = require('./guided-evidence-lib.cjs');

evidence.tee(process.env.GUIDED_LOG_NAME || 'guided-watch-eviction-run', process.env.GUIDED_LOG_NOTE);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };

(async () => {
  const { browser, page } = await lib.launch({ width: 640, height: 360 });
  try {
    await page.goto(lib.BASE + '/endurance/?autostart=1&skipIntro=1&nosound=1&quality=low', { waitUntil: 'load' });
    await lib.ready(page);
    await page.waitForTimeout(1500);
    await lib.install(page);
    // Note: floods the view mirror through the same public read path walking uses (atmo.compartmentAt at unique positions); no state is written.
    const flooded = await page.evaluate(async () => {
      const R = H.C.R_FLOOR; let n = 0;
      for (let i = 0; i < 2400; i++) { H.ops.atmo.compartmentAt([R - 1 + i * 1e-4, 0.123456, 100.654321 + i * 3e-4]); n++; if (i % 200 === 0) await new Promise((r) => setTimeout(r, 5)); }
      return n;
    });
    await page.waitForTimeout(4000);
    console.log('unique position reads issued:', flooded);
    // Note: test fixture only: stand 10 m before gate A1 facing it, then walk toward it with W like a player; world time advances only through steps.
    const res = await page.evaluate(async () => {
      const X = window.__halcyon, R = H.C.R_FLOOR, A1 = H.C.GATE_THETA[0] * R, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const p = H.geo.cyl((A1 + 10) / R, -1.5, R);
      X.teleport({ pos: p, look: H.geo.tangent(p) }); X.look(180, 0);
      X.key('KeyW', true);
      const rows = [];
      for (let i = 0; i < 8; i++) {
        X.step(30); await sleep(520);
        const worker = await H.simThread.read('world.gate', [0]);
        const main = H.ops.world.gate(0);
        const d = (H.phys.doors || []).find((x) => x.id === 'structure-gate-0-1');
        rows.push({ worker: worker.doors[1].position, main: main.doors[1].position, leafOpen: d ? !!d.isOpen() : null, s: Math.round(window.__walk.cur().s * 10) / 10 });
      }
      X.key('KeyW', false);
      return rows;
    });
    console.log(JSON.stringify(res));
    const last = res[res.length - 1];
    check('worker opens the A1 central leaf as the walker approaches', res.some((r) => r.worker >= 0.99), res.map((r) => r.worker));
    check('main-thread mirror follows the worker after the watch flood', res.some((r) => r.main >= 0.99) && Math.abs(last.main - last.worker) < 0.05, { last });
    check('the collision door opens (the walker can pass)', res.some((r) => r.leafOpen === true), res.map((r) => r.leafOpen));
  } finally { await browser.close().catch(() => {}); }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.error('FAILED: ' + failed.map((r) => r.name).join('; ')); process.exitCode = 1; }
})().catch((error) => { console.error(error); process.exitCode = 1; });
