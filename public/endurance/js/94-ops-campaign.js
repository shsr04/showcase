'use strict';
/* ==== 94-ops-campaign.js ==== */
window.__halcyonFile = "94-ops-campaign.js";
{ try {
// Note: PLOT campaign "The Next Watch": authored records, documentation, installed routines and the authored solar event; deliveries, measurement and verdicts live in 94a-94e (notes/ops-plot.md).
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
  // Note: window opens are ship-clock aligned world t (E-004), so the protected 6 h end at the clock boot plus 6 h (world t = 6 h - H.C.RUN_EPOCH_SHIFT_S).
  const PROTECTED_S = 6 * 3600 - H.C.RUN_EPOCH_SHIFT_S;
  // Note: SCENARIO DATA begin campaign-event
  const SPE_ID = 'evt.campaign_spe';
  // Note: authored, reproducible radiation event: X3 flare 20:05 ship time, protons from about 20:35 over the third contact (CW-4 20:37–20:54), no random draw.
  const SPE_EVENT = { id: SPE_ID, t: at(214, 20, 5), kind: 'radiation', peakPfu: 12000, xrayWm2: 3e-4, delayS: 1800, riseS: 1800, decayS: 900, storm: 0.4, detectable: true, note: 'PLOT campaign: severe solar particle event over the third contact; timing fixed, independent of player progress.' };
  // Note: validated scenario change (requested from FLIGHT): Thalia observable 1.6–4.2 h, 5.9–7.7 h and 9.0–16.5 h, so CW-4 and CW-6 can carry the experiment.
  const THALIA_PHASE0 = 2.3;
  // Note: SCENARIO DATA end campaign-event
  const P = (lines) => lines.join('\n');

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
  const fresh = () => ({ v: 2 });
  let S = fresh();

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
    // Note: SCENARIO DATA begin authored-records
    rec({
      id: 'records.watch.handover_d214', type: 'SCHEDULE', title: 'Watch handover sheet · D214 · rotation R-7 day 5', category: 'schedule',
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
      id: 'records.notice.robot_bay_nakamura', type: 'NOTICE', title: 'Notice · robot bay rules (K. Nakamura)', category: 'notice',
      location: 'Fabrication Hall · robot bay', readAt: ['term.stores', 'term.stores.vault', 'term.ops.main'],
      provenance: { source: 'robot bay notice panel', t: at(191, 8, 15), note: 'Posted by K. Nakamura.' },
      copies: ONE('store.datahall_a', at(191, 8, 15)),
      data: { text: P([
        'ROBOT BAY · HOUSE RULES',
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
      id: 'records.notice.locker_b_varga', type: 'NOTICE', title: 'Label · locker B, CL-2 module (T. Varga)', category: 'notice',
      location: 'Spares Vault · Deck −2 · locker B', readAt: ['term.stores.vault', 'term.stores'],
      provenance: { source: 'handwritten label, transcribed at the stores audit', t: at(188, 16, 40), note: 'Label on the WO-3350 module bag.' },
      copies: ONE('store.datahall_a', at(188, 16, 40)),
      data: { text: P([
        'CL-2 LINK MODULE · for comms.service_connection_b (WO-3350)',
        'ITEM ADDRESS: FABRICATION · SECTOR 6 : DECK −2 / SPARES VAULT / — / STORES',
        'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓',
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
      id: 'records.log.fab_qa_varga', type: 'LOG', title: 'Fabrication QA notes · CL-2 link module kit (T. Varga)', category: 'log',
      location: 'Fabrication Hall', readAt: ['term.stores', 'term.stores.vault', 'term.ops.main'],
      provenance: { source: 'fabrication QA log (T. Varga)', t: at(203, 11, 0), note: '' },
      copies: [{ store: 'store.datahall_a', t: at(203, 11, 0) }, { store: 'store.ops_servers', t: at(203, 11, 0) }],
      data: { text: P([
        'CL-2 LINK MODULE · FAB JOB fab.jobs.link_module_cl2 (FAB-SERVICE §2)',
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
      id: 'records.notice.garden_evening_kimura', type: 'NOTICE', title: 'Notice · evening in the garden (U. Kimura)', category: 'notice',
      location: 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / LEARNING ROOM / HAVEN A INFO', readAt: ['info.haven', 'term.ops.haven', 'term.ops.main'],
      provenance: { source: 'learning room notice panel', t: at(205, 16, 0), note: 'Posted by U. Kimura.' },
      copies: ONE('store.haven_a', at(205, 16, 0)),
      data: { text: P([
        'EVENING IN THE GARDEN · every day 18:00–19:30',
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
      id: 'records.docking.port_b_sequencer_baseline', type: 'LOG', title: 'Port B sequencer history · baseline', category: 'log',
      location: 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE', readAt: ['term.ops.main', 'term.ops.alt'],
      provenance: { source: 'docking sequencer maintenance history', t: at(188, 11, 20), note: 'Independent pre-D210 port-cycle record; not an external fixture.' },
      copies: [{ store: 'store.ops_servers', t: at(188, 11, 20) }, { store: 'store.datahall_a', t: at(188, 11, 25) }, { store: 'store.havend', t: at(188, 11, 35) }],
      data: { text: P([
        'PORT B · DOCKING SEQUENCER HISTORY',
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
      id: 'records.log.haven_d_evac_stores', type: 'LOG', title: 'Haven D evacuation stores · seal check', category: 'log',
      location: 'Haven D · Alt Ops', readAt: ['term.ops.alt'],
      provenance: { source: 'Haven D stores panel (daily seal check)', t: at(213, 6, 0), note: 'Automatic seal check; last manual entry D205.' },
      copies: ONE('store.havend', at(213, 6, 0)),
      data: { text: P([
        'HAVEN D · EVACUATION STORES (port B contingency)',
        'ENTRY VIA: RING DECK / SECTOR 4 / HAVEN D · ALT OPS ↓',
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
      id: 'records.log.haven_a_stores_draw', type: 'LOG', title: 'Haven A stores · draw log D209', category: 'log',
      location: 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO', readAt: ['info.haven', 'term.ops.haven'],
      provenance: { source: 'Haven A stores panel', t: at(209, 23, 35), note: 'Stores panel log as last written.' },
      copies: ONE('store.haven_a', at(209, 23, 35)),
      data: { text: P([
        'HAVEN A · STORES DRAW',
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
      id: 'records.notice.haven_a_shelter', type: 'NOTICE', title: 'Notice · using Haven A for shelter', category: 'notice',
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
      id: 'records.notice.haven_a_console', type: 'NOTICE', title: 'Notice · Haven A routine console', category: 'notice',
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
      id: 'records.observatory.ionescu_plan', type: 'OBS_LOG', title: 'Observing plan · P. Ionescu · R-0931 next', category: 'observatory',
      location: 'LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / IONESCU LOG', readAt: ['info.labs'],
      provenance: { source: 'observatory log (P. Ionescu)', t: at(209, 16, 40), note: 'Restricted by P. Ionescu (NOTICE-SCI-11); not replicated.' },
      copies: ONE('store.observatory', at(209, 16, 40)),
      data: { text: P([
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
    // Note: SCENARIO DATA end authored-records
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
  // ------------------------------------------------------------ protected opening
  // Note: E-004 protected opening: contact windows that open before PROTECTED_S are not offered to the player as the first contacts.
  function protectedWindows() {
    let ws = [];
    try { ws = O.flight && O.flight.windows ? O.flight.windows(3) || [] : []; } catch (e) { ws = []; }
    return ws.filter((w) => w && w.feasible && w.open >= PROTECTED_S).map((w) => ({ id: w.id, open: w.open, close: w.close }));
  }

  // ------------------------------------------------------------ tick
  function tick() {
    // Note: bindings for controls registered after lateInit install on the first ticks.
    if (retries < 40 && installed.size < ROUTINES.length) { retries++; installRoutines(); }
  }

  // ------------------------------------------------------------ registration
  function registerContent() {
    for (const n of ['SCHEDULE', 'NOTICE', 'LOG', 'OBS_LOG']) if (O.types && !O.types.get(n)) O.types.define(n, { title: n, owner: 'plot' });
    buildRecords();
    for (const r of REC) {
      if (O.records.get(r.id)) continue;
      O.records.add(Object.assign({}, r, { copies: (r.copies || []).map((c) => Object.assign({ ok: true }, c)) }));
      const e = O.entity.get(r.id);
      if (e && !e.types.includes('RECORD')) e.types.push('RECORD');
    }
  }
  function hookScenario() {
    const C = O.content;
    const sc = C && C.scenario && typeof C.scenario === 'object' ? C.scenario : null;
    if (!sc || !Array.isArray(sc.events)) return;
    if (!sc.events.some((e) => e.id === SPE_ID)) sc.events.push(Object.assign({}, SPE_EVENT));
    if (!Number.isFinite(sc.thaliaPhase0)) sc.thaliaPhase0 = THALIA_PHASE0;
  }
  // Note: v1 saves held story keys (pred, pkg, rel, beats, flags, plates, series, exp, spe, arcEnd); they are dropped, received RX_PACKAGE records stay as legacy records.
  O.persist.register('campaign', {
    save: () => ({ v: 2 }),
    load() { S = fresh(); },
  });
  // Note: the installed set is boot state; after a restore every routine is checked against the restored program store again.
  H.events.on('ops-restored', () => { installed.clear(); retries = 0; installRoutines(); });

  // Note: reduced read-only API; verdicts come from O.evidence, deliveries from O.sources/O.traffic, measurements from O.analysis.
  O.campaign = {
    SPE: Object.assign({}, SPE_EVENT),
    THALIA_PHASE0,
    QMIN, CLOCK_U_S, PULSE_S, SOURCE_WINDOW_S,
    state: () => JSON.parse(JSON.stringify(S)),
    protectedWindows,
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
      registerContent();
      hookScenario();
      ROUTINES = buildRoutines();
      installRoutines();
      O.onTick('record', tick, 60, 'authored');
      // Note: META-02: authored records, docs, routines and the solar event only; it decides nothing aboard.
      if (O.native && O.native.declare) O.native.declare('record:authored', 'runtime', 'Authored records, documentation, installed routines and the authored solar event; reads evidence conclusions and issues no station commands.', 'campaign');
    },
    lateInit() {
      installRoutines();
    },
  });
})();
} catch (e) { __halcyonFileError("94-ops-campaign.js", e); } }
