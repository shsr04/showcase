const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');
const { START_CLOCK } = require('./lib/opening.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  page.on('pageerror', (error) => console.error('browser exception:', error.message));
  await page.goto('http://localhost:8788/endurance/?autostart=1&skipIntro=1', { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
  await page.waitForFunction(() => H.simThread?.mode !== 'worker' || H.simThread.ready, { timeout: 60000 });

  const evidence = await page.evaluate(async () => {
    const controlId = 'comms.receiver_b.repair_button';
    const before = await H.simThread.read('events.history', [{ source: controlId, limit: 1 }]);
    const pressed = await H.simThread.command('controls.press', [controlId, { by: 'guided-work-chain-probe' }, { hold: false }]);
    const eventId = pressed && pressed.id;
    const snapshots = {};
    for (let attempt = 0; attempt < 24; attempt++) {
      const [events, operations, runs, jobs, robots, control] = await Promise.all([
        H.simThread.read('events.history', [{ source: controlId, limit: 10 }]),
        H.simThread.read('op.list', []),
        H.simThread.read('runs.list', [{ limit: 100 }]),
        H.simThread.read('robots.jobs', []),
        H.simThread.read('robots.list', []),
        H.simThread.read('controls.record', [controlId]),
      ]);
      const event = events.find((entry) => entry.id === eventId) || events[events.length - 1] || null;
      const eventRuns = event ? runs.filter((run) => run.origin?.event === event.id) : [];
      const relatedOps = operations.filter((op) => eventRuns.some((run) => run.id === op.origin?.run));
      const relatedJobs = jobs.filter((job) => relatedOps.some((op) => op.id === job.id));
      snapshots.events = events;
      snapshots.event = event;
      snapshots.eventRuns = eventRuns;
      snapshots.relatedOps = relatedOps;
      snapshots.relatedJobs = relatedJobs;
      snapshots.robots = robots;
      snapshots.control = control;
      if (relatedOps.length) break;
      // Note: advance exact fixed simulation ticks in the isolated test page; this is not a production time-scale change or a route walk.
      await H.simThread.advance(0.25, 8);
    }

    H.ops.ui.open('term.robotics.prog');
    H.ops.ui.setView('work');
    const workRows = typeof H.ops.ui.workRows === 'function' ? H.ops.ui.workRows('term.robotics.prog') : null;
    const operationId = snapshots.relatedOps?.[0]?.id || null;
    const workDetail = operationId && typeof H.ops.ui.workDetail === 'function' ? H.ops.ui.workDetail('term.robotics.prog', operationId) : null;
    return { before, pressed, ...snapshots, selectedView: H.ops.ui.view(), workRows, workDetail };
  });
  await page.waitForFunction(() => {
    const rows = H.ops.ui.workRows && H.ops.ui.workRows('term.robotics.prog');
    return Array.isArray(rows) && rows.some((row) => row.operationId);
  }, { timeout: 15000 });
  evidence.workRows = await page.evaluate(() => H.ops.ui.workRows('term.robotics.prog'));
  evidence.workDetail = await page.evaluate(() => {
    const row = H.ops.ui.workRows('term.robotics.prog')?.find((entry) => entry.operationId);
    return row ? H.ops.ui.workDetail('term.robotics.prog', row.operationId) : null;
  });
  await page.waitForTimeout(100);
  const rendered = await page.locator('#ops-ws').innerText();
  await page.evaluate(() => { H.ops.ui.open('term.ops.main'); H.ops.ui.setView('overview'); });
  await page.waitForFunction(() => document.querySelector('#ops-ws')?.innerText.includes('Replace Loop B main-link module'), { timeout: 15000 });
  const operationsOverview = await page.locator('#ops-ws').innerText();
  const callerRunId = evidence.workDetail?.runId;
  const traceSnapshotProbe = await page.evaluate(async (runId) => {
    const workerRuns = await H.simThread.read('runs.list', [{ limit: 60 }]);
    const api = H.ops.runs;
    const mirrorRuns = api.list({ limit: 60 });
    window.__guidedWorkOriginalRunList = api.list;
    api.list = () => [];
    H.ops.ui.open('term.robotics.prog');
    H.ops.ui.setView('runs');
    return {
      workerHasCurrent: Array.isArray(workerRuns) && workerRuns.some((run) => run.id === runId),
      mainMirrorHadCurrent: Array.isArray(mirrorRuns) && mirrorRuns.some((run) => run.id === runId),
      staleMirrorIsolated: H.ops.runs.list({ limit: 60 }).length === 0,
    };
  }, callerRunId);
  const traceRow = page.locator(`#ops-ws [data-k="run:${callerRunId}"]`);
  const traceRowCount = await traceRow.count();
  if (traceRowCount) await traceRow.click();
  await page.waitForTimeout(250);
  const traceView = await page.locator('#ops-ws').innerText();
  await page.evaluate(() => {
    if (window.__guidedWorkOriginalRunList) H.ops.runs.list = window.__guidedWorkOriginalRunList;
    delete window.__guidedWorkOriginalRunList;
  });
  const contract = {
    actualControlEvent: !!evidence.event && evidence.event.id === evidence.pressed?.id && evidence.event.status === 'delivered',
    installedMainBinding: evidence.control?.bindings?.some((binding) => binding.id === 'bind.receiver_b_repair_button' && binding.rev === 2 && binding.entry === 'replace_service_link'),
    callerRunFromEvent: evidence.eventRuns?.some((run) => run.program === 'replace_service_link' && run.origin?.event === evidence.event?.id && run.origin?.binding === 'bind.receiver_b_repair_button' && run.origin?.rev === 2),
    operationFromCaller: evidence.relatedOps?.some((op) => op.args?.target === 'comms.service_connection_b' && op.args?.replacement === 'stores.locker_a.link_03' && evidence.eventRuns?.some((run) => run.id === op.origin?.run)),
    robotJobMatchesOperation: evidence.relatedJobs?.some((job) => evidence.relatedOps?.some((op) => op.id === job.id) && !!evidence.robots?.some((robot) => robot.id === job.robot)),
    sharedReadOnlyWorkHelpers: Array.isArray(evidence.workRows) && typeof evidence.workDetail === 'object' && evidence.workRows.some((row) => row.operationId === evidence.relatedOps?.[0]?.id),
    operationOriginFields: evidence.workDetail?.operationId === evidence.relatedOps?.[0]?.id && evidence.workDetail?.eventId === evidence.event?.id && evidence.workDetail?.runId === evidence.eventRuns?.[0]?.id && evidence.workDetail?.programId === 'replace_service_link' && evidence.workDetail?.revision === 3 && evidence.workDetail?.controlId === 'comms.receiver_b.repair_button',
    acceptedArgumentsAndRobotObservation: evidence.workDetail?.targetId === 'comms.service_connection_b' && evidence.workDetail?.stockId === 'stores.locker_a.link_03' && evidence.workDetail?.robotId === evidence.relatedJobs?.[0]?.robot && evidence.workDetail?.locationLabel === evidence.robots?.find((robot) => robot.id === evidence.relatedJobs?.[0]?.robot)?.location && evidence.workDetail?.phaseLabel === evidence.relatedJobs?.[0]?.phase && evidence.workDetail?.sampleQuality === 'none' && Number.isFinite(evidence.workDetail?.sampledAt) && evidence.workDetail?.sampleSource === 'robots.list · simulation worker',
    workerSampleProvenanceVisible: rendered.includes('robots.list · simulation worker') && rendered.includes('quality none') && rendered.includes(START_CLOCK),
    independentCallerAndEstimate: evidence.workDetail?.callerStatus === evidence.eventRuns?.[0]?.status && evidence.workDetail?.callerTimeoutSeconds === evidence.eventRuns?.[0]?.wait?.timeout && evidence.workDetail?.estimatedRemainingSeconds === null,
    workViewSelected: evidence.selectedView === 'work',
    distinctLoopBServicePaths: rendered.toLowerCase().includes('loop b service links') && rendered.includes('Either link provides controller access; both provide redundancy') && rendered.includes('comms.service_connection_b') && rendered.includes('comms.service_connection_b2'),
    eachLinkNamesItsPhysicalControlAndBinding: rendered.includes('comms.receiver_b.repair_button') && rendered.includes('bind.receiver_b_repair_button') && rendered.includes('comms.receiver_b.repair_backup_button') && rendered.includes('bind.receiver_b2_repair_button'),
    startControlUsesRegisteredPanelLegends: rendered.includes('REPAIR · LINK B · MAIN') && rendered.includes('REPAIR · LINK B2 · BACKUP'),
    workDetailShowsLocalStartControlCue: rendered.includes('Start control: REPAIR · LINK B · MAIN') && rendered.includes('Receiver B service panel · robot jobs') && rendered.includes('beside Robotics programming terminal'),
    showsProcedureDefaultBesideEffectiveBinding: rendered.includes('Procedure default · spare : STOCK<CTL_LINK> = stores.service_link_module_b') && rendered.includes('spare = stores.locker_a.link_03') && rendered.includes('spare = stores.locker_c.link_09'),
    currentBindingsShowEffectiveOperands: rendered.includes('slot = comms.service_connection_b') && rendered.includes('spare = stores.locker_a.link_03') && rendered.includes('slot = comms.service_connection_b2') && rendered.includes('spare = stores.locker_c.link_09'),
    perLinkStatusRemainsUnknownWithoutIndependentSample: (rendered.match(/Condition · UNKNOWN · no independent per-link observation reported/g) || []).length === 2,
    displaysWorkName: rendered.includes('Replace Loop B main-link module'),
    displaysEventAndControl: rendered.includes(evidence.event?.id || '__missing_event__') && rendered.includes('comms.receiver_b.repair_button'),
    displaysBindingRevisionAndOriginRun: rendered.includes('bind.receiver_b_repair_button') && rendered.includes('r2') && evidence.eventRuns?.some((run) => rendered.includes(run.id)),
    displaysAcceptedTargetAndSpare: rendered.includes('comms.service_connection_b') && rendered.includes('stores.locker_a.link_03'),
    displaysRobotPhaseAndLocation: evidence.relatedJobs?.some((job) => rendered.includes(job.robot) && rendered.toLowerCase().includes(String(job.phase || '').toLowerCase())) && evidence.relatedJobs?.some((job) => { const robot = evidence.robots.find((row) => row.id === job.robot); return !!robot?.location && rendered.includes(robot.location); }),
    noInventedEstimate: rendered.includes('Completion time unavailable'),
    sameWorkDetailInOperations: operationsOverview.includes('OP-000028') && operationsOverview.includes('comms.service_connection_b') && operationsOverview.includes('stores.locker_a.link_03') && operationsOverview.includes('EV-000002'),
    traceSnapshotProbeHasWorkerRun: traceSnapshotProbe.workerHasCurrent && traceSnapshotProbe.staleMirrorIsolated,
    tracesUseCurrentWorkerRun: traceRowCount === 1 && traceView.includes(callerRunId) && traceView.includes('Waiting at step 020'),
    sameWorkDetailInTraces: traceView.includes('Work detail') && traceView.includes('OP-000028') && traceView.includes('EV-000002') && traceView.includes('bind.receiver_b_repair_button'),
  };
  console.log('candidate chain evidence:', JSON.stringify({ event: evidence.event && { id: evidence.event.id, status: evidence.event.status, origin: evidence.event.origin, delivered: evidence.event.delivered }, caller: evidence.eventRuns?.map((run) => ({ id: run.id, program: run.program, rev: run.rev, status: run.status, step: run.step, wait: run.wait, origin: run.origin })), operation: evidence.relatedOps?.map((op) => ({ id: op.id, kind: op.kind, args: op.args, origin: op.origin, status: op.status, created: op.created, updated: op.updated })), job: evidence.relatedJobs, robot: evidence.robots?.find((row) => row.id === evidence.relatedJobs?.[0]?.robot), control: evidence.control && { control: evidence.control.control, bindings: evidence.control.bindings }, workDetail: evidence.workDetail }, null, 2));
  console.log('Work view at Robotics terminal:\n' + rendered);
  console.log('Operations overview:\n' + operationsOverview);
  console.log('Traces view:\n' + traceView);
  console.log('trace snapshot isolation and selected run:', JSON.stringify({ ...traceSnapshotProbe, traceRowCount, callerRunId }));
  console.log('G3 candidate contracts:', JSON.stringify(contract, null, 2));
  const failed = Object.entries(contract).filter(([, pass]) => !pass).map(([name]) => name);
  if (failed.length) { console.error('Missing candidate contracts:', failed.join('; ')); process.exitCode = 1; }
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
