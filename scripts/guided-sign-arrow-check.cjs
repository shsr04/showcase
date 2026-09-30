// Note: geometry sanity check for route signs (not a wayfinding proof): each arrow glyph must agree with the camera's right vector when a player stands at the viewer point and faces the plate.
const lib = require('./guided-walk-lib.cjs');
const evidence = require('./guided-evidence-lib.cjs');

evidence.tee(process.env.GUIDED_LOG_NAME || 'guided-h1-sign-arrow-check', process.env.GUIDED_LOG_NOTE);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };

(async () => {
  const { browser, page } = await lib.launch();
  try {
    await page.goto(lib.BASE + '/endurance/?autostart=1&skipIntro=1&nosound=1&quality=low', { waitUntil: 'load' });
    await lib.ready(page);
    await page.waitForTimeout(1000);
    const rows = await page.evaluate(() => {
      const X = window.__halcyon, R = H.C.R_FLOOR, L = 2 * Math.PI * R, FR = H.C.HOME_CORE.floorRho, v3 = H.v3;
      const wrap = (d) => ((((d + L / 2) % L) + L) % L) - L / 2;
      const out = [];
      for (const sg of H.ring.signs.filter((q) => q.route)) {
        const rho = Math.hypot(sg.pos[0], sg.pos[2]), onLevel = rho > R + 1, base = onLevel ? FR : R;
        const c = H.geo.toCyl(sg.pos), ss = ((c.theta * R) % L + L) % L;
        for (const r of sg.route) {
          const viewer = r.viewer;
          const vp = H.geo.cyl(viewer.s / R, viewer.y, base);
          X.teleport({ pos: vp, look: H.geo.tangent(vp) });
          X.look((Math.atan2(c.y - viewer.y, wrap(ss - viewer.s)) * 180) / Math.PI, 0);
          X.step(1);
          const p = H.player.snapshot(), fwd = p.forward, up = p.viewUp, right = v3.cross([0, 0, 0], fwd, up);
          const t = H.geo.tangent(vp), ds = wrap(r.anchor.s - viewer.s), dy = r.anchor.y - viewer.y;
          const d = [t[0] * ds, dy + t[1] * ds, t[2] * ds];
          const rc = v3.dot(d, right), fc = v3.dot(d, fwd), ang = (Math.atan2(rc, fc) * 180) / Math.PI;
          const front = v3.dot(sg.n, v3.sub([0, 0, 0], vp, sg.pos)) > 0;
          out.push({ label: sg.label, to: r.to, glyph: r.glyph, angleDeg: Math.round(ang), front, site: sg.site });
        }
      }
      return out;
    });
    console.log('route signs found:', rows.length);
    for (const r of rows) {
      const expected = Math.abs(r.angleDeg) <= 40 ? '↑' : Math.abs(r.angleDeg) >= 140 ? '↓' : r.angleDeg > 0 ? '→' : '←';
      check(`${r.site} "${r.label}" -> ${r.to}: glyph ${r.glyph} matches the camera (${r.angleDeg} deg right of forward) and the viewer is in front of the plate`, r.glyph === expected && r.front, r);
    }
    check('route signs exist on both exits and the hall', rows.some((r) => r.site === 'core-exit') && rows.some((r) => r.site === 'exit-board') && rows.some((r) => r.site === 'signpost-end'), rows.length);
  } finally { await browser.close().catch(() => {}); }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.error('FAILED: ' + failed.map((r) => r.name).join('; ')); process.exitCode = 1; }
})().catch((error) => { console.error(error); process.exitCode = 1; });
