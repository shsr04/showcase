// Note: fast probe (the slow original was removed, see git 7f1257b): each route arrow glyph must agree with the camera's right vector when a player stands at the viewer point and faces the plate.
const { probe } = require('./lib/harness.cjs');

probe({ file: __filename, log: 'guided-h1-sign-arrow-check' }, async (h) => {
  // Note: the old check waited 1 s of free-running frames after Ready; the same second is stepped.
  const { page } = await h.page({ settle: 60, walker: false });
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
  h.log('route signs found:', rows.length);
  for (const r of rows) {
    const expected = Math.abs(r.angleDeg) <= 40 ? '↑' : Math.abs(r.angleDeg) >= 140 ? '↓' : r.angleDeg > 0 ? '→' : '←';
    h.check(`${r.site} "${r.label}" -> ${r.to}: glyph ${r.glyph} matches the camera (${r.angleDeg} deg right of forward) and the viewer is in front of the plate`, r.glyph === expected && r.front, r);
  }
  h.check('route signs exist on both exits and the hall', rows.some((r) => r.site === 'core-exit') && rows.some((r) => r.site === 'exit-board') && rows.some((r) => r.site === 'signpost-end'), rows.length);
});
