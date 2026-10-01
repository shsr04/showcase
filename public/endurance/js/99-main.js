'use strict';
/* ==== 99-main.js ==== */
window.__halcyonFile = "99-main.js";
{ try {
// Note: boot sequence, main loop, app state and the window.__halcyon debug/test API.
(() => {
  const $ = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // Note: ?dev=1 enables development facilities (time and orbit sliders, ship-map travel); the debug API stays available to tests.
  H.app.dev = H.url.flag('dev');
  H.app.console = H.app.console || null;
  // Note: development time scale 0 freezes the world (debug API only); every other stop condition lives in H.ops.worldRunning.
  if (H.ops && H.ops.worldRunning) {
    const running0 = H.ops.worldRunning;
    // Note: the world also stands still while a run is being opened and during the intro flight, so the first controllable frame reads the clock of the opening (D214 10:05:01, t=2, for a fresh run).
    H.ops.worldRunning = () => running0() && !(H.time.baseTimeScale === 0) && !H.app.opening && !H.app.newAttemptBusy && H.camera.mode !== 'intro';
  }

  let stepT = performance.now(), stepLabel = 'start';
  function progress(frac, label) {
    if (label && label !== stepLabel) {
      const now = performance.now();
      console.info(`[endurance] ${stepLabel}: ${Math.round(now - stepT)} ms`);
      stepT = now; stepLabel = label;
    }
    // Note: cheap non-blocking status poll so finished programs are timed close to their real completion.
    if (H.gl.ctx) H.gl.pollPending();
    const bar = $('loading-bar'), lab = $('loading-label');
    const pct = Math.round(H.M.clamp(frac, 0, 1) * 100);
    if (bar) bar.style.width = pct + '%';
    if (lab && label) lab.textContent = label;
    H.events.emit('progress', { fraction: frac, label });
  }

  // Note: the one place that hands control to the player; a request that arrives while a run is being opened waits for the opening and then runs once.
  H.app.start = (fromGesture, opts) => {
    if (H.app.started || !H.app.ready) return;
    if (H.app.opening || H.app.newAttemptBusy) { H.app.pendingStart = { fromGesture, opts }; return; }
    // Note: an unreadable save or an ended run blocks play; only "Start new attempt" leaves those screens.
    if (H.ops && H.ops.save && (H.ops.save.compat || H.ops.run.status === 'ended')) { if (H.ui && H.ui.syncRunScreen) H.ui.syncRunScreen(); return; }
    H.app.started = true;
    document.body.classList.add('started');
    const t = $('title');
    // Note: without a user gesture (autostart, tests) the title is removed at once instead of fading.
    if (t) t.classList.add(fromGesture ? 'fade' : 'hidden');
    const skip = !!(opts && opts.skipIntro) || H.url.flag('skipIntro') || H.url.flag('skipintro') || !!H.app.resumedRun;
    H.camera.setMode(skip ? 'walk' : 'intro');
    H.app.introStart = H.time.real;
    if (fromGesture) H.input.requestLock();
    H.events.emit('start', { skipIntro: skip, gesture: !!fromGesture });
  };
  H.app.setPaused = (p) => {
    p = !!p;
    if (H.app.paused === p) return;
    H.app.paused = p;
    H.input.clear();
    if (p) H.input.exitLock();
    H.events.emit('pause', { paused: p });
  };
  H.app.resume = (fromGesture) => {
    H.app.setPaused(false);
    if (fromGesture && H.camera.mode === 'walk' && !H.input.consoleOpen()) H.input.requestLock();
  };

  function fallback(msg) {
    const fb = $('fallback');
    if (msg && $('fallback-msg')) $('fallback-msg').textContent = msg;
    if (fb) fb.classList.remove('hidden');
    const t = $('title');
    if (t) t.classList.add('hidden');
  }

  // Note: a view is {pos: feet [x,y,z], yaw, pitch (deg, local frame), hour?, phase?}; used by ?pos=&look=, resume and bookmarks.
  const DEG = H.C.DEG, vUp = [0, 0, 0], vLift = [0, 0, 0];
  H.app.applyView = (v) => {
    if (!v || !Array.isArray(v.pos) || v.pos.length !== 3 || !v.pos.every(Number.isFinite)) return false;
    const rho = Math.hypot(v.pos[0], v.pos[2]);
    if (!(rho > 1 && rho < H.C.R_OUTER + 20) || Math.abs(v.pos[1]) > 1200) return false;
    H.geo.up(v.pos, vUp);
    H.v3.addScaled(vLift, v.pos, vUp, 0.3);
    const g = H.phys.groundBelow(vLift);
    if (!g || g.rho - Math.hypot(vLift[0], vLift[2]) > 3.2) return false;
    H.player.teleport(vLift.slice(), null);
    if (!H.player.grounded) return false;
    if (Number.isFinite(v.yaw)) H.player.setLook(v.yaw * DEG, (Number.isFinite(v.pitch) ? v.pitch : 0) * DEG);
    H.camera.update(1);
    return true;
  };
  H.app.viewFromUrl = () => {
    if (!H.url.has('pos')) return null;
    const ps = String(H.url.get('pos')).split(',').map(Number), lk = String(H.url.get('look') || '').split(',').map(Number);
    if (ps.length !== 3 || !ps.every(Number.isFinite)) return null;
    return { pos: ps, yaw: Number.isFinite(lk[0]) ? lk[0] : null, pitch: Number.isFinite(lk[1]) ? lk[1] : 0 };
  };
  // Note: the player's safe view for bookmarks and view links; while riding, airborne or wading it falls back to the last safe grounded spot (gameplay persistence uses playerState).
  H.app.viewState = () => {
    const P = H.player;
    const safe = !(P.attached || P.platform || !P.grounded || P.inWater) || !P.lastSafe;
    const pos = (safe ? P.pos : P.lastSafe).slice();
    return { pos, yaw: P.yaw / DEG, pitch: P.pitch / DEG, hour: H.time.shipHour, phase: ((H.time.orbitPhase / DEG) % 360 + 360) % 360, label: H.zone.label(pos, H.zone.at(pos)) };
  };
  // Note: FIX-F6: the gameplay player state for the current-run save: the exact pose, a lift attachment, a float, airborne or wading, and a cab seat.
  H.app.playerState = () => {
    const P = H.player, s = H.phys.poseState();
    s.seat = H.elevators && H.elevators.seats ? H.elevators.seats.seated : null;
    s.label = H.zone.label(P.pos, P.zone);
    return s;
  };
  // Note: FIX-F6: restores a playerState at the saved instant; returns '' or why the saved pose is physically invalid.
  H.app.applyPlayer = (s) => {
    let why = '';
    try { why = H.phys.restorePose(s); } catch (e) { why = 'restore failed: ' + e.message; }
    if (why) return why;
    const P = H.player, E = H.elevators;
    if (s.seat && E && E.seats && E.seats.sitAt) {
      const f = P.forward.slice(), pitch = P.pitch;
      if (E.seats.sitAt(s.seat.id, s.seat.k)) { H.v3.copy(P.forward, f); P.pitch = pitch; }
    }
    H.camera.update(1);
    return '';
  };
  const VIEW_KEYS = ['pos', 'look', 'hour', 'phase', 'place', 'autostart', 'skipIntro', 'skipintro'];
  H.app.viewLink = (v) => {
    v = v || H.app.viewState();
    const keep = [];
    for (const [k, val] of H.url.params) if (!VIEW_KEYS.includes(k)) keep.push(encodeURIComponent(k) + '=' + encodeURIComponent(val));
    const f2 = (x) => (Math.round(x * 100) / 100).toString(), f1 = (x) => (Math.round(x * 10) / 10).toString();
    keep.push('pos=' + v.pos.map(f2).join(','), 'look=' + f1(v.yaw) + ',' + f1(v.pitch), 'hour=' + f2(v.hour), 'phase=' + f1(v.phase));
    const base = String(location.href).split('#')[0].split('?')[0];
    return base + '?' + keep.join('&');
  };

  async function placeStart(options) {
    const forceFresh = !!(options && options.fresh);
    // Note: a restored run resumes at its saved view (the player is part of the current-run state).
    const rest = !forceFresh && H.ops && H.ops.save && H.ops.save.restored ? H.ops.save.restored : null;
    const saved = rest ? rest.view : null;
    // Note: a view link (?pos=) overrides the saved position only with ?dev=1; otherwise it would be a teleport.
    if (saved && !(H.app.dev && H.url.has('pos'))) {
      // Note: FIX-F6: resume the exact saved player state (also aboard a moving lift); the safe view is only the fallback for a physically invalid pose.
      H.phys.resuming = true;
      try {
        if (rest.player) {
          const why = H.app.applyPlayer(rest.player);
          if (!why) { if (Array.isArray(saved.pos)) H.player.lastSafe = saved.pos.slice(); H.app.startView = saved; H.app.resumedRun = true; return; }
          H.warn('run resume: saved player pose is not physically valid (' + why + '); resuming at the last safe spot');
        }
        if (H.app.applyView(saved)) { H.app.startView = saved; H.app.resumedRun = true; return; }
      } finally { H.phys.resuming = false; }
      H.warn('run resume: saved position has no ground');
    }
    const view = forceFresh ? null : H.app.viewFromUrl();
    if (view) {
      if (H.app.applyView(view)) { H.app.startView = view; await openingAdvance(0); return; }
      H.warn('view link: no ground at ' + view.pos.join(','));
    }
    const want = forceFresh ? 'home-cabin' : H.url.get('place') || 'home-cabin';
    let p = H.places.get(want) || H.places.get('home-cabin');
    if (!p) {
      const d = H.geo.deckPoint(0.01, 0, 0);
      p = { pos: d.pos, look: d.t };
    }
    H.player.teleport(p.pos, p.look);
    // Note: fresh story starts after the existing D214 10:05:00 debris event (world t=1); advance the authoritative simulation to t=2 (10:05:01), including its physical effects and annunciation.
    const story = forceFresh || (!rest && !view && (!H.url.get('place') || H.url.get('place') === 'home-cabin'));
    // Note: view links (?pos=, ?place=) start at t=0 with no opening; the pre-roll from the 10:00 boot clock still runs (E-004, E-005).
    await openingAdvance(story ? 2 : rest ? -Infinity : 0);
  }
  // Note: advances the authoritative simulation silently from the boot clock to world t = goal (no-op when already there).
  async function openingAdvance(goal) {
    if (H.ops && H.ops.clock.t < goal) {
      const remaining = goal - H.ops.clock.t;
      if (H.simThread && H.simThread.mode === 'worker') {
        await H.simThread.jump(remaining);
      } else {
        const hold = H.ops.save && H.ops.save.hold;
        if (H.ops.save) H.ops.save.hold = true;
        try { H.ops.advance(remaining, Math.ceil(remaining / H.ops.clock.DT) + 2); }
        finally { if (H.ops.save) H.ops.save.hold = hold; }
      }
      // Note: the opening is complete only when the page mirror itself reads 2 s; a short remainder is advanced once more before control can be handed over.
      for (let n = 0; n < 3 && H.ops.clock.t < goal - 1e-6; n++) {
        const left = goal - H.ops.clock.t;
        if (H.simThread && H.simThread.mode === 'worker') await H.simThread.jump(left);
        else H.ops.advance(left, Math.ceil(left / H.ops.clock.DT) + 2);
      }
      H.time.sync();
      H.env.jumpNext = true; H.env.snapNext = true;
      H.env.update(0);
    }
  }
  // Note: every path that establishes a run's opening (first load, reload onto a fresh run, in-place Start new attempt) goes through here; H.app.opening gates control until it is done.
  H.app.openRun = async (options) => {
    H.app.opening = true;
    try { await placeStart(options); }
    finally {
      H.app.opening = false;
      const p = H.app.pendingStart;
      H.app.pendingStart = null;
      if (p && !H.app.newAttemptBusy && H.app.ready) H.app.start(p.fromGesture, p.opts);
    }
  };

  H.app.newAttemptInPlace = async ({ seed, prepareStorage } = {}) => {
    if (!H.app.ready || !H.simThread || H.simThread.mode !== 'worker' || !H.simThread.restart) throw new Error('in-place new attempt requires a ready simulation worker');
    H.app.newAttemptBusy = true;
    H.app.pendingStart = null;
    if (H.input) { H.input.clear(); H.input.exitLock(); }
    // Note: while the new world boots the title cannot be used to begin: Begin is disabled and shows why.
    const boardEl = $('board'), newEl = $('title-new'), confirmEl = $('title-confirm');
    if (boardEl) { boardEl.disabled = true; boardEl.textContent = 'Preparing the new run…'; boardEl.setAttribute('aria-label', 'Preparing the new run'); }
    if (newEl) newEl.classList.add('hidden');
    if (confirmEl) confirmEl.classList.add('hidden');
    try {
      const result = await H.simThread.restart({ seed, prepareStorage });
      H.app.started = false;
      H.app.resumedRun = false;
      H.app.startView = null;
      H.app.console = null;
      if (H.ops && H.ops.ui && H.ops.ui.close) H.ops.ui.close();
      if (H.app.paused) H.app.setPaused(false);
      document.body.classList.remove('started', 'run-blocked', 'console', 'ops-console', 'paused');
      const runScreen = $('run-screen'), confirm = $('title-confirm'), title = $('title');
      if (runScreen) runScreen.classList.add('hidden');
      if (confirm) confirm.classList.add('hidden');
      if (title) title.classList.remove('fade', 'hidden');
      if (H.ui && H.ui.syncRunScreen) H.ui.syncRunScreen();
      if (H.ui && H.ui.syncBoard) H.ui.syncBoard();
      H.camera.setMode('intro');
      await H.app.openRun({ fresh: true });
      H.camera.update(1);
      H.env.update(0);
      H.app.introStart = H.time.real;
      H.app.newAttemptBusy = false;
      if (boardEl) boardEl.disabled = false;
      if (H.ui && H.ui.syncBoard) H.ui.syncBoard();
      // Note: a Begin pressed while the run was being prepared starts it now, once, after the opening is complete.
      const queued = H.app.pendingStart;
      H.app.pendingStart = null;
      if (queued) H.app.start(queued.fromGesture, queued.opts);
      else if (H.url.flag('autostart')) H.app.start(false, { skipIntro: true });
      return result;
    } catch (error) {
      H.app.newAttemptBusy = false;
      if (boardEl) boardEl.disabled = false;
      if (H.ui && H.ui.syncBoard) H.ui.syncBoard();
      throw error;
    }
  };

  async function boot() {
    const t0 = performance.now();
    const canvas = $('c');
    if (!H.gl.init(canvas)) {
      H.warn('WebGL2 unavailable');
      fallback('This showcase needs WebGL 2, which your browser or device does not provide.');
      return;
    }
    // Note: programs created during boot are only submitted; their status is read in 'Compiling materials'.
    H.gl.batching = true;
    progress(0.03, 'Opening the airlock');
    H.render.init();
    H.input.attach(canvas);
    const mods = H.modules.slice().sort((a, b) => a.order - b.order);
    const total = mods.length * 2 + 3;
    let done = 1;
    const ctx = {
      gl: H.gl.ctx,
      Q: H.Q,
      progress: (fr, label) => progress((done + H.M.clamp(fr, 0, 1)) / total, label),
    };
    for (const m of mods) {
      progress(done / total, m.label || 'Building ' + m.name);
      await tick();
      const ts = performance.now();
      if (m.init) {
        try { await m.init(ctx); } catch (e) { H.error(m.name + '.init', e); }
      }
      m.initMs = performance.now() - ts;
      done++;
    }
    progress(done / total, 'Compiling materials');
    await tick();
    H.mat.build();
    // Note: SHADER-FIX: without KHR_parallel_shader_compile a late compile would block a frame, so ops effect programs join the end of the boot batch.
    if (!H.gl.ext.parallel) H.gl.submitLate();
    await H.gl.finishPending((fr) => progress((done + fr) / total, 'Compiling materials'));
    H.gl.batching = false;
    done++;
    for (const m of mods) {
      if (!m.lateInit) { done++; continue; }
      progress(done / total, 'Finishing ' + m.name);
      await tick();
      const ts = performance.now();
      try { await m.lateInit(ctx); } catch (e) { H.error(m.name + '.lateInit', e); }
      m.lateInitMs = performance.now() - ts;
      done++;
    }
    // Note: variants for meshes created in lateInit; waits only if something new was submitted.
    H.mat.prepare();
    if (H.gl.pendingList.length) {
      H.gl.batching = true;
      progress(0.9, 'Compiling late materials');
      await tick();
      await H.gl.finishPending((fr) => progress(0.9 + 0.08 * fr, 'Compiling late materials'));
      H.gl.batching = false;
    }
    // Note: the worker owns the clock; wait until it is ready before the fresh-world advance or the request can be lost in frame buffering.
    if (H.simThread && H.simThread.mode === 'worker' && H.simThread.start) {
      try { await H.simThread.start(); }
      catch (_) { /* Note: the simulation host records the worker error and restores main-thread authority. */ }
    }
    await H.app.openRun();
    // Note: SHADER-FIX (Q19): deferred console screens/plates near the start view are built now, before the first frame (the rest follow after Ready).
    for (const f of H.app.flushNear || []) { try { f(); } catch (e) { H.error('deferred near build', e); } }
    progress(0.98, 'Spinning up');
    await tick();
    try { H.render.frame(1 / 60); } catch (e) { H.error('first frame', e); }
    H.gl.checkError('boot');
    H.app.bootMs = performance.now() - t0;
    progress(1, 'Ready');
    H.app.ready = true;
    H.app.readyAt = performance.now();
    document.body.classList.add('ready');
    const b = $('board');
    if (b) b.disabled = false;
    H.events.emit('ready', { bootMs: H.app.bootMs });
    if (H.url.flag('autostart')) H.app.start(false);
    requestAnimationFrame(loop);
  }

  let last = performance.now();
  let dbgT = 0;
  const debugEl = $('debug');
  if (H.url.flag('debug') && debugEl) debugEl.classList.remove('hidden');
  function loop(t) {
    requestAnimationFrame(loop);
    // Note: SHADER-FIX: after the first frame, ops effect programs compile in the background one at a time (each logged with its own time).
    if (H.gl.pendingList.length) H.gl.pollPending();
    if (H.gl.lateQueue.length && !H.gl.pendingList.some((e) => e.late)) H.gl.submitLate(1);
    let dt = (t - last) / 1000;
    last = t;
    if (H.app.manual || document.hidden) return;
    dt = H.M.clamp(dt, 0, 0.1);
    try { H.render.frame(dt); } catch (e) { H.error('frame', e); }
    if (H.camera.mode === 'intro' && !H.camera.override && H.time.real - (H.app.introStart || 0) > 1.0) H.camera.setMode('walk');
    if (H.url.flag('debug') && debugEl && (dbgT += dt) > 0.25) {
      dbgT = 0;
      const s = H.render.stats, p = H.player;
      const cy = H.geo.toCyl(p.pos);
      debugEl.textContent = `${s.fps.toFixed(0)} fps  ${s.frameMs.toFixed(1)} ms  cpu ${s.cpuMs.toFixed(1)} ms\n` +
        `draws ${s.drawCalls}  tris ${(s.tris / 1000).toFixed(0)}k  scale ${s.renderScale.toFixed(2)}  ${s.width}x${s.height}\n` +
        H.gl.gpuTime.line() + (H.glass && H.glass.off && H.glass.off.length ? '  glassoff ' + H.glass.off.join(',') : '') + '\n' +
        `${H.Q.name}  depth ${H.gl.reversedZ ? 'reversed' : 'log'}  zone ${p.zone}  ${p.grounded ? 'ground ' + p.surface : 'air'}\n` +
        `θ ${(cy.theta / H.C.DEG).toFixed(2)}°  y ${cy.y.toFixed(2)}  ρ ${cy.rho.toFixed(2)}  phase ${H.time.phaseDeg().toFixed(0)}°  ship ${H.time.dayClock()}  world ${H.ops ? H.ops.clock.t.toFixed(0) : '-'} s${H.ops && !H.ops.worldRunning() ? ' (stopped)' : ''}\n` +
        H.zone.label(p.pos, p.zone);
    }
  }

  // Note: core fallback wiring for the title; the UI module may add more on the 'start' event.
  const title = $('title');
  if (title) title.addEventListener('click', () => { if (H.app.ready) H.app.start(true); });

  const snapshotEnv = () => ({
    sunVis: H.env.sunVis, night: H.env.night, artificial: H.env.artificial, phaseDeg: H.time.phaseDeg(), timeScale: H.time.timeScale,
    sunDir: H.env.sunDir.slice(), planetDir: H.env.planetDir.slice(), moonDir: H.env.moonDir.slice(), sunSepDeg: H.env.sunSep / H.C.DEG,
    exposure: H.env.exposure, spin: H.time.spin, real: H.time.real, shipHour: H.time.shipHour, clock: H.time.clock(),
    shipLight: H.env.shipLight, daylight: H.env.daylight, eclipseNight: H.env.eclipseNight, lampLevel: H.env.lampLevel, lampColor: H.env.lampColor.slice(),
    inEclipse: H.env.inEclipse, eclipseIn: H.env.eclipseIn, eclipseLeft: H.env.eclipseLeft, eclipseStage: H.env.eclipseStage, eclipsePrep: H.env.eclipsePrep,
    powerMode: H.env.power.mode, rain: H.env.rain, wet: H.env.wet, orbitPeriod: H.time.orbitPeriod, worldT: H.ops ? H.ops.clock.t : null,
  });
  // Note: development jump: advances world time through normal fixed ticks (never a station operation); saves once afterwards.
  const opsDebug = {
    get H() { return H.ops; },
    advance(seconds) {
      const O = H.ops;
      if (!O || !(seconds > 0)) return 0;
      if (H.simThread && H.simThread.mode === 'worker') return H.simThread.jump(seconds).then((result) => {
        H.time.sync();
        H.env.jumpNext = true; H.env.snapNext = true;
        H.env.update(0);
        return result.ticks;
      });
      if (O.save) O.save.hold = true;
      let n = 0;
      try { n = O.advance(seconds, Math.ceil(seconds / O.clock.DT) + 2); } finally { if (O.save) O.save.hold = false; }
      H.time.sync();
      H.env.jumpNext = true; H.env.snapNext = true;
      H.env.update(0);
      if (O.save && O.save.status.ok) O.save.now('dev advance');
      return n;
    },
    save: (reason) => H.simThread && H.simThread.mode === 'worker' ? H.simThread.command('save.now', [reason || 'debug']).then((result) => H.simThread.storageIdle().then(() => result)) : (H.ops && H.ops.save ? H.ops.save.now(reason || 'debug') : false),
    load: () => (H.ops && H.ops.save ? H.ops.save.read() : null),
    status: () => (H.ops && H.ops.save ? Object.assign({ compat: H.ops.save.compat, restored: H.ops.save.restored, fresh: H.ops.save.fresh, seed: H.ops.save.seed }, H.ops.save.status) : null),
    snapshot: () => H.simThread && H.simThread.mode === 'worker' ? H.simThread.serialize() : (H.ops ? H.ops.persist.snapshot() : null),
    newAttempt: (opts) => (H.ops && H.ops.newAttempt ? H.ops.newAttempt(opts) : null),
    clock: () => (H.ops ? { t: H.ops.clock.t, tick: H.ops.clock.tick, text: H.ops.clock.fmt(), shipHour: H.ops.clock.shipHour(), day: H.ops.clock.dayIndex(), running: H.ops.worldRunning(), suspended: !!H.ops.suspended, run: H.ops.run.status } : null),
    // Note: opens/closes a console workspace state without the UI (tests); UI code sets H.app.console itself.
    console(id) { H.app.console = id || null; H.input.capture(!!id); return H.app.console; },
  };

  window.__halcyon = {
    get ready() { return H.app.ready; },
    ops: opsDebug,
    errors: H.errors,
    warnings: H.warnings,
    H,
    stats() {
      const s = H.render.stats;
      return Object.assign({}, s, {
        quality: H.Q.name, depthMode: H.gl.reversedZ ? 'reversed' : 'log', bootMs: H.app.bootMs, errorsDropped: H.errorsDropped,
        zone: H.player.zone, cameraMode: H.camera.mode, programs: H.gl.programs.size,
        gpu: H.gl.gpuTime.results(),
        moduleInitMs: Object.fromEntries(H.modules.map((m) => [m.name, Math.round((m.initMs || 0) + (m.lateInitMs || 0))])),
      });
    },
    teleport(target) {
      let p = target;
      if (typeof target === 'string') p = H.places.get(target);
      if (!p || !p.pos) return false;
      H.player.teleport(p.pos, p.look || null);
      if (H.app.started && H.camera.mode !== 'walk') H.camera.setMode('walk');
      H.camera.update(1);
      return H.player.snapshot();
    },
    look(yawDeg, pitchDeg = 0) {
      H.player.setLook(yawDeg * H.C.DEG, pitchDeg * H.C.DEG);
      H.camera.update(1);
      return H.player.snapshot();
    },
    setPhase(deg) { H.time.setPhase(deg); H.env.update(0); return snapshotEnv(); },
    setShipHour(h) { H.time.setShipHour(h); H.env.update(0); return snapshotEnv(); },
    setTimeScale(x) { H.time.setTimeScale(x); return H.time.baseTimeScale; },
    player: () => H.player.snapshot(),
    env: snapshotEnv,
    // Note: advances the simulation by whole 1/60 s frames without rendering; switches to manual mode.
    step(frames = 1, dt = 1 / 60) {
      H.app.manual = true;
      for (let i = 0; i < frames; i++) {
        try { H.render.update(dt); } catch (e) { H.error('step', e); break; }
      }
      H.camera.update(1);
      return H.player.snapshot();
    },
    // Note: draws one frame synchronously with the current state; switches to manual mode.
    render() {
      H.app.manual = true;
      // Note: SHADER-FIX: a manual (test) render waits for the late effect programs and deferred screens/plates, so it shows everything as before.
      try { H.gl.finishLate(); for (const f of H.app.flushDeferred || []) f(); } catch (e) { H.error('render late programs', e); }
      try { H.render.draw(0); } catch (e) { H.error('render', e); }
      H.gl.ctx.flush();
      return this.stats();
    },
    // Note: renders and reads back the canvas; returns mean sRGB color (0-255) and the fraction of non-black pixels.
    sample() {
      this.render();
      const gl = H.gl.ctx;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const px = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let r = 0, g = 0, b = 0, nb = 0;
      const n = w * h;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        r += px[o]; g += px[o + 1]; b += px[o + 2];
        if (px[o] + px[o + 1] + px[o + 2] > 24) nb++;
      }
      return { mean: [r / n, g / n, b / n], nonBlack: nb / n, width: w, height: h };
    },
    resume() { H.app.manual = false; },
    places: () => H.places.list(),
    key(code, down) { H.input.setKey(code, down); },
    press(action) { H.input.press(action); },
    setCameraMode(mode) { H.camera.setMode(mode); H.camera.update(1); return H.camera.mode; },
    setQuality(name) { H.setQuality(name); return H.Q.name; },
    start() { H.app.start(false); return H.app.started; },
    viewState: () => H.app.viewState(),
    viewLink: () => H.app.viewLink(),
    applyView: (v) => H.app.applyView(v),
    // Note: forces the garden rain (0..1), or null to follow the schedule.
    setRain(v) { H.env.rainForce = v === null || v === undefined ? null : +v; H.env.jumpNext = true; H.env.update(0); return H.env.rain; },
    eclipse: () => ({ inEclipse: H.env.inEclipse, eclipseIn: H.env.eclipseIn, eclipseLeft: H.env.eclipseLeft, stage: H.env.eclipseStage, prep: H.env.eclipsePrep, flicker: H.env.flicker, power: Object.assign({}, H.env.power) }),
  };

  boot().catch((e) => H.error('boot', e));
})();
} catch (e) { __halcyonFileError("99-main.js", e); } }
