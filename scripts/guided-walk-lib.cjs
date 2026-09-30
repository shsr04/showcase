// Note: shared browser walk harness: steers the real player with W and look input through physics, doors and collision at 2.4 m/s, paced 1:1 against the wall clock.
const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

exports.BASE = process.env.GUIDED_BASE || 'http://localhost:8788';

exports.launch = async (viewport) => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: viewport || { width: 960, height: 540 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  return { browser, context, page, errors };
};

exports.ready = (page) => page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });

// Note: installs window.__walk; every call returns plain JSON. Waypoints are {s, y, lvl: 'L'|'D', tol, label}; L = Home Core level, D = Ring Deck.
exports.install = (page) => page.evaluate(() => {
  const X = window.__halcyon, R = H.C.R_FLOOR, L = 2 * Math.PI * R, SPORT = H.C.HOME_CORE.portal.theta * R;
  const wrapD = (d) => ((((d + L / 2) % L) + L) % L) - L / 2;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cur = () => { const c = H.geo.toCyl(H.player.pos); return { s: ((c.theta * R) % L + L) % L, y: c.y, rho: c.rho }; };
  const r2 = (v) => Math.round(v * 100) / 100;
  const W = (window.__walk = { log: [], doorLog: new Map(), speed: 1, frames: 0 });
  // Note: nearest physics doors with their current open state; used for crossing records and stall diagnosis.
  const doorsNear = (radius) => {
    const c = cur(), out = [];
    for (const d of H.phys.doors || []) {
      const ds = wrapD((d.s === undefined ? c.s : d.s) - c.s), dy = (d.y === undefined ? c.y : d.y) - c.y, dist = Math.hypot(ds, dy);
      if (dist <= radius) { let open = null; try { open = !!d.isOpen(); } catch (e) { open = null; } out.push({ id: d.id, dist: r2(dist), open, axis: d.axis, s: r2(d.s), y: r2(d.y), w: r2(d.width) }); }
    }
    return out.sort((a, b) => a.dist - b.dist);
  };
  W.doorsNear = doorsNear;
  W.cur = () => { const c = cur(); return { s: r2(c.s), y: r2(c.y), rho: r2(c.rho), u: r2(c.s - SPORT) }; };
  W.walk = async (wps, o = {}) => {
    const maxSec = o.maxSec || 900, speed = o.speed || W.speed || 1, res = { reached: [], stalls: [], frames: 0, ok: false, t0: H.ops.clock.t, start: W.cur() };
    const wall0 = performance.now(), game0 = W.frames;
    let i = 0, last = cur(), lastF = 0, side = 1, sideTries = 0, nearLog = 0;
    X.key('KeyW', true);
    while (i < wps.length && W.frames / 60 < maxSec + game0 / 60) {
      const q = cur(), wp = wps[i];
      const ds = wrapD(wp.s - q.s), dy = wp.y - q.y, d = Math.hypot(ds, dy);
      if (d < (wp.tol || 0.6)) { res.reached.push({ label: wp.label || i, at: W.cur(), gameT: r2(H.ops.clock.t), frames: res.frames, doors: doorsNear(6).slice(0, 3) }); i++; continue; }
      X.look((Math.atan2(dy, ds) * 180) / Math.PI, 0);
      X.key('KeyW', true);
      X.step(3); res.frames += 3; W.frames += 3;
      // Note: fall and respawn detection: a jump of more than 0.6 m in 0.05 s, or no ground contact for more than one second.
      {
        const q3 = cur(), step = Math.hypot(wrapD(q3.s - q.s), q3.y - q.y, q3.rho - q.rho);
        if (step > 0.6) (res.jumps = res.jumps || []).push({ at: W.cur(), step: r2(step), frames: res.frames });
        if (H.player.grounded) W.airFrames = 0; else W.airFrames = (W.airFrames || 0) + 3;
        if (W.airFrames > 60 && !(res.falls && res.falls.length && res.falls[res.falls.length - 1].frames > res.frames - 60)) (res.falls = res.falls || []).push({ at: W.cur(), frames: res.frames });
      }
      if (o.track) { const q4 = cur(), dt4 = Math.hypot(wrapD(q4.s - o.track.s), q4.y - o.track.y); if (res.minTrack === undefined || dt4 < res.minTrack) res.minTrack = dt4; }
      if (o.onStep) o.onStep(q, res);
      // Note: door crossing record: the first frame a door is within 3 m and the last state before passing.
      for (const dd of doorsNear(3)) { const k = dd.id; const prev = W.doorLog.get(k); if (!prev) W.doorLog.set(k, { first: { frames: W.frames, open: dd.open, dist: dd.dist }, min: dd.dist, openAtMin: dd.open }); else if (dd.dist < prev.min) { prev.min = dd.dist; prev.openAtMin = dd.open; } }
      // Note: real-time pacing: 3 frames = 0.05 s of game time.
      const wantWall = wall0 + ((W.frames - game0) / 60 / speed) * 1000, now = performance.now();
      if (wantWall > now) await sleep(wantWall - now);
      if (res.frames - lastF >= 90) {
        const q2 = cur();
        if (Math.hypot(wrapD(q2.s - last.s), q2.y - last.y) < 0.4) {
          const rec = { at: W.cur(), target: { label: wp.label || i, s: wp.s, y: wp.y }, doors: doorsNear(5), frames: res.frames, gameT: r2(H.ops.clock.t) };
          res.stalls.push(rec);
          if (res.stalls.length > (o.maxStalls || 6)) { X.key('KeyW', false); res.ok = false; res.failed = 'stalled'; res.end = W.cur(); res.t1 = H.ops.clock.t; res.wall = (performance.now() - wall0) / 1000; return res; }
          X.key('KeyW', false);
          X.key(side > 0 ? 'KeyD' : 'KeyA', true); X.step(20); res.frames += 20; W.frames += 20; X.key(side > 0 ? 'KeyD' : 'KeyA', false);
          side = -side; sideTries++;
        }
        last = cur(); lastF = res.frames;
      }
      if (i === 0 && o.firstFrameProbe && res.frames === 3) o.firstFrameProbe(res);
      void nearLog;
    }
    X.key('KeyW', false); X.step(6); W.frames += 6;
    res.jumps = res.jumps || []; res.falls = res.falls || [];
    res.ok = i >= wps.length && !res.jumps.length && !res.falls.length; res.end = W.cur(); res.t1 = H.ops.clock.t; res.wall = (performance.now() - wall0) / 1000; res.gameSec = r2(res.frames / 60);
    return res;
  };
  // Note: holds a real key for n frames (1:1 paced) without steering, e.g. waiting at a door.
  W.wait = async (sec) => { const w0 = performance.now(); X.key('KeyW', false); let f = 0; while (f < sec * 60) { X.step(3); f += 3; W.frames += 3; const want = w0 + (f / 60) * 1000, now = performance.now(); if (want > now) await sleep(want - now); } return r2(H.ops.clock.t); };
  W.aimAt = (pos) => {
    const eye = H.player.eye([0, 0, 0]), v = H.v3.sub([0, 0, 0], pos, eye), tg = H.geo.tangent(H.player.pos);
    const yaw = Math.atan2(v[1], H.v3.dot(v, tg)), pitch = Math.asin(Math.max(-1, Math.min(1, H.v3.dot(H.v3.normalize([0, 0, 0], v), H.geo.up(H.player.pos)))));
    X.look((yaw * 180) / Math.PI, (pitch * 180) / Math.PI); X.step(2); W.frames += 2;
    return { yaw: r2((yaw * 180) / Math.PI), pitch: r2((pitch * 180) / Math.PI) };
  };
  W.interact = () => { X.press('interact'); X.step(3); W.frames += 3; const c = H.interact.current; return c ? { id: c.id, prompt: c.prompt } : null; };
  W.yawTo = (s, y) => { const q = cur(); X.look((Math.atan2(y - q.y, wrapD(s - q.s)) * 180) / Math.PI, 0); X.step(1); W.frames += 1; };
  return { R, L, SPORT };
});
