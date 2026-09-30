const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

// Read-only candidate probe for C-015 / H6. It uses a new browser context,
// reads the installed Comms binding and existing simulation records, and does
// not press controls, create a contact handle, or advance simulation time.
// Opening terminal views changes browser UI state only. This is source and
// simulation evidence, not a route walk or a fresh-player result.
const URL = 'http://localhost:8788/endurance/?autostart=1&skipIntro=1';
const CONTROL = 'comms.receiver_b.receive_button';
const BINDING = 'bind.receiver_b_receive_button';
const PROGRAM = 'receive_next_package';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/opt/google/chrome/chrome',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('browser exception:', error.message));
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
  await page.waitForFunction(() => H.simThread?.mode !== 'worker' || H.simThread.ready, { timeout: 60000 });

  const evidence = await page.evaluate(async ({ controlId, bindingId, programId }) => {
    const read = async (path, args = []) => {
      try { return { value: await H.simThread.read(path, args) }; }
      catch (error) { return { error: error.message }; }
    };
    const obs = (id, field) => read('equip.observe', [id, field, { terminal: 'term.comms.prog' }]);
    const [control, events, runs, operations, records, packages, receiver, receiverReady, receiverMode,
      receiverTemperature, receiverLock, receiverPointing, relayWindow, relayNextOpen,
      relayDelay, relaySight] = await Promise.all([
      read('controls.record', [controlId]),
      read('events.history', [{ source: controlId, limit: 20 }]),
      read('runs.list', [{ limit: 100 }]),
      read('op.list', []),
      read('records.list', []),
      read('comms.packages', []),
      read('comms.receiver', []),
      obs('comms.receiver_b', 'ready'),
      obs('comms.receiver_b', 'mode'),
      obs('comms.receiver_b', 'temperature'),
      obs('comms.receiver_b', 'lock'),
      obs('comms.receiver_b', 'pointing_error'),
      obs('comms.relay_a', 'window_open'),
      obs('comms.relay_a', 'next_open'),
      obs('comms.relay_a', 'delay'),
      obs('comms.relay_a', 'line_of_sight'),
    ]);

    const allEvents = Array.isArray(events.value) ? events.value : [];
    const allRuns = Array.isArray(runs.value) ? runs.value : [];
    const allOperations = Array.isArray(operations.value) ? operations.value : [];
    const allRecords = Array.isArray(records.value) ? records.value : [];
    const sourceEvents = allEvents.filter((event) => event.source === controlId || event.origin?.control === controlId);
    const sourceEventIds = new Set(sourceEvents.map((event) => event.id));
    const sourceRuns = allRuns.filter((run) => run.program === programId || run.origin?.source === controlId || run.origin?.control === controlId || sourceEventIds.has(run.origin?.event));
    const sourceRunIds = new Set(sourceRuns.map((run) => run.id));
    const sourceOperations = allOperations.filter((op) => sourceEventIds.has(op.origin?.event) || sourceRunIds.has(op.origin?.run));
    const incoming = allRecords.filter((record) => record.type === 'RX_PACKAGE' || /^records\.incoming\./.test(record.id));
    const packageStatus = Array.isArray(packages.value) ? packages.value : [];
    const statusById = new Map(packageStatus.map((item) => [item.id, item.status]));
    const incomingSummary = incoming.map((record) => ({
      id: record.id,
      type: record.type,
      title: record.title,
      source: record.provenance?.source ?? null,
      receivedAt: Number.isFinite(record.provenance?.t) ? record.provenance.t : null,
      package: record.data?.package ?? null,
      complete: record.data?.complete ?? null,
      fraction: record.data?.fraction ?? null,
      receivedMB: record.data?.receivedMB ?? null,
      status: statusById.get(record.id) ?? null,
      copies: Array.isArray(record.copies) ? record.copies : [],
      location: record.location ?? null,
      readAt: record.readAt ?? null,
      unread: record.unread ?? null,
    }));

    const consoleRecord = typeof H.ops.consoles?.controlRecord === 'function'
      ? H.ops.consoles.controlRecord(controlId)
      : null;
    const program = typeof H.ops.prog?.get === 'function' ? H.ops.prog.get(programId) : null;

    H.ops.ui.open('term.comms.prog');
    H.ops.ui.setView('work');
    return {
      page: location.href,
      simulationClock: H.ops.clock?.t ?? null,
      control: control.value ?? null,
      controlReadError: control.error ?? null,
      sourceEvents,
      sourceRuns,
      sourceOperations,
      consoleLocation: consoleRecord ? {
        label: consoleRecord.label,
        where: consoleRecord.where,
        host: consoleRecord.host,
        progTerms: consoleRecord.progTerms,
        bindings: consoleRecord.bindings,
      } : null,
      installedProgram: program ? { id: program.id, name: program.name, rev: program.rev, kind: program.kind } : null,
      receiverState: receiver.value ?? null,
      receiverStateError: receiver.error ?? null,
      telemetry: {
        ready: receiverReady,
        mode: receiverMode,
        temperature: receiverTemperature,
        lock: receiverLock,
        pointingError: receiverPointing,
        relayWindowOpen: relayWindow,
        relayNextOpen: relayNextOpen,
        relayDelay,
        relayLineOfSight: relaySight,
      },
      incomingRecords: incomingSummary,
      workRows: typeof H.ops.ui.workRows === 'function' ? H.ops.ui.workRows('term.comms.prog') : null,
      _ids: { controlId, bindingId },
    };
  }, { controlId: CONTROL, bindingId: BINDING, programId: PROGRAM });

  await page.waitForFunction(() => Array.isArray(H.ops.ui.workRows?.('term.comms.prog')), { timeout: 15000 });
  await page.waitForTimeout(1200);
  evidence.workRows = await page.evaluate(() => H.ops.ui.workRows('term.comms.prog'));
  evidence.workView = await page.locator('#ops-ws').innerText();

  await page.evaluate(() => H.ops.ui.setView('controls'));
  const controlFilter = page.locator('#ops-ws [aria-label="Filter the controls"]');
  if (await controlFilter.count()) {
    await controlFilter.fill(CONTROL);
    const recordRow = page.locator(`#ops-ws [data-k="ctl:${CONTROL}"]`);
    if (await recordRow.count()) await recordRow.click();
  }
  evidence.controlView = await page.locator('#ops-ws').innerText();

  await page.evaluate(() => {
    H.ops.ui.open('term.ops.main');
    H.ops.ui.setView('records');
  });
  await page.waitForTimeout(300);
  const recordFilter = page.locator('#ops-ws input[placeholder="filter"]');
  if (await recordFilter.count()) await recordFilter.fill('RX_PACKAGE');
  evidence.recordsView = await page.locator('#ops-ws').innerText();

  const binding = evidence.control?.bindings?.find((item) => item.id === BINDING) || null;
  const plantedNoRequest = evidence.sourceEvents.length === 0 && evidence.sourceRuns.length === 0 && evidence.sourceOperations.length === 0;
  const requirements = {
    poweredReachableReceiveControlHasCommsLocation: evidence.control?.control === CONTROL
      && evidence.control.powered === true
      && evidence.control.hostReachable === true
      && evidence.consoleLocation?.where?.includes('COMMS')
      && evidence.consoleLocation?.where?.includes('Receiver B reception panel'),
    installedReceiveBindingIsSubscribed: !!binding
      && binding.event === 'PRESSED'
      && binding.entry === PROGRAM
      && Number.isFinite(binding.rev)
      && evidence.control?.receivers?.includes(PROGRAM),
    controlRecordExposesButtonAndLocation: evidence.controlView.includes(CONTROL)
      && evidence.controlView.toUpperCase().includes('RECEIVE NEXT CONTACT')
      && /Location\s+.*COMMS/i.test(evidence.controlView),
    noReceptionRequestClaimedWithoutAnEvent: plantedNoRequest,
    workViewNamesTheAvailableReceiveControlAndLocation: /RECEIVE NEXT CONTACT/i.test(evidence.workView)
      && evidence.workView.includes(CONTROL)
      && /COMMS/i.test(evidence.workView),
    workViewExplicitlySaysNoReceptionWasRequested: /NO RECEPTION REQUESTED/i.test(evidence.workView),
    receiverAndForecastSamplesShowSourceTimeAndQuality: Object.values(evidence.telemetry).length === 9
      && Object.values(evidence.telemetry).every((entry) => entry?.value?.reachable === true
        && !!entry.value.sample?.src
        && Number.isFinite(entry.value.sample?.t)
        && !!entry.value.sample?.quality),
    workViewShowsReceiverReadinessWithSampleMetadata: /comms\.receiver_b\.ready/i.test(evidence.workView)
      && /SOURCE/i.test(evidence.workView) && /QUALITY/i.test(evidence.workView),
    receivedRecordProvenanceCanBeInspected: evidence.incomingRecords.length > 0 ? true : null,
    recordsViewMarksActualIncomingRecordsUnread: evidence.incomingRecords.length === 0
      ? null
      : (/UNREAD/i.test(evidence.recordsView) || evidence.incomingRecords.some((record) => record.unread === true)),
    recordsViewSeparatesReceivedAtCopyHeldAndConsultAt: evidence.incomingRecords.length === 0
      ? null
      : /RECEIVED AT/i.test(evidence.recordsView) && /COPY HELD/i.test(evidence.recordsView) && /CONSULT AT/i.test(evidence.recordsView),
  };
  evidence.requirements = requirements;

  const failed = Object.entries(requirements).filter(([, result]) => result === false).map(([name]) => name);
  const unknown = Object.entries(requirements).filter(([, result]) => result === null).map(([name]) => name);
  console.log('C-015 read-only Comms provenance evidence:', JSON.stringify(evidence, null, 2));
  console.log('C-015 missing contracts:', failed.length ? failed.join('; ') : '(none observed)');
  console.log('C-015 unobservable in this baseline:', unknown.length ? unknown.join('; ') : '(none)');
  if (failed.length) process.exitCode = 1;
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
