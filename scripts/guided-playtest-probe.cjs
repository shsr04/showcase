const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');
const { INCIDENT_T, START_T, START_CLOCK, IMPACT_CLOCK } = require('./lib/opening.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on('console', (msg) => { if (msg.type() === 'error') console.error('browser console:', msg.text()); });
  page.on('pageerror', (error) => console.error('browser exception:', error.message));
  await page.goto('http://localhost:8788/endurance/?autostart=1&skipIntro=1', { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
  await page.waitForTimeout(2000);
  const state = await page.evaluate(() => ({
    alarms: H.ops.cw.active().map(({ id, cls, code, title, where, src, t, acked }) => ({ id, cls, code, title, where, src, t, acked })),
    currentWork: H.ops.runs.list({ limit: 60 }).filter((r) => r.status === 'running' || r.status === 'waiting').map(({ id, program, rev, status, started, step, origin }) => ({ id, program, rev, status, started, step, origin })),
    title: document.title,
    ready: document.body.classList.contains('ready'),
    started: document.body.classList.contains('started'),
    bodyClass: document.body.className,
    fallbackHidden: document.getElementById('fallback')?.classList.contains('hidden'),
    clock: H.ops.clock.fmt(),
    worldTime: H.ops.clock.t,
    running: H.ops.run.status,
    workerReady: H.simThread?.mode !== 'worker' || H.simThread.ready,
    restored: !!H.ops.save.restored,
    fresh: !!H.ops.save.fresh,
    homeCabin: H.places.get('home-cabin'),
    playerPosition: H.player.pos,
    glReady: !!H.gl.ctx,
  }));
  const incident = await page.evaluate(async () => {
    if (H.simThread?.mode !== 'worker' || !H.simThread.ready) return { available: false };
    const [historyRead, activeRead, linkB, linkB2, radiatorB, feederBreaker] = await Promise.all([
      H.simThread.read('cw.history', [100]).then((history) => ({ history }), (error) => ({ history: null, error: error.message })),
      H.simThread.read('cw.active', []).then((active) => ({ active }), (error) => ({ active: null, error: error.message })),
      H.simThread.read('damage.stateOf', ['mod.link_b']),
      H.simThread.read('damage.stateOf', ['mod.link_b2']),
      H.simThread.read('damage.stateOf', ['thermal.radiator_b']),
      H.simThread.read('power.breaker', ['power.cb.s4.hull']),
    ]);
    return {
      available: true,
      history: historyRead.history,
      historyError: historyRead.error || null,
      active: activeRead.active,
      activeError: activeRead.error || null,
      linkB: { state: linkB.state },
      linkB2: { state: linkB2.state },
      radiatorB: { state: radiatorB.state, marksAt: radiatorB.marks.map((mark) => mark.t), markCount: radiatorB.marks.length },
      feederBreaker,
    };
  });
  const loopObservations = await page.evaluate(async () => {
    const terminal = H.ops.term.get('term.ops.main');
    const loop = H.ops.equip.get('thermal.loop_b');
    const fields = ['flow', 'outlet_temperature'];
    const local = Object.fromEntries(fields.map((field) => [field, loop.impl.read(field, { terminal: terminal.id, view: true })]));
    const worker = await Promise.all(fields.map((field) => H.simThread.read('equip.observe', [loop.id, field, { terminal: terminal.id }]).then((sample) => ({ field, sample }), (error) => ({ field, error: error.message }))));
    return { reachable: H.ops.net.reachable(terminal.node, loop.id), local, worker, workerDisplayValues: worker.map((entry) => entry.sample?.sample?.v ? H.ops.qtyFormat(entry.sample.sample.v) : null) };
  });
  await page.evaluate(() => {
    H.ops.ui.open('term.ops.main');
    H.ops.ui.setView('overview');
  });
  await page.waitForTimeout(1200);
  const operationsOverview = await page.locator('#ops-ws').innerText();
  const workerActiveAtConsole = await page.evaluate(() => H.simThread.read('cw.active', []));
  const impactHistoryRow = await page.locator('#ops-ws tr[data-event-id="IMPACT:D000004"]').innerText().catch(() => '');
  const tripHistoryRow = await page.locator('#ops-ws tr[data-event-id="TRIP:power.cb.s4.hull"]').innerText().catch(() => '');
  if (process.env.GUIDED_EXPLORATION_SCREENSHOT) await page.screenshot({ path: process.env.GUIDED_EXPLORATION_SCREENSHOT });
  console.log(JSON.stringify(state, null, 2));
  console.log('seeded incident at fresh-start t=' + START_T + ':', JSON.stringify(incident, null, 2));
  console.log('Loop B observations at fresh-start t=' + START_T + ':', JSON.stringify(loopObservations, null, 2));
  console.log('Operations renderer inspection at t=' + START_T + ':\n' + operationsOverview);
  console.log('joined history rows:', JSON.stringify({ impactHistoryRow, tripHistoryRow }, null, 2));
  console.log('worker C&W active at console render:', JSON.stringify(workerActiveAtConsole, null, 2));
  const impactHistoryAtIncident = Array.isArray(incident.history) && incident.history.some((entry) => entry.code === 'IMPACT' && entry.cls === 'caution' && entry.t >= INCIDENT_T && entry.t <= START_T);
  const tripHistoryAtIncident = Array.isArray(incident.history) && incident.history.some((entry) => entry.code === 'TRIP' && entry.cls === 'caution' && entry.t >= INCIDENT_T && entry.t <= START_T);
  const feederTrippedAtIncident = incident.available && incident.feederBreaker?.state === 'tripped' && incident.feederBreaker.trips === 1 && incident.feederBreaker.lastTrip === INCIDENT_T;
  const radiatorPuncturedAtIncident = incident.available && incident.radiatorB?.state === 'punctured' && incident.radiatorB.marksAt.includes(INCIDENT_T);
  const historyShown = operationsOverview.includes('RECENT C&W HISTORY') && impactHistoryRow.includes(IMPACT_CLOCK) && impactHistoryRow.includes('ACTIVE ANNUNCIATION') && impactHistoryRow.includes('NO CONTINUOUS CONDITION') && tripHistoryRow.includes(IMPACT_CLOCK) && tripHistoryRow.includes('ACTIVE ANNUNCIATION') && tripHistoryRow.includes('CONDITION PRESENT');
  const independentSamplesShown = operationsOverview.includes('thermal.loop_b.flow') && operationsOverview.includes('thermal.loop_b.outlet_temperature') && loopObservations.workerDisplayValues.every((value) => value && operationsOverview.includes(value)) && operationsOverview.includes('SOURCE') && operationsOverview.includes('QUALITY');
  const missing = [];
  if (!Array.isArray(state.alarms) || !Array.isArray(state.currentWork) || !state.ready || !state.started || !state.fallbackHidden || !state.glReady || !state.homeCabin || state.running !== 'active' || !state.workerReady || state.restored || !state.fresh || state.worldTime !== START_T || state.clock !== START_CLOCK) missing.push('fresh-start contract (impact at ' + IMPACT_CLOCK + '; control at ' + START_CLOCK + ')');
  if (!impactHistoryAtIncident) missing.push('timestamped IMPACT caution history');
  if (!tripHistoryAtIncident) missing.push('timestamped TRIP caution history');
  if (!feederTrippedAtIncident) missing.push('feeder trip physical state');
  if (!radiatorPuncturedAtIncident) missing.push('radiator puncture physical state');
  if (!loopObservations.reachable || loopObservations.worker.some((x) => !x.sample?.reachable || !x.sample.sample?.v || !Number.isFinite(x.sample.sample.v.v) || x.sample.sample.src !== 'thermal.loop_b' || x.sample.sample.quality !== 'good' || x.sample.sample.t !== START_T) || loopObservations.workerDisplayValues.some((value) => !value)) missing.push('authoritative worker Loop B observations with time, source, and quality');
  if (!historyShown) missing.push('Operations C&W history with current/cleared status');
  if (!independentSamplesShown) missing.push('independent loop readings with source and quality');
  if (missing.length) { console.error('Missing candidate contracts:', missing.join('; ')); process.exitCode = 1; }
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
