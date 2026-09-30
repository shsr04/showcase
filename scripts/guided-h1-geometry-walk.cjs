// Note: automated walk test for the sign geometry added in H1: hung blades must not block, board posts must still collide, nothing may drop or respawn the player.
const lib = require('./guided-walk-lib.cjs');
const evidence = require('./guided-evidence-lib.cjs');

evidence.tee(process.env.GUIDED_LOG_NAME || 'guided-h1-geometry-walk', process.env.GUIDED_LOG_NOTE);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };

(async () => {
  const { browser, page } = await lib.launch();
  try {
    await page.goto(lib.BASE + '/endurance/?autostart=1&skipIntro=1&nosound=1&quality=low', { waitUntil: 'load' });
    await lib.ready(page);
    await page.waitForTimeout(1000);
    const geo = await lib.install(page);
    const SPORT = geo.SPORT;
    const info = await page.evaluate(() => {
      const R = H.C.R_FLOOR, L = 2 * Math.PI * R;
      const posts = [];
      for (const sg of H.ring.signs) {
        if (sg.site !== 'exit-board' && sg.site !== 'signpost-end') continue;
        const c = H.geo.toCyl(sg.pos);
        posts.push({ site: sg.site, label: sg.label, s: ((c.theta * R) % L + L) % L, y: c.y, w: sg.w, n: sg.n });
      }
      return { posts };
    });
    console.log('board plates found:', info.posts.length);
    const put = (s, y, lvl, yaw) => page.evaluate(([s, y, lvl, yaw]) => { const X = window.__halcyon, R = H.C.R_FLOOR, rho = lvl === 'L' ? H.C.HOME_CORE.floorRho : R; X.teleport({ pos: H.geo.cyl(s / R, y, rho), look: H.geo.tangent(H.geo.cyl(s / R, y, rho)) }); X.look(yaw, 0); X.step(30); return window.__walk.cur(); }, [s, y, lvl, yaw]);
    const walk = (wps, o) => page.evaluate(([wps, o]) => window.__walk.walk(wps, o), [wps, o || {}]);
    const brief = (r) => ({ ok: r.ok, stalls: r.stalls.length, falls: r.falls.length, jumps: r.jumps.length, end: r.end, gameSec: r.gameSec });

    // Note: hall blade and corridor blade hang above head height and must not block the player.
    await put(SPORT - 28, 2.5, 'L', -90);
    let r = await walk([{ s: SPORT - 28, y: -6, tol: 0.5, label: 'through the hall blade' }]);
    check('hall blade: walking straight under it is free (no stall, fall or jump)', r.ok && !r.stalls.length, brief(r));
    await put(SPORT - 26, 0, 'L', 0);
    r = await walk([{ s: SPORT - 12, y: 0, tol: 0.5, label: 'under the mid-hall blade' }, { s: SPORT + 10.5, y: 0, tol: 0.5, label: 'under the corridor blade' }, { s: SPORT + 16, y: 0, tol: 0.5, label: 'beyond the corridor blade' }]);
    check('mid-hall and corridor blades: walking straight under them along the hall is free', r.ok && !r.stalls.length, brief(r));
    await put(SPORT + 10.5, -2.5, 'L', -90);
    r = await walk([{ s: SPORT + 10.5, y: -7.5, tol: 0.4, label: 'under the lift blade' }, { s: SPORT + 10.5, y: -16, tol: 0.5, label: 'end of the corridor' }]);
    check('lift blade: walking straight down the corridor under it is free', r.ok && !r.stalls.length, brief(r));
    await put(SPORT + 120 - 64, 0, 'L', 0);
    r = await walk([{ s: SPORT + 120 - 58, y: 0, tol: 0.5, label: 'under the Medical door blade' }, { s: SPORT + 120 - 25, y: 0, tol: 0.5, label: 'under the Medical mid blade' }, { s: SPORT + 120 + 10.5, y: 0, tol: 0.5, label: 'under the Medical corridor blade' }, { s: SPORT + 120 + 16, y: 0, tol: 0.5, label: 'beyond' }]);
    check('Medical hall blades: walking straight under them is free', r.ok && !r.stalls.length, brief(r));

    // Note: each board's posts stand at its ends; walking into one must stall (collision intact), walking between/around must pass.
    // Note: plates of one board share its posts; the widest plate sets the post spacing (as in the builder).
    const byKey = new Map();
    for (const p of info.posts) { const k = Math.round(p.s) + ':' + Math.round(p.y); const q = byKey.get(k); if (!q || p.w > q.w) byKey.set(k, p); }
    const boards = [...byKey.values()];
    const seen = new Set();
    for (const b of boards) {
      const key = Math.round(b.s) + ':' + Math.round(b.y);
      if (seen.has(key)) continue; seen.add(key);
      const postY = [b.y - b.w / 2 + 0.2, b.y + b.w / 2 - 0.2];
      const lvl = 'D';
      // Note: lane beside the board: stand 6 m east (+s) of the board on the free side and walk west past it, 1.4 m clear of the nearer post.
      const clearY = b.y + (Math.abs(b.y) > 0 ? Math.sign(b.y) * 0 : 0);
      void clearY;
      const nearPost = postY.reduce((a, c) => (Math.abs(c) < Math.abs(a) ? c : a));
      const passY = nearPost + (nearPost > 0 ? -1.6 : 1.6);
      await put(b.s + 6, passY, lvl, 180);
      r = await walk([{ s: b.s - 6, y: passY, tol: 0.6, label: 'passing ' + b.label }]);
      check(`${b.site} "${b.label}" at s=${Math.round(b.s)} y=${Math.round(b.y * 10) / 10}: walking past 1.6 m clear of the post is free`, r.ok && !r.stalls.length, brief(r));
      // Note: straight at the post: expect a stall, never passage through it.
      const tgt = postY[0];
      await put(b.s + 5, tgt, lvl, 180);
      // Note: a round post deflects the walker to about 0.3 m from its centre (radii 0.12 + 0.35) instead of stalling it; with no collision the path (0.1 m off centre) would pass within 0.1 m.
      r = await walk([{ s: b.s - 5, y: tgt, tol: 0.5, label: 'into the post' }], { maxStalls: 3, track: { s: b.s, y: tgt } });
      check(`${b.site} "${b.label}": walking straight at a post never reaches its centre (collision intact, no pass-through)`, r.minTrack !== undefined && r.minTrack >= 0.25, { minDistance: r.minTrack === undefined ? null : Math.round(r.minTrack * 100) / 100, stalls: r.stalls.length, end: r.end, post: { s: Math.round(b.s * 10) / 10, y: Math.round(tgt * 10) / 10 } });
      const a = await page.evaluate(() => ({ grounded: H.player.grounded, rho: H.geo.toCyl(H.player.pos).rho }));
      check(`${b.site} "${b.label}": player still grounded on the deck afterwards`, a.grounded && Math.abs(a.rho - 1675) < 0.6, a);
    }
    check('board geometry was found on the exit and the Sector 1 lanes', boards.some((b) => b.site === 'exit-board') && boards.some((b) => b.site === 'signpost-end'), boards.length);
  } finally { await browser.close().catch(() => {}); }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.error('FAILED: ' + failed.map((r) => r.name).join('; ')); process.exitCode = 1; }
})().catch((error) => { console.error(error); process.exitCode = 1; });
