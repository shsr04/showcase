// Note: fast probe (the slow original was removed, see git 7f1257b): hung blades must not block, board posts must still collide, nothing may drop or respawn the player.
const { probe } = require('./lib/harness.cjs');

probe({ file: __filename, log: 'guided-h1-geometry-walk' }, async (h) => {
  // Note: the old walk waited 1 s of free-running frames after Ready; the same second is stepped.
  const { page } = await h.page({ settle: 60 });
  const SPORT = await page.evaluate(() => H.C.HOME_CORE.portal.theta * H.C.R_FLOOR);
  const info = await page.evaluate(() => {
    const R = H.C.R_FLOOR, L = 2 * Math.PI * R, posts = [];
    for (const sg of H.ring.signs) {
      if ((sg.site !== 'exit-board' && sg.site !== 'signpost-end') || sg.mount !== 'posts') continue;
      const c = H.geo.toCyl(sg.pos);
      posts.push({ site: sg.site, label: sg.label, s: ((c.theta * R) % L + L) % L, y: c.y, w: sg.w, n: sg.n });
    }
    return { posts };
  });
  h.log('board plates found:', info.posts.length);
  // Note: test fixture only (as in the old walk): stand at a start point through __halcyon.teleport, then walk with W.
  const put = (s, y, lvl, yaw) => page.evaluate(([s, y, lvl, yaw]) => { const X = window.__halcyon, R = H.C.R_FLOOR, rho = lvl === 'L' ? H.C.HOME_CORE.floorRho : R; X.teleport({ pos: H.geo.cyl(s / R, y, rho), look: H.geo.tangent(H.geo.cyl(s / R, y, rho)) }); X.look(yaw, 0); X.step(30); return window.__walk.cur(); }, [s, y, lvl, yaw]);
  const walk = (wps, o) => h.walk(page, wps, o);
  const brief = h.brief;

  await put(SPORT - 28, 2.5, 'L', -90);
  let r = await walk([{ s: SPORT - 28, y: -6, tol: 0.5, label: 'through the hall blade' }]);
  h.check('hall blade: walking straight under it is free (no stall, fall or jump)', r.ok && !r.stalls.length, brief(r));
  await put(SPORT - 26, 0, 'L', 0);
  r = await walk([{ s: SPORT - 12, y: 0, tol: 0.5, label: 'under the mid-hall blade' }, { s: SPORT + 10.5, y: 0, tol: 0.5, label: 'under the corridor blade' }, { s: SPORT + 16, y: 0, tol: 0.5, label: 'beyond the corridor blade' }]);
  h.check('mid-hall and corridor blades: walking straight under them along the hall is free', r.ok && !r.stalls.length, brief(r));
  await put(SPORT + 10.5, -2.5, 'L', -90);
  r = await walk([{ s: SPORT + 10.5, y: -7.5, tol: 0.4, label: 'under the lift blade' }, { s: SPORT + 10.5, y: -16, tol: 0.5, label: 'end of the corridor' }]);
  h.check('lift blade: walking straight down the corridor under it is free', r.ok && !r.stalls.length, brief(r));
  await put(SPORT + 120 - 64, 0, 'L', 0);
  r = await walk([{ s: SPORT + 120 - 58, y: 0, tol: 0.5, label: 'under the Medical door blade' }, { s: SPORT + 120 - 25, y: 0, tol: 0.5, label: 'under the Medical mid blade' }, { s: SPORT + 120 + 10.5, y: 0, tol: 0.5, label: 'under the Medical corridor blade' }, { s: SPORT + 120 + 16, y: 0, tol: 0.5, label: 'beyond' }]);
  h.check('Medical hall blades: walking straight under them is free', r.ok && !r.stalls.length, brief(r));

  // Note: plates of one board share its posts; the widest plate sets the post spacing (as in the builder).
  const byKey = new Map();
  for (const p of info.posts) { const k = Math.round(p.s) + ':' + Math.round(p.y); const q = byKey.get(k); if (!q || p.w > q.w) byKey.set(k, p); }
  const boards = [...byKey.values()];
  const seen = new Set();
  for (const b of boards) {
    const key = Math.round(b.s) + ':' + Math.round(b.y);
    if (seen.has(key)) continue; seen.add(key);
    const postY = [b.y - b.w / 2 + 0.2, b.y + b.w / 2 - 0.2];
    const nearPost = postY.reduce((a, c) => (Math.abs(c) < Math.abs(a) ? c : a));
    const passY = nearPost + (nearPost > 0 ? -1.6 : 1.6);
    await put(b.s + 6, passY, 'D', 180);
    r = await walk([{ s: b.s - 6, y: passY, tol: 0.6, label: 'passing ' + b.label }]);
    h.check(`${b.site} "${b.label}" at s=${Math.round(b.s)} y=${Math.round(b.y * 10) / 10}: walking past 1.6 m clear of the post is free`, r.ok && !r.stalls.length, brief(r));
    const tgt = postY[0];
    await put(b.s + 5, tgt, 'D', 180);
    // Note: a round post deflects the walker to about 0.3 m from its centre (radii 0.12 + 0.35) instead of stalling it; with no collision the path would pass within 0.1 m.
    r = await walk([{ s: b.s - 5, y: tgt, tol: 0.5, label: 'into the post' }], { maxStalls: 3, track: { s: b.s, y: tgt } });
    h.check(`${b.site} "${b.label}": walking straight at a post never reaches its centre (collision intact, no pass-through)`, r.minTrack !== undefined && r.minTrack >= 0.25, { minDistance: r.minTrack === undefined ? null : Math.round(r.minTrack * 100) / 100, stalls: r.stalls.length, end: r.end, post: { s: Math.round(b.s * 10) / 10, y: Math.round(tgt * 10) / 10 } });
    const a = await page.evaluate(() => ({ grounded: H.player.grounded, rho: H.geo.toCyl(H.player.pos).rho }));
    h.check(`${b.site} "${b.label}": player still grounded on the deck afterwards`, a.grounded && Math.abs(a.rho - 1675) < 0.6, a);
  }
  // Note: F5 removed the standalone posts; the exit plates ride on the portal canopy (mount beam) and carry no collider, so no post may remain.
  h.check('no standalone sign posts remain (exit plates are canopy-mounted)', boards.length === 0, boards.length);
});
