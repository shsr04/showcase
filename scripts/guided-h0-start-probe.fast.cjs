// Note: fast probe (the slow original was removed, see git 7f1257b): the same five cold-start scenarios and assertions, run as parallel pages of one browser instead of five browsers in a row.
// Note: these scenarios test the title, Begin and reload flows, so pages keep the free-running render loop (no manual mode) and the old wall-clock waits.
const { probe } = require('./lib/harness.cjs');
const { INCIDENT_T, START_T, BOOT_T, START_CLOCK, IMPACT_CLOCK, VIEW_LINK_T, VIEW_LINK_CLOCK, START_JUMP, VIEW_JUMP } = require('./lib/opening.cjs');

probe({ file: __filename, log: 'guided-h0-start-run' }, async (h) => {
  const check = h.check;
  const open = (query) => h.page({ query, manualAtReady: false, walker: false, settle: 0 });
  const snap = (page) => page.evaluate(async () => {
    const R = H.C.R_FLOOR, SPORT = H.C.HOME_CORE.portal.theta * R, c = H.geo.toCyl(H.player.pos), w = await H.simThread.serialize().catch(() => null);
    return {
      t: +H.ops.clock.t.toFixed(2), workerT: w ? w.clock.t : null, clock: H.ops.clock.fmt(), fresh: !!H.ops.save.fresh, restored: !!H.ops.save.restored, started: H.app.started, mode: H.camera.mode,
      u: +(((c.theta * R) - SPORT)).toFixed(2), y: +c.y.toFixed(2), rho: +c.rho.toFixed(2), floorRho: H.C.HOME_CORE.floorRho, fwdY: +H.player.forward[1].toFixed(3),
      probe: JSON.parse(JSON.stringify(window.__probe)),
      impact: H.ops.cw.history ? H.ops.cw.history(50).filter((e) => e.code === 'IMPACT').length : null,
    };
  });
  const inCabin = (s) => Math.abs(s.u - -28) < 0.06 && Math.abs(s.y - 6.5) < 0.06 && Math.abs(s.rho - s.floorRho) < 0.6 && s.fwdY < -0.95;
  const incidentSignature = (page) => page.evaluate(async () => {
    const [history, active, breaker, radiator, linkB] = await Promise.all([
      H.simThread.read('cw.history', [100]), H.simThread.read('cw.active', []), H.simThread.read('power.breaker', ['power.cb.s4.hull']),
      H.simThread.read('damage.stateOf', ['thermal.radiator_b']), H.simThread.read('damage.stateOf', ['mod.link_b']),
    ]);
    return {
      history: history.map((e) => `${e.code}:${e.cls}:${e.t}`).sort(), active: active.map((a) => `${a.code}:${a.cls}:${a.t}`).sort(),
      breaker: { state: breaker.state, trips: breaker.trips, lastTrip: breaker.lastTrip }, radiator: { state: radiator.state, marks: radiator.marks.length }, linkB: linkB.state,
    };
  });
  // Note: the restart scenario compares with the cold-normal signature, so signatures are promises that settle when their scenario has read them.
  const signatures = {}, sigReady = {};
  for (const k of ['cold normal', 'cold debug=1']) signatures[k] = new Promise((r) => { sigReady[k] = r; });
  // Note: each scenario buffers its lines and prints them in the old order at the end, so logs stay readable despite parallel pages.
  const buffers = {};
  const scoped = (name) => { const lines = (buffers[name] = []); return { log: (...a) => lines.push(['log', a]), check: (n, ok, d) => lines.push(['check', [n, ok, d]]) }; };

  async function scenarioFresh(label, query) {
    const S = scoped(label);
    try {
      const { page, errors } = await open(query);
      const s = await snap(page);
      S.log(label, JSON.stringify(s));
      S.check(label + ': exactly one ' + START_JUMP + ' s pre-roll (boot at t=' + BOOT_T + ')', s.probe.jumps.length === 1 && s.probe.jumps[0] === START_JUMP && s.probe.advances.length === 0, s.probe);
      S.check(label + ': world time is ' + START_T + ' s in mirror and worker', s.t === START_T && s.workerT === START_T, { t: s.t, workerT: s.workerT, clockText: s.clock });
      S.check(label + ': ship clock reads ' + START_CLOCK + ' (impact at ' + IMPACT_CLOCK + ', control one second later)', s.clock === START_CLOCK, s.clock);
      S.check(label + ': player in C-09 (u=-28, y=6.5) aimed through the doorway toward y=4', inCabin(s), s);
      S.check(label + ': one simulation worker', s.probe.workers === 1, s.probe.workers);
      const sig = await incidentSignature(page);
      sigReady[label](sig);
      S.log(label + ' incident signature', JSON.stringify(sig));
      S.check(label + ': the seeded incident is present (IMPACT and TRIP cautions, hull feeder tripped once at ' + INCIDENT_T + ' s, radiator B punctured)', sig.history.some((x) => x.startsWith('IMPACT:caution:' + INCIDENT_T)) && sig.history.some((x) => x.startsWith('TRIP:caution:' + INCIDENT_T)) && sig.breaker.state === 'tripped' && sig.breaker.trips === 1 && sig.breaker.lastTrip === INCIDENT_T && sig.radiator.state === 'punctured', sig);
      for (const e of errors) S.log('browser exception:', e);
    } catch (error) { sigReady[label](null); S.check(label + ': scenario completed', false, error.message); }
  }

  async function scenarioRestartAndResume() {
    const S = scoped('restart and resume');
    try {
      const { page, errors } = await open('skipIntro=1');
      await page.click('#board');
      await page.waitForTimeout(1500);
      await page.evaluate(() => { const X = window.__halcyon; X.look(-90, 0); X.key('KeyW', true); X.step(100); X.key('KeyW', false); X.step(60); });
      await page.evaluate(() => window.__halcyon.ops.save('probe'));
      await page.waitForTimeout(1500);
      const before = await snap(page);
      S.log('before reload', JSON.stringify(before));
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
      const resumed = await snap(page);
      S.log('resumed', JSON.stringify(resumed));
      S.check('resume: no jump or reposition to cabin', resumed.probe.jumps.length === 0 && !inCabin(resumed) && resumed.restored && !resumed.fresh, resumed.probe);
      S.check('resume: world time continues from the save', resumed.t >= before.t - 0.3 && resumed.t < before.t + 5, { before: before.t, after: resumed.t });
      S.check('resume: player stays where saved', Math.abs(resumed.y - before.y) < 0.3 && Math.abs(resumed.u - before.u) < 0.3, { before: { u: before.u, y: before.y }, after: { u: resumed.u, y: resumed.y } });
      await page.evaluate(() => { for (const flush of H.app.flushDeferred || []) { try { flush(); } catch (e) { /* Note: a failed deferred build is reported by the game itself. */ } } });
      await page.waitForTimeout(1500);
      await page.evaluate(() => { window.__probe.marker = 'survives-in-place'; window.__pre = { textures: window.__probe.textures, programs: window.__probe.programs, workers: window.__probe.workers }; });
      const pre = await page.evaluate(() => window.__pre);
      await page.click('#title-new');
      await page.waitForTimeout(300);
      await page.click('#title-confirm-yes');
      await page.waitForFunction((startT) => document.body.classList.contains('ready') && window.__probe.jumps.length === 1 && !H.app.newAttemptBusy && H.ops.clock.t >= startT, START_T, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const fresh = await snap(page).catch((error) => ({ probe: { marker: 'unreadable: ' + error.message, jumps: [], workers: 0, textures: 0, programs: 0 }, t: -1, workerT: -1, clock: '', fresh: false, restored: false, u: 0, y: 0, rho: 0, floorRho: 1, fwdY: 0 }));
      S.log('after in-place new attempt', JSON.stringify(fresh));
      S.check('new attempt: same page (no reload, no second texture/program load)', fresh.probe.marker === 'survives-in-place' && fresh.probe.textures === pre.textures && fresh.probe.programs === pre.programs, { pre, now: { textures: fresh.probe.textures, programs: fresh.probe.programs } });
      S.check('new attempt: one new worker and exactly one ' + START_JUMP + ' s pre-roll', fresh.probe.workers === pre.workers + 1 && fresh.probe.jumps.length === 1 && fresh.probe.jumps[0] === START_JUMP, fresh.probe);
      S.check('new attempt: world time is ' + START_T + ' s (mirror and worker), fresh run, ship clock ' + START_CLOCK, fresh.t === START_T && fresh.workerT === START_T && fresh.clock === START_CLOCK && fresh.fresh && !fresh.restored, { t: fresh.t, workerT: fresh.workerT, clockText: fresh.clock });
      S.check('new attempt: player in C-09 aimed through the doorway', inCabin(fresh), fresh);
      const sigRestart = await incidentSignature(page).catch((error) => ({ error: error.message }));
      const cold = await signatures['cold normal'];
      S.check('new attempt: the same seeded incident as a cold start (history, feeder trip, radiator damage)', !!cold && JSON.stringify(sigRestart) === JSON.stringify(cold), { cold, restart: sigRestart });
      await page.click('#board');
      await page.waitForTimeout(2500);
      const begun = await snap(page).catch(() => ({ probe: { jumps: [] }, t: -1, u: 0, y: 0 }));
      S.check('new attempt then Begin: no second pre-roll, still in cabin', begun.probe.jumps.length === 1 && begun.t >= START_T && begun.t < START_T + 3 && Math.abs(begun.u - -28) < 1.2, { jumps: begun.probe.jumps, t: begun.t, u: begun.u, y: begun.y });
      await page.evaluate(() => { window.__probe.jumps.length = 0; return window.__halcyon.ops.newAttempt(); }).catch(() => {});
      await page.waitForFunction((startT) => document.body.classList.contains('ready') && window.__probe.jumps.length === 1 && !H.app.newAttemptBusy && H.ops.clock.t >= startT, START_T, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1000);
      const again = await snap(page).catch(() => ({ probe: { jumps: [], marker: 'unreadable' }, t: -1, u: 0, y: 0, rho: 0, floorRho: 1, fwdY: 0 }));
      S.check('second new attempt: same opening, single ' + START_JUMP + ' s pre-roll, same page', again.t === START_T && again.probe.jumps.length === 1 && again.probe.jumps[0] === START_JUMP && again.probe.marker === 'survives-in-place' && inCabin(again), { t: again.t, jumps: again.probe.jumps, u: again.u, y: again.y });
      for (const e of errors) S.log('browser exception:', e);
    } catch (error) { S.check('restart and resume: scenario completed', false, error.message); }
  }

  async function scenarioViewLink() {
    const S = scoped('view link');
    try {
      const { page } = await open('pos=1674.7,4,32&look=0,0&skipIntro=1');
      const s = await snap(page);
      S.log('view link', JSON.stringify(s));
      S.check('view link: one ' + VIEW_JUMP + ' s pre-roll, no cabin placement, world at t=' + VIEW_LINK_T + ' (' + VIEW_LINK_CLOCK + ')', s.probe.jumps.length === 1 && s.probe.jumps[0] === VIEW_JUMP && s.probe.advances.length === 0 && !inCabin(s) && s.t === VIEW_LINK_T && s.clock === VIEW_LINK_CLOCK, { jumps: s.probe.jumps, t: s.t, clock: s.clock, u: s.u, y: s.y });
    } catch (error) { S.check('view link: scenario completed', false, error.message); }
  }

  async function scenarioMainThread() {
    const S = scoped('main thread');
    try {
      const { page } = await open('simThread=main');
      const s = await page.evaluate(() => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), mode: H.simThread.mode, workers: window.__probe.workers, pos: H.player.pos.map((x) => +x.toFixed(2)), cabin: H.places.get('home-cabin').pos.map((x) => +x.toFixed(2)) }));
      S.log('main-thread mode', JSON.stringify(s));
      S.check('main-thread mode: t=' + START_T + ', in cabin, no worker', s.mode === 'main' && s.t >= START_T && s.t < START_T + 0.3 && s.workers === 0 && s.pos.every((v, i) => Math.abs(v - s.cabin[i]) < 0.05), s);
    } catch (error) { S.check('main thread: scenario completed', false, error.message); }
  }

  const between = scoped('normal vs debug');
  await Promise.all([
    scenarioFresh('cold normal', 'skipIntro=1'),
    scenarioFresh('cold debug=1', 'skipIntro=1&debug=1'),
    (async () => { const [a, b] = await Promise.all([signatures['cold normal'], signatures['cold debug=1']]); between.check('normal and debug=1 produce the same seeded incident', !!a && JSON.stringify(a) === JSON.stringify(b), { normal: a, debug: b }); })(),
    scenarioRestartAndResume(),
    scenarioViewLink(),
    scenarioMainThread(),
  ]);
  for (const k of ['cold normal', 'cold debug=1', 'normal vs debug', 'restart and resume', 'view link', 'main thread']) for (const [kind, a] of buffers[k] || []) kind === 'log' ? h.log(...a) : check(...a);
});
