'use strict';
/* ==== 86-ops-content.js ==== */
window.__halcyonFile = "86-ops-content.js";
{ try {
// Note: ops content: manuals, drawings, documentation index, installed routines, configuration baselines, narrative records, comms packages, observation texts and the opening-incident scenario (OPS-CONTRACT.md §1 CONTENT).
(() => {
  const O = H.ops;
  const content = (O.content = O.content || {});

  // ------------------------------------------------------------ time stamps
  // Note: record times are world seconds relative to the live run epoch (default D214 10:04:59), rounded to whole seconds; negative means before the run began.
  const at = (day, h, m = 0, s = 0) => (day - O.clock.epochDay) * 86400 + h * 3600 + m * 60 + s - Math.round(O.clock.epochHour * 3600);
  const stamp = (day, h, m = 0) => 'D' + day + ' ' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  content.at = at;

  // Note: fallback labels when a terminal is not registered yet (UI registers the roster).
  const TERM_LABEL = {
    'doc.ops': 'Operations documentation terminal · Operations Centre · BRIEFING',
    'doc.thermal': 'Thermal plant documentation terminal · Machine Hall 1',
    'doc.power': 'Power documentation terminal · Power Conditioning',
    'doc.lifesupport': 'Life support documentation terminal · ECLSS-A · Air Revitalization',
    'doc.water': 'Water documentation terminal · Water Recovery',
    'doc.garden': 'Garden documentation terminal · Grow Hall A · LED CONTROL',
    'doc.robotics': 'Robotics documentation terminal · Fabrication Hall',
    'doc.science': 'Science documentation terminal · Observatory · CONTROL ROOM',
    'doc.docking': 'Docking documentation terminal · Hull Access',
  };
  content.DOC_TERMINALS = Object.keys(TERM_LABEL);
  content.termLabel = (id) => { const t = O.term && O.term.get(id); return (t && t.label && t.label !== id ? t.label : null) || TERM_LABEL[id] || id; };

  // ------------------------------------------------------------ manual builders
  // Note: a section is {n, h, body, mono?}; `n` is the reference number used by diagnostics and routines ("CTRL-LINK §4.2").
  // Note: headings carry their number ("§4.2 E-LINK-0217 …") so a reference is findable on the page; `n` stays machine-readable.
  const S = (n, h, body, mono) => (mono ? { n: String(n), h: '§' + n + '  ' + h, body, mono: true } : { n: String(n), h: '§' + n + '  ' + h, body });
  const SDocTable = (n, h, columns, rows) => ({ n: String(n), h: '§' + n + '  ' + h, body: '', table: { columns, rows } });
  const SDocSteps = (n, h, steps) => ({ n: String(n), h: '§' + n + '  ' + h, body: '', steps });
  // Note: C builds a section with a named anchor and typed blocks (86a-ops-docs.js documents the block kinds); the heading carries no number.
  const C = (n, h, blocks, extra) => Object.assign({ n, h, blocks }, extra);
  const MANUALS = [];
  const man = (d) => { MANUALS.push(d); return d; };
  // Note: interface manual ids follow IF-<CODE>-001 with underscores as hyphens (catalogue `manual` field).
  const ifId = (code) => 'IF-' + code.replace(/_/g, '-') + '-001';
  // Note: builds an interface manual with the fixed section order of the ship's documentation standard DOC-STD-4.
  function ifMan(code, o) {
    const secs = [
      S(1, 'Purpose', o.purpose),
      S(2, 'Operating description', o.operation),
      S(3, 'Parameter guidance', o.params),
      S(4, 'Worked example', o.example, true),
      S(5, 'Physical prerequisites', o.prereq),
      S(6, 'Side effects', o.effects),
      S(7, 'Completion semantics', o.completion),
      S(8, 'Error references', o.errors),
    ];
    if (o.extra) for (const x of o.extra) secs.push(x);
    return man({ id: ifId(code), code, rev: o.rev || 1, title: o.title + ' · ' + code + ' v1', kind: 'interface', terminal: o.terminal, covers: { interfaces: [code + '@1'], equipment: o.equipment || [], errors: o.errorCodes || [], ops: o.ops || [] }, sections: secs, store: o.store });
  }

  // ============================================================ MANUALS: thermal plant (doc.thermal)
  ifMan('THM_RAD', {
    title: 'Radiator panel interface', terminal: 'doc.thermal',
    equipment: ['thermal.radiator_a', 'thermal.radiator_b', 'thermal.radiator_c', 'thermal.radiator_d'],
    purpose: `THM_RAD reports the condition of an exterior radiator panel set on the opaque lower hull.`,
    operation: `Each set is divided into sections. A punctured section isolates itself through a mechanical excess-flow fuse; coolant escapes until the fuse closes, then the section stays out of service. The set keeps working with the remaining sections at reduced rejection. Panel faces are edge-on to the sun; rejection rises with panel temperature.`,
    params: `condition (FRACTION): sections in service. area: active radiating area (m2). rejection (POWER). panel_temperature (TEMPERATURE). Radiator B: 8 panel sections, about 160 m2, exposure ext.ring.s4.`,
    example: `READ thermal.radiator_b.condition INTO sections\nREAD thermal.radiator_b.rejection INTO rejected`,
    prereq: `Panel instrumentation on the sector plant network.`,
    effects: `None.`,
    completion: `Observations only. Restoring isolated sections is exterior repair work (THERM-SERVICE §5).`,
    errors: `E-THM-* codes (THERM-SERVICE §8).`,
  });

  // Note: INTEGRATOR fix: PLANT declared THM_HX (manual IF-THM-HX-001) after CONTENT finished; minimal manual in the DOC-STD-4 order.
  ifMan('THM_HX', {
    title: 'Heat exchanger interface', terminal: 'doc.thermal',
    equipment: ['thermal.exchanger_a', 'thermal.exchanger_b', 'thermal.exchanger_c', 'thermal.exchanger_d'],
    purpose: `THM_HX reports the interface heat exchanger between a loop's internal water side (cold plates, HVAC coils) and its exterior glycol side.`,
    operation: `The exchanger is passive. Its effectiveness follows loop flow (pump speed) and its condition; fouling lowers condition slowly. It has no settings or operations; flow is commanded through the loop's THM_CTL controller and PUMP_CTL pump.`,
    params: `Observations only: effectiveness (FRACTION) at the present flow, condition (FRACTION, 100 % clean), approach (TEMPERATURE) between equipment side and coolant supply.`,
    example: `READ thermal.exchanger_b.effectiveness INTO hx\nREAD thermal.exchanger_b.approach INTO approach`,
    prereq: `Loop acquisition unit powered (loop instrumentation circuit).`,
    effects: `None. Reading an exchanger does not command it.`,
    completion: `Observations only.`,
    errors: `E-THM-* codes (THERM-SERVICE §8); loop B service notes THERM-SERVICE §6.`,
  });

  man({
    id: 'CTRL-LINK', rev: 5, title: 'Controller link layer · acknowledgement and control paths', kind: 'service', terminal: 'doc.thermal',
    covers: { errors: ['E-LINK-0217'], interfaces: ['NET_CTL@1'] },
    sections: [
      S(1, 'Scope', 'This page describes how supervisory controllers (ctl.*) reach field controllers over the ship data network, how operations are acknowledged, and how to read an acknowledgement failure. It applies to every subsystem. The copy is held at the Thermal plant documentation terminal because the thermal field controllers were the first equipment converted to the link layer. Replaceable link modules are a different subject: see CONTROL-LINK.'),
      S(2, 'Control paths', 'A field controller is reachable when an unbroken chain of powered links exists between the issuing node and the controller. Links include sector network switches (net.sector.1 … net.sector.6), controller link modules (CTL_LINK, installed in SLOT<CTL_LINK> service connections) and terminal attachments.\n\nA controller with two paths (a main and a backup link) is protected only against faults that do not reach both. Where both links run through the same conduit or penetration, one event there can take out both. The installation record of each controller lists its paths; the equipment drawings show where each path runs.'),
      S(3, 'Acknowledgement', 'Every operation issued to a field controller is answered by an acknowledgement from the controller link module at the far end. An operation handle reports done only after the controller reports completion over the same path. A missing acknowledgement is recorded by the issuing controller. It does not stop the issuing controller or the field controller.'),
      { n: '4.1', h: '§4.1  Reading a failed acknowledgement', blocks: [
        { t: 'p', text: 'The issuing controller cannot see why an acknowledgement is missing. It knows only that nothing arrived. Before acting, establish which cause applies, using observations that do not depend on the failed path.' },
        { t: 'table', columns: ['Cause', 'Observation that shows it', 'Where to check'], rows: [
          ['Field controller unpowered', 'Its supply breaker or bus is open or dead.', 'Breaker and bus state at the Power terminals.'],
          ['Controller running but unreachable', 'Local loop readings keep changing while controller readings over the network go stale.', 'Loop sensors at the plant terminal compared with the controller reply.'],
          ['Link hardware damaged', 'A service connection or link module on the path is reported absent or failed.', 'INSPECT on the slot, or a robot inspection.'],
          ['Sector network down', 'Other equipment on the same sector switch is also unreachable.', 'Network terminal, sector switch.'],
        ] },
      ] },
      { n: '4.2', h: '§4.2  E-LINK-0217 · acknowledgement unavailable', blocks: [
        { t: 'p', text: 'Reported by the controller link layer of the issuing controller or terminal. No acknowledgement was received over any available control path within the time allowed by the waiting instruction, or no path existed when the operation was issued.' },
        { t: 'p', text: 'The code does not say which part of the path failed and does not say that the target device failed. The same code is reported for an unpowered target, a destroyed link module, a severed conduit and a sector switch outage. Each occurrence has its own diagnostic ID and time.' },
        { t: 'p', text: 'The code does not stop the target, cancel the operation at the target, or undo completed steps. A transfer may even have been applied at the target with only the acknowledgement lost.' },
        { t: 'p', text: 'Recovery: restore a path (power, network, or replace the link module through a supported service procedure; see CONTROL-LINK §4.2 and ROBOT-SERVICE §8.3), then reissue the operation. Where a controller has a main and a backup link, restoring either one restores control and restoring the second restores the redundancy. Changing a timeout does not create a path.' },
      ] },
      S(5, 'Link status values', 'link_status on a field controller reads "up" (acknowledgements current), "degraded" (one of two paths lost), "down" (no path) or "unknown" (the reading itself is stale). A field controller reporting "down" through a local panel may still be regulating normally.'),
      S(6, 'Replacement link modules', 'Link modules are type CTL_LINK, variants CL-1 (legacy, 2 Mbit/s, not accepted by retrofitted slots) and CL-2 (current). A replacement module takes the network identity of its slot, not of the module removed. No configuration of the module itself is required after a supported installation. The field controller must still be given its configuration if it restarted.'),
    ],
  });

  // Note: the controller link table is generated from the registered slots, so a newly registered slot appears without editing this page.
  const slotLetter = (sid) => sid.replace(/^.*_/, '').toUpperCase();
  const slotRoleWord = (s) => String(s.role || 'primary');
  const slotLegend = (sid, s) => 'REPAIR · LINK ' + slotLetter(sid) + ' / ' + slotRoleWord(s).toUpperCase();
  const linkSlots = () => Object.entries((O.services && O.services.SLOTS) || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const linkTable = () => ({ t: 'table', columns: ['Service connection', 'Controller', 'Role', 'Location', 'Repair control'], rows: linkSlots().map(([sid, s]) => [sid, s.controller || '—', slotRoleWord(s), s.room || '—', slotLegend(sid, s)]) });

  man({
    id: 'THERM-SERVICE', rev: 12, title: 'Thermal plant service manual', kind: 'service', terminal: 'doc.thermal', canonical: true,
    covers: { equipment: ['thermal.controller_a', 'thermal.controller_b', 'thermal.controller_c', 'thermal.controller_d', 'thermal.loop_b', 'thermal.pump_b', 'thermal.radiator_b'].concat(linkSlots().map(([sid]) => sid)), interfaces: ['THM_CTL@1', 'THM_LOOP@1', 'PUMP_CTL@1'] },
    legacy: { '1': 'operation', '2': 'controls', '3': 'procedure', '4': 'troubleshooting.radiator', '5': 'troubleshooting.radiator', '6': 'troubleshooting', '7': 'troubleshooting.receiver-protection', '8': 'reference' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Operate and restore the four pumped heat-rejection loops A to D through their controllers (THM_CTL), loop instrumentation (THM_LOOP) and pumps (PUMP_CTL), and diagnose a controller that no longer answers over its control links.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Controller has supply', 'Machine Hall 1 control circuit breaker and bus state at a Power terminal.', 'No supply: the controller is down or has restarted on its default configuration (E-THM-0205).'],
          ['Controller answers', 'READ thermal.controller_b.link_status at the Thermal programming terminal (use the controller of the loop you are working on).', 'down, degraded or unknown, or a transfer fails with E-LINK-0217.'],
          ['Loop is operating', 'READ the loop flow and outlet temperature. These sensors report over the plant network, independently of the controller.', 'Flow below the regulated minimum, or the outlet temperature approaching the trip setting.'],
          ['Baseline record readable', 'The baseline record of the loop must be readable from at least one surviving store copy.', 'Transfer rejected or source unreadable.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'h', n: 'loops', text: 'Loops and controllers' },
        { t: 'table', columns: ['Loop', 'Serves', 'Controller', 'Pump', 'Radiator exposure zone'], rows: [
          ['A', 'Power conversion and machinery', 'thermal.controller_a', 'thermal.pump_a', 'ext.ring.s3'],
          ['B', 'Operations Centre equipment bay, including comms receiver B', 'thermal.controller_b', 'thermal.pump_b', 'ext.ring.s4'],
          ['C', 'Habitat and life support', 'thermal.controller_c', 'thermal.pump_c', 'ext.ring.s5'],
          ['D', 'Garden and fabrication', 'thermal.controller_d', 'thermal.pump_d', 'ext.ring.s6'],
        ] },
        { t: 'p', text: 'All four controllers are in Machine Hall 1 and are supervised by ctl.thermal. Gravity thermosiphons move bulk heat from the ring interior independently of these loops and cannot be controlled.' },
        { t: 'h', n: 'service-column', text: 'Service column beside the Thermal programming terminal' },
        { t: 'table', columns: ['Control', 'Bound procedure', 'Effect'], rows: [
          ['LOOP A, B, C, D · RESTORE CONFIG', 'restore_loop_config', 'Transfers the loop baseline record to that controller. Operands are in the binding.'],
          ['COOLANT TOP-UP', 'top_up_loop', 'Makes up coolant for that loop from the reserve.'],
        ] },
        { t: 'p', text: 'The buttons use the same procedures for every loop. Run numbers (RESTORE-n) are shared. Pressing one loop button never blocks another loop.' },
        { t: 'h', n: 'links', text: 'Controller links' },
        { t: 'p', text: 'Each controller reaches its sector switch through replaceable control-link modules. Controller B has a main and a backup link in the exterior service conduit of sector 4. Controllers A, C and D each have one primary link in the Machine Hall 1 controller link bay. Either link of B carries control; both are needed for redundancy.' },
        linkTable(),
        { t: 'p', text: 'Replace a link module with the REPAIR control named above; see ROBOT-SERVICE for the procedure and CONTROL-LINK §4.2 for compatible modules.' },
        { t: 'h', n: 'controller-settings', text: 'Controller configuration' },
        { t: 'p', text: 'A controller runs its applied configuration on its own; if the host or the data path is lost it keeps regulating and does not enter a safe state. Modes: regulate (the bypass valve holds the supply temperature at setpoint while the pump runs at pump_speed), fixed (bypass full to the radiator) and default. After a supply interruption the controller restarts in default and reports config_source "default" until a transfer completes. The factory default is pump 35 %, setpoint 24 degC, software trip 60 degC enabled; it keeps coolant moving and is not sized for full load.' },
        { t: 'p', text: 'restore_configuration copies a THM_CFG record into the controller and applies it. The record (records.thermal_loop_a.baseline … records.thermal_loop_d.baseline) must name THM_CTL v1 and this controller as its target; a record for another controller or interface is rejected (E-THM-0204). A transfer changes settings only: it does not add coolant, remove heat already in the loop or repair hardware. The acknowledgement travels over the controller link layer (CONTROL-LINK).' },
        { t: 'p', text: 'Recommended pump_speed is 50 to 100 % (representable 0 to 100 %); loop B baseline 80 %. The factory default (35 %) lies below that range. Loop B baseline: supply setpoint 16 degC, high_temp_trip 48 degC (recommended 40 to 55 degC, representable 0 to 150 degC). Changing the trip changes when the interlock opens, not what the equipment can survive; disabling it does not disable the mechanical relief valve or the damage limits of the equipment. When the loop outlet temperature exceeds high_temp_trip the controller opens the protected-equipment interlock (loop B: the receiver B inhibit) and latches tripped until reset_trip clears it.' },
        { t: 'h', n: 'loop-readings', text: 'Loop readings and coolant makeup' },
        { t: 'p', text: 'Loop sensors report over the sector plant network independently of the controller, so a controller link failure does not blind them. inlet_temperature is the coolant supplied to the heat loads, outlet_temperature the coolant leaving them towards the radiator, heat_load the heat absorbed and rejection the heat leaving through the radiator path. Loop B at baseline: about 2.3 L/s with a 16 degC supply; at the factory default pump speed about 1.0 L/s. A stale sample is history, not a current reading (OPS-LANG §7).' },
        { t: 'p', text: 'fill(mass) runs the fill pump from thermal.coolant_reserve (12 t at installation) into the loop accumulator at about 0.5 kg/s; the procedure is top_up_loop. It replaces coolant that is gone, does not stop a leak, and coolant added to a punctured loop vents with the rest; read coolant_mass before and after. It completes with makeup.done and fails with E-THM-0202 when the reserve empties or the fill pump has no supply. The reserve is not refilled aboard.' },
        { t: 'h', n: 'pumps', text: 'Pumps' },
        { t: 'p', text: 'A pump takes its speed from its master controller (thermal.controller_<x> for loop pumps, water.controller for water pumps), which re-asserts the command every control cycle; a local speed request is superseded while the master commands, and control_source shows who does. stop() latches the drive stopped and flow ceases, so loads on a stopped loop warm; start() releases the latch and the drive ramps back. A failed program never issues either automatically. Pump power rises roughly with the cube of speed. Other pumps on this interface: the water plant pumps and fountains, the six garden spring lift pumps (work against 169 J/kg of lift and deliver nothing below about 87 % speed) and the three river boosters (a stopped booster slows the river current).' },
        { t: 'example', text: 'INSPECT thermal.controller_b\nREAD thermal.controller_b.link_status\nREAD thermal.loop_b.flow\nREAD thermal.loop_b.outlet_temperature\nREAD thermal.pump_b.control_source' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'steps', items: [
          'At the Thermal programming terminal, read the loop flow, outlet temperature and the controller link_status.',
          'If the controller restarted on its default configuration, press LOOP B · RESTORE CONFIG (or the button of the loop you are working on) at the service column beside the terminal. The button transfers the baseline record; it does not add coolant or repair hardware.',
          'If coolant is low, press COOLANT TOP-UP for that loop.',
          'If the transfer fails with E-LINK-0217, follow Troubleshooting: controller path.',
        ] },
        { t: 'h', n: 'automatic', text: 'Automatic restoration' },
        { t: 'p', text: 'ctl.thermal runs the installed rule thermal_watch. Loop sensors report independently of the controller, so the rule watches loop B flow. Flow held below its regulated minimum (1.6 L/s) for 20 s means the controller is not running its baseline, typically after a restart on its default configuration. The rule then runs restore_loop_config with loop B\'s controller and baseline record. The rule rearms only when flow is back above the minimum; it fires once per low-flow episode and does not retry by itself.' },
        { t: 'p', text: 'verify_controller_link runs when a robot link-module replacement reports DONE and the controller answers again. A failed transfer to controller B (restore_configuration FAILED) starts the robotics procedure link_recovery, which requests one replacement of that link module; a completed replacement rearms it (ROBOT-SERVICE §8.3).' },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'A restore transfer is an operation that waits for the controller to acknowledge. Follow its run in Work and at Traces. Leaving the terminal is safe: the transfer and its wait continue. A timeout ends the wait of the caller; it does not undo a transfer that was already applied.' },
        { t: 'p', text: 'While the configuration is being restored the controller keeps regulating on whatever configuration it holds. The receiver bay does not cool until the full configuration is back.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'The controller answers: link_status reads up (or degraded when only one of two links works).',
          'thermal.controller_b.config_source matches records.thermal_loop_b.baseline (loop B baseline: regulate, pump 80 %, supply setpoint 16 degC, software trip 48 degC).',
          'Loop flow is back above the regulated minimum and the outlet temperature is below the trip setting.',
          'The protected-equipment interlock is closed. A tripped receiver needs reset_trip after cooling.',
        ] },
        { t: 'p', text: 'These are separate observations. A restored link does not mean the baseline is applied, and an applied baseline does not mean the receiver has cooled.' },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'h', n: 'controller-path', text: 'Controller does not answer (E-LINK-0217)' },
        { t: 'p', text: 'Use observations that do not depend on the failed path, and state only what they establish.' },
        { t: 'steps', items: [
          'Compare. Read the loop flow and outlet temperature: they report over the plant network, not through the controller links. Compare these fresh samples with the controller reply. Fresh loop values with an unavailable controller reply show a loop that is operating and a controller that is not answering. They do not show which part of the path failed.',
          'Inspect the existing path and service history. INSPECT the controller and its slots, and open Traces for earlier E-LINK-0217 entries and replacement runs. A recorded installation or repair is history, not a present observation.',
          'Identify the control-link slots. Controller B has two, both in the exterior service conduit of sector 4 (exposure zone ext.ring.s4): comms.service_connection_b (main) and comms.service_connection_b2 (backup). Either one carries control. The other controllers have one slot each in the Machine Hall 1 controller link bay (table under Controls).',
          'Identify the robot service route. The robot goes from the Fabrication Hall bay along the ring lanes to hull service door 4 (airlock bnd.hull_door_4) and through the exterior conduit to the slots (DWG-ROBOT-ROUTE-S4). The airlock is fed from breaker power.cb.s4.hull; with that breaker open the door stays closed (POWER-SERVICE).',
          'Replace a damaged link module with the REPAIR control for the slot at the Robotics service panel in Fabrication Hall (ROBOT-SERVICE). Replacing either link restores control; replacing both restores the redundancy.',
          'After a path is restored, verify_controller_link restores the baseline by itself. Otherwise press LOOP B · RESTORE CONFIG.',
        ] },
        { t: 'table', columns: ['Observation', 'Check', 'Physical remedy'], rows: [
          ['Controller readings stale, loop readings fresh', 'Compare as above; INSPECT both slots.', 'Replace the damaged link module (ROBOT-SERVICE).'],
          ['Controller reports default configuration (E-THM-0205)', 'Supply dip: check the Machine Hall 1 control circuit on power.bus.s4.', 'Restore supply, then RESTORE CONFIG.'],
          ['Other equipment on the same sector switch also unreachable', 'CTRL-LINK §4.1.', 'Restore the sector network; a link module is not the cause.'],
          ['Loop flow also low or pump not responding (E-THM-0206)', 'Pump supply and pump service selector.', 'Restore pump supply or set the selector to AUTO.'],
        ] },
        { t: 'h', n: 'radiator', text: 'Radiator damage and coolant loss' },
        { t: 'p', text: 'A punctured panel section loses coolant until its mechanical excess-flow fuse closes and isolates it. The loop then runs on the remaining sections: rejection falls with the area lost, and coolant_mass shows the inventory lost before the fuse closed. A reduced-rejection loop warms under load. A higher pump speed moves heat faster to the remaining area but cannot exceed what that area can reject. No command opens or closes the fuse.' },
        { t: 'p', text: 'Isolated sections return to service only after exterior repair with a radiator patch kit (fab.jobs.radiator_patch) applied at the panel. The installed robot profiles do not declare panel repair (ROBOT-SERVICE). Survey the damage with the radiator_survey_b mission (DOCK-SERVICE §2) to learn what was lost.' },
        { t: 'h', n: 'receiver-protection', text: 'Receiver thermal protection' },
        { t: 'p', text: 'comms.receiver_b is protected twice. The software trip is the high_temp_trip of thermal.controller_b: when the loop B outlet temperature exceeds it, the controller opens the protected-equipment interlock and the receiver stops receiving (receiver mode inhibited, E-COM-0603) until reset_trip after cooling. It can be changed or disabled at the Thermal programming terminal. The front end also has a fixed hardware cut-out at 58 degC, resetting at 50 degC (E-COM-0607), which no setting changes.' },
        { t: 'p', text: 'Loop B flow and radiator condition decide how fast the receiver warms while receiving. At the factory default pump speed (35 %) with radiator set B damaged it heats within minutes of active reception; at baseline it stays cool.' },
        { t: 'h', n: 'error-codes', text: 'Error codes' },
        { t: 'p', text: 'E-THM codes report what was measured or done (trip opened, configuration rejected, controller restarted on default), not the cause. E-LINK-0217 is a link-layer code (CTRL-LINK §4.2).' },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['THM_CTL', 'THM_LOOP', 'PUMP_CTL'], errors: ['E-LINK-0217', 'E-THM-0201', 'E-THM-0202', 'E-THM-0203', 'E-THM-0204', 'E-THM-0205', 'E-THM-0206', 'E-THM-0207', 'E-WTR-0503'] }),
      C('background', 'Plant background', [
        { t: 'p', text: 'Endurance rejects waste heat through four pumped water-glycol loops, each with its own controller, pump, radiator bypass valve and exterior radiator panel set on the opaque lower hull. Panel faces are edge-on to the sun. Loop B is sized for the receiver at full reception power plus the equipment bay; at the factory default pump speed it carries the bay but not a receiver in continuous reception.' },
        { t: 'p', text: 'thermal.controller_b was relocated to rack T-2 during the D140 radiator retrofit (WO-3317). Its data harness leaves Machine Hall 1 through the radiator-root penetration RP-4 of sector 4, the only hull pass for loop B control cabling. Route separation of its two links was waived (design waiver DW-0317-04, D137): one event in the conduit can take out both links.' },
      ], { collapsed: true }),
    ],
  });

  man({
    id: 'DWG-THM-LOOP-B', rev: 4, title: 'Drawing · thermal loop B', kind: 'drawing', terminal: 'doc.thermal',
    covers: { equipment: ['thermal.loop_b', 'thermal.controller_b', 'thermal.pump_b', 'thermal.radiator_b', 'comms.receiver_b', 'comms.service_connection_b', 'comms.service_connection_b2'] },
    sections: [
      C('1', 'Loop B schematic (rev 4, after WO-3317)', [
        { t: 'figure', title: 'Loop B equipment and connections', groups: [
          { label: 'Machine Hall 1', nodes: [
            { id: 'thermal.controller_b', label: 'Controller B, rack T-2', note: 'THM_CTL v1' },
            { id: 'thermal.pump_b', label: 'Pump skid B', note: 'PUMP_CTL v1' },
            { id: 'bypass', label: 'Radiator bypass valve' },
          ] },
          { label: 'Hull pass RP-4', nodes: [{ id: 'RP-4', label: 'Radiator-root penetration, sector 4', note: 'Only hull pass for loop B control cabling' }] },
          { label: 'Exterior, ext.ring.s4', nodes: [
            { id: 'comms.service_connection_b', label: 'Service connection B (main)', note: 'module mod.link_b, CL-2, to net.sector.4' },
            { id: 'comms.service_connection_b2', label: 'Service connection B2 (backup)', note: 'module mod.link_b2, CL-2, to net.sector.4' },
            { id: 'thermal.radiator_b', label: 'Radiator set B', note: '8 sections, about 160 m2, excess-flow fuse on each' },
          ] },
          { label: 'Operations Centre, COMMS equipment bay', nodes: [{ id: 'comms.receiver_b', label: 'Receiver B', note: 'COM_RX v1, thermal load' }] },
        ], links: [
          { from: 'thermal.controller_b', via: 'data: main link, through RP-4', to: 'comms.service_connection_b' },
          { from: 'thermal.controller_b', via: 'data: backup link, through RP-4', to: 'comms.service_connection_b2' },
          { from: 'thermal.pump_b', via: 'coolant: supply through the bypass valve', to: 'thermal.radiator_b (supply manifold, sections B1 to B8)' },
          { from: 'thermal.radiator_b', via: 'coolant: return', to: 'thermal.pump_b' },
          { from: 'Lower-hull trunk, sectors 3 to 0', via: 'coolant: supply (inlet)', to: 'comms.receiver_b' },
          { from: 'comms.receiver_b', via: 'coolant: outlet', to: 'Lower-hull trunk, sectors 3 to 0' },
        ], note: 'Loop B control cabling uses one hull pass; the two links are not separated (DW-0317-04).' },
      ]),
      C('2', 'Notes', [
        { t: 'p', text: 'The drawing reflects the installation as of D141. The controller has two data links, main (comms.service_connection_b) and backup (comms.service_connection_b2), and either one carries control. Both run through RP-4 and the sector 4 exterior conduit, side by side. Loop sensors (flow, temperatures) report over the sector plant network, not over the controller links. A drawing does not certify that a link is working.' },
      ]),
    ],
  });

  man({
    id: 'DWG-SVC-CONDUIT-S4', rev: 3, title: 'Drawing · exterior service conduit, sector 4', kind: 'drawing', terminal: 'doc.thermal',
    covers: { equipment: ['comms.service_connection_b', 'mod.link_b', 'comms.service_connection_b2', 'mod.link_b2', 'bnd.hull_door_4'] },
    sections: [
      C('1', 'Conduit plan (lower hull, sector 4, looking inboard)', [
        { t: 'figure', title: 'Service conduit S4, unpressurised, exposure ext.ring.s4', groups: [
          { label: 'Hull service door', nodes: [
            { id: 'bnd.hull_door_4', label: 'Hull service door 4 (robot airlock)', note: 'BND_CTL v1' },
            { id: 'power.cb.s4.hull', label: 'Breaker power.cb.s4.hull', note: 'feeds the airlock, conduit lights and heater strip' },
          ] },
          { label: 'Inside the conduit', nodes: [
            { id: 'robot rail', label: 'Robot rail, ring lane connection' },
            { id: 'power.cable.s4.hull', label: 'Cable s4.hull and heater strip' },
            { id: 'comms.service_connection_b', label: 'Slot: service connection B (main)', note: 'module mod.link_b, CL-2' },
            { id: 'comms.service_connection_b2', label: 'Slot: service connection B2 (backup)', note: 'module mod.link_b2, CL-2, 1 m from the main slot' },
            { id: 'RP-4', label: 'Radiator-root penetration RP-4', note: 'from controller B' },
            { id: 'radiator B manifold', label: 'Radiator B manifold', note: 'sections B1 to B8' },
          ] },
        ], links: [
          { from: 'bnd.hull_door_4', via: 'robot rail', to: 'Slot bay (slot B, then slot B2 about 1 m farther)' },
          { from: 'power.cb.s4.hull', via: 'power.cable.s4.hull', to: 'bnd.hull_door_4 actuators, conduit lights, heater strip' },
          { from: 'RP-4', via: 'controller B data harness', to: 'comms.service_connection_b and comms.service_connection_b2' },
          { from: 'RP-4', via: 'radiator manifold', to: 'sections B1 to B8' },
        ] },
      ]),
      C('2', 'Access', [
        { t: 'p', text: 'Access is for service robots only, through the hull service door 4 robot airlock bnd.hull_door_4 (lock volume atm.lock.hull_4 with inner hatch, outer hatch, vent valve, equalisation valve and depress pump, bnd.hull_door_4_*). Its hatches, valves and pump are fed from breaker power.cb.s4.hull. With that breaker open they hold their last positions (closed) and the robot route is blocked (POWER-SERVICE). A passage request runs the full lock cycle (BOUNDARY-SERVICE §4). The conduit is not pressurised and human entry is not supported.' },
      ]),
      C('3', 'Design note · loop B control links', [
        { t: 'p', text: 'RP-4 is the only hull pass for loop B control cabling, so the main and backup links share this conduit about 1 m apart. Route separation was waived for the D140 retrofit (design waiver DW-0317-04, D137, records.design.dw_0317_04); a second penetration is listed for the next refit. One event in this bay can disable both links.' },
      ]),
    ],
  });

  // ============================================================ MANUALS: robotics (doc.robotics)
  // Note: the effective-operand example is the installed procedure source, copied unchanged; the binding of each REPAIR control overrides slot and spare.
  const REPLACE_SOURCE = 'PROCEDURE replace_service_link\n\nSETTINGS\n  robot           : ROB_SVC         = robots.service_unit_a\n  slot            : SLOT<CTL_LINK>  = comms.service_connection_b\n  spare           : STOCK<CTL_LINK> = stores.locker_a.link_03\n  service_timeout : DURATION        = 45 min\n\nSTEPS\n  010  robot.replace_module\n         target = slot\n         replacement = spare\n         RESULT job\n\n  020  WAIT  job.done\n         TIMEOUT service_timeout\nEND';

  man({
    id: 'ROBOT-SERVICE', rev: 10, title: 'Service robots · operation and supported work', kind: 'service', terminal: 'doc.robotics', canonical: true,
    covers: { equipment: ['robots.service_unit_a'].concat(linkSlots().map(([sid]) => sid)), interfaces: ['ROB_SVC@1'] },
    legacy: { '1': 'operation', '2': 'controls', '3': 'controls', '4': 'procedure', '5': 'during-work', '6': 'completion', '7': 'troubleshooting', '8': 'operation', '8.1': 'during-work', '8.2': 'before-starting', '8.3': 'procedure.replace', '9': 'reference' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Replace control-link modules and inspect equipment with the general service robots (ROB_SVC v1: replace_module and inspect_equipment on robots.service_unit_a); each job runs on the robot and reports through its operation handle.' },
        { t: 'p', text: 'Route drawing: DWG-ROBOT-ROUTE-S4. Compatible modules: CONTROL-LINK §4.2. Controller paths: CTRL-LINK.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Battery for the round trip', 'Robot state and battery observations at the Robotics terminal (inspect robots.service_unit_a).', 'The job is declined with E-ROB-0203.'],
          ['Route open', 'Door supply and state along the route (DWG-ROBOT-ROUTE-S4). The sector 4 exterior route passes hull service door 4, fed from breaker power.cb.s4.hull.', 'The robot waits at the door (state waiting) or the job reports route obstructed (E-ROB-0205).'],
          ['Exterior tether', 'Only service unit A carries the exterior tether.', 'Service unit B is refused for exterior slots (E-ROB-0204).'],
          ['Named spare', 'At a Stores terminal: the stock record, locker, reservation and last test. A record is not a fresh count, and naming an ID reserves nothing.', 'A spare absent from its recorded location ends the job with E-STO-0303.'],
          ['Module compatibility', 'The slot class against the stock class (CONTROL-LINK §4.2).', 'A stock item of another type or class is refused at validation (E-ROB-0202).'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'Every control-link slot has its own REPAIR control on the service panel beside the Robotics programming terminal in Fabrication Hall. Each control starts the procedure replace_service_link through its installed binding. The binding supplies the slot and the spare; the procedure default for the spare applies only where the binding gives none.' },
        { t: 'table', columns: ['Control (panel legend)', 'Slot', 'Controller and role', 'Binding'], rows: linkSlots().map(([sid, s]) => [slotLegend(sid, s), sid, (s.controller || '—') + ' · ' + slotRoleWord(s), s.repairBinding || '—']) },
        { t: 'p', text: 'The same panel carries the STOP control of each service robot. Leaving a terminal does not stop a job; STOP does.' },
        { t: 'h', n: 'procedure-source', text: 'Installed procedure' },
        { t: 'p', text: 'The source below is the installed procedure with its own defaults. A binding that sets slot or spare overrides these values, and the Controls view shows the effective value beside the default.' },
        { t: 'example', text: REPLACE_SOURCE, caption: 'replace_service_link (procedure defaults)' },
        { t: 'p', text: 'The automatic procedure link_recovery can also request one replacement after a failed configuration transfer to controller B. A completed replacement rearms it.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'replace', text: 'Replace a control-link module' },
        { t: 'steps', items: [
          'At a Stores terminal, search "control link" or "CL-2". Choose a compatible CL-2 module. The record shows compatibility, recorded quantity, reservations, locker, last test and its date. The module in locker B (stores.service_link_module_b) is the simplest choice for the main link of controller B; a compatible CL-2 module in another locker also works, as does a module made at Fabricator A. Making a module does not install it.',
          'Aim at the REPAIR control of the link (see the table under Controls) and press Q: the Ops tablet opens on that control (OPS-TABLET §6). Open its binding. Check that the slot is the one you mean, and set spare to the stock ID you chose. Save. Save installs the new binding revision and starts nothing. An invalid draft keeps the old revision and shows the exact error.',
          'Close the terminal. At the service panel, press the same REPAIR control, for example REPAIR · LINK B for the main link of controller B. Work shows the order as accepted, then the spare being collected.',
          'Leave the console. Follow the order in Work at Robotics or Operations (During work).',
        ] },
        { t: 'p', text: 'Repair either link of controller B to restore control; repair both to restore the redundancy. Never apply the edit of one link to the other: B2 has its own control and its own binding.' },
        { t: 'h', n: 'inspect', text: 'Inspect equipment' },
        { t: 'p', text: 'inspect_equipment sends the robot to the service location of a target and records its visible condition. It is started by an installed program or binding at the Robotics programming terminal. The result is a condition report, not a repair.' },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'The order runs on the robot, not on the terminal. Work shows its phase, elapsed time, the robot position, the reason it is waiting, and the outcome.' },
        { t: 'table', columns: ['Phase', 'What the robot does'], rows: [
          ['Accepted', 'Takes its turn (claim) and estimates the energy for route and work.'],
          ['Reserve spare', 'Reserves the named spare. The reservation is made now, not when the binding was written.'],
          ['Collect spare', 'Travels to the store, retrieves the spare and runs a 40 s pre-install test. A missing spare ends the job (E-STO-0303); a failed test ends it with E-ROB-0209.'],
          ['Travel to slot', 'Travels the route to the slot. At a door that has not opened the robot waits (state waiting) and reports the boundary.'],
          ['Isolate and remove', 'Isolates the slot and removes the installed module. The path through the slot is down for the swap.'],
          ['Install and check', 'Installs the spare and checks the connection to the sector switch (E-ROB-0206 on failure).'],
          ['Return', 'Reports the outcome, deposits the removed module in returns, travels to the dock and releases.'],
        ] },
        { t: 'list', items: [
          'Leaving the terminal, walking elsewhere or reloading does not stop the job. The same operation ID keeps reporting.',
          'A second press of the same control while the job runs is refused as busy. Open Work to find the current order.',
          'The 45 min of replace_service_link is how long the calling procedure waits. It is not an estimate of the job. When it expires the caller fails; the robot continues.',
          'STOP for the robot, on the service panel, halts the work in progress (E-ROB-0214).',
        ] },
      ]),
      C('completion', 'Completion', [
        { t: 'p', text: 'Read these as separate observations. A link repair is not receiver readiness.' },
        { t: 'table', columns: ['Observation', 'Where to read it', 'What it shows'], rows: [
          ['Replacement installed and link checked', 'The order in Work reaches done; the slot reports the new module.', 'The slot works. A still-failed other link remains a redundancy issue.'],
          ['Robot returned', 'Robot state docked or idle.', 'The robot can take the next job.'],
          ['Controller reachable', 'Current controller link_status and the verify_controller_link run.', 'A path exists. If absent or failed, inspect the run or press RESTORE CONFIG.'],
          ['Baseline applied', 'Controller config_source matches the baseline record (THERM-SERVICE).', 'The controller runs its saved configuration.'],
          ['Cooling and interlock', 'Measured outlet temperature against the trip setting; interlock state.', 'The protected equipment may run.'],
          ['Receiver ready', 'Receiver supply, cooling, interlock and warm-up state at Operations.', 'Reception can start from its own control.'],
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Observed symptom', 'Check', 'Physical action'], rows: [
          ['Retrieval failed with E-STO-0303', 'The failed retrieval and corrected count shown in the Stores record for the requested spare.', 'Choose another compatible spare, change the binding on the Ops tablet at the REPAIR control, Save, and press the REPAIR control again.'],
          ['Robot waits at hull service door 4 or reports route obstructed', 'Door and airlock supply; breaker power.cb.s4.hull and conductor power.cable.s4.hull.', 'At Switchgear, check the conductor fault and supply, then operate the CLOSE handle of power.cb.s4.hull (POWER-SERVICE).'],
          ['Validation or E-ROB-0202: spare refused', 'Stock type and class against the slot class.', 'Use a CL-2 CTL_LINK stock. A CL-1 module fits physically but does not come up on a retrofitted slot.'],
          ['E-ROB-0204 on an exterior slot', 'Which robot took the job.', 'Use service unit A, which carries the exterior tether.'],
          ['Replacement installed but the controller stays unreachable', 'Sector switch and controller supply (CTRL-LINK §4.1).', 'Restore the path; then check verify_controller_link, or press LOOP B · RESTORE CONFIG.'],
          ['Control refused as busy', 'Open Work: another order of this robot is current or queued.', 'Wait, or use STOP if the order is not wanted.'],
          ['Caller timed out', 'Work shows the order still active under the same ID.', 'No action needed; read the order outcome later.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['ROB_SVC'], errors: ['E-ROB-0201', 'E-ROB-0202', 'E-ROB-0203', 'E-ROB-0204', 'E-ROB-0205', 'E-ROB-0206', 'E-ROB-0207', 'E-ROB-0208', 'E-ROB-0209', 'E-ROB-0210', 'E-ROB-0211', 'E-ROB-0212', 'E-ROB-0213', 'E-ROB-0214', 'E-ROB-0215', 'E-STO-0303'] }),
    ],
  });

  man({
    id: 'CONTROL-LINK', rev: 4, title: 'Control-link modules · installation and compatibility', kind: 'service', terminal: 'doc.robotics',
    covers: { equipment: linkSlots().flatMap(([sid]) => [sid, 'mod.link_' + sid.replace(/^.*_/, '')]) },
    sections: [
      { n: '1', h: '§1  Module types', blocks: [
        { t: 'p', text: 'A control-link module has type CTL_LINK. It is plug-in and slot-powered.' },
        { t: 'table', columns: ['Variant', 'Rate', 'Keyed for'], rows: [['CL-1', '2 Mbit/s, legacy', 'Pre-retrofit slots'], ['CL-2', '10 Mbit/s, current', 'All slots fitted after D120']] },
        { t: 'p', text: 'Stock appears under the category "control link" at the Stores terminals. The stock record gives variant, locker, reservation and last test result with its source and date.' },
      ] },
      S(2, 'Service connections', 'A service connection (SLOT<CTL_LINK>) is a sealed plug-in bay on a data harness. The slot takes its network identity from the harness, so a replacement module needs no addressing. The registered slots, their controllers and their locations are listed under Controls in THERM-SERVICE.'),
      S(4, 'Replacement', 'Replacement is a supported robot job (ROBOT-SERVICE §8.3). Human replacement of exterior slots is not supported.'),
      S('4.1', 'Choosing a spare', 'Use a module whose variant matches the slot keying. A recorded passing test shows that the module passed when it was tested; it does not prove its condition now. A module stored in a powered, pressurised locker is preferred to one kept in an exterior cache.'),
      { n: '4.2', h: '§4.2  Compatible modules for retrofitted slots', blocks: [
        { t: 'p', text: 'Retrofitted slots accept CL-2 only. This includes both links of controller B (comms.service_connection_b and comms.service_connection_b2, sector 4 exterior conduit, fitted D140 under WO-3317) and the primary link of each of the other controllers (the Machine Hall 1 controller link bay).' },
        { t: 'list', items: [
          'CL-2 modules are compatible. CL-1 modules physically fit a CL-2 slot but do not come up on its link.',
          'Items of other categories (coolant cartridges, filters) are not control-link modules and are refused as a replacement.',
          'To find candidates, search Stores for "control link" or "CL-2". The record shows compatibility, recorded quantity, reservations, locker, last test and test date. It is a record, not a fresh count, and selecting an item reserves nothing.',
          'A module can also be fabricated at Fabricator A (job CL-2 link module). The new module is not installed until a replacement job installs it.',
        ] },
        { t: 'p', text: 'After replacement the slot reports link up once its sector switch answers. If the path still fails, check the sector switch and the controller supply (CTRL-LINK §4.1).' },
      ] },
    ],
  });

  man({
    id: 'DWG-ROBOT-ROUTE-S4', rev: 3, title: 'Drawing · robot route, Fabrication Hall bay to sector 4 exterior conduit', kind: 'drawing', terminal: 'doc.robotics',
    covers: { equipment: ['robots.service_unit_a', 'bnd.hull_door_4', 'comms.service_connection_b', 'comms.service_connection_b2'] },
    sections: [
      SDocTable(1, 'Route', ['From', 'Via / condition', 'To'], [
        ['Fabrication Hall robot bay', 'Service lift R-5 to the Spares Vault.', 'Locker A, B, C or D for the named stock item; check its current record.'],
        ['Fabrication Hall robot bay', 'Ring lanes 5 → 4 → 3, antispinward (about 2.8 km at 7 m/s); cross gates F1, E2 and E1 via each pedestrian leaf −Y.', 'Hull Service Door 4 near the sector 4/5 boundary.'],
        ['Hull Service Door 4 · bnd.hull_door_4', 'Supply from power.cb.s4.hull; with that breaker open the door stays closed. Exterior conduit rail is limited to 0.5 m/s and requires the unit A tether.', 'comms.service_connection_b (main), then comms.service_connection_b2 (backup, about 1 m farther).'],
        ['Gate E1, E2 or F1 held closed', 'The robot can take the other way around the ring (about 7.8 km) if those gates are open.', 'Sector 4 exterior route; otherwise it waits or reports the route blocked.'],
        ['Service unit B', 'No exterior tether is fitted.', 'It cannot work in the exterior conduit; service unit A is tethered.'],
        ['Fabrication Hall robot bay', 'Ring lanes to the Machine Hall 1 track, then the indoor connection to the controller link bay (no hull door).', 'comms.service_connection_a, comms.service_connection_c and comms.service_connection_d, the primary links of controllers A, C and D.'],
      ]),
    ],
  });

  // ============================================================ MANUALS: operations (doc.ops)
  man({
    id: 'OPS-LANG', rev: 9, title: 'Ops language reference', kind: 'language', terminal: 'doc.ops',
    covers: { errors: ['R-REF-0001', 'R-IF-0002', 'R-CAP-0003'] },
    sections: [
      S(1, 'Source layout', `Ops is the station programming language. Everything the station's software decides is written in it: what a button does, queues and dispatch, sequencing, regulation, retries, recovery and software protections. A source holds one program and ends with END.

  PROCEDURE name              sequence started by a binding, a rule or another program
  RULE name                   automatic trigger: condition, event, schedule (§8)
  BINDING name                what a physical control's event starts (§11)
  CONTROLLER name             program executed at a fixed rate (§12)
  SETTINGS                    typed settings     name : TYPE = value
  STATE                       persistent program state (§10)
  TRIGGER                     rule trigger (§8)
  STEPS                       numbered instructions
  END

Instruction words are upper case. Step numbers (010, 020 …) are supplied by the editor, increase through a revision and never repeat; they identify instructions, they are not jump targets. Continuation lines under an instruction hold one operand each (parameter = value, RESULT, INTO, TIMEOUT). IF … ELSE … ENDIF and EACH … ENDEACH blocks end explicitly. Text after -- or # is a comment.

Every program, binding and controller has a stable identity (for example bind.receiver_b_repair) that does not change when its local name or its source changes. Traces and equipment records use that identity.`, true),
      S(2, 'Declarations and names', `SETTINGS declares named values with a type:

  controller : THM_CTL  = thermal.controller_b
  ack_limit  : DURATION = 90 s

A setting binds a local alias; the alias is not a documentation key. Local names are created by READ … INTO name, by RESULT name on an operation and by LET name = expression. A name must be declared before use and cannot be declared twice. A name set only inside a branch that did not run has no value.`, true),
      S(3, 'References', `Equipment, slots, stock, records, stops, groups and physical controls are named by stable IDs (thermal.controller_b, comms.service_connection_b, stores.locker_c.link_09, records.thermal_loop_b.baseline, transport.spoke_a.stops.garden, comms.receiver_b.repair_button). A reference must be registered aboard and must explicitly declare the type the setting or parameter requires (interface code, SLOT<X>, STOCK<X>, record type, STOP, GROUP, EQUIP, CTL_BUTTON, CTL_SWITCH …). Similar names are not accepted in place of a declared type.

If equipment behind a setting is replaced by a unit that does not declare the setting's interface, the step reports R-TYPE-0002 and nothing is sent.`, true),
      S(4, 'Interfaces, members and arguments', `Each equipment registration declares the interfaces and versions it implements. Only declared members can be used: observations (READ), settings (SET … VALUE), operations and events (§13):

  PROCEDURE swap_service_link

  SETTINGS
    robot         : ROB_SVC         = robots.service_unit_a
    repair_target : SLOT<CTL_LINK>  = comms.service_connection_b
    spare         : STOCK<CTL_LINK> = stores.service_link_module_b

  STEPS
    010  robot.replace_module
           target = repair_target
           replacement = spare
           RESULT job
  END

Arguments use the parameter names of the operation signature, each exactly once. Validation reports undeclared members, members of the wrong kind, unknown, duplicate or missing arguments, incompatible types and invalid enum values, with the step and the manual reference. It does not suggest alternatives. Parameter definitions are read at the documentation terminal that holds the interface manual.

High-level interfaces (THM_CTL, LIFT_CTL, WTR_CTL …) are themselves installed programs built on low-level drive and sensor interfaces (PUMP_DRV, VLV_DRV, LIFT_DRV, TEMP_SENSOR …). Their equipment records name the program that implements them, so a call can be followed down to the actuator command.`, true),
      S(5, 'Quantities and expressions', `Quantities carry a dimension and a unit: 90 s, 20 min, 12 degC, 3.5 L/s, 80 %, 88 kPa, 0.4 m/s. The editor shows them as annotated fields. A value of one dimension is never accepted for another (V-DIM-0140). Units: s min h d · Hz · kPa Pa bar · degC K · L/s L/min m3/h · W kW MW · kWh MWh · g kg t · L m3 · mm m km · m/s · deg · % · uSv/h mSv/h · mSv · lx klx · MB GB · kbit/s Mbit/s · A · V.

Expressions in VALUE, LET, IF and WHEN use + - * /, comparisons, AND OR NOT and four functions: clamp(x, low, high), min(a, b), max(a, b), abs(x). They take plain numbers or quantities of one dimension; a quantity divided by one of the same dimension is a plain number. Dimensions are checked through every expression (V-FN-0145 for a function, V-DIM-0140 otherwise). There are no other functions.`),
      S(6, 'Terminals, capability and physical controls', `A programming terminal shows installed source, unsaved edits and invalid drafts, diagnostics and execution traces for the programs of its subsystem. Its one editing action is Save (§10), for procedures and automatic programs. It has no Run, Execute, Validate or Apply action, no procedure launcher and no command prompt; lists of programs select source for reading and editing. A binding is shown there read-only: Save refuses it with "Edit on Ops tablet (Q) at <control · station · room>", because bindings are edited on the Ops tablet at their control (OPS-TABLET §6, TERMINAL-USE §5).

Work starts in only two ways: a physical control (button, switch, selector, key switch) fires an event that an installed BINDING routes to a program (§11), or an automatic trigger fires: a condition, a schedule, an operation completion or a controller's startup (§8). Programs may start other programs with RUN inside either chain.

A program issues only the members its host and subsystem are authorised for (V-CAP-0160 at Save, R-CAP-0003 at dispatch). Operations and Alternate Operations consoles monitor, show records, traces and contact windows and edit nothing. Operating equipment by hand means using its control panel.`, true),
      S(7, 'Execution, waits and traces', `A run executes on the program's host controller (ctl.*), not on a terminal. Each run has its own ID and trace (step, time, instruction, result, diagnostic) and records its origin: the event, the control or equipment it came from, the binding or trigger, and the revision of every program in the chain. A dead host stops its runs (R-HOST-0001); operations already issued and their physical effects continue.

WAIT handle.flag waits for a reported flag (done, open …). WAIT UNTIL condition waits for an expression. TIMEOUT duration ends the wait with R-WAIT-0001 if nothing was reported in time. A timeout sends nothing to the equipment: the operation keeps its own status and can still complete. A WAIT on an operation that fails ends with the operation's own code (for example E-LINK-0217).

READ returns a sample with source, time and quality. A condition on a stale required reading reports R-SMP-0101; a missing reading R-SMP-0102. The run stops at that step; it does not guess.

RUN name runs another installed procedure with an active revision and waits for it; the child run keeps the parent's origin. LOG text, value writes a line to the trace.

REPORT code with operands device = … and detail = … raises a catalogued diagnostic carrying the run's origin; the run continues. This is how software protections and sequencers written in Ops report their E-codes. In a CONTROLLER a condition that persists is reported once.

The STATE of another program is written program.name (for example link_recovery.attempts): readable in expressions and READ … INTO, writable with SET by a program whose editor has authority over that program. It is program data, not equipment: no operation handle results.`),
      S(8, 'Rules and triggers', `A RULE holds one trigger in its TRIGGER block:

  WHEN condition            condition
    FOR duration            … that has stayed true for the duration
  ON source EVENT           an event of a control, an operation or equipment (§13)
  EVERY duration            periodic
  AT hh:mm                  daily at ship time
  EDGE | LEVEL              EDGE needs a seen change false → true; LEVEL (default) fires while true
  REARM condition           may fire again once the condition holds
  REARM AFTER duration      may fire again the duration after its last start
  REPEAT IGNORE|BUSY|QUEUE|CANCEL   what a firing does while the rule's run is active (§14)

Without REARM a LEVEL rule rearms when its condition is false again, so it fires once per episode and a condition that stays true does not start a job every evaluation; REARM AFTER counts from the rule's last start. Without REPEAT a rule is not evaluated while its own run is active; a LEVEL rule with REPEAT IGNORE stays armed while its run is active, so it fires again once the run has ended and the condition still holds. Top-level lines ON source EVENT RUN procedure [REPEAT policy], before a program's header or after its END, are the short form of an event trigger. Rules track elapsed world time; there are no busy loops. Stale or missing required readings produce a diagnostic, not a confident evaluation.

A rule that only starts one procedure may be written short: its trigger lines, then RUN procedure with operand lines name = expression, then END, without a STEPS section:

  RULE evening_fountains
    AT 19:30
    REPEAT IGNORE
    RUN pump_group_service
      pumps = water.fountains
      running = TRUE
  END

The canonical text shows it as STEPS 010 RUN …; a rule with both RUN and STEPS is rejected (V-RULE-0190).

A rule installed or saved while its condition is already true is evaluated at its next scheduled evaluation: a LEVEL rule may then fire at once; an EDGE rule waits for the condition to become false and true again. Saving never counts as the event itself (§10).`, true),
      S(9, 'Interpreter limits', `Limits protect the console software, not the ship:
  source text        20 000 characters      steps per source     200
  block nesting      6                      EACH group members   64
  RUN call depth     4                      settings             40
  state values       16                     instructions per run per tick 32
  trace lines kept   240                    runs kept            60
  controller rate    up to 4 Hz             controller steps per period  32
  queued starts      8 per binding or rule
A run that exceeds a limit stops with a diagnostic. Its already issued operations continue.`, true),
      S(10, 'Saving revisions and program state', `Save checks the draft (syntax, quantities, references, interfaces, capability, limits, live-state compatibility) and, if it passes, installs it on the host controller at the next interpreter boundary. Nothing else is needed. If it fails, the installed revision keeps running and the draft is kept with its diagnostic reference; leaving the terminal keeps unfinished drafts too.

Installation retires the old revision's unissued instructions. Issued operations keep their IDs and continue; controller STATE, operation handles, trigger history and event subscriptions of compatible programs carry over. Saving again never repeats an operation already running.

Saving is not an invocation. It does not run a procedure, does not replay a past button press, does not count as a controller startup and does not restart finished work. A new binding waits for the next press. A running CONTROLLER uses the new revision from its next period, so saving a regulation change can change physical outputs within a second: the editor says so before you save.

STATE holds small persistent values that survive across runs (for example a counter, an integral term or the time of the last action). If a new revision changes a STATE declaration so that the stored value cannot carry over, the source must say so in a MIGRATION section:

  MIGRATION
    INITIALISE attempts       re-initialise this value once, for this change
    END RUNS                  end executions that cannot continue (issued work continues)

Save checks it (V-STATE-0195, V-STATE-0196 otherwise) and records the initialisation in the trace; saving the same text again never resets it again, and saving unchanged text changes nothing. Initialising program state does not reset any equipment. Resuming a saved session restores revisions, drafts, state and trigger history without firing anything.`, true),
      S(11, 'Bindings and physical controls', `A BINDING connects one event of one physical control to a program entry point:

  BINDING receiver_b_repair_button
    ON      comms.receiver_b.repair_button PRESSED
    RUN     replace_service_link
              slot = comms.service_connection_b
              spare = stores.service_link_module_b
    REPEAT  BUSY
  END

ON names the control's stable ID and one of its declared events (PRESSED, RELEASED, ON, OFF, SELECTED); ON GROUP group EVENT listens to every member. RUN names the receiving procedure; operand lines under it (name = value) set that procedure's settings of the same name for this binding only (its entry-point contract, V-ARG-0125). event.source, event.name, event.time and the payload fields (event.value of a selector) may be used as operand values. A text ID may be given for a reference, GROUP or handle setting (for example job : OP<MOD_SWAP> = NONE); it is checked when the run starts:

  RUN     lift_landing_request
            lift = transport.spoke_a
            stop = transport.spoke_a.stops.deck

REPEAT says what a press does while the program is still running (§14; default BUSY). Bindings are installed source like any program: shown and traced at the programming terminal of their subsystem, but edited and saved on the Ops tablet at their control (OPS-TABLET §6). A binding runs on its host controller with that subsystem's authority (V-CAP-0160); its host must operate and reach the receiver's host (V-BIND-0201), and it does nothing while its host, the control's supply or the connection is down. An event the control does not declare is refused (V-EVT-0200). Rebinding a control changes what the control does, not what it is: it cannot give the control new capabilities.

Each control's equipment record (information terminals, INSPECT) lists its events, the bindings installed on it with their revisions, its host controller, the receiving programs and the programming and documentation terminals concerned.`, true),
      S(12, 'Controllers and regulation', `A CONTROLLER is executed by its host at a fixed rate:

  CONTROLLER pump_regulation
    RATE    4 Hz
    SETTINGS
      pump      : PUMP_DRV    = thermal.pump_b.drive
      outlet    : TEMP_SENSOR = thermal.loop_b.outlet_sensor
      setpoint  : TEMPERATURE = 16 degC
      gain      : NUM         = 0.08
    STEPS
      010  READ outlet.value INTO t
      020  SET  pump.drive_request
             VALUE clamp(0.35 + gain * ((t - setpoint) / 1 K), 0, 1) * 100 %
  END

A quantity enters arithmetic with plain numbers only after division by its unit ((t - setpoint) / 1 K is a NUM); a FRACTION setting takes a percentage (V-QTY-0010).

RATE (n Hz, at most 4 Hz, or a period such as RATE 5 s) stands right after the header (V-CTL-0211). Each period runs STEPS once from the top while the host operates; WAIT, RUN and INSPECT are not allowed (V-CTL-0210). A cycle that fails raises one diagnostic and holds the outputs it last wrote. The drive request is what the software asks for: the motor still accelerates with its real torque and inertia, a valve still travels at its real stroke speed, and a relief valve or fuse still acts on its own. Changing a gain, a limit or a software trip changes the ship's behaviour immediately after Save. The installed revision is the one executed: the host may compile it for speed, but a Save always changes what it executes.`, true),
      S(13, 'Events and origins', `Events are catalogue members of kind event with a typed payload:
  PRESSED, RELEASED             push buttons
  ON, OFF                       switches and key switches
  SELECTED(value)               selectors
  DONE, FAILED                  operation completion (payload: operation ID, result)
  STARTUP                       controller start after a supply interruption
  sensor edges and schedules    as declared by each interface manual

Operation completion is fired by the host as <device>.<operation> DONE|FAILED and <device> DONE|FAILED (any operation). <equipment> STARTUP marks an actual start after a loss of supply or host; it is never fired by a Save, a resumed session or the first sight of a running controller.

An event reaches only the bindings and ON triggers installed for its source. Each run it starts records its origin: event, name, source, binding or trigger, revision, program and parent run. The trace shows the whole chain: event, binding, program, controller, actuator command.`, true),
      S(14, 'Repetition and interruption', `A binding or rule declares what happens when its event repeats while the work it started is still active:
  IGNORE    the new event is dropped (logged in the binding's history)
  BUSY      the new event is refused and the trace reports busy (default for bindings)
  QUEUE     the new event waits and starts when the active run ends (up to 8 waiting; then busy, R-RUN-0006)
  CANCEL    the new event ends the active run (R-RUN-0005) and starts nothing

Only an execution with the same operands counts as a repeat: two lifts may request at once, the same button pressed twice meets the policy. CANCEL ends the program, not the machinery: operations already issued continue.

Stopping physical work always has its own path: a program bound to a stop control, or an automatic condition, which issues the equipment's own stop or cancel operation. Closing the editor, a WAIT timeout, saving new source or losing a terminal connection stops nothing. Software protections are editable; mechanical protections and physical limits keep acting as built.`),
      S(15, 'Plans', `A saved program has a plan: the ordered list of operations it will issue, with its trigger and its arguments, taken from the saved text and the revisions it depends on. The plan names the program revision. It is not a record of what ran.\n\nA plan is resolved when it is triggered. AT and EVERY give a next start time. WHEN, EDGE, LEVEL and a binding give no time: the plan shows unknown, resolved when triggered. A value that is only known at run time stays unknown; the plan does not guess it. A saved plan is stale when the program or a dependency has a newer revision.`),
    ],
  });

  man({
    id: 'ERR-GUIDE', rev: 3, title: 'Diagnostic codes · how to read the failure catalogue', kind: 'errors', terminal: 'doc.ops',
    covers: { errors: ['E-LINK-0217', 'R-REF-0001', 'R-IF-0002', 'R-CAP-0003', 'R-DEV-0009'] },
    sections: [
      S(1, 'Code structure', 'V-xxx-nnnn   validation (source representation, references, types)\nR-xxx-nnnn   runtime (interpreter, dispatch)\nE-xxx-nnnn   equipment or link layer report\n\nxxx names the reporting subsystem: LINK controller link layer, THM thermal, PWR power, ATM atmosphere, BND boundaries, WTR water, LGT lighting, BIO biosphere, RAD radiation, ROB robots, STO stores, FAB fabrication, COM comms, NET network, REC records, DCK docking, FLT flight, PLN planning, SCI science, EVT environment, LFT lifts.', true),
      S(2, 'What a code tells you', 'A code is a catalogue entry for a reported condition, not an incident number. The same condition always carries the same code; each occurrence has its own diagnostic ID, time, run and step. The catalogue text describes what the reporting unit observed. It lists possible causes but does not choose one.'),
      S(3, 'Following a code', 'Each entry lists manual references (e.g. CTRL-LINK §4.2). The shared index at this terminal names the documentation terminal that holds each manual. Specialist programming terminals do not show manuals.'),
      S(4, 'E-LINK-0217', 'Acknowledgement unavailable. See CTRL-LINK §4.2 at the Thermal plant documentation terminal (Machine Hall 1). The most common single code on the ship; it is reported for unpowered targets, damaged link hardware and network outages alike.'),
      S(5, 'R-CAP-0003', 'The program or binding lacks authority for the member: its host and subsystem do not cover that equipment. Rebinding a control to another subsystem\'s procedure does not lend it that subsystem\'s authority. Edit the program at the terminal of the subsystem that owns the equipment (OPS-LANG §6, §11).'),
      S(6, 'Several codes from one event', `A single physical event can produce codes in several subsystems within seconds. Each is reported by a different unit and says only what that unit saw. Read them by reporter and time; do not assume they share one cause, and do not assume they do not.

  E-EVT-0501  hull acoustic network: an impact signature in a hull zone, with an energy estimate. It does not list damaged equipment.
  E-PWR-0101  breaker trip unit: fault current on a circuit. It does not say where on the circuit.
  E-THM-0205  thermal controller: restarted on its stored default configuration after a supply interruption.
  E-LINK-0217 link layer: no acknowledgement from the target over any path (CTRL-LINK §4.2).
  E-ROB-0205  robot: route obstructed (a door that does not open, a blocked segment). E-ROB-0210: no route at all.
  E-COM-0603  receiver: reception inhibited by its software temperature trip. E-COM-0607: the front-end hardware cut-out acted.
  E-REC-0701  record service: a record store is unreachable. E-REC-0703: every copy of a record is gone.

Later codes can be consequences of earlier ones, or of what was done afterwards. The trace of each run shows which instruction met which code.`),
    ],
  });

  // Note: §12 physical controls: one manual for the four control interfaces (catalogue manual 'CTL-PANEL'); R-EV-0004/0005 refer to §2/§3.
  man({
    id: 'CTL-PANEL', rev: 3, title: 'Physical controls · buttons, switches, selectors and key switches', kind: 'interface', terminal: 'doc.ops',
    covers: { interfaces: ['CTL_BUTTON@1', 'CTL_SWITCH@1', 'CTL_SELECTOR@1', 'CTL_KEY@1'], errors: ['R-EV-0004', 'R-EV-0005'] },
    sections: [
      S(1, 'Purpose', `Every manually started piece of station work begins at a physical control: a lift landing button, a receiver REPAIR button, a pump service switch, a scene selector, a vent key switch. A control is equipment with a stable ID, a label, a host controller and a supply. Its contacts fire events; the installed bindings decide what happens (OPS-LANG §11). The control itself decides nothing.

  CTL_BUTTON v1     momentary push-button            PRESSED, RELEASED
  CTL_SWITCH v1     two-position maintained switch   ON, OFF
  CTL_SELECTOR v1   rotary selector with detents     SELECTED(value)
  CTL_KEY v1        two-position keyed switch        ON, OFF`, true),
      S(2, 'Events', `PRESSED fires when a button's contact closes, RELEASED when it opens again. A switch or key switch fires ON or OFF once per change of position; a selector fires SELECTED with the label of the detent it now rests on (payload value, TEXT). Turning a selector to the detent it is already on fires nothing.

Observations: pressed (buttons), position, powered, last_event.

An event reaches its bindings only if the control has supply and a working connection to its host controller. Otherwise it is recorded as undelivered and nothing runs: a dark panel is a dead panel. An event name the control does not declare is refused with R-EV-0004 and delivered to no one.`),
      S(3, 'Bindings and cascades', `A binding names one control event and the program entry point it starts:

  BINDING receiver_b_repair_button
    ON      comms.receiver_b.repair_button PRESSED
    RUN     replace_service_link
              slot = comms.service_connection_b
              spare = stores.service_link_module_b
    REPEAT  BUSY
  END

A control may carry several bindings; each runs on its program's host with that subsystem's authority. Rebinding a control changes what it starts, never what it is or what it may reach (OPS-LANG §11, R-CAP-0003).

Programs may themselves cause events (an operation completing, a controller starting). A chain of events started by events is followed up to 16 levels; deeper cascades are refused with R-EV-0005, usually a binding that re-triggers its own source.`, true),
      S(4, 'Control records', `Each control has a consultable record at information terminals and through INSPECT at programming terminals: its ID, label and location, its events, the bindings installed on it with their revisions, the host controller and its supply and connection state, the receiving programs, the programming terminal whose authority covers its bindings and the documentation terminal for its equipment. The record also lists the last events with their delivery result. The Ops tablet shows the same record at the aimed control, operates the control and edits its bindings (OPS-TABLET).

The trace of every run started from a control begins with the event, the control ID, the binding and its revision.`),
      S(5, 'Repeated presses and stopping work', `What a second press does while work is still running is written in the binding (REPEAT, OPS-LANG §14): ignore it, report busy, queue one more run, or end the running program (issued work continues). A control labelled STOP is an ordinary control bound to a program that issues the equipment's own stop or cancel operation. Walking away from a panel, closing an editor or a WAIT timeout stops nothing.`),
      S(6, 'Placement', `Controls for work that is started often sit beside the machinery or beside the programming terminal of the subsystem, so a binding changed on the Ops tablet can be tried at the same place. The station has no generic launch panel: each control belongs to one piece of equipment or one documented service task.`),
    ],
  });

  // ============================================================ MANUALS: power (doc.power)
  ifMan('LGT_CTL', {
    title: 'Lighting control interface', terminal: 'doc.power', equipment: ['lighting.ring_s1', 'lighting.core', 'lighting.garden', 'lighting.crop_bays', 'lighting.spokes'],
    purpose: `LGT_CTL is an area lighting controller: ring sectors (lighting.ring_s1 … s6), home core, garden night lighting, crop bays and spokes.`,
    operation: `Ring and garden daylight arrive by mirror; artificial light makes up the rest by schedule. ship_day: daylight make-up by day, night level at ship night. always, night_only, crop_16h, crop_12h, off. Crop schedules: CROP-LIGHT at the Garden documentation terminal.`,
    params: `level (FRACTION): output at full schedule demand. schedule (ENUM ship_day/always/night_only/crop_16h/crop_12h/off). illuminance (ILLUMINANCE, natural plus artificial at the reference sensor), power (POWER): observations.`,
    example: `SET lighting.crop_bays.schedule VALUE crop_12h\nREAD lighting.crop_bays.power INTO lamps`,
    prereq: `Lighting circuit energised.`,
    effects: `Lighting is a real electrical and heat load: the crop bays draw about 420 kW at full schedule.`,
    completion: `Settings complete on acceptance.`,
    errors: `E-LGT-0601, E-LGT-0602 (POWER-SERVICE §3, GARDEN-CARE §2).`,
  });

  ifMan('PWR_GEN', {
    title: 'Generation interface', terminal: 'doc.power', equipment: ['power.pv.s1', 'power.pv.s4', 'power.fuel_cell'],
    purpose: `PWR_GEN covers the photovoltaic drum sections on the outer hull (power.pv.s1 … s5, about 2 MW each in full sun) and the regenerative fuel cell (power.fuel_cell, 2.4 MW, 24 MWh of reactants).`,
    operation: `PV output follows illumination: zero in eclipse, reduced where sections are damaged. The fuel cell runs in auto when generation falls short of load, or on/off as set; reactants are regenerated by electrolysis from surplus sunlight power.`,
    params: `output (POWER), condition (FRACTION), reactant (FRACTION, fuel cell only): observations. mode (ENUM auto/on/off): fuel cell only; ignored by PV sections.`,
    example: `Read-only lookups at a Power programming terminal:\n\n  READ power.pv.s4.output\n  READ power.fuel_cell.reactant\n  SET power.fuel_cell.mode VALUE auto`,
    prereq: `None for reading.`,
    effects: `Fuel cell mode on consumes reactants whether or not the load needs them.`,
    completion: `Settings complete on acceptance.`,
    errors: `E-PWR-* codes. POWER-SERVICE §4.`,
  });

  ifMan('PWR_CTL', {
    title: 'Power management interface', terminal: 'doc.power', equipment: ['ctl.power'],
    purpose: `PWR_CTL is the source-selection and load-shedding function of the power host ctl.power.`,
    operation: `mode reports SUN (generation carries the load), ECLIPSE (storage and fuel cell carry it), SHED (priority loads shed) or COLLAPSE (buses cannot be held). Shedding removes priority 4 first, then 3 and 2; priority 1 (life support, thermal pumps, Ops consoles, record stores) is shed last.`,
    params: `mode, generation, load, shed_level (lowest priority still supplied; 4 = nothing shed): observations.\nshed_soc (FRACTION): storage charge below which priority-4 loads are shed.\nfc_mode (ENUM auto/on/off): fuel-cell source selection.`,
    example: `READ ctl.power.mode INTO mode\nREAD ctl.power.shed_level INTO shed`,
    prereq: `ctl.power running.`,
    effects: `A higher shed_soc sheds habitat and convenience loads earlier and saves storage for priority loads.`,
    completion: `Settings complete on acceptance.`,
    errors: `E-PWR-0104 … E-PWR-0107 (POWER-SERVICE §5).`,
  });

  ifMan('CTL_HOST', {
    title: 'Controller host interface', terminal: 'doc.ops', equipment: ['ctl.thermal', 'ctl.power', 'ctl.lifesupport', 'ctl.water', 'ctl.garden', 'ctl.lighting'],
    purpose: `CTL_HOST is the supervisory computer that hosts installed routines and rules for a subsystem (ctl.thermal, ctl.power, ctl.lifesupport, ctl.water, ctl.garden, ctl.lighting and others).`,
    operation: `A host has a UPS hold-up battery. On supply loss it runs on the UPS (status ups) until the battery is exhausted, then stops (down): its programs stop with R-HOST-0001; operations already issued continue at the field equipment. When supply returns the host restarts and its rules resume from their stored state.`,
    params: `status (ENUM running/ups/down), ups (FRACTION): observations.`,
    example: `READ ctl.thermal.status INTO host\nREAD ctl.thermal.ups INTO holdup`,
    prereq: `None for reading.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `R-HOST-0001 (OPS-LANG §7). CTRL-LINK §4.2 for paths from a host to its equipment.`,
  });

  ifMan('ATM_MON', {
    title: 'Atmosphere monitor interface', terminal: 'doc.lifesupport', equipment: ['atm.ring.s1', 'atm.ring.s4', 'atm.garden', 'atm.home_core', 'atm.lock.hull_4'],
    purpose: `ATM_MON is a compartment sensor post: one per isolatable compartment (ring sectors atm.ring.s1 … s6, spoke lobbies, spokes, garden, home core, spindle, hull locks).`,
    operation: `Posts measure continuously and report with source and time. dose_rate on a sensor post is an area estimate; the radiation monitors (RAD_MON) are the reference instruments.`,
    params: `pressure, o2, ppo2, co2, humidity, temperature, dose_rate: observations.\nTrace contaminants: co (carbon monoxide, ppm), nh3 (ammonia, ppm), smoke (optical density per metre; 0 clear, 0.1 hazy, above 0.5 dense). Exposure limits: FIRE-SAFETY §4.`,
    example: `READ atm.ring.s4.pressure INTO p\nREAD atm.home_core.co2 INTO co2\nREAD atm.garden.ppo2 INTO ppo2`,
    prereq: `Post powered.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-ATM-* (ECLSS-SERVICE §4).`,
  });

  ifMan('ATM_STORE', {
    title: 'Gas store interface', terminal: 'doc.lifesupport', equipment: ['lss.n2_store', 'lss.o2_store', 'lss.co2_bank'],
    purpose: `ATM_STORE reports makeup gas stores (lss.n2_store, lss.o2_store) and the carbon bank (lss.co2_bank) that returns CO2 to the garden.`,
    operation: `Nitrogen is lost through seal leakage (about 4 t of air per day for the whole envelope) and airlock cycles; it is not regenerated aboard. Oxygen comes from the garden and electrolysis.`,
    params: `inventory (MASS), level (FRACTION): observations.`,
    example: `READ lss.n2_store.inventory INTO n2`,
    prereq: `None.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-ATM-* (ECLSS-SERVICE §4).`,
  });

  ifMan('RAD_REF', {
    title: 'Refuge control interface', terminal: 'doc.lifesupport', equipment: ['rad.refuge.home_core'], 
    purpose: `RAD_REF controls the Home Core refuge services (Haven A): shield door, local air on backup ECLSS, lighting.`,
    operation: `mode shelter closes the shield door, moves local air to the backup unit and switches refuge lighting on. mode normal returns them. The routine storm_shelter_prep sets shelter when env.solar_monitor reports a proton event.`,
    params: `mode (ENUM normal/shelter). sealed (BOOL), dose_rate (DOSE_RATE): observations.`,
    example: `SET rad.refuge.home_core.mode VALUE shelter\nREAD rad.refuge.home_core.sealed INTO sealed`,
    prereq: `Shield door drive powered.`,
    effects: `The closed shield door blocks the route into Haven A until opened.`,
    completion: `Settings complete on acceptance; sealed follows when the door has closed.`,
    errors: `E-RAD-* (RAD-REFUGE §2).`,
  });

  ifMan('WTR_TANK', {
    title: 'Water tank interface', terminal: 'doc.water', equipment: ['water.potable', 'water.grey', 'water.condensate', 'water.reservoir', 'water.reserve'],
    purpose: `WTR_TANK reports a water tank level: potable, grey, condensate, the garden reservoir and the reserve.`,
    operation: `Levels change only with real flows: irrigation draw, return, condensation, treatment and transfers.`,
    params: `level (VOLUME), fill (FRACTION): observations.`,
    example: `READ water.reservoir.level INTO reservoir\nREAD water.reserve.fill INTO reserve`,
    prereq: `Level sensor powered.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-WTR-* (WATER-SERVICE §3).`,
  });

  ifMan('WTR_VLV', {
    title: 'Water valve interface', terminal: 'doc.water', equipment: ['water.treatment', 'water.mast_00'],
    purpose: `WTR_VLV covers the misting mast valves (water.mast_00 … 11) and the treatment unit (water.treatment).`,
    operation: `A mast delivers mist when its valve is enabled and the misting schedule calls for it. Disabling the treatment unit stops water recovery; grey water accumulates.`,
    params: `enabled (BOOL). flow (FLOW): observation.`,
    example: `SET water.mast_03.enabled VALUE FALSE\nREAD water.treatment.flow INTO treated`,
    prereq: `Water circuit supply.`,
    effects: `Masts wet paths and foliage in their sector of the garden.`,
    completion: `Settings complete on acceptance.`,
    errors: `E-WTR-* (WATER-SERVICE §3).`,
  });

  ifMan('OPT_CTL', {
    title: 'Motorised optics interface', terminal: 'doc.power', equipment: ['optics.primary_mirror', 'optics.ring_mirror', 'optics.shutters_s4'],
    purpose: `OPT_CTL covers motorised optics: the despun primary mirror above the +Y pole, the ring solar mirror strip and the debris shutters of each sector (optics.shutters_s1 … s6).`,
    operation: `Mirrors track in mode schedule, deliver full light in open and turn edge-on in park. Shutters deploy over the glazing in deploy. The fixed sun louvers have no drive and do not implement this interface (OPT_FIXED).`,
    params: `mode (ENUM schedule/open/park/deploy). delivered (FRACTION: sunlight delivered, or glazing covered for shutters), pointing_error (ANGLE), condition (FRACTION): observations.`,
    example: `SET optics.shutters_s4.mode VALUE deploy\nREAD optics.ring_mirror.delivered INTO light`,
    prereq: `Drive supply on the lighting circuit.`,
    effects: `Parking mirrors darkens the ring and garden and cools them; deploying shutters blocks the view and some debris.`,
    completion: `Settings complete on acceptance; position follows the drive.`,
    errors: `E-LGT-* (GARDEN-CARE §2).`,
  });

  ifMan('OPT_FIXED', {
    title: 'Fixed optics record', terminal: 'doc.power', equipment: ['optics.louvers'],
    purpose: `OPT_FIXED records passive optics without actuators: the angular-selective sun louvers over the vault and the +Y side glass (optics.louvers).`,
    operation: `The louvers pass the mirror light arriving from −Y and block direct sun from +Y. They cannot be moved by any command. Their condition is surveyed, not controlled.`,
    params: `condition (FRACTION): surveyed condition.`,
    example: `READ optics.louvers.condition INTO louvers`,
    prereq: `None.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `None specific.`,
  });

  ifMan('GRD_CTL', {
    title: 'Garden care interface', terminal: 'doc.garden', equipment: ['garden.biome', 'garden.crop_bays'],
    purpose: `GRD_CTL reports biosphere condition and selects the care routine for the garden (garden.biome) and the crop bays (garden.crop_bays).`,
    operation: `health is an aggregate plant health index. stress names the dominant stress factor: none, light, water, air, temperature or care. Biological effects accumulate over days, not minutes. Care robots follow care_routine.`,
    params: `health, soil_moisture, dli (daily light integral, mol/m2/d), stress: observations. care_routine (ENUM standard/reduced/off).`,
    example: `READ garden.biome.stress INTO stress\nREAD garden.crop_bays.dli INTO dli`,
    prereq: `Garden sensors and care robots powered.`,
    effects: `reduced or off care lets weeds, pests and pruning debts accumulate.`,
    completion: `Settings complete on acceptance.`,
    errors: `E-BIO-0701, E-BIO-0702 (GARDEN-CARE §2).`,
  });

  man({
    id: 'POWER-SERVICE', rev: 10, title: 'Power distribution service manual', kind: 'service', terminal: 'doc.power', canonical: true,
    covers: { interfaces: ['PWR_BUS@1', 'PWR_STORE@1', 'PWR_CB@1', 'PWR_CABLE@1'], equipment: ['power.cb.s4.hull', 'power.cable.s4.hull', 'bnd.hull_door_4'] },
    legacy: { '1': 'operation', '2': 'operation.loads', '3': 'troubleshooting.tripped-breakers', '4': 'eclipse', '5': 'load-shedding', '6': 'troubleshooting.transients' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Operate the power distribution: sector buses, circuit breakers and transfer switches, including the hull-service circuit power.circuit.s4.hull that feeds the robot airlock of hull service door 4.' },
        { t: 'h', n: 'architecture', text: 'Supply and distribution' },
        { t: 'p', text: 'Supply comes from the photovoltaic drum on the outer hull (sections power.pv.s1 to s5), two battery strings (power.store_a, power.store_b) and the regenerative fuel cell (power.fuel_cell). The reactor on the spindle boom is held at standby and does not feed the ring buses in this configuration.' },
        { t: 'p', text: 'Distribution uses 6 kV DC sector buses power.bus.s1 to s6 in the lower hull, the hub bus power.bus.garden and the spoke bus power.bus.spokes. Each bus has a main breaker (power.cb.<bus>.main) and a tie feeder to its neighbour (power.cb.<bus>.tie), so a fault is limited to one 60° sector. Circuits and buses are listed in PWR-DIST.' },
        { t: 'h', n: 'loads', text: 'Loads' },
        { t: 'p', text: 'The largest continuous loads are ECLSS and water recovery, grow and crop lighting, thermal loop pumps, data halls and lift machines. The ship was sized for 30 crew; habitat loads now draw only what their still-running schedules switch on.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Breaker state', 'READ the breaker state and trip_count at the Power programming terminal in Switchgear & Storage.', 'tripped or open.'],
          ['Conductor fault', 'READ power.cable.s4.hull.fault (condition and insulation of the same conductor).', 'A persistent fault: closing retrips the breaker (E-PWR-0102).'],
          ['Supply to the breaker', 'READ the voltage of the feeding bus, power.bus.s4 for the hull circuit.', 'Bus not energised (E-PWR-0103); closing has no effect.'],
          ['What is downstream', 'The circuit and its loads in DWG-PWR-S4.', 'Loads stay unpowered while the breaker is open.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'Every breaker has a CLOSE and an OPEN pushbutton on its front, on the switchboard panel of its bus in Switchgear & Storage. Both run the installed procedures breaker_close and breaker_open through bindings. A transfer switch has a source selector for the circuits that have an alternate route.' },
        { t: 'h', n: 'hull-circuit', text: 'Hull-service circuit' },
        { t: 'table', columns: ['Item', 'Role'], rows: [
          ['power.cb.s4.hull', 'Breaker of circuit power.circuit.s4.hull.'],
          ['power.cable.s4.hull', 'Conductor of that circuit, in the exterior conduit (exposure zone ext.ring.s4).'],
          ['power.cb.s4.hull.close_button', 'Physical CLOSE handle (legend HULL, CLOSE) on the Switchboard S4 panel in Switchgear & Storage.'],
          ['bnd.hull_door_4', 'Robot airlock of hull service door 4. Its hatches, valves and depress pump are fed from this breaker. With the breaker open they hold their last positions (closed) and the robot route is blocked.'],
          ['Conduit lights and heater strip', 'Also fed from this breaker.'],
          ['power.circuit.s4.hull source selector', 'Chooses the bus feeding the circuit: its normal bus s4 or the adjacent bus s3.'],
        ] },
        { t: 'p', text: 'Hull service circuits do not reclose automatically. A hull fault may involve exterior damage, so the reclose is a deliberate action. The same applies to power.cb.s6.hull for hull access 6.' },
        { t: 'h', n: 'breakers', text: 'Breakers' },
        { t: 'p', text: 'A breaker is a motor-operated DC breaker with a physical trip unit that acts on overcurrent and fault current; it is not configurable. A tripped breaker stays open until closed again, and hull service breakers never reclose on their own. Closing onto a persisting fault trips again and increments trip_count. close() completes in about 0.5 s (close.done) or fails when the breaker trips again. The priority setting (0 to 4) orders the circuit behind a breaker for load shedding by ctl.power: 1 essential, 4 deferrable, 0 leaves each load on its own priority; feeder breakers (main, tie) carry no circuit priority (E-PWR-0104). Opening a breaker removes supply: doors on the circuit hold position and heaters stop.' },
        { t: 'example', text: 'PROCEDURE reclose_hull_s4\n\nSETTINGS\n  breaker : PWR_CB = power.cb.s4.hull\n\nSTEPS\n  010  READ breaker.state INTO position\n\n  020  IF position = "tripped"\n  030    breaker.close\n           RESULT reclose\n  040    WAIT  reclose.done\n           TIMEOUT 10 s\n       ENDIF\nEND' },
        { t: 'h', n: 'buses', text: 'Buses and circuits' },
        { t: 'p', text: 'Each bus feeds switchable circuits (power.circuit.<bus>.<name>: main, control, thermal, eclss, boundaries, water, lighting, garden, hull, transport, belts, aux as fitted). Every circuit has its own breaker (power.cb.<bus>.<name>) and a motor-operated transfer switch that ties it to its normal bus or an adjacent bus through that bus\'s tie feeder (power.cb.<bus>.tie). Voltage is 6 kV DC nominal. A bus without supply reads energised FALSE; a stale reading means the meter path is lost, not that the bus is dead. assign_circuit takes a circuit ID from the one-line drawing (PWR-DIST §2, DWG-PWR-S4) and a source that is its normal bus or an adjacent sector bus; the transfer takes about 8 s (move.done) and an interlock refusal reports E-PWR-0104. Moving a circuit does not close its breaker (a tripped breaker stays tripped on the new source) and adds its load to the new source, which sheds by priority if overloaded.' },
        // Note: C-031: the belts circuit priority is read from H.C.BELT, the same value the belt loads attach with.
        { t: 'p', text: 'The belts circuit power.circuit.<bus>.belts of each sector bus feeds the middle-lane belt units of that sector through its breaker power.cb.<bus>.belts (power.cb.s<N>.belts on sector bus N). It is a deferrable load at shed priority ' + H.C.BELT.priority + ', shed first; a shed or opened belts breaker stops the belts by their spring brakes and nothing else (BELT-SERVICE).' },
        { t: 'h', n: 'storage', text: 'Storage' },
        { t: 'p', text: 'Two battery strings in Switchgear & Storage (power.store_a, power.store_b) hold 6 000 kWh each; charge up to 1 600 kW, discharge up to 4 200 kW each. In sunlight the photovoltaic drum carries the load and charges storage up to charge_limit (recommended 80 to 95 %; a higher limit draws more power in sunlight). priority (1 first) decides which string carries the eclipse. Settings complete on acceptance; charge follows the actual energy flow. String contactors must be closed and cell temperature within the string monitor\'s limits.' },
        { t: 'h', n: 'conductors', text: 'Conductors' },
        { t: 'p', text: 'The insulation monitor of an exposed hull service conductor (power.cable.s4.hull, power.cable.s6.hull) measures leakage to structure and reports condition, insulation (fraction of new) and fault. It is powered from the station battery. A conductor damaged by impact may show reduced insulation or a persistent fault, and a breaker reclosed onto it trips again. Check READ power.cable.s4.hull.fault before closing.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'reclose', text: 'Reclose a tripped breaker' },
        { t: 'steps', items: [
          'At the Power programming terminal, read the breaker state and trip_count.',
          'Read the conductor fault and the bus supply before closing. For the hull circuit read power.cable.s4.hull.fault and the voltage of power.bus.s4. If the conductor reports a persistent fault, do not close: the breaker retrips (E-PWR-0102) and the fault remains.',
          'Leave the terminal. At the Switchboard S4 panel in Switchgear & Storage, operate CLOSE for power.cb.s4.hull. The installed breaker program acts.',
          'Read the result. If the breaker holds closed, the airlock bnd.hull_door_4 reports restored supply (READ bnd.hull_door_4.blocked). If it retrips, read the real fault. Nothing recloses it automatically.',
        ] },
        { t: 'p', text: 'A single trip after a transient (supply dip, a discharge on the hull, a debris strike on a conductor) is normally cleared by one reclose. Reclosing power does not repair a data link: a damaged control-link module still needs the robot (ROBOT-SERVICE).' },
        { t: 'h', n: 'transfer', text: 'Move a circuit to another bus' },
        { t: 'p', text: 'If the breaker trips again the fault persists. Move loads to another circuit with PWR_BUS.assign_circuit, or operate the source selector, only if the faulted conductor lies outside the section being moved.' },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'Opening a breaker (OPEN pushbutton) shows in Work as a breaker press. Its detail lists the condition Supply breaker closed with the state read from the breaker, the equipment the circuit supplies, and the CLOSE pushbutton that restores it with its location. A terminal that lost its path to the breaker shows the condition as Unknown; the CLOSE location is still named.' },
        { t: 'p', text: 'Closing a breaker is quick (a charged spring, about half a second) and its operation reports done when the breaker is closed and holding, or failed if it retrips on a persisting fault. Leaving the terminal does not matter. Follow the result at the breaker lamp, the state reading and the work order.' },
        { t: 'p', text: 'A fault on a hull conductor produces a short voltage sag on its sector bus. Controllers on that bus without their own hold-up capacitors brown out and restart on their stored default configurations (for example thermal.controller_b, THERM-SERVICE §6).' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'The breaker reads closed and trip_count has not increased after the close.',
          'The downstream loads are powered. For the hull circuit, the airlock bnd.hull_door_4 no longer reports an unpowered drive (E-BND-0403 clear).',
          'Robot passage depends on more than supply: the pressure cycle and the route are separate (ROBOT-SERVICE).',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'h', n: 'tripped-breakers', text: 'Tripped breakers' },
        { t: 'table', columns: ['Observed symptom', 'Check', 'Physical remedy'], rows: [
          ['Breaker tripped once (E-PWR-0101)', 'trip_count, conductor fault, bus supply.', 'One reclose with CLOSE if the conductor is sound.'],
          ['Breaker retrips on close (E-PWR-0102)', 'Conductor fault and insulation.', 'Leave it open. Move loads to another circuit only if the fault lies outside the moved section.'],
          ['Bus not energised (E-PWR-0103)', 'Feeder breakers and generation or storage.', 'Restore the feeder or the supply.'],
          ['Boundary drive unpowered (E-BND-0403)', 'The circuit breaker of the boundary.', 'Close it; hull door 4 uses power.cb.s4.hull.'],
          ['Storage unavailable (E-PWR-0105)', 'State of charge and unit state.', 'See load shedding in the background section.'],
        ] },
        { t: 'h', n: 'transients', text: 'Transients' },
        { t: 'p', text: 'A fault on a hull conductor sags its sector bus for a moment. Controllers without hold-up restart on their default configurations (E-THM-0205); restore their baselines afterwards.' },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['PWR_CB', 'PWR_BUS', 'PWR_STORE', 'PWR_CABLE'], errors: ['E-PWR-0101', 'E-PWR-0102', 'E-PWR-0103', 'E-PWR-0104', 'E-PWR-0105', 'E-PWR-0106', 'E-PWR-0107', 'E-PWR-0108'] }),
      C('eclipse', 'Storage and eclipse', [
        { t: 'p', text: 'Central eclipses last about 49 min per 7 h 24 min orbit in the current season. ctl.power runs the rule eclipse_watch: when flight.gnc reports the next umbra entry less than 25 min away, it runs prepare_eclipse_power (charge limits 95 %, fuel cell auto). The limits stay at 95 % through the season. If the flight dynamics reading is unavailable, the rule does not fire and the limits stay as they are.' },
      ], { collapsed: true }),
      C('load-shedding', 'Load shedding', [
        { t: 'p', text: 'When a bus cannot carry its load, circuits are shed in priority order 4 to 1. Shed circuits return automatically when capacity allows.' },
        { t: 'table', columns: ['Priority', 'Circuits'], rows: [['1', 'Life support, thermal pumps, Ops and Alt Ops consoles, record stores.'], ['2', 'Lifts, robot charging, doors.'], ['3', 'Lighting, fabrication.'], ['4', 'Habitat and convenience circuits.']].map((r) => (r[0] === String(H.C.BELT.priority) ? [r[0], r[1].replace(/\.$/, '') + '; middle-lane belts (power.circuit.<bus>.belts).'] : r)) },
      ], { collapsed: true }),
    ],
  });

  man({
    id: 'PWR-DIST', rev: 5, title: 'Distribution schedule · sector circuits and buses', kind: 'service', terminal: 'doc.power',
    covers: { equipment: ['power.bus.s1', 'power.bus.s4', 'power.bus.garden', 'power.cb.s4.hull'] },
    sections: [
      { n: '1', h: '§1  Bus list', blocks: [
        { t: 'table', columns: ['Bus', 'Serves'], rows: [
          ['power.bus.s1', 'Sector 1 · Spoke A · home core, Ops Centre, clinic, data hall A'],
          ['power.bus.s2', 'Sector 2 · Spoke B · labs, observatory, containment'],
          ['power.bus.s3', 'Sector 3 · Spoke C · grow halls, crop bays, aquaponics and stores'],
          ['power.bus.s4', 'Sector 4 · Spoke D · machine halls, power conditioning, switchgear, Haven D'],
          ['power.bus.s5', 'Sector 5 · Spoke E · ECLSS-A/B, water recovery'],
          ['power.bus.s6', 'Sector 6 · Spoke F · fabrication, spares vault, hull access'],
          ['power.bus.garden', 'Hub feeders · garden pumps, lighting, central lift'],
          ['power.bus.spokes', 'Spoke feeders · spoke lighting'],
        ] },
      ] },
      { n: '2', h: '§2  Circuits by function', blocks: [
        { t: 'p', text: 'Circuits are named power.circuit.<bus>.<function>, each with its breaker power.cb.<bus>.<function>. Not every bus has every circuit.' },
        { t: 'table', columns: ['Function', 'Serves', 'Priority'], rows: [
          ['control', 'Controller hosts and field controllers', '1'], ['thermal', 'Loop pumps', '1'], ['eclss', 'Life support', '1'], ['boundaries', 'Gate doors, membranes, ducts', '2'], ['water', 'Water plant pumps and masts', '2'], ['garden', 'Garden care and crop bay services', '2'], ['lighting', 'Area lighting', '3'], ['hull', 'Hull service door, conduit lights and heaters (sectors 4 and 6)', '2'], ['transport', 'Lift machines (level lifts on their sector bus, LIFT-OPS §7)', '2'], ['belts', 'Middle-lane belt units of the sector (BELT-SERVICE)', String(H.C.BELT.priority)], ['aux', 'Habitat and convenience', '4'],
        ] },
        { t: 'p', text: 'Every lift machine is a load on the transport circuit of one bus: a spoke lift on the sector bus of its spoke (spoke A on power.bus.s1 to spoke F on power.bus.s6), the central lift and the transfer pod on power.bus.garden, a level lift on the bus of its sector (LIFT-OPS §7). No lift is on power.bus.spokes. A machine draws 2 kW at rest and, while the motor works at full power, up to 180 kW more (spoke lift), 60 kW (central lift), 30 kW (transfer pod) or 8 kW (level lift). Each machine keeps a battery rescue drive that finishes a trip at reduced speed if supply is lost (LIFT-OPS §5). Circuit assignment and reclose are done at the Power programming terminal in Switchgear & Storage.' },
      ] },
    ],
  });

  man({
    id: 'DWG-PWR-S4', rev: 2, title: 'Drawing · sector 4 substation and hull service circuit', kind: 'drawing', terminal: 'doc.power',
    covers: { equipment: ['power.bus.s4', 'power.cb.s4.hull', 'bnd.hull_door_4'] },
    sections: [
      C('1', 'Single-line', [
        { t: 'figure', title: 'Sector 4 substation (6 kV DC)', groups: [
          { label: 'Neighbour buses', nodes: [{ id: 'power.bus.s3', label: 'Bus s3', note: 'through breaker s3.tie' }, { id: 'power.bus.s5', label: 'Bus s5', note: 'through breaker s5.tie' }] },
          { label: 'Bus s4', nodes: [{ id: 'power.bus.s4', label: 'Bus s4 (6 kV DC)', note: 'main breaker s4.main' }] },
          { label: 'Feeder circuits', nodes: [
            { id: 'power.cb.s4.control', label: 'Breaker s4.control', note: 'controller hosts, thermal.controller_*' },
            { id: 'power.cb.s4.thermal', label: 'Breaker s4.thermal', note: 'pumps A and B (Machine Hall 1 skids)' },
            { id: 'power.cb.s4.eclss', label: 'Breaker s4.eclss', note: 'ECLSS services' },
            { id: 'power.cb.s4.lighting', label: 'Breaker s4.lighting', note: 'ring sector 4 lamps' },
            { id: 'power.cb.s4.hull', label: 'Breaker s4.hull', note: 'hull service circuit' },
          ] },
          { label: 'Hull service circuit loads', nodes: [
            { id: 'bnd.hull_door_4', label: 'Hull door 4 actuators', note: 'robot airlock' },
            { id: 'conduit lighting', label: 'Conduit lighting' },
            { id: 'conduit heater', label: 'Conduit heater strip' },
            { id: 'power.cable.s4.hull', label: 'Conductor power.cable.s4.hull', note: 'exterior conduit, ext.ring.s4' },
          ] },
        ], links: [
          { from: 'power.bus.s3', via: 'breaker s3.tie', to: 'power.bus.s4' },
          { from: 'power.bus.s5', via: 'breaker s5.tie', to: 'power.bus.s4' },
          { from: 'power.bus.s4', via: 'breaker s4.control', to: 'controller hosts, thermal.controller_*' },
          { from: 'power.bus.s4', via: 'breaker s4.thermal', to: 'pumps A and B' },
          { from: 'power.bus.s4', via: 'breaker s4.eclss', to: 'ECLSS services' },
          { from: 'power.bus.s4', via: 'breaker s4.lighting', to: 'ring sector 4 lamps' },
          { from: 'power.bus.s4', via: 'breaker s4.hull, conductor power.cable.s4.hull', to: 'hull door 4 actuators, conduit lighting, conduit heater strip' },
        ], note: 'Each circuit can be moved to power.bus.s3 or power.bus.s5 through its transfer switch.' },
      ]),
    ],
  });

  // ============================================================ MANUALS: life support (doc.lifesupport)
  ifMan('ATM_CTL', {
    title: 'Atmosphere control interface', terminal: 'doc.lifesupport', equipment: ['lss.eclss_a', 'lss.eclss_b'], ops: ['isolate_sector', 'restore_sector'],
    purpose: `ATM_CTL is the interface of an ECLSS treatment unit: ECLSS-A (lss.eclss_a, Air Revitalization, sector 5) and ECLSS-B (lss.eclss_b, backup). It handles pressure and O2 makeup, CO2 removal and return to the garden carbon bank, humidity condensation and ventilation fans, and isolates sectors through their gate boundaries.`,
    operation: `Deck atmosphere: 88 kPa at 24 % O2, humidity 40–45 %. Garden: 80 kPa, ppO2 near 19 kPa, humidity 65–75 %. The garden is the primary O2 source and CO2 sink; ECLSS trims. In unit_mode auto the backup unit takes over when the primary is not processing.\n\nThe load is what is actually aboard: plants, machinery, one person. No routine assumes a crew of 30.\n\nisolate_sector closes the membranes, pedestrian leaves and ducts of both gates bounding a sector; restore_sector returns them to auto.

Individual gas-processing stages can be switched off and on (n2_makeup, o2_makeup, co2_removal, humidity_control), for example to save stores or to take a stage out for service. Nothing takes over a stage that is switched off: with co2_removal FALSE, CO2 rises at the rate the occupants and machinery produce it.`,
    params: `o2_setpoint (FRACTION): recommended 23–25 % on deck; higher raises fire risk.\npressure_setpoint (PRESSURE): ring total pressure target for N2 makeup (88 kPa).\nfan_speed (FRACTION). unit_mode (ENUM auto/on/standby/off).\nisolate_sector / restore_sector · sector (ENUM, required): the sector names printed in the reference block.\nObservations: pressure, o2, co2 (partial pressure), humidity, temperature, processing. Compartment readings come from ATM_MON sensor posts.
Gas-processing stages (BOOL, lifesupport capability): n2_makeup (nitrogen makeup valve), o2_makeup (oxygen makeup from LOX or electrolysis), co2_removal (CO2 capture and carbon-bank return), humidity_control (condensing heat exchangers). A stage switched FALSE stops that process only; the others continue.
vent_module · module (ENUM, required): open a sealed fire zone's hull vent valve to space (fire or ammonia response, FIRE-SAFETY §5); refused unless the zone door and damper report sealed while vent_interlock (BOOL, software) is TRUE. repress_module · module (ENUM, required): close the vent valve and equalise the zone from its parent volume.`,
    example: `PROCEDURE isolate_s4\n\nSETTINGS\n  eclss : ATM_CTL = lss.eclss_a\n\nSTEPS\n  010  eclss.isolate_sector\n         sector = s4\n         RESULT iso\n\n  020  WAIT  iso.done\n         TIMEOUT 5 min\nEND`,
    prereq: `Boundary actuators powered (power.circuit.<bus>.boundaries). Isolation completes only if every boundary of both gates closes and seals; a blocked leaf or an unpowered membrane keeps the sector connected.`,
    effects: `Isolation stops airflow across the gates and blocks routes for people and robots. Switching a stage off stops that treatment at once; its effect on the air follows over hours in the large ring volumes.`,
    completion: `iso.done: all boundaries report sealed. failed: a boundary blocked or unpowered; the others stay as commanded.`,
    errors: `E-ATM-* (ECLSS-SERVICE §4), E-BND-* (BOUNDARY-SERVICE §3).`,
  });

  ifMan('BND_CTL', {
    title: 'Boundary control interface', terminal: 'doc.lifesupport', equipment: ['bnd.hull_door_4', 'bnd.gate_a1_membrane', 'bnd.gate_a1_door_0'], ops: ['open', 'close'],
    purpose: `BND_CTL covers individual pressure boundaries: gate door leaves (bnd.gate_<n>_door_<k>), gate membranes (bnd.gate_<n>_membrane), gate ducts (bnd.gate_<n>_duct), hatches, hull service doors and airlocks.`,
    operation: `In mode auto the boundary follows the installed programs on ctl.lifesupport: boundary_part moves a door at once on a presence event or a card change (CHANGED), boundary_control checks every part every 15 s against its auto_policy, leak_response closes membranes, and each airlock's own program sequences its parts (airlock_hull_4 on ctl.lifesupport; airlock_hull_6, airlock_port_a and airlock_port_b on docking.sequencer). open and closed hold it. A boundary without supply holds its last position. Closing pedestrian leaves does not seal an arch whose membrane is stowed.\n\nAirlocks (bnd.hull_door_4, bnd.hull_door_6, bnd.port_a, bnd.port_b) are aggregates of separate parts around their lock volume (atm.lock.*): <lock>_inner (hatch to the cabin), <lock>_outer (hatch to space or the docking interface), <lock>_vent (valve to space), <lock>_equal (equalisation valve from the cabin) and <lock>_pump (depress pump, PUMP_CTL, returns lock air to the cabin). Each part can be read, commanded and damaged on its own. Both hatches are pressure-seated: their drives cannot open them against more than about 3 kPa, whatever the software allows.\n\nopen on an airlock runs the passage cycle in order: equalisation and vent valves closed; if the lock is pressurised, inner hatch open for 5 s and closed; depress pump down to 10 kPa (about 90 % of the lock air goes back to the cabin); vent valve open to below 0.3 kPa and closed; 10 s vacuum hold; outer hatch open. close runs it back: outer hatch closed; equalisation valve open until the lock matches the cabin within 0.5 kPa and its air has cooled to within 3 K of the cabin; inner hatch open for 5 s and closed; equalisation valve closed. Starting a cycle returns parts in mode open or closed to the sequencer; a part switched to a manual mode during a cycle stops it. The robot requests passage locally; every part needs supply to move.`,
    params: `mode (ENUM auto/open/closed). On an airlock aggregate open/closed start the passage cycle.\ndp_limit (PRESSURE): software interlock; the boundary refuses to open above this pressure difference (not on airlock vent and equalisation valves, which open against pressure by design).\ninterlock_enabled (BOOL): disabling the software interlock leaves the drive's force limit in place. On airlock parts the same software interlock also refuses: inner hatch while the outer hatch or vent valve is open; outer hatch while the inner hatch or equalisation valve is open; vent valve while the inner hatch or equalisation valve is open; equalisation valve while the outer hatch or vent valve is open. With it disabled nothing prevents both hatches, or a valve and the opposite hatch, from standing open together once the pressures allow the drive to move them.\nObservations: position (0 closed; on an airlock aggregate the outer hatch), sealed (airlock aggregate: both hatches), blocked (stalled, jammed or unpowered), dp (side A minus side B; airlock aggregate: cabin minus lock volume).`,
    example: `Read-only lookups at a Life Support programming terminal:\n\n  READ bnd.hull_door_4.blocked\n  READ bnd.hull_door_4_outer.sealed\n  READ atm.lock.hull_4.pressure\n  READ bnd.gate_a1_membrane.sealed`,
    prereq: `Actuator supply: power.circuit.<bus>.boundaries for gates and the spindle port parts; power.circuit.s4.hull for the bnd.hull_door_4 parts (DWG-PWR-S4), power.circuit.s6.hull for the bnd.hull_door_6 parts. Airlock cycles also need their sequencer: ctl.lifesupport for hull door 4, docking.sequencer for hull access 6 and the spindle ports.`,
    effects: `Opening connects the volumes on both sides. Closing can strand people and robots. Each airlock cycle loses the residual lock air vented below 10 kPa (about 1.5 kg for hull door 4, 9 kg for hull access 6) to space; the depress pump draws up to 25 kW (hull door 4) or 40 kW (hull access 6).`,
    completion: `open.done / close.done: end position reached (and sealed, for close); on an airlock, the whole cycle completed. failed: blocked, unpowered, refused by an interlock, seal not holding (E-BND-0404, also when a hold finds the lock pressure drifting) or a part taken to manual mode.`,
    errors: `E-BND-0401 … E-BND-0404 (BOUNDARY-SERVICE §3).`,
  });

  ifMan('RAD_MON', {
    title: 'Radiation monitor interface', terminal: 'doc.lifesupport', equipment: ['rad.mon.core', 'rad.mon.hull', 'rad.mon.s4'],
    purpose: `RAD_MON is an area dose-rate monitor (rad.mon.core, rad.mon.garden, rad.mon.hull, rad.mon.s1 … s6).`,
    operation: `Typical readings: ring hall about 29 uSv/h, home core and havens about 2 uSv/h. The detector under-responds to heavy-ion cosmic rays (reads about 80 % of the true rate) and saturates at 10 mSv/h: in a severe event the true rate can exceed the reading. Monitors do not forecast; event warnings come from env.solar_monitor (RAD-REFUGE §2).`,
    params: `dose_rate (DOSE_RATE), accumulated (DOSE), alarm (BOOL): observations.\nalarm_threshold (DOSE_RATE): terminal indication only; it changes nothing in the environment.`,
    example: `READ rad.mon.s4.dose_rate INTO rate\nREAD rad.mon.core.dose_rate INTO shelter`,
    prereq: `Monitor powered.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-RAD-0801 … E-RAD-0803 (RAD-REFUGE §2).`,
  });

  ifMan('HAB_CTL', {
    rev: 2,
    title: 'Habitat utility interface', terminal: 'doc.lifesupport', equipment: ['habitat.galley', 'habitat.hygiene', 'habitat.laundry', 'habitat.cabin_climate'],
    purpose: `HAB_CTL covers habitat utilities: galley (habitat.galley), hygiene (habitat.hygiene), laundry (habitat.laundry) and cabin climate (habitat.cabin_climate).`,
    operation: `Equipment in standby draws standby power only; on runs it at its working load. Nothing runs for occupants who are not there: demand comes from what is switched on. Dated record: the cold-room log (records.log.cold_room) shows no galley draw on D210.`,
    params: `mode (ENUM off/standby/on). power (POWER), water_use (FLOW): observations.
mode needs the lifesupport capability (Life Support programming terminal). power reads the present electrical demand, water_use the potable draw (grey water returns through Water Recovery).`,
    example: `READ habitat.galley.power INTO galley_kw\nSET habitat.laundry.mode VALUE standby`,
    prereq: `Habitat circuit supply (power.circuit.<bus>.aux, priority 4: shed first).`,
    effects: `on draws power and potable water; hygiene and laundry return grey water to Water Recovery.`,
    completion: `Settings complete on acceptance.`,
    errors: `E-PWR-0106 when the aux circuit is shed (POWER-SERVICE §5).`,
  });

  man({
    id: 'ECLSS-SERVICE', rev: 10, title: 'ECLSS service manual · air revitalization', kind: 'service', terminal: 'doc.lifesupport',
    covers: { interfaces: ['ATM_CTL@1'] },
    sections: [
      S(1, 'Plant', `ECLSS-A (Air Revitalization, sector 5): water electrolysis O2 generation, amine-swing CO2 removal, Sabatier reactor, trace contaminant control, humidity condensers. ECLSS-B (backup, Science Wing): electrolysis and CO2 removal at half capacity. The garden supplies most O2 and removes most CO2; ECLSS trims composition.`),
      S(2, 'Normal routines', `ctl.lifesupport runs eclss_daily_check at 06:30 ship time (rule eclss_daily_0630): reads ECLSS-A and the home core, raises fan speed if CO2 exceeds 0.7 kPa, and requests sign-off from the duty ECLSS engineer named in its settings. The sign-off history is the record records.log.eclss_daily; whether the latest check was signed is read there, not on this page.`),
      S(3, 'Sensor cross-check', `Each compartment has two independent sensor racks. A disagreement beyond 0.5 % O2 or 0.1 kPa CO2 marks both readings suspect until a manual calibration.`),
      S(4, 'Sector isolation', `Isolation closes every boundary of a sector group (BOUNDARY-SERVICE §3). Use it for a pressure loss or contamination. An isolated sector keeps its own air handling. The ECLSS supply to an isolated sector continues through its own ducts only if that sector's dampers are part of the group.`),
      S(5, 'Leak response', `A pressure decay above 0.1 kPa/h in a sector is logged. Glazing cell leaks are handled by vault gantries. A fast decay isolates the sector automatically only through the gate membranes' local pressure-differential trigger (a mechanical function of the cassette).`),
    ],
  });

  // Note: RD-5/RD-7: canonical page; the release numbers (cycles, hold, recharge, pressure threshold) come from O.plant.REL, read when the page is registered (plant init runs before this module).
  const boundarySections = (R) => [
      C('operation', 'Operation', [
        { t: 'p', text: 'Operate the pressure boundaries of the ring: doors, gate arches, seals, duct dampers and airlocks. Pedestrian door pairs (auto-sliding leaves), gate arch membranes (' + H.C.GATE_TAGS.length + ' portal arches, cassette-stowed), stack doors at spoke ends, duct dampers, hull service doors (robot airlocks) and containment pressure-step doors are the boundary types.' },
        { t: 'h', n: 'gate-arches', text: 'Gate arches' },
        { t: 'p', text: 'A gate arch isolates only when its membrane is deployed and sealed. Door leaves in the arch are a separate boundary. The membrane deploys by gravity from its cassette on the local pressure-differential trigger or on command.' },
        { t: 'h', n: 'gate-approach', text: 'Fast walkers and belts at the gates' },
        { t: 'p', text: 'The middle-lane belts run on through the pedestrian passage of every gate; the next unit starts at the gate plane. A gate leaf starts opening when a walker comes within its presence reach, which grows with the closing speed of the walker: the near radius plus the closing speed times the measured request-to-open latency (presence message, one controller tick, leaf travel until the lane is clear, one frame), up to a cap. So the leaf clears the lane in time even for a walker sprinting on a running belt, and the leaf collision follows the leaf as it actually opens. A leaf that refuses (no power, jammed, membrane deployed, pressure difference above the limit, held closed) still stops a fast walker: the contact raises door-blocked, the status line names the cause, and the belt unit running toward that gate reads blocked and is stopped by its controller (BELT-SERVICE).' },
        { t: 'h', n: 'isolation', text: 'Commanded isolation' },
        { t: 'p', text: 'Commands go to each boundary\'s controller. A boundary without supply holds position. A leaf reporting blocked has stopped against an obstruction or a mechanical fault and must be cleared locally or by robot. Isolation is complete only when every boundary in the group reports sealed; partial isolation is reported as such.' },
        { t: 'h', n: 'airlocks', text: 'Airlocks' },
        { t: 'p', text: 'Hull service door 4 (robot airlock, atm.lock.hull_4, 12 m³), hull access 6 (robots and cargo, atm.lock.hull_6, 80 m³) and the spindle docking ports A and B (vestibules atm.lock.port_a / port_b, 15 m³) each have an inner hatch, an outer hatch, a vent valve, an equalisation valve and a depress pump as separate devices (bnd.<airlock>_inner, _outer, _vent, _equal, _pump). The lock sequencer runs them in order and checks the seals by pressure holds; its cycle and the per-part software interlocks are described in the BND_CTL manual. The hatches are pressure-seated and their drives stall above about 3 kPa. A hatch whose seal is damaged leaks: the outer seal to space, the inner seal from the cabin into the lock. Hull door 4 is sequenced by ctl.lifesupport, hull access 6 and the ports by docking.sequencer (DOCK-SERVICE §4).' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Supply to the boundary', 'The circuit breaker and bus of the boundary (POWER-SERVICE).', 'No supply: the boundary holds its position (E-BND-0403).'],
          ['Leaf state', 'The boundary reports blocked, jammed or damaged.', 'A blocked leaf stays put until cleared locally or by robot (E-BND-0401, E-BND-0413).'],
          ['Pressure difference', 'The pressure across the boundary. A gate release refuses above ' + R.dpKPa + ' kPa, a hatch drive stalls above about 3 kPa.', 'Above the limit: E-BND-0402, E-BND-0411.'],
          ['Membrane of the gate arch', 'The membrane state of the arch.', 'Deployed or moving: the release refuses (E-BND-0412).'],
          ['Gate release battery', 'The cycles left at the release unit or on the RELEASE row of the gate panel. Needed only when the battery has to move the leaf.', 'No complete cycle left: E-BND-0410.'],
        ] },
      ]),
      // Note: G16: the gate release controls are generated from the gate table, so a gate added to the table appears here without editing this page.
      C('controls', 'Controls', [
        { t: 'p', text: 'Every pedestrian gate has an EMERGENCY RELEASE pushbutton (guarded; lift the cover, then press) on both faces of the arch, against the wall beside the main pedestrian leaf: side A on the low-s face, side B on the high-s face. Either button drives the main leaf (door_1) open from the gate release unit own battery. The battery is independent of the gate circuit breaker, the bus and every program; no installed program can disable or unbind the release. The control is not programmable and is documented here and at the Life Support terminal.' },
        { t: 'table', columns: ['Gate', 'Side A control', 'Side B control', 'Release unit'], rows: (H.C.GATE_TAGS || []).map((tag, i) => ['Gate ' + H.C.GATE_NAMES[i], 'bnd.gate_' + tag + '.release_a_button', 'bnd.gate_' + tag + '.release_b_button', 'bnd.gate_' + tag + '.release']) },
        { t: 'h', n: 'release-battery', text: 'Battery and hold' },
        { t: 'list', items: [
          'The battery holds ' + R.cycles + ' open/close cycles. It recharges one cycle per ' + R.rechargeS + ' s while the gate circuit is supplied. Its charge, cycles left and state (ready, charging, released, depleted) are readable at the unit as observations; the gate panel shows the same on its RELEASE row.',
          'The battery charge is used only when the battery actually moves the leaf: opening and closing under battery drive use it. One full open and close on battery uses 1 of the ' + R.cycles + ' cycles.',
          'A press that causes no movement costs nothing: the leaf is already open, or the gate is powered and healthy so the circuit drives the leaf. Such a press is not refused for an empty battery (E-BND-0410 applies only when battery movement is needed).',
          'A press during a hold restarts the ' + R.holdS + ' s hold at no cost.',
          'A running hold cannot be aborted. No command, program, mode, fire-close policy or interlock closes the leaf during the hold; only the physical drive-force limit and a jam can stop it.',
        ] },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'release-operation', text: 'Using the emergency release' },
        { t: 'steps', items: [
          'When a gate leaf will not open (breaker open, bus dead, load shed) and you are enclosed, go to the face you are on.',
          'Lift the cover of EMERGENCY RELEASE and press it.',
          'The leaf opens on battery and stays open for ' + R.holdS + ' s so you can pass. Walk through.',
          'Leave the opening. The leaf then closes by the gate normal policy.',
        ] },
        { t: 'h', n: 'isolate', text: 'Commanded isolation of a group' },
        { t: 'steps', items: [
          'Command the isolation (ECLSS-SERVICE §4). The commands go to the controller of each boundary of the group.',
          'Read the state of every boundary of the group.',
          'Clear a leaf that reports blocked locally or by robot; restore the supply of a boundary that holds position for lack of supply (POWER-SERVICE).',
          'Repeat until every boundary of the group reports sealed.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'During a release the leaf stays open for the full ' + R.holdS + ' s hold; nothing closes it earlier. A running presence program keeps it open while you stand in the opening. A further press restarts the hold at no cost.' },
        { t: 'p', text: 'Under commanded isolation a boundary without supply holds its position, and a blocked leaf stops where it is. Partial isolation is reported as such.' },
        { t: 'p', text: 'An airlock runs its sequence by itself; the lock sequencer checks the seals by pressure holds. A hatch drive stalls above about 3 kPa.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'Release: the leaf is open for the hold, then closed by the gate normal policy. The unit shows the cycles left and its state (ready, charging, released, depleted).',
          'Isolation: complete only when every boundary in the group reports sealed.',
          'Airlock: the lock sequencer has run its cycle (DOCK-SERVICE §4).',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'h', n: 'release-refusals', text: 'When the release refuses' },
        { t: 'table', columns: ['Code', 'Reason', 'What to do'], rows: [
          ['E-BND-0410', 'Battery depleted and the leaf needs battery movement to open.', 'Wait for the gate circuit to recharge it (one cycle per ' + R.rechargeS + ' s); restore the gate circuit breaker if you can reach it.'],
          ['E-BND-0411', 'Pressure difference above the fixed ' + R.dpKPa + ' kPa hardware threshold (not the dp_limit setting, which programs can change).', 'Equalise through the supported boundary controls; the release is not a bypass of isolation.'],
          ['E-BND-0412', 'Membrane deployed or moving.', 'The arch is sealed on purpose; use the sector isolation controls or another route.'],
          ['E-BND-0413', 'Leaf jammed or damaged.', 'The leaf cannot move; take another route or call for repair.'],
        ] },
        { t: 'h', n: 'boundary-faults', text: 'Boundary drives' },
        { t: 'table', columns: ['Code', 'Reason', 'What to do'], rows: [
          ['E-BND-0401', 'The drive stopped before the commanded position: pressure difference above the drive force, mechanical damage or an obstruction.', 'Clear the leaf locally or by robot; reduce the pressure difference.'],
          ['E-BND-0402', 'The software pressure interlock (dp_limit) refused to open the boundary.', 'Equalise the pressure difference.'],
          ['E-BND-0403', 'The drive has no supply and holds its position: circuit breaker open or bus not energised.', 'Restore the supply (POWER-SERVICE).'],
          ['E-BND-0404', 'The boundary reports closed but the seal does not hold.', 'Seal or membrane damage: repair.'],
          ['E-BND-0405', 'The commanded motion did not finish within the drive time limit: stall or no supply.', 'Check the supply and the leaf.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['GATE_REL'], errors: ['E-BND-0410', 'E-BND-0411', 'E-BND-0412', 'E-BND-0413'] }),
  ];
  // Note: sections are built on first read; O.plant.REL exists once the plant module has initialised (docs register in the content init, later).
  let boundaryBuilt = null;
  man({
    id: 'BOUNDARY-SERVICE', rev: 7, title: 'Pressure boundaries · doors, gates, seals, ducts', kind: 'service', terminal: 'doc.lifesupport', canonical: true,
    covers: { interfaces: ['BND_CTL@1', 'GATE_REL@1'] },
    legacy: { '1': 'operation', '2': 'operation.gate-arches', '3': 'operation.isolation', '4': 'operation.airlocks' },
    get sections() {
      if (boundaryBuilt) return boundaryBuilt;
      const R = O.plant && O.plant.REL;
      if (!R) return boundarySections({ cycles: '?', holdS: '?', dpKPa: '?', rechargeS: '?' });
      boundaryBuilt = boundarySections(R);
      return boundaryBuilt;
    },
  });

  man({
    id: 'RAD-REFUGE', rev: 6, title: 'Radiation environment and refuges', kind: 'service', terminal: 'doc.lifesupport', canonical: true,
    covers: { interfaces: ['RAD_MON@1', 'ENV_MON@1'] },
    legacy: { '1': 'operation', '2': 'controls', '3': 'before-starting' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Shelter the crew from solar particle events in Haven A, the home core refuge (rad.refuge.home_core), with the HAVEN A · SHELTER and RELEASE buttons or the installed storm rule.' },
        { t: 'h', n: 'environment', text: 'Environment' },
        { t: 'p', text: 'Galactic cosmic rays give the ring hall about 29 uSv/h. Solar particle events can raise exposed-area dose rates by orders of magnitude for hours. Haven A is the shielded refuge. Haven D is an archive destination for record copies, not an assumed radiation refuge.' },
        { t: 'h', n: 'storm-warnings', text: 'Storm warnings' },
        { t: 'p', text: 'env.solar_monitor (ENV_MON) sees a flare in X-rays at once; energetic protons follow within tens of minutes and peak later. A warning is shown at Ops, Alt Ops and the Flight Director console only.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Storm warning', 'The warning display at Ops, Alt Ops or the Flight Director console. At a programming terminal read env.solar_monitor.status.', 'No warning at your console: nothing tells you. The status "proton_event" starts the storm rule after 60 s.'],
          ['Shield door', 'The door state of bnd.home_core_portal at the Flight Director console (RAD_REF).', 'Shelter does not seal when the door will not close (E-RAD-0803). The door seals air and dose only. It is not a barrier: a closed door does not stop a person walking through the portal.'],
          ['Backup air unit', 'ECLSS-B (lss.eclss_b) supplied and in auto (ECLSS-SERVICE).', 'The Home Core air stays on its current unit when ECLSS-B cannot take it.'],
          ['Ring dose rate, for release only', 'The ring radiation monitor that release_refuge reads (RAD_MON).', 'Above the limit: release_refuge keeps the refuge sealed.'],
          ['Haven A provisions', 'The Haven A stores and check-in records, read at the Haven A records terminal. Each record shows the date of its last entry.', 'A record is not a present reading. Haven A is designed with independent air handling for 72 h, a water reserve, a sealed food reserve and dosimeter chargers; the quantities held now are in those records only.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'table', columns: ['Control (legend)', 'Panel and place', 'Bound procedure', 'Effective operands'], rows: [
          ['HAVEN A · SHELTER (rad.refuge.home_core.shelter_button)', 'Haven A shelter controls, shelter commons, beside the Haven A routine console. The lamp is steady while the refuge is sealed.', 'shelter_refuge (binding bind.haven_a_shelter_button)', 'refuge = rad.refuge.home_core; waits 60 s, then reads sealed'],
          ['HAVEN A · RELEASE (rad.refuge.home_core.release_button)', 'Same panel.', 'release_refuge (binding bind.haven_a_release_button)', 'refuge = rad.refuge.home_core; checks the ring dose and solar monitors before unsealing'],
        ] },
        { t: 'h', n: 'storm-rule', text: 'Automatic shelter' },
        { t: 'p', text: 'The rule storm_shelter_prep (ctl.lifesupport) runs shelter_refuge with refuge = rad.refuge.home_core when env.solar_monitor has reported a proton event for 60 s, and rearms after 12 h. Haven A goes to shelter mode. The mode is a register: the installed rules refuge_shelter and refuge_normal (ctl.lifesupport, EDGE on the mode) do the work. refuge_shelter closes the shield door (bnd.home_core_portal), runs the Home Core air on the backup unit ECLSS-B and sets the refuge lighting to full output. refuge_normal returns the shield door and ECLSS-B to auto and leaves the lighting as it is. Nothing moves anyone.' },
        { t: 'p', text: 'Consoles, host procedures and failure behaviour of the shelter watch: WATCH-PLAN.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'steps', items: [
          'Read the warning at Ops, Alt Ops or the Flight Director console.',
          'Enter Haven A by the HOME CORE · HAVEN A portal on the ring deck of sector 1. The portal is not blocked by the shield door state.',
          'At the Haven A shelter controls press HAVEN A · SHELTER, unless the storm rule has already run. Work shows shelter_refuge.',
          'After the event, when a good ring reading is below 100 uSv/h, press HAVEN A · RELEASE. Work shows release_refuge.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'shelter_refuge sets the mode, waits 60 s and reads whether the refuge is sealed. Leaving the terminal is safe: the procedure and the refuge rules keep running. release_refuge does not unseal while the ring dose rate is above the limit, so a press during the event leaves the refuge sealed.' },
        { t: 'p', text: 'The refuge reads its dose rate from the sample of the ring radiation monitor. A reading that is unknown, stale or from a damaged monitor is not safe. The refuge then stays sealed. The criterion for release is a good ring dose rate below 100 uSv/h.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'Shelter: refuge.sealed reads true, the SHELTER lamp is steady and the shield door reports closed.',
          'Shelter: the Home Core air runs on ECLSS-B and the refuge lighting is at full output.',
          'Release: the mode reads normal and the shield door and ECLSS-B are back in auto.',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Remedy'], rows: [
          ['Refuge not sealed (E-RAD-0803)', 'The state and supply of the shield door bnd.home_core_portal.', 'Clear the door or restore its supply, then press HAVEN A · SHELTER again.'],
          ['Monitor saturated (E-RAD-0802)', 'The reading sits at the detector upper range, 10 mSv/h.', 'The true dose rate may be higher. Stay in the refuge.'],
          ['Dose-rate alarm (E-RAD-0801)', 'The monitor of the volume you are in (RAD_MON); the monitor reads only what its detector responds to.', 'Go to Haven A and press HAVEN A · SHELTER.'],
          ['RELEASE leaves the refuge sealed', 'The ring dose rate (limit 100 uSv/h), its sample time and quality, and the solar monitor status. An unknown or stale reading counts as not safe.', 'Wait until a good ring reading is below 100 uSv/h, then press HAVEN A · RELEASE again.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: [], errors: ['E-RAD-0801', 'E-RAD-0802', 'E-RAD-0803', 'E-EVT-0510', 'E-EVT-0511'] }),
    ],
  });

  // ============================================================ MANUALS: water (doc.water)
  ifMan('WTR_CTL', {
    title: 'Water plant control interface', terminal: 'doc.water', equipment: ['water.controller'], ops: ['transfer'],
    purpose: `WTR_CTL is the water plant controller (water.controller): garden irrigation, misting masts and transfers between tanks.`,
    operation: `Irrigation in auto trims the base rate by soil moisture; manual holds the rate; off stops it. Misting schedules drive the twelve masts (water.mast_00 … 11). Fountains recirculate and consume only evaporation. transfer moves water between tanks with the transfer pump at 5 L/s.

losses totals what has left the closed loop; it rises slowly in normal running (brine, leaked air). soil_moisture is the root-zone reading the auto trim acts on.`,
    params: `irrigation_rate (FLOW): base drip rate for the whole terrace garden, recommended 18–40 L/s (baseline 26 L/s); auto mode trims it between 0 and 2.5 × by root-zone moisture.\nmisting_schedule (ENUM standard/dawn/continuous/off).\nfountain_schedule (ENUM on/off/evening/dawn): fountain recirculation pumps; evening 17:30–20:00, dawn 05:00–07:00 ship time (default on).\nirrigation_mode (ENUM auto/manual/off).\ntransfer · from, to (WTR_TANK, required): water.potable, water.grey, water.condensate, water.reservoir, water.reserve. transfer · volume (VOLUME, required).\nObservations: level (garden reservoir), flow (irrigation delivery).
losses (VOLUME): water lost from the closed loop since the installation reset (treatment brine, vapour carried out in leaked air, overflow). soil_moisture (FRACTION): garden root-zone moisture used by the auto irrigation trim (about 55 % is the auto target).`,
    example: `PROCEDURE top_up_reservoir\n\nSETTINGS\n  plant : WTR_CTL = water.controller\n\nSTEPS\n  010  plant.transfer\n         from = water.reserve\n         to = water.reservoir\n         volume = 5 m3\n         RESULT top_up\n\n  020  WAIT  top_up.done\n         TIMEOUT 30 min\nEND`,
    prereq: `Transfer pump water.pump_transfer powered; source tank above its reserve.`,
    effects: `A transfer moves real water; the reserve returns only through treatment.`,
    completion: `top_up.done: the metered volume delivered. failed: pump fault or source empty; the handle reports what moved.`,
    errors: `E-WTR-0501 … E-WTR-0504 (WATER-SERVICE §3).`,
  });

  man({
    id: 'WATER-SERVICE', rev: 8, title: 'Water recovery and garden water service manual', kind: 'service', terminal: 'doc.water', canonical: true,
    covers: { interfaces: ['WTR_CTL@1'] },
    legacy: { '1': 'operation', '2': 'controls', '3': 'troubleshooting.supply-transfers' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Operate the garden water cycle from the Water Recovery panel: reservoir top-up, tank transfers, irrigation, misting, the fountains and the spring and river pumps (water.controller, WTR_CTL).' },
        { t: 'h', n: 'garden-cycle', text: 'Stores and the garden water cycle' },
        { t: 'p', text: 'Stores: potable stores A and B (the home core water jacket doubles as shielding and is not drawn), grey water, brine, fountain sumps, and the garden supply storage: the river loop above its intake sills (water.reservoir; the dead pool below the sills stays in the bed).' },
        { t: 'p', text: 'The garden water is a pumped cycle (DWG-WTR-GARDEN). Cap condensers drain into two dew gutters, the gutters into six spring basins. Each spring feeds its big fall, the terrace falls and the valley run into the river. Six spring lift pumps (water.spring_pump_0 … 5, PUMP_CTL, 30 kW each) lift river water from each stream mouth through a DN300 riser back to its spring basin: design 0.1 m3/s against 169 J/kg of spin-frame lift; below about 87 % speed a lift pump delivers nothing. Three axial river boosters (water.river_booster_0 … 2, PUMP_CTL, 17 kW each) keep the 0.68 m/s river current; a level loop has no gravity head of its own. Open water evaporates about 2.3 kg/s into the garden air, which the condensers return.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Garden reservoir level', 'The tank readings of water.reservoir at the Water programming terminal.', 'Below 10 % of capacity: E-WTR-0501. Irrigation and misting cannot deliver more than the tank holds.'],
          ['Source tank of a transfer', 'The level of water.reserve, or of the tank on the TRANSFER · FROM selector.', 'Empty source: the transfer ends short (E-WTR-0502).'],
          ['Destination tank', 'The level of the tank on the TRANSFER · TO selector.', 'Full destination: the transfer ends short (E-WTR-0502).'],
          ['Pump service selector and supply', 'The selector of water.pump_transfer (and of the pump you work with) reads AUTO. Its breaker and bus are supplied (POWER-SERVICE).', 'OFF latches the pump stopped. No supply or a dry suction: no flow (E-WTR-0503).'],
          ['Fountain pumps', 'The FOUNTAIN PUMPS switch at HOLD or RUN.', 'HOLD stops the fountain pumps. The basins stay full.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'All controls are on the Water plant local panel at Water Recovery (PUMPS · FILTERS), beside the Water programming terminal. Each button or switch runs the procedure bound to it in ctl.water.' },
        { t: 'table', columns: ['Control (legend)', 'Bound procedure', 'Effective operands'], rows: [
          ['RESERVOIR · TOP-UP 5 m³ (water.reservoir.top_up_button)', 'water_transfer (bind.reservoir_top_up_button)', 'source = water.reserve, target = water.reservoir, volume = 5000 L'],
          ['TRANSFER · FROM and TO selectors, TRANSFER · START (water.transfer.start_button), TRANSFER · STOP', 'water_transfer_start, water_transfer_stop', 'the tank on FROM to the tank on TO, volume as set in water_transfer; the same tank on both selectors starts nothing'],
          ['GARDEN · IRRIGATE (water.garden.irrigate_button)', 'garden_irrigation (bind.garden_irrigate_button)', 'irrigation_mode auto, irrigation_rate 26 L/s'],
          ['GARDEN · MISTING (water.garden.mist_button)', 'garden_misting (bind.garden_mist_button)', 'misting_schedule dawn'],
          ['FOUNTAINS · EVENING (water.controller.evening_button)', 'garden_evening_water (bind.fountains_evening_button)', 'fountain_schedule evening (17:30–20:00 ship time), misting_schedule dawn'],
          ['FOUNTAIN PUMPS · HOLD / RUN (water.fountains.service_switch)', 'pump_group_service (bind.fountains_hold_switch, bind.fountains_run_switch)', 'pumps = water.fountains; HOLD: running = FALSE, RUN: running = TRUE'],
          ['<pump> service selector OFF / AUTO / HAND (<pump>.service_switch), for the irrigation, transfer, spring, river and fountain pumps', 'water_pump_service', 'OFF latches the pump stopped; AUTO hands it to the controller; HAND runs it at its local speed request'],
        ] },
        { t: 'p', text: 'These controls change garden water only. They do not repair Loop B or its cooling.' },
        { t: 'h', n: 'routines', text: 'Automatic routines' },
        { t: 'p', text: 'ctl.water runs garden_irrigation at 05:30 (rule irrigation_0530: irrigation auto, base rate 26 L/s) and keeps the misting masts on the dawn schedule (garden_misting, applied again whenever ctl.water starts up). The spring lift pumps and river boosters run continuously on the garden water circuit under ctl.water; the fountain pumps recirculate. Hours posted for the fern terraces are in the notice NOTICE-WTR-01, a dated notice, not a setting.' },
        { t: 'h', n: 'controller', text: 'Water controller settings' },
        { t: 'p', text: 'Irrigation in auto trims the base rate by soil moisture (between 0 and 2.5 times, auto target about 55 %); manual holds the rate; off stops it. Misting schedules drive the twelve masts (water.mast_00 … 11). Fountains recirculate and consume only evaporation. fountain_schedule is on, off, evening (17:30–20:00 ship time) or dawn (05:00–07:00); the default is on. Typed members of WTR_CTL: IF-WTR-CTL-001.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'top-up', text: 'Top up the garden reservoir' },
        { t: 'steps', items: [
          'At the Water plant panel check that the selector of water.pump_transfer reads AUTO.',
          'Press RESERVOIR · TOP-UP 5 m³. Work shows water_transfer from water.reserve to water.reservoir.',
          'For another route, set TRANSFER · FROM and TRANSFER · TO, then press TRANSFER · START.',
        ] },
        { t: 'h', n: 'fountains', text: 'Hold, release or schedule the fountains' },
        { t: 'steps', items: [
          'To hold or release the fountain pumps, set FOUNTAIN PUMPS · HOLD / RUN to HOLD or RUN.',
          'For the evening programme, press FOUNTAINS · EVENING. A schedule change acts at the scheduled time, not at once.',
          'To change what a control does, aim at it, press Q and edit the operands of its installed binding on the Ops tablet, then Save, lower the tablet and operate the control. To change the programme itself, edit garden_evening_water at the Water programming terminal, Save and leave the terminal.',
        ] },
        { t: 'h', n: 'irrigation', text: 'Run irrigation or misting now' },
        { t: 'steps', items: [
          'Press GARDEN · IRRIGATE or GARDEN · MISTING. Work shows the procedure.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'The transfer pump moves up to 5 L/s, so 5000 L takes at least 1000 s. A transfer ends when the volume is delivered, the source is empty, the target is full or the pump stops. TRANSFER · STOP drives the pump to zero and the procedure then reports E-WTR-0502. Leaving the terminal is safe: the procedure runs on ctl.water.' },
        { t: 'p', text: 'A stopped lift pump dries its stream over minutes; the pools below each crest stay full. Basins do not empty when the fountain pumps stop. Transfers draw real inventory; the recovery plant returns it over hours.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'Top-up or transfer: the procedure ends without E-WTR-0502; the source level has fallen and the target level has risen by the volume moved (5000 L for the button).',
          'Fountains: with HOLD the fountain pump flows read zero; with RUN they read above zero. After the evening programme fountain_schedule reads evening and misting_schedule reads dawn.',
          'Irrigation: irrigation_mode reads auto, irrigation_rate reads the base rate and the reservoir level falls.',
        ] },
        { t: 'p', text: 'A top-up does not refill water.reserve.' },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Physical remedy'], rows: [
          ['Tank low (E-WTR-0501)', 'The tank level and the recent transfers.', 'Top up with RESERVOIR · TOP-UP 5 m³.'],
          ['Transfer incomplete (E-WTR-0502)', 'The source level, the target level, the pump selector and the pump supply.', 'Pick another source or target, set the selector to AUTO, restore the supply.'],
          ['Pump no flow (E-WTR-0503)', 'The pump selector and the supply of its breaker and bus; a dry suction.', 'Set the selector to AUTO, restore the supply, refill the source.'],
          ['Treatment offline (E-WTR-0504)', 'The supply of the water processor and the level of the grey water tank.', 'Restore the supply; wait for grey water to collect.'],
          ['Fountains do not play', 'FOUNTAIN PUMPS reads HOLD, or fountain_schedule is off or outside its hours.', 'Set RUN or press FOUNTAINS · EVENING.'],
        ] },
        { t: 'h', n: 'supply-transfers', text: 'Low supply and transfers' },
        { t: 'p', text: 'Irrigation and misting draw on water.reservoir and deliver no more than it holds. E-WTR-0501 is raised below 10 % of a tank capacity. Top up with the RESERVOIR · TOP-UP button; transfers draw real inventory, the recovery plant returns it over hours.' },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: [], errors: ['E-WTR-0501', 'E-WTR-0502', 'E-WTR-0503', 'E-WTR-0504'] }),
    ],
  });

  man({
    id: 'DWG-WTR-GARDEN', rev: 3, title: 'Drawing · garden water loop', kind: 'drawing', terminal: 'doc.water',
    covers: {},
    sections: [
      C('1', 'Loop', [
        { t: 'figure', title: 'Garden water loop', groups: [
          { label: 'Garden air', nodes: [
            { id: 'cap condensers', label: '+Y cap condensers' },
            { id: 'dew gutters', label: 'Dew gutters (2)' },
            { id: 'garden air', label: 'Garden air', note: 'Open water evaporates into it' },
          ] },
          { label: 'Streams', nodes: [
            { id: 'spring basins', label: 'Spring basins (6)' },
            { id: 'big falls', label: 'Big falls (6)' },
            { id: 'terrace falls', label: 'Terrace falls (7 per stream)' },
            { id: 'valley runs', label: 'Valley runs' },
          ] },
          { label: 'River loop', nodes: [
            { id: 'water.reservoir', label: 'river loop = garden supply storage (water.reservoir, above the intake sills)' },
            { id: 'water.river_booster', label: 'River boosters (3)', note: 'water.river_booster_0…2 keep the current' },
            { id: 'water.spring_pump', label: 'Spring lift pumps (6)', note: 'water.spring_pump_0…5, DN300 risers' },
          ] },
          { label: 'Users of river water', nodes: [
            { id: 'irrigation manifold', label: 'Irrigation manifold (terraces)' },
            { id: 'soil drainage', label: 'Soil drainage' },
            { id: 'misting masts', label: 'Misting masts (12)' },
            { id: 'fountain sumps', label: 'Fountain sumps', note: 'Recirculate' },
          ] },
          { label: 'Water Recovery, sector 5', nodes: [{ id: 'water.controller', label: 'Water Recovery', note: 'Connected by the spoke E riser' }] },
        ], links: [
          { from: '+Y cap condensers', via: 'drain', to: 'dew gutters (2)' },
          { from: 'dew gutters (2)', via: 'drain', to: 'spring basins (6)' },
          { from: 'spring basins (6)', via: 'each spring feeds its big fall', to: 'big falls (6)' },
          { from: 'big falls (6)', via: 'flow', to: 'terrace falls (7 per stream)' },
          { from: 'terrace falls (7 per stream)', via: 'flow', to: 'valley runs' },
          { from: 'valley runs', via: 'flow into the river', to: 'river loop = garden supply storage (water.reservoir)' },
          { from: 'river boosters (3)', via: 'keep the river current', to: 'river loop = garden supply storage (water.reservoir)' },
          { from: 'river loop = garden supply storage (water.reservoir)', via: 'suction at each stream mouth', to: 'spring lift pumps (6)' },
          { from: 'spring lift pumps (6)', via: 'DN300 risers', to: 'spring basins (6)' },
          { from: 'river loop = garden supply storage (water.reservoir)', via: 'supply', to: 'irrigation manifold (terraces)' },
          { from: 'irrigation manifold (terraces)', via: 'irrigation', to: 'soil drainage' },
          { from: 'soil drainage', via: 'drainage', to: 'river loop = garden supply storage (water.reservoir)' },
          { from: 'river loop = garden supply storage (water.reservoir)', via: 'supply', to: 'misting masts (12)' },
          { from: 'misting masts (12)', via: 'mist', to: 'garden air' },
          { from: 'river loop = garden supply storage (water.reservoir)', via: 'supply, recirculating', to: 'fountain sumps' },
          { from: 'open water (streams, basins, fountain sumps)', via: 'evaporation', to: 'garden air' },
          { from: 'garden air', via: 'condensation', to: '+Y cap condensers' },
          { from: 'Water Recovery (sector 5)', via: 'spoke E riser, both directions', to: 'river loop = garden supply storage (water.reservoir)' },
        ] },
      ]),
    ],
  });

  // ============================================================ MANUALS: garden (doc.garden)
  man({
    id: 'CROP-LIGHT', rev: 5, title: 'Crop lighting schedules', kind: 'service', terminal: 'doc.garden', canonical: true,
    covers: { interfaces: ['LGT_CTL@1'] },
    legacy: { '1': 'operation', '2': 'controls', '3': 'during-work.harvest' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Run the crop bay lights on their photoperiod and the terrace lamps on the evening or night setting from the Grow hall panel (lighting.crop_bays, lighting.garden, LGT_CTL).' },
        { t: 'p', text: 'The orbit gives eclipses of up to 55 min every 7–8 h, which crops do not tolerate as a photoperiod. The crop bays therefore run on an artificial schedule tied to the 24 h ship day.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Lighting circuit supplied', 'The lamp power of the area: READ lighting.crop_bays.power at the Grow hall programming terminal.', 'No supply: the lamps stay dark (E-LGT-0601).'],
          ['Schedule in force', 'READ lighting.crop_bays.schedule and lighting.garden.schedule.', 'A schedule other than the one you want: the lamps follow the schedule, not the switch you expect.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'Both switches are on the Grow hall lighting and care panel in Grow Hall A (LED CONTROL · SEEDLINGS), beside the Grow hall programming terminal.' },
        { t: 'table', columns: ['Control (legend)', 'Bound procedure', 'Effective operands'], rows: [
          ['CROP LIGHTS · AUTO / MANUAL (lighting.crop_bays.manual_switch)', 'lighting_circuit_select (bindings crop_lights_manual_switch, crop_lights_auto_switch)', 'MANUAL keeps the grow lights on; AUTO returns them to the crop_16h photoperiod'],
          ['TERRACE LAMPS · EVENING / NIGHT (lighting.garden.evening_switch)', 'set_light_schedule (bindings bind.garden_evening_switch_on, bind.garden_evening_switch_off)', 'EVENING: lights = lighting.garden, schedule always, level 80 %; NIGHT: schedule night_only, level 60 %'],
        ] },
        { t: 'p', text: 'These switches change lamp output only. They do not repair Loop B or its cooling.' },
        { t: 'h', n: 'schedules', text: 'Schedules' },
        { t: 'table', columns: ['Schedule', 'Light'], rows: [
          ['crop_16h', '16 h of light, 06:00 to 22:00 ship time (the crop bay default)'],
          ['crop_12h', '12 h of light, 07:00 to 19:00 ship time'],
          ['ship_day', 'Daylight make-up by day, a night level at ship night'],
          ['night_only', 'Light at ship night only (the garden default)'],
          ['always', 'Full demand at all hours'],
          ['off', 'No light'],
        ] },
        { t: 'p', text: 'The level setting scales the output of the schedule. ctl.lighting runs crop_light_schedule at start-up (lighting.crop_bays on crop_16h at level 100 %). The home core lights follow the rules core_quiet_2230 (level 30 % at 22:30) and core_morning_0630 (level 70 % at 06:30). Typed members of LGT_CTL: IF-LGT-CTL-001.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'steps', items: [
          'At the Grow hall panel set TERRACE LAMPS · EVENING / NIGHT to EVENING or NIGHT.',
          'To keep the grow lights on outside the photoperiod set CROP LIGHTS · AUTO / MANUAL to MANUAL; set AUTO to return to crop_16h.',
          'To change a level or schedule operand, aim at the switch, press Q, edit the operands of its installed binding on the Ops tablet and Save, then lower the tablet and operate the switch.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'A switch change is applied by the lighting controller within its next cycle (4 s). Leaving the terminal is safe. The lamps draw real power: the crop bays about 420 kW at full demand.' },
        { t: 'h', n: 'harvest', text: 'Harvest and cold room' },
        { t: 'p', text: 'Harvest and cold-room quantities are not set by these lights. They are in the record records.log.cold_room (Pantry · cold room inventory), read at the Haven A records terminal. Read the date of its last entry before using its numbers.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'READ lighting.garden.schedule shows always (EVENING) or night_only (NIGHT).',
          'READ lighting.crop_bays.power shows the lamps drawing power during their photoperiod, or after MANUAL.',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Physical remedy'], rows: [
          ['Lamps dark although the schedule demands light (E-LGT-0601)', 'The supply of the lighting circuit and its breaker.', 'Restore the supply (POWER-SERVICE).'],
          ['Crop lights stay on after AUTO', 'The switch reads MANUAL, or the binding did not run.', 'Set the switch to AUTO again and read the schedule.'],
          ['Terrace lamps do not follow the switch', 'The installed binding for the switch, on the Ops tablet at the switch.', 'Restore the binding operands on the Ops tablet, Save, operate the switch again.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: [], errors: ['E-LGT-0601', 'E-LGT-0602'] }),
    ],
  });

  man({
    id: 'GARDEN-CARE', rev: 5, title: 'Garden care routines and robots', kind: 'service', terminal: 'doc.garden', canonical: true,
    covers: {},
    legacy: { '1': 'operation', '2': 'controls', '3': 'background' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Run the garden care rounds (care routine for garden.biome and garden.crop_bays) with the CARE · ROUNDS button or the 07:00 rule.' },
        { t: 'p', text: 'Garden care robots (wheeled and legged units) patrol the terraces for pruning, weeding, pollination support and sensor rounds. They dock at the kiosks.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Care routine setting', 'READ garden.biome.care_routine and garden.crop_bays.care_routine at the Grow hall programming terminal.', 'off: no rounds run (E-BIO-0702).'],
          ['Care robots supplied', 'The power of the care robots and their kiosks.', 'Unpowered robots: the routine cannot run (E-BIO-0702).'],
          ['Plant stress', 'READ garden.biome.stress and garden.crop_bays.stress.', 'A stress other than none: E-BIO-0701.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'table', columns: ['Control (legend)', 'Bound procedure', 'Effective operands'], rows: [
          ['CARE · ROUNDS (garden.crop_bays.care_button), Grow hall lighting and care panel, Grow Hall A', 'garden_care_rounds (bind.garden_care_button)', 'care_routine standard for garden.biome and garden.crop_bays; stress readings logged'],
        ] },
        { t: 'h', n: 'routines', text: 'Routines' },
        { t: 'p', text: 'ctl.garden runs garden_care_rounds at 07:00 (rule garden_care_0700). Crop and terrace lamps are set at the Grow hall panel (CROP-LIGHT). Plot and coop arrangements are posted notices (NOTICE-GDN-09, records.notice.garden_hens), not settings.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'steps', items: [
          'At the Grow hall lighting and care panel press CARE · ROUNDS. Work shows garden_care_rounds.',
          'Read the logged garden and crop stress when the run is done.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'The routine sets the care routine and reads the stress of both areas. Leaving the terminal is safe. Biological effects accumulate over days, not minutes.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'garden_care_rounds ends and logs garden_stress and crop_stress.',
          'READ garden.biome.care_routine shows standard.',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Physical remedy'], rows: [
          ['Care routine suspended (E-BIO-0702)', 'care_routine reads off; the care robots are powered.', 'Press CARE · ROUNDS; restore the supply of the robots.'],
          ['Garden stress (E-BIO-0701)', 'The stress factor: light, water, air, temperature or care.', 'Light: CROP-LIGHT. Water: WATER-SERVICE. Care: press CARE · ROUNDS.'],
          ['Optic not tracking (E-LGT-0602)', 'Drive supply, damage, or optics mode park.', 'Restore the supply of the optics drive; leave park mode.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: [], errors: ['E-BIO-0701', 'E-BIO-0702', 'E-LGT-0602'] }),
      C('background', 'Specimen domes (design note)', [
        { t: 'p', text: 'Alien species grow only inside the sealed negative-pressure domes. Dome pressure below −50 Pa relative to the garden is normal. A dome at or above garden pressure is logged; the vestibule interlock keeps both doors from opening together (mechanical).' },
      ], { collapsed: true }),
    ],
  });

  // ============================================================ MANUALS: robotics extra (doc.robotics)
  ifMan('FAB_CTL', {
    rev: 2,
    title: 'Fabricator interface', terminal: 'doc.robotics', equipment: ['fab.printer_a'], ops: ['fabricate'],
    purpose: `FAB_CTL runs documented fabrication jobs on the Fabrication Hall machines (wire-laser metal printers, polymer printers, electronics assembly). A job produces stock items that enter the stores inventory once.`,
    operation: `A job reserves feedstock on acceptance, runs for its documented time, then passes an acceptance test before its item enters stock. Jobs continue if the issuing procedure ends. Saving the procedure again, or pressing its START button while it runs, does not duplicate a job already accepted.`,
    params: `fabricate · job (FAB_JOB, required): a job record ID from the job catalogue (FAB-SERVICE §2), e.g. fab.jobs.link_module_cl2. fabricate · quantity (INT, required).\nfeedstock (MASS, observation), queue (observation).
Observations: state (ENUM idle/running/paused/stalled/waiting), temperature (build chamber, TEMPERATURE), progress (FRACTION of the current unit).`,
    example: `fab.printer_a.fabricate\n  job = fab.jobs.link_module_cl2\n  quantity = 1\n  RESULT build\nWAIT build.done\n  TIMEOUT 3 h`,
    prereq: `Feedstock for the job; machine power and cooling (loop A); job record readable.`,
    effects: `Consumes feedstock and energy; adds heat to loop A; produces stock with a recorded acceptance test.`,
    completion: `done: item accepted and added to stock (the stock ID is in the handle result). failed: acceptance test failed or feedstock exhausted; consumed material is not returned.`,
    errors: `E-FAB-* codes at this terminal. FAB-SERVICE §2.`,
  });

  ifMan('STORES', {
    title: 'Stores inventory interface', terminal: 'doc.robotics', equipment: [],
    purpose: `STORES exposes inventory observations of the stores system. Inventory is normally read at the Stores terminals (Aquaponics & Stores, Spares Vault) without code: search by stock ID, name, model or category and open the item record.`,
    operation: `Each item record shows identity and specification, recorded quantity, location, reservation, and the condition history (test results with their source and date). Browsing reserves nothing. Robot and fabrication jobs update reservations, quantities and locations.`,
    params: `Observations only. Stock IDs (stores.*) are used as STOCK<X> values in service procedures; the declared type of the item decides where it can be used.
Observations: items (INT, number of stock records), last_update (TEXT, ship time of the last inventory change).`,
    example: `Stores terminal search: "link"\n\n  stores.service_link_module_b   CL-2   locker B   qty 1   test passed D188 (bench, T. Varga)\n  stores.locker_c.link_09        CL-2   locker C   qty 1   recorded pass D97\n\nIn a procedure:\n  spare : STOCK<CTL_LINK> = stores.service_link_module_b`,
    prereq: `None for reading at a Stores terminal.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-STO-* codes at this terminal. STORES-GUIDE §2.`,
  });

  // ---- FAB-SERVICE begin
  // Note: RC16-g4b-1: the job table, per-unit times and inputs come from the FAB_JOB records (the same data FAB_CTL.fabricate and the build read); no job is named twice in source.
  const fabSections = (jobs) => {
    const CT = O.controls, ctl = (id) => (CT && CT.get ? CT.get(id) : null);
    const legend = (id, d) => { const c = ctl(id); return c && c.legendLines ? c.legendLines.join(' · ') : d; };
    const fmtMin = (m) => m + ' min' + (m >= 60 ? ' (' + Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') + ')' : '');
    const kg = (x) => String(x);
    const diag = (O.diag && O.diag.defs ? O.diag.defs() : []).filter((g) => /^E-FAB-/.test(g.code)).map((g) => g.code);
    const start = legend('fab.printer_a.start_button', 'START JOB'), stop = legend('fab.printer_a.stop_button', 'FABRICATOR · STOP');
    const std = jobs.find((j) => j.id === 'fab.jobs.link_module_cl2') || jobs[0];
    const perUnit = (j) => j.data.minutes + j.data.qaMinutes;
    return [
      C('operation', 'Operation', [
        { t: 'p', text: 'Produce stock items on Fabricator A (fab.printer_a, Fabrication Hall, hosted by ctl.fabrication) from documented job records: kits and feedstock go in, each finished unit passes an acceptance test, and only a passed unit enters the stores inventory.' },
        { t: 'p', text: 'The machine builds one order at a time, one unit after another. A unit draws its inputs when it starts, runs for the print time plus the acceptance test, and is stocked or scrapped when the test ends. Fabrication does not install anything: a module is fitted by robot work (ROBOT-SERVICE). Typed members: IF-FAB-CTL-001 (FAB_CTL) and IF-FAB-DRV-001 (FAB_DRV).' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Machine supply and condition', 'READ fab.printer_a.state; the Fabricator A job panel lamp.', 'state stalled: no supply or the machine is damaged (E-FAB-0503).'],
          ['Build chamber temperature', 'READ fab.printer_a.temperature; the machine takes its cooling from loop A (THERM-SERVICE).', 'Above 55 degC the unit pauses until the chamber cools (E-FAB-0504).'],
          ['Kit for the job', 'Open the kit item record at a Stores terminal (STORES-GUIDE): quantity and reservations. The kit of the job is named in the job catalogue below.', 'No unreserved kit: the order is refused at acceptance, or its unit does not start (E-FAB-0502).'],
          ['Feedstock for the job', 'READ fab.printer_a.feedstock (unreserved mass on the line), or the feedstock item records at a Stores terminal.', 'Less unreserved feedstock than the order needs: refused at acceptance, or the build ends at the next unit (E-FAB-0501).'],
          ['Job record readable', 'The job record fab.jobs.* opens at the Robotics terminal.', 'Not a supported FAB_JOB, unreadable, or quantity outside 1 to 10 (E-FAB-0505).'],
          ['Host controller and binding', 'READ ctl.fabrication.state at the Robotics programming terminal; the installed bindings of the START control on the Ops tablet at the control.', 'START does nothing, or Work shows the request not taken (E-FAB-0507).'],
          ['Fabricator free', 'READ fab.printer_a.state and queue.', 'Another order holds the machine: a later order waits its turn in order of arrival.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'Both controls are on the Fabricator A job panel in the Fabrication Hall, beside the Robotics programming terminal. They run installed programs through bindings on ctl.fabrication.' },
        { t: 'table', columns: ['Control', 'Panel', 'Bound procedure', 'Effective operands'], rows: [
          ['fab.printer_a.start_button · ' + start, 'Fabricator A job panel', 'bind.printer_a_start_button runs fabricate_part (BUSY: a second press while an order is running is ignored)', 'job = ' + std.id + ', quantity = 1'],
          ['fab.printer_a.stop_button (red) · ' + stop, 'Fabricator A job panel', 'fabrication_stop calls printer.stop (REPEAT IGNORE)', 'none; ends the running build'],
        ] },
        { t: 'p', text: 'fabricate_part calls fab.printer_a.fabricate and waits for the order with TIMEOUT 4 h. The request event FABRICATE starts the installed fabrication_order, which serves orders in order of arrival: reserve_inputs, claim, build, release_inputs, release.' },
        { t: 'h', n: 'job-catalogue', text: 'Job catalogue' },
        { t: 'p', text: 'One row per fabrication job record. Time per unit is print time plus acceptance test and assumes a free machine; each unit draws the kits and feedstock shown at its start.' },
        { t: 'table', columns: ['Job record', 'Product', 'Time per unit', 'Kits per unit', 'Feedstock per unit', 'Power while building'], rows: jobs.map((j) => [j.id, j.data.output.name.replace(/ \(fabricated\)$/, '') + ' (' + j.data.output.model + ')', fmtMin(perUnit(j)) + ': print ' + j.data.minutes + ' min, test ' + j.data.qaMinutes + ' min', j.data.inputs.length ? j.data.inputs.map((x) => x.stock + ' × ' + x.qty).join(', ') : 'none', j.data.feed.map((x) => x.stock + ' ' + kg(x.kg) + ' kg').join(', '), j.data.powerKW + ' kW']) },
        { t: 'p', text: 'The radiator patch plate is applied by robot work under THERM-SERVICE §5. The CL-2 module is a CTL_LINK stock item and can be named as the replacement in ROBOT-SERVICE.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'order', text: 'Order the standard CL-2 module' },
        { t: 'steps', items: [
          'Check the conditions under Before starting, in particular the kit and the feedstock.',
          'At the Fabricator A job panel press ' + start + '. Work shows the order accepted, then the inputs reserved.',
          'Leave the panel. The order continues without you; read progress in Work.',
          'When Work reports the order done, open the output item at a Stores terminal (see Completion).',
        ] },
        { t: 'h', n: 'other-job', text: 'Order another job or quantity' },
        { t: 'steps', items: [
          'To change the job or quantity, aim at the START control, press Q and edit the operands of its binding bind.printer_a_start_button on the Ops tablet; or write a procedure at the Robotics programming terminal that calls fab.printer_a.fabricate with job (a FAB_JOB record from the catalogue) and quantity (1 to 10).',
          'Raise the TIMEOUT of the wait on the order to at least the time per unit times the quantity; an order that outlasts the wait is reported failed by its run.',
          'Save, leave the tablet or the terminal and press the bound control, or start the procedure.',
        ] },
        { t: 'h', n: 'stop', text: 'Stop a running build' },
        { t: 'steps', items: [
          'At the Fabricator A job panel press ' + stop + '.',
          'The build ends after the current step as E-FAB-0508. A unit in progress is abandoned and its inputs are not returned; reservations not yet consumed are released.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'list', items: [
          'Acceptance: fabrication_order reserves the kits and feedstock for the whole order in the inventory record. Reservations are taken only from quantity that no other order has reserved; if any input is short, nothing is reserved and the order fails (E-FAB-0502 kit, E-FAB-0501 feedstock).',
          'Queue: orders wait for the machine in order of arrival; Work notes "fab.printer_a assigned" when the order holds it.',
          'Each unit: the kits and the feedstock of one unit are drawn from the recorded stock and from the order reservation when the unit starts. A unit starts only when its kit and its feedstock are on the line, free of the reservations of other orders; otherwise the build ends (E-FAB-0502 / E-FAB-0501) and stocks the units already passed.',
          'Phases: running (progress shows the fraction of the order), paused above 55 degC chamber temperature, stalled without supply. The build adds heat to loop A.',
          'Leaving the terminal is safe: the order continues when the issuing procedure ends. Saving the procedure again or pressing START while it runs does not duplicate the accepted order.',
          'Stop: ' + stop + ' abandons the running unit; consumed inputs are not returned.',
        ] },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'The order handle reads done and its result lists the output stock ids, one per unit (stores.fab.<job>_<number>). Check each item at a Stores terminal: it sits at the Fabrication Hall output rack and its condition history shows the acceptance test passed, source fab.printer_a QA.',
          'The kit and feedstock quantities have fallen by exactly the units started; no reservation of the order remains.',
          'fab.printer_a.state reads idle.',
          'Dependent work: the product is not installed by this page. A CTL_LINK module is fitted by a replace job (ROBOT-SERVICE); the patch plate by robot work (THERM-SERVICE §5).',
        ] },
        { t: 'p', text: 'Acceptance test: a unit that fails its test is scrapped, not stocked, and its inputs are not returned. With after_qa_fail = stop (the installed default) the order ends failed on the first failed unit (E-FAB-0506) after stocking the units already passed; with continue the remaining units are still built and the order ends failed at the end, naming how many units were stocked.' },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Remedy'], rows: [
          ['START pressed, Work shows no new order', 'Control panel lamp; the bindings of ctl.fabrication; READ ctl.fabrication.state. A running order ignores a second press.', 'Restore the host controller, or the binding on the Ops tablet at the control (E-FAB-0507). If an order is running, wait or stop it.'],
          ['Order refused at acceptance, E-FAB-0502', 'The kit item record at a Stores terminal: quantity and reservations of other orders.', 'Wait for the other order, or obtain kits; reservations of other orders do not count as free.'],
          ['Order refused or build ended, E-FAB-0501', 'READ fab.printer_a.feedstock against the order need (kg per unit times quantity).', 'Restock the feedstock records, or order fewer units.'],
          ['state stalled, no progress', 'Supply to fab.printer_a and the machine condition (INSPECT fab.printer_a).', 'Restore supply (POWER-SERVICE) or repair the machine (E-FAB-0503).'],
          ['state paused', 'READ fab.printer_a.temperature, above 55 degC; loop A flow and radiators.', 'Restore loop A cooling (THERM-SERVICE); the unit resumes when the chamber has cooled (E-FAB-0504).'],
          ['Order failed, E-FAB-0506', 'The result lists the units stocked; the failed unit is not in stock.', 'Order again. Inputs of the scrapped unit are gone; check the kit and feedstock first.'],
          ['Order failed, E-FAB-0505', 'Job id and quantity of the request.', 'Use a job record from the catalogue and a quantity from 1 to 10.'],
          ['Order failed, E-FAB-0508', 'Was the red STOP pressed or an order program stopped the build?', 'Order again; the abandoned unit and its inputs are lost.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: [], errors: diag }),
    ];
  };
  let fabBuilt = null;
  man({
    id: 'FAB-SERVICE', rev: 5, title: 'Fabrication Hall · production and job catalogue', kind: 'service', terminal: 'doc.robotics', canonical: true,
    covers: { equipment: ['fab.printer_a'], interfaces: ['FAB_CTL@1'] },
    legacy: { '1': 'operation', '2': 'controls.job-catalogue' },
    get sections() {
      if (fabBuilt) return fabBuilt;
      const jobs = O.records && O.records.list ? O.records.list((r) => r.type === 'FAB_JOB') : [];
      if (!jobs.length) return [C('operation', 'Operation', [{ t: 'p', text: 'The fabrication jobs are not registered yet.' }])];
      fabBuilt = fabSections(jobs);
      return fabBuilt;
    },
  });
  // ---- FAB-SERVICE end

  man({
    id: 'STORES-GUIDE', rev: 2, title: 'Stores · reading item records', kind: 'service', terminal: 'doc.robotics',
    covers: { interfaces: ['STORES@1'] },
    sections: [
      S(1, 'Locations', `Spares Vault · Deck −2 (sector 6, service lift R-5 from the Fabrication Hall): lockers A–D (electronics, link modules), cages (bulk spares, harnesses, robot parts) and the returns bin. Aquaponics & Stores (sector 3): consumables (stores.aqua.*: filters, sorbent, garden supplies). Fabrication output rack: Fabrication Hall.`),
      S(2, 'Condition history', `Each test result keeps its source and date. "Recorded pass" means a pass entered in the record, not a fresh test. Lockers A–D were last audited on D172 (O. Walsh); anything moved since without a job record may not be where the record says. A robot's pre-install test is the only fresh test in a service job.`),
    ],
  });

  // ============================================================ MANUALS: science (doc.science)
  // Note: IF-SCI-OBS-001 also documents the SCI_DET detector primitives (catalogue manual field of both codes).
  ifMan('SCI_OBS', {
    rev: 2, title: 'Science observation interface', terminal: 'doc.science', equipment: ['science.telescope', 'science.survey_imager'], ops: ['observe', 'finish_job'],
    purpose: `SCI_OBS runs an observation with the observatory telescope on the spindle despun platform (science.telescope, host ctl.science) and stores the result in a record archive (RX_STORE).`,
    operation: `The telescope rides the despun platform (PNT_CTL) and sees within 110° of −Y. observe() registers one observing job on the instrument (a new job supersedes the old one); it does not open anything. The installed controller observation_control (ctl.science, 1 Hz) does the rest through the primitives: it asks the platform drive to track the job target, opens the shutter only while the target is visible, pointing has settled below 0.05° and the detector is below −40 degC, and calls finish_job when the job has collected its duration or passed its allowance (three times the duration divided by the duty cycle, plus 30 min). finish_job reads out and stores the record with source and time; an integration cut short stores a partial record (E-SCI-0304).`,
    params: `observe · target (ENUM, required): declared targets in the reference block (calliope_day, calliope_night, aurora, rings, thalia, relay_a, deep_field, solar_corona).\nobserve · duration (DURATION, required). 20–120 s typical; longer exposures blur with pointing drift.\nobserve · destination (RX_STORE, required): archive record for the result.
Observations: detector_temperature (TEMPERATURE; the telescope needs its cryocooler below −40 degC), state (ENUM idle/waiting/integrating).`,
    example: `PROCEDURE observe_once\n\nSETTINGS\n  scope   : SCI_OBS  = science.telescope\n  target  : ENUM     = thalia\n  archive : RX_STORE = records.incoming\n\nSTEPS\n  010  scope.observe\n         target = target\n         duration = 40 s\n         destination = archive\n         RESULT plate\n\n  020  WAIT  plate.done\n         TIMEOUT 5 min\nEND`,
    prereq: `Target observable (READ science.telescope.observable); platform pointed; detector cold; destination archive writable.`,
    effects: `Uses archive space. Slewing the despun platform shares pointing time with the comms mast.`,
    completion: `done: frames stored in the destination when the job is finished. failed: target out of field, archive full or unreachable, or nothing integrated before the allowance ran out (E-SCI-0303).`,
    errors: `E-SCI-* codes at this terminal. OBS-OPS §2.`,
    extra: [
      S(9, 'SCI_DET · detector, shutter and job register', `science.telescope and science.survey_imager declare SCI_DET v1:\n\n  shutter_request     BOOL       open (TRUE) or close the shutter\n  shutter             BOOL       shutter open\n  job_state           ENUM       none | waiting | integrating\n  job_target          ENUM       target of the registered job, or none\n  job_integrated      DURATION   valid integration collected\n  job_duration        DURATION   integration requested\n  job_age             DURATION   time since the job was registered\n  job_allowance       DURATION   3 × duration ÷ duty cycle + 30 min\n  target_visible      BOOL       field of regard, sun keep-out, illumination, occultation\n  detector_temperature TEMPERATURE (telescope only)\n  finish_job()        closes the shutter, reads out, stores the record, ends the job\n\nThe detector integrates only while the shutter is open and light from the target reaches it. Whether it opens is decided by observation_control, an installed program: edit it at the Science programming terminal to change the cold limit or the settle criterion.`, true),
      S(10, 'Starting and stopping', `The EXPOSE · THALIA LIMB button on the telescope exposure panel beside the Science programming terminal starts observe_target with target = thalia through its binding (REPEAT BUSY); the survey imager\'s own EXPOSE button starts the same procedure with scope = science.survey_imager. BRACKET · COMPACT and BRACKET · LONG start bracketed_series with target = thalia and plates = 2 or 4 (OBS-PLATES §4). EXPOSURE STOP runs observation_abort, which finishes the registered job at once (partial record). Closing a terminal or a WAIT timeout stops no exposure.`),
    ],
  }).covers.interfaces.push('SCI_DET@1');

  man({
    id: 'OBS-OPS', rev: 8, title: 'Observatory operations', kind: 'service', terminal: 'doc.science', store: 'store.observatory', canonical: true,
    covers: { interfaces: ['SCI_OBS@1'] },
    legacy: { '1': 'controls', '2': 'troubleshooting', '3': 'records' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Run single observations with the observatory telescope or the survey imager and store each result as a record in a plate archive (SCI_OBS, SCI_DET); bracketed series and plate measurement are in OBS-PLATES.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Instrument and platform have supply', 'Power terminal: the observatory circuit and the despun platform science.despun_mount (POWER-SERVICE).', 'observe is refused with E-SCI-0301.'],
          ['Controller observation_control is installed and running', 'Observatory programming terminal, Programs: ctl.science, observation_control.', 'The job stays waiting: nothing opens the shutter.'],
          ['Detector below −40 degC (telescope only)', 'READ science.telescope.detector_temperature.', 'E-SCI-0302 is logged and the job waits; the shutter stays closed.'],
          ['Target observable', 'READ science.telescope.observable, or target_visible while a job is registered.', 'The job waits; with no valid integration before its allowance runs out it ends with E-SCI-0303.'],
          ['Platform pointing settled below 0.05 deg (telescope only)', 'READ science.despun_mount.pointing_error.', 'The shutter stays closed while the error is larger.'],
          ['Destination archive writable', 'The store behind the destination (store.observatory for records.observatory_plates) has supply and free space.', 'The record is not stored: E-SCI-0305.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'h', n: 'instrument', text: 'Instrument and archive' },
        { t: 'p', text: 'The telescope science.telescope rides the despun platform science.despun_mount, sees within 110° of −Y and has visible and near-IR cameras. It is controlled from Observatory · CONTROL ROOM; the Telescope Hall derotator console is its local panel. The survey imager science.survey_imager sits in the lower hull, sector 2, scans as the ship spins and sees its target only a few percent of the time. Plates are archived in the PLATE ARCHIVE room and on store.observatory (exposure zone ext.ring.s2).' },
        { t: 'h', n: 'panel', text: 'Telescope exposure panel' },
        { t: 'p', text: 'The panel stands beside the Observatory programming terminal in the CONTROL ROOM. Each button runs an installed binding on ctl.science.' },
        { t: 'table', columns: ['Control', 'Bound procedure', 'Effect'], rows: [
          ['EXPOSE · THALIA LIMB', 'observe_target (scope = science.telescope, target = thalia)', 'Points the platform at the target, then registers a 40 s observation that stores its record in records.observatory_plates. The button reports busy until the run ends.'],
          ['EXPOSE · SURVEY IMAGER', 'observe_target (scope = science.survey_imager, target = thalia)', 'The same procedure with the survey imager.'],
          ['EXPOSURE · STOP', 'observation_abort', 'Ends the registered telescope job at once and stores what was integrated (partial record, E-SCI-0304).'],
          ['SURVEY IMAGER · STOP', 'observation_abort (scope = science.survey_imager)', 'The same for the survey imager.'],
          ['BRACKET · COMPACT, BRACKET · LONG', 'bracketed_series (plates = 2 or 4)', 'Calibration, target and calibration plates; see OBS-PLATES §4.'],
        ] },
        { t: 'h', n: 'controller', text: 'How an exposure runs' },
        { t: 'p', text: 'observe registers one observing job on the instrument (a new job supersedes the old one); it does not open anything. The installed controller observation_control (ctl.science, 1 Hz) asks the platform drive to track the target, opens the shutter only while the target is visible, pointing has settled below 0.05 deg and the detector is below −40 degC, and calls finish_job when the job has collected its duration or is older than its allowance (three times the duration divided by the duty cycle, plus 30 min). Edit observation_control at the Observatory programming terminal to change the cold limit or the settle criterion.' },
      ]),
      C('procedure', 'Procedure', [
        { t: 'steps', items: [
          'Check the conditions under Before starting.',
          'At the Telescope exposure panel press EXPOSE · THALIA LIMB (or EXPOSE · SURVEY IMAGER). The panel status shows the accepted press and its run.',
          'To observe another target or duration, edit the operands of the binding on the Ops tablet at the button, or the SETTINGS of observe_target at the Observatory programming terminal, and Save; then press the button again.',
          'Follow the run in Work and read job_state and shutter at the programming terminal.',
          'When the run ends, open the new record in DOC Records and read target, exposure, pointing error, instrument and quality.',
        ] },
        { t: 'p', text: 'Targets the telescope accepts: calliope_day, calliope_night, aurora, rings, thalia, relay_a, deep_field, solar_corona. The survey imager accepts calliope_day, calliope_night, aurora, rings and thalia. Exposures of 20 to 120 s are typical; longer exposures blur with pointing drift.' },
        { t: 'example', text: 'PROCEDURE observe_once\n\nSETTINGS\n  scope   : SCI_OBS  = science.telescope\n  target  : ENUM     = thalia\n  archive : RX_STORE = records.incoming\n\nSTEPS\n  010  scope.observe\n         target = target\n         duration = 40 s\n         destination = archive\n         RESULT plate\n\n  020  WAIT  plate.done\n         TIMEOUT 5 min\nEND' },
      ]),
      C('during-work', 'During work', [
        { t: 'list', items: [
          'Aiming: observe_target slews the platform (the run waits up to 15 min for the aim).',
          'Waiting: the job is registered and job_state reads waiting until the target is visible, pointing is settled and the detector is cold.',
          'Integrating: the shutter is open and job_integrated grows; job_state reads integrating.',
          'Ending: observation_control calls finish_job; the record is read out and stored.',
        ] },
        { t: 'p', text: 'Leaving the terminal is safe. Closing a terminal or a WAIT timeout stops no exposure; only EXPOSURE · STOP (or SURVEY IMAGER · STOP), finish_job or a newer observe ends a job. A newer observe on the same instrument fails the older job with E-SCI-0304.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'The run reads done and its record is in the destination archive with source and time.',
          'The record names the target, exposure, pointing error, instrument and quality.',
          'A run that failed with E-SCI-0304 stored a partial record: it is not a finished exposure.',
        ] },
        { t: 'p', text: 'A plate is not a finding. Compare it with archive plates of the same target and check instrument artefacts first. Observatory plate times carry the uncertainty of the observatory clock (TIME-SYNC §2); quality and position are in OBS-PLATES.' },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Remedy'], rows: [
          ['observe refused, E-SCI-0301', 'Supply of the telescope, of the despun platform and of ctl.science at a Power terminal.', 'Restore the supply (POWER-SERVICE); press the button again.'],
          ['Job stays waiting and E-SCI-0302 is logged', 'READ science.telescope.detector_temperature; it must be below −40 degC.', 'Check the cryocooler supply and the heat-sink loop A (THERM-SERVICE); the job continues once the detector is cold.'],
          ['Job waits, detector cold', 'READ target_visible. Outside the field of regard, sun keep-out, occultation or wrong illumination keep it false. The Flight Director console shows geometry.', 'Wait for the geometry or choose another target; with nothing integrated at the allowance the job ends with E-SCI-0303.'],
          ['Job waits, target visible, detector cold, shutter closed', 'READ science.despun_mount.pointing_error (must be below 0.05 deg) and check that observation_control is installed and running.', 'Restore platform supply; reinstall observation_control from its baseline if it was edited or removed.'],
          ['E-SCI-0304, partial record', 'Compare job_integrated with job_duration: pointing lost, target set, detector warmed, EXPOSURE · STOP pressed or a newer observe.', 'Repeat the exposure once the cause is gone.'],
          ['E-SCI-0305, no record stored', 'Supply and free space of the destination store.', 'Restore the store or choose another archive in the procedure SETTINGS.'],
          ['A plate shows an apparent change', 'Derotator ghost, hot pixels and reflections; the archive plates of the same target.', 'Repeat the exposure; treat the change as an artefact until it persists.'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['SCI_OBS'], errors: ['E-SCI-0301', 'E-SCI-0302', 'E-SCI-0303', 'E-SCI-0304', 'E-SCI-0305'] }),
      C('records', 'Dated records', [
        { t: 'p', text: 'Standing request R-0931 (P. Ionescu, D203): Thalia south limb at every opportunity, 40 s exposures, same filter. This record does not show whether the request is still open; see NOTICE-SCI-11.' },
      ], { collapsed: true }),
    ],
  });

  // ============================================================ MANUALS: docking (doc.docking)
  ifMan('DCK_CTL', {
    title: 'Docking and hull access sequencer interface', terminal: 'doc.docking', equipment: ['docking.sequencer'], ops: ['cycle', 'mission'],
    purpose: `DCK_CTL runs port and airlock sequences on the despun spindle and the ring hull access, and launches documented exterior robot missions.`,
    operation: `A port cycle operates the lock's own parts in the documented order (BND_CTL): hull_airlock is bnd.hull_door_6_* around atm.lock.hull_6, port_a and port_b are bnd.port_a_* / bnd.port_b_* around their vestibules atm.lock.port_a / port_b. It does not move craft. A mission sends an exterior robot or drone along a documented route (hull surveys, radiator survey, spindle survey) and returns imagery and condition reports; the crawler leaves and re-enters the vented hull airlock through its outer hatch.`,
    params: `cycle · port (ENUM, required): port_a, port_b, hull_airlock. From pressurised: both hatches and the valves closed, depress pump returns the lock air to the cabin down to 10 kPa, vent valve dumps the rest to below 0.3 kPa, 10 s vacuum hold; the hatches stay closed (hull_airlock about 6 min, a spindle vestibule about 5 min once the collar is synchronised). From vented or partial: outer hatch closed, equalisation valve from the cabin until the lock matches it and its fill-heated air has cooled (hull_airlock about 4 min). Spindle ports need the transfer collar synchronised.\nmission · route (ENUM, required): hull_survey_s6, hull_survey_s4, radiator_survey_b, spindle_survey.
Observations: port_a, port_b, hull_airlock (ENUM pressurised/vented/cycling/partial, from the measured lock pressure), collar_sync (BOOL, spindle transfer collar synchronised with the ring; spindle ports cycle only when true).`,
    example: `docking.sequencer.cycle\n  port = hull_airlock\n  RESULT vent\nWAIT vent.done\n  TIMEOUT 10 min\n\ndocking.sequencer.mission\n  route = radiator_survey_b\n  RESULT survey\nWAIT survey.done\n  TIMEOUT 45 min`,
    prereq: `Sequencer, hatch, valve and pump supply; cabin side pressurised for repressurisation; for missions a charged unit in the hangar or hull access bay and an open route.`,
    effects: `A vent cycle loses the air left below 10 kPa to space (about 9 kg for hull_airlock); a repressurisation draws cabin air, which the ECLSS makes up from the nitrogen and oxygen stores. Missions use robot energy and route access.`,
    completion: `done: sequence completed / robot returned with its report. failed: E-DCK-0801 lock did not hold (seal, hold check), E-DCK-0802 cabin side cannot repressurise, E-DCK-0806 a hatch, valve or the pump did not complete its step (interlock, stall, manual mode), route or unit fault.`,
    errors: `E-DCK-* codes at this terminal. DOCK-SERVICE §2.`,
  });

  man({
    id: 'DOCK-SERVICE', rev: 5, title: 'Spindle ports and hull access', kind: 'service', terminal: 'doc.docking',
    covers: { interfaces: ['DCK_CTL@1'] },
    sections: [
      S(1, 'Ports', `Despun spindle (−Y): hangar with the docked shuttle, four docking ports (A and B on the sequencer; C and D manual, capped), transfer collar synchronised with the ring, EVA base with suitports. Ring: HULL ACCESS · ROBOTS / CARGO airlock (hull_airlock) for robots and cargo only.`),
      S(2, 'Sequences and missions', `Port sequences run on docking.sequencer (ctl.docking). Every cycle is logged with its requesting console. Missions send robots.hull_crawler_c out through the vented hull airlock: hull_survey_s6, hull_survey_s4 (lower hull sector 4), radiator_survey_b (radiator group B panels), spindle_survey. Vent the airlock first (cycle hull_airlock); the crawler opens and closes the outer hatch bnd.hull_door_6_outer as it passes, and the mission repressurises the airlock when it is back. A survey observes and reports; it does not repair. A survey statement comes from a sensor reading only. Where the equipment has a damage reading, the record gives it. Where it has none, the record says condition not observed. It does not say undamaged, and it does not certify or seal anything.`),
      S(3, 'Port log', `The port log is held on store.ops_servers with a copy in store.havend. See the log record at Operations for the most recent entries.`),
      S(4, 'Airlock parts', `Each port and the hull airlock is a lock volume between two pressure-seated hatches: inner (cabin side) and outer (space or docking interface), a vent valve to space, an equalisation valve from the cabin and a depress pump that returns lock air to the cabin. The parts are separate BND_CTL / PUMP_CTL devices at the Life Support and docking terminals; their software interlocks (interlock_enabled, dp_limit) belong to each part (BND_CTL manual). The sequence checks itself: a hatch that closes without its seal, a vacuum hold that sees the pressure rise more than 1 kPa or a lock that cannot be matched to the cabin stops the cycle with the valves closed. A damaged outer seal leaks the lock to space; with the inner hatch closed the cabin keeps its pressure.`),
    ],
  });

  // ============================================================ MANUALS: operations (doc.ops) comms, flight, network, lifts
  ifMan('COM_RX', {
    rev: 3,
    title: 'Communications receiver interface', terminal: 'doc.ops', equipment: ['comms.receiver_b'], ops: ['receive'],
    purpose: `COM_RX is the interface of a comms receiver chain: antenna pointing, low-noise front-end, demodulator and the archive writer. receive() records one contact opportunity into an RX_STORE archive.`,
    operation: `The receiver powers its front-end about two minutes before the opportunity opens, locks to the carrier when geometry allows, and writes received frames to the destination as they arrive. The front-end dissipates heat into its cooling loop (receiver B: thermal loop B). If loop B outlet temperature passes the software trip on thermal.controller_b the receiver is inhibited; the fixed front-end cut-out acts at 58 degC and resets at 50 degC (THERM-SERVICE §7).\n\nWhat is recorded is what actually arrived. An interrupted reception leaves a partial record; nothing is filled in.`,
    params: `receive · contact (OP<OPPORTUNITY>, required): the handle returned by COM_PLAN.next_window. Use the RESULT name from that step.\nreceive · destination (RX_STORE, required): archive record, e.g. records.incoming.\nband (ENUM S/X/Ka-1/Ka-2): receive band. Receiver B front-end rates S 0.016, X 0.1, Ka-1 0.25, Ka-2 0.6 Mbit/s, never above the relay link capacity; Ka bands need pointing within 0.2 deg. Relay A forward traffic uses Ka-2 in acknowledged 0.5 MB blocks; one transfer chunk is at most 8 MB, so a larger dataset arrives as several chunks; an interrupted offer is stored as a partial (the frames that arrived whole) and resumes from its last block on a later pass.\nbulk (ENUM off/after_essential, default off): optional full-resolution plates held at relay A. after_essential requests them only when no other offer is startable; an offer of a higher class queued meanwhile takes over at the next block boundary and the plate resumes later.\nmode (ENUM standby/warming/active/inhibited/cut-out/unpowered/damaged), link_rate, received: observations.\ntemperature, lock, pointing_error, ready: observations.`,
    example: `READ comms.receiver_b.temperature INTO rx_t\nREAD comms.receiver_b.ready INTO ready\n\n(see receive_next_package at the Comms programming terminal)`,
    prereq: `Opportunity open; antenna pointing available; receiver powered from power.bus.s1; front-end cooled by loop B (supply at baseline); archive writable.`,
    effects: `Front-end heat load of several kilowatts on loop B while receiving. Archive space used.`,
    completion: `done: the contact closed and every frame received was written; the result lists frames and size. failed: inhibited (thermal trip), lost lock, archive unavailable; frames received before the failure remain stored.`,
    errors: `E-COM-* codes at this terminal. COMMS-SERVICE §5.`,
  });

  ifMan('COM_PLAN', {
    title: 'Contact planning interface', terminal: 'doc.ops', equipment: ['comms.relay_a'], ops: ['next_window'],
    purpose: `COM_PLAN (comms.relay_a, host ctl.comms) predicts contact opportunities with moored buoy gateway G-2 on Calliope-3 through relay A (COMMS-ENDPOINTS §1), from the current trajectory, the relay ephemeris and the comms mast field of regard. next_window() returns a handle that follows one physical opportunity.`,
    operation: `The handle state runs forecast → open → closed, or unreachable if a trajectory change removes the contact. Estimated open and close times are recomputed from the current trajectory; they are estimates, not timers. A missed opportunity is followed by the next one while geometry permits; request a new handle for it.`,
    params: `next_window: no parameters. Result OP<OPPORTUNITY> with flags open (only while open), opened and closed.\nrange (LENGTH): ship to relay A. elevation (ANGLE): relay A above the buoy gateway horizon; the buoy links only above 15 deg. Also window_open, next_open, delay, link_rate, mast_angle (the ring blocks beyond 110 deg from −Y), line_of_sight (Calliope-3 not occulting).`,
    example: `comms.relay_a.next_window\n  RESULT opportunity\nWAIT opportunity.open`,
    prereq: `Flight dynamics state available.`,
    effects: `None. Planning does not point antennas or power receivers.`,
    completion: `open flag set while the contact is open. done when it closes. failed (unreachable) if the geometry no longer permits contact.`,
    errors: `E-PLN-* codes at this terminal. COMMS-SERVICE §5.`,
  });

  // Note: IF-FLT-CTL-001 also documents the ENG_DRV valve drives (catalogue manual field of both codes).
  ifMan('FLT_CTL', {
    title: 'Flight control interface', terminal: 'doc.ops', equipment: ['flight.gnc', 'flight.engines'], ops: ['plan_burn', 'execute', 'disarm'],
    purpose: `FLT_CTL is the guidance, navigation and main propulsion interface (flight.gnc, host ctl.flight). It plans and executes translational burns with the two LOX/LH2 clusters on the spin axis and holds the ballast mode.`,
    operation: `Thrust acts only along the spin axis: the aft cluster pushes +Y, the fore cluster on the spindle pushes −Y, 250 kN each. A spinning ship of about 1.75 Mt cannot be turned to point its engines; instead a burn is placed in the orbit where the fixed axis best matches the requested direction. A plan is computed on the current trajectory estimate: start time, duration, cluster, propellant and the predicted period. execute() arms the plan: while the present time lies inside its window, burn_cluster names the cluster (aft or fore). FLT_CTL fires nothing itself. The installed controller burn_control (ctl.flight, 1 Hz) reads burn_cluster and thrust_limit and writes the ENG_DRV valve requests of flight.engines; outside a window it closes both. disarm() ends every armed or running window at once (E-FLT-0104); the Δv already delivered stays.\n\nA burn changes the orbit, and with it every later eclipse, contact window, observation geometry and exposure. Forecast handles follow the new trajectory.`,
    params: `plan_burn · direction (ENUM, required): prograde, retrograde, radial_out, radial_in.\nplan_burn · delta_v (SPEED, required): requested effective velocity change. Burns of a few tenths of a metre per second already move relay windows by minutes within a day.\nexecute · plan (OP<PLAN>, required): a completed plan on the current trajectory. A plan made before another burn is stale.\nthrust_limit (FRACTION): software throttle for both clusters; lower thrust lengthens the burn inside its window.\nballast_mode (ENUM auto/hold): see TRM_CTL. disarm: no parameters.
burn_cluster (ENUM none/aft/fore): cluster of the armed window containing the present time.
Further observations: attitude_error (ANGLE, spin-axis wobble from the centre-of-mass offset), periapsis and apoapsis (LENGTH, altitudes), mass (MASS, current ship mass estimate), eclipse_in (DURATION to the next umbra entry, 0 in eclipse), burn_state (ENUM idle/armed/burning).`,
    example: `PROCEDURE execute_burn\n\nSETTINGS\n  gnc       : FLT_CTL = flight.gnc\n  arm_key   : CTL_KEY = flight.gnc.burn_arm_key\n  direction : ENUM    = prograde\n  delta_v   : SPEED   = 0.4 m/s\n\nSTEPS\n  010  READ arm_key.position INTO key\n  020  IF key = on\n  030    gnc.plan_burn\n           direction = direction\n           delta_v = delta_v\n           RESULT plan\n  040    WAIT  plan.done\n           TIMEOUT 60 s\n  050    gnc.execute\n           plan = plan\n           RESULT burn\n  060    WAIT  burn.done\n           TIMEOUT 12 h\n  070  ELSE\n  080    LOG "burn arm key at SAFE: no burn planned"\n  090  ENDIF\nEND\n\nBINDING bind_burn_execute\n  ON      flight.gnc.burn_execute_button PRESSED\n  RUN     execute_burn\n            direction = prograde\n            delta_v = 0.4 m/s\n  REPEAT  BUSY\nEND\n\nThe installed revision is started by the guarded BURN EXECUTE button at the Flight Director burn controls with the BURN ARM key at ARM. Turning the key to SAFE runs burn_safe (gnc.disarm). Read-only lookup before and after: READ flight.gnc.period.`,
    prereq: `Propellant in the tank farm; feed power for the clusters (about 2.4 MW while burning); attitude error (wobble) within limits; ctl.flight operating (the engine valves close while it is not).`,
    effects: `Consumes propellant permanently (Isp 450 s). Changes the orbit period and all forecasts derived from it. Feed-power loss during a burn ends it short; the delta-v achieved remains.`,
    completion: `plan.done: plan computed (nothing fired). burn.done: the burn window ended with the planned thrust delivered. failed: thrust interrupted, the plan was stale or the burn was disarmed (E-FLT-0104); read delta_v_used.`,
    errors: `E-FLT-*, E-PLN-* at this terminal. E-FLT-0101 is reported by flight.engines: a valve is commanded open and no thrust follows (feed, supply). FLIGHT-OPS §3.`,
    extra: [
      S(9, 'ENG_DRV · main engine valve drives', `flight.engines declares ENG_DRV v1, the propellant valve drives of both clusters (250 kN each at 100 %).\n\n  aft_request, fore_request   FRACTION 0–100 %   valve request; holds until changed\n  aft_thrust, fore_thrust     FORCE kN           measured thrust\n  feed                        ENUM ready | unpowered | empty\n\nThrust follows the request while the feed has power and propellant; the valves close by themselves while ctl.flight is not operating. Only burn_control writes the requests. Editing it changes when and how hard the engines fire: the next Save takes effect within one second.`, true),
    ],
  }).covers.interfaces.push('ENG_DRV@1');

  ifMan('NET_CTL', {
    rev: 2,
    title: 'Network controller interface', terminal: 'doc.ops', equipment: [], ops: ['reconnect'],
    purpose: `NET_CTL is the interface of sector network switches and controller hosts: link status and path, and reconnection over an alternate path where one is installed.`,
    operation: `Sector switches net.sector.1 … net.sector.6 form a ring with a hub link. A lost segment is bypassed the other way round the ring automatically. reconnect(via) moves a controller to another installed path; it cannot create a path that is not installed.`,
    params: `link_status, path: observations.\nreconnect · via (required): an installed switch or link ID listed in the controller's installation record.
uplink (TEXT): the neighbour the node uses as its uplink (primary or the pre-cabled alternate). Controller hosts: ctl.thermal, ctl.power and ctl.lighting on net.sector.4 (alternate net.spoke.D); ctl.lifesupport and ctl.water on net.sector.5 (alternate net.spoke.E); ctl.garden on net.sector.3 (alternate net.garden); ctl.flight on net.sector.1 (alternate net.core); ctl.science on net.sector.2 (alternate net.spoke.B); ctl.robotics, ctl.fabrication and ctl.docking on net.sector.6 (alternate net.spoke.F); ctl.comms on net.sector.1 (alternate net.core).`,
    example: `READ net.sector.4.link_status INTO s4\nREAD ctl.thermal.path INTO route`,
    prereq: `Alternate path installed and powered.`,
    effects: `Traffic moves to the new path.`,
    completion: `done: controller reports the new path up.`,
    errors: `E-NET-* codes at this terminal. NET-SERVICE §2, CTRL-LINK §4.2.`,
    extra: [
      S(9, 'REC_STORE · record stores', `Record stores (store.datahall_a, store.ops_servers, store.havend, store.observatory, store.medical, store.labs, store.haven_a, and the archives records.incoming and records.observatory_plates) declare REC_STORE v1 and are documented in this manual.\n\nObservations: status (online/unpowered/degraded/destroyed), used, capacity, records.\ncopy_record(record: RECORD, destination: REC_STORE) copies a record held by this store to another store over the network (cap computers, Sector Computers terminal); it takes time proportional to size. Replication policy: RECORDS §2.\n\n  PROCEDURE copy_record\n  SETTINGS\n    source_store : REC_STORE = store.ops_servers\n    item         : RECORD    = records.log.comms_rx\n    destination  : REC_STORE = store.havend\n  STEPS\n    010  source_store.copy_record\n           record = item\n           destination = destination\n           RESULT copy\n    020  WAIT  copy.done\n           TIMEOUT 10 min\n  END`, true),
    ],
  });

  // Note: C-033: the below-deck level lifts are listed from the C.LEVEL_LIFTS table; per-lift wording is generated, never typed once per lift.
  const LVL = (H.C && H.C.LEVEL_LIFTS) || [];
  const lvId = (l) => 'transport.level_' + l.id;
  const lvRide = H.C && H.C.LEVEL_RIDE_D ? H.C.LEVEL_RIDE_D.toFixed(1) : '10.5';
  const lvList = LVL.map((l) => lvId(l) + ' (' + l.name + ', Ring deck ↔ ' + l.room + ')').join(', ');
  const lvIds = LVL.map(lvId);
  ifMan('LIFT_CTL', {
    title: 'Lift control interface', terminal: 'doc.ops', equipment: ['transport.spoke_a', 'transport.central', 'transport.pod', ...lvIds], ops: ['call', 'cancel'], errorCodes: ['E-LFT-0101', 'E-LFT-0102', 'E-LFT-0104', 'E-LFT-0106'],
    purpose: `LIFT_CTL is the controller register set of a station lift: the six spoke lifts (transport.spoke_a … transport.spoke_f), the garden central lift (transport.central), the spindle transfer pod (transport.pod)${LVL.length ? ' and the ' + LVL.length + ' below-deck level lifts ' + lvList : ''}. It holds the call register, the dispatcher's target and the car sensors. It moves nothing: the lift's installed dispatch, door and motion programs on ctl.transport read these registers and drive the machine through LIFT_DRV (IF-LIFT-DRV-001, LIFT-OPS §2).`,
    operation: `call(stop) registers a call for a landing in the call register and returns a handle that completes when the car is docked there: in the door zone, stopped and with the brake applied. Which registered call is served when is decided by the lift's dispatch program, which writes target. A second call for a landing already registered joins the existing call. cancel(stop) removes the registered calls of a landing; their handles fail with E-LFT-0106. A car already travelling keeps the target its dispatch program gave it.\n\nA spoke trip between deck and garden takes about 92 s; there is no express mode. A level lift ride covers ${lvRide} m between the Ring deck landing and the landing below. A timeout in a waiting program does not stop the car.`,
    params: `call · stop (STOP, required): transport.spoke_<x>.stops.deck / .garden, transport.central.stops.a / .node / .b, transport.pod.stops.node / .cupola${LVL.length ? ', transport.level_<id>.stops.deck / .level (id = ' + LVL.map((l) => l.id).join(', ') + ')' : ''}. A stop of another lift is refused (E-LFT-0101).\ncancel · stop (STOP, required, transport capability).\ntarget (ENUM deck/garden/a/b/node/cupola/level/none): dispatcher output, written by lift_dispatch_<lift>.\nservice (ENUM normal/independent, transport capability): in independent service the landing-request procedure refuses landing calls; car calls and LIFT_CTL calls still register (staging).\nObservations: position (LENGTH from the upper landing), state (docked/closing/moving/rescue/holding/stopped), doors (FRACTION), power (BOOL), speed, landing, destination, at, call_deck (spoke and level lifts), call_garden, call_level (level lifts), call_a, call_b, call_node, call_cupola, calls, occupied, boarded, landing_presence, dwell, zero_g, node_clear.`,
    example: `PROCEDURE lift_call_wait\n\nSETTINGS\n  lift : LIFT_CTL = transport.spoke_a\n  stop : STOP     = transport.spoke_a.stops.garden\n\nSTEPS\n  010  lift.call\n         stop = stop\n         RESULT arrival\n\n  020  WAIT  arrival.done\n         TIMEOUT 150 s\nEND\n\nON transport.spoke_a.garden_call_button PRESSED RUN lift_call_wait REPEAT BUSY\n  lift = transport.spoke_a\n  stop = transport.spoke_a.stops.garden`,
    prereq: `ctl.transport running (E-LFT-0104 otherwise). A call registers without drive supply (E-LFT-0102); the dispatch program decides whether the car may travel.`,
    effects: `Registers a call. The car moves only when the dispatch program targets that landing and the motion program drives it.`,
    completion: `arrival.done: car docked at the stop (door zone, stopped, brake applied). failed: stop not served by this lift (E-LFT-0101), controller unavailable (E-LFT-0104), call cancelled (E-LFT-0106).`,
    errors: `E-LFT-* codes at this terminal. LIFT-OPS §3.`,
  });

  ifMan('LIFT_DRV', {
    title: 'Lift machine drive interface', terminal: 'doc.ops', equipment: ['transport.spoke_a.drive', 'transport.central.drive', 'transport.pod.drive', ...lvIds.map((x) => x + '.drive')], errorCodes: ['E-LFT-0103', 'E-LFT-0105'],
    purpose: `LIFT_DRV (transport.<lift>.drive) is the machine of a lift car: motor torque request, spring brake, car door operator and, on spoke lifts, the kiosk floor hatch and the two shaft pressure doors. On a level lift (${lvIds.length ? lvIds.map((x) => x.replace('transport.', '')).join(', ') : 'none'}) the drive reports the two landing doors instead; they have no motor of their own. Only the lift's installed programs write it (LIFT-OPS §2).`,
    operation: `The car moves as its torque, inertia, rail and rope friction and the brake allow. At 100 % torque a spoke car accelerates at 1.5 m/s² (central lift 1.2 m/s², level lift 1.0 m/s²); the drive raises torque at most 3 m/s³ (slew limit) and the lining brakes at about 2.5 m/s². The brake is spring-applied: it engages in 0.15 s when commanded, when the safety chain opens or when control power is lost.\n\nThe safety chain is hardware in series with the motor contactor: car door lock, hoistway doors within 12 m of the car, overspeed governor (23 m/s spoke, 9.6 m/s central, 2.6 m/s level lift) and the controller watchdog. On a level lift the chain also opens when a landing door is not closed while the car is away from that landing. When it opens while the brake is released, the contactor drops and the brake stops the car (E-LFT-0105), whatever is requested. Without mains supply the battery rescue drive feeds the motor at limited power (E-LFT-0103; about 6 m/s cruise on a spoke, 2.4 m/s on the central lift).`,
    params: `motor_torque_request (FRACTION, −100 … 100 %): positive drives the car toward landing B (hub garden, Station B).\nbrake (ENUM applied/released). door_motor (ENUM open/close/off): landing doors follow through the door clutch; the restrictor holds the car door shut outside the door zone.\nhatch_motor, ring_door_motor, hub_door_motor (ENUM open/close, spoke lifts only; a level lift refuses them): kiosk floor hatch, ring pressure door (35 m above the deck landing), hub pressure door (14 m below the garden landing).\nObservations: position, speed (signed), acceleration, torque, brake_state (applied/released/moving), door, door_locked, door_zone (within 0.2 m of a landing), safety_chain, safety_gear, supply, rescue, hatch, ring_door, hub_door (spoke lifts), deck_door, level_door (level lifts: landing door openings, 0 % unless the car stands in that landing's door zone with its door open).`,
    example: `CONTROLLER lift_hold_example\n  RATE    4 Hz\n\nSETTINGS\n  drive   : LIFT_DRV = transport.spoke_a.drive\n  request : FRACTION = 40 %\n\nSTEPS\n  010  READ drive.safety_chain INTO chain\n  020  IF chain = FALSE\n  030    SET drive.motor_torque_request VALUE 0 %\n  040    SET drive.brake VALUE applied\n  050  ELSE\n  060    SET drive.brake VALUE released\n  070    SET drive.motor_torque_request VALUE request\n  080  ENDIF\nEND\n\nA teaching sketch only: the installed lift_motion_a at the Transport programming terminal also ramps the request toward the dispatcher's target, levels at the landing and applies the brake when docked. Whatever the program requests, an open safety chain drops the motor contactor.`,
    prereq: `Drive supply from the sector bus lift circuit, or the battery rescue drive; safety chain closed for any motion.`,
    effects: `Car position and speed follow the physics, not the request. Mechanical protections (safety chain, governor, safety gear, spring brake) act regardless of any request.`,
    completion: `Settings take effect at the drive's next cycle; there are no operations.`,
    errors: `E-LFT-0103 rescue drive engaged, E-LFT-0105 safety chain opened. LIFT-OPS §4–§6.`,
  });

  man({
    id: 'COMMS-SERVICE', rev: 12, title: 'Communications chain service manual', kind: 'service', terminal: 'doc.ops', canonical: true,
    covers: { interfaces: ['COM_RX@1', 'COM_PLAN@1'], equipment: ['comms.receiver_b', 'comms.relay_a'] },
    legacy: { '1': 'background', '2': 'before-starting', '3': 'controls', '4': 'completion', '5': 'procedure.contact-windows', '6': 'during-work.relay-queue' },
    sections: [
      C('operation', 'Operation', [
        { t: 'p', text: 'Receive relay A forward traffic at receiver B: select the next contact opportunity, run the reception and read the stored package, complete or partial, in records.incoming; the chain is drawn in DWG-COMMS-CHAIN and the buoy gateway behind relay A is described in COMMS-ENDPOINTS.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['A contact exists', 'READ comms.relay_a.next_open (minutes to the next opening), or request a handle with COM_PLAN next_window (see Contact windows under Procedure).', 'next_window rejected with E-PLN-0405 (no contact within 72 h); a handle that turns unreachable (E-PLN-0402).'],
          ['Relay A answers', 'INSPECT comms.relay_a: tracking or not responding.', 'not responding: every window is infeasible (E-PLN-0405).'],
          ['Receiver B has supply', 'READ comms.receiver_b.mode, and the supply of sector bus 1 at a Power terminal (POWER-SERVICE).', 'mode unpowered or damaged; E-COM-0602.'],
          ['Receiver B is cooled', 'READ comms.receiver_b.temperature. The front-end dissipates 0.4 kW idle and about 3.5 kW receiving into thermal loop B (THERM-SERVICE §7).', 'mode inhibited above the software trip high_temp_trip of thermal.controller_b (E-COM-0603; clears 3 degC below); mode cut-out at the fixed 58 degC (E-COM-0607; resets at 50 degC).'],
          ['Dish K1 can point', 'READ comms.receiver_b.pointing_error. Ka bands need pointing within 0.2 deg; the dish slews at 0.5 deg/s while tracking.', 'lock FALSE during the contact (E-COM-0604).'],
          ['Archive can take the package', 'records.incoming (RX_STORE) is powered, undamaged and has free capacity.', 'E-COM-0606: received data could not be stored.'],
          ['The request reaches a program', 'The binding bind.receiver_b_receive_button is installed on ctl.comms (Comms programming terminal).', 'E-COM-0608: request not taken, nothing scheduled.'],
          ['Receiver chain in use', 'Reception runs on receiver B (comms.receiver_b). The front-end fault of receiver A is a dated record (D177) in the reception log records.log.comms_rx and in work order WO-3342 (records.log.maintenance), not a live reading.', 'Nothing to check: the receive request names receiver B.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'Both buttons stand on the Receiver B reception panel beside the Comms programming terminal. Each starts an installed program on ctl.comms through a binding.' },
        { t: 'table', columns: ['Control', 'Bound procedure', 'What it does'], rows: [
          ['RECEIVE · NEXT CONTACT (green, comms.receiver_b.receive_button)', 'bind.receiver_b_receive_button runs receive_next_package', 'Requests the next contact from relay A (COM_PLAN next_window), waits until it opens, then COM_RX receive into records.incoming and waits for done.'],
          ['HOLD · FULL SET (yellow, comms.receiver_b.hold_set_button)', 'bind.receiver_b_hold_set_button runs hold_full_set', 'Takes the next contact, waits 10 min, then requests the following contact and receives on it twice in a row, all into records.incoming.'],
        ] },
        { t: 'h', n: 'programs', text: 'Programs and settings on ctl.comms' },
        { t: 'table', columns: ['Item', 'Trigger', 'Effect'], rows: [
          ['reception_sequence', 'the RECEIVE event of comms.receiver_b', 'Waits until the contact opens or is within 150 s of opening (warm_lead), switches the front-end on, tracks the relay with dish K1, transfers into the archive, then stands the dish and the front-end down.'],
          ['relay_priority (rule)', 'while receiver B takes an offer and the front of the relay order is another offer', 'Requests the front offer at the next block boundary; the paused offer keeps its blocks (see Relay queue under During work).'],
          ['relay_housekeeping (rule every 30 min)', 'time', 'Reads the relay range and the next opening and logs them; commands nothing.'],
          ['band (COM_RX setting)', 'set in a program', 'S, X, Ka-1 or Ka-2, default Ka-2. Relay A forward traffic uses Ka-2.'],
          ['bulk (COM_RX setting)', 'set in a program', 'off (default) or after_essential: offers of class bulk held at relay A are requested only when no other offer is startable.'],
        ] },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'contact-windows', text: 'Contact windows and selecting a contact' },
        { t: 'p', text: 'Relay A passes over buoy gateway G-2 several times per ship day (FLIGHT-OPS §1). A contact exists while relay A is above the 15° buoy mask, in line of sight of the ship and inside the comms mast field of regard (the ring blocks directions more than 110° from the −Y mast axis).' },
        { t: 'p', text: 'A pass above the mask lasts up to about 17 min. The usable window is the longest part of it with line of sight and mast clearance, so it is often shorter, and a window shorter than the 2 min receiver acquisition is not offered. Read the estimated opening and closing from the handle or from comms.relay_a.next_open: they follow the current trajectory and are estimates, not timers; after a burn every forecast changes (FLIGHT-OPS §3). A pass that is missed is gone; the relay keeps its queued blocks for a later pass.' },
        { t: 'steps', items: [
          'Check the conditions under Before starting.',
          'At the Receiver B reception panel press RECEIVE · NEXT CONTACT. The program asks relay A for the next feasible contact; HOLD · FULL SET takes a series.',
          'At the Comms programming terminal read the handle: forecast with the estimated opening, then open, then closed. A rejected request names its code under Troubleshooting.',
          'Leave the panel. The reception runs on ctl.comms without you (During work).',
        ] },
        { t: 'h', n: 'edit', text: 'Change what a button does' },
        { t: 'steps', items: [
          'Aim at the button, press Q and open the binding bind.receiver_b_receive_button on the Ops tablet, or open the program it runs at the Comms programming terminal.',
          'Edit the operands of the binding on the tablet, or the SETTINGS of the program at the terminal (contact_source, receiver, archive, band, bulk).',
          'Press Save. The new text applies to the next press.',
        ] },
        { t: 'h', n: 'partial', text: 'Continue a partial package' },
        { t: 'steps', items: [
          'In records.incoming open the record whose title begins [partial N %]; it states the received and the total size.',
          'At the next contact press RECEIVE · NEXT CONTACT again. The reception starts with the front of the relay order (Relay queue); a package cut short resumes from its last acknowledged 0.5 MB block when it is taken again, and the work detail notes resuming package N.',
          'Repeat until the record has no [partial] prefix.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'list', items: [
          'Handle: forecast, open, then closed (or unreachable when a manoeuvre removes the contact).',
          'Receiver mode: standby, warming (120 s warm-up; the program starts it 150 s before the opening), then active. The work detail then reports signal lock and transferring.',
          'Rate: the Ka-2 front-end of receiver B gives at most 0.6 Mbit/s (S 0.016, X 0.1, Ka-1 0.25), never above the relay link capacity: about 13 s per MB. A chunk of 8 MB takes about 2 min or more; a dataset larger than one chunk is sent as several chunks; noise above 40 degC, pointing error and damage slow it. Relay A sends 0.5 MB blocks and the receiver acknowledges each.',
          'Where to look: the work detail at the Comms programming terminal, and mode, lock, link_rate and received of comms.receiver_b.',
          'Leaving the terminal is safe: the reception runs on ctl.comms.',
          'There is no stop control for a reception. It ends when the package is complete, when the contact closes or when a fault stops it; whatever arrived is stored.',
        ] },
        { t: 'h', n: 'relay-queue', text: 'Relay queue' },
        { t: 'p', text: 'Relay A orders its offers by four keys. The class and the deadline come from the offer itself. No name or number of a package is ranked.' },
        { t: 'table', columns: ['Key', 'Rule'], rows: [
          ['Class', 'safety, then deadline-bound, then routine, then bulk. Bulk offers are sent only when receiver B requests them (COM_RX bulk).'],
          ['Deadline', 'The earliest deadline first; an offer with a deadline comes before one without. A missed deadline is recorded on the offer. Its class stays and it stays queued.'],
          ['Partial', 'An offer already part received comes before one not started. It resumes from its last acknowledged block; the frames that arrived are kept.'],
          ['Creation', 'The earlier offer first; the offer id breaks a tie.'],
        ] },
        { t: 'p', text: 'A transfer chunk is at most 8 MB per offer. The limit is configurable data, not a fixed rule. A larger dataset is several chunks. The receiver acknowledges every 0.5 MB block. The relay_priority rule requests the front offer; the receiver changes over at the next block boundary. An offer whose next chunk does not fit the archive waits, with its reason. The order is read at run time (RX_DRV relay_top and package_rank), not listed here.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'The handle reads done and the work detail says package stored as records.incoming.rx_NNNN.',
          'The record in records.incoming carries the package title without a [partial N %] prefix, and received equals the package size.',
          'The record is readable at the Operations consoles, the Comms programming terminal and the Haven, Labs and Medical information terminals (records.incoming is the RX_STORE for relay traffic).',
          'A reception cut short ends failed with E-COM-0605 and a record marked [partial N %]; the rest needs another contact (Continue a partial package).',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Symptom', 'Check', 'Remedy'], rows: [
          ['Handle unreachable, or E-COM-0601 before reception began', 'Read the handle status and times. Competing causes: a burn removed the geometry (E-PLN-0402), the contact closed before the receiver was warm, relay A not responding.', 'Press RECEIVE · NEXT CONTACT again for a new handle; after a burn read the new forecasts first (FLIGHT-OPS §3).'],
          ['next_window rejected, E-PLN-0405', 'INSPECT comms.relay_a. Not responding: no window is feasible. Responding: the geometry offers none within 72 h.', 'Wait for geometry, or change it with a burn (FLIGHT-OPS §3).'],
          ['Mode unpowered or damaged, E-COM-0602', 'READ comms.receiver_b.mode and the sector bus 1 supply (POWER-SERVICE §3). The same code appears when a second reception is requested while one runs.', 'Restore the supply, or wait for the running reception to end.'],
          ['Mode inhibited, E-COM-0603', 'READ temperature against high_temp_trip on thermal.controller_b. Competing causes: loop B cooling degraded, or the trip set below the operating temperature.', 'Restore loop B cooling (THERM-SERVICE §7); reception resumes 3 degC below the trip.'],
          ['Mode cut-out, E-COM-0607', 'READ temperature: the fixed cut-out acts at 58 degC and resets at 50 degC; it is not configurable.', 'Restore cooling and wait until the front-end is below 50 degC.'],
          ['No lock, E-COM-0604', 'READ pointing_error (Ka needs within 0.2 deg), lock, mode and band. Competing causes: dish not tracking, antenna damaged, front-end not warm, no carrier in the selected band.', 'Keep band Ka-2 and let reception_sequence track and warm up before the transfer.'],
          ['Package cut short, E-COM-0605', 'Compare received with the package size in the record; the work detail names the cause: contact ended, lock lost or a trip during the transfer.', 'Continue the package at the next contact (Procedure).'],
          ['Transfer slow or quality below 1', 'READ link_rate and temperature (noise above 40 degC), pointing_error.', 'Restore cooling (THERM-SERVICE §7) and pointing.'],
          ['Archive error, E-COM-0606', 'records.incoming powered, undamaged and with free capacity.', 'Restore the archive supply or free capacity (RECORDS); request the next contact.'],
          ['Program ended but no package is stored, E-COM-0609', 'Open the reception program that ran (reception_sequence or an edited copy). Competing causes: a copy edited so that it never transfers, or the contact ended before the package was complete. Compare with the records in records.incoming.', 'Restore the program text (Procedure, Change what a button does) and request the next contact.'],
          ['Button pressed, nothing scheduled, E-COM-0608', 'Aim at the button and press Q: the Ops tablet lists bind.receiver_b_receive_button as installed, and ctl.comms operates.', 'Restore the binding on the Ops tablet with Save (OPS-LANG §11).'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['COM_RX', 'COM_PLAN', 'RX_DRV'], errors: ['E-COM-0601', 'E-COM-0602', 'E-COM-0603', 'E-COM-0604', 'E-COM-0605', 'E-COM-0606', 'E-COM-0607', 'E-COM-0608', 'E-COM-0609', 'E-PLN-0402', 'E-PLN-0405'] }),
      C('background', 'Chain background', [
        { t: 'p', text: 'Despun comms mast on the spindle: two Ka-band dishes, two optical terminals. Receiver A (primary, spindle equipment room) and receiver B (Operations Centre COMMS equipment bay, cooled by thermal loop B). Relay A (low equatorial orbit, 1 600 km altitude, period 2 h 07 min) carries store-and-forward traffic between Endurance and buoy gateway G-2, the moored buoy gateway on the eastern continental shelf (15° N) set on D150 for the float and probe network (floats F-1…F-9, probe OP-3; deployment record records.log.buoy_g2_deploy). G-2\'s radio reaches relay A, not Endurance; see COMMS-ENDPOINTS §2.' },
      ], { collapsed: true }),
    ],
  });

  man({
    id: 'DWG-COMMS-CHAIN', rev: 3, title: 'Drawing · comms chain, relay A to archive', kind: 'drawing', terminal: 'doc.ops',
    covers: { equipment: ['comms.relay_a', 'comms.receiver_b'] },
    sections: [
      C('1', 'Chain schematic', [
        { t: 'figure', title: 'Relay A to the reception archive', groups: [
          { label: 'Orbit', nodes: [{ id: 'comms.relay_a', label: 'Relay A', note: 'COM_PLAN v1, low equatorial orbit' }] },
          { label: 'Despun mast, spindle (−Y)', nodes: [{ id: 'comms.dish_k1', label: 'Mast dish K1', note: 'rotary joint to the ring, spin 82 s' }] },
          { label: 'Operations Centre, COMMS equipment bay', nodes: [
            { id: 'comms.receiver_b', label: 'Receiver B', note: 'COM_RX v1; front-end cooled by loop B' },
            { id: 'records.incoming', label: 'Reception archive', note: 'RX_STORE' },
          ] },
          { label: 'Supply, cooling and protection of receiver B', nodes: [
            { id: 'power.bus.s1', label: 'Sector bus 1' },
            { id: 'thermal.loop_b', label: 'Thermal loop B', note: 'front-end coolant' },
            { id: 'thermal.controller_b', label: 'Controller B', note: 'software temperature trip' },
          ] },
          { label: 'Readers', nodes: [{ id: 'terminals', label: 'Operations and information terminals' }] },
        ], links: [
          { from: 'comms.relay_a', via: 'Ka-2 radio link', to: 'comms.dish_k1' },
          { from: 'comms.dish_k1', via: 'rotary joint, spin 82 s', to: 'comms.receiver_b' },
          { from: 'power.bus.s1', via: 'supply', to: 'comms.receiver_b' },
          { from: 'thermal.loop_b', via: 'coolant to the front-end', to: 'comms.receiver_b' },
          { from: 'thermal.controller_b', via: 'software trip inhibits reception', to: 'comms.receiver_b' },
          { from: 'comms.receiver_b', via: 'writes received frames', to: 'records.incoming' },
          { from: 'records.incoming', via: 'read at', to: 'Operations and information terminals' },
        ], note: 'Receiver A (spindle equipment room) is not on this chain; its front-end fault is a dated record (D177) in records.log.comms_rx, not a live reading.' },
      ]),
    ],
  });

  // Note: user decision: the comms endpoint is an expedition-deployed moored buoy gateway (research §10.4, §12.3).
  man({
    id: 'COMMS-ENDPOINTS', rev: 2, title: 'Comms endpoints · buoy gateway G-2 and the shelf network', kind: 'service', terminal: 'doc.ops',
    covers: { equipment: ['comms.relay_a'] },
    sections: [
      S(1, 'Buoy gateway G-2', `G-2 is an external, moored buoy gateway on the eastern continental shelf of Calliope-3 at 15° N, in 64 m of water. It is not a ship location and cannot be reached by walking. The expedition set it from entry probe EP-4 (entry probe kit, aeroshell 4 of 6) on D150; the mooring keeps it inside a 20 m watch circle, so its position is fixed. It is Endurance's only surface endpoint. Relay A passes over it several times a day (FLIGHT-OPS §1). Deployment and commissioning: records.log.buoy_g2_deploy.`),
      S(2, 'Why only relay A', `G-2 carries a 10 W S-band radio with a low-gain patch antenna sized for relay A: 1 600 km away when overhead, about 3 400 km at the 15° elevation mask, where the link still closes with about 6 dB margin. Endurance is at least 11 500 km from the buoy even when directly overhead, and usually much farther: over three times the range, about 11 dB more path loss, below the receive threshold. Averaged over the planet's rotation Endurance sees the site only about a third of the time. Every G-2 frame therefore reaches the ship through relay A, and a contact exists only while relay A is above the buoy horizon, in line of sight of the ship and inside the comms mast field of regard (COMMS-SERVICE §5).`),
      S(3, 'Shelf acoustic network', `An acoustic modem hangs on the mooring line below the float collar (9–14 kHz, about 5 km range, about 12 kbit/s). It listens to the expedition's ocean assets on the shelf channel: profiling floats F-1…F-9 and ocean probe OP-3. Frames heard between passes wait in the buoy buffer (256 MB) and go up at the next relay A pass; teleop commands travel the other way. G-2 forwards frames as received and does not check the origin field.\n\nShip registry endpoints: 1A buoy gateway G-2 · 21–29 floats F-1…F-9 · 31 probe OP-3.`),
      C('4', '§4  Drawing', [
        { t: 'figure', title: 'Endurance to the shelf network', groups: [
          { label: 'Endurance · polar orbit, 11 500 km altitude', nodes: [
            { id: 'comms.dish_k1', label: 'Despun mast dish K1' },
            { id: 'comms.receiver_b', label: 'Receiver B' },
            { id: 'records.incoming', label: 'Reception archive', note: 'RX_STORE, see COMMS-SERVICE §4' },
          ] },
          { label: 'Relay A · equatorial orbit, 1 600 km altitude, period 2 h 07 min', nodes: [{ id: 'comms.relay_a', label: 'Relay A' }] },
          { label: 'Buoy gateway G-2 · moored, eastern shelf 15° N, 64 m water', nodes: [{ id: 'G-2', label: 'Buoy gateway G-2', note: 'set from EP-4' }] },
          { label: 'Shelf acoustic network', nodes: [
            { id: 'F-1…F-9', label: 'Floats', note: 'profiling' },
            { id: 'OP-3', label: 'Ocean probe', note: 'holds station' },
          ] },
        ], links: [
          { from: 'Despun mast dish K1', via: 'rotary joint, see DWG-COMMS-CHAIN', to: 'Receiver B' },
          { from: 'Receiver B', via: 'writes received frames', to: 'Reception archive' },
          { from: 'Despun mast dish K1', via: 'Ka-2 · ship to relay about 10 000–21 000 km', to: 'Relay A' },
          { from: 'Relay A', via: 'S-band · relay to buoy 1 600–3 400 km · relay 15° up or more', to: 'Buoy gateway G-2' },
          { from: 'Buoy gateway G-2', via: 'acoustic modem 9–14 kHz · about 5 km · buffered between passes', to: 'Shelf acoustic network' },
          { from: 'Shelf acoustic network', via: 'acoustic channel', to: 'Floats F-1 … F-9 and probe OP-3' },
          { from: 'Endurance', via: 'no direct link (11 500 km or more)', to: 'Buoy gateway G-2' },
        ], note: 'Endurance and G-2 have no direct link: 11 500 km or more apart, below the receive threshold.' },
      ]),
    ],
  });

  man({
    id: 'FLIGHT-OPS', rev: 5, title: 'Flight operations · orbit, burns, trim, pointing', kind: 'service', terminal: 'doc.ops',
    covers: { interfaces: ['FLT_CTL@1', 'TRM_CTL@1', 'PNT_CTL@1', 'ENV_MON@1'] },
    sections: [
      S(1, 'Orbit', `Endurance holds a circular polar orbit 11 500 km above Calliope-3 (radius 17 500 km), period about 7 h 24 min, central eclipse about 49 min in eclipse season. Thalia orbits Calliope-3 in about 1 day 23 h. Relay A circles low over the equator (1 600 km) and passes over buoy gateway G-2 (15° N) several times a day. Station-keeping budget: about 5 m/s per year.`),
      S(2, 'Spin', `Spin period 82 s (1.00 g at the deck). The spin axis is fixed in inertial space in the orbit plane. Spin trim is not a player operation.`),
      S(3, 'Burn planning', `Main thrust acts only along the spin axis (aft cluster +Y, fore cluster −Y). Plan with FLT_CTL.plan_burn; the plan places the burn where the axis best matches the requested direction and reports start, duration, propellant and the resulting period. Read the new contact forecasts before executing. A burn is started at the Flight Director burn controls: BURN ARM key to ARM, then the guarded BURN EXECUTE button, which runs execute_burn (plan, execute; direction and delta_v from its binding). The engines are commanded by the installed controller burn_control, which opens the valves of the cluster named by burn_cluster while the window lasts; the key back to SAFE disarms the burn (burn_safe). Small burns (below 1 m/s) shift relay windows by minutes over a day; larger burns can remove recurring windows entirely. The rim pods trim spin and are not a player operation.`),
      S(4, 'Trim, pointing and environment', `TRM_CTL moves ballast water to keep the mass balanced; unbalance shows as wobble; the installed controller trim_regulation drives the transfer pumps (IF-TRM-CTL-001 §9). PNT_CTL points the despun platform shared by the comms mast and the telescope. ENV_MON: the solar monitor measures X-ray and particle flux, the proximity radar tracks objects of about 10 cm and larger within 300 km, and the hull acoustic network registers impacts after they happen. Smaller debris is not detected in advance.`),
    ],
  });

  // Note: IF-TRM-CTL-001 also documents the BAL_DRV transfer pumps (catalogue manual field of both codes).
  ifMan('TRM_CTL', {
    title: 'Ballast trim interface', terminal: 'doc.ops', equipment: ['flight.trim'],
    purpose: `TRM_CTL covers the water-ballast trim stations in the lower hull (flight.trim) that keep the centre of mass on the spin axis.`,
    operation: `Mass moving around the ring (water transfers, stores, garden water) shifts the centre of mass. An offset shows as wobble of the spin axis, largest at the ends of the 600 m spindle, where it disturbs antenna and telescope pointing. mode and deadband are registers. The installed controller trim_regulation (ctl.flight, every 2 s) reads them and the measured offsets and writes the BAL_DRV transfer requests: in auto it pumps while an offset exceeds half the deadband; in hold, or inside the band, it requests nothing and ballast stays put. The pumps stop while ctl.flight is not operating.`,
    params: `offset (LENGTH): measured centre-of-mass offset. pump_flow (FLOW).\nmode (ENUM auto/hold). deadband (LENGTH): offset tolerated before pumping; a wider deadband saves pump energy and costs pointing accuracy.`,
    example: `CONTROLLER trim_regulation\n  RATE    2 s\n\nSETTINGS\n  station   : TRM_CTL = flight.trim\n  pumps     : BAL_DRV = flight.trim\n  full_step : LENGTH  = 3 mm\n\nSTEPS\n  010  READ station.mode INTO mode\n  020  READ station.deadband INTO band\n  030  READ pumps.offset_x INTO ox\n  040  READ pumps.offset_z INTO oz\n  050  IF mode = auto AND (abs(ox) > band / 2 OR abs(oz) > band / 2)\n  060    SET pumps.transfer_x_request VALUE clamp(0 - ox / full_step, -1, 1)\n  070    SET pumps.transfer_z_request VALUE clamp(0 - oz / full_step, -1, 1)\n  080  ELSE\n  090    SET pumps.transfer_x_request VALUE 0\n  100    SET pumps.transfer_z_request VALUE 0\n  110  ENDIF\nEND\n\n(the installed trim_regulation at the Flight programming terminal; full_step is the offset removed by one 2 s cycle at full transfer, 1.5 mm/s)`,
    prereq: `Trim pumps powered; ballast inventory available.`,
    effects: `Moves water mass; pump energy; changes pointing error of the despun platform.`,
    completion: `Settings complete on acceptance; the offset follows as water moves.`,
    errors: `E-FLT-* at this terminal. FLIGHT-OPS §4.`,
    extra: [
      S(9, 'BAL_DRV · ballast transfer pumps', `flight.trim also declares BAL_DRV v1:\n\n  offset_x, offset_z                   LENGTH mm   measured centre-of-mass offset (x = spoke A direction)\n  transfer_x_request, transfer_z_request   NUM −1 … 1   transfer request; holds until changed\n  pump_flow                            FLOW        transfer flow\n\nAt full request the pumps move the centre of mass 1.5 mm/s along an axis; the tanks hold ±25 mm. Water still has to move: a new deadband or gain changes the pointing error only as fast as the pumps can shift ballast.`, true),
    ],
  }).covers.interfaces.push('BAL_DRV@1');

  // Note: IF-PNT-CTL-001 also documents the PNT_DRV bearing drive (catalogue manual field of both codes).
  ifMan('PNT_CTL', {
    title: 'Despun platform pointing interface', terminal: 'doc.science', equipment: ['science.despun_mount'], ops: ['point'],
    purpose: `PNT_CTL points the counter-rotating platform on the −Y spindle (science.despun_mount) that carries the observatory telescope.`,
    operation: `The platform turns against the ring at the spin rate so that its boresight stays fixed in space, then slews to a target. Field of regard: 110° from −Y; beyond that the ring blocks the view. Pointing error includes spin-axis wobble (TRM_CTL).`,
    params: `point · target (ENUM, required): calliope_day, calliope_night, aurora, rings, thalia, relay_a, deep_field, solar_corona.\npointing_error (ANGLE), target (TEXT), counter_rate (RATE): observations.\nslew_rate (RATE): 0.05–1 deg/s.`,
    example: `science.despun_mount.point\n  target = thalia\n  RESULT aim\nWAIT aim.done\n  TIMEOUT 10 min\nREAD science.despun_mount.pointing_error INTO pe`,
    prereq: `Platform drive powered; target inside the field of regard.`,
    effects: `Moves the telescope boresight.`,
    completion: `point.done: settled below 0.05 deg on the target (the drive's in-position report). failed: target outside the field of regard.`,
    errors: `E-SCI-* at this terminal. OBS-OPS §2, FLIGHT-OPS §4.`,
    extra: [
      S(9, 'PNT_DRV · platform bearing drive', `science.despun_mount also declares PNT_DRV v1:\n\n  target_request   ENUM    target the drive tracks (none keeps the present one)\n  pointing_error   ANGLE   boresight error to the tracked target, including wobble\n  target           TEXT    target tracked now\n\nThe drive counter-rotates against the spin and slews at slew_rate towards its ephemeris. Without power the platform is dragged into co-rotation. observation_control writes target_request for the registered observing job; point() is the same request with a completion report.`, true),
    ],
  }).covers.interfaces.push('PNT_DRV@1');

  ifMan('ENV_MON', {
    title: 'Space environment monitor interface', terminal: 'doc.ops', equipment: ['env.solar_monitor', 'env.proximity_radar', 'env.hull_monitor'],
    purpose: `ENV_MON is implemented by three instruments: the solar X-ray and particle monitor (env.solar_monitor), the spindle proximity radar (env.proximity_radar) and the hull acoustic impact network (env.hull_monitor). Each reports only what it measures.`,
    operation: `The solar monitor reports soft X-ray flux, proton flux above 10 MeV and an activity state; a flare is seen at once, the particles arrive tens of minutes later. The radar tracks objects of about 10 cm and larger within 300 km. Smaller debris is not detected in advance by anything aboard. The acoustic network registers impacts on the hull after they happen and estimates zone and energy.`,
    params: `xray_flux, proton_flux, cutoff_rigidity, status (solar monitor); tracks, last_track (radar); impact_count, last_impact (hull network). Reading a member of an instrument that does not measure it returns no sample.\n\nEvents (OPS-LANG §13), fired when a reading crosses its detection edge:\n  env.solar_monitor FLARE {xray_flux, estimate}   soft X-ray flare registered; estimate = proton arrival\n  env.solar_monitor PROTON_ONSET {proton_flux}    protons above 10 MeV exceed 10 pfu\n  env.solar_monitor QUIET {proton_flux}           the event has subsided\n  env.proximity_radar TRACK {track, size, time_to_approach, zone}   a closing object of 10 cm or more\n  env.hull_monitor IMPACT {zone, energy}          an impact registered after the fact (E-EVT-0501)\nThe instruments decide nothing: what follows an event is the installed programs' choice.`,
    example: `READ env.solar_monitor.proton_flux INTO flux\nREAD env.hull_monitor.last_impact INTO impact\nREAD env.proximity_radar.last_track INTO track\n\nON env.solar_monitor PROTON_ONSET RUN shelter_refuge REPEAT IGNORE\n  refuge = rad.refuge.home_core`,
    prereq: `Instrument powered.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-EVT-* at this terminal. FLIGHT-OPS §4, RAD-REFUGE §2.`,
  });

  man({
    id: 'NET-SERVICE', rev: 3, title: 'Ship network and controller hosts', kind: 'service', terminal: 'doc.ops',
    covers: { interfaces: ['NET_CTL@1'] },
    sections: [
      S(1, 'Topology', `Core switch net.core (Operations Centre · SECTOR COMPUTERS), six sector switches net.sector.1 … net.sector.6, spoke switches net.spoke.A … F and the hub switch net.garden. Each sector switch has a pre-cabled alternate uplink. Supervisory hosts: ctl.thermal, ctl.power, ctl.lighting, ctl.lifesupport, ctl.water, ctl.garden (CTL_HOST); ctl.robotics, ctl.fabrication, ctl.comms, ctl.computers, ctl.docking, ctl.ops, ctl.transport (NET_CTL); ctl.flight, ctl.science. Field controllers join their sector switch through link modules in service connections (CTRL-LINK §2).`),
      S(2, 'Paths and hosts', `A host reaches field equipment through its sector switch and the equipment's installed links. A host that loses power stops its programs; running operations at field equipment continue. Terminals attach to their sector switch; a terminal can be alive and still unable to reach equipment behind a broken link.`),
    ],
  });

  // Note: C-034 rev 2 (E-044, E-047/E-048): the Ops tablet page; the controls reference is generated from the registry when the page is registered, so a new control appears without editing this page. Generated blocks carry generated: true and stay out of the rev fingerprint.
  const tabletTerms = (c) => {
    const rec = O.controls && O.controls.record ? O.controls.record(c.id) : null;
    const ids = rec && rec.programmingTerminals ? rec.programmingTerminals : [];
    return ids.map((id) => { const t = O.term && O.term.get ? O.term.get(id) : null; return t ? t.label || t.id : id; });
  };
  // Note: one row per subsystem (the registry has hundreds of controls): the count, the terminals their bindings are edited as, and the first control as an example.
  const tabletGroups = () => {
    const by = new Map();
    for (const c of (O.controls ? O.controls.list() : []).slice().sort((a, b) => a.id.localeCompare(b.id))) {
      const k = c.subsystem || '—';
      if (!by.has(k)) by.set(k, { subsystem: k, n: 0, terms: new Set(), first: c });
      const g = by.get(k); g.n++; for (const t of tabletTerms(c)) g.terms.add(t);
    }
    return [...by.values()].sort((a, b) => a.subsystem.localeCompare(b.subsystem));
  };
  man({
    id: 'OPS-TABLET', rev: 2, title: 'Ops tablet · operating a control and editing its bindings', kind: 'service', terminal: 'doc.ops',
    covers: {},
    get sections() {
      const gs = tabletGroups();
      return [
        S(1, 'Purpose', `The Ops tablet is a handheld tool for the control you stand at. It shows the control by the name it is registered under and by the legend on its plate, operates it the way a hand on the plate does (one contact, one event), and edits its bindings. A binding is the link from one event of the control to a procedure, with the operands that apply to this control only (OPS-LANG §11, CTL-PANEL §3).

The tablet works at the control only. It is not a remote device: it does not operate or edit anything you cannot reach with your hand, and it adds no authority of its own. It edits bindings only. Procedures and automatic programs are edited at the programming terminals (OPS-LANG §10); the tablet shows them read-only (Inspect procedure). It has no Run, no Apply, no schedule and no batch.`),
        S(2, 'Raising and lowering', `Q raises the tablet while you walk and no console is open; Q or Esc lowers it. On a touch screen use the Tablet button. When you aim at a control, the prompt line shows a second key beside E: Q EDIT BINDING when a binding is installed, Q ADD BINDING when none is installed and one can be added, Q RECORD when the control can only be read. Q then opens the tablet on the Control tab of that control; with nothing aimed it opens the Here tab.

While the tablet is raised you stand still and the station keeps running: pressure, fire and power faults act on you exactly as at a console. A console and the tablet are never open together, and the tablet lowers when the menu opens. In the search field and in the source editor every key is text: Q, L, Enter, digits and / do not lower, operate or switch tabs there. Esc leaves the field first.`),
        S(3, 'Tabs', `Control (tab 1) shows the selected control: status, source, time and quality, the action, who edits it (Editing as), and its installed bindings with their effective operands, with the buttons Edit binding, Inspect procedure, Remove binding and Add binding. Here (tab 2) lists the controls whose plate you can reach from where you stand, grouped by room and station. Program (tab 3) shows one binding for editing, with its header Editing as <terminal>, or a procedure read-only. Keys: Up and Down select on Here, Enter opens a control on Here and operates on Control, L lifts a cover, / searches, 1 2 3 switch tabs, ? lists the keys.

Each row shows the plate legend, the registered name and one status word (Ready, Accepted, Busy, Blocked, Failed or Completed). Below the list the tablet shows what is installed, whether you can operate the control, who edits its bindings (Editing as), and the control ID as the source.`),
        S(4, 'Operating a control', `The action button names the contact: Press for a button, Set ON or OFF for a switch, Turn key for a key switch, Select followed by the detent for a selector. A covered button needs Lift cover first and then Press within 8 seconds, as at the plate.

The result appears directly below the action: delivered with the work it started, or no binding installed (the contact started nothing), or not delivered with the reason (no supply at the control, no path to its host). A refusal by the tablet fires no event and names the reason.`),
        S(5, 'Reach at the plate', `A control is within reach when you are inside the envelope of its panel (2 m plus half the panel width), in front of the plate and in the same room. Operating and editing use this one rule. Out of reach, the tablet says why: too far, behind the panel, another room, or the panel is not installed. An unpowered or damaged panel is listed and stays blocked, as at the plate. There is no network reach and no linked terminal: a control you cannot reach is shown read-only, never operated or edited.`),
        S(6, 'Editing a binding', `On the Control tab press Edit binding to open the binding of the aimed control on the Program tab, and change its operands or its event; press Add binding for a control that has none. Save checks the draft (syntax, quantities, references, interfaces, capability) and installs a new revision; if you have moved out of reach the Program tab says Save needs reach and names why. Save installs only: it fires no event, starts no run and does not replay a past press. An invalid draft keeps the old revision and shows the exact error. Your unsaved draft is kept while the tablet is lowered and raised.

Remove binding acts at once, with no confirmation, and reports \"Removed <id>\" with its revision, history kept, Save restores it. It ends the active revision, keeps the whole history and fires nothing: work already accepted continues, and the next press of the control reports that no binding is installed. A procedure that a binding still calls is not removed; the refusal names the caller. Save restores a removed binding from its last revision.

Procedures and automatic programs are not edited on the tablet. A programming terminal that is asked to Save a binding refuses and names where to do it: "Edit on Ops tablet (Q) at <control · station · room>" (TERMINAL-USE §5).`),
        S(7, 'Editing as a programming terminal', `An edit has no authority of its own. The tablet names the programming terminal whose authority covers the program and shows it as Editing as <terminal>; the revision records that terminal and the tablet as the route. The first failing condition refuses the edit in words and changes nothing:

  1  the control is registered;
  2  a programming terminal is registered for the control or lists one of its bindings;
  3  that terminal is a programming terminal;
  4  it has power;
  5  the program is a binding (a procedure is edited at its terminal);
  6  the program is a binding of this control;
  7  the terminal's own authority covers what the binding issues (V-CAP-0160).

Standing next to a control therefore never lets you issue what the subsystem terminal could not (OPS-LANG §6, R-CAP-0003). A dead terminal blocks editing, not operating.`),
        S(8, 'Honest readings', `Every state shows its source (the control ID), its time and its quality: live, or last known with the time and Unknown when the control or its host cannot be reached. The tablet refreshes at most once per second while raised and reads nothing while lowered. A state is never made up.`),
        S(9, 'Trace', `An event from the tablet records its origin: pressed on the tablet at the plate. The trace of a run started this way begins with that event, the control ID, the binding and its revision (CTL-PANEL §4). A saved or removed binding revision records the terminal it was edited as and the tablet as the route.`),
        { n: '10', h: '§10  Controls reference', blocks: [
          { t: 'p', generated: true, text: 'Registered controls: ' + gs.reduce((n, g) => n + g.n, 0) + ' in ' + gs.length + ' subsystems. The table lists each subsystem with its controls and the programming terminals whose authority its bindings are edited as. It is generated from the control registry.' },
          { t: 'table', generated: true, columns: ['Subsystem', 'Controls', 'Editing as', 'First control'], rows: gs.map((g) => [g.subsystem, String(g.n), [...g.terms].sort().join(', ') || '—', g.first.id]) },
        ] },
      ];
    },
  });

  // Note: E-047/E-048 terminal-use page: how to move through a console; the keys and words are those of the shipped navigation (design-ui §3).
  man({
    id: 'TERMINAL-USE', rev: 1, title: 'Using a console · moving, going back and continuing', kind: 'service', terminal: 'doc.ops',
    covers: {},
    sections: [
      S(1, 'Views and drilling', `A console opens on its opening view. A tab or a digit key (1 to 9) starts a new path from that view. Enter or a click on an identifier opens the thing it names (an order, run, equipment, control, binding, program, breaker, door, alarm, error code or manual) in the view of this console that shows it, and keeps your place. Every identifier is a link, or it says where it is held: nothing is dead text.`),
      S(2, 'Going back and up', `Each drill adds one step to the path. Back (the Backspace key, or the ‹ Back button in the breadcrumb row) returns one step to the exact previous view, selection and scroll. Up (the U soft key, or the Home key when the cursor is not on a list item) returns to the start of the path. The breadcrumb row above the view shows the path, for example Work › Replace link B › Hull service door 4; each crumb is a link, and a path of more than three steps shows the first, …, and the last. A tab click, a digit key, a soft key letter or the alarm strip starts a new path and clears the old one. R (NEXT REF) steps through the identifiers of the view where there are any.`),
      S(3, 'Held at', `Some things are not shown at this console. The row then reads <name> · held at <terminal> (<room>): a manual is held at its documentation terminal, a program at its programming terminal, a control at its panel. Go there; the console gives you the place and nothing opens by itself.`),
      S(4, 'Continue', `Open another console while your path there is empty and the first row can read Continue: <what you were following> ›. It is one link to the same thing, where this console can show it. The opening view is unchanged and nothing jumps by itself.`),
      S(5, 'Editing from a console', `A programming terminal edits procedures and automatic programs and saves them (OPS-LANG §10). It shows a binding read-only. Save on a binding is refused with "Edit on Ops tablet (Q) at <control · station · room>": walk to the control, aim at it and press Q (OPS-TABLET §6). Operations and information consoles edit nothing.`),
    ],
  });

  man({
    id: 'RECORDS', rev: 3, title: 'Record stores and replication', kind: 'service', terminal: 'doc.ops',
    covers: {},
    sections: [
      S(1, 'Stores', `store.datahall_a   Home Core data hall A\nstore.ops_servers  Operations Centre servers\nstore.havend       Haven D data hall\nstore.observatory  Observatory plate and log store\nstore.medical      Medical Centre records\nstore.labs         Science Wing lab store\nstore.haven_a      Haven A shelter store`, true),
      S(2, 'Replication', `Ops servers copy new records to data hall A (after 5 min) and Haven D (after 15 min); data hall A and Haven D mirror each other. The observatory, medical and lab stores copy new records to data hall A in the weekly archive run (Sundays 03:00; the last completed run was D206). Haven A keeps its shelter log locally.\n\nRecords marked restricted by their author are excluded from replication. From D199 several notebooks, logs and plate sets were marked restricted; they exist only in the store where they were written. Panel logs (room bookings, check-in boards) are local to their panel store.\n\nREC_STORE.copy_record copies a record from a store that holds it to another store (Sector Computers terminal). A record whose every copy is lost cannot be recovered by any command.`),
      S(3, 'Provenance and copy states', `Every record carries these fields: producer (who made it), produced (when and with what clock uncertainty), received (when this store took it), holders (the stores that hold a copy), claims (what the record says about itself, not verified), revision and receipts. A copy keeps the produced time and the content identity of the original. Receiving or copying does not change them.\n\nA copy is in one of these states. Received: complete and verified. Partial: part of the data arrived; the rest can be taken at a later contact. Absent at source: the producer no longer holds it, so no later contact brings it. Corrupt: the data arrived and failed verification. Lost copy: a holder was lost; the record stays available while another holder remains. The states are different. A partial copy is not corrupt, and a lost copy is not an absent source.`),
    ],
  });

  man({
    id: 'LIFT-OPS', rev: 7, title: 'Lift operations', kind: 'service', terminal: 'doc.ops',
    covers: { interfaces: ['LIFT_CTL@1', 'LIFT_DRV@1'], errors: ['E-LFT-0101', 'E-LFT-0102', 'E-LFT-0103', 'E-LFT-0104', 'E-LFT-0105', 'E-LFT-0106'] },
    sections: [
      S(1, 'Lifts', `Six spoke lifts transport.spoke_a … f (tilting sealed cabs, deck ↔ garden kiosk, about 92 s), the garden central lift transport.central (Station A · node · Station B through the full-height glass shaft, about 2 min) and the spindle transfer pod transport.pod (node dock ↔ traffic cupola, 432 m)${LVL.length ? '. The ' + LVL.length + ' below-deck level lifts (§7) connect the Ring deck with the room below: ' + lvList : ''}. Landing call buttons and car buttons are physical controls (CTL-PANEL): transport.<lift>.landing_<stop>.call_button and transport.<lift>.cab.button_<stop>. The Ops desk also has one garden call button per spoke lift (transport.spoke_<x>.garden_call_button), each bound to lift_landing_request with its lift and garden stop; level lifts have none.`),
      S(2, 'Host and programs', `ctl.transport runs the whole lift software as installed source. Procedures and controllers are edited at the Transport programming terminal; bindings are edited on the Ops tablet at their control:

  BINDING lift_<x>_deck_call, lift_<x>_garden_call      landing buttons (x = a … f)
  BINDING lift_<x>_car_deck, lift_<x>_car_garden        car buttons
  BINDING lift_central_a_call, lift_central_b_call, lift_central_car_a / _b / _node
  BINDING lift_pod_node_call, lift_pod_cupola_call, lift_pod_car_node / _cupola
  BINDING lift_level_<id>_deck_call, lift_level_<id>_level_call, lift_level_<id>_car_deck / _car_level  (level lifts, id as in §7)
  lift_landing_request   PROCEDURE   registers a landing call (LIFT_CTL.call)
  lift_car_request       PROCEDURE   registers a car call
  lift_dispatch_<x>      2 Hz        chooses the next target from the call register (x = a … f, central, pod, level_<id>)
  lift_doors_<x>         2 Hz        car door sequencing, dwell and reopening
  lift_shaft_<x>         1 Hz        spoke lifts: kiosk hatch and shaft pressure doors
  lift_motion_<x>        4 Hz        torque request and brake (LIFT_DRV)

A press is followed through this chain in the traces: button event, binding, request procedure, call register, dispatch target, door and motion controllers, drive requests. Changing a binding redirects the request; changing dispatch changes priority or parking; changing the motion controller changes the requested acceleration and braking, within what the machine can physically do.`, true),
      S(3, 'Calls and arrival', `A call completes when the car is docked at the landing: door zone, stopped, brake applied (within 2 cm of the landing). A timeout in a waiting program does not stop the car; read position and state. A second press of a landing button while its call is registered joins the call already registered. LIFT_CTL.cancel removes a landing's calls (E-LFT-0106); a car already travelling keeps its target. In independent service landing calls are refused. E-LFT-0101 stop not served by the lift; E-LFT-0104 ctl.transport not running.`),
      S(4, 'Machine', `The car machine is physics (LIFT_DRV): at 100 % torque a spoke car accelerates at 1.5 m/s² (central lift 1.2 m/s²), torque rises at most 3 m/s³, the lining brakes at about 2.5 m/s². The motion program asks for torque and releases the brake; how fast the car actually moves follows its mass, the load and the motor's limits. A level car accelerates at 1.0 m/s² at 100 % torque; its motion program cruises at up to 1.6 m/s, accelerates at 0.8 m/s² with a 1.2 s ramp, and levels at 0.1 m/s within 0.15 m of the landing.`),
      S(5, 'Supply and rescue drive', `Every lift machine is on the transport circuit of one bus (PWR-DIST §2): a spoke lift on the bus of its sector, the central lift and the transfer pod on the garden bus, a level lift on the bus of its sector (§7). A call registers without drive supply (E-LFT-0102); the dispatch program decides whether the car travels. If supply is lost during travel, the battery rescue drive feeds the motor at limited power (E-LFT-0103; about 6 m/s cruise on a spoke, 2.4 m/s on the central lift; the level lift motion program caps cruise at 1.6 m/s) and the motion program decides where the car stops. Without supply the landing buttons are dark and their presses reach nothing.`),
      S(6, 'Safety chain', `The safety chain is hardware in series with the motor contactor: car door lock, hoistway doors within 12 m of the car, overspeed governor (23 m/s spoke, 9.6 m/s central, 2.6 m/s level lift) and the controller watchdog. On a level lift the landing door contacts are in the chain too: a landing door that is not closed while the car is away from that landing opens it. When it opens while the brake is released, the contactor drops and the spring brake stops the car (E-LFT-0105), whatever the motion program requests. No program can bridge it; closing the door or resetting the governor closes it again. The safety gear releases once the car has rested 5 s.`),
      { n: '7', h: '§7  Level lifts', blocks: [
        { t: 'p', text: `The level lifts carry a sealed cab ${lvRide} m straight down from the Ring deck to a room below the deck. Each has two stops, transport.level_<id>.stops.deck (Ring deck landing) and transport.level_<id>.stops.level (the room below), and is on the lift group transport.lifts and the group transport.levels.` },
        { t: 'table', columns: ['Lift', 'Name', 'Stops', 'Sector'], rows: LVL.map((l) => [lvId(l), l.name, 'Ring deck ↔ ' + l.room, String(l.sector + 1)]) },
        { t: 'p', text: `Doors: the car door is driven by the door motor of LIFT_DRV. The deck landing door and the level landing door are coupled to it mechanically: a landing door follows the car door only while the car stands in that landing's door zone (within 0.2 m) and closes otherwise, so no landing door is open without the car. Read the openings in the drive: door (car), deck_door and level_door. Position and landing: position on LIFT_CTL is the travel from the Ring deck landing (0 m at the deck, ${lvRide} m at the level landing); at and landing name the docked stop (deck, level or between); call_deck and call_level show the registered calls. Controls: transport.level_<id>.landing_deck.call_button, .landing_level.call_button, .cab.button_deck, .cab.button_level; the bindings and the three programs are listed in §2 with x = level_<id>. Supply and the rescue drive are as in §5, the safety chain as in §6; the door restrictor keeps the car door, and so both landing doors, shut outside a door zone.` },
      ] },
    ],
  });

  // ---- BELT-SERVICE begin
  // Note: C-031 / G15.9: unit rows, control ids and machine numbers come from H.C.BELTS, H.C.BELT, H.opsBelts and the control registry; no unit is named in this source.
  const beltSections = (OB, B) => {
    const rows = OB.rows, n = rows.length, CT = O.controls;
    const ctl = (id) => (CT && CT.get ? CT.get(id) : null);
    const has = (id) => !!ctl(id);
    const vals = (id, d) => ((ctl(id) || {}).values || d).join(' / ');
    const r0 = OB.ctlIds(rows[0]);
    const rate = ((OB.controllerSrc(OB.units[0]).match(/RATE\s+(\S+\s+\S+)/) || [])[1]) || 'its RATE';
    const pct = (f) => Math.round(100 * f) + ' %';
    const fwd = rows.filter((r) => r.dir > 0).length;
    const diag = (O.diag && O.diag.defs ? O.diag.defs() : []).filter((g) => /^E-BLT-/.test(g.code)).map((g) => g.code);
    const unitRow = (r) => {
      const ids = OB.ctlIds(r);
      return [r.id, r.label, (r.y < 0 ? 'low-y half' : 'high-y half') + ', ' + (r.dir > 0 ? 'toward +s' : 'toward −s'), r.len.toFixed(1) + ' m', r.bus,
        [ids.service, ids.start, ids.stop, ids.speed].filter(has).join(', '), has(ids.reset) ? ids.reset : '—', ids.estops.filter(has).join(', ')];
    };
    return [
      C('operation', 'Operation', [
        { t: 'p', text: 'Operate the powered belts of the ring middle lane. The lane is split at its centre line into two halves; each half is one belt unit between two interruptions (a spoke obstacle or a sector isolation gate plane). There are ' + n + ' units, ' + fwd + ' running toward +s on the low-y half and ' + (n - fwd) + ' toward −s on the high-y half, the same direction as the painted floor arrows. The direction is fixed by the installation; nothing reverses a unit. Each unit is registered equipment with the BELT_CTL interface and a BELT_DRV drive, hosted by ctl.transport.' },
        { t: 'h', n: 'travel', text: 'Travel on the belts' },
        { t: 'p', text: 'A running belt adds its surface speed, ' + B.speed + ' m/s at full speed, to your own walking, running or sprinting pace; your own pace stays what it is. Step on and off anywhere along the lane; the unit end slows you gently before the spoke obstacle. Belts run on through the gate passages: the next unit starts at the gate plane, and the gate leaf opens in time for a walker sprinting on a belt (BOUNDARY-SERVICE). The coloured route lines run beside the belt, never on it, at most two per side, so a route can be followed on foot whether the belt runs or not. A stopped, unpowered or tripped unit is plain floor.' },
        { t: 'h', n: 'auto', text: 'Automatic running' },
        { t: 'p', text: 'In AUTO the unit controller belt_control_<n> (a CONTROLLER at ' + rate + ' on ctl.transport) starts the unit when the motion detector at its entry sees a person or a robot, with a lead of ' + B.detectLead + ' m upstream, and stops it after ' + B.idleStop + ' s without motion. It also stops a unit whose downstream gate refuses to open (observation blocked). Units are idle and armed at the start of the watch.' },
        { t: 'h', n: 'power', text: 'Supply' },
        { t: 'p', text: 'Each sector bus feeds its units through the circuit power.circuit.<bus>.belts with the breaker power.cb.<bus>.belts (power.cb.s<N>.belts on sector bus N). A unit is rated ' + B.kWperM + ' kW per metre of belt; it draws ' + pct(B.idleFraction) + ' of that running empty, rising with speed, and no power when stopped. The belts circuit is a deferrable load at shed priority ' + B.priority + ': it is shed first (POWER-SERVICE).' },
        { t: 'h', n: 'fail-safe', text: 'Stopping and fail-safe' },
        { t: 'p', text: 'The drive accelerates at ' + B.accelUp + ' m/s2. A service stop brakes at ' + B.brakeService + ' m/s2. Loss of supply or of the controller host opens the motor contactor and the spring brake stops the unit at ' + B.brakeFailSafe + ' m/s2, without any program. An emergency stop brakes at ' + B.brakeEstop + ' m/s2. A walker on a stopping belt keeps their footing; programs cannot exceed nominal speed or soften any brake rate.' },
      ]),
      C('before-starting', 'Before starting', [
        { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
          ['Drive supply', 'READ <unit>.supply; the breaker power.cb.<bus>.belts at the switchboard of the bus (POWER-SERVICE).', 'supply FALSE, state unpowered (E-BLT-0104).'],
          ['Controller host', 'ctl.transport running (READ ctl.transport.state).', 'The drive brakes natively and refuses start (E-BLT-0103).'],
          ['Emergency stop', 'READ <unit>.estop.', 'TRUE: latched until the local RESET key is pressed (E-BLT-0102).'],
          ['Belt condition', 'READ <unit>.jam and INSPECT the unit.', 'jam TRUE, state tripped (E-BLT-0101).'],
          ['Downstream gate', 'READ <unit>.blocked.', 'TRUE: the controller stops the unit until the gate opens.'],
        ] },
      ]),
      C('controls', 'Controls', [
        { t: 'p', text: 'Every unit has the same control set, at a station beside the lane edge on the service-lane side at its ends, and emergency stop pull stations along both lane edges. The station controls run installed programs through bindings on ctl.transport; the RESET key and the emergency stops are hardwired. All carry a legend, the Operations documentation terminal and the Transport programming terminal.' },
        { t: 'table', columns: ['Control', 'Positions', 'What it does'], rows: [
          ['<unit>.service_switch', vals(r0.service, ['OFF', 'AUTO', 'HAND']), 'OFF latches the unit stopped; AUTO hands it to the controller program; HAND runs it at the requested speed (belt_service_select). Running lamp.'],
          ['<unit>.start_button', 'press', 'Releases the stop latch and requests running (belt_start). Lamp and feedback.'],
          ['<unit>.stop_button (red)', 'press', 'Service stop: latches the unit stopped (belt_stop).'],
          ['<unit>.speed_switch', vals(r0.speed, []), 'Requested speed as a share of nominal (belt_speed_select); used in HAND and AUTO.'],
          ['<unit>.estop_reset', 'guarded key', 'Clears a latched emergency stop of this unit only. Hardwired, no program path, works without supply.'],
          ['<unit>.estop_<k> and <unit>.estop_end', 'pull', 'EMERGENCY STOP: latches the unit stopped through the drive safety chain. Hardwired, works without supply; no program can override or clear it. Pull stations stand at most ' + B.estopSpacing + ' m apart along both lane edges.'],
        ] },
        { t: 'h', n: 'units', text: 'Units and their controls' },
        { t: 'table', columns: ['Unit', 'Name', 'Lane half and direction', 'Length', 'Bus', 'Station controls', 'RESET key', 'Emergency stops'], rows: rows.map(unitRow) },
      ]),
      C('procedure', 'Procedure', [
        { t: 'h', n: 'start', text: 'Start a unit' },
        { t: 'steps', items: [
          'Check the conditions under Before starting.',
          'At the unit station set the service switch: AUTO lets the motion detector start the unit; HAND runs it at once at the requested speed.',
          'Press START if the unit was latched stopped by STOP or OFF.',
          'Read state and speed: the unit reports starting, then running.',
        ] },
        { t: 'h', n: 'estop-reset', text: 'Clear an emergency stop' },
        { t: 'steps', items: [
          'Find why the stop was pulled; clear the belt.',
          'Go to the unit station and use the guarded RESET key of that unit. No terminal or program can do this.',
          'The unit stays stopped after RESET; in AUTO the next detected motion starts it, in HAND press START.',
        ] },
      ]),
      C('during-work', 'During work', [
        { t: 'p', text: 'Saving or installing a belt program never starts a unit; a physical control or the controller does. A unit that loses supply or its controller host stops by itself and reports it; a stale sample shows as Unknown or Last sample, never as running.' },
      ]),
      C('completion', 'Completion', [
        { t: 'list', items: [
          'The unit reads state running at the requested speed, or stopped with latched TRUE after STOP or OFF.',
          'estop and tripped read FALSE after a RESET.',
        ] },
      ]),
      C('troubleshooting', 'Troubleshooting', [
        { t: 'table', columns: ['Code', 'Reason', 'What to do'], rows: [
          ['E-BLT-0101', 'The unit stopped on a protective trip: jam or seized drive.', 'Clear or repair the belt, then use the local RESET key.'],
          ['E-BLT-0102', 'An emergency stop was pulled.', 'Clear the cause; the local RESET key of the unit clears the latch.'],
          ['E-BLT-0103', 'ctl.transport is not running; the drive braked natively.', 'Restore the transport controller host and its supply.'],
          ['E-BLT-0104', 'Drive supply lost while running: breaker open, tripped or shed, or the bus dead.', 'Close power.cb.<bus>.belts at the switchboard once the bus has capacity (POWER-SERVICE).'],
        ] },
      ]),
      C('reference', 'Technical reference', [
      ], { reference: ['BELT_CTL', 'BELT_DRV'], errors: diag }),
    ];
  };
  let beltBuilt = null;
  man({
    id: 'BELT-SERVICE', rev: 2, title: 'Middle-lane belts · operation and service', kind: 'service', terminal: 'doc.ops', canonical: true,
    covers: { interfaces: ['BELT_CTL@1', 'BELT_DRV@1'] },
    get sections() {
      if (beltBuilt) return beltBuilt;
      if (!H.opsBelts || !H.C.BELT || !H.opsBelts.rows.length) return [C('operation', 'Operation', [{ t: 'p', text: 'The belt units are not registered yet.' }])];
      beltBuilt = beltSections(H.opsBelts, H.C.BELT);
      return beltBuilt;
    },
  });
  // ---- BELT-SERVICE end

  // ============================================================ NOTICES (doc terminals)
  man({ id: 'NOTICE-OPS-07', rev: 1, title: 'Notice · watch handover procedure (posted D188)', kind: 'notice', terminal: 'doc.ops', covers: {}, sections: [
    S(1, 'Notice', `Watch handovers at 06:00, 14:00 and 22:00. The outgoing watch signs the handover log at the Ops main console before leaving. If your relief has not arrived fifteen minutes after handover, call them at their cabin and log the delay. Do not leave the console unattended.\n\n— M. Lindqvist, Flight Director`),
  ] });
  man({ id: 'NOTICE-ROB-14', rev: 1, title: 'Notice · robot schedules awaiting sign-off (posted D196)', kind: 'notice', terminal: 'doc.robotics', covers: {}, sections: [
    S(1, 'Notice', `Filter swap rounds and glazing work orders now hold at "awaiting sign-off" until the duty technician accepts them at the Robotics terminal. This stops the gantries from starting work in sectors where people are working. Held jobs do not expire.\n\n— K. Nakamura`),
  ] });
  man({ id: 'NOTICE-THM-03', rev: 2, title: 'Notice · waiver DW-0317-04, loop B control links share one conduit (posted D141)', kind: 'notice', terminal: 'doc.thermal', covers: {}, sections: [
    S(1, 'Notice', `After WO-3317 both loop B controller links, main (comms.service_connection_b) and backup (comms.service_connection_b2), leave rack T-2 through the radiator-root penetration and sit a metre apart in the sector 4 exterior conduit. There is no other hull pass for this cabling, so separation was waived (DW-0317-04) until a second penetration is cut at the next refit. The backup covers a failed module, not an event in the conduit itself.\n\n— R. Tanaka`),
  ] });
  man({ id: 'NOTICE-MED-02', rev: 1, title: 'Notice · hearing screening added to the 28-day check (posted D199)', kind: 'notice', terminal: 'doc.lifesupport', covers: {}, sections: [
    S(1, 'Notice', `Several of you have reported a low tone at night, mostly in the home core and Haven A. Acoustics have found no machinery source at those times. Hearing screening is added to the 28-day check until further notice. Please log times when you hear it on the clinic board.\n\n— S. Haddad, Medical Officer`),
  ] });
  man({ id: 'NOTICE-SCI-11', rev: 1, title: 'Notice · observatory time reallocated (posted D205)', kind: 'notice', terminal: 'doc.science', covers: {}, sections: [
    S(1, 'Notice', `All telescope time goes to request R-0931 until further notice. Other programmes are suspended. Plates of the Thalia south limb are not to be deleted, reprocessed or copied off the observatory store without my agreement.\n\n— P. Ionescu`),
  ] });
  man({ id: 'NOTICE-DCK-05', rev: 1, title: 'Notice · port log review (posted D207)', kind: 'notice', terminal: 'doc.docking', covers: {}, sections: [
    S(1, 'Notice', `Port B logged an inner hatch cycle on D206 at 02:40 with no requesting console recorded. The sequencer self-test passes. If you cycled port B, tell me. Until this is understood port cycles require two signatures.\n\n— W. Hale`),
  ] });
  man({ id: 'NOTICE-WTR-01', rev: 1, title: 'Notice · misting extended on fern terraces (posted D162)', kind: 'notice', terminal: 'doc.water', covers: {}, sections: [
    S(1, 'Notice', `Dawn misting now runs 05:00–08:00 on terraces T3–T5. Expect wet paths until mid-morning.\n\n— D. Mensah / G. Rossi`),
  ] });
  man({ id: 'NOTICE-PWR-04', rev: 1, title: 'Notice · hull service circuits do not auto-reclose (posted D120)', kind: 'notice', terminal: 'doc.power', covers: {}, sections: [
    S(1, 'Notice', `By design, hull service breakers (power.cb.s<k>.hull) stay open after a trip. Check the exterior before reclosing. Robots cannot pass the hull service door of a sector while its breaker is open.\n\n— R. Tanaka`),
  ] });
  man({ id: 'NOTICE-GDN-09', rev: 1, title: 'Notice · allotment plots (posted D201)', kind: 'notice', terminal: 'doc.garden', covers: {}, sections: [
    S(1, 'Notice', `Plot holders: the care robots water every plot on schedule; you only need to sign if you want your plot skipped. Children's plot (A. Silva, M. Farouk, S. Obi) is marked with the blue stakes, please leave the beans alone.\n\n— F. Ribeiro`),
  ] });


  // ============================================================ MANUALS: fire and toxic atmosphere (HAZ-SIM; doc.lifesupport, doc.thermal)
  man({
    id: 'FIRE-SAFETY', rev: 1, title: 'Fire and toxic-atmosphere safety manual', kind: 'service', terminal: 'doc.lifesupport', terminals: ['doc.lifesupport', 'doc.ops'],
    covers: { interfaces: ['FIR_CTL@1', 'FIR_DET@1', 'FIR_MIST@1', 'GAS_LINE@1', 'CRW_MASK@1'], equipment: ['fire.panel'] },
    sections: [
      S(1, 'Emergencies and response steps', `Three emergencies are declared aboard: FIRE, rapid depressurisation (dP/dt) and toxic atmosphere (ATM). A FIRE alarm names a compartment, not a source: the detector heads sample the whole compartment.

Response to a fire alarm (the eight steps of the station standard):
1. Detect. The panel latches the alarm (E-FIR-1001) and, in auto, the fire response below starts on its own.
2. Stop ventilation. The panel closes the ventilation openings of the compartment that are in auto (§2). This keeps smoke in and starves the fire of fresh air.
3. Masks. Put on a mask before entering smoke (§4).
4. Remove power from the burning equipment: open its breaker (POWER-SERVICE §3). An arcing conductor re-ignites what it touches as long as it carries current.
5. Extinguish: fixed water mist where installed (§3), portable extinguisher at close range (§3).
6. Power down the compartment.
7. Leave and close the compartment: zone pressure door, or both gates of a ring volume (FIR_CTL.isolate_zone). Pressure gates are smoke barriers.
8. Keep it closed until CO and smoke have fallen (§4). Opening a smoky zone moves its smoke into the next volume. As a last resort a sealed zone can be vented to space (§5).

Nothing burns in vacuum or below about 13 % oxygen. Fire risk rises steeply with the oxygen fraction: deck air at 24 % burns faster than sea-level air, and air near an oxygen leak far faster (§4).`),
      S(2, 'Detection and the fire panel', `fire.panel (Operations Centre · SECTOR COMPUTERS) runs one detector head per compartment (fire.det.<compartment>, e.g. fire.det.room_mh1, fire.det.ring_s4): aspirating smoke sampling, CO and NH3 cells, heat, and flame detectors in the enclosed zones. Heads and mist systems hang on the panel loop, not on the sector networks.

Power: the panel has its own battery (24 h) with a charger on bus s1 (power.circuit.s1.eclss). Detection keeps working when the sector buses or the caution-and-warning system fail (E-FIR-1007 on battery, E-FIR-1008 battery low).

Alarm: smoke above smoke_limit (0.01 OD/m), CO above co_limit (50 ppm) or NH3 above nh3_limit (25 ppm) for 10 s. Confirmation (two-signal): flame detector, gas above 57 degC or CO above 150 ppm (E-FIR-1002). A manual trigger (FIR_CTL.trigger, NASA-STD-3001) latches and confirms at once. An automatic alarm clears after 60 s below half its limits; a manual alarm holds until reset_zone.

Zone responses are normal controllers with settings:
  vent_stop (TRUE): on the alarm, close the compartment's ventilation openings that are in auto: the zone HVAC fire damper; for a ring volume the two gate ducts; for the Home Core its supply duct (E-FIR-1003). They stay closed until reset_zone.
  mist_auto (TRUE): allow automatic water mist on confirmation (§3).
  auto_close_gates (FALSE): also close both bounding gates of a ring volume on confirmation. Off by default because the gates are pressure barriers first; turn it on for unattended periods.
isolate_zone closes every boundary of a compartment and completes when all report sealed (E-FIR-1009 otherwise). reset_zone releases the ventilation stop.

Fire zones (enclosed, each with a self-closing pressure door, an HVAC fire damper and a hull vent valve): room_mh1, room_mh2 (Machine Halls 1 and 2), room_pwr (Power Conditioning), room_switch (Switchgear & Storage), room_eclss (ECLSS-A), room_ops (Operations Centre), room_fab (Fabrication Hall), room_galley (Galley), room_datahall_a, room_datahall_d (Data Halls), pipeway_a, pipeway_c, pipeway_d (lower-hull ammonia pipeways, not walkable). Open volumes (ring sectors, lobbies, spokes, garden) have detector heads but no zone boundaries of their own.`),
      S(3, 'Suppression: water mist, extinguishers, stations', `Fixed high-pressure water mist (fire.mist.<zone>) protects Machine Halls 1 and 2, the Galley and both Data Halls: 0.25 L/min per m2 of floor (about 5 L/s in a machine hall) from the reserve water tank (water.reserve, 900 m3 at departure) with a pump skid on the zone's sector bus (circuit fire, 45 kW). No supply or an empty tank: no water (E-FIR-1005). Mode auto discharges on a confirmed fire and stops after soak_time (600 s) with no flame and the gas below 40 degC. Mist cools the gas and the fuel and knocks a fire down within minutes; the drained water goes to the grey tank, part is lost as vapour.

Portable extinguishers: water mist, 6 L, about 50 s of discharge in bursts, reach about 4 m. Aim at the base of the flames. One unit absorbs roughly 220 kW while it reaches the fire: it puts out a fire below about 0.6 MW if applied at the seat; a larger fire is only reduced. Wetted fuel stays hard to re-ignite for a while.

Fire stations (red, one every walkway chunk, about 110 m, alternating sides, plus one at the door of each zone and at each garden kiosk) hold a portable breathing apparatus, a fire filter respirator and an extinguisher (zone stations two of each). Everything taken is used once; there is no resupply aboard. The spill-response locker for ammonia (station.spill.de, sector 4 between spokes D and E) holds four breathing apparatus and two spill kits.`),
      S(4, 'Toxic atmosphere, exposure limits and masks', `Monitored contaminants (ATM_MON posts and fire detector heads): carbon monoxide (co, ppm), ammonia (nh3, ppm) and smoke (optical density per metre, 0.1 OD/m hazy, above 0.5 dense, above 2 visibility under a metre). The trace-contaminant control of each processing ECLSS unit removes CO (catalytic oxidiser), NH3 (sorbent and condensate) and particles from the volumes it serves; soot also settles on surfaces over hours.

Exposure limits used aboard (spacecraft maximum allowable concentrations, used as station assumptions):
  CO: 55 ppm for 1 h, 20 ppm for 24 h; 1200 ppm immediately dangerous. CO binds to blood haemoglobin (COHb); above about 25 % COHb judgement and strength fail, about 60 % is fatal. On air COHb falls with a half-life of about 5 h.
  NH3: 30 ppm for 1 h, 20 ppm for 24 h; 300 ppm immediately dangerous; above a few thousand ppm the airways are destroyed within minutes.
  Smoke: irritant gases and soot. Dense smoke incapacitates in minutes.
  Oxygen: below 16 kPa ppO2 performance falls, below 10 kPa consciousness is lost within minutes. A fire in a sealed room lowers the oxygen and raises CO at the same time.

Masks (fire stations, §3):
  PBA (portable breathing apparatus): own oxygen supply for up to 15 min. Blocks smoke, CO, NH3 and protects in low oxygen.
  FFR (fire filter respirator): up to 90 min. Filters smoke, CO and NH3 but supplies no oxygen and does not remove CO2: useless in oxygen-poor or CO2-rich air.
The worn mask reports over the personal radio (crew.mask: worn, kind, remaining), readable at any programming terminal. A mask does not protect against heat: above about 45 degC gas temperature the body overheats whatever you breathe.

Oxygen leaks (E-TOX-1106): the garden oxygen riser (lss.o2_riser_garden, valve setting) and the LOX store in ECLSS-A. Air near a leak is enriched far above the room average; ignition and growth there are several times faster. Close the valve first.`),
      S(5, 'Venting a zone to space', `Any sealed fire zone can be vented to vacuum through its hull vent valve: ATM_CTL.vent_module (module = zone key, e.g. fab, mh1, galley, datahall_d, pipeway_a) from a Life Support programming terminal or from an installed routine on ctl.lifesupport (vent_zone, with the zone and its door, damper and vent valve as operands; each VENT key on the fire panel passes its zone). The software interlock vent_interlock refuses unless the zone door and HVAC damper report sealed (E-FIR-1006): isolate the zone first (FIR_CTL.isolate_zone). The operation completes when the zone is below 5 kPa (E-FIR-1010 if the valve does not open or the pressure does not fall).

Consequences: the fire goes out as the oxygen partial pressure falls, the gas and everything in the zone go to vacuum (people inside die; equipment cools only by radiation and conduction), and the zone's air is lost from the ship (makeup from the N2 and O2 stores). A zone door will not open against the pressure difference while its interlock is enabled.

repress_module closes the vent valve and equalises the zone from its parent volume through the HVAC damper; ECLSS makes up the lost gas.`),
      S(6, 'Ammonia release response', `Ammonia (NH3) circulates only in the outer heat-rejection loops A, C and D, in double-walled lines in the lower-hull pipeways (THERM-NH3). The cabin loops are ammonia-free water and glycol. A breach of one wall shows as an annulus leak (E-TOX-1103) and releases nothing. Through both walls, NH3 enters the pipeway; its detector alarms (E-TOX-1102), the panel stops the pipeway ventilation and, with auto_isolate release, the line valves close (E-TOX-1104).

Response: keep the pipeway closed, do not enter without a PBA (an FFR is only for escape below a few hundred ppm), take the spill kits from station.spill.de, let ECLSS treatment reduce what reached the ring sector. A heavily contaminated pipeway can be vented to space (§5).`),
    ],
  });
  man({
    id: 'THERM-NH3', rev: 2, title: 'Ammonia heat-rejection lines · drawing and service', kind: 'drawing', terminal: 'doc.thermal',
    covers: { interfaces: ['THM_NH3@1'], equipment: ['thermal.nh3_line_a', 'thermal.nh3_line_c', 'thermal.nh3_line_d'] },
    sections: [
      Object.assign(S(1, 'Layout', ''), { blocks: [
        { t: 'figure', title: 'DWG-THM-NH3 (lower hull, not to scale)', groups: [
          { label: 'Cabin side (pressurised)', nodes: [{ id: 'cabin', label: 'Cold plates, HVAC coils', note: 'water / glycol loop' }] },
          { label: 'Lower hull pipeway (atm.pipeway.<k>)', nodes: [
            { id: 'thermal.exchanger_<k>', label: 'Interface heat exchanger', note: 'thermal.exchanger_<k>' },
            { id: 'thermal.nh3_line_<k>', label: 'NH3 line (double wall)', note: 'thermal.nh3_line_<k>' },
          ] },
          { label: 'Exterior', nodes: [{ id: 'thermal.radiator_<k>', label: 'Radiator panels', note: 'thermal.radiator_<k>' }] },
        ], links: [
          { from: 'Cold plates, HVAC coils (cabin side)', via: 'water / glycol loop', to: 'Interface heat exchanger (thermal.exchanger_<k>)' },
          { from: 'Interface heat exchanger (thermal.exchanger_<k>)', via: 'ammonia, inside the pipeway', to: 'NH3 line (double wall, thermal.nh3_line_<k>)' },
          { from: 'NH3 line (double wall, thermal.nh3_line_<k>)', via: 'ammonia, through the hull to the exterior', to: 'Radiator panels (thermal.radiator_<k>)' },
        ] },
        { t: 'p', text: 'Loops A (sector 4, 6 t NH3), C (sector 5, 5 t) and D (sector 6, 4 t) reject heat through ammonia lines; loop B (Operations Centre bay) has no ammonia. Each pipeway is a small closed volume (about 800 m3) under its ring sector with an access hatch, an HVAC damper and a vent valve to space.' },
      ] }),
      S(2, 'Double wall and annulus monitor', `Section through a line: inner pipe (NH3, 8–35 bar depending on temperature), annulus (nitrogen blanket, 100 kPa), outer pipe (pipeway air). The annulus monitor alarms when its pressure departs more than 50 kPa from the blanket (E-TOX-1103): pressure up means the inner wall leaks (the ammonia is still held by the outer wall), pressure down means the outer wall leaks. Only a breach of both walls releases ammonia into the pipeway, at a rate set by the smaller hole and the line pressure. Debris strikes, fire heating and sustained line pressure above 35 bar (loop outlet above about 70 degC) damage the walls.`),
      S(3, 'Isolation and relief', `Motorised isolation valves close at 10 %/s (THM_NH3.isolate, or automatically per auto_isolate: release = when the pipeway NH3 detector alarms; annulus = already on an annulus leak; off). Closed valves trap about 8 % of the loop inventory in the line segment; the rest of the loop loses its radiator path until restore reopens them, so the loop runs hotter. The mechanical relief vents ammonia outboard above 38 bar (E-TOX-1105): keep the loop outlet cool enough.`),
    ],
  });
  ifMan('FIR_CTL', {
    title: 'Fire response controller interface', terminal: 'doc.lifesupport', equipment: ['fire.panel'], ops: ['isolate_zone', 'reset_zone', 'trigger'], errorCodes: ['E-FIR-1001', 'E-FIR-1003', 'E-FIR-1007', 'E-FIR-1008', 'E-FIR-1009'],
    purpose: `FIR_CTL is the fire detection panel (fire.panel): the detector loop, the zone responses (ventilation stop, automatic water mist, optional gate closing) and the manual alarm.`,
    operation: `The panel runs on its own battery with a charger on bus s1 and needs no sector network. On an alarm it acts as a normal controller according to its settings (FIRE-SAFETY §2). Commands from terminals and routines change those settings or close and reopen zones; they never disable the detectors.`,
    params: `vent_stop, mist_auto, auto_close_gates (BOOL). confirm (two_signal or smoke_only). smoke_limit (1/m), co_limit, nh3_limit (ppm).\nisolate_zone / reset_zone / trigger · zone (ENUM): compartment keys such as room_mh1, room_galley, pipeway_a, ring_s4, lobby_a, garden.\nObservations: alarms, zones_in_alarm, battery, supply.`,
    example: `Read-only lookups at a Life Support programming terminal:\n\n  READ fire.panel.zones_in_alarm\n  READ fire.panel.battery\n\nPROCEDURE close_galley\n\nSETTINGS\n  panel : FIR_CTL = fire.panel\n\nSTEPS\n  010  panel.isolate_zone\n         zone = room_galley\n         RESULT iso\n\n  020  WAIT  iso.done\n         TIMEOUT 2 min\nEND`,
    prereq: `Panel battery or charger supply. Boundaries need their own actuator supply to close.`,
    effects: `Closing a zone traps anyone inside and blocks robot routes. reset_zone reopens ventilation: smoke then spreads to the parent volume.`,
    completion: `iso.done: every boundary sealed; failed with E-FIR-1009 when one stays open. reset_zone and trigger complete at once.`,
    errors: `E-FIR-1001 … E-FIR-1010, E-TOX-1102 (FIRE-SAFETY §2).`,
  });
  ifMan('FIR_DET', {
    title: 'Fire detector interface', terminal: 'doc.lifesupport', equipment: ['fire.det.room_mh1', 'fire.det.ring_s4', 'fire.det.garden'], errorCodes: ['E-FIR-1001', 'E-FIR-1002', 'E-TOX-1102'],
    purpose: `FIR_DET is one compartment detector head on the fire panel loop (fire.det.<compartment>): smoke, CO, NH3, temperature, and in the enclosed zones a flame detector.`,
    operation: `The head reports what it samples: the mixed compartment air, plus the plume near field in the large open volumes. It latches alarm and confirmation as described in FIRE-SAFETY §2. The head does not locate the source inside the compartment.`,
    params: `Observations: smoke (1/m), co (ppm), nh3 (ppm), temperature, alarm, confirmed, state (normal, alarm, confirmed). Limits are panel settings (FIR_CTL).`,
    example: `READ fire.det.room_mh1.state INTO state\nREAD fire.det.room_mh1.smoke INTO smoke\nREAD fire.det.ring_s4.co INTO co`,
    prereq: `Fire panel alive (battery or charger).`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `E-FIR-1001, E-FIR-1002, E-TOX-1102 (FIRE-SAFETY §2).`,
  });
  ifMan('FIR_MIST', {
    title: 'Water-mist system interface', terminal: 'doc.lifesupport', equipment: ['fire.mist.mh1', 'fire.mist.mh2', 'fire.mist.galley', 'fire.mist.datahall_a', 'fire.mist.datahall_d'], ops: ['discharge', 'stop'], errorCodes: ['E-FIR-1004', 'E-FIR-1005'],
    purpose: `FIR_MIST is the fixed high-pressure water-mist system of one zone: Machine Halls 1 and 2, the Galley, Data Halls A and D.`,
    operation: `The pump skid draws from water.reserve and runs on the zone's sector bus (circuit fire). In auto it discharges when the panel confirms a fire in its zone and stops after soak_time without flame and with the gas below 40 degC. manual discharges only on discharge(); off never discharges. Water used is gone from the reserve (part to the grey tank, part as vapour).`,
    params: `mode (auto, manual, off). soak_time (DURATION, 600 s).\ndischarge / stop: no parameters.\nObservations: discharging, flow (L/s), water_used (L), supply (reserve level, L).`,
    example: `PROCEDURE mist_galley_now\n\nSETTINGS\n  mist : FIR_MIST = fire.mist.galley\n\nSTEPS\n  010  mist.discharge\n         RESULT spray\n\n  020  WAIT  spray.done\n         TIMEOUT 30 s\n\n  030  READ mist.flow INTO flow\n\n  040  LOG "galley mist", flow\nEND`,
    prereq: `Pump skid supplied (sector bus, circuit fire); water in water.reserve.`,
    effects: `Water on energised equipment; visibility in the zone drops while it sprays. A long discharge draws down the reserve (about 5 L/s in a machine hall).`,
    completion: `spray.done when water flows; failed (E-FIR-1005) without pump supply or water. stop completes at once.`,
    errors: `E-FIR-1004, E-FIR-1005 (FIRE-SAFETY §3).`,
  });
  ifMan('THM_NH3', {
    title: 'Ammonia line interface', terminal: 'doc.thermal', equipment: ['thermal.nh3_line_a', 'thermal.nh3_line_c', 'thermal.nh3_line_d'], ops: ['isolate', 'restore'], errorCodes: ['E-TOX-1103', 'E-TOX-1104', 'E-TOX-1105'],
    purpose: `THM_NH3 is the instrumented double-walled ammonia run of heat-rejection loop A, C or D in its lower-hull pipeway (THERM-NH3).`,
    operation: `Line pressure follows the ammonia saturation pressure at the loop temperature. The annulus monitor watches the nitrogen blanket between the walls. The valve drives close the isolation valves when isolate_request is set, by the isolate operation or by the installed controller nh3_protection (ctl.thermal, every 5 s), which reads auto_isolate as its policy register.`,
    params: `auto_isolate (release, annulus, off): register read by nh3_protection; release isolates on a detected release, annulus also on an annulus leak, off never automatically.\nisolate_request (BOOL): valve drive request written by nh3_protection and the isolate/restore operations.\nisolate / restore: no parameters (thermal capability).\nObservations: pressure, temperature, inventory, annulus_pressure, leak_detect, isolated, relief.`,
    example: `Read-only lookups at a Thermal programming terminal:\n\n  READ thermal.nh3_line_a.annulus_pressure\n  READ thermal.nh3_line_a.leak_detect\n\nPROCEDURE isolate_nh3_line\n\nSETTINGS\n  line : THM_NH3 = thermal.nh3_line_a\n\nSTEPS\n  010  line.isolate\n         RESULT valves\n\n  020  WAIT  valves.done\n         TIMEOUT 60 s\nEND`,
    prereq: `Valve drives supplied from the loop's sector bus (circuit thermal).`,
    effects: `Closed valves stop the loop's radiator path: the loop and its equipment heat up. Reopening a line with a breach through both walls resumes the release.`,
    completion: `valves.done when the valves report the end position; failed after 60 s without motion (no supply).`,
    errors: `E-TOX-1103, E-TOX-1104, E-TOX-1105 (THERM-NH3 §2, §3).`,
  });
  ifMan('GAS_LINE', {
    title: 'Gas line interface', terminal: 'doc.lifesupport', equipment: ['lss.o2_riser_garden'], errorCodes: ['E-TOX-1106'],
    purpose: `GAS_LINE is an oxygen distribution line with an upstream isolation valve and pressure-decay leak detection: the garden oxygen riser from ECLSS-A through spoke E to the Hub Garden.`,
    operation: `A ruptured line releases oxygen into the surrounding volume until its valve closes or the store empties. The leak shows as pressure decay (leak_detect) and flow.`,
    params: `valve (open, closed).\nObservations: flow (kg/s escaping), pressure, leak_detect.`,
    example: `Read-only lookups at a Life Support programming terminal:\n\n  READ lss.o2_riser_garden.leak_detect\n  SET lss.o2_riser_garden.valve VALUE closed`,
    prereq: `Valve drive supplied (bus s5, circuit eclss).`,
    effects: `Closing the valve stops oxygen makeup to the garden through the riser.`,
    completion: `SET completes when the valve accepts the position.`,
    errors: `E-TOX-1106 (FIRE-SAFETY §4).`,
  });
  ifMan('CRW_MASK', {
    title: 'Breathing mask telemetry interface', terminal: 'doc.lifesupport', equipment: ['crew.mask'],
    purpose: `CRW_MASK reports the breathing mask worn by the crew member: kind and breathing time left.`,
    operation: `The mask telemetry reaches the core network over the personal radio. Readings follow the mask worn; with no mask worn kind reads none.`,
    params: `Observations: worn (BOOL), kind (pba, ffr, none), remaining (DURATION).`,
    example: `READ crew.mask.kind INTO kind\nREAD crew.mask.remaining INTO left`,
    prereq: `Core network switch available.`,
    effects: `None.`,
    completion: `Observations only.`,
    errors: `FIRE-SAFETY §4.`,
  });

  // ============================================================ ROUTINES (installed through H.ops.prog.install)
  const P = (lines) => lines.join('\n');
  const ROUTINES = [];
  const routine = (d) => { ROUTINES.push(d); return d; };
  // Note: §12: a BINDING is its own installed source (stable id bind.*), hosted with the program it starts and edited on the Ops tablet at its control.
  const BIND = (id, host, subsystem, rev, control, event, proc, repeat, operands, extra) => routine(Object.assign({
    id, name: id.replace(/^bind\./, ''), kind: 'binding', host, subsystem, rev,
    text: P(['BINDING ' + id.replace(/^bind\./, ''), '  ON      ' + control + ' ' + event, '  RUN     ' + proc, ...(operands || []).map((o) => '            ' + o), '  REPEAT  ' + repeat, 'END']),
  }, extra || {}));

  // Note: Q18: one restore procedure for all four loop controllers; it carries restore_loop_b's history (r12) and run series, so RESTORE-184 is still the opening failure.
  routine({
    id: 'restore_loop_config', name: 'restore_loop_config', kind: 'procedure', host: 'ctl.thermal', subsystem: 'thermal', rev: 13, runPrefix: 'RESTORE', runId0: 184,
    text: P([
      'PROCEDURE restore_loop_config',
      '',
      'SETTINGS',
      '  controller : THM_CTL  = thermal.controller_b',
      '  baseline   : THM_CFG  = records.thermal_loop_b.baseline',
      '  ack_limit  : DURATION = 90 s',
      '',
      'STEPS',
      '  010  controller.restore_configuration',
      '         source = baseline',
      '         RESULT transfer',
      '',
      '  020  WAIT  transfer.done',
      '         TIMEOUT ack_limit',
      'END',
    ]),
  });
  for (const x of ['a', 'b', 'c', 'd']) BIND('bind.loop_' + x + '_restore_button', 'ctl.thermal', 'thermal', 2, 'thermal.controller_' + x + '.restore_button', 'PRESSED', 'restore_loop_config', 'BUSY', ['controller = thermal.controller_' + x, 'baseline = records.thermal_loop_' + x + '.baseline'], x === 'b' ? null : { _needs: 'thermal.controller_' + x + '.restore_button' });

  // Note: §12.5: the robot's completion event drives the verification; it restores the baseline only once the controller answers again.
  routine({
    id: 'verify_controller_link', name: 'verify_controller_link', kind: 'procedure', host: 'ctl.thermal', subsystem: 'thermal', rev: 2, runPrefix: 'VERIFY', runId0: 1,
    text: P([
      'PROCEDURE verify_controller_link',
      '',
      'SETTINGS',
      '  controller : THM_CTL  = thermal.controller_b',
      '  baseline   : THM_CFG  = records.thermal_loop_b.baseline',
      '  settle     : DURATION = 60 s',
      '',
      'STEPS',
      '  010  WAIT settle',
      '  020  READ controller.link_status INTO link',
      '  030  IF link = "down"',
      '  040    LOG "controller link still down after the module replacement", link',
      '       ELSE',
      '  050    LOG "controller answers; restoring its baseline", link',
      '  060    RUN restore_loop_config',
      '           controller = controller',
      '           baseline = baseline',
      '       ENDIF',
      'END',
      '',
      'ON robots.service_unit_a.replace_module DONE RUN verify_controller_link REPEAT QUEUE',
      '  controller = thermal.controller_b',
      '  baseline = records.thermal_loop_b.baseline',
    ]),
  });

  routine({
    id: 'top_up_loop', name: 'top_up_loop', kind: 'procedure', host: 'ctl.thermal', subsystem: 'thermal', rev: 4, by: 'installation record (R. Tanaka, D141)',
    text: P([
      'PROCEDURE top_up_loop',
      '',
      'SETTINGS',
      '  loop  : THM_LOOP = thermal.loop_b',
      '  added : MASS     = 150 kg',
      '',
      'STEPS',
      '  010  READ loop.coolant_mass INTO before',
      '',
      '  020  loop.fill',
      '         mass = added',
      '         RESULT makeup',
      '',
      '  030  WAIT  makeup.done',
      '         TIMEOUT 10 min',
      '',
      '  040  READ loop.coolant_mass INTO after',
      '',
      '  050  LOG "coolant makeup", before, after',
      'END',
    ]),
  });
  for (const x of ['a', 'b', 'c', 'd']) BIND('bind.loop_' + x + '_top_up_button', 'ctl.thermal', 'thermal', 2, 'thermal.loop_' + x + '.top_up_button', 'PRESSED', 'top_up_loop', 'BUSY', ['loop = thermal.loop_' + x], x === 'b' ? null : { _needs: 'thermal.loop_' + x + '.top_up_button' });

  // Note: Q18: the Fabrication Hall VENT key runs PLANT's generic vent_zone with the hall's devices (OFF → repress_zone is PLANT's binding).
  BIND('bind.vent_fab_key', 'ctl.lifesupport', 'lifesupport', 2, 'fire.panel.vent_fab_key', 'ON', 'vent_zone', 'BUSY', ['zone = atm.room.fab', 'door = bnd.room.fab_door', 'damper = bnd.room.fab_vent', 'valve = bnd.room.fab_hullvent', 'valve_drv = bnd.room.fab_hullvent']);

  routine({
    id: 'rule.thermal_watch', name: 'thermal_watch', kind: 'rule', host: 'ctl.thermal', subsystem: 'thermal', rev: 8, runPrefix: 'THWATCH', runId0: 57,
    text: P([
      'RULE thermal_watch',
      '',
      'SETTINGS',
      '  loop       : THM_LOOP = thermal.loop_b',
      '  controller : THM_CTL  = thermal.controller_b',
      '  baseline   : THM_CFG  = records.thermal_loop_b.baseline',
      '  min_flow   : FLOW     = 1.6 L/s',
      '  settle     : DURATION = 20 s',
      '',
      'TRIGGER',
      '  WHEN loop.flow < min_flow',
      '    FOR settle',
      '  LEVEL',
      '  REARM loop.flow >= min_flow',
      '  REPEAT IGNORE',
      '',
      'STEPS',
      '  010  RUN restore_loop_config',
      '         controller = controller',
      '         baseline = baseline',
      'END',
    ]),
  });

  // Note: Q18: spoke A's Ops desk button uses the lifts' generic landing request like spokes B–F.
  BIND('bind.ops_garden_call_button', 'ctl.transport', 'transport', 2, 'transport.spoke_a.garden_call_button', 'PRESSED', 'lift_landing_request', 'QUEUE', ['lift = transport.spoke_a', 'stop = transport.spoke_a.stops.garden'], { routine: true });

  // Note: Q18: one module replacement procedure for every control-link slot; each REPAIR button passes its slot and the spare on record for it.
  routine({
    id: 'replace_service_link', name: 'replace_service_link', kind: 'procedure', host: 'ctl.robotics', subsystem: 'robotics', rev: 3, by: 'installation record (K. Nakamura, D141)',
    text: P([
      'PROCEDURE replace_service_link',
      '',
      'SETTINGS',
      '  robot           : ROB_SVC         = robots.service_unit_a',
      '  slot            : SLOT<CTL_LINK>  = comms.service_connection_b',
      '  spare           : STOCK<CTL_LINK> = stores.locker_a.link_03',
      '  service_timeout : DURATION        = 45 min',
      '',
      'STEPS',
      '  010  robot.replace_module',
      '         target = slot',
      '         replacement = spare',
      '         RESULT job',
      '',
      '  020  WAIT  job.done',
      '         TIMEOUT service_timeout',
      'END',
    ]),
  });
  // Note: META-08: the REPAIR binding still names the pre-WO-3350 spare in locker A (written D141, never updated); the ship's own attempt fails there with E-STO-0303.
  BIND('bind.receiver_b_repair_button', 'ctl.robotics', 'robotics', 2, 'comms.receiver_b.repair_button', 'PRESSED', 'replace_service_link', 'BUSY', ['slot = comms.service_connection_b', 'spare = stores.locker_a.link_03'], { by: 'installation record (K. Nakamura, D141)' });
  BIND('bind.receiver_b2_repair_button', 'ctl.robotics', 'robotics', 2, 'comms.receiver_b.repair_backup_button', 'PRESSED', 'replace_service_link', 'BUSY', ['slot = comms.service_connection_b2', 'spare = stores.locker_c.link_09']);
  // Note: G9: every other registered control-link slot (A, C, D primary links) gets the same REPAIR binding; the spare it names is a recorded CL-2 module, not reserved or consumed by the binding.
  for (const [sid, s] of Object.entries((O.services && O.services.SLOTS) || {})) {
    if (s.legacyBinding || !s.repairControl || !s.repairBinding) continue;
    BIND(s.repairBinding, 'ctl.robotics', 'robotics', 1, s.repairControl, 'PRESSED', 'replace_service_link', 'BUSY', ['slot = ' + sid, 'spare = stores.vault.link_cl2_spare'], { by: 'installation record (service link retrofit)' });
  }
  // Note: §12.5 automatic entry: a failed configuration transfer requests the slot's repair once; a completed module replacement rearms it.
  routine({
    id: 'link_recovery', name: 'link_recovery', kind: 'procedure', host: 'ctl.robotics', subsystem: 'robotics', rev: 4, runPrefix: 'LINKREC', runId0: 1, by: 'installation record (K. Nakamura, D141)',
    text: P([
      'PROCEDURE link_recovery',
      '',
      'SETTINGS',
      '  slot  : SLOT<CTL_LINK>  = comms.service_connection_b',
      '  spare : STOCK<CTL_LINK> = stores.locker_a.link_03',
      '  rearm : BOOL            = FALSE',
      '',
      'STATE',
      '  attempts : INT = 0',
      '',
      'STEPS',
      '  010  IF rearm',
      '  020    LET attempts = 0',
      '       ELSE',
      '  030    IF attempts < 1',
      '  040      LET attempts = attempts + 1',
      '  050      LOG "configuration transfer not acknowledged: requesting service link replacement", attempts',
      '  060      RUN replace_service_link',
      '             slot = slot',
      '             spare = spare',
      '         ELSE',
      '  070      LOG "automatic link replacement already requested once; use the REPAIR control of the slot", attempts',
      '         ENDIF',
      '       ENDIF',
      'END',
      '',
      'ON thermal.controller_b.restore_configuration FAILED RUN link_recovery REPEAT IGNORE',
      '  slot = comms.service_connection_b',
      '  spare = stores.locker_a.link_03',
      '',
      'ON robots.service_unit_a.replace_module DONE RUN link_recovery REPEAT QUEUE',
      '  rearm = TRUE',
    ]),
  });

  routine({
    id: 'receive_next_package', name: 'receive_next_package', kind: 'procedure', host: 'ctl.comms', subsystem: 'comms', rev: 9,
    text: P([
      'PROCEDURE receive_next_package',
      '',
      'SETTINGS',
      '  contact_source : COM_PLAN = comms.relay_a',
      '  receiver       : COM_RX   = comms.receiver_b',
      '  archive        : RX_STORE = records.incoming',
      '',
      'STEPS',
      '  010  contact_source.next_window',
      '         RESULT opportunity',
      '',
      '  020  WAIT  opportunity.open',
      '',
      '  030  receiver.receive',
      '         contact = opportunity',
      '         destination = archive',
      '         RESULT reception',
      '',
      '  040  WAIT  reception.done',
      'END',
    ]),
  });
  BIND('bind.receiver_b_receive_button', 'ctl.comms', 'comms', 1, 'comms.receiver_b.receive_button', 'PRESSED', 'receive_next_package', 'BUSY');
  // ------------------------------------------------------------ normal controllers and procedures (still configured for an occupied ship)
  const R = (id, host, subsystem, rev, lines, extra) => routine(Object.assign({ id, name: id.replace(/^rule\./, ''), kind: id.startsWith('rule.') ? 'rule' : 'procedure', host, subsystem, rev, text: P(lines) }, extra || {}));
  // Note: daily schedule rule (AT fires once per ship day; a run still active at the next firing is left alone).
  const AT = (id, host, subsystem, rev, hhmm, proc, extra, operands) => R(id, host, subsystem, rev, ['RULE ' + id.replace(/^rule\./, ''), '', 'TRIGGER', '  AT ' + hhmm, '  REPEAT IGNORE', '', 'STEPS', '  010  RUN ' + proc, ...(operands || []).map((o) => '         ' + o), 'END'], extra);

  R('prepare_eclipse_power', 'ctl.power', 'power', 7, [
    'PROCEDURE prepare_eclipse_power',
    '',
    'SETTINGS',
    '  store_a      : PWR_STORE = power.store_a',
    '  store_b      : PWR_STORE = power.store_b',
    '  manager      : PWR_CTL   = ctl.power',
    '  eclipse_soc  : FRACTION  = 95 %',
    '',
    'STEPS',
    '  010  SET store_a.charge_limit VALUE eclipse_soc',
    '  020  SET store_b.charge_limit VALUE eclipse_soc',
    '  030  SET manager.fc_mode VALUE auto',
    '  040  READ store_a.charge INTO soc_a',
    '  050  READ store_b.charge INTO soc_b',
    '  060  LOG "eclipse preparation: charge limits raised", soc_a, soc_b',
    'END',
  ]);
  R('rule.eclipse_watch', 'ctl.power', 'power', 5, [
    'RULE eclipse_watch',
    '',
    'SETTINGS',
    '  gnc   : FLT_CTL  = flight.gnc',
    '  lead  : DURATION = 25 min',
    '',
    'TRIGGER',
    '  WHEN gnc.eclipse_in < lead',
    '    FOR 30 s',
    '  LEVEL',
    '  REARM AFTER 3 h',
    '  REPEAT IGNORE',
    '',
    'STEPS',
    '  010  RUN prepare_eclipse_power',
    'END',
  ]);

  // Note: Q18: one level procedure for any lighting circuit; the home core rules and scene selector pass lighting.core.
  R('set_light_level', 'ctl.lighting', 'lighting', 4, [
    'PROCEDURE set_light_level',
    '',
    'SETTINGS',
    '  lights : LGT_CTL  = lighting.core',
    '  level  : FRACTION = 70 %',
    '',
    'STEPS',
    '  010  SET lights.level VALUE level',
    '  020  LOG "lighting level set", level',
    'END',
  ]);
  AT('rule.core_quiet_2230', 'ctl.lighting', 'lighting', 4, '22:30', 'set_light_level', null, ['lights = lighting.core', 'level = 30 %']);
  AT('rule.core_morning_0630', 'ctl.lighting', 'lighting', 4, '06:30', 'set_light_level', null, ['lights = lighting.core', 'level = 70 %']);
  R('light_scene', 'ctl.lighting', 'lighting', 2, [
    'PROCEDURE light_scene',
    '',
    'SETTINGS',
    '  lights      : LGT_CTL  = lighting.core',
    '  scene       : TEXT     = "DAY"',
    '  quiet_level : FRACTION = 30 %',
    '  day_level   : FRACTION = 70 %',
    '',
    'STEPS',
    '  010  IF scene = "QUIET"',
    '  020    RUN set_light_level',
    '           lights = lights',
    '           level = quiet_level',
    '       ELSE',
    '  030    RUN set_light_level',
    '           lights = lights',
    '           level = day_level',
    '       ENDIF',
    'END',
  ]);
  BIND('bind.core_scene_selector', 'ctl.lighting', 'lighting', 2, 'lighting.core.scene_selector', 'SELECTED', 'light_scene', 'QUEUE', ['lights = lighting.core', 'scene = event.value']);
  R('crop_light_schedule', 'ctl.lighting', 'garden', 6, [
    'PROCEDURE crop_light_schedule',
    '',
    'SETTINGS',
    '  crop_lights : LGT_CTL  = lighting.crop_bays',
    '  level       : FRACTION = 100 %',
    '',
    'STEPS',
    '  010  SET crop_lights.schedule VALUE crop_16h',
    '  020  SET crop_lights.level VALUE level',
    '  030  READ crop_lights.power INTO lamp_power',
    '  040  LOG "crop bays on crop_16h", lamp_power',
    'END',
    '',
    'ON ctl.lighting STARTUP RUN crop_light_schedule REPEAT IGNORE',
  ]);

  R('garden_irrigation', 'ctl.water', 'water', 6, [
    'PROCEDURE garden_irrigation',
    '',
    'SETTINGS',
    '  plant : WTR_CTL = water.controller',
    '  rate  : FLOW    = 26 L/s',
    '',
    'STEPS',
    '  010  SET plant.irrigation_mode VALUE auto',
    '  020  SET plant.irrigation_rate VALUE rate',
    '  030  READ plant.level INTO reservoir',
    '  040  LOG "terrace irrigation", reservoir',
    'END',
  ]);
  AT('rule.irrigation_0530', 'ctl.water', 'water', 4, '05:30', 'garden_irrigation');
  BIND('bind.garden_irrigate_button', 'ctl.water', 'water', 1, 'water.garden.irrigate_button', 'PRESSED', 'garden_irrigation', 'BUSY');
  R('garden_misting', 'ctl.water', 'water', 5, [
    'PROCEDURE garden_misting',
    '',
    'SETTINGS',
    '  plant : WTR_CTL = water.controller',
    '',
    'STEPS',
    '  010  SET plant.misting_schedule VALUE dawn',
    'END',
    '',
    'ON ctl.water STARTUP RUN garden_misting REPEAT IGNORE',
  ]);
  BIND('bind.garden_mist_button', 'ctl.water', 'water', 1, 'water.garden.mist_button', 'PRESSED', 'garden_misting', 'BUSY');
  // Note: Q18: the reservoir TOP UP button runs PLANT's generic water_transfer from the reserve.
  BIND('bind.reservoir_top_up_button', 'ctl.water', 'water', 2, 'water.reservoir.top_up_button', 'PRESSED', 'water_transfer', 'BUSY', ['source = water.reserve', 'target = water.reservoir', 'volume = 5000 L']);

  R('eclss_daily_check', 'ctl.lifesupport', 'lifesupport', 11, [
    'PROCEDURE eclss_daily_check',
    '',
    'SETTINGS',
    '  unit       : ATM_CTL  = lss.eclss_a',
    '  deck       : ATM_MON  = atm.ring.s1',
    '  core       : ATM_MON  = atm.home_core',
    '  co2_limit  : PRESSURE = 0.7 kPa',
    '  duty       : TEXT     = "L. Castillo"',
    '',
    'STEPS',
    '  010  READ unit.o2 INTO o2',
    '  020  READ unit.co2 INTO co2',
    '  030  READ unit.humidity INTO humidity',
    '  040  READ core.co2 INTO core_co2',
    '  050  IF co2 > co2_limit',
    '  060    SET unit.fan_speed VALUE 80 %',
    '       ENDIF',
    '  070  LOG "daily check complete; sign-off requested from duty ECLSS engineer", duty',
    'END',
  ]);
  AT('rule.eclss_daily_0630', 'ctl.lifesupport', 'lifesupport', 6, '06:30', 'eclss_daily_check');
  // Note: Q18: one shelter procedure per refuge (RAD_REF operand); the storm rule and the HAVEN A · SHELTER button pass Haven A.
  R('shelter_refuge', 'ctl.lifesupport', 'radiation', 4, [
    'PROCEDURE shelter_refuge',
    '',
    'SETTINGS',
    '  refuge : RAD_REF  = rad.refuge.home_core',
    '  settle : DURATION = 60 s',
    '',
    'STEPS',
    '  010  SET refuge.mode VALUE shelter',
    '  020  WAIT settle',
    '  030  READ refuge.sealed INTO sealed',
    '  040  IF sealed = FALSE',
    '  050    LOG "refuge NOT sealed: check the portal shield door", sealed',
    '       ELSE',
    '  060    LOG "refuge sealed, local air on backup", sealed',
    '       ENDIF',
    'END',
  ], { routine: true, by: 'installation record (E. Brandt, D190)' });
  R('rule.storm_shelter_prep', 'ctl.lifesupport', 'radiation', 5, [
    'RULE storm_shelter_prep',
    '',
    'SETTINGS',
    '  monitor : ENV_MON = env.solar_monitor',
    '  refuge  : RAD_REF = rad.refuge.home_core',
    '',
    'TRIGGER',
    '  WHEN monitor.status = "proton_event"',
    '    FOR 60 s',
    '  LEVEL',
    '  REARM AFTER 12 h',
    '  REPEAT IGNORE',
    '',
    'STEPS',
    '  010  RUN shelter_refuge',
    '         refuge = refuge',
    'END',
  ]);

  R('garden_care_rounds', 'ctl.garden', 'garden', 4, [
    'PROCEDURE garden_care_rounds',
    '',
    'SETTINGS',
    '  garden : GRD_CTL = garden.biome',
    '  crops  : GRD_CTL = garden.crop_bays',
    '',
    'STEPS',
    '  010  SET garden.care_routine VALUE standard',
    '  020  SET crops.care_routine VALUE standard',
    '  030  READ garden.stress INTO garden_stress',
    '  040  READ crops.stress INTO crop_stress',
    '  050  LOG "care rounds", garden_stress, crop_stress',
    'END',
  ]);
  AT('rule.garden_care_0700', 'ctl.garden', 'garden', 3, '07:00', 'garden_care_rounds');
  BIND('bind.garden_care_button', 'ctl.garden', 'garden', 1, 'garden.crop_bays.care_button', 'PRESSED', 'garden_care_rounds', 'BUSY');

  R('inspect_radiator', 'ctl.robotics', 'robotics', 3, [
    'PROCEDURE inspect_radiator',
    '',
    'SETTINGS',
    '  robot  : ROB_SVC  = robots.service_unit_a',
    '  target : EQUIP    = thermal.radiator_b',
    '  limit  : DURATION = 45 min',
    '',
    'STEPS',
    '  010  robot.inspect_equipment',
    '         target = target',
    '         RESULT inspection',
    '',
    '  020  WAIT  inspection.done',
    '         TIMEOUT limit',
    'END',
  ]);
  for (const x of ['a', 'b', 'c', 'd']) BIND('bind.radiator_' + x + '_inspect_button', 'ctl.robotics', 'robotics', 2, 'robots.service_unit_a.inspect_radiator_' + x + '_button', 'PRESSED', 'inspect_radiator', 'BUSY', ['target = thermal.radiator_' + x], x === 'b' ? null : { _needs: 'robots.service_unit_a.inspect_radiator_' + x + '_button' });
  R('fabricate_part', 'ctl.fabrication', 'fabrication', 2, [
    'PROCEDURE fabricate_part',
    '',
    'SETTINGS',
    '  printer  : FAB_CTL = fab.printer_a',
    '  job      : FAB_JOB = fab.jobs.link_module_cl2',
    '  quantity : INT     = 1',
    '',
    'STEPS',
    '  010  printer.fabricate',
    '         job = job',
    '         quantity = quantity',
    '         RESULT build',
    '',
    '  020  WAIT  build.done',
    '         TIMEOUT 4 h',
    'END',
  ]);
  // Note: BUSY: a second press while a kit is on the printer must not consume another kit.
  BIND('bind.printer_a_start_button', 'ctl.fabrication', 'fabrication', 2, 'fab.printer_a.start_button', 'PRESSED', 'fabricate_part', 'BUSY', ['printer = fab.printer_a', 'job = fab.jobs.link_module_cl2']);

  R('relay_housekeeping', 'ctl.comms', 'comms', 5, [
    'PROCEDURE relay_housekeeping',
    '',
    'SETTINGS',
    '  relay : COM_PLAN = comms.relay_a',
    '',
    'STEPS',
    '  010  READ relay.range INTO range',
    '  020  READ relay.next_open INTO next_open',
    '  030  LOG "relay A status read", range, next_open',
    'END',
  ]);
  R('rule.relay_housekeeping_30min', 'ctl.comms', 'comms', 4, ['RULE relay_housekeeping_30min', '', 'TRIGGER', '  EVERY 30 min', '  REPEAT IGNORE', '', 'STEPS', '  010  RUN relay_housekeeping', 'END']);

  R('copy_record', 'ctl.computers', 'computers', 2, [
    'PROCEDURE copy_record',
    '',
    'SETTINGS',
    '  source_store : REC_STORE = store.ops_servers',
    '  item         : RECORD    = records.log.comms_rx',
    '  destination  : REC_STORE = store.havend',
    '',
    'STEPS',
    '  010  source_store.copy_record',
    '         record = item',
    '         destination = destination',
    '         RESULT copy',
    '',
    '  020  WAIT  copy.done',
    '         TIMEOUT 10 min',
    'END',
  ]);
  BIND('bind.haven_d_copy_button', 'ctl.computers', 'computers', 2, 'store.ops_servers.copy_haven_d_button', 'PRESSED', 'copy_record', 'BUSY', ['source_store = store.ops_servers', 'item = records.log.comms_rx', 'destination = store.havend']);

  R('observe_target', 'ctl.science', 'science', 5, [
    'PROCEDURE observe_target',
    '',
    'SETTINGS',
    '  mount    : PNT_CTL  = science.despun_mount',
    '  scope    : SCI_OBS  = science.telescope',
    '  target   : ENUM     = thalia',
    '  archive  : RX_STORE = records.observatory_plates',
    '  exposure : DURATION = 40 s',
    '',
    'STEPS',
    '  010  mount.point',
    '         target = target',
    '         RESULT aim',
    '',
    '  020  WAIT  aim.done',
    '         TIMEOUT 15 min',
    '',
    '  030  scope.observe',
    '         target = target',
    '         duration = exposure',
    '         destination = archive',
    '         RESULT plate',
    '',
    '  040  WAIT  plate.done',
    '         TIMEOUT 60 min',
    'END',
  ]);
  BIND('bind.telescope_expose_button', 'ctl.science', 'science', 2, 'science.telescope.expose_button', 'PRESSED', 'observe_target', 'BUSY', ['scope = science.telescope', 'target = thalia']);
  BIND('bind.imager_expose_button', 'ctl.science', 'science', 2, 'science.survey_imager.expose_button', 'PRESSED', 'observe_target', 'BUSY', ['scope = science.survey_imager', 'target = thalia'], { _needs: 'science.survey_imager.expose_button' });

  // Note: Q18: the S4 survey button requests the documented mission route through SERVICES' generic mission_request (hull_mission_job vents and repressurises the airlock).
  BIND('bind.hull_survey_s4_button', 'ctl.docking', 'docking', 2, 'docking.sequencer.survey_s4_button', 'PRESSED', 'mission_request', 'BUSY', ['route = hull_survey_s4']);

  R('watch_handover', 'ctl.ops', 'computers', 9, [
    'PROCEDURE watch_handover',
    '',
    'SETTINGS',
    '  rotation : TEXT     = "R-7 (records.schedule.ops_watch)"',
    '  power    : PWR_CTL  = ctl.power',
    '  deck     : ATM_MON  = atm.ring.s1',
    '  loop_b   : THM_LOOP = thermal.loop_b',
    '',
    'STEPS',
    '  010  READ power.mode INTO power_mode',
    '  020  READ deck.pressure INTO deck_pressure',
    '  030  READ loop_b.flow INTO loop_b_flow',
    '  040  LOG "watch handover due; incoming section to acknowledge at Ops main", rotation',
    '  050  LOG "status at handover", power_mode, deck_pressure, loop_b_flow',
    'END',
  ], { routine: true });
  for (const hhmm of ['06:00', '14:00', '22:00']) AT('rule.watch_handover_' + hhmm.replace(':', ''), 'ctl.ops', 'computers', 5, hhmm, 'watch_handover', { routine: true });
  BIND('bind.watch_handover_button', 'ctl.ops', 'computers', 1, 'ctl.ops.handover_button', 'PRESSED', 'watch_handover', 'BUSY', null, { routine: true });

  content.ROUTINES = ROUTINES;

  // ============================================================ CONFIGURATION BASELINES
  const Q = (dim, v, u) => O.qty(dim, v, u);
  const TRIPLE = () => [{ store: 'store.datahall_a', ok: true }, { store: 'store.ops_servers', ok: true }, { store: 'store.havend', ok: true }];
  const BASELINES = [];
  const baseline = (d) => { BASELINES.push(d); return d; };
  baseline({
    id: 'records.thermal_loop_b.baseline', type: 'THM_CFG', title: 'Thermal loop B controller baseline', category: 'config',
    target: { code: 'THM_CTL', version: 1, device: 'thermal.controller_b' },
    data: () => ({ pump_speed: Q('FRACTION', 80), setpoint: Q('TEMPERATURE', 16, 'degC'), high_temp_trip: Q('TEMPERATURE', 48, 'degC'), trip_enabled: true, mode: 'regulate' }),
    provenance: { source: 'ctl.thermal configuration archive', t: at(141, 15, 20), note: 'Rebaselined after WO-3317 radiator retrofit; approved R. Tanaka.' },
  });

  for (const [k, trip, note] of [['a', 60, 'Loop A baseline, power conversion and machinery.'], ['c', 60, 'Loop C baseline, habitat and life support.'], ['d', 60, 'Loop D baseline, garden and fabrication.']]) {
    baseline({
      id: 'records.thermal_loop_' + k + '.baseline', type: 'THM_CFG', title: 'Thermal loop ' + k.toUpperCase() + ' controller baseline', category: 'config',
      target: { code: 'THM_CTL', version: 1, device: 'thermal.controller_' + k },
      data: () => ({ pump_speed: Q('FRACTION', 80), setpoint: Q('TEMPERATURE', 16, 'degC'), high_temp_trip: Q('TEMPERATURE', trip, 'degC'), trip_enabled: true, mode: 'regulate' }),
      provenance: { source: 'ctl.thermal configuration archive', t: at(96, 11, 0), note: note + ' Commissioning value, unchanged since D96.' },
    });
  }
  // Note: further baselines are reference data for the player (read at information terminals); no installed procedure transfers them.
  baseline({
    id: 'records.power.eclipse_profile', type: 'PWR_CFG', title: 'Power management baseline · eclipse season', category: 'config',
    target: { code: 'PWR_CTL', version: 1, device: 'ctl.power' },
    data: () => ({ shed_soc: Q('FRACTION', 25), fc_mode: 'auto', store_a: { charge_limit: Q('FRACTION', 90), priority: 1 }, store_b: { charge_limit: Q('FRACTION', 90), priority: 2 }, eclipse_charge_limit: Q('FRACTION', 95) }),
    provenance: { source: 'ctl.power configuration archive', t: at(180, 9, 0), note: 'Eclipse season profile, R. Tanaka.' },
  });
  baseline({
    id: 'records.eclss.baseline', type: 'ATM_CFG', title: 'ECLSS-A baseline', category: 'config',
    target: { code: 'ATM_CTL', version: 1, device: 'lss.eclss_a' },
    data: () => ({ o2_setpoint: Q('FRACTION', 24), pressure_setpoint: Q('PRESSURE', 88), fan_speed: Q('FRACTION', 60), unit_mode: 'auto' }),
    provenance: { source: 'ctl.lifesupport configuration archive', t: at(150, 14, 0), note: 'L. Castillo.' },
  });
  baseline({
    id: 'records.water.baseline', type: 'WTR_CFG', title: 'Water plant baseline', category: 'config',
    target: { code: 'WTR_CTL', version: 1, device: 'water.controller' },
    data: () => ({ irrigation_rate: Q('FLOW', 26), irrigation_mode: 'auto', misting_schedule: 'dawn' }),
    provenance: { source: 'ctl.water configuration archive', t: at(162, 10, 0), note: 'Misting changed to dawn on D162 (D. Mensah, G. Rossi).' },
  });
  baseline({
    id: 'records.lighting.crop_baseline', type: 'LGT_CFG', title: 'Crop and area lighting baseline', category: 'config',
    target: { code: 'LGT_CTL', version: 1, device: 'lighting.crop_bays' },
    data: () => ({ crop_bays: { schedule: 'crop_16h', level: Q('FRACTION', 100) }, core: { schedule: 'always', level: Q('FRACTION', 70) }, garden: { schedule: 'night_only', level: Q('FRACTION', 60) }, ring: { schedule: 'ship_day', level: Q('FRACTION', 80) } }),
    provenance: { source: 'ctl.lighting configuration archive', t: at(170, 8, 0), note: 'F. Ribeiro.' },
  });
  baseline({
    id: 'records.receiver_b.config', type: 'RX_CFG', title: 'Receiver B configuration', category: 'config',
    target: { code: 'COM_RX', version: 1, device: 'comms.receiver_b' },
    data: () => ({ band: 'Ka-2' }),
    provenance: { source: 'ctl.comms configuration archive', t: at(177, 11, 0), note: 'Set when relay A forward traffic moved to receiver B (WO-3342), J. Moreau.' },
  });

  // ============================================================ SCENARIO (FLIGHT consumes)
  // Note: schema per FLIGHT (notes/ops-requests.md 19:50); `expect` lists the ids the seeded outcome is tuned to damage (tests only), `expectDetail` says how.
  content.scenario = {
    id: 'scn.opening_debris',
    seed: 30031,
    events: [
      {
        // Note: E-004: world t=1 is D214 10:05:00 on the 10:04:59 run epoch.
        id: 'evt.debris_s4', t: 1, kind: 'debris', zone: 'ext.ring.s4',
        footprint: { pos: [212.0, -47], radiusM: 6 },
        // Note: FLIGHT-tuned geometry (requests 20:30): a 30 mm, ~40 g primary, below the ~10 cm radar threshold, so undetectable in advance.
        fragments: 520, sizeMm: [0.5, 30], largestMm: 30, velocityKms: 10, energyJ: 2.16e6, detectable: false, durationS: 0.4,
        note: 'One 30 mm fragment strikes the sector 4 service conduit bumper and breaks up into a dense secondary spray over both loop B control-link slots and radiator set B.',
        expect: ['mod.link_b', 'mod.link_b2', 'thermal.radiator_b', 'power.cb.s4.hull', 'thermal.controller_b', 'bnd.hull_door_4'],
        expectDetail: { destroyed: ['mod.link_b', 'mod.link_b2'], punctured: ['thermal.radiator_b'], tripped: ['power.cb.s4.hull'], brownout: ['thermal.controller_b'], blockedBySupply: ['bnd.hull_door_4'] },
      },
    ],
  };
  O.audit.register('events', { list: () => content.scenario.events, required: ['id', 'kind'] });

  // ============================================================ COMMS PACKAGES
  // Note: the relay forward packages are seeded datasets of 94a-ops-source.js (O.sources); content holds no package data and no packageFor.

  // ============================================================ OBSERVATION TEXTS
  // Note: targets per FLIGHT: calliope_day, calliope_night, aurora, rings, thalia, relay_a, deep_field, solar_corona (+ ring_s4, debris); ctx = {t, instrument, durationS, quality 0..1, pointingDeg, snr, orbitPhaseDeg, inEclipse}.
  const OBS = {
    // Note: modelled targets (85-ops-flight.js target models) have no authored sentence; their record text is generated from typed measurements.
    calliope_day: (c) => ({ title: 'Calliope-3 · day side survey strip', body: P(['Cloud bands at 20–35° N; a storm cell over the western ocean about 900 km across.', 'Sea glint 12° off the subsolar point. Island arc along the equator, no change against archive plates.', c.q > 0.5 ? 'Ocean colour: chlorophyll-like absorption band along the eastern shelf, stronger than the D180 archive plate.' : 'Colour channels saturated by glint; no ocean colour retrieval.', c.foot]) }),
    calliope_night: (c) => ({ title: 'Calliope-3 · night side', body: P(['Lightning flicker in the western storm cell, 3–6 flashes per second.', c.q > 0.5 ? 'Bioluminescent patches along the eastern shelf, pulsing with a period of about 40 min. Pattern matches the D196 lab note (N. Petrova).' : 'Faint diffuse glow along the eastern shelf; period not resolved in this exposure.', c.foot]) }),
    aurora: (c) => ({ title: 'Calliope-3 · auroral oval', body: P(['Auroral oval visible over the south pole, green-dominated.', c.q > 0.5 ? 'Substorm brightening in the midnight sector during the exposure.' : 'Oval structure not resolved.', c.foot]) }),
    rings: (c) => ({ title: 'Calliope-3 ring system', body: P(['Ring plane edge-on within 4°. Two gaps resolved in the outer ring.', 'No new clumps against the D150 archive.', c.foot]) }),
    relay_a: (c) => ({ title: 'Relay A · optical tracking', body: P(['Relay A tracked; solar panels deployed; attitude nominal.', 'Beacon ' + (c.q > 0.4 ? 'steady, 1 Hz.' : 'not resolved.') + ' The forward queue state is not observable optically.', c.foot]) }),
    deep_field: (c) => ({ title: 'Deep field · calibration', body: P(['Field derotator tracking. Photometric calibration within 0.02 mag.', 'No transient detected in the field.', c.foot]) }),
    solar_corona: (c) => ({ title: 'Solar corona · occulted', body: P(['Corona imaged at planet limb occultation.', c.q > 0.5 ? 'One streamer on the east limb; no coronal mass ejection in progress.' : 'Streamer structure below noise.', 'Space-weather forecasts use ENV_MON particle data, not this image.', c.foot]) }),
    ring_s4: (c) => ({ title: 'Lower hull sector 4 · exterior imaging', body: P(['Radiator panel group B: impact craters on panels B2 and B4, frozen vapour plume at the B4 edge.', 'Service conduit cover: two perforations over the slot bay (main and backup control-link slots of loop B).', 'Hull service door 4: closed.', c.foot]) }),
    debris: (c) => ({ title: 'Debris survey · along-track', body: P(['No object above the 10 cm radar threshold within 300 km along track.', 'Sub-centimetre fragments are below the detection limit of this instrument.', c.foot]) }),
  };
  OBS.calliope_3 = OBS.calliope = (c) => (c.dark ? OBS.calliope_night(c) : OBS.calliope_day(c));
  OBS.star_field = OBS.deep_field;
  content.observation = (target, ctx = {}) => {
    const key = String(target || '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const fn = OBS[key];
    const durS = ctx.durationS !== undefined ? ctx.durationS : O.isQty(ctx.duration) ? ctx.duration.v : ctx.duration;
    const dur = Number.isFinite(durS) ? O.fmtNum(durS) + ' s' : '—';
    const q = Number.isFinite(ctx.quality) ? ctx.quality : ctx.quality === 'bad' ? 0.1 : 0.8;
    const pe = Number.isFinite(ctx.pointingDeg) ? O.fmtNum(ctx.pointingDeg) + ' deg' : '—';
    const snr = Number.isFinite(ctx.snr) ? ' · SNR ' + O.fmtNum(ctx.snr) : '';
    const c = { q, dark: !!ctx.inEclipse, phase: ctx.phase || 'waxing gibbous', foot: 'Exposure ' + dur + ' · pointing error ' + pe + snr + ' · instrument ' + (ctx.instrument || 'observatory main') + (Number.isFinite(ctx.t) ? ' · ' + O.clock.fmt(ctx.t) : '') };
    if (!fn) return { title: 'Observation · ' + (target || 'unspecified'), body: 'No catalogued target description. Raw frames stored. ' + c.foot };
    return fn(c);
  };

  // ============================================================ NARRATIVE RECORDS
  const RECORDS = [];
  const rec = (d) => { RECORDS.push(d); return d; };

  // ------------------------------------------------------------ crew roster (30)
  // Note: names match the crew list used by 36-screens.js; children are counted in the 30 aboard.
  const CREW = [
    ['A. Okafor', 'Adaeze Okafor', 'Mission Commander', 1, 'H-01', 'Okafor/Obi'],
    ['M. Lindqvist', 'Maja Lindqvist', 'Flight Director', 2, 'H-02', ''],
    ['R. Tanaka', 'Ren Tanaka', 'Power & Thermal Engineer', 3, 'H-03', ''],
    ['S. Haddad', 'Samir Haddad', 'Medical Officer', 4, 'H-04', 'Haddad/Farouk'],
    ['J. Moreau', 'Julien Moreau', 'Communications Engineer', 5, 'H-05', ''],
    ['L. Castillo', 'Lucía Castillo', 'ECLSS Engineer', 1, 'H-06', ''],
    ['K. Nakamura', 'Kenji Nakamura', 'Robotics Lead', 2, 'H-07', ''],
    ['E. Brandt', 'Elke Brandt', 'Structures & Pressure Engineer', 3, 'H-08', ''],
    ['P. Ionescu', 'Petra Ionescu', 'Astronomer', 4, 'H-09', ''],
    ['D. Mensah', 'Daniel Mensah', 'Biosphere Biologist', 5, 'H-10', ''],
    ['T. Varga', 'Tamás Varga', 'Fabrication Technician', 1, 'H-11', ''],
    ['N. Petrova', 'Nadia Petrova', 'Planetary Oceanographer', 2, 'H-12', ''],
    ['H. Kowalski', 'Hanna Kowalski', 'Navigation & Attitude', 3, 'H-13', ''],
    ['Y. Chen', 'Yun Chen', 'Microbiologist', 4, 'H-14', ''],
    ['F. Ribeiro', 'Filipe Ribeiro', 'Crop Systems', 5, 'H-15', 'Ribeiro/Silva'],
    ['I. Sorensen', 'Ingrid Sørensen', 'Data Systems', 1, 'H-16', 'Sørensen/Eriksen'],
    ['B. Adeyemi', 'Bola Adeyemi', 'Teleoperations', 2, 'H-17', ''],
    ['C. Duval', 'Camille Duval', 'Nurse · EVA Medic', 3, 'H-18', ''],
    ['G. Rossi', 'Giulia Rossi', 'Water Systems', 4, 'H-19', ''],
    ['V. Kaur', 'Vikram Kaur', 'Reactor & Propulsion', 5, 'H-20', ''],
    ['O. Walsh', 'Owen Walsh', 'Logistics & Stores', 1, 'H-21', ''],
    ['Z. Aziz', 'Zainab Aziz', 'Chemist', 2, 'H-22', 'Haddad/Farouk'],
    ['U. Kimura', 'Ume Kimura', 'Teacher · Counsellor', 3, 'H-23', ''],
    ['W. Hale', 'William Hale', 'Docking & Hull Access', 4, 'H-24', ''],
    ['Q. Laurent', 'Quentin Laurent', 'Geophysicist', 5, 'H-25', 'Ribeiro/Silva'],
    ['X. Novak', 'Xenia Novak', 'Electronics Technician', 1, 'H-26', 'Sørensen/Eriksen'],
    ['A. Silva', 'Ana Silva', 'child, age 11', 0, 'F-02', 'Ribeiro/Silva'],
    ['M. Farouk', 'Mira Farouk', 'child, age 8', 0, 'F-01', 'Haddad/Farouk'],
    ['R. Eriksen', 'Rune Eriksen', 'child, age 14', 0, 'F-03', 'Sørensen/Eriksen'],
    ['S. Obi', 'Sola Obi', 'child, age 6', 0, 'H-01', 'Okafor/Obi'],
  ];
  content.CREW = CREW.map(([short, name, role, section, cabin, family], i) => ({ short, name, role, section, cabin, family, badge: 'DB-' + String(101 + i) }));
  const ALL_STORES = (t) => [{ store: 'store.datahall_a', t }, { store: 'store.ops_servers', t }, { store: 'store.havend', t }, { store: 'store.haven_a', t }];
  const REPL = (t) => [{ store: 'store.datahall_a', t }, { store: 'store.havend', t }];
  const OPSR = (t) => [{ store: 'store.ops_servers', t }, { store: 'store.havend', t }];
  const ONE = (store, t) => [{ store, t }];
  const pad = (x, n) => String(x).padEnd(n);
  rec({
    id: 'records.crew.roster', type: 'ROSTER', title: 'Crew roster · Endurance', category: 'roster',
    location: 'Home Core · Haven A', readAt: ['info.haven', 'info.medical', 'term.ops.main', 'term.ops.alt'],
    provenance: { source: 'ship personnel register', t: at(201, 9, 0), note: 'Last edit D201 (cabin change, U. Kimura). Register does not record presence.' },
    copies: ALL_STORES(at(201, 9, 0)),
    data: { crew: content.CREW, text: ['CREW ROSTER · 30 ABOARD AT LAST REGISTER EDIT (D201)', '', pad('NAME', 18) + pad('ROLE', 32) + pad('WATCH', 7) + pad('CABIN', 7) + 'FAMILY', ...content.CREW.map((c) => pad(c.name, 18) + pad(c.role, 32) + pad(c.section ? 'S' + c.section : '—', 7) + pad(c.cabin, 7) + (c.family || '')), '', 'Register fields: name, role, watch section, cabin, household. Presence is not a register field.'].join('\n') },
  });

  // ------------------------------------------------------------ schedules (still running, still naming absent crew)
  const sectionNames = (k) => content.CREW.filter((c) => c.section === k).map((c) => c.short).join(', ');
  rec({
    id: 'records.schedule.ops_watch', type: 'SCHEDULE', title: 'Operations watch schedule · rotation R-7', category: 'schedule',
    location: 'Operations Centre · OPERATIONS', readAt: ['term.ops.main', 'term.ops.alt', 'info.haven'],
    provenance: { source: 'ctl.ops watch planner', t: at(200, 12, 0), note: 'Rotation R-7 generated D200; repeats every 5 days until replaced.' },
    copies: OPSR(at(200, 12, 0)),
    data: { rotation: [1, 2, 3, 4, 5].map((k) => ({ section: k, members: sectionNames(k) })), text: ['WATCH ROTATION R-7 · three watches per ship day · two on console, others on call', '', 'WATCH  06:00–14:00  14:00–22:00  22:00–06:00', 'day 1  S1           S2           S3', 'day 2  S4           S5           S1', 'day 3  S2           S3           S4', 'day 4  S5           S1           S2', 'day 5  S3           S4           S5', '', ...[1, 2, 3, 4, 5].map((k) => 'S' + k + '  ' + sectionNames(k)), '', 'Rotation day 1 = D200. The planner continues the rotation until a new one is issued.', 'Handover acknowledgements since D210 06:00: none.'].join('\n') },
  });
  rec({
    id: 'records.schedule.briefing_room', type: 'SCHEDULE', title: 'BRIEFING room bookings', category: 'schedule',
    location: 'Operations Centre · BRIEFING', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'Ops Centre room booking panel', t: at(209, 20, 14), note: 'Booking panel log.' },
    copies: ONE('store.ops_servers', at(209, 20, 14)),
    data: { text: ['BRIEFING · BOOKINGS', '', 'D207 09:00–10:00  weekly ops review          M. Lindqvist', 'D208 15:00–16:30  R-0931 plate review        P. Ionescu', 'D209 11:00–11:30  port B log review         W. Hale', 'D209 21:00–23:00  ALL HANDS                 A. Okafor   booked D209 20:14', 'D210 09:00–10:00  weekly ops review          M. Lindqvist   (recurring)', 'D217 09:00–10:00  weekly ops review          M. Lindqvist   (recurring)'].join('\n') },
  });
  rec({
    id: 'records.schedule.medical_checks', type: 'SCHEDULE', title: '28-day medical check calendar', category: 'schedule',
    location: 'Home Core · Medical Centre', readAt: ['info.medical'],
    provenance: { source: 'clinic scheduler', t: at(199, 8, 30), note: 'Hearing screening added D199.' },
    copies: ONE('store.medical', at(199, 8, 30)),
    data: { text: ['28-DAY CHECKS · DUE LIST (scheduler view)', '', 'Checks are due 28 days after the last recorded examination.', 'Due dates on or before today are shown as OVERDUE by the scheduler.', '', 'D214  R. Tanaka · C. Duval · Q. Laurent', 'D215  A. Okafor · S. Obi (paediatric)', 'D216  N. Petrova · H. Kowalski', 'D218  M. Lindqvist · G. Rossi · A. Silva (paediatric)', 'D220  J. Moreau · Y. Chen · U. Kimura', 'D222  remaining crew per record', '', 'Added D199: hearing screening (audiogram, 125–8000 Hz) at every check.'].join('\n') },
  });
  rec({
    id: 'records.schedule.learning_room', type: 'SCHEDULE', title: 'Learning room timetable', category: 'schedule',
    location: 'Home Core · learning room', readAt: ['info.haven'],
    provenance: { source: 'learning room panel', t: at(198, 17, 0), note: 'Posted by U. Kimura.' },
    copies: ONE('store.haven_a', at(198, 17, 0)),
    data: { text: ['LEARNING ROOM · WEEK PLAN (repeats)', '', '08:30  maths               Ana, Rune         U. Kimura', '08:30  reading             Mira, Sola        C. Duval', '10:00  garden science      all               D. Mensah (Wednesdays in the garden)', '11:00  orbital mechanics   Rune              H. Kowalski', '13:30  art · music         all               U. Kimura', '15:00  free study / library', '', 'Friday: Rune presents his Thalia project at the observatory.'].join('\n') },
  });
  rec({
    id: 'records.schedule.galley', type: 'SCHEDULE', title: 'Galley rota and meal times', category: 'schedule',
    location: 'Crew Commons · GALLEY', readAt: ['info.haven'],
    provenance: { source: 'galley panel', t: at(205, 7, 0), note: 'Rota week 30.' },
    copies: ONE('store.haven_a', at(205, 7, 0)),
    data: { text: ['GALLEY · MEALS 07:00 · 12:30 · 19:00', '', 'Rota week 30: T. Varga, O. Walsh (breakfast) · G. Rossi, F. Ribeiro (lunch) · Z. Aziz, U. Kimura (dinner)', 'Cold room draw since D210: none. Harvest intake continues (crop calendar).'].join('\n') },
  });

  // ------------------------------------------------------------ logs
  rec({
    id: 'records.log.ops_watch', type: 'LOG', title: 'Operations watch log (last entries)', category: 'log',
    location: 'Operations Centre · OPERATIONS', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'Ops main console watch log', t: at(210, 2, 10), note: 'No entries after D210 02:10.' },
    copies: OPSR(at(210, 2, 10)),
    data: { text: [
      'D209 06:02  handover, relief on time. Nothing outstanding.                L. Castillo',
      'D209 11:40  port B log review held. Sequencer self-test passes; cause of the D206 cycle not found.   W. Hale',
      'D209 14:00  handover. Relay A pass 15:20 planned, receiver B.             H. Kowalski',
      'D209 15:38  relay A pass complete, 3 blocks 7F received, passed to J. Moreau.   H. Kowalski',
      'D209 20:14  all-hands booked 21:00 by commander. Console to stay manned.   M. Lindqvist',
      'D209 22:00  handover S2 → S3. Commander asked the watch to join the briefing by link.   M. Lindqvist',
      'D209 23:52  all crew checked in at Haven A board. Reason given: precaution. No radiation event on ENV_MON.   E. Brandt',
      'D210 01:30  all stations nominal. Relay A pass 03:20 forecast.            E. Brandt',
      'D210 02:10  watch remains at Haven A per commander. Ops console on remote from Haven A. Relief 06:00: S4.   E. Brandt',
    ].join('\n') },
  });
  rec({
    id: 'records.log.haven_a_checkin', type: 'LOG', title: 'Haven A check-in board', category: 'log',
    location: 'Home Core · Haven A (shelter commons)', readAt: ['info.haven'],
    provenance: { source: 'Haven A check-in board', t: at(209, 23, 50), note: 'Board state as last written.' },
    copies: ONE('store.haven_a', at(209, 23, 50)),
    data: { text: ['HAVEN A · CHECK-IN', '', 'D209 23:41  30 / 30 checked in', ...content.CREW.map((c) => '  ' + pad(c.short, 14) + 'IN   D209 ' + ['23:04', '23:07', '23:12', '23:15', '23:18', '23:21', '23:24', '23:28', '23:31', '23:33', '23:36', '23:38', '23:41'][content.CREW.indexOf(c) % 13]), '', 'Check-out entries: none.', 'Dosimeter chargers: 26 badges docked D210 02:58, removed D210 03:00.'].join('\n') },
  });
  rec({
    id: 'records.log.docking_ports', type: 'LOG', title: 'Docking port log (spindle)', category: 'log',
    location: 'Hull Access', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'docking.sequencer', t: at(210, 3, 6), note: 'Sequencer event log.' },
    copies: OPSR(at(210, 3, 6)),
    data: { text: [
      'D198 14:10  port A  cycle  requested term.docking.prog   W. Hale   shuttle systems check',
      'D206 02:40  port B  inner hatch open   requesting console: none recorded',
      'D206 02:44  port B  inner hatch closed',
      'D207 10:00  rule: port cycles need two signatures (W. Hale, A. Okafor)',
      'D210 03:02  port B  cycle requested   ctl.docking (local)   signatures: 2 (codes not in personnel register)',
      'D210 03:05  port B  inner hatch open',
      'D210 03:05  port B  outer hatch  —  no record',
      'D210 03:31  port B  inner hatch closed (auto, timeout)',
      '',
      'Shuttle at port A: docked, powered down, last flight D131.',
    ].join('\n') },
  });
  rec({
    id: 'records.log.comms_rx', type: 'LOG', title: 'Comms reception log · relay A forward', category: 'comms',
    location: 'Operations Centre · COMMS', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'ctl.comms reception log', t: at(210, 3, 8), note: 'Marked restricted by J. Moreau D208; not replicated.' },
    copies: ONE('store.ops_servers', at(210, 3, 8)),
    data: { text: [
      'D177 09:12  receiver A front-end fault; relay A forward moved to receiver B',
      'D201 04:30  relay A pass · 1 block from endpoint 7F (not in registry) · 2.1 MB · archived records.incoming',
      'D205 16:02  relay A pass · 2 blocks 7F · 18.4 MB',
      'D208 11:47  relay A pass · 4 blocks 7F · 96.0 MB',
      'D208 13:20  blocks 7F-0101…0107 moved to store.labs (J. Moreau) and deleted from records.incoming',
      'D209 15:38  relay A pass · 3 blocks 7F · 61.3 MB · passed to J. Moreau, not archived',
      'D210 03:08  receiver B commanded to standby from the Ops main console (remote session, Haven A)',
      'D210 03:20  relay A pass · no reception (receiver standby)',
    ].join('\n') },
  });
  // Note: G-2 deployment record; ordinary replication from the Ops servers (RECORDS §2), written long before the restricted period.
  rec({
    id: 'records.log.buoy_g2_deploy', type: 'LOG', title: 'Deployment record · buoy gateway G-2 (entry probe EP-4)', category: 'comms',
    location: 'Operations Centre · COMMS', readAt: ['term.ops.main', 'term.ops.alt', 'info.labs'],
    provenance: { source: 'ctl.comms endpoint registry (commissioning entry)', t: at(150, 6, 30), note: 'Written at commissioning; replicated to data hall A and Haven D.' },
    copies: [{ store: 'store.ops_servers', t: at(150, 6, 30) }, { store: 'store.datahall_a', t: at(150, 6, 35) }, { store: 'store.havend', t: at(150, 6, 45) }],
    data: { text: [
      'DEPLOYMENT RECORD · MOORED BUOY GATEWAY G-2 · ENTRY PROBE EP-4',
      '',
      'D149 20:10  EP-4 (entry probe kit, aeroshell 4 of 6) closed out: buoy gateway G-2, 90 m mooring, acoustic modem   J. Moreau, W. Hale',
      'D149 22:30  EP-4 released from the hangar probe rail · deorbit burn nominal   W. Hale',
      'D150 00:41  entry interface (predicted) · buoy autonomous from here',
      'D150 06:10  first relay A pass over G-2 · buoy log: splashdown 01:09, anchor set 01:36, float collar up, mast raised   B. Adeyemi',
      'D150 06:10  site: eastern continental shelf, 15.0° N, water depth 64 m · watch circle 20 m · position fixed',
      'D150 06:12  link check: G-2 radio closes to relay A (6 dB margin at the 15° mask) · direct to Endurance: no signal, as designed   J. Moreau',
      'D150 06:20  acoustic modem on by command · shelf channel open · floats F-1…F-9 (EP-3, D146) forwarding stored profiles   N. Petrova',
      'D150 06:30  G-2 entered in the ship registry as endpoint 1A, floats as 21–29 · gateway commissioned   J. Moreau, M. Lindqvist',
    ].join('\n') },
  });
  rec({
    id: 'records.log.maintenance', type: 'LOG', title: 'Maintenance work orders (extract)', category: 'log',
    location: 'Fabrication Hall', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'maintenance planner', t: at(206, 16, 0), note: '' },
    copies: REPL(at(206, 16, 0)),
    data: { text: [
      'DW-0317  D137       design waiver DW-0317-04: loop B main + backup control links co-routed (single hull pass RP-4) · separation deferred to refit   R. Tanaka, M. Lindqvist',
      'WO-3317  D138–D141  radiator group B retrofit, sector 4 · controller B relocated to rack T-2 · links comms.service_connection_b / _b2 via exterior conduit   R. Tanaka, T. Varga',
      'WO-3342  D177       receiver A front-end fault · spare front-end ordered from fab queue (not started)',
      'WO-3350  D188       CL-2 link module bench-tested and stocked in locker B for comms.service_connection_b   T. Varga',
      'WO-3361  D199       acoustic survey home core / Haven A for reported low tone · no machinery source found   E. Brandt',
      'WO-3366  D206       port B sequencer self-test · pass   W. Hale',
    ].join('\n') },
  });
  // Note: in-world evidence of the common-mode risk: the dated waiver that let both loop B links share one conduit.
  rec({
    id: 'records.design.dw_0317_04', type: 'DESIGN_WAIVER', title: 'Design waiver DW-0317-04 · loop B control link separation', category: 'design',
    location: 'Machine Hall 1 · engineering office', readAt: ['term.ops.main', 'term.ops.alt', 'doc.thermal'],
    provenance: { source: 'engineering change register (WO-3317 package)', t: at(137, 15, 40), note: 'Approved before the D138 retrofit start; not revisited since.' },
    copies: REPL(at(137, 15, 40)),
    data: { text: [
      'DESIGN WAIVER DW-0317-04 · D137 15:40',
      'SUBJECT   thermal.controller_b control links after relocation to rack T-2 (WO-3317)',
      'RULE      control links of a field controller shall take separate routes (ENG-STD-12 4.3)',
      'DEVIATION main link comms.service_connection_b and backup link comms.service_connection_b2',
      '          share the sector 4 exterior service conduit, slots 1 m apart',
      'REASON    the radiator-root penetration RP-4 is the only hull pass for loop B control cabling;',
      '          a second penetration needs a hull cut that the retrofit window does not allow',
      'RISK      an impact or fire in the conduit slot bay can disable both links at once;',
      '          the controller keeps regulating on its held configuration, supervision is lost',
      '          until a link is replaced by robot (spares: locker B, locker C)',
      'EXPIRY    next refit (second penetration, separate backup route)',
      'APPROVED  R. Tanaka (thermal) · M. Lindqvist (flight director)',
    ].join('\n') },
  });
  rec({
    id: 'records.log.eclss_daily', type: 'LOG', title: 'ECLSS daily check log', category: 'log',
    location: 'ECLSS-A · Air Revitalization', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'ctl.lifesupport eclss_daily_check', t: at(213, 6, 30), note: 'Automated check runs daily; sign-off field is manual.' },
    copies: REPL(at(213, 6, 30)),
    data: { text: ['D208 06:30  O2 24.1 %  CO2 0.31 kPa  RH 43 %  pass   signed L. Castillo', 'D209 06:30  O2 24.0 %  CO2 0.30 kPa  RH 42 %  pass   signed L. Castillo', 'D210 06:30  O2 24.1 %  CO2 0.27 kPa  RH 41 %  pass   sign-off pending (duty: L. Castillo)', 'D211 06:30  O2 24.2 %  CO2 0.24 kPa  RH 41 %  pass   sign-off pending (duty: L. Castillo)', 'D212 06:30  O2 24.2 %  CO2 0.21 kPa  RH 40 %  pass   sign-off pending (duty: L. Castillo)', 'D213 06:30  O2 24.3 %  CO2 0.20 kPa  RH 40 %  pass   sign-off pending (duty: L. Castillo)', '', 'Note (automated): CO2 trend below crew-occupied baseline since D210.'].join('\n') },
  });
  rec({
    id: 'records.log.stores_audit', type: 'LOG', title: 'Spares vault audit D172', category: 'log',
    location: 'Spares Vault · Deck −2', readAt: ['term.stores', 'term.stores.vault'],
    provenance: { source: 'stores audit (O. Walsh)', t: at(172, 15, 0), note: 'Manual count.' },
    copies: REPL(at(172, 15, 0)),
    data: { text: ['AUDIT D172 · lockers A–D, Spares Vault', 'locker A  link_03 CL-2 present (recorded pass D90)', 'locker C  link_09 CL-2 present (recorded pass D97)', 'locker D  link_11 CL-2 present (recorded pass D102; reseated connector)', 'locker B  slot reserved for the WO-3350 module', 'coolant cartridges in stock (see item records)', 'Discrepancies: none.'].join('\n') },
  });

  // ------------------------------------------------------------ messages
  rec({
    id: 'records.msg.okafor_all_hands', type: 'MESSAGE', title: 'Message · A. Okafor to all hands, D209 20:12', category: 'message',
    location: 'Operations Centre', readAt: ['term.ops.main', 'term.ops.alt', 'info.haven'],
    provenance: { source: 'ship messaging', t: at(209, 20, 12), note: 'Header retained; body sent with retention "none".' },
    copies: OPSR(at(209, 20, 12)),
    data: { text: ['FROM     A. OKAFOR', 'TO       ALL HANDS · copy Haven D', 'SUBJECT  Tonight, briefing room. Bring the children.', 'SENT     D209 20:12', '', 'BODY     not retained (sender set retention: none)'].join('\n') },
  });
  rec({
    id: 'records.msg.moreau_ionescu', type: 'MESSAGE', title: 'Message · J. Moreau to P. Ionescu, D208 13:25', category: 'message',
    location: 'Science Wing · SCIENCE OFFICES', readAt: ['info.labs'],
    provenance: { source: 'ship messaging', t: at(208, 13, 25), note: 'Marked restricted by sender.' },
    copies: ONE('store.labs', at(208, 13, 25)),
    data: { text: ['FROM     J. MOREAU', 'TO       P. IONESCU', 'SUBJECT  7F blocks', '', 'Petra — moved all 7F blocks to the lab store and cleared them from incoming. They are in our own archive frame format, rev 6, same as your plate sets. Your request number is in the index header of one of them. I have not sent anything with that number over the relay. Can we look together before the review? Not on the Ops servers please.', '— J.'].join('\n') },
  });
  rec({
    id: 'records.msg.kimura_parents', type: 'MESSAGE', title: 'Message · U. Kimura to parents, D207 16:40', category: 'message',
    location: 'Home Core · learning room', readAt: ['info.haven'],
    provenance: { source: 'ship messaging', t: at(207, 16, 40), note: '' },
    copies: ONE('store.haven_a', at(207, 16, 40)),
    data: { text: ['FROM     U. KIMURA', 'TO       Okafor/Obi, Haddad/Farouk, Ribeiro/Silva, Sørensen/Eriksen', 'SUBJECT  sleep', '', 'Mira and Sola both told me today they were woken by "the humming" again, at the same time as last week. Ana says she hears nothing. Rune has started timing it and says it comes every forty minutes. I have asked Samir to include the children in the hearing screening. Please keep a note if yours wake.'].join('\n') },
  });
  rec({
    id: 'records.msg.brandt_haddad', type: 'MESSAGE', title: 'Message · E. Brandt to S. Haddad, D199 18:05', category: 'message',
    location: 'Home Core · Medical Centre', readAt: ['info.medical'],
    provenance: { source: 'ship messaging', t: at(199, 18, 5), note: '' },
    copies: ONE('store.medical', at(199, 18, 5)),
    data: { text: ['FROM     E. BRANDT', 'TO       S. HADDAD', 'SUBJECT  acoustic survey WO-3361', '', 'Accelerometers on the core bulkheads and in Haven A for two nights. Nothing below 200 Hz above the usual pump and spin lines at the times people logged. If there is a tone it is not in the structure. Microphones in two cabins also flat. Sorry.'].join('\n') },
  });
  rec({
    id: 'records.msg.rune_project', type: 'MESSAGE', title: 'Note · R. Eriksen, Thalia project draft', category: 'message',
    location: 'Home Core · learning room', readAt: ['info.haven'],
    provenance: { source: 'learning room tablet', t: at(208, 21, 30), note: 'Draft, not submitted.' },
    copies: ONE('store.haven_a', at(208, 21, 30)),
    data: { text: ['MY THALIA PROJECT (draft)', '', 'Thalia goes round Calliope-3 in 1 day 23 hours. Petra let me look at plate TL-119. There is a dot on the edge that is not a star because it moves with Thalia. Petra says it is probably a reflection in the telescope. I counted the hum at night: 01:20, 02:00, 02:40, 03:20. That is every 40 minutes. Mira hears it too. Mum does not.', '', 'TODO: ask Nadia if the glowing sea is also 40 minutes.'].join('\n') },
  });

  // ------------------------------------------------------------ medical (historical, never refreshed)
  const MED = [
    ['A. Okafor', 187, 'BP 124/80 · HR 62 · dose 30 d 6.1 mSv · audiogram normal'],
    ['M. Lindqvist', 190, 'BP 118/74 · HR 58 · dose 30 d 5.8 mSv · audiogram normal'],
    ['R. Tanaka', 186, 'BP 131/84 · HR 70 · dose 30 d 7.9 mSv (EVA D140) · —'],
    ['S. Haddad', 201, 'BP 120/78 · HR 64 · dose 30 d 4.2 mSv · audiogram normal'],
    ['J. Moreau', 192, 'BP 116/72 · HR 66 · dose 30 d 5.0 mSv · audiogram: notch at 125 Hz, both ears (D203)'],
    ['N. Petrova', 188, 'BP 112/70 · HR 60 · dose 30 d 5.3 mSv · sleep log: wakes 01:20, 02:00'],
    ['Y. Chen', 192, 'BP 119/77 · HR 68 · dose 30 d 4.9 mSv · quarantine exit exam Q1 D204: normal'],
    ['U. Kimura', 192, 'BP 122/79 · HR 71 · dose 30 d 3.1 mSv · audiogram normal'],
    ['P. Ionescu', 196, 'BP 117/75 · HR 76 · dose 30 d 5.6 mSv · sleep log: reports not sleeping; declined hypnotic'],
    ['M. Farouk', 204, 'paediatric · height 128 cm · audiogram: notch at 125 Hz, both ears'],
    ['S. Obi', 187, 'paediatric · height 116 cm · audiogram (D205): notch at 125 Hz, both ears'],
    ['A. Silva', 190, 'paediatric · height 146 cm · audiogram (D205): normal'],
    ['R. Eriksen', 196, 'paediatric · height 165 cm · audiogram (D206): normal'],
  ];
  rec({
    id: 'records.medical.checks', type: 'MED_REC', title: 'Medical records · last recorded examinations', category: 'medical',
    location: 'Home Core · Medical Centre', readAt: ['info.medical'],
    provenance: { source: 'clinic record system', t: at(208, 17, 0), note: 'Values are as recorded at each examination; no examination has been recorded since D208. Marked restricted D205 (S. Haddad).' },
    copies: ONE('store.medical', at(208, 17, 0)),
    data: { text: ['LAST RECORDED EXAMINATION PER PERSON (extract)', 'Each line: name · date of examination · recorded values. Values are historical.', '', ...MED.map(([n, d, v]) => pad(n, 14) + 'D' + d + '  ' + v), '', 'Other crew: last examinations D186–D208, no findings recorded.', 'Audiogram summary (clinic, S. Haddad, D208): 125 Hz notch in 9 of 24 screened, including 2 of 4 children. Not consistent with noise exposure. Referred to nobody (no audiologist aboard).'].join('\n') },
  });
  rec({
    id: 'records.medical.haddad_notes', type: 'MED_REC', title: 'Clinical notes · S. Haddad, D199–D209', category: 'medical',
    location: 'Home Core · Medical Centre', readAt: ['info.medical'],
    provenance: { source: 'clinic notes (S. Haddad)', t: at(209, 19, 40), note: 'Marked restricted by S. Haddad D202; not replicated.' },
    copies: ONE('store.medical', at(209, 19, 40)),
    data: { text: [
      'D199  Six reports of a low tone at night, home core. Added hearing screening.',
      'D202  Clinic board: 31 logged times. Times cluster at 40-min intervals from 00:40. Asked E. Brandt for structure data (none found).',
      'D205  Audiograms: repeatable notch at 125 Hz in people who report the tone. No notch in those who do not. The notch is a threshold elevation, as if the ear were already listening to something there.',
      'D207  Y. Chen asked whether SR-44 handling could explain it. Containment records say no exposure. I agree.',
      'D208  Nadia\'s shelf glow and Rune\'s count share the 40-minute interval. Petra\'s dot does not pulse. I do not know what that means and I will not write down a guess.',
      'D209  Adaeze has asked me to come to the briefing with the audiogram summary. Printed two copies.',
    ].join('\n') },
  });

  // ------------------------------------------------------------ lab notebooks
  rec({
    id: 'records.lab.chen_sr44', type: 'LAB_NB', title: 'Lab notebook · Y. Chen · sample SR-44', category: 'lab',
    location: 'Containment Suite · Deck −2', readAt: ['info.labs'],
    provenance: { source: 'containment lab notebook (Y. Chen)', t: at(208, 18, 20), note: 'Marked restricted by Y. Chen D203.' },
    copies: ONE('store.labs', at(208, 18, 20)),
    data: { text: [
      'D196  SR-44 received from ocean probe OP-3 ascent capsule, eastern shelf, 40 m depth. Glovebox G2.',
      'D197  Filtrate: cells, 2–4 µm, membrane-bound, no nucleic acid signal with our kits.',
      'D200  Culture in shelf-water medium under constant dark. Luminescence pulses, period 40 min ± 1.',
      'D203  Entered Q1 after a glove breach alarm on G2 (glove intact on inspection).',
      'D204  Released from Q1 early, exit exam normal. Sign-off by S. Haddad only (second signature missing).',
      'D206  Culture period unchanged in constant conditions. Removed from medium into saline: pulses continue for 11 h.',
      'D208  Period now 40 min 00 s ± 4 s across all flasks. Flasks were started days apart. They are in phase.',
    ].join('\n') },
  });
  rec({
    id: 'records.lab.petrova_shelf', type: 'LAB_NB', title: 'Lab notebook · N. Petrova · eastern shelf', category: 'lab',
    location: 'Science Wing · SCIENCE OFFICES', readAt: ['info.labs'],
    provenance: { source: 'planetary science notebook (N. Petrova)', t: at(207, 10, 0), note: '' },
    copies: [{ store: 'store.labs', t: at(207, 10, 0) }, { store: 'store.datahall_a', t: at(206, 3, 0) }],
    data: { text: [
      'D180  Archive plate: shelf glow patchy, no period detected.',
      'D196  Night pass: glow along the eastern shelf pulses. Period about 40 min. Float F-7 confirms light at 40 m depth.',
      'D201  Period tightening. Float F-7 acoustic channel shows a line at 125 Hz during pulses.',
      'D206  Float F-7 stopped reporting at 02:40. Last packet normal.',
      'D207  Teleop (B. Adeyemi) cannot reach F-7 or OP-3. Relay path fine.',
    ].join('\n') },
  });
  rec({
    id: 'records.lab.aziz_blank', type: 'LAB_NB', title: 'Lab notebook · Z. Aziz · SR-44 chemistry', category: 'lab',
    location: 'Science Wing · MICROSCOPY', readAt: ['info.labs'],
    provenance: { source: 'chemistry notebook (Z. Aziz)', t: at(205, 14, 0), note: '' },
    copies: [{ store: 'store.labs', t: at(205, 14, 0) }, { store: 'store.datahall_a', t: at(206, 3, 0) }],
    data: { text: ['D198  SR-44 filtrate: salinity 3.4 %, dissolved silica high, trace iron.', 'D202  Luminescence spectrum peak 486 nm, narrow. No luciferin match in our library.', 'D205  Nothing further until Yun has more material.'].join('\n') },
  });

  // ------------------------------------------------------------ observatory
  rec({
    id: 'records.observatory.ionescu_log', type: 'OBS_LOG', title: 'Observing log · P. Ionescu · R-0931', category: 'observatory',
    location: 'LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / IONESCU LOG', readAt: ['info.labs'],
    provenance: { source: 'observatory log (P. Ionescu)', t: at(209, 16, 10), note: 'Plates and log marked restricted by P. Ionescu D205 (NOTICE-SCI-11); not replicated.' },
    copies: ONE('store.observatory', at(209, 16, 10)),
    data: { text: [
      'CONSULT AT: LABS · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / INFO LABS',
      'SOURCE: LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / IONESCU LOG',
      'COPY HELD: Observatory plate and log store · no replicated copy',
      '',
      'D203  R-0931 opened: Thalia south limb, every opportunity, 40 s, same filter.',
      'D204  TL-118. Point source 1.8 px above the terminator. Checked derotator ghost positions: not a ghost.',
      'D205  TL-119. Same position relative to the limb. Thalia is half an orbit further on; the dot moved with it.',
      'D205  Took all other programmes off the scope.',
      'D208  Plate review with J. Moreau. The 7F index header quotes my request number R-0931 and lists TL-118, TL-119 and a TL-120 I had not taken.',
      'D209  TL-120 taken 16:02. Same position. Frame matches the listing in the 7F header to the pixel, except the header came first.',
    ].join('\n') },
  });

  // ------------------------------------------------------------ paper and local records (unique, in place)
  rec({
    id: 'records.paper.watch_rest_clipboard', type: 'NOTICE', title: 'Clipboard · WATCH REST', category: 'notice', medium: 'paper',
    location: 'Operations Centre · WATCH REST', readAt: [],
    provenance: { source: 'handwritten, unsigned', t: at(209, 22, 30), note: 'Paper; exists only here.' },
    copies: [],
    data: { text: ['(handwriting)', '', 'Briefing ended 22:20.', 'A. says: nobody is to go alone.', 'Children with us.', 'Haven A by midnight.', 'Leave the lights on.'].join('\n') },
  });
  rec({
    id: 'records.paper.learning_room_drawing', type: 'NOTICE', title: 'Drawing · learning room wall', category: 'notice', medium: 'paper',
    location: 'Home Core · learning room', readAt: [],
    provenance: { source: 'crayon on paper, signed "Sola"', t: at(207, 14, 0), note: 'Paper.' },
    copies: [],
    data: { text: ['A ring with a round garden in the middle. A small moon with a yellow dot on its edge.', 'Wavy lines drawn from the dot to the ring.', 'Written underneath: "the moon is singing"'].join('\n') },
  });
  rec({
    id: 'records.paper.clinic_board', type: 'NOTICE', title: 'Clinic board · tone log', category: 'medical', medium: 'paper',
    location: 'Home Core · Medical Centre', readAt: [],
    provenance: { source: 'whiteboard, several hands', t: at(209, 8, 0), note: 'Whiteboard; exists only here.' },
    copies: [],
    data: { text: ['LOW TONE · write time + where', '', '00:40 cabin H-05   01:20 H-12   01:20 F-01   02:00 H-12   02:00 H-09', '02:40 H-05   03:20 F-01   00:40 Haven A   01:20 H-23 (no, not me — UK)', '… (31 entries D199–D202, then wiped and restarted)', '02:40 H-01   02:40 H-09   03:20 H-12', '', 'Bottom corner, different pen: "same every night — ask Petra about Thalia"'].join('\n') },
  });
  rec({
    id: 'records.paper.telescope_hall_note', type: 'NOTICE', title: 'Note taped to the derotator console', category: 'observatory', medium: 'paper',
    location: 'Observatory · TELESCOPE HALL', readAt: [],
    provenance: { source: 'handwritten, P. Ionescu', t: at(209, 16, 20), note: 'Paper.' },
    copies: [],
    data: { text: ['DO NOT CLEAR THE QUEUE', 'R-0931 stays until I say.', 'If I am not here: keep taking plates. Compare with the 7F header. Write down which comes first.', '— P.'].join('\n') },
  });

  // ------------------------------------------------------------ posted notices (records at information terminals)
  const notice = (id, title, loc, readAt, store, t, source, text) => rec({ id, type: 'NOTICE', title, category: 'notice', location: loc, readAt, provenance: { source, t }, copies: store ? ONE(store, t) : [], data: { text } });
  notice('records.notice.haven_drill', 'Notice · shelter drill (Haven A)', 'Home Core · Haven A (shelter commons)', ['info.haven'], 'store.haven_a', at(194, 9, 0), 'Haven A notice panel',
    'SHELTER DRILL · first Monday of each month, 10:00\nOn the amber beacon: go to the nearest shelter or Haven A. Check in on the board. Dosimeters on the chargers.\nFamilies: children check in with a parent.\nNext drill: D221 10:00.');
  notice('records.notice.medical_hearing', 'Notice · hearing screening', 'Home Core · Medical Centre', ['info.medical'], 'store.medical', at(199, 9, 0), 'clinic notice panel',
    'Hearing screening is part of every 28-day check until further notice.\nIf you hear the low tone at night, write the time and your cabin on the clinic board.\n— S. Haddad');
  notice('records.notice.labs_sr44', 'Notice · SR-44 handling', 'Science Wing · SCIENCE OFFICES', ['info.labs'], 'store.labs', at(201, 11, 0), 'Science Wing notice panel',
    'SR-44 material stays in containment glovebox G2. No subsamples leave the suite.\nQuarantine Q1 is reserved for G2 alarms.\n— Y. Chen, S. Haddad');
  notice('records.notice.ops_console', 'Notice · Ops console manned at all times', 'Operations Centre · OPERATIONS', ['term.ops.main', 'term.ops.alt'], 'store.ops_servers', at(188, 6, 0), 'Ops notice panel',
    'The Ops main console is manned at all times. Remote operation from Haven A or Alt Ops is for shelter events only.\n— M. Lindqvist');
  notice('records.notice.garden_hens', 'Notice · hen coop', 'Garden · terrace coop', ['info.haven'], 'store.haven_a', at(190, 8, 0), 'garden notice panel',
    'Coop door opens 06:30 and closes 20:30 automatically. Eggs to the galley basket. Children: gently.');

  // ------------------------------------------------------------ further evidence and station records
  rec({
    id: 'records.log.alt_ops', type: 'LOG', title: 'Alternate Operations log · Haven D', category: 'log',
    location: 'Haven D · Alt Ops', readAt: ['term.ops.alt'],
    provenance: { source: 'Alt Ops console log', t: at(210, 3, 1), note: 'Local log; not replicated.' },
    copies: ONE('store.havend', at(210, 3, 1)),
    data: { text: ['D209 20:13  copy of all-hands message received.', 'D209 23:10  Alt Ops unmanned per commander; console left on monitoring.', 'D210 03:01  local session opened. User field empty. Command: none. Session closed D210 03:01.'].join('\n') },
  });
  rec({
    id: 'records.log.containment_doors', type: 'LOG', title: 'Containment Suite door log', category: 'log',
    location: 'Containment Suite · Deck −2', readAt: ['info.labs'],
    provenance: { source: 'containment access controller', t: at(208, 18, 30), note: 'Access controller log; restricted D203.' },
    copies: ONE('store.labs', at(208, 18, 30)),
    data: { text: ['D203 14:22  G2 glove breach alarm · Y. Chen to Q1', 'D204 09:10  Q1 released · signatures 1 of 2 (S. Haddad)', 'D206 02:40  pressure-step door PS-2 cycled · no badge', 'D208 18:30  Y. Chen out · G2 sealed'].join('\n') },
  });
  rec({
    id: 'records.log.suit_shop', type: 'LOG', title: 'Suit shop inventory', category: 'log',
    location: 'Fabrication Hall · suit shop', readAt: ['term.stores', 'term.stores.vault'],
    provenance: { source: 'suit shop inventory panel', t: at(212, 0, 0), note: 'Automatic daily count.' },
    copies: REPL(at(212, 0, 0)),
    data: { text: ['EVA SUITS · daily count', 'spindle EVA base suitports   6 / 6 docked', 'suit shop racks               4 / 4 (2 in maintenance)', 'last suit use: D140 (WO-3317 inspection, R. Tanaka)'].join('\n') },
  });
  rec({
    id: 'records.log.teleop_f7', type: 'LOG', title: 'Teleop · float F-7 and probe OP-3 telemetry', category: 'lab',
    location: 'Science Wing · TELEOP SUITE', readAt: ['info.labs'],
    provenance: { source: 'teleop telemetry archive', t: at(206, 2, 40), note: '' },
    copies: [{ store: 'store.labs', t: at(206, 2, 40) }, { store: 'store.datahall_a', t: at(206, 3, 0) }],
    data: { text: ['F-7  D206 02:20  depth 40 m · light 486 nm pulsing · acoustic line 125 Hz · battery 71 %', 'F-7  D206 02:40  last packet · all channels normal', 'OP-3 D206 02:40  last packet · holding station 12 m above the shelf', 'OP-3 D207 09:00  no response to teleop (B. Adeyemi)'].join('\n') },
  });

  rec({
    id: 'records.log.haven_d_checkin', type: 'LOG', title: 'Haven D check-in board', category: 'log',
    location: 'Haven D · Alt Ops', readAt: ['term.ops.alt'],
    provenance: { source: 'Haven D check-in board', t: at(209, 23, 45), note: 'Board state as last written.' },
    copies: ONE('store.havend', at(209, 23, 45)),
    data: { text: ['HAVEN D · CHECK-IN', '', 'D209 23:45  0 / 30 checked in', 'Board note: "all to Haven A tonight — A.O."', 'Dosimeter chargers: 12 badges docked (spares).'].join('\n') },
  });
  rec({
    id: 'records.log.cold_room', type: 'LOG', title: 'Pantry · cold room inventory', category: 'log',
    location: 'Crew Commons · PANTRY · COLD ROOM', readAt: ['info.haven'],
    provenance: { source: 'cold room panel', t: at(213, 23, 0), note: 'Automatic daily count.' },
    copies: ONE('store.haven_a', at(213, 23, 0)),
    data: { text: ['D208  intake 41 kg (harvest)   draw 63 kg (galley)', 'D209  intake 38 kg              draw 58 kg', 'D210  intake 44 kg              draw 0 kg', 'D211  intake 40 kg              draw 0 kg', 'D212  intake 36 kg              draw 0 kg', 'D213  intake 42 kg              draw 0 kg', '', 'Capacity used 71 %. Rotation reminder: oldest trays D199 (lettuce) past shelf life.'].join('\n') },
  });
  rec({
    id: 'records.msg.walsh_okafor', type: 'MESSAGE', title: 'Message · O. Walsh to A. Okafor, D209 21:58', category: 'message',
    location: 'Operations Centre', readAt: ['term.ops.main', 'term.ops.alt'],
    provenance: { source: 'ship messaging', t: at(209, 21, 58), note: 'Sent during the all-hands booking.' },
    copies: OPSR(at(209, 21, 58)),
    data: { text: ['FROM     O. WALSH', 'TO       A. OKAFOR', 'SUBJECT  Re: stores for Haven A', '', 'Water, food reserve and dosimeters in Haven A checked. Seventy-two hours for thirty is fine. You asked what we need beyond that. Nothing, if you are right. If you are wrong, I do not know what the list would be.'].join('\n') },
  });

  // ------------------------------------------------------------ docIndex
  content.docIndex = () => {
    const best = new Map();
    for (const d of O.docs.list()) { const b = best.get(d.id); if (!b || d.rev > b.rev) best.set(d.id, d); }
    return [...best.values()].map((d) => ({ manual: d.id, rev: d.rev, title: d.title, kind: d.kind, terminal: d.terminal, terminalLabel: content.termLabel(d.terminal) })).sort((a, b) => a.manual.localeCompare(b.manual));
  };
  // Note: reference resolution (legacy section numbers) lives in 86a-ops-docs.js as content.resolveRef.

  // ------------------------------------------------------------ registration
  const done = { docs: false, baselines: false, records: false, routines: new Set() };
  const warned = new Set();
  const warnOnce = (k, msg) => { if (!warned.has(k)) { warned.add(k); H.warn(msg); } };
  // Note: service manuals register in init; interface manuals in lateInit under the id the catalogue names, so INSPECT and the index agree.
  // ============================================================ MANUALS: time, plates, shelter watch, sources (registered at late init: thresholds come from the analysis profile registry)
  // Note: every threshold, limit and formula figure of the plate pages is read from O.analysis profiles; no figure is typed here.
  function profileBlocks() {
    const A = O.analysis, out = [];
    for (const p of (A && A.profiles ? A.profiles() : [])) {
      const rows = (A.thresholds(p.id) || []).map((r) => [r.label, r.text]);
      out.push({ t: 'h', n: 'profile-' + p.id, text: p.title || p.id });
      out.push({ t: 'table', gen: 'thresholds', profile: p.id, columns: ['Condition', 'Rule'], rows });
    }
    return out;
  }
  function positionText() {
    const A = O.analysis, ps = A && A.profiles ? A.profiles() : [];
    return ps.map((p) => {
      const u = p.uncertaintyModel || {}, f = Object.entries(u.instrumentFactor || {}).map(([k, v]) => k + ' ' + v + ' times coarser').join(', ');
      return (p.title || p.id) + ': 1 sigma offset = ' + u.baseSigma + ' px × √(' + u.refDurationS + ' s / exposure) × (1 + error / ' + u.pointingRefDeg + ' deg) / quality' + (f ? '; ' + f : '') + '. N consistent plates reduce the uncertainty by √N; offsets within ' + p.consistencySigma + ' sigma of each other are consistent.';
    }).join(' ');
  }
  function lateManuals() {
    return [
      {
        id: 'TIME-SYNC', rev: 4, title: 'Ship time distribution and timestamps', kind: 'service', terminal: 'doc.ops',
        sections: [
          S(1, 'Master clock', 'ctl.ops supplies ship time and calendar from two caesium references; drift is below 1e-11.'),
          SDocTable(2, 'Who stamps what', ['Clock class', 'Stamps', 'Uncertainty'], [
            ['Controller clock', 'Saves, runs, rule firings and received control events; controllers resync every 10 min', 'under 5 ms'],
            ['Receiver clock', 'Receiver records', 'under 20 ms'],
            ['Observatory shutter clock', 'Observatory plates', 'under 50 ms'],
            ['External ingress', 'Records arriving from the buoy gateway G-2', 'under 0.5 s'],
            ['AT rule start', 'Start of a scheduled rule', 'within 1 s'],
          ]),
          S(3, 'Comparing timestamps', 'Cross-clock order requires a difference beyond the combined uncertainty: 2 s for receptions or plates against scheduled runs, 2.5 s for G-2 against aboard events. A difference inside the combined uncertainty gives no order.'),
        ],
      },
      {
        id: 'OBS-PLATES', rev: 3, title: 'Plate quality, positions and bracketed series', kind: 'service', terminal: 'doc.science', store: 'store.observatory', canonical: true,
        covers: { interfaces: ['SCI_OBS@1'] },
        legacy: { '1': 'completion.products', '2': 'completion.quality', '3': 'completion.position', '4': 'procedure', '5': 'procedure.schedules' },
        sections: [
          C('operation', 'Operation', [
            { t: 'p', text: 'Take bracketed plate series of a target with the telescope (calibration plates around one to four target plates), judge each plate by quality and position uncertainty, and start series at stamped clock times (bracketed_series, SCI_DET).' },
          ]),
          C('before-starting', 'Before starting', [
            { t: 'p', text: 'The exposure conditions of OBS-OPS apply to every plate: supply, observable target, settled pointing, writable archive.' },
            { t: 'table', columns: ['Condition to check', 'Where and how to check', 'Blocking indication'], rows: [
              ['Detector below −40 degC', 'READ science.telescope.detector_temperature at the Observatory programming terminal.', 'The exposure waits (E-SCI-0302); a warm detector also lowers plate quality.'],
              ['Calibration target observable', 'READ science.telescope.observable for deep_field.', 'The series waits at its calibration step.'],
              ['Archive writable', 'records.observatory_plates on store.observatory has supply and free space.', 'The plate is not stored (E-SCI-0305).'],
              ['Scheduled series: the plan', 'The saved AT rule on ctl.science. Its plan names the program revision and the trigger time (TIME-SYNC §3).', 'A revision saved after a start is a different plan. A trigger that is not AT or EVERY shows unknown, resolved when triggered.'],
            ] },
          ]),
          C('controls', 'Controls', [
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
          C('procedure', 'Procedure', [
            { t: 'steps', items: [
              'Check the conditions under Before starting.',
              'At the Telescope exposure panel press BRACKET · COMPACT (two Thalia plates) or BRACKET · LONG (four).',
              'Follow the run in Work. The series takes a calibration plate, the Thalia plates one after another, then a calibration plate. Each exposure waits for pointing below 0.05 deg; allow several minutes.',
              'When the run ends, open the plate records in DOC Records.',
            ] },
            { t: 'h', n: 'schedules', text: 'Scheduled series' },
            { t: 'p', text: 'AT rules on ctl.science start at stamped times (TIME-SYNC §3). A plan is resolved when it is triggered: an AT or EVERY rule shows its next start; a WHEN, EDGE or LEVEL rule shows unknown. Rehearse on deep_field first to verify calibration and to budget cryocooler and mount time.' },
            { t: 'p', text: 'HOLD · FULL SET (COMMS-SERVICE) shows the configured gap between its receptions. The gap is data of the program, not a fixed value. A reception counts as ready before an exposure only when it is ready more than the timing margin below before the acquisition starts; a difference equal to the margin is short.' },
          ]),
          C('during-work', 'During work', [
            { t: 'p', text: 'bracketed_series runs its exposures in order and waits for each plate record. Work shows the active step. Leaving the terminal is safe. Plates 3 and 4 are taken only when plates asks for them.' },
          ]),
          C('completion', 'Completion', [
            { t: 'list', items: [
              'Every plate of the series is stored in the archive.',
              'The series is bracketed when a good calibration plate precedes the first and another follows the last complete target plate.',
              'A plate is usable for position when it meets every condition of its profile (Quality threshold).',
            ] },
            { t: 'h', n: 'products', text: 'Plate products' },
            { t: 'p', text: 'Plate records carry typed measurements: target, quantity, value, uncertainty, window, exposure, pointing error and quality, and the plan or operation that produced them (lineage). deep_field frames calibrate photometry.' },
            { t: 'h', n: 'quality', text: 'Quality threshold' },
            { t: 'p', text: 'The conditions below are generated from the analysis profile registry. A plate that fails one is inconclusive and names the condition it failed. Quality is lowered by a warm detector (the telescope needs it below −40 degC) and by sunlit geometry; the survey imager has a lower base quality.' },
            ...profileBlocks(),
            { t: 'h', n: 'position', text: 'Position uncertainty' },
            { t: 'p', text: positionText() + ' Timestamp uncertainty is in TIME-SYNC §3.' },
            { t: 'h', n: 'forecast', text: 'Forecast comparison' },
            { t: 'p', text: 'A forecast is a received record with predicted values, each with a subject, a quantity, a window, a value and an uncertainty. A plate agrees with a prediction when subject, quantity and window match and the values agree within the combined uncertainty. A forecast that referenced a plan matches only that plan identity. Comparing is local analysis: it changes no source data and no record.' },
          ]),
          C('troubleshooting', 'Troubleshooting', [
            { t: 'table', columns: ['Symptom', 'Check', 'Remedy'], rows: [
              ['Plate record reads INCONCLUSIVE', 'The condition the record names against the profile conditions: detector_temperature, partial integration, sunlit geometry.', 'Cool the detector (THERM-SERVICE) and repeat the series.'],
              ['No position given although quality is high', 'pointing_error and exposure: the uncertainty may be at or above the sigma limit of the profile.', 'Settle the platform; use longer exposures or BRACKET · LONG.'],
              ['Plates disagree beyond the consistency limit', 'Calibration plates before and after; instrument artefacts (OBS-OPS).', 'Treat the offset as unconfirmed; repeat the series.'],
              ['Series waits between plates or ends at a step', 'target_visible and pointing_error for that step; settle_limit.', 'See OBS-OPS Troubleshooting; the step ends when settle_limit passes.'],
              ['Plate times conflict with a received record', 'The clock uncertainties of the plate and of the reception.', 'Compare only beyond the combined uncertainty (TIME-SYNC §3).'],
            ] },
          ]),
          C('reference', 'Technical reference', [
          ], { reference: ['SCI_DET'], errors: ['E-SCI-0302', 'E-SCI-0303', 'E-SCI-0304', 'E-SCI-0305'] }),
        ],
      },
      {
        id: 'WATCH-PLAN', rev: 4, title: 'Shelter watch: consoles, host procedures and failure behaviour', kind: 'service', terminal: 'doc.lifesupport',
        covers: { interfaces: ['RAD_REF@1'] },
        sections: [
          S(1, 'Existing shelter controls', 'Prepare and Save routines (procedures and automatic programs) at the specialist programming terminals. To change what a control starts or with which operands, edit its binding on the Ops tablet at the control (OPS-TABLET §6). At Haven A, the existing SHELTER and RELEASE controls invoke shelter_refuge or release_refuge for rad.refuge.home_core; installed refuge rules perform automatic service actions.'),
          S(2, 'Host procedures', 'Work runs on subsystem hosts: science, comms, lighting, water and life support; coordinate by AT schedule, reachable condition or received DONE event (OPS-LANG §13).'),
          S(3, 'Failure behaviour', 'A failed or timed-out procedure stops issuing instructions, not machinery; encode required recovery as its own step or rule. Leaving optional science idle and the economical configuration in place is a valid failure plan.'),
          S(4, 'Returning to normal', 'release_refuge checks the ring dose and solar monitors before unsealing. An unknown or stale reading keeps the refuge sealed (RAD-REFUGE). Post-watch lighting or water can wait on the same safe condition. Example:'),
          S(5, 'Example', 'RULE post_watch_lights\n\nSETTINGS\n  refuge : RAD_REF = rad.refuge.home_core\n\nTRIGGER\n  WHEN refuge.sealed = FALSE\n    FOR 5 min\n  EDGE\n  REPEAT IGNORE\n\nSTEPS\n  010  RUN set_light_schedule\n         lights = lighting.garden\n         schedule = always\n         level = 80 %\nEND\n\nEDGE: the rule fires when the refuge unseals, not while it stays open, so it does not relight the garden every evaluation. Saving it while the refuge is already open starts nothing (OPS-LANG §8).', true),
        ],
      },
      {
        id: 'SOURCES', rev: 1, title: 'Sources and terms · datasets, producers, manifests and forecasts', kind: 'service', terminal: 'doc.ops',
        sections: [
          S(1, 'Terms', 'A record or dataset is the stored content. A producer is the instrument, program or outside party that made it. A manifest lists what an offer carries: its class, its size, its chunks and its deadline. A forecast is a received record that states predicted values for a later time. A local plan is the list of operations a saved program will issue, with its trigger and arguments.'),
          SDocTable(2, 'Where each is read', ['Term', 'Fact', 'Read at'], [
            ['Dataset', 'Its content identity does not change when it is received or copied.', 'RECORDS §3'],
            ['Producer', 'Recorded once, at production. A copy keeps it.', 'RECORDS §3'],
            ['Manifest', 'Class, size, chunks and deadline of an offer; no name is ranked.', 'COMMS-SERVICE, Relay queue'],
            ['Forecast', 'Compared locally; the comparison changes no source data.', 'OBS-PLATES, Forecast comparison'],
            ['Local plan', 'Resolved when triggered; unknown stays unknown.', 'OPS-LANG §15'],
          ]),
        ],
      },
    ];
  }
  function registerDocs(phase) {
    if (phase === 'init') { for (const d of MANUALS) if (!d.code) O.docs.add(d); return; }
    if (done.docs) return;
    if (!done.lateManuals && O.analysis && O.analysis.profiles) { for (const d of lateManuals()) if (!O.docs.get(d.id, d.rev)) O.docs.add(d); done.lateManuals = true; }
    const taken = new Set(MANUALS.filter((d) => !d.code).map((d) => d.id));
    for (const d of MANUALS) {
      if (!d.code) continue;
      const decl = O.catalog.get(d.code);
      const id = decl && decl.manual && !taken.has(decl.manual) ? decl.manual : d.id;
      const rev = decl && decl.manual === id && decl.manualRev ? decl.manualRev : d.rev;
      O.docs.add(Object.assign({}, d, { id, rev }));
    }
    done.docs = true;
  }
  // Note: §12 primitives and events are declared by many owners; a catalogue code without a written manual gets a generated DOC-STD-4 manual so INSPECT and the index always resolve.
  const DOC_ROSTER = ['doc.ops', 'doc.thermal', 'doc.power', 'doc.lifesupport', 'doc.water', 'doc.garden', 'doc.robotics', 'doc.science', 'doc.docking'];
  const SUB_DOC = { thermal: 'doc.thermal', power: 'doc.power', lighting: 'doc.garden', optics: 'doc.garden', garden: 'doc.garden', biosphere: 'doc.garden', water: 'doc.water', lifesupport: 'doc.lifesupport', atmosphere: 'doc.lifesupport', boundaries: 'doc.lifesupport', fire: 'doc.lifesupport', radiation: 'doc.lifesupport', robotics: 'doc.robotics', fabrication: 'doc.robotics', stores: 'doc.robotics', science: 'doc.science', docking: 'doc.docking' };
  // Note: authored prose for the §12 drive and sensor primitives; members, types and ranges still come from the owners' catalogue entries.
  const PRIM_TEXT = {
    PUMP_DRV: { terminal: 'doc.thermal', purpose: 'PUMP_DRV is the drive input of a pump motor: the one speed reference the motor drive follows.', operation: 'The installed controller program writes drive_request every period; the motor then accelerates with its real torque against the load and inertia, so actual_speed lags the request by seconds. stop()/start() of PUMP_CTL remain the local latch in the drive itself: a latched drive stays stopped whatever the program requests. Nothing but installed source writes the request: if a program stops writing, the drive holds the last request.', effects: 'Flow and power follow actual speed, not the request. A spring lift pump below about 87 % speed delivers nothing (WATER-SERVICE §1).' },
    VLV_DRV: { terminal: 'doc.thermal', purpose: 'VLV_DRV is the actuator input of a motorised valve or damper: a requested position.', operation: 'The actuator strokes toward the request at its own speed and reports its actual position; a valve without supply stays where it is. Relief valves and excess-flow fuses are not VLV_DRV devices: they act mechanically and no request moves them.', effects: 'Flow, pressure and heat transfer follow the actual position.' },
    TEMP_SENSOR: { terminal: 'doc.thermal', purpose: 'TEMP_SENSOR is a temperature transducer read by programs.', operation: 'Each reading carries its sample time, source and quality. A sensor on a dead acquisition path returns a stale or missing sample; programs must treat that as unknown (OPS-LANG §7), not as the last good value.', effects: 'Reading changes nothing.' },
    FLOW_SENSOR: { terminal: 'doc.thermal', purpose: 'FLOW_SENSOR is a flow transducer on a loop or line.', operation: 'Loop flow sensors report over the sector plant network, independently of the loop controller (THERM-SERVICE §3). Readings carry time, source and quality.', effects: 'Reading changes nothing.' },
    ILK_DRV: { terminal: 'doc.thermal', purpose: 'ILK_DRV is the output relay of a software protection: the protected-equipment interlock a program opens or closes.', operation: 'The program decides when to trip and when to reset (for loop B: the high-temperature trip that inhibits receiver B, THERM-SERVICE §7). Editing or disabling that program changes the software protection only; fixed hardware cut-outs keep acting.', effects: 'An open interlock inhibits the protected equipment until the program closes it.' },
    SHED_CTR: { terminal: 'doc.power', purpose: 'SHED_CTR is a load-shedding contactor on a circuit.', operation: 'The power management program opens and closes it by priority and stored charge. Breakers trip on fault current by themselves; a shedding contactor only switches when told.', effects: 'An open contactor removes supply from every load on the circuit.' },
    GEN_DRV: { terminal: 'doc.power', purpose: 'GEN_DRV is the command input of a generating source (fuel cell, converter).', operation: 'The power management program requests output; the source ramps within its physical limits and reactant supply.', effects: 'Output never exceeds what the source can physically deliver.' },
    LAMP_DRV: { terminal: 'doc.garden', purpose: 'LAMP_DRV is the dimming input of a lamp group.', operation: 'The lighting schedule program writes the level for each group; the lamps follow within their ramp time and only while their circuit has supply.', effects: 'Delivered light, heat and electrical load follow the actual level.' },
    OPT_DRV: { terminal: 'doc.garden', purpose: 'OPT_DRV is the motor input of a motorised optical element (mirror or shutter).', operation: 'The optics schedule program requests a position; the mechanism moves at its drive speed. Fixed louvers have no OPT_DRV and do not move.', effects: 'Delivered daylight follows the actual position.' },
    CLK_SENSOR: { terminal: 'doc.ops', purpose: 'CLK_SENSOR is the ship-time input of a controller (TIME-SYNC §1).', operation: 'Schedules (AT rules) and timed programs read it; its time comes from the master clock through the controller resynchronisation.', effects: 'Reading changes nothing.' },
    BND_DRV: { terminal: 'doc.lifesupport', purpose: 'BND_DRV is the drive of a door, hatch, gate leaf or airlock part.', operation: 'The door and airlock programs request motion; the leaf moves at its motor speed, stops against an obstacle, and cannot open against a pressure difference its motor cannot overcome. Mechanical latches and the membrane ΔP trigger act on their own.', effects: 'Airflow, pressure and routes follow the actual leaf position.' },
    DOOR_DRV: { terminal: 'doc.lifesupport', purpose: 'DOOR_DRV is the drive of a door or hatch leaf.', operation: 'Door programs request motion; the leaf follows its motor within physical limits (BND_DRV applies alike).', effects: 'Airflow and routes follow the actual position.' },
    FAN_DRV: { terminal: 'doc.lifesupport', purpose: 'FAN_DRV is the speed input of a ventilation fan.', operation: 'The ECLSS and fire response programs write the request; the fan spins up with its motor torque. Stopping ventilation is a program decision (FIRE-SAFETY).', effects: 'Air exchange and power follow actual speed.' },
    SORB_DRV: { terminal: 'doc.lifesupport', purpose: 'SORB_DRV controls a CO2 sorbent bed (adsorb, desorb, idle).', operation: 'The ECLSS program sequences the beds; each bed loads and regenerates at its physical rate and temperature.', effects: 'CO2 removal follows the actual bed state.' },
    CHX_DRV: { terminal: 'doc.lifesupport', purpose: 'CHX_DRV controls a condensing heat exchanger (coolant bypass request).', operation: 'The ECLSS program trims humidity through it; condensation follows the coil temperature.', effects: 'Humidity and condensate follow the actual coil.' },
    PRESS_SENSOR: { terminal: 'doc.lifesupport', purpose: 'PRESS_SENSOR is a pressure transducer.', operation: 'Readings carry time, source and quality; a missing sample is unknown, not zero.', effects: 'Reading changes nothing.' },
    LIFT_DRV: { terminal: 'doc.ops', purpose: 'LIFT_DRV is the machine interface of a lift car: motor torque request, brake, door and hoistway door motors.', operation: 'The dispatch, door and motion programs of each lift write these requests (LIFT-OPS). The car accelerates with the real torque against its mass and friction; the brake holds only when applied; the safety chain stops the machine by itself when a door or limit opens.', effects: 'Car position and speed follow the physics, not the request.' },
  };
  const oneLine = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  function catalogueValue(value) {
    if (value && typeof value === 'object' && value.q && O.qtyFormat) return O.qtyFormat(value);
    if (Array.isArray(value)) return value.map(catalogueValue).join(', ');
    if (value && typeof value === 'object') return JSON.stringify(value);
    return oneLine(value);
  }
  function catalogueRange(value) {
    if (Array.isArray(value)) return value.map(catalogueValue).join('–');
    if (value && typeof value === 'object') return [value.min !== undefined ? 'min ' + catalogueValue(value.min) : '', value.max !== undefined ? 'max ' + catalogueValue(value.max) : '', value.note || ''].filter(Boolean).join(' · ');
    return catalogueValue(value);
  }
  function catalogueType(x) {
    let out = x && (x.type || x.dim) || '—';
    if (x && x.unit) out += ' [' + x.unit + ']';
    const vals = x && (x.values || x.enum);
    if (vals && vals.length) out += ' {' + vals.join(' | ') + '}';
    return out;
  }
  function catalogueMembers(decls) {
    const methods = [], events = [], observations = [], settings = [], others = [];
    for (const decl of decls) {
      for (const [name, m] of Object.entries(decl.members || {})) {
        if (m.kind === 'op') {
          methods.push(name, oneLine(m.doc) || 'No operation description is registered.');
          const params = Object.entries(m.params || {});
          for (const [param, p] of params) {
            const extra = p.required === false || p.optional ? ' (optional' + (p.default !== undefined ? '; default ' + catalogueValue(p.default) : '') + ')' : p.default !== undefined ? ' (default ' + catalogueValue(p.default) + ')' : '';
            methods.push('  PARAM ' + param + ' : ' + catalogueType(p) + ' · ' + (oneLine(p.doc) || 'No parameter description is registered.') + extra);
          }
          const result = m.result || '—';
          const completion = oneLine(m.completion) || Object.entries(m.flags || {}).map(([k, v]) => k + ': ' + oneLine(v)).join('; ') || 'Operation status is reported by its handle.';
          methods.push('  RETURN : ' + result + ' · ' + completion);
        } else if (m.kind === 'event') {
          events.push('EVENT ' + name, oneLine(m.doc) || 'No event description is registered.');
          for (const [param, p] of Object.entries(m.params || {})) events.push('PARAM ' + param + ' : ' + catalogueType(p) + ' · ' + (oneLine(p.doc) || 'No event parameter description is registered.'));
        } else {
          const label = String(m.kind || 'MEMBER').toUpperCase();
          let detail = oneLine(m.doc) || 'No member description is registered.';
          if (m.default !== undefined) detail += ' Default ' + catalogueValue(m.default) + '.';
          if (m.range) detail += ' Range ' + catalogueRange(m.range) + (m.unit ? ' ' + m.unit : '') + '.';
          const line = label + ' ' + name + ' · ' + catalogueType(m) + ' · ' + detail;
          if (m.kind === 'obs') observations.push(line);
          else if (m.kind === 'setting') settings.push(line);
          else others.push(line);
        }
      }
    }
    const lines = [];
    if (methods.length) lines.push('METHODS', ...methods);
    if (events.length) lines.push('EVENTS', ...events);
    if (observations.length) lines.push('OBSERVATIONS', ...observations);
    if (settings.length) lines.push('SETTINGS', ...settings);
    if (others.length) lines.push('OTHER MEMBERS', ...others);
    return lines.join('\n');
  }
  function catalogueErrors(decls, covers) {
    const codes = new Set(covers && covers.errors || []);
    for (const decl of decls) for (const m of Object.values(decl.members || {})) for (const code of m.errors || []) codes.add(code);
    return [...codes].sort().join('\n') || 'No error references are registered for this interface.';
  }
  function schematicParagraphs(body) {
    return String(body == null ? '' : body).split('\n').map(oneLine).filter(Boolean).join('\n');
  }
  function autoManualFor(decl) {
    const users = O.equip.list((e) => e.interfaces.some((i) => i.code === decl.code));
    const votes = new Map();
    for (const e of users) { const t = DOC_ROSTER.includes(e.docTerminal) ? e.docTerminal : SUB_DOC[e.subsystem]; if (t) votes.set(t, (votes.get(t) || 0) + 1); }
    const prim = PRIM_TEXT[decl.code] || null;
    const terminal = (prim && prim.terminal) || [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'doc.ops';
    const ms = Object.values(decl.members || {});
    const line = (m) => '  ' + m.name + (m.kind === 'op' || m.kind === 'event' ? '(' + Object.keys(m.params || {}).join(', ') + ')' : '') + (m.type ? ' : ' + m.type : '') + (m.doc ? '   ' + m.doc : '');
    const group = (k, h) => { const l = ms.filter((m) => m.kind === k); return l.length ? h + '\n' + l.map(line).join('\n') : ''; };
    const eq = users.slice(0, 12).map((e) => e.id);
    const obs = ms.find((m) => m.kind === 'obs'), set = ms.find((m) => m.kind === 'setting'), evt = ms.find((m) => m.kind === 'event');
    // Note: the worked example is a complete procedure that validates; the SET value is the catalogue default written in its own type.
    const lit = (m) => {
      const d = m.default;
      if (m.type === 'BOOL') return d === true || /^true$/i.test(String(d)) ? 'TRUE' : 'FALSE';
      if (m.type === 'TEXT') return '"' + (d == null ? '' : d) + '"';
      if (m.type === 'FRACTION') return (Number.isFinite(+d) ? +d : 0) + ' %';
      if (d == null) return null;
      return m.unit ? d + ' ' + m.unit : String(d);
    };
    const ex = [];
    const exName = decl.code.toLowerCase() + '_example';
    const setVal = set ? lit(set) : null;
    if (eq[0] && (obs || setVal)) {
      ex.push('PROCEDURE ' + exName, '', 'SETTINGS', '  device : ' + decl.code + ' = ' + eq[0], '', 'STEPS');
      if (obs) ex.push('  010  READ device.' + obs.name + ' INTO reading');
      if (setVal) ex.push('  020  SET device.' + set.name + ' VALUE ' + setVal);
      ex.push('END');
      if (evt) ex.push('', 'ON ' + eq[0] + ' ' + evt.name + ' RUN ' + exName + ' REPEAT BUSY');
    }
    const primitive = /_(DRV|SENSOR|CTR|ILK)$/.test(decl.code) || ms.some((m) => m.primitive);
    return {
      id: decl.manual || ifId(decl.code), code: decl.code, rev: decl.manualRev || 1, generated: true, title: (decl.title || decl.code) + ' · ' + decl.code + ' v' + decl.version, kind: 'interface', terminal,
      covers: { interfaces: [decl.code + '@' + decl.version], equipment: eq },
      sections: [
        S(1, 'Overview', oneLine(decl.doc || (decl.title || decl.code) + ' interface.') + (eq.length ? '\n\nEquipment: ' + eq.join(', ') + (users.length > eq.length ? ' and ' + (users.length - eq.length) + ' more.' : '.') : '')),
        Object.assign(S(2, 'Technical reference', ''), { reference: [decl.code] }),
        S(4, 'Worked example', ex.length ? ex.join('\n') : 'See the service manual of the equipment.', true),
        S(5, 'Physical prerequisites', 'Supply of the equipment and a working connection to its host controller.'),
        S(6, 'Side effects', prim ? prim.effects + (primitive ? ' Mechanical protections act regardless of any request.' : '') : primitive ? 'A setting of this interface is a request. The equipment responds with its own physical dynamics (torque and inertia, stroke speed, thermal mass), and mechanical protections act regardless of the request.' : 'As described for each member; issued operations continue when the issuing program ends.'),
        S(7, 'Completion semantics', ms.some((m) => m.kind === 'op') ? 'Operations report done or failed through their handle and fire DONE or FAILED events (OPS-LANG §13).' : 'Settings take effect at the equipment\'s next control cycle; observations carry their sample time and quality.'),
        Object.assign(S(8, 'Error references', ''), { errors: catalogueErrors([decl], decl.errors ? { errors: decl.errors } : null).split('\n').filter((c) => /^[EVR]-/.test(c)) }),
      ],
    };
  }
  content.registerAutoManuals = () => registerAutoManuals();
  // Note: catalogue owners are authoritative for member names, types, descriptions and errors; authored prose supplies the physical and operational context.
  const memberManualSignatures = new Map();
  // Note: authored text keeps its place; the catalogue supplies one generated Technical reference (members) and one deduplicated error list per page (G5, I3).
  const CODE_SENTENCE = /^(?:[EVR]-[A-Z]+-(?:\d{4}|\*)|E-[A-Z]+-\* codes)\b/;
  function stripCodeSentences(text) {
    const kept = String(text == null ? '' : text).split(/\n+/).flatMap((line) => line.split(/(?<=[.])\s+(?=[A-Z])/)).map(oneLine).filter((x) => x && !CODE_SENTENCE.test(x));
    return kept.join('\n\n');
  }
  function completeMemberText() {
    const mine = new Set(MANUALS.filter((d) => d.code).map((d) => d.code));
    const byDoc = new Map();
    for (const decl of O.catalog.list()) {
      const m = O.docs.get(decl.manual || ifId(decl.code));
      if (!m || m.generated || !(mine.has(decl.code) || (m.code && mine.has(m.code)))) continue;
      if (!byDoc.has(m)) byDoc.set(m, []);
      byDoc.get(m).push(decl);
    }
    for (const [m, decls] of byDoc) {
      const signature = JSON.stringify(decls.map((d) => [d.code, d.version, d.members]));
      if (memberManualSignatures.get(m.id) === signature) continue;
      memberManualSignatures.set(m.id, signature);
      const synopsis = decls.map((decl) => oneLine(decl.doc || decl.title || decl.code)).filter(Boolean).join(' ');
      const purpose = m.sections.find((x) => x.n === '1');
      if (purpose) purpose.body = (synopsis || oneLine(purpose.body)) + (m.covers && m.covers.equipment && m.covers.equipment.length ? '\n\nEquipment: ' + m.covers.equipment.join(', ') : '');
      if (!m.sections.some((x) => x.reference)) {
        const third = m.sections.find((x) => x.n === '3');
        if (third) { third.h = '§3  Parameter guidance'; third.body = bodyOf(third.body).replace(/\n*The authoritative member list[\s\S]*$/, ''); }
        m.sections.push({ n: '9', h: '§9  Technical reference', body: '', reference: decls.map((d) => d.code) });
      }
      const err = m.sections.find((x) => x.n === '8');
      if (err) {
        const codes = new Set(catalogueErrors(decls, m.covers).split('\n').filter((c) => /^[EVR]-/.test(c)));
        for (const c of String(err.body || '').match(/\b[EVR]-[A-Z]+-\d{4}\b/g) || []) codes.add(c);
        err.errors = [...codes].sort();
        err.body = stripCodeSentences(err.body);
      }
    }
  }
  const bodyOf = (b) => (Array.isArray(b) ? b.join('\n') : String(b == null ? '' : b));
  // Warning: frozen list of the generated IF- pages that exist until H5 folds them; never add a code (A55, E-016).
  const LEGACY_IF_CODES = Object.freeze(['ROB_DRV', 'FAB_DRV', 'RX_DRV', 'NET_DRV', 'DCK_DRV', 'PUMP_DRV', 'VLV_DRV', 'TEMP_SENSOR', 'FLOW_SENSOR', 'ILK_DRV', 'SHED_CTR', 'GEN_DRV', 'LAMP_DRV', 'OPT_DRV', 'FAN_DRV', 'BRK_CTL', 'CLK_SENSOR', 'WTR_PROC', 'LCK_SEQ', 'BND_DRV', 'SORB_DRV', 'CHX_DRV']);
  content.legacyIfCodes = LEGACY_IF_CODES;
  function registerAutoManuals() {
    completeMemberText();
    let n = 0;
    for (const decl of O.catalog.list()) {
      // Note: only the frozen legacy codes get a generated IF- page; any other code is documented under Technical reference of its canonical page (A55).
      if (!LEGACY_IF_CODES.includes(decl.code)) continue;
      const id = decl.manual || ifId(decl.code);
      if (O.docs.get(id)) continue;
      O.docs.add(autoManualFor(decl));
      n++;
    }
    return n;
  }

  // Note: record types used by content; defined only when no owner has declared them.
  const TYPES = [
    ['PWR_CFG', 'Power management configuration record'], ['ATM_CFG', 'ECLSS configuration record'], ['WTR_CFG', 'Water plant configuration record'], ['LGT_CFG', 'Lighting configuration record'], ['RX_CFG', 'Receiver configuration record'],
    ['ROSTER', 'Personnel register'], ['SCHEDULE', 'Schedule as configured'], ['LOG', 'Log'], ['NOTICE', 'Posted notice'], ['MESSAGE', 'Ship message'], ['MED_REC', 'Medical record (historical measurements)'], ['LAB_NB', 'Lab notebook'], ['OBS_LOG', 'Observing log'], ['RECORD', 'Any stored record'],
  ];
  function registerRecords() {
    for (const [n, title] of TYPES) if (!O.types.get(n)) O.types.define(n, { title, owner: 'content' });
    if (!done.baselines) {
      for (const b of BASELINES) O.records.add(Object.assign({}, b, { data: typeof b.data === 'function' ? b.data() : b.data, copies: b.copies || TRIPLE(), baseline: true }));
      done.baselines = true;
    }
    if (!done.records) {
      for (const r of RECORDS) O.records.add(Object.assign({}, r, { copies: (r.copies || []).map((c) => Object.assign({ ok: true }, c)) }));
      // Note: every content record also declares the generic RECORD type so REC_STORE.copy_record accepts it.
      for (const r of RECORDS.concat(BASELINES)) { const e = O.entity.get(r.id); if (e && !e.types.includes('RECORD')) e.types.push('RECORD'); }
      done.records = true;
    }
  }
  // Note: installs every routine once; returns the ids still pending (LANG missing or install refused).
  content.installRoutines = () => {
    const pending = [];
    const prog = O.prog;
    for (const r of ROUTINES) {
      // Note: a routine counts as done only while its program exists, so a restore without it installs it again.
      if (done.routines.has(r.id) && prog && typeof prog.get === 'function' && prog.get(r.id)) { if (typeof prog.upgradeFactory === 'function') { const { _needs, ...def } = r; prog.upgradeFactory(Object.assign({ terminals: [] }, def)); } continue; }
      if (!prog || typeof prog.install !== 'function') { pending.push(r.id); continue; }
      // Note: a binding for a control another owner registers later waits until the control exists.
      if (r._needs && !(O.controls && O.controls.get && O.controls.get(r._needs))) { pending.push(r.id); continue; }
      try {
        const { _needs, ...def } = r;
        const res = prog.install(Object.assign({ terminals: [] }, def));
        if (res && res.ok === false) { warnOnce(r.id, 'ops-content: install ' + r.id + ' refused: ' + JSON.stringify(res.diags || res.error || '').slice(0, 300)); pending.push(r.id); } else done.routines.add(r.id);
      } catch (e) { warnOnce(r.id, 'ops-content: install ' + r.id + ' threw ' + e.message); pending.push(r.id); }
    }
    return pending;
  };
  content.pending = () => ROUTINES.filter((r) => !done.routines.has(r.id)).map((r) => r.id);

  // Note: persistence holds only which one-time installs happened; manuals and records are static data, record damage belongs to SERVICES.
  O.persist.register('content', {
    save: () => ({ routines: [...done.routines] }),
    load() {},
  });

  H.addModule({
    name: 'ops-content',
    order: 95,
    headless: true,
    label: 'Loading station documentation',
    init() {
      registerDocs('init');
      registerRecords();
      content.installRoutines();
    },
    lateInit() {
      registerDocs('late');
      registerAutoManuals();
      if (O.prog && typeof O.prog.installer === 'function') O.prog.installer(content.installRoutines); else content.installRoutines();
      // Note: LANG or owners may register later than expected; retry installs and generated manuals on the first ticks instead of failing the boot.
      let tries = 0;
      const off = O.onTick('record', () => { tries++; registerAutoManuals(); if ((!content.installRoutines().length && tries > 3) || tries > 40) off(); }, 99, 'content-install');
      if (O.native && O.native.declare) O.native.declare('record:content-install', 'runtime', 'Installs the station programs and generated manuals once at boot, then unregisters; issues no station commands.', 'content');
    },
  });
})();
} catch (e) { __halcyonFileError("86-ops-content.js", e); } }
