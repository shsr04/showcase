'use strict';
/* ==== 84-ops-services.js ==== */
window.__halcyonFile = "84-ops-services.js";
{ try {
// Note: H.ops services: network backbone and host controllers, slots and modules, stores inventory, robots and service jobs, fabrication, comms receiver and archives, record stores and evidence copies, docking (OPS-CONTRACT.md §1 SERVICES).
(() => {
  const O = H.ops;
  if (!O) { H.error('84-ops-services: H.ops core missing'); return; }

  // ------------------------------------------------------------ geometry and small helpers
  // Note: ring arc positions s (m) follow 30-ring.js: 96 chunks of CL, a sector is 16 chunks.
  const CL = (2 * Math.PI * 1675) / 96;
  const SEG = 16 * CL;
  const CIRC = 96 * CL;
  const segMid = (k) => (16 * k + 8) * CL;
  const sectorOfS = (s) => ((Math.floor(s / SEG) % 6) + 6) % 6;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const now = () => O.clock.t;
  const DAY = 86400;
  // Note: world time of the calendar epoch D214 10:00:00; historical stamps count whole days from it so they keep their calendar times after the E-004 shift.
  const EPOCH0 = -H.C.RUN_EPOCH_SHIFT_S;
  const pct = (f) => O.qty('FRACTION', Math.round(f * 1000) / 10, '%');
  const degC = (c) => O.qty('TEMPERATURE', c, 'degC');
  const qv = (x, dim, unit) => (O.isQty(x) && x.q === dim ? O.qtyIn(x, unit) : typeof x === 'number' ? x : null);
  const idOf = (x) => (typeof x === 'string' ? x : x && typeof x === 'object' && typeof x.id === 'string' ? x.id : null);
  const fmtT = (t) => O.clock.fmt(t);
  const REF = {
    rob: 'ROBOT-SERVICE §8.3', link: 'CONTROL-LINK §4.2', clink: 'CTRL-LINK §4.2', com: 'COMMS-SERVICE §5', net: 'NET-SERVICE §2',
    fab: 'FAB-SERVICE §2', sto: 'STORES-GUIDE §2', dck: 'DOCK-SERVICE §2', rec: 'RECORDS §2',
  };

  // ------------------------------------------------------------ persisted state (JSON-safe; everything mutable lives here)
  function freshState() {
    return {
      v: 2,
      entry: {},          // Note: entry op id → {dev, event, t, ev (request event id), run, facts, runEnded} (§12 work orders).
      dmg: {},            // Note: equipment id → integrity 0..1 (absent = 1).
      hits: {},           // Note: equipment id → event ids already applied (damage dedupe).
      standby: {},        // Note: controller id → true while its alternate uplink is the active one.
      modules: {},        // Note: module id → {spec, integrity, fault, slot, stock, installedAt}.
      slots: {},          // Note: slot id → {installed, history: [{t, event, module, job}]}.
      stock: {},          // Note: stock id → mutable fields {qty, reservations, condition, installed, history, hidden} (+ def for dynamic items).
      robots: {},         // Note: robot id → {node, edge, battery, integrity, job, queue, cargo, speedLimit, door, state}.
      jobs: {},           // Note: op id → robot job state.
      fab: { build: null, holder: null, claims: [], jobs: {}, seq: 0 },
      rx: null,
      rxJobs: {},
      stores: {},         // Note: record store id → {integrity}.
      copies: {},         // Note: record id → copies (persisted for every record, including other owners').
      dynRecords: {},     // Note: records created by SERVICES at runtime (packages, inspections, surveys, fabricated QA).
      lost: {},           // Note: record id → world time its last usable copy was destroyed.
      lastBackupDay: -1,
      dock: null,
      seq: { rec: 0, insp: 0, survey: 0, rx: 0 },
      notes: {},          // Note: once-only diagnostic keys.
    };
  }
  let S = freshState();

  // ------------------------------------------------------------ power, thermal, damage adapters (PLANT owns the models)
  const pwr = new Map();
  function attachPower(id, bus, kW, priority) {
    let h = null;
    try { if (O.power && typeof O.power.attach === 'function') h = O.power.attach(id, { bus, kW, priority }); } catch (e) { h = null; }
    pwr.set(id, { h, kW, bus, demand: kW });
    return h;
  }
  function powered(id) {
    const r = pwr.get(id);
    if (!r || !r.h || typeof r.h.powered !== 'function') return true;
    try { return !!r.h.powered(); } catch (e) { return false; }
  }
  function setDemand(id, kW) {
    const r = pwr.get(id);
    if (!r || r.demand === kW) return;
    r.demand = kW;
    if (r.h && typeof r.h.setDemand === 'function') { try { r.h.setDemand(kW); } catch (e) { /* Note: PLANT absent or refused; demand stays local. */ } }
  }
  const integ = (id) => (S.dmg[id] === undefined ? 1 : S.dmg[id]);
  // Note: damage severity from either call form: a number (or Number carrying hit fields) or one hit object {severity, …}.
  const sevOf = (x) => { const v = +x; if (Number.isFinite(v)) return clamp(v, 0, 1); return x && typeof x === 'object' ? clamp(+x.severity || 0, 0, 1) : 0; };
  function onceNote(key) { if (S.notes[key]) return false; S.notes[key] = now(); return true; }
  // Note: raises a device diagnostic tied to the originating program step of an operation.
  function raise(code, o, device, detail, extra) {
    const org = (o && o.origin) || {};
    return O.diag.raise(Object.assign({ code, device, detail, terminal: org.terminal, program: org.program, rev: org.rev, run: org.run, step: org.step, op: o ? o.id : undefined }, extra || {}));
  }
  function failOp(o, code, device, detail, result) {
    const d = raise(code, o, device, detail);
    O.op.update(o, { status: 'failed', error: { code, detail, diag: d.id }, note: code + ' · ' + detail, result: result === undefined ? o.result : result });
    return d;
  }
  function rejectOp(o, code, device, detail) {
    const d = raise(code, o, device, detail);
    O.op.update(o, { status: 'rejected', error: { code, detail, diag: d.id }, note: code + ' · ' + detail });
    return d;
  }

  // ------------------------------------------------------------ diagnostics catalogue (E-ROB/E-STO/E-FAB/E-COM/E-NET/E-REC/E-DCK)
  const DIAGS = [
    ['E-ROB-0201', 'replacement not available', 'robot job planner', 'The inventory record shows no unreserved quantity of the requested stock item.', ['item already reserved by another job', 'item consumed or recorded as zero'], [REF.rob, REF.sto]],
    ['E-ROB-0202', 'replacement incompatible with slot', 'robot job planner', 'The declared type or installation specification of the replacement does not match the target slot record.', ['wrong stock type', 'module class differs from the slot requirement'], [REF.rob, REF.link]],
    ['E-ROB-0203', 'insufficient robot energy', 'robot power management', 'The estimated energy for the planned route and work exceeds the robot battery charge.', ['battery not recharged', 'dock unpowered', 'route longer than expected'], [REF.rob]],
    ['E-ROB-0204', 'required tool not fitted', 'robot job planner', 'The robot profile does not carry a tool the requested work needs.', ['robot variant lacks the tool', 'tool removed'], [REF.rob]],
    ['E-ROB-0205', 'route obstructed', 'robot navigation', 'The robot is waiting at a boundary that did not open for passage. The job continues when passage becomes possible.', ['door unpowered', 'door blocked or damaged', 'airlock not cycled'], [REF.rob, 'BOUNDARY-SERVICE §3']],
    ['E-ROB-0206', 'connection check failed', 'robot service sequence', 'The installed module did not pass the documented connection checks. The module remains physically installed.', ['latent module fault', 'slot wiring damaged', 'far end unpowered'], [REF.rob, REF.link]],
    ['E-ROB-0207', 'robot capability lost', 'robot supervisor', 'The robot stopped making progress because its own energy or condition no longer supports the work.', ['battery depleted', 'robot damaged'], [REF.rob]],
    ['E-ROB-0208', 'target location unknown', 'robot job planner', 'No service location is registered for the target in the robot route map.', ['target not serviceable by robots', 'unregistered equipment'], [REF.rob]],
    ['E-ROB-0209', 'spare failed pre-install test', 'robot service sequence', 'The retrieved spare did not pass the robot pre-install test. The spare is returned to its locker with the failed result; nothing was installed.', ['latent module fault', 'storage damage'], [REF.rob, REF.link]],
    ['E-ROB-0211', 'robot collision', 'robot supervisor', 'The robot struck a door or equipment: its obstacle sensors did not see that the way was closed. The struck item and the robot may be damaged.', ['obstacle sensors damaged', 'leaf did not open'], [REF.rob]],
    ['E-ROB-0210', 'no route', 'robot navigation', 'The route map has no connection from the robot position to the destination for this robot profile.', ['exterior segment needs a tethered robot', 'route map lacks a path'], [REF.rob]],
    ['E-ROB-0212', 'job request not taken', 'robot host controller', 'The job request event reached no installed binding on the robot, or every receiving binding refused it (busy, host not operating, program invalid). Nothing was started.', ['binding edited or removed', 'identical job already running (REPEAT BUSY)', 'ctl.robotics not operating'], [REF.rob, 'OPS-LANG §11']],
    ['E-ROB-0213', 'robot not ready for the command', 'robot supervisor', 'The primitive command does not apply to the robot state: it is travelling or busy with other tool work, stands elsewhere than the work site, or carries nothing to act on.', ['job program step order', 'robot moved or halted'], [REF.rob]],
    ['E-ROB-0214', 'robot work halted', 'robot supervisor', 'The robot stopped the travel or tool work in progress on a halt command (stop control or job program). Tool work that was interrupted had no effect.', ['STOP control pressed', 'job program halted the robot', 'travel superseded'], [REF.rob]],
    ['E-ROB-0215', 'work ended without its physical result', 'robot job record', 'The job program ended, but the module is not installed in the target slot, or the inspection record does not exist. The job is reported failed.', ['job program edited so that it never installs', 'job program ended before the install'], [REF.rob]],
    ['E-STO-0301', 'stock record not found', 'stores inventory', 'No inventory record exists for the stock id.', ['typing error', 'item never registered'], [REF.sto]],
    ['E-STO-0303', 'item not at recorded location', 'robot retrieval', 'The robot did not find the item at its recorded location. The inventory record is corrected to the physical count.', ['item removed without a record', 'mis-shelved'], [REF.sto]],
    ['E-FAB-0501', 'feedstock insufficient', 'fabricator', 'The fabricator hopper line holds less feedstock than the next unit requires. The job waits.', ['feedstock consumed', 'wrong feedstock stocked'], [REF.fab]],
    ['E-FAB-0502', 'input stock unavailable', 'fabrication planner', 'A required input kit or material has no unreserved quantity in the inventory record.', ['kit consumed or reserved'], [REF.fab, REF.sto]],
    ['E-FAB-0503', 'fabricator stalled', 'fabricator', 'The fabricator has no supply or is damaged; the current unit makes no progress.', ['supply lost', 'fabricator damaged'], [REF.fab]],
    ['E-FAB-0504', 'fabricator thermal limit', 'fabricator hardware interlock', 'The build chamber exceeded its hardware temperature limit; the unit pauses until it cools.', ['cooling loop degraded', 'high ambient temperature'], [REF.fab]],
    ['E-FAB-0505', 'job not supported', 'fabrication planner', 'The job record is not a fabrication job supported by this fabricator.', ['wrong record type', 'unsupported process'], [REF.fab]],
    ['E-FAB-0506', 'unit failed QA test', 'fabrication QA', 'A produced unit failed its acceptance test; it is scrapped and not stocked; its inputs are not returned.', ['process variation', 'input kit defect'], [REF.fab]],
    ['E-FAB-0507', 'fabrication request not taken', 'fabrication host controller', 'The order request reached no installed binding, or the receiving binding refused it. Nothing was reserved or started.', ['binding edited or removed', 'ctl.fabrication not operating'], [REF.fab, 'OPS-LANG §11']],
    ['E-FAB-0508', 'build stopped', 'fabricator', 'The build was stopped on command; a started unit was abandoned and its consumed inputs are not returned.', ['FABRICATOR · STOP control', 'order program stopped the build'], [REF.fab]],
    ['E-FAB-0509', 'order ended without its output', 'fabrication order record', 'The order program ended, but the output stock records the order names do not exist. The order is reported failed; nothing is counted as produced.', ['order program edited so that it never builds', 'order program ended before the build'], [REF.fab]],
    ['E-COM-0601', 'contact unavailable', 'receiver sequencer', 'The contact handle is not a usable opportunity, or the opportunity closed or became unreachable before reception began.', ['window passed', 'trajectory change', 'wrong handle'], [REF.com]],
    ['E-COM-0602', 'receiver not ready', 'receiver sequencer', 'The receiver had no supply or was damaged when reception was required.', ['bus unpowered', 'receiver damaged'], [REF.com, 'POWER-SERVICE §3']],
    ['E-COM-0603', 'reception inhibited by software trip', 'receiver sequencer', 'The software temperature trip (high_temp_trip on thermal.controller_b) inhibits reception while the receiver is above the trip temperature; it clears 3 degC below.', ['cooling loop degraded', 'trip setting lower than operating temperature'], [REF.com, 'THERM-SERVICE §7']],
    ['E-COM-0604', 'no lock', 'receiver sequencer', 'The receiver did not achieve a signal lock during the contact.', ['pointing error too large', 'antenna damaged', 'receiver not ready', 'endpoint below the horizon'], [REF.com]],
    ['E-COM-0605', 'transfer incomplete', 'receiver sequencer', 'The contact ended before the package was fully received. The received part is stored with its fraction.', ['window too short for the link rate', 'lock lost', 'trip during transfer'], [REF.com]],
    ['E-COM-0606', 'destination unavailable', 'archive writer', 'The destination archive was unpowered, damaged or full; received data could not be stored.', ['archive unpowered', 'archive full'], [REF.com, REF.rec]],
    ['E-COM-0607', 'front-end hardware cut-out', 'receiver front-end hardware', 'The fixed front-end thermal cut-out removed front-end power. It resets when the front-end has cooled; it is not configurable.', ['software trip disabled while cooling is inadequate', 'cooling lost'], [REF.com, 'THERM-SERVICE §7']],
    ['E-COM-0608', 'reception request not taken', 'comms host controller', 'The reception request reached no installed binding, or the receiving binding refused it. Nothing was scheduled.', ['binding edited or removed', 'ctl.comms not operating'], [REF.com, 'OPS-LANG §11']],
    ['E-COM-0609', 'reception ended without a stored package', 'comms job record', 'The reception program ended, but no complete package record exists in the archive. The request is reported failed.', ['reception program edited so that it never transfers', 'contact ended before the package was complete'], [REF.com]],
    ['E-NET-0404', 'request not taken', 'sector computers host', 'The reconnect or copy request reached no installed binding, or the receiving binding refused it. Nothing was started.', ['binding edited or removed', 'ctl.computers not operating'], [REF.net, 'OPS-LANG §11']],
    ['E-NET-0401', 'path unavailable', 'network supervisor', 'No usable network path exists from this node to the core switch.', ['switch unpowered', 'link damaged'], [REF.net]],
    ['E-NET-0402', 'no physical link', 'network supervisor', 'The requested neighbour is not cabled to this node.', ['wrong node', 'cable absent'], [REF.net]],
    ['E-NET-0403', 'node unpowered', 'network supervisor', 'The node has no supply and cannot switch links.', ['bus unpowered'], [REF.net]],
    ['E-REC-0701', 'record store unreachable', 'record service', 'The store holding a copy is unpowered or has no network path. The copy is not known to be destroyed.', ['store unpowered', 'network path down'], [REF.rec]],
    ['E-REC-0702', 'record copy destroyed', 'record service', 'A stored copy was destroyed or corrupted by damage to its store.', ['physical damage to storage'], [REF.rec]],
    ['E-REC-0703', 'record permanently lost', 'record service', 'Every usable copy of the record has been destroyed.', ['no replica existed', 'all stores damaged'], [REF.rec]],
    ['E-REC-0704', 'copy not possible', 'record service', 'The copy request could not be carried out: source or destination unavailable, or destination full.', ['store unpowered', 'no path', 'capacity'], [REF.rec]],
    ['E-REC-0705', 'copy not found at destination', 'record service', 'The copy program ended, but the destination store holds no intact copy of the record. The request is reported failed; no copy is counted.', ['copy program edited so that it never writes', 'copy program ended before the write'], [REF.rec]],
    ['E-DCK-0807', 'docking request not taken', 'docking host controller', 'The cycle or mission request reached no installed binding, or the receiving binding refused it. Nothing was started.', ['binding edited or removed', 'identical request already running (REPEAT BUSY)', 'ctl.docking not operating'], [REF.dck, 'OPS-LANG §11']],
    ['E-DCK-0801', 'seal fault', 'docking sequencer', 'The vestibule did not hold pressure during the cycle.', ['seal damaged'], [REF.dck]],
    ['E-DCK-0802', 'repressurisation source insufficient', 'docking sequencer', 'The cabin side of the lock cannot supply the gas to repressurise it through the equalisation valve.', ['cabin side depressurised', 'equalisation valve blocked'], [REF.dck]],
    ['E-DCK-0803', 'relative motion not synchronised', 'transfer collar', 'The despun spindle transfer collar is not synchronised with the ring; crossing is refused.', ['collar unpowered', 'collar damaged'], [REF.dck]],
    ['E-DCK-0804', 'mission not possible', 'docking sequencer', 'The mission cannot start or continue: robot unavailable, route obstructed or exterior access closed.', ['airlock pressurised', 'crawler depleted'], [REF.dck, REF.rob]],
    ['E-DCK-0805', 'port state conflict', 'docking sequencer', 'The requested sequence does not apply to the current port state or another sequence is running.', ['already in that state', 'sequence in progress'], [REF.dck]],
    ['E-DCK-0806', 'sequence step failed', 'docking sequencer', 'A hatch, valve or the depress pump did not complete its step of the cycle.', ['interlock hold', 'drive stalled', 'part in manual mode', 'pump stopped or unpowered'], [REF.dck]],
  ];
  for (const [code, title, reporter, semantics, causes, refs] of DIAGS) O.diag.define({ code, owner: 'services', title, reporter, semantics, causes, refs });

  // ------------------------------------------------------------ value types (documentation and validation)
  const TYPES = [
    ['CTL_LINK', 'Control-link module', 'A replaceable module that carries a controller data link through a service connection. Class CL-1 or CL-2; a slot accepts only its documented class.'],
    ['COOLANT', 'Coolant item', 'Coolant make-up cartridge or concentrate. Not an electronic module.'],
    ['MOD_SWAP', 'Module swap operation', 'Handle of a robot module replacement. done: replacement installed and connection checks passed. failed: failure reported.'],
    ['INSPECTION', 'Inspection operation', 'Handle of a robot equipment inspection. done: inspection record written (result.record).'],
    ['RX_STORE', 'Reception archive', 'A record store that can receive comms packages (records.incoming).'],
    ['REC_STORE', 'Record store', 'A physical storage installation holding record copies.'],
    ['RECEPTION', 'Reception operation', 'Handle of a receive request. done: complete package stored. failed: see error; partial data is stored with its fraction.'],
    ['FAB_JOB', 'Fabrication job record', 'A documented fabrication job (inputs, process time, output stock).'],
    ['FAB', 'Fabrication operation', 'Handle of a fabrication order. done: every unit produced and stocked.'],
    ['FAB_KIT', 'Fabrication input kit', 'Pre-made component kit consumed by a fabrication job (for example a link board).'],
    ['FEEDSTOCK', 'Feedstock', 'Bulk fabrication material in kg.'],
    ['PORT_CYCLE', 'Port cycle operation', 'Handle of a docking port or airlock pressure cycle.'],
    ['MISSION', 'Exterior mission operation', 'Handle of a documented exterior robot mission. done: survey record written.'],
    ['RECONNECT', 'Reconnect operation', 'Handle of a network uplink change.'],
    ['REC_COPY', 'Record copy operation', 'Handle of a record copy between stores.'],
    ['EQUIP', 'Equipment reference', 'Any registered equipment or slot id.'],
    ['RECORD', 'Record reference', 'Any record id.'],
    ['SLOT', 'Installation slot', 'SLOT<X> is an installation point accepting modules of type X.'],
    ['STOCK', 'Stock item', 'STOCK<X> is an inventory item of type X. Binding a stock reference does not reserve it.'],
  ];
  for (const [n, title, doc] of TYPES) O.types.define(n, { title, doc, owner: 'services' });

  // ------------------------------------------------------------ interface catalogue
  const P = (type, doc, extra) => Object.assign({ type, required: true, doc }, extra || {});
  O.catalog.define({
    code: 'ROB_SVC', version: 1, title: 'Robot service interface', manual: null, manualRev: 1, owner: 'services',
    doc: 'Service robots perform documented inspection and module replacement on robot-serviceable installations. Work takes real time: travel over the route map, boundary passage, retrieval from stores and the service sequence.',
    members: {
      replace_module: {
        kind: 'op', cap: 'robotics', result: 'OP<MOD_SWAP>',
        params: {
          target: P('SLOT<CTL_LINK>', 'Installation slot whose module will be replaced. Use the slot ID from the equipment drawing or installation record.'),
          replacement: P('STOCK<CTL_LINK>', 'Compatible spare to retrieve from stores and install in that slot. Use the stock ID from the inventory record. Availability and condition must be established from actual observations.'),
        },
        doc: 'Retrieve the replacement from its recorded location, travel to the slot, remove the installed module, install the replacement and run the documented connection checks. The stock item is reserved when the job starts and consumed on installation. The removed module is returned to the stores returns bin.',
        conditions: ['Compatible replacement available in stores.', 'Service route, tools and required supplies available.'],
        completion: 'Replacement installed and documented connection checks passed.',
        flags: { done: 'successful completion reported', failed: 'operation failure reported' },
        errors: ['E-ROB-0201', 'E-ROB-0202', 'E-ROB-0203', 'E-ROB-0204', 'E-ROB-0205', 'E-ROB-0206', 'E-ROB-0207', 'E-ROB-0210', 'E-ROB-0215', 'E-STO-0303'],
        refs: [REF.rob, 'CONTROL-LINK §4.2'],
      },
      inspect_equipment: {
        kind: 'op', cap: 'robotics', result: 'OP<INSPECTION>',
        params: { target: P('EQUIP', 'Equipment or slot to inspect on site. The robot travels to its service location.') },
        doc: 'Travel to the target and record its visible physical condition and that of co-located equipment. The result names the inspection record.',
        completion: 'Inspection record written.', flags: { done: 'inspection recorded', failed: 'operation failure reported' },
        errors: ['E-ROB-0203', 'E-ROB-0205', 'E-ROB-0207', 'E-ROB-0208', 'E-ROB-0210', 'E-ROB-0215'], refs: [REF.rob],
      },
      battery: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Battery state of charge.' },
      location: { kind: 'obs', type: 'TEXT', doc: 'Current route-map position.' },
      job: { kind: 'obs', type: 'TEXT', doc: 'Active job operation id and phase, or idle.' },
      state: { kind: 'obs', type: 'ENUM', values: ['docked', 'idle', 'travelling', 'working', 'waiting', 'depleted', 'damaged'], doc: 'Robot activity state.' },
      queue: { kind: 'obs', type: 'INT', doc: 'Number of queued jobs.' },
      speed_limit: { kind: 'setting', type: 'SPEED', unit: 'm/s', cap: 'robotics', default: '7 m/s', range: [0.1, 8], doc: 'Maximum travel speed on the ring service lanes (hardware 8 m/s). Indoor and exterior segments have lower hardware limits (1.0 and 0.5 m/s; hull crawler 3.5 m/s on hull rails).' },
      REPLACE_MODULE: { kind: 'event', doc: 'Request fired by replace_module after its parameters passed the interface checks. Installed bindings on the robot start the job program (installed: replace_module_job on ctl.robotics); the operation handle reports that program\'s outcome. No binding: the request is refused (E-ROB-0212).', params: { job: P('OP<MOD_SWAP>', 'Handle of the requested replacement.'), target: P('SLOT<CTL_LINK>', 'Slot named in the request.'), replacement: P('STOCK<CTL_LINK>', 'Spare named in the request.') } },
      INSPECT_EQUIPMENT: { kind: 'event', doc: 'Request fired by inspect_equipment. Installed bindings start the job program (installed: inspect_equipment_job on ctl.robotics).', params: { job: P('OP<INSPECTION>', 'Handle of the requested inspection.'), target: P(null, 'Equipment named in the request (an equipment id).') } },
    },
  });
  // Note: §12 primitives of the robots: onboard navigation, drive and tool work; every sequencing, waiting limit and recovery decision is in the job programs.
  const RP = (type, doc, extra) => Object.assign({ type, required: true, doc }, extra || {});
  const RO = (doc, extra) => Object.assign({ required: false, doc }, extra || {});
  O.catalog.define({
    code: 'ROB_DRV', version: 1, title: 'Robot drive and tool primitives', manual: 'IF-ROB-DRV-001', manualRev: 1, owner: 'services',
    doc: 'Low-level commands of a service robot used by its job programs: work-order claim, energy estimate, reservation, travel over the route map, halt, and the tool actions of the documented service sequence. Travel follows the robot\'s physical speed, lift and boundary timing; tool work takes its physical time and draws battery energy.',
    members: {
      claim: { kind: 'op', cap: 'robotics', result: 'OP<ROB_CLAIM>', params: { job: RO('Work order that wants the robot (default: the work order of the calling program).') }, doc: 'done when the robot serves this work order. Claims are granted in order of arrival; a work order keeps the robot until release (or until it has finished and its programs have ended).', errors: ['E-ROB-0213'] },
      release: { kind: 'op', cap: 'robotics', result: 'OP<ROB_CMD>', params: { job: RO('Work order that holds the robot (default: that of the calling program).') }, doc: 'Frees the robot for the next claim.' },
      estimate: { kind: 'op', cap: 'robotics', result: 'OP<ROB_PLAN>', params: { task: RP('ENUM', 'Work to estimate.', { values: ['replace', 'inspect', 'survey', 'travel'] }), item: RO('Stock item collected first (replace).'), target: RO('Work site: slot, equipment or mission route.'), margin: RO('Factor applied to the estimate before comparing with the charge.', { type: 'NUM' }) }, doc: 'Energy for the routes robot → item → site → dock and the documented work time. done: estimate × margin within the battery charge (result kWh, need, battery, estS). failed: E-ROB-0203 or E-ROB-0210.', errors: ['E-ROB-0203', 'E-ROB-0208', 'E-ROB-0210'] },
      reserve: { kind: 'op', cap: 'robotics', result: 'OP<ROB_CMD>', params: { item: RP('STOCK<CTL_LINK>', 'Spare to reserve.'), job: RO('Work order holding the reservation (default: that of the calling program).') }, doc: 'Reserves one unit in the inventory record (visible at Stores terminals). failed: E-ROB-0201.', errors: ['E-ROB-0201', 'E-STO-0301'] },
      unreserve: { kind: 'op', cap: 'robotics', result: 'OP<ROB_CMD>', params: { job: RO('Work order whose open reservations are released (default: that of the calling program).') }, doc: 'Releases reservations of the work order that were not yet collected.' },
      travel: { kind: 'op', cap: 'robotics', result: 'OP<ROB_MOVE>', params: { to: RP(null, 'Destination: a stock item (its recorded location), a slot or equipment (its service location), a mission route, or dock, returns_bin, spare_locker.') }, doc: 'Travel over the route map (DWG-ROBOT-ROUTE-S4). Passage is requested at doors, gates and hatches like any walker; while passage is refused the robot waits (flag blocked, observations blocked_for and blocked_at) and never gives up by itself. A new travel replaces the current one. done: arrived.', flags: { done: 'arrived', blocked: 'waiting at a boundary' }, errors: ['E-ROB-0205', 'E-ROB-0207', 'E-ROB-0208', 'E-ROB-0210', 'E-ROB-0213', 'E-ROB-0214'] },
      halt: { kind: 'op', cap: 'robotics', result: 'OP<ROB_CMD>', params: { reason: RO('Text recorded with the stop.', { type: 'TEXT' }) }, doc: 'Stops the robot where it stands. The interrupted travel fails with E-ROB-0205 when the robot was waiting at a boundary, otherwise E-ROB-0214; interrupted tool work fails with E-ROB-0214 and has no effect.', errors: [] },
      retrieve: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { item: RP('STOCK<CTL_LINK>', 'Item to take from its recorded location (the robot must stand there).') }, doc: 'Takes one unit (25 s). A reservation of the robot\'s work order becomes an allocation. failed: E-STO-0303 when the location holds none (the record is corrected).', errors: ['E-STO-0303', 'E-ROB-0213'] },
      pretest: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { item: RP('STOCK<CTL_LINK>', 'Carried module to test.') }, doc: 'Pre-install test of a carried module (40 s, ROBOT-SERVICE §8.3 step 2). failed: E-ROB-0209; the module stays on the robot.', errors: ['E-ROB-0209', 'E-ROB-0213'] },
      remove_module: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { slot: RP('SLOT<CTL_LINK>', 'Slot at the robot\'s site.') }, doc: 'Isolates the slot and removes the installed module onto the robot (60 s).', errors: ['E-ROB-0204', 'E-ROB-0213'] },
      install_module: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { slot: RP('SLOT<CTL_LINK>', 'Empty slot at the robot\'s site.'), item: RP('STOCK<CTL_LINK>', 'Carried module to install.') }, doc: 'Installs the carried module and restores slot power (80 s); the stock item is consumed.', errors: ['E-ROB-0204', 'E-ROB-0213'] },
      check_link: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { slot: RP('SLOT<CTL_LINK>', 'Slot to test.') }, doc: 'Connection check over the slot to its sector switch (45 s). failed: E-ROB-0206; the module stays installed.', errors: ['E-ROB-0206', 'E-ROB-0213'] },
      restock: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { item: RO('Carried spare (default: the one carried).') }, doc: 'Puts a carried spare back at its recorded location (30 s) and clears its allocation.', errors: ['E-ROB-0213'] },
      deposit_removed: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: {}, doc: 'Leaves carried removed modules in the returns bin (30 s); each becomes a returns stock record with its visible condition.', errors: ['E-ROB-0213'] },
      inspect: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { target: RP('EQUIP', 'Equipment at the robot\'s site.') }, doc: 'On-site inspection (90 s); writes an inspection record of the visible condition of the target and co-located equipment.', errors: ['E-ROB-0204', 'E-ROB-0208', 'E-ROB-0213'] },
      survey: { kind: 'op', cap: 'robotics', result: 'OP<ROB_TOOL>', params: { route: RP('ENUM', 'Mission route whose site the robot stands at.', { values: ['hull_survey_s6', 'hull_survey_s4', 'radiator_survey_b', 'spindle_survey'] }) }, doc: 'Exterior survey with the survey camera (4 min); writes a survey record.', errors: ['E-ROB-0204', 'E-ROB-0213'] },
      report: { kind: 'op', cap: 'robotics', result: 'OP<ROB_CMD>', params: { job: RO('Work order to report (default: that of the calling program).'), outcome: RP('ENUM', 'done or failed.', { values: ['done', 'failed'] }), code: RO('Documented diagnostic code for failed.', { type: 'TEXT' }), detail: RO('Text recorded with a failure.', { type: 'TEXT' }) }, doc: 'Reports the work order outcome on its handle (done carries the job result: slot, module, stock, removed or record, summary). A work order not reported takes the outcome of its program run.' },
      energy: { kind: 'obs', type: 'ENERGY', unit: 'kWh', doc: 'Battery charge.' },
      energy_to_dock: { kind: 'obs', type: 'ENERGY', unit: 'kWh', doc: 'Estimated energy to reach the dock from here (route map and draw figures).' },
      blocked: { kind: 'obs', type: 'BOOL', doc: 'Waiting at a boundary that has not given passage.' },
      blocked_for: { kind: 'obs', type: 'DURATION', unit: 's', doc: 'Time waited at the current boundary (0 when moving or idle).' },
      blocked_at: { kind: 'obs', type: 'TEXT', doc: 'Boundary the robot waits at, or none.' },
      at_dock: { kind: 'obs', type: 'BOOL', doc: 'Standing at its dock.' },
      carrying_spare: { kind: 'obs', type: 'BOOL', doc: 'Carries a spare taken from stores.' },
      carrying_removed: { kind: 'obs', type: 'BOOL', doc: 'Carries a module removed from a slot.' },
      holder: { kind: 'obs', type: 'TEXT', doc: 'Work order that holds the robot, or none.' },
    },
  });
  O.catalog.define({
    code: 'FAB_CTL', version: 1, title: 'Fabrication controller interface', manual: 'IF-FAB-CTL-001', manualRev: 2, owner: 'services',
    doc: 'Runs documented fabrication jobs. Each unit consumes its recorded inputs, feedstock, power, cooling and time, and enters inventory once when finished.',
    members: {
      fabricate: {
        kind: 'op', cap: 'fabrication', result: 'OP<FAB>',
        params: { job: P('FAB_JOB', 'Fabrication job record (fab.jobs.*).'), quantity: P('INT', 'Number of units, 1 to 10.', { range: [1, 10] }) },
        doc: 'Queue a fabrication order. Input kits are reserved when accepted and consumed when each unit starts; feedstock is drawn per unit. Output stock appears at the Fabrication Hall output rack with its QA result.',
        completion: 'All units produced and stocked.', flags: { done: 'all units stocked', failed: 'order failed' },
        errors: ['E-FAB-0501', 'E-FAB-0502', 'E-FAB-0503', 'E-FAB-0504', 'E-FAB-0505', 'E-FAB-0506', 'E-FAB-0509'], refs: [REF.fab],
      },
      feedstock: { kind: 'obs', type: 'MASS', unit: 'kg', doc: 'Feedstock available on the hopper line (all materials).' },
      queue: { kind: 'obs', type: 'INT', doc: 'Orders queued or running.' },
      state: { kind: 'obs', type: 'ENUM', values: ['idle', 'running', 'paused', 'stalled', 'waiting'], doc: 'Fabricator state.' },
      temperature: { kind: 'obs', type: 'TEMPERATURE', unit: 'degC', doc: 'Build chamber temperature.' },
      progress: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Progress of the current unit.' },
      FABRICATE: { kind: 'event', doc: 'Request fired by fabricate. Installed bindings start the order program (installed: fabrication_order on ctl.fabrication).', params: { job: P('OP<FAB>', 'Handle of the requested order.'), record: P('FAB_JOB', 'Job record named in the request.'), quantity: P('INT', 'Units requested.') } },
    },
  });
  O.catalog.define({
    code: 'FAB_DRV', version: 1, title: 'Fabricator primitives', manual: 'IF-FAB-DRV-001', manualRev: 1, owner: 'services',
    doc: 'Low-level commands of fabricator A used by the order program: input reservation, the build of units (process time, power, heat, QA test per unit) and stop. The 55 degC build-chamber limit is a hardware interlock and pauses a unit regardless of program.',
    members: {
      claim: { kind: 'op', cap: 'fabrication', result: 'OP<FAB_CMD>', params: {}, doc: 'done when fabricator A serves the calling program\'s order; orders are served in order of arrival.' },
      release: { kind: 'op', cap: 'fabrication', result: 'OP<FAB_CMD>', params: {}, doc: 'Frees fabricator A for the next order.' },
      reserve_inputs: { kind: 'op', cap: 'fabrication', result: 'OP<FAB_CMD>', params: { record: P('FAB_JOB', 'Job record.'), quantity: P('INT', 'Units.') }, doc: 'Reserves kits and feedstock for the order in the inventory record. failed: E-FAB-0501 (feedstock) or E-FAB-0502 (kit).', errors: ['E-FAB-0501', 'E-FAB-0502', 'E-FAB-0505'] },
      release_inputs: { kind: 'op', cap: 'fabrication', result: 'OP<FAB_CMD>', params: {}, doc: 'Releases the order\'s reservations that were not consumed.' },
      build: { kind: 'op', cap: 'fabrication', result: 'OP<FAB_BUILD>', params: { record: P('FAB_JOB', 'Job record.'), quantity: P('INT', 'Units.'), after_qa_fail: { type: 'ENUM', values: ['stop', 'continue'], required: false, doc: 'stop: a unit that fails QA ends the build (failed E-FAB-0506); continue: build the remaining units and fail at the end.' } }, doc: 'Builds the units one after another: inputs drawn at unit start, power and heat while running, QA test, output stocked at the Fabrication Hall output rack. done: every unit stocked.', errors: ['E-FAB-0501', 'E-FAB-0503', 'E-FAB-0504', 'E-FAB-0506', 'E-FAB-0508'] },
      stop: { kind: 'op', cap: 'fabrication', result: 'OP<FAB_CMD>', params: {}, doc: 'Stops the running build (failed E-FAB-0508); a started unit is abandoned and its consumed inputs are not returned.' },
      building: { kind: 'obs', type: 'BOOL', doc: 'A build is running or paused.' },
    },
  });
  O.catalog.define({
    code: 'STORES', version: 1, title: 'Stores inventory interface', manual: 'IF-STORES-001', manualRev: 1, owner: 'services',
    doc: 'Observation-only view of the inventory system. Inventory is read at Stores terminals without code.',
    members: {
      items: { kind: 'obs', type: 'INT', doc: 'Number of stock records.' },
      reservations: { kind: 'obs', type: 'INT', doc: 'Active reservations and allocations.' },
      last_update: { kind: 'obs', type: 'TEXT', doc: 'Time of the last inventory change.' },
    },
  });
  O.catalog.define({
    code: 'COM_RX', version: 1, title: 'Communications receiver interface', manual: 'IF-COM-RX-001', manualRev: 3, owner: 'services',
    doc: 'Receives packages from a relay during a contact opportunity and writes them to a reception archive. Needs supply, cooling below the software trip (thermal.controller_b high_temp_trip) and the fixed front-end cut-out, dish pointing, the relay band and archive space when the contact is open.',
    members: {
      receive: {
        kind: 'op', cap: 'comms', result: 'OP<RECEPTION>',
        params: { contact: P('OP<OPPORTUNITY>', 'Opportunity handle from COM_PLAN.next_window.'), destination: P('RX_STORE', 'Reception archive for the package (records.incoming).') },
        doc: 'Wait for the opportunity, warm up, point the antenna, lock and transfer at the link rate. A complete package is recorded with its source and time. If the contact ends early, the received part is recorded with its fraction and the operation fails.',
        completion: 'Complete package stored in the destination.', flags: { done: 'complete package stored', failed: 'reception failure reported (see stored fraction)' },
        errors: ['E-COM-0601', 'E-COM-0602', 'E-COM-0603', 'E-COM-0604', 'E-COM-0605', 'E-COM-0606', 'E-COM-0609'], refs: [REF.com],
      },
      temperature: { kind: 'obs', type: 'TEMPERATURE', unit: 'degC', doc: 'Receiver electronics temperature.' },
      lock: { kind: 'obs', type: 'BOOL', doc: 'Signal lock.' },
      pointing_error: { kind: 'obs', type: 'ANGLE', unit: 'deg', doc: 'Antenna pointing error to the current endpoint.' },
      ready: { kind: 'obs', type: 'BOOL', doc: 'Supplied, warmed up and not tripped.' },
      mode: { kind: 'obs', type: 'ENUM', values: ['standby', 'warming', 'active', 'inhibited', 'cut-out', 'unpowered', 'damaged'], doc: 'Receiver mode. inhibited: software trip on thermal.controller_b; cut-out: fixed front-end hardware protection.' },
      link_rate: { kind: 'obs', type: 'DATARATE', unit: 'Mbit/s', doc: 'Current link rate (0 without lock).' },
      received: { kind: 'obs', type: 'DATA', unit: 'MB', doc: 'Data received in the current or last reception.' },
      band: { kind: 'setting', type: 'ENUM', values: ['S', 'X', 'Ka-1', 'Ka-2'], cap: 'comms', default: 'Ka-2', doc: 'Receive band. Receiver B front-end rates S 0.016, X 0.1, Ka-1 0.25, Ka-2 0.6 Mbit/s (never above the relay link capacity); Ka bands need pointing within 0.2 deg. Relay A forward traffic uses Ka-2.' },
      RECEIVE: { kind: 'event', doc: 'Request fired by receive. Installed bindings start the reception program (installed: reception_sequence on ctl.comms).', params: { job: P('OP<RECEPTION>', 'Handle of the requested reception.'), contact: P('OP<OPPORTUNITY>', 'Opportunity named in the request.'), destination: P('RX_STORE', 'Archive named in the request.') } },
      bulk: { kind: 'setting', type: 'ENUM', values: ['off', 'after_essential'], cap: 'comms', default: 'off', doc: 'Requests for optional bulk blocks held at the relay (full-resolution plates). after_essential: a reception with no essential package queued takes a bulk package; an essential package queued meanwhile takes over at the next 0.5 MB block boundary and the bulk package resumes later from its acknowledged blocks. off: bulk is not requested.' },
    },
  });
  O.catalog.define({
    code: 'RX_DRV', version: 1, title: 'Receiver B primitives', manual: 'IF-RX-DRV-001', manualRev: 1, owner: 'services',
    doc: 'Low-level requests of receiver B and dish K1 used by the reception programs. Warm-up (120 s), dish slew (0.5 deg/s), lock, link rate, the software trip on thermal.controller_b and the fixed 58 degC front-end cut-out act on these requests physically.',
    members: {
      front_end: { kind: 'setting', type: 'BOOL', cap: 'comms', default: 'FALSE', doc: 'Front-end power request: TRUE warms the receiver up and holds it ready (3.5 kW into loop B).' },
      dish_track: { kind: 'setting', type: 'BOOL', cap: 'comms', default: 'FALSE', doc: 'TRUE: dish K1 slews to and tracks the relay endpoint; FALSE: it parks and drifts off.' },
      next_package: { kind: 'setting', type: 'TEXT', cap: 'comms', default: 'none', doc: 'Relay offer (offer id) to take at the next 0.5 MB block boundary of the running transfer; the paused package keeps its acknowledged blocks. Cleared when taken; none clears it.' },
      await_contact: { kind: 'op', cap: 'comms', result: 'OP<RX_WAIT>', params: { contact: { type: 'OP<OPPORTUNITY>', required: false, doc: 'Opportunity handle (default: the contact of the calling program\'s reception request).' }, lead: { type: 'DURATION', required: false, doc: 'Complete this long before the predicted opening.' } }, doc: 'done when the contact is open or its predicted opening is within lead; failed E-COM-0601 when it closes or becomes unreachable first.', errors: ['E-COM-0601'] },
      transfer: { kind: 'op', cap: 'comms', result: 'OP<RX_TRANSFER>', params: { contact: { type: 'OP<OPPORTUNITY>', required: false, doc: 'Opportunity handle (default: that of the reception request).' }, destination: { type: 'RX_STORE', required: false, doc: 'Archive (default: that of the reception request).' } }, doc: 'Locks when the contact is open, the front end ready, the dish on the endpoint and the carrier in band; takes relay blocks at the link rate (first the top of the relay queue, later next_package) and stores the package. done: complete package stored; failed: the stored fraction is reported.', errors: ['E-COM-0601', 'E-COM-0602', 'E-COM-0603', 'E-COM-0604', 'E-COM-0605', 'E-COM-0606'] },
      transferring: { kind: 'obs', type: 'BOOL', doc: 'Locked and taking blocks.' },
      package: { kind: 'obs', type: 'TEXT', doc: 'Offer id of the relay offer being taken, or none.' },
      package_rank: { kind: 'obs', type: 'NUM', doc: 'Position of that offer in the relay order (0 is first; 99 none).' },
      relay_top: { kind: 'obs', type: 'TEXT', doc: 'Offer id at the front of the relay order (class, deadline, partial, creation time), or none.' },
      relay_top_rank: { kind: 'obs', type: 'NUM', doc: 'Its position in the relay order (0 when the queue holds an offer, 99 when it is empty).' },
    },
  });
  O.catalog.define({
    code: 'NET_CTL', version: 1, title: 'Network node interface', manual: 'IF-NET-CTL-001', manualRev: 3, owner: 'services',
    doc: 'Backbone switches and host controllers. Reports link state and the current path to the core switch; can move an uplink to a pre-cabled alternate.',
    members: {
      link_status: { kind: 'obs', type: 'ENUM', values: ['up', 'degraded', 'down'], doc: 'up: path to net.core; degraded: path but a cabled neighbour unreachable; down: no path.' },
      path: { kind: 'obs', type: 'TEXT', doc: 'Current path to net.core.' },
      uplink: { kind: 'obs', type: 'TEXT', doc: 'Active uplink neighbour.' },
      reconnect: {
        kind: 'op', cap: 'computers', result: 'OP<RECONNECT>',
        params: { via: P('NET_CTL', 'Pre-cabled neighbour to use as the uplink (see the network drawing).') },
        doc: 'Move this node uplink to a pre-cabled alternate neighbour (30 s). A node without that cable reports E-NET-0402.',
        completion: 'Uplink switched and path verified.', flags: { done: 'uplink switched', failed: 'failure reported' }, errors: ['E-NET-0402', 'E-NET-0403', 'E-NET-0401'], refs: [REF.net],
      },
      RECONNECT: { kind: 'event', doc: 'Request fired by reconnect. Installed bindings start the reconnect program (installed: uplink_reconnect_job on ctl.computers).', params: { job: P('OP<RECONNECT>', 'Handle of the request.'), via: P('NET_CTL', 'Neighbour named in the request.') } },
    },
  });
  O.catalog.define({
    code: 'NET_DRV', version: 1, title: 'Network node primitives', manual: 'IF-NET-DRV-001', manualRev: 1, owner: 'services',
    doc: 'Low-level uplink switch of a host controller with a pre-cabled alternate uplink.',
    members: {
      link_status: { kind: 'obs', type: 'ENUM', values: ['up', 'degraded', 'down'], doc: 'up: path to net.core; degraded: a cabled neighbour unreachable; down: no path.' },
      switch_uplink: { kind: 'op', cap: 'computers', result: 'OP<NET_CMD>', params: { via: P('NET_CTL', 'Pre-cabled neighbour.') }, doc: 'Moves the uplink to the cabled neighbour (30 s). failed: E-NET-0402 (no cable), E-NET-0403 (node unpowered).', errors: ['E-NET-0402', 'E-NET-0403'] },
      report: { kind: 'op', cap: 'computers', result: 'OP<NET_CMD>', params: { outcome: P('ENUM', 'done or failed.', { values: ['done', 'failed'] }), code: { type: 'TEXT', required: false, doc: 'Documented diagnostic code for failed.' }, detail: { type: 'TEXT', required: false, doc: 'Text recorded with a failure.' } }, doc: 'Reports the outcome of the calling program\'s request.' },
    },
  });
  O.catalog.define({
    code: 'CAL_CLK', version: 1, title: 'Ship calendar clock', manual: 'IF-NET-CTL-001', manualRev: 1, owner: 'services',
    doc: 'Ship calendar of the sector computers host (the day index counts D1 as the first expedition day; D206 was a Sunday).',
    members: {
      weekday: { kind: 'obs', type: 'ENUM', values: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], doc: 'Day of the week.' },
      day: { kind: 'obs', type: 'INT', doc: 'Ship calendar day number.' },
    },
  });
  O.catalog.define({
    code: 'REC_STORE', version: 1, title: 'Record store interface', manual: 'IF-NET-CTL-001', manualRev: 1, owner: 'services',
    doc: 'Physical storage holding record copies. Copies replicate to other stores according to the store policy and elapsed time.',
    members: {
      status: { kind: 'obs', type: 'ENUM', values: ['online', 'unpowered', 'degraded', 'destroyed'], doc: 'Store condition.' },
      used: { kind: 'obs', type: 'DATA', unit: 'MB', doc: 'Space used.' },
      capacity: { kind: 'obs', type: 'DATA', unit: 'MB', doc: 'Capacity.' },
      records: { kind: 'obs', type: 'INT', doc: 'Intact record copies held.' },
      copy_record: {
        kind: 'op', cap: 'computers', result: 'OP<REC_COPY>',
        params: { record: P('RECORD', 'Record to copy.'), destination: P('REC_STORE', 'Store that receives the copy.') },
        doc: 'Copy a record held by this store to another store over the network. Takes time proportional to size.',
        completion: 'Copy written.', flags: { done: 'copy written', failed: 'failure reported' }, errors: ['E-REC-0704', 'E-REC-0705'], refs: [REF.rec],
      },
      COPY_RECORD: { kind: 'event', doc: 'Request fired by copy_record. Installed bindings start the copy program (installed: record_copy_job on ctl.computers).', params: { job: P('OP<REC_COPY>', 'Handle of the request.'), record: P('RECORD', 'Record named in the request.'), destination: P('REC_STORE', 'Store named in the request.') } },
    },
  });
  O.catalog.define({
    code: 'REC_DRV', version: 1, title: 'Record store primitives', manual: 'IF-NET-CTL-001', manualRev: 1, owner: 'services',
    doc: 'Low-level copy commands of a record store used by the replication programs (RECORDS §2). Copies need both stores online, a network path between them and space at the destination.',
    members: {
      write_copy: { kind: 'op', cap: 'computers', result: 'OP<REC_COPY>', params: { record: P('RECORD', 'Record held here.'), destination: P('REC_STORE', 'Store that receives the copy.') }, doc: 'Writes one copy over the network (5 s + 0.1 s per MB). failed: E-REC-0704.', errors: ['E-REC-0704'] },
      replicate: { kind: 'op', cap: 'computers', result: 'OP<REC_REPL>', params: { to: P('REC_STORE', 'Destination store.'), min_age: P('DURATION', 'Copy records whose copy here is at least this old.') }, doc: 'Copies every record born during the run that this store holds intact, that is not excluded from replication and has no intact copy at the destination yet. done at once (result copies written, skipped for space or path).', errors: [] },
    },
  });
  O.catalog.define({
    code: 'DCK_CTL', version: 1, title: 'Docking and exterior access interface', manual: 'IF-DCK-CTL-001', manualRev: 1, owner: 'services',
    doc: 'Port and airlock pressure sequences and documented exterior robot missions. Relative motion (spindle collar), pressure, gas reserve, supply and robot availability constrain every sequence.',
    members: {
      cycle: {
        kind: 'op', cap: 'docking', result: 'OP<PORT_CYCLE>',
        params: { port: P('ENUM', 'Port or airlock to cycle.', { values: ['port_a', 'port_b', 'hull_airlock'] }) },
        doc: 'Pressurised → vented: close both hatches, depress pump returns lock air to the cabin down to 10 kPa, vent valve dumps the rest, vacuum hold. Vented → pressurised: outer hatch closed, equalisation valve from the cabin, settling hold. Spindle ports need the transfer collar synchronised.',
        completion: 'Target pressure state reached.', flags: { done: 'state reached', failed: 'failure reported' }, errors: ['E-DCK-0801', 'E-DCK-0802', 'E-DCK-0803', 'E-DCK-0805', 'E-DCK-0806'], refs: [REF.dck],
      },
      mission: {
        kind: 'op', cap: 'docking', result: 'OP<MISSION>',
        params: { route: P('ENUM', 'Documented mission route.', { values: ['hull_survey_s6', 'hull_survey_s4', 'radiator_survey_b', 'spindle_survey'] }) },
        doc: 'Send robots.hull_crawler_c out through the vented hull airlock along the route and record a survey of exposed equipment. The airlock must be vented first.',
        completion: 'Survey record written.', flags: { done: 'survey recorded', failed: 'failure reported' }, errors: ['E-DCK-0803', 'E-DCK-0804', 'E-ROB-0205', 'E-ROB-0207'], refs: [REF.dck, REF.rob],
      },
      port_a: { kind: 'obs', type: 'ENUM', values: ['pressurised', 'vented', 'cycling', 'partial'], doc: 'Spindle port A vestibule state (from its measured pressure; parts bnd.port_a_*).' },
      port_b: { kind: 'obs', type: 'ENUM', values: ['pressurised', 'vented', 'cycling', 'partial'], doc: 'Spindle port B vestibule state (from its measured pressure; parts bnd.port_b_*).' },
      hull_airlock: { kind: 'obs', type: 'ENUM', values: ['pressurised', 'vented', 'cycling', 'partial'], doc: 'Hull Access exterior airlock state (from its measured pressure; parts bnd.hull_door_6_*).' },
      collar_sync: { kind: 'obs', type: 'BOOL', doc: 'Spindle transfer collar synchronised with the ring.' },
      CYCLE: { kind: 'event', doc: 'Request fired by cycle. Installed bindings start the port sequence program (installed: airlock_cycle_job on ctl.docking).', params: { job: P('OP<PORT_CYCLE>', 'Handle of the requested cycle.'), port: P('ENUM', 'Port or airlock named in the request.', { values: ['port_a', 'port_b', 'hull_airlock'] }) } },
      MISSION: { kind: 'event', doc: 'Request fired by mission. Installed bindings start the mission program (installed: hull_mission_job on ctl.docking).', params: { job: P('OP<MISSION>', 'Handle of the requested mission.'), route: P('ENUM', 'Mission route named in the request.', { values: ['hull_survey_s6', 'hull_survey_s4', 'radiator_survey_b', 'spindle_survey'] }) } },
    },
  });
  O.catalog.define({
    code: 'DCK_DRV', version: 1, title: 'Docking sequencer primitives', manual: 'IF-DCK-DRV-001', manualRev: 1, owner: 'services',
    doc: 'Low-level commands of the docking and exterior access sequencer used by the port and mission programs: one lock pressure cycle through the plant airlock sequence, and the spindle transfer collar request.',
    members: {
      lock_cycle: { kind: 'op', cap: 'docking', result: 'OP<LOCK_SEQ>', params: { port: P('ENUM', 'Port or airlock.', { values: ['port_a', 'port_b', 'hull_airlock'] }), to: P('ENUM', 'Target state; opposite = away from the measured state.', { values: ['vented', 'pressurised', 'opposite'] }) }, doc: 'Runs one pressure cycle of the lock (hatches, depress pump, vent or equalisation valve, pressure holds). A spindle port waits while the transfer collar is not synchronised (mechanical crossing interlock). done: target state reached.', errors: ['E-DCK-0801', 'E-DCK-0802', 'E-DCK-0803', 'E-DCK-0804', 'E-DCK-0805', 'E-DCK-0806'] },
      collar_request: { kind: 'setting', type: 'BOOL', cap: 'docking', default: 'FALSE', doc: 'TRUE: the despun transfer collar synchronises with the ring (90 s while supplied) and stays synchronised.' },
      port_a: { kind: 'obs', type: 'ENUM', values: ['pressurised', 'vented', 'cycling', 'partial'], doc: 'Spindle port A vestibule state (measured).' },
      port_b: { kind: 'obs', type: 'ENUM', values: ['pressurised', 'vented', 'cycling', 'partial'], doc: 'Spindle port B vestibule state (measured).' },
      hull_airlock: { kind: 'obs', type: 'ENUM', values: ['pressurised', 'vented', 'cycling', 'partial'], doc: 'Hull Access airlock state (measured).' },
      collar_sync: { kind: 'obs', type: 'BOOL', doc: 'Transfer collar synchronised.' },
    },
  });

  // ------------------------------------------------------------ route map (robot navigation graph)
  // Note: nodes carry arc position s (m) and sector; edges carry kind (track | indoor | ext | lift), length and an optional boundary.
  const NODES = {};
  const EDGES = [];
  const node = (id, s, label, kind, extra) => { NODES[id] = Object.assign({ id, s, sector: sectorOfS(s), label, kind }, extra || {}); };
  const link = (a, b, kind, len, extra) => EDGES.push(Object.assign({ a, b, kind, len }, extra || {}));
  // Note: ring service lanes (DWG-ROBOT-ROUTE-S4): junctions at buildings, the sector 4 robot hatch near the sector 4/5 boundary.
  const TRACK = [
    ['trk.ops', 122, 'Operations Centre lane junction'], ['trk.spoke_a', 0.5 * CL, 'Spoke A lane junction'],
    ['trk.science', segMid(1) - 130, 'Science Wing lane junction'], ['trk.observatory', segMid(1) - 20, 'Observatory lane junction'],
    ['trk.aqua', segMid(2) + 20, 'Aquaponics & Stores lane junction'],
    ['trk.mh1', segMid(3) - 150, 'Machine Hall 1 lane junction'], ['trk.switch', segMid(3) - 50, 'Switchgear lane junction'],
    ['trk.havend', segMid(3) + 70, 'Haven D lane junction'], ['trk.hull4', 64 * CL - 250, 'Sector 4 hull service door junction'],
    ['trk.eclss', segMid(4) - 95, 'ECLSS / Water Recovery lane junction'],
    ['trk.fab', segMid(5) - 120, 'Fabrication Hall lane junction'], ['trk.hull', segMid(5) + 30, 'Hull Access lane junction'],
  ];
  for (const [id, s, label] of TRACK) node(id, s, label, 'track');
  // Note: the ring lane crosses each of the 12 gate arches through its −Y pedestrian leaf (gate i at chunk 4 + 8i, PLANT's boundary model).
  const GATE_LEAF = (i) => 'bnd.gate_' + H.C.GATE_TAGS[i] + '_door_0';
  for (let i = 0; i < 12; i++) node('lane.gate_' + H.C.GATE_TAGS[i], (4 + 8 * i) * CL, 'Gate ' + H.C.GATE_NAMES[i] + ' lane passage (pedestrian leaf −Y)', 'gate', { gate: i });
  const ringLink = (ids, kind) => {
    const l = ids.map((id) => NODES[id]).sort((x, y) => x.s - y.s);
    for (let i = 0; i < l.length; i++) { const x = l[i], y = l[(i + 1) % l.length]; link(x.id, y.id, kind, ((y.s - x.s) + CIRC) % CIRC || CIRC); }
  };
  ringLink(TRACK.map((x) => x[0]).concat(Array.from({ length: 12 }, (_, i) => 'lane.gate_' + H.C.GATE_TAGS[i])), 'track');
  const AQ = NODES['trk.aqua'].s;
  node('stores.aqua', AQ + 15, 'Aquaponics & Stores · consumables shelving', 'locker', { area: 'Aquaponics & Stores' });
  link('trk.aqua', 'stores.aqua', 'indoor', 30);
  const FB = NODES['trk.fab'].s;
  node('bay.fab', FB + 8, 'Fabrication Hall robot bay', 'bay', { area: 'Fabrication Hall', dock: true, bus: 'power.bus.s6' });
  node('lift.r5', FB + 20, 'Service lift R-5 (Fabrication Hall)', 'lift');
  link('bay.fab', 'trk.fab', 'indoor', 25);
  link('bay.fab', 'lift.r5', 'indoor', 20);
  link('lift.r5', 'trk.fab', 'indoor', 20);
  node('fab.output', FB + 14, 'Fabrication Hall · output rack', 'locker', { area: 'Fabrication Hall' });
  link('bay.fab', 'fab.output', 'indoor', 12);
  // Note: Spares Vault · Deck −2 holds lockers A–D (electronics, link modules), cages and the returns bin (STORES-GUIDE §1).
  node('vault.level', FB + 20, 'Spares Vault · Deck −2 (lift R-5 landing)', 'lift', { area: 'Spares Vault · Deck −2' });
  link('lift.r5', 'vault.level', 'lift', 12, { fixed: 30 });
  for (const [L, d] of [['a', 10], ['b', 15], ['c', 20], ['d', 25]]) {
    node('stores.locker_' + L, FB + 20, 'Spares Vault · locker ' + L.toUpperCase(), 'locker', { area: 'Spares Vault · Deck −2' });
    link('vault.level', 'stores.locker_' + L, 'indoor', d);
  }
  node('stores.vault', FB + 20, 'Spares Vault · cages', 'locker', { area: 'Spares Vault · Deck −2' });
  link('vault.level', 'stores.vault', 'indoor', 35);
  node('stores.returns', FB + 20, 'Spares Vault · returns bin', 'locker', { area: 'Spares Vault · Deck −2' });
  link('vault.level', 'stores.returns', 'indoor', 6);
  // Note: sector 4 robot hatch leads to the exterior service conduit that carries comms.service_connection_b and _b2 (DWG-SVC-CONDUIT-S4).
  node('bnd.hull_door_4', NODES['trk.hull4'].s, 'Hull service door 4', 'door');
  link('trk.hull4', 'bnd.hull_door_4', 'indoor', 10);
  // Note: G9: indoor link bay of the Machine Hall 1 thermal controllers (service connections A, C, D); reached from the Machine Hall 1 lane junction.
  node('site.link_bay_mh1', NODES['trk.mh1'].s + 12, 'Machine Hall 1 · controller link bay', 'site', { area: 'Machine Hall 1' });
  link('trk.mh1', 'site.link_bay_mh1', 'indoor', 18);
  const HU = NODES['trk.hull'].s;
  const EXT_S =[segMid(0), segMid(1), segMid(2), NODES['trk.hull4'].s + 10, segMid(4), HU];
  for (let k = 0; k < 6; k++) node('ext.ring.s' + (k + 1), EXT_S[k], 'Exterior lower hull sector ' + (k + 1), 'ext', { exterior: true });
  ringLink([0, 1, 2, 3, 4, 5].map((k) => 'ext.ring.s' + (k + 1)), 'ext');
  link('bnd.hull_door_4', 'ext.ring.s4', 'ext', 10, { boundary: 'bnd.hull_door_4' });
  node('site.service_conduit_s4', NODES['ext.ring.s4'].s + 25, 'Exterior service conduit · sector 4 (slot bay)', 'site', { exterior: true });
  link('ext.ring.s4', 'site.service_conduit_s4', 'ext', 25);
  node('site.radiator_b', NODES['ext.ring.s4'].s + 120, 'Radiator panel group B · lower hull sector 4', 'site', { exterior: true });
  link('ext.ring.s4', 'site.radiator_b', 'ext', 120);
  node('bay.hull', HU + 6, 'Hull Access · robots / cargo airlock', 'bay', { area: 'Hull Access', dock: true, bus: 'power.bus.s6' });
  link('trk.hull', 'bay.hull', 'indoor', 20);
  link('bay.hull', 'ext.ring.s6', 'ext', 12, { airlock: 'hull_airlock', hatch: 'bnd.hull_door_6_outer' });
  node('ext.spindle', HU, 'Despun spindle · docking ports', 'ext', { exterior: true });
  link('ext.ring.s6', 'ext.spindle', 'ext', 240, { collar: true });
  // Note: building junctions for inspection targets inside the ring (room label → route node).
  const ROOM_NODE = [
    [/Operations Centre/i, 'trk.ops'], [/Science/i, 'trk.science'], [/Observatory/i, 'trk.observatory'], [/Aquaponics/i, 'stores.aqua'],
    [/Machine Hall/i, 'trk.mh1'], [/Switchgear|Power Conditioning/i, 'trk.switch'], [/Haven D/i, 'trk.havend'], [/ECLSS|Water Recovery/i, 'trk.eclss'],
    [/Fabrication/i, 'bay.fab'], [/Hull Access/i, 'bay.hull'], [/Spares Vault/i, 'vault.level'], [/Grow Hall|Crop|Garden/i, 'trk.aqua'],
    [/Home Core|Medical|Haven A/i, 'trk.ops'], [/Spoke A/i, 'trk.spoke_a'],
  ];
  const EDGE_SPEED = { track: 8, indoor: 1.0, ext: 0.5, lift: 0.5 };
  function adjacent(n) {
    const out = [];
    for (const e of EDGES) { if (e.a === n) out.push({ e, to: e.b }); else if (e.b === n) out.push({ e, to: e.a }); }
    return out;
  }
  // Note: a lane gate the robot cannot pass on request: leaf held closed (mode closed or leak response), without supply, or jammed; a ΔP interlock hold is waited out.
  function gateImpassable(i) {
    const b = doorBoundary(GATE_LEAF(i));
    if (!b) return false;
    if (b.position >= 0.95) return false;
    return b.mode === 'closed' || !!b.autoClosed || b.powered === false || !!b.jammed || b.operable === false;
  }
  // Note: routes avoid impassable lane gates when another way round the ring exists; otherwise the robot goes and waits at the gate.
  function planRoute(robot, from, to, back) {
    return planRouteX(robot, from, to, true, back) || planRouteX(robot, from, to, false, back);
  }
  // Note: Dijkstra on travel time for a robot profile; with avoid set, the robot may not leave an impassable gate node forward (back = the side it came from).
  function planRouteX(robot, from, to, avoid, back) {
    const def = ROBOTS[robot];
    if (from === to) return [from];
    const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
    for (;;) {
      let best = null, bd = Infinity;
      for (const [n, d] of dist) if (!done.has(n) && d < bd) { best = n; bd = d; }
      if (best === null) return null;
      if (best === to) break;
      done.add(best);
      const gb = avoid && NODES[best] && NODES[best].gate !== undefined && gateImpassable(NODES[best].gate);
      for (const { e, to: o } of adjacent(best)) {
        if (gb && !(best === from && back && o === back)) continue;
        if (!stepAllowed(def, e, best, o)) continue;
        const d = bd + edgeTime(robot, e);
        if (d < (dist.has(o) ? dist.get(o) : Infinity)) { dist.set(o, d); prev.set(o, best); }
      }
    }
    const path = [to];
    for (let c = to; prev.has(c); c = prev.get(c)) path.unshift(prev.get(c));
    return path;
  }
  // Note: the one route-profile rule (planner and route dependencies): exterior edges need a tether, track edges a track drive, exterior-only robots leave their dock only outside.
  function stepAllowed(def, e, from, to) {
    if (e.kind === 'ext' && !def.tools.includes('exterior_tether')) return false;
    if (e.kind === 'track' && !def.track) return false;
    if (def.exteriorOnly && e.kind !== 'ext' && to !== def.dock && from !== def.dock) return false;
    return true;
  }
  // Note: G21.5: every boundary, airlock hatch and lane gate on the route graph with the robots whose profile passes it from their dock (a door node must lead on).
  function routeBoundaries() {
    const reach = (rid) => {
      const def = ROBOTS[rid], seen = new Set([def.dock]), q = [def.dock];
      for (let i = 0; i < q.length; i++) for (const { e, to } of adjacent(q[i])) if (!seen.has(to) && stepAllowed(def, e, q[i], to)) { seen.add(to); q.push(to); }
      return seen;
    };
    const passes = (rid, R, e) => {
      if (!R.has(e.a) || !R.has(e.b) || !stepAllowed(ROBOTS[rid], e, e.a, e.b)) return false;
      // Note: a door node is passed only when the robot can leave it by another edge.
      return [e.a, e.b].every((n) => !NODES[n] || NODES[n].kind !== 'door' || adjacent(n).some((x) => x.e !== e && R.has(x.to) && stepAllowed(ROBOTS[rid], x.e, n, x.to)));
    };
    const R = Object.fromEntries(Object.keys(ROBOTS).map((r) => [r, reach(r)]));
    const out = [];
    for (const e of EDGES) {
      const id = e.boundary || e.hatch;
      if (!id) continue;
      const lock = e.airlock && O.atmo && O.atmo.lockKeys ? O.atmo.lockKeys().map((k) => O.atmo.lock(k)).find((v) => v && O.equip.group('bnd.airlock.' + v.lock).includes(id)) : null;
      out.push({ id, kind: e.boundary ? 'boundary' : 'hatch', edge: [e.a, e.b], airlock: e.airlock || null, lock: lock ? lock.id : null, robots: Object.keys(ROBOTS).filter((r) => passes(r, R[r], e)) });
    }
    for (const n of Object.values(NODES)) if (n.gate !== undefined) out.push({ id: GATE_LEAF(n.gate), kind: 'gate', edge: null, node: n.id, airlock: null, lock: null, robots: Object.keys(ROBOTS).filter((r) => R[r].has(n.id) && adjacent(n.id).filter((x) => R[r].has(x.to) && stepAllowed(ROBOTS[r], x.e, n.id, x.to)).length >= 2) });
    return out;
  }
  function edgeBetween(a, b) { return EDGES.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a)) || null; }
  function edgeSpeed(robot, e) {
    const def = ROBOTS[robot], r = S.robots[robot];
    const hw = e.kind === 'ext' ? def.extSpeed : EDGE_SPEED[e.kind] || 1;
    return Math.max(0.05, Math.min(hw, r ? r.speedLimit : 7));
  }
  function edgeTime(robot, e) { return e.len / edgeSpeed(robot, e) + (e.fixed || 0); }
  function routeTime(robot, path) { let t = 0; for (let i = 0; i + 1 < path.length; i++) t += edgeTime(robot, edgeBetween(path[i], path[i + 1])) + (edgeBetween(path[i], path[i + 1]).boundary ? 25 : 0) + (i > 0 && NODES[path[i]] && NODES[path[i]].gate !== undefined ? 2 : 0); return t; }
  function routeLen(path) { let l = 0; for (let i = 0; i + 1 < path.length; i++) l += edgeBetween(path[i], path[i + 1]).len; return l; }
  // Note: estimated energy to reach the dock from where the robot stands (cached per world time; ROBOT-SERVICE §8.2 draw figures).
  const e2d = new Map();
  function energyToDock(id) {
    const c = e2d.get(id);
    if (c && c.t === now()) return c.v;
    const p = planRoute(id, robotNode(id), ROBOTS[id].dock, S.robots[id].cameFrom);
    const v = p ? estimateKWh(id, [p], 0) : Infinity;
    e2d.set(id, { t: now(), v });
    return v;
  }

  // ------------------------------------------------------------ network backbone and host controllers
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  const SECTOR_ROOM = ['Operations Centre · SECTOR COMPUTERS', 'Science Wing · network room', 'Aquaponics & Stores · network room', 'Machine Hall 1 · network room', 'ECLSS-A · network room', 'Fabrication Hall · network room'];
  // Note: root marks the network root; it joins the registry group 'net.root' that the dependency view reads.
  const NETS = [{ id: 'net.core', label: 'Core network switch', room: 'Operations Centre · SECTOR COMPUTERS', sector: 0, root: true, bus: 'power.bus.s1', kW: 1.2 }];
  for (let k = 0; k < 6; k++) NETS.push({ id: 'net.sector.' + (k + 1), label: 'Sector ' + (k + 1) + ' network switch', room: SECTOR_ROOM[k], sector: k, bus: 'power.bus.s' + (k + 1), kW: 0.6 });
  NETS.push({ id: 'net.garden', label: 'Garden network switch', room: 'Garden · service gallery', sector: null, bus: 'power.bus.garden', kW: 0.4 });
  for (let k = 0; k < 6; k++) NETS.push({ id: 'net.spoke.' + LETTERS[k], label: 'Spoke ' + LETTERS[k] + ' network hub', room: 'Spoke ' + LETTERS[k] + ' Lobby', sector: k, bus: 'power.bus.s' + (k + 1), kW: 0.3 });
  const CTLS = [
    { id: 'ctl.robotics', label: 'Robotics host controller', room: 'Fabrication Hall', sector: 5, up: 'net.sector.6', alt: 'net.spoke.F', subsystem: 'robotics' },
    { id: 'ctl.fabrication', label: 'Fabrication host controller', room: 'Fabrication Hall', sector: 5, up: 'net.sector.6', alt: 'net.spoke.F', subsystem: 'fabrication' },
    { id: 'ctl.comms', label: 'Comms host controller', room: 'Operations Centre · COMMS', sector: 0, up: 'net.sector.1', alt: 'net.core', subsystem: 'comms' },
    { id: 'ctl.computers', label: 'Sector computers host', room: 'Operations Centre · SECTOR COMPUTERS', sector: 0, up: 'net.core', alt: 'net.sector.1', subsystem: 'computers' },
    { id: 'ctl.docking', label: 'Docking host controller', room: 'Hull Access', sector: 5, up: 'net.sector.6', alt: 'net.spoke.F', subsystem: 'docking' },
    { id: 'ctl.ops', label: 'Operations routine host', room: 'Operations Centre · OPERATIONS', sector: 0, up: 'net.core', alt: 'net.sector.1', subsystem: 'routine' },
  ];
  const CABLES = {}; // Note: node id → cabled neighbours (for reconnect and link_status).
  function cable(a, b, extra) {
    (CABLES[a] = CABLES[a] || []).push(b);
    (CABLES[b] = CABLES[b] || []).push(a);
    return O.net.edge(Object.assign({ a, b, kind: 'data' }, extra || {}));
  }
  const nodeUp = (id) => integ(id) > 0.15 && powered(id);
  function netPathText(from) {
    const p = O.net.path(from, 'net.core');
    if (!p) return null;
    const hops = [from];
    let cur = from;
    for (const eid of p) { const e = O.net.edges.find((x) => x.id === eid); if (!e) break; cur = e.a === cur ? e.b : e.a; hops.push(cur); }
    return hops.join(' → ');
  }
  function netRead(id, field) {
    if (field === 'link_status') {
      if (!O.equip.alive(id)) return 'down';
      if (id !== 'net.core' && !O.net.reachable(id, 'net.core')) return 'down';
      const nb = CABLES[id] || [];
      return nb.every((n) => O.net.reachable(id, n)) ? 'up' : 'degraded';
    }
    if (field === 'path') return id === 'net.core' ? 'net.core' : netPathText(id) || 'no path to net.core';
    if (field === 'uplink') { const c = CTLS.find((x) => x.id === id); return c ? (S.standby[id] ? c.alt : c.up) : (CABLES[id] || []).join(', '); }
    if (field === 'weekday') return WEEKDAYS[(((O.clock.dayIndex() - 206) % 7) + 7) % 7];
    if (field === 'day') return O.clock.dayIndex();
    return null;
  }
  function netCall(id, member, args, o, ctx) {
    const via = idOf(args.via);
    const c = CTLS.find((x) => x.id === id);
    if (member === 'reconnect') {
      if (!c || (via !== c.up && via !== c.alt)) return failOp(o, 'E-NET-0402', id, 'no cable from ' + id + ' to ' + via);
      return requestWork(id, 'RECONNECT', o, { via }, ctx);
    }
    if (member === 'switch_uplink') {
      if (!(c && c.foreign ? O.equip.alive(id) : nodeUp(id))) return failOp(o, 'E-NET-0403', id, id + ' has no supply');
      if (!c || (via !== c.up && via !== c.alt)) return failOp(o, 'E-NET-0402', id, 'no cable from ' + id + ' to ' + via);
      O.op.update(o, { status: 'running', note: 'switching uplink to ' + via });
      S.jobs[o.id] = { kind: 'reconnect', id: o.id, dev: id, via, until: now() + 30 };
      return;
    }
    if (member === 'report') return reportJob(id, args, o, ctx);
    return rejectOp(o, 'R-DEV-0009', id, 'unsupported');
  }
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  function defNet(d, extraIfaces) {
    O.equip.add({
      id: d.id, label: d.label, kind: d.id.startsWith('ctl.') ? 'controller' : 'network', subsystem: 'computers',
      location: { area: d.room.split(' · ')[0], room: d.room, sector: d.sector }, interfaces: [{ code: 'NET_CTL', version: 1 }].concat(extraIfaces || []),
      host: 'ctl.computers', manual: null, groups: d.root ? ['net.root'] : [],
      impl: {
        alive: () => nodeUp(d.id),
        read: (f) => O.sample(netRead(d.id, f), d.id, 'good'),
        call: (m, a, o, ctx) => netCall(d.id, m, a, o, ctx),
        damage: (sev, info) => applyDamage(d.id, sev, info),
        inspect: () => ({ uplink: netRead(d.id, 'uplink') }),
      },
    });
  }
  for (const n of NETS) defNet(n);
  for (const c of CTLS) defNet(c, [{ code: 'NET_DRV', version: 1 }].concat(c.id === 'ctl.computers' ? [{ code: 'CAL_CLK', version: 1 }] : []));
  for (let k = 0; k < 6; k++) cable('net.sector.' + (k + 1), 'net.sector.' + (((k + 1) % 6) + 1));
  for (let k = 0; k < 6; k++) { cable('net.spoke.' + LETTERS[k], 'net.sector.' + (k + 1)); cable('net.spoke.' + LETTERS[k], 'net.spoke.' + LETTERS[(k + 1) % 6]); }
  cable('net.core', 'net.sector.1'); cable('net.core', 'net.spoke.A');
  cable('net.garden', 'net.spoke.A'); cable('net.garden', 'net.spoke.D');
  for (const c of CTLS) {
    cable(c.id, c.up, { id: c.id + '~primary', ok: () => !S.standby[c.id] });
    cable(c.id, c.alt, { id: c.id + '~alternate', ok: () => !!S.standby[c.id] });
  }

  // ------------------------------------------------------------ damage application (FLIGHT events and direct calls)
  const damageHooks = {};
  // Note: severity 0..1 reduces integrity once per (equipment, event); returns a short text of the effect.
  function applyDamage(id, sev, info) {
    // Note: FLIGHT passes one hit object {severity, event, …} (contract 19:50); accept both call forms.
    if (sev && typeof sev === 'object') { info = Object.assign({}, sev, info || {}); sev = sev.severity; }
    const ev = (info && (info.event || info.id)) || 'ev@' + now().toFixed(1);
    const hs = (S.hits[id] = S.hits[id] || []);
    if (hs.includes(ev)) return 'already applied';
    hs.push(ev);
    if (damageHooks[id]) return damageHooks[id](sev, info || {}, ev);
    const before = integ(id);
    S.dmg[id] = clamp(before - sevOf(sev), 0, 1);
    return id + ' integrity ' + Math.round(before * 100) + ' → ' + Math.round(S.dmg[id] * 100) + ' %';
  }

  // ------------------------------------------------------------ slots and modules
  const SLOTS = {
    'comms.service_connection_b': {
      label: 'Service connection B (control link, exterior conduit)', accepts: 'CTL_LINK', class: 'CL-2', exposure: 'ext.ring.s4', site: 'site.service_conduit_s4',
      room: 'Exterior service conduit · sector 4', docTerminal: 'doc.thermal', initial: 'mod.link_b', serves: 'thermal.controller_b ↔ net.sector.4',
      controller: 'thermal.controller_b', role: 'main', repairControl: 'comms.receiver_b.repair_button', repairBinding: 'bind.receiver_b_repair_button', legacyBinding: true,
    },
    // Note: backup link of controller B, about 1 m from the main slot in the same conduit bay (design waiver DW-0317-04: one hull pass, no route separation).
    'comms.service_connection_b2': {
      label: 'Service connection B2 (backup control link, exterior conduit)', accepts: 'CTL_LINK', class: 'CL-2', exposure: 'ext.ring.s4', site: 'site.service_conduit_s4',
      room: 'Exterior service conduit · sector 4', docTerminal: 'doc.thermal', initial: 'mod.link_b2', serves: 'thermal.controller_b ↔ net.sector.4 (backup)',
      controller: 'thermal.controller_b', role: 'backup', repairControl: 'comms.receiver_b.repair_backup_button', repairBinding: 'bind.receiver_b2_repair_button', legacyBinding: true,
    },
  };
  const MODULE0 = {
    'mod.link_b': { label: 'Control-link module B (installed)', spec: { class: 'CL-2', model: 'CLM-2 Rev B', connector: 'SC-12' }, slot: 'comms.service_connection_b', installedAt: EPOCH0 - 412 * DAY },
    'mod.link_b2': { label: 'Control-link module B2 (installed, backup)', spec: { class: 'CL-2', model: 'CLM-2 Rev B', connector: 'SC-12' }, slot: 'comms.service_connection_b2', installedAt: EPOCH0 - 412 * DAY },
  };
  // Note: G9: controllers A, C and D each reach their sector switch through one primary plug-in link in the Machine Hall 1 link bay (indoor, no exterior exposure); same slot/module/robot model as B.
  for (const [k, sector] of [['a', 4], ['c', 5], ['d', 6]]) {
    SLOTS['comms.service_connection_' + k] = {
      label: 'Service connection ' + k.toUpperCase() + ' (control link, Machine Hall 1 link bay)', accepts: 'CTL_LINK', class: 'CL-2', exposure: null, area: 'Machine Hall 1', site: 'site.link_bay_mh1',
      room: 'Machine Hall 1 · controller link bay', docTerminal: 'doc.thermal', initial: 'mod.link_' + k, serves: 'thermal.controller_' + k + ' ↔ net.sector.' + sector,
      controller: 'thermal.controller_' + k, role: 'primary', repairControl: 'comms.service_connection_' + k + '.repair_button', repairBinding: 'bind.service_connection_' + k + '_repair_button',
    };
    MODULE0['mod.link_' + k] = { label: 'Control-link module ' + k.toUpperCase() + ' (installed)', spec: { class: 'CL-2', model: 'CLM-2 Rev B', connector: 'SC-12' }, slot: 'comms.service_connection_' + k, installedAt: EPOCH0 - 400 * DAY };
  }
  const modAlive = (m) => { const st = S.modules[m]; return !!st && st.integrity > 0.2 && !st.fault; };
  function registerModule(mid) {
    const st = S.modules[mid];
    if (!st) return;
    const slot = SLOTS[st.slot];
    const e = O.equip.add({
      id: mid, label: st.label || mid, kind: 'module', subsystem: 'robotics', interfaces: [], exposure: slot && st.slot && slotInstalled(st.slot) === mid ? slot.exposure : null,
      location: slot ? { area: slot.area || 'Exterior', room: slot.room } : {}, docTerminal: slot ? slot.docTerminal : null,
      impl: { alive: () => modAlive(mid), damage: (sev, info) => applyDamage(mid, sev, info), inspect: () => ({ slot: st.slot, spec: st.spec.class + ' ' + st.spec.model }) },
    });
    const ent = O.entity.get(mid);
    if (ent && !ent.types.includes('CTL_LINK')) ent.types.push('CTL_LINK', 'MODULE');
    damageHooks[mid] = (sev, info, ev) => {
      const s2 = S.modules[mid];
      const before = s2.integrity;
      s2.integrity = clamp(before - sevOf(sev), 0, 1);
      if (st.slot) { const sl = S.slots[st.slot]; if (sl) sl.history.push({ t: now(), event: 'damage ' + ev + ' · module integrity ' + Math.round(s2.integrity * 100) + ' %', module: mid }); }
      return mid + (s2.integrity <= 0.2 ? ' destroyed' : ' damaged') + ' (integrity ' + Math.round(s2.integrity * 100) + ' %)';
    };
    return e;
  }
  const slotInstalled = (sid) => (S.slots[sid] ? S.slots[sid].installed : null);
  // Note: short work label from role and loop (controller id suffix), generated for every slot: "Loop B main-link", "Loop A link".
  const slotWorkLabel = (d) => {
    const m = /_([a-z0-9]+)$/i.exec(d.controller || '');
    return (m ? 'Loop ' + m[1].toUpperCase() + ' ' : '') + (d.role === 'main' ? 'main-link' : d.role === 'backup' ? 'backup-link' : 'link');
  };
  function registerSlot(sid) {
    const d = SLOTS[sid];
    O.equip.add({
      id: sid, label: d.label, workLabel: d.workLabel || slotWorkLabel(d), kind: 'slot', subsystem: 'robotics', interfaces: [], exposure: d.exposure,
      location: { area: d.area || 'Exterior', room: d.room, sector: 3 }, docTerminal: d.docTerminal,
      impl: {
        alive: () => { const m = slotInstalled(sid); return !!m && modAlive(m); },
        damage: (sev, info) => { const m = slotInstalled(sid); return m ? applyDamage(m, sev, info) : 'slot empty'; },
        inspect: () => {
          const m = slotInstalled(sid), st = m && S.modules[m];
          const last = S.slots[sid].history.filter((h) => /install/.test(h.event)).slice(-1)[0];
          return { accepts: 'SLOT<' + d.accepts + '> class ' + d.class, installed: m ? m + ' (' + (st ? st.spec.model : '?') + ')' : 'none recorded', installation_record: last ? last.event + ' · ' + fmtT(last.t) : 'factory installation' };
        },
      },
    });
    const ent = O.entity.get(sid);
    if (ent && !ent.types.includes('SLOT<' + d.accepts + '>')) ent.types.push('SLOT<' + d.accepts + '>', 'SLOT');
  }

  // ------------------------------------------------------------ stores inventory
  const LOC = {
    A: { store: 'Spares Vault · Deck −2', where: 'locker A', node: 'stores.locker_a' }, B: { store: 'Spares Vault · Deck −2', where: 'locker B', node: 'stores.locker_b' },
    C: { store: 'Spares Vault · Deck −2', where: 'locker C', node: 'stores.locker_c' }, D: { store: 'Spares Vault · Deck −2', where: 'locker D', node: 'stores.locker_d' },
    V: { store: 'Spares Vault · Deck −2', where: 'cages', node: 'stores.vault' }, R: { store: 'Spares Vault · Deck −2', where: 'returns bin', node: 'stores.returns' },
    Q: { store: 'Aquaponics & Stores', where: 'consumables shelving', node: 'stores.aqua' }, F: { store: 'Fabrication Hall', where: 'output rack', node: 'fab.output' },
  };
  // Note: ship-calendar time (day D, hh:mm) as world seconds against the live epoch; the run starts D214 10:04:59.
  const atD = (day, h = 12, m = 0) => (day - O.clock.epochDay) * DAY + (h - O.clock.epochHour) * 3600 + m * 60;
  const AUDIT = [atD(172, 15, 0), 'counted', 'vault audit D172 (O. Walsh)', ''];
  // Note: [id, name, model, category, type, loc, qty, unit, spec, condition [[t, result, source, note]], hidden?]
  const STOCK_DEFS = [
    ['stores.service_link_module_b', 'Control-link module · service connection B spare', 'CLM-2 Rev C', 'control link modules', 'CTL_LINK', 'B', 1, 'ea', { class: 'CL-2', connector: 'SC-12', for: 'comms.service_connection_b or comms.service_connection_b2 (CONTROL-LINK §4.2)' }, [[atD(188, 14, 20), 'test passed', 'bench test · Fabrication Hall (T. Varga) · WO-3350', 'loopback and link training at 25 degC']]],
    ['stores.locker_c.link_09', 'Control-link module', 'CLM-2 Rev B', 'control link modules', 'CTL_LINK', 'C', 1, 'ea', { class: 'CL-2', connector: 'SC-12' }, [[atD(97, 9, 40), 'pass (recorded)', 'receiving inspection record · pre-retrofit batch', 'no link test recorded since'], AUDIT]],
    ['stores.locker_a.link_03', 'Control-link module', 'CLM-2 Rev B', 'control link modules', 'CTL_LINK', 'A', 1, 'ea', { class: 'CL-2', connector: 'SC-12' }, [[atD(90, 11, 5), 'pass (recorded)', 'receiving inspection record', '']], { missing: true }],
    ['stores.locker_d.link_11', 'Control-link module', 'CLM-2 Rev A', 'control link modules', 'CTL_LINK', 'D', 1, 'ea', { class: 'CL-2', connector: 'SC-12' }, [[atD(102, 16, 0), 'pass (recorded)', 'receiving inspection record', ''], [atD(172, 15, 30), 'connector reseated', 'vault audit D172 (O. Walsh)', 'no test after reseating']], { latentFault: true }],
    ['stores.link_module_cl1_04', 'Control-link module, legacy', 'CLM-1', 'control link modules', 'CTL_LINK', 'D', 2, 'ea', { class: 'CL-1', connector: 'SC-12 (CL-1 keyed)' }, [[atD(60, 10, 0), 'test passed', 'receiving inspection record', 'pre-retrofit slots only']]],
    ['stores.vault.link_cl2_spare', 'Control-link module (cage spare)', 'CLM-2 Rev C', 'control link modules', 'CTL_LINK', 'V', 1, 'ea', { class: 'CL-2', connector: 'SC-12' }, [[atD(150, 13, 0), 'test passed', 'bench test · Fabrication Hall QA', 'stored in the exterior-rated cage']]],
    ['stores.kit.link_board_cl2', 'CL-2 link board kit (fabrication input)', 'LBK-2', 'fabrication kits', 'FAB_KIT', 'V', 3, 'ea', { for: 'fab.jobs.link_module_cl2' }, [[atD(120), 'sealed', 'receiving inspection record', 'ESD bags intact'], AUDIT]],
    ['stores.coolant_cartridge_4', 'Coolant make-up cartridge 4 L', 'CMC-4', 'coolant', 'COOLANT', 'B', 3, 'ea', { volume: '4 L', fluid: 'propylene glycol 40 %' }, [[atD(130), 'sealed', 'receiving inspection record', ''], AUDIT]],
    ['stores.vault.coolant_concentrate', 'Coolant concentrate', 'PG-100', 'coolant', 'COOLANT', 'V', 24, 'L', { fluid: 'propylene glycol' }, [[atD(110), 'sealed', 'receiving inspection record', ''], AUDIT]],
    ['stores.locker_a.network_switch_card', 'Network switch line card', 'NSC-24', 'computers', 'NET_CARD', 'A', 2, 'ea', { ports: 24 }, [[atD(90), 'test passed', 'bench test · Fabrication Hall QA', '']]],
    ['stores.locker_a.terminal_display_unit', 'Terminal display unit', 'TDU-15', 'computers', 'DISPLAY', 'A', 1, 'ea', {}, [[atD(90), 'test passed', 'bench test · Fabrication Hall QA', '']]],
    ['stores.locker_b.pump_impeller_b', 'Pump impeller, loop B pump', 'PI-B40', 'thermal', 'PUMP_PART', 'B', 1, 'ea', { fits: 'thermal.pump_b' }, [[atD(140), 'inspected', 'receiving inspection record', ''], AUDIT]],
    ['stores.locker_b.radiator_patch_plate', 'Radiator patch plate', 'RP-300', 'thermal', 'PATCH', 'B', 2, 'ea', { size: '300 × 300 mm' }, [[atD(140), 'inspected', 'receiving inspection record', 'needs a robot profile with patching tools (THERM-SERVICE §5)'], AUDIT]],
    ['stores.locker_c.led_driver_gh', 'Grow-light LED driver', 'LD-600', 'lighting', 'LED_DRIVER', 'C', 5, 'ea', { power: '600 W' }, [[atD(160), 'test passed', 'bench test · Fabrication Hall QA', ''], AUDIT]],
    ['stores.locker_c.sensor_temp_pt100', 'Temperature sensor Pt100', 'PT100-A', 'instrumentation', 'SENSOR', 'C', 8, 'ea', {}, [[atD(100), 'calibrated', 'calibration record', ''], AUDIT]],
    ['stores.locker_d.pressure_transducer', 'Pressure transducer 0–120 kPa', 'PX-120', 'instrumentation', 'SENSOR', 'D', 3, 'ea', {}, [[atD(100), 'calibrated', 'calibration record', ''], AUDIT]],
    ['stores.locker_d.dosimeter_badge', 'Dosimeter badge', 'DB-3', 'radiation', 'DOSIMETER', 'D', 30, 'ea', {}, [AUDIT]],
    ['stores.vault.robot_battery_pack', 'Robot battery pack 2.4 kWh', 'RBP-24', 'robotics', 'BATTERY', 'V', 2, 'ea', { capacity: '2.4 kWh' }, [[atD(160), 'charged 60 %', 'storage charge log', '']]],
    ['stores.vault.robot_tool_head_th3', 'Robot tool head TH-3', 'TH-3', 'robotics', 'ROBOT_PART', 'V', 1, 'ea', {}, [[atD(80), 'test passed', 'bench test · Fabrication Hall QA', ''], AUDIT]],
    ['stores.vault.robot_track_wheel', 'Robot lane wheel', 'RTW-2', 'robotics', 'ROBOT_PART', 'V', 6, 'ea', {}, [AUDIT]],
    ['stores.vault.gimbal_motor_k1', 'Mast dish gimbal motor', 'GM-K1', 'comms', 'GIMBAL_MOTOR', 'V', 1, 'ea', { fits: 'comms.dish_k1' }, [[atD(70), 'test passed', 'bench test · Fabrication Hall QA', ''], AUDIT]],
    ['stores.vault.rx_front_end_a', 'Receiver front-end (receiver A)', 'RFE-K2', 'comms', 'RX_FRONT_END', 'V', 0, 'ea', { band: 'Ka-2' }, [[atD(177, 9, 0), 'on order', 'fab queue request (never started)', 'receiver A front-end fault D177']]],
    ['stores.vault.storage_blade_4tb', 'Storage blade 4 TB', 'SB-4T', 'computers', 'STORAGE_BLADE', 'V', 4, 'ea', { capacity: '4 TB' }, [[atD(60), 'test passed', 'bench test · Fabrication Hall QA', ''], AUDIT]],
    ['stores.vault.breaker_cartridge', 'Breaker cartridge 250 A', 'BC-250', 'electrical', 'BREAKER', 'V', 2, 'ea', {}, [[atD(60), 'test passed', 'bench test · Fabrication Hall QA', ''], AUDIT]],
    ['stores.vault.docking_seal_ring', 'Docking port seal ring', 'DSR-1', 'docking', 'SEAL_RING', 'V', 1, 'ea', { fits: 'port_a, port_b' }, [[atD(20), 'inspected', 'receiving inspection record', ''], AUDIT]],
    ['stores.vault.hull_patch_kit', 'Hull patch kit', 'HPK-2', 'structure', 'PATCH', 'V', 3, 'ea', {}, [AUDIT]],
    ['stores.vault.cable_harness_sc12', 'SC-12 cable harness', 'CH-SC12', 'electrical', 'HARNESS', 'V', 4, 'ea', {}, [[atD(120), 'continuity passed', 'bench test · Fabrication Hall QA', ''], AUDIT]],
    ['stores.feed.polymer_pa12', 'Feedstock PA12 polymer', 'PA12-F', 'feedstock', 'FEEDSTOCK', 'V', 42, 'kg', { material: 'polyamide 12' }, [[atD(208, 8, 0), 'weighed', 'hopper line scale', '']]],
    ['stores.feed.aluminium_wire', 'Feedstock aluminium wire', 'AL-W16', 'feedstock', 'FEEDSTOCK', 'V', 18, 'kg', { material: 'Al 4043' }, [[atD(208, 8, 0), 'weighed', 'hopper line scale', '']]],
    ['stores.feed.steel_powder', 'Feedstock steel powder', 'SS316-P', 'feedstock', 'FEEDSTOCK', 'V', 9, 'kg', { material: 'SS316L' }, [[atD(208, 8, 0), 'weighed', 'hopper line scale', '']]],
    ['stores.aqua.hepa_filter', 'HEPA filter element', 'HF-610', 'air treatment', 'FILTER', 'Q', 6, 'ea', { size: '610 × 305 mm' }, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.co2_sorbent_cartridge', 'CO2 sorbent cartridge', 'SB-13X', 'air treatment', 'SORBENT', 'Q', 4, 'ea', { sorbent: 'zeolite 13X' }, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.seal_kit_door', 'Door seal kit', 'DS-2', 'boundaries', 'SEAL_KIT', 'Q', 3, 'ea', { fits: 'pedestrian leaves, gate membranes' }, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.o2_candle', 'Oxygen candle (emergency)', 'SCOG-6', 'emergency', 'O2_CANDLE', 'Q', 6, 'ea', { yield: '600 L O2' }, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.eva_glove_pair', 'EVA glove pair', 'EG-M', 'EVA', 'EVA_PART', 'Q', 2, 'pair', { size: 'M' }, [[atD(200), 'counted', 'stores audit (Aquaponics)', ''], [atD(209, 18, 40), 'issued 2 pairs', 'stores sign-out log', 'signed out; not returned']]],
    ['stores.aqua.fuse_cartridge_40a', 'Fuse cartridge 40 A', 'FC-40', 'electrical', 'FUSE', 'Q', 12, 'ea', {}, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.thermal_paste', 'Thermal interface compound', 'TIC-5', 'thermal', 'CONSUMABLE', 'Q', 3, 'tube', {}, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.irrigation_valve', 'Irrigation solenoid valve', 'IV-25', 'water', 'VALVE', 'Q', 4, 'ea', { size: 'DN25' }, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.misting_nozzle_set', 'Misting nozzle set', 'MN-12', 'water', 'NOZZLE', 'Q', 10, 'set', {}, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.seed_tray_set', 'Seed tray set', 'ST-40', 'garden', 'GARDEN_SUPPLY', 'Q', 20, 'set', {}, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.nutrient_concentrate', 'Hydroponic nutrient concentrate', 'NC-A/B', 'garden', 'GARDEN_SUPPLY', 'Q', 16, 'L', {}, [[atD(200), 'counted', 'stores audit (Aquaponics)', '']]],
    ['stores.aqua.medical_consumables_kit', 'Medical consumables kit', 'MCK-1', 'medical', 'MEDICAL', 'Q', 5, 'ea', {}, [[atD(200), 'counted', 'stores audit (Aquaponics)', ''], [atD(208, 16, 30), 'issued 1', 'stores sign-out log', 'to Medical Centre']]],
  ];
  const STOCK = {}; // Note: static definition by id; dynamic items keep their definition in S.stock[id].def.
  function stockDef(id) { return STOCK[id] || (S.stock[id] && S.stock[id].def) || null; }
  function defineStockStatic() {
    for (const [id, name, model, category, type, loc, qty, unit, spec, cond, hidden] of STOCK_DEFS) {
      STOCK[id] = { id, name, model, category, types: ['STOCK<' + type + '>', 'STOCK'], type, loc, qty0: qty, unit, spec, cond0: cond.map(([t, result, source, note]) => ({ t, result, source, note })), hidden0: hidden || {} };
    }
  }
  defineStockStatic();
  function freshStockState(id) { const d = STOCK[id]; return { qty: d.qty0, loc: d.loc, reservations: [], condition: d.cond0.map((c) => Object.assign({}, c)), installed: [], history: [], hidden: Object.assign({}, d.hidden0) }; }
  function registerStockEntity(id) { const d = stockDef(id); if (d) O.entity.add(id, 'stock', d.types.slice(), { id, alive: () => true }); }
  function addDynamicStock(def, qty, loc, cond) {
    S.stock[def.id] = { def, qty, loc, reservations: [], condition: cond ? [cond] : [], installed: [], history: [{ t: now(), event: 'stock record created' }], hidden: {} };
    registerStockEntity(def.id);
    stockChanged();
    return S.stock[def.id];
  }
  let lastStockChange = 0;
  function stockChanged() { lastStockChange = now(); H.events.emit('ops-stores', { t: now() }); }
  const reservedQty = (st) => st.reservations.filter((r) => r.state === 'reserved').reduce((a, r) => a + r.qty, 0);
  function reserve(id, qty, job, by) {
    const st = S.stock[id];
    if (!st) return false;
    if (st.qty - reservedQty(st) < qty) return false;
    st.reservations.push({ job, qty, by, t: now(), state: 'reserved' });
    st.history.push({ t: now(), event: 'reserved ' + qty + ' for ' + job + ' (' + by + ')' });
    stockChanged();
    return true;
  }
  function release(id, job, why) {
    const st = S.stock[id];
    if (!st) return;
    const n = st.reservations.length;
    st.reservations = st.reservations.filter((r) => !(r.job === job && r.state === 'reserved'));
    if (st.reservations.length !== n) { st.history.push({ t: now(), event: 'reservation for ' + job + ' released' + (why ? ' · ' + why : '') }); stockChanged(); }
  }
  function locText(st) { const L = LOC[st.loc]; return L ? L.store + ' · ' + L.where : String(st.loc); }
  function itemView(id) {
    const d = stockDef(id), st = S.stock[id];
    if (!d || !st) return null;
    const L = LOC[st.loc];
    let access = null;
    try { if (O.world && typeof O.world.areaPowered === 'function' && L) { const area = L.node === 'stores.aqua' ? 'ring.s3' : 'ring.s6'; access = 'area supply ' + (O.world.areaPowered(area) ? 'on' : 'off') + ' (' + area + ') · reachability not verified by the record'; } } catch (e) { access = null; }
    // Note: H4a: consultation terminal and locker are separate facts; a test or count entry is a record, never a fresh physical count.
    const consultId = L ? (L.store.startsWith('Aquaponics') ? 'term.stores' : L.store.startsWith('Spares Vault') ? 'term.stores.vault' : null) : null;
    const consultT = consultId && O.term && O.term.get ? O.term.get(consultId) : null;
    const entry = (c) => (c ? { t: c.t, when: fmtT(c.t), result: c.result, source: c.source, note: c.note || '', kind: 'record' } : null);
    const tests = st.condition.filter((c) => /test|pass|fail|connection check|calibrat|inspect|continuity/i.test(c.result) && !/not found/i.test(c.result));
    const counts = st.condition.filter((c) => /^counted$|physical count|not found/i.test(c.result));
    return {
      consult: consultId ? { terminal: consultId, label: consultT && consultT.label ? consultT.label : consultId } : null,
      lockerLabel: L ? L.where : String(st.loc), store: L ? L.store : null,
      compatibility: { types: d.types.filter((t) => t !== 'STOCK'), class: d.spec.class || null, connector: d.spec.connector || null, model: d.model, for: d.spec.for || null },
      recordNote: 'Recorded quantity and test result are inventory records, not a fresh physical count.',
      lastTest: entry(tests[tests.length - 1]), lastCount: entry(counts[counts.length - 1]),
      retrievalFailures: (st.retrievalFailures || []).map((f) => ({ op: f.op, job: f.job, robot: f.robot, t: f.t, when: fmtT(f.t), requested: f.requested, recordedBefore: f.recordedBefore, correctedTo: f.correctedTo, text: 'retrieval of ' + f.requested + ' failed · recorded ' + f.recordedBefore + ' · corrected to ' + f.correctedTo + ' · ' + (f.job || f.op) })),
      id, name: d.name, model: d.model, category: d.category, spec: Object.assign({}, d.spec), types: d.types.filter((t) => t !== 'STOCK'),
      qty: st.qty, unit: d.unit, location: locText(st), locker: st.loc,
      available: st.qty - reservedQty(st),
      reservation: st.reservations.map((r) => ({ job: r.job, qty: r.qty, by: r.by, t: r.t, state: r.state, text: (r.state === 'reserved' ? 'reserved for ' : 'allocated to ') + r.job + ' · ' + r.by + ' · ' + fmtT(r.t) })),
      condition: st.condition.map((c) => ({ t: c.t, result: c.result, source: c.source, note: c.note || '', when: fmtT(c.t) })),
      lastCondition: st.condition.length ? st.condition[st.condition.length - 1] : null,
      installed: st.installed.map((x) => Object.assign({}, x)), history: st.history.slice(-20), access,
      source: 'inventory record · last change ' + fmtT(st.history.length ? st.history[st.history.length - 1].t : 0),
    };
  }
  O.stores = {
    // Note: read-only search by stock id, name, model or category; never reserves or starts work.
    search(q) {
      const toks = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
      const out = [];
      for (const id of Object.keys(S.stock)) {
        const d = stockDef(id);
        if (!d) continue;
        const hay = (id + ' ' + d.name + ' ' + d.model + ' ' + d.category + ' ' + d.types.join(' ') + ' ' + JSON.stringify(d.spec)).toLowerCase();
        // Note: H4a: hyphen/space-insensitive second form so "cl2", "cl-2", "control link" and "link module" all match.
        const flat = hay.replace(/[-_\s]/g, '');
        if (toks.every((t) => hay.includes(t) || flat.includes(t.replace(/[-_]/g, '')))) out.push(itemView(id));
      }
      return out.sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
    },
    item: (id) => itemView(id),
    list: () => O.stores.search(''),
    categories: () => [...new Set(Object.keys(S.stock).map((id) => stockDef(id)).filter(Boolean).map((d) => d.category))].sort(),
    lockers: () => Object.entries(LOC).map(([k, L]) => ({ id: k, label: L.store + ' · ' + L.where, node: L.node, items: Object.keys(S.stock).filter((id) => S.stock[id].loc === k && S.stock[id].qty > 0).length })),
    lastChange: () => lastStockChange,
    // Note: whether a terminal node currently reaches the inventory system (a Stores view can still show its last copy, marked with its age).
    reachable: (fromNode) => O.equip.alive('stores.main') && (!fromNode || O.net.reachable(fromNode, 'stores.main')),
  };
  O.equip.add({
    id: 'stores.main', label: 'Stores inventory system', kind: 'system', subsystem: 'fabrication', interfaces: [{ code: 'STORES', version: 1 }],
    location: { area: 'Aquaponics & Stores', room: 'Aquaponics & Stores', sector: 2 }, host: 'ctl.fabrication',
    impl: {
      alive: () => nodeUp('stores.main'),
      read(f) {
        if (f === 'items') return O.sample(Object.keys(S.stock).length, 'stores.main');
        if (f === 'reservations') return O.sample(Object.values(S.stock).reduce((a, s) => a + s.reservations.length, 0), 'stores.main');
        if (f === 'last_update') return O.sample(fmtT(lastStockChange), 'stores.main');
        return null;
      },
      damage: (sev, info) => applyDamage('stores.main', sev, info),
    },
  });
  cable('stores.main', 'net.sector.3');

  // ------------------------------------------------------------ robots
  const ROBOTS = {
    'robots.service_unit_a': { label: 'Service unit A', dock: 'bay.fab', tools: ['TH-3', 'inspection_kit', 'exterior_tether'], capKWh: 2.4, soc0: 0.86, track: true, extSpeed: 0.5, bus: 'power.bus.s6', room: 'Fabrication Hall' },
    'robots.service_unit_b': { label: 'Service unit B', dock: 'bay.fab', tools: ['TH-3', 'inspection_kit'], capKWh: 2.4, soc0: 0.64, track: true, extSpeed: 0.5, bus: 'power.bus.s6', room: 'Fabrication Hall', note: 'exterior tether removed for repair (no exterior work)' },
    'robots.hull_crawler_c': { label: 'Hull crawler C', dock: 'bay.hull', tools: ['inspection_kit', 'exterior_tether', 'survey_camera'], capKWh: 4.0, soc0: 0.92, track: false, extSpeed: 3.5, bus: 'power.bus.s6', room: 'Hull Access', exteriorOnly: true },
  };
  // Note: draw in kW; a full 2.4 kWh battery supports about 90 min of mixed travel and work (ROBOT-SERVICE §8.2).
  const DRAW = { track: 1.6, indoor: 1.2, lift: 0.5, ext: 1.8, work: 1.4, idle: 0.05 };
  const WORK = { retrieve: 25, pretest: 40, prepare: 60, install: 80, check: 45, inspect: 90, survey: 240, deposit: 30, restock: 30 };
  // Note: DMG-SIM: robot masses (service unit with TH-3 head and 2.4 kWh pack, hull crawler) and the route map's approach speed at leaves and doors.
  const ROBOT_KG = { 'robots.service_unit_a': 250, 'robots.service_unit_b': 250, 'robots.hull_crawler_c': 90 };
  const GATE_APPROACH = 3;
  const sensorsOk = (r) => (r.sensors === undefined ? 1 : r.sensors) >= 0.5;
  // Note: DMG-SIM: with failed obstacle sensors the robot does not see that a leaf stayed shut and strikes it (blunt impact through H.ops.damage); returns true on a strike.
  function sensorCollide(id, j, bid, b) {
    const r = S.robots[id];
    if (sensorsOk(r) || !b || b.position >= 0.9 || r.struck === bid) return false;
    r.struck = bid;
    const v = Math.min(r.speedLimit || 7, GATE_APPROACH), E = 0.5 * (ROBOT_KG[id] || 200) * v * v;
    let eff = '';
    // Note: contact point: the leaf face on the approach side at bumper height (0.35 m), bumper 0.45 m wide at the leaf joint.
    const gm = /^bnd\.gate_([a-f][12])_door_(\d)$/.exec(bid);
    let pos = null;
    if (gm) {
      const Rf = H.C.R_FLOOR, gs = H.C.GATE_THETA[H.C.GATE_TAGS.indexOf(gm[1])] * Rf, from = NODES[r.cameFrom];
      const ds = from ? ((((from.s - gs) % CIRC) + CIRC * 1.5) % CIRC) - CIRC / 2 : -1;
      const th = (gs + (ds < 0 ? -0.4 : 0.4)) / Rf, rho = Rf - 0.35;
      pos = [rho * Math.cos(th), [-45, 0, 45][+gm[2]], rho * Math.sin(th)];
    }
    try { if (O.damage && typeof O.damage.apply === 'function') eff = O.damage.apply(bid, { mechanism: 'blunt', energyJ: E, source: id, machinery: true, contactM: 0.45, pos, t: now() }).effects.join('; '); } catch (e) { H.error('services: robot collision', e); }
    r.integrity = clamp(r.integrity - E / 2e4, 0, 1);
    r.sensors = Math.max(0, (r.sensors === undefined ? 1 : r.sensors) - 0.2);
    raise('E-ROB-0211', O.op.get(j.id), id, id + ' struck ' + bid + ' at ' + v.toFixed(1) + ' m/s (' + Math.round(E) + ' J): obstacle sensors ' + Math.round(100 * (r.sensors || 0)) + ' %' + (eff ? ' · ' + eff : ''));
    return true;
  }
  function freshRobot(id) { const d = ROBOTS[id]; return { node: d.dock, edge: null, battery: d.capKWh * d.soc0, integrity: 1, holder: null, claims: [], move: null, task: null, lastRun: null, cargo: [], speedLimit: 7, state: 'docked', lastMove: 0 }; }
  const robotNode = (id) => { const r = S.robots[id]; return r.edge ? (r.edge.pos < r.edge.len / 2 ? r.edge.from : r.edge.to) : r.node; };
  const robotSector = (id) => { const n = NODES[robotNode(id)]; return n ? n.sector : -1; };
  const robotAlive = (id) => { const r = S.robots[id]; return !!r && r.integrity > 0.1 && r.battery > 0.001; };
  // Note: arc position (m, 30-ring.js s) for renderers; interpolated along the current edge.
  function robotArcS(id) {
    const r = S.robots[id];
    if (!r.edge) return NODES[r.node] ? NODES[r.node].s : null;
    const a = NODES[r.edge.from].s, b = NODES[r.edge.to].s;
    let d = b - a; if (d > CIRC / 2) d -= CIRC; if (d < -CIRC / 2) d += CIRC;
    return (((a + d * clamp(r.edge.pos / r.edge.len, 0, 1)) % CIRC) + CIRC) % CIRC;
  }
  function robotLocText(id) {
    const r = S.robots[id];
    if (r.edge) { const a = NODES[r.edge.from], b = NODES[r.edge.to]; return 'between ' + a.label + ' and ' + b.label + ' (' + Math.round(r.edge.pos) + ' / ' + Math.round(r.edge.len) + ' m)'; }
    const n = NODES[r.node];
    return n ? n.label : r.node;
  }
  function robotJobText(id) {
    const r = S.robots[id];
    const jo = r.holder && O.op.get(r.holder);
    const act = r.task ? r.task.kind.replace(/_/g, ' ') : r.move ? 'travel to ' + (NODES[r.move.dest] ? NODES[r.move.dest].label : r.move.dest) + (r.move.blocked ? ' · waiting at ' + r.move.blocked : '') : null;
    if (!r.holder && !act) return 'idle';
    return (r.holder ? r.holder + (jo ? ' ' + (jo.member || jo.kind) : '') : 'no work order') + (act ? ' · ' + act : '');
  }
  function robotRead(id, f) {
    const r = S.robots[id], d = ROBOTS[id];
    if (f === 'battery') return O.sample(pct(r.battery / d.capKWh), id);
    if (f === 'location') return O.sample(robotLocText(id), id);
    if (f === 'job') return O.sample(robotJobText(id), id);
    if (f === 'state') return O.sample(r.state, id);
    if (f === 'queue') return O.sample(r.claims.length, id);
    if (f === 'energy') return O.sample(O.qty('ENERGY', Math.round(r.battery * 1000) / 1000, 'kWh'), id);
    if (f === 'energy_to_dock') return O.sample(O.qty('ENERGY', Math.round(energyToDock(id) * 1000) / 1000, 'kWh'), id);
    if (f === 'blocked') return O.sample(!!(r.move && r.move.blocked), id);
    if (f === 'blocked_for') return O.sample(O.qty('DURATION', r.move && r.move.blocked ? Math.round(now() - r.move.blockedSince) : 0, 's'), id);
    if (f === 'blocked_at') return O.sample(r.move && r.move.blocked ? r.move.blocked : 'none', id);
    if (f === 'at_dock') return O.sample(!r.edge && r.node === d.dock, id);
    if (f === 'carrying_spare') return O.sample(r.cargo.some((c) => c.stock), id);
    if (f === 'carrying_removed') return O.sample(r.cargo.some((c) => c.module), id);
    if (f === 'holder') return O.sample(r.holder || 'none', id);
    if (f === 'speed_limit') return O.sample(O.qty('SPEED', r.speedLimit, 'm/s'), id);
    return null;
  }
  function robotSet(id, name, value, o) {
    if (name !== 'speed_limit') return failOp(o, 'R-DEV-0009', id, 'not a writable setting');
    const v = qv(value, 'SPEED', 'm/s');
    if (v === null || !(v > 0)) return failOp(o, 'R-DEV-0009', id, 'speed_limit needs a SPEED');
    S.robots[id].speedLimit = clamp(v, 0.1, 8);
    O.op.update(o, { status: 'done', note: 'speed_limit ' + S.robots[id].speedLimit + ' m/s' + (v > 8 ? ' (hardware maximum 8 m/s)' : '') });
  }
  function targetNode(target) {
    const e = O.equip.get(target);
    if (SLOTS[target]) return SLOTS[target].site;
    if (target === 'thermal.radiator_b') return 'site.radiator_b';
    if (!e) return null;
    if (e.routeNode && NODES[e.routeNode]) return e.routeNode;
    const ex = e.exposure;
    if (typeof ex === 'string' && NODES[ex]) return ex;
    if (ROBOTS[target]) return robotNode(target);
    const room = (e.location && (e.location.room || e.location.area)) || '';
    for (const [re, n] of ROOM_NODE) if (re.test(room)) return n;
    return null;
  }
  // ------------------------------------------------------------ §12 entry points: documented service operations are performed by installed programs
  // Note: an entry op (ROB_SVC.replace_module, FAB_CTL.fabricate, …) is the documented handle; its typed request event reaches installed bindings, and the receiving run's outcome becomes the op outcome.
  const REQ_REFUSED = { robotics: 'E-ROB-0212', fabrication: 'E-FAB-0507', comms: 'E-COM-0608', computers: 'E-NET-0404', docking: 'E-DCK-0807' };
  const runEntry = new Map(); // Note: run id → entry op id (rebuilt from S.entry on load).
  function requestWork(dev, event, o, payload, ctx) {
    const c = ctx || {};
    const eq = O.equip.get(dev);
    const code = REQ_REFUSED[eq && eq.subsystem] || 'E-ROB-0212';
    if (!O.events || typeof O.events.fire !== 'function') return rejectOp(o, code, dev, 'event system unavailable; nothing started');
    o.keep = true;
    const ent = (S.entry[o.id] = { dev, event, t: now(), ev: null, run: null, facts: {} });
    const ev = O.events.fire(dev, event, Object.assign({ job: o.id }, payload || {}), { event: c.event, terminal: c.terminal, host: c.host, program: c.program, rev: c.rev, run: c.run, step: c.step, binding: c.binding, trigger: c.trigger, op: o.id, local: c.local });
    ent.ev = ev.id;
    const took = ev.delivered.filter((d) => !d.error);
    if (!took.length) {
      delete S.entry[o.id];
      const why = ev.status === 'no-receiver' ? 'no installed binding receives ' + dev + ' ' + event : ev.status !== 'delivered' ? 'request ' + ev.status + (ev.reason ? ' (' + ev.reason + ')' : '') : 'refused by ' + ev.delivered.map((d) => (d.program || d.sub) + ': ' + d.error).join('; ');
      return rejectOp(o, code, dev, why + ' · nothing started');
    }
    const d = took[0];
    if (typeof d.result === 'string' && O.runs && typeof O.runs.get === 'function' && O.runs.get(d.result)) { ent.run = d.result; runEntry.set(d.result, o.id); }
    O.op.update(o, { status: 'accepted', note: event + ' request ' + ev.id + ' taken by ' + (d.program || d.sub) + (d.result ? ' · ' + d.result : '') });
    return null;
  }
  // Note: the run that performs an entry op is the one started for its request event (run.origin.event); nested calls keep their own entry ops.
  function entryOfRun(run) {
    if (!run) return null;
    const hit = runEntry.get(run.id);
    if (hit) return hit;
    const evId = run.origin && run.origin.event;
    if (!evId) return null;
    for (const [oid, e] of Object.entries(S.entry || {})) if (e.ev === evId && !e.run) { e.run = run.id; runEntry.set(run.id, oid); return oid; }
    return null;
  }
  // Note: work order of a calling program: the request that started its run, the work order whose DONE/FAILED event started it, or that of its parent run.
  const runJob = new Map();
  function jobOfRun(run, depth) {
    if (!run || depth > 6) return null;
    const hit = runEntry.get(run.id) || runJob.get(run.id);
    if (hit) return hit;
    let j = entryOfRun(run);
    const og = run.origin || {};
    if (!j && og.event && O.events && O.events.get) {
      const ev = O.events.get(og.event), p = (ev && ev.payload) || {};
      for (const k of ['job', 'op', 'id']) if (typeof p[k] === 'string' && S.entry[p[k]]) { j = p[k]; break; }
    }
    if (!j) { const par = og.parent || run.parent; if (par && O.runs && O.runs.get) j = jobOfRun(O.runs.get(par), (depth || 0) + 1); }
    if (j) runJob.set(run.id, j);
    return j;
  }
  const entryOfCtx = (ctx) => (ctx && ctx.run && O.runs && typeof O.runs.get === 'function' ? jobOfRun(O.runs.get(ctx.run), 0) : null);
  // Note: RC16-g4b-5: an entry op whose outcome is a physical result is done only when that result exists; a finished run or a report alone is no proof. Each proof returns null or {code, detail}.
  const ENTRY_PROOF = {
    COPY_RECORD(o) {
      const rid = idOf(o.args && o.args.record), dest = idOf(o.args && o.args.destination), r = O.records.get(rid);
      return r && (r.copies || []).some((c) => c.store === dest && c.ok !== false) ? null : { code: 'E-REC-0705', detail: 'the copy program ended, but ' + dest + ' holds no intact copy of ' + rid };
    },
    FABRICATE(o, e) {
      const a = (o.args && o.args.quantity) || 1, n = Math.round(typeof a === 'object' && a ? a.v : +a) || 1;
      const outs = (e.facts.result && e.facts.result.outputs) || [];
      return outs.length >= n && outs.every((id) => !!S.stock[id]) ? null : { code: 'E-FAB-0509', detail: 'the order program ended with ' + outs.length + ' of ' + n + ' output stock records' };
    },
    REPLACE_MODULE(o) {
      const slot = idOf(o.args && o.args.target), stock = idOf(o.args && o.args.replacement), m = slotInstalled(slot);
      return m && S.modules[m] && S.modules[m].stock === stock ? null : { code: 'E-ROB-0215', detail: 'the job program ended, but ' + stock + ' is not installed in ' + slot };
    },
    INSPECT_EQUIPMENT(o, e) {
      const rec = e.facts.result && e.facts.result.record;
      return rec && O.records.get(rec) ? null : { code: 'E-ROB-0215', detail: 'the job program ended, but no inspection record exists' };
    },
    RECEIVE(o, e) {
      const res = e.facts.result, rec = res && res.record;
      return rec && O.records.get(rec) && res.fraction >= 1 - 1e-9 ? null : { code: 'E-COM-0609', detail: 'the reception program ended, but no complete package record exists' };
    },
  };
  const entryProofMiss = (o, e) => { const P = e && ENTRY_PROOF[e.event]; return P ? P(o, e) : null; };
  // Note: finished entry op or any op: true unless its documented physical result is missing (campaign beats count only proven work).
  const entryProven = (o) => { const e = o && S.entry[o.id]; return !e || !!o.status && (o.status !== 'done' || !entryProofMiss(o, e)); };
  // Note: a finished run settles its entry op unless the program already reported it (robot jobs report done before the robot returns).
  function settleEntry(oid, run) {
    const o = O.op.get(oid), e = S.entry[oid];
    if (!o || !e) return;
    e.runEnded = now();
    if (O.op.finished(o)) return;
    const miss = run.status === 'done' ? entryProofMiss(o, e) : null;
    if (miss) { failOp(o, miss.code, e.dev, miss.detail + ' (' + run.name + ' r' + run.rev + ' ' + run.id + ')', e.facts.result !== undefined ? e.facts.result : o.result); return; }
    if (run.status === 'done') { O.op.update(o, { status: 'done', progress: 1, result: e.facts.result !== undefined ? e.facts.result : o.result, note: run.name + ' r' + run.rev + ' (' + run.id + ') completed' }); return; }
    const dg = run.diag || {};
    const code = dg.code || 'R-RUN-0003';
    O.op.update(o, { status: 'failed', error: { code, detail: dg.detail || 'run ' + run.status, diag: dg.id || null }, result: e.facts.result !== undefined ? e.facts.result : o.result, note: code + ' · ' + (dg.detail || 'run ' + run.status) + ' (' + run.name + ' ' + run.id + (dg.step !== null && dg.step !== undefined ? ' step ' + String(dg.step).padStart(3, '0') : '') + ')' });
  }
  function onLangRun(e) {
    if (!e || e.what !== 'run' || !O.runs || typeof O.runs.get !== 'function') return;
    const run = O.runs.get(e.id);
    const oid = entryOfRun(run);
    if (!oid) return;
    if (run.status === 'done' || run.status === 'failed' || run.status === 'stopped') settleEntry(oid, run);
  }
  H.events.on('ops-lang', onLangRun);
  // Note: annotations from primitives to the entry op of the calling run (progress and log, as the job reports them).
  function entryNote(oid, note, progress) {
    const o = oid && O.op.get(oid);
    if (!o || O.op.finished(o)) return;
    const p = {};
    if (note) p.note = note;
    if (progress !== undefined && progress > (o.progress || 0)) p.progress = progress;
    if (o.status === 'accepted') p.status = 'running';
    if (p.note || p.progress !== undefined || p.status) O.op.update(o, p);
  }
  const entryFacts = (oid) => (oid && S.entry[oid] ? S.entry[oid].facts : {});
  // Note: entries of finished ops whose run ended are dropped after a day (keeps the save small).
  function pruneEntries() {
    for (const [oid, e] of Object.entries(S.entry)) {
      const o = O.op.get(oid);
      if (o && !O.op.finished(o)) continue;
      if (now() - (e.runEnded || e.t) < DAY) continue;
      delete S.entry[oid];
      if (e.run) runEntry.delete(e.run);
    }
  }

  // ------------------------------------------------------------ robot job requests (ROB_SVC) and drive/tool primitives (ROB_DRV)
  function robotCall(id, member, args, o, ctx) {
    const def = ROBOTS[id];
    if (ROB_PRIM[member]) return ROB_PRIM[member](id, args || {}, o, ctx || {});
    if (member === 'replace_module') {
      const target = idOf(args.target), stock = idOf(args.replacement);
      if (!SLOTS[target] || !O.conforms(target, 'SLOT<CTL_LINK>')) return rejectOp(o, 'E-ROB-0202', id, String(target) + ' is not a registered SLOT<CTL_LINK>');
      if (!stockDef(stock)) return rejectOp(o, 'E-STO-0301', id, 'no inventory record ' + stock);
      const sd = stockDef(stock);
      if (!O.conforms(stock, 'STOCK<CTL_LINK>')) return rejectOp(o, 'E-ROB-0202', id, stock + ' is ' + sd.types[0] + '; slot ' + target + ' accepts STOCK<CTL_LINK> class ' + SLOTS[target].class);
      if (sd.spec.class !== SLOTS[target].class) return rejectOp(o, 'E-ROB-0202', id, stock + ' is class ' + sd.spec.class + '; slot ' + target + ' installation record requires class ' + SLOTS[target].class);
      if (!def.tools.includes('TH-3')) return rejectOp(o, 'E-ROB-0204', id, id + ' has no TH-3 tool head fitted');
      if (NODES[SLOTS[target].site].exterior && !def.tools.includes('exterior_tether')) return rejectOp(o, 'E-ROB-0204', id, id + ' has no exterior tether fitted; ' + target + ' is in an exterior conduit' + (def.note ? ' (' + def.note + ')' : ''));
      return requestWork(id, 'REPLACE_MODULE', o, { target, replacement: stock }, ctx);
    }
    if (member === 'inspect_equipment') {
      const target = idOf(args.target);
      if (!O.equip.get(target)) return rejectOp(o, 'E-ROB-0208', id, 'no registered equipment ' + target);
      if (!def.tools.includes('inspection_kit')) return rejectOp(o, 'E-ROB-0204', id, id + ' does not carry an inspection kit');
      const tn = targetNode(target);
      if (!tn) return rejectOp(o, 'E-ROB-0208', id, 'no service location registered for ' + target);
      if (NODES[tn].exterior && !def.tools.includes('exterior_tether')) return rejectOp(o, 'E-ROB-0204', id, id + ' has no exterior tether fitted; ' + target + ' is exterior');
      return requestWork(id, 'INSPECT_EQUIPMENT', o, { target }, ctx);
    }
    return rejectOp(o, 'R-DEV-0009', id, 'unsupported member ' + member);
  }
  function estimateKWh(id, routes, workS) {
    let kwh = (workS / 3600) * DRAW.work;
    for (const r of routes) for (let i = 0; i + 1 < r.length; i++) { const e = edgeBetween(r[i], r[i + 1]); kwh += (edgeTime(id, e) / 3600) * (DRAW[e.kind] || 1); }
    return kwh * 1.15;
  }
  // Note: route-map node of a travel destination: a stock item (its recorded location), a slot (its service site), equipment (its service location), a mission route, a route node, or the words dock, returns_bin, spare_locker.
  function placeNode(id, to) {
    const r = S.robots[id], def = ROBOTS[id];
    if (to === 'dock') return def.dock;
    if (to === 'returns_bin') return 'stores.returns';
    if (to === 'spare_locker') { const sp = r.cargo.find((c) => c.stock); return sp && LOC[sp.loc] ? LOC[sp.loc].node : null; }
    if (MISSION[to]) return MISSION[to].site;
    if (S.stock[to]) return LOC[S.stock[to].loc] ? LOC[S.stock[to].loc].node : null;
    if (NODES[to] && !O.equip.get(to)) return to;
    return targetNode(to);
  }
  // Note: the calling program reports the outcome of its work order (done when its completion condition holds; failed with a documented code).
  function reportJob(dev, a, o, ctx) {
    const job = idOf(argWord(a.job)) || entryOfCtx(ctx), jo = job && O.op.get(job);
    const outcome = String(argWord(a.outcome) || 'done');
    if (!jo) return rejectOp(o, 'R-DEV-0009', dev, 'no work order: the calling program was not started by a request');
    if (O.op.finished(jo)) return O.op.update(o, { status: 'done', note: job + ' already ' + jo.status });
    const f = entryFacts(job);
    if (outcome === 'done') {
      const miss = entryProofMiss(jo, S.entry[job]);
      if (miss) { failOp(jo, miss.code, dev, miss.detail + ' (reported done by ' + ((ctx && ctx.program) || 'program') + ')', f.result !== undefined ? f.result : jo.result); return O.op.update(o, { status: 'done', note: job + ' reported done, refused: ' + miss.code }); }
      O.op.update(jo, { status: 'done', progress: 1, result: f.result !== undefined ? f.result : jo.result, note: f.doneNote || 'work order complete' });
      return O.op.update(o, { status: 'done', note: job + ' reported done' });
    }
    const code = String(argWord(a.code) || '');
    if (!O.diag.get(code)) return rejectOp(o, 'R-DEV-0009', dev, 'report outcome failed needs a documented diagnostic code, got "' + code + '"');
    const d = raise(code, jo, dev, String(argWord(a.detail) || 'reported by ' + ((ctx && ctx.program) || 'program')));
    O.op.update(jo, { status: 'failed', error: { code, detail: d.detail, diag: d.id }, result: f.result !== undefined ? f.result : jo.result, note: code + ' · ' + d.detail });
    O.op.update(o, { status: 'done', note: job + ' reported failed (' + code + ')' });
  }
  const argWord = (v) => (v && typeof v === 'object' && 'v' in v ? v.v : v && typeof v === 'object' && 'enum' in v ? v.enum : v);
  const robotStill = (r) => !r.move && !r.edge;
  function taskStart(id, o, kind, dur, extra, ctx) {
    const r = S.robots[id];
    r.task = Object.assign({ op: o.id, kind, dur, t: 0, job: entryOfCtx(ctx) || r.holder || null }, extra || {});
    r.lastRun = ctx && ctx.run ? ctx.run : r.lastRun;
    O.op.update(o, { status: 'running', note: kind + ' at ' + robotLocText(id) + ' (' + Math.round(dur) + ' s)' });
    entryNote(r.task.job, kind.replace(/_/g, ' ') + ' at ' + robotLocText(id), TASK_PROGRESS[kind]);
  }
  const TASK_PROGRESS = { retrieve: 0.2, pretest: 0.25, remove_module: 0.65, install_module: 0.8, check_link: 0.95, inspect: 0.8, survey: 0.6 };
  // Note: tool work needs the robot stationary at the named work site with its tool; the physical effect happens when the work completes.
  function taskGuard(id, o, node, tool) {
    const r = S.robots[id], def = ROBOTS[id];
    if (!robotAlive(id)) { rejectOp(o, 'E-ROB-0207', id, id + ' is not responding (energy or condition)'); return false; }
    if (r.task) { rejectOp(o, 'E-ROB-0213', id, id + ' is busy with ' + r.task.kind + ' (' + r.task.op + ')'); return false; }
    if (!robotStill(r)) { rejectOp(o, 'E-ROB-0213', id, id + ' is travelling (' + robotLocText(id) + ')'); return false; }
    if (node && r.node !== node) { rejectOp(o, 'E-ROB-0213', id, id + ' is at ' + robotLocText(id) + ', not at ' + (NODES[node] ? NODES[node].label : node)); return false; }
    if (tool && !def.tools.includes(tool)) { rejectOp(o, 'E-ROB-0204', id, id + ' has no ' + tool + ' fitted'); return false; }
    return true;
  }
  const ROB_PRIM = {
    // Note: work-order claim: the robot serves one job at a time; claims are granted in order of arrival.
    claim(id, a, o, ctx) {
      const r = S.robots[id], job = idOf(argWord(a.job)) || entryOfCtx(ctx);
      if (!job || !O.op.get(job)) return rejectOp(o, 'E-ROB-0213', id, 'no work order: the calling program was not started by a robot job request');
      if (r.holder === job) { r.lastRun = ctx.run || r.lastRun; return O.op.update(o, { status: 'done', note: job + ' already holds ' + id }); }
      if (O.op.finished(O.op.get(job))) return rejectOp(o, 'E-ROB-0213', id, job + ' has finished; it cannot claim ' + id);
      r.claims.push({ op: o.id, job, run: ctx.run || null, t: now() });
      O.op.update(o, { status: 'accepted', note: 'claim for ' + job + (r.holder ? ' · waiting behind ' + r.holder : '') });
    },
    release(id, a, o, ctx) {
      const r = S.robots[id], job = idOf(argWord(a.job)) || entryOfCtx(ctx);
      if (r.holder && r.holder === job) { r.holder = null; r.lastRun = null; }
      O.op.update(o, { status: 'done', note: job + ' released ' + id });
    },
    // Note: energy for the job's routes and work against the charge (ROBOT-SERVICE §8.2); the margin is the program's.
    estimate(id, a, o) {
      const def = ROBOTS[id], r = S.robots[id];
      const task = String(argWord(a.task) || 'travel');
      const margin = typeof a.margin === 'number' ? a.margin : a.margin && typeof a.margin === 'object' && 'v' in a.margin ? +a.margin.v : 1;
      const from = robotNode(id), target = idOf(a.target), item = idOf(a.item);
      const site = target ? placeNode(id, target) : null;
      if (target && !site) return failOp(o, 'E-ROB-0208', id, 'no service location registered for ' + target);
      const legs = [];
      let cur = from;
      if (item) { const n = placeNode(id, item); if (!n) return failOp(o, 'E-STO-0301', id, 'no recorded location for ' + item); legs.push([cur, n]); cur = n; }
      if (site) { legs.push([cur, site]); cur = site; }
      legs.push([cur, def.dock]);
      const routes = [];
      for (const [x, y] of legs) { const p = planRoute(id, x, y); if (!p) return failOp(o, 'E-ROB-0210', id, 'no route for ' + id + ' from ' + (NODES[x] ? NODES[x].label : x) + ' to ' + (NODES[y] ? NODES[y].label : y)); routes.push(p); }
      const workS = task === 'replace' ? WORK.retrieve + WORK.pretest + WORK.prepare + WORK.install + WORK.check : task === 'inspect' ? WORK.inspect : task === 'survey' ? WORK.survey : 0;
      const kwh = estimateKWh(id, routes, workS);
      const est = Math.round(routes.slice(0, -1).reduce((s, p) => s + routeTime(id, p), 0) + workS);
      const res = { kWh: Math.round(kwh * 100) / 100, need: Math.round(kwh * margin * 100) / 100, battery: Math.round(r.battery * 100) / 100, estS: est };
      if (kwh * margin > r.battery) return failOp(o, 'E-ROB-0203', id, 'estimated ' + kwh.toFixed(2) + ' kWh × ' + margin + ' for the ' + task + ' round trip, battery holds ' + r.battery.toFixed(2) + ' kWh', res);
      O.op.update(o, { status: 'done', result: res, note: task + ' estimate ' + res.kWh + ' kWh (× ' + margin + ' = ' + res.need + ') of ' + res.battery + ' kWh · about ' + Math.round(est / 60) + ' min to completion' });
    },
    // Note: job planner reservation of the named spare (ROBOT-SERVICE §8.3 step 1); visible at Stores terminals.
    reserve(id, a, o, ctx) {
      const stock = idOf(a.item), job = idOf(argWord(a.job)) || entryOfCtx(ctx);
      const st = S.stock[stock];
      if (!st) return failOp(o, 'E-STO-0301', id, 'no inventory record ' + stock);
      if (!job) return rejectOp(o, 'E-ROB-0213', id, 'no work order to hold the reservation');
      if (st.reservations.some((x) => x.job === job)) return O.op.update(o, { status: 'done', note: stock + ' already reserved for ' + job });
      if (!reserve(stock, 1, job, id)) return failOp(o, 'E-ROB-0201', id, stock + ': recorded quantity ' + st.qty + ', unreserved ' + (st.qty - reservedQty(st)));
      O.op.update(o, { status: 'done', note: 'reserved 1 × ' + stock + ' for ' + job });
    },
    unreserve(id, a, o, ctx) {
      const job = idOf(argWord(a.job)) || entryOfCtx(ctx);
      let n = 0;
      for (const sid of Object.keys(S.stock)) { const st = S.stock[sid]; const k = st.reservations.length; release(sid, job, 'job ' + job + ' ended'); n += k - st.reservations.length; }
      O.op.update(o, { status: 'done', note: n ? n + ' reservation' + (n > 1 ? 's' : '') + ' of ' + job + ' released' : 'no open reservation for ' + job });
    },
    // Note: onboard navigation over the route map; passage at doors, gates and hatches is requested like any walker; the robot waits while passage is refused and never gives up by itself.
    travel(id, a, o, ctx) {
      const r = S.robots[id];
      if (!robotAlive(id)) return rejectOp(o, 'E-ROB-0207', id, id + ' is not responding (energy or condition)');
      if (r.task) return rejectOp(o, 'E-ROB-0213', id, id + ' is busy with ' + r.task.kind + ' (' + r.task.op + ')');
      const to = idOf(argWord(a.to));
      const dest = to ? placeNode(id, to) : null;
      if (!dest || !NODES[dest]) return rejectOp(o, 'E-ROB-0208', id, 'no route-map location for ' + to);
      const from = robotNode(id);
      const route = planRoute(id, from, dest, r.cameFrom);
      if (!route) return rejectOp(o, 'E-ROB-0210', id, 'no route for ' + id + ' from ' + (NODES[from] ? NODES[from].label : from) + ' to ' + NODES[dest].label);
      if (r.move) moveEnd(id, 'failed', 'E-ROB-0214', 'superseded by ' + o.id);
      r.move = { id: o.id, dest, route, since: now(), job: entryOfCtx(ctx) || r.holder || null };
      r.lastRun = ctx.run || r.lastRun;
      O.op.update(o, { status: 'running', note: 'travelling to ' + NODES[dest].label + ' · route ' + Math.round(routeLen(route)) + ' m, about ' + Math.round(routeTime(id, route) / 60) + ' min' });
      entryNote(r.move.job, 'travelling to ' + NODES[dest].label + ' · route ' + Math.round(routeLen(route)) + ' m');
      if (route.length === 1) moveEnd(id, 'done');
    },
    // Note: stops the robot where it stands; the interrupted travel or tool work ends with what was observed (waiting at a boundary → E-ROB-0205).
    halt(id, a, o) {
      const r = S.robots[id];
      const why = a.reason ? String(argWord(a.reason)) : 'halted';
      const parts = [];
      if (r.move) {
        const m = r.move;
        parts.push('travel ' + m.id);
        if (m.blocked) moveEnd(id, 'failed', m.blockedCode || 'E-ROB-0205', 'route blocked at ' + m.blocked + ' for ' + Math.round((now() - m.blockedSince) / 60) + ' min: ' + m.blockedWhy + ' · ' + why);
        else moveEnd(id, 'failed', 'E-ROB-0214', 'travel halted at ' + robotLocText(id) + ' · ' + why);
      }
      if (r.task) { parts.push(r.task.kind + ' ' + r.task.op); taskEnd(id, 'failed', 'E-ROB-0214', r.task.kind + ' interrupted at ' + robotLocText(id) + ' · ' + why); }
      releaseGate(id);
      r.state = r.node === ROBOTS[id].dock && !r.edge ? 'docked' : 'idle';
      O.op.update(o, { status: 'done', note: parts.length ? 'stopped ' + parts.join(', ') + ' at ' + robotLocText(id) : 'nothing to stop · ' + robotLocText(id) });
    },
    retrieve(id, a, o, ctx) {
      const stock = idOf(a.item), st = S.stock[stock];
      if (!st) return rejectOp(o, 'E-STO-0301', id, 'no inventory record ' + stock);
      if (!taskGuard(id, o, LOC[st.loc] && LOC[st.loc].node, null)) return;
      taskStart(id, o, 'retrieve', WORK.retrieve, { item: stock }, ctx);
    },
    pretest(id, a, o, ctx) {
      const stock = idOf(a.item), r = S.robots[id];
      if (!r.cargo.some((c) => c.stock === stock)) return rejectOp(o, 'E-ROB-0213', id, id + ' does not carry ' + stock);
      if (!taskGuard(id, o, null, 'TH-3')) return;
      taskStart(id, o, 'pretest', WORK.pretest, { item: stock }, ctx);
    },
    remove_module(id, a, o, ctx) {
      const slot = idOf(a.slot);
      if (!SLOTS[slot]) return rejectOp(o, 'E-ROB-0202', id, String(slot) + ' is not a robot-serviceable slot');
      if (!taskGuard(id, o, SLOTS[slot].site, 'TH-3')) return;
      taskStart(id, o, 'remove_module', WORK.prepare, { slot }, ctx);
    },
    install_module(id, a, o, ctx) {
      const slot = idOf(a.slot), stock = idOf(a.item), r = S.robots[id];
      if (!SLOTS[slot]) return rejectOp(o, 'E-ROB-0202', id, String(slot) + ' is not a robot-serviceable slot');
      if (!r.cargo.some((c) => c.stock === stock)) return rejectOp(o, 'E-ROB-0213', id, id + ' does not carry ' + stock);
      if (slotInstalled(slot)) return rejectOp(o, 'E-ROB-0213', id, slot + ' still holds ' + slotInstalled(slot) + '; remove it first');
      if (!taskGuard(id, o, SLOTS[slot].site, 'TH-3')) return;
      taskStart(id, o, 'install_module', WORK.install, { slot, item: stock }, ctx);
    },
    check_link(id, a, o, ctx) {
      const slot = idOf(a.slot);
      if (!SLOTS[slot]) return rejectOp(o, 'E-ROB-0202', id, String(slot) + ' is not a robot-serviceable slot');
      if (!taskGuard(id, o, SLOTS[slot].site, 'TH-3')) return;
      taskStart(id, o, 'check_link', WORK.check, { slot }, ctx);
    },
    restock(id, a, o, ctx) {
      const r = S.robots[id];
      const stock = idOf(argWord(a.item)) || (r.cargo.find((c) => c.stock) || {}).stock;
      const sp = r.cargo.find((c) => c.stock === stock);
      if (!sp) return rejectOp(o, 'E-ROB-0213', id, id + ' carries no spare' + (stock ? ' ' + stock : ''));
      if (!taskGuard(id, o, LOC[sp.loc] && LOC[sp.loc].node, null)) return;
      taskStart(id, o, 'restock', WORK.restock, { item: stock }, ctx);
    },
    deposit_removed(id, a, o, ctx) {
      const r = S.robots[id];
      if (!r.cargo.some((c) => c.module)) return rejectOp(o, 'E-ROB-0213', id, id + ' carries no removed module');
      if (!taskGuard(id, o, 'stores.returns', null)) return;
      taskStart(id, o, 'deposit_removed', WORK.deposit, {}, ctx);
    },
    inspect(id, a, o, ctx) {
      const target = idOf(a.target);
      if (!O.equip.get(target)) return rejectOp(o, 'E-ROB-0208', id, 'no registered equipment ' + target);
      const tn = targetNode(target);
      if (!tn) return rejectOp(o, 'E-ROB-0208', id, 'no service location registered for ' + target);
      if (!taskGuard(id, o, tn, 'inspection_kit')) return;
      taskStart(id, o, 'inspect', WORK.inspect, { target, site: tn }, ctx);
    },
    survey(id, a, o, ctx) {
      const route = String(argWord(a.route));
      const M = MISSION[route];
      if (!M) return rejectOp(o, 'E-DCK-0804', id, 'unknown survey route ' + route);
      if (!taskGuard(id, o, M.site, 'survey_camera')) return;
      taskStart(id, o, 'survey', WORK.survey, { route, site: M.site, zone: M.zone, target: M.target || null }, ctx);
    },
    report: (id, a, o, ctx) => reportJob(id, a, o, ctx),
  };
  // Note: moves the robot along j.route; returns true once the robot stands on the last node.
  function travel(id, j, dt) {
    const r = S.robots[id];
    if (!r.edge) {
      let i = j.route.indexOf(r.node);
      if (i < 0) { j.route = planRoute(id, r.node, j.route[j.route.length - 1], r.cameFrom); if (!j.route) return false; i = 0; }
      if (i === j.route.length - 1) return true;
      const nx = j.route[i + 1];
      let e = edgeBetween(r.node, nx);
      // Note: a route saved before a map change is planned again from where the robot stands.
      if (!e) { j.route = planRoute(id, r.node, j.route[j.route.length - 1], r.cameFrom); if (!j.route) return false; return false; }
      const gn = NODES[r.node];
      if (gn && gn.gate !== undefined && nx !== r.cameFrom && !passGate(id, j, gn.gate)) { r.state = 'waiting'; drain(id, DRAW.idle, dt); return false; }
      if (!passBoundary(id, j, e)) { r.state = 'waiting'; drain(id, DRAW.idle, dt); return false; }
      r.edge = { from: r.node, to: nx, pos: 0, len: e.len, fixed: e.fixed || 0, kind: e.kind };
      r.node = null; r.struck = null;
    }
    const e = r.edge;
    r.state = 'travelling';
    if (e.fixed > 0) { e.fixed = Math.max(0, e.fixed - dt); drain(id, DRAW.lift, dt); return false; }
    const ed = edgeBetween(e.from, e.to);
    if (!ed) { r.node = e.from; r.edge = null; j.route = planRoute(id, r.node, j.route[j.route.length - 1]); return false; }
    e.pos += edgeSpeed(id, ed) * dt;
    drain(id, DRAW[e.kind] || 1, dt);
    // Note: the robot leaves the leaf's sensor field 8 m past the gate; the leaf then closes on its own controller.
    if (r.gateHold && r.gateHold.node === e.from && e.pos >= Math.min(8, e.len)) releaseGate(id);
    if (e.pos >= e.len) {
      r.node = e.to; r.edge = null; r.cameFrom = e.from;
      if ((ed.boundary || ed.hatch) && j.door && j.door.id === (ed.boundary || ed.hatch)) closeDoor(id, j);
    }
    return false;
  }
  // Note: lane gate passage: the robot is a presence request for the auto leaf like any walker; mode closed, leak response, no supply, jam or a ΔP interlock hold keep it waiting.
  function passGate(id, j, i) {
    const r = S.robots[id], leaf = GATE_LEAF(i), gid = 'bnd.gate_' + H.C.GATE_TAGS[i];
    const b = doorBoundary(leaf);
    if (!b) return true;
    if (!r.gateHold || r.gateHold.leaf !== leaf) {
      if (r.gateHold) releaseGate(id);
      r.gateHold = { leaf, node: r.node, since: now() };
      try { if (O.atmo && typeof O.atmo.presence === 'function') O.atmo.presence(leaf, true, id); } catch (e) { /* Note: sensor fault; the wait below reports it. */ }
    }
    if (b.position >= 0.95 && !b.blocked) { if (j.blocked === gid) clearBlock(id, j); return true; }
    // Note: DMG-SIM: without obstacle sensors the robot enters on the route map's timing (2 s after its presence request).
    if (now() - r.gateHold.since >= 2) sensorCollide(id, j, leaf, b);
    const waited = now() - r.gateHold.since;
    let why = null;
    if (b.mode === 'closed') why = gid + ' leaf held closed (mode closed)';
    else if (b.autoClosed) why = gid + ' leaf held closed by the leak response';
    else if (b.powered === false) why = gid + ' leaf has no supply; it holds its position';
    else if (b.jammed || b.operable === false) why = gid + ' leaf jammed or damaged';
    else if (b.interlockHeld && waited >= 5) why = gid + ' leaf held by the ΔP interlock';
    else if (waited >= 30) why = gid + ' leaf did not open on the passage request';
    if (!why) return false;
    if (j.blocked !== gid) {
      block(id, j, gid, why, 'E-ROB-0205');
      raise('E-ROB-0205', O.op.get(j.id), id, id + ' waiting at ' + gid + ': ' + why + ' · the robot waits for passage');
    } else j.blockedWhy = why;
    // Note: a persistent hold is routed around when another way round the ring exists (checked every 30 s).
    if (!/interlock|did not open/.test(why) && now() - (j.reroutedAt || -1e9) >= 30) {
      j.reroutedAt = now();
      const dest = j.route[j.route.length - 1];
      const alt = planRouteX(id, r.node, dest, true, r.cameFrom);
      if (alt && alt[1] === r.cameFrom) {
        const need = estimateKWh(id, [alt, planRoute(id, dest, ROBOTS[id].dock) || []], 0);
        if (need < r.battery) {
          j.route = alt; releaseGate(id); clearBlock(id, j);
          const o = O.op.get(j.id);
          if (o) O.op.update(o, { note: 'rerouted around ' + gid + ' · ' + Math.round(routeLen(alt)) + ' m via the other side of the ring' });
          return false;
        }
      }
    }
    return false;
  }
  function releaseGate(id) {
    const r = S.robots[id];
    if (!r.gateHold) return;
    try { if (O.atmo && typeof O.atmo.presence === 'function') O.atmo.presence(r.gateHold.leaf, false, id); } catch (e) { /* Note: sensor fault; leaf follows its controller. */ }
    r.gateHold = null;
  }
  // Note: G21.5: the cause of an unpowered boundary names its open feeder breaker from the dependency registry (parts expanded, lock volume excluded).
  function noSupplyWhy(bid) {
    try {
      const sp = O.deps && O.deps.supplyOf ? O.deps.supplyOf(bid) : null;
      const st = (b) => (O.power && O.power.breaker(b.id) ? O.power.breaker(b.id).state : null);
      const bk = sp ? sp.breakers.find((b) => st(b) && st(b) !== 'closed') : null;
      return bk ? 'no supply (' + bk.id + ' ' + st(bk) + ')' : null;
    } catch (e) { return null; }
  }
  function doorBoundary(bid) { try { return O.atmo && typeof O.atmo.boundary === 'function' ? O.atmo.boundary(bid) : null; } catch (e) { return null; } }
  // Note: true when the robot may enter edge e. Doors are requested locally; a door that does not open is waited at up to the route wait limit.
  function passBoundary(id, j, e) {
    let where = null, why = null, code = 'E-ROB-0205';
    if (e.airlock) {
      const st = portSt(e.airlock);
      // Note: FIX-F2: a vented lock is left or entered through its outer hatch, requested like any door.
      if (st === 'vented') { if (e.hatch) return passBoundary(id, j, { boundary: e.hatch }); clearBlock(id, j); return true; }
      // Note: G21.5: the robot waits at the airlock's hatch (equipment), not at the port key; an unpowered lock names its open breaker.
      const lk = lockOf(e.airlock);
      where = portHatch(e.airlock) || e.airlock;
      why = (lk && lk.powered === false && noSupplyWhy(lk.id)) || 'airlock ' + e.airlock + ' is ' + st + '; its exterior hatch opens only when vented';
    } else if (e.collar) {
      if (S.dock && S.dock.collarSync) { clearBlock(id, j); return true; }
      where = 'docking.transfer_collar'; why = 'spindle transfer collar not synchronised'; code = 'E-DCK-0803';
    } else if (e.boundary) {
      const bid = e.boundary;
      const b = doorBoundary(bid);
      const hasDev = !!O.equip.get(bid);
      if (!j.door || j.door.id !== bid) j.door = { id: bid, since: now(), requested: false, opened: false };
      if (b && b.position >= 0.95 && !b.blocked) { clearBlock(id, j); j.door.passed = true; return true; }
      if (!b && !hasDev) {
        // Note: no boundary model registered: the hatch cycles on its own local controller (20 s).
        if (now() - j.door.since >= 20) { j.door.passed = true; return true; }
        return false;
      }
      if (!O.equip.alive(bid) || (b && b.blocked)) { where = bid; why = (b && b.powered === false) || !O.equip.alive(bid) ? (noSupplyWhy(bid) || bid + ' does not respond (no supply or damaged); it holds its position') : bid + ' is blocked (drive stalled or jammed)'; }
      else {
        if (!j.door.requested) {
          j.door.requested = true; j.door.reqAt = now();
          try { O.dispatch.call(bid, 'open', {}, { local: id }); } catch (err) { /* Note: door endpoint fault; the wait below reports it. */ }
          const o = O.op.get(j.id);
          if (o) O.op.update(o, { note: 'requesting passage at ' + bid });
        }
        if (!b) { if (now() - j.door.reqAt >= 20) { clearBlock(id, j); j.door.opened = true; return true; } return false; }
        // Note: FIX-F2: an airlock passage cycle takes minutes; wait while its sequencer runs.
        if (b.cycling) return false;
        if (now() - j.door.reqAt >= 20) sensorCollide(id, j, bid, b);
        if (now() - j.door.reqAt > 60) { j.door.requested = false; where = bid; why = bid + ' did not open after a passage request'; }
        else return false;
      }
    } else return true;
    block(id, j, where, why, code);
    return false;
  }
  function closeDoor(id, j) {
    const bid = j.door.id;
    try { if (O.equip.get(bid) && j.door.requested !== undefined && O.equip.alive(bid)) O.dispatch.call(bid, 'close', {}, { local: id }); } catch (e) { /* Note: a close failure leaves the door as it is. */ }
    j.door = null;
  }
  function block(id, j, where, why, code) {
    if (j.blocked === where) return;
    j.blocked = where; j.blockedWhy = why; j.blockedCode = code; j.blockedSince = now();
    const o = O.op.get(j.id);
    if (o) { O.op.update(o, { note: 'waiting at ' + where + ': ' + why }); o.flags.blocked = true; }
    entryNote(j.job, 'waiting at ' + where + ': ' + why);
  }
  function clearBlock(id, j) {
    if (!j.blocked) return;
    const o = O.op.get(j.id);
    if (o) { O.op.update(o, { note: 'passage at ' + j.blocked + ' available after ' + Math.round(now() - j.blockedSince) + ' s · continuing' }); o.flags.blocked = false; }
    entryNote(j.job, 'passage at ' + j.blocked + ' available after ' + Math.round(now() - j.blockedSince) + ' s');
    j.blocked = null;
  }
  function drain(id, kw, dt) {
    const r = S.robots[id];
    r.battery = Math.max(0, r.battery - (kw * dt) / 3600);
  }
  function moveEnd(id, status, code, detail) {
    const r = S.robots[id], m = r.move;
    if (!m) return;
    r.move = null;
    const o = O.op.get(m.id);
    if (m.door && m.door.requested && m.door.opened === undefined) m.door = null;
    if (o && !O.op.finished(o)) {
      o.flags.blocked = false;
      if (status === 'done') { O.op.update(o, { status: 'done', progress: 1, note: 'arrived at ' + robotLocText(id) }); entryNote(m.job, 'at ' + robotLocText(id)); }
      else {
        // Note: G21.5: a travel that ends while waiting keeps where and why it waited, so the failed order still shows its boundary and cause.
        if (m.blocked) o.flags.blockedAt = { at: m.blocked, why: m.blockedWhy || null };
        failOp(o, code, id, detail);
      }
    }
  }
  function taskEnd(id, status, code, detail, result) {
    const r = S.robots[id], k = r.task;
    if (!k) return;
    r.task = null;
    const o = O.op.get(k.op);
    if (!o || O.op.finished(o)) return;
    if (status === 'done') { O.op.update(o, { status: 'done', progress: 1, result: result === undefined ? null : result, note: detail || k.kind + ' done' }); if (detail) entryNote(k.job, detail); }
    else failOp(o, code, id, detail, result);
  }
  // Note: physical effect of completed tool work (inventory, slot and module records change here and nowhere else).
  const TASK_DONE = {
    retrieve(id, k) {
      const st = S.stock[k.item], job = k.job;
      if (st.hidden.missing || st.qty < 1) {
        // Note: the record said one; the robot found none. The record is corrected to the physical count.
        if (job) release(k.item, job, 'item not found');
        st.condition.push({ t: now(), result: 'not found at recorded location', source: id + ' retrieval · ' + (job || k.op), note: 'physical count 0; record corrected from ' + st.qty });
        st.history.push({ t: now(), event: 'physical count 0 (' + id + '); recorded quantity ' + st.qty + ' corrected to 0' });
        // Note: H4a: structured observation of the failed retrieval; the physical count becomes known only here.
        (st.retrievalFailures = st.retrievalFailures || []).push({ op: k.op, job: job || null, t: now(), robot: id, requested: 1, recordedBefore: st.qty, correctedTo: 0 });
        st.qty = 0; stockChanged();
        return taskEnd(id, 'failed', 'E-STO-0303', k.item + ' not found at ' + locText(st));
      }
      const res = st.reservations.find((x) => x.job === job && x.state === 'reserved');
      st.qty -= 1;
      if (res) { res.state = 'allocated'; res.t = now(); }
      st.history.push({ t: now(), event: 'retrieved 1 by ' + id + ' for ' + (job || k.op) });
      S.robots[id].cargo.push({ stock: k.item, for: job || k.op, loc: st.loc });
      stockChanged();
      taskEnd(id, 'done', null, 'retrieved ' + k.item + (res ? '' : ' (no reservation held)'));
    },
    pretest(id, k) {
      const st = S.stock[k.item];
      if (st.hidden.latentFault) {
        st.condition.push({ t: now(), result: 'pre-install test FAILED', source: id + ' · ' + (k.job || k.op), note: 'no link training' });
        stockChanged();
        return taskEnd(id, 'failed', 'E-ROB-0209', k.item + ' failed the pre-install test; it stays on the robot until returned to ' + locText(st));
      }
      st.condition.push({ t: now(), result: 'pre-install test passed', source: id + ' · ' + (k.job || k.op), note: '' });
      stockChanged();
      taskEnd(id, 'done', null, 'pre-install test passed · ' + k.item, { passed: true });
    },
    remove_module(id, k) {
      const old = slotInstalled(k.slot);
      const f = entryFacts(k.job);
      if (old) {
        const ms = S.modules[old];
        ms.slot = null;
        S.slots[k.slot].history.push({ t: now(), event: 'removed ' + old + ' by ' + id + ' (' + (k.job || k.op) + ')', module: old, job: k.job || k.op });
        S.slots[k.slot].installed = null;
        S.robots[id].cargo.push({ module: old, integrity: ms.integrity, from: k.slot });
        const e = O.equip.get(old); if (e) e.exposure = null;
        f.removed = old;
      }
      taskEnd(id, 'done', null, old ? 'slot isolated · removed ' + old + ' from ' + k.slot : k.slot + ' isolated · no module installed', { removed: old || null });
    },
    install_module(id, k) {
      const st = S.stock[k.item], d = stockDef(k.item), jid = k.job || k.op;
      let mid = 'mod.' + k.item.replace(/^stores\./, '').replace(/\./g, '_');
      if (S.modules[mid]) mid += '_' + jid.replace(/^OP-/, '');
      S.modules[mid] = { label: d.name + ' (installed from ' + k.item + ')', spec: { class: d.spec.class, model: d.model, connector: d.spec.connector }, integrity: 1, fault: !!st.hidden.latentFault, slot: k.slot, stock: k.item, installedAt: now() };
      S.slots[k.slot].installed = mid;
      registerModule(mid);
      SERVICES_IDS.add(mid);
      S.slots[k.slot].history.push({ t: now(), event: 'installed ' + mid + ' from ' + k.item + ' by ' + id + ' (' + jid + ')', module: mid, job: jid });
      st.reservations = st.reservations.filter((x) => x.job !== jid);
      st.installed.push({ slot: k.slot, module: mid, t: now(), job: jid });
      st.history.push({ t: now(), event: 'installed in ' + k.slot + ' as ' + mid + ' (' + jid + ')' });
      const rr = S.robots[id]; rr.cargo = rr.cargo.filter((c) => c.stock !== k.item);
      const f = entryFacts(k.job);
      f.module = mid;
      f.result = { slot: k.slot, module: mid, stock: k.item, removed: f.removed || null };
      stockChanged();
      taskEnd(id, 'done', null, 'installed ' + k.item + ' in ' + k.slot + ' as ' + mid + ' · slot power restored', { module: mid });
    },
    check_link(id, k) {
      const mid = slotInstalled(k.slot), st = mid && S.modules[mid] && S.modules[mid].stock ? S.stock[S.modules[mid].stock] : null;
      const ok = !!mid && modAlive(mid);
      if (st) { st.condition.push({ t: now(), result: 'connection check ' + (ok ? 'passed' : 'FAILED') + ' after installation', source: id + ' · ' + (k.job || k.op), note: 'installed in ' + k.slot }); stockChanged(); }
      const f = entryFacts(k.job);
      if (ok) { f.doneNote = 'replacement installed; connection checks passed'; return taskEnd(id, 'done', null, 'connection check passed · ' + k.slot, { slot: k.slot, module: mid }); }
      taskEnd(id, 'failed', 'E-ROB-0206', (mid || 'no module') + ' in ' + k.slot + ' did not pass the connection checks', { slot: k.slot, module: mid || null });
    },
    restock(id, k) {
      const r = S.robots[id], sp = r.cargo.find((c) => c.stock === k.item), st = S.stock[k.item];
      st.qty += 1;
      st.reservations = st.reservations.filter((x) => x.job !== (sp && sp.for));
      st.history.push({ t: now(), event: 'returned to ' + locText(st) + ' by ' + id + ' (' + (sp ? sp.for : k.op) + ' ended)' });
      if (sp) r.cargo.splice(r.cargo.indexOf(sp), 1);
      stockChanged();
      taskEnd(id, 'done', null, k.item + ' returned to ' + locText(st));
    },
    deposit_removed(id, k) {
      const r = S.robots[id];
      const done = [];
      for (const c of r.cargo.filter((x) => x.module)) {
        const ms = S.modules[c.module];
        const sid = 'stores.returns.' + c.module.replace(/^mod\./, '');
        addDynamicStock({ id: sid, name: 'Removed module ' + c.module + ' (' + (ms ? ms.spec.model : '?') + ')', model: ms ? ms.spec.model : '?', category: 'returns', types: ['STOCK<RETURNED>', 'STOCK'], type: 'RETURNED', unit: 'ea', spec: ms ? Object.assign({}, ms.spec) : {} }, 1, 'R',
          { t: now(), result: c.integrity <= 0.2 ? 'failed (visibly damaged)' : 'removed, condition unknown', source: id + ' · ' + (k.job || k.op), note: 'removed from ' + (c.from || '?') });
        done.push(sid);
      }
      r.cargo = r.cargo.filter((x) => !x.module);
      taskEnd(id, 'done', null, 'removed module' + (done.length > 1 ? 's' : '') + ' in the returns bin: ' + done.join(', '), { stock: done });
    },
    inspect(id, k) {
      const rec = writeInspection(id, { kind: 'inspect', id: k.job || k.op, target: k.target, site: k.site });
      const f = entryFacts(k.job);
      f.result = { record: rec.id, summary: rec.data.summary };
      f.doneNote = 'inspection recorded as ' + rec.id;
      taskEnd(id, 'done', null, 'inspection recorded as ' + rec.id, f.result);
    },
    survey(id, k) {
      const rec = writeInspection(id, { kind: 'survey', id: k.job || k.op, target: k.target, site: k.site, zone: k.zone, route0: k.route });
      const f = entryFacts(k.job);
      f.result = { record: rec.id, summary: rec.data.summary };
      f.doneNote = 'survey recorded as ' + rec.id;
      taskEnd(id, 'done', null, 'survey recorded as ' + rec.id, f.result);
    },
  };
  function grantClaim(id) {
    const r = S.robots[id];
    if (r.holder) {
      // Note: a work order that has finished and whose programs have ended frees the robot (runtime bookkeeping, after a 10 s grace for its recovery program).
      const ho = O.op.get(r.holder);
      const run = r.lastRun && O.runs && O.runs.get ? O.runs.get(r.lastRun) : null;
      const alive = run && (run.status === 'running' || run.status === 'waiting');
      if (ho && !O.op.finished(ho)) return;
      if (alive || r.move || r.task || now() - (ho ? ho.updated : 0) < 10) return;
      r.holder = null;
    }
    while (r.claims.length) {
      const c = r.claims.shift();
      const o = O.op.get(c.op), jo = O.op.get(c.job);
      if (!o || O.op.finished(o)) continue;
      if (!jo || O.op.finished(jo)) { failOp(o, 'E-ROB-0213', id, c.job + ' finished before it got ' + id); continue; }
      r.holder = c.job; r.lastRun = c.run || null;
      O.op.update(o, { status: 'done', note: c.job + ' holds ' + id });
      entryNote(c.job, id + ' assigned · ' + robotLocText(id));
      return;
    }
  }
  function robotTick(id, dt) {
    const r = S.robots[id], def = ROBOTS[id];
    if (!robotAlive(id)) {
      r.state = r.integrity <= 0.1 ? 'damaged' : 'depleted';
      if (r.move) moveEnd(id, 'failed', 'E-ROB-0207', id + ' ' + r.state + ' at ' + robotLocText(id));
      if (r.task) taskEnd(id, 'failed', 'E-ROB-0207', id + ' ' + r.state + ' at ' + robotLocText(id));
      return;
    }
    if (r.claims.length) grantClaim(id);
    if (r.move) {
      if (travel(id, r.move, dt)) moveEnd(id, 'done');
      return;
    }
    if (r.task) {
      const k = r.task;
      k.t += dt;
      r.state = 'working';
      drain(id, DRAW.work, dt);
      const o = O.op.get(k.op);
      if (o && !O.op.finished(o)) o.progress = Math.min(0.99, k.t / k.dur);
      if (k.t >= k.dur) { const f = TASK_DONE[k.kind]; if (f) f(id, k); else taskEnd(id, 'done'); }
      return;
    }
    if (r.edge) { r.state = 'idle'; drain(id, DRAW.idle, dt); return; }
    if (r.node === def.dock) {
      r.state = 'docked';
      if (powered(id + '.dock') && r.battery < def.capKWh) r.battery = Math.min(def.capKWh, r.battery + (1.5 * dt) / 3600);
    } else { r.state = 'idle'; drain(id, DRAW.idle, dt); }
  }
  // Note: sensor-only text: a damage statement needs a condition reading; without one the line says the condition was not observed.
  function conditionText(eid) {
    const e = O.equip.get(eid);
    if (!e) return eid + ': not found at site';
    if (SLOTS[eid]) {
      const m = slotInstalled(eid), st = m && S.modules[m];
      return eid + ': module ' + (m || 'none') + (st ? (st.integrity <= 0.2 ? ' destroyed (impact damage, housing breached)' : st.integrity < 0.9 ? ' damaged (integrity ' + Math.round(st.integrity * 100) + ' %)' : ' intact') : '');
    }
    let g = S.dmg[eid];
    const s = e.state || {};
    if (g === undefined && typeof s.integrity === 'number') g = s.integrity;
    if (g === undefined && typeof s.damage === 'number') g = 1 - s.damage;
    const extra = [];
    // Note: a declared condition observation (fraction of the part in service) stands for what the robot can see on site.
    if (g === undefined && O.memberOf(eid, 'condition') && e.impl && e.impl.read) {
      try { const smp = e.impl.read('condition', { local: 'robot' }); const v = smp && smp.v; const fr = O.isQty(v) ? O.qtyIn(v, '%') / 100 : typeof v === 'number' ? v / 100 : null; if (fr !== null && Number.isFinite(fr)) g = fr; } catch (err) { /* Note: unreadable condition; fall through. */ }
    }
    try { const pr = O.plant && O.plant.S && O.plant.S.radiators && O.plant.S.radiators[eid]; if (pr && pr.punctures) extra.push(pr.punctures + ' impact punctures' + (pr.leakLeft > 0.01 ? ', coolant vapour venting' : ', frozen coolant at the punctures')); } catch (err) { /* Note: PLANT internals absent. */ }
    if (s.punctured || s.puncture) extra.push('puncture visible');
    if (s.leak || s.leakRate) extra.push('fluid leak');
    if (typeof s.condition === 'string') extra.push(s.condition);
    const alive = O.equip.alive(eid);
    return eid + ': ' + (g === undefined ? 'condition not observed (no damage reading at this equipment)' : g <= 0.15 ? 'destroyed' : g < 0.9 ? 'damaged (visible, est. ' + Math.round(g * 100) + ' % serviceable)' : 'no visible damage') + (extra.length ? ' · ' + extra.join(', ') : '') + ' · indicator lamps ' + (alive ? 'lit' : 'dark');
  }
  function writeInspection(id, j) {
    const n = j.kind === 'survey' ? ++S.seq.survey : ++S.seq.insp;
    const rid = (j.kind === 'survey' ? 'records.survey.' : 'records.inspection.') + String(n).padStart(3, '0');
    const expo = (e) => (e ? (typeof e.exposure === 'string' ? e.exposure : e.exposure && e.exposure.zone) || (e.location && typeof e.location.exposure === 'string' ? e.location.exposure : null) : null);
    const zone = j.zone || expo(O.equip.get(j.target)) || null;
    const lines = [];
    if (j.target) lines.push(conditionText(j.target));
    if (zone) for (const e of O.equip.list((x) => expo(x) === zone && x.id !== j.target && x.kind !== 'module' && x.kind !== 'robot')) lines.push(conditionText(e.id));
    const summary = lines[0] || 'nothing recorded';
    return addRecord({
      id: rid, type: j.kind === 'survey' ? 'SURVEY' : 'INSPECTION', title: (j.kind === 'survey' ? 'Exterior survey ' : 'Inspection ') + (j.route0 || j.target || '') + ' · ' + fmtT(now()), category: 'log',
      data: { text: lines.join('\n'), findings: lines, summary, robot: id, site: NODES[j.site] ? NODES[j.site].label : j.site, zone },
      copies: [{ store: 'store.ops_servers', ok: true, t: now() }], provenance: { source: id, t: now(), note: 'robot on-site ' + (j.kind === 'survey' ? 'survey' : 'inspection') + ' (' + j.id + ')' }, readAt: ['term.ops.main', 'term.robotics.prog'],
    });
  }
  function defRobots() {
    for (const [id, d] of Object.entries(ROBOTS)) {
      const e = O.equip.add({
        id, label: d.label, kind: 'robot', subsystem: 'robotics', interfaces: [{ code: 'ROB_SVC', version: 1 }, { code: 'ROB_DRV', version: 1 }], host: 'ctl.robotics',
        location: { area: d.room, room: d.room + ' · robot bay' }, docTerminal: 'doc.robotics', tools: d.tools.slice(),
        impl: {
          alive: () => robotAlive(id),
          read: (f) => robotRead(id, f),
          set: (n, v, o) => robotSet(id, n, v, o),
          call: (m, a, o, ctx) => robotCall(id, m, a, o, ctx),
          damage: (sev, info) => { const r = S.robots[id]; const v = sevOf(sev); r.integrity = clamp(r.integrity - v, 0, 1); const m = (info && info.mechanism) || (sev && sev.mechanism) || ''; if (/impact|debris|blunt|fragment|overpressure|hypervelocity|heat|fire/.test(m) && v >= 0.05) r.sensors = Math.max(0, (r.sensors === undefined ? 1 : r.sensors) - 2 * v); return id + ' integrity ' + Math.round(r.integrity * 100) + ' %' + (r.sensors !== undefined && r.sensors < 0.5 ? ' · obstacle sensors failed' : ''); },
          inspect: () => ({ tools: d.tools.join(', '), dock: NODES[d.dock].label }),
        },
      });
      Object.defineProperty(e, 'exposure', { get: () => { const n = NODES[robotNode(id)]; if (!n || !n.exterior) return null; return n.kind === 'ext' ? n.id : 'ext.ring.s' + (n.sector + 1); }, enumerable: true, configurable: true });
      for (let k = 0; k < 6; k++) O.net.edge({ id: id + '~radio.s' + (k + 1), a: id, b: 'net.sector.' + (k + 1), kind: 'data', ok: () => robotSector(id) === k });
    }
  }

  // ------------------------------------------------------------ records and record stores
  const RSTORES = {
    'store.datahall_a': { label: 'Data hall A', room: 'Home Core · Data Hall A', sector: 0, bus: 'power.bus.s1', net: 'net.sector.1', capMB: 4e6, exposure: null, repl: [{ to: 'store.havend', delay: 600 }] },
    'store.ops_servers': { label: 'Operations servers', room: 'Operations Centre · SECTOR COMPUTERS', sector: 0, bus: 'power.bus.s1', net: 'net.core', capMB: 1e6, exposure: null, repl: [{ to: 'store.datahall_a', delay: 300 }, { to: 'store.havend', delay: 900 }] },
    'store.havend': { label: 'Data hall D (Haven D)', room: 'Haven D · Data Hall D', sector: 3, bus: 'power.bus.s4', net: 'net.sector.4', capMB: 4e6, exposure: null, repl: [{ to: 'store.datahall_a', delay: 600 }] },
    'store.observatory': { rx: true, label: 'Observatory archive', room: 'Observatory · CONTROL ROOM', sector: 1, bus: 'power.bus.s2', net: 'net.sector.2', capMB: 2e5, exposure: 'ext.ring.s2', repl: [{ to: 'store.datahall_a', weekly: true }] },
    'store.medical': { label: 'Medical records server', room: 'Home Core · Medical Centre', sector: 0, bus: 'power.bus.s1', net: 'net.sector.1', capMB: 5e4, exposure: null, repl: [{ to: 'store.datahall_a', weekly: true }] },
    'store.labs': { label: 'Science Wing lab storage', room: 'Science Wing · SCIENCE OFFICES', sector: 1, bus: 'power.bus.s2', net: 'net.sector.2', capMB: 1e5, exposure: null, repl: [{ to: 'store.datahall_a', weekly: true }] },
    'store.haven_a': { label: 'Haven A shelter log', room: 'Home Core · Haven A', sector: 0, bus: 'power.bus.s1', net: 'net.sector.1', capMB: 2e4, exposure: null, repl: [] },
    'records.observatory_plates': { label: 'Observatory plate archive (RX_STORE)', room: 'Observatory · CONTROL ROOM', sector: 1, bus: 'power.bus.s2', net: 'net.sector.2', capMB: 8e4, exposure: null, repl: [{ to: 'store.datahall_a', weekly: true }], rx: true, late: true },
    'records.incoming': { label: 'Comms reception archive', room: 'Operations Centre · COMMS equipment bay', sector: 0, bus: 'power.bus.s1', net: 'net.sector.1', capMB: 4000, exposure: null, repl: [{ to: 'store.ops_servers', delay: 60 }], rx: true },
  };
  const storeIntact = (sid) => { if (!RSTORES[sid]) return O.nodeAlive(sid); return integ(sid) > 0.05; };
  const storeOnline = (sid) => storeIntact(sid) && powered(sid);
  const recSize = (r) => (r.data && typeof r.data.sizeMB === 'number' ? r.data.sizeMB : r.data && typeof r.data.receivedMB === 'number' ? r.data.receivedMB : 0.05);
  function storeUsed(sid) { let u = 0; for (const r of O.records.list()) for (const c of r.copies || []) if (c.store === sid && c.ok !== false) u += recSize(r); return u; }
  function storeCount(sid) { let n = 0; for (const r of O.records.list()) for (const c of r.copies || []) if (c.store === sid && c.ok !== false) n++; return n; }
  function storeStatus(sid) { return !storeIntact(sid) ? 'destroyed' : !powered(sid) ? 'unpowered' : integ(sid) < 0.9 ? 'degraded' : 'online'; }
  function addRecord(r) {
    const rec = O.records.add(r);
    S.dynRecords[r.id] = JSON.parse(JSON.stringify(Object.assign({}, r, { copies: undefined })));
    S.copies[r.id] = rec.copies;
    // Note: receipts stay live on the saved copy so a receipt appended after the add is persisted.
    S.dynRecords[r.id].receipts = rec.receipts;
    return rec;
  }
  function copyState(r, c) {
    if (c.ok === false) return c.corrupt ? 'corrupt' : 'destroyed';
    if (!storeIntact(c.store)) return 'destroyed';
    if (!powered(c.store)) return 'unpowered';
    return 'intact';
  }
  function recordStatus(id, from) {
    const r = O.records.get(id);
    if (!r) return null;
    const copies = (r.copies || []).map((c) => {
      const st = copyState(r, c);
      const reach = st === 'intact' && (!from || O.net.reachable(from, c.store));
      return { store: c.store, t: c.t, state: st === 'intact' && !reach ? 'unreachable' : st };
    });
    const intact = copies.filter((c) => c.state === 'intact' || c.state === 'unreachable' || c.state === 'unpowered');
    return {
      id, copies, lost: (r.copies || []).length > 0 && intact.length === 0, lostAt: S.lost[id] !== undefined ? S.lost[id] : null,
      readable: (r.copies || []).length === 0 || copies.some((c) => c.state === 'intact'), exists: intact.length > 0 || (r.copies || []).length === 0,
    };
  }
  function damageStore(sid, sev, info, ev) {
    const before = integ(sid);
    S.dmg[sid] = clamp(before - sevOf(sev), 0, 1);
    let corrupted = 0;
    for (const r of O.records.list()) {
      for (const c of r.copies || []) {
        if (c.store !== sid || c.ok === false) continue;
        if (S.dmg[sid] <= 0.05 || O.rng.next() < sevOf(sev) * 0.8) { c.ok = false; c.corrupt = S.dmg[sid] > 0.05; c.lostAt = now(); corrupted++; S.copies[r.id] = r.copies; }
      }
    }
    checkLoss();
    return sid + ' integrity ' + Math.round(before * 100) + ' → ' + Math.round(S.dmg[sid] * 100) + ' % · ' + corrupted + ' record copies destroyed';
  }
  function checkLoss() {
    for (const r of O.records.list()) {
      if (!r.copies || !r.copies.length || S.lost[r.id] !== undefined) continue;
      if (r.copies.every((c) => c.ok === false || !storeIntact(c.store))) {
        S.lost[r.id] = now();
        O.diag.raise({ code: 'E-REC-0703', device: r.copies[0].store, detail: r.id + ' (' + (r.title || '') + '): no usable copy remains', record: r.id });
        H.events.emit('ops-record-lost', { id: r.id, t: now() });
      }
    }
  }
  // Note: REC_DRV.replicate: copies records born during the run from one store to another once their copy here is old enough (the pairs, delays and the weekly run are the replication programs').
  function replicateStore(sid, to, minAge) {
    const out = { copied: 0, skipped: 0, why: '' };
    if (!storeOnline(sid) || !storeOnline(to) || !O.net.reachable(sid, to)) { out.why = !storeOnline(sid) ? sid + ' ' + storeStatus(sid) : !storeOnline(to) ? to + ' ' + storeStatus(to) : 'no network path'; }
    for (const r of O.records.list()) {
      if (!r.copies || !r.copies.length || r.replicate === false) continue;
      const born = r.provenance && typeof r.provenance.t === 'number' ? r.provenance.t : -1;
      if (born < EPOCH0 && r.replicate !== true) continue;
      const c = r.copies.find((x) => x.store === sid && x.ok !== false);
      if (!c || r.copies.some((x) => x.store === to && x.ok !== false)) continue;
      if (now() - (c.t || 0) < minAge) continue;
      if (out.why) { out.skipped++; continue; }
      if (storeUsed(to) + recSize(r) > RSTORES[to].capMB) { out.skipped++; out.why = to + ' full'; continue; }
      const old = r.copies.findIndex((x) => x.store === to);
      if (old >= 0) r.copies.splice(old, 1);
      r.copies.push({ store: to, ok: true, t: now(), from: sid });
      S.copies[r.id] = r.copies;
      out.copied++;
    }
    return out;
  }
  function defStore(sid) {
    const d = RSTORES[sid];
    O.equip.add({
      id: sid, label: d.label, kind: 'store', subsystem: 'computers', interfaces: [{ code: 'REC_STORE', version: 1 }, { code: 'REC_DRV', version: 1 }], exposure: d.exposure, host: 'ctl.computers',
      location: { area: d.room.split(' · ')[0], room: d.room, sector: d.sector },
      impl: {
        alive: () => storeOnline(sid),
        read(f) {
          if (f === 'status') return O.sample(storeStatus(sid), sid);
          if (f === 'used') return O.sample(O.qty('DATA', Math.round(storeUsed(sid) * 10) / 10, 'MB'), sid);
          if (f === 'capacity') return O.sample(O.qty('DATA', d.capMB, 'MB'), sid);
          if (f === 'records') return O.sample(storeCount(sid), sid);
          return null;
        },
        call: (m, a, o, ctx) => storeCall(sid, m, a, o, ctx),
        damage: (sev, info) => applyDamage(sid, sev, info),
      },
    });
    damageHooks[sid] = (sev, info, ev) => damageStore(sid, sev, info, ev);
    if (d.rx) { const ent = O.entity.get(sid); if (ent && !ent.types.includes('RX_STORE')) ent.types.push('RX_STORE'); }
    cable(sid, d.net);
  }
  function defStores() {
    for (const sid of Object.keys(RSTORES)) if (!RSTORES[sid].late) defStore(sid);
    cable('records.incoming', 'comms.receiver_b');
  }
  function storeCall(sid, m, a, o, ctx) {
    if (m === 'replicate') {
      const to = idOf(a.to), age = qv(a.min_age, 'DURATION', 's');
      if (!RSTORES[to]) return rejectOp(o, 'E-REC-0704', sid, String(to) + ' is not a record store');
      const r = replicateStore(sid, to, age === null ? 0 : age);
      o.data.transient = true;
      return O.op.update(o, { status: 'done', result: r, note: r.copied + ' cop' + (r.copied === 1 ? 'y' : 'ies') + ' written to ' + to + (r.skipped ? ' · ' + r.skipped + ' waiting (' + r.why + ')' : '') });
    }
    if (m !== 'copy_record' && m !== 'write_copy') return rejectOp(o, 'R-DEV-0009', sid, 'unsupported');
    const rid = idOf(a.record), dest = idOf(a.destination);
    const r = O.records.get(rid);
    if (!r || !(r.copies || []).some((c) => c.store === sid && c.ok !== false)) return failOp(o, 'E-REC-0704', sid, sid + ' holds no intact copy of ' + rid);
    if (!RSTORES[dest]) return failOp(o, 'E-REC-0704', sid, dest + ' is not a record store');
    if (m === 'copy_record') return requestWork(sid, 'COPY_RECORD', o, { record: rid, destination: dest }, ctx);
    S.jobs[o.id] = { kind: 'copy', id: o.id, src: sid, dest, record: rid, left: 5 + recSize(r) / 10, job: entryOfCtx(ctx) };
    O.op.update(o, { status: 'running', note: 'copying ' + rid + ' to ' + dest });
  }
  function copyTick(j, dt) {
    const o = O.op.get(j.id);
    if (!o || O.op.finished(o)) { j.finished = true; return; }
    const r = O.records.get(j.record);
    if (!storeOnline(j.src) || !storeOnline(j.dest) || !O.net.reachable(j.src, j.dest)) { failOp(o, 'E-REC-0704', j.src, 'source or destination unavailable during copy'); j.finished = true; return; }
    if (storeUsed(j.dest) + recSize(r) > RSTORES[j.dest].capMB) { failOp(o, 'E-REC-0704', j.dest, j.dest + ' full'); j.finished = true; return; }
    j.left -= dt;
    if (j.left > 0) return;
    const i = r.copies.findIndex((x) => x.store === j.dest);
    if (i >= 0) r.copies.splice(i, 1);
    r.copies.push({ store: j.dest, ok: true, t: now(), from: j.src });
    S.copies[r.id] = r.copies;
    O.op.update(o, { status: 'done', progress: 1, note: 'copy written to ' + j.dest });
    j.finished = true;
  }
  O.recordStores = {
    list: () => Object.entries(RSTORES).map(([id, d]) => ({ id, label: d.label, location: d.room, sector: d.sector, status: storeStatus(id), powered: powered(id), integrity: integ(id), destroyed: !storeIntact(id), exposure: d.exposure, records: storeCount(id), usedMB: Math.round(storeUsed(id) * 10) / 10, capacityMB: d.capMB, replicates: d.repl.map((p) => p.to + (p.weekly ? ' at the weekly archive run (Sundays 03:00)' : ' after ' + p.delay + ' s')) })),
    record: (id, from) => recordStatus(id, from),
    // Note: an id whose record no longer exists (removed wayfinding / active_debris records in older saves) is not listed, and a listed record always carries a title.
    lost: () => Object.keys(S.lost).filter((id) => O.records.get(id)).map((id) => { const r = O.records.get(id); return { id, t: S.lost[id], title: r.title || r.name || id }; }),
    readable: (id, from) => { const s = recordStatus(id, from); return !!s && s.readable; },
    // Note: writes a new record into a store (science results, logs); fails when the store is destroyed, unpowered or full.
    append(dest, r) {
      r = r || {};
      if (!RSTORES[dest]) return { ok: false, error: dest + ' is not a record store' };
      if (!storeOnline(dest)) return { ok: false, error: dest + ' ' + storeStatus(dest) };
      const size = typeof r.sizeMB === 'number' ? r.sizeMB : 0.05;
      if (storeUsed(dest) + size > RSTORES[dest].capMB) return { ok: false, error: dest + ' full' };
      const pre = String(r.prefix || (r.type === 'OBSERVATION' || r.type === 'OBS' ? 'obs' : String(r.type || 'rec').toLowerCase())).replace(/[^a-z0-9_]/g, '_');
      S.seq.app = S.seq.app || {};
      const n = (S.seq.app[dest + '.' + pre] = (S.seq.app[dest + '.' + pre] || 0) + 1);
      const id = dest + '.' + pre + '_' + String(n).padStart(4, '0');
      const t = typeof r.t === 'number' ? r.t : now();
      addRecord({ id, type: r.type || 'RECORD', title: r.title || id, category: r.category || 'observatory', location: RSTORES[dest].room, readAt: r.readAt || null, data: Object.assign({ text: r.body || '', sizeMB: size }, r.data || {}), copies: [{ store: dest, ok: true, t }], provenance: { source: r.source || 'unknown', t, note: r.note || '' }, origin: r.origin, producedAt: r.producedAt, producedUncertaintyS: r.producedUncertaintyS });
      return { ok: true, id };
    },
  };

  // ------------------------------------------------------------ comms receiver (COM_RX) and reception archive
  // Note: receiver B front-end 0.4 kW idle, 3.5 kW receiving (COMMS-SERVICE §2); dish K1 sits on the despun mast (DWG-COMMS-CHAIN).
  const RX = 'comms.receiver_b';
  const DISH = 'comms.dish_k1';
  // Note: receiver B is the secondary chain (receiver A out of service since D177); its front-end limits the rate below the relay link capacity.
  const BAND_RATE = { S: 0.016, X: 0.1, 'Ka-1': 0.25, 'Ka-2': 0.6 };
  const CUTOUT_C = 58, CUTOUT_RESET_C = 50;
  // Note: relay A forwards in acknowledged 0.5 MB blocks; resume and priority changes happen only at block boundaries.
  // Note: the acknowledged block size is traffic policy data (O.traffic.config); 0.5 MB when the policy is absent.
  const rxBlockMB = () => (O.traffic && O.traffic.config().ackBlockBytes / 1e6) || 0.5;
  const BULK_MODES = ['off', 'after_essential'];
  function freshRx() { return { band: 'Ka-2', mode: 'standby', inhibited: false, cutout: false, warm: 0, point: 35, lock: false, rate: 0, integrity: 1, antenna: 1, tempFallback: 19, frontEnd: false, dishTrack: false, nextKey: null, xfer: null, waits: [], lastReceivedMB: 0, partial: {}, bulk: 'off' }; }
  let rxTherm = null;
  function rxTemp() {
    if (rxTherm && typeof rxTherm.tempC === 'function') { try { const v = rxTherm.tempC(); if (Number.isFinite(v)) return v; } catch (e) { /* Note: fall back to the local lumped model. */ } }
    return S.rx.tempFallback;
  }
  // Note: the software trip lives on thermal.controller_b (THERM-SERVICE §7); read over its hardwired inhibit line, not the data network.
  let rxTripCache = null;
  function tripSetting() {
    const out = { limit: 48, enabled: true, src: 'default' };
    const c = O.equip.get('thermal.controller_b');
    if (!c || !c.impl || typeof c.impl.read !== 'function') return out;
    if (!O.equip.alive('thermal.controller_b')) return { limit: null, enabled: false, src: 'controller dark' };
    try {
      const a = c.impl.read('high_temp_trip', { local: RX }), b = c.impl.read('trip_enabled', { local: RX });
      const lim = a && a.v !== null && a.v !== undefined ? (O.isQty(a.v) ? O.qtyIn(a.v, 'degC') : +a.v) : null;
      if (Number.isFinite(lim)) out.limit = lim;
      if (b && b.v !== null && b.v !== undefined) out.enabled = !!(typeof b.v === 'object' && 'v' in b.v ? b.v.v : b.v);
      out.src = 'thermal.controller_b';
    } catch (e) { /* Note: keep defaults. */ }
    return out;
  }
  const rxPowered = () => powered(RX) && S.rx.integrity > 0.2;
  const rxFrontEnd = () => rxPowered() && !S.rx.cutout;
  const rxReady = () => rxFrontEnd() && S.rx.warm >= 120 && !S.rx.inhibited;
  function rxModeText() { const x = S.rx; return x.integrity <= 0.2 ? 'damaged' : !powered(RX) ? 'unpowered' : x.cutout ? 'cut-out' : x.inhibited ? 'inhibited' : x.mode; }
  function rxRead(f) {
    const x = S.rx;
    if (f === 'temperature') return O.sample(degC(Math.round(rxTemp() * 10) / 10), RX);
    if (f === 'lock') return O.sample(!!x.lock, RX);
    if (f === 'pointing_error') return O.sample(O.qty('ANGLE', Math.round(x.point * 100) / 100, 'deg'), RX);
    if (f === 'ready') return O.sample(rxReady(), RX);
    if (f === 'mode') return O.sample(rxModeText(), RX);
    if (f === 'link_rate') return O.sample(O.qty('DATARATE', Math.round(x.rate * 1000) / 1000, 'Mbit/s'), RX);
    if (f === 'received') return O.sample(O.qty('DATA', Math.round(x.lastReceivedMB * 10) / 10, 'MB'), RX);
    if (f === 'band') return O.sample(x.band, RX);
    if (f === 'bulk') return O.sample(x.bulk || 'off', RX);
    if (f === 'front_end') return O.sample(!!x.frontEnd, RX);
    if (f === 'dish_track') return O.sample(!!x.dishTrack, RX);
    if (f === 'next_package') return O.sample(x.nextKey || 'none', RX);
    if (f === 'transferring') return O.sample(!!(x.xfer && x.lock), RX);
    if (f === 'package') return O.sample(x.xfer && x.xfer.key ? x.xfer.key : 'none', RX);
    if (f === 'package_rank') { const k = x.xfer && x.xfer.key, q = relayQueueNow(), i = k && q ? q.findIndex((v) => v.offerId === k) : -1; return O.sample(i < 0 ? 99 : i, RX); }
    if (f === 'relay_top') { const t = relayTop(); return O.sample(t ? t.offerId : 'none', RX); }
    if (f === 'relay_top_rank') { const t = relayTop(); return O.sample(t ? t.position : 99, RX); }
    return null;
  }
  function rxSet(n, v, o) {
    const raw = v && typeof v === 'object' && 'v' in v ? v.v : v && typeof v === 'object' && 'enum' in v ? v.enum : v;
    if (n === 'front_end' || n === 'dish_track') {
      const on = raw === true || raw === 'on' || raw === 'TRUE';
      if (n === 'front_end') S.rx.frontEnd = on; else S.rx.dishTrack = on;
      return O.op.update(o, { status: 'done', note: n + ' ' + (on ? 'on' : 'off') });
    }
    // Note: a requested relay package takes over at the next 0.5 MB block boundary of a transfer (none clears the request).
    if (n === 'next_package') {
      const k = raw === null || raw === undefined || raw === 'none' || raw === '' ? null : String(raw);
      S.rx.nextKey = k;
      return O.op.update(o, { status: 'done', note: 'next_package ' + (k || 'none') });
    }
    if (n === 'bulk') {
      const m = String(v && typeof v === 'object' && 'v' in v ? v.v : v);
      if (!BULK_MODES.includes(m)) return failOp(o, 'R-DEV-0009', RX, 'bulk must be off or after_essential');
      S.rx.bulk = m;
      return O.op.update(o, { status: 'done', note: 'bulk ' + m });
    }
    if (n !== 'band') return failOp(o, 'R-DEV-0009', RX, 'not a writable setting');
    const b = String(v && typeof v === 'object' && 'v' in v ? v.v : v);
    if (!BAND_RATE[b]) return failOp(o, 'R-DEV-0009', RX, 'band must be S, X, Ka-1 or Ka-2');
    S.rx.band = b;
    O.op.update(o, { status: 'done', note: 'band ' + b });
  }
  function rxCall(m, a, o, ctx) {
    if (m === 'receive') {
      const cid = idOf(a.contact), dest = idOf(a.destination);
      const c = cid && O.op.get(cid);
      if (!c) return rejectOp(o, 'E-COM-0601', RX, 'contact is not a known opportunity handle');
      if (!dest || !O.conforms(dest, 'RX_STORE')) return rejectOp(o, 'E-COM-0606', RX, String(dest) + ' is not an RX_STORE');
      return requestWork(RX, 'RECEIVE', o, { contact: cid, destination: dest }, ctx);
    }
    // Note: RX_DRV: done when the contact opens or its predicted opening is within lead; failed (E-COM-0601) if it closes or becomes unreachable first.
    const wo = entryOfCtx(ctx), woArgs = (wo && O.op.get(wo) && O.op.get(wo).args) || {};
    if (m === 'await_contact') {
      const cid = idOf(a.contact) || idOf(woArgs.contact), c = cid && O.op.get(cid);
      if (!c) return rejectOp(o, 'E-COM-0601', RX, 'contact is not a known opportunity handle');
      const lead = qv(a.lead, 'DURATION', 's');
      S.rx.waits.push({ op: o.id, contact: cid, lead: lead === null ? 0 : lead });
      O.op.update(o, { status: 'running', note: 'watching contact ' + cid + (lead ? ' · done ' + Math.round(lead) + ' s before its predicted opening' : '') });
      return;
    }
    // Note: RX_DRV: takes relay blocks at the link rate while the contact is open, the receiver ready and locked; stores the package (complete, or partial with its fraction when the contact ends).
    if (m === 'transfer') {
      const cid = idOf(a.contact) || idOf(woArgs.contact), dest = idOf(a.destination) || idOf(woArgs.destination);
      const c = cid && O.op.get(cid);
      if (!c) return rejectOp(o, 'E-COM-0601', RX, 'contact is not a known opportunity handle');
      if (!dest || !O.conforms(dest, 'RX_STORE')) return rejectOp(o, 'E-COM-0606', RX, String(dest) + ' is not an RX_STORE');
      if (S.rx.xfer) return rejectOp(o, 'E-COM-0602', RX, 'receiver B is already transferring (' + S.rx.xfer.op + ')');
      S.rx.xfer = { op: o.id, id: o.id, job: wo, contact: cid, dest, phase: 'acquiring', pkg: null, sizeMB: 0, gotMB: 0, notes: {}, created: now() };
      O.op.update(o, { status: 'running', note: 'transfer on contact ' + cid + ' → ' + dest });
      return;
    }
    return rejectOp(o, 'R-DEV-0009', RX, 'unsupported');
  }
  const relayCache = { t: -1, q: null };
  function relayQueueNow() {
    if (relayCache.t !== now()) { relayCache.t = now(); relayCache.q = relayOffers(); }
    return relayCache.q;
  }
  // Note: the top of the relay order is index 0 of the traffic queue; no rank number exists.
  const relayTop = () => { const q = relayQueueNow(); return q ? q[0] || null : null; };
  const oppClosed = (c) => !c || !!c.flags.closed || ['closed', 'unreachable', 'failed', 'rejected'].includes(c.status);
  const oppOpen = (c) => !!c && !oppClosed(c) && (!!c.flags.open || c.status === 'open');
  function oppEstOpen(c) { const d = (c && c.data) || {}; for (const k of ['open', 'estOpen', 'eta', 'start']) if (typeof d[k] === 'number') return d[k]; if (d.window && typeof d.window.open === 'number') return d.window.open; return null; }
  function endpointGeom(c) {
    const d = (c && c.data) || {};
    const ep = d.endpoint || d.relay || (c && c.device) || null;
    // Note: FLIGHT keeps data.rateMbps (current relay link capacity, 0 when no link) on the opportunity handle.
    const out = { elevation: null, rangeFactor: 1, band: d.band || 'Ka-2', rate: typeof d.rateMbps === 'number' ? d.rateMbps : null };
    if (out.rate !== null) return out;
    const e = ep && O.equip.get(ep);
    if (!e || !e.impl || !e.impl.read) return out;
    try {
      const el = e.impl.read('elevation', { local: RX }); if (el && el.v !== null && el.v !== undefined) out.elevation = O.isQty(el.v) ? O.qtyIn(el.v, 'deg') : +el.v;
      const rg = e.impl.read('range', { local: RX }); const km = rg && rg.v !== null && rg.v !== undefined ? (O.isQty(rg.v) ? O.qtyIn(rg.v, 'km') : +rg.v) : null;
      if (Number.isFinite(km) && km > 0) out.rangeFactor = clamp(Math.pow(20000 / km, 2), 0.1, 1);
    } catch (err) { /* Note: geometry unavailable; assume nominal. */ }
    return out;
  }
  function rxJobNote(j, key, text, code) {
    if (j.notes[key]) return;
    j.notes[key] = now();
    const o = O.op.get(j.id);
    if (o) { O.op.update(o, { note: text }); if (code) raise(code, o, RX, text); }
    entryNote(j.job, text);
  }
  // Note: traffic context of the receiver: live partial bytes per offer, the offer in transfer, room in the archive and the bulk request.
  function trafficCtx(dest) {
    const x = S.rx, j = x.xfer;
    const d = (j && j.dest) || dest || 'records.incoming';
    const partial = {};
    for (const [k, mb] of Object.entries(x.partial || {})) partial[k] = mb * 1e6;
    if (j && j.key) partial[j.key] = Math.max(partial[j.key] || 0, j.gotMB * 1e6);
    return { t: now(), bulk: x.bulk === 'after_essential', receiving: j && j.key ? j.key : null, partial, storeFreeBytes: RSTORES[d] ? Math.max(0, (RSTORES[d].capMB - storeUsed(d)) * 1e6) : undefined };
  }
  // Note: relay A forward queue: the traffic policy orders the startable offers (class, deadline, partial, creation, id).
  function relayOffers() { return O.traffic ? O.traffic.queue(trafficCtx()) : null; }
  function rxStartPackage(j, o, offer) {
    const x = S.rx;
    if (!offer) return false;
    j.pkg = j.key = offer.offerId; j.rank = offer.position; j.bulk = offer.class === 'bulk'; j.quality = undefined;
    const ds = O.sources.dataset(offer.datasetId);
    j.label = ds ? ds.title : offer.offerId;
    j.sizeMB = Math.max(offer.bytes, 1) / 1e6;
    j.startMB = j.gotMB = Math.min(j.sizeMB * 0.999, (x.partial && x.partial[j.key]) || 0);
    if (j.gotMB > 0) { O.op.update(o, { note: 'resuming ' + j.label + ' at ' + O.fmtNum(j.gotMB) + ' of ' + O.fmtNum(j.sizeMB) + ' MB' }); entryNote(j.job, 'resuming ' + j.label + ' at ' + O.fmtNum(j.gotMB) + ' of ' + O.fmtNum(j.sizeMB) + ' MB'); }
    return true;
  }
  function rxFirstOffer() { const q = relayOffers(); return q ? q[0] || null : null; }
  // Note: nothing startable: the next unit does not fit the archive (E-COM-0606), or relay A holds nothing for this contact (done, no record).
  function rxNothing(j, o) {
    const x = S.rx;
    const pend = O.traffic ? O.traffic.pending(trafficCtx(j.dest)) : [];
    const full = pend.find((v) => v.reason === O.traffic.reasons().store);
    const res = { record: null, receivedMB: 0, fraction: 0 };
    entryFacts(j.job).result = res;
    const list = pend.map((v) => v.offerId + ' (' + v.reason + ')').join(', ');
    if (full) failOp(o, 'E-COM-0606', RX, j.dest + ' full: the next unit of ' + full.offerId + ' (' + O.fmtNum(full.unitBytes / 1e6) + ' MB) does not fit · pending: ' + list, res);
    else { const txt = 'relay A has nothing startable for this contact' + (list ? ' · pending: ' + list : ''); O.op.update(o, { status: 'done', progress: 1, result: res, note: txt }); entryNote(j.job, txt, 1); }
    j.phase = 'ended';
    x.xfer = null; x.lock = false; x.rate = 0;
  }
  // Note: an offer requested through next_package takes over at a block boundary; the paused offer keeps its acknowledged blocks.
  function rxSwitch(j, o, edge) {
    const want = S.rx.nextKey;
    if (!want || want === j.key) { if (want) S.rx.nextKey = null; return false; }
    const q = relayOffers(), offer = q && q.find((v) => v.offerId === want);
    S.rx.nextKey = null;
    if (!offer) { rxJobNote(j, 'nokey' + want, 'next_package ' + want + ' is not queued at relay A; transfer continues with ' + (j.label || j.key)); return false; }
    if (!S.rx.partial) S.rx.partial = {};
    S.rx.partial[j.key] = edge;
    O.sources.setPartial(j.key, Math.round(edge * 1e6));
    const txt = (j.bulk ? 'bulk ' : '') + j.label + ' paused at ' + O.fmtNum(edge) + ' of ' + O.fmtNum(j.sizeMB) + ' MB (block boundary): next_package ' + want + ' requested';
    O.op.update(o, { note: txt }); entryNote(j.job, txt);
    rxStartPackage(j, o, offer);
    return true;
  }
  // Note: the record is the received part of the dataset: whole frames that arrived, with the byte fraction; nothing is cut out of prose.
  function writePackage(j, complete) {
    return O.sources.deliver(j.key, { t: now(), holder: j.dest, via: RX, contact: j.contact, bytesReceived: Math.round(j.gotMB * 1e6), complete });
  }
  function rxJobEnd(j, o, ok, code, detail) {
    const x = S.rx;
    let rec = null;
    if (ok || j.gotMB - (j.startMB || 0) > 0.01) rec = writePackage(j, ok);
    if (!x.partial) x.partial = {};
    // Note: the relay resends from the last acknowledged block, so a partial offer resumes at a block boundary.
    if (ok) delete x.partial[j.key];
    else if (j.key) { x.partial[j.key] = Math.floor(j.gotMB / rxBlockMB() + 1e-9) * rxBlockMB(); O.sources.setPartial(j.key, Math.round(x.partial[j.key] * 1e6)); }
    x.lastReceivedMB = j.gotMB;
    const res = { record: rec ? rec.id : null, receivedMB: j.gotMB, fraction: ok ? 1 : j.sizeMB ? j.gotMB / j.sizeMB : 0 };
    const f = entryFacts(j.job);
    f.result = res;
    if (ok) { f.doneNote = 'package stored as ' + rec.id; O.op.update(o, { status: 'done', progress: 1, result: res, note: 'package stored as ' + rec.id }); entryNote(j.job, 'package stored as ' + rec.id, 1); }
    else failOp(o, code, RX, detail + (rec ? ' · stored ' + O.fmtNum(j.gotMB) + ' of ' + O.fmtNum(j.sizeMB) + ' MB as ' + rec.id : ' · nothing received'), res);
    j.phase = 'ended';
    x.xfer = null; x.lock = false; x.rate = 0;
  }
  function rxTick(dt) {
    const x = S.rx;
    const pw = rxPowered();
    // Note: contact watches (await_contact) complete from the opportunity's reported state and predicted opening.
    if (x.waits.length) {
      for (let i = x.waits.length - 1; i >= 0; i--) {
        const w = x.waits[i], o = O.op.get(w.op), c = O.op.get(w.contact);
        if (!o || O.op.finished(o)) { x.waits.splice(i, 1); continue; }
        const est = oppEstOpen(c);
        if (oppClosed(c)) { x.waits.splice(i, 1); failOp(o, 'E-COM-0601', RX, 'contact ' + w.contact + ' ' + (c ? c.status : 'missing') + ' before reception began'); }
        else if (oppOpen(c) || (est !== null && est - now() <= w.lead)) { x.waits.splice(i, 1); O.op.update(o, { status: 'done', note: oppOpen(c) ? 'contact ' + w.contact + ' open' : 'contact ' + w.contact + ' opens in ' + Math.round(est - now()) + ' s' }); }
      }
    }
    const j = x.xfer;
    const o = j && O.op.get(j.op);
    if (j && (!o || O.op.finished(o))) x.xfer = null;
    // Note: on an open contact the transfer picks its offer first (the relay keeps queued blocks, so an interrupted offer resumes); with nothing startable the job ends here.
    if (x.xfer && x.xfer.pkg === null && oppOpen(O.op.get(x.xfer.contact))) { x.xfer.opened = true; if (!rxStartPackage(x.xfer, o, rxFirstOffer())) rxNothing(x.xfer, o); }
    if (x.xfer) {
      const c = O.op.get(j.contact);
      if (oppClosed(c)) {
        if (j.gotMB > (j.startMB || 0)) rxJobEnd(j, o, false, 'E-COM-0605', 'contact ended before the package was complete' + (Object.keys(j.notes).some((k) => /^trip|^cut/.test(k)) ? ' (reception interrupted by temperature protection)' : ''));
        else if (!j.opened) rxJobEnd(j, o, false, 'E-COM-0601', 'contact ' + j.contact + ' ' + (c ? c.status : 'missing') + ' before reception began');
        else rxJobEnd(j, o, false, x.inhibited ? 'E-COM-0603' : !pw ? 'E-COM-0602' : 'E-COM-0604', x.inhibited ? 'reception inhibited by the software temperature trip during the contact' : !pw ? 'receiver unpowered during the contact' : x.cutout ? 'front-end hardware cut-out during the contact' : !x.frontEnd ? 'front end not requested on during the contact' : 'no lock during the contact (pointing error ' + x.point.toFixed(2) + ' deg, band ' + x.band + ')');
      } else if (oppOpen(c)) {
        j.opened = true;
        const geom = endpointGeom(c);
        if (!pw) rxJobNote(j, 'unpowered', 'receiver has no supply', 'E-COM-0602');
        if (x.inhibited) rxJobNote(j, 'trip' + Math.floor(x.inhibitAt || 0), 'reception inhibited: receiver at ' + rxTemp().toFixed(1) + ' degC above the software trip on thermal.controller_b', 'E-COM-0603');
        if (x.cutout) rxJobNote(j, 'cut' + Math.floor(x.cutoutAt || 0), 'front-end hardware cut-out at ' + rxTemp().toFixed(1) + ' degC', 'E-COM-0607');
        const needPoint = x.band.startsWith('Ka') ? 0.2 : 0.5;
        const carrier = x.band === geom.band;
        const linkUp = geom.rate === null ? geom.elevation === null || geom.elevation > 3 : geom.rate > 0;
        const canLock = x.frontEnd && rxReady() && carrier && x.point < needPoint && x.antenna > 0.2 && linkUp;
        if (rxReady() && !carrier) rxJobNote(j, 'band' + x.band, 'no carrier in band ' + x.band + ' (relay forward traffic uses ' + geom.band + ')');
        if (canLock && !x.lock) { x.lock = true; j.phase = 'transferring'; O.op.update(o, { note: 'signal lock · transferring (' + O.fmtNum(j.sizeMB) + ' MB)' }); entryNote(j.job, 'signal lock · transferring ' + j.label + ' (' + O.fmtNum(j.sizeMB) + ' MB)'); }
        if (!canLock && x.lock) { x.lock = false; j.phase = 'acquiring'; O.op.update(o, { note: 'lock lost after ' + O.fmtNum(j.gotMB) + ' MB' }); entryNote(j.job, 'lock lost after ' + O.fmtNum(j.gotMB) + ' MB'); }
        if (x.lock) {
          if (!storeOnline(j.dest)) { rxJobNote(j, 'dest', j.dest + ' unavailable; received data cannot be stored', 'E-COM-0606'); x.rate = 0; }
          else {
            // Note: front-end noise rises above 40 degC and lowers the usable rate and data quality (THERM-SERVICE §7).
            const T = rxTemp();
            const noise = clamp(1 - (T - 40) / 30, 0.4, 1);
            x.rate = (geom.rate === null ? BAND_RATE[x.band] * geom.rangeFactor : Math.min(BAND_RATE[x.band], geom.rate)) * x.antenna * clamp(1 - x.point / (needPoint * 2), 0.3, 1) * clamp(x.integrity, 0.3, 1) * noise;
            j.quality = Math.min(j.quality === undefined ? 1 : j.quality, noise);
            const free = RSTORES[j.dest] ? RSTORES[j.dest].capMB - storeUsed(j.dest) : Infinity;
            const prevMB = j.gotMB;
            j.gotMB = Math.min(j.sizeMB, j.gotMB + (x.rate / 8) * dt);
            const edge = Math.floor(j.gotMB / rxBlockMB()) * rxBlockMB();
            if (j.gotMB >= free) { j.gotMB = Math.max(0, free); rxJobEnd(j, o, false, 'E-COM-0606', j.dest + ' full'); }
            else if (j.gotMB >= j.sizeMB - 1e-6) rxJobEnd(j, o, true);
            else {
              if (edge > prevMB) rxSwitch(j, o, edge);
              o.progress = j.gotMB / j.sizeMB;
              const eo = j.job && O.op.get(j.job);
              if (eo && !O.op.finished(eo)) eo.progress = o.progress;
            }
          }
        } else x.rate = 0;
      } else { x.lock = false; x.rate = 0; }
    }
    if (!x.xfer) { x.lock = false; x.rate = 0; }
    x.mode = x.frontEnd ? (x.warm >= 120 ? 'active' : 'warming') : 'standby';
    if (rxFrontEnd() && x.frontEnd && !x.inhibited) x.warm = Math.min(120, x.warm + dt); else x.warm = Math.max(0, x.warm - dt * 0.5);
    // Note: dish K1 slews at 0.5 deg/s while supplied and tracking is requested; unattended it drifts off the endpoint.
    const floor = 0.05 + (1 - x.antenna) * 0.6;
    if (pw && x.dishTrack && x.antenna > 0.2) x.point = Math.max(floor, x.point - 0.5 * dt);
    else if (!x.dishTrack) x.point = Math.min(35, x.point + 0.05 * dt);
    const T = rxTemp();
    // Note: the hardwired trip line is sampled once per world second (the setting changes only by Save or controller state).
    if (!rxTripCache || now() - rxTripCache.t >= 1 || now() < rxTripCache.t) rxTripCache = { t: now(), v: tripSetting() };
    const trip = rxTripCache.v;
    const inh = trip.enabled && trip.limit !== null && T > trip.limit;
    if (inh && !x.inhibited) { x.inhibited = true; x.inhibitAt = now(); }
    if (x.inhibited && (!trip.enabled || trip.limit === null || T < trip.limit - 3)) x.inhibited = false;
    // Note: fixed front-end hardware cut-out (not configurable) removes front-end power until it cools.
    if (!x.cutout && T > CUTOUT_C && pw) { x.cutout = true; x.cutoutAt = now(); O.diag.raise({ code: 'E-COM-0607', device: RX, detail: 'front-end cut-out at ' + T.toFixed(1) + ' degC (fixed ' + CUTOUT_C + ' degC)' }); }
    if (x.cutout && T < CUTOUT_RESET_C) x.cutout = false;
    const heat = !pw ? 0 : x.frontEnd && rxFrontEnd() && !x.inhibited ? 3.5 : x.cutout ? 0.1 : 0.4;
    setDemand(RX, heat + 0.1);
    if (rxTherm && typeof rxTherm.setHeat === 'function') { try { rxTherm.setHeat(heat); } catch (e) { /* Note: PLANT absent. */ } }
    // Note: local lumped fallback model, used only without PLANT thermal: 19 degC sink, 3.5 kW → about +25 K, 5 min time constant.
    x.tempFallback += (heat * 7 - (x.tempFallback - 19)) * (dt / 300);
  }
  function defComms() {
    O.equip.add({
      id: RX, label: 'Comms receiver B', kind: 'receiver', subsystem: 'comms', interfaces: [{ code: 'COM_RX', version: 1 }, { code: 'RX_DRV', version: 1 }], host: 'ctl.comms',
      location: { area: 'Operations Centre', room: 'Operations Centre · COMMS equipment bay', sector: 0 },
      impl: {
        alive: () => rxPowered(),
        read: (f) => rxRead(f), set: (n, v, o) => rxSet(n, v, o), call: (m, a, o, ctx) => rxCall(m, a, o, ctx),
        damage: (sev) => { S.rx.integrity = clamp(S.rx.integrity - sevOf(sev), 0, 1); return RX + ' integrity ' + Math.round(S.rx.integrity * 100) + ' %'; },
        inspect: () => ({ cooling: 'thermal.loop_b', supply: 'power.bus.s1', antenna: DISH, archive: 'records.incoming', protection: 'software trip on thermal.controller_b; fixed front-end cut-out ' + CUTOUT_C + ' degC' }),
      },
    });
    O.equip.add({
      id: DISH, label: 'Mast dish K1 (despun mast, Ka band)', kind: 'antenna', subsystem: 'comms', interfaces: [], exposure: 'ext.spindle',
      location: { area: 'Exterior', room: 'Despun spindle · comms mast', sector: 5 },
      impl: { alive: () => S.rx.antenna > 0.2, damage: (sev) => { S.rx.antenna = clamp(S.rx.antenna - sevOf(sev), 0, 1); return DISH + ' integrity ' + Math.round(S.rx.antenna * 100) + ' %'; } },
    });
    cable(RX, 'net.sector.1');
    cable(DISH, RX);
  }

  // ------------------------------------------------------------ fabrication (FAB_CTL)
  const FAB = 'fab.printer_a';
  const FAB_JOBS = {
    'fab.jobs.link_module_cl2': { title: 'CL-2 control-link module (housing print, board assembly, link test)', minutes: 150, qaMin: 10, kW: 2.4, heat: 2.0, inputs: [{ stock: 'stores.kit.link_board_cl2', qty: 1 }], feed: [{ stock: 'stores.feed.polymer_pa12', kg: 0.25 }, { stock: 'stores.feed.aluminium_wire', kg: 0.15 }], out: { name: 'Control-link module (fabricated)', model: 'CLM-2 Rev C', category: 'control-link modules', type: 'CTL_LINK', spec: { class: 'CL-2', connector: 'SC-12' } }, qaPass: 0.93 },
    'fab.jobs.coolant_cartridge': { title: 'Coolant make-up cartridge 4 L', minutes: 45, qaMin: 5, kW: 0.8, heat: 0.5, inputs: [{ stock: 'stores.vault.coolant_concentrate', qty: 2 }], feed: [{ stock: 'stores.feed.polymer_pa12', kg: 0.3 }], out: { name: 'Coolant make-up cartridge 4 L (fabricated)', model: 'CMC-4', category: 'coolant', type: 'COOLANT', spec: { volume: '4 L', fluid: 'propylene glycol 40 %' } }, qaPass: 1 },
    'fab.jobs.bracket_m6': { title: 'M6 bracket set', minutes: 18, qaMin: 2, kW: 4.5, heat: 3.8, inputs: [], feed: [{ stock: 'stores.feed.aluminium_wire', kg: 0.4 }], out: { name: 'Mounting bracket M6 (fabricated)', model: 'BR-M6', category: 'structure', type: 'BRACKET', spec: {} }, qaPass: 0.98 },
    'fab.jobs.radiator_patch': { title: 'Radiator panel patch kit', minutes: 85, qaMin: 5, kW: 5.5, heat: 4.8, inputs: [], feed: [{ stock: 'stores.feed.aluminium_wire', kg: 1.2 }], out: { name: 'Radiator patch plate (fabricated)', model: 'RP-300', category: 'thermal', type: 'PATCH', spec: { size: '300 × 300 mm' } }, qaPass: 0.97 },
    'fab.jobs.seal_kit': { title: 'Door seal kit', minutes: 36, qaMin: 4, kW: 2.2, heat: 1.8, inputs: [], feed: [{ stock: 'stores.feed.polymer_pa12', kg: 0.5 }], out: { name: 'Door seal kit (fabricated)', model: 'DS-2', category: 'boundaries', type: 'SEAL_KIT', spec: { fits: 'pedestrian leaves, gate membranes' } }, qaPass: 0.96 },
  };
  let fabTherm = null;
  function fabTemp() {
    if (fabTherm && typeof fabTherm.tempC === 'function') { try { const v = fabTherm.tempC(); if (Number.isFinite(v)) return v; } catch (e) { /* Note: fallback below. */ } }
    return S.fab.tempFallback === undefined ? 22 : S.fab.tempFallback;
  }
  const fabUp = () => powered(FAB) && integ(FAB) > 0.2;
  const feedKg = () => Object.keys(S.stock).filter((id) => (stockDef(id) || {}).type === 'FEEDSTOCK').reduce((a, id) => a + S.stock[id].qty - reservedQty(S.stock[id]), 0);
  const fabWord = (v) => (v && typeof v === 'object' && 'v' in v ? v.v : v && typeof v === 'object' && 'enum' in v ? v.enum : v);
  // Note: inputs of an order: kits per unit and feedstock per unit (FAB-SERVICE §2).
  const fabNeed = (J, n) => J.inputs.map((x) => ({ stock: x.stock, qty: x.qty * n })).concat(J.feed.map((x) => ({ stock: x.stock, qty: Math.round(x.kg * n * 1000) / 1000, feed: true })));
  // Note: RC17-regress-3: one reservation key for every call without an order (reserve, release, build, unit start), never the op id of the single call.
  const FAB_NO_ORDER = 'fab.no_order';
  const fabHolder = (order) => order || FAB_NO_ORDER;
  // Note: a build restored from an older save has no holder field; its key was the order.
  const fabHolderOf = (fj) => fj.holder || fj.order;
  function fabCall(m, a, o, ctx) {
    const jid = idOf(a.job !== undefined ? a.job : a.record);
    const J = jid && FAB_JOBS[jid];
    const qty = () => Math.round(typeof a.quantity === 'object' && a.quantity ? a.quantity.v : +a.quantity);
    if (m === 'fabricate') {
      if (!J || !O.conforms(jid, 'FAB_JOB')) return rejectOp(o, 'E-FAB-0505', FAB, String(jid) + ' is not a supported FAB_JOB for ' + FAB);
      if (!O.records.available(jid)) return rejectOp(o, 'E-FAB-0505', FAB, 'job record ' + jid + ' is not readable');
      const n = qty();
      if (!(n >= 1 && n <= 10)) return rejectOp(o, 'E-FAB-0505', FAB, 'quantity must be 1 to 10');
      return requestWork(FAB, 'FABRICATE', o, { record: jid, quantity: n }, ctx);
    }
    const order = entryOfCtx(ctx) || idOf(fabWord(a.order));
    if (m === 'claim') {
      const F = S.fab;
      if (!order) return rejectOp(o, 'E-FAB-0505', FAB, 'no order: the calling program was not started by a fabricate request');
      if (F.holder === order) return O.op.update(o, { status: 'done', note: order + ' already holds ' + FAB });
      (F.claims = F.claims || []).push({ op: o.id, job: order, run: (ctx && ctx.run) || null });
      return O.op.update(o, { status: 'accepted', note: 'claim for ' + order + (F.holder ? ' · waiting behind ' + F.holder : '') });
    }
    if (m === 'release') { if (S.fab.holder === order) S.fab.holder = null; return O.op.update(o, { status: 'done', note: order + ' released ' + FAB }); }
    // Note: FAB_DRV: reserves kits and feedstock for the whole order in the inventory record (IF-FAB-CTL-001).
    if (m === 'reserve_inputs') {
      if (!J) return rejectOp(o, 'E-FAB-0505', FAB, String(jid) + ' is not a supported FAB_JOB');
      const n = qty();
      if (!(n >= 1 && n <= 10)) return rejectOp(o, 'E-FAB-0505', FAB, 'quantity must be 1 to 10');
      const holder = fabHolder(order);
      const need = fabNeed(J, n);
      for (const x of need) {
        const st = S.stock[x.stock];
        const free = st ? st.qty - reservedQty(st) : 0;
        if (free + 1e-9 < x.qty) return failOp(o, x.feed ? 'E-FAB-0501' : 'E-FAB-0502', FAB, x.stock + ': need ' + x.qty + ' ' + (stockDef(x.stock) || {}).unit + ', unreserved ' + Math.round(free * 1000) / 1000);
      }
      for (const x of need) reserve(x.stock, x.qty, holder, FAB);
      O.op.update(o, { status: 'done', note: 'reserved inputs for ' + n + ' × ' + J.title + ' (' + holder + ')' });
      entryNote(order, 'inputs reserved for ' + n + ' × ' + J.title);
      return;
    }
    if (m === 'release_inputs') {
      const holder = fabHolder(order);
      for (const id of Object.keys(S.stock)) release(id, holder, 'order ended');
      return O.op.update(o, { status: 'done', note: 'unconsumed reservations of ' + holder + ' released' });
    }
    // Note: FAB_DRV: builds units one after another; each unit draws its inputs at start, its power and heat while running, and is QA-tested; after_qa_fail decides whether a failed unit ends the build.
    if (m === 'build') {
      if (!J) return rejectOp(o, 'E-FAB-0505', FAB, String(jid) + ' is not a supported FAB_JOB');
      const n = qty();
      if (!(n >= 1 && n <= 10)) return rejectOp(o, 'E-FAB-0505', FAB, 'quantity must be 1 to 10');
      if (S.fab.build) return rejectOp(o, 'E-FAB-0503', FAB, FAB + ' is building ' + S.fab.build.op);
      const after = String(fabWord(a.after_qa_fail) || 'stop');
      S.fab.build = { id: o.id, op: o.id, order: order || o.id, holder: fabHolder(order), job: jid, qty: n, done: 0, failedQA: 0, unitT: 0, unitStarted: false, state: 'running', outputs: [], afterQa: after === 'continue' ? 'continue' : 'stop', created: now() };
      S.fab.jobs[o.id] = S.fab.build;
      O.op.update(o, { status: 'running', note: 'building ' + n + ' × ' + J.title + ' (' + (J.minutes + J.qaMin) + ' min per unit)' });
      return;
    }
    // Note: FAB_DRV: stops the build after the current step; a running unit is abandoned (its consumed inputs are not returned).
    if (m === 'stop') {
      const b = S.fab.build;
      if (!b) return O.op.update(o, { status: 'done', note: FAB + ' not building' });
      const bo = O.op.get(b.op);
      fabFail(b, bo, 'E-FAB-0508', 'build stopped at unit ' + (b.done + 1) + ' of ' + b.qty + (b.unitStarted ? ' (unit abandoned)' : ''));
      return O.op.update(o, { status: 'done', note: 'stopped ' + b.op });
    }
    return rejectOp(o, 'R-DEV-0009', FAB, 'unsupported');
  }
  function fabNote(fj, key, text, code) {
    const k = key + ':' + fj.done;
    fj.notes = fj.notes || {};
    if (fj.notes[k]) return;
    fj.notes[k] = now();
    const o = O.op.get(fj.id);
    if (o) { O.op.update(o, { note: text }); if (code) raise(code, o, FAB, text); }
    entryNote(fj.order, text);
  }
  // Note: consumes the reserved quantity of one unit from a stock line (reservation and recorded quantity together).
  function consumeReserved(stock, qty, job) {
    const st = S.stock[stock];
    if (!st) return false;
    const res = st.reservations.find((r) => r.job === job && r.state === 'reserved');
    if (res) { res.qty = Math.round((res.qty - qty) * 1000) / 1000; if (res.qty <= 1e-9) st.reservations.splice(st.reservations.indexOf(res), 1); }
    st.qty = Math.round((st.qty - qty) * 1000) / 1000;
    st.history.push({ t: now(), event: 'consumed ' + qty + ' ' + (stockDef(stock) || {}).unit + ' by ' + job });
    return true;
  }
  // Note: quantity of a stock line one order may draw: the recorded quantity less what other orders have reserved.
  const fabFree = (stock, order) => { const st = S.stock[stock]; return st ? st.qty - st.reservations.filter((r) => r.state === 'reserved' && r.job !== order).reduce((a, r) => a + r.qty, 0) : 0; };
  function fabTick(dt) {
    const F = S.fab;
    if (F.claims && F.claims.length) {
      const ho = F.holder && O.op.get(F.holder);
      // Note: a finished order whose build has ended frees the fabricator after 10 s (runtime bookkeeping).
      if (F.holder && (!ho || (O.op.finished(ho) && !F.build && now() - ho.updated >= 10))) F.holder = null;
      while (!F.holder && F.claims.length) {
        const c = F.claims.shift(), co = O.op.get(c.op), jo = O.op.get(c.job);
        if (!co || O.op.finished(co)) continue;
        if (!jo || O.op.finished(jo)) { failOp(co, 'E-FAB-0505', FAB, c.job + ' finished before it got ' + FAB); continue; }
        F.holder = c.job;
        O.op.update(co, { status: 'done', note: c.job + ' holds ' + FAB });
        entryNote(c.job, FAB + ' assigned');
      }
    }
    let heat = 0.15, kW = 0.2;
    const fj = F.build;
    const o = fj && O.op.get(fj.op);
    if (fj && (!o || O.op.finished(o))) F.build = null;
    if (F.build) {
      const J = FAB_JOBS[fj.job];
      if (!fabUp()) { fj.state = 'stalled'; fabNote(fj, 'stall', FAB + ' has no supply or is damaged; unit ' + (fj.done + 1) + ' paused', 'E-FAB-0503'); }
      else if (fabTemp() > 55) { fj.state = 'paused'; fabNote(fj, 'hot', 'build chamber ' + fabTemp().toFixed(1) + ' degC above the hardware limit 55 degC; paused until it cools', 'E-FAB-0504'); }
      else {
        if (!fj.unitStarted) {
          // Note: RC16-g4b-7: a unit starts only when its kit and feedstock are on the line and not reserved by another order.
          const kitShort = J.inputs.find((x) => fabFree(x.stock, fabHolderOf(fj)) + 1e-9 < x.qty);
          if (kitShort) { fabFail(fj, o, 'E-FAB-0502', 'kit ' + kitShort.stock + ' unavailable (' + Math.round(fabFree(kitShort.stock, fabHolderOf(fj)) * 1000) / 1000 + ' ea free of other reservations, unit needs ' + kitShort.qty + ')'); return; }
          const short = J.feed.find((x) => fabFree(x.stock, fabHolderOf(fj)) + 1e-9 < x.kg);
          if (short) { fabFail(fj, o, 'E-FAB-0501', 'feedstock ' + short.stock + ' unavailable (' + Math.round(fabFree(short.stock, fabHolderOf(fj)) * 1000) / 1000 + ' kg free of other reservations, unit needs ' + short.kg + ' kg)'); return; }
          for (const x of J.feed) consumeReserved(x.stock, x.kg, fabHolderOf(fj));
          for (const x of J.inputs) consumeReserved(x.stock, x.qty, fabHolderOf(fj));
          fj.unitStarted = true; fj.unitT = 0; fj.state = 'running';
          stockChanged();
          O.op.update(o, { note: 'unit ' + (fj.done + 1) + ' of ' + fj.qty + ' started' });
          entryNote(fj.order, 'unit ' + (fj.done + 1) + ' of ' + fj.qty + ' started');
        }
        if (fj.unitStarted) {
          fj.state = 'running'; heat = J.heat; kW = J.kW;
          fj.unitT += dt;
          const dur = (J.minutes + J.qaMin) * 60;
          o.progress = (fj.done + fj.unitT / dur) / fj.qty;
          const eo = fj.order && O.op.get(fj.order);
          if (eo && eo !== o && !O.op.finished(eo)) eo.progress = o.progress;
          if (fj.unitT >= dur) fabUnitDone(fj, J, o);
        }
      }
    }
    setDemand(FAB, kW);
    if (fabTherm && typeof fabTherm.setHeat === 'function') { try { fabTherm.setHeat(heat); } catch (e) { /* Note: PLANT absent. */ } }
    const tf = F.tempFallback === undefined ? 22 : F.tempFallback;
    F.tempFallback = tf + (heat * 6 - (tf - 22)) * (dt / 600);
  }
  function fabFail(fj, o, code, detail) {
    fj.state = 'failed'; fj.unitStarted = false;
    const res = { outputs: fj.outputs.slice(), failedQA: fj.failedQA };
    entryFacts(fj.order).result = res;
    if (o) failOp(o, code, FAB, detail, res);
    if (S.fab.build === fj) S.fab.build = null;
  }
  // Note: exactly-once output: the unit counter and the stock addition change in the same tick and persist together.
  function fabUnitDone(fj, J, o) {
    fj.done++; fj.unitStarted = false; fj.unitT = 0;
    const pass = O.rng.next() < J.qaPass;
    if (!pass) {
      fj.failedQA++;
      if (fj.afterQa !== 'continue' || fj.done >= fj.qty) { fabFail(fj, o, 'E-FAB-0506', 'unit ' + fj.done + ' failed its acceptance test (' + J.title + '); scrapped, not stocked'); return; }
      raise('E-FAB-0506', o, FAB, 'unit ' + fj.done + ' failed its acceptance test (' + J.title + '); scrapped, not stocked; build continues');
      O.op.update(o, { note: 'unit ' + fj.done + ' scrapped after QA; build continues' });
      return;
    }
    const sid = 'stores.fab.' + fj.job.replace(/^fab\.jobs\./, '') + '_' + String(++S.fab.seq).padStart(3, '0');
    addDynamicStock({ id: sid, name: J.out.name, model: J.out.model, category: J.out.category, types: ['STOCK<' + J.out.type + '>', 'STOCK'], type: J.out.type, unit: 'ea', spec: Object.assign({}, J.out.spec) }, 1, 'F',
      { t: now(), result: 'acceptance test passed', source: FAB + ' QA · ' + fj.order, note: J.title });
    fj.outputs.push(sid);
    const res = { outputs: fj.outputs.slice(), stock: fj.outputs[0], failedQA: fj.failedQA };
    entryFacts(fj.order).result = res;
    if (fj.done >= fj.qty) {
      if (fj.failedQA) fabFail(fj, o, 'E-FAB-0506', fj.failedQA + ' of ' + fj.qty + ' units failed their acceptance test; ' + fj.outputs.length + ' stocked');
      else { O.op.update(o, { status: 'done', progress: 1, result: res, note: 'all ' + fj.qty + ' units stocked: ' + fj.outputs.join(', ') }); entryNote(fj.order, 'all ' + fj.qty + ' units stocked: ' + fj.outputs.join(', '), 1); S.fab.build = null; }
    } else { O.op.update(o, { note: 'unit ' + fj.done + ' stocked as ' + sid }); entryNote(fj.order, 'unit ' + fj.done + ' stocked as ' + sid); }
  }
  function defFab() {
    for (const [id, J] of Object.entries(FAB_JOBS)) {
      O.records.add({ id, type: 'FAB_JOB', title: J.title, category: 'config', data: { text: fabJobText(id), inputs: J.inputs, feed: J.feed, minutes: J.minutes, qaMinutes: J.qaMin, powerKW: J.kW, output: J.out }, copies: [], provenance: { source: 'fabrication job library', t: EPOCH0 - 800 * DAY, note: 'documented job' } });
    }
    O.equip.add({
      id: FAB, label: 'Fabricator A', kind: 'fabricator', subsystem: 'fabrication', interfaces: [{ code: 'FAB_CTL', version: 1 }, { code: 'FAB_DRV', version: 1 }], host: 'ctl.fabrication',
      location: { area: 'Fabrication Hall', room: 'Fabrication Hall', sector: 5 }, docTerminal: 'doc.robotics',
      impl: {
        alive: () => fabUp(),
        read(f) {
          const fj = S.fab.build;
          if (f === 'feedstock') return O.sample(O.qty('MASS', Math.round(feedKg() * 100) / 100, 'kg'), FAB);
          if (f === 'queue') return O.sample(Object.entries(S.entry).filter(([oid, e]) => e.dev === FAB && O.op.get(oid) && !O.op.finished(O.op.get(oid))).length, FAB);
          if (f === 'building') return O.sample(!!fj, FAB);
          if (f === 'state') return O.sample(fj ? fj.state : 'idle', FAB);
          if (f === 'temperature') return O.sample(degC(Math.round(fabTemp() * 10) / 10), FAB);
          if (f === 'progress') { const J = fj && FAB_JOBS[fj.job]; return O.sample(pct(J && fj.unitStarted ? fj.unitT / ((J.minutes + J.qaMin) * 60) : 0), FAB); }
          return null;
        },
        call: (m, a, o, ctx) => fabCall(m, a, o, ctx),
        damage: (sev, info) => applyDamage(FAB, sev, info),
      },
    });
    cable(FAB, 'net.sector.6');
  }
  function fabJobText(id) {
    const J = FAB_JOBS[id];
    return [id + ' · ' + J.title, 'Inputs: ' + (J.inputs.map((i) => i.qty + ' × ' + i.stock).join(', ') || 'none'), 'Feedstock: ' + J.feed.map((f) => f.kg + ' kg ' + f.stock).join(', '), 'Process: ' + J.minutes + ' min at ' + J.kW + ' kW, QA ' + J.qaMin + ' min', 'Output: 1 × ' + J.out.name + ' (STOCK<' + J.out.type + '>) at Fabrication Hall output rack'].join('\n');
  }
  O.fab = {
    jobs: () => Object.values(S.fab.jobs).map((fj) => { const o = O.op.get(fj.id); return { id: fj.id, job: fj.job, title: FAB_JOBS[fj.job].title, qty: fj.qty, done: fj.done, state: o && O.op.finished(o) ? o.status : fj.state, outputs: fj.outputs.slice(), failedQA: fj.failedQA, created: fj.created }; }),
    library: () => Object.keys(FAB_JOBS).map((id) => ({ id, title: FAB_JOBS[id].title, text: fabJobText(id) })),
  };

  // ------------------------------------------------------------ docking and exterior access (DCK_CTL)
  const DCK = 'docking.sequencer';
  // Note: FIX-F2: port and airlock pressure states belong to the plant airlocks (hatches, valves, depress pump, lock volume); the sequencer runs their cycles.
  function freshDock() { return { ports: { port_a: {}, port_b: { note: 'no vehicle docked' }, hull_airlock: {} }, collarSync: false, collarT: 0, busy: null }; }
  const PORT_LOCK = { port_a: 'port_a', port_b: 'port_b', hull_airlock: 'hull_6' };
  const lockOf = (port) => (O.atmo && O.atmo.lock && PORT_LOCK[port] ? O.atmo.lock(PORT_LOCK[port]) : null);
  const portSt = (port) => { const v = lockOf(port); return v ? v.state : 'unknown'; };
  const MISSION = { hull_survey_s6: { site: 'ext.ring.s6', zone: 'ext.ring.s6' }, hull_survey_s4: { site: 'ext.ring.s4', zone: 'ext.ring.s4' }, radiator_survey_b: { site: 'site.radiator_b', zone: 'ext.ring.s4', target: 'thermal.radiator_b' }, spindle_survey: { site: 'ext.spindle', zone: 'ext.spindle' } };
  const dockUp = () => powered(DCK) && integ(DCK) > 0.2;
  // Note: starts a port pressure cycle; returns {ok, id} or {ok: false, why}. ownerId = operation (or mission) that asked for it.
  function startCycle(port, to, ownerId) {
    const D = S.dock, p = D.ports[port];
    const no = (why) => ({ ok: false, why });
    if (!p) return no('unknown port ' + port);
    const st = portSt(port);
    if (st === to) return no(port + ' is already ' + to);
    if (st === 'cycling' || D.busy) return no('sequence ' + (D.busy || (lockOf(port) || {}).seqId) + ' in progress');
    if (!dockUp()) return no(DCK + ' has no supply');
    const cid = 'CYC-' + ownerId;
    D.busy = cid;
    S.jobs[cid] = { kind: 'cycle', id: cid, owner: ownerId, port, from: st, to, seq: null };
    return { ok: true, id: cid };
  }
  function dckCall(m, a, o, ctx) {
    const D = S.dock;
    const word = (v) => String(v && typeof v === 'object' && 'v' in v ? v.v : v && typeof v === 'object' && 'enum' in v ? v.enum : v);
    if (m === 'cycle') {
      const port = word(a.port);
      if (!D.ports[port]) return rejectOp(o, 'E-DCK-0805', DCK, 'unknown port ' + port);
      return requestWork(DCK, 'CYCLE', o, { port }, ctx);
    }
    if (m === 'mission') {
      const route = word(a.route);
      if (!MISSION[route]) return rejectOp(o, 'E-DCK-0804', DCK, 'unknown route ' + route);
      return requestWork(DCK, 'MISSION', o, { route }, ctx);
    }
    // Note: DCK_DRV primitive: one lock pressure cycle through the plant airlock sequence.
    if (m === 'lock_cycle') {
      const port = word(a.port);
      if (!D.ports[port]) return rejectOp(o, 'E-DCK-0805', DCK, 'unknown port ' + port);
      let to = word(a.to);
      const st = portSt(port);
      if (to === 'opposite') to = st === 'pressurised' ? 'vented' : 'pressurised';
      if (to !== 'vented' && to !== 'pressurised') return rejectOp(o, 'E-DCK-0805', DCK, 'to must be vented, pressurised or opposite');
      const r = startCycle(port, to, o.id);
      if (!r.ok) return rejectOp(o, /supply/.test(r.why) ? 'E-DCK-0804' : 'E-DCK-0805', DCK, r.why);
      O.op.update(o, { status: 'running', note: port + ': ' + (to === 'vented' ? 'pump-down' : 'repressurisation') + ' from ' + st });
      const job = entryOfCtx(ctx);
      if (job) entryNote(job, port + ': ' + (to === 'vented' ? 'pump-down' : 'repressurisation') + ' (' + o.id + ')');
      return;
    }
    return rejectOp(o, 'R-DEV-0009', DCK, 'unsupported');
  }
  // Note: G21.5: the equipment a port's passage depends on: the hatch on its route edge, else the lock card (parts expanded by the supply walk).
  function portHatch(port) {
    const e = EDGES.find((x) => x.airlock === port && x.hatch);
    if (e) return e.hatch;
    const v = lockOf(port);
    return v ? v.id : null;
  }
  function cycleEnd(j, o, code, detail) {
    const D = S.dock, v = lockOf(j.port);
    j.finished = true; D.busy = null;
    if (code) {
      // Note: G21.5: a cycle that fails on an unpowered lock keeps the hatch and the open breaker, so the failed order names its remedy.
      const noSup = v && v.powered === false ? noSupplyWhy(v.id) : null;
      if (noSup) detail += ' · ' + noSup;
      if (noSup && o) o.flags.blockedAt = { at: portHatch(j.port), why: noSup };
      j.failed = true; j.failCode = code; j.failDetail = j.port + ': ' + detail;
      if (o && !O.op.finished(o) && o.id === j.owner) failOp(o, code, DCK, j.failDetail);
      return;
    }
    D.log = (D.log || []).concat([{ t: now(), port: j.port, to: j.to, by: j.owner }]).slice(-40);
    const txt = j.port + ' ' + j.to + ' · lock ' + v.pressureKPa.toFixed(1) + ' kPa · ' + v.pumpedKg.toFixed(1) + ' kg returned to the cabin, ' + v.ventedKg.toFixed(1) + ' kg vented (totals)';
    if (o && !O.op.finished(o) && o.id === j.owner) O.op.update(o, { status: 'done', progress: 1, note: txt });
    else if (o) O.op.update(o, { note: txt });
  }
  function dockTick(dt) {
    const D = S.dock;
    // Note: the despun spindle transfer collar synchronises with the ring in 90 s while supplied and requested.
    const collarOk = dockUp() && integ('docking.transfer_collar') > 0.2;
    if (D.collarWanted && collarOk) { D.collarT = Math.min(90, D.collarT + dt); if (D.collarT >= 90) D.collarSync = true; }
    else if (!collarOk) { D.collarT = 0; D.collarSync = false; }
    let kW = 0.3;
    for (const j of Object.values(S.jobs)) {
      if (j.kind !== 'cycle' || j.finished) continue;
      const o = O.op.get(j.owner || j.id);
      if (j.port !== 'hull_airlock' && !D.collarSync) { if (!j.waitNote && o) { j.waitNote = true; O.op.update(o, { note: 'waiting for transfer collar synchronisation' }); } continue; }
      if (!dockUp()) { if (!j.stallNote && o) { j.stallNote = true; O.op.update(o, { note: 'sequencer unpowered; cycle paused' }); } continue; }
      kW = 0.6;
      if (!j.seq) {
        const r = O.atmo.lockCycle(PORT_LOCK[j.port], j.to, { owner: j.owner });
        if (!r.ok) {
          if (r.kind === 'busy') { if (!j.busyNote && o) { j.busyNote = true; O.op.update(o, { note: 'waiting: ' + r.why }); } continue; }
          if (r.already) { cycleEnd(j, o, null); continue; }
          cycleEnd(j, o, r.kind === 'source' ? 'E-DCK-0802' : r.kind === 'supply' ? 'E-DCK-0804' : 'E-DCK-0805', r.why);
          continue;
        }
        j.seq = r.id;
        if (o) O.op.update(o, { note: j.port + ': sequence ' + r.id + (j.to === 'vented' ? ' · hatches closed, depress pump, vent valve' : ' · outer hatch closed, equalisation valve') });
      }
      const v = lockOf(j.port);
      if (v.cycling && v.seqId === j.seq) { if (o && !O.op.finished(o)) o.progress = v.steps ? v.stepIndex / v.steps : 0; continue; }
      const l = v.last && v.last.id === j.seq ? v.last : null;
      if (l && l.ok) cycleEnd(j, o, null);
      else cycleEnd(j, o, !l ? 'E-DCK-0806' : l.kind === 'seal' ? 'E-DCK-0801' : l.kind === 'source' ? 'E-DCK-0802' : l.kind === 'supply' ? 'E-DCK-0804' : 'E-DCK-0806', l ? l.detail : 'sequence ' + j.seq + ' superseded');
    }
    setDemand(DCK, kW);
  }
  function defDock() {
    O.equip.add({
      id: DCK, label: 'Docking and exterior access sequencer', kind: 'sequencer', subsystem: 'docking', interfaces: [{ code: 'DCK_CTL', version: 1 }, { code: 'DCK_DRV', version: 1 }], host: 'ctl.docking',
      location: { area: 'Hull Access', room: 'Hull Access', sector: 5 }, docTerminal: 'doc.docking',
      impl: {
        alive: () => dockUp(),
        read(f) {
          const D = S.dock;
          if (D.ports[f]) return O.sample(portSt(f), DCK);
          if (f === 'collar_sync') return O.sample(!!D.collarSync, DCK);
          if (f === 'collar_request') return O.sample(!!D.collarWanted, DCK);
          return null;
        },
        call: (m, a, o, ctx) => dckCall(m, a, o, ctx),
        set(n, v, o) {
          if (n !== 'collar_request') return failOp(o, 'R-DEV-0009', DCK, 'not a writable setting');
          const on = !!(v && typeof v === 'object' && 'v' in v ? v.v : v);
          S.dock.collarWanted = on;
          O.op.update(o, { status: 'done', note: 'collar_request ' + (on ? 'TRUE' : 'FALSE') });
        },
        damage: (sev, info) => applyDamage(DCK, sev, info),
      },
    });
    O.equip.add({
      id: 'docking.transfer_collar', label: 'Spindle transfer collar', kind: 'mechanism', subsystem: 'docking', interfaces: [], exposure: 'ext.spindle',
      location: { area: 'Exterior', room: 'Despun spindle', sector: 5 }, impl: { alive: () => integ('docking.transfer_collar') > 0.2 && dockUp(), damage: (sev, info) => applyDamage('docking.transfer_collar', sev, info) },
    });
    for (const p of ['port_a', 'port_b']) {
      O.equip.add({
        id: 'docking.' + p, label: 'Spindle docking ' + p.replace('_', ' '), kind: 'port', subsystem: 'docking', interfaces: [], exposure: 'ext.spindle', location: { area: 'Exterior', room: 'Despun spindle', sector: 5 },
        // Note: FIX-F2: the port's seal is the seal of its outer (docking) hatch in the plant.
        impl: { alive: () => { const v = lockOf(p); return !!v && v.seal > 0.2; }, damage: (sev, info) => { const e = O.equip.get('bnd.' + p + '_outer'); return e ? e.impl.damage(sev && typeof sev === 'object' ? sev : { mechanism: 'impact', severity: sevOf(sev), t: now() }, info) : null; } },
      });
    }
    cable(DCK, 'net.sector.6');
  }

  // ------------------------------------------------------------ misc job ticks (reconnect, copy, joined ops)
  function miscTick(dt) {
    for (const j of Object.values(S.jobs)) {
      if (j.finished) continue;
      if (j.kind === 'reconnect') {
        const o = O.op.get(j.id);
        if (!o || O.op.finished(o)) { j.finished = true; continue; }
        if (now() < j.until) continue;
        j.finished = true;
        const c = CTLS.find((x) => x.id === j.dev);
        S.standby[j.dev] = j.via === c.alt;
        O.op.update(o, { status: 'done', progress: 1, note: 'uplink now ' + j.via + ' · path ' + (netPathText(j.dev) || 'none to net.core') });
      } else if (j.kind === 'copy') copyTick(j, dt);
    }
    // Note: finished bookkeeping of uplink and copy commands is dropped (their ops keep the outcome).
    for (const [k, j] of Object.entries(S.jobs)) if (j.finished && (j.kind === 'reconnect' || j.kind === 'copy')) delete S.jobs[k];
  }

  // ------------------------------------------------------------ persistence
  function resetAll() {
    S = freshState();
    for (const id of Object.keys(STOCK)) S.stock[id] = freshStockState(id);
    for (const [mid, m] of Object.entries(MODULE0)) S.modules[mid] = { label: m.label, spec: Object.assign({}, m.spec), integrity: 1, fault: false, slot: m.slot, stock: null, installedAt: m.installedAt };
    for (const [sid, d] of Object.entries(SLOTS)) S.slots[sid] = { installed: d.initial, history: [{ t: MODULE0[d.initial] ? MODULE0[d.initial].installedAt : EPOCH0 - 400 * DAY, event: 'installed ' + d.initial + ' (factory installation record)', module: d.initial }] };
    for (const id of Object.keys(ROBOTS)) S.robots[id] = freshRobot(id);
    S.rx = freshRx();
    S.dock = freshDock();
  }
  function registerDynamic() {
    for (const mid of Object.keys(S.modules)) if (!MODULE0[mid] || !O.equip.get(mid)) registerModule(mid);
    for (const mid of Object.keys(MODULE0)) registerModule(mid);
    for (const id of Object.keys(S.stock)) registerStockEntity(id);
    for (const [id, r] of Object.entries(S.dynRecords)) { if (!O.records.get(id)) O.records.add(Object.assign({}, r, { copies: S.copies[id] || [] })); }
    for (const [id, copies] of Object.entries(S.copies)) { const r = O.records.get(id); if (r) r.copies = copies; }
  }
  O.persist.register('services', {
    save: () => {
      // Note: copy state for every record (other owners' records included) so damage and replication survive reload.
      for (const r of O.records.list()) if (r.copies && r.copies.length) S.copies[r.id] = r.copies;
      return JSON.parse(JSON.stringify(S));
    },
    load(d) {
      if (!d || (d.v !== 1 && d.v !== 2)) throw new Error('services save version ' + (d && d.v) + ' not supported');
      resetAll();
      // Note: static stock lines missing from an older save keep their defaults; everything saved replaces the fresh state.
      const fresh = S;
      const freshSlots = S.slots, freshMods = S.modules;
      S = Object.assign(fresh, JSON.parse(JSON.stringify(d)));
      for (const id of Object.keys(STOCK)) if (!S.stock[id]) S.stock[id] = freshStockState(id);
      // Note: slots added since the save (e.g. comms.service_connection_b2) start with their factory module.
      for (const sid of Object.keys(SLOTS)) if (!S.slots[sid]) { S.slots[sid] = freshSlots[sid]; const m0 = SLOTS[sid].initial; if (m0 && !S.modules[m0]) S.modules[m0] = freshMods[m0]; }
      for (const id of Object.keys(ROBOTS)) if (!S.robots[id]) S.robots[id] = freshRobot(id);
      // Note: a schema-1 save held robot jobs of the former native job engine; the robot keeps its place and cargo, the old work order is reported as not continued.
      if (d.v === 1) {
        S.v = 2; S.entry = {};
        for (const id of Object.keys(ROBOTS)) {
          const r = S.robots[id], f0 = freshRobot(id), old = [r.job].concat(r.queue || []).filter(Boolean);
          for (const k of ['holder', 'claims', 'move', 'task', 'lastRun']) if (r[k] === undefined) r[k] = f0[k];
          delete r.job; delete r.queue; delete r.door;
          for (const jid of old) { const o = O.op.get(jid); if (o && !O.op.finished(o)) O.op.update(o, { status: 'failed', error: { code: 'E-ROB-0214', detail: 'job record of an earlier robot software generation; not continued' }, note: 'E-ROB-0214 · not continued after the software update' }); }
        }
        for (const [jid, j] of Object.entries(S.jobs)) if (['replace', 'inspect', 'survey', 'joined'].includes(j.kind)) delete S.jobs[jid];
        for (const jid of (S.fab && S.fab.queue) || []) { const o = O.op.get(jid); if (o && !O.op.finished(o)) O.op.update(o, { status: 'failed', error: { code: 'E-FAB-0508', detail: 'order of an earlier fabrication software generation; not continued' }, note: 'E-FAB-0508 · not continued after the software update' }); }
        if (S.fab) { delete S.fab.queue; S.fab.build = null; }
        const rx = S.rx || {};
        for (const jid of [rx.job].concat(rx.queue || []).filter(Boolean)) { const o = O.op.get(jid); if (o && !O.op.finished(o)) O.op.update(o, { status: 'failed', error: { code: 'E-COM-0608', detail: 'reception of an earlier receiver software generation; not continued' }, note: 'E-COM-0608 · not continued after the software update' }); }
        Object.assign(rx, { frontEnd: false, dishTrack: false, nextKey: null, xfer: null, waits: [] }); delete rx.job; delete rx.queue;
        S.rxJobs = {};
      }
      if (!S.entry) S.entry = {};
      // Note: fields added within schema 2 (receiver waits, fabricator claims, robot claims) start empty in an earlier save.
      S.rx = Object.assign(freshRx(), S.rx || {});
      if (!Array.isArray(S.rx.waits)) S.rx.waits = [];
      S.fab = Object.assign({ build: null, holder: null, claims: [], jobs: {}, seq: 0 }, S.fab || {});
      if (!Array.isArray(S.fab.claims)) S.fab.claims = [];
      for (const id of Object.keys(ROBOTS)) { const f0 = freshRobot(id), r = S.robots[id]; for (const k of Object.keys(f0)) if (r[k] === undefined) r[k] = f0[k]; if (!Array.isArray(r.claims)) r.claims = []; if (!Array.isArray(r.cargo)) r.cargo = []; }
      S.dock = Object.assign(freshDock(), S.dock || {});
      // Note: the running build is the same object as its jobs entry; JSON restore split them.
      if (S.fab && S.fab.build && S.fab.jobs && S.fab.jobs[S.fab.build.id]) S.fab.build = S.fab.jobs[S.fab.build.id];
      runEntry.clear(); runJob.clear();
      for (const [oid, e] of Object.entries(S.entry)) if (e.run) runEntry.set(e.run, oid);
      registerDynamic();
      for (const mid of Object.keys(S.modules)) { const e = O.equip.get(mid); const st = S.modules[mid]; if (e) e.exposure = st.slot && SLOTS[st.slot] && slotInstalled(st.slot) === mid ? SLOTS[st.slot].exposure : null; }
    },
  });

  // ------------------------------------------------------------ public helpers
  O.robots = {
    list: () => Object.keys(ROBOTS).map((id) => { const r = S.robots[id], d = ROBOTS[id]; return { id, label: d.label, location: robotLocText(id), node: robotNode(id), sector: robotSector(id), arcS: robotArcS(id), exterior: !!(NODES[robotNode(id)] && NODES[robotNode(id)].exterior), battery: r.battery / d.capKWh, batteryKWh: r.battery, state: r.state, edge: r.edge ? { from: r.edge.from, to: r.edge.to, pos: r.edge.pos, len: r.edge.len, kind: r.edge.kind } : null, job: r.holder, jobText: robotJobText(id), queue: r.claims.map((c) => c.job), move: r.move ? { op: r.move.id, dest: r.move.dest, blocked: r.move.blocked || null } : null, task: r.task ? { op: r.task.op, kind: r.task.kind, t: r.task.t, dur: r.task.dur } : null, tools: d.tools.slice(), speedLimit: r.speedLimit, integrity: r.integrity, sensors: r.sensors === undefined ? 1 : r.sensors, cargo: r.cargo.slice() }; }),
    // Note: robot work orders (entry ops of ROB_SVC and DCK_CTL.mission) with their current state.
    jobs: () => Object.entries(S.entry).filter(([, e]) => ROBOTS[e.dev] || e.event === 'MISSION').map(([oid, e]) => { const o = O.op.get(oid); const rid = ROBOTS[e.dev] ? e.dev : 'robots.hull_crawler_c'; const r = S.robots[rid]; return { id: oid, kind: e.event.toLowerCase(), robot: rid, target: o && o.args ? o.args.target || o.args.route || null : null, stock: o && o.args ? o.args.replacement || null : null, phase: r.holder === oid ? (r.task ? r.task.kind : r.move ? 'travel' : 'holding') : o && O.op.finished(o) ? 'ended' : 'queued', blocked: r.holder === oid && r.move ? r.move.blocked || null : null, status: o ? o.status : '?', progress: o ? o.progress : 0, run: e.run, created: e.t, finished: !!(o && O.op.finished(o)) }; }),
    route: (id, to) => { const p = planRoute(id, robotNode(id), to); return p ? { nodes: p, lengthM: Math.round(routeLen(p)), timeS: Math.round(routeTime(id, p)) } : null; },
    nodes: () => Object.values(NODES).map((n) => Object.assign({}, n)),
  };
  O.comms = Object.assign(O.comms || {}, {
    receiver: () => { const x = S.rx; const tr = tripSetting(); const j = x.xfer; return { id: RX, mode: rxModeText(), temperatureC: rxTemp(), trip: tr.limit, tripEnabled: tr.enabled, tripSource: tr.src, inhibited: x.inhibited, cutout: x.cutout, ready: rxReady(), lock: x.lock, pointingDeg: x.point, rateMbit: x.rate, band: x.band, frontEnd: !!x.frontEnd, dishTrack: !!x.dishTrack, nextKey: x.nextKey || null, job: j ? j.job || j.op : null, transferOp: j ? j.op : null, queue: Object.entries(S.entry).filter(([oid, e]) => e.dev === RX && (!j || oid !== j.job) && O.op.get(oid) && !O.op.finished(O.op.get(oid))).map(([oid]) => oid), integrity: x.integrity, antenna: x.antenna, bulk: x.bulk || 'off', partial: Object.assign({}, x.partial), transfer: j && j.pkg !== null ? { package: j.pkg, key: j.key || null, gotMB: j.gotMB, sizeMB: j.sizeMB, rank: j.rank === undefined ? null : j.rank, bulk: !!j.bulk } : null }; },
    packages: () => O.records.list((r) => r.type === 'RX_PACKAGE').map((r) => ({ id: r.id, title: r.title, package: r.data.package, fraction: r.data.fraction, complete: r.data.complete, receivedMB: r.data.receivedMB, t: r.provenance.t, status: recordStatus(r.id) })),
  });
  O.docking = { state: () => { const d = JSON.parse(JSON.stringify(S.dock)); for (const p of Object.keys(PORT_LOCK)) { const v = lockOf(p); if (v) Object.assign(d.ports[p] = d.ports[p] || {}, { state: v.state, seal: v.seal, pressureKPa: v.pressureKPa, cycling: v.cycling }); } return d; } };
  // Note: lets another owner's host answer NET_CTL (link_status, path, uplink, reconnect) without SERVICES owning it; the owner calls this for its own equipment.
  function addNetCtl(id, opt) {
    const e = O.equip.get(id);
    if (!e) return false;
    opt = opt || {};
    if (!e.interfaces.some((i) => i.code === 'NET_CTL')) {
      e.interfaces.push({ code: 'NET_CTL', version: 1 }, { code: 'NET_DRV', version: 1 });
      const ent = O.entity.get(id);
      if (ent && !ent.types.includes('NET_CTL@1')) ent.types.push('NET_CTL@1', 'NET_DRV@1');
    }
    e.impl = e.impl || {};
    const r0 = e.impl.read, c0 = e.impl.call;
    e.impl.read = function (f, ctx) { if (f === 'link_status' || f === 'path' || f === 'uplink') return O.sample(netRead(id, f), id); return r0 ? r0.call(this, f, ctx) : null; };
    e.impl.call = function (m, a, o, ctx) { if (m === 'reconnect' || m === 'switch_uplink' || m === 'report') return netCall(id, m, a, o, ctx); return c0 ? c0.call(this, m, a, o, ctx) : rejectOp(o, 'R-DEV-0009', id, 'unsupported'); };
    if (opt.up && !CTLS.some((c) => c.id === id)) {
      // Note: foreign hosts keep their owner's power attachment and liveness; SERVICES only cables them.
      CTLS.push({ id, label: e.label, room: (e.location && e.location.room) || '', sector: opt.sector, up: opt.up, alt: opt.alt || opt.up, subsystem: e.subsystem, foreign: true });
      // Note: an owner's plain uplink edge is replaced by the switchable primary cable so reconnect really moves the path.
      for (const n of [opt.up, opt.alt]) if (n) { O.net.remove(id + '~' + n); O.net.remove(n + '~' + id); }
      cable(id, opt.up, { id: id + '~primary', ok: () => !S.standby[id] });
      if (opt.alt && opt.alt !== opt.up) cable(id, opt.alt, { id: id + '~alternate', ok: () => !!S.standby[id] });
    }
    return true;
  }
  O.services = {
    addRecord,
    addNetCtl,
    entryProven,
    netRead: (id, f) => netRead(id, f),
    damage: (id, sev, info) => { const e = O.equip.get(id); if (e && e.impl && e.impl.damage) return e.impl.damage(sev, info || {}); return applyDamage(id, sev, info || {}); },
    state: () => S,
    fallbackHosts: () => fallbackHosts.slice(),
    reset: resetAll,
    NODES, EDGES, SLOTS, RSTORES, FAB_JOBS, ROBOTS,
    routeBoundaries,
    // Note: read-only record of a slot: installed module, its installation event and the last recorded connection check (separate from controller reachability).
    linkRecord(slot) {
      const sl = S.slots[slot];
      if (!sl) return null;
      const mid = sl.installed, m = mid ? S.modules[mid] : null;
      const inst = sl.history.filter((h) => /^installed /.test(h.event) && h.module === mid).slice(-1)[0] || null;
      const st = m && m.stock ? S.stock[m.stock] : null;
      const chk = st ? st.condition.filter((c) => /connection check/i.test(c.result) && c.note === 'installed in ' + slot).slice(-1)[0] : null;
      return {
        slot, module: mid || null, installedAt: m ? m.installedAt : null,
        install: inst ? { t: inst.t, event: inst.event, job: inst.job || null } : null,
        lastCheck: chk ? { kind: 'record', t: chk.t, result: chk.result, source: chk.source, passed: /passed/i.test(chk.result) } : null,
      };
    },
    // Note: G8/G9 read-only: the route a robot able to work at a site would plan from its dock (boundaries and airlocks on it); robot null = first capable service robot.
    serviceRoute(robotId, site) {
      const nd = NODES[site];
      if (!nd) return null;
      const id = robotId || Object.keys(ROBOTS).find((r) => !ROBOTS[r].exteriorOnly && ROBOTS[r].tools.includes('TH-3') && (!nd.exterior || ROBOTS[r].tools.includes('exterior_tether')));
      if (!id) return null;
      const path = planRoute(id, ROBOTS[id].dock, site, null);
      if (!path) return { robot: id, path: null, edges: [] };
      const edges = [];
      for (let i = 0; i + 1 < path.length; i++) { const e = edgeBetween(path[i], path[i + 1]); if (e && (e.boundary || e.airlock)) edges.push({ a: path[i], b: path[i + 1], boundary: e.boundary || (e.hatch ? e.hatch.replace(/_(inner|outer|vent|equal)$/, '') : null), airlock: e.airlock || null }); }
      return { robot: id, path, edges };
    },
  };

  // Note: supervisory hosts of other subsystems; registered as NET_CTL nodes on their sector switch only when their owner did not register or cable them.
  const OTHER_HOSTS = [
    { id: 'ctl.thermal', label: 'Thermal supervisory host', room: 'Machine Hall 1 · controller room', sector: 3, up: 'net.sector.4', alt: 'net.spoke.D', subsystem: 'thermal' },
    { id: 'ctl.power', label: 'Power supervisory host', room: 'Switchgear & Storage', sector: 3, up: 'net.sector.4', alt: 'net.spoke.D', subsystem: 'power' },
    { id: 'ctl.lifesupport', label: 'Life support supervisory host', room: 'ECLSS-A · Air Revitalization', sector: 4, up: 'net.sector.5', alt: 'net.spoke.E', subsystem: 'lifesupport' },
    { id: 'ctl.water', label: 'Water supervisory host', room: 'Water Recovery', sector: 4, up: 'net.sector.5', alt: 'net.spoke.E', subsystem: 'water' },
    { id: 'ctl.garden', label: 'Garden supervisory host', room: 'Grow Hall A · LED CONTROL', sector: 2, up: 'net.sector.3', alt: 'net.garden', subsystem: 'garden' },
    { id: 'ctl.transport', label: 'Transport supervisory host', room: 'Spoke A Lobby · lift machine room', sector: 0, up: 'net.spoke.A', alt: 'net.sector.1', subsystem: 'transport' },
    { id: 'ctl.science', label: 'Science supervisory host', room: 'Observatory · CONTROL ROOM', sector: 1, up: 'net.sector.2', alt: 'net.spoke.B', subsystem: 'science' },
    { id: 'ctl.flight', label: 'Flight supervisory host', room: 'Operations Centre · FLIGHT DIRECTOR', sector: 0, up: 'net.core', alt: 'net.sector.1', subsystem: 'flight' },
  ];
  const fallbackHosts = [];
  function defFallbackHosts() {
    for (const h of OTHER_HOSTS) {
      const cabled = O.net.edges.some((e) => e.kind === 'data' && (e.a === h.id || e.b === h.id));
      if (cabled) continue;
      if (!O.entity.has(h.id)) { CTLS.push(h); defNet(h, [{ code: 'NET_DRV', version: 1 }]); attachPower(h.id, 'power.bus.s' + (h.sector + 1), 0.4, 1); fallbackHosts.push(h.id + ' (registered)'); }
      else { CTLS.push(Object.assign({}, h, { foreign: true })); fallbackHosts.push(h.id + ' (cabled only)'); }
      cable(h.id, h.up, { id: h.id + '~primary', ok: () => !S.standby[h.id] });
      cable(h.id, h.alt, { id: h.id + '~alternate', ok: () => !!S.standby[h.id] });
    }
  }

  // ------------------------------------------------------------ §12 installed service programs (factory baseline; installed source governs the work)
  // Note: native code above keeps only physics, sensing, mechanical/hardware protections, record keeping and navigation; every decision below is editable station source.
  const L_ = (a) => a.join('\n');
  const SVC_ROBOTS = ['robots.service_unit_a', 'robots.service_unit_b'];
  const robotTag = (id) => id.replace(/^robots\./, '');
  const p3 = (n) => String(n).padStart(3, '0');
  const leg = (step, name, target, robotVar) => [
    `  ${p3(step)}  ${robotVar}.travel  to = ${target}  RESULT ${name}`,
    `  ${p3(step + 10)}  WAIT UNTIL ${name}.done OR ${name}.failed OR ${robotVar}.blocked_for > route_wait OR ${robotVar}.energy < ${robotVar}.energy_to_dock * return_margin`,
    `  ${p3(step + 20)}  IF NOT ${name}.done`,
    `  ${p3(step + 30)}    ${robotVar}.halt  reason = "job program: route wait limit or return reserve"  RESULT ${name}_stop`,
    `  ${p3(step + 40)}  ENDIF`,
    `  ${p3(step + 50)}  WAIT  ${name}.done`,
  ];
  function servicePrograms() {
    const out = [];
    const add = (id, host, subsystem, text, extra) => out.push(Object.assign({ id, name: id, kind: /^RULE /.test(text) ? 'rule' : /^BINDING /.test(text) ? 'binding' : 'procedure', host, subsystem, rev: 1, by: 'installation record (C12 service software, D214)', text }, extra || {}));
    // Note: robot work orders (ROBOT-SERVICE §8.1–§8.3).
    add('replace_module_job', 'ctl.robotics', 'robotics', L_([
      'PROCEDURE replace_module_job',
      '',
      '-- ROB_SVC.replace_module entry point (ROBOT-SERVICE, Procedure: replace a module).',
      '-- Each step drives a ROB_DRV primitive. A failed step fails the work order;',
      '-- robot_return then brings the robot and what it carries back.',
      '',
      'SETTINGS',
      '  robot         : ROB_DRV         = robots.service_unit_a',
      '  target        : SLOT<CTL_LINK>  = comms.service_connection_b',
      '  replacement   : STOCK<CTL_LINK> = stores.service_link_module_b',
      '  energy_margin : NUM             = 1.15',
      '  return_margin : NUM             = 1.2',
      '  route_wait    : DURATION        = 10 min',
      '',
      'STEPS',
      '  010  robot.claim  RESULT turn',
      '  020  WAIT  turn.done',
      '  030  robot.estimate  task = replace  item = replacement  target = target  margin = energy_margin  RESULT plan',
      '  040  WAIT  plan.done',
      '  050  robot.reserve  item = replacement  RESULT hold',
      '  060  WAIT  hold.done',
      ...leg(70, 'leg1', 'replacement', 'robot'),
      '  130  robot.retrieve  item = replacement  RESULT take',
      '  140  WAIT  take.done',
      '  150  robot.pretest  item = replacement  RESULT test',
      '  160  WAIT  test.done',
      ...leg(170, 'leg2', 'target', 'robot'),
      '  230  robot.remove_module  slot = target  RESULT out',
      '  240  WAIT  out.done',
      '  250  robot.install_module  slot = target  item = replacement  RESULT fit',
      '  260  WAIT  fit.done',
      '  270  robot.check_link  slot = target  RESULT chk',
      '  280  WAIT  chk.done',
      '  290  robot.report  outcome = done  RESULT ok',
      '  300  robot.travel  to = returns_bin  RESULT leg3',
      '  310  WAIT  leg3.done',
      '  320  robot.deposit_removed  RESULT dep',
      '  330  WAIT  dep.done',
      '  340  robot.travel  to = dock  RESULT leg4',
      '  350  WAIT  leg4.done',
      '  360  robot.release  RESULT free',
      '  370  WAIT  free.done',
      'END',
      '',
      ...SVC_ROBOTS.flatMap((r) => [`ON ${r} REPLACE_MODULE RUN replace_module_job REPEAT BUSY`, `  robot = ${r}`, '  target = event.target', '  replacement = event.replacement']),
    ]), { runPrefix: 'SWAP', runId0: 1 });
    add('inspect_equipment_job', 'ctl.robotics', 'robotics', L_([
      'PROCEDURE inspect_equipment_job',
      '',
      '-- ROB_SVC.inspect_equipment entry point (ROBOT-SERVICE §8.3): travel to the',
      '-- target, record its visible condition, report and dock.',
      '',
      'SETTINGS',
      '  robot         : ROB_DRV  = robots.service_unit_a',
      '  target        : EQUIP    = thermal.radiator_b',
      '  energy_margin : NUM      = 1.15',
      '  return_margin : NUM      = 1.2',
      '  route_wait    : DURATION = 10 min',
      '',
      'STEPS',
      '  010  robot.claim  RESULT turn',
      '  020  WAIT  turn.done',
      '  030  robot.estimate  task = inspect  target = target  margin = energy_margin  RESULT plan',
      '  040  WAIT  plan.done',
      ...leg(50, 'leg1', 'target', 'robot'),
      '  110  robot.inspect  target = target  RESULT look',
      '  120  WAIT  look.done',
      '  130  robot.report  outcome = done  RESULT ok',
      '  140  robot.travel  to = dock  RESULT leg2',
      '  150  WAIT  leg2.done',
      '  160  robot.release  RESULT free',
      '  170  WAIT  free.done',
      'END',
      '',
      ...Object.keys(ROBOTS).flatMap((r) => [`ON ${r} INSPECT_EQUIPMENT RUN inspect_equipment_job REPEAT BUSY`, `  robot = ${r}`, '  target = event.target']),
    ]), { runPrefix: 'INSP', runId0: 1 });
    add('robot_return', 'ctl.robotics', 'robotics', L_([
      'PROCEDURE robot_return',
      '',
      '-- Automatic recovery when a robot work order fails (ROBOT-SERVICE §8.1):',
      '-- open reservations are released, a carried spare goes back to its locker,',
      '-- a removed module to the returns bin, then the robot docks. A request that',
      '-- was refused before it started (status rejected) moved nothing.',
      '',
      'SETTINGS',
      '  robot   : ROB_DRV = robots.service_unit_a',
      '  outcome : TEXT    = "failed"',
      '',
      'STEPS',
      '  010  IF outcome = "failed"',
      '  020    robot.claim  RESULT turn',
      '  030    WAIT  turn.done',
      '  040    robot.unreserve  RESULT free',
      '  050    WAIT  free.done',
      '  060    IF robot.carrying_spare',
      '  070      robot.travel  to = spare_locker  RESULT back',
      '  080      WAIT  back.done',
      '  090      robot.restock  RESULT put',
      '  100      WAIT  put.done',
      '  110    ENDIF',
      '  120    IF robot.carrying_removed',
      '  130      robot.travel  to = returns_bin  RESULT bin',
      '  140      WAIT  bin.done',
      '  150      robot.deposit_removed  RESULT dep',
      '  160      WAIT  dep.done',
      '  170    ENDIF',
      '  180    robot.travel  to = dock  RESULT home',
      '  190    WAIT  home.done',
      '  200    robot.release  RESULT done_',
      '  210    WAIT  done_.done',
      '  220  ENDIF',
      'END',
      '',
      ...Object.keys(ROBOTS).filter((r) => r !== 'robots.hull_crawler_c').flatMap((r) => [`ON ${r}.replace_module FAILED RUN robot_return REPEAT QUEUE`, `  robot = ${r}`, '  outcome = event.status']),
      ...Object.keys(ROBOTS).filter((r) => r !== 'robots.hull_crawler_c').flatMap((r) => [`ON ${r}.inspect_equipment FAILED RUN robot_return REPEAT QUEUE`, `  robot = ${r}`, '  outcome = event.status']),
    ]), { runPrefix: 'RTN', runId0: 1 });
    add('robot_stop', 'ctl.robotics', 'robotics', L_([
      'PROCEDURE robot_stop',
      '',
      '-- ROBOT A · STOP control: the robot stops where it stands. The interrupted',
      '-- step fails its work order (E-ROB-0214, or E-ROB-0205 at a closed boundary),',
      '-- and robot_return brings the robot back.',
      '',
      'SETTINGS',
      '  robot : ROB_DRV = robots.service_unit_a',
      '',
      'STEPS',
      '  010  robot.halt  reason = "STOP control"',
      'END',
      '',
      'ON robots.service_unit_a.stop_button PRESSED RUN robot_stop REPEAT IGNORE',
      '  robot = robots.service_unit_a',
    ]));
    // Note: exterior missions and port cycles (DOCK-SERVICE §2, §4).
    add('airlock_cycle_job', 'ctl.docking', 'docking', L_([
      'PROCEDURE airlock_cycle_job',
      '',
      '-- DCK_CTL.cycle entry point (DOCK-SERVICE §2): one pressure cycle of the',
      '-- named port away from its measured state; spindle ports first request the',
      '-- transfer collar.',
      '',
      'SETTINGS',
      '  sequencer : DCK_DRV = docking.sequencer',
      '  port      : ENUM    = hull_airlock',
      '',
      'STEPS',
      '  010  IF port <> hull_airlock',
      '  020    SET  sequencer.collar_request  VALUE TRUE',
      '  030  ENDIF',
      '  040  sequencer.lock_cycle  port = port  to = opposite  RESULT seq',
      '  050  WAIT  seq.done',
      'END',
      '',
      'ON docking.sequencer CYCLE RUN airlock_cycle_job REPEAT BUSY',
      '  port = event.port',
    ]), { runPrefix: 'CYCLE', runId0: 1 });
    add('hull_mission_job', 'ctl.docking', 'docking', L_([
      'PROCEDURE hull_mission_job',
      '',
      '-- DCK_CTL.mission entry point (DOCK-SERVICE §2): vent the hull airlock, send',
      '-- robots.hull_crawler_c along the route, survey, bring it back and',
      '-- repressurise the airlock.',
      '',
      'SETTINGS',
      '  sequencer     : DCK_DRV = docking.sequencer',
      '  crawler       : ROB_DRV = robots.hull_crawler_c',
      '  route         : ENUM    = radiator_survey_b',
      '  energy_margin : NUM     = 1.15',
      '',
      'STEPS',
      '  010  crawler.claim  RESULT turn',
      '  020  WAIT  turn.done',
      '  030  crawler.estimate  task = survey  target = route  margin = energy_margin  RESULT plan',
      '  040  WAIT  plan.done',
      '  050  IF route = spindle_survey',
      '  060    SET  sequencer.collar_request  VALUE TRUE',
      '  070  ENDIF',
      '  080  IF sequencer.hull_airlock <> vented',
      '  090    sequencer.lock_cycle  port = hull_airlock  to = vented  RESULT out',
      '  100    WAIT  out.done',
      '  110  ENDIF',
      '  120  crawler.travel  to = route  RESULT leg1',
      '  130  WAIT  leg1.done',
      '  140  crawler.survey  route = route  RESULT look',
      '  150  WAIT  look.done',
      '  160  crawler.travel  to = dock  RESULT leg2',
      '  170  WAIT  leg2.done',
      '  180  sequencer.lock_cycle  port = hull_airlock  to = pressurised  RESULT back',
      '  190  WAIT  back.done',
      '  200  crawler.release  RESULT free',
      '  210  WAIT  free.done',
      'END',
      '',
      'ON docking.sequencer MISSION RUN hull_mission_job REPEAT BUSY',
      '  route = event.route',
    ]), { runPrefix: 'MISSION', runId0: 1 });
    add('mission_recovery', 'ctl.docking', 'docking', L_([
      'PROCEDURE mission_recovery',
      '',
      '-- Automatic recovery when a mission fails: the crawler comes back through',
      '-- the hull airlock and the airlock is repressurised.',
      '',
      'SETTINGS',
      '  sequencer : DCK_DRV = docking.sequencer',
      '  crawler   : ROB_DRV = robots.hull_crawler_c',
      '  outcome   : TEXT    = "failed"',
      '',
      'STEPS',
      '  010  IF outcome = "failed"',
      '  020    crawler.claim  RESULT turn',
      '  030    WAIT  turn.done',
      '  040    IF NOT crawler.at_dock AND sequencer.hull_airlock <> vented',
      '  050      sequencer.lock_cycle  port = hull_airlock  to = vented  RESULT out',
      '  060      WAIT  out.done',
      '  070    ENDIF',
      '  080    crawler.travel  to = dock  RESULT home',
      '  090    WAIT  home.done',
      '  100    IF sequencer.hull_airlock <> pressurised',
      '  110      sequencer.lock_cycle  port = hull_airlock  to = pressurised  RESULT back',
      '  120      WAIT  back.done',
      '  130    ENDIF',
      '  140    crawler.release  RESULT free',
      '  150    WAIT  free.done',
      '  160  ENDIF',
      'END',
      '',
      'ON docking.sequencer.mission FAILED RUN mission_recovery REPEAT QUEUE',
      '  outcome = event.status',
    ]));
    // Note: fabrication orders (IF-FAB-CTL-001, FAB-SERVICE §2).
    add('fabrication_order', 'ctl.fabrication', 'fabrication', L_([
      'PROCEDURE fabrication_order',
      '',
      '-- FAB_CTL.fabricate entry point: inputs are reserved when the order is',
      '-- accepted, orders are served in order of arrival, and a unit that fails',
      '-- QA ends the order (after_qa_fail = stop).',
      '',
      'SETTINGS',
      '  printer       : FAB_DRV = fab.printer_a',
      '  record        : FAB_JOB = fab.jobs.link_module_cl2',
      '  quantity      : INT     = 1',
      '  after_qa_fail : ENUM    = stop',
      '',
      'STEPS',
      '  010  printer.reserve_inputs  record = record  quantity = quantity  RESULT inputs',
      '  020  WAIT  inputs.done',
      '  030  printer.claim  RESULT turn',
      '  040  WAIT  turn.done',
      '  050  printer.build  record = record  quantity = quantity  after_qa_fail = after_qa_fail  RESULT build',
      '  060  WAIT UNTIL build.done OR build.failed',
      '  070  printer.release_inputs  RESULT spare',
      '  080  WAIT  spare.done',
      '  090  printer.release  RESULT free',
      '  100  WAIT  free.done',
      '  110  WAIT  build.done',
      'END',
      '',
      'ON fab.printer_a FABRICATE RUN fabrication_order REPEAT QUEUE',
      '  record = event.record',
      '  quantity = event.quantity',
    ]), { runPrefix: 'FAB', runId0: 1 });
    add('fabrication_stop', 'ctl.fabrication', 'fabrication', L_([
      'PROCEDURE fabrication_stop',
      '',
      '-- FABRICATOR · STOP control: ends the running build (E-FAB-0508); the order',
      '-- program then releases the unconsumed inputs.',
      '',
      'SETTINGS',
      '  printer : FAB_DRV = fab.printer_a',
      '',
      'STEPS',
      '  010  printer.stop',
      'END',
      '',
      'ON fab.printer_a.stop_button PRESSED RUN fabrication_stop REPEAT IGNORE',
    ]));
    // Note: reception (COMMS-SERVICE §5–§6).
    add('reception_sequence', 'ctl.comms', 'comms', L_([
      'PROCEDURE reception_sequence',
      '',
      '-- COM_RX.receive entry point (COMMS-SERVICE §5): warm receiver B up before',
      '-- the contact of the request opens, track the relay, take its blocks and',
      '-- store the package; then stand the front end and the dish down.',
      '',
      'SETTINGS',
      '  rx          : RX_DRV   = comms.receiver_b',
      '  destination : RX_STORE = records.incoming',
      '  warm_lead   : DURATION = 150 s',
      '',
      'STEPS',
      '  010  rx.await_contact  lead = warm_lead  RESULT window',
      '  020  WAIT  window.done',
      '  030  SET  rx.front_end  VALUE TRUE',
      '  040  SET  rx.dish_track  VALUE TRUE',
      '  050  rx.transfer  destination = destination  RESULT link',
      '  060  WAIT UNTIL link.done OR link.failed',
      '  070  SET  rx.dish_track  VALUE FALSE',
      '  080  SET  rx.front_end  VALUE FALSE',
      '  090  WAIT  link.done',
      'END',
      '',
      'ON comms.receiver_b RECEIVE RUN reception_sequence REPEAT QUEUE',
      '  destination = event.destination',
    ]), { runPrefix: 'RX', runId0: 1 });
    add('relay_priority', 'ctl.comms', 'comms', L_([
      'RULE relay_priority',
      '',
      '-- Delivery priority (COMMS-SERVICE §6): while receiver B takes a package and',
      '-- relay A queues a more urgent one, request it; the receiver changes over at',
      '-- the next 0.5 MB block boundary and the paused package keeps its blocks.',
      '',
      'SETTINGS',
      '  rx : RX_DRV = comms.receiver_b',
      '',
      'TRIGGER',
      '  WHEN rx.transferring AND rx.relay_top_rank < rx.package_rank',
      '',
      'STEPS',
      '  010  SET  rx.next_package  VALUE rx.relay_top',
      'END',
    ]));
    // Note: records (RECORDS §2) and the network (NET-SERVICE §2).
    const stores = Object.keys(RSTORES);
    add('record_copy_job', 'ctl.computers', 'computers', L_([
      'PROCEDURE record_copy_job',
      '',
      '-- REC_STORE.copy_record entry point (RECORDS §2): one copy over the network.',
      '',
      'SETTINGS',
      '  store       : REC_DRV   = store.ops_servers',
      '  record      : RECORD    = records.log.comms_rx',
      '  destination : REC_STORE = store.havend',
      '',
      'STEPS',
      '  010  store.write_copy  record = record  destination = destination  RESULT copy',
      '  020  WAIT  copy.done',
      'END',
      '',
      ...stores.flatMap((sid) => [`ON ${sid} COPY_RECORD RUN record_copy_job REPEAT QUEUE`, `  store = ${sid}`, '  record = event.record', '  destination = event.destination']),
    ]), { runPrefix: 'COPY', runId0: 1 });
    add('record_replication', 'ctl.computers', 'computers', L_([
      'RULE record_replication',
      '',
      '-- Replication policy (RECORDS §2): records written during the run are copied',
      '-- from each store to its replicas once their copy there is old enough.',
      '',
      'TRIGGER',
      '  EVERY 1 min',
      '',
      'STEPS',
      '  010  records.incoming.replicate   to = store.ops_servers  min_age = 60 s',
      '  020  store.ops_servers.replicate  to = store.datahall_a   min_age = 5 min',
      '  030  store.ops_servers.replicate  to = store.havend       min_age = 15 min',
      '  040  store.datahall_a.replicate   to = store.havend       min_age = 10 min',
      '  050  store.havend.replicate       to = store.datahall_a   min_age = 10 min',
      'END',
    ]));
    const weekly = ['store.observatory', 'store.medical', 'store.labs'].concat(RSTORES['records.observatory_plates'] ? ['records.observatory_plates'] : []);
    add('weekly_archive_run', 'ctl.computers', 'computers', L_([
      'RULE weekly_archive_run',
      '',
      '-- Weekly archive run (RECORDS §2): Sundays 03:00 the observatory, medical',
      '-- and lab stores copy new records to data hall A.',
      '',
      'TRIGGER',
      '  AT 03:00',
      '',
      'STEPS',
      '  010  IF ctl.computers.weekday = sunday',
      ...weekly.map((sid, i) => `  ${String(20 + 10 * i).padStart(3, '0')}    ${sid}.replicate  to = store.datahall_a  min_age = 0 s`),
      `  ${String(20 + 10 * weekly.length).padStart(3, '0')}  ENDIF`,
      'END',
    ]));
    const nodes = CTLS.filter((c) => O.entity.has(c.id)).map((c) => c.id);
    add('uplink_reconnect_job', 'ctl.computers', 'computers', L_([
      'PROCEDURE uplink_reconnect_job',
      '',
      '-- NET_CTL.reconnect entry point (NET-SERVICE §2): move the uplink to the',
      '-- cabled neighbour and verify the path to the core switch.',
      '',
      'SETTINGS',
      '  node : NET_DRV = ctl.robotics',
      '  via  : NET_CTL = net.spoke.F',
      '',
      'STEPS',
      '  010  node.switch_uplink  via = via  RESULT sw',
      '  020  WAIT  sw.done',
      '  030  IF node.link_status = down',
      '  040    node.report  outcome = failed  code = "E-NET-0401"  detail = "uplink switched but no path to net.core"',
      '  050  ENDIF',
      'END',
      '',
      ...nodes.flatMap((n) => [`ON ${n} RECONNECT RUN uplink_reconnect_job REPEAT BUSY`, `  node = ${n}`, '  via = event.via']),
    ]), { runPrefix: 'NET', runId0: 1 });
    // Note: Q15 panel controls: STOP of the other robots, the remaining mission buttons and one replicate button per record store (ids as 95 registers them).
    add('robot_stop_buttons', 'ctl.robotics', 'robotics', L_([
      '-- STOP controls of robot B (receiver service panel) and crawler C (Hull',
      '-- Access lock control) run the same robot_stop procedure.',
      ...['robots.service_unit_b', 'robots.hull_crawler_c'].filter((r) => ROBOTS[r]).flatMap((r) => [`ON ${r}.stop_button PRESSED RUN robot_stop REPEAT IGNORE`, `  robot = ${r}`]),
    ]));
    add('mission_request', 'ctl.docking', 'docking', L_([
      'PROCEDURE mission_request',
      '',
      '-- Mission buttons at the docking panel: one DCK_CTL.mission request for the',
      '-- button\'s route; hull_mission_job performs it and mission_recovery answers',
      '-- a failure.',
      '',
      'SETTINGS',
      '  sequencer : DCK_CTL = docking.sequencer',
      '  route     : ENUM    = hull_survey_s6',
      '',
      'STEPS',
      '  010  sequencer.mission  route = route  RESULT m',
      '  020  WAIT  m.done',
      'END',
      '',
      ...[['s6', 'hull_survey_s6'], ['radiator_b', 'radiator_survey_b'], ['spindle', 'spindle_survey']].filter(([, r]) => MISSION[r]).flatMap(([k, r]) => [`ON docking.sequencer.survey_${k}_button PRESSED RUN mission_request REPEAT BUSY`, `  route = ${r}`]),
    ]), { runPrefix: 'MREQ', runId0: 1 });
    add('record_replicate', 'ctl.computers', 'computers', L_([
      'PROCEDURE record_replicate',
      '',
      '-- REPLICATE buttons at the records replication panel: copy every record of',
      '-- the store that has no intact copy at the backup yet (Haven D; Haven D',
      '-- itself copies to Haven A).',
      '',
      'SETTINGS',
      '  store : REC_DRV   = store.ops_servers',
      '  to    : REC_STORE = store.havend',
      '',
      'STEPS',
      '  010  store.replicate  to = to  min_age = 0 s  RESULT copy',
      '  020  WAIT  copy.done',
      'END',
      '',
      ...stores.filter((sid) => RSTORES[sid]).flatMap((sid) => [`ON ${sid}.replicate_button PRESSED RUN record_replicate REPEAT BUSY`, `  store = ${sid}`, `  to = ${sid === 'store.havend' ? 'store.haven_a' : 'store.havend'}`]),
    ]), { runPrefix: 'REPL', runId0: 1 });
    return out;
  }
  // Note: installs the baseline once per program id (a restored or earlier save keeps its own revisions; a save from before these programs existed gets them as a software installation, which fires nothing).
  const svcInstalled = new Set();
  function ensureInstalled() {
    if (!O.prog || typeof O.prog.install !== 'function' || typeof O.prog.get !== 'function') return;
    for (const d of servicePrograms()) {
      if (O.prog.get(d.id)) { svcInstalled.add(d.id); if (typeof O.prog.upgradeFactory === 'function') O.prog.upgradeFactory(Object.assign({ by: 'installation record' }, d)); continue; }
      try { const r = O.prog.install(Object.assign({ terminals: [] }, d)); if (r && r.ok !== false) svcInstalled.add(d.id); else H.warn('ops-services: install ' + d.id + ' refused: ' + JSON.stringify((r && r.diags) || '').slice(0, 300)); } catch (e) { H.warn('ops-services: install ' + d.id + ' threw ' + e.message); }
    }
  }
  H.events.on('ops-restored', () => { runEntry.clear(); runJob.clear(); for (const [oid, e] of Object.entries(S.entry || {})) if (e.run) runEntry.set(e.run, oid); ensureInstalled(); });

  // ------------------------------------------------------------ module
  H.addModule({
    name: 'ops-services',
    order: 93,
    headless: true,
    label: 'Starting robots, stores and comms',
    init() {
      resetAll();
      for (const sid of Object.keys(SLOTS)) registerSlot(sid);
      for (const mid of Object.keys(MODULE0)) registerModule(mid);
      for (const id of Object.keys(S.stock)) registerStockEntity(id);
      defRobots();
      defComms();
      defStores();
      defFab();
      defDock();
      O.onTick('process', (dt) => { for (const id of Object.keys(ROBOTS)) robotTick(id, dt); }, 50, 'services.robots');
      O.onTick('process', (dt) => fabTick(dt), 55, 'services.fab');
      O.onTick('process', (dt) => dockTick(dt), 56, 'services.dock');
      O.onTick('process', (dt) => rxTick(dt), 60, 'services.rx');
      O.onTick('process', (dt) => miscTick(dt), 65, 'services.misc');
      // Note: every 5 s of world time, phase-locked to the clock so a restored run replicates at the same instants.
      O.onTick('record', (dt, t) => { if (Math.floor(t / 5) === Math.floor((t - dt) / 5)) return; checkLoss(); if (Math.floor(t / 600) !== Math.floor((t - dt) / 600)) pruneEntries(); }, 50, 'services.records');
    },
    lateInit() {
      // Note: archives other owners may register first (FLIGHT science destination); defined here only when absent.
      for (const [sid, d] of Object.entries(RSTORES)) { if (!d.late) continue; if (O.entity.has(sid)) delete RSTORES[sid]; else defStore(sid); }
      defFallbackHosts();
      markIds();
      // Note: supply and cooling attachments (PLANT models) are cross-links made after every init ran.
      for (const n of NETS) attachPower(n.id, n.bus, n.kW, 1);
      for (const c of CTLS) if (!c.foreign) attachPower(c.id, 'power.bus.s' + (c.sector + 1), 0.4, 1);
      for (const [sid, d] of Object.entries(RSTORES)) attachPower(sid, d.bus, sid === 'records.incoming' ? 0.2 : 1.5, 2);
      attachPower('stores.main', 'power.bus.s3', 0.2, 3);
      attachPower(RX, 'power.bus.s1', 0.5, 2);
      attachPower(FAB, 'power.bus.s6', 0.2, 3);
      attachPower(DCK, 'power.bus.s6', 0.3, 2);
      for (const [id, d] of Object.entries(ROBOTS)) attachPower(id + '.dock', d.bus, 1.5, 3);
      try { if (O.thermal && typeof O.thermal.attach === 'function') rxTherm = O.thermal.attach(RX, { loop: 'thermal.loop_b', heatKW: 0.4 }); } catch (e) { rxTherm = null; }
      try { if (O.thermal && typeof O.thermal.attach === 'function') fabTherm = O.thermal.attach(FAB, { loop: 'thermal.loop_d', heatKW: 0.15 }); } catch (e) { fabTherm = null; }
      for (const id of SERVICES_IDS) { const e = O.equip.get(id); if (e) e.owner = 'services'; }
      ensureInstalled();
      // Note: META-02 boundary: what the native ticks of this file still do (physics, sensing, hardware protection, records, navigation).
      if (O.native && typeof O.native.declare === 'function') {
        O.native.declare('process:services.robots', 'physics', 'Robot motion over the route map (speed, lifts, boundary passage requests as a walker, obstacle sensing and collisions), tool work time, battery drain and dock charging; onboard path planning. Job sequencing, waiting limits, reserves and recovery are the installed job programs.', 'services');
        O.native.declare('process:services.fab', 'physics', 'Fabricator unit process time, power and heat, QA test outcome per unit, the 55 degC hardware chamber interlock and output stocking. Order queue, reservations and QA-failure policy are the installed fabrication programs.', 'services');
        O.native.declare('process:services.dock', 'physics', 'Transfer collar synchronisation and running the plant airlock sequence for a requested lock cycle. Direction, mission sequence and recovery are the installed docking programs.', 'services');
        O.native.declare('process:services.rx', 'physics', 'Receiver B warm-up, dish slew, lock, link rate and noise, block transfer and package records, the fixed 58 degC front-end cut-out and the hardwired trip line from thermal.controller_b. Timing, front-end and dish requests and relay priority are the installed reception programs.', 'services');
        O.native.declare('process:services.misc', 'physics', 'Uplink switching time and record copy write time.', 'services');
        O.native.declare('record:services.records', 'runtime', 'Record loss detection (no usable copy left) and pruning of finished work-order bookkeeping. Replication pairs, delays and the weekly archive run are the installed record programs.', 'services');
      }
    },
  });
  const SERVICES_IDS = new Set();
  // Note: remembers which equipment SERVICES registered (event damage routing) without changing core.
  function markIds() {
    const own = [RX, DISH, FAB, DCK, 'docking.transfer_collar', 'docking.port_a', 'docking.port_b', 'stores.main'];
    for (const e of O.equip.list()) if (NETS.some((n) => n.id === e.id) || CTLS.some((c) => c.id === e.id) || ROBOTS[e.id] || RSTORES[e.id] || SLOTS[e.id] || S.modules[e.id] || own.includes(e.id)) SERVICES_IDS.add(e.id);
  }
  H.events.on('ops-restored', markIds);
})();
} catch (e) { __halcyonFileError("84-ops-services.js", e); } }
