// Note: fast probe (the slow original was removed, see git 7f1257b): position-keyed view watches must not evict the gate views, or the main thread keeps a stale closed gate while the worker has it open.
const { probe } = require('./lib/harness.cjs');

probe({ file: __filename, log: 'guided-watch-eviction-run' }, async (h) => {
  const { page } = await h.page({ viewport: { width: 640, height: 360 } });
  // Note: floods the view mirror through the same public read path walking uses (atmo.compartmentAt at unique positions); no state is written.
  const flooded = await page.evaluate(async () => {
    const R = H.C.R_FLOOR; let n = 0;
    for (let i = 0; i < 2400; i++) { H.ops.atmo.compartmentAt([R - 1 + i * 1e-4, 0.123456, 100.654321 + i * 3e-4]); n++; if (i % 200 === 0) await new Promise((r) => setTimeout(r, 5)); }
    return n;
  });
  // Note: the old probe let the free-running loop play 4 s here; the same 4 s of game time are stepped (240 frames).
  await h.step(page, 240);
  h.log('unique position reads issued:', flooded);
  // Note: test fixture only: stand 10 m before gate A1 facing it, then walk toward it with W like a player; world time advances only through steps.
  const res = await page.evaluate(async () => {
    const X = window.__halcyon, F = window.__fast, R = H.C.R_FLOOR, A1 = H.C.GATE_THETA[0] * R, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const p = H.geo.cyl((A1 + 10) / R, -1.5, R);
    X.teleport({ pos: p, look: H.geo.tangent(p) }); X.look(180, 0);
    X.key('KeyW', true);
    const rows = [];
    for (let i = 0; i < 8; i++) {
      // Note: realtime keeps the old 520 ms wall wait; unpaced waits until the worker has answered the 30 frames.
      X.step(30);
      if (F.pace === 'realtime') await sleep(520); else await F.barrier();
      const worker = await H.simThread.read('world.gate', [0]);
      const main = H.ops.world.gate(0);
      const d = (H.phys.doors || []).find((x) => x.id === 'structure-gate-0-1');
      rows.push({ worker: worker.doors[1].position, main: main.doors[1].position, leafOpen: d ? !!d.isOpen() : null, s: Math.round(window.__walk.cur().s * 10) / 10 });
    }
    X.key('KeyW', false);
    return rows;
  });
  h.log(JSON.stringify(res));
  const last = res[res.length - 1];
  h.check('worker opens the A1 central leaf as the walker approaches', res.some((r) => r.worker >= 0.99), res.map((r) => r.worker));
  h.check('main-thread mirror follows the worker after the watch flood', res.some((r) => r.main >= 0.99) && Math.abs(last.main - last.worker) < 0.05, { last });
  h.check('the collision door opens (the walker can pass)', res.some((r) => r.leafOpen === true), res.map((r) => r.leafOpen));
});
