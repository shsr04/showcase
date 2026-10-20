'use strict';
/* ==== 94-ops-campaign.js ==== */
window.__halcyonFile = "94-ops-campaign.js";
{ try {
// Note: PLOT campaign "The Next Watch": story records, delivery of the 7F bundles, source release rules, the discriminating plate experiment, the authored radiation event and outcome bookkeeping (notes/ops-plot.md).
(() => {
  const O = H.ops;
  if (!O) return;

  // ------------------------------------------------------------ constants
  // Note: record times are world seconds relative to the live run epoch (default D214 10:04:59), rounded to whole seconds, as in 86-ops-content.js.
  const at = (day, h, m = 0, s = 0) => (day - O.clock.epochDay) * 86400 + h * 3600 + m * 60 + s - Math.round(O.clock.epochHour * 3600);
  const PULSE_S = 2400;
  const SOURCE_WINDOW_S = 360;
  const QMIN = 0.55;
  const CLOCK_U_S = 2;
  const POINT_PX = 1.8;
  // Note: window opens are ship-clock aligned world t (E-004), so the protected 6 h end at the clock boot plus 6 h (world t = 6 h - H.C.RUN_EPOCH_SHIFT_S).
  const PROTECTED_S = 6 * 3600 - H.C.RUN_EPOCH_SHIFT_S;
  const SPE_ID = 'evt.campaign_spe';
  // Note: authored, reproducible radiation event: X3 flare 20:05 ship time, protons from about 20:35 over the third contact (CW-4 20:37–20:54), no random draw.
  const SPE_EVENT = { id: SPE_ID, t: at(214, 20, 5), kind: 'radiation', peakPfu: 12000, xrayWm2: 3e-4, delayS: 1800, riseS: 1800, decayS: 900, storm: 0.4, detectable: true, note: 'PLOT campaign: severe solar particle event over the third contact; timing fixed, independent of player progress.' };
  // Note: validated scenario change (requested from FLIGHT): Thalia observable 1.6–4.2 h, 5.9–7.7 h and 9.0–16.5 h, so CW-4 and CW-6 can carry the experiment.
  const THALIA_PHASE0 = 2.3;
  const now = () => O.clock.t;
  const fmt = (t) => O.clock.fmt(t);
  const P = (lines) => lines.join('\n');
  const pad = (x, n) => String(x).padEnd(n);

  // ------------------------------------------------------------ rename-proof IDs
  // Note: sector IDs are built at runtime: after the RENUMBER pass the register holds net.sector.6 and sector numbers are 1-based.
  const oneBased = () => O.entity.has('net.sector.6');
  const secN = (k0) => (oneBased() ? k0 + 1 : k0);
  const ringMon = (k0) => ['rad', 'mon', 's' + secN(k0)].join('.');
  const sectorName = (k0) => 'Sector ' + (k0 + 1);

  // ------------------------------------------------------------ ship time and the shelf pulse
  // Note: pulse epochs are ship times that are multiples of 40 min (00:00, 00:40, … as on the clinic board); 24 h holds 36 of them.
  const daySec = (t) => O.clock.epochHour * 3600 + t;
  // Note: the 1e-9 guard keeps an exact pulse instant on its own pulse despite the fractional epoch hour.
  const prevPulse = (t) => Math.floor(daySec(t) / PULSE_S + 1e-9) * PULSE_S - O.clock.epochHour * 3600;
  const nextPulse = (t) => Math.ceil(daySec(t) / PULSE_S - 1e-9) * PULSE_S - O.clock.epochHour * 3600;

  // ------------------------------------------------------------ state (persisted under 'campaign')
  const fresh = () => ({ v: 1, seed: null, beats: {}, pkg: {}, rel: {}, pred: {}, plates: [], tl: 120, cs: 0, series: {}, exp: [], visits: {}, flags: {}, spe: null, arcEnd: null, arcOutcome: null });
  let S = fresh();
  const seen = new Set();
  const mark = (k, how) => { if (!S.beats[k]) S.beats[k] = { t: now(), how: how || '' }; };

  // ------------------------------------------------------------ deterministic measurement scatter (child stream of H.ops.rng, never advancing it)
  function scatter(key) {
    let s = ((S.seed >>> 0) ^ Math.imul(Math.floor(key * 4) >>> 0, 2654435761)) >>> 0;
    const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const z = (u() + u() + u() - 1.5) * 2;
    return Math.max(-1.5, Math.min(1.5, z));
  }

  // ------------------------------------------------------------ authored records
  const REC = [];
  const rec = (d) => { REC.push(d); return d; };
  const OPSR = (t) => [{ store: 'store.ops_servers', t }, { store: 'store.havend', t }];
  const ONE = (store, t) => [{ store, t }];
  const CREW30 = () => (O.content && O.content.CREW ? O.content.CREW : []);
  const section = (k) => CREW30().filter((c) => c.section === k).map((c) => c.short).join(', ');
  function buildRecords() {
    // Note: no navigation record is registered here (E4); routes and destinations come from the ship's own signs, directories and equipment views.
    // Note: beat 1 · the running handover still assigns the next watch to absent people (rotation R-7 day 5 on D214).
    rec({
      id: 'records.watch.handover_d214', type: 'SCHEDULE', title: 'Watch handover sheet · D214 · rotation R-7 day 5', category: 'schedule', evidence: false,
      location: 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE', readAt: ['term.ops.main', 'term.ops.alt', 'term.ops.haven'],
      provenance: { source: 'ctl.ops watch planner (handover sheet)', t: at(214, 6, 0), note: 'Printed by the planner at each handover; the sign-off field is manual.' },
      copies: OPSR(at(214, 6, 0)),
      data: { text: P([
        'WATCH HANDOVER · D214 · ROTATION R-7 · DAY 5',
        '',
        '06:00–14:00  S3  ' + section(3),
        '             handover acknowledged: —   (pending since 06:00)',
        '14:00–22:00  S4  ' + section(4) + '   ← NEXT WATCH',
        '22:00–06:00  S5  ' + section(5),
        '',
        'HANDOVER CHECKS (incoming section, Ops main console)',
        '  1  Press WATCH HANDOVER CHECK on the Ops desk. watch_handover reads power mode, deck',
        '     pressure and loop B flow and logs them with the time; its trace keeps the readings.',
        '  2  Press SPOKE A → GARDEN on the Ops desk (lift_landing_request, lift = spoke A). The run',
        '     ends when the call is registered; the lift trace says when the car actually arrived.',
        '     Look at the lobby indicator: the two should agree.',
        '  3  Records: note the time of the last acknowledged handover.',
        '  4  Sign the sheet.',
        '',
        'Last signature on this sheet: D209 22:00 (M. Lindqvist).',
      ]) },
    });
    // Note: beat 3 · practical, lightly humorous notes on the robot's route (Spares Vault, Fabrication Hall).
    rec({
      id: 'records.notice.robot_bay_nakamura', type: 'NOTICE', title: 'Notice · robot bay rules (K. Nakamura)', category: 'notice', evidence: false,
      location: 'Fabrication Hall · robot bay', readAt: ['term.stores', 'term.stores.vault', 'term.ops.main'],
      provenance: { source: 'robot bay notice panel', t: at(191, 8, 15), note: 'Posted by K. Nakamura.' },
      copies: ONE('store.datahall_a', at(191, 8, 15)),
      data: { text: P([
        'ROBOT BAY · HOUSE RULES',
        'CONSULT AT: FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / ROBOT BAY / ROBOTICS PROGRAMMING TERMINAL',
        'SOURCE: Fabrication Hall robot bay notice panel',
        'COPY HELD: Data Hall A',
        '',
        '1. Service unit A is not sulking when she stops at a door. She is waiting for the door.',
        '   Ten minutes, then she brings the spare back and docks. Fix the door, not the robot.',
        '2. Pressing REPAIR twice does not send her twice. The panel says busy and she carries on',
        '   with the first job. You gain nothing but paperwork.',
        '3. A WAIT that times out in your procedure stops your procedure. It does not stop her.',
        '   Read her op before you panic.',
        '4. Spares come from the vault by lift R-5. If R-5 is dark, so is your repair.',
        '',
        '— K. Nakamura',
      ]) },
    });
    rec({
      id: 'records.notice.locker_b_varga', type: 'NOTICE', title: 'Label · locker B, CL-2 module (T. Varga)', category: 'notice', evidence: false,
      location: 'Spares Vault · Deck −2 · locker B', readAt: ['term.stores.vault', 'term.stores'],
      provenance: { source: 'handwritten label, transcribed at the stores audit', t: at(188, 16, 40), note: 'Label on the WO-3350 module bag.' },
      copies: ONE('store.datahall_a', at(188, 16, 40)),
      data: { text: P([
        'CL-2 LINK MODULE · for comms.service_connection_b (WO-3350)',
        'ITEM ADDRESS: FABRICATION · SECTOR 6 : DECK −2 / SPARES VAULT / — / STORES',
        'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓',
        'CONSULT AT: HYDROPONICS · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES',
        'SOURCE: Spares Vault locker B handwritten label, transcribed at audit',
        'COPY HELD: Data Hall A',
        'Bench test D188: pass. Serial on the bag, not on the module, sorry.',
        '',
        'If you are a robot: you know all this already.',
        'If you are a person: the connector latch is stiff. Push, do not pry.',
        'The one in locker C (link_09) is older but passed too. The one in D was reseated;',
        'I would not trust it with anything I liked.',
        'The REPAIR button on the robotics panel still asks for link_03 from locker A.',
        'Kenji says he will change it after the audit. Kenji says a lot of things.',
        '',
        '— T. Varga',
      ]) },
    });
    // Note: beat 8 · fabrication QA is real work with a real failure rate.
    rec({
      id: 'records.log.fab_qa_varga', type: 'LOG', title: 'Fabrication QA notes · CL-2 link module kit (T. Varga)', category: 'log', evidence: false,
      location: 'Fabrication Hall', readAt: ['term.stores', 'term.stores.vault', 'term.ops.main'],
      provenance: { source: 'fabrication QA log (T. Varga)', t: at(203, 11, 0), note: '' },
      copies: [{ store: 'store.datahall_a', t: at(203, 11, 0) }, { store: 'store.ops_servers', t: at(203, 11, 0) }],
      data: { text: P([
        'CL-2 LINK MODULE · FAB JOB fab.jobs.link_module_cl2 (FAB-SERVICE §2)',
        'CONSULT AT: HYDROPONICS · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES',
        'SOURCE: Fabrication Hall QA log · T. Varga',
        'COPY HELD: Data Hall A; Operations servers',
        'FABRICATION HALL: FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / ROBOT BAY / ROBOTICS PROGRAMMING TERMINAL',
        '',
        'D161  unit 1  pass    150 min + QA',
        'D162  unit 2  FAIL    QA: connector solder voids. Board kit and feedstock gone. Kit 2 of 3 used.',
        'D170  unit 3  pass    (now in locker C? no: that is link_09 from the original stock)',
        '',
        'Rule of thumb: start it and go do something useful. Watching it does not help.',
        'A failed unit eats its kit. There is no retry button, only another kit.',
        'Two links through one conduit is one link with a spare, not two links. See DW-0317-04.',
        '',
        '— T. Varga',
      ]) },
    });
    // Note: beat 5 · Kimura's gathering in the garden and the children's route.
    rec({
      id: 'records.notice.garden_evening_kimura', type: 'NOTICE', title: 'Notice · evening in the garden (U. Kimura)', category: 'notice', evidence: false,
      location: 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / LEARNING ROOM / HAVEN A INFO', readAt: ['info.haven', 'term.ops.haven', 'term.ops.main'],
      provenance: { source: 'learning room notice panel', t: at(205, 16, 0), note: 'Posted by U. Kimura.' },
      copies: ONE('store.haven_a', at(205, 16, 0)),
      data: { text: P([
        'EVENING IN THE GARDEN · every day 18:00–19:30',
        'CONSULT AT: CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / LEARNING ROOM / HAVEN A INFO',
        'SOURCE: Home Core learning room notice panel · U. Kimura',
        'COPY HELD: Haven A shelter store',
        'GARDEN: HYDROPONICS · SECTOR 3 : GARDEN / SPOKE A / GARDEN KIOSK / —',
        'WATER RECOVERY: LIFE SUPPORT · SECTOR 5 : RING DECK / WATER RECOVERY / PUMPS · FILTERS / WATER PROGRAMMING TERMINAL',
        'GROW HALL A: HYDROPONICS · SECTOR 3 : RING DECK / GROW HALL A / LED CONTROL · SEEDLINGS / GROW HALL PROGRAMMING TERMINAL',
        '',
        'Route for the children: Haven A portal → Spoke A lobby → lift to the garden stop →',
        'down the terrace path to the lower fountain. An adult rides the lift with them.',
        '',
        'Could whoever has the lights please keep the terrace lamps up while we are there',
        '(the garden lamps normally only come on at night), the fountains running, and the',
        'misting at dawn only so the lawn is dry by evening. The lighting routines are on the',
        'grow hall terminal, the water ones in Water Recovery. Sola says the fountain by the',
        'lift is "hers". Please do not argue with Sola.',
        '',
        '— U. Kimura',
      ]) },
    });
    // Note: port evidence uses the existing docking sequencer history; no physical witness seal or added local panel.
    rec({
      id: 'records.docking.port_b_sequencer_baseline', type: 'LOG', title: 'Port B sequencer history · baseline', category: 'log', evidence: true,
      location: 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE', readAt: ['term.ops.main', 'term.ops.alt'],
      provenance: { source: 'docking sequencer maintenance history', t: at(188, 11, 20), note: 'Independent pre-D210 port-cycle record; not an external fixture.' },
      copies: [{ store: 'store.ops_servers', t: at(188, 11, 20) }, { store: 'store.datahall_a', t: at(188, 11, 25) }, { store: 'store.havend', t: at(188, 11, 35) }],
      data: { text: P([
        'PORT B · DOCKING SEQUENCER HISTORY',
        'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
        'SOURCE: ship docking sequencer maintenance history',
        'COPY HELD: Operations servers; Data Hall A; Haven D data hall',
        '',
        'D188 11:20  port B service and sequencer maintenance recorded; normal, closed',
        'D188–D210  no port B open, cycle, transfer or pressure equalisation recorded',
        'D210 02:40  no port B event coincident with the G-2 ingress blocks',
        '',
        'Compare this independent sequencer history with the port-state survey result and the Haven D stores log.',
        '',
      ]) },
    });
    rec({
      id: 'records.log.haven_d_evac_stores', type: 'LOG', title: 'Haven D evacuation stores · seal check', category: 'log', evidence: true,
      location: 'Haven D · Alt Ops', readAt: ['term.ops.alt'],
      provenance: { source: 'Haven D stores panel (daily seal check)', t: at(213, 6, 0), note: 'Automatic seal check; last manual entry D205.' },
      copies: ONE('store.havend', at(213, 6, 0)),
      data: { text: P([
        'HAVEN D · EVACUATION STORES (port B contingency)',
        'CONSULT AT: POWER · SECTOR 4 : DECK −2 / HAVEN D / ALT OPS / ALTERNATE OPS CONSOLE',
        'ENTRY VIA: RING DECK / SECTOR 4 / HAVEN D · ALT OPS ↓',
        'SOURCE: Haven D evacuation stores panel daily seal check',
        'COPY HELD: Haven D data hall',
        '',
        'Suit bags packed for 30 (26 adult, 4 child)   seals intact',
        'Portable oxygen, 30 × 6 h                     seals intact',
        'Port B transfer kit                          seal intact',
        'Last opened: D205 (inventory, W. Hale)',
        '',
        'D210–D213 daily seal check: nothing drawn.',
      ]) },
    });
    rec({
      id: 'records.log.haven_a_stores_draw', type: 'LOG', title: 'Haven A stores · draw log D209', category: 'log', evidence: true,
      location: 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO', readAt: ['info.haven', 'term.ops.haven'],
      provenance: { source: 'Haven A stores panel', t: at(209, 23, 35), note: 'Stores panel log as last written.' },
      copies: ONE('store.haven_a', at(209, 23, 35)),
      data: { text: P([
        'HAVEN A · STORES DRAW',
        'CONSULT AT: CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO',
        'SOURCE: Haven A stores panel · last written D209 23:35',
        'COPY HELD: Haven A shelter store',
        '',
        'D209 21:40  water packs 30, meal packs 30             O. Walsh',
        'D209 22:05  dosimeters to chargers 26                 O. Walsh',
        'D209 22:30  blankets 30, children\'s bags 4 (named)     U. Kimura',
        'D209 23:35  "everything we need is what we are"       (unsigned, in the notes field)',
        '',
        'Return entries: none.',
      ]) },
    });
    rec({
      id: 'records.notice.haven_a_shelter', type: 'NOTICE', title: 'Notice · using Haven A for shelter', category: 'notice', evidence: false,
      location: 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO', readAt: ['info.haven'],
      provenance: { source: 'Haven A notice panel', t: at(190, 10, 0), note: 'E. Brandt.' },
      copies: ONE('store.haven_a', at(190, 10, 0)),
      data: { text: P([
        'HAVEN A · SHELTER COMMONS',
        '',
        'Prepare and Save observation or receiver programs at their existing specialist terminals before you travel here.',
        '',
        'Use the existing HAVEN A · SHELTER control beside the Haven A routine console. Installed refuge rules handle the automatic closure and services.',
        'After the event, use the existing HAVEN A · RELEASE control only when its procedure reports a safe ring dose rate.',
        '',
        'ADDRESS: CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO',
        'ENTRY VIA: RING DECK / SECTOR 1 / HOME CORE · HAVEN A ↓',
        '',
        '— E. Brandt',
      ]) },
    });
    rec({
      id: 'records.notice.haven_a_console', type: 'NOTICE', title: 'Notice · Haven A routine console', category: 'notice', evidence: false,
      location: 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO', readAt: ['info.haven', 'term.ops.haven'],
      provenance: { source: 'Haven A notice panel', t: at(190, 10, 0), note: 'E. Brandt.' },
      copies: ONE('store.haven_a', at(190, 10, 0)),
      data: { text: P([
        'HAVEN A ROUTINE CONSOLE (term.ops.haven)',
        '',
        'For shelter events. It shows caution & warning, contact windows, records and traces like',
        'the Ops main console. It has no editor: prepare anything special at the specialist',
        'terminals before you come down.',
        'Power from the ' + sectorName(0) + ' bus, data through the ' + sectorName(0) + ' switch. If either is dark, so is this.',
        '',
        'Shelter: the HAVEN A · SHELTER button beside this console (shelter_refuge).',
        'Release: HAVEN A · RELEASE (release_refuge; it checks the ring dose rate first',
        'and refuses while it is high).',
        '',
        '— E. Brandt',
      ]) },
    });
    // Note: beat 10 · Ionescu's plan: the experiment is hers, not a quest instruction.
    rec({
      id: 'records.observatory.ionescu_plan', type: 'OBS_LOG', title: 'Observing plan · P. Ionescu · R-0931 next', category: 'observatory', evidence: true,
      location: 'LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / IONESCU LOG', readAt: ['info.labs'],
      provenance: { source: 'observatory log (P. Ionescu)', t: at(209, 16, 40), note: 'Restricted by P. Ionescu (NOTICE-SCI-11); not replicated.' },
      copies: ONE('store.observatory', at(209, 16, 40)),
      data: { text: P([
        'CONSULT AT: LABS · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / INFO LABS',
        'SOURCE: LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / IONESCU LOG',
        'COPY HELD: Observatory plate and log store · no replicated copy',
        '',
        'R-0931 · WHAT I WANT TO KNOW',
        '',
        'The 7F header listed TL-120 before I took it. Julien says he never sent the number.',
        'Endurance has no transmitter that reaches the relay. So either somebody reads our',
        'scheduler, or the listing came from after the plate.',
        '',
        '1. Put the plate times in the science scheduler first (a RULE with AT hh:mm, saved).',
        '   The installed revision is stamped by the controller clock. That is the record.',
        '2. Receive the next index. The receiver stamps it on its own clock.',
        '3. Take the plates at the pulse (the shelf pulse: every 40 min, 00:00, 00:40 …),',
        '   calibration stars before and after. BRACKET · COMPACT: two plates;',
        '   BRACKET · LONG: four, if the pass allows (bracketed_series, plates = 2 or 4).',
        '4. Compare, with the clock uncertainties from TIME-SYNC §3:',
        '   did the index list the scheduled series before it began?',
        '   do the plates meet the quality threshold (OBS-PLATES §2)?',
        '   is the point where it was, within the stated uncertainty?',
        '',
        'Rehearse on the deep field first; it costs cryocooler time, not plates of Thalia.',
        'Do not edit the schedule after the index is in. Then it proves nothing.',
      ]) },
    });
  }

  // ------------------------------------------------------------ authored manuals (documentation terminals)
  const S2 = (n, h, body, mono) => (mono ? { n: String(n), h: '§' + n + '  ' + h, body, mono: true } : { n: String(n), h: '§' + n + '  ' + h, body });
  // Note: canonical pages use named anchors (86-ops-content.js C).
  const C2 = (n, h, blocks, extra) => Object.assign({ n, h, blocks }, extra);
  function buildDocs() {
    return [
      {
        id: 'TIME-SYNC', rev: 3, title: 'Ship time distribution and timestamps', kind: 'service', terminal: 'doc.ops',
        sections: [
          S2(1, 'Master clock', 'ctl.ops supplies ship time and calendar from two caesium references; drift is below 1e-11.'),
          S2(2, 'Who stamps what', 'Controllers resync every 10 min (<5 ms) and stamp Saves, runs, rule firings and received control events; receiver records <20 ms; observatory plates <50 ms; external G-2 ingress <0.5 s.'),
          S2(3, 'Comparing timestamps', 'AT rules start within 1 s; cross-clock order requires a difference beyond combined uncertainty: 2 s for receptions or plates against scheduled runs, 2.5 s for G-2 against aboard events.'),
        ],
      },
      {
        id: 'OBS-PLATES', rev: 2, title: 'Plate quality, positions and bracketed series', kind: 'service', terminal: 'doc.science', store: 'store.observatory', canonical: true,
        covers: { interfaces: ['SCI_OBS@1'] },
        legacy: { '1': 'completion.products', '2': 'completion.quality', '3': 'completion.position', '4': 'procedure', '5': 'procedure.schedules' },
        sections: [
          C2('operation', 'Operation', [
            { t: 'p', text: 'Take bracketed plate series of Thalia with the telescope (calibration plates around one to four target plates), judge each plate by quality and position uncertainty, and start series at stamped clock times (bracketed_series, SCI_DET).' },
          ]),
          C2('before-starting', 'Before starting', [
            { t: 'p', text: 'The exposure conditions of OBS-OPS apply to every plate: supply, observable target, settled pointing, writable archive.' },
            { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
              ['Detector below −40 degC', 'READ science.telescope.detector_temperature at the Observatory programming terminal.', 'The exposure waits (E-SCI-0302); a warm detector also lowers plate quality.'],
              ['Calibration target observable', 'READ science.telescope.observable for deep_field.', 'The series waits at its calibration step.'],
              ['Archive writable', 'records.observatory_plates on store.observatory has supply and free space.', 'The plate is not stored (E-SCI-0305).'],
              ['Schedule saved before it is needed (scheduled series only)', 'The saved AT rule on ctl.science; its installed revision is stamped by the controller clock (TIME-SYNC §3).', 'A rule saved or edited after a comparison index was received proves nothing.'],
            ] },
          ]),
          C2('controls', 'Controls', [
            { t: 'p', text: 'The buttons are on the Telescope exposure panel beside the Observatory programming terminal in the CONTROL ROOM.' },
            { t: 'table', columns: ['Control', 'Bound procedure', 'Effect'], rows: [
              ['BRACKET · COMPACT', 'bracketed_series (target = thalia, plates = 2)', 'Calibration plate, two Thalia plates, calibration plate.'],
              ['BRACKET · LONG', 'bracketed_series (target = thalia, plates = 4)', 'Calibration plate, four Thalia plates, calibration plate.'],
              ['EXPOSURE · STOP', 'observation_abort', 'Ends the exposure in progress with a partial record (OBS-OPS).'],
            ] },
            { t: 'h', n: 'settings', text: 'Procedure settings' },
            { t: 'table', columns: ['Setting', 'Default', 'Meaning'], rows: [
              ['target', 'thalia', 'Target of the plates.'],
              ['calibrator', 'deep_field', 'Target of the calibration plates.'],
              ['plates', '2', 'Number of target plates, 1 to 4.'],
              ['exposure', '40 s', 'Integration of each target plate.'],
              ['calibration', '20 s', 'Integration of each calibration plate.'],
              ['settle_limit', '20 min', 'Longest wait of one exposure for pointing and visibility.'],
              ['archive', 'records.observatory_plates', 'Destination of every plate.'],
            ] },
          ]),
          C2('procedure', 'Procedure', [
            { t: 'steps', items: [
              'Check the conditions under Before starting.',
              'At the Telescope exposure panel press BRACKET · COMPACT (two Thalia plates) or BRACKET · LONG (four).',
              'Follow the run in Work. The series takes a calibration plate, the Thalia plates one after another, then a calibration plate. Each exposure waits for pointing below 0.05 deg; allow several minutes.',
              'When the run ends, open the plate records in DOC Records.',
            ] },
            { t: 'h', n: 'schedules', text: 'Scheduled series' },
            { t: 'p', text: 'AT rules on ctl.science start at stamped times (TIME-SYNC §3). Save a rule with AT hh:mm that runs bracketed_series; the installed revision is the record. Rehearse on deep_field first to verify calibration and to budget cryocooler and mount time.' },
          ]),
          C2('during-work', 'During work', [
            { t: 'p', text: 'bracketed_series runs its exposures in order and waits for each plate record. Work shows the active step. Leaving the terminal is safe. Plates 3 and 4 are taken only when plates asks for them.' },
          ]),
          C2('completion', 'Completion', [
            { t: 'list', items: [
              'Every plate of the series is stored in the archive.',
              'The series is bracketed when a good calibration plate precedes the first and another follows the last complete Thalia plate.',
              'A plate is usable for position when its quality is at least 0.55, its integration is complete and its 1 sigma uncertainty is below 1.5 px.',
            ] },
            { t: 'h', n: 'products', text: 'Plate products' },
            { t: 'p', text: 'Plate records contain the reduced image, source offset and uncertainty, exposure, pointing error and quality. deep_field frames calibrate photometry.' },
            { t: 'h', n: 'quality', text: 'Quality threshold' },
            { t: 'p', text: 'Detection needs quality of at least 0.55, a complete exposure and a position uncertainty below 1.5 px. Lower quality is inconclusive. Quality is lowered by a warm detector (the telescope needs it below −40 degC) and by sunlit geometry; the survey imager has a lower base quality. Pointing error and short exposures raise the position uncertainty.' },
            { t: 'h', n: 'position', text: 'Position uncertainty' },
            { t: 'p', text: '1 sigma offset = 0.3 px × √(40 s / exposure) × (1 + error / 0.05 deg) / quality; the survey imager is 4 times coarser. N consistent plates reduce the uncertainty by √N; offsets within 2 sigma of each other are consistent. Timestamp uncertainty is in TIME-SYNC §3.' },
          ]),
          C2('troubleshooting', 'Troubleshooting', [
            { t: 'table', columns: ['Symptom', 'Check', 'Remedy'], rows: [
              ['Plate record reads INCONCLUSIVE, quality below 0.55', 'detector_temperature, partial integration, sunlit geometry.', 'Cool the detector (THERM-SERVICE) and repeat the series.'],
              ['No position given although quality is high', 'pointing_error and exposure: the uncertainty may be 1.5 px or more.', 'Settle the platform; use longer exposures or BRACKET · LONG.'],
              ['Plates disagree by more than 2 sigma', 'Calibration plates before and after; instrument artefacts (OBS-OPS).', 'Treat the offset as unconfirmed; repeat the series.'],
              ['Series waits between plates or ends at a step', 'target_visible and pointing_error for that step; settle_limit.', 'See OBS-OPS Troubleshooting; the step ends when settle_limit passes.'],
              ['Plate times conflict with a received index', 'The clock uncertainties of the plate and of the reception.', 'Compare only beyond the combined uncertainty (TIME-SYNC §3).'],
            ] },
          ]),
          C2('reference', 'Technical reference', [
          ], { reference: ['SCI_DET'], errors: ['E-SCI-0302', 'E-SCI-0303', 'E-SCI-0304', 'E-SCI-0305'] }),
        ],
      },
      {
        id: 'WATCH-PLAN', rev: 3, title: 'Shelter watch: consoles, host procedures and failure behaviour', kind: 'service', terminal: 'doc.lifesupport',
        covers: { interfaces: ['RAD_REF@1'] },
        sections: [
          S2(1, 'Existing shelter controls', 'Prepare and Save routines (procedures and automatic programs) at the specialist programming terminals. To change what a control starts or with which operands, edit its binding on the Ops tablet at the control (OPS-TABLET §6). At Haven A, the existing SHELTER and RELEASE controls invoke shelter_refuge or release_refuge for rad.refuge.home_core; installed refuge rules perform automatic service actions.'),
          S2(2, 'Host procedures', 'Work runs on subsystem hosts: science, comms, lighting, water and life support; coordinate by AT schedule, reachable condition or received DONE event (OPS-LANG §13).'),
          S2(3, 'Failure behaviour', 'A failed or timed-out procedure stops issuing instructions, not machinery; encode required recovery as its own step or rule. Leaving optional science idle and the economical configuration in place is a valid failure plan.'),
          S2(4, 'Returning to normal', 'release_refuge checks ring dose and solar monitors before unsealing; post-watch lighting or water can wait on the same safe condition. Example:'),
          S2(5, 'Example', 'RULE post_watch_lights\n\nSETTINGS\n  refuge : RAD_REF = rad.refuge.home_core\n\nTRIGGER\n  WHEN refuge.sealed = FALSE\n    FOR 5 min\n  EDGE\n  REPEAT IGNORE\n\nSTEPS\n  010  RUN set_light_schedule\n         lights = lighting.garden\n         schedule = always\n         level = 80 %\nEND\n\nEDGE: the rule fires when the refuge unseals, not while it stays open, so it does not relight the garden every evaluation. Saving it while the refuge is already open starts nothing (OPS-LANG §8).', true),
        ],
      },
    ];
  }

  // ------------------------------------------------------------ installed routines (competent starting points, one new language idea per beat)
  function buildRoutines() {
    const R = (id, host, subsystem, rev, by, lines, extra) => Object.assign({ id, name: id, kind: 'procedure', host, subsystem, rev, by, text: P(lines) }, extra || {});
    // Note: §12: each manually started procedure has a physical control; its BINDING is installed source hosted with the procedure and edited on the Ops tablet at the control.
    const B = (id, host, subsystem, by, control, event, proc, repeat, operands, extra) => Object.assign({
      id, name: id.replace(/^bind\./, ''), kind: 'binding', host, subsystem, rev: 1, by,
      text: P(['BINDING ' + id.replace(/^bind\./, ''), '  ON      ' + control + ' ' + event, '  RUN     ' + proc, ...(operands || []).map((o) => '            ' + o), '  REPEAT  ' + repeat, 'END']),
    }, extra || {});
    const obs = (step, target, dur, res, ind = '') => ['  ' + step + '  ' + ind + 'scope.observe', '         ' + ind + 'target = ' + target, '         ' + ind + 'duration = ' + dur, '         ' + ind + 'destination = archive', '         ' + ind + 'RESULT ' + res, '', '  ' + String(+step + 10).padStart(3, '0') + '  ' + ind + 'WAIT  ' + res + '.done', '         ' + ind + 'TIMEOUT settle_limit', ''];
    // Note: Q18: one bracketed series for any target; plates 1–4 (plates beyond the second are taken only when `plates` asks for them).
    const series = (name, max) => {
      const L = ['PROCEDURE ' + name, '', 'SETTINGS', '  scope        : SCI_OBS  = science.telescope', '  archive      : RX_STORE = records.observatory_plates', '  target       : ENUM     = thalia', '  calibrator   : ENUM     = deep_field', '  plates       : INT      = 2', '  exposure     : DURATION = 40 s', '  calibration  : DURATION = 20 s', '  settle_limit : DURATION = 20 min', '', 'STEPS'];
      let s = 10;
      const n3 = () => String(s).padStart(3, '0');
      L.push(...obs(n3(), 'calibrator', 'calibration', 'cal_before')); s += 20;
      for (let i = 1; i <= max; i++) {
        if (i === 1) { L.push(...obs(n3(), 'target', 'exposure', 'plate_' + i)); s += 20; continue; }
        L.push('  ' + n3() + '  IF plates >= ' + i); s += 10;
        L.push(...obs(n3(), 'target', 'exposure', 'plate_' + i, '  ')); s += 20;
        while (L[L.length - 1] === '') L.pop();
        L.push('       ENDIF', '');
      }
      L.push(...obs(n3(), 'calibrator', 'calibration', 'cal_after'));
      while (L[L.length - 1] === '') L.pop();
      L.push('END');
      return L;
    };
    return [
      R('bracketed_series', 'ctl.science', 'science', 2, 'installation record (P. Ionescu, D209)', series('bracketed_series', 4)),
      // Note: Q15/Q18: each bracket EXPOSE button passes its target and plate count; rebinding EXPOSE stays possible (META-06).
      B('bind.telescope_bracket_compact_button', 'ctl.science', 'science', 'installation record (P. Ionescu, D209)', 'science.telescope.bracket_compact_button', 'PRESSED', 'bracketed_series', 'BUSY', ['target = thalia', 'plates = 2'], { rev: 2, _needs: 'science.telescope.bracket_compact_button' }),
      B('bind.telescope_bracket_long_button', 'ctl.science', 'science', 'installation record (P. Ionescu, D209)', 'science.telescope.bracket_long_button', 'PRESSED', 'bracketed_series', 'BUSY', ['target = thalia', 'plates = 4'], { rev: 2, _needs: 'science.telescope.bracket_long_button' }),
      R('release_refuge', 'ctl.lifesupport', 'radiation', 2, 'installation record (E. Brandt, D190)', [
        'PROCEDURE release_refuge',
        '',
        'SETTINGS',
        '  refuge    : RAD_REF   = rad.refuge.home_core',
        '  ring      : RAD_MON   = ' + ringMon(0),
        '  solar     : ENV_MON   = env.solar_monitor',
        '  ring_safe : DOSE_RATE = 100 uSv/h',
        '',
        'STEPS',
        '  010  READ ring.dose_rate INTO ring_rate',
        '  020  READ solar.proton_flux INTO protons',
        '  030  IF ring_rate < ring_safe',
        '  040    SET refuge.mode VALUE normal',
        '  050    LOG "refuge returned to normal services", ring_rate, protons',
        '       ELSE',
        '  060    LOG "refuge kept in shelter: ring dose rate above the limit", ring_rate, protons',
        '       ENDIF',
        'END',
      ], { routine: true }),
      R('hold_full_set', 'ctl.comms', 'comms', 3, 'installation record (J. Moreau, D209)', [
        'PROCEDURE hold_full_set',
        '',
        'SETTINGS',
        '  contact_source : COM_PLAN = comms.relay_a',
        '  receiver       : COM_RX   = comms.receiver_b',
        '  archive        : RX_STORE = records.incoming',
        '  gap            : DURATION = 10 min',
        '',
        'STEPS',
        '  010  contact_source.next_window',
        '         RESULT opportunity',
        '',
        '  020  receiver.receive',
        '         contact = opportunity',
        '         destination = archive',
        '         RESULT first',
        '',
        '  030  WAIT  first.done',
        '',
        '  040  WAIT gap',
        '',
        '  050  contact_source.next_window',
        '         RESULT again',
        '',
        '  060  receiver.receive',
        '         contact = again',
        '         destination = archive',
        '         RESULT second',
        '',
        '  070  WAIT  second.done',
        '',
        '  080  receiver.receive',
        '         contact = again',
        '         destination = archive',
        '         RESULT third',
        '',
        '  090  WAIT  third.done',
        'END',
      ]),
      // Note: Q18: one schedule procedure for any lighting circuit; the garden evening switch passes its two positions.
      R('set_light_schedule', 'ctl.lighting', 'lighting', 2, 'installation record (F. Ribeiro, D205)', [
        'PROCEDURE set_light_schedule',
        '',
        'SETTINGS',
        '  lights   : LGT_CTL  = lighting.garden',
        '  schedule : ENUM     = always',
        '  level    : FRACTION = 80 %',
        '',
        'STEPS',
        '  010  SET lights.schedule VALUE schedule',
        '  020  SET lights.level VALUE level',
        '  030  READ lights.illuminance INTO lux',
        '  040  LOG "lighting schedule set", schedule, level, lux',
        'END',
      ]),
      R('garden_evening_water', 'ctl.water', 'water', 1, 'installation record (G. Rossi, D205)', [
        'PROCEDURE garden_evening_water',
        '',
        'SETTINGS',
        '  plant : WTR_CTL = water.controller',
        '',
        'STEPS',
        '  010  SET plant.fountain_schedule VALUE evening',
        '  020  SET plant.misting_schedule VALUE dawn',
        '  030  LOG "fountains for the evening, misting at dawn"',
        'END',
      ]),
      // Note: Q18: one service procedure for any pump group; the fountain service switch passes running = TRUE (ON) or FALSE (OFF).
      R('pump_group_service', 'ctl.water', 'water', 2, 'installation record (G. Rossi, D190)', [
        'PROCEDURE pump_group_service',
        '',
        'SETTINGS',
        '  pumps   : GROUP<PUMP_CTL> = water.fountains',
        '  running : BOOL            = TRUE',
        '',
        'STEPS',
        '  010  EACH pump IN pumps',
        '  020    IF running',
        '  030      pump.start',
        '             RESULT started',
        '         ELSE',
        '  040      pump.stop',
        '             RESULT stopped',
        '         ENDIF',
        '       ENDEACH',
        '  050  LOG "pump group service switch applied (basins stay full)", running',
        'END',
      ]),
      B('bind.haven_a_shelter_button', 'ctl.lifesupport', 'radiation', 'installation record (E. Brandt, D190)', 'rad.refuge.home_core.shelter_button', 'PRESSED', 'shelter_refuge', 'BUSY', ['refuge = rad.refuge.home_core'], { rev: 2, routine: true }),
      B('bind.haven_a_release_button', 'ctl.lifesupport', 'radiation', 'installation record (E. Brandt, D190)', 'rad.refuge.home_core.release_button', 'PRESSED', 'release_refuge', 'BUSY', ['refuge = rad.refuge.home_core', 'ring = ' + ringMon(0)], { rev: 2, routine: true }),
      B('bind.receiver_b_hold_set_button', 'ctl.comms', 'comms', 'installation record (J. Moreau, D209)', 'comms.receiver_b.hold_set_button', 'PRESSED', 'hold_full_set', 'BUSY'),
      B('bind.garden_evening_switch_on', 'ctl.lighting', 'lighting', 'installation record (F. Ribeiro, D205)', 'lighting.garden.evening_switch', 'ON', 'set_light_schedule', 'QUEUE', ['lights = lighting.garden', 'schedule = always', 'level = 80 %'], { rev: 2 }),
      B('bind.garden_evening_switch_off', 'ctl.lighting', 'lighting', 'installation record (F. Ribeiro, D205)', 'lighting.garden.evening_switch', 'OFF', 'set_light_schedule', 'QUEUE', ['lights = lighting.garden', 'schedule = night_only', 'level = 60 %'], { rev: 2 }),
      B('bind.fountains_evening_button', 'ctl.water', 'water', 'installation record (G. Rossi, D205)', 'water.controller.evening_button', 'PRESSED', 'garden_evening_water', 'BUSY'),
      B('bind.fountains_hold_switch', 'ctl.water', 'water', 'installation record (G. Rossi, D190)', 'water.fountains.service_switch', 'OFF', 'pump_group_service', 'QUEUE', ['pumps = water.fountains', 'running = FALSE'], { rev: 2 }),
      B('bind.fountains_run_switch', 'ctl.water', 'water', 'installation record (G. Rossi, D190)', 'water.fountains.service_switch', 'ON', 'pump_group_service', 'QUEUE', ['pumps = water.fountains', 'running = TRUE'], { rev: 2 }),
    ];
  }
  let ROUTINES = [];
  const installed = new Set();
  let retries = 0;
  function installRoutines() {
    if (!O.prog || typeof O.prog.install !== 'function') return;
    for (const r of ROUTINES) {
      if (installed.has(r.id)) continue;
      if (O.prog.get(r.id)) { installed.add(r.id); if (typeof O.prog.upgradeFactory === 'function') { const { _needs, ...def } = r; O.prog.upgradeFactory(Object.assign({ by: 'installation record' }, def)); } continue; }
      if (r.host && !O.entity.has(r.host)) continue;
      if (r._needs && !(O.controls && O.controls.get && O.controls.get(r._needs))) continue;
      const { _needs, ...def } = r;
      try { const res = O.prog.install(Object.assign({ terminals: [] }, def)); if (res && res.ok !== false) installed.add(r.id); } catch (e) { H.warn('ops-campaign: install ' + r.id + ' threw ' + e.message); }
    }
  }

  // ------------------------------------------------------------ bundles (7F relay forward queue, revised delivery)
  // Note: bundle keys: E1 (compact essential form of package 0, ≤ 8 MB), E2 (compact essential set ≤ 8 MB), P:<window> (fresh predictive index), F9 (frame 9 repeat), A (fresh account), B:<plate> (optional bulk plate), C:<n> (carrier and index only).
  let origPackageFor = null;
  // Note: full-resolution raw plates (2048 × 3072 px, 16 bit, lossless) stay at relay A as optional bulk blocks.
  const BULK_PLATES = [['TL-118', 'D204', 12.6], ['TL-119', 'D205', 12.6], ['TL-120', 'D209', 12.6]];
  const BULK_LINE = 'BULK      full-resolution plates TL-118 … TL-120 held at relay A as optional bulk blocks · sent only on request (COM_RX bulk)';
  const BUNDLE_MB = { E1: 6.2, E2: 7.8, P: 3.6, F9: 6.4, A: 2.8 };
  // Note: E1 keeps the authored frames 1, 2, 5 of block 7F-0412 as text and headers; the relay holds the plate data back as bulk.
  function bundleE1() {
    const p = origPackageFor(0);
    const lines = String(p.body || '').split('\n');
    lines.unshift(
      'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
      'SOURCE: external moored buoy gateway G-2 · endpoint 7F is not registered aboard Endurance',
      'COPY HELD: onboard incoming archive · records.incoming',
      ''
    );
    const i = lines.findIndex((l) => /^FORMAT\s/.test(l));
    if (i >= 0) lines.splice(i, 1, lines[i] + ' · text, headers and reduced previews (essential)', BULK_LINE);
    return { title: p.title, sizeMB: BUNDLE_MB.E1, body: lines.join('\n') };
  }
  function bundleB(key) {
    const b = BULK_PLATES.find((x) => 'B:' + x[0] === key) || BULK_PLATES[0];
    return {
      title: 'RX · relay A forward · plate ' + b[0] + ' full resolution (bulk)', sizeMB: b[2],
      body: P([
        'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
        'SOURCE: external moored buoy gateway G-2 · endpoint 7F is not registered aboard Endurance',
        'COPY HELD: onboard incoming archive · records.incoming',
        '',
        'ROUTING   buoy gateway G-2 → relay A forward · bulk block 7F-0412/' + b[0],
        'ORIGIN    endpoint 7F (not in ship registry)',
        'FORMAT    Endurance science archive plate, revision 6 · raw, 2048 × 3072 px, 16 bit, lossless',
        '',
        'PLATE ' + b[0] + ' · Thalia south limb · exposure 40 s · ' + b[1] + ' · request R-0931 (P. Ionescu)',
        '',
        ...plateImage({ target: 'thalia', q: 0.9, start: 204 + BULK_PLATES.indexOf(b), pos: POINT_PX }),
        '  candidate       point, unresolved, steady over 40 s, ' + POINT_PX + ' px above the terminator',
        '  instrument      science.telescope (observatory, despun platform)',
      ]),
    };
  }
  function frames(body) {
    const out = {};
    let cur = null;
    for (const line of String(body || '').split('\n')) {
      const m = /^FRAME\s+(\d+)\b/.exec(line);
      if (m) { cur = +m[1]; out[cur] = [line]; continue; }
      if (cur !== null && (/^\s/.test(line) || line === '')) { if (line !== '') out[cur].push(line); } else cur = null;
    }
    return out;
  }
  const ingressRow = (block, stamp, mb, secs) => '  ' + pad(block, 11) + pad(stamp, 25) + pad('acoustic modem', 16) + pad('none seen', 12) + mb + ' MB in ' + secs + ' s';
  function bundleE2() {
    const F = {};
    for (const n of [1, 2, 3]) { let b = ''; try { b = origPackageFor(n).body; } catch (e) { b = ''; } Object.assign(F, frames(b)); }
    const keep = (n, fallback) => (F[n] && F[n].length ? F[n] : fallback);
    const f3 = keep(3, ['FRAME 3   plate TL-120, reduced']).filter((l) => !/1\.42 GHz/.test(l));
    f3[0] = f3[0].replace(/reduced$/, 'reduced preview (optical)');
    f3.push('  radio    relay A housekeeping receiver, same interval: narrow emission at the', '           1.42 GHz band edge from the direction of Thalia, not thermal');
    const body = P([
      'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
      'SOURCE: external moored buoy gateway G-2 · endpoint 7F is not registered aboard Endurance',
      'COPY HELD: onboard incoming archive · records.incoming',
      '',
      'ROUTING   buoy gateway G-2 → relay A forward · blocks 7F-0413 … 7F-0415 (essential set)',
      'ORIGIN    endpoint 7F (not in ship registry)',
      'FRAMES    3, 4, 5 (tail), 6, 7, 8, 10, 11 of 11 · 9 failed CRC at relay ingress',
      'FORMAT    Endurance science archive frame, revision 6 · text, headers and reduced previews',
      BULK_LINE,
      '',
      ...f3,
      '',
      ...keep(4, ['FRAME 4   relay A housekeeping']),
      '',
      'FRAME 5   operator note, tail (relay A retained the truncated remainder)',
      '  "…If this arrives after we have gone, keep taking the plates. The index',
      '  comes before the plate. Take the plate at the pulse, with the calibration',
      '  stars before and after, the way we always do, and the missing frame',
      '  follows. Write down which comes first. — P."',
      '',
      ...keep(6, ['FRAME 6   crew message header only (body not in this set)']),
      '',
      ...keep(7, ['FRAME 7   docking port log extract']),
      '',
      ...keep(8, ['FRAME 8   dosimetry summary, Haven A badges']),
      '',
      'FRAME 9   CRC failed at relay ingress (G-2 → relay A) · block 7F-0414/9 stored as received',
      '  ship reception of this set: complete, no retries, no bit errors after decoding',
      '  the frame was already bad when relay A took it from the buoy',
      '',
      ...keep(10, ['FRAME 10  schedule (text)']),
      '',
      ...keep(11, ['FRAME 11  closing block']),
      '',
      'G-2 INGRESS LOG · buoy modem log, forwarded with relay A housekeeping · buoy clock ±0.5 s',
      '  ' + pad('block', 11) + pad('ingress (buoy clock)', 25) + pad('port', 16) + pad('carrier', 12) + 'size / duration',
      ingressRow('7F-0101', 'D201 04:00:00.0', '2.1', '0.3'),
      ingressRow('7F-0102', 'D205 16:00:00.0', '18.4', '0.6'),
      ingressRow('7F-0104', 'D208 11:20:00.0', '96.0', '1.4'),
      ingressRow('7F-0109', 'D209 15:20:00.0', '61.3', '0.9'),
      ingressRow('7F-0412', 'D210 02:40:00.0', '41.6', '0.8'),
      ingressRow('7F-0413', 'D210 02:40:00.8', '58.2', '0.9'),
      ingressRow('7F-0414', 'D210 02:40:01.7', '37.9', '0.6'),
      ingressRow('7F-0415', 'D210 02:40:02.3', '22.4', '0.4'),
      '  registry lookup: 1A = G-2, 21–29 = floats F-1…F-9, 31 = probe OP-3 · 7F: not assigned',
      '  modem channel (COMMS-ENDPOINTS §3): 9–14 kHz carrier, about 12 kbit/s',
    ]);
    return { title: 'RX · relay A forward · frames 3–11 of 11 · essential set', sizeMB: BUNDLE_MB.E2, body };
  }
  // Note: the predicted plate series are frozen when the index is assigned to a reception, from schedules recorded (installed by Save) aboard at that moment.
  // Note: FINAL-INT: the science-host rule programs (list order) are kept until LANG reports a program change or a restore.
  let schedC = null;
  H.events.on('ops-lang', (e) => { if (e && (e.what === 'program' || e.what === 'restored')) schedC = null; });
  function recordedSchedules(t, horizon = 8 * 3600) {
    const out = [];
    if (!O.prog || !O.prog.list) return out;
    const textOf = (name) => { const p = O.prog.find ? O.prog.find(name) : null; const g = p ? O.prog.get(p.id || p) : null; return g && g.active ? g : null; };
    if (schedC === null) schedC = O.prog.list().filter((v) => v.kind === 'rule' && v.host === 'ctl.science').map((v) => ({ id: v.id, name: v.name, kind: v.kind, host: v.host }));
    for (const v of schedC) {
      if (v.kind !== 'rule' || v.host !== 'ctl.science') continue;
      const g = O.prog.get(v.id);
      if (!g || !g.active) continue;
      const m = /^\s*AT\s+(\d{1,2}):(\d{2})\s*$/m.exec(g.active.text);
      if (!m) continue;
      const count = seriesCount(g.active.text, textOf, 0);
      if (!count.thalia) continue;
      const next = g.rule && Number.isFinite(g.rule.nextAt) ? g.rule.nextAt : null;
      if (next === null || next < t || next > t + horizon) continue;
      out.push({ program: v.id, name: v.name, rev: g.active.rev, appliedAt: Number.isFinite(g.active.installedAt) ? g.active.installedAt : g.active.appliedAt, by: g.active.by, at: m[1].padStart(2, '0') + ':' + m[2], start: next, thalia: count.thalia, cal: count.cal, procs: count.procs });
    }
    return out.sort((a, b) => a.start - b.start);
  }
  // Note: static count of the plates a schedule will take; RUN operands override the receiver's ENUM/INT settings and `IF name >= n` blocks are skipped when the value is smaller (bracketed_series plates).
  function seriesCount(text, textOf, depth, args) {
    const out = { thalia: 0, cal: 0, procs: [] };
    const settings = {};
    for (const l of String(text).split('\n')) { const m = /^\s*([a-z][a-z0-9_]*)\s*:\s*(?:ENUM|INT)\s*=\s*([a-z_0-9]+)/.exec(l); if (m) settings[m[1]] = m[2]; }
    Object.assign(settings, args || {});
    const blocks = String(text).split(/\n(?=\s*\d{3}\s)/);
    const conds = [];
    for (const b of blocks) {
      const cond = /^\s*\d{3}\s+IF\s+([a-z][a-z0-9_]*)\s*>=\s*(\d+)\s*$/m.exec(b);
      if (cond) { conds.push(!(Number(settings[cond[1]]) < Number(cond[2]))); continue; }
      const on = conds.every(Boolean);
      const endif = /^\s*ENDIF\s*$/m.test(b);
      const run = /^\s*\d{3}\s+RUN\s+([a-z][a-z0-9_]*)/m.exec(b);
      if (run && depth < 2) {
        const g = textOf(run[1]);
        if (g && on) {
          const ra = {};
          for (const l of b.split('\n').slice(1)) { const m = /^\s*([a-z][a-z0-9_]*)\s*=\s*([a-z_0-9]+)\s*$/.exec(l); if (m) ra[m[1]] = settings[m[2]] !== undefined ? settings[m[2]] : m[2]; }
          const c = seriesCount(g.active.text, textOf, depth + 1, ra); out.thalia += c.thalia; out.cal += c.cal; out.procs.push(run[1] + ' r' + g.active.rev, ...c.procs);
        }
      } else if (on && /\.observe\b/.test(b)) {
        const tm = /target\s*=\s*([a-z_0-9]+)/.exec(b);
        const tg = tm ? settings[tm[1]] || tm[1] : null;
        if (tg === 'thalia') out.thalia++; else if (tg === 'deep_field' || tg === 'star_field') out.cal++;
      }
      if (endif && conds.length) conds.pop();
    }
    return out;
  }
  function bundleP(key) {
    const pr = S.pred[key] || { rel: now(), sched: [] };
    const lines = [
      'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
      'SOURCE: external moored buoy gateway G-2 · endpoint 7F is not registered aboard Endurance',
      'COPY HELD: onboard incoming archive · records.incoming',
      '',
      'ROUTING   buoy gateway G-2 → relay A forward · block 7F-05' + String(Object.keys(S.pred).indexOf(key) + 1).padStart(2, '0'),
      'ORIGIN    endpoint 7F (not in ship registry)',
      'INGRESS   G-2 acoustic modem · ' + fmt(pr.rel) + '.0 (buoy clock ±0.5 s) · carrier: none seen',
      'FORMAT    Endurance science archive frame, revision 6 · index only',
      '',
      'FRAME 1   index header',
      '  set name        CALLIOPE-3 / THALIA LIMB SERIES',
      '  requested by    P. IONESCU · request R-0931 · D203 22:40',
      '  continues       TL-118 · TL-119 · TL-120 (listed earlier)',
      '',
      'FRAME 2   plate list (continuation)',
    ];
    if (!pr.sched.length) lines.push('  no plate listed after TL-120 for this interval');
    for (const s of pr.sched) {
      lines.push('  next series     Thalia south limb · ' + s.thalia + ' × 40 s · series start ' + fmt(s.start),
        '                  scheduled by ctl.science · ' + s.name + ' r' + s.rev + (s.procs.length ? ' → ' + s.procs.join(' → ') : ''),
        '                  calibration frames: ' + (s.cal >= 2 ? 'before and after' : s.cal === 1 ? 'one' : 'none'),
        '  position        ' + POINT_PX + ' px above the terminator, as TL-118 … TL-120');
    }
    return { title: 'RX · relay A forward · index block (R-0931 continuation)', sizeMB: 3.6, body: P(lines) };
  }
  function bundleF9() {
    const crew = CREW30();
    const names = crew.map((c) => c.name + (/child/.test(c.role) ? ' (' + c.role.replace('child, age ', '') + ')' : ''));
    const rows = [];
    for (let i = 0; i < names.length; i += 3) rows.push('  ' + names.slice(i, i + 3).map((n) => pad(n, 26)).join('').trimEnd());
    const rel = S.rel.F9 || now();
    return {
      title: 'RX · relay A forward · frame 9 of 11 (repeat)', sizeMB: 6.4,
      body: P([
        'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
        'SOURCE: external moored buoy gateway G-2 · endpoint 7F is not registered aboard Endurance',
        'COPY HELD: onboard incoming archive · records.incoming',
        '',
        'ROUTING   buoy gateway G-2 → relay A forward · block 7F-0414/9R',
        'ORIGIN    endpoint 7F (not in ship registry)',
        'INGRESS   G-2 acoustic modem · ' + fmt(rel) + '.0 (buoy clock ±0.5 s) · carrier: none seen',
        'FORMAT    Endurance science archive frame, revision 6 · text',
        '',
        'FRAME 9   briefing, D209 21:00–22:20 · read into the archive by J. Moreau',
        '  1. The 7F index lists our own plates before we take them. TL-120 came after',
        '     its listing. Julien sent nothing with that request number.',
        '  2. The shelf pulse, the tone some of us hear and the point on Thalia\'s limb',
        '     keep the same forty minutes. Nadia thinks they are one thing seen three',
        '     ways. Samir will not guess what it is, and neither will I.',
        '  3. What comes through it is ours: our format, our request numbers, our names.',
        '     It carries records. Julien thinks it can carry more than records.',
        '  4. Vote: 28 for, 2 abstaining (M. Lindqvist, O. Walsh), none against.',
        '     We go together. Children with their parents.',
        '  5. From Haven A, at the pulse, D210 03:00. Port B is the contingency only if',
        '     Haven A fails: W. Hale opens its inner hatch as the check, the outer hatch',
        '     stays closed under its seal.',
        '  6. Endurance stays running: lights on, watch schedule running, receiver B on',
        '     relay A. That is how we find the way back, and how anyone can reach us.',
        '',
        'DEPARTURE ACCOUNT · Haven A board order, 30 of 30',
        ...rows,
        '',
        '  "If you are reading this, somebody kept the watch. Thank you. — A. Okafor"',
        '',
        'SIGNATURE  field present · signature key not in ship keyring',
        'TRANSPORT  G-2 ingress (acoustic port, no carrier) → relay A → receiver B · no earlier route recorded',
      ]),
    };
  }
  function bundleA() {
    const e = S.exp[S.rel.Aexp] || null;
    const plates = e ? e.targets.map((p) => '  ' + pad(p.id, 8) + pad(fmt(p.start), 18) + pad(Math.round(p.dur) + ' s', 7) + 'q ' + p.q.toFixed(2) + '  offset ' + p.pos.toFixed(2) + ' px') : [];
    const rel = S.rel.A || now();
    return {
      title: 'RX · relay A forward · reply block (R-0931)', sizeMB: 2.8,
      body: P([
        'CONSULT AT: CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
        'SOURCE: external moored buoy gateway G-2 · endpoint 7F is not registered aboard Endurance',
        'COPY HELD: onboard incoming archive · records.incoming',
        '',
        'ROUTING   buoy gateway G-2 → relay A forward · block 7F-0601',
        'ORIGIN    endpoint 7F (not in ship registry)',
        'INGRESS   G-2 acoustic modem · ' + fmt(rel) + '.0 (buoy clock ±0.5 s) · carrier: none seen',
        'FORMAT    Endurance science archive frame, revision 6 · text',
        '',
        'FRAME 1   index header · reply to series ' + (e ? e.targets[0].id + ' … ' + e.targets[e.targets.length - 1].id : '—'),
        ...plates,
        '  your schedule   ' + (e && e.schedule ? 'ctl.science · ' + e.schedule.name + ' r' + e.schedule.rev + ', installed ' + fmt(e.schedule.appliedAt) : '—'),
        '',
        'FRAME 2   account (text)',
        '  "We have your plates. They reached us before you took them, as ours',
        '  did. We are together, all thirty, on the far side of it. I cannot tell',
        '  you where that is in words you could steer by. Keep the watch schedule',
        '  running and the receiver on relay A, and keep taking the plates at the',
        '  pulse. That is the address. — A. Okafor"',
        '',
        'FRAME 3   message (text) · from U. KIMURA · to whoever keeps the watch',
        '  "Is the garden ready for the children? Mira wants to know if the',
        '  fountains still run. Rune wants his plates back. Thank you for the lights."',
        '',
        'SIGNATURE  field present · key not in ship keyring (same field as frame 11)',
        'TRANSPORT  G-2 ingress (acoustic port, no carrier) → relay A → receiver B · no earlier route recorded',
        'NOTE       not authenticated; the content cannot be checked against any record aboard',
      ]),
    };
  }
  function bundle(key, n) {
    if (key === 'E1') return Object.assign(bundleE1(), { index: n });
    if (key.startsWith('B:')) return Object.assign(bundleB(key), { index: n });
    if (key === 'E2') return Object.assign(bundleE2(), { index: n });
    if (key === 'F9') return Object.assign(bundleF9(), { index: n });
    if (key === 'A') return Object.assign(bundleA(), { index: n });
    if (key.startsWith('P:')) return Object.assign(bundleP(key), { index: n });
    return Object.assign(origPackageFor(99), { index: n });
  }
  // Note: priority for callers without the queue: a fresh index first (small, time-critical), then the essential set, then released repeats; carrier otherwise.
  function nextBundle(n) {
    const taken = new Set(Object.values(S.pkg));
    const fresh = Object.keys(S.pred).filter((k) => !taken.has(k) && !S.pred[k].superseded).sort((a, b) => S.pred[b].rel - S.pred[a].rel)[0];
    for (const k of [fresh, 'E1', 'E2', S.rel.F9 !== undefined ? 'F9' : null, S.rel.A !== undefined ? 'A' : null]) if (k && !taken.has(k)) return k;
    return 'C:' + n;
  }
  function assign(i, key) {
    S.pkg[i] = key;
    if (key.startsWith('P:') && S.pred[key]) { S.pred[key].assignedAt = now(); S.pred[key].sched = recordedSchedules(now()); for (const k of Object.keys(S.pred)) if (k !== key) S.pred[k].superseded = true; }
  }
  const sizeOf = (key) => (key.startsWith('B:') ? (BULK_PLATES.find((x) => 'B:' + x[0] === key) || BULK_PLATES[0])[2] : BUNDLE_MB[key.startsWith('P:') ? 'P' : key] || 0.4);
  // Note: relay A forward queue as ranked offers (essential before any bulk); a partly received bundle stays queued and resumes.
  function relayQueue(opts) {
    const out = [];
    const add = (key, rank, bulk) => { if (!rxRecord(key)) out.push({ key, rank, bulk: !!bulk, sizeMB: sizeOf(key) }); };
    const fresh = Object.keys(S.pred).filter((k) => !S.pred[k].superseded && !rxRecord(k)).sort((a, b) => S.pred[b].rel - S.pred[a].rel)[0];
    if (fresh) add(fresh, 0);
    add('E1', 1); add('E2', 2);
    if (S.rel.F9 !== undefined) add('F9', 3);
    if (S.rel.A !== undefined) add('A', 4);
    if (opts && opts.bulk) BULK_PLATES.forEach((b, k) => add('B:' + b[0], 10 + k, true));
    if (!out.length) out.push({ key: 'carrier', rank: 99, bulk: false, sizeMB: sizeOf('C') });
    return out;
  }
  // Note: binds a queued bundle to a package number once; a resumed bundle keeps its number.
  function relayTake(key) {
    const ns = Object.keys(S.pkg).map(Number);
    const had = key === 'carrier' ? undefined : ns.find((n) => S.pkg[n] === key);
    if (had !== undefined) return had;
    const i = ns.length ? Math.max(...ns) + 1 : 0;
    assign(i, key === 'carrier' ? 'C:' + i : key);
    return i;
  }
  function hookPackages() {
    const C = O.content;
    if (!C || typeof C.packageFor !== 'function' || C.packageFor.__plot) return;
    origPackageFor = C.packageFor;
    const wrapped = (n) => {
      const i = Math.max(0, Math.floor(n || 0));
      if (!S.pkg[i]) assign(i, nextBundle(i));
      return bundle(S.pkg[i], i);
    };
    wrapped.__plot = true;
    C.packageFor = wrapped;
    C.relayQueue = relayQueue;
    C.relayTake = relayTake;
  }
  // Note: a bundle counts as held aboard when a complete reception record of it exists and one copy survives.
  function rxRecord(key) {
    const ns = Object.keys(S.pkg).filter((n) => S.pkg[n] === key).map(Number);
    if (!ns.length) return null;
    let best = null;
    for (const r of O.records.list((x) => x.type === 'RX_PACKAGE' && x.data && x.data.complete && ns.includes(x.data.package))) if (!best || r.provenance.t < best.provenance.t) best = r;
    return best;
  }
  const have = (key) => { const r = rxRecord(key); return !!r && O.records.available(r.id); };
  const receivedAt = (key) => { const r = rxRecord(key); return r ? r.provenance.t : null; };

  // ------------------------------------------------------------ plates (observation products, measurement, image)
  // Note: the reduced plate frame is written as labelled rows, not a character picture, so DOC lays it out proportionally (G6).
  function plateImage(p) {
    const W = 33, Hh = 9;
    let marks = 0, stars = 0;
    if (p.target === 'thalia') {
      let s = (Math.floor(p.start) * 2654435761) >>> 0;
      const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
      const taken = new Set();
      for (let x = 0; x < W; x++) { const y = Math.round(7.6 - 0.006 * (x - 16) * (x - 16)); if (y >= 0 && y < Hh) taken.add(x + ',' + y); }
      for (let x = 4; x < W - 4; x += 2) { const y = Math.round(7.6 - 0.006 * (x - 16) * (x - 16)) - 2; if (y >= 0) taken.add(x + ',' + y); }
      const noise = Math.round((1 - Math.min(1, p.q)) * 18);
      for (let i = 0; i < noise; i++) { const x = Math.floor(rnd() * W), y = Math.floor(rnd() * Hh); if (!taken.has(x + ',' + y)) { taken.add(x + ',' + y); marks++; } }
    } else stars = 6;
    const what = p.target === 'thalia' ? 'terminator arc across the frame · ' + marks + ' noise pixels' + (p.pos !== null ? ' · candidate point marked at the measured position' : ' · no candidate point') : stars + ' calibration stars';
    return ['FRAME        reduced image, ' + W + ' × ' + Hh + ' px · ' + what];
  }
  function measure(tg, ctx) {
    const q = Number.isFinite(ctx.quality) ? ctx.quality : 0;
    const dur = Number.isFinite(ctx.durationS) ? ctx.durationS : 0;
    const pe = Number.isFinite(ctx.pointingDeg) ? ctx.pointingDeg : 1;
    const survey = ctx.instrument === 'science.survey_imager';
    const sigma = (0.3 * Math.sqrt(40 / Math.max(5, dur)) * (1 + pe / 0.05) * (survey ? 4 : 1)) / Math.max(0.3, q);
    const good = q >= QMIN && !ctx.partial;
    const detect = tg === 'thalia' && good && sigma < 1.5;
    const pos = detect ? POINT_PX + scatter(ctx.start) * sigma : null;
    const p = { target: tg === 'thalia' ? 'thalia' : 'cal', start: ctx.start, end: ctx.t, dur, q: Math.round(q * 1000) / 1000, pe, instr: ctx.instrument, sigma: Math.round(sigma * 1000) / 1000, pos: pos === null ? null : Math.round(pos * 100) / 100, good, detect, op: null, run: null, root: null, record: null, partial: !!ctx.partial };
    p.id = tg === 'thalia' ? 'TL-' + ++S.tl : 'CS-' + String(++S.cs).padStart(3, '0');
    const pp = prevPulse(ctx.start);
    p.pulse = pp; p.afterPulse = Math.round(ctx.start - pp);
    return p;
  }
  function plateText(p, orig) {
    const head = p.target === 'thalia'
      ? ['PLATE ' + p.id + ' · Thalia south limb · ' + (p.instr === 'science.survey_imager' ? 'survey imager (spin-scan)' : 'telescope, visible and near-IR'), '']
      : ['CALIBRATION ' + p.id + ' · star field (deep_field) · telescope', ''];
    const img = plateImage(p);
    const meas = p.target === 'thalia'
      ? (p.detect
        ? ['CANDIDATE    point source ' + p.pos.toFixed(2) + ' ± ' + p.sigma.toFixed(2) + ' px above the terminator (1 sigma, OBS-PLATES §3)', '             unresolved, steady over the exposure · plate quality ' + p.q.toFixed(2) + ' (threshold ' + QMIN + ')']
        : ['INCONCLUSIVE  plate quality ' + p.q.toFixed(2) + (p.partial ? ' · partial integration' : '') + ' · below the detection threshold ' + QMIN + ' or position uncertainty too large (OBS-PLATES §2)', '             no position given'])
      : ['CALIBRATION  photometric solution ' + (p.good ? 'within 0.02 mag · PASS' : 'not reached · FAIL') + ' · quality ' + p.q.toFixed(2)];
    // Note: one labelled block (label, then text after two spaces) so DOC shows the plate as a table; the clock rows keep TIME-SYNC §2.
    const tail = ['START        ' + fmt(p.start), 'END          ' + fmt(p.end) + ' (observatory shutter clock, TIME-SYNC §2)', 'SHELF PULSE  epoch ' + fmt(p.pulse).slice(-8) + ' + ' + Math.floor(p.afterPulse / 60) + ' min ' + (p.afterPulse % 60) + ' s'];
    const origBody = orig && orig.body ? String(orig.body).split('\n').filter((l) => !/South limb:/.test(l)) : [];
    return { title: (p.target === 'thalia' ? 'Plate ' + p.id + ' · Thalia south limb' : 'Calibration ' + p.id + ' · star field') + ' · ' + fmt(p.end), body: P([...head, ...img, ...meas, ...tail, '', ...origBody]) };
  }
  function hookObservation() {
    const C = O.content;
    if (!C || typeof C.observation !== 'function' || C.observation.__plot) return;
    const orig = C.observation;
    const wrapped = (target, ctx = {}) => {
      const res = orig(target, ctx);
      const tg = String(target || '').toLowerCase();
      if (!Number.isFinite(ctx.t) || !Number.isFinite(ctx.start) || !ctx.instrument) return res;
      if (tg !== 'thalia' && tg !== 'deep_field' && tg !== 'star_field') return res;
      const p = measure(tg, ctx);
      S.plates.push(p);
      if (S.plates.length > 240) S.plates.splice(0, S.plates.length - 240);
      return plateText(p, res);
    };
    wrapped.__plot = true;
    C.observation = wrapped;
  }
  function rootRun(id) {
    let r = id && O.runs ? O.runs.get(id) : null, guard = 0;
    while (r && r.parent && guard++ < 8) { const up = O.runs.get(r.parent); if (!up) break; r = up; }
    return r;
  }
  // Note: links a finished observe operation to the plate measured in the same tick (FLIGHT writes the text, then finishes the op).
  function linkObserve(o) {
    const p = S.plates.slice().reverse().find((x) => !x.op && Math.abs(x.end - o.updated) < 0.3 && x.instr === o.device);
    if (!p) return;
    p.op = o.id;
    p.record = o.result && o.result.record ? o.result.record : null;
    p.run = o.origin && o.origin.run ? o.origin.run : null;
    const rr = rootRun(p.run);
    p.root = rr ? rr.id : null;
    if (p.root) {
      const s = S.series[p.root] || (S.series[p.root] = { root: p.root, program: rr.program, rev: rr.rev, started: rr.started, terminal: rr.terminal || controlOrigin(rr) || null, plates: [], closed: false });
      s.plates.push(p.id);
    }
  }

  // ------------------------------------------------------------ source release rules
  function bracketed(series) {
    const ps = series.plates.map((id) => S.plates.find((x) => x.id === id)).filter(Boolean);
    const targets = ps.filter((p) => p.target === 'thalia' && !p.partial);
    if (!targets.length) return null;
    const first = targets[0], last = targets[targets.length - 1];
    const before = ps.find((p) => p.target === 'cal' && p.good && p.end <= first.start + 1);
    const after = ps.find((p) => p.target === 'cal' && p.good && p.start >= last.end - 1);
    return { ps, targets, first, last, before, after };
  }
  const atPulse = (p) => p.afterPulse >= 0 && p.afterPulse <= SOURCE_WINDOW_S;
  const consistent = (p) => p.detect && Math.abs(p.pos - POINT_PX) <= 2 * p.sigma;
  // Note: frame 9 repeat enters G-2 when a bracketed limb series with a detection at a pulse epoch is complete (Ionescu's frame 5 tail); independent of what the ship has received.
  function checkF9(series) {
    if (S.rel.F9 !== undefined) return;
    const b = bracketed(series);
    if (!b || !b.before || !b.after) return;
    if (!b.targets.some((p) => atPulse(p) && consistent(p))) return;
    S.rel.F9 = now();
    S.rel.F9series = series.root;
  }
  // Note: the experiment verdict for one series (OBS-PLATES, TIME-SYNC): quality, position, bracket, source condition, and an index received before a matching recorded schedule began.
  function evaluate(series) {
    const b = bracketed(series);
    const out = { root: series.root, program: series.program, rev: series.rev, started: series.started, t: now(), conclusive: false, grade: 'none', checks: {}, targets: [], schedule: null, pKey: null };
    if (!b) { S.exp.push(out); return out; }
    out.targets = b.targets.map((p) => ({ id: p.id, start: p.start, dur: p.dur, q: p.q, pos: p.pos === null ? NaN : p.pos, sigma: p.sigma }));
    const C = out.checks;
    C.bracket = !!(b.before && b.after);
    C.quality = b.targets.every((p) => p.q >= QMIN) && C.bracket;
    C.position = b.targets.every(consistent);
    C.source = atPulse(b.first);
    C.count = b.targets.length >= 2;
    const n = b.targets.filter((p) => p.detect).length;
    out.sigmaCombined = n ? Math.round((b.targets.filter((p) => p.detect).reduce((a, p) => a + p.sigma, 0) / n / Math.sqrt(n)) * 1000) / 1000 : null;
    C.prediction = false;
    for (const [k, pr] of Object.entries(S.pred)) {
      const rx = receivedAt(k);
      if (rx === null || !pr.sched || rx >= series.started - CLOCK_U_S) continue;
      const hit = pr.sched.find((s) => (s.program === series.program || s.procs.some((x) => x.startsWith(series.program + ' '))) && Math.abs(s.start - series.started) <= CLOCK_U_S && s.thalia === b.targets.length && s.appliedAt < rx);
      if (hit) { C.prediction = true; out.schedule = hit; out.pKey = k; out.leadS = Math.round(series.started - rx); break; }
    }
    out.conclusive = Object.values(C).every(Boolean);
    out.grade = !out.conclusive ? 'inconclusive' : b.targets.length >= 4 ? 'long' : 'compact';
    S.exp.push(out);
    if (out.conclusive && S.rel.A === undefined) { S.rel.A = now(); S.rel.Aexp = S.exp.length - 1; }
    return out;
  }
  // Note: a fresh index enters G-2 at the pulse epoch before each feasible contact that opens after the protected first 6 h, until a reply is released.
  function releaseIndex() {
    if (S.rel.A !== undefined || !O.flight || !O.flight.windows) return;
    let ws = [];
    try { ws = O.flight.windows(3) || []; } catch (e) { ws = []; }
    for (const w of ws) {
      if (!w || !w.feasible || !(w.open >= PROTECTED_S)) continue;
      const key = 'P:' + w.id;
      if (S.pred[key]) continue;
      const rel = prevPulse(w.open - 1);
      if (now() < rel) continue;
      S.pred[key] = { rel, window: w.id, open: w.open, close: w.close, sched: [], assignedAt: null, superseded: false };
    }
  }

  // ------------------------------------------------------------ player actions and world state
  const TERMINAL_OP = { done: 1, failed: 1, rejected: 1 };
  // Note: §12: a run is the player's when its chain began at a physical control (run origin source is a registered control) or at a terminal (tests, older saves).
  function controlOrigin(r) {
    const g = r && r.origin;
    const src = g && (g.control || g.source);
    return src && O.controls && O.controls.get && O.controls.get(src) ? src : null;
  }
  const manualRun = (r) => !!(r && (r.terminal || controlOrigin(r)));
  function playerOp(o) {
    const g = o.origin || {};
    if (g.terminal && !g.host) return true;
    if (g.control && O.controls && O.controls.get && O.controls.get(g.control)) return true;
    const r = rootRun(g.run);
    if (manualRun(r)) return true;
    if (r && O.prog) {
      // Note: revInfo is the cheap revision lookup (prog.get builds the full view).
      const rv = O.prog.revInfo ? O.prog.revInfo(r.program, r.rev) : ((O.prog.get(r.program) || { revisions: [] }).revisions.find((x) => x.rev === r.rev) || null);
      if (rv && rv.by && O.term.get(rv.by)) return true;
    }
    return false;
  }
  const queue = [];
  function onOp(o) {
    if (!o || !TERMINAL_OP[o.status] || seen.has(o.id)) return;
    seen.add(o.id);
    if (o.member === 'observe' && /^science\./.test(o.device || '')) linkObserve(o);
    queue.push(o.id);
  }
  function processOps() {
    while (queue.length) {
      const o = O.op.get(queue.shift());
      if (!o) continue;
      // Note: RC16-g4b-5: a beat counts a physical result (destination copy, stocked output, installed module), never the status of a finished run alone.
      const ok = o.status === 'done' && (!O.services || typeof O.services.entryProven !== 'function' || O.services.entryProven(o));
      if (ok && o.member === 'call' && o.kind === 'ARRIVAL') mark('b1', 'lift arrival ' + o.device);
      if (ok && o.member === 'replace_module') mark('b3', o.device + ' → ' + JSON.stringify(o.args.target || ''));
      if (ok && playerOp(o) && (/^lighting\.(garden|core)$/.test(o.device) || (o.device === 'water.controller' && /^(misting|fountain)_schedule$/.test(o.member)) || /^water\.fountain_/.test(o.device))) mark('b5', o.device + ' ' + o.member);
      if (ok && o.member === 'fabricate') { S.flags.fabDone = now(); mark('b8', 'fabrication ' + (o.args.job || '')); }
      if (ok && o.member === 'copy_record') { S.flags.copied = (S.flags.copied || 0) + 1; mark('b8', 'record copy to ' + o.args.destination); }
      if (ok && o.member === 'mission' && /spindle/.test(String(o.args.route || ''))) S.flags.spindleSurvey = now();
    }
  }
  function onConsole(e) {
    if (!e || !e.open || !e.id) return;
    if (!S.visits[e.id]) S.visits[e.id] = now();
    if ((e.id === 'doc.thermal' || e.id === 'term.thermal.prog') && S.flags.restoreFailed !== undefined) mark('b2', 'visited ' + e.id + ' after ' + S.flags.restoreFailed);
  }
  function worldBeats() {
    const t = now();
    if (O.runs && O.runs.list) {
      if (!S.beats.b1) {
        const routineProg = (x) => { const p = O.prog && O.prog.get(x.program); return !!(p && p.routine); };
        const r = O.runs.list({ status: 'done', limit: 30 }).find((x) => (x.terminal && O.term.get(x.terminal) && ['ops', 'altops'].includes(O.term.get(x.terminal).role)) || (controlOrigin(x) && routineProg(x)));
        if (r) mark('b1', 'routine ' + r.id + ' from ' + (controlOrigin(r) || r.terminal));
      }
      // Note: Q18: loop B's restore is restore_loop_config with controller B (the default); a save from before Q18 still runs its installed restore_loop_b.
      if (S.flags.restoreFailed === undefined) {
        const loopB = (x) => !/thermal\.controller_[acd]\b/.test(JSON.stringify(x.args || {}));
        const r = O.runs.list({ program: 'restore_loop_config', status: 'failed', limit: 10 }).find(loopB) || O.runs.list({ program: 'restore_loop_b', status: 'failed', limit: 1 })[0];
        if (r) S.flags.restoreFailed = r.id;
      }
    }
    if (!S.beats.b4 && have('E1')) mark('b4', 'frames 1, 2, 5 held');
    if (!S.beats.b9 && have('E2')) mark('b9', 'essential set held');
    if (!S.beats.b12 && have('F9')) mark('b12', 'frame 9 held');
    if (!S.beats.b6) { const p = S.plates.find((x) => x.target === 'thalia' && x.detect); if (p) mark('b6', p.id + ' q ' + p.q); }
    if (!S.beats.b10) {
      const sc = recordedSchedules(t).find((s) => s.by && O.term.get(s.by));
      const reh = S.beats.b9 && S.plates.find((x) => x.target === 'cal' && x.good && x.root && S.series[x.root] && S.series[x.root].terminal && x.end > S.beats.b9.t);
      if (sc) mark('b10', 'recorded schedule ' + sc.name + ' r' + sc.rev + ' AT ' + sc.at); else if (reh) mark('b10', 'rehearsal ' + reh.id);
    }
    if (!S.beats.b8 && O.net && O.net.get) {
      const link = ['thermal.controller_b~net', 'sector', secN(3)].join('.');
      const e1 = O.net.get(link), e2 = O.net.get(link + '~b2');
      if (e1 && e2 && S.beats.b3 && O.net.usable(e1) && O.net.usable(e2)) mark('b8', 'both control links usable');
    }
  }
  // Note: beat 11 bookkeeping reads only the environment model, the refuge and the player's compartment.
  function refugeRead(f) { const d = O.equip.get('rad.refuge.home_core'); if (!d || !d.impl || !d.impl.read) return null; try { const s = d.impl.read(f, { local: 'campaign' }); return s ? (s.v !== undefined ? s.v : s) : null; } catch (e) { return null; } }
  // Note: the same ring area monitor the release routine reads (it under-reads cosmic rays like the real detector).
  function ringRate() {
    const d = O.equip.get(ringMon(0));
    if (!d || !d.impl || !d.impl.read) return null;
    try { const s = d.impl.read('dose_rate', { local: 'campaign' }); let v = s && s.v !== undefined ? s.v : s; if (v && typeof v === 'object') v = O.isQty(v) ? v.v : v.__v; return Number.isFinite(v) ? v : null; } catch (e) { return null; }
  }
  function speTick() {
    if (!O.env || !O.env.solar) return;
    const sol = O.env.solar();
    const ours = !!(sol.event && sol.event.id === SPE_ID);
    if (ours && !S.spe) { S.spe = { flare: now(), onset: null, end: null, dose0: O.player ? O.player.dose : 0, doseEnd: null, shelteredS: 0, exposedS: 0, sealedAt: null, releasedAt: null, peakPfu: 0 }; mark('b11', 'flare registered ' + fmt(now())); }
    if (!S.spe) return;
    if (S.spe.end === null && !ours) { S.spe.end = now(); S.spe.doseEnd = O.player ? O.player.dose : null; }
    const pf = ours ? sol.pfu : 0;
    if (ours) {
      S.spe.peakPfu = Math.max(S.spe.peakPfu, pf);
      if (pf >= 10) {
        if (S.spe.onset === null) S.spe.onset = now();
        const sealed = refugeRead('sealed') === true;
        if (sealed && S.spe.sealedAt === null) S.spe.sealedAt = now();
        let cid = null;
        try { cid = O.player && O.player.exposure ? O.player.exposure().compartment : null; } catch (e) { cid = null; }
        if (cid === 'atm.home_core' && sealed) S.spe.shelteredS += 1; else S.spe.exposedS += 1;
      }
    }
    const normal = refugeRead('mode') === 'normal';
    if (S.spe.sealedAt !== null && S.spe.releasedAt === null && normal) S.spe.releasedAt = now();
    // Note: the watch ends when the refuge is back in normal service with the ring below the release limit, or when the proton event is over (below 10 pfu).
    if (!S.arcEnd && S.spe.onset !== null) {
      const rr = ringRate();
      const released = S.spe.sealedAt !== null && S.spe.releasedAt !== null && rr !== null && rr < 100;
      const over = pf < 10 && now() > S.spe.onset + 1800;
      if (released || over) { S.arcEnd = now(); S.arcOutcome = outcome().label; S.spe.doseArc = O.player ? O.player.dose : null; }
    }
  }

  // ------------------------------------------------------------ outcomes
  // Note: labels are design bookkeeping (tests, notes), never shown to the player.
  function outcome() {
    if (O.run.status === 'ended') return { label: O.run.outcome === 'ship-loss' ? 'ship loss' : 'death', final: true, cause: O.run.cause, t: O.run.endedAt };
    const a = have('A'), f = have('F9');
    return { label: a ? 'A Return Address' : f ? 'Departure Understood' : 'Keeping Watch', final: !!S.arcEnd, arcEnd: S.arcEnd, held: { E1: have('E1'), E2: have('E2'), F9: f, A: a }, released: { F9: S.rel.F9 !== undefined, A: S.rel.A !== undefined } };
  }

  // ------------------------------------------------------------ tick
  function tick() {
    // Note: bindings for controls registered after lateInit install on the first ticks.
    if (retries < 40 && installed.size < ROUTINES.length) { retries++; installRoutines(); }
    if (O.clock.tick % 4) return;
    processOps();
    const t = now();
    if (O.clock.tick % 120 === 0 || !S.flags.firstIdx) { S.flags.firstIdx = true; releaseIndex(); }
    for (const s of Object.values(S.series)) {
      if (s.closed) continue;
      checkF9(s);
      const r = O.runs ? O.runs.get(s.root) : null;
      if (!r || ['done', 'failed', 'stopped'].includes(r.status)) { s.closed = true; s.closedAt = t; evaluate(s); }
    }
    if (O.clock.tick % 8 === 0) worldBeats();
    speTick();
  }

  // ------------------------------------------------------------ registration
  function registerContent() {
    for (const n of ['SCHEDULE', 'NOTICE', 'LOG', 'OBS_LOG']) if (O.types && !O.types.get(n)) O.types.define(n, { title: n, owner: 'plot' });
    buildRecords();
    for (const r of REC) {
      if (O.records.get(r.id)) continue;
      O.records.add(Object.assign({ evidence: false }, r, { copies: (r.copies || []).map((c) => Object.assign({ ok: true }, c)) }));
      const e = O.entity.get(r.id);
      if (e && !e.types.includes('RECORD')) e.types.push('RECORD');
    }
    for (const d of buildDocs()) if (!O.docs.get(d.id, d.rev)) O.docs.add(d);
  }
  function hookScenario() {
    const C = O.content;
    const sc = C && C.scenario && typeof C.scenario === 'object' ? C.scenario : null;
    if (!sc || !Array.isArray(sc.events)) return;
    if (!sc.events.some((e) => e.id === SPE_ID)) sc.events.push(Object.assign({}, SPE_EVENT));
    if (!Number.isFinite(sc.thaliaPhase0)) sc.thaliaPhase0 = THALIA_PHASE0;
  }
  O.persist.register('campaign', {
    save: () => JSON.parse(JSON.stringify(S)),
    load(d) { S = Object.assign(fresh(), d || {}); if (!Number.isFinite(S.seed)) S.seed = O.rng.state() >>> 0; },
  });
  H.events.on('ops-op', onOp);
  H.events.on('ops-console', onConsole);
  // Note: the installed set is boot state; after a restore every routine is checked against the restored program store again.
  H.events.on('ops-restored', () => { installed.clear(); retries = 0; installRoutines(); });

  O.campaign = {
    SPE: Object.assign({}, SPE_EVENT),
    THALIA_PHASE0,
    QMIN, CLOCK_U_S, PULSE_S, SOURCE_WINDOW_S,
    state: () => JSON.parse(JSON.stringify(S)),
    beats: () => Object.assign({}, S.beats),
    outcome,
    have,
    receivedAt,
    bundleOf: (n) => S.pkg[Math.floor(n)] || null,
    released: () => Object.assign({}, S.rel),
    predictions: () => JSON.parse(JSON.stringify(S.pred)),
    plates: () => S.plates.map((p) => Object.assign({}, p)),
    experiments: () => JSON.parse(JSON.stringify(S.exp)),
    recordedSchedules: (horizon) => recordedSchedules(now(), horizon),
    prevPulse, nextPulse,
    // Note: a binding whose control is not registered in this build is not one of its routines.
    routines: () => ROUTINES.filter((r) => !r._needs || (O.controls && O.controls.get && O.controls.get(r._needs))).map((r) => r.id),
    records: () => REC.map((r) => r.id),
  };

  H.addModule({
    name: 'ops-campaign',
    order: 99.6,
    headless: true,
    label: 'Reading the watch log',
    init() {
      S.seed = O.rng.state() >>> 0;
      registerContent();
      hookScenario();
      hookPackages();
      hookObservation();
      ROUTINES = buildRoutines();
      installRoutines();
      O.onTick('record', tick, 60, 'campaign');
      // Note: META-02: the campaign is narrative bookkeeping and the world outside the ship (relay forward queue, authored flare); it decides nothing aboard.
      if (O.native && O.native.declare) O.native.declare('record:campaign', 'runtime', 'Story bookkeeping: beats, the relay forward queue of the external sender, plate evaluation and the authored solar event; issues no station commands.', 'campaign');
    },
    lateInit() {
      hookPackages();
      hookObservation();
      installRoutines();
    },
  });
})();
} catch (e) { __halcyonFileError("94-ops-campaign.js", e); } }
