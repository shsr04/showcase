const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

// Read-only candidate probe for C-017 / C-018 and H9 / H10.
// It uses a fresh browser context and the ordinary local page URL. It does not
// press a ship control, write simulation state, call debug APIs, or advance the
// simulation clock. Opening terminal views changes only the displayed UI.
const URL = 'http://localhost:8788/endurance/';
const SCIENCE_TERMINAL = 'term.science.prog';
const COMMS_TERMINAL = 'term.comms.prog';
const TARGET_CONTROLS = [
  'science.telescope.expose_button',
  'science.telescope.bracket_compact_button',
  'science.telescope.bracket_long_button',
  'science.telescope.stop_button',
  'comms.receiver_b.hold_set_button',
  'rad.refuge.home_core.shelter_button',
  'rad.refuge.home_core.release_button',
];
const TARGET_PROGRAMS = [
  'science.observation_control',
  'bracketed_series',
  'bind.telescope_bracket_compact_button',
  'bind.telescope_bracket_long_button',
  'observation_watch',
  'hold_full_set',
  'bind.receiver_b_hold_set_button',
];

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/opt/google/chrome/chrome',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('browser exception:', error.message));

  try {
    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
    await page.waitForFunction(() => H.simThread?.mode !== 'worker' || H.simThread.ready, { timeout: 60000 });

    const evidence = await page.evaluate(async ({ scienceTerminal, commsTerminal, targetControls, targetPrograms }) => {
      const read = async (path, args = []) => {
        try { return { value: await H.simThread.read(path, args) }; }
        catch (error) { return { error: error.message }; }
      };
      const observe = (id, field) => read('equip.observe', [id, field, { terminal: scienceTerminal }]);
      const [sciencePrograms, commsPrograms, controls, events, records, packages, robots, obsOpsDoc, obsPlatesDoc,
        telescopeState, shutter, jobState, jobTarget, integrated, requested, jobAge,
        detectorTemperature, targetVisible, observable] = await Promise.all([
        read('prog.list', [scienceTerminal]),
        read('prog.list', [commsTerminal]),
        Promise.all(targetControls.map((id) => read('controls.record', [id]))),
        read('events.history', [{ limit: 500 }]),
        read('records.list', []),
        read('comms.packages', []),
        read('robots.jobs', []),
        read('docs.get', ['OBS-OPS']),
        read('docs.get', ['OBS-PLATES']),
        observe('science.telescope', 'state'),
        observe('science.telescope', 'shutter'),
        observe('science.telescope', 'job_state'),
        observe('science.telescope', 'job_target'),
        observe('science.telescope', 'job_integrated'),
        observe('science.telescope', 'job_duration'),
        observe('science.telescope', 'job_age'),
        observe('science.telescope', 'detector_temperature'),
        observe('science.telescope', 'target_visible'),
        observe('science.telescope', 'observable'),
      ]);

      const scienceList = Array.isArray(sciencePrograms.value) ? sciencePrograms.value : [];
      const commsList = Array.isArray(commsPrograms.value) ? commsPrograms.value : [];
      const programIds = new Set([...scienceList, ...commsList].map((p) => p.id));
      const programSource = {};
      for (const id of targetPrograms) {
        if (!programIds.has(id) && id !== 'observation_watch') {
          programSource[id] = null;
          continue;
        }
        const result = await read('prog.get', [id]);
        const p = result.value;
        programSource[id] = p ? {
          id: p.id,
          kind: p.kind,
          host: p.host,
          subsystem: p.subsystem,
          terminals: p.terminals,
          activeRevision: p.active?.rev ?? null,
          installedBy: p.active?.by ?? null,
          appliedAt: p.active?.appliedAt ?? null,
          activeSource: p.active?.text ?? null,
          ruleState: p.rule ?? null,
          hasDraft: !!p.draft,
          draftRevision: p.draft?.baseRev ?? null,
        } : null;
      }

      const controlRows = targetControls.map((id, i) => {
        const raw = controls[i]?.value;
        const presented = H.ops?.consoles?.controlRecord?.(id) || null;
        return {
          id,
          readError: controls[i]?.error ?? null,
          record: raw ? {
            id: raw.id,
            label: raw.label,
            kind: raw.kind,
            host: raw.host,
            subsystem: raw.subsystem,
            powered: raw.powered,
            hostReachable: raw.hostReachable,
            events: raw.events,
            lastEvents: raw.lastEvents,
          } : null,
          installedBindingPresentation: presented ? {
            where: presented.where,
            progTerms: presented.progTerms,
            bindings: presented.bindings,
            receivers: presented.receivers,
            last: presented.last,
          } : null,
        };
      });

      const allControls = H.ops?.consoles?.controls?.() || [];
      const bracketControls = allControls
        .filter((c) => /^science\.telescope\.bracket_/.test(c.id || ''))
        .map((c) => ({ id: c.id, label: c.label, events: c.events, host: c.host, subsystem: c.subsystem }));
      const hullSurveyControls = allControls
        .filter((c) => /^docking\.sequencer\.survey_/.test(c.id || ''))
        .map((c) => {
          const detail = H.ops?.consoles?.controlRecord?.(c.id) || null;
          return { id: c.id, label: c.label, events: c.events, host: c.host, subsystem: c.subsystem, bindings: detail?.bindings ?? [], where: detail?.where ?? null };
        });

      const allRecords = Array.isArray(records.value) ? records.value : [];
      const recordText = (r) => typeof r?.data?.text === 'string' ? r.data.text : '';
      const receivedRecords = allRecords.filter((r) => r.id?.startsWith('records.incoming.') || r.type === 'RX_PACKAGE');
      const evidenceTerms = /frame\s*9|frame\s*11|essential set|ingress|buoy|7F|manifest|source frame/i;
      const provenanceMatches = allRecords.filter((r) => evidenceTerms.test(`${r.id || ''} ${r.title || ''} ${r.provenance?.source || ''} ${recordText(r)}`));
      const summarizeRecord = (r, includeText = false) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        evidence: r.evidence ?? null,
        provenance: r.provenance ?? null,
        copies: r.copies ?? [],
        package: r.data?.package ?? null,
        complete: r.data?.complete ?? null,
        fraction: r.data?.fraction ?? null,
        receivedMB: r.data?.receivedMB ?? null,
        ...(includeText ? { text: recordText(r).slice(0, 900) || null } : {}),
      });
      const eventRows = Array.isArray(events.value) ? events.value : [];
      const targetEventRows = eventRows.filter((e) => targetControls.includes(e.source) || targetControls.includes(e.origin?.control));
      const surveyRows = Array.isArray(robots.value) ? robots.value.filter((job) => job.robot === 'robots.hull_crawler_c' || job.kind === 'mission') : [];
      const surveyRecords = allRecords.filter((r) => r.type === 'SURVEY').map((r) => summarizeRecord(r));

      return {
        page: location.href,
        app: { started: !!H.app?.started, ready: !!H.app?.ready, paused: !!H.app?.paused, console: H.app?.console ?? null },
        clockAtRead: H.ops?.clock?.t ?? null,
        sourceHostLists: {
          science: scienceList.filter((p) => targetPrograms.includes(p.id) || p.kind === 'rule').map(({ id, name, kind, host, activeRev, hasDraft }) => ({ id, name, kind, host, activeRev, hasDraft })),
          comms: commsList.filter((p) => targetPrograms.includes(p.id) || p.kind === 'rule').map(({ id, name, kind, host, activeRev, hasDraft }) => ({ id, name, kind, host, activeRev, hasDraft })),
        },
        programSource,
        telescope: {
          state: telescopeState,
          shutter,
          jobState,
          jobTarget,
          integrated,
          requested,
          jobAge,
          detectorTemperature,
          targetVisible,
          observable,
        },
        telescopeBracketChoices: bracketControls,
        controls: controlRows,
        hullSurveyControls,
        receivedPackages: packages.value ?? null,
        receivedArchiveRecords: receivedRecords.map((r) => summarizeRecord(r, true)),
        historicalSupportingRecords: provenanceMatches.filter((r) => !receivedRecords.includes(r)).slice(0, 16).map((r) => summarizeRecord(r)),
        scienceOperatingDocs: {
          obsOps: obsOpsDoc.value ? { id: obsOpsDoc.value.id, title: obsOpsDoc.value.title, rev: obsOpsDoc.value.rev, sections: obsOpsDoc.value.sections } : null,
          obsPlates: obsPlatesDoc.value ? { id: obsPlatesDoc.value.id, title: obsPlatesDoc.value.title, rev: obsPlatesDoc.value.rev, sections: obsPlatesDoc.value.sections } : null,
        },
        hullSurveyJobs: surveyRows,
        locallyIndexedSurveyRecords: surveyRecords,
        targetControlEvents: targetEventRows,
        observableSurfaces: {
          programApi: !!H.simThread?.read,
          controlRecordApi: !!H.ops?.consoles?.controlRecord,
          recordsListApi: !records.error,
          commsPackageStatusApi: !packages.error,
          scienceTerminalUiApi: !!H.ops?.ui?.open,
        },
        readErrors: [sciencePrograms, commsPrograms, records, packages, robots, obsOpsDoc, obsPlatesDoc].filter((x) => x.error).map((x) => x.error),
      };
    }, { scienceTerminal: SCIENCE_TERMINAL, commsTerminal: COMMS_TERMINAL, targetControls: TARGET_CONTROLS, targetPrograms: TARGET_PROGRAMS });

    // Open normal terminal views only; these calls do not invoke a physical
    // button, issue a simulation command, or change the installed programs.
    const screens = await page.evaluate(() => {
      const capture = (terminal, view) => {
        const opened = H.ops.ui.open(terminal);
        H.ops.ui.setView(view);
        return { terminal, opened, view: H.ops.ui.view(), text: document.querySelector('#ops-ws')?.innerText || '' };
      };
      const scienceEditor = capture('term.science.prog', 'editor');
      const scienceManuals = capture('doc.science', 'manuals');
      const operationsRecords = capture('term.ops.main', 'records');
      const operationsPrograms = capture('term.ops.main', 'programs');
      const contactWindows = capture('term.ops.main', 'contacts');
      const commsEditor = capture('term.comms.prog', 'editor');
      return { scienceEditor, scienceManuals, operationsRecords, operationsPrograms, contactWindows, commsEditor };
    });

    const clockEnd = await page.evaluate(() => H.ops?.clock?.t ?? null);
    evidence.clockAtEnd = clockEnd;
    evidence.clockDelta = Number.isFinite(evidence.clockAtRead) && Number.isFinite(clockEnd) ? clockEnd - evidence.clockAtRead : null;
    const selectedLines = (source, pattern, limit = 24) => source.split(/\r?\n/)
      .map((line) => line.trim().slice(0, 240))
      .filter((line) => line && pattern.test(line))
      .slice(0, limit);
    evidence.screens = Object.fromEntries(Object.entries(screens).map(([key, screen]) => [key, {
      terminal: screen.terminal,
      opened: screen.opened,
      view: screen.view,
      keyLines: selectedLines(screen.text, /OBS-PLATES|Compact|Long|BRACKET|bracket|observation_watch|bracketed_series|HOLD|hold_full_set|gap\s*=|Contact|contact|programs|PROGRAMS|RECORDS|Comms reception log|RX_PACKAGE|frame\s*9|frame\s*11|manifest|G-2|7F|forecast|window|NEW|SAVE|TRIGGER|SHELTER|RELEASE/i),
    }]));

    const sourceLines = (id) => (evidence.programSource[id]?.activeSource || '').split(/\r?\n/)
      .filter((line) => /^(RULE|BINDING|PROCEDURE)|\bON\s|\bRUN\s|\bAT\s|\bWHEN\s|\bREPEAT\s|\bplates\s*=|\btarget\s*=|\bexposure\s*:|\bcalibration\s*:|\bgap\s*:|\barchive\s*:|\bdestination\s*=|\bTRIGGER\b/i.test(line))
      .slice(0, 12);
    const sampleSummary = (result) => {
      const entry = result?.value;
      const sample = entry?.sample;
      return entry ? {
        reachable: entry.reachable,
        value: sample?.v ?? null,
        source: sample?.src ?? null,
        sampledAt: sample?.t ?? null,
        quality: sample?.quality ?? null,
        note: sample?.note ?? null,
      } : { error: result?.error ?? 'no observation' };
    };
    const controlSummary = (control) => ({
      id: control.id,
      label: control.record?.label ?? null,
      host: control.record?.host ?? null,
      powered: control.record?.powered ?? null,
      hostReachable: control.record?.hostReachable ?? null,
      where: control.installedBindingPresentation?.where ?? null,
      bindings: (control.installedBindingPresentation?.bindings || []).map(({ id, rev, entry, event, repeat, host, sub }) => ({ id, rev, entry, event, repeat, host, subscribed: sub })),
    });
    const docText = [evidence.scienceOperatingDocs.obsOps, evidence.scienceOperatingDocs.obsPlates]
      .filter(Boolean)
      .flatMap((doc) => [doc.title, ...(doc.sections || []).map((section) => `${section.h} ${section.body}`)])
      .join('\n');

    const controlById = new Map(evidence.controls.map((c) => [c.id, c]));
    const bindOf = (id) => controlById.get(id)?.installedBindingPresentation?.bindings?.[0] || null;
    const compactBinding = bindOf('science.telescope.bracket_compact_button');
    const longBinding = bindOf('science.telescope.bracket_long_button');
    const holdBinding = bindOf('comms.receiver_b.hold_set_button');
    const activeCompact = evidence.programSource['bind.telescope_bracket_compact_button']?.activeSource || '';
    const activeLong = evidence.programSource['bind.telescope_bracket_long_button']?.activeSource || '';
    const activeSeries = evidence.programSource.bracketed_series?.activeSource || '';
    const activeHold = evidence.programSource['bind.receiver_b_hold_set_button']?.activeSource || '';
    const activeObservationRule = evidence.programSource.observation_watch;
    const localEssential = evidence.receivedPackages?.find((p) => p.package === 'E2' || /essential set/i.test(p.title || '')) || null;
    const localFrame9 = evidence.receivedArchiveRecords.find((r) => /frame\s*9/i.test(`${r.title} ${r.text || ''}`)) || null;
    const localFrame11 = evidence.receivedArchiveRecords.find((r) => /frame\s*11/i.test(`${r.title} ${r.text || ''}`)) || null;
    const localIngress = evidence.receivedArchiveRecords.find((r) => /ingress|buoy modem/i.test(`${r.title} ${r.text || ''}`)) || null;
    const requirements = {
      exactlyCompactAndLongPhysicalBracketChoices: evidence.telescopeBracketChoices.length === 2
        && evidence.telescopeBracketChoices.some((x) => /compact/i.test(`${x.id} ${x.label}`))
        && evidence.telescopeBracketChoices.some((x) => /long/i.test(`${x.id} ${x.label}`)),
      compactButtonOwnedByInstalledTwoPlateBinding: !!compactBinding && compactBinding.sub !== false
        && compactBinding.program === 'bind.telescope_bracket_compact_button'
        && /RUN\s+bracketed_series/.test(activeCompact) && /plates\s*=\s*2/.test(activeCompact),
      longButtonOwnedByInstalledFourPlateBinding: !!longBinding && longBinding.sub !== false
        && longBinding.program === 'bind.telescope_bracket_long_button'
        && /RUN\s+bracketed_series/.test(activeLong) && /plates\s*=\s*4/.test(activeLong),
      seriesKeeps40SecondTargetAnd20SecondCalibrations: /exposure\s+: DURATION\s*=\s*40 s/.test(activeSeries)
        && /calibration\s+: DURATION\s*=\s*20 s/.test(activeSeries),
      scienceOperatingPageNamesExactlyCompactAndLongChoices: /Compact.{0,60}2 target exposures/i.test(docText)
        && /Long.{0,60}4 target exposures/i.test(docText),
      scienceOperatingPageIncludesEditableObservationWatchExample: /RULE\s+observation_watch[\s\S]*?AT\s+20:40[\s\S]*?RUN\s+bracketed_series[\s\S]*?plates\s*=\s*2/i.test(docText),
      scienceAndCommsHoldProgramsBelongToSeparateHosts: evidence.programSource.bracketed_series?.host === 'ctl.science'
        && evidence.programSource.hold_full_set?.host === 'ctl.comms'
        && !!holdBinding && holdBinding.sub !== false
        && /hold_full_set/.test(activeHold),
      observationWatchAlreadyInstalled: activeObservationRule ? true : null,
      essentialSetLocallyReceived: localEssential ? true : null,
      frameNineLocallyReceived: localFrame9 ? true : null,
      frameElevenLocallyReceived: localFrame11 ? true : null,
      ingressEvidenceLocallyReceived: localIngress ? true : null,
      hullSurveyHasAVisibleResult: evidence.locallyIndexedSurveyRecords.length ? true : null,
      havenRouteAndShelterWerePhysicallyWalked: null,
    };
    const red = Object.entries(requirements).filter(([, value]) => value === false).map(([name]) => name);
    const unknown = Object.entries(requirements).filter(([, value]) => value === null).map(([name]) => name);

    const compactEvidence = {
      page: evidence.page,
      app: evidence.app,
      clock: { atRead: evidence.clockAtRead, atEnd: evidence.clockAtEnd, delta: evidence.clockDelta },
      telescope: Object.fromEntries(Object.entries(evidence.telescope).map(([name, result]) => [name, sampleSummary(result)])),
      telescopeBracketChoices: evidence.telescopeBracketChoices,
      controls: evidence.controls.map(controlSummary),
      hullSurveyControls: evidence.hullSurveyControls.map((control) => ({ id: control.id, label: control.label, where: control.where, bindings: control.bindings.map(({ id, rev, entry, event, repeat, host, sub }) => ({ id, rev, entry, event, repeat, host, subscribed: sub })) })),
      sourceHostLists: evidence.sourceHostLists,
      programSourceFacts: Object.fromEntries(Object.entries(evidence.programSource).map(([id, source]) => [id, source ? {
        host: source.host,
        activeRevision: source.activeRevision,
        installedBy: source.installedBy,
        activeLines: sourceLines(id),
        ruleState: source.ruleState,
      } : null])),
      scienceDocs: {
        obsOps: evidence.scienceOperatingDocs.obsOps ? { id: evidence.scienceOperatingDocs.obsOps.id, title: evidence.scienceOperatingDocs.obsOps.title, rev: evidence.scienceOperatingDocs.obsOps.rev } : null,
        obsPlates: evidence.scienceOperatingDocs.obsPlates ? { id: evidence.scienceOperatingDocs.obsPlates.id, title: evidence.scienceOperatingDocs.obsPlates.title, rev: evidence.scienceOperatingDocs.obsPlates.rev } : null,
        compactAndLongChoiceLines: selectedLines(docText, /Compact|Long|BRACKET|bracket/i),
        scheduleExampleLines: selectedLines(docText, /observation_watch|AT\s+20:40|bracketed_series|plates\s*=/i),
      },
      receivedPackages: evidence.receivedPackages,
      receivedArchiveRecords: evidence.receivedArchiveRecords.map(({ id, type, title, provenance, copies, package: pkg, complete, fraction, receivedMB, text }) => ({ id, type, title, provenance, copies, package: pkg, complete, fraction, receivedMB, text })),
      historicalSupportingRecords: evidence.historicalSupportingRecords.map(({ id, type, title, provenance, copies }) => ({ id, type, title, source: provenance?.source ?? null, note: provenance?.note ?? null, copies: copies.map(({ store, ok }) => ({ store, readableCopy: ok !== false })) })),
      hullSurveyJobs: evidence.hullSurveyJobs,
      locallyIndexedSurveyRecords: evidence.locallyIndexedSurveyRecords.map(({ id, title, provenance, copies }) => ({ id, title, source: provenance?.source ?? null, recordedAt: provenance?.t ?? null, copies: copies.map(({ store, ok }) => ({ store, readableCopy: ok !== false })) })),
      targetControlEvents: evidence.targetControlEvents,
      screens: evidence.screens,
      observableSurfaces: evidence.observableSurfaces,
      readErrors: evidence.readErrors,
    };
    console.log('C-017 / C-018 read-only science and received-evidence probe:', JSON.stringify(compactEvidence, null, 2));
    console.log('Candidate contract states:', JSON.stringify(requirements, null, 2));
    console.log('Candidate RED contracts:', red.length ? red.join('; ') : '(none in the observable startup interfaces)');
    console.log('Unknown outcomes requiring actual reception, saved watch or survey:', unknown.length ? unknown.join('; ') : '(none)');
    console.log('Probe actions: terminal views only; no ship control presses, program saves, state patches, debug calls or manual time advancement.');
    if (red.length) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
